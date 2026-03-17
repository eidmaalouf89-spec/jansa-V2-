// src/services/actionService.ts
// Parse AI action suggestions from responses and apply them to the project model

import type { Project } from '../core/model';
import {
  createLocation,
  createTrade,
  createSequence,
  createSequenceTask,
  createSequenceLink,
  createProgram,
  createProgramHandoff,
  createTaktTrain,
  touch,
} from '../core/model';

// ─── Action Types ───────────────────────────────────────────────────────────

export interface ActionAddLocations {
  type: 'addLocations';
  items: Array<{ name: string; code?: string; description?: string; parentName?: string }>;
}

export interface ActionAddTrades {
  type: 'addTrades';
  items: Array<{ code: string; name: string; maxCrewsGlobal: number }>;
}

export interface ActionAddSequence {
  type: 'addSequence';
  name: string;
  description?: string;
  tasks: Array<{ name: string; tradeCode: string; durationDays: number; crewDemand: number }>;
  links?: Array<{ from: string; to: string; type: 'FS' | 'SS' | 'FF' | 'SF'; lagDays: number }>;
}

export interface ActionAddProgram {
  type: 'addProgram';
  name: string;
  locationNames: string[];
  taktTimeDays?: number;
}

export interface ActionAddTrain {
  type: 'addTrain';
  name: string;
  sequenceName: string;
  programName: string;
  taktTimeDays: number;
}

export interface ActionModifyProject {
  type: 'modifyProject';
  name?: string;
  description?: string;
  startDate?: string;
  taktTimeDays?: number;
}

export interface ActionUpdateLocations {
  type: 'updateLocations';
  items: Array<{
    name: string;        // Current name (supports hierarchical: "Floor 1 > Package 1")
    newName?: string;    // New name
    newCode?: string;    // New code
  }>;
}

export interface ActionRemoveLocations {
  type: 'removeLocations';
  names: string[];
}

export interface ActionRemoveTrades {
  type: 'removeTrades';
  codes: string[];
}

export interface ActionRemoveSequence {
  type: 'removeSequence';
  name: string;
}

export interface ActionRemoveProgram {
  type: 'removeProgram';
  name: string;
}

export interface ActionRemoveTrain {
  type: 'removeTrain';
  name: string;
}

export interface ActionUpdateSequence {
  type: 'updateSequence';
  name: string;           // Name of the existing sequence to update
  newName?: string;       // Optional rename
  description?: string;
  tasks: Array<{ name: string; tradeCode: string; durationDays: number; crewDemand: number }>;
  links?: Array<{ from: string; to: string; type: 'FS' | 'SS' | 'FF' | 'SF'; lagDays: number }>;
}

export interface ActionUpdateProgram {
  type: 'updateProgram';
  name: string;           // Name of existing program
  newName?: string;
  locationNames: string[];
  taktTimeDays?: number;
}

export interface ActionUpdateTrades {
  type: 'updateTrades';
  items: Array<{ code: string; name?: string; maxCrewsGlobal?: number }>;
}

export interface ActionUpdateTrain {
  type: 'updateTrain';
  name: string;           // Name of existing train
  newName?: string;
  sequenceName?: string;
  programName?: string;
  taktTimeDays?: number;
}

export interface ActionAddHandoff {
  type: 'addHandoff';
  fromProgramName: string;
  fromLocationName: string;   // Supports hierarchical: "Floor 1 > Package 1"
  toProgramName: string;
  toLocationName: string;     // Supports hierarchical: "Floor 1 > Package 1"
  relation: 'FS' | 'SS' | 'FF' | 'SF';
  lagDays: number;
}

export interface ActionRemoveHandoff {
  type: 'removeHandoff';
  fromProgramName: string;
  toProgramName: string;
  fromLocationName?: string;  // Optional — if omitted, removes ALL handoffs between these programs
  toLocationName?: string;
}

export type ProjectAction =
  | ActionAddLocations
  | ActionAddTrades
  | ActionAddSequence
  | ActionAddProgram
  | ActionAddTrain
  | ActionAddHandoff
  | ActionModifyProject
  | ActionRemoveLocations
  | ActionRemoveTrades
  | ActionRemoveSequence
  | ActionRemoveProgram
  | ActionRemoveTrain
  | ActionRemoveHandoff
  | ActionUpdateLocations
  | ActionUpdateSequence
  | ActionUpdateProgram
  | ActionUpdateTrades
  | ActionUpdateTrain;

// ─── Parse Actions from AI Response ─────────────────────────────────────────

/**
 * Extract action blocks from an AI response.
 * Recognizes multiple fencing styles GPT might use:
 *   ```action { ... } ```
 *   ```json { ... } ```
 *   ```{ ... }```
 * Only extracts blocks that contain a valid JSON object with a "type" field
 * matching one of our known action types.
 */
