// src/engine/cpm.ts – Forward-pass CPM with FS/SS/FF/SF + Kahn topological sort
import type { ActivityInstance, Relationship } from './types';
import { ScheduleError } from './types';

export interface EarlyTimes {
  activitiesUpdated: ActivityInstance[];
  horizonDays: number;
  /** Kahn topological order of activity IDs (stable, deterministic) */
  topoOrder: string[];
}

export function computeEarlyTimes(
  activities: ActivityInstance[],
  relationships: Relationship[],
): EarlyTimes {
  const actMap = new Map<string, ActivityInstance>();
  for (const a of activities) actMap.set(a.id, { ...a, es: 0, ef: a.durationDays });

  // ── Build adjacency & in-degree for Kahn ────────────────────────────────────
  const succ = new Map<string, string[]>();
  const pred = new Map<string, string[]>();

  for (const a of activities) {
    if (!succ.has(a.id)) succ.set(a.id, []);
    if (!pred.has(a.id)) pred.set(a.id, []);
  }

  for (const rel of relationships) {
    // Only add edges for activities that exist
    if (!actMap.has(rel.fromId) || !actMap.has(rel.toId)) continue;
    succ.get(rel.fromId)?.push(rel.toId);
    pred.get(rel.toId)?.push(rel.fromId);
  }

  // Build in-degree map
  const inDegree = new Map<string, number>();
  for (const a of activities) inDegree.set(a.id, 0);
  for (const [, tos] of succ) {
    for (const to of tos) inDegree.set(to, (inDegree.get(to) ?? 0) + 1);
  }

  // ── Kahn's algorithm ─────────────────────────────────────────────────────────
  const queue: string[] = [];
  for (const [id, deg] of inDegree) {
    if (deg === 0) queue.push(id);
  }

  const topoOrder: string[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    topoOrder.push(id);
    for (const to of succ.get(id) ?? []) {
      const newDeg = (inDegree.get(to) ?? 1) - 1;
      inDegree.set(to, newDeg);
      if (newDeg === 0) queue.push(to);
    }
  }

  // ── Cycle detection ──────────────────────────────────────────────────────────
  if (topoOrder.length !== activities.length) {
    const involved = activities
      .filter((a) => (inDegree.get(a.id) ?? 0) > 0)
      .map((a) => a.id);
    throw new ScheduleError(
      `Cycle detected in schedule graph. ${involved.length} activity/activities involved.`,
      involved,
    );
  }

  // ── Forward pass with FS/SS/FF/SF ────────────────────────────────────────────
  const relsByTo = new Map<string, Relationship[]>();
  for (const rel of relationships) {
    if (!actMap.has(rel.fromId) || !actMap.has(rel.toId)) continue;
    if (!relsByTo.has(rel.toId)) relsByTo.set(rel.toId, []);
    relsByTo.get(rel.toId)!.push(rel);
  }

  for (const id of topoOrder) {
    const act = actMap.get(id)!;
    const incoming = relsByTo.get(id) ?? [];

    let es = 0;
    for (const rel of incoming) {
      const from = actMap.get(rel.fromId);
      if (!from) continue;

      let constraint: number;
      switch (rel.type) {
        case 'FS':
          // to.es >= from.ef + lag
          constraint = (from.ef ?? 0) + rel.lagDays;
          break;
        case 'SS':
          // to.es >= from.es + lag
          constraint = (from.es ?? 0) + rel.lagDays;
          break;
        case 'FF':
          // to.ef >= from.ef + lag  =>  to.es >= from.ef + lag - to.duration
          constraint = (from.ef ?? 0) + rel.lagDays - act.durationDays;
          break;
        case 'SF':
          // to.ef >= from.es + lag  =>  to.es >= from.es + lag - to.duration
          constraint = (from.es ?? 0) + rel.lagDays - act.durationDays;
          break;
        default:
          constraint = 0;
      }
      if (constraint > es) es = constraint;
    }

    // Clamp to 0
    if (es < 0) es = 0;

    const ef = es + act.durationDays;
    actMap.set(id, { ...act, es, ef });
  }

  let horizonDays = 0;
  for (const a of actMap.values()) {
    if ((a.ef ?? 0) > horizonDays) horizonDays = a.ef ?? 0;
  }

  return {
    activitiesUpdated: [...actMap.values()],
    horizonDays,
    topoOrder,
  };
}
