// src/engine/scheduler.ts – Module 2: Multi-train scheduler with resource leveling
// Produces dated ScheduledTask[] respecting trade capacity constraints.
// Uses buildAllTrainsGraph() to create a single combined precedence network
// across ALL trains, including cross-train HANDOFF relationships.
//
// Three scheduling modes:
//   computeFullSchedule()          — MODE 1 (Takt Time): full takt rhythm (TAKT_FLOW
//                                    with takt time), pure ES-based SSGS, no optimization.
//   computeScheduleConstantMob()   — MODE 2 (Constant Mobilization): converts takt rhythm
//                                    to SS+0 (path order preserved, parallelism allowed),
//                                    iterative crew-continuity optimization.
//   computeScheduleFastest()       — MODE 3 (Fastest Schedule): converts takt rhythm
//                                    to SS+0 (path order preserved, parallelism allowed),
//                                    iterative optimization to minimize project finish date.
import type { Project } from '../core/model';
import type {
  ScheduledTask, ScheduleIssue, FullScheduleResult,
} from './types';
import { buildAllTrainsGraph, taskActivityId } from './generate';
import {
  computeResourceFeasibleSchedule,
  computeConstantMobScheduleCore,
  computeFastestSchedule,
  checkResourceOverloads,
  type TradeCapacity,
} from './leveling';
import { computeDrivingFlags } from './driving';

// ─── Date arithmetic (timezone-safe UTC civil-date add) ─────────────────────

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const baseMs = Date.UTC(y, m - 1, d, 12, 0, 0);
  const offsetMs = Math.round(days * 24 * 60 * 60 * 1000);
  const dt = new Date(baseMs + offsetMs);
  const ry = dt.getUTCFullYear();
  const rm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const rd = String(dt.getUTCDate()).padStart(2, '0');
  return `${ry}-${rm}-${rd}`;
}

// ─── Main scheduler ────────────────────────────────────────────────────────────

