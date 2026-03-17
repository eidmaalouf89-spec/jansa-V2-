// src/context/ZonesContext.tsx
// State provider for the Visual Zoning Editor.
//
// Architecture — lazy render (v4):
//
//   Phase 1 · IMPORT (instant)
//     User selects N files → all FloorPlan entries added to state immediately
//     → raw PDF Blobs stored to IndexedDB in parallel.
//     No rendering happens at import time.
//
//   Phase 2 · DISPLAY (on-demand)
//     When the user clicks a floor:
//       1. Check IndexedDB render cache → if hit, create blob URL → display.
//       2. If miss, load PDF blob → render via Web Worker → save JPEG to
//          IndexedDB → create blob URL → display.
//     Only ONE rendered image lives in RAM at a time.
//     Previous blob URL is revoked immediately.

import { createContext, useContext, useState, useCallback, useRef, useEffect, type ReactNode } from 'react';
import type { FloorPlan, ZonePolygon } from '../core/model';
import { createFloorPlan, createZonePolygon } from '../core/model';
import {
  storePdfBlob, loadPdfBlob, removePdfBlob,
  loadFileData, removeFileData,
  storeRenderedImage, loadRenderedImage, removeRenderedImage,
  getRenderedFloorIds, clearRenderCache,
} from '../services/fileStore';
import { renderPdfFromBuffer, renderPdfToBlob, type RenderedImage } from '../services/pdfRenderer';
import type { PageCalibration } from '../utils/measurement';
import { calibrateFromReference, calibrateFromScale, formatArea } from '../utils/measurement';
import type { Point } from '../utils/geometry';

// ─── Constants ─────────────────────────────────────────────────────────────

const ZONE_COLORS: Record<string, string> = {
  takt_zone: '#4F8EF7',
  excluded: '#EF4444',
  circulation: '#9CA3AF',
  technical: '#F59E0B',
  core: '#6B7280',
};

// ─── Context shape ─────────────────────────────────────────────────────────

interface ZonesContextValue {
  floorPlans: FloorPlan[];
  activeFloorId: string | null;
  activeFloor: FloorPlan | null;
  setActiveFloorId: (id: string | null) => void;
  addFloorPlans: (files: File[]) => void;           // batch — instant, no await
  addFloorPlan: (file: File, label?: string) => Promise<void>;  // single compat
  removeFloorPlan: (id: string) => void;
  updateFloorLabel: (id: string, label: string) => void;

  renderedImage: RenderedImage | null;
  loadingPdf: boolean;
  pdfDataUrl: string | null;
  renderingFloors: Set<string>;
  renderedCount: number;

  selectedZoneId: string | null;
  setSelectedZoneId: (id: string | null) => void;
  addZone: (zone: Partial<ZonePolygon>) => void;
  removeZone: (zoneId: string) => void;
  updateZone: (zoneId: string, updates: Partial<ZonePolygon>) => void;

  calibration: PageCalibration | null;
  setCalibrationFromScale: (ratio: number) => void;
  setCalibrationFromReference: (ptA: Point, ptB: Point, realMeters: number) => void;
  clearCalibration: () => void;
  applyCalibrationToAll: () => number;
  getZoneAreaDisplay: (zone: ZonePolygon) => string;

  copyZonesToFloors: (sourceFloorId: string, targetFloorIds: string[], mode: 'replace' | 'merge') => number;
  onSave: () => void;
}

const ZonesCtx = createContext<ZonesContextValue | null>(null);

export function useZonesContext(): ZonesContextValue {
  const ctx = useContext(ZonesCtx);
  if (!ctx) throw new Error('useZonesContext must be inside ZonesProvider');
  return ctx;
}

// ─── Provider ──────────────────────────────────────────────────────────────

