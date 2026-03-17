// src/components/zones/ZonePanel.tsx
// Right panel — zone list, properties, calibration controls, and actions.
// v3

import { useState } from 'react';
import { useZonesContext } from '../../context/ZonesContext';
import type { ZoneType } from '../../core/model';
import { METRIC_SCALES, formatArea } from '../../utils/measurement';
import { SuperpositionDialog } from './SuperpositionDialog';

const ZONE_TYPE_LABELS: Record<ZoneType, string> = {
  takt_zone: 'Takt Zone',
  excluded: 'Excluded',
  circulation: 'Circulation',
  technical: 'Technical',
  core: 'Core',
};

const ZONE_TYPE_COLORS: Record<ZoneType, string> = {
  takt_zone: '#4F8EF7',
  excluded: '#EF4444',
  circulation: '#9CA3AF',
  technical: '#F59E0B',
  core: '#6B7280',
};

export function ZonePanel() {
  const {
    activeFloor,
    floorPlans,
    selectedZoneId,
    setSelectedZoneId,
    removeZone,
    updateZone,
    calibration,
    setCalibrationFromScale,
    clearCalibration,
    applyCalibrationToAll,
  } = useZonesContext();

  const [selectedScale, setSelectedScale] = useState('');
  const [showSuperposition, setShowSuperposition] = useState(false);
  const [calAppliedCount, setCalAppliedCount] = useState<number | null>(null);

  const zones = activeFloor?.zones || [];
  const selectedZone = zones.find(z => z.id === selectedZoneId);

  const calibratedFloors = floorPlans.filter(f => f.status === 'calibrated' || f.status === 'zoned' || f.status === 'confirmed').length;
  const zonedFloors = floorPlans.filter(f => f.zones.length > 0).length;
  const totalZones = floorPlans.reduce((s, f) => s + f.zones.filter(z => z.type === 'takt_zone').length, 0);

  const handleScaleChange = (value: string) => {
    setSelectedScale(value);
    if (value === '') {
      clearCalibration();
    } else {
      const ratio = parseInt(value, 10);
      if (!isNaN(ratio) && ratio > 0) {
        setCalibrationFromScale(ratio);
      }
    }
  };

  return (
    <aside className="zones-panel">
      <div className="zones-panel__header">
        <h3 className="zones-panel__title">Zone Properties</h3>
      </div>

      {/* Project summary */}
      <div className="zones-panel__summary">
        <div className="zones-panel__stat">
          <span className="zones-panel__stat-value">{calibratedFloors}</span>
          <span className="zones-panel__stat-label">Calibrated</span>
        </div>
        <div className="zones-panel__stat">
          <span className="zones-panel__stat-value">{zonedFloors}</span>
          <span className="zones-panel__stat-label">Zoned</span>
        </div>
        <div className="zones-panel__stat">
          <span className="zones-panel__stat-value">{totalZones}</span>
          <span className="zones-panel__stat-label">Takt Zones</span>
        </div>
      </div>

      {/* Scale calibration */}
      {activeFloor && (
        <div className="zones-panel__section">
          <div className="zones-panel__section-header">
            <span>Scale Calibration</span>
            {calibration && (
              <span className="zones-panel__section-count" style={{ background: '#DCFCE7', color: '#16A34A' }}>
                Calibrated
              </span>
            )}
          </div>

          <div className="zones-panel__props">
            <label className="zones-panel__prop">
              <span>Drawing Scale</span>
              <select
                value={selectedScale}
                onChange={(e) => handleScaleChange(e.target.value)}
              >
                <option value="">— Not set —</option>
                {METRIC_SCALES.map(s => (
                  <option key={s.ratio} value={String(s.ratio)}>{s.label}</option>
                ))}
              </select>
            </label>

            {!calibration && (
              <p className="zones-panel__cal-hint">
                Select a known scale above, or use the ruler tool in the toolbar to draw a reference line on the plan.
              </p>
            )}

            {calibration && (
              <div className="zones-panel__cal-info">
                <span>
                  {calibration.refPointA && calibration.refDistanceM
                    ? `Reference: ${calibration.refDistanceM.toFixed(2)} m`
                    : `Scale: 1:${selectedScale || '?'}`
                  }
                </span>
                <button className="zones-panel__cal-clear" onClick={() => { clearCalibration(); setSelectedScale(''); setCalAppliedCount(null); }}>
                  Clear
                </button>
              </div>
            )}

            {calibration && floorPlans.length > 1 && (
              <div className="zones-panel__cal-apply-all">
                <button
                  className="zones-panel__btn zones-panel__btn--cal-all"
                  onClick={() => {
                    const count = applyCalibrationToAll();
                    setCalAppliedCount(count);
                    setTimeout(() => setCalAppliedCount(null), 3000);
                  }}
                >
                  Apply Calibration to All Floors
                </button>
                {calAppliedCount !== null && (
                  <span className="zones-panel__cal-applied">
                    ✓ Applied to {calAppliedCount} floor{calAppliedCount !== 1 ? 's' : ''}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Active floor zones */}
      {activeFloor && (
        <div className="zones-panel__section">
          <div className="zones-panel__section-header">
            <span>{activeFloor.floorLabel} — Zones</span>
            <span className="zones-panel__section-count">{zones.length}</span>
          </div>

          {zones.length === 0 ? (
            <div className="zones-panel__empty">
              <p>No zones drawn yet.</p>
              <p className="zones-panel__empty-hint">
                Use the polygon or rectangle tool to draw takt zones on the floor plan.
              </p>
            </div>
          ) : (
            <div className="zones-panel__zone-list">
              {zones.map(zone => (
                <div
                  key={zone.id}
                  className={`zones-panel__zone ${selectedZoneId === zone.id ? 'zones-panel__zone--selected' : ''}`}
                  onClick={() => setSelectedZoneId(zone.id)}
                >
                  <span className="zones-panel__zone-dot" style={{ background: ZONE_TYPE_COLORS[zone.type] }} />
                  <div className="zones-panel__zone-info">
                    <span className="zones-panel__zone-name">{zone.name}</span>
                    <span className="zones-panel__zone-type">{ZONE_TYPE_LABELS[zone.type]}</span>
                  </div>
                  <span className="zones-panel__zone-area">
                    {zone.areaSqm > 0 ? formatArea(zone.areaSqm) : (calibration ? '…' : '—')}
                  </span>
                  <button
                    className="zones-panel__zone-remove"
                    onClick={(e) => { e.stopPropagation(); removeZone(zone.id); }}
                    title="Remove zone"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Selected zone properties */}
      {selectedZone && (
        <div className="zones-panel__section">
          <div className="zones-panel__section-header">Properties</div>
          <div className="zones-panel__props">
            <label className="zones-panel__prop">
              <span>Name</span>
              <input
                type="text"
                value={selectedZone.name}
                onChange={(e) => updateZone(selectedZone.id, { name: e.target.value })}
              />
            </label>
            <label className="zones-panel__prop">
              <span>Type</span>
              <select
                value={selectedZone.type}
                onChange={(e) => updateZone(selectedZone.id, {
                  type: e.target.value as ZoneType,
                  color: ZONE_TYPE_COLORS[e.target.value as ZoneType],
                })}
              >
                {Object.entries(ZONE_TYPE_LABELS).map(([val, label]) => (
                  <option key={val} value={val}>{label}</option>
                ))}
              </select>
            </label>
            <label className="zones-panel__prop">
              <span>Area</span>
              <span className="zones-panel__prop-readonly">
                {selectedZone.areaSqm > 0 ? formatArea(selectedZone.areaSqm) :
                  calibration ? 'Calculating…' : 'Not calibrated'}
              </span>
            </label>
            <label className="zones-panel__prop">
              <span>Vertices</span>
              <span className="zones-panel__prop-readonly">{selectedZone.vertices.length} pts</span>
            </label>
            <label className="zones-panel__prop">
              <span>Notes</span>
              <textarea
                value={selectedZone.notes || ''}
                onChange={(e) => updateZone(selectedZone.id, { notes: e.target.value })}
                rows={2}
                placeholder="Optional notes..."
              />
            </label>
          </div>
        </div>
      )}

      {/* Action buttons */}
      {activeFloor && zones.length > 0 && (
        <div className="zones-panel__actions">
          <button
            className="zones-panel__btn zones-panel__btn--secondary"
            onClick={() => setShowSuperposition(true)}
            disabled={floorPlans.length < 2}
            title={floorPlans.length < 2 ? 'Upload more floors first' : 'Copy zones to other floors'}
          >
            Apply to All Floors
          </button>
          <button className="zones-panel__btn zones-panel__btn--primary" disabled title="Phase 6">
            Export to Locations
          </button>
        </div>
      )}

      {/* Superposition dialog */}
      {showSuperposition && (
        <SuperpositionDialog onClose={() => setShowSuperposition(false)} />
      )}

      {/* Phase info */}
      <div className="zones-panel__phase-info">
        <strong>Phase 4</strong> — Superposition
        <br />
        AI flagging and export coming in Phases 5–6.
      </div>
    </aside>
  );
}
