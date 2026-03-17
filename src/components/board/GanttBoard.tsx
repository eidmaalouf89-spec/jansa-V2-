// src/components/board/GanttBoard.tsx – Gantt-style timeline board with SVG link overlay
// Rows = activities grouped by location (or train), bars positioned by startOffsetDays/endOffsetDays.
// Click to select. SVG layer draws relationship connectors.

import { useState, useMemo, useRef, useCallback } from 'react';
import type { ScheduledTask, Relationship, ActivityInstance } from '../../engine/types';
import type { Project } from '../../core/model';
import { LinkOverlay, type BarRect } from './LinkOverlay';
import { ActivityDetailsPanel, type PendingTaskEdit, type PendingRelEdit } from './ActivityDetailsPanel';
import { AssignRelationshipModal } from '../modals/AssignRelationshipModal';
import type { DepType } from '../../engine/types';

type GroupBy = 'location' | 'train';

interface Props {
  items: ScheduledTask[];
  activities: ActivityInstance[];
  relationships: Relationship[];
  drivingPredsByActivity: Record<string, string[]>;
  drivingSuccsByActivity: Record<string, string[]>;
  project: Project;
  tradeColors: Map<string, string>;
  onProjectSave: (p: Project) => void;
}

// ── Constants ────────────────────────────────────────────────────────────────
const ROW_HEIGHT = 32;
const BAR_HEIGHT = 22;
const BAR_VPAD = (ROW_HEIGHT - BAR_HEIGHT) / 2;
const HEADER_WIDTH = 200;
const MIN_PX_PER_DAY = 18;
const MAX_PX_PER_DAY = 60;
const DEFAULT_PX_PER_DAY = 28;

