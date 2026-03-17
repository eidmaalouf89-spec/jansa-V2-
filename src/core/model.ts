// src/core/model.ts
// Canonical Takt Planning Data Model – Module 1.3

export type ISO8601 = string;
export type LinkType = 'FS' | 'SS' | 'FF' | 'SF';

// ─── Location ──────────────────────────────────────────────────────────────────

export interface Location {
  id: string;
  name: string;
  code?: string;
  description?: string;
  parentId?: string | null;
  order: number;
  createdAt: ISO8601;
  updatedAt: ISO8601;
}

// ─── Trade ─────────────────────────────────────────────────────────────────────

export interface Trade {
  id: string;
  code: string;
  name: string;
  maxCrewsGlobal: number;
  createdAt: ISO8601;
  updatedAt: ISO8601;
}

// ─── Sequence ──────────────────────────────────────────────────────────────────

export interface SequenceTask {
  id: string;
  sequenceId: string;
  name: string;
  tradeId: string;
  durationDays: number;
  crewDemand: number;
  order: number;
  createdAt: ISO8601;
  updatedAt: ISO8601;
}

export interface SequenceLink {
  id: string;
  sequenceId: string;
  fromTaskId: string;
  toTaskId: string;
  type: LinkType;
  lagDays: number; // may be negative
  createdAt: ISO8601;
  updatedAt: ISO8601;
}

/** Per-trade crew cap within one zone for a given sequence. */
export interface SequenceTradeLimit {
  id: string;
  sequenceId: string;
  tradeId: string;
  maxCrewsPerZone: number;
}

export interface Sequence {
  id: string;
  name: string;
  description?: string;
  tasks: SequenceTask[];
  links: SequenceLink[];
  tradeLimits: SequenceTradeLimit[]; // replaces single maxCrewsPerZone
  createdAt: ISO8601;
  updatedAt: ISO8601;
}

// ─── Program ───────────────────────────────────────────────────────────────────
// A Program is purely an ORDERED LOCATION PATH.
// Programs can be chained together via TaktTrain or ProgramHandoff.

export interface Program {
  id: string;
  name: string;
  locationPathIds: string[]; // ordered list — the takt flow path
  /** Per-program takt time override (0 or undefined = inherit from project global). */
  taktTimeDays?: number;
  createdAt: ISO8601;
  updatedAt: ISO8601;
}

// ─── Program Handoff ──────────────────────────────────────────────────────────
// Cross-program dependency: e.g. 1st Fix Zone 1 must finish before 2nd Fix Zone 1 starts.

export interface ProgramHandoff {
  id: string;
  fromProgramId: string;
  fromLocationId: string; // must be in fromProgram.locationPathIds
  toProgramId: string;
  toLocationId: string;   // must be in toProgram.locationPathIds
  relation: 'FS' | 'SS' | 'FF' | 'SF';
  lagDays: number;        // may be negative
  createdAt: ISO8601;
  updatedAt: ISO8601;
}

// ─── Takt Train ────────────────────────────────────────────────────────────────
// Binds ONE Sequence to ONE Program with a takt beat.

/** Per-instance task override (keyed by `${locationId}__${taskId}`) */
export interface TaskOverride {
  durationDays?: number;
  crewDemand?: number;
  tradeId?: string;
  nameLabel?: string;   // display label override
}

/** Per-instance link override (keyed by `${locationId}__${fromTaskId}__${toTaskId}`) */
export interface LinkOverride {
  type?: LinkType;
  lagDays?: number;
  disabled?: boolean;    // true = this link is removed for this instance
}

/** Train-level link override (keyed by `${fromTaskId}__${toTaskId}`) — applies to ALL locations */
export interface TrainLinkOverride {
  type?: LinkType;
  lagDays?: number;
  disabled?: boolean;
}

export interface TaktTrain {
  id: string;
  name: string;
  sequenceId: string;
  programId: string;     // replaces locationPathIds — path comes from Program
  taktTimeDays: number;
  /** Instance-only task overrides: key = `${locationId}__${taskId}` */
  taskOverrides?: Record<string, TaskOverride>;
  /** Train-level link overrides: key = `${fromTaskId}__${toTaskId}` — all locations */
  linkOverrides?: Record<string, TrainLinkOverride>;
  /** Instance-only link overrides: key = `${locationId}__${fromTaskId}__${toTaskId}` */
  instanceLinkOverrides?: Record<string, LinkOverride>;
  createdAt: ISO8601;
  updatedAt: ISO8601;
}

