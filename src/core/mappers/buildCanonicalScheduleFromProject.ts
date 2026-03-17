/**
 * src/core/mappers/buildCanonicalScheduleFromProject.ts
 *
 * Maps the app's Project state + computed FullScheduleResult
 * into a deterministic CanonicalSchedule (P6-ready).
 *
 * Mapping:
 *   A) WBS = replica of location hierarchy + SEQUENCE WBS children per location
 *   B) Activities from computed schedule (TASK kind only, skip milestones)
 *      placed under their (locationId, sequenceId) SEQUENCE WBS
 *   C) Relationships — three layers, all derived from computed schedule offsets:
 *        D.1 — Engine passthrough: TASK→TASK links from result.relationships
 *        D.2 — SEQUENCE links: consecutive activities within (location, sequence)
 *              sorted by computed ES; FS with lag = start(B) − finish(A),
 *              or SS if overlap (lag < 0 → lag = start(B) − start(A))
 *        D.3 — FLOW links: same (tradeId, taskId) flowing across consecutive
 *              locations within a train path; SS with lag = start(B) − start(A)
 *   D) Activity codes: TRADE, TRAIN, TASK, LOCATION, SEQUENCE, PROGRAM
 *   E) Durations/lags in integer WORK HOURS (durationDays × hoursPerDay=8)
 *   F) Integrity check: topo-sort comparison against engine's computed order
 *
 * Relationships reproduce the computed simulation outcome regardless of
 * whether takt time, resource leveling, or other placement rules were used.
 */

import type { Project, Program } from '../model';
import type { FullScheduleResult, ActivityInstance, Relationship as EngineRelationship } from '../../engine/types';
import type { CanonicalSchedule, RelationType } from '../canonical/types';
import { createScheduleBuilder, type LocationNode } from '../canonical/factory';
import { sanitizeId, makeId } from '../canonical/ids';

const HOURS_PER_DAY = 8;

/**
 * Round a lag value to the nearest workday multiple (8h).
 * P6 requires all lags to be whole-workday multiples for clean import.
 */
function roundLagToWorkdayMultiple(lagHours: number): number {
  return Math.round(lagHours / HOURS_PER_DAY) * HOURS_PER_DAY;
}

// ─── Public API ──────────────────────────────────────────────────────────────

