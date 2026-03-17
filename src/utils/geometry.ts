// src/utils/geometry.ts
// Core geometry utilities for the Visual Zoning Editor.
// Adapted from ProTakeoff's geometry patterns — standard computational geometry.

export interface Point {
  x: number;
  y: number;
}

/** Ray-casting algorithm for point-in-polygon test. */
export function pointInPolygon(point: Point, polygon: Point[]): boolean {
  const n = polygon.length;
  if (n < 3) return false;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = polygon[i].x, yi = polygon[i].y;
    const xj = polygon[j].x, yj = polygon[j].y;
    if (((yi > point.y) !== (yj > point.y)) &&
        (point.x < (xj - xi) * (point.y - yi) / (yj - yi) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

/** Compute bounding box of a polygon. */
export function polygonBounds(polygon: Point[]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of polygon) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

/** Euclidean distance between two points. */
export function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Project a point onto a line segment, return closest point and distance. */
export function pointToLineProjection(
  point: Point,
  lineStart: Point,
  lineEnd: Point,
): { closest: Point; distance: number; t: number } {
  const dx = lineEnd.x - lineStart.x;
  const dy = lineEnd.y - lineStart.y;
  const lenSq = dx * dx + dy * dy;

  if (lenSq === 0) {
    // Degenerate segment (zero length)
    const d = distance(point, lineStart);
    return { closest: { ...lineStart }, distance: d, t: 0 };
  }

  // Parameter t: projection of point onto infinite line, clamped to [0,1] for segment
  let t = ((point.x - lineStart.x) * dx + (point.y - lineStart.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));

  const closest: Point = {
    x: lineStart.x + t * dx,
    y: lineStart.y + t * dy,
  };

  return { closest, distance: distance(point, closest), t };
}

/** Distance from a point to a line segment. */
export function pointToLineDistance(point: Point, lineStart: Point, lineEnd: Point): number {
  return pointToLineProjection(point, lineStart, lineEnd).distance;
}

/** Check if a point is near any edge of a polygon. */
export function pointNearPolygonEdge(point: Point, polygon: Point[], threshold: number): boolean {
  const n = polygon.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (pointToLineDistance(point, polygon[i], polygon[j]) <= threshold) return true;
  }
  return false;
}

/** Get the nearest segment of a polygon to a point. */
export function getNearestSegment(
  point: Point,
  polygon: Point[],
): { segIndex: number; distance: number; closest: Point } | null {
  const n = polygon.length;
  if (n < 2) return null;

  let best = { segIndex: 0, distance: Infinity, closest: { x: 0, y: 0 } };
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const proj = pointToLineProjection(point, polygon[i], polygon[j]);
    if (proj.distance < best.distance) {
      best = { segIndex: i, distance: proj.distance, closest: proj.closest };
    }
  }
  return best;
}

/** Get nearest vertex of a polygon to a point. */
export function getNearestVertex(
  point: Point,
  polygon: Point[],
): { vertexIndex: number; distance: number } | null {
  if (polygon.length === 0) return null;
  let bestIdx = 0;
  let bestDist = distance(point, polygon[0]);
  for (let i = 1; i < polygon.length; i++) {
    const d = distance(point, polygon[i]);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return { vertexIndex: bestIdx, distance: bestDist };
}

/** Angle between two points in radians. */
export function angleBetween(a: Point, b: Point): number {
  return Math.atan2(b.y - a.y, b.x - a.x);
}

/** Midpoint of two points. */
export function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
