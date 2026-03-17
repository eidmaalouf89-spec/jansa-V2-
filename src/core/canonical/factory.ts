/**
 * src/core/canonical/factory.ts
 *
 * Builder/factory API for constructing a CanonicalSchedule.
 *
 * Key features of the revised factory:
 *   - buildWBSFromLocationsAndSequences(): replicates the app location hierarchy
 *     as LOCATION WBS nodes, then adds SEQUENCE WBS children under each location.
 *   - addActivity(): accepts locationId + sequenceId → resolves to the correct
 *     SEQUENCE WBS objectId. Also accepts codes: { trade?, train?, task?, taktStep? }
 *     which auto-creates code types, code values, and assignments.
 *   - addRelationship(): accepts either predActivityId (string) or predObjectId (number),
 *     and similarly for the successor.
 *
 * Usage:
 *   const builder = createScheduleBuilder({ projectId: 'DEMO', name: 'Demo' });
 *   builder.buildWBSFromLocationsAndSequences(locationTree, sequencesByLocation);
 *   const act = builder.addActivity({
 *     activityId: 'A001', name: 'Rough-in', locationId: 'L1', sequenceId: 'SEQ1',
 *     durationHours: 40, codes: { trade: 'PLUMBING', train: 'TRAIN_A' }
 *   });
 *   builder.addRelationship({ predActivityId: 'A001', succActivityId: 'A002', type: 'FS' });
 *   const schedule = builder.build();
 */

import type {
  CanonicalSchedule,
  CanonicalProject,
  CanonicalWBS,
  CanonicalActivity,
  CanonicalRelationship,
  CanonicalActivityCodeType,
  CanonicalActivityCode,
  CanonicalActivityCodeAssignment,
  CanonicalUDFType,
  CanonicalUDFValue,
  RelationType,
  UDFDataType,
  UDFSubjectArea,
  TimeConfig,
  WBSKind,
} from './types';
import { DEFAULT_TIME_CONFIG } from './types';
import { ObjectIdAllocator, sanitizeId } from './ids';

// ─── Location tree node (input from the app's Location module) ───────────────

export interface LocationNode {
  id: string;           // e.g. "BLDG_A" — unique within the tree
  name: string;         // e.g. "Building A"
  children: LocationNode[];
}

// ─── Builder input types ─────────────────────────────────────────────────────

export interface CreateScheduleInput {
  projectId: string;
  name: string;
  startDate?: string;
  dataDate?: string;
  timeConfig?: TimeConfig;
}

export interface AddActivityInput {
  activityId: string;
  name: string;
  locationId: string;       // must match a location id from the built WBS
  sequenceId: string;       // must match a sequence id under that location
  durationHours: number;
  orderIndex?: number;
  codes?: {
    trade?: string;         // e.g. "PLUMBING"
    train?: string;         // e.g. "TRAIN_A"
    task?: string;          // e.g. "ROUGHIN"
    taktStep?: string;      // e.g. "STEP_3"
    location?: string;      // e.g. "FLOOR_A1"
    sequence?: string;      // e.g. "1ST_FIX"
    program?: string;       // e.g. "MAIN_PATH"
  };
}

export interface AddRelationshipInput {
  /** Predecessor: provide either predActivityId (string) or predObjectId (number) */
  predActivityId?: string;
  predObjectId?: number;
  /** Successor: provide either succActivityId (string) or succObjectId (number) */
  succActivityId?: string;
  succObjectId?: number;
  type: RelationType;
  lagHours?: number;
}

export interface AddUDFTypeInput {
  title: string;
  dataType: UDFDataType;
  subjectArea?: UDFSubjectArea;
}

export interface SetUDFValueInput {
  entityObjectId: number;
  udfTypeObjectId: number;
  textValue?: string;
  doubleValue?: number;
  integerValue?: number;
  indicatorValue?: string;
  startDateValue?: string;
  finishDateValue?: string;
  costValue?: number;
  codeValue?: number;
}

// ─── Builder interface ──────────────────────────────────────────────────────