export function computeFullSchedule(project: Project): FullScheduleResult {
  const issues: ScheduleIssue[] = [];
  const items: ScheduledTask[] = [];
  const startDate = project.startDate || new Date().toISOString().slice(0, 10);

  // Build lookup maps
  const locMap  = new Map(project.locations.map(l => [l.id, l]));
  const tradeMap = new Map(project.trades.map(t => [t.id, t]));
  const seqMap  = new Map(project.sequences.map(s => [s.id, s]));
  const progMap = new Map(project.programs.map(p => [p.id, p]));

  if (project.taktTrains.length === 0) {
    issues.push({ severity: 'INFO', message: 'No takt trains defined.' });
  }

  // ── Pre-validation per train (crew demand, dangling refs, etc.) ────────────

  for (const train of project.taktTrains) {
    const program = progMap.get(train.programId);
    const sequence = seqMap.get(train.sequenceId);
    if (!program || !sequence) continue; // buildAllTrainsGraph will report these

    // Check for negative durations
    for (const task of sequence.tasks) {
      if (task.durationDays < 0) {
        issues.push({ severity: 'ERROR', trainId: train.id, message: `Train "${train.name}": task "${task.name}" has negative duration (${task.durationDays}d).` });
      }
    }

    // Check for dangling link references
    const taskIds = new Set(sequence.tasks.map(t => t.id));
    for (const link of sequence.links) {
      if (!taskIds.has(link.fromTaskId)) {
        issues.push({ severity: 'WARN', trainId: train.id, message: `Train "${train.name}": link references non-existent fromTaskId="${link.fromTaskId}".` });
      }
      if (!taskIds.has(link.toTaskId)) {
        issues.push({ severity: 'WARN', trainId: train.id, message: `Train "${train.name}": link references non-existent toTaskId="${link.toTaskId}".` });
      }
    }

    // Check for missing location references
    for (const locId of program.locationPathIds) {
      if (!locMap.has(locId)) {
        issues.push({ severity: 'WARN', trainId: train.id, message: `Train "${train.name}": path references missing location id="${locId}".` });
      }
    }

    // Crew demand vs trade capacity validation
    for (const task of sequence.tasks) {
      if (task.tradeId) {
        const trade = tradeMap.get(task.tradeId);
        if (trade && task.crewDemand > trade.maxCrewsGlobal) {
          issues.push({
            severity: 'ERROR',
            trainId: train.id,
            message: `Train "${train.name}": task "${task.name}" demands ${task.crewDemand} crews but trade "${trade.code}" has maxCrews=${trade.maxCrewsGlobal}.`,
          });
        }
      }
    }
  }

  // ── Build combined multi-train graph (incl. handoffs + start-offset anchors) ──

  const combined = buildAllTrainsGraph(project);

  // Propagate build issues
  for (const bi of combined.buildIssues) {
    issues.push({ severity: bi.severity, trainId: bi.trainId || undefined, message: bi.message });
  }

  if (combined.activities.length === 0) {
    return {
      items,
      issues,
      activities: [],
      relationships: [],
      drivingPredsByActivity: {},
      drivingSuccsByActivity: {},
      generatedAt: new Date().toISOString(),
      projectName: project.name,
      projectStartDate: startDate,
    };
  }

  // ── Build trade capacity list ─────────────────────────────────────────────

  const tradeCapacities: TradeCapacity[] = project.trades
    .filter(t => t.maxCrewsGlobal > 0)
    .map(t => ({ tradeId: t.id, maxCrews: t.maxCrewsGlobal }));

  // ── Run ES-based SSGS on the GLOBAL graph (no optimization) ─────────────
  // Mode 1 (Takt Time): pure forward-pass scheduling at Early Start,
  // respecting TAKT_FLOW rhythm. No iterative optimization.

  let leveled;
  try {
    leveled = computeResourceFeasibleSchedule(
      combined.activities,
      combined.relationships,
      tradeCapacities,
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    issues.push({ severity: 'ERROR', message: `Scheduling error: ${msg}` });
    return {
      items,
      issues,
      activities: combined.activities,
      relationships: combined.relationships,
      drivingPredsByActivity: {},
      drivingSuccsByActivity: {},
      generatedAt: new Date().toISOString(),
      projectName: project.name,
      projectStartDate: startDate,
    };
  }

  // ── Check for remaining resource overloads (should be rare after leveling) ──

  const overloads = checkResourceOverloads(leveled.activities, tradeCapacities);
  for (const ol of overloads) {
    const trade = tradeMap.get(ol.tradeId);
    issues.push({
      severity: 'ERROR',
      message: `Resource overload: trade "${trade?.code ?? ol.tradeId}" on day ${ol.day}: ${ol.used} crews used vs ${ol.capacity} max.`,
    });
  }

  // ── Convert leveled activities to ScheduledTask items ─────────────────────
  // Note: startOffsetDays are now baked into the CPM graph via TRAIN_ANCHOR
  // milestones, so es/ef already incorporate offsets. No post-hoc add needed.

  // Build lookup for sequence tasks by train
  const trainSeqTaskMap = new Map<string, Map<string, { name: string; code?: string }>>();
  for (const train of project.taktTrains) {
    const sequence = seqMap.get(train.sequenceId);
    if (!sequence) continue;
    const m = new Map<string, { name: string; code?: string }>();
    for (const t of sequence.tasks) {
      m.set(t.id, { name: t.name, code: (t as unknown as Record<string, unknown>)['code'] as string | undefined });
    }
    trainSeqTaskMap.set(train.id, m);
  }

  for (const act of leveled.activities) {
    if (act.kind !== 'TASK' || act.taskId === null) continue;

    const train = project.taktTrains.find(t => t.id === act.trainId);
    if (!train) continue;
    const program = progMap.get(train.programId);
    const sequence = seqMap.get(train.sequenceId);
    if (!program || !sequence) continue;

    const loc = locMap.get(act.locationId);
    const trade = act.tradeId ? tradeMap.get(act.tradeId) : undefined;
    const seqTaskInfo = trainSeqTaskMap.get(train.id)?.get(act.taskId);

    const es = act.es ?? 0;
    const ef = act.ef ?? 0;

    items.push({
      id: act.id,
      trainId: train.id,
      trainName: train.name,
      programId: program.id,
      programName: program.name,
      sequenceId: sequence.id,
      sequenceName: sequence.name,
      locationId: act.locationId,
      locationCode: loc?.code || '',
      locationName: loc?.name || act.locationId,
      taskId: act.taskId,
      taskCode: seqTaskInfo?.code || '',
      taskName: seqTaskInfo?.name || act.name,
      tradeId: act.tradeId || '',
      tradeCode: trade?.code || '',
      tradeName: trade?.name || '',
      crewDemand: act.crewDemand,
      durationDays: act.durationDays,
      startOffsetDays: es,
      endOffsetDays: ef,
      startDate: addDays(startDate, es),
      endDate: addDays(startDate, ef),
    });
  }

  // Sort items by startDate then train then location order
  items.sort((a, b) => {
    if (a.startDate !== b.startDate) return a.startDate < b.startDate ? -1 : 1;
    if (a.trainName !== b.trainName) return a.trainName.localeCompare(b.trainName);
    return a.startOffsetDays - b.startOffsetDays;
  });

  // ── Compute driving flags ────────────────────────────────────────────────
  const { drivingPredsByActivity, drivingSuccsByActivity } = computeDrivingFlags(
    leveled.activities,
    combined.relationships,
  );

  return {
    items,
    issues,
    activities: leveled.activities,
    relationships: combined.relationships,
    drivingPredsByActivity,
    drivingSuccsByActivity,
    generatedAt: new Date().toISOString(),
    projectName: project.name,
    projectStartDate: startDate,
  };
}

// ═══════════════════════════════════════════════════════════════════════════════
// Helper: build a relaxed graph (convert TAKT_FLOW to SS+0 for path order)
// ═══════════════════════════════════════════════════════════════════════════════
//
// Modes 2 and 3 share the same relaxed precedence graph:
//   - LOC_START→LOC_START TAKT_FLOW links (the rigid takt rhythm stagger with
//     FS+taktTime) are CONVERTED to SS+0 — this preserves the path builder
//     order (AP1→AP2→AP3) while allowing maximum parallelism: a trade can
//     work in multiple locations simultaneously if crews are available.
//   - ANCHOR TAKT_FLOW links (train start offsets) are kept unchanged.
//   - Resource leveling via SSGS naturally serializes when crews are limited.
//
// SS+0 means: location i+1 can start at the same time or after location i
// starts. The actual sequencing between locations comes from resource
// constraints and the optimizer (bidirectional shifting).
//
// Hard constraints (always enforced in the relaxed graph):
//   1) Sequence predecessors within each location (SEQ_LINK)
//   2) Cross-program handoffs (HANDOFF)
//   3) Location bookends (LOC_BOOKEND) — groups tasks within each location
//   4) Path builder order (SS+0 between consecutive LOC_STARTs)
//   5) Crew capacity per trade (maxCrewsGlobal) — enforced by resource leveling

function buildRelaxedRelationships(
  combined: ReturnType<typeof buildAllTrainsGraph>,
): { relaxedRelationships: typeof combined.relationships; convertedFlowCount: number } {
  let convertedCount = 0;

  const relaxedRelationships = combined.relationships.map(r => {
    if (r.reason !== 'TAKT_FLOW') return r;

    // LOC_START → LOC_START links: convert from FS+taktTime to SS+0
    // This preserves the path builder order while removing the rigid takt stagger.
    // SS+0 means: loc(i+1) can start as soon as loc(i) starts (allows parallelism).
    if (r.fromId.startsWith('MS_START_') && r.toId.startsWith('MS_START_')) {
      convertedCount++;
      return {
        ...r,
        type: 'SS' as const,
        lagDays: 0,
      };
    }

    // Keep other TAKT_FLOW links as-is (e.g., ANCHOR links for train start offsets)
    return r;
  });

  return { relaxedRelationships, convertedFlowCount: convertedCount };
}

// ═══════════════════════════════════════════════════════════════════════════════
// MODE 2: CONSTANT MOBILIZATION — maximize crew continuity per trade
// ═══════════════════════════════════════════════════════════════════════════════
//
// No TAKT TIME — uses relaxed graph (SS+0 between locations for path order).
// Iterative process to achieve maximum constant crew numbers per trade,
// minimizing idle gaps in crew mobilization.
//
// Strategy: ES-based SSGS on relaxed graph → iterative bidirectional shifting
// to close crew gaps across all trades until convergence.
// ═══════════════════════════════════════════════════════════════════════════════

export function computeScheduleConstantMob(project: Project): FullScheduleResult {
  const issues: ScheduleIssue[] = [];
  const items: ScheduledTask[] = [];
  const startDate = project.startDate || new Date().toISOString().slice(0, 10);

  // Build lookup maps
  const locMap  = new Map(project.locations.map(l => [l.id, l]));
  const tradeMap = new Map(project.trades.map(t => [t.id, t]));
  const seqMap  = new Map(project.sequences.map(s => [s.id, s]));
  const progMap = new Map(project.programs.map(p => [p.id, p]));

  if (project.taktTrains.length === 0) {
    issues.push({ severity: 'INFO', message: 'No takt trains defined.' });
  }

  // ── Pre-validation (same as other modes) ──────────────────────────────────
  for (const train of project.taktTrains) {
    const program = progMap.get(train.programId);
    const sequence = seqMap.get(train.sequenceId);
    if (!program || !sequence) continue;

    for (const task of sequence.tasks) {
      if (task.durationDays < 0) {
        issues.push({ severity: 'ERROR', trainId: train.id, message: `Train "${train.name}": task "${task.name}" has negative duration (${task.durationDays}d).` });
      }
    }
    const taskIds = new Set(sequence.tasks.map(t => t.id));
    for (const link of sequence.links) {
      if (!taskIds.has(link.fromTaskId)) issues.push({ severity: 'WARN', trainId: train.id, message: `Train "${train.name}": link references non-existent fromTaskId="${link.fromTaskId}".` });
      if (!taskIds.has(link.toTaskId)) issues.push({ severity: 'WARN', trainId: train.id, message: `Train "${train.name}": link references non-existent toTaskId="${link.toTaskId}".` });
    }
    for (const locId of program.locationPathIds) {
      if (!locMap.has(locId)) issues.push({ severity: 'WARN', trainId: train.id, message: `Train "${train.name}": path references missing location id="${locId}".` });
    }
    for (const task of sequence.tasks) {
      if (task.tradeId) {
        const trade = tradeMap.get(task.tradeId);
        if (trade && task.crewDemand > trade.maxCrewsGlobal) {
          issues.push({ severity: 'ERROR', trainId: train.id, message: `Train "${train.name}": task "${task.name}" demands ${task.crewDemand} crews but trade "${trade.code}" has maxCrews=${trade.maxCrewsGlobal}.` });
        }
      }
    }
  }

  // ── Build combined graph then relax it ─────────────────────────────────────
  const combined = buildAllTrainsGraph(project);

  for (const bi of combined.buildIssues) {
    issues.push({ severity: bi.severity, trainId: bi.trainId || undefined, message: bi.message });
  }

  if (combined.activities.length === 0) {
    return {
      items, issues, activities: [], relationships: [],
      drivingPredsByActivity: {}, drivingSuccsByActivity: {},
      generatedAt: new Date().toISOString(),
      projectName: project.name, projectStartDate: startDate,
    };
  }

  const { relaxedRelationships, convertedFlowCount } = buildRelaxedRelationships(combined);

  console.log(
    `[ConstantMob] Converted ${convertedFlowCount} TAKT_FLOW links to SS+0 ` +
    `(${relaxedRelationships.length} relationships total)`,
  );

  // ── Build trade capacity list ─────────────────────────────────────────────
  const tradeCapacities: TradeCapacity[] = project.trades
    .filter(t => t.maxCrewsGlobal > 0)
    .map(t => ({ tradeId: t.id, maxCrews: t.maxCrewsGlobal }));

  // ── Build task chains for constant mobilization ────────────────────────────
  // Each chain = same task across all locations in path order, for one train.
  // Chains are ordered by sequence task order: task 1 chains first, then task 2, etc.
  // This ensures predecessor tasks are compacted before successors.
  const chains: { activityIds: string[] }[] = [];

  for (const train of project.taktTrains) {
    const program = progMap.get(train.programId);
    const sequence = seqMap.get(train.sequenceId);
    if (!program || !sequence) continue;

    const sortedTasks = [...sequence.tasks].sort((a, b) => a.order - b.order);

    for (const task of sortedTasks) {
      const actIds: string[] = [];
      for (const locId of program.locationPathIds) {
        actIds.push(taskActivityId(train.id, locId, task.id));
      }
      chains.push({ activityIds: actIds });
    }
  }

  console.log(`[ConstantMob] Built ${chains.length} task chains for compaction`);

  // ── Run chain-based constant mobilization scheduling ───────────────────────
  let leveled;
  try {
    leveled = computeConstantMobScheduleCore(
      combined.activities,
      relaxedRelationships,
      tradeCapacities,
      chains,
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    issues.push({ severity: 'ERROR', message: `Scheduling error: ${msg}` });
    return {
      items, issues, activities: combined.activities, relationships: relaxedRelationships,
      drivingPredsByActivity: {}, drivingSuccsByActivity: {},
      generatedAt: new Date().toISOString(),
      projectName: project.name, projectStartDate: startDate,
    };
  }

  // ── Check for remaining resource overloads ────────────────────────────────
  const overloads = checkResourceOverloads(leveled.activities, tradeCapacities);
  for (const ol of overloads) {
    const trade = tradeMap.get(ol.tradeId);
    issues.push({
      severity: 'ERROR',
      message: `Resource overload: trade "${trade?.code ?? ol.tradeId}" on day ${ol.day}: ${ol.used} crews used vs ${ol.capacity} max.`,
    });
  }

  // ── Convert leveled activities to ScheduledTask items ─────────────────────
  const trainSeqTaskMap = new Map<string, Map<string, { name: string; code?: string }>>();
  for (const train of project.taktTrains) {
    const sequence = seqMap.get(train.sequenceId);
    if (!sequence) continue;
    const m = new Map<string, { name: string; code?: string }>();
    for (const t of sequence.tasks) {
      m.set(t.id, { name: t.name, code: (t as unknown as Record<string, unknown>)['code'] as string | undefined });
    }
    trainSeqTaskMap.set(train.id, m);
  }

  for (const act of leveled.activities) {
    if (act.kind !== 'TASK' || act.taskId === null) continue;

    const train = project.taktTrains.find(t => t.id === act.trainId);
    if (!train) continue;
    const program = progMap.get(train.programId);
    const sequence = seqMap.get(train.sequenceId);
    if (!program || !sequence) continue;

    const loc = locMap.get(act.locationId);
    const trade = act.tradeId ? tradeMap.get(act.tradeId) : undefined;
    const seqTaskInfo = trainSeqTaskMap.get(train.id)?.get(act.taskId);

    const es = act.es ?? 0;
    const ef = act.ef ?? 0;

    items.push({
      id: act.id,
      trainId: train.id,
      trainName: train.name,
      programId: program.id,
      programName: program.name,
      sequenceId: sequence.id,
      sequenceName: sequence.name,
      locationId: act.locationId,
      locationCode: loc?.code || '',
      locationName: loc?.name || act.locationId,
      taskId: act.taskId,
      taskCode: seqTaskInfo?.code || '',
      taskName: seqTaskInfo?.name || act.name,
      tradeId: act.tradeId || '',
      tradeCode: trade?.code || '',
      tradeName: trade?.name || '',
      crewDemand: act.crewDemand,
      durationDays: act.durationDays,
      startOffsetDays: es,
      endOffsetDays: ef,
      startDate: addDays(startDate, es),
      endDate: addDays(startDate, ef),
    });
  }

  items.sort((a, b) => {
    if (a.startDate !== b.startDate) return a.startDate < b.startDate ? -1 : 1;
    if (a.trainName !== b.trainName) return a.trainName.localeCompare(b.trainName);
    return a.startOffsetDays - b.startOffsetDays;
  });

  // ── Compute driving flags ────────────────────────────────────────────────
  const { drivingPredsByActivity, drivingSuccsByActivity } = computeDrivingFlags(
    leveled.activities,
    relaxedRelationships,
  );

  console.log(
    `[ConstantMob] Finish day=${leveled.horizonDays}, ` +
    `activities=${items.length}, rels=${relaxedRelationships.length}`,
  );

  return {
    items, issues,
    activities: leveled.activities,
    relationships: relaxedRelationships,
    drivingPredsByActivity, drivingSuccsByActivity,
    generatedAt: new Date().toISOString(),
    projectName: project.name,
    projectStartDate: startDate,
  };
}

// ═══════════════════════════════════════════════════════════════════════════════
// MODE 3: FASTEST SCHEDULE — minimum finish date (what-if scenario)
// ═══════════════════════════════════════════════════════════════════════════════
//
// No TAKT TIME — uses relaxed graph (SS+0 between locations for path order).
// Calculates the fastest possible project finish using MAX CREW per trade.
//
// Strategy: ES-based SSGS baseline → iterative bidirectional shifting
// to minimize project horizon (makespan). Left-shifts pull activities
// earlier when predecessors allow, right-shifts push activities later
// to free resources for more critical paths.
// ═══════════════════════════════════════════════════════════════════════════════

export function computeScheduleFastest(project: Project): FullScheduleResult {
  const issues: ScheduleIssue[] = [];
  const items: ScheduledTask[] = [];
  const startDate = project.startDate || new Date().toISOString().slice(0, 10);

  // Build lookup maps
  const locMap  = new Map(project.locations.map(l => [l.id, l]));
  const tradeMap = new Map(project.trades.map(t => [t.id, t]));
  const seqMap  = new Map(project.sequences.map(s => [s.id, s]));
  const progMap = new Map(project.programs.map(p => [p.id, p]));

  if (project.taktTrains.length === 0) {
    issues.push({ severity: 'INFO', message: 'No takt trains defined.' });
  }

  // ── Pre-validation (same as computeFullSchedule) ──────────────────────────
  for (const train of project.taktTrains) {
    const program = progMap.get(train.programId);
    const sequence = seqMap.get(train.sequenceId);
    if (!program || !sequence) continue;

    for (const task of sequence.tasks) {
      if (task.durationDays < 0) {
        issues.push({ severity: 'ERROR', trainId: train.id, message: `Train "${train.name}": task "${task.name}" has negative duration (${task.durationDays}d).` });
      }
    }
    const taskIds = new Set(sequence.tasks.map(t => t.id));
    for (const link of sequence.links) {
      if (!taskIds.has(link.fromTaskId)) issues.push({ severity: 'WARN', trainId: train.id, message: `Train "${train.name}": link references non-existent fromTaskId="${link.fromTaskId}".` });
      if (!taskIds.has(link.toTaskId)) issues.push({ severity: 'WARN', trainId: train.id, message: `Train "${train.name}": link references non-existent toTaskId="${link.toTaskId}".` });
    }
    for (const locId of program.locationPathIds) {
      if (!locMap.has(locId)) issues.push({ severity: 'WARN', trainId: train.id, message: `Train "${train.name}": path references missing location id="${locId}".` });
    }
    for (const task of sequence.tasks) {
      if (task.tradeId) {
        const trade = tradeMap.get(task.tradeId);
        if (trade && task.crewDemand > trade.maxCrewsGlobal) {
          issues.push({ severity: 'ERROR', trainId: train.id, message: `Train "${train.name}": task "${task.name}" demands ${task.crewDemand} crews but trade "${trade.code}" has maxCrews=${trade.maxCrewsGlobal}.` });
        }
      }
    }
  }

  // ── Build combined graph (full takt flow included) ────────────────────────
  const combined = buildAllTrainsGraph(project);

  for (const bi of combined.buildIssues) {
    issues.push({ severity: bi.severity, trainId: bi.trainId || undefined, message: bi.message });
  }

  if (combined.activities.length === 0) {
    return {
      items, issues, activities: [], relationships: [],
      drivingPredsByActivity: {}, drivingSuccsByActivity: {},
      generatedAt: new Date().toISOString(),
      projectName: project.name, projectStartDate: startDate,
    };
  }

  // ── Convert TAKT_FLOW to SS+0 (preserve path order, allow parallelism) ───
  const { relaxedRelationships: fastestRelationships, convertedFlowCount: fastConvertedCount } =
    buildRelaxedRelationships(combined);

  console.log(
    `[FastestSchedule] Converted ${fastConvertedCount} TAKT_FLOW links to SS+0 ` +
    `(${fastestRelationships.length} relationships total)`,
  );

  // ── Build trade capacity list ─────────────────────────────────────────────
  const tradeCapacities: TradeCapacity[] = project.trades
    .filter(t => t.maxCrewsGlobal > 0)
    .map(t => ({ tradeId: t.id, maxCrews: t.maxCrewsGlobal }));

  // ── Run iterative makespan-minimizing optimizer on the relaxed graph ──────
  let leveled;
  try {
    leveled = computeFastestSchedule(
      combined.activities,
      fastestRelationships,
      tradeCapacities,
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    issues.push({ severity: 'ERROR', message: `Scheduling error: ${msg}` });
    return {
      items, issues, activities: combined.activities, relationships: fastestRelationships,
      drivingPredsByActivity: {}, drivingSuccsByActivity: {},
      generatedAt: new Date().toISOString(),
      projectName: project.name, projectStartDate: startDate,
    };
  }

  // ── Check for remaining resource overloads ────────────────────────────────
  const overloads = checkResourceOverloads(leveled.activities, tradeCapacities);
  for (const ol of overloads) {
    const trade = tradeMap.get(ol.tradeId);
    issues.push({
      severity: 'ERROR',
      message: `Resource overload: trade "${trade?.code ?? ol.tradeId}" on day ${ol.day}: ${ol.used} crews used vs ${ol.capacity} max.`,
    });
  }

  // ── Convert leveled activities to ScheduledTask items ─────────────────────
  const trainSeqTaskMap = new Map<string, Map<string, { name: string; code?: string }>>();
  for (const train of project.taktTrains) {
    const sequence = seqMap.get(train.sequenceId);
    if (!sequence) continue;
    const m = new Map<string, { name: string; code?: string }>();
    for (const t of sequence.tasks) {
      m.set(t.id, { name: t.name, code: (t as unknown as Record<string, unknown>)['code'] as string | undefined });
    }
    trainSeqTaskMap.set(train.id, m);
  }

  for (const act of leveled.activities) {
    if (act.kind !== 'TASK' || act.taskId === null) continue;

    const train = project.taktTrains.find(t => t.id === act.trainId);
    if (!train) continue;
    const program = progMap.get(train.programId);
    const sequence = seqMap.get(train.sequenceId);
    if (!program || !sequence) continue;

    const loc = locMap.get(act.locationId);
    const trade = act.tradeId ? tradeMap.get(act.tradeId) : undefined;
    const seqTaskInfo = trainSeqTaskMap.get(train.id)?.get(act.taskId);

    const es = act.es ?? 0;
    const ef = act.ef ?? 0;

    items.push({
      id: act.id,
      trainId: train.id,
      trainName: train.name,
      programId: program.id,
      programName: program.name,
      sequenceId: sequence.id,
      sequenceName: sequence.name,
      locationId: act.locationId,
      locationCode: loc?.code || '',
      locationName: loc?.name || act.locationId,
      taskId: act.taskId,
      taskCode: seqTaskInfo?.code || '',
      taskName: seqTaskInfo?.name || act.name,
      tradeId: act.tradeId || '',
      tradeCode: trade?.code || '',
      tradeName: trade?.name || '',
      crewDemand: act.crewDemand,
      durationDays: act.durationDays,
      startOffsetDays: es,
      endOffsetDays: ef,
      startDate: addDays(startDate, es),
      endDate: addDays(startDate, ef),
    });
  }

  items.sort((a, b) => {
    if (a.startDate !== b.startDate) return a.startDate < b.startDate ? -1 : 1;
    if (a.trainName !== b.trainName) return a.trainName.localeCompare(b.trainName);
    return a.startOffsetDays - b.startOffsetDays;
  });

  // ── Compute driving flags ────────────────────────────────────────────────
  const { drivingPredsByActivity, drivingSuccsByActivity } = computeDrivingFlags(
    leveled.activities,
    fastestRelationships,
  );

  console.log(
    `[FastestRoute] Finish day=${leveled.horizonDays}, ` +
    `activities=${items.length}, rels=${fastestRelationships.length}`,
  );

  return {
    items, issues,
    activities: leveled.activities,
    relationships: fastestRelationships,
    drivingPredsByActivity, drivingSuccsByActivity,
    generatedAt: new Date().toISOString(),
    projectName: project.name,
    projectStartDate: startDate,
  };
}