// ─── Sandbox ──────────────────────────────────────────────────────────────────

export type SandboxFileStatus = 'uploading' | 'reading' | 'done' | 'error';

export interface SandboxFile {
  id: string;
  name: string;
  type: string;               // MIME type
  size: number;               // bytes
  status: SandboxFileStatus;
  annotation?: string;        // freeform user note
  dataUrl?: string;           // base64 data URL for persistence
  textContent?: string;       // extracted text (for PDFs/text files)
  uploadedAt: ISO8601;
}

export type SandboxSectionStatus = 'not_started' | 'in_progress' | 'ready' | 'confirmed';

export interface SandboxDraft {
  locations: Location[];
  trades: Trade[];
  sequences: Sequence[];
  projectInfo: {
    projectType?: string;
    extentOfWorks?: string;
    startDate?: string;
    taktTimeDays?: number;
  };
  constraints: Array<{ description: string; fromProgram?: string; toProgram?: string }>;
  sectionStatus: {
    locations: SandboxSectionStatus;
    trades: SandboxSectionStatus;
    sequences: SandboxSectionStatus;
    dates: SandboxSectionStatus;
    constraints: SandboxSectionStatus;
  };
  /** Pending notes from cross-step annotations (e.g. trades found during location step) */
  pendingNotes: {
    locations: string[];
    trades: string[];
    sequences: string[];
    dates: string[];
    constraints: string[];
  };
}

export type SandboxStep = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export function createSandboxDraft(): SandboxDraft {
  return {
    locations: [],
    trades: [],
    sequences: [],
    projectInfo: {},
    constraints: [],
    sectionStatus: {
      locations: 'not_started',
      trades: 'not_started',
      sequences: 'not_started',
      dates: 'not_started',
      constraints: 'not_started',
    },
    pendingNotes: {
      locations: [],
      trades: [],
      sequences: [],
      dates: [],
      constraints: [],
    },
  };
}

// ─── Floor Plan / Visual Zoning ─────────────────────────────────────────────────

export interface Vertex {
  x: number;  // percentage-based 0–1 relative to drawing dimensions
  y: number;
}

export type ZoneType = 'takt_zone' | 'excluded' | 'circulation' | 'technical' | 'core';

export interface ZonePolygon {
  id: string;
  floorPlanId: string;
  name: string;
  type: ZoneType;
  vertices: Vertex[];
  areaSqm: number;
  color: string;
  notes?: string;
  /** Per-floor adjustments when superimposing zones across floors */
  floorOverrides: Record<string, Partial<ZonePolygon>>;
  createdAt: ISO8601;
  updatedAt: ISO8601;
}

export interface FloorPlan {
  id: string;
  projectId: string;
  floorId: string;
  floorLabel: string;         // "F01", "F02", etc.
  fileName: string;           // original PDF filename
  pdfDataUrl: string;         // data:application/pdf;base64,... (stored in IndexedDB, not here)
  pageIndex: number;          // for multi-page PDFs: which page
  scale: number;              // m² per pixel² (0 = uncalibrated)
  boundaryPolygon: Vertex[];  // building outline
  zones: ZonePolygon[];
  status: 'uploaded' | 'calibrated' | 'zoned' | 'flagged' | 'confirmed';
  uploadedAt: ISO8601;
}

export type GeometricFlagCheck = 'area_change' | 'zone_overflow' | 'coverage' | 'shape_change' | 'missing_boundary';

export interface GeometricFlag {
  id: string;
  floorId: string;
  checkType: GeometricFlagCheck;
  severity: 'warning' | 'error';
  message: string;        // technical description
  aiMessage: string;      // Claude-generated user-facing message
  resolved: boolean;
}

