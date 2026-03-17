// src/components/TimeBoard.tsx – Time-based Gantt board for Takt planning
// Implements lane packing so overlapping bars stack in sub-lanes.
import { useState, useMemo, useRef, useCallback } from 'react';
import type { ScheduledTask } from '../engine/types';
import type { Location, Trade } from '../core/model';

// ── Types ──────────────────────────────────────────────────────────────────────

type GroupMode = 'location' | 'train';
type DayZoom = 12 | 20 | 32;

interface TimeBoardProps {
  items: ScheduledTask[];
  locations: Location[];
  trades: Trade[];
  projectStartDate: string;
}

/** Raw bar from schedule data */
interface BarData {
  id: string;
  taskName: string;
  taskCode: string;
  tradeId: string;
  tradeCode: string;
  tradeName: string;
  startDay: number;
  endDay: number;
  durationDays: number;
  crewDemand: number;
  startDate: string;
  endDate: string;
}

/** Bar with lane assignment (view model) */
interface PackedBar extends BarData {
  lane: number;
}

/** A logical row before lane packing */
interface BoardRow {
  key: string;
  locationId: string;
  locationCode: string;
  locationName: string;
  trainId: string;
  trainName: string;
  sequenceName: string;
  bars: BarData[];
}

/** A row after lane packing — ready for rendering */
interface PackedRow {
  key: string;
  locationId: string;
  locationCode: string;
  locationName: string;
  trainId: string;
  trainName: string;
  sequenceName: string;
  bars: PackedBar[];
  laneCount: number;
  rowHeight: number;
}

/** A group header */
interface RowGroup {
  key: string;
  label: string;
  rows: PackedRow[];
}

// ── Lane-packing constants ─────────────────────────────────────────────────────

const LANE_HEIGHT = 26; // bar height + vertical gap between lanes
const BAR_HEIGHT  = 20; // rendered bar height
const ROW_PAD_Y   = 8;  // vertical padding top+bottom inside each row

// ── Lane packing algorithm (pure, deterministic) ──────────────────────────────

/**
 * Assigns a `lane` index to each bar so overlapping bars stack vertically.
 * Uses first-fit-decreasing: sort by start ASC then duration DESC, then
 * greedily assign to the lowest lane whose last bar has ended.
 *
 * Overlap condition (half-open intervals): a.start < b.end && b.start < a.end
 * Lane reuse rule: laneEnd[i] <= bar.startDay
 */
function packLanes(bars: BarData[]): { packed: PackedBar[]; laneCount: number } {
  if (bars.length === 0) return { packed: [], laneCount: 1 };

  // 1) Sort: startDay ASC, then duration DESC as tiebreak (wider bars first)
  const sorted = [...bars].sort((a, b) => {
    const ds = a.startDay - b.startDay;
    if (ds !== 0) return ds;
    return (b.endDay - b.startDay) - (a.endDay - a.startDay);
  });

  // 2) Greedy first-fit lane assignment
  const laneEnd: number[] = []; // laneEnd[i] = endDay of last bar placed in lane i
  const packed: PackedBar[] = [];

  for (const bar of sorted) {
    let assignedLane = -1;
    for (let i = 0; i < laneEnd.length; i++) {
      if (laneEnd[i] <= bar.startDay) {
        assignedLane = i;
        break;
      }
    }
    if (assignedLane === -1) {
      assignedLane = laneEnd.length;
      laneEnd.push(bar.endDay);
    } else {
      laneEnd[assignedLane] = bar.endDay;
    }
    packed.push({ ...bar, lane: assignedLane });
  }

  const laneCount = Math.max(1, laneEnd.length);
  return { packed, laneCount };
}

/** Compute row height from lane count */
function rowHeightFromLanes(laneCount: number): number {
  return ROW_PAD_Y * 2 + laneCount * LANE_HEIGHT;
}

// ── Row building helpers ──────────────────────────────────────────────────────

