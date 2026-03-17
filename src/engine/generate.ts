// src/engine/generate.ts – Takt schedule generator, Module 2
// Builds the activity-on-node graph for a single train or all trains combined.
// Does NOT run CPM or leveling — that is done by scheduler.ts globally.
import type { Project, TaktTrain } from '../core/model';
import type { ActivityInstance, Relationship, GeneratedSchedule, DepType } from './types';
import { ScheduleError } from './types';
import { computeEarlyTimes } from './cpm';
import { compileSequence } from './sequenceCompile';

let _relSeq = 0;
const relId = () => `R_${++_relSeq}`;

// ─── Activity ID helpers (deterministic, exported for scheduler handoff logic) ──

/** Activity ID for a real TASK at a given location + task ID within a train */
export const taskActivityId = (trainId: string, locId: string, taskId: string) =>
  `A_${trainId}_${locId}_${taskId}`;

const locStartId  = (trainId: string, locId: string) => `MS_START_${trainId}_${locId}`;
const locFinishId = (trainId: string, locId: string) => `MS_FINISH_${trainId}_${locId}`;

/**
 * Build the precedence graph (activities + relationships) for one train.
 * Returns graph only — no scheduling, no handoffs.
 * Handoffs are added by buildAllTrainsGraph() which has cross-train visibility.
 */
export function buildTrainGraph(
  project: Project,
  trainId: string,
): { activities: ActivityInstance[]; relationships: Relationship[] } {
  _relSeq = 0;

  const train = project.taktTrains.find((t) => t.id === trainId);
  if (!train) throw new ScheduleError(`Train "${trainId}" not found.`);

  const program = project.programs.find((p) => p.id === train.programId);
  if (!program) throw new ScheduleError(`Program for train "${train.name}" not found.`);

  const sequence = project.sequences.find((s) => s.id === train.sequenceId);
  if (!sequence) throw new ScheduleError(`Sequence for train "${train.name}" not found.`);

  if (program.locationPathIds.length === 0) {
    throw new ScheduleError(`Program "${program.name}" has no locations.`);
  }

  if (sequence.tasks.length === 0) {
    throw new ScheduleError(`Sequence "${sequence.name}" has no tasks.`);
  }

  return buildTrainGraphInternal(project, train);
}

/**
 * Internal: build graph for a train (no validation — caller must validate).
 * Does NOT reset _relSeq — caller manages that.
 */
