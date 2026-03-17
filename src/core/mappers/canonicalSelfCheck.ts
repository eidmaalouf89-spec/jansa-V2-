/**
 * src/core/mappers/canonicalSelfCheck.ts
 *
 * Non-UI sanity check for a CanonicalSchedule produced by the mapper.
 *
 * Verifies:
 *   1. Every activity's wbsObjectId points to a SEQUENCE WBS node
 *   2. Every relationship references existing activity objectIds
 *   3. Every activity has at least TRADE and TRAIN code assignments (if data is available)
 *   4. No orphan code assignments (referencing non-existent activities or codes)
 *   5. Duration and lag values are non-negative integers
 *
 * Returns a list of warnings; does NOT throw unless something is fatally wrong.
 */

import type { CanonicalSchedule } from '../canonical/types';

export interface SelfCheckResult {
  warnings: string[];
  stats: {
    wbsNodes: number;
    locationWBS: number;
    sequenceWBS: number;
    activities: number;
    relationships: number;
    codeTypes: number;
    codes: number;
    codeAssignments: number;
    activitiesWithTrade: number;
    activitiesWithTrain: number;
    activitiesWithTask: number;
  };
}

export function canonicalSelfCheck(schedule: CanonicalSchedule): SelfCheckResult {
  const warnings: string[] = [];

  // ── Index sets ─────────────────────────────────────────────────────────────
  const wbsById = new Map(schedule.wbsNodes.map(w => [w.objectId, w]));
  const activityObjIds = new Set(schedule.activities.map(a => a.objectId));
  const codeObjIds = new Set(schedule.activityCodes.map(c => c.objectId));
  const codeTypeObjIds = new Set(schedule.activityCodeTypes.map(ct => ct.objectId));

  // ── 1. Activity → WBS must be SEQUENCE kind ──────────────────────────────
  for (const act of schedule.activities) {
    const wbs = wbsById.get(act.wbsObjectId);
    if (!wbs) {
      warnings.push(
        `Activity "${act.activityId}" (objectId=${act.objectId}) references non-existent WBS objectId ${act.wbsObjectId}.`,
      );
    } else if (wbs.kind !== 'SEQUENCE') {
      warnings.push(
        `Activity "${act.activityId}" is assigned to WBS "${wbs.wbsId}" which is kind="${wbs.kind}", expected "SEQUENCE".`,
      );
    }
  }

  // ── 2. Relationship endpoints must reference existing activities ──────────
  for (const rel of schedule.relationships) {
    if (!activityObjIds.has(rel.predActivityObjectId)) {
      warnings.push(
        `Relationship objectId=${rel.objectId}: predecessor ${rel.predActivityObjectId} does not exist.`,
      );
    }
    if (!activityObjIds.has(rel.succActivityObjectId)) {
      warnings.push(
        `Relationship objectId=${rel.objectId}: successor ${rel.succActivityObjectId} does not exist.`,
      );
    }
    if (rel.predActivityObjectId === rel.succActivityObjectId) {
      warnings.push(
        `Relationship objectId=${rel.objectId}: self-link (pred == succ == ${rel.predActivityObjectId}).`,
      );
    }
  }

  // ── 3. Code assignments — check TRADE and TRAIN coverage ─────────────────
  // Build lookup: codeObjectId → codeTypeName
  const codeToTypeName = new Map<number, string>();
  const codeTypeNameById = new Map<number, string>();
  for (const ct of schedule.activityCodeTypes) {
    codeTypeNameById.set(ct.objectId, ct.name);
  }
  for (const c of schedule.activityCodes) {
    const typeName = codeTypeNameById.get(c.codeTypeObjectId);
    if (typeName) {
      codeToTypeName.set(c.objectId, typeName);
    }
  }

  // Per-activity: which code types are assigned?
  const activityCodeTypes = new Map<number, Set<string>>();
  for (const a of schedule.activities) {
    activityCodeTypes.set(a.objectId, new Set());
  }

  for (const ca of schedule.activityCodeAssignments) {
    if (!activityObjIds.has(ca.activityObjectId)) {
      warnings.push(
        `Code assignment references non-existent activity objectId ${ca.activityObjectId}.`,
      );
      continue;
    }
    if (!codeObjIds.has(ca.codeObjectId)) {
      warnings.push(
        `Code assignment references non-existent code objectId ${ca.codeObjectId}.`,
      );
      continue;
    }
    const typeName = codeToTypeName.get(ca.codeObjectId);
    if (typeName) {
      activityCodeTypes.get(ca.activityObjectId)?.add(typeName);
    }
  }

  // ── 4. Code type coverage stats ──────────────────────────────────────────
  let activitiesWithTrade = 0;
  let activitiesWithTrain = 0;
  let activitiesWithTask = 0;

  for (const [actObjId, types] of activityCodeTypes) {
    if (types.has('TRADE')) activitiesWithTrade++;
    if (types.has('TRAIN')) activitiesWithTrain++;
    if (types.has('TASK')) activitiesWithTask++;

    if (!types.has('TRADE') && !types.has('TRAIN')) {
      const act = schedule.activities.find(a => a.objectId === actObjId);
      warnings.push(
        `Activity "${act?.activityId ?? actObjId}" has neither TRADE nor TRAIN code assigned.`,
      );
    }
  }

  // ── 5. Duration / lag sanity ─────────────────────────────────────────────
  for (const act of schedule.activities) {
    if (act.durationHours < 0) {
      warnings.push(`Activity "${act.activityId}": negative durationHours (${act.durationHours}).`);
    }
    if (!Number.isInteger(act.durationHours)) {
      warnings.push(`Activity "${act.activityId}": durationHours is not an integer (${act.durationHours}).`);
    }
  }

  for (const rel of schedule.relationships) {
    if (rel.lagHours < 0) {
      warnings.push(`Relationship objectId=${rel.objectId}: negative lagHours (${rel.lagHours}).`);
    }
    if (!Number.isInteger(rel.lagHours)) {
      warnings.push(`Relationship objectId=${rel.objectId}: lagHours is not an integer (${rel.lagHours}).`);
    }
  }

  // ── 6. Code type validation ──────────────────────────────────────────────
  for (const c of schedule.activityCodes) {
    if (!codeTypeObjIds.has(c.codeTypeObjectId)) {
      warnings.push(
        `ActivityCode "${c.value}" (objectId=${c.objectId}) references non-existent codeType objectId ${c.codeTypeObjectId}.`,
      );
    }
  }

  // ── Stats ─────────────────────────────────────────────────────────────────
  const locationWBS = schedule.wbsNodes.filter(w => w.kind === 'LOCATION').length;
  const sequenceWBS = schedule.wbsNodes.filter(w => w.kind === 'SEQUENCE').length;

  return {
    warnings,
    stats: {
      wbsNodes: schedule.wbsNodes.length,
      locationWBS,
      sequenceWBS,
      activities: schedule.activities.length,
      relationships: schedule.relationships.length,
      codeTypes: schedule.activityCodeTypes.length,
      codes: schedule.activityCodes.length,
      codeAssignments: schedule.activityCodeAssignments.length,
      activitiesWithTrade,
      activitiesWithTrain,
      activitiesWithTask,
    },
  };
}
