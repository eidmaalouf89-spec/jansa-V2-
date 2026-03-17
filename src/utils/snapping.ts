// src/utils/snapping.ts
// Magnetic snapping to existing zone vertices and edges.
// Adapted from ProTakeoff's snapping patterns.

import type { Point } from './geometry';
import { distance, pointToLineProjection } from './geometry';

export interface SnapResult {
  /** The snapped position */
  point: Point;
  /** What type of snap occurred */
  type: 'vertex' | 'edge' | 'midpoint' | 'grid' | 'none';
  /** Which zone this snap belongs to (null for grid snap) */
  zoneId?: string;
  /** Original unsnapped position */
  original: Point;
}

export interface SnapTarget {
  zoneId: string;
  vertices: Point[];
}

/**
 * Find the nearest snap point from a world position.
 * Checks vertices first (highest priority), then edge midpoints, then edges.
 *
 * @param worldPos - Current cursor position in drawing coordinates
 * @param targets - All zones/polygons to snap to
 * @param snapRadius - Maximum distance in pixels to consider a snap (default 8)
 * @param excludeZoneId - Optional zone ID to exclude (e.g. the zone being drawn)
 */
export function findSnapPoint(
  worldPos: Point,
  targets: SnapTarget[],
  snapRadius = 8,
  excludeZoneId?: string,
): SnapResult {
  let bestDist = snapRadius;
  let bestResult: SnapResult = { point: worldPos, type: 'none', original: worldPos };

  for (const target of targets) {
    if (target.zoneId === excludeZoneId) continue;
    const verts = target.vertices;
    if (verts.length === 0) continue;

    // Priority 1: Vertex snap (exact corners)
    for (const v of verts) {
      const d = distance(worldPos, v);
      if (d < bestDist) {
        bestDist = d;
        bestResult = {
          point: { ...v },
          type: 'vertex',
          zoneId: target.zoneId,
          original: worldPos,
        };
      }
    }

    // Priority 2: Edge midpoint snap
    if (verts.length >= 2) {
      for (let i = 0; i < verts.length; i++) {
        const j = (i + 1) % verts.length;
        const mid: Point = {
          x: (verts[i].x + verts[j].x) / 2,
          y: (verts[i].y + verts[j].y) / 2,
        };
        const d = distance(worldPos, mid);
        if (d < bestDist) {
          bestDist = d;
          bestResult = {
            point: mid,
            type: 'midpoint',
            zoneId: target.zoneId,
            original: worldPos,
          };
        }
      }
    }

    // Priority 3: Edge snap (nearest point on edge)
    if (verts.length >= 2) {
      for (let i = 0; i < verts.length; i++) {
        const j = (i + 1) % verts.length;
        const proj = pointToLineProjection(worldPos, verts[i], verts[j]);
        if (proj.distance < bestDist) {
          bestDist = proj.distance;
          bestResult = {
            point: proj.closest,
            type: 'edge',
            zoneId: target.zoneId,
            original: worldPos,
          };
        }
      }
    }
  }

  return bestResult;
}

/**
 * Check if a point is near any snap target (simple boolean check).
 */
export function isNearSnapPoint(
  worldPos: Point,
  targets: SnapTarget[],
  snapRadius = 8,
): boolean {
  const result = findSnapPoint(worldPos, targets, snapRadius);
  return result.type !== 'none';
}

/**
 * Snap to a grid (optional, for when no geometry snaps are available).
 */
export function snapToGrid(pos: Point, gridSize: number): Point {
  return {
    x: Math.round(pos.x / gridSize) * gridSize,
    y: Math.round(pos.y / gridSize) * gridSize,
  };
}

/**
 * Constrain angle to 0°, 45°, 90°, 135°, 180° etc. (shift-key behaviour).
 * Given a start point and unconstrained end point, returns the constrained end.
 */
export function constrainAngle(start: Point, end: Point, snapDegrees = 45): Point {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return end;

  const angle = Math.atan2(dy, dx);
  const snapRad = (snapDegrees * Math.PI) / 180;
  const snappedAngle = Math.round(angle / snapRad) * snapRad;

  return {
    x: start.x + len * Math.cos(snappedAngle),
    y: start.y + len * Math.sin(snappedAngle),
  };
}