function buildTrainGraphInternal(
  project: Project,
  train: TaktTrain,
): { activities: ActivityInstance[]; relationships: Relationship[] } {
  const trainId = train.id;

  const program = project.programs.find((p) => p.id === train.programId)!;
  const sequence = project.sequences.find((s) => s.id === train.sequenceId)!;

  const locMap = new Map(project.locations.map((l) => [l.id, l]));
  const sortedTasks = [...sequence.tasks].sort((a, b) => a.order - b.order);

  const activities: ActivityInstance[] = [];
  const relationships: Relationship[] = [];

  // Milestones per location
  for (const locId of program.locationPathIds) {
    const loc = locMap.get(locId);
    if (!loc) continue;
    const label = loc.code || loc.name;

    activities.push({
      id: locStartId(trainId, locId), name: `[${label}] START`,
      trainId, programId: program.id, sequenceId: sequence.id,
      locationId: locId, taskId: null, tradeId: null,
      durationDays: 0, crewDemand: 0, kind: 'LOC_START',
    });
    activities.push({
      id: locFinishId(trainId, locId), name: `[${label}] FINISH`,
      trainId, programId: program.id, sequenceId: sequence.id,
      locationId: locId, taskId: null, tradeId: null,
      durationDays: 0, crewDemand: 0, kind: 'LOC_FINISH',
    });
  }

  // Task instances per location (with overrides from train)
  const taskOvr = train.taskOverrides ?? {};

  for (const locId of program.locationPathIds) {
    const loc = locMap.get(locId);
    if (!loc) continue;
    const label = loc.code || loc.name;

    for (const task of sortedTasks) {
      const ovrKey = `${locId}__${task.id}`;
      const ovr = taskOvr[ovrKey];
      const dur = ovr?.durationDays ?? task.durationDays;
      const crew = ovr?.crewDemand ?? task.crewDemand;
      const trade = ovr?.tradeId ?? task.tradeId;
      const nameLabel = ovr?.nameLabel ?? task.name;

      activities.push({
        id: taskActivityId(trainId, locId, task.id),
        name: `[${label}] ${sequence.name} – ${nameLabel}`,
        trainId, programId: program.id, sequenceId: sequence.id,
        locationId: locId, taskId: task.id, tradeId: trade,
        durationDays: dur, crewDemand: crew,
        kind: 'TASK',
      });
    }
  }

  // Inside-location CPM links from sequence.links (with overrides from train)
  const trainLinkOvr = train.linkOverrides ?? {};
  const instLinkOvr = train.instanceLinkOverrides ?? {};

  for (const locId of program.locationPathIds) {
    const taskActId = new Map<string, string>();
    for (const task of sortedTasks) {
      taskActId.set(task.id, taskActivityId(trainId, locId, task.id));
    }

    const hasPred = new Set<string>();
    const hasSucc = new Set<string>();

    for (const link of sequence.links) {
      const fromActId = taskActId.get(link.fromTaskId);
      const toActId   = taskActId.get(link.toTaskId);
      if (!fromActId || !toActId) continue;

      // Check instance-level override first, then train-level
      const instKey = `${locId}__${link.fromTaskId}__${link.toTaskId}`;
      const trainKey = `${link.fromTaskId}__${link.toTaskId}`;
      const iOvr = instLinkOvr[instKey];
      const tOvr = trainLinkOvr[trainKey];

      // If disabled at instance or train level, skip
      if (iOvr?.disabled || (!iOvr && tOvr?.disabled)) continue;

      // Resolve type/lag: instance > train > base
      const resolvedType = iOvr?.type ?? tOvr?.type ?? link.type;
      const resolvedLag = iOvr?.lagDays ?? tOvr?.lagDays ?? link.lagDays;

      const depType: DepType = (['FS','SS','FF','SF'].includes(resolvedType) ? resolvedType : 'FS') as DepType;

      relationships.push({
        id: relId(), fromId: fromActId, toId: toActId,
        type: depType, lagDays: resolvedLag, reason: 'SEQ_LINK',
      });
      hasSucc.add(fromActId);
      hasPred.add(toActId);
    }

    // Bookend: LOC_START -> tasks with no predecessors
    for (const task of sortedTasks) {
      const actId = taskActivityId(trainId, locId, task.id);
      if (!hasPred.has(actId)) {
        relationships.push({
          id: relId(), fromId: locStartId(trainId, locId), toId: actId,
          type: 'FS', lagDays: 0, reason: 'LOC_BOOKEND',
        });
      }
    }

    // Bookend: tasks with no successors -> LOC_FINISH
    for (const task of sortedTasks) {
      const actId = taskActivityId(trainId, locId, task.id);
      if (!hasSucc.has(actId)) {
        relationships.push({
          id: relId(), fromId: actId, toId: locFinishId(trainId, locId),
          type: 'FS', lagDays: 0, reason: 'LOC_BOOKEND',
        });
      }
    }

    if (sortedTasks.length === 0) {
      relationships.push({
        id: relId(), fromId: locStartId(trainId, locId), toId: locFinishId(trainId, locId),
        type: 'FS', lagDays: 0, reason: 'LOC_BOOKEND',
      });
    }
  }

  // Takt flow links between consecutive locations.
  // Fixed staircase rhythm: LOC_START(i) → LOC_START(i+1) FS + taktTime
  // Each location starts taktTime days after the previous one.
  // The program path order (loc1 → loc2 → loc3) is always enforced.
  {
    const locs = program.locationPathIds;
    const taktTime = (train.taktTimeDays > 0 ? train.taktTimeDays : 0)
      || (program.taktTimeDays && program.taktTimeDays > 0 ? program.taktTimeDays : 0)
      || project.taktTimeDays
      || 5;
    for (let i = 0; i < locs.length - 1; i++) {
      relationships.push({
        id: relId(),
        fromId: locStartId(trainId, locs[i]),
        toId: locStartId(trainId, locs[i + 1]),
        type: 'FS', lagDays: taktTime, reason: 'TAKT_FLOW',
      });
    }
  }

  // NOTE: ProgramHandoffs are NOT added here.
  // They require cross-train visibility and are added by buildAllTrainsGraph().

  return { activities, relationships };
}

