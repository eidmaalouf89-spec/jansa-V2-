// src/services/sandboxParser.ts
// Phase 3: Parse structured extraction blocks from AI responses.
// The AI emits fenced JSON blocks tagged with a section type.
// Format: ```jansa:SECTION\n{...}\n``` where SECTION is locations|trades|sequences|dates|constraints

import type { Location, Trade, Sequence, SequenceTask, SandboxDraft, SandboxSectionStatus } from '../core/model';

// ─── Types for parsed proposals ─────────────────────────────────────────────

export interface ParsedLocations {
  section: 'locations';
  items: Array<{
    name: string;
    code?: string;
    description?: string;
    parentName?: string | null;  // references another location by name (for hierarchy)
  }>;
}

export interface ParsedTrades {
  section: 'trades';
  items: Array<{
    name: string;
    code: string;
    maxCrewsGlobal?: number;
  }>;
}

export interface ParsedSequences {
  section: 'sequences';
  items: Array<{
    name: string;
    description?: string;
    tasks?: Array<{
      name: string;
      tradeCode: string;   // references a trade by code
      durationDays: number;
      crewDemand?: number;
    }>;
  }>;
}

export interface ParsedDates {
  section: 'dates';
  projectType?: string;
  extentOfWorks?: string;
  startDate?: string;
  taktTimeDays?: number;
}

export interface ParsedConstraints {
  section: 'constraints';
  items: Array<{
    description: string;
    fromProgram?: string;
    toProgram?: string;
  }>;
}

export type ParsedExtraction =
  | ParsedLocations
  | ParsedTrades
  | ParsedSequences
  | ParsedDates
  | ParsedConstraints;

// ─── Parser ─────────────────────────────────────────────────────────────────

const BLOCK_PATTERN = /```jansa:(locations|trades|sequences|dates|constraints)\s*\n([\s\S]*?)```/gi;

/**
 * Extract all structured proposal blocks from an AI response.
 * Returns an array of parsed extractions.
 */
export function parseExtractions(content: string): ParsedExtraction[] {
  const results: ParsedExtraction[] = [];
  let match: RegExpExecArray | null;

  // Reset lastIndex before each use
  BLOCK_PATTERN.lastIndex = 0;

  while ((match = BLOCK_PATTERN.exec(content)) !== null) {
    const sectionType = match[1].toLowerCase();
    const jsonStr = match[2].trim();

    try {
      const parsed = JSON.parse(jsonStr);

      switch (sectionType) {
        case 'locations':
          if (parsed.items && Array.isArray(parsed.items)) {
            results.push({ section: 'locations', items: parsed.items });
          }
          break;
        case 'trades':
          if (parsed.items && Array.isArray(parsed.items)) {
            results.push({ section: 'trades', items: parsed.items });
          }
          break;
        case 'sequences':
          if (parsed.items && Array.isArray(parsed.items)) {
            results.push({ section: 'sequences', items: parsed.items });
          }
          break;
        case 'dates':
          results.push({
            section: 'dates',
            projectType: parsed.projectType,
            extentOfWorks: parsed.extentOfWorks,
            startDate: parsed.startDate,
            taktTimeDays: parsed.taktTimeDays,
          });
          break;
        case 'constraints':
          if (parsed.items && Array.isArray(parsed.items)) {
            results.push({ section: 'constraints', items: parsed.items });
          }
          break;
      }
    } catch {
      // Invalid JSON — skip this block silently
      console.warn(`[sandboxParser] Failed to parse ${sectionType} block:`, jsonStr.slice(0, 200));
    }
  }

  return results;
}

// ─── Draft Applicator ───────────────────────────────────────────────────────

/**
 * Apply parsed extractions to the sandbox draft, creating proper model objects.
 * Returns a new draft (immutable update).
 */
export function applyExtractions(draft: SandboxDraft, extractions: ParsedExtraction[]): SandboxDraft {
  let next = { ...draft };

  for (const extraction of extractions) {
    switch (extraction.section) {
      case 'locations':
        next = applyLocations(next, extraction);
        break;
      case 'trades':
        next = applyTrades(next, extraction);
        break;
      case 'sequences':
        next = applySequences(next, extraction);
        break;
      case 'dates':
        next = applyDates(next, extraction);
        break;
      case 'constraints':
        next = applyConstraints(next, extraction);
        break;
    }
  }

  return next;
}

