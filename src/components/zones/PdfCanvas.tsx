// src/components/zones/PdfCanvas.tsx
// Center panel — Renders PDF ONCE to an image, then uses CSS transform for
// instant zoom/pan. SVG overlay for zones, snapping indicators, measurements.
// Phase 2: Polygon & rectangle drawing, select/drag vertices, move zones, rename.
// v3 — worker-based rendering

import { useEffect, useRef, useState, useCallback } from 'react';
import { useZonesContext } from '../../context/ZonesContext';
import { findSnapPoint, constrainAngle, type SnapResult, type SnapTarget } from '../../utils/snapping';
import { distance, pointInPolygon, type Point } from '../../utils/geometry';
import { polygonAreaPixels, formatDistance, parseDimensionInput } from '../../utils/measurement';
import { RENDER_SCALE } from '../../services/pdfRenderer';

// ─── Types ──────────────────────────────────────────────────────────────────

type DrawingTool = 'pan' | 'select' | 'polygon' | 'rectangle' | 'calibrate';

interface DragState {
  mode: 'none' | 'vertex' | 'zone';
  zoneId: string;
  vertexIndex: number;          // only for vertex drag
  startMouse: Point;            // normalized pos at drag start
  originalVertices: Point[];    // vertices snapshot before drag
}

const DRAG_NONE: DragState = { mode: 'none', zoneId: '', vertexIndex: -1, startMouse: { x: 0, y: 0 }, originalVertices: [] };

// ─── Zone type colors ───────────────────────────────────────────────────────

const ZONE_COLORS: Record<string, { fill: string; stroke: string }> = {
  takt_zone:   { fill: 'rgba(79, 142, 247, 0.15)', stroke: '#4F8EF7' },
  excluded:    { fill: 'rgba(239, 68, 68, 0.15)',  stroke: '#EF4444' },
  circulation: { fill: 'rgba(156, 163, 175, 0.15)', stroke: '#9CA3AF' },
  technical:   { fill: 'rgba(245, 158, 11, 0.15)',  stroke: '#F59E0B' },
  core:        { fill: 'rgba(107, 114, 128, 0.15)', stroke: '#6B7280' },
};

const CLOSE_SNAP_RADIUS = 0.015;
const VERTEX_HIT_RADIUS = 0.012;  // normalized radius for vertex click detection

