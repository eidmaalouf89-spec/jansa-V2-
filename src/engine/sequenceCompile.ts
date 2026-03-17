/**
 * src/engine/sequenceCompile.ts
 *
 * Compiles a Sequence into a deterministic computed order using CPM.
 * Produces ES/EF and topo-index for every task, plus robust first/last task IDs.
 *
 * This is the single source of truth for "first task" and "last task" in a sequence,
 * replacing the naive task.order approach.
 */

import type { Sequence } from '../core/model';
import type { ActivityInstance, Relationship, ScheduleIssue, DepType } from './types';
import { ScheduleError } from './types';
import { computeEarlyTimes } from './cpm';

// ─── Exported types ─────────────────────────────────────────────────────────

export interface CompiledSequenceTask {
  taskId: string;
  taskName: string;
  tradeId: string;
  durationDays: number;
  crewDemand: number;
  es: number;
  ef: number;
  topoIndex: number;
}

export interface CompiledSequence {
  sequenceId: string;
  tasks: CompiledSequenceTask[];
  horizonDays: number;
  issues: ScheduleIssue[];
  /** All task IDs with minimal ES (source set) */
  firstTaskIds: string[];
  /** All task IDs with maximal EF (sink set) */
  lastTaskIds: string[];
  /** Single chosen first task ID (tie-break: min topoIndex, then name, then id) */
  primaryFirstTaskId: string;
  /** Single chosen last task ID (tie-break: max topoIndex, then name reversed, then id) */
  primaryLastTaskId: string;
}

// ─── Activity ID for the mini-graph (sequence-level, no train/location) ─────

const seqActId = (taskId: string) => `SEQTASK_${taskId}`;

// ─── Main compiler ──────────────────────────────────────────────────────────

/**
 * Compile a Sequence into computed early times and deterministic first/last task IDs.
 *
 * Builds a mini activity-on-node graph from the sequence's tasks and links,
 * runs CPM forward pass, and produces a CompiledSequence.
 *
 * Catches cycles and reports them as issues instead of throwing.
 */
