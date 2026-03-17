// src/services/homeActionService.ts
// Parse and apply home-level actions (project creation from the projects page)

import type { Project, LinkType } from '../core/model';
import {
  createProject,
  createLocation,
  createTrade,
  createSequence,
  createSequenceTask,
  createSequenceLink,
  createProgram,
  createTaktTrain,
} from '../core/model';

// ─── Types ──────────────────────────────────────────────────────────────────

export interface HomeCreateProjectAction {
  type: 'createProject';
  name: string;
  description?: string;
  startDate?: string;
  taktTimeDays?: number;
  locations?: Array<{ name: string; code?: string; description?: string; parentName?: string }>;
  trades?: Array<{ code: string; name: string; maxCrewsGlobal: number }>;
  sequence?: {
    name: string;
    tasks: Array<{ name: string; tradeCode: string; durationDays: number; crewDemand: number }>;
    links?: Array<{ from: string; to: string; type: string; lagDays: number }>;
  };
  program?: {
    name: string;
    locationNames: string[];
    taktTimeDays?: number;
  };
  train?: {
    name: string;
    taktTimeDays: number;
  };
}

export type HomeAction = HomeCreateProjectAction;

// ─── Parse ──────────────────────────────────────────────────────────────────

export function parseHomeActions(text: string): HomeAction[] {
  const actions: HomeAction[] = [];
  const regex = /```(?:action|json)?\s*\n?([\s\S]*?)```/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    try {
      const raw = match[1].trim();
      if (!raw.startsWith('{')) continue;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const type = parsed.type as string;
        if (type === 'createProject' || type === 'create_project') {
          actions.push({ ...parsed, type: 'createProject' } as HomeCreateProjectAction);
        }
      }
    } catch {
      console.warn('Failed to parse home action block:', match[1]);
    }
  }

  return actions;
}

export function stripHomeActionBlocks(text: string): string {
  return text.replace(/```(?:action|json)?\s*\n?[\s\S]*?```/g, '').trim();
}

// ─── Describe ───────────────────────────────────────────────────────────────

export function describeHomeAction(action: HomeAction): string {
  const parts = [`Create project "${action.name}"`];
  if (action.locations?.length) parts.push(`${action.locations.length} locations`);
  if (action.trades?.length) parts.push(`${action.trades.length} trades`);
  if (action.sequence) parts.push(`sequence "${action.sequence.name}"`);
  if (action.program) parts.push(`program "${action.program.name}"`);
  if (action.train) parts.push(`train "${action.train.name}"`);
  return parts.join(' with ');
}

// ─── Apply ──────────────────────────────────────────────────────────────────

export function applyHomeAction(action: HomeAction): { project: Project; error?: string } {
  try {
    const project = createProject({
      name: action.name,
      description: action.description || '',
      startDate: action.startDate || new Date().toISOString().slice(0, 10),
      taktTimeDays: action.taktTimeDays || 5,
    });

    // Add locations
    if (action.locations && action.locations.length > 0) {
      for (const item of action.locations) {
        let parentId: string | null = null;
        if (item.parentName) {
          const parentRef = item.parentName.toLowerCase();
          const parent = project.locations.find(
            l => l.name.toLowerCase() === parentRef
              || (l.code && l.code.toLowerCase() === parentRef)
          );
          if (parent) parentId = parent.id;
        }
        const siblings = project.locations.filter(l =>
          parentId ? l.parentId === parentId : !l.parentId
        );
        project.locations.push(createLocation({
          name: item.name,
          code: item.code || '',
          description: item.description || '',
          parentId,
          order: siblings.length,
        }));
      }
    }

    // Add trades
    if (action.trades && action.trades.length > 0) {
      for (const item of action.trades) {
        project.trades.push(createTrade({
          code: item.code,
          name: item.name,
          maxCrewsGlobal: item.maxCrewsGlobal,
        }));
      }
    }

    // Add sequence
    if (action.sequence) {
      const seqId = crypto.randomUUID();
      const tasks = action.sequence.tasks.map((t, i) => {
        const trade = project.trades.find(
          tr => tr.code.toLowerCase() === t.tradeCode.toLowerCase()
        );
        return createSequenceTask(seqId, {
          name: t.name,
          tradeId: trade?.id || '',
          durationDays: t.durationDays,
          crewDemand: t.crewDemand,
          order: i,
        });
      });

      const links = (action.sequence.links || []).map(l => {
        const fromTask = tasks.find(t => t.name.toLowerCase() === l.from.toLowerCase());
        const toTask = tasks.find(t => t.name.toLowerCase() === l.to.toLowerCase());
        return createSequenceLink(seqId, {
          fromTaskId: fromTask?.id || '',
          toTaskId: toTask?.id || '',
          type: (l.type as LinkType) || 'FS',
          lagDays: l.lagDays || 0,
        });
      });

      const seq = createSequence({
        id: seqId,
        name: action.sequence.name,
        tasks,
        links,
      });
      project.sequences.push(seq);

      // Add program
      if (action.program) {
        const locationPathIds: string[] = [];
        for (const name of action.program.locationNames) {
          const loc = project.locations.find(
            l => l.name.toLowerCase() === name.toLowerCase()
          );
          if (loc) locationPathIds.push(loc.id);
        }
        const prog = createProgram({
          name: action.program.name,
          locationPathIds,
          taktTimeDays: action.program.taktTimeDays || 0,
        });
        project.programs.push(prog);

        // Add train (needs sequence + program)
        if (action.train && project.programs.length > 0) {
          const train = createTaktTrain({
            name: action.train.name,
            sequenceId: seq.id,
            programId: prog.id,
            taktTimeDays: action.train.taktTimeDays || project.taktTimeDays,
          });
          project.taktTrains.push(train);
        }
      }
    }

    return { project };
  } catch (err) {
    return {
      project: createProject({ name: action.name }),
      error: (err as Error).message,
    };
  }
}