export function buildCanonicalScheduleFromProject(
  project: Project,
  result: FullScheduleResult,
): CanonicalSchedule {
  // ── A) Create builder ─────────────────────────────────────────────────────
  const builder = createScheduleBuilder({
    projectId: sanitizeId(project.name).slice(0, 20) || 'PROJECT',
    name: project.name,
    startDate: project.startDate,
  });

  // ── Lookup maps from project state ────────────────────────────────────────
  const locMap = new Map(project.locations.map(l => [l.id, l]));
  const tradeMap = new Map(project.trades.map(t => [t.id, t]));
  const trainMap = new Map(project.taktTrains.map(t => [t.id, t]));
  const seqMap = new Map(project.sequences.map(s => [s.id, s]));
  const programMap = new Map(project.programs.map(p => [p.id, p]));

  // ── B) Build WBS: Location hierarchy + Sequence children ──────────────────

  // B.1 Convert flat Location[] → LocationNode tree
  function buildLocationTree(parentId: string | null | undefined): LocationNode[] {
    return project.locations
      .filter(l => (l.parentId ?? null) === (parentId ?? null))
      .sort((a, b) => a.order - b.order)
      .map(l => ({
        id: l.id,
        name: l.name,
        children: buildLocationTree(l.id),
      }));
  }
  const locationTree = buildLocationTree(null);

  // B.2 Determine which sequences exist at each location via trains module
  const sequencesByLocation = new Map<string, Set<string>>();
  for (const train of project.taktTrains) {
    const program = programMap.get(train.programId);
    if (!program) continue;
    for (const locId of program.locationPathIds) {
      if (!sequencesByLocation.has(locId)) {
        sequencesByLocation.set(locId, new Set());
      }
      sequencesByLocation.get(locId)!.add(train.sequenceId);
    }
  }

  // Convert Set → string[]
  const seqByLocArray = new Map<string, string[]>();
  for (const [locId, seqSet] of sequencesByLocation) {
    seqByLocArray.set(locId, [...seqSet]);
  }

  // B.3 Build WBS tree
  const sequenceNames = new Map<string, string>();
  for (const seq of project.sequences) {
    sequenceNames.set(seq.id, seq.name);
  }
  builder.buildWBSFromLocationsAndSequences(locationTree, seqByLocArray, sequenceNames);

  // ── C) Add activities ─────────────────────────────────────────────────────
  const taskActivities = result.activities.filter(a => a.kind === 'TASK');

  // Track engine activityId → canonical activityId
  const engineIdToCanonicalId = new Map<string, string>();
  const usedCanonicalIds = new Set<string>();
  const wbsOrderCounters = new Map<string, number>();

  // Index: (trainId, locationId, sequenceId) → list of engine activities
  const activitiesByTrainLocSeq = new Map<string, ActivityInstance[]>();
  // Index: (locationId, sequenceId) → list of engine activities (for SEQUENCE links)
  const activitiesByLocSeq = new Map<string, ActivityInstance[]>();

  for (const act of taskActivities) {
    if (!act.taskId || !act.tradeId || !act.locationId || !act.sequenceId) continue;

    // ── C.1 Build a stable P6-safe activityId ────────────────────────────
    const trade = tradeMap.get(act.tradeId);
    const tradeCode = trade?.code || sanitizeId(act.tradeId).slice(0, 6);
    const loc = locMap.get(act.locationId);
    const locCode = loc?.code || sanitizeId(loc?.name ?? act.locationId).slice(0, 6);

    const seq = seqMap.get(act.sequenceId);
    const seqTask = seq?.tasks.find(t => t.id === act.taskId);
    const taskSuffix = seqTask
      ? sanitizeId(seqTask.name).slice(0, 4)
      : act.taskId.slice(-4).toUpperCase();

    let candidateId = makeId('A', [locCode, tradeCode, taskSuffix]);

    if (usedCanonicalIds.has(candidateId)) {
      let counter = 2;
      let suffixed = candidateId.slice(0, 17) + `_${counter}`;
      while (usedCanonicalIds.has(suffixed)) {
        counter++;
        suffixed = candidateId.slice(0, 17) + `_${counter}`;
      }
      candidateId = suffixed;
    }
    usedCanonicalIds.add(candidateId);

    // ── C.2 Determine orderIndex within this WBS node ────────────────────
    const wbsKey = `${act.locationId}::${act.sequenceId}`;
    const orderIdx = wbsOrderCounters.get(wbsKey) ?? 0;
    wbsOrderCounters.set(wbsKey, orderIdx + 1);

    // ── C.3 Resolve metadata for codes ───────────────────────────────────
    const train = trainMap.get(act.trainId);
    const trainName = train?.name ?? act.trainId;
    const seqName = seq?.name ?? act.sequenceId;
    const program = train ? programMap.get(train.programId) : undefined;
    const programName = program?.name;
    const taskName = seqTask?.name ?? act.name;
    const locName = loc?.name ?? act.locationId;

    // ── C.4 Add activity via builder ─────────────────────────────────────
    try {
      builder.addActivity({
        activityId: candidateId,
        name: act.name,
        locationId: act.locationId,
        sequenceId: act.sequenceId,
        durationHours: Math.round((act.durationDays ?? 0) * HOURS_PER_DAY),
        orderIndex: orderIdx,
        codes: {
          trade: sanitizeId(tradeCode).slice(0, 20),
          train: sanitizeId(trainName).slice(0, 20),
          task: taskName ? sanitizeId(taskName).slice(0, 20) : undefined,
          location: sanitizeId(locName).slice(0, 20),
          sequence: sanitizeId(seqName).slice(0, 20),
          program: programName ? sanitizeId(programName).slice(0, 20) : undefined,
        },
      });
      engineIdToCanonicalId.set(act.id, candidateId);

      // Index for relationship synthesis
      const tlsKey = `${act.trainId}::${act.locationId}::${act.sequenceId}`;
      if (!activitiesByTrainLocSeq.has(tlsKey)) {
        activitiesByTrainLocSeq.set(tlsKey, []);
      }
      activitiesByTrainLocSeq.get(tlsKey)!.push(act);

      const lsKey = `${act.locationId}::${act.sequenceId}`;
      if (!activitiesByLocSeq.has(lsKey)) {
        activitiesByLocSeq.set(lsKey, []);
      }
      activitiesByLocSeq.get(lsKey)!.push(act);
    } catch {
      console.warn(
        `[CanonicalMapper] Skipped activity "${act.id}" (loc=${act.locationId}, seq=${act.sequenceId}): WBS not found.`,
      );
    }
  }

  // ── D) Add relationships ────────────────────────────────────────────────────
  //
  // Three layers, all derived from computed schedule offsets (ES/EF):
  //   D.1 — Engine passthrough (TASK→TASK from result.relationships)
  //   D.2 — SEQUENCE links (intra location+sequence chain by computed ES)
  //   D.3 — FLOW links (same trade+task across consecutive locations in train)
  //
  // All deduplicated by (predCanonId, succCanonId, type).
  // ────────────────────────────────────────────────────────────────────────────

  const relDedupSet = new Set<string>();
  const droppedByReason: Record<string, { count: number; examples: string[] }> = {};

  function trackDrop(reason: string, rel: EngineRelationship): void {
    if (!droppedByReason[reason]) {
      droppedByReason[reason] = { count: 0, examples: [] };
    }
    droppedByReason[reason].count++;
    if (droppedByReason[reason].examples.length < 3) {
      droppedByReason[reason].examples.push(
        `${rel.fromId} → ${rel.toId} [${rel.type}, ${rel.reason}]`,
      );
    }
  }

  function addRelSafe(
    predCanonId: string,
    succCanonId: string,
    type: RelationType,
    lagHours: number,
  ): boolean {
    if (predCanonId === succCanonId) return false;
    const dedupKey = `${predCanonId}::${succCanonId}::${type}`;
    if (relDedupSet.has(dedupKey)) return false;
    relDedupSet.add(dedupKey);
    try {
      builder.addRelationship({
        predActivityId: predCanonId,
        succActivityId: succCanonId,
        type,
        lagHours,
      });
      return true;
    } catch {
      return false;
    }
  }

  // ── D.1) Engine passthrough ─────────────────────────────────────────────────
  // Keep all TASK→TASK relationships from the engine's computed graph.
  // Links with milestone endpoints are dropped (logged for diagnostics).

  const engineActivityKind = new Map<string, string>();
  for (const act of result.activities) {
    engineActivityKind.set(act.id, act.kind);
  }

  let enginePassthroughCount = 0;

  for (const rel of result.relationships) {
    const predCanonId = engineIdToCanonicalId.get(rel.fromId);
    const succCanonId = engineIdToCanonicalId.get(rel.toId);

    if (!predCanonId && !succCanonId) {
      trackDrop('both_endpoints_not_mapped', rel);
      continue;
    }
    if (!predCanonId) {
      const fromKind = engineActivityKind.get(rel.fromId) ?? 'UNKNOWN';
      trackDrop(`from_not_mapped(${fromKind})`, rel);
      continue;
    }
    if (!succCanonId) {
      const toKind = engineActivityKind.get(rel.toId) ?? 'UNKNOWN';
      trackDrop(`to_not_mapped(${toKind})`, rel);
      continue;
    }

    const relType: RelationType = (['FS', 'SS', 'FF', 'SF'].includes(rel.type)
      ? rel.type : 'FS') as RelationType;
    const lagHours = roundLagToWorkdayMultiple((rel.lagDays ?? 0) * HOURS_PER_DAY);

    if (addRelSafe(predCanonId, succCanonId, relType, lagHours)) {
      enginePassthroughCount++;
    }
  }

  // ── D.2) SEQUENCE relationships ─────────────────────────────────────────────
  // For each (locationId, sequenceId) group:
  //   - Sort activities by computed ES (tie-break by activityId for determinism)
  //   - For each consecutive pair (A, B):
  //     - lagHours = start(B) − finish(A)   in work hours
  //     - if lagHours >= 0 → FS link with that lag
  //     - if lagHours < 0  → SS link with lag = start(B) − start(A)  (overlap)

  let seqLinkCount = 0;

  for (const [, acts] of activitiesByLocSeq) {
    if (acts.length < 2) continue;

    // Sort by computed early start, tie-break by id for determinism
    const sorted = [...acts]
      .filter(a => engineIdToCanonicalId.has(a.id))
      .sort((a, b) => {
        const diff = (a.es ?? 0) - (b.es ?? 0);
        if (diff !== 0) return diff;
        return a.id.localeCompare(b.id);
      });

    for (let i = 0; i < sorted.length - 1; i++) {
      const actA = sorted[i];
      const actB = sorted[i + 1];

      const predCanonId = engineIdToCanonicalId.get(actA.id);
      const succCanonId = engineIdToCanonicalId.get(actB.id);
      if (!predCanonId || !succCanonId) continue;

      const startA = (actA.es ?? 0) * HOURS_PER_DAY;
      const finishA = (actA.ef ?? actA.es ?? 0) * HOURS_PER_DAY;
      const startB = (actB.es ?? 0) * HOURS_PER_DAY;

      const rawFsLag = startB - finishA;

      if (rawFsLag >= 0) {
        // Normal finish-to-start (lag rounded to workday multiple)
        const fsLag = roundLagToWorkdayMultiple(rawFsLag);
        if (addRelSafe(predCanonId, succCanonId, 'FS', fsLag)) {
          seqLinkCount++;
        }
      } else {
        // Overlap: use SS with lag = start(B) − start(A) (rounded)
        const ssLag = roundLagToWorkdayMultiple(Math.max(0, startB - startA));
        if (addRelSafe(predCanonId, succCanonId, 'SS', ssLag)) {
          seqLinkCount++;
        }
      }
    }
  }

  // ── D.3) FLOW / leveling relationships ──────────────────────────────────────
  // For each train, walk the program's location path.
  // Match activities across consecutive locations by strong key: (tradeId, taskId).
  // Link: A (loc[i]) → B (loc[i+1])  SS with lag = start(B) − start(A).
  // This captures the zone-to-zone continuity (AP1→AP2→AP3 etc.) regardless
  // of whether takt, resource leveling, or other placement rules were used.

  let flowLinkCount = 0;

  for (const train of project.taktTrains) {
    const program = programMap.get(train.programId);
    if (!program) continue;
    const locs = program.locationPathIds;
    if (locs.length < 2) continue;

    const seqId = train.sequenceId;

    for (let i = 0; i < locs.length - 1; i++) {
      const fromKey = `${train.id}::${locs[i]}::${seqId}`;
      const toKey = `${train.id}::${locs[i + 1]}::${seqId}`;
      const fromActs = activitiesByTrainLocSeq.get(fromKey);
      const toActs = activitiesByTrainLocSeq.get(toKey);
      if (!fromActs || !toActs) continue;

      // Index toActs by (tradeId, taskId) for O(1) matching
      const toIndex = new Map<string, ActivityInstance>();
      for (const act of toActs) {
        if (!act.tradeId || !act.taskId) continue;
        if (!engineIdToCanonicalId.has(act.id)) continue;
        toIndex.set(`${act.tradeId}::${act.taskId}`, act);
      }

      for (const fromAct of fromActs) {
        if (!fromAct.tradeId || !fromAct.taskId) continue;
        if (!engineIdToCanonicalId.has(fromAct.id)) continue;

        const matchKey = `${fromAct.tradeId}::${fromAct.taskId}`;
        const toAct = toIndex.get(matchKey);
        if (!toAct) continue;

        const predCanonId = engineIdToCanonicalId.get(fromAct.id);
        const succCanonId = engineIdToCanonicalId.get(toAct.id);
        if (!predCanonId || !succCanonId) continue;

        // SS with lag derived from computed starts (rounded to workday multiple)
        const startFrom = (fromAct.es ?? 0) * HOURS_PER_DAY;
        const startTo = (toAct.es ?? 0) * HOURS_PER_DAY;
        const ssLag = roundLagToWorkdayMultiple(Math.max(0, startTo - startFrom));

        if (addRelSafe(predCanonId, succCanonId, 'SS', ssLag)) {
          flowLinkCount++;
        }
      }
    }
  }

  // ── D.report ────────────────────────────────────────────────────────────────
  const totalEngine = result.relationships.length;
  const totalDropped = totalEngine - enginePassthroughCount;
  const totalExported = relDedupSet.size;
  console.log(
    `[CanonicalMapper] Relationships: ${totalExported} total exported ` +
    `(engine=${enginePassthroughCount}, seq=${seqLinkCount}, flow=${flowLinkCount}), ` +
    `${totalDropped} engine links dropped (of ${totalEngine}), ` +
    `${engineIdToCanonicalId.size} activities`,
  );
  if (totalDropped > 0) {
    for (const [reason, info] of Object.entries(droppedByReason)) {
      console.log(
        `  dropped[${reason}]: ${info.count} — e.g. ${info.examples.join('; ')}`,
      );
    }
  }

  // ── E) Integrity check ─────────────────────────────────────────────────────
  const integrityReport = runIntegrityCheck(
    activitiesByLocSeq,
    activitiesByTrainLocSeq,
    engineIdToCanonicalId,
    relDedupSet,
    result,
    project,
    programMap,
  );
  if (integrityReport.length > 0) {
    console.warn(`[CanonicalMapper] Integrity issues (${integrityReport.length}):`);
    for (const issue of integrityReport.slice(0, 15)) {
      console.warn(`  ${issue}`);
    }
    if (integrityReport.length > 15) {
      console.warn(`  ... and ${integrityReport.length - 15} more`);
    }
  } else {
    console.log('[CanonicalMapper] Integrity check: OK — exported order matches computed schedule');
  }

  // ── F) Build and return ────────────────────────────────────────────────────
  return builder.build();
}