export function PdfCanvas() {
  const {
    activeFloor, pdfDataUrl, loadingPdf, renderedImage,
    selectedZoneId, setSelectedZoneId,
    addZone, updateZone,
    calibration, setCalibrationFromReference,
  } = useZonesContext();

  const containerRef = useRef<HTMLDivElement>(null);
  const transformRef = useRef<HTMLDivElement>(null);
  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [imageSize, setImageSize] = useState({ width: 0, height: 0 });
  // Native viewport dimensions from pdf.js (at RENDER_SCALE).
  // Used to convert between display-pixel and 72-DPI coordinate spaces.
  const [nativeViewport, setNativeViewport] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [rotation, setRotation] = useState(0);
  const [isPanning, setIsPanning] = useState(false);
  const lastMouseRef = useRef({ x: 0, y: 0 });
  const [renderError, setRenderError] = useState<string | null>(null);
  const [isRendering, setIsRendering] = useState(false);
  const [isDraggingDial, setIsDraggingDial] = useState(false);
  const dialRef = useRef<HTMLDivElement>(null);

  // ── Drawing state ─────────────────────────────────────────────────────────
  const [activeTool, setActiveTool] = useState<DrawingTool>('pan');
  const [drawingVertices, setDrawingVertices] = useState<Point[]>([]);
  const [cursorPos, setCursorPos] = useState<Point | null>(null);
  const [snapResult, setSnapResult] = useState<SnapResult | null>(null);
  const [isNearClose, setIsNearClose] = useState(false);
  const [shiftDown, setShiftDown] = useState(false);

  // Rectangle drawing
  const [rectStart, setRectStart] = useState<Point | null>(null);
  const [rectEnd, setRectEnd] = useState<Point | null>(null);
  const [isDraggingRect, setIsDraggingRect] = useState(false);

  // Select-mode drag (vertex or whole-zone)
  const [dragState, setDragState] = useState<DragState>(DRAG_NONE);

  // Inline zone naming
  const [editingZoneId, setEditingZoneId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const nameInputRef = useRef<HTMLInputElement>(null);

  // Calibration: reference line
  const [calPoint1, setCalPoint1] = useState<Point | null>(null);
  const [calPoint2, setCalPoint2] = useState<Point | null>(null);
  const [showCalInput, setShowCalInput] = useState(false);
  const [calDistInput, setCalDistInput] = useState('');
  const calInputRef = useRef<HTMLInputElement>(null);

  // Track shift key + escape + undo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftDown(true);
      if (e.key === 'Escape') {
        setDrawingVertices([]);
        setRectStart(null);
        setRectEnd(null);
        setIsDraggingRect(false);
        setIsNearClose(false);
        setEditingZoneId(null);
        setCalPoint1(null); setCalPoint2(null); setShowCalInput(false);
        if (dragState.mode !== 'none') setDragState(DRAG_NONE);
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && drawingVertices.length > 0) {
        setDrawingVertices(prev => prev.slice(0, -1));
      }
      // Delete selected zone
      if (e.key === 'Delete' && selectedZoneId && activeTool === 'select') {
        // handled via ZonePanel, but we could also handle it here
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftDown(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [drawingVertices.length, dragState.mode, selectedZoneId, activeTool]);

  // Focus name input when editing
  useEffect(() => {
    if (editingZoneId && nameInputRef.current) {
      nameInputRef.current.focus();
      nameInputRef.current.select();
    }
  }, [editingZoneId]);

  // Focus calibration input when shown
  useEffect(() => {
    if (showCalInput && calInputRef.current) {
      calInputRef.current.focus();
    }
  }, [showCalInput]);

  // ── Use pre-rendered image from context (instant floor switching) ────────

  useEffect(() => {
    if (renderedImage) {
      // Pre-rendered image available — use it directly (no PDF rendering needed)
      setImageSrc(renderedImage.blobUrl);
      setNativeViewport({ width: renderedImage.nativeWidth, height: renderedImage.nativeHeight });

      const container = containerRef.current;
      if (container) {
        const cw = container.clientWidth - 20;
        const ch = container.clientHeight - 20;
        const fitScale = Math.min(cw / renderedImage.nativeWidth, ch / renderedImage.nativeHeight);
        setImageSize({ width: renderedImage.nativeWidth * fitScale, height: renderedImage.nativeHeight * fitScale });
      } else {
        setImageSize({ width: renderedImage.nativeWidth, height: renderedImage.nativeHeight });
      }

      setZoom(1);
      setPan({ x: 0, y: 0 });
      setRenderError(null);
      setIsRendering(false);
    } else if (!pdfDataUrl) {
      setImageSrc(null);
    }
  }, [renderedImage, pdfDataUrl]);

  // ══════════════════════════════════════════════════════════════════════════
  // FIXED: Screen → Normalized coordinate conversion
  //
  // The CSS transform on the inner div is:
  //   transform: translate(pan) scale(zoom) rotate(rotation)
  //   transformOrigin: center of image
  //
  // CSS applies transforms right-to-left: rotate → scale → translate.
  // With transform-origin, the effective matrix is:
  //   M = T(origin) · T(pan) · S(zoom) · R(rot) · T(-origin)
  //
  // Inverse: T(origin) · R(-rot) · S(1/zoom) · T(-pan) · T(-origin)
  //
  // Additionally, the inner div is flex-centered in the viewport container,
  // so we must account for that offset before inverting the transform.
  // ══════════════════════════════════════════════════════════════════════════

  const screenToNormalized = useCallback((clientX: number, clientY: number): Point | null => {
    const container = containerRef.current;
    if (!container || imageSize.width === 0) return null;

    const displayW = imageSize.width;
    const displayH = imageSize.height;
    const rect = container.getBoundingClientRect();

    // Mouse relative to container
    let mx = clientX - rect.left;
    let my = clientY - rect.top;

    // The transform div is centered in the flex container
    const divOffsetX = (container.clientWidth - displayW) / 2;
    const divOffsetY = (container.clientHeight - displayH) / 2;

    // Position relative to the div's layout box (before CSS transforms)
    mx -= divOffsetX;
    my -= divOffsetY;

    // Transform origin (center of image)
    const cx = displayW / 2;
    const cy = displayH / 2;

    // Inverse step 1: T(-origin) → subtract origin
    let px = mx - cx;
    let py = my - cy;

    // Inverse step 2: T(-pan) → subtract pan
    px -= pan.x;
    py -= pan.y;

    // Inverse step 3: S(1/zoom)
    px /= zoom;
    py /= zoom;

    // Inverse step 4: R(-rotation)
    const rad = -(rotation * Math.PI / 180);
    const rx = px * Math.cos(rad) - py * Math.sin(rad);
    const ry = px * Math.sin(rad) + py * Math.cos(rad);

    // Inverse step 5: T(origin) → add origin back
    const lx = rx + cx;
    const ly = ry + cy;

    // Normalize to 0–1
    return { x: lx / displayW, y: ly / displayH };
  }, [pan, zoom, rotation, imageSize]);

  // ── Build snap targets ────────────────────────────────────────────────────

  const getSnapTargets = useCallback((): SnapTarget[] => {
    if (!activeFloor) return [];
    return activeFloor.zones.map(z => ({ zoneId: z.id, vertices: z.vertices }));
  }, [activeFloor]);

  // ── Hit-test: find zone under cursor ──────────────────────────────────────

  const hitTestZone = useCallback((pt: Point): string | null => {
    if (!activeFloor) return null;
    // Check in reverse order (top-most zone first)
    for (let i = activeFloor.zones.length - 1; i >= 0; i--) {
      const z = activeFloor.zones[i];
      if (z.vertices.length >= 3 && pointInPolygon(pt, z.vertices)) {
        return z.id;
      }
    }
    return null;
  }, [activeFloor]);

  // ── Hit-test: find vertex near cursor ─────────────────────────────────────

  const hitTestVertex = useCallback((pt: Point, zoneId: string): number => {
    if (!activeFloor) return -1;
    const zone = activeFloor.zones.find(z => z.id === zoneId);
    if (!zone) return -1;
    for (let i = 0; i < zone.vertices.length; i++) {
      if (distance(pt, zone.vertices[i]) < VERTEX_HIT_RADIUS) return i;
    }
    return -1;
  }, [activeFloor]);

  // ── Zoom via scroll wheel ─────────────────────────────────────────────────

  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    const container = containerRef.current;
    if (!container) return;

    const rect = container.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;

    const factor = e.deltaY > 0 ? 0.9 : 1.1;
    const newZoom = Math.max(0.2, Math.min(8, zoom * factor));
    const ratio = newZoom / zoom;

    setPan(prev => ({
      x: cx - ratio * (cx - prev.x),
      y: cy - ratio * (cy - prev.y),
    }));
    setZoom(newZoom);
  }, [zoom]);

  // Ref to hold latest finishPolygon callback — avoids stale closure in handlers
  // (finishPolygon is defined after handleMouseDown/handleMouseUp but called from them)
  const finishPolygonRef = useRef<(vertices: Point[]) => void>(() => {});

  // ══════════════════════════════════════════════════════════════════════════
  // Mouse handlers — handles pan, draw, select, drag vertex, drag zone
  // ══════════════════════════════════════════════════════════════════════════

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return;

    // ─── Pan tool ────────────────────────────────────────────────────
    if (activeTool === 'pan') {
      setIsPanning(true);
      lastMouseRef.current = { x: e.clientX, y: e.clientY };
      e.preventDefault();
      return;
    }

    // ─── Select tool ─────────────────────────────────────────────────
    if (activeTool === 'select') {
      const pt = screenToNormalized(e.clientX, e.clientY);
      if (!pt) return;

      // Check if clicking a vertex of the selected zone → vertex drag
      if (selectedZoneId) {
        const vi = hitTestVertex(pt, selectedZoneId);
        if (vi >= 0) {
          const zone = activeFloor?.zones.find(z => z.id === selectedZoneId);
          if (zone) {
            setDragState({
              mode: 'vertex',
              zoneId: selectedZoneId,
              vertexIndex: vi,
              startMouse: pt,
              originalVertices: zone.vertices.map(v => ({ ...v })),
            });
            e.preventDefault();
            return;
          }
        }
      }

      // Check if clicking inside a zone → select + zone drag
      const hitId = hitTestZone(pt);
      if (hitId) {
        setSelectedZoneId(hitId);
        const zone = activeFloor?.zones.find(z => z.id === hitId);
        if (zone) {
          // Check vertex hit on the newly selected zone too
          const vi = hitTestVertex(pt, hitId);
          if (vi >= 0) {
            setDragState({
              mode: 'vertex',
              zoneId: hitId,
              vertexIndex: vi,
              startMouse: pt,
              originalVertices: zone.vertices.map(v => ({ ...v })),
            });
          } else {
            setDragState({
              mode: 'zone',
              zoneId: hitId,
              vertexIndex: -1,
              startMouse: pt,
              originalVertices: zone.vertices.map(v => ({ ...v })),
            });
          }
        }
        e.preventDefault();
        return;
      }

      // Clicked empty space → deselect, start panning
      setSelectedZoneId(null);
      setIsPanning(true);
      lastMouseRef.current = { x: e.clientX, y: e.clientY };
      e.preventDefault();
      return;
    }

    // ─── Rectangle tool ──────────────────────────────────────────────
    if (activeTool === 'rectangle') {
      const pt = screenToNormalized(e.clientX, e.clientY);
      if (!pt) return;
      setRectStart(pt);
      setRectEnd(pt);
      setIsDraggingRect(true);
      e.preventDefault();
      return;
    }

    // ─── Calibrate tool ──────────────────────────────────────────────
    if (activeTool === 'calibrate') {
      const pt = screenToNormalized(e.clientX, e.clientY);
      if (!pt) return;

      if (!calPoint1) {
        setCalPoint1(pt);
        setCalPoint2(null);
        setShowCalInput(false);
      } else if (!showCalInput) {
        setCalPoint2(pt);
        setShowCalInput(true);
        setCalDistInput('');
      }
      e.preventDefault();
      return;
    }

    // ─── Polygon tool ────────────────────────────────────────────────
    if (activeTool === 'polygon') {
      const pt = screenToNormalized(e.clientX, e.clientY);
      if (!pt) return;

      const targets = getSnapTargets();
      const snap = findSnapPoint(pt, targets, CLOSE_SNAP_RADIUS);
      let finalPt = snap.type !== 'none' ? snap.point : pt;

      if (shiftDown && drawingVertices.length > 0) {
        const lastV = drawingVertices[drawingVertices.length - 1];
        finalPt = constrainAngle(lastV, finalPt);
      }

      // Close polygon?
      if (drawingVertices.length >= 3) {
        const first = drawingVertices[0];
        if (distance(finalPt, first) < CLOSE_SNAP_RADIUS) {
          finishPolygonRef.current(drawingVertices);
          return;
        }
      }

      setDrawingVertices(prev => [...prev, finalPt]);
      e.preventDefault();
      return;
    }
  }, [activeTool, screenToNormalized, getSnapTargets, shiftDown, drawingVertices,
      selectedZoneId, hitTestVertex, hitTestZone, activeFloor, setSelectedZoneId,
      calPoint1, showCalInput]);

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    const pt = screenToNormalized(e.clientX, e.clientY);
    if (pt) {
      setCursorPos(pt);

      // Snapping preview for drawing tools
      if (activeTool === 'polygon' || activeTool === 'rectangle') {
        const targets = getSnapTargets();
        const snap = findSnapPoint(pt, targets, CLOSE_SNAP_RADIUS);
        setSnapResult(snap.type !== 'none' ? snap : null);

        if (activeTool === 'polygon' && drawingVertices.length >= 3) {
          setIsNearClose(distance(pt, drawingVertices[0]) < CLOSE_SNAP_RADIUS);
        } else {
          setIsNearClose(false);
        }
      }
    }

    // ─── Panning ─────────────────────────────────────────────────────
    if (isPanning) {
      const dx = e.clientX - lastMouseRef.current.x;
      const dy = e.clientY - lastMouseRef.current.y;
      lastMouseRef.current = { x: e.clientX, y: e.clientY };
      setPan(prev => ({ x: prev.x + dx, y: prev.y + dy }));
      return;
    }

    // ─── Rectangle drag ──────────────────────────────────────────────
    if (isDraggingRect && activeTool === 'rectangle' && pt) {
      setRectEnd(pt);
      return;
    }

    // ─── Vertex drag ─────────────────────────────────────────────────
    if (dragState.mode === 'vertex' && pt) {
      const newVerts = dragState.originalVertices.map((v, i) =>
        i === dragState.vertexIndex ? { x: pt.x, y: pt.y } : { ...v }
      );
      updateZone(dragState.zoneId, { vertices: newVerts });
      return;
    }

    // ─── Zone drag (move all vertices) ───────────────────────────────
    if (dragState.mode === 'zone' && pt) {
      const dx = pt.x - dragState.startMouse.x;
      const dy = pt.y - dragState.startMouse.y;
      const newVerts = dragState.originalVertices.map(v => ({
        x: v.x + dx,
        y: v.y + dy,
      }));
      updateZone(dragState.zoneId, { vertices: newVerts });
      return;
    }
  }, [isPanning, isDraggingRect, activeTool, screenToNormalized, getSnapTargets,
      drawingVertices, dragState, updateZone]);

  const handleMouseUp = useCallback(() => {
    setIsPanning(false);

    // Finish rectangle
    if (isDraggingRect && activeTool === 'rectangle' && rectStart && rectEnd) {
      const x1 = Math.min(rectStart.x, rectEnd.x);
      const y1 = Math.min(rectStart.y, rectEnd.y);
      const x2 = Math.max(rectStart.x, rectEnd.x);
      const y2 = Math.max(rectStart.y, rectEnd.y);

      if ((x2 - x1) > 0.01 && (y2 - y1) > 0.01) {
        finishPolygonRef.current([
          { x: x1, y: y1 }, { x: x2, y: y1 },
          { x: x2, y: y2 }, { x: x1, y: y2 },
        ]);
      }

      setRectStart(null);
      setRectEnd(null);
      setIsDraggingRect(false);
    }

    // End vertex/zone drag
    if (dragState.mode !== 'none') {
      setDragState(DRAG_NONE);
    }
  }, [isDraggingRect, activeTool, rectStart, rectEnd, dragState]);

  // ── Finish polygon → create zone + open name editor ───────────────────────

  const zoneCountRef = useRef(0);

  const finishPolygon = useCallback((vertices: Point[]) => {
    if (vertices.length < 3) return;

    zoneCountRef.current++;
    const zoneNum = (activeFloor?.zones?.length ?? 0) + zoneCountRef.current;
    const defaultName = `Zone ${zoneNum}`;

    addZone({ name: defaultName, type: 'takt_zone', vertices });

    // Reset drawing state
    setDrawingVertices([]);
    setIsNearClose(false);

    // Auto-switch to select tool and open name editor for the new zone
    // We schedule this for next tick so the zone exists in state
    setTimeout(() => {
      setActiveTool('select');
    }, 50);
  }, [addZone, activeFloor]);

  // Keep ref in sync so mouse handlers always call the latest version
  finishPolygonRef.current = finishPolygon;

  // When zones change and we just created one, open the name editor
  const prevZoneCountRef = useRef(0);
  useEffect(() => {
    if (!activeFloor) return;
    const currentCount = activeFloor.zones.length;
    if (currentCount > prevZoneCountRef.current && currentCount > 0) {
      const lastZone = activeFloor.zones[currentCount - 1];
      setSelectedZoneId(lastZone.id);
      setEditingZoneId(lastZone.id);
      setEditingName(lastZone.name);
      setActiveTool('select');
    }
    prevZoneCountRef.current = currentCount;
  }, [activeFloor?.zones.length]);

  // ── Commit zone name ──────────────────────────────────────────────────────

  const commitName = useCallback(() => {
    if (editingZoneId && editingName.trim()) {
      updateZone(editingZoneId, { name: editingName.trim() });
    }
    setEditingZoneId(null);
  }, [editingZoneId, editingName, updateZone]);

  // ── Double-click zone label to rename ─────────────────────────────────────

  const handleZoneDblClick = useCallback((zoneId: string) => {
    const zone = activeFloor?.zones.find(z => z.id === zoneId);
    if (zone) {
      setEditingZoneId(zoneId);
      setEditingName(zone.name);
    }
  }, [activeFloor]);

  // ── Calibration commit ──────────────────────────────────────────────────────

  const commitCalibration = useCallback(() => {
    if (!calPoint1 || !calPoint2 || !calDistInput.trim()) return;
    const meters = parseDimensionInput(calDistInput);
    if (!meters || meters <= 0) return;

    // Convert normalized coords to display-pixel coords for the distance calc
    const dw = imageSize.width;
    const dh = imageSize.height;
    const pxA = { x: calPoint1.x * dw, y: calPoint1.y * dh };
    const pxB = { x: calPoint2.x * dw, y: calPoint2.y * dh };

    setCalibrationFromReference(pxA, pxB, meters);

    // Reset calibration drawing state
    setCalPoint1(null);
    setCalPoint2(null);
    setShowCalInput(false);
    setCalDistInput('');
    setActiveTool('select');
  }, [calPoint1, calPoint2, calDistInput, imageSize, setCalibrationFromReference]);

  // ── Compute zone areas when calibration changes ────────────────────────────
  //
  // Two calibration types need different coordinate handling:
  // - Reference line: pixelsPerMeter is in DISPLAY pixel space (computed from
  //   display-pixel distances). → Use display coords directly.
  // - Scale preset: pixelsPerMeter is at 72-DPI base (PDF native).
  //   → Convert normalized vertices to 72-DPI space, not display space.
  //   72-DPI pixels = nativeViewport pixels / RENDER_SCALE.

  useEffect(() => {
    if (!calibration || !activeFloor) return;
    const dw = imageSize.width;
    const dh = imageSize.height;
    if (dw === 0 || dh === 0) return;

    // Determine which coordinate space to use based on calibration type
    const isReferenceCal = !!(calibration.refPointA && calibration.refPointB);
    let coordW: number, coordH: number;

    if (isReferenceCal) {
      // Reference calibration: ppm is in display-pixel space
      coordW = dw;
      coordH = dh;
    } else {
      // Scale-preset calibration: ppm is at 72-DPI base
      // nativeViewport is at RENDER_SCALE, so 72-DPI = nativeViewport / RENDER_SCALE
      if (nativeViewport.width === 0) return;
      coordW = nativeViewport.width / RENDER_SCALE;
      coordH = nativeViewport.height / RENDER_SCALE;
    }

    const ppm = calibration.pixelsPerMeter;
    for (const zone of activeFloor.zones) {
      const pxVerts = zone.vertices.map(v => ({ x: v.x * coordW, y: v.y * coordH }));
      const pxArea = polygonAreaPixels(pxVerts);
      const areaSqm = pxArea / (ppm * ppm);
      if (Math.abs(areaSqm - zone.areaSqm) > 0.01) {
        updateZone(zone.id, { areaSqm });
      }
    }
  }, [calibration, activeFloor?.zones, imageSize, nativeViewport, updateZone]);

  // ── Tool switching ────────────────────────────────────────────────────────

  const switchTool = useCallback((tool: DrawingTool) => {
    setDrawingVertices([]);
    setRectStart(null);
    setRectEnd(null);
    setIsDraggingRect(false);
    setIsNearClose(false);
    setDragState(DRAG_NONE);
    setCalPoint1(null); setCalPoint2(null); setShowCalInput(false);
    setActiveTool(tool);
    if (tool !== 'select') setSelectedZoneId(null);
  }, [setSelectedZoneId]);

  // ── Fit view ──────────────────────────────────────────────────────────────

  const handleFitView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setRotation(0);
  }, []);

  // ── Rotation dial ─────────────────────────────────────────────────────────

  const handleDialMouseDown = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    setIsDraggingDial(true);
  }, []);

  useEffect(() => {
    if (!isDraggingDial) return;
    const handleMove = (e: MouseEvent) => {
      const dial = dialRef.current;
      if (!dial) return;
      const rect = dial.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const angle = Math.atan2(e.clientY - cy, e.clientX - cx) * (180 / Math.PI) + 90;
      const snapped = Math.abs(angle % 15) < 4 ? Math.round(angle / 15) * 15 : Math.round(angle);
      setRotation(snapped);
    };
    const handleUp = () => setIsDraggingDial(false);
    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
  }, [isDraggingDial]);

  const handleRotateStep = useCallback((deg: number) => {
    setRotation(prev => prev + deg);
  }, []);

  // ── Cursor style ──────────────────────────────────────────────────────────

  const getCursor = () => {
    if (isPanning) return 'grabbing';
    if (dragState.mode === 'vertex') return 'crosshair';
    if (dragState.mode === 'zone') return 'move';
    if (activeTool === 'pan') return 'grab';
    if (activeTool === 'polygon' || activeTool === 'rectangle' || activeTool === 'calibrate') return 'crosshair';
    if (activeTool === 'select') return 'default';
    return 'grab';
  };

  // ══════════════════════════════════════════════════════════════════════════
  // Render
  // ══════════════════════════════════════════════════════════════════════════

  if (!activeFloor) {
    return (
      <div className="zones-canvas">
        <div className="zones-canvas__empty">
          <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="var(--c-gray-300)" strokeWidth="1.5">
            <rect x="2" y="3" width="20" height="18" rx="2" />
            <line x1="8" y1="3" x2="8" y2="21" /><line x1="16" y1="3" x2="16" y2="21" />
            <line x1="2" y1="9" x2="22" y2="9" /><line x1="2" y1="15" x2="22" y2="15" />
          </svg>
          <h3>Visual Zoning Editor</h3>
          <p>Upload PDF floor plans on the left, then draw takt zones directly on them.</p>
          <p className="zones-canvas__empty-hint">Zones drawn on a reference floor can be automatically applied to all typical floors.</p>
        </div>
      </div>
    );
  }

  if (loadingPdf || isRendering) {
    return (
      <div className="zones-canvas">
        <div className="zones-canvas__loading">
          <div className="zones-canvas__spinner" />
          <span>{loadingPdf ? 'Loading floor plan…' : 'Rendering PDF…'}</span>
        </div>
      </div>
    );
  }

  if (renderError) {
    return (
      <div className="zones-canvas">
        <div className="zones-canvas__error">{renderError}</div>
      </div>
    );
  }

  const zones = activeFloor.zones || [];
  const displayW = imageSize.width;
  const displayH = imageSize.height;
  const isDrawing = activeTool === 'polygon' || activeTool === 'rectangle';

  const previewPoints = drawingVertices.map(v => `${v.x * displayW},${v.y * displayH}`).join(' ');
  const cursorInDisplay = cursorPos ? { x: cursorPos.x * displayW, y: cursorPos.y * displayH } : null;

  // Get the editing zone's centroid for the name input overlay
  const editingZone = editingZoneId ? zones.find(z => z.id === editingZoneId) : null;
  const editCentroid = editingZone && editingZone.vertices.length > 0 ? {
    x: editingZone.vertices.reduce((s, v) => s + v.x, 0) / editingZone.vertices.length * displayW,
    y: editingZone.vertices.reduce((s, v) => s + v.y, 0) / editingZone.vertices.length * displayH,
  } : null;

  return (
    <div className="zones-canvas">
      {/* ─── Toolbar ─── */}
      <div className="zones-canvas__toolbar">
        <button className={`zones-canvas__tool ${activeTool === 'pan' ? 'zones-canvas__tool--active' : ''}`}
          title="Pan (drag to move)" onClick={() => switchTool('pan')}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20" />
          </svg>
        </button>

        <button className={`zones-canvas__tool ${activeTool === 'select' ? 'zones-canvas__tool--active' : ''}`}
          title="Select / move zones" onClick={() => switchTool('select')}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M4 4l7 17 2-7 7-2z" />
          </svg>
        </button>

        <button className={`zones-canvas__tool ${activeTool === 'polygon' ? 'zones-canvas__tool--active' : ''}`}
          title="Draw polygon zone" onClick={() => switchTool('polygon')}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <polygon points="12 2 22 8.5 22 15.5 12 22 2 15.5 2 8.5" />
          </svg>
        </button>

        <button className={`zones-canvas__tool ${activeTool === 'rectangle' ? 'zones-canvas__tool--active' : ''}`}
          title="Draw rectangle zone" onClick={() => switchTool('rectangle')}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="3" y="3" width="18" height="18" rx="2" />
          </svg>
        </button>

        <button className={`zones-canvas__tool ${activeTool === 'calibrate' ? 'zones-canvas__tool--active' : ''}`}
          title="Calibrate scale (draw a reference line, enter real distance)"
          onClick={() => switchTool('calibrate')}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M2 12h20" /><path d="M6 8v8" /><path d="M18 8v8" /><path d="M10 12v-2" /><path d="M14 12v-2" />
          </svg>
        </button>
        {calibration && (
          <span className="zones-canvas__cal-badge" title="Scale calibrated">
            {calibration.refDistanceM
              ? `✓ ${formatDistance(calibration.refDistanceM)} ref`
              : '✓ Scaled'}
          </span>
        )}

        <div className="zones-canvas__tool-sep" />

        <button className="zones-canvas__tool" title="Fit to view" onClick={handleFitView}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
          </svg>
        </button>
        <button className="zones-canvas__tool" title="Zoom in" onClick={() => setZoom(z => Math.min(8, z * 1.25))}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /><line x1="11" y1="8" x2="11" y2="14" /><line x1="8" y1="11" x2="14" y2="11" />
          </svg>
        </button>
        <button className="zones-canvas__tool" title="Zoom out" onClick={() => setZoom(z => Math.max(0.2, z * 0.8))}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /><line x1="8" y1="11" x2="14" y2="11" />
          </svg>
        </button>
        <span className="zones-canvas__zoom-label">{Math.round(zoom * 100)}%</span>

        <div className="zones-canvas__tool-sep" />

        <button className="zones-canvas__tool" title="Rotate 90° left" onClick={() => handleRotateStep(-90)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M1 4v6h6" /><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
          </svg>
        </button>
        <button className="zones-canvas__tool" title="Rotate 90° right" onClick={() => handleRotateStep(90)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M23 4v6h-6" /><path d="M20.49 15a9 9 0 1 1-2.13-9.36L23 10" />
          </svg>
        </button>
        {rotation !== 0 && <span className="zones-canvas__rotation-label">{rotation}°</span>}

        {/* Drawing status */}
        {activeTool === 'polygon' && drawingVertices.length > 0 && (
          <>
            <div className="zones-canvas__tool-sep" />
            <span className="zones-canvas__draw-status">
              {drawingVertices.length} pts
              {drawingVertices.length >= 3 ? ' — click 1st to close' : ' — click to add'}
            </span>
            <button className="zones-canvas__tool zones-canvas__tool--danger" title="Cancel (Esc)"
              onClick={() => setDrawingVertices([])}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
            <button className="zones-canvas__tool" title="Undo vertex (Ctrl+Z)"
              onClick={() => setDrawingVertices(prev => prev.slice(0, -1))}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M1 4v6h6" /><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
              </svg>
            </button>
          </>
        )}

        {/* Calibration status */}
        {activeTool === 'calibrate' && (
          <>
            <div className="zones-canvas__tool-sep" />
            <span className="zones-canvas__draw-status">
              {!calPoint1 ? 'Click start of reference line' :
               !showCalInput ? 'Click end of reference line' :
               'Enter real distance'}
            </span>
            <button className="zones-canvas__tool zones-canvas__tool--danger" title="Cancel (Esc)"
              onClick={() => { setCalPoint1(null); setCalPoint2(null); setShowCalInput(false); switchTool('select'); }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </>
        )}

        <div className="zones-canvas__floor-label">{activeFloor.floorLabel}</div>
      </div>

      {/* ─── Viewport ─── */}
      <div
        ref={containerRef}
        className="zones-canvas__viewport"
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => { setIsPanning(false); setCursorPos(null); }}
        onDoubleClick={activeTool === 'pan' ? handleFitView : undefined}
        style={{ cursor: getCursor() }}
      >
        <div
          ref={transformRef}
          className="zones-canvas__transform"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg)`,
            transformOrigin: `${displayW / 2}px ${displayH / 2}px`,
            width: displayW,
            height: displayH,
          }}
        >
          {/* PDF image */}
          {imageSrc && (
            <img
              src={imageSrc}
              className="zones-canvas__pdf-image"
              width={displayW}
              height={displayH}
              alt="Floor plan"
              draggable={false}
              style={{ display: 'block', imageRendering: zoom > 2 ? 'pixelated' : 'auto' }}
            />
          )}

          {/* SVG overlay */}
          {displayW > 0 && (
            <svg
              className="zones-canvas__overlay"
              width={displayW}
              height={displayH}
              viewBox={`0 0 ${displayW} ${displayH}`}
              style={{ position: 'absolute', top: 0, left: 0 }}
            >
              {/* ── Existing zones ── */}
              {zones.map(zone => {
                const colors = ZONE_COLORS[zone.type] || ZONE_COLORS.takt_zone;
                const isSelected = selectedZoneId === zone.id;
                const points = zone.vertices.map(v => `${v.x * displayW},${v.y * displayH}`).join(' ');
                if (zone.vertices.length < 3) return null;

                const centX = zone.vertices.reduce((s, v) => s + v.x, 0) / zone.vertices.length * displayW;
                const centY = zone.vertices.reduce((s, v) => s + v.y, 0) / zone.vertices.length * displayH;

                return (
                  <g key={zone.id}>
                    {/* Fill + stroke */}
                    <polygon
                      points={points}
                      fill={colors.fill}
                      stroke={isSelected ? '#1D4ED8' : colors.stroke}
                      strokeWidth={(isSelected ? 3 : 2) / zoom}
                      strokeDasharray={isSelected ? undefined : `${6 / zoom},${3 / zoom}`}
                      style={{ cursor: activeTool === 'select' ? 'move' : 'pointer' }}
                      onClick={(e) => { e.stopPropagation(); setSelectedZoneId(zone.id); }}
                    />

                    {/* Vertex handles when selected */}
                    {isSelected && zone.vertices.map((v, vi) => (
                      <circle
                        key={vi}
                        cx={v.x * displayW}
                        cy={v.y * displayH}
                        r={6 / zoom}
                        fill="#fff"
                        stroke="#1D4ED8"
                        strokeWidth={2 / zoom}
                        style={{ cursor: 'crosshair' }}
                      />
                    ))}

                    {/* Zone label (double-click to rename) */}
                    {editingZoneId !== zone.id && (
                      <text
                        x={centX}
                        y={centY}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        fill={colors.stroke}
                        fontSize={14 / zoom}
                        fontWeight="600"
                        style={{ pointerEvents: 'auto', cursor: 'text' }}
                        onDoubleClick={(e) => { e.stopPropagation(); handleZoneDblClick(zone.id); }}
                      >
                        {zone.name}
                      </text>
                    )}
                  </g>
                );
              })}

              {/* ── Polygon drawing preview ── */}
              {activeTool === 'polygon' && drawingVertices.length > 0 && (
                <g>
                  {drawingVertices.length >= 3 && (
                    <polygon points={previewPoints} fill="rgba(79, 142, 247, 0.08)" stroke="none" />
                  )}
                  <polyline
                    points={previewPoints}
                    fill="none" stroke="#4F8EF7" strokeWidth={2 / zoom} strokeLinejoin="round"
                  />
                  {cursorInDisplay && (
                    <line
                      x1={drawingVertices[drawingVertices.length - 1].x * displayW}
                      y1={drawingVertices[drawingVertices.length - 1].y * displayH}
                      x2={cursorInDisplay.x} y2={cursorInDisplay.y}
                      stroke="#4F8EF7" strokeWidth={1.5 / zoom}
                      strokeDasharray={`${5 / zoom},${4 / zoom}`} opacity={0.6}
                    />
                  )}
                  {isNearClose && cursorInDisplay && drawingVertices.length >= 3 && (
                    <line
                      x1={cursorInDisplay.x} y1={cursorInDisplay.y}
                      x2={drawingVertices[0].x * displayW} y2={drawingVertices[0].y * displayH}
                      stroke="#4F8EF7" strokeWidth={1.5 / zoom}
                      strokeDasharray={`${3 / zoom},${3 / zoom}`} opacity={0.4}
                    />
                  )}
                  {drawingVertices.map((v, i) => (
                    <circle key={i}
                      cx={v.x * displayW} cy={v.y * displayH}
                      r={(i === 0 && isNearClose ? 7 : 5) / zoom}
                      fill={i === 0 && isNearClose ? '#4F8EF7' : '#fff'}
                      stroke="#4F8EF7" strokeWidth={2 / zoom}
                    />
                  ))}
                  {isNearClose && drawingVertices.length >= 3 && (
                    <circle
                      cx={drawingVertices[0].x * displayW} cy={drawingVertices[0].y * displayH}
                      r={10 / zoom} fill="none" stroke="#4F8EF7" strokeWidth={1.5 / zoom} opacity={0.5}
                    />
                  )}
                </g>
              )}

              {/* ── Rectangle preview ── */}
              {isDraggingRect && rectStart && rectEnd && (
                <rect
                  x={Math.min(rectStart.x, rectEnd.x) * displayW}
                  y={Math.min(rectStart.y, rectEnd.y) * displayH}
                  width={Math.abs(rectEnd.x - rectStart.x) * displayW}
                  height={Math.abs(rectEnd.y - rectStart.y) * displayH}
                  fill="rgba(79, 142, 247, 0.1)" stroke="#4F8EF7"
                  strokeWidth={2 / zoom} strokeDasharray={`${6 / zoom},${3 / zoom}`}
                />
              )}

              {/* ── Calibration reference line ── */}
              {activeTool === 'calibrate' && calPoint1 && (
                <g>
                  {/* Point A */}
                  <circle cx={calPoint1.x * displayW} cy={calPoint1.y * displayH}
                    r={6 / zoom} fill="#EF4444" stroke="#fff" strokeWidth={2 / zoom} />

                  {calPoint2 ? (
                    <>
                      {/* Reference line */}
                      <line
                        x1={calPoint1.x * displayW} y1={calPoint1.y * displayH}
                        x2={calPoint2.x * displayW} y2={calPoint2.y * displayH}
                        stroke="#EF4444" strokeWidth={2.5 / zoom}
                        strokeDasharray={`${8 / zoom},${4 / zoom}`}
                      />
                      {/* Point B */}
                      <circle cx={calPoint2.x * displayW} cy={calPoint2.y * displayH}
                        r={6 / zoom} fill="#EF4444" stroke="#fff" strokeWidth={2 / zoom} />
                      {/* Endpoint ticks */}
                      {[calPoint1, calPoint2].map((pt, i) => {
                        const angle = Math.atan2(
                          (calPoint2.y - calPoint1.y) * displayH,
                          (calPoint2.x - calPoint1.x) * displayW,
                        );
                        const perpX = Math.sin(angle) * 12 / zoom;
                        const perpY = -Math.cos(angle) * 12 / zoom;
                        const px = pt.x * displayW;
                        const py = pt.y * displayH;
                        return (
                          <line key={i}
                            x1={px - perpX} y1={py - perpY}
                            x2={px + perpX} y2={py + perpY}
                            stroke="#EF4444" strokeWidth={2 / zoom}
                          />
                        );
                      })}
                    </>
                  ) : cursorInDisplay && (
                    /* Ghost line to cursor while placing point B */
                    <line
                      x1={calPoint1.x * displayW} y1={calPoint1.y * displayH}
                      x2={cursorInDisplay.x} y2={cursorInDisplay.y}
                      stroke="#EF4444" strokeWidth={1.5 / zoom}
                      strokeDasharray={`${6 / zoom},${4 / zoom}`} opacity={0.6}
                    />
                  )}
                </g>
              )}

              {/* ── Snap indicator ── */}
              {snapResult && isDrawing && cursorInDisplay && (
                <g>
                  <circle
                    cx={snapResult.point.x * displayW} cy={snapResult.point.y * displayH}
                    r={6 / zoom} fill="none"
                    stroke={snapResult.type === 'vertex' ? '#EF4444' : snapResult.type === 'midpoint' ? '#F59E0B' : '#10B981'}
                    strokeWidth={2 / zoom}
                  />
                </g>
              )}
            </svg>
          )}

          {/* ── Calibration distance input ── */}
          {showCalInput && calPoint1 && calPoint2 && (
            <div
              className="zones-canvas__cal-input-wrap"
              style={{
                position: 'absolute',
                left: ((calPoint1.x + calPoint2.x) / 2) * displayW,
                top: ((calPoint1.y + calPoint2.y) / 2) * displayH - 20,
                transform: `translate(-50%, -100%) scale(${1 / zoom}) rotate(${-rotation}deg)`,
              }}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <div className="zones-canvas__cal-input-box">
                <label className="zones-canvas__cal-label">Real distance:</label>
                <div className="zones-canvas__cal-row">
                  <input
                    ref={calInputRef}
                    className="zones-canvas__cal-input"
                    type="text"
                    value={calDistInput}
                    onChange={(e) => setCalDistInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitCalibration();
                      if (e.key === 'Escape') { setCalPoint1(null); setCalPoint2(null); setShowCalInput(false); }
                      e.stopPropagation();
                    }}
                    placeholder="e.g. 5m, 150cm"
                  />
                  <button className="zones-canvas__cal-ok" onClick={commitCalibration}>OK</button>
                </div>
              </div>
            </div>
          )}

          {/* ── Inline name editor (positioned at zone centroid, inside transform) ── */}
          {editingZoneId && editCentroid && (
            <div
              className="zones-canvas__name-editor"
              style={{
                position: 'absolute',
                left: editCentroid.x,
                top: editCentroid.y,
                transform: `translate(-50%, -50%) scale(${1 / zoom}) rotate(${-rotation}deg)`,
              }}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <input
                ref={nameInputRef}
                className="zones-canvas__name-input"
                type="text"
                value={editingName}
                onChange={(e) => setEditingName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitName();
                  if (e.key === 'Escape') setEditingZoneId(null);
                  e.stopPropagation();
                }}
                onBlur={commitName}
                placeholder="Zone name…"
              />
            </div>
          )}
        </div>

        {/* Rotation dial */}
        <div className="zones-dial" ref={dialRef} onMouseDown={handleDialMouseDown} title="Drag to rotate plan">
          <svg width="56" height="56" viewBox="0 0 56 56">
            <circle cx="28" cy="28" r="26" fill="var(--c-white)" stroke="var(--c-gray-200)" strokeWidth="1.5" />
            {Array.from({ length: 24 }, (_, i) => {
              const deg = i * 15;
              const rad = (deg - 90) * Math.PI / 180;
              const isMajor = deg % 90 === 0;
              const r1 = isMajor ? 18 : 21;
              const r2 = 25;
              return (
                <line key={i}
                  x1={28 + r1 * Math.cos(rad)} y1={28 + r1 * Math.sin(rad)}
                  x2={28 + r2 * Math.cos(rad)} y2={28 + r2 * Math.sin(rad)}
                  stroke={isMajor ? 'var(--c-gray-500)' : 'var(--c-gray-300)'}
                  strokeWidth={isMajor ? 1.5 : 1}
                />
              );
            })}
            <text x="28" y="12" textAnchor="middle" dominantBaseline="middle" fontSize="8" fontWeight="700" fill="var(--c-gray-500)">N</text>
            <line x1="28" y1="28"
              x2={28 + 20 * Math.cos((rotation - 90) * Math.PI / 180)}
              y2={28 + 20 * Math.sin((rotation - 90) * Math.PI / 180)}
              stroke="var(--c-primary-500)" strokeWidth="2" strokeLinecap="round"
            />
            <circle cx="28" cy="28" r="3" fill="var(--c-primary-500)" />
          </svg>
          {rotation !== 0 && (
            <button className="zones-dial__reset"
              onClick={(e) => { e.stopPropagation(); setRotation(0); }} title="Reset rotation">
              0°
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