function applyLocations(draft: SandboxDraft, extraction: ParsedLocations): SandboxDraft {
  const now = new Date().toISOString();
  const newLocations: Location[] = [];
  // Map name → id for parent references
  const nameToId: Record<string, string> = {};

  // First pass: create all locations
  for (let i = 0; i < extraction.items.length; i++) {
    const item = extraction.items[i];
    const id = crypto.randomUUID();
    nameToId[item.name] = id;
    newLocations.push({
      id,
      name: item.name,
      code: item.code || item.name.replace(/\s+/g, '').substring(0, 6).toUpperCase(),
      description: item.description,
      parentId: null, // set in second pass
      order: i,
      createdAt: now,
      updatedAt: now,
    });
  }

  // Second pass: resolve parent references
  for (const item of extraction.items) {
    if (item.parentName) {
      const loc = newLocations.find(l => l.name === item.name);
      const parentId = nameToId[item.parentName];
      if (loc && parentId) {
        loc.parentId = parentId;
      }
    }
  }

  return {
    ...draft,
    locations: newLocations,
    sectionStatus: { ...draft.sectionStatus, locations: 'ready' as SandboxSectionStatus },
  };
}

function applyTrades(draft: SandboxDraft, extraction: ParsedTrades): SandboxDraft {
  const now = new Date().toISOString();
  const newTrades: Trade[] = extraction.items.map(item => ({
    id: crypto.randomUUID(),
    name: item.name,
    code: item.code,
    maxCrewsGlobal: item.maxCrewsGlobal ?? 2,
    createdAt: now,
    updatedAt: now,
  }));

  return {
    ...draft,
    trades: newTrades,
    sectionStatus: { ...draft.sectionStatus, trades: 'ready' as SandboxSectionStatus },
  };
}

function applySequences(draft: SandboxDraft, extraction: ParsedSequences): SandboxDraft {
  const now = new Date().toISOString();

  const newSequences: Sequence[] = extraction.items.map(item => {
    const seqId = crypto.randomUUID();
    const tasks: SequenceTask[] = (item.tasks || []).map((t, i) => {
      // Try to resolve tradeId from draft trades by code
      const trade = draft.trades.find(tr => tr.code === t.tradeCode);
      return {
        id: crypto.randomUUID(),
        sequenceId: seqId,
        name: t.name,
        tradeId: trade?.id || '',
        durationDays: t.durationDays,
        crewDemand: t.crewDemand ?? 1,
        order: i,
        createdAt: now,
        updatedAt: now,
      };
    });

    return {
      id: seqId,
      name: item.name,
      description: item.description,
      tasks,
      links: [],
      tradeLimits: [],
      createdAt: now,
      updatedAt: now,
    };
  });

  return {
    ...draft,
    sequences: newSequences,
    sectionStatus: { ...draft.sectionStatus, sequences: 'ready' as SandboxSectionStatus },
  };
}

function applyDates(draft: SandboxDraft, extraction: ParsedDates): SandboxDraft {
  const newInfo = { ...draft.projectInfo };
  if (extraction.projectType) newInfo.projectType = extraction.projectType;
  if (extraction.extentOfWorks) newInfo.extentOfWorks = extraction.extentOfWorks;
  if (extraction.startDate) newInfo.startDate = extraction.startDate;
  if (extraction.taktTimeDays) newInfo.taktTimeDays = extraction.taktTimeDays;

  return {
    ...draft,
    projectInfo: newInfo,
    sectionStatus: { ...draft.sectionStatus, dates: 'ready' as SandboxSectionStatus },
  };
}

function applyConstraints(draft: SandboxDraft, extraction: ParsedConstraints): SandboxDraft {
  return {
    ...draft,
    constraints: extraction.items.map(c => ({
      description: c.description,
      fromProgram: c.fromProgram,
      toProgram: c.toProgram,
    })),
    sectionStatus: { ...draft.sectionStatus, constraints: 'ready' as SandboxSectionStatus },
  };
}

/**
 * Strip the JSON code blocks from the AI message content so the user sees
 * clean conversational text without raw JSON.
 */
export function stripExtractionBlocks(content: string): string {
  BLOCK_PATTERN.lastIndex = 0;
  return content.replace(BLOCK_PATTERN, '').replace(/\n{3,}/g, '\n\n').trim();
}
