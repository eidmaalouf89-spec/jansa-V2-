// src/components/zones/FloorNavigator.tsx
// Left panel — floor list, upload, status badges.
// v4 — lazy rendering (no background pre-render)

import { useRef, useState } from 'react';
import { useZonesContext } from '../../context/ZonesContext';

export function FloorNavigator() {
  const {
    floorPlans,
    activeFloorId,
    setActiveFloorId,
    addFloorPlans,
    removeFloorPlan,
    updateFloorLabel,
    renderingFloors,
  } = useZonesContext();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const editInputRef = useRef<HTMLInputElement>(null);

  // ── Upload handler: batch — all files added instantly ─────────────────
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const pdfFiles = Array.from(files).filter(f => f.type === 'application/pdf');
    if (pdfFiles.length > 0) {
      addFloorPlans(pdfFiles);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const startRename = (id: string, currentLabel: string) => {
    setEditingId(id);
    setEditValue(currentLabel);
    setTimeout(() => editInputRef.current?.select(), 30);
  };

  const commitRename = () => {
    if (editingId && editValue.trim()) {
      updateFloorLabel(editingId, editValue.trim());
    }
    setEditingId(null);
  };

  const statusBadge = (status: string) => {
    const map: Record<string, { label: string; cls: string }> = {
      uploaded: { label: 'Uploaded', cls: 'zones-floor__badge--uploaded' },
      calibrated: { label: 'Calibrated', cls: 'zones-floor__badge--calibrated' },
      zoned: { label: 'Zoned', cls: 'zones-floor__badge--zoned' },
      flagged: { label: 'Flagged', cls: 'zones-floor__badge--flagged' },
      confirmed: { label: 'Confirmed', cls: 'zones-floor__badge--confirmed' },
    };
    const info = map[status] || map.uploaded;
    return <span className={`zones-floor__badge ${info.cls}`}>{info.label}</span>;
  };

  const total = floorPlans.length;
  const isRendering = renderingFloors.size > 0;

  return (
    <aside className="zones-nav">
      <div className="zones-nav__header">
        <h3 className="zones-nav__title">Floor Plans</h3>
        <span className="zones-nav__count">{total}</span>
      </div>

      {/* Status line */}
      {total > 0 && isRendering && (
        <div className="zones-nav__progress">
          <span className="zones-nav__progress-text">
            Rendering floor plan…
          </span>
        </div>
      )}

      {/* Upload area */}
      <div
        className="zones-nav__upload"
        onClick={() => fileInputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => e.key === 'Enter' && fileInputRef.current?.click()}
      >
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="17 8 12 3 7 8" />
          <line x1="12" y1="3" x2="12" y2="15" />
        </svg>
        <span className="zones-nav__upload-text">Upload PDF floor plans</span>
        <span className="zones-nav__upload-hint">One PDF per floor, or multi-page</span>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf"
          multiple
          onChange={handleFileChange}
          style={{ display: 'none' }}
        />
      </div>

      {/* Floor list */}
      <div className="zones-nav__list">
        {floorPlans.length === 0 && (
          <div className="zones-nav__empty">
            No floor plans yet. Upload PDFs to get started.
          </div>
        )}
        {floorPlans.map((fp) => (
          <div
            key={fp.id}
            className={`zones-floor ${activeFloorId === fp.id ? 'zones-floor--active' : ''}`}
            onClick={() => setActiveFloorId(fp.id)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && setActiveFloorId(fp.id)}
          >
            <div className="zones-floor__info">
              {editingId === fp.id ? (
                <input
                  ref={editInputRef}
                  className="zones-floor__label zones-floor__label--editing"
                  type="text"
                  value={editValue}
                  onChange={(e) => setEditValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitRename();
                    if (e.key === 'Escape') setEditingId(null);
                    e.stopPropagation();
                  }}
                  onBlur={commitRename}
                  onClick={(e) => e.stopPropagation()}
                  autoFocus
                />
              ) : (
                <span
                  className="zones-floor__label-display"
                  onDoubleClick={(e) => { e.stopPropagation(); startRename(fp.id, fp.floorLabel); }}
                  title="Double-click to rename"
                >
                  {fp.floorLabel}
                </span>
              )}
              <span className="zones-floor__filename" title={fp.fileName}>
                {fp.fileName.length > 30 ? fp.fileName.slice(0, 27) + '...' : fp.fileName}
              </span>
            </div>
            <div className="zones-floor__meta">
              {renderingFloors.has(fp.id) ? (
                <span className="zones-floor__badge zones-floor__badge--rendering">Rendering…</span>
              ) : (
                statusBadge(fp.status)
              )}
              <span className={`zones-floor__zone-count ${fp.zones.length > 0 ? 'zones-floor__zone-count--has' : ''}`}>
                {fp.zones.length} zone{fp.zones.length !== 1 ? 's' : ''}
              </span>
              {/* Rename button */}
              {editingId !== fp.id && (
                <button
                  className="zones-floor__rename"
                  onClick={(e) => { e.stopPropagation(); startRename(fp.id, fp.floorLabel); }}
                  title="Rename floor"
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
                  </svg>
                </button>
              )}
              <button
                className="zones-floor__remove"
                onClick={(e) => { e.stopPropagation(); removeFloorPlan(fp.id); }}
                title="Remove floor plan"
              >
                ×
              </button>
            </div>
          </div>
        ))}
      </div>
    </aside>
  );
}
