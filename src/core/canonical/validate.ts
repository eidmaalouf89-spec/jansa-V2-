/**
 * src/core/canonical/validate.ts
 *
 * Validates a CanonicalSchedule for correctness and P6 compatibility.
 *
 * Returns { errors, warnings } — errors indicate data that would fail P6 import,
 * warnings indicate suspicious but recoverable issues.
 */

import type { CanonicalSchedule } from './types';

export interface ValidationResult {
  errors: string[];
  warnings: string[];
}

const VALID_REL_TYPES: Set<string> = new Set(['FS', 'SS', 'FF', 'SF']);
const VALID_WBS_KINDS: Set<string> = new Set(['LOCATION', 'SEQUENCE']);

/**
 * Validate a CanonicalSchedule.
 *
 * Checks:
 *   - Unique objectIds globally
 *   - Unique activityId and wbsId strings
 *   - WBS kind is valid ("LOCATION" | "SEQUENCE")
 *   - Activity → WBS references exist and target SEQUENCE WBS nodes
 *   - WBS parent references exist (except root) and no parent cycles
 *   - Relationship endpoints exist, no self-links, valid type, lagHours >= 0
 *   - Activity durationHours >= 0
 *   - Activity code types exist for codes
 *   - Code assignments reference existing activities and codes
 *   - Project timeConfig matches expected defaults
 *   - UDF references are valid
 */
