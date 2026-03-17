// src/engine/driving.ts – Compute driving relationship flags
// A predecessor relationship is "driving" for activity "to" if its constraint
// equals the maximum constraint that determined ES for that activity.
// Uses the same FS/SS/FF/SF formulas as cpm.ts and leveling.ts.

import type { ActivityInstance, Relationship, DepType } from './types';

/**
 * Compute the ES constraint of a relationship from→to.
 * Same formula as cpm.ts / leveling.ts constraintES.
 */
function constraintES(
  from: { es: number; ef: number },
  to: { durationDays: number },
  type: DepType,
  lagDays: number,
): number {
  switch (type) {
    case 'FS': return from.ef + lagDays;
    case 'SS': return from.es + lagDays;
    case 'FF': return from.ef + lagDays - to.durationDays;
    case 'SF': return from.es + lagDays - to.durationDays;
    default:   return 0;
  }
}

export interface DrivingResult {
  /** activityId → relationship IDs of driving predecessors */
  drivingPredsByActivity: Record<string, string[]>;
  /** activityId → relationship IDs where this activity is a driving predecessor for the successor */
  drivingSuccsByActivity: Record<string, string[]>;
}

/**
 * Given scheduled activities (with es/ef set) and relationships,
 * compute which predecessor relationships are "driving" for each activity.
 */
export function computeDrivingFlags(
  activities: ActivityInstance[],
  relationships: Relationship[],
): DrivingResult {
  const actMap = new Map<string, ActivityInstance>();
  for (const a of activities) actMap.set(a.id, a);

  // Index relationships by toId
  const relsByTo = new Map<string, Relationship[]>();
  for (const rel of relationships) {
    if (!actMap.has(rel.fromId) || !actMap.has(rel.toId)) continue;
    if (!relsByTo.has(rel.toId)) relsByTo.set(rel.toId, []);
    relsByTo.get(rel.toId)!.push(rel);
  }

  const drivingPredsByActivity: Record<string, string[]> = {};
  const drivingSuccsByActivity: Record<string, string[]> = {};

  for (const act of activities) {
    const incoming = relsByTo.get(act.id) ?? [];
    if (incoming.length === 0) continue;

    // Find max constraint among all incoming
    let maxConstraint = -Infinity;
    const constraints: { relId: string; constraint: number }[] = [];

    for (const rel of incoming) {
      const from = actMap.get(rel.fromId);
      if (!from) continue;
      const c = constraintES(
        { es: from.es ?? 0, ef: from.ef ?? 0 },
        { durationDays: act.durationDays },
        rel.type,
        rel.lagDays,
      );
      constraints.push({ relId: rel.id, constraint: c });
      if (c > maxConstraint) maxConstraint = c;
    }

    // A relationship is driving if its constraint == maxConstraint
    // and maxConstraint approximately equals actES (within resource-leveling shift tolerance)
    // We use a generous epsilon since SSGS may shift ES beyond CPM ES.
    // The key insight: driving = achieves the highest precedence constraint.
    const drivingRels: string[] = [];
    for (const { relId, constraint } of constraints) {
      if (Math.abs(constraint - maxConstraint) < 0.5) {
        drivingRels.push(relId);
      }
    }

    if (drivingRels.length > 0) {
      drivingPredsByActivity[act.id] = drivingRels;

      // Mark the "from" side: these rels are driving successors from that activity's perspective
      for (const rel of incoming) {
        if (drivingRels.includes(rel.id)) {
          if (!drivingSuccsByActivity[rel.fromId]) drivingSuccsByActivity[rel.fromId] = [];
          drivingSuccsByActivity[rel.fromId].push(rel.id);
        }
      }
    }
  }

  return { drivingPredsByActivity, drivingSuccsByActivity };
}
