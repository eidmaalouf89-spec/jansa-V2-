/**
 * Test harness for:
 *  1. FS(-2) semantics correctness
 *  2. SSGS resource leveling
 *  3. Crew capacity verification
 *
 * Creates a minimal in-memory project and demonstrates:
 *  - Without leveling (pure CPM): overlap occurs, capacity exceeded
 *  - With leveling (SSGS): successor shifted to respect capacity
 *  - FS(-2) semantics honored (successor ES = pred.EF - 2)
 */

import type { ActivityInstance, Relationship } from '../types';
import { computeEarlyTimes } from '../cpm';
import {
  computeResourceFeasibleSchedule,
  checkResourceOverloads,
  type TradeCapacity,
} from '../leveling';

// ─── Helpers ────────────────────────────────────────────────────────────────────

function act(id: string, dur: number, tradeId: string, crews: number): ActivityInstance {
  return {
    id, name: id, trainId: 'T1', programId: 'P1', sequenceId: 'S1',
    locationId: 'L1', taskId: id, tradeId,
    durationDays: dur, crewDemand: crews, kind: 'TASK',
  };
}

function milestone(id: string): ActivityInstance {
  return {
    id, name: id, trainId: 'T1', programId: 'P1', sequenceId: 'S1',
    locationId: 'L1', taskId: null, tradeId: null,
    durationDays: 0, crewDemand: 0, kind: 'LOC_START',
  };
}

function rel(id: string, from: string, to: string, type: 'FS'|'SS'|'FF'|'SF', lag: number): Relationship {
  return { id, fromId: from, toId: to, type, lagDays: lag, reason: 'SEQ_LINK' };
}

let passed = 0;
let failed = 0;