export function validateCanonical(schedule: CanonicalSchedule): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const { project, wbsNodes, activities, relationships,
    activityCodeTypes, activityCodes, activityCodeAssignments,
    udfTypes, udfValues } = schedule;

  // ── 1. Project timeConfig ──────────────────────────────────────────────────

  if (!project.timeConfig) {
    errors.push('Project timeConfig is missing.');
  } else {
    if (project.timeConfig.hoursPerDay !== 8) {
      warnings.push(`Project timeConfig.hoursPerDay is ${project.timeConfig.hoursPerDay}, expected 8.`);
    }
    if (project.timeConfig.workdayStart !== '08:00') {
      warnings.push(`Project timeConfig.workdayStart is "${project.timeConfig.workdayStart}", expected "08:00".`);
    }
    if (project.timeConfig.workdayEnd !== '17:00') {
      warnings.push(`Project timeConfig.workdayEnd is "${project.timeConfig.workdayEnd}", expected "17:00".`);
    }
  }

  if (!project.projectId || project.projectId.trim().length === 0) {
    errors.push('Project projectId is empty.');
  }
  if (project.projectId && project.projectId.length > 20) {
    warnings.push(`Project projectId "${project.projectId}" exceeds 20 characters.`);
  }

  // ── 2. Global objectId uniqueness ──────────────────────────────────────────

  const allObjectIds = new Set<number>();
  const checkObjectId = (id: number, entity: string) => {
    if (allObjectIds.has(id)) {
      errors.push(`Duplicate objectId ${id} in ${entity}.`);
    }
    allObjectIds.add(id);
  };

  checkObjectId(project.objectId, 'project');
  for (const w of wbsNodes) checkObjectId(w.objectId, `WBS "${w.wbsId}"`);
  for (const a of activities) checkObjectId(a.objectId, `activity "${a.activityId}"`);
  for (const r of relationships) checkObjectId(r.objectId, `relationship ${r.objectId}`);
  for (const ct of activityCodeTypes) checkObjectId(ct.objectId, `codeType "${ct.name}"`);
  for (const c of activityCodes) checkObjectId(c.objectId, `code "${c.value}"`);
  for (const u of udfTypes) checkObjectId(u.objectId, `udfType "${u.title}"`);

  // ── 3. Unique activityId ───────────────────────────────────────────────────

  const activityIdSet = new Set<string>();
  const activityObjectIdSet = new Set<number>();
  for (const a of activities) {
    if (activityIdSet.has(a.activityId)) {
      errors.push(`Duplicate activityId "${a.activityId}".`);
    }
    activityIdSet.add(a.activityId);
    activityObjectIdSet.add(a.objectId);

    if (a.activityId.length > 20) {
      warnings.push(`ActivityId "${a.activityId}" exceeds 20 characters.`);
    }
  }

  // ── 4. Unique wbsId ───────────────────────────────────────────────────────

  const wbsIdSet = new Set<string>();
  const wbsObjectIdSet = new Set<number>();
  const wbsKindByObjectId = new Map<number, string>();
  for (const w of wbsNodes) {
    if (wbsIdSet.has(w.wbsId)) {
      errors.push(`Duplicate wbsId "${w.wbsId}".`);
    }
    wbsIdSet.add(w.wbsId);
    wbsObjectIdSet.add(w.objectId);
    wbsKindByObjectId.set(w.objectId, w.kind);

    if (w.wbsId.length > 20) {
      warnings.push(`WbsId "${w.wbsId}" exceeds 20 characters.`);
    }

    // Validate WBS kind
    if (!VALID_WBS_KINDS.has(w.kind)) {
      errors.push(`WBS "${w.wbsId}" has invalid kind "${w.kind}".`);
    }
  }

  // ── 5. Activity → WBS references ──────────────────────────────────────────

  for (const a of activities) {
    if (!wbsObjectIdSet.has(a.wbsObjectId)) {
      errors.push(`Activity "${a.activityId}" references non-existent WBS objectId ${a.wbsObjectId}.`);
    } else {
      // Activities must be assigned to SEQUENCE WBS nodes
      const kind = wbsKindByObjectId.get(a.wbsObjectId);
      if (kind !== 'SEQUENCE') {
        warnings.push(`Activity "${a.activityId}" is assigned to a ${kind} WBS, expected SEQUENCE.`);
      }
    }
    if (a.durationHours < 0) {
      errors.push(`Activity "${a.activityId}" has negative durationHours (${a.durationHours}).`);
    }
  }

  // ── 6. WBS parent references + cycle detection ────────────────────────────

  for (const w of wbsNodes) {
    if (w.parentObjectId !== null) {
      if (!wbsObjectIdSet.has(w.parentObjectId)) {
        errors.push(`WBS "${w.wbsId}" references non-existent parent objectId ${w.parentObjectId}.`);
      }
    }
  }

  // Cycle detection: walk up parent chain from each WBS
  const wbsByObjectId = new Map(wbsNodes.map(w => [w.objectId, w]));
  for (const w of wbsNodes) {
    const visited = new Set<number>();
    let current = w.parentObjectId;
    while (current !== null) {
      if (visited.has(current)) {
        errors.push(`WBS parent cycle detected involving "${w.wbsId}" (objectId ${w.objectId}).`);
        break;
      }
      visited.add(current);
      const parent = wbsByObjectId.get(current);
      current = parent?.parentObjectId ?? null;
    }
  }

  // ── 7. Relationships ──────────────────────────────────────────────────────

  for (const r of relationships) {
    if (!activityObjectIdSet.has(r.predActivityObjectId)) {
      errors.push(`Relationship ${r.objectId}: predecessor objectId ${r.predActivityObjectId} does not exist.`);
    }
    if (!activityObjectIdSet.has(r.succActivityObjectId)) {
      errors.push(`Relationship ${r.objectId}: successor objectId ${r.succActivityObjectId} does not exist.`);
    }
    if (r.predActivityObjectId === r.succActivityObjectId) {
      errors.push(`Relationship ${r.objectId}: self-link (pred == succ == ${r.predActivityObjectId}).`);
    }
    if (!VALID_REL_TYPES.has(r.type)) {
      errors.push(`Relationship ${r.objectId}: invalid type "${r.type}".`);
    }
    if (r.lagHours < 0) {
      // Negative lag (lead time) is valid in P6 — demote to warning
      warnings.push(`Relationship ${r.objectId}: negative lagHours (${r.lagHours}) — treated as lead time.`);
    }
  }

  // ── 8. Activity Code Types ────────────────────────────────────────────────

  const codeTypeObjectIdSet = new Set(activityCodeTypes.map(ct => ct.objectId));
  const codeObjectIdSet = new Set(activityCodes.map(c => c.objectId));

  for (const c of activityCodes) {
    if (!codeTypeObjectIdSet.has(c.codeTypeObjectId)) {
      errors.push(`ActivityCode "${c.value}" references non-existent codeType objectId ${c.codeTypeObjectId}.`);
    }
  }

  // ── 9. Activity Code Assignments ──────────────────────────────────────────

  for (const a of activityCodeAssignments) {
    if (!activityObjectIdSet.has(a.activityObjectId)) {
      errors.push(`ActivityCodeAssignment: activity objectId ${a.activityObjectId} does not exist.`);
    }
    if (!codeObjectIdSet.has(a.codeObjectId)) {
      errors.push(`ActivityCodeAssignment: code objectId ${a.codeObjectId} does not exist.`);
    }
  }

  // ── 10. UDF checks ────────────────────────────────────────────────────────

  const udfTypeObjectIdSet = new Set(udfTypes.map(u => u.objectId));
  for (const v of udfValues) {
    if (!udfTypeObjectIdSet.has(v.udfTypeObjectId)) {
      errors.push(`UDFValue references non-existent udfType objectId ${v.udfTypeObjectId}.`);
    }
    // entityObjectId should reference an existing activity, WBS, or project
    if (!allObjectIds.has(v.entityObjectId)) {
      errors.push(`UDFValue references non-existent entity objectId ${v.entityObjectId}.`);
    }
  }

  // ── 11. Emptiness warnings ────────────────────────────────────────────────

  if (wbsNodes.length === 0) {
    warnings.push('Schedule has no WBS nodes.');
  }
  if (activities.length === 0) {
    warnings.push('Schedule has no activities.');
  }

  return { errors, warnings };
}
