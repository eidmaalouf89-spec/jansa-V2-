/**
 * src/core/canonical/normalize.ts
 *
 * Deterministic normalization of a CanonicalSchedule.
 *
 * Produces a new schedule with all collections sorted by their natural keys,
 * ensuring that serialize → parse → serialize produces identical output.
 *
 * Does NOT mutate the input schedule.
 */

import type { CanonicalSchedule } from './types';

/**
 * Compare helper: numeric ascending, then string ascending as tiebreaker.
 */
function cmp(a: number | string, b: number | string): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b));
}

/**
 * Normalize a CanonicalSchedule by sorting all collections deterministically.
 *
 * Sort orders:
 *   - WBS: (orderIndex ASC, wbsId ASC)
 *   - Activities: (wbsObjectId ASC, orderIndex ASC, activityId ASC)
 *   - Relationships: (predActivityObjectId ASC, succActivityObjectId ASC, type ASC, lagHours ASC)
 *   - Activity Code Types: (name ASC)
 *   - Activity Codes: (codeTypeObjectId ASC, value ASC)
 *   - Activity Code Assignments: (activityObjectId ASC, codeObjectId ASC)
 *   - UDF Types: (title ASC)
 *   - UDF Values: (udfTypeObjectId ASC, entityObjectId ASC)
 *
 * Returns a new CanonicalSchedule (shallow clone of collections with sorted arrays).
 */
export function normalizeCanonical(schedule: CanonicalSchedule): CanonicalSchedule {
  // WBS: (orderIndex, wbsId)
  const wbsNodes = [...schedule.wbsNodes].sort((a, b) =>
    cmp(a.orderIndex, b.orderIndex) || cmp(a.wbsId, b.wbsId)
  );

  // Activities: (wbsObjectId, orderIndex, activityId)
  const activities = [...schedule.activities].sort((a, b) =>
    cmp(a.wbsObjectId, b.wbsObjectId) || cmp(a.orderIndex, b.orderIndex) || cmp(a.activityId, b.activityId)
  );

  // Relationships: (predActivityObjectId, succActivityObjectId, type, lagHours)
  const relationships = [...schedule.relationships].sort((a, b) =>
    cmp(a.predActivityObjectId, b.predActivityObjectId)
    || cmp(a.succActivityObjectId, b.succActivityObjectId)
    || cmp(a.type, b.type)
    || cmp(a.lagHours, b.lagHours)
  );

  // Activity Code Types: (name)
  const activityCodeTypes = [...schedule.activityCodeTypes].sort((a, b) =>
    cmp(a.name, b.name)
  );

  // Activity Codes: (codeTypeObjectId, value)
  const activityCodes = [...schedule.activityCodes].sort((a, b) =>
    cmp(a.codeTypeObjectId, b.codeTypeObjectId)
    || cmp(a.value, b.value)
  );

  // Activity Code Assignments: (activityObjectId, codeObjectId)
  const activityCodeAssignments = [...schedule.activityCodeAssignments].sort((a, b) =>
    cmp(a.activityObjectId, b.activityObjectId)
    || cmp(a.codeObjectId, b.codeObjectId)
  );

  // UDF Types: (title)
  const udfTypes = [...schedule.udfTypes].sort((a, b) =>
    cmp(a.title, b.title)
  );

  // UDF Values: (udfTypeObjectId, entityObjectId)
  const udfValues = [...schedule.udfValues].sort((a, b) =>
    cmp(a.udfTypeObjectId, b.udfTypeObjectId) || cmp(a.entityObjectId, b.entityObjectId)
  );

  return {
    exportKind: schedule.exportKind,
    schemaVersion: schedule.schemaVersion,
    project: { ...schedule.project },
    wbsNodes,
    activities,
    relationships,
    activityCodeTypes,
    activityCodes,
    activityCodeAssignments,
    udfTypes,
    udfValues,
  };
}
