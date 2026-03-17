/**
 * src/core/canonical/ids.ts
 *
 * Deterministic ID utilities for the Canonical Schedule model.
 *
 * P6-safe practices:
 *   - activityId and wbsId: human-readable, max 20 chars, uppercase [A-Z0-9_]
 *   - objectIds: unique integers within the schedule, deterministic per insertion order
 */

// ─── String ID utilities ─────────────────────────────────────────────────────

/**
 * Sanitize a string for P6 ID fields.
 * - Uppercases
 * - Keeps only [A-Z0-9_]
 * - Replaces disallowed characters with underscore
 * - Collapses consecutive underscores
 * - Trims leading/trailing underscores
 */
export function sanitizeId(str: string): string {
  return str
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '_')  // replace disallowed with _
    .replace(/_{2,}/g, '_')        // collapse consecutive _
    .replace(/^_+|_+$/g, '');      // trim leading/trailing _
}

/**
 * Build a P6-safe ID from a prefix and parts.
 *
 * @param prefix  e.g. "A" for activity, "W" for WBS
 * @param parts   e.g. ["ZONE1", "TRAIN2", "PLUMB"]
 * @param maxLen  maximum length (default 20, P6 ActivityId limit)
 * @returns       sanitized, truncated ID string
 *
 * Strategy: join prefix + sanitized parts with "_", truncate to maxLen.
 * If the result is too long, parts are individually shortened to fit.
 */
export function makeId(prefix: string, parts: string[], maxLen: number = 20): string {
  const sanitizedPrefix = sanitizeId(prefix);
  const sanitizedParts = parts.map(p => sanitizeId(p)).filter(p => p.length > 0);

  if (sanitizedParts.length === 0) {
    return sanitizedPrefix.slice(0, maxLen);
  }

  const full = [sanitizedPrefix, ...sanitizedParts].join('_');
  if (full.length <= maxLen) return full;

  // Need to truncate: keep prefix intact, distribute remaining budget across parts
  const separators = sanitizedParts.length; // one _ before each part
  const budgetForParts = maxLen - sanitizedPrefix.length - separators;

  if (budgetForParts <= 0) {
    // Only prefix fits
    return sanitizedPrefix.slice(0, maxLen);
  }

  // Distribute budget evenly, then fill leftover to earlier parts
  const perPart = Math.floor(budgetForParts / sanitizedParts.length);
  let leftover = budgetForParts - perPart * sanitizedParts.length;

  const truncated = sanitizedParts.map(p => {
    const extra = leftover > 0 ? 1 : 0;
    leftover -= extra;
    return p.slice(0, perPart + extra);
  });

  const result = [sanitizedPrefix, ...truncated].join('_');
  return result.slice(0, maxLen); // safety clamp
}

// ─── ObjectId Allocator ──────────────────────────────────────────────────────

/**
 * Entity types that need unique objectIds.
 * Each type gets its own ID counter starting from a deterministic base.
 */
export type ObjectIdEntityType =
  | 'project'
  | 'wbs'
  | 'activity'
  | 'relationship'
  | 'codeType'
  | 'code'
  | 'udfType';

/**
 * Base offsets per entity type.
 * Each type occupies a range of 100,000 IDs to avoid collisions.
 * This gives deterministic, non-overlapping objectIds per type.
 */
const BASE_OFFSETS: Record<ObjectIdEntityType, number> = {
  project:      100000,
  wbs:          200000,
  activity:     300000,
  relationship: 400000,
  codeType:     500000,
  code:         600000,
  udfType:      700000,
};

/**
 * Deterministic ObjectId allocator.
 *
 * Generates sequential integer IDs per entity type, starting from
 * type-specific base offsets. Insertion order determines the ID.
 *
 * This ensures:
 *   - Global uniqueness across all entity types
 *   - Deterministic IDs given the same insertion sequence
 *   - IDs are stable across serialize → parse → serialize round-trips
 */
export class ObjectIdAllocator {
  private counters: Map<ObjectIdEntityType, number>;
  private allocated: Set<number>;

  constructor() {
    this.counters = new Map();
    this.allocated = new Set();

    for (const [type, base] of Object.entries(BASE_OFFSETS)) {
      this.counters.set(type as ObjectIdEntityType, base);
    }
  }

  /**
   * Allocate the next objectId for the given entity type.
   * Returns a deterministic, globally unique integer.
   */
  next(entityType: ObjectIdEntityType): number {
    const current = this.counters.get(entityType)!;
    const id = current + 1;
    this.counters.set(entityType, id);
    this.allocated.add(id);
    return id;
  }

  /**
   * Check if an objectId has been allocated.
   */
  has(id: number): boolean {
    return this.allocated.has(id);
  }

  /**
   * Get all allocated IDs (for validation).
   */
  getAllocated(): Set<number> {
    return new Set(this.allocated);
  }

  /**
   * Reset the allocator (mainly for testing).
   */
  reset(): void {
    this.counters.clear();
    this.allocated.clear();
    for (const [type, base] of Object.entries(BASE_OFFSETS)) {
      this.counters.set(type as ObjectIdEntityType, base);
    }
  }
}
