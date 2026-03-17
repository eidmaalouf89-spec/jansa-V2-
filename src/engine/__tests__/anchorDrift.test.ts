/**
 * src/engine/__tests__/anchorDrift.test.ts
 *
 * Regression test: verify that location ordering respects the program path
 * even when cross-train handoffs push a location's tasks later.
 *
 * Scenario (two trains, two programs):
 *   Program-A path: [F1]          – Sequence-A: TaskP (20d)
 *   Program-B path: [F1, F2, F3]  – Sequence-B: TaskX (10d) → TaskY (5d)
 *   Handoff: Program-A @ F1 → Program-B @ F1  (FS, lag=0)
 *   taktTime = 5
 *
 * Without the fix (old behavior):
 *   LOC_START(B,F1) = 0  (handoff only pushes the task, not LOC_START)
 *   LOC_START(B,F2) = 0 + 5 = 5
 *   LOC_START(B,F3) = 5 + 5 = 10
 *   But TaskX(B,F1).es = 20  (pushed by handoff from A)
 *   → F2 tasks start at day 5, F1 tasks start at day 20  ← WRONG ORDER
 *
 * With the fix:
 *   LOC_START(B,F1) = max(0, A_TaskP.ef) = 20  (handoff → LOC_START propagation)
 *   LOC_START(B,F2) = 20 + 5 = 25
 *   LOC_START(B,F3) = 25 + 5 = 30
 *   → Proper staircase: F1 ≤ F2 ≤ F3
 */

import { buildAllTrainsGraph } from '../generate';
import { computeEarlyTimes } from '../cpm';
import type { Project } from '../../core/model';

const locStartId = (trainId: string, locId: string) => `MS_START_${trainId}_${locId}`;

function createHandoffTestProject(): Project {
  const now = new Date().toISOString();

  const trade = { id: 'trade-a', code: 'GEN', name: 'General', maxCrewsGlobal: 10, createdAt: now, updatedAt: now };

  const locF1 = { id: 'loc-f1', name: 'Floor 1', code: 'F1', parentId: null, createdAt: now, updatedAt: now };
  const locF2 = { id: 'loc-f2', name: 'Floor 2', code: 'F2', parentId: null, createdAt: now, updatedAt: now };
  const locF3 = { id: 'loc-f3', name: 'Floor 3', code: 'F3', parentId: null, createdAt: now, updatedAt: now };

  // Sequence A: single long task (20 days) — simulates prior trade at F1
  const seqA = {
    id: 'seq-a', name: 'Prep Work',
    tasks: [
      { id: 'task-p', name: 'TaskP', order: 1, durationDays: 20, crewDemand: 1, tradeId: 'trade-a', createdAt: now, updatedAt: now },
    ],
    links: [],
    createdAt: now, updatedAt: now,
  };

  // Sequence B: two tasks chained (10d + 5d)
  const seqB = {
    id: 'seq-b', name: 'Fit-out',
    tasks: [
      { id: 'task-x', name: 'TaskX', order: 1, durationDays: 10, crewDemand: 1, tradeId: 'trade-a', createdAt: now, updatedAt: now },
      { id: 'task-y', name: 'TaskY', order: 2, durationDays: 5, crewDemand: 1, tradeId: 'trade-a', createdAt: now, updatedAt: now },
    ],
    links: [
      { id: 'link-1', sequenceId: 'seq-b', fromTaskId: 'task-x', toTaskId: 'task-y', type: 'FS' as const, lagDays: 0, createdAt: now, updatedAt: now },
    ],
    createdAt: now, updatedAt: now,
  };

  const progA = { id: 'prog-a', name: 'Program A', locationPathIds: ['loc-f1'], createdAt: now, updatedAt: now };
  const progB = { id: 'prog-b', name: 'Program B', locationPathIds: ['loc-f1', 'loc-f2', 'loc-f3'], createdAt: now, updatedAt: now };

  const trainA = {
    id: 'train-a', name: 'Train A', programId: 'prog-a', sequenceId: 'seq-a',
    taktTimeDays: 5, startOffsetDays: 0, createdAt: now, updatedAt: now,
  };
  const trainB = {
    id: 'train-b', name: 'Train B', programId: 'prog-b', sequenceId: 'seq-b',
    taktTimeDays: 5, startOffsetDays: 0, createdAt: now, updatedAt: now,
  };

  // Handoff: Program-A @ F1 (finish of last task) → Program-B @ F1 (start of first task)
  const handoff = {
    id: 'ho-1',
    fromProgramId: 'prog-a',
    toProgramId: 'prog-b',
    fromLocationId: 'loc-f1',
    toLocationId: 'loc-f1',
    relation: 'FS' as const,
    lagDays: 0,
    createdAt: now,
    updatedAt: now,
  };

  return {
    id: 'test-proj-handoff-anchor',
    name: 'Handoff Anchor Drift Test',
    description: '',
    startDate: '2025-01-01',
    taktTimeDays: 5,
    schemaVersion: 2,
    locations: [locF1, locF2, locF3],
    trades: [trade],
    sequences: [seqA, seqB],
    programs: [progA, progB],
    programHandoffs: [handoff],
    taktTrains: [trainA, trainB],
    createdAt: now,
    updatedAt: now,
  } as unknown as Project;
}

// ── Test runner ──────────────────────────────────────────────────────────────