const KNOWN_ACTION_TYPES = new Set([
  'addLocations', 'addTrades', 'addSequence', 'addProgram', 'addTrain', 'addHandoff', 'modifyProject',
  'removeLocations', 'removeTrades', 'removeSequence', 'removeProgram', 'removeTrain', 'removeHandoff',
  'updateLocations', 'updateSequence', 'updateProgram', 'updateTrades', 'updateTrain',
]);

export function parseActions(text: string): ProjectAction[] {
  const actions: ProjectAction[] = [];

  // Match any fenced code block (```action, ```json, or just ```)
  const regex = /```(?:action|json)?\s*\n?([\s\S]*?)```/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    try {
      const raw = match[1].trim();
      if (!raw.startsWith('{') && !raw.startsWith('[')) continue;

      const parsed = JSON.parse(raw);

      // Handle single action object
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const action = normalizeAction(parsed);
        if (action) actions.push(action);
      }

      // Handle array of actions
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          const action = normalizeAction(item);
          if (action) actions.push(action);
        }
      }
    } catch {
      console.warn('Failed to parse action block:', match[1]);
    }
  }

  return actions;
}

/**
 * Normalize a parsed JSON object into a valid ProjectAction.
 * Handles GPT inventing action types by mapping them to known ones.
 */
function normalizeAction(obj: Record<string, unknown>): ProjectAction | null {
  if (!obj || typeof obj !== 'object') return null;

  let type = obj.type as string | undefined;

  // GPT sometimes uses different type names — map them
  if (type === 'createProject' || type === 'create_project') {
    // GPT invented "createProject" — convert to modifyProject + addLocations
    // We handle this as a special composite action
    return normalizeCreateProject(obj);
  }
  if (type === 'addLocation' || type === 'add_locations') type = 'addLocations';
  if (type === 'addTrade' || type === 'add_trades') type = 'addTrades';
  if (type === 'add_sequence') type = 'addSequence';
  if (type === 'add_program') type = 'addProgram';
  if (type === 'add_train') type = 'addTrain';
  if (type === 'modify_project' || type === 'updateProject') type = 'modifyProject';
  if (type === 'removeLocation' || type === 'remove_locations' || type === 'deleteLocations' || type === 'deleteLocation' || type === 'delete_locations') type = 'removeLocations';
  if (type === 'removeTrade' || type === 'remove_trades' || type === 'deleteTrades' || type === 'deleteTrade' || type === 'delete_trades') type = 'removeTrades';
  if (type === 'remove_sequence' || type === 'deleteSequence' || type === 'delete_sequence') type = 'removeSequence';
  if (type === 'remove_program' || type === 'deleteProgram' || type === 'delete_program') type = 'removeProgram';
  if (type === 'remove_train' || type === 'deleteTrain' || type === 'delete_train') type = 'removeTrain';
  if (type === 'update_locations' || type === 'editLocations' || type === 'edit_locations' || type === 'modifyLocations' || type === 'modify_locations' || type === 'renameLocations' || type === 'rename_locations' || type === 'renameLocation' || type === 'updateLocation') type = 'updateLocations';
  if (type === 'update_sequence' || type === 'editSequence' || type === 'edit_sequence' || type === 'modifySequence' || type === 'modify_sequence' || type === 'replaceSequence' || type === 'replace_sequence') type = 'updateSequence';
  if (type === 'update_program' || type === 'editProgram' || type === 'edit_program' || type === 'modifyProgram' || type === 'modify_program') type = 'updateProgram';
  if (type === 'update_trades' || type === 'editTrades' || type === 'edit_trades' || type === 'modifyTrades' || type === 'modify_trades' || type === 'updateTrade' || type === 'editTrade' || type === 'modifyTrade') type = 'updateTrades';
  if (type === 'update_train' || type === 'editTrain' || type === 'edit_train' || type === 'modifyTrain' || type === 'modify_train') type = 'updateTrain';
  if (type === 'add_handoff' || type === 'addProgramHandoff' || type === 'add_program_handoff' || type === 'createHandoff' || type === 'create_handoff') type = 'addHandoff';
  if (type === 'remove_handoff' || type === 'removeProgramHandoff' || type === 'remove_program_handoff' || type === 'deleteHandoff' || type === 'delete_handoff') type = 'removeHandoff';

  if (!type || !KNOWN_ACTION_TYPES.has(type)) return null;

  return { ...obj, type } as unknown as ProjectAction;
}

/**
 * Handle GPT's invented "createProject" by converting to addLocations.
 * GPT often bundles locations inside a createProject action.
 */
