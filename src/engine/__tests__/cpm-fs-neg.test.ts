/**
 * Minimal test: verify FS(-2) semantics in the CPM forward pass.
 * Expected: successor.es = predecessor.ef + lag = predecessor.ef - 2
 */
import { computeEarlyTimes } from '../cpm';
import type { ActivityInstance, Relationship } from '../types';

function makeAct(id: string, dur: number): ActivityInstance {
  return {
    id, name: id, trainId: 'T1', programId: 'P1', sequenceId: 'S1',
    locationId: 'L1', taskId: id, tradeId: 'TR1',
    durationDays: dur, crewDemand: 1, kind: 'TASK',
  };
}

function makeMilestone(id: string): ActivityInstance {
  return {
    id, name: id, trainId: 'T1', programId: 'P1', sequenceId: 'S1',
    locationId: 'L1', taskId: null, tradeId: null,
    durationDays: 0, crewDemand: 0, kind: 'LOC_START',
  };
}

// Test 1: Pure FS(-2) without bookends
console.log('=== Test 1: Pure FS(-2) without bookends ===');
{
  const acts = [makeAct('A', 5), makeAct('B', 3)];
  const rels: Relationship[] = [
    { id: 'R1', fromId: 'A', toId: 'B', type: 'FS', lagDays: -2, reason: 'SEQ_LINK' },
  ];
  const { activitiesUpdated } = computeEarlyTimes(acts, rels);
  const a = activitiesUpdated.find(x => x.id === 'A')!;
  const b = activitiesUpdated.find(x => x.id === 'B')!;
  console.log(`A: es=${a.es} ef=${a.ef}`);
  console.log(`B: es=${b.es} ef=${b.ef}`);
  console.log(`Expected B.es = A.ef + (-2) = ${a.ef! - 2}`);
  console.log(`Actual B.es = ${b.es}`);
  console.log(`PASS: ${b.es === a.ef! - 2}`);
}

// Test 2: With LOC_START bookends (simulates generate.ts)
console.log('\n=== Test 2: With LOC_START bookend + FS(-2) ===');
{
  const acts = [
    makeMilestone('LOC_START'),
    makeAct('A', 5),
    makeAct('B', 3),
  ];
  const rels: Relationship[] = [
    // Bookend: LOC_START -> A (A has no other predecessor)
    { id: 'R0', fromId: 'LOC_START', toId: 'A', type: 'FS', lagDays: 0, reason: 'LOC_BOOKEND' },
    // User link: A -> B FS(-2)
    { id: 'R1', fromId: 'A', toId: 'B', type: 'FS', lagDays: -2, reason: 'SEQ_LINK' },
    // NOTE: B has a predecessor (A), so generate.ts would NOT add LOC_START -> B bookend
  ];
  const { activitiesUpdated } = computeEarlyTimes(acts, rels);
  const a = activitiesUpdated.find(x => x.id === 'A')!;
  const b = activitiesUpdated.find(x => x.id === 'B')!;
  console.log(`A: es=${a.es} ef=${a.ef}`);
  console.log(`B: es=${b.es} ef=${b.ef}`);
  console.log(`Expected B.es = A.ef + (-2) = ${a.ef! - 2}`);
  console.log(`Actual B.es = ${b.es}`);
  console.log(`PASS: ${b.es === a.ef! - 2}`);
}

// Test 3: With LOC_START bookend on BOTH tasks (this is the bug scenario!)
// If generate.ts adds LOC_START -> B because it ALSO considers B to have no predecessor
// from the SEQ_LINK set... but actually it should, since A->B is a SEQ_LINK.
// Let's simulate the WRONG case where bookend is added to both:
console.log('\n=== Test 3: BUG SCENARIO — LOC_START bookend on BOTH tasks + FS(-2) ===');
{
  const acts = [
    makeMilestone('LOC_START'),
    makeAct('A', 5),
    makeAct('B', 3),
  ];
  const rels: Relationship[] = [
    { id: 'R0a', fromId: 'LOC_START', toId: 'A', type: 'FS', lagDays: 0, reason: 'LOC_BOOKEND' },
    { id: 'R0b', fromId: 'LOC_START', toId: 'B', type: 'FS', lagDays: 0, reason: 'LOC_BOOKEND' }, // WRONGLY added
    { id: 'R1', fromId: 'A', toId: 'B', type: 'FS', lagDays: -2, reason: 'SEQ_LINK' },
  ];
  const { activitiesUpdated } = computeEarlyTimes(acts, rels);
  const a = activitiesUpdated.find(x => x.id === 'A')!;
  const b = activitiesUpdated.find(x => x.id === 'B')!;
  console.log(`A: es=${a.es} ef=${a.ef}`);
  console.log(`B: es=${b.es} ef=${b.ef}`);
  console.log(`B has two constraints: max(LOC_START.ef+0, A.ef-2) = max(0, ${a.ef! - 2}) = ${Math.max(0, a.ef! - 2)}`);
  console.log(`This would still be correct (3) since max(0, 3)=3`);
}