export interface ScheduleBuilder {
  /**
   * Build the WBS hierarchy from the app's location tree and sequence map.
   *
   * Creates:
   *   - A root WBS (kind=LOCATION) named after the project
   *   - LOCATION WBS nodes replicating the location tree hierarchy
   *   - SEQUENCE WBS nodes as children of each leaf/branch location
   *
   * @param locationTree  Array of top-level LocationNodes (with recursive children)
   * @param sequencesByLocation  Map of locationId → array of sequence IDs
   * @param sequenceNames  Map of sequenceId → human-readable display name
   */
  buildWBSFromLocationsAndSequences(
    locationTree: LocationNode[],
    sequencesByLocation: Map<string, string[]>,
    sequenceNames?: Map<string, string>,
  ): void;

  /**
   * Add an activity. Resolves locationId + sequenceId to the correct SEQUENCE WBS.
   * Auto-creates code types, code values, and assignments for any provided codes.
   */
  addActivity(input: AddActivityInput): CanonicalActivity;

  /**
   * Add a relationship. Accepts either activityId (string) or objectId (number)
   * for both predecessor and successor.
   */
  addRelationship(input: AddRelationshipInput): CanonicalRelationship;

  /** Add a UDF type definition (stub). */
  addUDFType(input: AddUDFTypeInput): CanonicalUDFType;

  /** Set a UDF value on an entity (stub). */
  setUDFValue(input: SetUDFValueInput): CanonicalUDFValue;

  /** Build and return the final CanonicalSchedule. */
  build(): CanonicalSchedule;

  /** Access the project metadata. */
  readonly project: CanonicalProject;
}

// ─── Factory implementation ──────────────────────────────────────────────────