function normalizeCreateProject(obj: Record<string, unknown>): ProjectAction | null {
  const locations = obj.locations as Array<Record<string, unknown>> | undefined;
  if (locations && Array.isArray(locations) && locations.length > 0) {
    // Convert to addLocations, mapping parentId references from codes to names
    const items = locations.map(loc => ({
      name: (loc.name as string) || '',
      code: (loc.code as string) || '',
      description: (loc.description as string) || '',
      parentName: (loc.parentId as string) || (loc.parentName as string) || '',
    }));
    return { type: 'addLocations', items } as ActionAddLocations;
  }
  // If no locations, treat as modifyProject
  const mp: ActionModifyProject = { type: 'modifyProject' };
  if (typeof obj.name === 'string') mp.name = obj.name;
  if (typeof obj.startDate === 'string') mp.startDate = obj.startDate;
  if (typeof obj.taktTimeDays === 'number') mp.taktTimeDays = obj.taktTimeDays;
  if (typeof obj.description === 'string') mp.description = obj.description;
  return mp;
}

/**
 * Strip action blocks from text to get the display message.
 */
export function stripActionBlocks(text: string): string {
  return text.replace(/```(?:action|json)?\s*\n?[\s\S]*?```/g, '').trim();
}

// ─── Describe Action (for confirmation UI) ──────────────────────────────────

export function describeAction(action: ProjectAction): string {
  switch (action.type) {
    case 'addLocations': {
      const names = action.items.map(i => i.name).join(', ');
      return `Add ${action.items.length} location(s): ${names}`;
    }
    case 'addTrades': {
      const names = action.items.map(i => `${i.name} (${i.code})`).join(', ');
      return `Add ${action.items.length} trade(s): ${names}`;
    }
    case 'addSequence': {
      return `Add sequence "${action.name}" with ${action.tasks.length} task(s)`;
    }
    case 'addProgram': {
      return `Add program "${action.name}": ${action.locationNames.join(' → ')}`;
    }
    case 'addTrain': {
      return `Add takt train "${action.name}" (${action.sequenceName} + ${action.programName}, takt: ${action.taktTimeDays}d)`;
    }
    case 'modifyProject': {
      const changes: string[] = [];
      if (action.name) changes.push(`name → "${action.name}"`);
      if (action.startDate) changes.push(`start → ${action.startDate}`);
      if (action.taktTimeDays !== undefined) changes.push(`takt → ${action.taktTimeDays}d`);
      if (action.description) changes.push(`description updated`);
      return `Update project: ${changes.join(', ')}`;
    }
    case 'removeLocations':
      return `Remove ${action.names.length} location(s): ${action.names.join(', ')}`;
    case 'removeTrades':
      return `Remove ${action.codes.length} trade(s): ${action.codes.join(', ')}`;
    case 'removeSequence':
      return `Remove sequence "${action.name}"`;
    case 'removeProgram':
      return `Remove program "${action.name}"`;
    case 'removeTrain':
      return `Remove train "${action.name}"`;
    case 'updateLocations': {
      const names = action.items.map(i => {
        const changes: string[] = [];
        if (i.newName) changes.push(`→ "${i.newName}"`);
        if (i.newCode) changes.push(`code → "${i.newCode}"`);
        return `"${i.name}" ${changes.join(', ')}`;
      });
      return `Rename ${action.items.length} location(s): ${names.slice(0, 5).join(', ')}${action.items.length > 5 ? '...' : ''}`;
    }
    case 'updateTrades': {
      const names = action.items.map(i => {
        const changes: string[] = [];
        if (i.name) changes.push(`name → "${i.name}"`);
        if (i.maxCrewsGlobal !== undefined) changes.push(`maxCrews → ${i.maxCrewsGlobal}`);
        return `${i.code} (${changes.join(', ')})`;
      });
      return `Update ${action.items.length} trade(s): ${names.join(', ')}`;
    }
    case 'updateSequence': {
      const changes: string[] = [];
      if (action.newName) changes.push(`rename → "${action.newName}"`);
      changes.push(`${action.tasks.length} task(s)`);
      return `Update sequence "${action.name}": ${changes.join(', ')}`;
    }
    case 'updateProgram': {
      const changes: string[] = [];
      if (action.newName) changes.push(`rename → "${action.newName}"`);
      changes.push(`${action.locationNames.length} location(s)`);
      return `Update program "${action.name}": ${changes.join(', ')}`;
    }
    case 'updateTrain': {
      const changes: string[] = [];
      if (action.newName) changes.push(`rename → "${action.newName}"`);
      if (action.taktTimeDays !== undefined) changes.push(`takt → ${action.taktTimeDays}d`);
      if (action.sequenceName) changes.push(`seq → ${action.sequenceName}`);
      if (action.programName) changes.push(`prog → ${action.programName}`);
      return `Update train "${action.name}": ${changes.join(', ')}`;
    }
    case 'addHandoff': {
      const lagStr = action.lagDays !== 0 ? ` lag ${action.lagDays > 0 ? '+' : ''}${action.lagDays}d` : '';
      return `Add handoff: "${action.fromProgramName}" → "${action.toProgramName}" (${action.relation}${lagStr})`;
    }
    case 'removeHandoff':
      return `Remove handoff: "${action.fromProgramName}" → "${action.toProgramName}"`;
    default:
      return 'Unknown action';
  }
}

