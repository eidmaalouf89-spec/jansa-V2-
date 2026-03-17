/**
 * src/engine/canonicalExport.ts
 *
 * Wire-up: bridges the UI export handler to the Wave 2 canonical mapper.
 *
 * exportCanonicalScheduleJSON is the ONLY function the UI calls for P6 export.
 * It delegates to buildCanonicalScheduleFromProject (the real mapper) and
 * serializeCanonical (the deterministic serializer).
 */

import type { Project } from '../core/model';
import type { FullScheduleResult } from './types';
import { buildCanonicalScheduleFromProject } from '../core/mappers/buildCanonicalScheduleFromProject';
import { canonicalSelfCheck } from '../core/mappers/canonicalSelfCheck';
import { serializeCanonical } from '../core/canonical/serialize';

/**
 * Build, validate, serialize, and return canonical JSON ready for download.
 *
 * Steps:
 *   1. Build CanonicalSchedule via the Wave 2 mapper
 *   2. Run self-check (log warnings, don't throw)
 *   3. Serialize via serializeCanonical (normalize + validate + JSON.stringify)
 *   4. Re-assert exportKind as FIRST key (belt-and-suspenders)
 *   5. Strip any legacy keys that should never appear (defensive)
 *
 * The downloaded file will start with:
 *   {"exportKind":"canonical_schedule_v1","schemaVersion":1,...}
 */
export function exportCanonicalScheduleJSON(
  project: Project,
  scheduleResult: FullScheduleResult,
): string {
  // 1. Build canonical schedule from project state + computed result
  const canonical = buildCanonicalScheduleFromProject(project, scheduleResult);

  // 2. Self-check — log warnings to console but don't block export
  const check = canonicalSelfCheck(canonical);
  if (check.warnings.length > 0) {
    console.warn(
      `[CanonicalExport] Self-check: ${check.warnings.length} warning(s):`,
      check.warnings,
    );
  }
  console.log('[CanonicalExport] Stats:', check.stats);

  // 3. Serialize (normalize + validate + pretty JSON)
  const serialized = serializeCanonical(canonical);

  // 4 & 5. Re-assert exportKind first, strip legacy keys
  const parsed = JSON.parse(serialized);
  delete parsed.projectName;
  delete parsed.items;
  delete parsed.issues;

  return JSON.stringify({
    exportKind: 'canonical_schedule_v1',
    ...parsed,
  }, null, 2);
}

// Re-export for convenience (used in tests / other modules)
export { buildCanonicalScheduleFromProject } from '../core/mappers/buildCanonicalScheduleFromProject';
export { canonicalSelfCheck } from '../core/mappers/canonicalSelfCheck';
