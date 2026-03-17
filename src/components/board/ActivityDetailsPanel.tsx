// src/components/board/ActivityDetailsPanel.tsx – Primavera-style bottom panel
// Shows General + Relationships tabs for the selected activity instance.

import { useState, useMemo, useCallback } from 'react';
import type { ScheduledTask, Relationship, ActivityInstance } from '../../engine/types';
import type { Project } from '../../core/model';

// ─── Types ─────────────────────────────────────────────────────────────────

type Tab = 'general' | 'relationships';

interface RelRow {
  relId: string;
  activityId: string;
  activityName: string;
  type: string;
  lagDays: number;
  reason: string;
  driving: boolean;
}

export interface PendingTaskEdit {
  durationDays?: number;
  crewDemand?: number;
  tradeId?: string;
}

export interface PendingRelEdit {
  action: 'add' | 'remove' | 'modify';
  relId?: string;
  fromTaskId?: string;
  toTaskId?: string;
  locationId?: string;
  type?: string;
  lagDays?: number;
}

interface Props {
  selectedId: string | null;
  items: ScheduledTask[];
  activities: ActivityInstance[];
  relationships: Relationship[];
  project: Project;
  drivingPredsByActivity: Record<string, string[]>;
  drivingSuccsByActivity: Record<string, string[]>;
  onGoTo: (activityId: string) => void;
  onTaskEdit: (edit: PendingTaskEdit, scope: 'instance' | 'train') => void;
  onRelEdit: (edit: PendingRelEdit, scope: 'instance' | 'train') => void;
  onAssignRel: (direction: 'pred' | 'succ') => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

// ─── Component ──────────────────────────────────────────────────────────────

export function ActivityDetailsPanel({
  selectedId,
  items,
  activities,
  relationships,
  project: _project,
  drivingPredsByActivity,
  drivingSuccsByActivity,
  onGoTo,
  onTaskEdit,
  onRelEdit,
  onAssignRel,
  collapsed,
  onToggleCollapse,
}: Props) {
  const [tab, setTab] = useState<Tab>('general');
  const [editMode, setEditMode] = useState(false);
  const [editDur, setEditDur] = useState<number>(0);
  const [editCrew, setEditCrew] = useState<number>(0);

  // ── Selected item and activity ─────────────────────────────────────────
  const selectedItem = useMemo(
    () => items.find(i => i.id === selectedId) ?? null,
    [items, selectedId],
  );

  const selectedAct = useMemo(
    () => activities.find(a => a.id === selectedId) ?? null,
    [activities, selectedId],
  );

  // ── Name lookup for activities ──────────────────────────────────────────
  const actNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const item of items) m.set(item.id, `${item.taskName} @ ${item.locationName}`);
    for (const act of activities) {
      if (!m.has(act.id)) m.set(act.id, act.name);
    }
    return m;
  }, [items, activities]);

  // ── Predecessors and Successors ─────────────────────────────────────────
  const predecessors = useMemo((): RelRow[] => {
    if (!selectedId) return [];
    const drivingSet = new Set(drivingPredsByActivity[selectedId] ?? []);
    return relationships
      .filter(r => r.toId === selectedId)
      .map(r => ({
        relId: r.id,
        activityId: r.fromId,
        activityName: actNameMap.get(r.fromId) ?? r.fromId,
        type: r.type,
        lagDays: r.lagDays,
        reason: r.reason,
        driving: drivingSet.has(r.id),
      }));
  }, [selectedId, relationships, actNameMap, drivingPredsByActivity]);

  const successors = useMemo((): RelRow[] => {
    if (!selectedId) return [];
    const drivingSet = new Set(drivingSuccsByActivity[selectedId] ?? []);
    return relationships
      .filter(r => r.fromId === selectedId)
      .map(r => ({
        relId: r.id,
        activityId: r.toId,
        activityName: actNameMap.get(r.toId) ?? r.toId,
        type: r.type,
        lagDays: r.lagDays,
        reason: r.reason,
        driving: drivingSet.has(r.id),
      }));
  }, [selectedId, relationships, actNameMap, drivingSuccsByActivity]);

  // ── Edit helpers ────────────────────────────────────────────────────────
  const startEdit = useCallback(() => {
    if (selectedItem) {
      setEditDur(selectedItem.durationDays);
      setEditCrew(selectedItem.crewDemand);
      setEditMode(true);
    }
  }, [selectedItem]);

  const cancelEdit = useCallback(() => {
    setEditMode(false);
  }, []);

  const handleSaveEdit = useCallback((scope: 'instance' | 'train') => {
    if (!selectedItem) return;
    const edit: PendingTaskEdit = {};
    if (editDur !== selectedItem.durationDays) edit.durationDays = editDur;
    if (editCrew !== selectedItem.crewDemand) edit.crewDemand = editCrew;
    if (Object.keys(edit).length > 0) {
      onTaskEdit(edit, scope);
    }
    setEditMode(false);
  }, [selectedItem, editDur, editCrew, onTaskEdit]);

  // ── Remove relationship ─────────────────────────────────────────────────
  const handleRemoveRel = useCallback((relId: string, scope: 'instance' | 'train') => {
    const rel = relationships.find(r => r.id === relId);
    if (!rel) return;
    // Find from/to task IDs from activities
    const fromAct = activities.find(a => a.id === rel.fromId);
    const toAct = activities.find(a => a.id === rel.toId);
    onRelEdit({
      action: 'remove',
      relId,
      fromTaskId: fromAct?.taskId ?? undefined,
      toTaskId: toAct?.taskId ?? undefined,
      locationId: selectedAct?.locationId,
    }, scope);
  }, [relationships, activities, selectedAct, onRelEdit]);

  // ── Collapsed state ────────────────────────────────────────────────────
  if (collapsed) {
    return (
      <div style={S.container}>
        <div style={S.collapseBar} onClick={onToggleCollapse}>
          <span style={S.collapseChevron}>{'\u25B2'}</span>
          <span style={S.collapseLabel}>Details Panel</span>
          {selectedItem && (
            <span style={S.collapseMeta}>{selectedItem.taskName} @ {selectedItem.locationName}</span>
          )}
        </div>
      </div>
    );
  }

  // ── No selection ───────────────────────────────────────────────────────
  if (!selectedId || !selectedItem) {
    return (
      <div style={S.container}>
        <div style={S.collapseBar} onClick={onToggleCollapse}>
          <span style={S.collapseChevron}>{'\u25BC'}</span>
          <span style={S.collapseLabel}>Details Panel</span>
        </div>
        <div style={S.empty}>
          <span style={S.emptyIcon}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
          </span>
          Select an activity on the board to view details.
        </div>
      </div>
    );
  }

  return (
    <div style={S.container}>
      {/* ── Collapse bar ── */}
      <div style={S.collapseBar} onClick={onToggleCollapse}>
        <span style={S.collapseChevron}>{'\u25BC'}</span>
        <span style={S.collapseLabel}>Details Panel</span>
      </div>

      {/* ── Header ── */}
      <div style={S.header}>
        <div style={S.headerLeft}>
          <span style={S.headerTitle}>{selectedItem.taskName}</span>
          <span style={S.headerSub}>
            {selectedItem.locationName} &middot; {selectedItem.trainName}
          </span>
        </div>
        <span style={S.headerId}>{selectedItem.id}</span>
      </div>

      {/* ── Tabs ── */}
      <div style={S.tabs}>
        <button
          style={tab === 'general' ? S.tabActive : S.tab}
          onClick={() => setTab('general')}
        >
          General
        </button>
        <button
          style={tab === 'relationships' ? S.tabActive : S.tab}
          onClick={() => setTab('relationships')}
        >
          Relationships ({predecessors.length + successors.length})
        </button>
      </div>

      {/* ── Scrollable body ── */}
      <div style={S.scrollBody}>
      {/* ── General Tab ── */}
      {tab === 'general' && (
        <div style={S.body}>
          {!editMode ? (
            <div style={S.generalGrid}>
              <div style={S.field}>
                <span style={S.fieldLabel}>Duration</span>
                <span style={S.fieldValue}>{selectedItem.durationDays}d</span>
              </div>
              <div style={S.field}>
                <span style={S.fieldLabel}>Crews</span>
                <span style={S.fieldValue}>{selectedItem.crewDemand}</span>
              </div>
              <div style={S.field}>
                <span style={S.fieldLabel}>Trade</span>
                <span style={S.fieldValue}>{selectedItem.tradeCode} — {selectedItem.tradeName}</span>
              </div>
              <div style={S.field}>
                <span style={S.fieldLabel}>Start</span>
                <span style={S.fieldValueMono}>{selectedItem.startDate} (D{selectedItem.startOffsetDays})</span>
              </div>
              <div style={S.field}>
                <span style={S.fieldLabel}>Finish</span>
                <span style={S.fieldValueMono}>{selectedItem.endDate} (D{selectedItem.endOffsetDays})</span>
              </div>
              <div style={S.field}>
                <span style={S.fieldLabel}>Sequence</span>
                <span style={S.fieldValue}>{selectedItem.sequenceName}</span>
              </div>
              <div style={S.field}>
                <span style={S.fieldLabel}>Program</span>
                <span style={S.fieldValue}>{selectedItem.programName}</span>
              </div>
              <div style={{ gridColumn: '1 / -1', marginTop: 8 }}>
                <button style={S.editBtn} onClick={startEdit}>Edit Duration / Crews</button>
              </div>
            </div>
          ) : (
            <div style={S.editForm}>
              <div style={S.editRow}>
                <label style={S.editLabel}>Duration (days)</label>
                <input
                  type="number"
                  min={0}
                  value={editDur}
                  onChange={e => setEditDur(Math.max(0, Number(e.target.value)))}
                  style={S.editInput}
                />
              </div>
              <div style={S.editRow}>
                <label style={S.editLabel}>Crew Demand</label>
                <input
                  type="number"
                  min={0}
                  value={editCrew}
                  onChange={e => setEditCrew(Math.max(0, Number(e.target.value)))}
                  style={S.editInput}
                />
              </div>
              <div style={S.editActions}>
                <button style={S.scopeBtn} onClick={() => handleSaveEdit('instance')}>
                  Apply to this instance
                </button>
                <button style={S.scopeBtnAlt} onClick={() => handleSaveEdit('train')}>
                  Apply to whole train
                </button>
                <button style={S.cancelBtn} onClick={cancelEdit}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Relationships Tab ── */}
      {tab === 'relationships' && (
        <div style={S.body}>
          {/* Predecessors */}
          <div style={S.relSection}>
            <div style={S.relSectionHeader}>
              <span style={S.relSectionTitle}>Predecessors ({predecessors.length})</span>
              <button style={S.assignBtn} onClick={() => onAssignRel('pred')}>+ Assign</button>
            </div>
            {predecessors.length === 0 ? (
              <div style={S.relEmpty}>No predecessors</div>
            ) : (
              <table style={S.relTable}>
                <thead>
                  <tr>
                    <th style={S.relTh}>Activity</th>
                    <th style={S.relTh}>Type</th>
                    <th style={S.relThRight}>Lag</th>
                    <th style={S.relTh}>Driving</th>
                    <th style={S.relTh}>Source</th>
                    <th style={S.relTh}></th>
                  </tr>
                </thead>
                <tbody>
                  {predecessors.map(row => (
                    <tr key={row.relId} style={row.driving ? S.relRowDriving : undefined}>
                      <td style={S.relTd}>
                        <span
                          style={S.relActLink}
                          onClick={() => onGoTo(row.activityId)}
                          title="Go to this activity"
                        >
                          {row.activityName}
                        </span>
                      </td>
                      <td style={S.relTd}><span style={S.typeBadge}>{row.type}</span></td>
                      <td style={S.relTdRight}>{row.lagDays >= 0 ? '+' : ''}{row.lagDays}d</td>
                      <td style={S.relTd}>
                        {row.driving && <span style={S.drivingBadge}>DRIVING</span>}
                      </td>
                      <td style={S.relTd}><span style={S.reasonBadge}>{row.reason}</span></td>
                      <td style={S.relTd}>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button style={S.gotoBtn} onClick={() => onGoTo(row.activityId)} title="Go To">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="9 18 15 12 9 6"/></svg>
                          </button>
                          <button
                            style={S.removeBtn}
                            onClick={() => handleRemoveRel(row.relId, 'instance')}
                            title="Remove (instance)"
                          >
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* Successors */}
          <div style={S.relSection}>
            <div style={S.relSectionHeader}>
              <span style={S.relSectionTitle}>Successors ({successors.length})</span>
              <button style={S.assignBtn} onClick={() => onAssignRel('succ')}>+ Assign</button>
            </div>
            {successors.length === 0 ? (
              <div style={S.relEmpty}>No successors</div>
            ) : (
              <table style={S.relTable}>
                <thead>
                  <tr>
                    <th style={S.relTh}>Activity</th>
                    <th style={S.relTh}>Type</th>
                    <th style={S.relThRight}>Lag</th>
                    <th style={S.relTh}>Driven</th>
                    <th style={S.relTh}>Source</th>
                    <th style={S.relTh}></th>
                  </tr>
                </thead>
                <tbody>
                  {successors.map(row => (
                    <tr key={row.relId} style={row.driving ? S.relRowDriving : undefined}>
                      <td style={S.relTd}>
                        <span
                          style={S.relActLink}
                          onClick={() => onGoTo(row.activityId)}
                          title="Go to this activity"
                        >
                          {row.activityName}
                        </span>
                      </td>
                      <td style={S.relTd}><span style={S.typeBadge}>{row.type}</span></td>
                      <td style={S.relTdRight}>{row.lagDays >= 0 ? '+' : ''}{row.lagDays}d</td>
                      <td style={S.relTd}>
                        {row.driving && <span style={S.drivingBadge}>DRIVEN</span>}
                      </td>
                      <td style={S.relTd}><span style={S.reasonBadge}>{row.reason}</span></td>
                      <td style={S.relTd}>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button style={S.gotoBtn} onClick={() => onGoTo(row.activityId)} title="Go To">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="9 18 15 12 9 6"/></svg>
                          </button>
                          <button
                            style={S.removeBtn}
                            onClick={() => handleRemoveRel(row.relId, 'instance')}
                            title="Remove (instance)"
                          >
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
      </div>{/* end scrollBody */}
    </div>
  );
}

// ─── Styles ─────────────────────────────────────────────────────────────────

const S: Record<string, React.CSSProperties> = {
  container: {
    borderTop: '2px solid var(--c-gray-300)',
    background: 'var(--c-white)',
    display: 'flex',
    flexDirection: 'column' as const,
    overflow: 'hidden',
    fontSize: 'var(--text-sm)',
    height: '100%',
  },
  collapseBar: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '4px 16px',
    background: 'var(--c-gray-100)',
    borderBottom: '1px solid var(--c-gray-200)',
    cursor: 'pointer',
    flexShrink: 0,
    userSelect: 'none' as const,
  },
  collapseChevron: {
    fontSize: 10,
    color: 'var(--c-gray-500)',
    width: 14,
    textAlign: 'center' as const,
  },
  collapseLabel: {
    fontSize: 'var(--text-xs)',
    fontWeight: 700,
    color: 'var(--c-gray-600)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.04em',
  },
  collapseMeta: {
    fontSize: 'var(--text-xs)',
    color: 'var(--c-gray-400)',
    marginLeft: 8,
  },
  scrollBody: {
    flex: 1,
    minHeight: 0,
    overflow: 'auto',
  },
  empty: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 120,
    color: 'var(--c-gray-400)',
    fontSize: 'var(--text-sm)',
  },
  emptyIcon: { color: 'var(--c-gray-300)' },

  // Header
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '8px 16px',
    borderBottom: '1px solid var(--c-gray-100)',
    background: 'var(--c-gray-25)',
  },
  headerLeft: { display: 'flex', alignItems: 'baseline', gap: 10 },
  headerTitle: { fontWeight: 700, fontSize: 'var(--text-base)', color: 'var(--c-gray-900)' },
  headerSub: { fontSize: 'var(--text-xs)', color: 'var(--c-gray-500)' },
  headerId: { fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--c-gray-400)' },

  // Tabs
  tabs: {
    display: 'flex',
    borderBottom: '1px solid var(--c-gray-200)',
    background: 'var(--c-gray-50)',
  },
  tab: {
    padding: '6px 16px',
    border: 'none',
    background: 'none',
    cursor: 'pointer',
    fontSize: 'var(--text-sm)',
    fontWeight: 500,
    color: 'var(--c-gray-500)',
    borderBottom: '2px solid transparent',
  },
  tabActive: {
    padding: '6px 16px',
    border: 'none',
    background: 'none',
    cursor: 'pointer',
    fontSize: 'var(--text-sm)',
    fontWeight: 600,
    color: 'var(--c-primary-600)',
    borderBottom: '2px solid var(--c-primary-500)',
  },

  // Body
  body: { padding: '10px 16px' },

  // General tab
  generalGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
    gap: '6px 20px',
  },
  field: { display: 'flex', flexDirection: 'column' as const, gap: 2 },
  fieldLabel: { fontSize: 10, fontWeight: 600, color: 'var(--c-gray-400)', textTransform: 'uppercase' as const, letterSpacing: '0.04em' },
  fieldValue: { fontWeight: 500, color: 'var(--c-gray-800)' },
  fieldValueMono: { fontFamily: 'var(--font-mono)', fontSize: 'var(--text-sm)', color: 'var(--c-gray-700)' },

  editBtn: {
    padding: '5px 14px',
    fontSize: 'var(--text-sm)',
    fontWeight: 600,
    background: 'var(--c-primary-50)',
    color: 'var(--c-primary-700)',
    border: '1px solid var(--c-primary-200)',
    borderRadius: 'var(--radius-md)',
    cursor: 'pointer',
  },

  // Edit form
  editForm: { display: 'flex', flexDirection: 'column' as const, gap: 10, maxWidth: 360 },
  editRow: { display: 'flex', alignItems: 'center', gap: 10 },
  editLabel: { fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--c-gray-600)', minWidth: 120 },
  editInput: {
    padding: '4px 8px',
    fontSize: 'var(--text-sm)',
    border: '1px solid var(--c-gray-300)',
    borderRadius: 'var(--radius-sm)',
    width: 80,
    fontFamily: 'var(--font-mono)',
  },
  editActions: { display: 'flex', gap: 8, flexWrap: 'wrap' as const, marginTop: 4 },
  scopeBtn: {
    padding: '5px 12px',
    fontSize: 'var(--text-xs)',
    fontWeight: 600,
    background: 'var(--c-primary-600)',
    color: '#fff',
    border: 'none',
    borderRadius: 'var(--radius-md)',
    cursor: 'pointer',
  },
  scopeBtnAlt: {
    padding: '5px 12px',
    fontSize: 'var(--text-xs)',
    fontWeight: 600,
    background: 'var(--c-gray-100)',
    color: 'var(--c-gray-700)',
    border: '1px solid var(--c-gray-300)',
    borderRadius: 'var(--radius-md)',
    cursor: 'pointer',
  },
  cancelBtn: {
    padding: '5px 12px',
    fontSize: 'var(--text-xs)',
    fontWeight: 500,
    background: 'none',
    color: 'var(--c-gray-500)',
    border: '1px solid var(--c-gray-200)',
    borderRadius: 'var(--radius-md)',
    cursor: 'pointer',
  },

  // Relationships tab
  relSection: { marginBottom: 14 },
  relSectionHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  relSectionTitle: { fontWeight: 700, fontSize: 'var(--text-sm)', color: 'var(--c-gray-700)' },
  assignBtn: {
    padding: '3px 10px',
    fontSize: 10,
    fontWeight: 600,
    background: 'var(--c-primary-50)',
    color: 'var(--c-primary-700)',
    border: '1px solid var(--c-primary-200)',
    borderRadius: 'var(--radius-sm)',
    cursor: 'pointer',
  },
  relEmpty: { color: 'var(--c-gray-400)', fontSize: 'var(--text-xs)', padding: '4px 0' },
  relTable: { width: '100%', borderCollapse: 'collapse' as const, fontSize: 'var(--text-xs)' },
  relTh: {
    textAlign: 'left' as const,
    padding: '3px 6px',
    fontWeight: 600,
    color: 'var(--c-gray-500)',
    borderBottom: '1px solid var(--c-gray-200)',
    fontSize: 10,
    textTransform: 'uppercase' as const,
  },
  relThRight: {
    textAlign: 'right' as const,
    padding: '3px 6px',
    fontWeight: 600,
    color: 'var(--c-gray-500)',
    borderBottom: '1px solid var(--c-gray-200)',
    fontSize: 10,
    textTransform: 'uppercase' as const,
  },
  relTd: { padding: '4px 6px', borderBottom: '1px solid var(--c-gray-100)' },
  relTdRight: {
    padding: '4px 6px',
    borderBottom: '1px solid var(--c-gray-100)',
    textAlign: 'right' as const,
    fontFamily: 'var(--font-mono)',
  },
  relRowDriving: { background: '#fef2f2' },
  relActLink: {
    color: 'var(--c-primary-600)',
    cursor: 'pointer',
    fontWeight: 500,
    textDecoration: 'underline',
    textDecorationColor: 'var(--c-primary-200)',
  },
  typeBadge: {
    display: 'inline-block',
    padding: '1px 5px',
    fontSize: 10,
    fontWeight: 700,
    fontFamily: 'var(--font-mono)',
    background: 'var(--c-gray-100)',
    borderRadius: 3,
    color: 'var(--c-gray-700)',
  },
  drivingBadge: {
    display: 'inline-block',
    padding: '1px 5px',
    fontSize: 9,
    fontWeight: 800,
    background: '#fee2e2',
    color: '#dc2626',
    borderRadius: 3,
    letterSpacing: '0.03em',
  },
  reasonBadge: {
    fontSize: 9,
    color: 'var(--c-gray-400)',
    fontFamily: 'var(--font-mono)',
  },
  gotoBtn: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 22,
    height: 22,
    border: '1px solid var(--c-gray-200)',
    borderRadius: 3,
    background: 'var(--c-white)',
    cursor: 'pointer',
    color: 'var(--c-primary-600)',
  },
  removeBtn: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 22,
    height: 22,
    border: '1px solid var(--c-gray-200)',
    borderRadius: 3,
    background: 'var(--c-white)',
    cursor: 'pointer',
    color: 'var(--c-error-500)',
  },
};