// ─── Combined multi-train graph with cross-train handoffs ────────────────────

export interface AllTrainsGraph {
  activities: ActivityInstance[];
  relationships: Relationship[];
  /** trainId → issues encountered while building that train's graph */
  buildIssues: { trainId: string; message: string; severity: 'ERROR' | 'WARN' }[];
  /** train IDs that successfully produced a graph */
  validTrainIds: string[];
}

/**
 * Build a combined precedence graph for ALL trains in the project.
 *
 * Steps:
 *   1) For each valid train, build its per-train graph (activities + rels).
 *   2) Merge all graphs into one combined list.
 *   3) Add TRAIN_ANCHOR milestones for trains with startOffsetDays > 0.
 *   4) Add HANDOFF relationships: last TASK → first TASK (cross-train).
 *
 * Does NOT run CPM or leveling — caller does that.
 */
export function buildAllTrainsGraph(project: Project): AllTrainsGraph {
  _relSeq = 0;

  const allActivities: ActivityInstance[] = [];
  const allRelationships: Relationship[] = [];
  const buildIssues: AllTrainsGraph['buildIssues'] = [];
  const validTrainIds: string[] = [];

  const progMap = new Map(project.programs.map(p => [p.id, p]));
  const seqMap  = new Map(project.sequences.map(s => [s.id, s]));

  // ── Step 1+2: Build per-train graphs and merge ──────────────────────────────

  for (const train of project.taktTrains) {
    const program = progMap.get(train.programId);
    const sequence = seqMap.get(train.sequenceId);

    // Validation (same checks as scheduler did before)
    if (!program) {
      buildIssues.push({ trainId: train.id, severity: 'ERROR', message: `Train "${train.name}": program not found (id=${train.programId}).` });
      continue;
    }
    if (!sequence) {
      buildIssues.push({ trainId: train.id, severity: 'ERROR', message: `Train "${train.name}": sequence not found (id=${train.sequenceId}).` });
      continue;
    }
    if (program.locationPathIds.length === 0) {
      buildIssues.push({ trainId: train.id, severity: 'ERROR', message: `Train "${train.name}": program "${program.name}" has empty path.` });
      continue;
    }
    if (sequence.tasks.length === 0) {
      buildIssues.push({ trainId: train.id, severity: 'WARN', message: `Train "${train.name}": sequence "${sequence.name}" has no tasks.` });
      continue;
    }

    let graph;
    try {
      graph = buildTrainGraphInternal(project, train);
    } catch (e) {
      if (e instanceof ScheduleError) {
        let msg = `Train "${train.name}": ${e.message}`;
        if (e.involvedIds && e.involvedIds.length > 0) {
          const shown = e.involvedIds.slice(0, 10);
          msg += ` [involved: ${shown.join(', ')}${e.involvedIds.length > 10 ? ', …' : ''}]`;
        }
        buildIssues.push({ trainId: train.id, severity: 'ERROR', message: msg });
      } else {
        buildIssues.push({ trainId: train.id, severity: 'ERROR', message: `Train "${train.name}": unexpected error: ${String(e)}` });
      }
      continue;
    }

    allActivities.push(...graph.activities);
    allRelationships.push(...graph.relationships);
    validTrainIds.push(train.id);
  }

  // ── Step 3: Train start offset anchors ──────────────────────────────────────
  // For trains with startOffsetDays > 0, we create a TRAIN_ANCHOR milestone
  // and FS edges from it to all zero-predecessor activities in that train.
  // This ensures offsets are part of the CPM graph (not post-hoc), so that
  // cross-train handoffs compute correctly.

  const actIdSet = new Set(allActivities.map(a => a.id));
  // Compute which activities have predecessors in the merged graph
  const hasPredecessor = new Set<string>();
  for (const rel of allRelationships) {
    if (actIdSet.has(rel.fromId) && actIdSet.has(rel.toId)) {
      hasPredecessor.add(rel.toId);
    }
  }

  for (const train of project.taktTrains) {
    if (!validTrainIds.includes(train.id)) continue;
    const offset = readNumberField(train, 'startOffsetDays', 0);
    if (offset <= 0) continue;

    const anchorId = `ANCHOR_${train.id}`;
    const program = progMap.get(train.programId)!;
    const sequence = seqMap.get(train.sequenceId)!;

    // Anchor milestone with duration = offset days (so ef = offset)
    // This way, FS(0) from anchor gives es = offset for successors.
    allActivities.push({
      id: anchorId,
      name: `[Anchor] ${train.name}`,
      trainId: train.id,
      programId: program.id,
      sequenceId: sequence.id,
      locationId: '',
      taskId: null,
      tradeId: null,
      durationDays: offset,
      crewDemand: 0,
      kind: 'LOC_START', // treated as milestone for resource purposes
    });

    // Find all activities in this train with no predecessor → add FS(0) from anchor
    for (const act of allActivities) {
      if (act.trainId !== train.id) continue;
      if (act.id === anchorId) continue;
      if (!hasPredecessor.has(act.id)) {
        allRelationships.push({
          id: relId(),
          fromId: anchorId,
          toId: act.id,
          type: 'FS',
          lagDays: 0,
          reason: 'TAKT_FLOW',
        });
      }
    }
  }

  // ── Step 4: Cross-train HANDOFF relationships ──────────────────────────────
  // For each ProgramHandoff, link last TASK in (fromTrain, fromLocation)
  // to first TASK in (toTrain, toLocation).
  // ALSO: propagate handoff delay into the takt chain by linking
  // fromTask → LOC_START(toTrain, toLocation).  Without this, a handoff
  // that pushes F1's tasks to day 20 would NOT propagate through the
  // takt flow (LOC_START(F1)→LOC_START(F2)) because LOC_START(F1) stays
  // at ES=0.  The extra link ensures LOC_START(toLocation) is at least as
  // late as the handoff constraint, so downstream takt flow respects it.

  if (project.programHandoffs?.length) {
    // Build lookup: programId → list of valid train IDs
    const trainsByProgram = new Map<string, TaktTrain[]>();
    for (const tr of project.taktTrains) {
      if (!validTrainIds.includes(tr.id)) continue;
      if (!trainsByProgram.has(tr.programId)) trainsByProgram.set(tr.programId, []);
      trainsByProgram.get(tr.programId)!.push(tr);
    }

    // Rebuild actIdSet after anchors were added
    const fullActIdSet = new Set(allActivities.map(a => a.id));

    // Dedup set: prevent duplicate handoff relationships (same from→to+type+lag)
    const handoffSeen = new Set<string>();

    for (const handoff of project.programHandoffs) {
      const fromTrains = trainsByProgram.get(handoff.fromProgramId) ?? [];
      const toTrains   = trainsByProgram.get(handoff.toProgramId)   ?? [];
      const fromProg = progMap.get(handoff.fromProgramId);
      const toProg   = progMap.get(handoff.toProgramId);

      if (!fromProg || !toProg) {
        buildIssues.push({
          trainId: '',
          severity: 'WARN',
          message: `Handoff "${handoff.id}": from/to program not found.`,
        });
        continue;
      }

      if (!fromProg.locationPathIds.includes(handoff.fromLocationId)) {
        buildIssues.push({
          trainId: '',
          severity: 'WARN',
          message: `Handoff "${handoff.id}": fromLocation "${handoff.fromLocationId}" not in program "${fromProg.name}".`,
        });
        continue;
      }
      if (!toProg.locationPathIds.includes(handoff.toLocationId)) {
        buildIssues.push({
          trainId: '',
          severity: 'WARN',
          message: `Handoff "${handoff.id}": toLocation "${handoff.toLocationId}" not in program "${toProg.name}".`,
        });
        continue;
      }

      const depType: DepType = (['FS','SS','FF','SF'].includes(handoff.relation)
        ? handoff.relation : 'FS') as DepType;

      for (const fromTrain of fromTrains) {
        const fromSeq = seqMap.get(fromTrain.sequenceId);

        // Fallback when sequence has no tasks
        if (!fromSeq || fromSeq.tasks.length === 0) {
          for (const toTrain of toTrains) {
            const toSeq = seqMap.get(toTrain.sequenceId);
            const fallbackFrom = locFinishId(fromTrain.id, handoff.fromLocationId);
            const toCompiled = toSeq ? compileSequence(toSeq) : null;
            const fallbackTo = (!toSeq || toSeq.tasks.length === 0 || !toCompiled?.primaryFirstTaskId)
              ? locStartId(toTrain.id, handoff.toLocationId)
              : taskActivityId(toTrain.id, handoff.toLocationId, toCompiled.primaryFirstTaskId);

            if (fullActIdSet.has(fallbackFrom) && fullActIdSet.has(fallbackTo) && fallbackFrom !== fallbackTo) {
              const dedupKey = `${fallbackFrom}|${fallbackTo}|${depType}|${handoff.lagDays}`;
              if (!handoffSeen.has(dedupKey)) {
                handoffSeen.add(dedupKey);
                allRelationships.push({
                  id: relId(), fromId: fallbackFrom, toId: fallbackTo,
                  type: depType, lagDays: handoff.lagDays, reason: 'HANDOFF',
                });
              }
              // Takt-flow propagation for fallback path
              const fbLocStart = locStartId(toTrain.id, handoff.toLocationId);
              if (fbLocStart !== fallbackTo && fullActIdSet.has(fbLocStart)) {
                const propKey = `${fallbackFrom}|${fbLocStart}|FS|${handoff.lagDays}`;
                if (!handoffSeen.has(propKey)) {
                  handoffSeen.add(propKey);
                  allRelationships.push({
                    id: relId(), fromId: fallbackFrom, toId: fbLocStart,
                    type: 'FS', lagDays: handoff.lagDays, reason: 'HANDOFF',
                  });
                }
              }
            }
            buildIssues.push({
              trainId: fromTrain.id, severity: 'WARN',
              message: `Handoff "${handoff.id}": from-sequence for train "${fromTrain.name}" has no tasks; using milestone fallback.`,
            });
          }
          continue;
        }

        // Compile the from-sequence to get computed first/last task IDs
        const fromCompiled = compileSequence(fromSeq);

        // Select FROM endpoint based on dep type:
        //   FS / FF use from.ef → FROM = last task (sink)
        //   SS / SF use from.es → FROM = first task (source)
        const fromTaskId = (depType === 'SS' || depType === 'SF')
          ? fromCompiled.primaryFirstTaskId
          : fromCompiled.primaryLastTaskId;

        if (!fromTaskId) {
          buildIssues.push({
            trainId: fromTrain.id, severity: 'WARN',
            message: `Handoff "${handoff.id}": could not determine endpoint for from-sequence "${fromSeq.name}".`,
          });
          continue;
        }

        const fromActId = taskActivityId(fromTrain.id, handoff.fromLocationId, fromTaskId);

        for (const toTrain of toTrains) {
          const toSeq = seqMap.get(toTrain.sequenceId);

          if (!toSeq || toSeq.tasks.length === 0) {
            const fallbackTo = locStartId(toTrain.id, handoff.toLocationId);
            if (fullActIdSet.has(fromActId) && fullActIdSet.has(fallbackTo) && fromActId !== fallbackTo) {
              const dedupKey = `${fromActId}|${fallbackTo}|${depType}|${handoff.lagDays}`;
              if (!handoffSeen.has(dedupKey)) {
                handoffSeen.add(dedupKey);
                allRelationships.push({
                  id: relId(), fromId: fromActId, toId: fallbackTo,
                  type: depType, lagDays: handoff.lagDays, reason: 'HANDOFF',
                });
              }
            }
            buildIssues.push({
              trainId: toTrain.id, severity: 'WARN',
              message: `Handoff "${handoff.id}": to-sequence for train "${toTrain.name}" has no tasks; using milestone fallback.`,
            });
            continue;
          }

          // Compile the to-sequence to get computed first/last task IDs
          const toCompiled = compileSequence(toSeq);

          // Select TO endpoint based on dep type:
          //   FS / SS use to.es → TO = first task (source)
          //   FF / SF use to.ef → TO = last task (sink)
          const toTaskId = (depType === 'FF' || depType === 'SF')
            ? toCompiled.primaryLastTaskId
            : toCompiled.primaryFirstTaskId;

          if (!toTaskId) {
            buildIssues.push({
              trainId: toTrain.id, severity: 'WARN',
              message: `Handoff "${handoff.id}": could not determine endpoint for to-sequence "${toSeq.name}".`,
            });
            continue;
          }

          const toActId = taskActivityId(toTrain.id, handoff.toLocationId, toTaskId);

          // Both activities must exist in the merged graph
          if (!fullActIdSet.has(fromActId) || !fullActIdSet.has(toActId)) {
            buildIssues.push({
              trainId: fromTrain.id,
              severity: 'WARN',
              message: `Handoff could not be applied: missing task activities for train "${fromTrain.name}" → "${toTrain.name}" at locations.`,
            });
            continue;
          }

          // Don't create self-referencing edges
          if (fromActId === toActId) continue;

          // Deduplicate: same from→to + type + lag
          const dedupKey = `${fromActId}|${toActId}|${depType}|${handoff.lagDays}`;
          if (handoffSeen.has(dedupKey)) continue;
          handoffSeen.add(dedupKey);

          allRelationships.push({
            id: relId(),
            fromId: fromActId,
            toId: toActId,
            type: depType,
            lagDays: handoff.lagDays,
            reason: 'HANDOFF',
          });

          // ── Takt-flow propagation: also push LOC_START of the target location ──
          // This ensures the takt chain (LOC_START(loc_i) → LOC_START(loc_i+1))
          // picks up the handoff delay.  Without it, LOC_START stays at ES=0
          // even when a handoff pushes tasks at that location much later.
          const toLocStartId = locStartId(toTrain.id, handoff.toLocationId);
          if (toLocStartId !== toActId && fullActIdSet.has(toLocStartId)) {
            const propKey = `${fromActId}|${toLocStartId}|FS|${handoff.lagDays}`;
            if (!handoffSeen.has(propKey)) {
              handoffSeen.add(propKey);
              allRelationships.push({
                id: relId(),
                fromId: fromActId,
                toId: toLocStartId,
                type: 'FS',
                lagDays: handoff.lagDays,
                reason: 'HANDOFF',
              });
            }
          }
        }
      }
    }
  }

  return {
    activities: allActivities,
    relationships: allRelationships,
    buildIssues,
    validTrainIds,
  };
}

// ─── Helper ──────────────────────────────────────────────────────────────────

function readNumberField(obj: unknown, key: string, fallback: number): number {
  const val = (obj as Record<string, unknown>)?.[key];
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

/**
 * Legacy entry point: builds graph + runs CPM (no leveling).
 * Kept for backward compatibility.
 */
export function generateSchedule(project: Project, trainId: string): GeneratedSchedule {
  const { activities, relationships } = buildTrainGraph(project, trainId);

  // Forward pass CPM (no resource leveling)
  const { activitiesUpdated, horizonDays } = computeEarlyTimes(activities, relationships);

  return { trainId, activities: activitiesUpdated, relationships, horizonDays };
}