export function ZonesProvider({
  projectId,
  initialFloorPlans,
  onFloorPlansChange,
  children,
}: {
  projectId: string;
  initialFloorPlans: FloorPlan[];
  onFloorPlansChange: (plans: FloorPlan[]) => void;
  children: ReactNode;
}) {
  const [floorPlans, setFloorPlans] = useState<FloorPlan[]>(initialFloorPlans);
  const [activeFloorId, setActiveFloorId] = useState<string | null>(
    initialFloorPlans.length > 0 ? initialFloorPlans[0].id : null,
  );
  const [pdfDataUrl, setPdfDataUrl] = useState<string | null>(null);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const [renderingFloors, setRenderingFloors] = useState<Set<string>>(new Set());
  const floorPlansRef = useRef(floorPlans);
  floorPlansRef.current = floorPlans;

  // ── Active floor: the ONE image in RAM ──────────────────────────────────
  const [activeRenderedImage, setActiveRenderedImage] = useState<RenderedImage | null>(null);
  const activeBlobUrlRef = useRef<string | null>(null);

  // ── Rendered count (cached on disk) ─────────────────────────────────────
  const [renderedCount, setRenderedCount] = useState(0);
  const renderedIdsRef = useRef<Set<string>>(new Set());

  // ── Per‑floor calibration ───────────────────────────────────────────────
  const calibrationMap = useRef<Map<string, PageCalibration>>(new Map());
  const [calibration, setCalibration] = useState<PageCalibration | null>(null);

  // ── Helper: revoke active blob URL ──────────────────────────────────────
  const revokeActiveBlob = useCallback(() => {
    if (activeBlobUrlRef.current) {
      URL.revokeObjectURL(activeBlobUrlRef.current);
      activeBlobUrlRef.current = null;
    }
  }, []);

  // ── Helper: load rendered image from IndexedDB → set as active ─────────
  const loadRenderedFromDisk = useCallback(async (floorId: string): Promise<boolean> => {
    const cached = await loadRenderedImage(projectId, floorId);
    if (!cached) return false;

    revokeActiveBlob();
    const blobUrl = URL.createObjectURL(cached.blob);
    activeBlobUrlRef.current = blobUrl;
    setActiveRenderedImage({
      blobUrl,
      nativeWidth: cached.meta.nativeWidth,
      nativeHeight: cached.meta.nativeHeight,
    });
    return true;
  }, [projectId, revokeActiveBlob]);

  // ── Render ONE floor: load PDF from disk → render → save JPEG to disk ──
  const renderOneFloor = useCallback(async (floorId: string): Promise<boolean> => {
    if (renderedIdsRef.current.has(floorId)) return true;

    try {
      setRenderingFloors(prev => new Set(prev).add(floorId));

      // Try new Blob store first, fallback to legacy data-URL store
      const floor = floorPlansRef.current.find(f => f.id === floorId);
      const pageIndex = floor?.pageIndex ?? 0;

      const pdfBlob = await loadPdfBlob(projectId, floorId);
      let result;

      if (pdfBlob) {
        // New path: raw ArrayBuffer — no base64
        const buffer = await pdfBlob.arrayBuffer();
        result = await renderPdfFromBuffer(buffer, pageIndex);
      } else {
        // Legacy path: base64 data URL (old uploads)
        const dataUrl = await loadFileData(projectId, `floor_${floorId}`);
        if (!dataUrl) return false;
        result = await renderPdfToBlob(dataUrl, pageIndex);
      }

      // Save rendered JPEG to disk
      await storeRenderedImage(projectId, floorId, result.blob, {
        nativeWidth: result.nativeWidth,
        nativeHeight: result.nativeHeight,
      });

      renderedIdsRef.current.add(floorId);
      setRenderedCount(renderedIdsRef.current.size);
      return true;
    } catch (err) {
      console.warn(`[ZonesContext] Failed to render floor ${floorId}:`, err);
      return false;
    } finally {
      setRenderingFloors(prev => {
        const next = new Set(prev);
        next.delete(floorId);
        return next;
      });
    }
  }, [projectId]);

  // ── Switch active floor — load from disk or render on demand ────────────
  const setActiveFloorIdWithLoad = useCallback(async (id: string | null) => {
    setActiveFloorId(id);
    if (!id) {
      revokeActiveBlob();
      setPdfDataUrl(null);
      setActiveRenderedImage(null);
      setCalibration(null);
      return;
    }

    // Restore per-floor calibration
    setCalibration(calibrationMap.current.get(id) ?? null);

    // Try loading rendered JPEG from disk
    setLoadingPdf(true);
    const loaded = await loadRenderedFromDisk(id);
    if (loaded) {
      setPdfDataUrl(null);
      setLoadingPdf(false);
      return;
    }

    // Not yet rendered — render on demand then display
    revokeActiveBlob();
    setActiveRenderedImage(null);

    const success = await renderOneFloor(id);
    if (success) {
      await loadRenderedFromDisk(id);
      setPdfDataUrl(null);
    } else {
      setPdfDataUrl(null); // can't render — show empty
    }
    setLoadingPdf(false);
  }, [loadRenderedFromDisk, revokeActiveBlob, renderOneFloor]);

  // ══════════════════════════════════════════════════════════════════════════
  //  BATCH UPLOAD — Phase 1 (instant): add all to state + store PDFs to disk
  // ══════════════════════════════════════════════════════════════════════════

  const addFloorPlans = useCallback((files: File[]) => {
    const pdfs = files.filter(f => f.type === 'application/pdf');
    if (pdfs.length === 0) return;

    // 1) Create all FloorPlan entries synchronously
    const existingCount = floorPlansRef.current.length;
    const newPlans: FloorPlan[] = pdfs.map((file, i) => {
      const label = guessFloorLabel(file.name, existingCount + i);
      return createFloorPlan({ projectId, floorLabel: label, fileName: file.name });
    });

    // 2) Add all to state at once → counter shows "0 / N+existing rendered"
    setFloorPlans(prev => [...prev, ...newPlans]);

    // 3) Set first new plan as active (instant — no render wait)
    setActiveFloorId(newPlans[0].id);
    revokeActiveBlob();
    setActiveRenderedImage(null);
    setPdfDataUrl(null);
    setLoadingPdf(true);

    // 4) Store PDFs to IndexedDB in parallel (fire-and-forget)
    //    Then render the first (active) floor on demand
    const firstId = newPlans[0].id;
    (async () => {
      // Store all PDFs concurrently
      await Promise.all(
        pdfs.map(async (file, i) => {
          const plan = newPlans[i];
          try {
            const blob = new Blob([await file.arrayBuffer()], { type: 'application/pdf' });
            await storePdfBlob(projectId, plan.id, blob);
          } catch (err) {
            console.warn(`[ZonesContext] Failed to store PDF for ${plan.floorLabel}:`, err);
          }
        }),
      );

      // Render only the first (active) floor — others stay lazy
      const success = await renderOneFloor(firstId);
      if (success) {
        await loadRenderedFromDisk(firstId);
      }
      setLoadingPdf(false);
    })();
  }, [projectId, revokeActiveBlob, renderOneFloor, loadRenderedFromDisk]);

  // Single-file compat wrapper
  const addFloorPlan = useCallback(async (file: File, label?: string) => {
    if (label) {
      const plan = createFloorPlan({ projectId, floorLabel: label, fileName: file.name });
      setFloorPlans(prev => [...prev, plan]);
      setActiveFloorId(plan.id);
      revokeActiveBlob();
      setActiveRenderedImage(null);
      setLoadingPdf(true);

      const blob = new Blob([await file.arrayBuffer()], { type: 'application/pdf' });
      await storePdfBlob(projectId, plan.id, blob);

      // Render on demand (this is now the active floor)
      const success = await renderOneFloor(plan.id);
      if (success) await loadRenderedFromDisk(plan.id);
      setLoadingPdf(false);
    } else {
      addFloorPlans([file]);
    }
  }, [projectId, revokeActiveBlob, renderOneFloor, loadRenderedFromDisk, addFloorPlans]);

  // ── On mount: clear stale cache if render settings changed, then load ────
  useEffect(() => {
    let cancelled = false;
    const CACHE_VERSION_KEY = 'jansa_render_cache_v';
    const CURRENT_CACHE_VERSION = '5'; // bump when RENDER_SCALE or JPEG quality changes

    (async () => {
      // Clear old renders if scale/quality changed
      const stored = localStorage.getItem(CACHE_VERSION_KEY);
      if (stored !== CURRENT_CACHE_VERSION) {
        await clearRenderCache(projectId);
        localStorage.setItem(CACHE_VERSION_KEY, CURRENT_CACHE_VERSION);
      }

      if (cancelled) return;
      const alreadyCached = await getRenderedFloorIds(projectId);
      if (cancelled) return;
      renderedIdsRef.current = alreadyCached;
      setRenderedCount(alreadyCached.size);

      // If there's an active floor and it's cached, load it for display
      if (activeFloorId && alreadyCached.has(activeFloorId)) {
        await loadRenderedFromDisk(activeFloorId);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Remove floor plan ───────────────────────────────────────────────────

  const removeFloorPlan = useCallback((id: string) => {
    removePdfBlob(projectId, id).catch(() => {});
    removeFileData(projectId, `floor_${id}`).catch(() => {}); // legacy cleanup
    removeRenderedImage(projectId, id).catch(() => {});

    renderedIdsRef.current.delete(id);
    setRenderedCount(renderedIdsRef.current.size);

    calibrationMap.current.delete(id);
    setFloorPlans(prev => prev.filter(f => f.id !== id));

    if (activeFloorId === id) {
      revokeActiveBlob();
      setActiveFloorId(null);
      setPdfDataUrl(null);
      setActiveRenderedImage(null);
      setCalibration(null);
    }
  }, [projectId, activeFloorId, revokeActiveBlob]);

  // ── Update floor label ──────────────────────────────────────────────────

  const updateFloorLabel = useCallback((id: string, label: string) => {
    setFloorPlans(prev => prev.map(f => f.id === id ? { ...f, floorLabel: label } : f));
  }, []);

  // ── Zone management ────────────────────────────────────────────────────

  const addZone = useCallback((partial: Partial<ZonePolygon>) => {
    if (!activeFloorId) return;
    const zone = createZonePolygon(activeFloorId, {
      color: ZONE_COLORS[partial.type || 'takt_zone'],
      ...partial,
    });
    setFloorPlans(prev => prev.map(f =>
      f.id === activeFloorId ? { ...f, zones: [...f.zones, zone] } : f,
    ));
  }, [activeFloorId]);

  const removeZone = useCallback((zoneId: string) => {
    setFloorPlans(prev => prev.map(f => ({
      ...f,
      zones: f.zones.filter(z => z.id !== zoneId),
    })));
    if (selectedZoneId === zoneId) setSelectedZoneId(null);
  }, [selectedZoneId]);

  const updateZone = useCallback((zoneId: string, updates: Partial<ZonePolygon>) => {
    setFloorPlans(prev => prev.map(f => ({
      ...f,
      zones: f.zones.map(z => z.id === zoneId ? { ...z, ...updates } : z),
    })));
  }, []);

  // ── Scale calibration (per-floor) ──────────────────────────────────────

  const setCalibrationFromScaleFn = useCallback((ratio: number) => {
    const cal = calibrateFromScale(ratio);
    setCalibration(cal);
    if (activeFloorId) {
      calibrationMap.current.set(activeFloorId, cal);
      setFloorPlans(prev => prev.map(f =>
        f.id === activeFloorId ? { ...f, scale: cal.pixelsPerMeter, status: 'calibrated' as const } : f,
      ));
    }
  }, [activeFloorId]);

  const setCalibrationFromReferenceFn = useCallback((ptA: Point, ptB: Point, realMeters: number) => {
    const cal = calibrateFromReference(ptA, ptB, realMeters);
    setCalibration(cal);
    if (activeFloorId) {
      calibrationMap.current.set(activeFloorId, cal);
      setFloorPlans(prev => prev.map(f =>
        f.id === activeFloorId ? { ...f, scale: cal.pixelsPerMeter, status: 'calibrated' as const } : f,
      ));
    }
  }, [activeFloorId]);

  const clearCalibration = useCallback(() => {
    setCalibration(null);
    if (activeFloorId) {
      calibrationMap.current.delete(activeFloorId);
      setFloorPlans(prev => prev.map(f =>
        f.id === activeFloorId ? { ...f, scale: 0, status: 'uploaded' as const } : f,
      ));
    }
  }, [activeFloorId]);

  const applyCalibrationToAll = useCallback((): number => {
    if (!calibration || !activeFloorId) return 0;
    const cal = calibration;
    let count = 0;
    setFloorPlans(prev => prev.map(f => {
      if (f.id === activeFloorId) return f;
      calibrationMap.current.set(f.id, cal);
      count++;
      return { ...f, scale: cal.pixelsPerMeter, status: 'calibrated' as const };
    }));
    return count;
  }, [calibration, activeFloorId]);

  const getZoneAreaDisplay = useCallback((zone: ZonePolygon): string => {
    if (!calibration || zone.vertices.length < 3) return '—';
    if (zone.areaSqm > 0) return formatArea(zone.areaSqm);
    return 'Calculating…';
  }, [calibration]);

  // ── Superposition ─────────────────────────────────────────────────────

  const copyZonesToFloors = useCallback((
    sourceFloorId: string,
    targetFloorIds: string[],
    mode: 'replace' | 'merge',
  ): number => {
    const source = floorPlansRef.current.find(f => f.id === sourceFloorId);
    if (!source || source.zones.length === 0) return 0;
    let copiedCount = 0;
    const ts = new Date().toISOString();

    setFloorPlans(prev => prev.map(f => {
      if (!targetFloorIds.includes(f.id)) return f;
      const clonedZones: ZonePolygon[] = source.zones.map(z => ({
        ...z,
        id: crypto.randomUUID(),
        floorPlanId: f.id,
        floorOverrides: {},
        createdAt: ts,
        updatedAt: ts,
      }));
      copiedCount += clonedZones.length;
      if (mode === 'replace') {
        return { ...f, zones: clonedZones, status: f.status === 'uploaded' ? 'zoned' as const : f.status };
      }
      const existingNames = new Set(f.zones.map(z => z.name));
      const deduped = clonedZones.map(z => {
        if (existingNames.has(z.name)) {
          let i = 2;
          while (existingNames.has(`${z.name} (${i})`)) i++;
          return { ...z, name: `${z.name} (${i})` };
        }
        return z;
      });
      return { ...f, zones: [...f.zones, ...deduped], status: f.status === 'uploaded' ? 'zoned' as const : f.status };
    }));
    return copiedCount;
  }, []);

  // ── Save ──────────────────────────────────────────────────────────────

  const onSave = useCallback(() => {
    onFloorPlansChange(floorPlansRef.current);
  }, [onFloorPlansChange]);

  const activeFloor = floorPlans.find(f => f.id === activeFloorId) ?? null;

  return (
    <ZonesCtx.Provider value={{
      floorPlans,
      activeFloorId,
      activeFloor,
      setActiveFloorId: setActiveFloorIdWithLoad,
      addFloorPlans,
      addFloorPlan,
      removeFloorPlan,
      updateFloorLabel,
      renderedImage: activeRenderedImage,
      pdfDataUrl,
      loadingPdf,
      renderingFloors,
      renderedCount,
      selectedZoneId,
      setSelectedZoneId,
      addZone,
      removeZone,
      updateZone,
      calibration,
      setCalibrationFromScale: setCalibrationFromScaleFn,
      setCalibrationFromReference: setCalibrationFromReferenceFn,
      clearCalibration,
      applyCalibrationToAll,
      getZoneAreaDisplay,
      copyZonesToFloors,
      onSave,
    }}>
      {children}
    </ZonesCtx.Provider>
  );
}

// ─── Helpers ──────────────────────────────────────────────────────────────

function guessFloorLabel(filename: string, existingCount: number): string {
  const patterns = [
    /NIVEAU\s*(SS?\d+|RDC|\d+)/i,
    /\bN(\d+)\b/i,
    /\b(SS\d+)\b/i,
    /\b(RDC)\b/i,
    /\bFLOOR\s*(\d+)/i,
    /\bF(\d+)\b/i,
    /\bETAGE\s*(\d+)/i,
  ];
  for (const pat of patterns) {
    const m = filename.match(pat);
    if (m) {
      const label = m[1].toUpperCase();
      if (/^\d+$/.test(label)) return `F${label.padStart(2, '0')}`;
      return label;
    }
  }
  return `F${String(existingCount + 1).padStart(2, '0')}`;
}
