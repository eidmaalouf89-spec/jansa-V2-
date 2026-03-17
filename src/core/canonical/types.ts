/**
 * src/core/canonical/types.ts
 *
 * Canonical Schedule Model — P6-compatible schedule contract.
 *
 * All durations and lags are stored in WORK HOURS (integer).
 * Fixed workday: 08:00–17:00, 8h/day (1h break implicit).
 *
 * Every entity that maps to a P6 object carries:
 *   - objectId: unique integer (deterministic, allocated by ObjectIdAllocator)
 *   - a human-readable string ID where P6 expects one (activityId, wbsId)
 *
 * ObjectIds are globally unique within a CanonicalSchedule.
 *
 * WBS hierarchy rule:
 *   ROOT → Location (replica of app location tree) → Sequence (per-location)
 *
 * TRADE and TRAIN are Activity Codes, NOT WBS nodes.
 */

// ─── Relationship type (P6 convention) ───────────────────────────────────────

export type RelationType = 'FS' | 'SS' | 'FF' | 'SF';

/** P6 XML text → internal enum mapping (used by future importer) */
export const RELATION_TYPE_MAP: Record<string, RelationType> = {
  'Finish to Start': 'FS',
  'Start to Start': 'SS',
  'Finish to Finish': 'FF',
  'Start to Finish': 'SF',
};

export const RELATION_TYPE_LABELS: Record<RelationType, string> = {
  FS: 'Finish to Start',
  SS: 'Start to Start',
  FF: 'Finish to Finish',
  SF: 'Start to Finish',
};

// ─── UDF data types (P6 convention) ──────────────────────────────────────────

export type UDFDataType = 'Text' | 'Integer' | 'Double' | 'Indicator' | 'StartDate' | 'FinishDate' | 'Cost' | 'Code';

// ─── Time configuration ──────────────────────────────────────────────────────

export interface TimeConfig {
  hoursPerDay: 8;
  workdayStart: '08:00';
  workdayEnd: '17:00';
}

export const DEFAULT_TIME_CONFIG: TimeConfig = {
  hoursPerDay: 8,
  workdayStart: '08:00',
  workdayEnd: '17:00',
};

// ─── WBS kind ────────────────────────────────────────────────────────────────

/** WBS nodes are either Locations (replica of location hierarchy) or Sequences (leaf). */
export type WBSKind = 'LOCATION' | 'SEQUENCE';

// ─── Project ─────────────────────────────────────────────────────────────────

export interface CanonicalProject {
  objectId: number;
  projectId: string;        // P6 Project.Id (short code, max 20)
  name: string;             // P6 Project.Name
  startDate?: string;       // ISO date YYYY-MM-DD (optional in Wave 1)
  dataDate?: string;        // ISO date YYYY-MM-DD (optional in Wave 1)
  timeConfig: TimeConfig;
}

// ─── WBS ─────────────────────────────────────────────────────────────────────

export interface CanonicalWBS {
  objectId: number;
  wbsId: string;            // P6 WBS.Code (human-readable, max 20)
  name: string;             // P6 WBS.Name
  parentObjectId: number | null;  // null = root WBS
  orderIndex: number;       // P6 WBS.SequenceNumber — deterministic sort key
  kind: WBSKind;            // LOCATION = location hierarchy replica, SEQUENCE = leaf for activities
}

// ─── Activity ────────────────────────────────────────────────────────────────

export interface CanonicalActivity {
  objectId: number;
  activityId: string;       // P6 Activity.Id (human-readable, max 20)
  name: string;             // P6 Activity.Name
  wbsObjectId: number;      // references CanonicalWBS.objectId (must be a SEQUENCE WBS)
  durationHours: number;    // in work hours (integer, >= 0)
  orderIndex: number;       // deterministic sort within WBS
}

// ─── Relationship ────────────────────────────────────────────────────────────

export interface CanonicalRelationship {
  objectId: number;
  predActivityObjectId: number;  // P6 PredecessorActivityObjectId
  succActivityObjectId: number;  // P6 SuccessorActivityObjectId
  type: RelationType;
  lagHours: number;         // in work hours (integer, >= 0)
}

// ─── Activity Code Type (simplified) ─────────────────────────────────────────

export interface CanonicalActivityCodeType {
  objectId: number;
  name: string;             // e.g. "TRADE", "TRAIN", "TASK", "TAKT_STEP"
}

// ─── Activity Code (simplified) ──────────────────────────────────────────────

export interface CanonicalActivityCode {
  objectId: number;
  codeTypeObjectId: number; // references CanonicalActivityCodeType.objectId
  value: string;            // e.g. "PLUMBING", "TRAIN_A"
}

// ─── Activity Code Assignment (simplified) ───────────────────────────────────
// In P6 XML, these are nested <Code> elements inside <Activity>.
// We store them flat for normalization/validation/export.

export interface CanonicalActivityCodeAssignment {
  activityObjectId: number;
  codeObjectId: number;     // P6 Code.ValueObjectId → CanonicalActivityCode.objectId
}

// ─── UDF Type (stub) ─────────────────────────────────────────────────────────

export type UDFSubjectArea = 'Activity' | 'WBS' | 'Project';

export interface CanonicalUDFType {
  objectId: number;
  title: string;            // P6 UDFType.Title
  dataType: UDFDataType;
  subjectArea: UDFSubjectArea;
}

// ─── UDF Value (stub) ────────────────────────────────────────────────────────

export interface CanonicalUDFValue {
  udfTypeObjectId: number;
  entityObjectId: number;   // activity/WBS/project objectId depending on subjectArea
  /** Value stored as string; interpretation depends on UDFDataType */
  textValue?: string;
  doubleValue?: number;
  integerValue?: number;
  indicatorValue?: string;
  startDateValue?: string;
  finishDateValue?: string;
  costValue?: number;
  codeValue?: number;       // objectId of a code value
}

// ─── Top-level schedule container ────────────────────────────────────────────

export interface CanonicalSchedule {
  /** Discriminator so consumers can tell canonical from legacy report JSON */
  exportKind: 'canonical_schedule_v1';
  /** Schema version for forward compatibility */
  schemaVersion: 1;

  project: CanonicalProject;
  wbsNodes: CanonicalWBS[];
  activities: CanonicalActivity[];
  relationships: CanonicalRelationship[];
  activityCodeTypes: CanonicalActivityCodeType[];
  activityCodes: CanonicalActivityCode[];
  activityCodeAssignments: CanonicalActivityCodeAssignment[];
  udfTypes: CanonicalUDFType[];
  udfValues: CanonicalUDFValue[];
}