// ─── Apply Action to Project ────────────────────────────────────────────────

export function applyAction(project: Project, action: ProjectAction): { project: Project; error?: string } {
  try {
    switch (action.type) {
      case 'addLocations':
        return { project: applyAddLocations(project, action) };
      case 'addTrades':
        return { project: applyAddTrades(project, action) };
      case 'addSequence':
        return { project: applyAddSequence(project, action) };
      case 'addProgram':
        return { project: applyAddProgram(project, action) };
      case 'addTrain':
        return { project: applyAddTrain(project, action) };
      case 'modifyProject':
        return { project: applyModifyProject(project, action) };
      case 'removeLocations':
        return { project: applyRemoveLocations(project, action) };
      case 'removeTrades':
        return { project: applyRemoveTrades(project, action) };
      case 'removeSequence':
        return { project: applyRemoveSequence(project, action) };
      case 'removeProgram':
        return { project: applyRemoveProgram(project, action) };
      case 'removeTrain':
        return { project: applyRemoveTrain(project, action) };
      case 'updateLocations':
        return { project: applyUpdateLocations(project, action) };
      case 'updateTrades':
        return { project: applyUpdateTrades(project, action) };
      case 'updateSequence':
        return { project: applyUpdateSequence(project, action) };
      case 'updateProgram':
        return { project: applyUpdateProgram(project, action) };
      case 'updateTrain':
        return { project: applyUpdateTrain(project, action) };
      case 'addHandoff':
        return { project: applyAddHandoff(project, action) };
      case 'removeHandoff':
        return { project: applyRemoveHandoff(project, action) };
      default:
        return { project, error: 'Unknown action type' };
    }
  } catch (err) {
    return { project, error: (err as Error).message };
  }
}

// ─── Individual Apply Functions ─────────────────────────────────────────────

function applyAddLocations(project: Project, action: ActionAddLocations): Project {
  // We process locations in order, accumulating new ones so later items
  // can reference parents added in the same batch.
  const allLocations = [...project.locations];

  for (let i = 0; i < action.items.length; i++) {
    const item = action.items[i];
    let parentId: string | null = null;

    if (item.parentName) {
      // Match parent by name OR code (GPT often uses codes as parentId)
      const parentRef = item.parentName.toLowerCase();
      const parent = allLocations.find(
        l => l.name.toLowerCase() === parentRef
          || (l.code && l.code.toLowerCase() === parentRef)
      );
      if (parent) parentId = parent.id;
    }

    // Skip if a location with the same name already exists under the same parent
    const nameLower = item.name.toLowerCase();
    const codeLower = (item.code || '').toLowerCase();
    const existing = allLocations.find(l => {
      const sameParent = parentId ? l.parentId === parentId : !l.parentId;
      const sameName = l.name.toLowerCase() === nameLower
        || (codeLower && l.code && l.code.toLowerCase() === codeLower);
      return sameParent && sameName;
    });
    if (existing) {
      // Already exists — skip but it's still available for child references
      continue;
    }

    const siblings = allLocations.filter(l =>
      parentId ? l.parentId === parentId : !l.parentId
    );

    const newLoc = createLocation({
      name: item.name,
      code: item.code || '',
      description: item.description || '',
      parentId,
      order: siblings.length,
    });

    allLocations.push(newLoc);
  }

  return touch({
    ...project,
    locations: allLocations,
  });
}

function applyAddTrades(project: Project, action: ActionAddTrades): Project {
  const allTrades = [...project.trades];

  for (const item of action.items) {
    // Skip if trade with same code already exists
    const exists = allTrades.find(
      t => t.code.toLowerCase() === item.code.toLowerCase()
    );
    if (exists) continue;

    allTrades.push(createTrade({
      code: item.code,
      name: item.name,
      maxCrewsGlobal: item.maxCrewsGlobal,
    }));
  }

  return touch({
    ...project,
    trades: allTrades,
  });
}