export function GanttBoard({
  items,
  activities,
  relationships,
  drivingPredsByActivity,
  drivingSuccsByActivity,
  project,
  tradeColors,
  onProjectSave,
}: Props) {
  const [groupBy, setGroupBy] = useState<GroupBy>('location');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showLinks, setShowLinks] = useState(true);
  const [pxPerDay, setPxPerDay] = useState(DEFAULT_PX_PER_DAY);
  const [assignModal, setAssignModal] = useState<{ direction: 'pred' | 'succ' } | null>(null);
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  // ── Grouped rows ───────────────────────────────────────────────────────
  const { rows, horizonDays } = useMemo(() => {
    if (items.length === 0) return { rows: [] as { groupLabel: string; items: ScheduledTask[] }[], horizonDays: 0 };

    let maxDay = 0;
    for (const it of items) {
      if (it.endOffsetDays > maxDay) maxDay = it.endOffsetDays;
    }

    const grouped = new Map<string, { label: string; items: ScheduledTask[] }>();

    if (groupBy === 'location') {
      // Pre-seed the Map in program-path order so row ordering is canonical
      // (follows locationPathIds, not insertion order from startDate sort).
      const locLabelMap = new Map<string, string>();
      for (const loc of project.locations) {
        locLabelMap.set(loc.id, `${loc.code || ''} ${loc.name}`.trim());
      }
      for (const prog of project.programs) {
        for (const locId of prog.locationPathIds) {
          if (!grouped.has(locId)) {
            grouped.set(locId, { label: locLabelMap.get(locId) || locId, items: [] });
          }
        }
      }
      for (const it of items) {
        const key = it.locationId;
        if (!grouped.has(key)) grouped.set(key, { label: `${it.locationCode || ''} ${it.locationName}`.trim(), items: [] });
        grouped.get(key)!.items.push(it);
      }
    } else {
      for (const it of items) {
        const key = it.trainId;
        if (!grouped.has(key)) grouped.set(key, { label: it.trainName, items: [] });
        grouped.get(key)!.items.push(it);
      }
    }

    // Sort items within each group by start offset
    const rows: { groupLabel: string; items: ScheduledTask[] }[] = [];
    for (const [, val] of grouped) {
      if (val.items.length === 0) continue; // skip pre-seeded but unused locations
      val.items.sort((a, b) => a.startOffsetDays - b.startOffsetDays || a.trainName.localeCompare(b.trainName));
      rows.push({ groupLabel: val.label, items: val.items });
    }

    return { rows, horizonDays: maxDay + 2 };
  }, [items, groupBy]);

  // ── Flat row list for rendering ─────────────────────────────────────────
  const flatRows = useMemo(() => {
    const flat: ({ type: 'group'; label: string } | { type: 'item'; item: ScheduledTask })[] = [];
    for (const group of rows) {
      flat.push({ type: 'group', label: group.groupLabel });
      for (const it of group.items) {
        flat.push({ type: 'item', item: it });
      }
    }
    return flat;
  }, [rows]);

  // ── Bar rectangles for link overlay ─────────────────────────────────────
  const barRects = useMemo(() => {
    const map = new Map<string, BarRect>();
    let rowIdx = 0;
    for (const frow of flatRows) {
      if (frow.type === 'group') {
        rowIdx++;
        continue;
      }
      const it = frow.item;
      const x = HEADER_WIDTH + it.startOffsetDays * pxPerDay;
      const w = Math.max(it.durationDays * pxPerDay, 4);
      const y = rowIdx * ROW_HEIGHT + ROW_HEIGHT / 2;
      map.set(it.id, { actId: it.id, x, w, y, row: rowIdx });
      rowIdx++;
    }
    return map;
  }, [flatRows, pxPerDay]);

  const totalHeight = flatRows.length * ROW_HEIGHT + 20;
  const totalWidth = HEADER_WIDTH + horizonDays * pxPerDay + 40;

  // ── GoTo handler ────────────────────────────────────────────────────────
  const handleGoTo = useCallback((actId: string) => {
    setSelectedId(actId);
    const bar = barRects.get(actId);
    if (bar && scrollRef.current) {
      scrollRef.current.scrollTo({
        left: Math.max(0, bar.x - HEADER_WIDTH - 40),
        top: Math.max(0, bar.y - 100),
        behavior: 'smooth',
      });
    }
  }, [barRects]);

  // ── Edit handlers ──────────────────────────────────────────────────────
  const handleTaskEdit = useCallback((edit: PendingTaskEdit, scope: 'instance' | 'train') => {
    if (!selectedId) return;
    const item = items.find(i => i.id === selectedId);
    if (!item) return;

    const train = project.taktTrains.find(t => t.id === item.trainId);
    if (!train) return;
    const trainIdx = project.taktTrains.indexOf(train);

    const updatedTrains = [...project.taktTrains];
    const updatedTrain = { ...train, updatedAt: new Date().toISOString() };

    if (scope === 'instance') {
      // Instance-only: write to taskOverrides keyed by `${locationId}__${taskId}`
      const key = `${item.locationId}__${item.taskId}`;
      const overrides = { ...(updatedTrain.taskOverrides ?? {}) };
      overrides[key] = { ...(overrides[key] ?? {}), ...edit };
      updatedTrain.taskOverrides = overrides;
    } else {
      // Whole train: write override for ALL locations × same taskId
      const program = project.programs.find(p => p.id === train.programId);
      if (program) {
        const overrides = { ...(updatedTrain.taskOverrides ?? {}) };
        for (const locId of program.locationPathIds) {
          const key = `${locId}__${item.taskId}`;
          overrides[key] = { ...(overrides[key] ?? {}), ...edit };
        }
        updatedTrain.taskOverrides = overrides;
      }
    }

    updatedTrains[trainIdx] = updatedTrain;
    onProjectSave({
      ...project,
      taktTrains: updatedTrains,
      updatedAt: new Date().toISOString(),
    });
  }, [selectedId, items, project, onProjectSave]);

  const handleRelEdit = useCallback((edit: PendingRelEdit, scope: 'instance' | 'train') => {
    if (!selectedId) return;
    const item = items.find(i => i.id === selectedId);
    if (!item) return;

    const train = project.taktTrains.find(t => t.id === item.trainId);
    if (!train) return;
    const trainIdx = project.taktTrains.indexOf(train);

    const updatedTrains = [...project.taktTrains];
    const updatedTrain = { ...train, updatedAt: new Date().toISOString() };

    if (edit.action === 'remove' && edit.fromTaskId && edit.toTaskId) {
      if (scope === 'instance' && edit.locationId) {
        const key = `${edit.locationId}__${edit.fromTaskId}__${edit.toTaskId}`;
        const overrides = { ...(updatedTrain.instanceLinkOverrides ?? {}) };
        overrides[key] = { disabled: true };
        updatedTrain.instanceLinkOverrides = overrides;
      } else {
        const key = `${edit.fromTaskId}__${edit.toTaskId}`;
        const overrides = { ...(updatedTrain.linkOverrides ?? {}) };
        overrides[key] = { disabled: true };
        updatedTrain.linkOverrides = overrides;
      }
    }

    updatedTrains[trainIdx] = updatedTrain;
    onProjectSave({
      ...project,
      taktTrains: updatedTrains,
      updatedAt: new Date().toISOString(),
    });
  }, [selectedId, items, project, onProjectSave]);

  // ── Assign relationship ─────────────────────────────────────────────────
  const handleAssignComplete = useCallback((
    targetActId: string,
    relType: DepType,
    lagDays: number,
    _scope: 'instance' | 'train',
  ) => {
    if (!selectedId || !assignModal) return;
    const item = items.find(i => i.id === selectedId);
    const targetItem = items.find(i => i.id === targetActId);
    if (!item || !targetItem) return;

    // Determine fromTaskId/toTaskId based on direction
    let fromTaskId: string, toTaskId: string;
    if (assignModal.direction === 'pred') {
      fromTaskId = targetItem.taskId;
      toTaskId = item.taskId;
    } else {
      fromTaskId = item.taskId;
      toTaskId = targetItem.taskId;
    }

    // Add a link to the sequence model
    const train = project.taktTrains.find(t => t.id === item.trainId);
    if (!train) return;

    const sequence = project.sequences.find(s => s.id === train.sequenceId);
    if (!sequence) return;
    const seqIdx = project.sequences.indexOf(sequence);

    const newLink = {
      id: crypto.randomUUID(),
      sequenceId: sequence.id,
      fromTaskId,
      toTaskId,
      type: relType as 'FS' | 'SS' | 'FF' | 'SF',
      lagDays,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    // Check if this link already exists
    const exists = sequence.links.some(l => l.fromTaskId === fromTaskId && l.toTaskId === toTaskId);
    if (exists) return;

    const updatedSequences = [...project.sequences];
    updatedSequences[seqIdx] = {
      ...sequence,
      links: [...sequence.links, newLink],
      updatedAt: new Date().toISOString(),
    };

    onProjectSave({
      ...project,
      sequences: updatedSequences,
      updatedAt: new Date().toISOString(),
    });
  }, [selectedId, assignModal, items, project, onProjectSave]);

  // ── Zoom ────────────────────────────────────────────────────────────────
  const zoomIn  = () => setPxPerDay(p => Math.min(MAX_PX_PER_DAY, p + 4));
  const zoomOut = () => setPxPerDay(p => Math.max(MIN_PX_PER_DAY, p - 4));

  // ── Day grid lines ──────────────────────────────────────────────────────
  const dayMarkers = useMemo(() => {
    const markers: number[] = [];
    const step = pxPerDay >= 30 ? 1 : pxPerDay >= 20 ? 5 : 10;
    for (let d = 0; d <= horizonDays; d += step) {
      markers.push(d);
    }
    return markers;
  }, [horizonDays, pxPerDay]);

  // ── Color helper ────────────────────────────────────────────────────────
  function lighten(hex: string, amount: number): string {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    const nr = Math.min(255, Math.round(r + (255 - r) * amount));
    const ng = Math.min(255, Math.round(g + (255 - g) * amount));
    const nb = Math.min(255, Math.round(b + (255 - b) * amount));
    return `#${nr.toString(16).padStart(2, '0')}${ng.toString(16).padStart(2, '0')}${nb.toString(16).padStart(2, '0')}`;
  }

  const selectedItem = items.find(i => i.id === selectedId) ?? null;
  const PANEL_MIN = 120;
  const PANEL_MAX = 400;
  const PANEL_DEFAULT = 180;
  const PANEL_COLLAPSED_HEIGHT = 28;
  const [userPanelH, setUserPanelH] = useState(PANEL_DEFAULT);
  const panelHeight = panelCollapsed ? PANEL_COLLAPSED_HEIGHT : userPanelH;

  // Drag-to-resize handler for the panel top edge
  const onResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = userPanelH;
    const onMove = (ev: MouseEvent) => {
      const delta = startY - ev.clientY; // dragging up = larger panel
      setUserPanelH(Math.max(PANEL_MIN, Math.min(PANEL_MAX, startH + delta)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [userPanelH]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      {/* ── Toolbar ── */}
      <div style={G.toolbar}>
        <div style={G.toolGroup}>
          <span style={G.toolLabel}>Group</span>
          <select value={groupBy} onChange={e => setGroupBy(e.target.value as GroupBy)} style={G.toolSelect}>
            <option value="location">By Location</option>
            <option value="train">By Train</option>
          </select>
        </div>
        <div style={G.toolGroup}>
          <label style={G.toolLabel}>
            <input
              type="checkbox"
              checked={showLinks}
              onChange={e => setShowLinks(e.target.checked)}
              style={{ marginRight: 4 }}
            />
            Links
          </label>
        </div>
        <div style={G.toolGroup}>
          <button style={G.zoomBtn} onClick={zoomOut} title="Zoom out">−</button>
          <span style={G.zoomLabel}>{pxPerDay}px/d</span>
          <button style={G.zoomBtn} onClick={zoomIn} title="Zoom in">+</button>
        </div>
      </div>

      {/* ── Gantt Area ── */}
      <div
        ref={scrollRef}
        style={G.scrollArea}
        onClick={(e) => {
          // Deselect on background click
          if ((e.target as HTMLElement).dataset?.bar !== 'true') {
            // Don't deselect if clicking inside the details panel
          }
        }}
      >
        <div style={{ position: 'relative', width: totalWidth, height: totalHeight, minWidth: '100%' }}>
          {/* Day grid lines */}
          <svg style={{ position: 'absolute', top: 0, left: 0, width: totalWidth, height: totalHeight, pointerEvents: 'none' }}>
            {dayMarkers.map(d => {
              const x = HEADER_WIDTH + d * pxPerDay;
              return (
                <g key={d}>
                  <line
                    x1={x} y1={0} x2={x} y2={totalHeight}
                    stroke="var(--c-gray-100)"
                    strokeWidth={d % 5 === 0 ? 1 : 0.5}
                  />
                  {(d % 5 === 0 || pxPerDay >= 30) && (
                    <text x={x + 2} y={12} fill="var(--c-gray-400)" fontSize={9} fontFamily="var(--font-mono)">
                      D{d}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>

          {/* Rows */}
          {flatRows.map((frow, idx) => {
            const y = idx * ROW_HEIGHT;

            if (frow.type === 'group') {
              return (
                <div
                  key={`grp-${frow.label}-${idx}`}
                  style={{
                    ...G.groupRow,
                    top: y,
                    width: totalWidth,
                  }}
                >
                  <div style={G.groupLabel}>{frow.label}</div>
                </div>
              );
            }

            const it = frow.item;
            const isSelected = it.id === selectedId;
            const barX = HEADER_WIDTH + it.startOffsetDays * pxPerDay;
            const barW = Math.max(it.durationDays * pxPerDay, 4);
            const color = tradeColors.get(it.tradeId) ?? '#6b7280';
            const bg = isSelected ? color : lighten(color, 0.65);
            const border = isSelected ? color : lighten(color, 0.3);
            const textColor = isSelected ? '#fff' : 'var(--c-gray-800)';

            return (
              <div
                key={it.id}
                style={{
                  ...G.itemRow,
                  top: y,
                  width: totalWidth,
                  background: isSelected ? 'var(--c-primary-50)' : idx % 2 === 0 ? 'transparent' : 'rgba(0,0,0,0.015)',
                }}
              >
                {/* Row label */}
                <div style={G.rowLabel}>
                  <span style={G.rowLabelText}>
                    {groupBy === 'location' ? `${it.trainName} / ${it.taskName}` : `${it.locationName} / ${it.taskName}`}
                  </span>
                </div>

                {/* Bar */}
                <div
                  data-bar="true"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedId(prev => prev === it.id ? null : it.id);
                  }}
                  style={{
                    position: 'absolute',
                    left: barX,
                    top: BAR_VPAD,
                    width: barW,
                    height: BAR_HEIGHT,
                    background: bg,
                    border: `1px solid ${border}`,
                    borderRadius: 3,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 10,
                    fontWeight: 600,
                    color: textColor,
                    overflow: 'hidden',
                    whiteSpace: 'nowrap',
                    boxShadow: isSelected ? `0 0 0 2px ${color}, 0 2px 8px rgba(0,0,0,0.15)` : undefined,
                    zIndex: isSelected ? 5 : 1,
                    transition: 'box-shadow 0.12s ease',
                  }}
                  title={`${it.taskName}\n${it.locationName} · ${it.trainName}\n${it.tradeCode} · ${it.crewDemand}c · ${it.durationDays}d\n${it.startDate} → ${it.endDate}`}
                >
                  {barW > 40 && (
                    <span style={{ padding: '0 4px', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {it.tradeCode} {it.durationDays}d
                    </span>
                  )}
                </div>
              </div>
            );
          })}

          {/* SVG Link Overlay */}
          <LinkOverlay
            relationships={relationships}
            barRects={barRects}
            selectedId={selectedId}
            drivingPredsByActivity={drivingPredsByActivity}
            drivingSuccsByActivity={drivingSuccsByActivity}
            pxPerDay={pxPerDay}
            width={totalWidth}
            height={totalHeight}
            visible={showLinks}
          />
        </div>
      </div>

      {/* ── Details Panel (docked to bottom) ── */}
      {!panelCollapsed && (
        <div
          onMouseDown={onResizeStart}
          style={{
            height: 5, cursor: 'ns-resize', flexShrink: 0,
            background: 'var(--c-gray-200)',
            transition: 'background 0.15s',
          }}
          onMouseEnter={e => (e.currentTarget.style.background = 'var(--c-primary-400)')}
          onMouseLeave={e => (e.currentTarget.style.background = 'var(--c-gray-200)')}
        />
      )}
      <div style={{ flex: `0 0 ${panelHeight}px`, height: panelHeight, overflow: 'hidden' }}>
        <ActivityDetailsPanel
          selectedId={selectedId}
          items={items}
          activities={activities}
          relationships={relationships}
          project={project}
          drivingPredsByActivity={drivingPredsByActivity}
          drivingSuccsByActivity={drivingSuccsByActivity}
          onGoTo={handleGoTo}
          onTaskEdit={handleTaskEdit}
          onRelEdit={handleRelEdit}
          onAssignRel={(direction) => setAssignModal({ direction })}
          collapsed={panelCollapsed}
          onToggleCollapse={() => setPanelCollapsed(c => !c)}
        />
      </div>

      {/* ── Assign Modal ── */}
      {assignModal && selectedItem && (
        <AssignRelationshipModal
          direction={assignModal.direction}
          selectedItem={selectedItem}
          allItems={items}
          onAssign={handleAssignComplete}
          onClose={() => setAssignModal(null)}
        />
      )}
    </div>
  );
}

// ─── Styles ─────────────────────────────────────────────────────────────────

const G: Record<string, React.CSSProperties> = {
  toolbar: {
    display: 'flex',
    alignItems: 'center',
    gap: 16,
    padding: '6px 12px',
    borderBottom: '1px solid var(--c-gray-200)',
    background: 'var(--c-gray-25)',
    fontSize: 'var(--text-sm)',
    flexShrink: 0,
  },
  toolGroup: { display: 'flex', alignItems: 'center', gap: 6 },
  toolLabel: { fontWeight: 600, fontSize: 'var(--text-xs)', color: 'var(--c-gray-500)' },
  toolSelect: {
    padding: '3px 8px',
    border: '1px solid var(--c-gray-200)',
    borderRadius: 'var(--radius-sm)',
    fontSize: 'var(--text-sm)',
    fontFamily: 'var(--font-sans)',
    cursor: 'pointer',
  },
  zoomBtn: {
    width: 24, height: 24,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    border: '1px solid var(--c-gray-200)',
    borderRadius: 'var(--radius-sm)',
    background: 'var(--c-white)',
    cursor: 'pointer',
    fontWeight: 700,
    fontSize: 14,
    color: 'var(--c-gray-600)',
  },
  zoomLabel: {
    fontFamily: 'var(--font-mono)',
    fontSize: 10,
    color: 'var(--c-gray-400)',
    minWidth: 40,
    textAlign: 'center' as const,
  },

  scrollArea: {
    flex: 1,
    overflow: 'auto',
    position: 'relative' as const,
    background: 'var(--c-white)',
    minHeight: 0,
  },

  groupRow: {
    position: 'absolute' as const,
    left: 0,
    height: ROW_HEIGHT,
    display: 'flex',
    alignItems: 'center',
    background: 'var(--c-gray-100)',
    borderBottom: '1px solid var(--c-gray-200)',
    zIndex: 2,
  },
  groupLabel: {
    position: 'sticky' as const,
    left: 0,
    padding: '0 12px',
    fontWeight: 700,
    fontSize: 11,
    color: 'var(--c-gray-600)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.04em',
    background: 'var(--c-gray-100)',
    zIndex: 3,
    width: HEADER_WIDTH,
  },

  itemRow: {
    position: 'absolute' as const,
    left: 0,
    height: ROW_HEIGHT,
    borderBottom: '1px solid var(--c-gray-50)',
  },
  rowLabel: {
    position: 'sticky' as const,
    left: 0,
    width: HEADER_WIDTH,
    height: ROW_HEIGHT,
    display: 'flex',
    alignItems: 'center',
    padding: '0 8px',
    background: 'inherit',
    zIndex: 3,
    borderRight: '1px solid var(--c-gray-200)',
  },
  rowLabelText: {
    fontSize: 10,
    fontWeight: 500,
    color: 'var(--c-gray-600)',
    overflow: 'hidden' as const,
    textOverflow: 'ellipsis' as const,
    whiteSpace: 'nowrap' as const,
  },
};
