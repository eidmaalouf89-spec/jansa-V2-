/**
 * src/engine/__tests__/handoff.test.ts
 *
 * Lightweight runtime self-check for program handoff correctness.
 *
 * Scenario:
 *   Program A ("1st Fix") tasks: 1P(order=1, 10d), CVC(order=2, 5d), CFO(order=3, 5d), 2P(order=4, 5d)
 *   Program B ("2nd Fix") tasks: Drying(order=1, 10d), Tiling(order=2, 5d)
 *   Same location F1
 *   Handoff A(F1) → B(F1) FS lag=0
 *
 * Expected:
 *   B.firstTask.es >= A.lastTask.ef    (Drying starts after 2P finishes)
 *   Specifically with FS(0): Drying.es === 2P.ef
 */

import { buildAllTrainsGraph, taskActivityId } from '../generate';
import { computeEarlyTimes } from '../cpm';
import type { Project } from '../../core/model';

function createTestProject(): Project {
  const now = new Date().toISOString();

  // Trades
  const tradeA = { id: 'trade-plumb', code: 'PLB', name: 'Plumbing', maxCrewsGlobal: 10, createdAt: now, updatedAt: now };
  const tradeB = { id: 'trade-tile', code: 'TIL', name: 'Tiling', maxCrewsGlobal: 10, createdAt: now, updatedAt: now };

  // Location
  const locF1 = { id: 'loc-f1', name: 'Floor 1', code: 'F1', parentId: null, createdAt: now, updatedAt: now };

  // Sequence A: 1st Fix — 4 tasks
  const seqA = {
    id: 'seq-a',
    name: '1st Fix Sequence',
    tasks: [
      { id: 'task-1p', name: '1P', order: 1, durationDays: 10, crewDemand: 1, tradeId: 'trade-plumb', createdAt: now, updatedAt: now },
      { id: 'task-cvc', name: 'CVC', order: 2, durationDays: 5, crewDemand: 1, tradeId: 'trade-plumb', createdAt: now, updatedAt: now },
      { id: 'task-cfo', name: 'CFO', order: 3, durationDays: 5, crewDemand: 1, tradeId: 'trade-plumb', createdAt: now, updatedAt: now },
      { id: 'task-2p', name: '2P', order: 4, durationDays: 5, crewDemand: 1, tradeId: 'trade-plumb', createdAt: now, updatedAt: now },
    ],
    links: [
      { id: 'link-1', sequenceId: 'seq-a', fromTaskId: 'task-1p', toTaskId: 'task-cvc', type: 'FS' as const, lagDays: 0, createdAt: now, updatedAt: now },
      { id: 'link-2', sequenceId: 'seq-a', fromTaskId: 'task-cvc', toTaskId: 'task-cfo', type: 'FS' as const, lagDays: 0, createdAt: now, updatedAt: now },
      { id: 'link-3', sequenceId: 'seq-a', fromTaskId: 'task-cfo', toTaskId: 'task-2p', type: 'FS' as const, lagDays: 0, createdAt: now, updatedAt: now },
    ],
    createdAt: now,
    updatedAt: now,
  };

  // Sequence B: 2nd Fix — 2 tasks
  const seqB = {
    id: 'seq-b',
    name: '2nd Fix Sequence',
    tasks: [
      { id: 'task-dry', name: 'Drying', order: 1, durationDays: 10, crewDemand: 1, tradeId: 'trade-tile', createdAt: now, updatedAt: now },
      { id: 'task-tile', name: 'Tiling', order: 2, durationDays: 5, crewDemand: 1, tradeId: 'trade-tile', createdAt: now, updatedAt: now },
    ],
    links: [
      { id: 'link-b1', sequenceId: 'seq-b', fromTaskId: 'task-dry', toTaskId: 'task-tile', type: 'FS' as const, lagDays: 0, createdAt: now, updatedAt: now },
    ],
    createdAt: now,
    updatedAt: now,
  };

  // Programs
  const progA = { id: 'prog-a', name: '1st Fix', locationPathIds: ['loc-f1'], createdAt: now, updatedAt: now };
  const progB = { id: 'prog-b', name: '2nd Fix', locationPathIds: ['loc-f1'], createdAt: now, updatedAt: now };

  // Trains
  const trainA = {
    id: 'train-a', name: 'Train A', programId: 'prog-a', sequenceId: 'seq-a',
    taktTimeDays: 5, createdAt: now, updatedAt: now,
  };
  const trainB = {
    id: 'train-b', name: 'Train B', programId: 'prog-b', sequenceId: 'seq-b',
    taktTimeDays: 5, createdAt: now, updatedAt: now,
  };

  // Handoff: A(F1) → B(F1) FS lag=0
  const handoff = {
    id: 'hof-1',
    fromProgramId: 'prog-a',
    fromLocationId: 'loc-f1',
    toProgramId: 'prog-b',
    toLocationId: 'loc-f1',
    relation: 'FS' as const,
    lagDays: 0,
    createdAt: now,
    updatedAt: now,
  };

  return {
    id: 'test-proj',
    name: 'Handoff Test',
    description: '',
    startDate: '2025-01-01',
    taktTimeDays: 5,
    schemaVersion: 2,
    locations: [locF1],
    trades: [tradeA, tradeB],
    sequences: [seqA, seqB],
    programs: [progA, progB],
    programHandoffs: [handoff],
    taktTrains: [trainA, trainB],
    createdAt: now,
    updatedAt: now,
  } as unknown as Project;
}