function applyAddSequence(project: Project, action: ActionAddSequence): Project {
  // Auto-create any missing trades referenced by tasks
  const allTrades = [...project.trades];
  for (const t of action.tasks) {
    const exists = allTrades.find(
      tr => tr.code.toLowerCase() === t.tradeCode.toLowerCase()
        || tr.name.toLowerCase() === t.tradeCode.toLowerCase()
    );
    if (!exists) {
      // Auto-create the trade with reasonable defaults
      const newTrade = createTrade({
        code: t.tradeCode.toUpperCase().replace(/\s+/g, '_').slice(0, 8),
        name: t.tradeCode,
        maxCrewsGlobal: 2,
      });
      allTrades.push(newTrade);
    }
  }

  const seqId = crypto.randomUUID();
  const tasks = action.tasks.map((t, i) => {
    const trade = allTrades.find(
      tr => tr.code.toLowerCase() === t.tradeCode.toLowerCase()
        || tr.name.toLowerCase() === t.tradeCode.toLowerCase()
    );
    return createSequenceTask(seqId, {
      name: t.name,
      tradeId: trade?.id || '',
      durationDays: t.durationDays,
      crewDemand: t.crewDemand,
      order: i,
    });
  });

  const links = (action.links || []).map(l => {
    const fromTask = tasks.find(t => t.name.toLowerCase() === l.from.toLowerCase());
    const toTask = tasks.find(t => t.name.toLowerCase() === l.to.toLowerCase());
    if (!fromTask || !toTask) {
      throw new Error(`Link references unknown task: "${l.from}" → "${l.to}"`);
    }
    return createSequenceLink(seqId, {
      fromTaskId: fromTask.id,
      toTaskId: toTask.id,
      type: l.type,
      lagDays: l.lagDays,
    });
  });

  const seq = createSequence({
    id: seqId,
    name: action.name,
    description: action.description || '',
    tasks,
    links,
  });

  return touch({
    ...project,
    trades: allTrades,
    sequences: [...project.sequences, seq],
  });
}

/**
 * Resolve a location name that may be hierarchical.
 * Supports: "Package 1" (simple), "Floor 1 > Package 1" (hierarchical with >),
 * "Floor 1/Package 1" (hierarchical with /), "Floor 1 - Package 1" (with dash separator).
 * For simple names with duplicates, throws an error suggesting hierarchical reference.
 */
function resolveLocationByName(project: Project, name: string): { id: string; resolvedName: string } {
  const trimmed = name.trim();

  // Check for hierarchical separators: >, /, or " - " (with spaces around dash)
  const separators = [' > ', '>', ' / ', '/', ' - '];
  let parts: string[] | null = null;
  for (const sep of separators) {
    if (trimmed.includes(sep)) {
      parts = trimmed.split(sep).map(p => p.trim()).filter(Boolean);
      break;
    }
  }

  if (parts && parts.length >= 2) {
    // Hierarchical reference — walk the tree
    let currentParentId: string | null = null;
    let resolvedLoc: typeof project.locations[0] | undefined;

    for (const part of parts) {
      const partLower = part.toLowerCase();
      resolvedLoc = project.locations.find(l => {
        const nameMatch = l.name.toLowerCase() === partLower
          || (l.code && l.code.toLowerCase() === partLower);
        const parentMatch = currentParentId ? l.parentId === currentParentId : !currentParentId || !l.parentId;
        return nameMatch && parentMatch;
      });

      if (!resolvedLoc) {
        // Try without parent constraint as fallback (first part might be at any level)
        if (currentParentId === null) {
          resolvedLoc = project.locations.find(l =>
            l.name.toLowerCase() === partLower
            || (l.code && l.code.toLowerCase() === partLower)
          );
        }
        if (!resolvedLoc) {
          throw new Error(`Location "${part}" not found (in path "${name}"). Check the hierarchy.`);
        }
      }
      currentParentId = resolvedLoc.id;
    }

    if (!resolvedLoc) {
      throw new Error(`Could not resolve location path "${name}".`);
    }
    return { id: resolvedLoc.id, resolvedName: resolvedLoc.name };
  }

  // Simple name — find by name or code
  const nameLower = trimmed.toLowerCase();
  const matches = project.locations.filter(
    l => l.name.toLowerCase() === nameLower
      || (l.code && l.code.toLowerCase() === nameLower)
  );

  if (matches.length === 0) {
    throw new Error(`Location "${name}" not found. Add the location first.`);
  }

  if (matches.length === 1) {
    return { id: matches[0].id, resolvedName: matches[0].name };
  }

  // Multiple matches — try to give a helpful error
  const parentNames = matches.map(m => {
    const parent = project.locations.find(l => l.id === m.parentId);
    return parent ? `"${parent.name} > ${m.name}"` : `"${m.name}"`;
  });
  throw new Error(
    `Multiple locations named "${name}" found (${matches.length}x). Use hierarchical reference to disambiguate: ${parentNames.slice(0, 3).join(', ')}${matches.length > 3 ? '...' : ''}`
  );
}

