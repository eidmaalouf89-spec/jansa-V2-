/**
 * src/core/canonical/demo.ts
 *
 * Demo / smoke-test for the Canonical Schedule model.
 *
 * Builds a sample schedule with:
 *   - A 2-level location hierarchy: Site → Building A, Building B
 *   - 2 sequences per building: SEQ1, SEQ2
 *   - Activities assigned to sequence WBS nodes with trade/train codes
 *   - FS relationships between activities
 *   - Round-trip serialization test
 *
 * Run with: npx tsx src/core/canonical/demo.ts
 */

import { createScheduleBuilder, type LocationNode } from './factory';
import { serializeCanonical, parseCanonical } from './serialize';

// ─── 1. Define location hierarchy ───────────────────────────────────────────

const locationTree: LocationNode[] = [
  {
    id: 'BLDG_A',
    name: 'Building A',
    children: [
      { id: 'FLOOR_A1', name: 'Floor 1', children: [] },
      { id: 'FLOOR_A2', name: 'Floor 2', children: [] },
    ],
  },
  {
    id: 'BLDG_B',
    name: 'Building B',
    children: [],
  },
];

// ─── 2. Define sequences per location ───────────────────────────────────────

const sequencesByLocation = new Map<string, string[]>([
  ['FLOOR_A1', ['SEQ1', 'SEQ2']],
  ['FLOOR_A2', ['SEQ1', 'SEQ2']],
  ['BLDG_B', ['SEQ1']],
]);

// ─── 3. Build the schedule ──────────────────────────────────────────────────

const builder = createScheduleBuilder({
  projectId: 'DEMO_TAKT',
  name: 'Takt Demo Project',
});

// Build WBS from locations + sequences
builder.buildWBSFromLocationsAndSequences(locationTree, sequencesByLocation);

// Add activities to Floor A1 → SEQ1
builder.addActivity({
  activityId: 'A001',
  name: 'Rough-in Plumbing F1',
  locationId: 'FLOOR_A1',
  sequenceId: 'SEQ1',
  durationHours: 40,
  codes: { trade: 'PLUMBING', train: 'TRAIN_A', task: 'ROUGHIN' },
});

builder.addActivity({
  activityId: 'A002',
  name: 'Rough-in Electrical F1',
  locationId: 'FLOOR_A1',
  sequenceId: 'SEQ1',
  durationHours: 32,
  codes: { trade: 'ELECTRICAL', train: 'TRAIN_A', task: 'ROUGHIN' },
});

// Add activities to Floor A1 → SEQ2
builder.addActivity({
  activityId: 'A003',
  name: 'Drywall F1',
  locationId: 'FLOOR_A1',
  sequenceId: 'SEQ2',
  durationHours: 24,
  codes: { trade: 'DRYWALL', train: 'TRAIN_B' },
});

// Add activities to Floor A2 → SEQ1
builder.addActivity({
  activityId: 'A004',
  name: 'Rough-in Plumbing F2',
  locationId: 'FLOOR_A2',
  sequenceId: 'SEQ1',
  durationHours: 40,
  codes: { trade: 'PLUMBING', train: 'TRAIN_A', task: 'ROUGHIN' },
});

// Add activities to Building B → SEQ1
builder.addActivity({
  activityId: 'A005',
  name: 'MEP Rough-in Bldg B',
  locationId: 'BLDG_B',
  sequenceId: 'SEQ1',
  durationHours: 56,
  codes: { trade: 'MEP', train: 'TRAIN_B', taktStep: 'STEP_1' },
});

// ─── 4. Add relationships ───────────────────────────────────────────────────

// A001 → A002 (FS, within same location/sequence)
builder.addRelationship({ predActivityId: 'A001', succActivityId: 'A002', type: 'FS' });

// A002 → A003 (FS, SEQ1 → SEQ2 within Floor A1)
builder.addRelationship({ predActivityId: 'A002', succActivityId: 'A003', type: 'FS' });

// A001 → A004 (FS, Floor A1 → Floor A2 same trade)
builder.addRelationship({ predActivityId: 'A001', succActivityId: 'A004', type: 'FS' });

// A004 → A005 (SS, with 8h lag)
builder.addRelationship({ predActivityId: 'A004', succActivityId: 'A005', type: 'SS', lagHours: 8 });

// ─── 5. Build, serialize, and round-trip test ───────────────────────────────

const schedule = builder.build();

console.log('=== Canonical Schedule Demo ===');
console.log(`Project: ${schedule.project.projectId} — "${schedule.project.name}"`);
console.log(`WBS nodes: ${schedule.wbsNodes.length}`);
console.log(`Activities: ${schedule.activities.length}`);
console.log(`Relationships: ${schedule.relationships.length}`);
console.log(`Code types: ${schedule.activityCodeTypes.length}`);
console.log(`Codes: ${schedule.activityCodes.length}`);
console.log(`Code assignments: ${schedule.activityCodeAssignments.length}`);

// Show WBS hierarchy
console.log('\n--- WBS Hierarchy ---');
for (const w of schedule.wbsNodes) {
  const depth = getWBSDepth(w.objectId, schedule.wbsNodes);
  const prefix = '  '.repeat(depth);
  console.log(`${prefix}[${w.kind}] ${w.wbsId} — "${w.name}" (objectId=${w.objectId})`);
}

// Show activities with their codes
console.log('\n--- Activities ---');
for (const a of schedule.activities) {
  const wbs = schedule.wbsNodes.find(w => w.objectId === a.wbsObjectId);
  const codes = schedule.activityCodeAssignments
    .filter(ca => ca.activityObjectId === a.objectId)
    .map(ca => {
      const code = schedule.activityCodes.find(c => c.objectId === ca.codeObjectId);
      const codeType = code ? schedule.activityCodeTypes.find(ct => ct.objectId === code.codeTypeObjectId) : null;
      return codeType && code ? `${codeType.name}=${code.value}` : '?';
    });
  console.log(`  ${a.activityId}: "${a.name}" → WBS=${wbs?.wbsId ?? '?'} dur=${a.durationHours}h codes=[${codes.join(', ')}]`);
}

// Serialize
console.log('\n--- Serialize ---');
const json1 = serializeCanonical(schedule);
console.log(`Serialized: ${json1.length} chars`);

// Parse back
const { schedule: parsed, validation } = parseCanonical(json1);
console.log(`Validation: ${validation.errors.length} errors, ${validation.warnings.length} warnings`);
if (validation.errors.length > 0) {
  console.error('ERRORS:', validation.errors);
  throw new Error('Validation failed');
}
if (validation.warnings.length > 0) {
  console.warn('Warnings:', validation.warnings);
}

// Round-trip check
const json2 = serializeCanonical(parsed);
if (json1 === json2) {
  console.log(`✅ Round-trip passed (${json1.length} chars identical)`);
} else {
  console.error('❌ Round-trip FAILED — output differs');
  throw new Error('Round-trip mismatch');
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function getWBSDepth(objectId: number, wbsNodes: typeof schedule.wbsNodes): number {
  const node = wbsNodes.find(w => w.objectId === objectId);
  if (!node || node.parentObjectId === null) return 0;
  return 1 + getWBSDepth(node.parentObjectId, wbsNodes);
}