function buildRows(items: ScheduledTask[]): BoardRow[] {
  const rowMap = new Map<string, BoardRow>();

  // Stable sort: by startOffsetDays then taskName
  const sorted = [...items].sort((a, b) =>
    a.startOffsetDays - b.startOffsetDays || a.taskName.localeCompare(b.taskName),
  );

  for (const item of sorted) {
    const key = `${item.trainId}__${item.locationId}`;
    if (!rowMap.has(key)) {
      rowMap.set(key, {
        key,
        locationId: item.locationId,
        locationCode: item.locationCode,
        locationName: item.locationName,
        trainId: item.trainId,
        trainName: item.trainName,
        sequenceName: item.sequenceName,
        bars: [],
      });
    }
    rowMap.get(key)!.bars.push({
      id: item.id,
      taskName: item.taskName,
      taskCode: item.taskCode,
      tradeId: item.tradeId,
      tradeCode: item.tradeCode,
      tradeName: item.tradeName,
      startDay: item.startOffsetDays,
      endDay: item.endOffsetDays,
      durationDays: item.durationDays,
      crewDemand: item.crewDemand,
      startDate: item.startDate,
      endDate: item.endDate,
    });
  }

  return Array.from(rowMap.values());
}

/** Pack lanes for every row, producing PackedRow[] */
function packRows(rows: BoardRow[]): PackedRow[] {
  return rows.map(row => {
    const { packed, laneCount } = packLanes(row.bars);
    return {
      ...row,
      bars: packed,
      laneCount,
      rowHeight: rowHeightFromLanes(laneCount),
    };
  });
}

function groupRows(rows: PackedRow[], mode: GroupMode, locations: Location[]): RowGroup[] {
  const locMap = new Map(locations.map(l => [l.id, l]));

  if (mode === 'train') {
    const map = new Map<string, RowGroup>();
    for (const row of rows) {
      if (!map.has(row.trainId)) {
        map.set(row.trainId, { key: row.trainId, label: row.trainName, rows: [] });
      }
      map.get(row.trainId)!.rows.push(row);
    }
    const groups = Array.from(map.values());
    groups.sort((a, b) => a.label.localeCompare(b.label));
    const locOrder = new Map<string, number>();
    locations.forEach((l, i) => locOrder.set(l.id, i));
    for (const g of groups) {
      g.rows.sort((a, b) => (locOrder.get(a.locationId) ?? 0) - (locOrder.get(b.locationId) ?? 0));
    }
    return groups;
  }

  // Group by location parent
  const locOrder = new Map<string, number>();
  locations.forEach((l, i) => locOrder.set(l.id, i));

  const sorted = [...rows].sort((a, b) =>
    (locOrder.get(a.locationId) ?? 0) - (locOrder.get(b.locationId) ?? 0),
  );

  const map = new Map<string, RowGroup>();
  for (const row of sorted) {
    const loc = locMap.get(row.locationId);
    const parentId = loc?.parentId ?? row.locationId;
    const parent = loc?.parentId ? locMap.get(loc.parentId) : null;
    const groupKey = parentId;
    const groupLabel = parent ? parent.name : (loc?.name ?? row.locationName);

    if (!map.has(groupKey)) {
      map.set(groupKey, { key: groupKey, label: groupLabel, rows: [] });
    }
    map.get(groupKey)!.rows.push(row);
  }

  const groups = Array.from(map.values());
  groups.sort((a, b) => {
    const aOrder = locOrder.get(a.rows[0]?.locationId ?? '') ?? 0;
    const bOrder = locOrder.get(b.rows[0]?.locationId ?? '') ?? 0;
    return aOrder - bOrder;
  });

  return groups;
}

// ── Component ──────────────────────────────────────────────────────────────────