function applyAddProgram(project: Project, action: ActionAddProgram): Project {
  const locationPathIds: string[] = [];
  for (const name of action.locationNames) {
    const resolved = resolveLocationByName(project, name);
    locationPathIds.push(resolved.id);
  }

  const prog = createProgram({
    name: action.name,
    locationPathIds,
    taktTimeDays: action.taktTimeDays || 0,
  });

  return touch({
    ...project,
    programs: [...project.programs, prog],
  });
}

function applyAddTrain(project: Project, action: ActionAddTrain): Project {
  const seq = project.sequences.find(
    s => s.name.toLowerCase() === action.sequenceName.toLowerCase()
  );
  if (!seq) {
    throw new Error(`Sequence "${action.sequenceName}" not found.`);
  }

  const prog = project.programs.find(
    p => p.name.toLowerCase() === action.programName.toLowerCase()
  );
  if (!prog) {
    throw new Error(`Program "${action.programName}" not found.`);
  }

  const train = createTaktTrain({
    name: action.name,
    sequenceId: seq.id,
    programId: prog.id,
    taktTimeDays: action.taktTimeDays,
  });

  return touch({
    ...project,
    taktTrains: [...project.taktTrains, train],
  });
}

function applyModifyProject(project: Project, action: ActionModifyProject): Project {
  return touch({
    ...project,
    ...(action.name !== undefined && { name: action.name }),
    ...(action.description !== undefined && { description: action.description }),
    ...(action.startDate !== undefined && { startDate: action.startDate }),
    ...(action.taktTimeDays !== undefined && { taktTimeDays: action.taktTimeDays }),
  });
}

function applyRemoveLocations(project: Project, action: ActionRemoveLocations): Project {
  const idsToRemove = new Set<string>();

  for (const name of action.names) {
    // Try hierarchical resolution first (supports "Floor 1 > Package 1")
    try {
      const resolved = resolveLocationByName(project, name);
      idsToRemove.add(resolved.id);
      continue;
    } catch {
      // Fall through to simple matching
    }

    // Simple name/code matching as fallback
    const nameLower = name.toLowerCase();
    for (const loc of project.locations) {
      if (loc.name.toLowerCase() === nameLower || (loc.code && loc.code.toLowerCase() === nameLower)) {
        idsToRemove.add(loc.id);
      }
    }
  }
  // Also remove any children of removed locations (cascade)
  let changed = true;
  while (changed) {
    changed = false;
    for (const loc of project.locations) {
      if (loc.parentId && idsToRemove.has(loc.parentId) && !idsToRemove.has(loc.id)) {
        idsToRemove.add(loc.id);
        changed = true;
      }
    }
  }
  // Remove from locations and also clean programs that reference them
  const filteredLocations = project.locations.filter(l => !idsToRemove.has(l.id));
  const filteredPrograms = project.programs.map(p => ({
    ...p,
    locationPathIds: p.locationPathIds.filter(lid => !idsToRemove.has(lid)),
  }));
  return touch({ ...project, locations: filteredLocations, programs: filteredPrograms });
}

function applyRemoveTrades(project: Project, action: ActionRemoveTrades): Project {
  const codesToRemove = new Set(action.codes.map(c => c.toLowerCase()));
  const idsToRemove = new Set<string>();
  for (const t of project.trades) {
    if (codesToRemove.has(t.code.toLowerCase()) || codesToRemove.has(t.name.toLowerCase())) {
      idsToRemove.add(t.id);
    }
  }
  return touch({
    ...project,
    trades: project.trades.filter(t => !idsToRemove.has(t.id)),
  });
}

function applyRemoveSequence(project: Project, action: ActionRemoveSequence): Project {
  const nameLower = action.name.toLowerCase();
  const seq = project.sequences.find(s => s.name.toLowerCase() === nameLower);
  if (!seq) throw new Error(`Sequence "${action.name}" not found.`);
  // Also remove trains that reference this sequence
  return touch({
    ...project,
    sequences: project.sequences.filter(s => s.id !== seq.id),
    taktTrains: project.taktTrains.filter(t => t.sequenceId !== seq.id),
  });
}

function applyRemoveProgram(project: Project, action: ActionRemoveProgram): Project {
  const nameLower = action.name.toLowerCase();
  const prog = project.programs.find(p => p.name.toLowerCase() === nameLower);
  if (!prog) throw new Error(`Program "${action.name}" not found.`);
  // Also remove trains that reference this program
  return touch({
    ...project,
    programs: project.programs.filter(p => p.id !== prog.id),
    taktTrains: project.taktTrains.filter(t => t.programId !== prog.id),
  });
}

function applyRemoveTrain(project: Project, action: ActionRemoveTrain): Project {
  const nameLower = action.name.toLowerCase();
  const train = project.taktTrains.find(t => t.name.toLowerCase() === nameLower);
  if (!train) throw new Error(`Train "${action.name}" not found.`);
  return touch({
    ...project,
    taktTrains: project.taktTrains.filter(t => t.id !== train.id),
  });
}