// ═══════════════════════════════════════════════════════════════════════════════
// Integrity check — topo-sort the exported graph and compare with engine order
// ═══════════════════════════════════════════════════════════════════════════════

function runIntegrityCheck(
  activitiesByLocSeq: Map<string, ActivityInstance[]>,
  activitiesByTrainLocSeq: Map<string, ActivityInstance[]>,
  engineIdToCanonicalId: Map<string, string>,
  relDedupSet: Set<string>,
  _result: FullScheduleResult,
  project: Project,
  programMap: Map<string, Program>,
): string[] {
  const issues: string[] = [];

  // Build adjacency from the dedup set
  const succs = new Map<string, Set<string>>();
  const inDegree = new Map<string, number>();

  const allCanonIds = new Set<string>();
  for (const cid of engineIdToCanonicalId.values()) {
    allCanonIds.add(cid);
    if (!inDegree.has(cid)) inDegree.set(cid, 0);
  }

  for (const dedupKey of relDedupSet) {
    const parts = dedupKey.split('::');
    const pred = parts[0];
    const succ = parts[1];
    if (!allCanonIds.has(pred) || !allCanonIds.has(succ)) continue;

    if (!succs.has(pred)) succs.set(pred, new Set());
    succs.get(pred)!.add(succ);
    inDegree.set(succ, (inDegree.get(succ) ?? 0) + 1);
  }

  // Kahn's algorithm — topological sort
  const queue: string[] = [];
  for (const [id, deg] of inDegree) {
    if (deg === 0) queue.push(id);
  }

  const topoOrder: string[] = [];
  const topoRank = new Map<string, number>();

  while (queue.length > 0) {
    const node = queue.shift()!;
    topoRank.set(node, topoOrder.length);
    topoOrder.push(node);

    for (const next of succs.get(node) ?? []) {
      const newDeg = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, newDeg);
      if (newDeg === 0) queue.push(next);
    }
  }

  if (topoOrder.length < allCanonIds.size) {
    const unreached = [...allCanonIds].filter(id => !topoRank.has(id));
    issues.push(
      `CYCLE DETECTED: ${unreached.length} activities not reachable in topo sort` +
      ` (e.g. ${unreached.slice(0, 3).join(', ')})`,
    );
    return issues;
  }

  // ── Intra-group check: within each (location, sequence), verify ES order ──
  for (const [groupKey, acts] of activitiesByLocSeq) {
    if (acts.length < 2) continue;

    const sortedByES = [...acts]
      .filter(a => engineIdToCanonicalId.has(a.id))
      .sort((a, b) => (a.es ?? 0) - (b.es ?? 0));

    for (let i = 0; i < sortedByES.length - 1; i++) {
      const actA = sortedByES[i];
      const actB = sortedByES[i + 1];
      if ((actA.es ?? 0) === (actB.es ?? 0)) continue;

      const canonA = engineIdToCanonicalId.get(actA.id)!;
      const canonB = engineIdToCanonicalId.get(actB.id)!;
      const rankA = topoRank.get(canonA);
      const rankB = topoRank.get(canonB);

      if (rankA !== undefined && rankB !== undefined && rankA >= rankB) {
        issues.push(
          `SEQ_DRIFT [${groupKey}]: "${actA.name}" (es=${actA.es}) should precede ` +
          `"${actB.name}" (es=${actB.es}) but topo rank ${rankA} >= ${rankB}`,
        );
      }
    }
  }

  // ── Cross-location check: within each train, verify location ordering ─────
  // For each train, activities in loc[i] should all have topo rank < activities
  // in loc[i+1] (when their computed ES values enforce that ordering).
  for (const train of project.taktTrains) {
    const program = programMap.get(train.programId);
    if (!program) continue;
    const locs = program.locationPathIds;
    if (locs.length < 2) continue;

    const seqId = train.sequenceId;

    for (let i = 0; i < locs.length - 1; i++) {
      const fromKey = `${train.id}::${locs[i]}::${seqId}`;
      const toKey = `${train.id}::${locs[i + 1]}::${seqId}`;
      const fromActs = activitiesByTrainLocSeq.get(fromKey);
      const toActs = activitiesByTrainLocSeq.get(toKey);
      if (!fromActs || !toActs) continue;

      // Find max ES in fromLoc and min ES in toLoc
      const maxESFrom = Math.max(...fromActs
        .filter(a => engineIdToCanonicalId.has(a.id))
        .map(a => a.es ?? 0));
      const minESTo = Math.min(...toActs
        .filter(a => engineIdToCanonicalId.has(a.id))
        .map(a => a.es ?? 0));

      // Only flag if the engine computed strict ordering (fromLoc finishes before toLoc)
      if (maxESFrom >= minESTo) continue; // locations overlap — no strict ordering expected

      // Check topo ranks: max rank in fromLoc should be < min rank in toLoc
      const fromRanks = fromActs
        .filter(a => engineIdToCanonicalId.has(a.id))
        .map(a => topoRank.get(engineIdToCanonicalId.get(a.id)!) ?? -1)
        .filter(r => r >= 0);
      const toRanks = toActs
        .filter(a => engineIdToCanonicalId.has(a.id))
        .map(a => topoRank.get(engineIdToCanonicalId.get(a.id)!) ?? -1)
        .filter(r => r >= 0);

      if (fromRanks.length === 0 || toRanks.length === 0) continue;

      const maxFromRank = Math.max(...fromRanks);
      const minToRank = Math.min(...toRanks);

      if (maxFromRank >= minToRank) {
        issues.push(
          `FLOW_DRIFT [${train.name ?? train.id}] ${locs[i]} → ${locs[i + 1]}: ` +
          `max topo rank in loc[i]=${maxFromRank} >= min topo rank in loc[i+1]=${minToRank}`,
        );
      }
    }
  }

  return issues;
}
