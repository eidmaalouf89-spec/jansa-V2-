/**
 * src/core/canonical/index.ts
 *
 * Barrel export for the Canonical Schedule module.
 */

export * from './types';
export * from './ids';
export { createScheduleBuilder, type ScheduleBuilder, type LocationNode } from './factory';
export { normalizeCanonical } from './normalize';
export { validateCanonical, type ValidationResult } from './validate';
export { serializeCanonical, parseCanonical, type ParseResult } from './serialize';