// ── Test runner ──────────────────────────────────────────────────────────────

export function runHandoffSelfCheck(): { pass: boolean; details: string[] } {
  const details: string[] = [];
  let pass = true;

  const project = createTestProject();
  const graph = buildAllTrainsGraph(project);

  // ── Check 1: No build errors ────────────────────────────────────────────
  const errors = graph.buildIssues.filter(i => i.severity === 'ERROR');
  if (errors.length > 0) {
    pass = false;
    details.push(`FAIL: Build errors: ${errors.map(e => e.message).join('; ')}`);
    return { pass, details };
  }
  details.push(`OK: No build errors (${graph.buildIssues.length} issues total).`);

  // ── Check 2: Handoff relationship exists with correct endpoints ─────────
  const handoffRels = graph.relationships.filter(r => r.reason === 'HANDOFF');
  if (handoffRels.length === 0) {
    pass = false;
    details.push('FAIL: No HANDOFF relationships found.');
    return { pass, details };
  }

  // Expected endpoints (using taskId, not task.order):
  //   FROM = last task of seq-a at loc-f1 = A_train-a_loc-f1_task-2p (compiled last: "2P")
  //   TO   = first task of seq-b at loc-f1 = A_train-b_loc-f1_task-dry (compiled first: "Drying")
  const expectedFrom = taskActivityId('train-a', 'loc-f1', 'task-2p');
  const expectedTo   = taskActivityId('train-b', 'loc-f1', 'task-dry');

  const correctHandoff = handoffRels.find(r => r.fromId === expectedFrom && r.toId === expectedTo);
  if (!correctHandoff) {
    pass = false;
    details.push(`FAIL: Expected HANDOFF from "${expectedFrom}" to "${expectedTo}", got: ${handoffRels.map(r => `${r.fromId}→${r.toId}`).join(', ')}`);
    return { pass, details };
  }
  details.push(`OK: HANDOFF links "${expectedFrom}" → "${expectedTo}" (FS, lag=0).`);

  // ── Check 3: CPM forward pass gives correct dates ──────────────────────
  const { activitiesUpdated } = computeEarlyTimes(graph.activities, graph.relationships);
  const actMap = new Map(activitiesUpdated.map(a => [a.id, a]));

  const lastA  = actMap.get(expectedFrom);
  const firstB = actMap.get(expectedTo);

  if (!lastA || !firstB) {
    pass = false;
    details.push('FAIL: Could not find endpoint activities in CPM result.');
    return { pass, details };
  }

  // Program A chain: 1P(10d) + CVC(5d) + CFO(5d) + 2P(5d) = total 25d
  // Expected: 2P.es=20, 2P.ef=25
  // Expected: Drying.es >= 25 (with FS lag=0, exactly 25)

  if ((lastA.ef ?? 0) !== 25) {
    pass = false;
    details.push(`FAIL: Last task of Program A (2P) should finish at day 25, got ef=${lastA.ef}.`);
  } else {
    details.push(`OK: 2P.ef = ${lastA.ef} (expected 25).`);
  }

  if ((firstB.es ?? 0) < (lastA.ef ?? 0)) {
    pass = false;
    details.push(`FAIL: First task of Program B (Drying) starts at es=${firstB.es} which is before 2P.ef=${lastA.ef}.`);
  } else {
    details.push(`OK: Drying.es = ${firstB.es} >= 2P.ef = ${lastA.ef}. Handoff constraint satisfied.`);
  }

  if ((firstB.es ?? 0) !== 25) {
    pass = false;
    details.push(`FAIL: Drying.es should be exactly 25 (FS lag=0), got ${firstB.es}.`);
  } else {
    details.push(`OK: Drying.es = 25 (exact, no slack).`);
  }

  // ── Check 4: No duplicate HANDOFF relationships ─────────────────────────
  const dedupKeys = new Set<string>();
  let dupes = 0;
  for (const r of handoffRels) {
    const key = `${r.fromId}|${r.toId}|${r.type}|${r.lagDays}`;
    if (dedupKeys.has(key)) dupes++;
    dedupKeys.add(key);
  }
  if (dupes > 0) {
    pass = false;
    details.push(`FAIL: ${dupes} duplicate HANDOFF relationship(s) found.`);
  } else {
    details.push(`OK: No duplicate HANDOFF relationships.`);
  }

  return { pass, details };
}

// If run directly (e.g. via ts-node / vitest), execute and print:
if (typeof globalThis !== 'undefined') {
  try {
    const result = runHandoffSelfCheck();
    console.log(`\n=== Handoff Self-Check: ${result.pass ? 'PASS ✓' : 'FAIL ✗'} ===`);
    for (const line of result.details) console.log(`  ${line}`);
    console.log('');
  } catch (e) {
    // Silently ignore if dependencies aren't available (e.g. in browser bundle)
  }
}