// Test 4: FS(-2) where predecessor starts at day 0 with duration 1
// B.es = A.ef + (-2) = 1 + (-2) = -1 → clamped to 0 (acts like SS)
console.log('\n=== Test 4: SHORT TASK — FS(-2) where pred.ef=1. Expected B.es=-1 but clamped to 0 ===');
{
  const acts = [makeAct('A', 1), makeAct('B', 3)];
  const rels: Relationship[] = [
    { id: 'R1', fromId: 'A', toId: 'B', type: 'FS', lagDays: -2, reason: 'SEQ_LINK' },
  ];
  const { activitiesUpdated } = computeEarlyTimes(acts, rels);
  const a = activitiesUpdated.find(x => x.id === 'A')!;
  const b = activitiesUpdated.find(x => x.id === 'B')!;
  console.log(`A: es=${a.es} ef=${a.ef}`);
  console.log(`B: es=${b.es} ef=${b.ef}`);
  console.log(`Expected B.es = A.ef + (-2) = ${a.ef! - 2} → clamped to 0`);
  console.log(`Actual B.es = ${b.es}`);
  console.log(`NOTE: Clamping is correct here since we can't start before day 0.`);
  console.log(`FS(-2) with a 1-day task effectively means SS(-1) which clamps to SS(0) — LOOKS like SS!`);
  console.log(`THIS IS THE BUG: FS(-2) on short tasks + clamping = appears like SS`);
}

// Test 5: Multiple locations — FS(-2) in second location (takt offset > 0)
console.log('\n=== Test 5: Two locations with takt=5. FS(-2) in loc2 should NOT clamp. ===');
{
  const ms1s = makeMilestone('LOC_START_L1');
  const ms2s = { ...makeMilestone('LOC_START_L2'), locationId: 'L2' };
  const a1 = { ...makeAct('A_L1', 3), locationId: 'L1' };
  const b1 = { ...makeAct('B_L1', 4), locationId: 'L1' };
  const a2 = { ...makeAct('A_L2', 3), locationId: 'L2' };
  const b2 = { ...makeAct('B_L2', 4), locationId: 'L2' };

  const acts = [ms1s, ms2s, a1, b1, a2, b2];
  const rels: Relationship[] = [
    // Takt flow
    { id: 'R_takt', fromId: 'LOC_START_L1', toId: 'LOC_START_L2', type: 'FS', lagDays: 5, reason: 'TAKT_FLOW' },
    // Bookends
    { id: 'R_bk1', fromId: 'LOC_START_L1', toId: 'A_L1', type: 'FS', lagDays: 0, reason: 'LOC_BOOKEND' },
    { id: 'R_bk2', fromId: 'LOC_START_L2', toId: 'A_L2', type: 'FS', lagDays: 0, reason: 'LOC_BOOKEND' },
    // FS(-2) links
    { id: 'R_fs1', fromId: 'A_L1', toId: 'B_L1', type: 'FS', lagDays: -2, reason: 'SEQ_LINK' },
    { id: 'R_fs2', fromId: 'A_L2', toId: 'B_L2', type: 'FS', lagDays: -2, reason: 'SEQ_LINK' },
  ];
  const { activitiesUpdated } = computeEarlyTimes(acts, rels);

  for (const act of activitiesUpdated) {
    console.log(`${act.id}: es=${act.es} ef=${act.ef}`);
  }
  const b_l1 = activitiesUpdated.find(x => x.id === 'B_L1')!;
  const a_l1 = activitiesUpdated.find(x => x.id === 'A_L1')!;
  const b_l2 = activitiesUpdated.find(x => x.id === 'B_L2')!;
  const a_l2 = activitiesUpdated.find(x => x.id === 'A_L2')!;
  console.log(`\nL1: B.es=${b_l1.es}, expected A.ef-2=${a_l1.ef!-2} → max(0, ${a_l1.ef!-2})=${Math.max(0, a_l1.ef!-2)}`);
  console.log(`L2: B.es=${b_l2.es}, expected A.ef-2=${a_l2.ef!-2} → ${a_l2.ef!-2} (no clamp needed)`);
  console.log(`L1 B PASS: ${b_l1.es === Math.max(0, a_l1.ef! - 2)}`);
  console.log(`L2 B PASS: ${b_l2.es === a_l2.ef! - 2}`);
}
