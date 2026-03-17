// src/components/modals/AssignRelationshipModal.tsx
// Modal for assigning a new predecessor or successor relationship.

import { useState, useMemo } from 'react';
import type { ScheduledTask, DepType } from '../../engine/types';

interface Props {
  direction: 'pred' | 'succ';
  selectedItem: ScheduledTask;
  allItems: ScheduledTask[];
  onAssign: (targetActId: string, type: DepType, lagDays: number, scope: 'instance' | 'train') => void;
  onClose: () => void;
}

export function AssignRelationshipModal({ direction, selectedItem, allItems, onAssign, onClose }: Props) {
  const [search, setSearch] = useState('');
  const [selectedTarget, setSelectedTarget] = useState<string | null>(null);
  const [relType, setRelType] = useState<DepType>('FS');
  const [lag, setLag] = useState(0);

  const candidates = useMemo(() => {
    return allItems
      .filter(i => i.id !== selectedItem.id)
      .filter(i => {
        if (!search) return true;
        const s = search.toLowerCase();
        return i.taskName.toLowerCase().includes(s)
          || i.locationName.toLowerCase().includes(s)
          || i.trainName.toLowerCase().includes(s)
          || i.tradeCode.toLowerCase().includes(s);
      })
      .slice(0, 50); // limit for perf
  }, [allItems, selectedItem.id, search]);

  const handleAssign = (scope: 'instance' | 'train') => {
    if (!selectedTarget) return;
    onAssign(selectedTarget, relType, lag, scope);
    onClose();
  };

  return (
    <div style={M.overlay} onClick={onClose}>
      <div style={M.modal} onClick={e => e.stopPropagation()}>
        <div style={M.header}>
          <span style={M.title}>
            Assign {direction === 'pred' ? 'Predecessor' : 'Successor'}
          </span>
          <button style={M.closeBtn} onClick={onClose}>&times;</button>
        </div>

        <div style={M.body}>
          <div style={M.selectedInfo}>
            <span style={M.selectedLabel}>
              {direction === 'pred' ? 'Successor (selected)' : 'Predecessor (selected)'}:
            </span>
            <span style={M.selectedName}>{selectedItem.taskName} @ {selectedItem.locationName}</span>
          </div>

          <div style={M.searchRow}>
            <input
              type="text"
              placeholder="Search activities..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              style={M.searchInput}
              autoFocus
            />
          </div>

          <div style={M.listWrap}>
            {candidates.map(item => (
              <div
                key={item.id}
                style={item.id === selectedTarget ? M.listItemActive : M.listItem}
                onClick={() => setSelectedTarget(item.id)}
              >
                <div style={M.listItemName}>{item.taskName}</div>
                <div style={M.listItemMeta}>
                  {item.locationName} &middot; {item.trainName} &middot; {item.tradeCode}
                </div>
              </div>
            ))}
            {candidates.length === 0 && (
              <div style={M.listEmpty}>No matching activities</div>
            )}
          </div>

          <div style={M.formRow}>
            <label style={M.formLabel}>Type</label>
            <select
              value={relType}
              onChange={e => setRelType(e.target.value as DepType)}
              style={M.formSelect}
            >
              <option value="FS">FS</option>
              <option value="SS">SS</option>
              <option value="FF">FF</option>
              <option value="SF">SF</option>
            </select>
            <label style={M.formLabel}>Lag (days)</label>
            <input
              type="number"
              value={lag}
              onChange={e => setLag(Number(e.target.value))}
              style={M.formInput}
            />
          </div>
        </div>

        <div style={M.footer}>
          <button
            style={selectedTarget ? M.assignBtn : M.assignBtnDisabled}
            disabled={!selectedTarget}
            onClick={() => handleAssign('instance')}
          >
            Assign (this instance)
          </button>
          <button
            style={selectedTarget ? M.assignBtnAlt : M.assignBtnDisabled}
            disabled={!selectedTarget}
            onClick={() => handleAssign('train')}
          >
            Assign (whole train)
          </button>
          <button style={M.cancelBtn} onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

const M: Record<string, React.CSSProperties> = {
  overlay: {
    position: 'fixed',
    inset: 0,
    background: 'rgba(0,0,0,0.35)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000,
  },
  modal: {
    background: 'var(--c-white)',
    borderRadius: 'var(--radius-lg)',
    width: 520,
    maxHeight: '80vh',
    display: 'flex',
    flexDirection: 'column' as const,
    boxShadow: '0 20px 60px rgba(0,0,0,0.25)',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '12px 20px',
    borderBottom: '1px solid var(--c-gray-200)',
  },
  title: { fontWeight: 700, fontSize: 'var(--text-base)', color: 'var(--c-gray-900)' },
  closeBtn: {
    border: 'none',
    background: 'none',
    fontSize: 24,
    cursor: 'pointer',
    color: 'var(--c-gray-400)',
    lineHeight: 1,
  },
  body: { padding: '12px 20px', overflow: 'auto', flex: 1 },
  selectedInfo: {
    padding: '6px 10px',
    background: 'var(--c-gray-50)',
    borderRadius: 'var(--radius-sm)',
    marginBottom: 10,
    fontSize: 'var(--text-sm)',
  },
  selectedLabel: { fontWeight: 600, color: 'var(--c-gray-500)', fontSize: 'var(--text-xs)' },
  selectedName: { display: 'block', fontWeight: 600, color: 'var(--c-gray-800)', marginTop: 2 },
  searchRow: { marginBottom: 8 },
  searchInput: {
    width: '100%',
    padding: '6px 10px',
    border: '1px solid var(--c-gray-300)',
    borderRadius: 'var(--radius-sm)',
    fontSize: 'var(--text-sm)',
    fontFamily: 'var(--font-sans)',
  },
  listWrap: {
    maxHeight: 200,
    overflow: 'auto',
    border: '1px solid var(--c-gray-200)',
    borderRadius: 'var(--radius-sm)',
    marginBottom: 10,
  },
  listItem: {
    padding: '6px 10px',
    cursor: 'pointer',
    borderBottom: '1px solid var(--c-gray-50)',
  },
  listItemActive: {
    padding: '6px 10px',
    cursor: 'pointer',
    borderBottom: '1px solid var(--c-gray-50)',
    background: 'var(--c-primary-50)',
    borderLeft: '3px solid var(--c-primary-500)',
  },
  listItemName: { fontWeight: 600, fontSize: 'var(--text-sm)', color: 'var(--c-gray-800)' },
  listItemMeta: { fontSize: 10, color: 'var(--c-gray-500)' },
  listEmpty: { padding: 16, textAlign: 'center' as const, color: 'var(--c-gray-400)', fontSize: 'var(--text-sm)' },
  formRow: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 },
  formLabel: { fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--c-gray-600)' },
  formSelect: {
    padding: '4px 8px',
    border: '1px solid var(--c-gray-300)',
    borderRadius: 'var(--radius-sm)',
    fontSize: 'var(--text-sm)',
    fontFamily: 'var(--font-mono)',
  },
  formInput: {
    padding: '4px 8px',
    border: '1px solid var(--c-gray-300)',
    borderRadius: 'var(--radius-sm)',
    width: 60,
    fontSize: 'var(--text-sm)',
    fontFamily: 'var(--font-mono)',
  },
  footer: {
    display: 'flex',
    gap: 8,
    padding: '10px 20px',
    borderTop: '1px solid var(--c-gray-200)',
    background: 'var(--c-gray-25)',
    borderRadius: '0 0 var(--radius-lg) var(--radius-lg)',
  },
  assignBtn: {
    padding: '6px 14px',
    fontSize: 'var(--text-sm)',
    fontWeight: 600,
    background: 'var(--c-primary-600)',
    color: '#fff',
    border: 'none',
    borderRadius: 'var(--radius-md)',
    cursor: 'pointer',
  },
  assignBtnAlt: {
    padding: '6px 14px',
    fontSize: 'var(--text-sm)',
    fontWeight: 600,
    background: 'var(--c-gray-100)',
    color: 'var(--c-gray-700)',
    border: '1px solid var(--c-gray-300)',
    borderRadius: 'var(--radius-md)',
    cursor: 'pointer',
  },
  assignBtnDisabled: {
    padding: '6px 14px',
    fontSize: 'var(--text-sm)',
    fontWeight: 600,
    background: 'var(--c-gray-100)',
    color: 'var(--c-gray-400)',
    border: '1px solid var(--c-gray-200)',
    borderRadius: 'var(--radius-md)',
    cursor: 'not-allowed',
  },
  cancelBtn: {
    padding: '6px 14px',
    fontSize: 'var(--text-sm)',
    fontWeight: 500,
    background: 'none',
    color: 'var(--c-gray-500)',
    border: '1px solid var(--c-gray-200)',
    borderRadius: 'var(--radius-md)',
    cursor: 'pointer',
    marginLeft: 'auto',
  },
};