export function createFloorPlan(p: Partial<FloorPlan> & { projectId: string; floorLabel: string; fileName: string }): FloorPlan {
  return {
    id: crypto.randomUUID(),
    floorId: crypto.randomUUID(),
    pdfDataUrl: '',
    pageIndex: 0,
    scale: 0,
    boundaryPolygon: [],
    zones: [],
    status: 'uploaded',
    uploadedAt: new Date().toISOString(),
    ...p,
  };
}

export function createZonePolygon(
  floorPlanId: string,
  p: Partial<ZonePolygon> = {},
): ZonePolygon {
  const ts = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    floorPlanId,
    name: 'New Zone',
    type: 'takt_zone',
    vertices: [],
    areaSqm: 0,
    color: '#4F8EF7',
    floorOverrides: {},
    createdAt: ts,
    updatedAt: ts,
    ...p,
  };
}

// ─── Project ───────────────────────────────────────────────────────────────────

export interface Project {
  id: string;
  name: string;
  description: string;
  startDate: ISO8601;
  taktTimeDays: number;
  schemaVersion: number;        // current: 2
  locations: Location[];
  trades: Trade[];
  sequences: Sequence[];
  programs: Program[];
  programHandoffs: ProgramHandoff[];
  taktTrains: TaktTrain[];
  floorPlans: FloorPlan[];
  geometricFlags: GeometricFlag[];
  sandboxFiles?: SandboxFile[];
  sandboxDraft?: SandboxDraft;
  createdAt: ISO8601;
  updatedAt: ISO8601;
}

// ─── Factories ─────────────────────────────────────────────────────────────────

function now(): ISO8601 { return new Date().toISOString(); }

export const CURRENT_SCHEMA_VERSION = 2;

export function createProject(p: Partial<Project> = {}): Project {
  const ts = now();
  return {
    id: crypto.randomUUID(), name: 'New Project', description: '',
    startDate: new Date().toISOString().slice(0, 10), taktTimeDays: 5,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    locations: [], trades: [], sequences: [], programs: [],
    programHandoffs: [], taktTrains: [], floorPlans: [], geometricFlags: [],
    createdAt: ts, updatedAt: ts, ...p,
  };
}

export function createLocation(p: Partial<Location> = {}): Location {
  const ts = now();
  return {
    id: crypto.randomUUID(), name: 'New Location', code: '', description: '',
    parentId: null, order: 0, createdAt: ts, updatedAt: ts, ...p,
  };
}

export function createTrade(p: Partial<Trade> = {}): Trade {
  const ts = now();
  return {
    id: crypto.randomUUID(), code: '', name: 'New Trade', maxCrewsGlobal: 1,
    createdAt: ts, updatedAt: ts, ...p,
  };
}

export function createSequence(p: Partial<Sequence> = {}): Sequence {
  const ts = now();
  return {
    id: crypto.randomUUID(), name: 'New Sequence', description: '',
    tasks: [], links: [], tradeLimits: [],
    createdAt: ts, updatedAt: ts, ...p,
  };
}

export function createSequenceTask(sequenceId: string, p: Partial<SequenceTask> = {}): SequenceTask {
  const ts = now();
  return {
    id: crypto.randomUUID(), sequenceId, name: 'New Task', tradeId: '',
    durationDays: 1, crewDemand: 1, order: 0, createdAt: ts, updatedAt: ts, ...p,
  };
}

export function createSequenceLink(sequenceId: string, p: Partial<SequenceLink> = {}): SequenceLink {
  const ts = now();
  return {
    id: crypto.randomUUID(), sequenceId, fromTaskId: '', toTaskId: '',
    type: 'FS', lagDays: 0, createdAt: ts, updatedAt: ts, ...p,
  };
}

export function createProgram(p: Partial<Program> = {}): Program {
  const ts = now();
  return {
    id: crypto.randomUUID(), name: 'New Program',
    locationPathIds: [], taktTimeDays: 0,
    createdAt: ts, updatedAt: ts, ...p,
  };
}

export function createProgramHandoff(p: Partial<ProgramHandoff> = {}): ProgramHandoff {
  const ts = now();
  return {
    id: crypto.randomUUID(),
    fromProgramId: '', fromLocationId: '',
    toProgramId: '', toLocationId: '',
    relation: 'FS', lagDays: 0,
    createdAt: ts, updatedAt: ts, ...p,
  };
}