export function runAnchorDriftCheck(): { pass: boolean; details: string[] } {
  const details: string[] = [];
  let pass = true;

  const project = createHandoffTestProject();
  const graph = buildAllTrainsGraph(project);

  const errors = graph.buildIssues.filter(i => i.severity === 'ERROR');
  if (errors.length > 0) {
    pass = false;
    details.push(`FAIL: Build errors: ${errors.map(e => e.message).join('; ')}`);
    return { pass, details };
  }

  const { activitiesUpdated } = computeEarlyTimes(graph.activities, graph.relationships);
  const actMap = new Map(activitiesUpdated.map(a => [a.id, a]));

  // ── Test 1: Train A's TaskP at F1 should finish at day 20 ──────────────
  details.push('--- Test 1: Train A baseline ---');
  const taskP = actMap.get('A_train-a_loc-f1_task-p');
  if (!taskP) {
    pass = false;
    details.push('FAIL: TaskP not found.');
  } else {
    const ef = (taskP.es ?? 0) + (taskP.durationDays ?? 0);
    if (ef !== 20) {
      pass = false;
      details.push(`FAIL: TaskP.ef should be 20, got ${ef}.`);
    } else {
      details.push(`OK: TaskP(A,F1).ef = ${ef} (expected 20).`);
    }
  }

  // ── Test 2: LOC_START(B,F1) must be >= 20 (pushed by handoff) ──────────
  details.push('--- Test 2: Handoff pushes LOC_START(B,F1) ---');
  const f1Start = actMap.get(locStartId('train-b', 'loc-f1'));
  if (!f1Start) {
    pass = false;
    details.push('FAIL: LOC_START(B,F1) not found.');
  } else {
    if ((f1Start.es ?? -1) < 20) {
      pass = false;
      details.push(`FAIL: LOC_START(B,F1).es should be >= 20 (handoff), got ${f1Start.es}.`);
    } else {
      details.push(`OK: LOC_START(B,F1).es = ${f1Start.es} (expected >= 20).`);
    }
  }

  // ── Test 3: LOC_START(B,F2) must be >= 25 (takt propagation) ──────────
  details.push('--- Test 3: Takt propagation to F2 ---');
  const f2Start = actMap.get(locStartId('train-b', 'loc-f2'));
  if (!f2Start) {
    pass = false;
    details.push('FAIL: LOC_START(B,F2) not found.');
  } else {
    if ((f2Start.es ?? -1) < 25) {
      pass = false;
      details.push(`FAIL: LOC_START(B,F2).es should be >= 25 (20 + takt=5), got ${f2Start.es}.`);
    } else {
      details.push(`OK: LOC_START(B,F2).es = ${f2Start.es} (expected >= 25).`);
    }
  }

  // ── Test 4: LOC_START(B,F3) must be >= 30 (takt propagation) ──────────
  details.push('--- Test 4: Takt propagation to F3 ---');
  const f3Start = actMap.get(locStartId('train-b', 'loc-f3'));
  if (!f3Start) {
    pass = false;
    details.push('FAIL: LOC_START(B,F3) not found.');
  } else {
    if ((f3Start.es ?? -1) < 30) {
      pass = false;
      details.push(`FAIL: LOC_START(B,F3).es should be >= 30 (25 + takt=5), got ${f3Start.es}.`);
    } else {
      details.push(`OK: LOC_START(B,F3).es = ${f3Start.es} (expected >= 30).`);
    }
  }

  // ── Test 5: Staircase order — F1 tasks start <= F2 tasks start <= F3 ──
  details.push('--- Test 5: Staircase order (F1 <= F2 <= F3) ---');
  const taskXf1 = actMap.get('A_train-b_loc-f1_task-x');
  const taskXf2 = actMap.get('A_train-b_loc-f2_task-x');
  const taskXf3 = actMap.get('A_train-b_loc-f3_task-x');
  if (!taskXf1 || !taskXf2 || !taskXf3) {
    pass = false;
    details.push('FAIL: Missing TaskX activities for staircase check.');
  } else {
    const f1es = taskXf1.es ?? -1;
    const f2es = taskXf2.es ?? -1;
    const f3es = taskXf3.es ?? -1;
    if (f1es > f2es || f2es > f3es) {
      pass = false;
      details.push(`FAIL: Staircase violated — TaskX.es: F1=${f1es}, F2=${f2es}, F3=${f3es}.`);
    } else {
      details.push(`OK: Staircase correct — TaskX.es: F1=${f1es}, F2=${f2es}, F3=${f3es}.`);
    }
  }

  // ── Test 6: Handoff propagation link exists ────────────────────────────
  details.push('--- Test 6: Propagation link from handoff to LOC_START ---');
  const propLinks = graph.relationships.filter(
    r => r.reason === 'HANDOFF' && r.toId === locStartId('train-b', 'loc-f1')
  );
  if (propLinks.length === 0) {
    pass = false;
    details.push('FAIL: No HANDOFF link targets LOC_START(B,F1) — propagation missing.');
  } else {
    details.push(`OK: Found ${propLinks.length} HANDOFF link(s) targeting LOC_START(B,F1).`);
  }

  return { pass, details };
}

// Self-run
try {
  const result = runAnchorDriftCheck();
  console.log(`\n=== Anchor Drift (Handoff Propagation) Check: ${result.pass ? 'PASS ✓' : 'FAIL ✗'} ===`);
  for (const line of result.details) console.log(`  ${line}`);
  console.log('');
} catch (e) {
  console.error('Anchor drift test error:', e);
}
