/**
 * src/engine/leveling.ts
 *
 * Resource-feasible scheduler using Serial Schedule Generation Scheme (SSGS).
 *
 * Three scheduling strategies:
 *
 * 1) Mode 1 — Takt Time (computeResourceFeasibleSchedule):
 *    Pure ES-based forward-pass SSGS. No optimization.
 *
 * 2) Mode 2 — Constant Mobilization (computeResourceContinuitySchedule):
 *    ES-based SSGS → iterative bidirectional shifting (left + right) to
 *    minimize crew idle gaps across all trades.
 *
 * 3) Mode 3 — Fastest Schedule (computeFastestSchedule):
 *    ES-based SSGS → iterative bidirectional shifting (left + right) to
 *    minimize project horizon (makespan).
 *
 * Both Modes 2 & 3 use the same core optimizer (computeOptimizedSchedule)
 * with different scoring objectives ('min_gaps' vs 'min_makespan').
 *
 * Resource profile is stored as a sparse map: tradeId → Map<day, usedCrews>.
 * Zero-duration milestones never consume resources.
 */

import type { ActivityInstance, Relationship, DepType } from './types';
import { ScheduleError } from './types';

// ─── Types ──────────────────────────────────────────────────────────────────────

export interface TradeCapacity {
  tradeId: string;
  maxCrews: number;
}

export interface LeveledResult {
  activities: ActivityInstance[];   // with es/ef set
  horizonDays: number;
  resourceProfile: ResourceProfile;
}

/** tradeId → Map<day, totalCrewUsage> */
export type ResourceProfile = Map<string, Map<number, number>>;

/** Priority rule for SSGS variant selection */
export type SSGSPriority =
  | 'longest_path'
  | 'most_constrained'
  | 'min_slack'
  | 'most_successors'
  | 'resource_continuity';

// ─── Precedence constraint computation ──────────────────────────────────────────

/**
 * Compute the earliest start (ES) for `toId` given one relationship from `from`.
 * This is the pure constraint formula — no clamping.
 */
function constraintES(
  from: { es: number; ef: number; durationDays: number },
  to: { durationDays: number },
  type: DepType,
  lagDays: number,
): number {
  switch (type) {
    case 'FS': return from.ef + lagDays;                       // to.es >= from.ef + lag
    case 'SS': return from.es + lagDays;                       // to.es >= from.es + lag
    case 'FF': return from.ef + lagDays - to.durationDays;     // to.ef >= from.ef + lag → to.es >= from.ef + lag - to.dur
    case 'SF': return from.es + lagDays - to.durationDays;     // to.ef >= from.es + lag → to.es >= from.es + lag - to.dur
    default:   return 0;
  }
}

// ─── Topological sort (Kahn) ────────────────────────────────────────────────────

