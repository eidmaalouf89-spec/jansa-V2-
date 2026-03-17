// src/engine/types.ts – Module 2 (extended)

export type DepType = 'FS' | 'SS' | 'FF' | 'SF';

export interface ActivityInstance {
  id: string;
  name: string;
  trainId: string;
  programId: string;
  sequenceId: string;
  locationId: string;
  taskId: string | null;
  tradeId: string | null;
  durationDays: number;
  crewDemand: number;
  kind: 'TASK' | 'LOC_START' | 'LOC_FINISH';
  es?: number;
  ef?: number;
}

export interface Relationship {
  id: string;
  fromId: string;
  toId: string;
  type: DepType;
  lagDays: number;
  reason: 'SEQ_LINK' | 'TAKT_FLOW' | 'HANDOFF' | 'LOC_BOOKEND';
}

export interface GeneratedSchedule {
  trainId: string;
  activities: ActivityInstance[];
  relationships: Relationship[];
  horizonDays: number;
}

export class ScheduleError extends Error {
  constructor(message: string, public readonly involvedIds?: string[]) {
    super(message);
    this.name = 'ScheduleError';
  }
}

// ─── Module 2 additions ────────────────────────────────────────────────────────

export type IssueSeverity = 'ERROR' | 'WARN' | 'INFO';

export interface ScheduleIssue {
  severity: IssueSeverity;
  trainId?: string;
  message: string;
}

export interface ScheduledTask {
  id: string;
  trainId: string;
  trainName: string;
  programId: string;
  programName: string;
  sequenceId: string;
  sequenceName: string;
  locationId: string;
  locationCode: string;
  locationName: string;
  taskId: string;
  taskCode: string;
  taskName: string;
  tradeId: string;
  tradeCode: string;
  tradeName: string;
  crewDemand: number;
  durationDays: number;
  startOffsetDays: number;
  endOffsetDays: number;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
}

export interface FullScheduleResult {
  items: ScheduledTask[];
  issues: ScheduleIssue[];
  /** Full activity graph (including milestones) — for link rendering + details panel */
  activities: ActivityInstance[];
  /** Full relationship list — for link rendering + details panel */
  relationships: Relationship[];
  /** Per-activity driving predecessor relationship IDs: actId → relIds[] */
  drivingPredsByActivity: Record<string, string[]>;
  /** Per-activity driving successor relationship IDs: actId → relIds[] */
  drivingSuccsByActivity: Record<string, string[]>;
  generatedAt: string;
  projectName: string;
  projectStartDate: string;
}