export function compileSequence(sequence: Sequence): CompiledSequence {
  const issues: ScheduleIssue[] = [];

  if (sequence.tasks.length === 0) {
    return {
      sequenceId: sequence.id,
      tasks: [],
      horizonDays: 0,
      issues: [{ severity: 'INFO', message: 'Sequence has no tasks.' }],
      firstTaskIds: [],
      lastTaskIds: [],
      primaryFirstTaskId: '',
      primaryLastTaskId: '',
    };
  }

  // ── Validate tasks ────────────────────────────────────────────────────────
  const taskMap = new Map(sequence.tasks.map(t => [t.id, t]));

  for (const task of sequence.tasks) {
    if (task.durationDays < 0) {
      issues.push({
        severity: 'ERROR',
        message: `Task "${task.name}" has negative duration (${task.durationDays}d).`,
      });
    }
  }

  // ── Validate links ────────────────────────────────────────────────────────
  for (const link of sequence.links) {
    if (!taskMap.has(link.fromTaskId)) {
      issues.push({
        severity: 'WARN',
        message: `Link references non-existent fromTaskId="${link.fromTaskId}".`,
      });
    }
    if (!taskMap.has(link.toTaskId)) {
      issues.push({
        severity: 'WARN',
        message: `Link references non-existent toTaskId="${link.toTaskId}".`,
      });
    }
  }

  // ── Build mini activity graph ─────────────────────────────────────────────
  const activities: ActivityInstance[] = sequence.tasks.map(t => ({
    id: seqActId(t.id),
    name: t.name,
    trainId: '',
    programId: '',
    sequenceId: sequence.id,
    locationId: '',
    taskId: t.id,
    tradeId: t.tradeId,
    durationDays: Math.max(0, t.durationDays), // clamp negatives for CPM
    crewDemand: t.crewDemand,
    kind: 'TASK' as const,
  }));

  const relationships: Relationship[] = [];
  let relSeq = 0;
  for (const link of sequence.links) {
    if (!taskMap.has(link.fromTaskId) || !taskMap.has(link.toTaskId)) continue;
    const depType: DepType = (['FS', 'SS', 'FF', 'SF'].includes(link.type) ? link.type : 'FS') as DepType;
    relationships.push({
      id: `SR_${++relSeq}`,
      fromId: seqActId(link.fromTaskId),
      toId: seqActId(link.toTaskId),
      type: depType,
      lagDays: link.lagDays,
      reason: 'SEQ_LINK',
    });
  }

  // ── Run CPM (catch cycles) ────────────────────────────────────────────────
  let cpmResult;
  try {
    cpmResult = computeEarlyTimes(activities, relationships);
  } catch (e) {
    if (e instanceof ScheduleError) {
      issues.push({ severity: 'ERROR', message: `Cycle detected: ${e.message}` });
      const involvedIds = e.involvedIds?.map(id => id.replace('SEQTASK_', '')) ?? [];
      // Return partial result with original task order as fallback
      const fallbackTasks = sequence.tasks
        .sort((a, b) => a.order - b.order)
        .map((t, i) => ({
          taskId: t.id,
          taskName: t.name,
          tradeId: t.tradeId,
          durationDays: t.durationDays,
          crewDemand: t.crewDemand,
          es: 0,
          ef: t.durationDays,
          topoIndex: i,
        }));

      return {
        sequenceId: sequence.id,
        tasks: fallbackTasks,
        horizonDays: 0,
        issues,
        firstTaskIds: involvedIds.length > 0 ? [] : [fallbackTasks[0]?.taskId ?? ''],
        lastTaskIds: involvedIds.length > 0 ? [] : [fallbackTasks[fallbackTasks.length - 1]?.taskId ?? ''],
        primaryFirstTaskId: fallbackTasks[0]?.taskId ?? '',
        primaryLastTaskId: fallbackTasks[fallbackTasks.length - 1]?.taskId ?? '',
      };
    }
    throw e; // re-throw unexpected errors
  }

  // ── Build compiled tasks ──────────────────────────────────────────────────
  const actById = new Map(cpmResult.activitiesUpdated.map(a => [a.id, a]));
  const topoIndexMap = new Map<string, number>();
  for (let i = 0; i < cpmResult.topoOrder.length; i++) {
    topoIndexMap.set(cpmResult.topoOrder[i], i);
  }

  const compiled: CompiledSequenceTask[] = [];
  for (const task of sequence.tasks) {
    const act = actById.get(seqActId(task.id));
    if (!act) continue;
    compiled.push({
      taskId: task.id,
      taskName: task.name,
      tradeId: task.tradeId,
      durationDays: task.durationDays,
      crewDemand: task.crewDemand,
      es: act.es ?? 0,
      ef: act.ef ?? 0,
      topoIndex: topoIndexMap.get(seqActId(task.id)) ?? 0,
    });
  }

  // Sort by ES, then topoIndex, then name
  compiled.sort((a, b) => {
    if (a.es !== b.es) return a.es - b.es;
    if (a.topoIndex !== b.topoIndex) return a.topoIndex - b.topoIndex;
    return a.taskName.localeCompare(b.taskName);
  });

  // ── Determine first/last task sets ────────────────────────────────────────
  const minES = Math.min(...compiled.map(t => t.es));
  const maxEF = Math.max(...compiled.map(t => t.ef));

  const firstTasks = compiled.filter(t => t.es === minES);
  const lastTasks = compiled.filter(t => t.ef === maxEF);

  const firstTaskIds = firstTasks.map(t => t.taskId);
  const lastTaskIds = lastTasks.map(t => t.taskId);

  // Tie-break for primary: min topoIndex, then name, then id
  const primaryFirst = firstTasks.sort((a, b) => {
    if (a.topoIndex !== b.topoIndex) return a.topoIndex - b.topoIndex;
    if (a.taskName !== b.taskName) return a.taskName.localeCompare(b.taskName);
    return a.taskId.localeCompare(b.taskId);
  })[0];

  // Tie-break for primary last: max topoIndex, then name reversed, then id
  const primaryLast = lastTasks.sort((a, b) => {
    if (a.topoIndex !== b.topoIndex) return b.topoIndex - a.topoIndex;
    if (a.taskName !== b.taskName) return b.taskName.localeCompare(a.taskName);
    return b.taskId.localeCompare(a.taskId);
  })[0];

  return {
    sequenceId: sequence.id,
    tasks: compiled,
    horizonDays: cpmResult.horizonDays,
    issues,
    firstTaskIds,
    lastTaskIds,
    primaryFirstTaskId: primaryFirst?.taskId ?? '',
    primaryLastTaskId: primaryLast?.taskId ?? '',
  };
}