function topoSort(
  activities: ActivityInstance[],
  relationships: Relationship[],
): string[] {
  const actIds = new Set(activities.map(a => a.id));
  const succ = new Map<string, string[]>();
  const inDeg = new Map<string, number>();

  for (const a of activities) {
    succ.set(a.id, []);
    inDeg.set(a.id, 0);
  }

  for (const rel of relationships) {
    if (!actIds.has(rel.fromId) || !actIds.has(rel.toId)) continue;
    succ.get(rel.fromId)!.push(rel.toId);
    inDeg.set(rel.toId, (inDeg.get(rel.toId) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const [id, deg] of inDeg) {
    if (deg === 0) queue.push(id);
  }

  const order: string[] = [];
  while (queue.length > 0) {
    // Deterministic: sort queue by id for stable output
    queue.sort();
    const id = queue.shift()!;
    order.push(id);
    for (const to of succ.get(id)!) {
      const nd = (inDeg.get(to) ?? 1) - 1;
      inDeg.set(to, nd);
      if (nd === 0) queue.push(to);
    }
  }

  if (order.length !== activities.length) {
    const involved = activities
      .filter(a => (inDeg.get(a.id) ?? 0) > 0)
      .map(a => a.id);
    throw new ScheduleError(
      `Cycle detected in schedule graph. ${involved.length} activity/activities involved.`,
      involved,
    );
  }

  return order;
}

// ─── Resource profile operations ────────────────────────────────────────────────

function createProfile(): ResourceProfile {
  return new Map();
}

function getUsage(profile: ResourceProfile, tradeId: string, day: number): number {
  return profile.get(tradeId)?.get(day) ?? 0;
}

function addUsage(
  profile: ResourceProfile,
  tradeId: string,
  startDay: number,
  endDay: number,   // exclusive: [startDay, endDay)
  crewDemand: number,
): void {
  if (!tradeId || crewDemand <= 0 || startDay >= endDay) return;
  if (!profile.has(tradeId)) profile.set(tradeId, new Map());
  const tradeProfile = profile.get(tradeId)!;
  for (let d = startDay; d < endDay; d++) {
    tradeProfile.set(d, (tradeProfile.get(d) ?? 0) + crewDemand);
  }
}

/**
 * Check if scheduling an activity at [startDay, startDay+duration) would exceed
 * the trade capacity on any day.
 */
function canScheduleAt(
  profile: ResourceProfile,
  tradeId: string | null,
  startDay: number,
  duration: number,
  crewDemand: number,
  capacityMap: Map<string, number>,
): boolean {
  if (!tradeId || duration <= 0 || crewDemand <= 0) return true;
  const maxCrews = capacityMap.get(tradeId);
  if (maxCrews === undefined) return true; // no limit defined
  if (maxCrews <= 0) return false;          // impossible capacity

  for (let d = startDay; d < startDay + duration; d++) {
    if (getUsage(profile, tradeId, d) + crewDemand > maxCrews) {
      return false;
    }
  }
  return true;
}

// ─── SSGS: Serial Schedule Generation Scheme (original, topo-order based) ───────

export function computeResourceFeasibleSchedule(
  activities: ActivityInstance[],
  relationships: Relationship[],
  tradeCapacities: TradeCapacity[],
): LeveledResult {
  const actMap = new Map<string, ActivityInstance>();
  for (const a of activities) {
    actMap.set(a.id, { ...a, es: 0, ef: a.durationDays });
  }

  // Build capacity lookup
  const capacityMap = new Map<string, number>();
  for (const tc of tradeCapacities) {
    capacityMap.set(tc.tradeId, tc.maxCrews);
  }

  // Build predecessor relationship index: toId → Relationship[]
  const relsByTo = new Map<string, Relationship[]>();
  const actIds = new Set(activities.map(a => a.id));
  for (const rel of relationships) {
    if (!actIds.has(rel.fromId) || !actIds.has(rel.toId)) continue;
    if (!relsByTo.has(rel.toId)) relsByTo.set(rel.toId, []);
    relsByTo.get(rel.toId)!.push(rel);
  }

  // Topological order
  const order = topoSort(activities, relationships);

  // Resource profile
  const profile = createProfile();

  // SSGS: process each activity in topo order
  for (const id of order) {
    const act = actMap.get(id)!;
    const incoming = relsByTo.get(id) ?? [];

    // 1) Compute earliest start from ALL precedence constraints
    let earliestStart = 0;
    for (const rel of incoming) {
      const from = actMap.get(rel.fromId);
      if (!from) continue;
      const c = constraintES(
        { es: from.es!, ef: from.ef!, durationDays: from.durationDays },
        { durationDays: act.durationDays },
        rel.type,
        rel.lagDays,
      );
      if (c > earliestStart) earliestStart = c;
    }

    // Clamp: can't start before day 0
    if (earliestStart < 0) earliestStart = 0;

    // 2) Resource leveling: find first feasible start >= earliestStart
    let t = earliestStart;
    if (act.kind === 'TASK' && act.durationDays > 0 && act.tradeId && act.crewDemand > 0) {
      // Check resource availability, shift forward if needed
      const MAX_SHIFT = 10000; // safety limit to prevent infinite loops
      let shifted = 0;
      while (!canScheduleAt(profile, act.tradeId, t, act.durationDays, act.crewDemand, capacityMap)) {
        t++;
        shifted++;
        if (shifted > MAX_SHIFT) {
          // Can't find a feasible slot — schedule at current position anyway (best-effort)
          break;
        }
      }
    }

    // 3) Set es/ef and update resource profile
    const es = t;
    const ef = es + act.durationDays;
    actMap.set(id, { ...act, es, ef });

    // Milestones (duration=0) don't consume resources
    if (act.kind === 'TASK' && act.durationDays > 0 && act.tradeId) {
      addUsage(profile, act.tradeId, es, ef, act.crewDemand);
    }
  }

  // Compute horizon
  let horizonDays = 0;
  for (const a of actMap.values()) {
    if ((a.ef ?? 0) > horizonDays) horizonDays = a.ef ?? 0;
  }

  return {
    activities: [...actMap.values()],
    horizonDays,
    resourceProfile: profile,
  };
}

// ═══════════════════════════════════════════════════════════════════════════════
// Multi-variant SSGS — tries 4 priority rules and returns the best
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Pre-compute static priority metrics used by the SSGS variants.
 * These are computed ONCE from the unconstrained CPM graph and reused.
 */
interface PriorityMetrics {
  /** V1: longest remaining path (duration-weighted) from each activity to project end */
  longestPath: Map<string, number>;
  /** V3: total slack = LS - ES (from backward pass) */
  slack: Map<string, number>;
  /** V4: total number of transitive successors */
  successorCount: Map<string, number>;
}

function computePriorityMetrics(
  activities: ActivityInstance[],
  relationships: Relationship[],
): PriorityMetrics {
  const actIds = new Set(activities.map(a => a.id));
  const actMap = new Map(activities.map(a => [a.id, a]));

  // Build adjacency
  const succs = new Map<string, string[]>();
  for (const a of activities) {
    succs.set(a.id, []);
  }
  for (const rel of relationships) {
    if (!actIds.has(rel.fromId) || !actIds.has(rel.toId)) continue;
    succs.get(rel.fromId)!.push(rel.toId);
  }

  // ── Forward pass (CPM ES/EF) ─────────────────────────────────────
  const topoOrder = topoSort(activities, relationships);
  const es = new Map<string, number>();
  const ef = new Map<string, number>();

  // Build relsByTo for constraint computation
  const relsByTo = new Map<string, Relationship[]>();
  for (const rel of relationships) {
    if (!actIds.has(rel.fromId) || !actIds.has(rel.toId)) continue;
    if (!relsByTo.has(rel.toId)) relsByTo.set(rel.toId, []);
    relsByTo.get(rel.toId)!.push(rel);
  }

  for (const id of topoOrder) {
    const act = actMap.get(id)!;
    let earlyStart = 0;
    for (const rel of relsByTo.get(id) ?? []) {
      const from = actMap.get(rel.fromId);
      if (!from) continue;
      const c = constraintES(
        { es: es.get(rel.fromId) ?? 0, ef: ef.get(rel.fromId) ?? 0, durationDays: from.durationDays },
        { durationDays: act.durationDays },
        rel.type,
        rel.lagDays,
      );
      if (c > earlyStart) earlyStart = c;
    }
    if (earlyStart < 0) earlyStart = 0;
    es.set(id, earlyStart);
    ef.set(id, earlyStart + act.durationDays);
  }

  // Project horizon
  let horizon = 0;
  for (const v of ef.values()) {
    if (v > horizon) horizon = v;
  }

  // ── Backward pass (LS/LF) ────────────────────────────────────────
  const lf = new Map<string, number>();
  const ls = new Map<string, number>();

  // Build relsByFrom for backward pass
  const relsByFrom = new Map<string, Relationship[]>();
  for (const rel of relationships) {
    if (!actIds.has(rel.fromId) || !actIds.has(rel.toId)) continue;
    if (!relsByFrom.has(rel.fromId)) relsByFrom.set(rel.fromId, []);
    relsByFrom.get(rel.fromId)!.push(rel);
  }

  // Initialize all to horizon
  for (const id of topoOrder) {
    lf.set(id, horizon);
    ls.set(id, horizon - actMap.get(id)!.durationDays);
  }

  // Reverse topo order
  for (let i = topoOrder.length - 1; i >= 0; i--) {
    const id = topoOrder[i];
    const act = actMap.get(id)!;
    let latestFinish = horizon;

    for (const rel of relsByFrom.get(id) ?? []) {
      const toLs = ls.get(rel.toId) ?? horizon;

      // Backward constraint: from.lf based on relationship type
      let c: number;
      switch (rel.type) {
        case 'FS': c = toLs - rel.lagDays; break;
        case 'SS': c = toLs - rel.lagDays + act.durationDays; break;
        case 'FF': c = (lf.get(rel.toId) ?? horizon) - rel.lagDays; break;
        case 'SF': c = (lf.get(rel.toId) ?? horizon) - rel.lagDays + act.durationDays; break;
        default: c = horizon;
      }
      if (c < latestFinish) latestFinish = c;
    }

    lf.set(id, latestFinish);
    ls.set(id, latestFinish - act.durationDays);
  }

  // ── V1: Longest remaining path (duration-weighted distance to end) ────
  const longestPath = new Map<string, number>();
  for (let i = topoOrder.length - 1; i >= 0; i--) {
    const id = topoOrder[i];
    const act = actMap.get(id)!;
    let maxDownstream = 0;
    for (const sId of succs.get(id) ?? []) {
      const sp = longestPath.get(sId) ?? 0;
      if (sp > maxDownstream) maxDownstream = sp;
    }
    longestPath.set(id, act.durationDays + maxDownstream);
  }

  // ── V3: Slack = LS - ES ───────────────────────────────────────────
  const slack = new Map<string, number>();
  for (const id of topoOrder) {
    const s = (ls.get(id) ?? 0) - (es.get(id) ?? 0);
    slack.set(id, Math.max(0, s));
  }

  // ── V4: Transitive successor count ────────────────────────────────
  const successorCount = new Map<string, number>();
  for (let i = topoOrder.length - 1; i >= 0; i--) {
    const id = topoOrder[i];
    let count = 0;
    for (const sId of succs.get(id) ?? []) {
      count += 1 + (successorCount.get(sId) ?? 0);
    }
    successorCount.set(id, count);
  }

  return { longestPath, slack, successorCount };
}

/**
 * Run a single SSGS variant with a priority-based eligible-set scheduler.
 *
 * Instead of following a fixed topological order, this maintains an "eligible set"
 * of activities whose predecessors are all scheduled, and picks the next activity
 * from this set using the given priority rule.
 */
function runSSGSVariant(
  activities: ActivityInstance[],
  relationships: Relationship[],
  capacityMap: Map<string, number>,
  priority: SSGSPriority,
  metrics: PriorityMetrics,
): LeveledResult {
  const actMap = new Map<string, ActivityInstance>();
  for (const a of activities) {
    actMap.set(a.id, { ...a, es: 0, ef: a.durationDays });
  }

  const actIds = new Set(activities.map(a => a.id));

  // Build adjacency
  const succs = new Map<string, string[]>();
  const remainingInDeg = new Map<string, number>();

  for (const a of activities) {
    succs.set(a.id, []);
    remainingInDeg.set(a.id, 0);
  }

  for (const rel of relationships) {
    if (!actIds.has(rel.fromId) || !actIds.has(rel.toId)) continue;
    succs.get(rel.fromId)!.push(rel.toId);
    remainingInDeg.set(rel.toId, (remainingInDeg.get(rel.toId) ?? 0) + 1);
  }

  // Build relsByTo for precedence constraint computation
  const relsByTo = new Map<string, Relationship[]>();
  for (const rel of relationships) {
    if (!actIds.has(rel.fromId) || !actIds.has(rel.toId)) continue;
    if (!relsByTo.has(rel.toId)) relsByTo.set(rel.toId, []);
    relsByTo.get(rel.toId)!.push(rel);
  }

  // Resource profile
  const profile = createProfile();

  // Track last finish day per trade (for resource_continuity priority)
  const tradeLastFinish = new Map<string, number>();

  // Eligible set: activities with in-degree 0
  const eligible = new Set<string>();
  for (const [id, deg] of remainingInDeg) {
    if (deg === 0) eligible.add(id);
  }

  // Priority scoring function
  function scoreFn(id: string): number {
    switch (priority) {
      case 'longest_path':
        // V1: longest remaining path — higher = schedule first
        return metrics.longestPath.get(id) ?? 0;

      case 'most_constrained': {
        // V2: most constrained trade — highest demand/capacity ratio
        const act = actMap.get(id)!;
        if (!act.tradeId || act.crewDemand <= 0) return 0;
        const cap = capacityMap.get(act.tradeId);
        if (cap === undefined || cap <= 0) return 0;
        return (act.crewDemand / cap) * Math.max(1, act.durationDays);
      }

      case 'min_slack':
        // V3: minimum slack — LOWER slack = higher priority, so negate
        return -(metrics.slack.get(id) ?? 0);

      case 'most_successors':
        // V4: most downstream successors — higher = schedule first
        return metrics.successorCount.get(id) ?? 0;

      case 'resource_continuity': {
        // Takt mode priority: keep trades working continuously.
        // Prefer activities whose trade just finished work (highest last-finish).
        // This creates a "follow the trade" pattern: each trade moves through
        // all its locations before we start a different trade, even if that
        // delays the project.
        const act = actMap.get(id)!;
        if (!act.tradeId) return -1; // milestones/bookends: low priority
        const lastFin = tradeLastFinish.get(act.tradeId);
        if (lastFin === undefined) return 0; // trade hasn't started yet
        return lastFin; // higher = more recently finished = pick first
      }

      default:
        return 0;
    }
  }

  // Pick the best eligible activity by priority score (higher = better)
  function pickBest(): string {
    let bestId = '';
    let bestScore = -Infinity;

    for (const id of eligible) {
      const score = scoreFn(id);
      if (score > bestScore || (score === bestScore && id < bestId)) {
        bestScore = score;
        bestId = id;
      }
    }
    return bestId;
  }

  // Schedule all activities
  let scheduled = 0;
  const total = activities.length;

  while (scheduled < total) {
    if (eligible.size === 0) break; // safety

    // Pick the best eligible activity
    const bestId = pickBest();
    eligible.delete(bestId);

    const act = actMap.get(bestId)!;
    const incoming = relsByTo.get(bestId) ?? [];

    // 1) Compute earliest start from ALL scheduled predecessors
    let earliestStart = 0;
    for (const rel of incoming) {
      const from = actMap.get(rel.fromId);
      if (!from) continue;
      const c = constraintES(
        { es: from.es!, ef: from.ef!, durationDays: from.durationDays },
        { durationDays: act.durationDays },
        rel.type,
        rel.lagDays,
      );
      if (c > earliestStart) earliestStart = c;
    }
    if (earliestStart < 0) earliestStart = 0;

    // 2) Resource leveling: find first feasible start >= earliestStart
    let t = earliestStart;
    if (act.kind === 'TASK' && act.durationDays > 0 && act.tradeId && act.crewDemand > 0) {
      const MAX_SHIFT = 10000;
      let shifted = 0;
      while (!canScheduleAt(profile, act.tradeId, t, act.durationDays, act.crewDemand, capacityMap)) {
        t++;
        shifted++;
        if (shifted > MAX_SHIFT) break;
      }
    }

    // 3) Assign es/ef and update resource profile
    const esVal = t;
    const efVal = esVal + act.durationDays;
    actMap.set(bestId, { ...act, es: esVal, ef: efVal });

    if (act.kind === 'TASK' && act.durationDays > 0 && act.tradeId) {
      addUsage(profile, act.tradeId, esVal, efVal, act.crewDemand);
      // Update trade's last finish for resource_continuity scoring
      const prevFin = tradeLastFinish.get(act.tradeId) ?? -1;
      if (efVal > prevFin) tradeLastFinish.set(act.tradeId, efVal);
    }

    // 4) Update successors' in-degree — newly eligible ones enter the set
    for (const succId of succs.get(bestId) ?? []) {
      const nd = (remainingInDeg.get(succId) ?? 1) - 1;
      remainingInDeg.set(succId, nd);
      if (nd === 0) {
        eligible.add(succId);
      }
    }

    scheduled++;
  }

  // Compute horizon
  let horizonDays = 0;
  for (const a of actMap.values()) {
    if ((a.ef ?? 0) > horizonDays) horizonDays = a.ef ?? 0;
  }

  return {
    activities: [...actMap.values()],
    horizonDays,
    resourceProfile: profile,
  };
}

/**
 * Compute peak crew usage across all trades for a resource profile.
 */
function computePeakCrews(profile: ResourceProfile): Map<string, number> {
  const peaks = new Map<string, number>();
  for (const [tradeId, dayMap] of profile) {
    let peak = 0;
    for (const usage of dayMap.values()) {
      if (usage > peak) peak = usage;
    }
    peaks.set(tradeId, peak);
  }
  return peaks;
}

/**
 * Run all 4 SSGS variants and return the one with smallest makespan.
 * Logs a comparison table to console for debugging.
 */
export function computeBestResourceFeasibleSchedule(
  activities: ActivityInstance[],
  relationships: Relationship[],
  tradeCapacities: TradeCapacity[],
): LeveledResult {
  // Build capacity lookup
  const capacityMap = new Map<string, number>();
  for (const tc of tradeCapacities) {
    capacityMap.set(tc.tradeId, tc.maxCrews);
  }

  // Pre-compute priority metrics (CPM-based, computed once)
  const metrics = computePriorityMetrics(activities, relationships);

  const variants: { name: string; priority: SSGSPriority }[] = [
    { name: 'V1:LongestPath', priority: 'longest_path' },
    { name: 'V2:MostConstrained', priority: 'most_constrained' },
    { name: 'V3:MinSlack', priority: 'min_slack' },
    { name: 'V4:MostSuccessors', priority: 'most_successors' },
  ];

  let bestResult: LeveledResult | null = null;
  let bestHorizon = Infinity;
  let bestName = '';

  const logs: string[] = [];

  for (const variant of variants) {
    const result = runSSGSVariant(activities, relationships, capacityMap, variant.priority, metrics);
    const peaks = computePeakCrews(result.resourceProfile);
    const peakEntries = [...peaks.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([tid, p]) => {
        const cap = capacityMap.get(tid);
        return `${tid.slice(0, 12)}=${p}/${cap ?? '?'}`;
      })
      .join(', ');

    logs.push(
      `  ${variant.name}: finish=${result.horizonDays}d, peaks=[${peakEntries}]`,
    );

    if (result.horizonDays < bestHorizon) {
      bestHorizon = result.horizonDays;
      bestResult = result;
      bestName = variant.name;
    }
  }

  console.log(`[SSGS Multi-Variant] Results (${activities.length} activities):`);
  for (const log of logs) console.log(log);
  console.log(`[SSGS Multi-Variant] Winner: ${bestName} (${bestHorizon}d)`);

  return bestResult!;
}

// ═══════════════════════════════════════════════════════════════════════════════
// Bidirectional iterative optimizer (used by Modes 2 & 3)
// ═══════════════════════════════════════════════════════════════════════════════
//
// Phase 1: Standard forward-pass SSGS schedules all activities at Early Start.
//
// Phase 2: Iterative bidirectional shifting across all trades:
//   For each trade, sort its TASK activities by current ES.
//   For each consecutive pair (A, B) with a crew-idle gap:
//     - LEFT-SHIFT B earlier (toward A) if predecessors allow and crews available
//     - RIGHT-SHIFT A later (toward B) if successors allow and crews available
//   Repeat until convergence (no improvement in objective metric).
//
// Two optimization objectives:
//   'min_gaps'     — Mode 2: minimize total crew-idle-gap days across all trades
//   'min_makespan' — Mode 3: minimize project finish day (horizon)
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Remove usage for an activity from the resource profile.
 * (Inverse of addUsage — needed for shift operations.)
 */
function removeUsage(
  profile: ResourceProfile,
  tradeId: string,
  startDay: number,
  endDay: number,
  crewDemand: number,
): void {
  if (!tradeId || crewDemand <= 0 || startDay >= endDay) return;
  const tradeProfile = profile.get(tradeId);
  if (!tradeProfile) return;
  for (let d = startDay; d < endDay; d++) {
    const cur = tradeProfile.get(d) ?? 0;
    const next = cur - crewDemand;
    if (next <= 0) {
      tradeProfile.delete(d);
    } else {
      tradeProfile.set(d, next);
    }
  }
}

/**
 * Compute the earliest an activity can start given all predecessor constraints.
 * Used for left-shifting: we can't start before all predecessors allow.
 */
function computeEarliestStart(
  actId: string,
  actMap: Map<string, ActivityInstance>,
  relsByTo: Map<string, Relationship[]>,
): number {
  const act = actMap.get(actId)!;
  let earliest = 0;

  for (const rel of relsByTo.get(actId) ?? []) {
    const pred = actMap.get(rel.fromId);
    if (!pred) continue;

    const c = constraintES(
      { es: pred.es!, ef: pred.ef!, durationDays: pred.durationDays },
      { durationDays: act.durationDays },
      rel.type,
      rel.lagDays,
    );
    if (c > earliest) earliest = c;
  }

  return Math.max(0, earliest);
}

/**
 * Compute the latest an activity can start without violating any
 * successor constraint or exceeding the horizon.
 */
function computeLatestStart(
  actId: string,
  actMap: Map<string, ActivityInstance>,
  relsByFrom: Map<string, Relationship[]>,
  horizon: number,
): number {
  const act = actMap.get(actId)!;
  let latestStart = horizon - act.durationDays;

  for (const rel of relsByFrom.get(actId) ?? []) {
    const succ = actMap.get(rel.toId);
    if (!succ) continue;
    const succES = succ.es ?? 0;

    let limit: number;
    switch (rel.type) {
      case 'FS': limit = succES - rel.lagDays - act.durationDays; break;
      case 'SS': limit = succES - rel.lagDays; break;
      case 'FF': limit = succES + succ.durationDays - rel.lagDays - act.durationDays; break;
      case 'SF': limit = succES + succ.durationDays - rel.lagDays; break;
      default: limit = horizon;
    }
    if (limit < latestStart) latestStart = limit;
  }

  return latestStart;
}

/**
 * Compute total crew-idle-gap days across all trades.
 * For each trade, count days within [firstStart, lastFinish] where no crew is working.
 */
function computeTotalGapDays(
  actMap: Map<string, ActivityInstance>,
): number {
  const byTrade = new Map<string, { minES: number; maxEF: number; days: Set<number> }>();

  for (const act of actMap.values()) {
    if (act.kind !== 'TASK' || !act.tradeId || act.durationDays <= 0) continue;
    const es = act.es ?? 0;
    const ef = act.ef ?? 0;

    if (!byTrade.has(act.tradeId)) {
      byTrade.set(act.tradeId, { minES: es, maxEF: ef, days: new Set() });
    }
    const entry = byTrade.get(act.tradeId)!;
    if (es < entry.minES) entry.minES = es;
    if (ef > entry.maxEF) entry.maxEF = ef;
    for (let d = es; d < ef; d++) {
      entry.days.add(d);
    }
  }

  let totalGap = 0;
  for (const { minES, maxEF, days } of byTrade.values()) {
    for (let d = minES; d < maxEF; d++) {
      if (!days.has(d)) totalGap++;
    }
  }
  return totalGap;
}

/**
 * Compute project horizon (max EF across all activities).
 */
function computeHorizon(actMap: Map<string, ActivityInstance>): number {
  let h = 0;
  for (const a of actMap.values()) {
    if ((a.ef ?? 0) > h) h = a.ef ?? 0;
  }
  return h;
}

/** Optimization objective for the iterative optimizer */
export type OptimizeObjective = 'min_gaps' | 'min_makespan';

/**
 * Try to move an activity to a new start position.
 * Removes old usage, checks resource feasibility at target, commits or rolls back.
 * Returns the new start day if successful, or null if no improvement possible.
 */
function tryShiftActivity(
  act: ActivityInstance,
  targetStart: number,
  currentES: number,
  profile: ResourceProfile,
  capacityMap: Map<string, number>,
  searchDirection: 'toward_earlier' | 'toward_later',
): number | null {
  if (targetStart === currentES) return null;

  const currentEF = currentES + act.durationDays;

  if (act.tradeId && act.crewDemand > 0) {
    // Remove current usage
    removeUsage(profile, act.tradeId, currentES, currentEF, act.crewDemand);

    // Search for feasible slot
    let t = targetStart;
    if (searchDirection === 'toward_earlier') {
      // Walk forward from target until feasible or back to current
      while (t < currentES) {
        if (canScheduleAt(profile, act.tradeId, t, act.durationDays, act.crewDemand, capacityMap)) break;
        t++;
      }
      if (t >= currentES) {
        // No improvement — restore
        addUsage(profile, act.tradeId, currentES, currentEF, act.crewDemand);
        return null;
      }
    } else {
      // Walk backward from target until feasible or back to current
      while (t > currentES) {
        if (canScheduleAt(profile, act.tradeId, t, act.durationDays, act.crewDemand, capacityMap)) break;
        t--;
      }
      if (t <= currentES) {
        // No improvement — restore
        addUsage(profile, act.tradeId, currentES, currentEF, act.crewDemand);
        return null;
      }
    }

    // Commit
    addUsage(profile, act.tradeId, t, t + act.durationDays, act.crewDemand);
    return t;
  }

  // No resource constraints — just move
  return targetStart;
}

/**
 * Bidirectional iterative optimizer.
 *
 * Phase 1: ES-based SSGS baseline.
 * Phase 2: Iterative left+right shifting to optimize the given objective.
 *
 * Used by:
 *   Mode 2 (Constant Mobilization): objective = 'min_gaps'
 *   Mode 3 (Fastest Schedule):      objective = 'min_makespan'
 */
export function computeOptimizedSchedule(
  activities: ActivityInstance[],
  relationships: Relationship[],
  tradeCapacities: TradeCapacity[],
  objective: OptimizeObjective,
): LeveledResult {
  const label = objective === 'min_gaps' ? 'ConstantMob' : 'FastestSchedule';

  // ── Phase 1: Standard ES-based SSGS ─────────────────────────────────────
  const phase1 = computeResourceFeasibleSchedule(activities, relationships, tradeCapacities);

  const phase1Horizon = phase1.horizonDays;
  if (phase1Horizon <= 0) return phase1;

  // ── Phase 2: Iterative bidirectional shifting ───────────────────────────

  const capacityMap = new Map<string, number>();
  for (const tc of tradeCapacities) {
    capacityMap.set(tc.tradeId, tc.maxCrews);
  }

  // Build mutable activity map from phase 1
  const actMap = new Map<string, ActivityInstance>();
  for (const a of phase1.activities) {
    actMap.set(a.id, { ...a });
  }
  const actIds = new Set(activities.map(a => a.id));

  // Build relationship indices
  const relsByFrom = new Map<string, Relationship[]>();
  const relsByTo = new Map<string, Relationship[]>();
  for (const rel of relationships) {
    if (!actIds.has(rel.fromId) || !actIds.has(rel.toId)) continue;
    if (!relsByFrom.has(rel.fromId)) relsByFrom.set(rel.fromId, []);
    relsByFrom.get(rel.fromId)!.push(rel);
    if (!relsByTo.has(rel.toId)) relsByTo.set(rel.toId, []);
    relsByTo.get(rel.toId)!.push(rel);
  }

  // Mutable resource profile
  const profile = phase1.resourceProfile;

  // Collect trade IDs with TASK activities
  const tradeIds = new Set<string>();
  for (const a of actMap.values()) {
    if (a.kind === 'TASK' && a.tradeId && a.durationDays > 0) {
      tradeIds.add(a.tradeId);
    }
  }

  // Objective scoring
  function score(): number {
    return objective === 'min_gaps'
      ? computeTotalGapDays(actMap)
      : computeHorizon(actMap);
  }

  const MAX_ITERATIONS = 30;
  let totalShifted = 0;
  let prevScore = score();

  for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
    let iterShifted = 0;
    const horizon = computeHorizon(actMap);

    for (const tradeId of tradeIds) {
      // Get TASK activities for this trade, sorted by current ES
      const tradeActs = [...actMap.values()]
        .filter(a => a.kind === 'TASK' && a.tradeId === tradeId && a.durationDays > 0)
        .sort((a, b) => (a.es ?? 0) - (b.es ?? 0));

      if (tradeActs.length < 2) continue;

      for (let i = 0; i < tradeActs.length - 1; i++) {
        const actA = actMap.get(tradeActs[i].id)!;
        const actB = actMap.get(tradeActs[i + 1].id)!;

        const aES = actA.es ?? 0;
        const aEF = actA.ef ?? 0;
        const bES = actB.es ?? 0;

        const gap = bES - aEF;
        if (gap <= 0) continue; // already continuous

        // ── LEFT-SHIFT B: pull actB earlier toward actA ──────────────
        {
          // Earliest B can start = max of predecessor constraints
          const earliestB = computeEarliestStart(actB.id, actMap, relsByTo);
          // Desired: B starts right when A finishes
          const desiredB = aEF;
          const targetB = Math.max(desiredB, earliestB);

          if (targetB < bES) {
            const newStart = tryShiftActivity(
              actB, targetB, bES, profile, capacityMap, 'toward_earlier',
            );
            if (newStart !== null) {
              actMap.set(actB.id, { ...actB, es: newStart, ef: newStart + actB.durationDays });
              iterShifted++;
              continue; // re-evaluate this pair in next iteration
            }
          }
        }

        // ── RIGHT-SHIFT A: push actA later toward actB ──────────────
        {
          const latestA = computeLatestStart(actA.id, actMap, relsByFrom, horizon);
          // Desired: A finishes right when B starts
          const desiredA = bES - actA.durationDays;
          const targetA = Math.min(desiredA, latestA);

          if (targetA > aES) {
            const newStart = tryShiftActivity(
              actA, targetA, aES, profile, capacityMap, 'toward_later',
            );
            if (newStart !== null) {
              actMap.set(actA.id, { ...actA, es: newStart, ef: newStart + actA.durationDays });
              iterShifted++;
            }
          }
        }
      }
    }

    totalShifted += iterShifted;

    // Check convergence
    const newScore = score();
    if (iterShifted === 0 || newScore >= prevScore) {
      console.log(
        `[${label}] Converged at iteration ${iter + 1}: ` +
        `score ${prevScore} → ${newScore}, shifted=${iterShifted}`,
      );
      break;
    }
    prevScore = newScore;
  }

  const finalHorizon = computeHorizon(actMap);
  const finalGaps = computeTotalGapDays(actMap);

  console.log(
    `[${label}] Phase1 horizon=${phase1Horizon}d → final horizon=${finalHorizon}d, ` +
    `total shifted=${totalShifted}, remaining gaps=${finalGaps} days`,
  );

  return {
    activities: [...actMap.values()],
    horizonDays: finalHorizon,
    resourceProfile: profile,
  };
}

/**
 * Mode 2: Constant Mobilization — schedule each task continuously across locations.
 *
 * Algorithm:
 *   Phase 1: Standard SSGS baseline (all constraints met, milestones placed).
 *   Phase 2: For each task chain (in sequence order), re-schedule the chain
 *            so the task flows back-to-back across locations with ZERO gaps.
 *            Predecessor constraints (SEQ_LINK, HANDOFF) and resource capacity
 *            are respected; the chain start is pushed right as needed.
 *   Phase 3: Update milestone positions to match the new task positions.
 *
 * @param chains  Ordered list of task chains. Each chain is an array of activity IDs
 *                for the SAME task across locations in path order.
 *                Chains are ordered by sequence task order (task 1 before task 2, etc.).
 *                This ensures predecessors (earlier tasks) are compacted before successors.
 */
export function computeConstantMobScheduleCore(
  activities: ActivityInstance[],
  relationships: Relationship[],
  tradeCapacities: TradeCapacity[],
  chains: { activityIds: string[] }[],
): LeveledResult {
  // ── Phase 1: Standard SSGS baseline ──────────────────────────────────────
  const baseline = computeResourceFeasibleSchedule(activities, relationships, tradeCapacities);

  if (baseline.horizonDays <= 0) return baseline;

  // ── Build mutable state from baseline ────────────────────────────────────
  const actMap = new Map<string, ActivityInstance>();
  for (const a of baseline.activities) {
    actMap.set(a.id, { ...a });
  }

  const capacityMap = new Map<string, number>();
  for (const tc of tradeCapacities) {
    capacityMap.set(tc.tradeId, tc.maxCrews);
  }

  const profile = baseline.resourceProfile;

  // Build predecessor index (toId → relationships[])
  const actIds = new Set(activities.map(a => a.id));
  const relsByTo = new Map<string, Relationship[]>();
  for (const rel of relationships) {
    if (!actIds.has(rel.fromId) || !actIds.has(rel.toId)) continue;
    if (!relsByTo.has(rel.toId)) relsByTo.set(rel.toId, []);
    relsByTo.get(rel.toId)!.push(rel);
  }

  // ── Phase 2: Compact each chain to be continuous ─────────────────────────

  // FIRST: Remove ALL chain activities from the resource profile.
  // This ensures the first chain can start at the earliest possible date
  // (same as Mode 1) without being blocked by other chains' Phase 1 positions.
  // Each chain will be added back to the profile as it is compacted.
  const allChainActIds = new Set<string>();
  for (const chain of chains) {
    for (const id of chain.activityIds) {
      allChainActIds.add(id);
      const act = actMap.get(id);
      if (act && act.kind === 'TASK' && act.durationDays > 0 && act.tradeId && act.crewDemand > 0) {
        removeUsage(profile, act.tradeId, act.es!, act.ef!, act.crewDemand);
      }
    }
  }

  let totalChainsMoved = 0;

  for (const chain of chains) {
    // Resolve chain activities (only real TASK activities with duration)
    const chainActs: ActivityInstance[] = [];
    for (const id of chain.activityIds) {
      const act = actMap.get(id);
      if (act && act.kind === 'TASK' && act.durationDays > 0) {
        chainActs.push(act);
      }
    }

    if (chainActs.length < 1) continue;

    // Compute earliest start for each activity from EXTERNAL predecessors only
    // (skip chain-internal deps so we can force back-to-back placement)
    const chainIdSet = new Set(chain.activityIds);
    const earliests: number[] = [];

    for (const act of chainActs) {
      let earliest = 0;
      for (const rel of relsByTo.get(act.id) ?? []) {
        if (chainIdSet.has(rel.fromId)) continue; // skip chain-internal
        const pred = actMap.get(rel.fromId);
        if (!pred || pred.es === undefined) continue;
        const c = constraintES(
          { es: pred.es, ef: pred.ef!, durationDays: pred.durationDays },
          { durationDays: act.durationDays },
          rel.type,
          rel.lagDays,
        );
        if (c > earliest) earliest = c;
      }
      earliests.push(Math.max(0, earliest));
    }

    // ── Per-activity greedy placement with crew-aware parallelism ──────
    // Each location starts at its OWN earliest time (not a single rigid
    // chainStart for the whole chain). The resource profile naturally
    // handles parallelism: canScheduleAt checks cumulative crew usage
    // from both this chain's already-placed activities AND other chains.
    //
    // This allows flexible relationships between locations:
    //   maxCrews=6, demand=2 → 3 locations can run in parallel (SS+0)
    //   maxCrews=2, demand=2 → sequential (FS+0)
    //   partial overlap → SS+lag or FS-lag depending on predecessor timing
    //
    // Each activity is placed at:
    //   max(predecessor earliest, path order SS+0, first resource-feasible slot)

    let prevActStart = 0; // path order: each location starts >= previous (SS+0)

    for (let i = 0; i < chainActs.length; i++) {
      const act = chainActs[i];

      // 1) Predecessor constraint (from external predecessors)
      // 2) Path builder order: must start >= previous location's start (SS+0)
      let actStart = Math.max(earliests[i], prevActStart);

      // 3) Resource feasibility: find first feasible slot >= actStart
      if (act.tradeId && act.crewDemand > 0 && act.durationDays > 0) {
        let shifted = 0;
        while (!canScheduleAt(profile, act.tradeId, actStart, act.durationDays, act.crewDemand, capacityMap)) {
          actStart++;
          shifted++;
          if (shifted > 10000) break;
        }
      }

      // 4) Commit: update actMap and resource profile
      const es = actStart;
      const ef = es + act.durationDays;
      actMap.set(act.id, { ...act, es, ef });

      if (act.tradeId && act.crewDemand > 0 && act.durationDays > 0) {
        addUsage(profile, act.tradeId, es, ef, act.crewDemand);
      }

      // Track if this activity moved from baseline
      if (es !== (act.es ?? 0)) totalChainsMoved++;

      prevActStart = es; // SS+0: next location starts >= this one
    }

    // ── Backward pass: close crew idle gaps within chain ──────────────
    // Group activities into time-overlapping "waves" (parallel activities
    // form one wave). Then delay earlier waves so they connect to later
    // waves with no idle crew gaps.
    //
    // Example with parallelism=1:
    //   Forward: AP1[D5-D7] AP2[D10-D12] AP3[D12-D14]
    //   Gap between AP1 and AP2 = 3 days
    //   Backward: shift AP1 right by 3 → AP1[D8-D10] AP2[D10-D12] AP3[D12-D14]
    //   Result: continuous crew flow, no idle days.
    //
    // Example with parallelism=2:
    //   Forward: AP1[D5-D7] AP2[D5-D7] AP3[D10-D12]
    //   Wave 0={AP1,AP2}[D5-D7], Wave 1={AP3}[D10-D12]
    //   Gap = 3 days → shift wave 0 by 3
    //   Result: AP1[D8-D10] AP2[D8-D10] AP3[D10-D12] → continuous

    if (chainActs.length > 1) {
      // Build waves: groups of activities with overlapping time spans
      interface ChainWave { actIndices: number[]; minES: number; maxEF: number; }
      const waves: ChainWave[] = [];

      // Sort chain activity indices by ES for wave detection
      const byES = chainActs.map((_, i) => i)
        .sort((a, b) => actMap.get(chainActs[a].id)!.es! - actMap.get(chainActs[b].id)!.es!);

      for (const idx of byES) {
        const act = actMap.get(chainActs[idx].id)!;
        const lastWave = waves.length > 0 ? waves[waves.length - 1] : null;
        if (lastWave && act.es! < lastWave.maxEF) {
          // Overlaps with current wave (parallel activity)
          lastWave.actIndices.push(idx);
          if (act.ef! > lastWave.maxEF) lastWave.maxEF = act.ef!;
        } else {
          // New wave
          waves.push({ actIndices: [idx], minES: act.es!, maxEF: act.ef! });
        }
      }

      // Process waves backward: delay earlier waves to close gaps
      for (let w = waves.length - 2; w >= 0; w--) {
        const gap = waves[w + 1].minES - waves[w].maxEF;
        if (gap <= 0) continue; // already touching or overlapping

        // Remove all activities in this wave and earlier from profile
        const toShift: number[] = [];
        for (let ww = w; ww >= 0; ww--) {
          for (const idx of waves[ww].actIndices) {
            toShift.push(idx);
            const act = actMap.get(chainActs[idx].id)!;
            if (act.tradeId && act.crewDemand > 0 && act.durationDays > 0) {
              removeUsage(profile, act.tradeId, act.es!, act.ef!, act.crewDemand);
            }
          }
        }

        // Re-add shifted by gap, checking resource feasibility
        for (const idx of toShift) {
          const act = actMap.get(chainActs[idx].id)!;
          let newES = act.es! + gap;

          // Check resource feasibility at new position, shift further if needed
          if (act.tradeId && act.crewDemand > 0 && act.durationDays > 0) {
            let extra = 0;
            while (!canScheduleAt(profile, act.tradeId, newES, act.durationDays, act.crewDemand, capacityMap)) {
              newES++;
              extra++;
              if (extra > 10000) break;
            }
          }

          const newEF = newES + act.durationDays;
          actMap.set(chainActs[idx].id, { ...act, es: newES, ef: newEF });
          if (act.tradeId && act.crewDemand > 0 && act.durationDays > 0) {
            addUsage(profile, act.tradeId, newES, newEF, act.crewDemand);
          }
        }

        // Update wave bounds after shift
        for (let ww = w; ww >= 0; ww--) {
          let minES = Infinity, maxEF = 0;
          for (const idx of waves[ww].actIndices) {
            const a = actMap.get(chainActs[idx].id)!;
            if (a.es! < minES) minES = a.es!;
            if (a.ef! > maxEF) maxEF = a.ef!;
          }
          waves[ww].minES = minES;
          waves[ww].maxEF = maxEF;
        }
      }
    }
  }

  // ── Phase 3: Update milestones to match new task positions ───────────────
  // Group tasks by (trainId, locationId) to find min ES and max EF
  const locTaskBounds = new Map<string, { minES: number; maxEF: number }>();

  for (const act of actMap.values()) {
    if (act.kind !== 'TASK' || act.durationDays <= 0) continue;
    const key = `${act.trainId}__${act.locationId}`;
    const bounds = locTaskBounds.get(key) ?? { minES: Infinity, maxEF: 0 };
    const es = act.es ?? 0;
    const ef = act.ef ?? 0;
    if (es < bounds.minES) bounds.minES = es;
    if (ef > bounds.maxEF) bounds.maxEF = ef;
    locTaskBounds.set(key, bounds);
  }

  for (const act of actMap.values()) {
    if (act.kind === 'LOC_START') {
      const key = `${act.trainId}__${act.locationId}`;
      const bounds = locTaskBounds.get(key);
      if (bounds && bounds.minES !== Infinity) {
        actMap.set(act.id, { ...act, es: bounds.minES, ef: bounds.minES });
      }
    } else if (act.kind === 'LOC_FINISH') {
      const key = `${act.trainId}__${act.locationId}`;
      const bounds = locTaskBounds.get(key);
      if (bounds) {
        actMap.set(act.id, { ...act, es: bounds.maxEF, ef: bounds.maxEF });
      }
    }
  }

  // Compute final horizon
  let horizonDays = 0;
  for (const a of actMap.values()) {
    if ((a.ef ?? 0) > horizonDays) horizonDays = a.ef ?? 0;
  }

  console.log(
    `[ConstantMob] Phase1 horizon=${baseline.horizonDays}d → Phase2 horizon=${horizonDays}d, ` +
    `chains compacted=${totalChainsMoved}/${chains.length}`,
  );

  return {
    activities: [...actMap.values()],
    horizonDays,
    resourceProfile: profile,
  };
}

/**
 * Mode 3: Fastest Schedule — minimize makespan via iterative optimization.
 */
export function computeFastestSchedule(
  activities: ActivityInstance[],
  relationships: Relationship[],
  tradeCapacities: TradeCapacity[],
): LeveledResult {
  return computeOptimizedSchedule(activities, relationships, tradeCapacities, 'min_makespan');
}

// ─── Resource checking (no leveling) — for issue detection ──────────────────────

export interface ResourceOverload {
  tradeId: string;
  day: number;
  used: number;
  capacity: number;
  activityIds: string[];
}

/**
 * Given a set of already-scheduled activities (with es/ef set), check for
 * trade capacity violations.
 */
export function checkResourceOverloads(
  activities: ActivityInstance[],
  tradeCapacities: TradeCapacity[],
): ResourceOverload[] {
  const capacityMap = new Map<string, number>();
  for (const tc of tradeCapacities) {
    capacityMap.set(tc.tradeId, tc.maxCrews);
  }

  // Build per-trade, per-day usage + activity tracking
  const usageMap = new Map<string, Map<number, { total: number; actIds: string[] }>>();

  for (const act of activities) {
    if (act.kind !== 'TASK' || !act.tradeId || act.durationDays <= 0) continue;
    const es = act.es ?? 0;
    const ef = act.ef ?? es;

    if (!usageMap.has(act.tradeId)) usageMap.set(act.tradeId, new Map());
    const tradeUsage = usageMap.get(act.tradeId)!;

    for (let d = es; d < ef; d++) {
      if (!tradeUsage.has(d)) tradeUsage.set(d, { total: 0, actIds: [] });
      const dayData = tradeUsage.get(d)!;
      dayData.total += act.crewDemand;
      dayData.actIds.push(act.id);
    }
  }

  // Find overloads
  const overloads: ResourceOverload[] = [];
  for (const [tradeId, dayMap] of usageMap) {
    const maxCrews = capacityMap.get(tradeId);
    if (maxCrews === undefined) continue;
    for (const [day, { total, actIds }] of dayMap) {
      if (total > maxCrews) {
        overloads.push({ tradeId, day, used: total, capacity: maxCrews, activityIds: actIds });
      }
    }
  }

  // Sort for deterministic output
  overloads.sort((a, b) => {
    if (a.tradeId !== b.tradeId) return a.tradeId.localeCompare(b.tradeId);
    return a.day - b.day;
  });

  return overloads;
}