function applyUpdateLocations(project: Project, action: ActionUpdateLocations): Project {
  const allLocations = [...project.locations];
  let changed = false;

  for (const item of action.items) {
    // Resolve the location (supports hierarchical names like "Floor 1 > Package 1")
    const resolved = resolveLocationByName(
      { ...project, locations: allLocations } as Project,
      item.name
    );

    const idx = allLocations.findIndex(l => l.id === resolved.id);
    if (idx === -1) {
      throw new Error(`Location "${item.name}" not found.`);
    }

    const existing = allLocations[idx];
    allLocations[idx] = {
      ...existing,
      ...(item.newName !== undefined && { name: item.newName }),
      ...(item.newCode !== undefined && { code: item.newCode }),
      updatedAt: new Date().toISOString(),
    };
    changed = true;
  }

  if (!changed) return project;
  return touch({ ...project, locations: allLocations });
}

function applyUpdateTrades(project: Project, action: ActionUpdateTrades): Project {
  const allTrades = [...project.trades];
  let changed = false;

  for (const item of action.items) {
    const idx = allTrades.findIndex(
      t => t.code.toLowerCase() === item.code.toLowerCase()
        || t.name.toLowerCase() === item.code.toLowerCase()
    );
    if (idx === -1) {
      throw new Error(`Trade "${item.code}" not found. Use addTrades to create new trades.`);
    }

    const existing = allTrades[idx];
    allTrades[idx] = {
      ...existing,
      ...(item.name !== undefined && { name: item.name }),
      ...(item.maxCrewsGlobal !== undefined && { maxCrewsGlobal: item.maxCrewsGlobal }),
      updatedAt: new Date().toISOString(),
    };
    changed = true;
  }

  if (!changed) return project;
  return touch({ ...project, trades: allTrades });
}

function applyUpdateSequence(project: Project, action: ActionUpdateSequence): Project {
  const nameLower = action.name.toLowerCase();
  const existingIdx = project.sequences.findIndex(s => s.name.toLowerCase() === nameLower);
  if (existingIdx === -1) throw new Error(`Sequence "${action.name}" not found.`);

  const existing = project.sequences[existingIdx];

  // Auto-create any missing trades
  const allTrades = [...project.trades];
  for (const t of action.tasks) {
    const exists = allTrades.find(
      tr => tr.code.toLowerCase() === t.tradeCode.toLowerCase()
        || tr.name.toLowerCase() === t.tradeCode.toLowerCase()
    );
    if (!exists) {
      const newTrade = createTrade({
        code: t.tradeCode.toUpperCase().replace(/\s+/g, '_').slice(0, 8),
        name: t.tradeCode,
        maxCrewsGlobal: 2,
      });
      allTrades.push(newTrade);
    }
  }

  // Rebuild tasks with the existing sequence ID
  const seqId = existing.id;
  const tasks = action.tasks.map((t, i) => {
    const trade = allTrades.find(
      tr => tr.code.toLowerCase() === t.tradeCode.toLowerCase()
        || tr.name.toLowerCase() === t.tradeCode.toLowerCase()
    );
    return createSequenceTask(seqId, {
      name: t.name,
      tradeId: trade?.id || '',
      durationDays: t.durationDays,
      crewDemand: t.crewDemand,
      order: i,
    });
  });

  // Rebuild links
  const links = (action.links || []).map(l => {
    const fromTask = tasks.find(t => t.name.toLowerCase() === l.from.toLowerCase());
    const toTask = tasks.find(t => t.name.toLowerCase() === l.to.toLowerCase());
    if (!fromTask || !toTask) {
      throw new Error(`Link references unknown task: "${l.from}" → "${l.to}"`);
    }
    return createSequenceLink(seqId, {
      fromTaskId: fromTask.id,
      toTaskId: toTask.id,
      type: l.type,
      lagDays: l.lagDays,
    });
  });

  // Replace the sequence in-place
  const updatedSeq = {
    ...existing,
    name: action.newName || existing.name,
    description: action.description !== undefined ? action.description : existing.description,
    tasks,
    links,
    updatedAt: new Date().toISOString(),
  };

  const sequences = [...project.sequences];
  sequences[existingIdx] = updatedSeq;

  return touch({ ...project, trades: allTrades, sequences });
}

function applyUpdateProgram(project: Project, action: ActionUpdateProgram): Project {
  const nameLower = action.name.toLowerCase();
  const existingIdx = project.programs.findIndex(p => p.name.toLowerCase() === nameLower);
  if (existingIdx === -1) throw new Error(`Program "${action.name}" not found.`);

  const existing = project.programs[existingIdx];

  const locationPathIds: string[] = [];
  for (const name of action.locationNames) {
    const resolved = resolveLocationByName(project, name);
    locationPathIds.push(resolved.id);
  }

  const updatedProg = {
    ...existing,
    name: action.newName || existing.name,
    locationPathIds,
    ...(action.taktTimeDays !== undefined && { taktTimeDays: action.taktTimeDays }),
    updatedAt: new Date().toISOString(),
  };

  const programs = [...project.programs];
  programs[existingIdx] = updatedProg;

  return touch({ ...project, programs });
}

