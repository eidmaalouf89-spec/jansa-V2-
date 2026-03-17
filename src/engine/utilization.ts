// src/engine/utilization.ts – Crew utilisation curve computation
//
// Uses the difference-array technique for O(n + horizon) complexity.
// Strictly follows [start, end) integer-day semantics.

import type { ScheduledTask } from './types';

export interface CurvePoint {
  day: number;
  crews: number;
}

export interface CurveFilter {
  tradeId?: string;
  sequenceId?: string;
}

/**
 * Build a daily crew-usage curve from scheduled tasks.
 *
 * For each integer day D in [minDay, maxDay):
 *   crewUsage(D) = sum(crewDemand) for tasks where startOffsetDays <= D < endOffsetDays
 *
 * Returns one CurvePoint per day, inclusive of both endpoints of the range,
 * plus a final point at maxDay with crews=0 for clean step-curve rendering.
 */
export function buildCrewCurve(
  items: ScheduledTask[],
  filter?: CurveFilter,
): CurvePoint[] {
  // 1. Filter
  let filtered = items;
  if (filter?.tradeId) {
    filtered = filtered.filter(t => t.tradeId === filter.tradeId);
  }
  if (filter?.sequenceId) {
    filtered = filtered.filter(t => t.sequenceId === filter.sequenceId);
  }

  if (filtered.length === 0) return [];

  // 2. Find horizon
  let minDay = Infinity;
  let maxDay = -Infinity;
  for (const t of filtered) {
    if (t.durationDays <= 0) continue;        // skip zero-duration
    if (t.startOffsetDays < minDay) minDay = t.startOffsetDays;
    if (t.endOffsetDays   > maxDay) maxDay = t.endOffsetDays;
  }

  if (!Number.isFinite(minDay) || minDay >= maxDay) return [];

  // 3. Difference array  [minDay .. maxDay]
  const len = maxDay - minDay + 1;
  const diff = new Int32Array(len);

  for (const t of filtered) {
    if (t.durationDays <= 0 || t.crewDemand <= 0) continue;
    const s = t.startOffsetDays - minDay;
    const e = t.endOffsetDays   - minDay;  // exclusive
    diff[s] += t.crewDemand;
    if (e < len) diff[e] -= t.crewDemand;
  }

  // 4. Prefix sum → absolute usage per day
  const curve: CurvePoint[] = [];
  let running = 0;
  for (let i = 0; i < len; i++) {
    running += diff[i];
    curve.push({ day: minDay + i, crews: running });
  }

  return curve;
}

/**
 * Return the peak crew usage from a curve.
 */
export function getPeakCrews(curve: CurvePoint[]): number {
  let peak = 0;
  for (const p of curve) {
    if (p.crews > peak) peak = p.crews;
  }
  return peak;
}