export function createTaktTrain(p: Partial<TaktTrain> = {}): TaktTrain {
  const ts = now();
  return {
    id: crypto.randomUUID(), name: 'New Train', sequenceId: '',
    programId: '', taktTimeDays: 0, createdAt: ts, updatedAt: ts, ...p,
  };
}

export function touch<T extends { updatedAt: ISO8601 }>(obj: T): T {
  return { ...obj, updatedAt: now() };
}

// ─── Cycle detection (DFS) ─────────────────────────────────────────────────────

export function wouldCreateCycle(
  links: SequenceLink[],
  fromTaskId: string,
  toTaskId: string,
): boolean {
  const adj = new Map<string, string[]>();
  const add = (f: string, t: string) => {
    if (!adj.has(f)) adj.set(f, []);
    adj.get(f)!.push(t);
  };
  for (const l of links) add(l.fromTaskId, l.toTaskId);
  add(fromTaskId, toTaskId);

  const visited = new Set<string>();
  const stack = [toTaskId];
  while (stack.length) {
    const node = stack.pop()!;
    if (node === fromTaskId) return true;
    if (visited.has(node)) continue;
    visited.add(node);
    for (const next of adj.get(node) ?? []) stack.push(next);
  }
  return false;
}

// ─── Migration: 1.x → 2 (with schemaVersion) ───────────────────────────────────
//
// Schema evolution:
//   v0 (implicit): 1.1 format — sequences had "steps" array
//   v1 (implicit): 1.2/1.3 format — sequences have tasks/links, programs have locationPathIds
//   v2 (explicit): Current — schemaVersion field added; confirms locations are
//                  independent of sequences (many-to-many via Program + TaktTrain).
//                  Also handles the legacy case where a sequence had "locationIds"
//                  by migrating those into a new or existing Program.

