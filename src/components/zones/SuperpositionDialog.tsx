// src/components/zones/SuperpositionDialog.tsx
// Modal dialog for copying zones from a reference floor to other floors.
// v3

import { useState } from 'react';
import { useZonesContext } from '../../context/ZonesContext';

interface Props {
  onClose: () => void;
}

export function SuperpositionDialog({ onClose }: Props) {
  const { floorPlans, activeFloorId, copyZonesToFloors } = useZonesContext();

  const sourceFloor = floorPlans.find(f => f.id === activeFloorId);
  const otherFloors = floorPlans.filter(f => f.id !== activeFloorId);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(otherFloors.map(f => f.id)),
  );
  const [mode, setMode] = useState<'replace' | 'merge'>('replace');
  const [result, setResult] = useState<{ count: number; floors: number } | null>(null);

  if (!sourceFloor) return null;

  const toggleFloor = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (selectedIds.size === otherFloors.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(otherFloors.map(f => f.id)));
    }
  };

  const handleApply = () => {
    const targetIds = Array.from(selectedIds);
    if (targetIds.length === 0) return;
    const count = copyZonesToFloors(sourceFloor.id, targetIds, mode);
    setResult({ count, floors: targetIds.length });
  };

  const floorsWithZones = otherFloors.filter(f => f.zones.length > 0 && selectedIds.has(f.id));

  return (
    <div className="super-overlay" onClick={onClose}>
      <div className="super-dialog" onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className="super-dialog__header">
          <h3>Superposition — Copy Zones</h3>
          <button className="super-dialog__close" onClick={onClose}>×</button>
        </div>

        {result ? (
          /* Success state */
          <div className="super-dialog__result">
            <div className="super-dialog__result-icon">✓</div>
            <p className="super-dialog__result-text">
              Copied <strong>{sourceFloor.zones.length} zone{sourceFloor.zones.length !== 1 ? 's' : ''}</strong> to{' '}
              <strong>{result.floors} floor{result.floors !== 1 ? 's' : ''}</strong>
              {' '}({result.count} total zones created)
            </p>
            <button className="super-dialog__btn super-dialog__btn--primary" onClick={onClose}>
              Done
            </button>
          </div>
        ) : (
          <>
            {/* Source info */}
            <div className="super-dialog__source">
              <span className="super-dialog__label">Source Floor</span>
              <div className="super-dialog__source-card">
                <strong>{sourceFloor.floorLabel}</strong>
                <span>{sourceFloor.zones.length} zone{sourceFloor.zones.length !== 1 ? 's' : ''}</span>
              </div>
            </div>

            {/* Target floor selection */}
            <div className="super-dialog__targets">
              <div className="super-dialog__targets-header">
                <span className="super-dialog__label">Target Floors</span>
                <button className="super-dialog__toggle-all" onClick={toggleAll}>
                  {selectedIds.size === otherFloors.length ? 'Deselect All' : 'Select All'}
                </button>
              </div>

              {otherFloors.length === 0 ? (
                <p className="super-dialog__empty">
                  No other floors uploaded. Upload more floor plans first.
                </p>
              ) : (
                <div className="super-dialog__floor-list">
                  {otherFloors.map(f => (
                    <label key={f.id} className="super-dialog__floor-item">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(f.id)}
                        onChange={() => toggleFloor(f.id)}
                      />
                      <span className="super-dialog__floor-label">{f.floorLabel}</span>
                      <span className="super-dialog__floor-meta">
                        {f.zones.length > 0
                          ? `${f.zones.length} zone${f.zones.length !== 1 ? 's' : ''}`
                          : 'No zones'}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            {/* Mode selection */}
            {floorsWithZones.length > 0 && (
              <div className="super-dialog__mode">
                <span className="super-dialog__label">Existing Zones</span>
                <p className="super-dialog__mode-warn">
                  {floorsWithZones.length} selected floor{floorsWithZones.length !== 1 ? 's' : ''} already
                  {floorsWithZones.length === 1 ? ' has' : ' have'} zones.
                </p>
                <div className="super-dialog__mode-options">
                  <label className="super-dialog__mode-option">
                    <input
                      type="radio"
                      name="superMode"
                      checked={mode === 'replace'}
                      onChange={() => setMode('replace')}
                    />
                    <div>
                      <strong>Replace</strong>
                      <span>Remove existing zones, use source zones only</span>
                    </div>
                  </label>
                  <label className="super-dialog__mode-option">
                    <input
                      type="radio"
                      name="superMode"
                      checked={mode === 'merge'}
                      onChange={() => setMode('merge')}
                    />
                    <div>
                      <strong>Merge</strong>
                      <span>Keep existing zones, add source zones alongside</span>
                    </div>
                  </label>
                </div>
              </div>
            )}

            {/* Actions */}
            <div className="super-dialog__actions">
              <button className="super-dialog__btn super-dialog__btn--secondary" onClick={onClose}>
                Cancel
              </button>
              <button
                className="super-dialog__btn super-dialog__btn--primary"
                disabled={selectedIds.size === 0}
                onClick={handleApply}
              >
                Copy Zones to {selectedIds.size} Floor{selectedIds.size !== 1 ? 's' : ''}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