export function TimeBoard({ items, locations, trades, projectStartDate }: TimeBoardProps) {
  const [groupMode, setGroupMode] = useState<GroupMode>('location');
  const [dayWidth, setDayWidth] = useState<DayZoom>(20);
  const [hoveredBar, setHoveredBar] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Trade colors
  const tradeColors = useMemo(() => {
    const palette = ['#6366f1','#10b981','#f59e0b','#ef4444','#8b5cf6','#06b6d4','#f97316','#ec4899','#14b8a6','#84cc16'];
    const map = new Map<string, string>();
    trades.forEach((t, i) => map.set(t.id, palette[i % palette.length]));
    return map;
  }, [trades]);

  // Build rows → pack lanes → group
  const rawRows = useMemo(() => buildRows(items), [items]);
  const packedRows = useMemo(() => packRows(rawRows), [rawRows]);
  const groups = useMemo(() => groupRows(packedRows, groupMode, locations), [packedRows, groupMode, locations]);

  // Horizon
  const horizon = useMemo(() => {
    if (items.length === 0) return 0;
    return Math.max(...items.map(i => i.endOffsetDays)) + 1;
  }, [items]);

  // Total rows count
  const totalRows = useMemo(() => groups.reduce((s, g) => s + g.rows.length, 0), [groups]);

  // Constants
  const GROUP_H = 28;
  const HEADER_H = 52;
  const LEFT_W = 320;
  const timelineWidth = horizon * dayWidth;

  // Date labels every 5 or 10 days
  const dateLabels = useMemo(() => {
    if (!projectStartDate) return [];
    const start = new Date(projectStartDate + 'T00:00:00');
    const labels: { day: number; label: string }[] = [];
    const step = dayWidth >= 20 ? 5 : 10;
    for (let d = 0; d <= horizon; d += step) {
      const dt = new Date(start);
      dt.setDate(dt.getDate() + d);
      labels.push({
        day: d,
        label: `${String(dt.getMonth() + 1).padStart(2, '0')}/${String(dt.getDate()).padStart(2, '0')}`,
      });
    }
    return labels;
  }, [projectStartDate, horizon, dayWidth]);

  // Contrast text helper
  const contrastText = useCallback((hex: string): string => {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.55 ? '#1a1a1a' : '#ffffff';
  }, []);

  if (items.length === 0) return null;

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <div>
      {/* Controls */}
      <div style={ST.controls}>
        <div style={ST.controlGroup}>
          <span style={ST.controlLabel}>Group</span>
          <div style={ST.segmented}>
            {(['location', 'train'] as GroupMode[]).map(m => (
              <button
                key={m}
                style={m === groupMode ? { ...ST.segBtn, ...ST.segBtnActive } : ST.segBtn}
                onClick={() => setGroupMode(m)}
              >
                {m === 'location' ? 'By Location' : 'By Train'}
              </button>
            ))}
          </div>
        </div>
        <div style={ST.controlGroup}>
          <span style={ST.controlLabel}>Zoom</span>
          <div style={ST.segmented}>
            {([12, 20, 32] as DayZoom[]).map(z => (
              <button
                key={z}
                style={z === dayWidth ? { ...ST.segBtn, ...ST.segBtnActive } : ST.segBtn}
                onClick={() => setDayWidth(z)}
              >
                {z === 12 ? 'S' : z === 20 ? 'M' : 'L'}
              </button>
            ))}
          </div>
        </div>
        <span style={ST.statLabel}>
          {totalRows} rows · {items.length} tasks · {horizon} days
        </span>
      </div>

      {/* Legend */}
      <div style={ST.legend}>
        {trades.map(t => {
          const color = tradeColors.get(t.id) ?? '#6b7280';
          return (
            <div key={t.id} style={ST.legendItem}>
              <div style={{ ...ST.legendSwatch, background: color }} />
              <span style={ST.legendText}>{t.code} — {t.name}</span>
            </div>
          );
        })}
      </div>

      {/* Board container */}
      <div style={ST.boardOuter}>
        {/* ── Left column (sticky) ── */}
        <div style={{ ...ST.leftCol, width: LEFT_W }}>
          <div style={{ ...ST.leftHeader, height: HEADER_H }}>
            <span style={ST.leftHeaderText}>Location</span>
            <span style={{ ...ST.leftHeaderText, textAlign: 'right' as const }}>Sequence</span>
          </div>
          <div style={ST.leftBody} className="timeboard-left-scroll">
            {groups.map(group => (
              <div key={group.key}>
                <div style={{ ...ST.groupHeader, height: GROUP_H }}>
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" style={{ flexShrink: 0, opacity: 0.5 }}>
                    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                  </svg>
                  <span style={ST.groupLabel}>{group.label}</span>
                </div>
                {group.rows.map(row => (
                  <div
                    key={row.key}
                    style={{
                      ...ST.leftRow,
                      height: row.rowHeight,
                      minHeight: row.rowHeight,
                    }}
                  >
                    <div style={ST.leftRowLoc}>
                      {row.locationCode && <span style={ST.locCode}>{row.locationCode}</span>}
                      <span style={ST.locName}>{row.locationName}</span>
                    </div>
                    <span style={ST.seqName}>{row.sequenceName}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>

        {/* ── Timeline area (scrollable) ── */}
        <div
          ref={scrollRef}
          style={ST.timeArea}
          className="timeboard-time-scroll"
          onScroll={(e) => {
            const leftBody = e.currentTarget.parentElement?.querySelector('.timeboard-left-scroll') as HTMLElement | null;
            if (leftBody) leftBody.scrollTop = e.currentTarget.scrollTop;
          }}
        >
          {/* Timeline header */}
          <div style={{ ...ST.timeHeader, height: HEADER_H, width: timelineWidth }}>
            <div style={ST.dayRow}>
              {dateLabels.map(dl => (
                <div
                  key={dl.day}
                  style={{
                    position: 'absolute',
                    left: dl.day * dayWidth,
                    fontSize: 10,
                    color: '#94a3b8',
                    fontWeight: 600,
                    fontFamily: 'var(--font-mono)',
                    whiteSpace: 'nowrap',
                    top: 2,
                  }}
                >
                  D{dl.day}
                </div>
              ))}
            </div>
            <div style={ST.dateRow}>
              {dateLabels.map(dl => (
                <div
                  key={dl.day}
                  style={{
                    position: 'absolute',
                    left: dl.day * dayWidth,
                    fontSize: 9,
                    color: '#b0b8c4',
                    fontFamily: 'var(--font-mono)',
                    whiteSpace: 'nowrap',
                    top: 0,
                  }}
                >
                  {dl.label}
                </div>
              ))}
            </div>
          </div>

          {/* Rows area with grid lines */}
          <div
            style={{
              width: timelineWidth,
              position: 'relative',
              backgroundImage: `repeating-linear-gradient(90deg, var(--c-gray-200) 0px, var(--c-gray-200) 1px, transparent 1px, transparent ${dayWidth}px)`,
              backgroundSize: `${dayWidth}px 100%`,
            }}
          >
            {/* 5-day major gridlines */}
            <div
              style={{
                position: 'absolute',
                inset: 0,
                pointerEvents: 'none',
                backgroundImage: `repeating-linear-gradient(90deg, var(--c-gray-300) 0px, var(--c-gray-300) 1px, transparent 1px, transparent ${dayWidth * 5}px)`,
                backgroundSize: `${dayWidth * 5}px 100%`,
                zIndex: 0,
              }}
            />

            {groups.map(group => (
              <div key={group.key}>
                {/* Group header spacer */}
                <div style={{ height: GROUP_H, borderBottom: '1px solid var(--c-gray-200)', background: 'var(--c-gray-50)' }} />
                {/* Rows with lane-packed bars */}
                {group.rows.map((row, ri) => (
                  <div
                    key={row.key}
                    style={{
                      height: row.rowHeight,
                      minHeight: row.rowHeight,
                      position: 'relative',
                      borderBottom: '1px solid var(--c-gray-100)',
                      background: ri % 2 === 0 ? 'transparent' : 'rgba(0,0,0,0.015)',
                    }}
                  >
                    {/* Lane separator lines (subtle) for multi-lane rows */}
                    {row.laneCount > 1 && Array.from({ length: row.laneCount - 1 }, (_, li) => (
                      <div
                        key={`lane-sep-${li}`}
                        style={{
                          position: 'absolute',
                          left: 0,
                          right: 0,
                          top: ROW_PAD_Y + (li + 1) * LANE_HEIGHT,
                          height: 1,
                          background: 'var(--c-gray-100)',
                          pointerEvents: 'none',
                          zIndex: 0,
                        }}
                      />
                    ))}

                    {/* Bars */}
                    {row.bars.map(bar => {
                      const color = tradeColors.get(bar.tradeId) ?? '#6b7280';
                      const x = bar.startDay * dayWidth;
                      const w = Math.max(bar.durationDays * dayWidth - 1, 3);
                      const top = ROW_PAD_Y + bar.lane * LANE_HEIGHT;
                      const isHovered = hoveredBar === bar.id;

                      return (
                        <div
                          key={bar.id}
                          onMouseEnter={() => setHoveredBar(bar.id)}
                          onMouseLeave={() => setHoveredBar(null)}
                          title={`${bar.taskName}\n${bar.tradeName} (${bar.tradeCode})\nD${bar.startDay}–D${bar.endDay} (${bar.durationDays}d)\n${bar.startDate} → ${bar.endDate}\n${bar.crewDemand} crew`}
                          style={{
                            position: 'absolute',
                            left: x,
                            top,
                            width: w,
                            height: BAR_HEIGHT,
                            background: color,
                            borderRadius: 3,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            overflow: 'hidden',
                            cursor: 'default',
                            zIndex: isHovered ? 10 : 1,
                            boxShadow: isHovered
                              ? `0 2px 8px rgba(0,0,0,0.25), 0 0 0 2px ${color}`
                              : '0 1px 2px rgba(0,0,0,0.15)',
                            transform: isHovered ? 'scale(1.03)' : undefined,
                            transition: 'box-shadow 0.1s, transform 0.1s',
                          }}
                        >
                          {w > 30 && (
                            <span
                              style={{
                                fontSize: w > 60 ? 10 : 8,
                                fontWeight: 700,
                                color: contrastText(color),
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                padding: '0 3px',
                                letterSpacing: '0.02em',
                              }}
                            >
                              {w > 80 ? bar.taskName : bar.tradeCode}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const ST: Record<string, React.CSSProperties> = {
  controls: {
    display: 'flex',
    alignItems: 'center',
    gap: 16,
    flexWrap: 'wrap',
    marginBottom: 12,
  },
  controlGroup: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
  },
  controlLabel: {
    fontSize: 11,
    fontWeight: 700,
    color: 'var(--c-gray-500)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.05em',
  },
  segmented: {
    display: 'flex',
    border: '1px solid var(--c-gray-200)',
    borderRadius: 6,
    overflow: 'hidden',
  },
  segBtn: {
    padding: '4px 10px',
    fontSize: 11,
    fontWeight: 600,
    border: 'none',
    background: 'var(--c-white)',
    color: 'var(--c-gray-600)',
    cursor: 'pointer',
    borderRight: '1px solid var(--c-gray-200)',
    fontFamily: 'var(--font-sans)',
  },
  segBtnActive: {
    background: 'var(--c-primary-600)',
    color: '#fff',
  },
  statLabel: {
    fontSize: 11,
    color: 'var(--c-gray-400)',
    marginLeft: 'auto',
    fontFamily: 'var(--font-mono)',
  },

  legend: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 12,
    marginBottom: 12,
    padding: '8px 14px',
    background: 'var(--c-white)',
    border: '1px solid var(--c-gray-200)',
    borderRadius: 'var(--radius-lg)',
  },
  legendItem: { display: 'flex', alignItems: 'center', gap: 5 },
  legendSwatch: { width: 12, height: 12, borderRadius: 2, flexShrink: 0 },
  legendText: { fontSize: 'var(--text-sm)', fontWeight: 500, color: 'var(--c-gray-700)' },

  boardOuter: {
    display: 'flex',
    border: '1px solid var(--c-gray-300)',
    borderRadius: 'var(--radius-lg)',
    overflow: 'hidden',
    background: 'var(--c-white)',
    maxHeight: 700,
  },

  leftCol: {
    flexShrink: 0,
    borderRight: '2px solid var(--c-gray-300)',
    display: 'flex',
    flexDirection: 'column' as const,
    background: 'var(--c-gray-50)',
    zIndex: 20,
  },
  leftHeader: {
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    padding: '0 10px 6px',
    background: '#1e293b',
    color: 'rgba(255,255,255,0.8)',
    fontSize: 10,
    fontWeight: 700,
    textTransform: 'uppercase' as const,
    letterSpacing: '0.06em',
    borderBottom: '2px solid #475569',
    flexShrink: 0,
  },
  leftHeaderText: {
    flex: 1,
  },
  leftBody: {
    overflow: 'hidden',
    flex: 1,
  },
  groupHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '0 10px',
    background: 'var(--c-gray-100)',
    borderBottom: '1px solid var(--c-gray-200)',
  },
  groupLabel: {
    fontSize: 11,
    fontWeight: 700,
    color: 'var(--c-gray-700)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.03em',
  },
  leftRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '0 10px',
    borderBottom: '1px solid var(--c-gray-100)',
    gap: 8,
  },
  leftRowLoc: {
    display: 'flex',
    alignItems: 'center',
    gap: 5,
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
  },
  locCode: {
    fontFamily: 'var(--font-mono)',
    fontSize: 10,
    fontWeight: 700,
    color: 'var(--c-primary-600)',
    background: 'var(--c-primary-50)',
    padding: '1px 4px',
    borderRadius: 3,
    flexShrink: 0,
  },
  locName: {
    fontSize: 12,
    fontWeight: 600,
    color: 'var(--c-gray-800)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap' as const,
  },
  seqName: {
    fontSize: 10,
    color: 'var(--c-gray-400)',
    flexShrink: 0,
    maxWidth: 100,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap' as const,
  },

  timeArea: {
    flex: 1,
    overflow: 'auto',
  },
  timeHeader: {
    position: 'sticky' as const,
    top: 0,
    zIndex: 15,
    background: '#1e293b',
    borderBottom: '2px solid #475569',
    display: 'flex',
    flexDirection: 'column' as const,
    justifyContent: 'flex-end',
  },
  dayRow: {
    position: 'relative' as const,
    height: 20,
    marginLeft: 2,
  },
  dateRow: {
    position: 'relative' as const,
    height: 16,
    marginLeft: 2,
    marginBottom: 2,
  },
};