export function migrateProject(raw: Record<string, unknown>): Project {
  const ts = now();
  const existingVersion = (raw['schemaVersion'] as number | undefined) ?? 0;

  // ── sequences ──────────────────────────────────────────────────────────────
  const rawSeqs = (raw['sequences'] as Record<string, unknown>[] | undefined) ?? [];
  const sequences: Sequence[] = rawSeqs.map((s) => {
    const baseId = (s['id'] as string) ?? crypto.randomUUID();
    const oldSteps = (s['steps'] as Record<string, unknown>[] | undefined) ?? [];
    let tasks: SequenceTask[] = (s['tasks'] as SequenceTask[] | undefined) ?? [];
    let links: SequenceLink[] = (s['links'] as SequenceLink[] | undefined) ?? [];

    // 1.1 steps → tasks + links
    if (oldSteps.length > 0 && tasks.length === 0) {
      tasks = oldSteps.map((st, i) => ({
        id: (st['id'] as string) ?? crypto.randomUUID(),
        sequenceId: baseId,
        name: (st['name'] as string) ?? 'Task',
        tradeId: (st['tradeId'] as string) ?? '',
        durationDays: (st['durationDays'] as number) ?? 1,
        crewDemand: (st['crewDemand'] as number) ?? 1,
        order: (st['order'] as number) ?? i,
        createdAt: (st['createdAt'] as string) ?? ts,
        updatedAt: (st['updatedAt'] as string) ?? ts,
      }));
      for (let i = 1; i < oldSteps.length; i++) {
        const dep = (oldSteps[i] as Record<string, unknown>)['dependsOnPrev'] as Record<string, unknown> | undefined;
        if (dep) {
          links.push({
            id: crypto.randomUUID(), sequenceId: baseId,
            fromTaskId: tasks[i - 1].id, toTaskId: tasks[i].id,
            type: (dep['type'] as LinkType) ?? 'FS',
            lagDays: (dep['lagDays'] as number) ?? 0,
            createdAt: ts, updatedAt: ts,
          });
        }
      }
    }

    const tradeLimits: SequenceTradeLimit[] =
      (s['tradeLimits'] as SequenceTradeLimit[] | undefined) ?? [];

    // NOTE: We intentionally strip any "locationIds" from the sequence — locations
    // belong to Programs, not Sequences.

    return {
      id: baseId,
      name: (s['name'] as string) ?? 'Sequence',
      description: (s['description'] as string) ?? '',
      tasks, links, tradeLimits,
      createdAt: (s['createdAt'] as string) ?? ts,
      updatedAt: (s['updatedAt'] as string) ?? ts,
    };
  });

  // ── programs ──────────────────────────────────────────────────────────────
  const rawProgs = (raw['programs'] as Record<string, unknown>[] | undefined) ?? [];
  const programs: Program[] = rawProgs.map((p) => ({
    id: (p['id'] as string) ?? crypto.randomUUID(),
    name: (p['name'] as string) ?? 'Program',
    locationPathIds: (p['locationPathIds'] as string[] | undefined) ?? [],
    taktTimeDays: (p['taktTimeDays'] as number | undefined) ?? 0,
    createdAt: (p['createdAt'] as string) ?? ts,
    updatedAt: (p['updatedAt'] as string) ?? ts,
  }));

  // ── v0/v1 → v2 migration: if sequences had locationIds, move them to a Program ──
  if (existingVersion < 2) {
    for (const rawSeq of rawSeqs) {
      const seqLocIds = (rawSeq['locationIds'] as string[] | undefined) ?? [];
      if (seqLocIds.length === 0) continue;

      // Check if any existing program already contains these locations
      let targetProg = programs.find((p) =>
        seqLocIds.every((lid) => p.locationPathIds.includes(lid)),
      );

      if (!targetProg) {
        // Create a new program to hold the migrated locations
        const seqName = (rawSeq['name'] as string) ?? 'Sequence';
        targetProg = {
          id: crypto.randomUUID(),
          name: `${seqName} (migrated path)`,
          locationPathIds: [...seqLocIds],
          createdAt: ts,
          updatedAt: ts,
        };
        programs.push(targetProg);
      } else {
        // Merge any new location IDs that aren't already in the program
        for (const lid of seqLocIds) {
          if (!targetProg.locationPathIds.includes(lid)) {
            targetProg.locationPathIds.push(lid);
          }
        }
      }
    }
  }

  // ── takt trains ──────────────────────────────────────────────────────────
  const rawTrains = (raw['taktTrains'] as Record<string, unknown>[] | undefined) ?? [];
  const taktTrains: TaktTrain[] = rawTrains.map((tr) => ({
    id: (tr['id'] as string) ?? crypto.randomUUID(),
    name: (tr['name'] as string) ?? 'Train',
    sequenceId: (tr['sequenceId'] as string) ?? '',
    programId: (tr['programId'] as string) ?? '', // empty = needs user to pick
    taktTimeDays: (tr['taktTimeDays'] as number) ?? 5,
    taskOverrides: (tr['taskOverrides'] as Record<string, TaskOverride> | undefined) ?? undefined,
    linkOverrides: (tr['linkOverrides'] as Record<string, TrainLinkOverride> | undefined) ?? undefined,
    instanceLinkOverrides: (tr['instanceLinkOverrides'] as Record<string, LinkOverride> | undefined) ?? undefined,
    createdAt: (tr['createdAt'] as string) ?? ts,
    updatedAt: (tr['updatedAt'] as string) ?? ts,
  }));

  return {
    id: (raw['id'] as string) ?? crypto.randomUUID(),
    name: (raw['name'] as string) ?? 'Unnamed',
    description: (raw['description'] as string) ?? '',
    startDate: (raw['startDate'] as string) ?? new Date().toISOString().slice(0, 10),
    taktTimeDays: ((raw['taktTimeDays'] ?? raw['taktDurationDays'] ?? 5) as number),
    schemaVersion: CURRENT_SCHEMA_VERSION,
    locations: (raw['locations'] as Location[]) ?? [],
    trades: (raw['trades'] as Trade[]) ?? [],
    sequences,
    programs,
    programHandoffs: (raw['programHandoffs'] as ProgramHandoff[]) ?? [],
    taktTrains,
    floorPlans: (raw['floorPlans'] as FloorPlan[]) ?? [],
    geometricFlags: (raw['geometricFlags'] as GeometricFlag[]) ?? [],
    createdAt: (raw['createdAt'] as string) ?? ts,
    updatedAt: (raw['updatedAt'] as string) ?? ts,
  };
}