export function createScheduleBuilder(input: CreateScheduleInput): ScheduleBuilder {
  const allocator = new ObjectIdAllocator();

  // Allocate project objectId
  const projectObjectId = allocator.next('project');

  const project: CanonicalProject = {
    objectId: projectObjectId,
    projectId: input.projectId,
    name: input.name,
    startDate: input.startDate,
    dataDate: input.dataDate,
    timeConfig: input.timeConfig ?? { ...DEFAULT_TIME_CONFIG },
  };

  // Collections
  const wbsNodes: CanonicalWBS[] = [];
  const activities: CanonicalActivity[] = [];
  const relationships: CanonicalRelationship[] = [];
  const activityCodeTypes: CanonicalActivityCodeType[] = [];
  const activityCodes: CanonicalActivityCode[] = [];
  const activityCodeAssignments: CanonicalActivityCodeAssignment[] = [];
  const udfTypes: CanonicalUDFType[] = [];
  const udfValues: CanonicalUDFValue[] = [];

  // Auto-increment counters
  let wbsOrderCounter = 0;
  let activityOrderCounter = 0;

  // Lookup indexes
  /** locationId → sequenceId → SEQUENCE WBS objectId */
  const sequenceWBSLookup = new Map<string, Map<string, number>>();
  /** activityId → activity objectId */
  const activityIdToObjectId = new Map<string, number>();

  // Code dedup indexes
  const codeTypeByName = new Map<string, CanonicalActivityCodeType>();
  const codeByTypeAndValue = new Map<string, CanonicalActivityCode>();
  const assignmentSet = new Set<string>();

  // ── Internal helpers ────────────────────────────────────────────────────

  function addWBSNode(
    wbsId: string,
    name: string,
    kind: WBSKind,
    parentObjectId: number | null,
  ): CanonicalWBS {
    const objectId = allocator.next('wbs');
    const wbs: CanonicalWBS = {
      objectId,
      wbsId,
      name,
      parentObjectId,
      orderIndex: wbsOrderCounter++,
      kind,
    };
    wbsNodes.push(wbs);
    return wbs;
  }

  function getOrCreateCodeType(name: string): CanonicalActivityCodeType {
    const existing = codeTypeByName.get(name);
    if (existing) return existing;

    const objectId = allocator.next('codeType');
    const codeType: CanonicalActivityCodeType = { objectId, name };
    activityCodeTypes.push(codeType);
    codeTypeByName.set(name, codeType);
    return codeType;
  }

  function getOrCreateCode(codeTypeObjectId: number, value: string): CanonicalActivityCode {
    const dedupKey = `${codeTypeObjectId}:${value}`;
    const existing = codeByTypeAndValue.get(dedupKey);
    if (existing) return existing;

    const objectId = allocator.next('code');
    const code: CanonicalActivityCode = { objectId, codeTypeObjectId, value };
    activityCodes.push(code);
    codeByTypeAndValue.set(dedupKey, code);
    return code;
  }

  function assignCode(activityObjectId: number, codeObjectId: number): void {
    const dedupKey = `${activityObjectId}:${codeObjectId}`;
    if (assignmentSet.has(dedupKey)) return;

    activityCodeAssignments.push({ activityObjectId, codeObjectId });
    assignmentSet.add(dedupKey);
  }

  // ── Builder object ─────────────────────────────────────────────────────

  const builder: ScheduleBuilder = {
    get project() { return project; },

    buildWBSFromLocationsAndSequences(
      locationTree: LocationNode[],
      sequencesByLocation: Map<string, string[]>,
      sequenceNames?: Map<string, string>,
    ): void {
      // Create root WBS (LOCATION kind, named after project)
      const rootWBS = addWBSNode(
        sanitizeId(input.projectId),
        input.name,
        'LOCATION',
        null,
      );

      // Recursively walk the location tree
      function walkLocations(nodes: LocationNode[], parentObjId: number): void {
        for (const loc of nodes) {
          const locWBS = addWBSNode(
            sanitizeId(loc.id),
            loc.name,
            'LOCATION',
            parentObjId,
          );

          // Add SEQUENCE WBS children for this location
          const sequences = sequencesByLocation.get(loc.id) ?? [];
          const seqMap = new Map<string, number>();
          for (const seqId of sequences) {
            // Use human-readable sequence name if available; fall back to seqId
            const seqDisplayName = sequenceNames?.get(seqId) ?? seqId;
            const seqWBS = addWBSNode(
              sanitizeId(`${loc.id}_${seqId}`),
              seqDisplayName,
              'SEQUENCE',
              locWBS.objectId,
            );
            seqMap.set(seqId, seqWBS.objectId);
          }
          sequenceWBSLookup.set(loc.id, seqMap);

          // Recurse into children
          if (loc.children.length > 0) {
            walkLocations(loc.children, locWBS.objectId);
          }
        }
      }

      walkLocations(locationTree, rootWBS.objectId);
    },

    addActivity(inp: AddActivityInput): CanonicalActivity {
      // Resolve sequence WBS objectId from locationId + sequenceId
      const seqMap = sequenceWBSLookup.get(inp.locationId);
      if (!seqMap) {
        throw new Error(`addActivity: locationId "${inp.locationId}" not found in WBS. Did you call buildWBSFromLocationsAndSequences()?`);
      }
      const wbsObjectId = seqMap.get(inp.sequenceId);
      if (wbsObjectId === undefined) {
        throw new Error(`addActivity: sequenceId "${inp.sequenceId}" not found under location "${inp.locationId}".`);
      }

      const objectId = allocator.next('activity');
      const activity: CanonicalActivity = {
        objectId,
        activityId: inp.activityId,
        name: inp.name,
        wbsObjectId,
        durationHours: inp.durationHours,
        orderIndex: inp.orderIndex ?? activityOrderCounter++,
      };
      activities.push(activity);
      activityIdToObjectId.set(inp.activityId, objectId);

      // Auto-create codes and assignments
      if (inp.codes) {
        const codeEntries: [string, string][] = [];
        if (inp.codes.trade) codeEntries.push(['TRADE', inp.codes.trade]);
        if (inp.codes.train) codeEntries.push(['TRAIN', inp.codes.train]);
        if (inp.codes.task) codeEntries.push(['TASK', inp.codes.task]);
        if (inp.codes.taktStep) codeEntries.push(['TAKT_STEP', inp.codes.taktStep]);
        if (inp.codes.location) codeEntries.push(['LOCATION', inp.codes.location]);
        if (inp.codes.sequence) codeEntries.push(['SEQUENCE', inp.codes.sequence]);
        if (inp.codes.program) codeEntries.push(['PROGRAM', inp.codes.program]);

        for (const [typeName, codeValue] of codeEntries) {
          const codeType = getOrCreateCodeType(typeName);
          const code = getOrCreateCode(codeType.objectId, codeValue);
          assignCode(objectId, code.objectId);
        }
      }

      return activity;
    },

    addRelationship(inp: AddRelationshipInput): CanonicalRelationship {
      // Resolve predecessor
      let predObjId: number;
      if (inp.predObjectId !== undefined) {
        predObjId = inp.predObjectId;
      } else if (inp.predActivityId !== undefined) {
        const resolved = activityIdToObjectId.get(inp.predActivityId);
        if (resolved === undefined) {
          throw new Error(`addRelationship: predActivityId "${inp.predActivityId}" not found.`);
        }
        predObjId = resolved;
      } else {
        throw new Error('addRelationship: must provide either predActivityId or predObjectId.');
      }

      // Resolve successor
      let succObjId: number;
      if (inp.succObjectId !== undefined) {
        succObjId = inp.succObjectId;
      } else if (inp.succActivityId !== undefined) {
        const resolved = activityIdToObjectId.get(inp.succActivityId);
        if (resolved === undefined) {
          throw new Error(`addRelationship: succActivityId "${inp.succActivityId}" not found.`);
        }
        succObjId = resolved;
      } else {
        throw new Error('addRelationship: must provide either succActivityId or succObjectId.');
      }

      const objectId = allocator.next('relationship');
      const rel: CanonicalRelationship = {
        objectId,
        predActivityObjectId: predObjId,
        succActivityObjectId: succObjId,
        type: inp.type,
        lagHours: inp.lagHours ?? 0,
      };
      relationships.push(rel);
      return rel;
    },

    addUDFType(inp: AddUDFTypeInput): CanonicalUDFType {
      const objectId = allocator.next('udfType');
      const udfType: CanonicalUDFType = {
        objectId,
        title: inp.title,
        dataType: inp.dataType,
        subjectArea: inp.subjectArea ?? 'Activity',
      };
      udfTypes.push(udfType);
      return udfType;
    },

    setUDFValue(inp: SetUDFValueInput): CanonicalUDFValue {
      const existingIdx = udfValues.findIndex(
        v => v.entityObjectId === inp.entityObjectId && v.udfTypeObjectId === inp.udfTypeObjectId
      );

      const udfValue: CanonicalUDFValue = {
        udfTypeObjectId: inp.udfTypeObjectId,
        entityObjectId: inp.entityObjectId,
        textValue: inp.textValue,
        doubleValue: inp.doubleValue,
        integerValue: inp.integerValue,
        indicatorValue: inp.indicatorValue,
        startDateValue: inp.startDateValue,
        finishDateValue: inp.finishDateValue,
        costValue: inp.costValue,
        codeValue: inp.codeValue,
      };

      if (existingIdx >= 0) {
        udfValues[existingIdx] = udfValue;
      } else {
        udfValues.push(udfValue);
      }
      return udfValue;
    },

    build(): CanonicalSchedule {
      return {
        exportKind: 'canonical_schedule_v1',
        schemaVersion: 1,
        project: { ...project },
        wbsNodes: wbsNodes.map(w => ({ ...w })),
        activities: activities.map(a => ({ ...a })),
        relationships: relationships.map(r => ({ ...r })),
        activityCodeTypes: activityCodeTypes.map(ct => ({ ...ct })),
        activityCodes: activityCodes.map(c => ({ ...c })),
        activityCodeAssignments: activityCodeAssignments.map(a => ({ ...a })),
        udfTypes: udfTypes.map(u => ({ ...u })),
        udfValues: udfValues.map(v => ({ ...v })),
      };
    },
  };

  return builder;
}
