// src/utils/measurement.ts
// Measurement and area calculation utilities for the Visual Zoning Editor.
// Adapted from ProTakeoff's measurement patterns.

import type { Point } from './geometry';
import { distance } from './geometry';

// ─── Scale Calibration ──────────────────────────────────────────────────────

export interface PageCalibration {
  pixelsPerMeter: number;  // core unit — all conversions derive from this
  /** The two points the user drew for calibration (in pixel coords) */
  refPointA?: Point;
  refPointB?: Point;
  /** Real-world distance the user entered (in meters) */
  refDistanceM?: number;
}

// ─── Pre-defined scales ─────────────────────────────────────────────────────

export interface ScalePreset {
  label: string;
  ratio: number;       // e.g. 100 for "1:100"
  pixelsPerMeter: number; // at 72 DPI base
}

const DPI = 72; // PDF base DPI
const INCH_PER_METER = 39.3701;

function metricScale(ratio: number): ScalePreset {
  // At 1:100, 1 meter real = 1cm on paper = 0.01m on paper
  // At 72 DPI: 1 inch = 72 pixels, 1 meter = 39.3701 inches
  // Paper distance for 1m real = 1/ratio meters = (INCH_PER_METER / ratio) inches = (INCH_PER_METER / ratio * DPI) pixels
  const pixelsPerMeter = (INCH_PER_METER * DPI) / ratio;
  return { label: `1:${ratio}`, ratio, pixelsPerMeter };
}

export const METRIC_SCALES: ScalePreset[] = [
  metricScale(10),
  metricScale(20),
  metricScale(25),
  metricScale(50),
  metricScale(75),
  metricScale(100),
  metricScale(125),
  metricScale(150),
  metricScale(200),
  metricScale(250),
  metricScale(500),
  metricScale(1000),
];

// ─── Conversion helpers ─────────────────────────────────────────────────────

export function pixelsToMeters(pixels: number, pixelsPerMeter: number): number {
  return pixels / pixelsPerMeter;
}

export function metersToPixels(meters: number, pixelsPerMeter: number): number {
  return meters * pixelsPerMeter;
}

export function pixelsSqToSqMeters(pixelsSq: number, pixelsPerMeter: number): number {
  return pixelsSq / (pixelsPerMeter * pixelsPerMeter);
}

// ─── Distance calculations ──────────────────────────────────────────────────

/** Calculate real-world distance between two points in meters. */
export function calculateDistance(a: Point, b: Point, pixelsPerMeter: number): number {
  return pixelsToMeters(distance(a, b), pixelsPerMeter);
}

/** Calculate total length of a polyline in meters. */
export function calculatePolylineLength(points: Point[], pixelsPerMeter: number): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += distance(points[i - 1], points[i]);
  }
  return pixelsToMeters(total, pixelsPerMeter);
}

// ─── Area calculations ──────────────────────────────────────────────────────

/** Calculate polygon area using the Shoelace formula. Returns pixel² area. */
export function polygonAreaPixels(vertices: Point[]): number {
  const n = vertices.length;
  if (n < 3) return 0;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    area += vertices[i].x * vertices[j].y;
    area -= vertices[j].x * vertices[i].y;
  }
  return Math.abs(area) / 2;
}

/** Calculate polygon area in square meters. */
export function calculatePolygonArea(vertices: Point[], pixelsPerMeter: number): number {
  return pixelsSqToSqMeters(polygonAreaPixels(vertices), pixelsPerMeter);
}

/** Calculate the geometric centroid of a polygon. */
export function calculatePolygonCentroid(vertices: Point[]): Point {
  const n = vertices.length;
  if (n === 0) return { x: 0, y: 0 };
  if (n === 1) return { ...vertices[0] };
  if (n === 2) return { x: (vertices[0].x + vertices[1].x) / 2, y: (vertices[0].y + vertices[1].y) / 2 };

  let cx = 0, cy = 0, area = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const cross = vertices[i].x * vertices[j].y - vertices[j].x * vertices[i].y;
    cx += (vertices[i].x + vertices[j].x) * cross;
    cy += (vertices[i].y + vertices[j].y) * cross;
    area += cross;
  }
  area /= 2;
  if (Math.abs(area) < 1e-10) {
    // Degenerate polygon, fallback to average
    return {
      x: vertices.reduce((s, v) => s + v.x, 0) / n,
      y: vertices.reduce((s, v) => s + v.y, 0) / n,
    };
  }
  cx /= (6 * area);
  cy /= (6 * area);
  return { x: cx, y: cy };
}

// ─── Dimension parsing ──────────────────────────────────────────────────────

/**
 * Parse user-entered dimension string to meters.
 * Supports: "10.5", "10.5m", "10m 50cm", "1500mm", "10500mm"
 */
export function parseDimensionInput(input: string): number | null {
  const s = input.trim().toLowerCase();
  if (!s) return null;

  // Try pure number (assume meters)
  const pureNum = parseFloat(s);
  if (/^[\d.]+$/.test(s) && !isNaN(pureNum)) return pureNum;

  // Try with unit suffix
  const mMatch = s.match(/^([\d.]+)\s*m$/);
  if (mMatch) return parseFloat(mMatch[1]);

  const cmMatch = s.match(/^([\d.]+)\s*cm$/);
  if (cmMatch) return parseFloat(cmMatch[1]) / 100;

  const mmMatch = s.match(/^([\d.]+)\s*mm$/);
  if (mmMatch) return parseFloat(mmMatch[1]) / 1000;

  // Compound: "10m 50cm" or "10m50"
  const compound = s.match(/^([\d.]+)\s*m\s*([\d.]+)\s*(cm)?$/);
  if (compound) {
    const meters = parseFloat(compound[1]);
    const sub = parseFloat(compound[2]);
    return meters + sub / 100;
  }

  return null;
}

/**
 * Create a calibration from two pixel points and a real-world distance.
 */
export function calibrateFromReference(
  pointA: Point,
  pointB: Point,
  realDistanceMeters: number,
): PageCalibration {
  const pixelDist = distance(pointA, pointB);
  return {
    pixelsPerMeter: pixelDist / realDistanceMeters,
    refPointA: pointA,
    refPointB: pointB,
    refDistanceM: realDistanceMeters,
  };
}

/**
 * Create a calibration from a known scale ratio (e.g. 1:100).
 * Assumes PDF is rendered at 72 DPI base.
 */
export function calibrateFromScale(ratio: number): PageCalibration {
  const pixelsPerMeter = (INCH_PER_METER * DPI) / ratio;
  return { pixelsPerMeter };
}

/**
 * Format area in m² for display.
 */
export function formatArea(sqm: number): string {
  if (sqm >= 1) return `${sqm.toFixed(1)} m²`;
  if (sqm > 0) return `${(sqm * 10000).toFixed(0)} cm²`;
  return '0 m²';
}

/**
 * Format distance in meters for display.
 */
export function formatDistance(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  if (meters >= 1) return `${meters.toFixed(2)} m`;
  if (meters >= 0.01) return `${(meters * 100).toFixed(1)} cm`;
  return `${(meters * 1000).toFixed(0)} mm`;
}