function assert(condition: boolean, msg: string) {
  if (condition) {
    console.log(`  PASS: ${msg}`);
    passed++;
  } else {
    console.error(`  FAIL: ${msg}`);
    failed++;
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// TEST 1: FS(-2) semantics — pure CPM
// ═══════════════════════════════════════════════════════════════════════════════

console.log('\n═══ TEST 1: FS(-2) semantics — pure CPM ═══');
{
  //  A: 5 days, trade=ELEC, 2 crews
  //  B: 3 days, trade=ELEC, 2 crews
  //  Link: A → B  FS(-2)
  //  Expected: B.es = A.ef + (-2) = 5 - 2 = 3
  //  Overlap: A runs [0,5), B runs [3,6) → days 3,4 both active

  const activities = [
    milestone('LOC_START'),
    act('A', 5, 'ELEC', 2),
    act('B', 3, 'ELEC', 2),
  ];
  const rels = [
    rel('R0', 'LOC_START', 'A', 'FS', 0),
    rel('R1', 'A', 'B', 'FS', -2),
  ];

  const { activitiesUpdated } = computeEarlyTimes(activities, rels);
  const a = activitiesUpdated.find(x => x.id === 'A')!;
  const b = activitiesUpdated.find(x => x.id === 'B')!;

  console.log(`  A: es=${a.es} ef=${a.ef}`);
  console.log(`  B: es=${b.es} ef=${b.ef}`);

  assert(a.es === 0 && a.ef === 5, 'A scheduled at [0,5)');
  assert(b.es === 3, `B.es = A.ef + (-2) = 3 (actual: ${b.es})`);
  assert(b.ef === 6, `B.ef = 3 + 3 = 6 (actual: ${b.ef})`);

  // Check overlap exists (days 3,4)
  const overlapDays = [];
  for (let d = 0; d < 10; d++) {
    const aActive = d >= a.es! && d < a.ef!;
    const bActive = d >= b.es! && d < b.ef!;
    if (aActive && bActive) overlapDays.push(d);
  }
  assert(overlapDays.length === 2, `Overlap on ${overlapDays.length} days: [${overlapDays}]`);
  assert(overlapDays[0] === 3 && overlapDays[1] === 4, `Overlap on days 3,4`);
}

// ═══════════════════════════════════════════════════════════════════════════════
// TEST 2: Without leveling — capacity exceeded
// ═══════════════════════════════════════════════════════════════════════════════

console.log('\n═══ TEST 2: CPM (no leveling) — capacity exceeded ═══');
{
  const activities = [
    milestone('LOC_START'),
    act('A', 5, 'ELEC', 2),  // 2 crews
    act('B', 3, 'ELEC', 2),  // 2 crews
  ];
  const rels = [
    rel('R0', 'LOC_START', 'A', 'FS', 0),
    rel('R1', 'A', 'B', 'FS', -2),  // B starts at day 3
  ];
  const caps: TradeCapacity[] = [{ tradeId: 'ELEC', maxCrews: 3 }]; // max 3

  // Pure CPM first
  const { activitiesUpdated } = computeEarlyTimes(activities, rels);

  // Check overloads on CPM result
  const overloads = checkResourceOverloads(activitiesUpdated, caps);
  console.log(`  CPM overloads: ${overloads.length}`);
  for (const ol of overloads) {
    console.log(`    Day ${ol.day}: ${ol.used} crews used (max ${ol.capacity})`);
  }

  assert(overloads.length > 0, 'CPM produces overloads (2+2=4 > max 3 on days 3,4)');
  assert(overloads.some(o => o.day === 3 && o.used === 4), 'Day 3: 4 crews used');
  assert(overloads.some(o => o.day === 4 && o.used === 4), 'Day 4: 4 crews used');
}

// ═══════════════════════════════════════════════════════════════════════════════
// TEST 3: With SSGS leveling — capacity respected
// ═══════════════════════════════════════════════════════════════════════════════

console.log('\n═══ TEST 3: SSGS leveling — capacity respected ═══');
{
  const activities = [
    milestone('LOC_START'),
    act('A', 5, 'ELEC', 2),  // 2 crews
    act('B', 3, 'ELEC', 2),  // 2 crews
  ];
  const rels = [
    rel('R0', 'LOC_START', 'A', 'FS', 0),
    rel('R1', 'A', 'B', 'FS', -2),
  ];
  const caps: TradeCapacity[] = [{ tradeId: 'ELEC', maxCrews: 3 }];

  const result = computeResourceFeasibleSchedule(activities, rels, caps);
  const a = result.activities.find(x => x.id === 'A')!;
  const b = result.activities.find(x => x.id === 'B')!;

  console.log(`  A: es=${a.es} ef=${a.ef}`);
  console.log(`  B: es=${b.es} ef=${b.ef}`);

  // B can't start at day 3 (would be 4 crews on days 3,4).
  // It must wait until A finishes (day 5) to have only 2 crews.
  assert(a.es === 0 && a.ef === 5, 'A still at [0,5)');
  assert(b.es! >= 5, `B shifted to day ${b.es} (>= 5 due to capacity)`);

  // Verify no overloads
  const overloads = checkResourceOverloads(result.activities, caps);
  assert(overloads.length === 0, `No overloads after leveling (found ${overloads.length})`);
}

// ═══════════════════════════════════════════════════════════════════════════════
// TEST 4: FS(-2) honored when capacity allows overlap
// ═══════════════════════════════════════════════════════════════════════════════

console.log('\n═══ TEST 4: FS(-2) with enough capacity — overlap allowed ═══');
{
  const activities = [
    milestone('LOC_START'),
    act('A', 5, 'ELEC', 1),  // 1 crew
    act('B', 3, 'ELEC', 1),  // 1 crew
  ];
  const rels = [
    rel('R0', 'LOC_START', 'A', 'FS', 0),
    rel('R1', 'A', 'B', 'FS', -2),
  ];
  const caps: TradeCapacity[] = [{ tradeId: 'ELEC', maxCrews: 3 }]; // plenty of room

  const result = computeResourceFeasibleSchedule(activities, rels, caps);
  const a = result.activities.find(x => x.id === 'A')!;
  const b = result.activities.find(x => x.id === 'B')!;

  console.log(`  A: es=${a.es} ef=${a.ef}`);
  console.log(`  B: es=${b.es} ef=${b.ef}`);

  assert(b.es === 3, `B.es = 3 (FS(-2) honored, capacity allows overlap)`);
  assert(b.ef === 6, `B.ef = 6`);

  const overloads = checkResourceOverloads(result.activities, caps);
  assert(overloads.length === 0, 'No overloads');
}

// ═══════════════════════════════════════════════════════════════════════════════
// TEST 5: All four dependency types
// ═══════════════════════════════════════════════════════════════════════════════

console.log('\n═══ TEST 5: All four dependency types ═══');
{
  // FS(0): B.es = A.ef = 5
  const actsFS = [act('A', 5, 'X', 1), act('B', 3, 'X', 1)];
  const relsFS = [rel('R1', 'A', 'B', 'FS', 0)];
  const rFS = computeResourceFeasibleSchedule(actsFS, relsFS, []);
  const bFS = rFS.activities.find(x => x.id === 'B')!;
  assert(bFS.es === 5, `FS(0): B.es = 5 (actual: ${bFS.es})`);

  // SS(2): B.es = A.es + 2 = 2
  const actsSS = [act('A', 5, 'X', 1), act('B', 3, 'X', 1)];
  const relsSS = [rel('R1', 'A', 'B', 'SS', 2)];
  const rSS = computeResourceFeasibleSchedule(actsSS, relsSS, []);
  const bSS = rSS.activities.find(x => x.id === 'B')!;
  assert(bSS.es === 2, `SS(2): B.es = 2 (actual: ${bSS.es})`);

  // FF(0): B.ef = A.ef → B.es = A.ef - B.dur = 5 - 3 = 2
  const actsFF = [act('A', 5, 'X', 1), act('B', 3, 'X', 1)];
  const relsFF = [rel('R1', 'A', 'B', 'FF', 0)];
  const rFF = computeResourceFeasibleSchedule(actsFF, relsFF, []);
  const bFF = rFF.activities.find(x => x.id === 'B')!;
  assert(bFF.es === 2, `FF(0): B.es = 2 (actual: ${bFF.es})`);

  // SF(0): B.ef >= A.es + 0 → B.es = A.es - B.dur = 0 - 3 = -3 → clamped to 0
  const actsSF = [act('A', 5, 'X', 1), act('B', 3, 'X', 1)];
  const relsSF = [rel('R1', 'A', 'B', 'SF', 0)];
  const rSF = computeResourceFeasibleSchedule(actsSF, relsSF, []);
  const bSF = rSF.activities.find(x => x.id === 'B')!;
  assert(bSF.es === 0, `SF(0): B.es = 0 (clamped from -3) (actual: ${bSF.es})`);
}

// ═══════════════════════════════════════════════════════════════════════════════
// TEST 6: Multiple independent tasks competing for same trade capacity
// ═══════════════════════════════════════════════════════════════════════════════

console.log('\n═══ TEST 6: Three parallel tasks, maxCrews=2 ═══');
{
  const activities = [
    milestone('LOC_START'),
    act('A', 3, 'PLUMB', 1),
    act('B', 3, 'PLUMB', 1),
    act('C', 3, 'PLUMB', 1),
  ];
  const rels = [
    rel('R0a', 'LOC_START', 'A', 'FS', 0),
    rel('R0b', 'LOC_START', 'B', 'FS', 0),
    rel('R0c', 'LOC_START', 'C', 'FS', 0),
  ];
  const caps: TradeCapacity[] = [{ tradeId: 'PLUMB', maxCrews: 2 }];

  const result = computeResourceFeasibleSchedule(activities, rels, caps);
  const a = result.activities.find(x => x.id === 'A')!;
  const b = result.activities.find(x => x.id === 'B')!;
  const c = result.activities.find(x => x.id === 'C')!;

  console.log(`  A: es=${a.es} ef=${a.ef}`);
  console.log(`  B: es=${b.es} ef=${b.ef}`);
  console.log(`  C: es=${c.es} ef=${c.ef}`);

  // Two can run at once (each needs 1 crew, max=2). Third must wait.
  const earlyStarts = [a.es!, b.es!, c.es!].sort((x, y) => x - y);
  assert(earlyStarts[0] === 0, 'First two start at day 0');
  assert(earlyStarts[1] === 0, 'Second starts at day 0');
  assert(earlyStarts[2] >= 3, `Third shifted to day ${earlyStarts[2]} (>= 3)`);

  const overloads = checkResourceOverloads(result.activities, caps);
  assert(overloads.length === 0, 'No overloads after leveling');
}

// ═══════════════════════════════════════════════════════════════════════════════
// SUMMARY
// ═══════════════════════════════════════════════════════════════════════════════

console.log(`\n${'═'.repeat(60)}`);
console.log(`RESULTS: ${passed} passed, ${failed} failed, ${passed + failed} total`);
if (failed > 0) {
  console.error('SOME TESTS FAILED!');
} else {
  console.log('ALL TESTS PASSED!');
}