function applyUpdateTrain(project: Project, action: ActionUpdateTrain): Project {
  const nameLower = action.name.toLowerCase();
  const existingIdx = project.taktTrains.findIndex(t => t.name.toLowerCase() === nameLower);
  if (existingIdx === -1) throw new Error(`Train "${action.name}" not found.`);

  const existing = project.taktTrains[existingIdx];
  const updates: Partial<typeof existing> = {};

  if (action.newName) updates.name = action.newName;
  if (action.taktTimeDays !== undefined) updates.taktTimeDays = action.taktTimeDays;

  if (action.sequenceName) {
    const seq = project.sequences.find(s => s.name.toLowerCase() === action.sequenceName!.toLowerCase());
    if (!seq) throw new Error(`Sequence "${action.sequenceName}" not found.`);
    updates.sequenceId = seq.id;
  }

  if (action.programName) {
    const prog = project.programs.find(p => p.name.toLowerCase() === action.programName!.toLowerCase());
    if (!prog) throw new Error(`Program "${action.programName}" not found.`);
    updates.programId = prog.id;
  }

  const trains = [...project.taktTrains];
  trains[existingIdx] = { ...existing, ...updates, updatedAt: new Date().toISOString() };

  return touch({ ...project, taktTrains: trains });
}

function applyAddHandoff(project: Project, action: ActionAddHandoff): Project {
  // Resolve programs
  const fromProg = project.programs.find(p => p.name.toLowerCase() === action.fromProgramName.toLowerCase());
  if (!fromProg) throw new Error(`Program "${action.fromProgramName}" not found.`);
  const toProg = project.programs.find(p => p.name.toLowerCase() === action.toProgramName.toLowerCase());
  if (!toProg) throw new Error(`Program "${action.toProgramName}" not found.`);

  // Resolve locations (supports hierarchical references)
  const fromLoc = resolveLocationByName(project, action.fromLocationName);
  const toLoc = resolveLocationByName(project, action.toLocationName);

  // Validate: location must be in the program's path
  if (!fromProg.locationPathIds.includes(fromLoc.id)) {
    throw new Error(`Location "${action.fromLocationName}" is not in program "${action.fromProgramName}".`);
  }
  if (!toProg.locationPathIds.includes(toLoc.id)) {
    throw new Error(`Location "${action.toLocationName}" is not in program "${action.toProgramName}".`);
  }

  // Check for duplicate handoff
  const exists = project.programHandoffs.find(h =>
    h.fromProgramId === fromProg.id && h.fromLocationId === fromLoc.id
    && h.toProgramId === toProg.id && h.toLocationId === toLoc.id
  );
  if (exists) {
    throw new Error(`Handoff already exists between "${action.fromProgramName}" and "${action.toProgramName}" at these locations.`);
  }

  const handoff = createProgramHandoff({
    fromProgramId: fromProg.id,
    fromLocationId: fromLoc.id,
    toProgramId: toProg.id,
    toLocationId: toLoc.id,
    relation: action.relation,
    lagDays: action.lagDays,
  });

  return touch({
    ...project,
    programHandoffs: [...project.programHandoffs, handoff],
  });
}

function applyRemoveHandoff(project: Project, action: ActionRemoveHandoff): Project {
  const fromProg = project.programs.find(p => p.name.toLowerCase() === action.fromProgramName.toLowerCase());
  if (!fromProg) throw new Error(`Program "${action.fromProgramName}" not found.`);
  const toProg = project.programs.find(p => p.name.toLowerCase() === action.toProgramName.toLowerCase());
  if (!toProg) throw new Error(`Program "${action.toProgramName}" not found.`);

  let filtered = project.programHandoffs;

  if (action.fromLocationName && action.toLocationName) {
    // Remove specific handoff
    const fromLoc = resolveLocationByName(project, action.fromLocationName);
    const toLoc = resolveLocationByName(project, action.toLocationName);
    filtered = filtered.filter(h =>
      !(h.fromProgramId === fromProg.id && h.fromLocationId === fromLoc.id
        && h.toProgramId === toProg.id && h.toLocationId === toLoc.id)
    );
  } else {
    // Remove ALL handoffs between these two programs
    filtered = filtered.filter(h =>
      !(h.fromProgramId === fromProg.id && h.toProgramId === toProg.id)
    );
  }

  return touch({ ...project, programHandoffs: filtered });
}
