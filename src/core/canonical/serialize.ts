/**
 * src/core/canonical/serialize.ts
 *
 * Serialization and deserialization of CanonicalSchedule.
 *
 * - serializeCanonical: normalize → validate (throw on errors) → JSON.stringify(pretty)
 * - parseCanonical: JSON.parse → validate (return errors/warnings) → normalize
 */

import type { CanonicalSchedule } from './types';
import { normalizeCanonical } from './normalize';
import { validateCanonical, type ValidationResult } from './validate';

// ─── Serialize ───────────────────────────────────────────────────────────────

/**
 * Serialize a CanonicalSchedule to a deterministic JSON string.
 *
 * Steps:
 *   1. Normalize (sort all collections deterministically)
 *   2. Validate (throw on errors)
 *   3. JSON.stringify with 2-space indent
 *
 * @throws Error if validation produces errors (errors are concatenated in message)
 */
export function serializeCanonical(schedule: CanonicalSchedule): string {
  const normalized = normalizeCanonical(schedule);
  const { errors } = validateCanonical(normalized);

  if (errors.length > 0) {
    throw new Error(
      `CanonicalSchedule validation failed with ${errors.length} error(s):\n` +
      errors.map((e, i) => `  ${i + 1}. ${e}`).join('\n')
    );
  }

  return JSON.stringify(normalized, null, 2);
}

// ─── Parse ───────────────────────────────────────────────────────────────────

export interface ParseResult {
  schedule: CanonicalSchedule;
  validation: ValidationResult;
}

/**
 * Parse a CanonicalSchedule from a JSON string.
 *
 * Steps:
 *   1. JSON.parse
 *   2. Validate (return errors/warnings — does NOT throw)
 *   3. Normalize
 *
 * Returns the parsed & normalized schedule plus validation results.
 * Caller should check validation.errors to decide whether to accept.
 */
export function parseCanonical(json: string): ParseResult {
  const raw = JSON.parse(json) as CanonicalSchedule;

  // Basic structural check
  if (!raw || typeof raw !== 'object') {
    return {
      schedule: raw,
      validation: { errors: ['Parsed value is not an object.'], warnings: [] },
    };
  }

  if (raw.schemaVersion !== 1) {
    return {
      schedule: raw,
      validation: {
        errors: [`Unsupported schemaVersion: ${raw.schemaVersion}. Expected 1.`],
        warnings: [],
      },
    };
  }

  // Ensure exportKind is present (backfill for older serialized data)
  if (!raw.exportKind) {
    raw.exportKind = 'canonical_schedule_v1';
  }

  // Ensure arrays exist (defensive parsing)
  raw.wbsNodes = raw.wbsNodes ?? [];
  raw.activities = raw.activities ?? [];
  raw.relationships = raw.relationships ?? [];
  raw.activityCodeTypes = raw.activityCodeTypes ?? [];
  raw.activityCodes = raw.activityCodes ?? [];
  raw.activityCodeAssignments = raw.activityCodeAssignments ?? [];
  raw.udfTypes = raw.udfTypes ?? [];
  raw.udfValues = raw.udfValues ?? [];

  const validation = validateCanonical(raw);
  const normalized = normalizeCanonical(raw);

  return { schedule: normalized, validation };
}
