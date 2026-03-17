// src/context/ChatContext.tsx
// Chat state provider — manages conversation history, loading state, and actions

import { createContext, useContext, useState, useCallback, useEffect, type ReactNode } from 'react';
import type { Project } from '../core/model';
import { sendChatCompletion, getApiKey, type ChatMessage as APIChatMessage } from '../services/openaiService';
import { buildSystemPrompt } from '../services/systemPrompt';
import { parseActions, stripActionBlocks, applyAction, describeAction, type ProjectAction } from '../services/actionService';
import type { Project as ProjectType } from '../core/model';

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Auto-expand partial location restructuring across all similar floors.
 * If GPT only restructured one floor (e.g. Floor 8: remove rooms + add packages),
 * but other floors have the SAME child structure, auto-replicate to all of them.
 */
function expandLocationRestructuring(actions: ProjectAction[], project: ProjectType): ProjectAction[] {
  // Find removeLocations and addLocations in the actions
  const removeIdx = actions.findIndex(a => a.type === 'removeLocations');
  const addIdx = actions.findIndex(a => a.type === 'addLocations');
  if (removeIdx === -1 || addIdx === -1) return actions;

  const addAction = actions[addIdx] as { type: 'addLocations'; items: Array<{ name: string; code?: string; description?: string; parentName?: string }> };

  // Figure out which parent the added locations target
  const addParentNames = new Set(addAction.items.map(i => (i.parentName || '').toLowerCase()).filter(Boolean));
  if (addParentNames.size !== 1) return actions; // Only handle single-parent case

  const targetParentName = [...addParentNames][0];
  const targetParent = project.locations.find(l => l.name.toLowerCase() === targetParentName);
  if (!targetParent) return actions;

  // Get the children pattern of the target parent (what was there before removal)
  const targetChildren = project.locations
    .filter(l => l.parentId === targetParent.id)
    .sort((a, b) => a.order - b.order)
    .map(l => l.name);

  if (targetChildren.length === 0) return actions;

  // Find siblings (other locations at the same level as target parent)
  const siblings = project.locations.filter(l =>
    l.parentId === targetParent.parentId && l.id !== targetParent.id
  );

  // Check which siblings have the SAME children pattern
  const siblingsToExpand: typeof siblings = [];
  for (const sibling of siblings) {
    const siblingChildren = project.locations
      .filter(l => l.parentId === sibling.id)
      .sort((a, b) => a.order - b.order)
      .map(l => l.name);

    // Same number of children and same names → same pattern
    if (siblingChildren.length === targetChildren.length &&
        siblingChildren.every((n, i) => n === targetChildren[i])) {
      siblingsToExpand.push(sibling);
    }
  }

  if (siblingsToExpand.length === 0) return actions; // Nothing to expand

  console.log(`[ChatContext] Auto-expanding location restructuring from "${targetParent.name}" to ${siblingsToExpand.length} other floors: ${siblingsToExpand.map(s => s.name).join(', ')}`);

  // Expand: the removeLocations names should already work for all floors
  // (since children have the same names), but we need to add the new locations
  // for each sibling
  const expandedAddItems = [...addAction.items];
  for (const sibling of siblingsToExpand) {
    for (const item of addAction.items) {
      if ((item.parentName || '').toLowerCase() === targetParentName) {
        expandedAddItems.push({ ...item, parentName: sibling.name });
      }
    }
  }

  // Return modified actions
  const result = [...actions];
  result[addIdx] = { type: 'addLocations', items: expandedAddItems } as ProjectAction;
  return result;
}


const ACTION_CLAIM_PATTERNS = /\b(i('ve| have| will) (removed|added|created|updated|deleted|modified|set|changed)|done|completed|successfully|here('s| is) (the|your)|let me (remove|add|create|update|delete))\b/i;

/** Detect when GPT claims it did something without an action block */
function looksLikeActionClaim(text: string): boolean {
  return ACTION_CLAIM_PATTERNS.test(text);
}

const NUDGE_MESSAGE = 'You said you would do something but you didn\'t include an ```action block. Nothing happens without an action block. Please output the actual ```action block with the correct JSON now. No explanations needed, just the action block.';

/**
 * Detect if the user's message is a POLITE COMMAND disguised as a question.
 * "Can you rename X to Y?" / "Could you set max crews to 20?" / "Would you add a sequence?"
 * These are COMMANDS, not questions — the user wants action, not discussion.
 */
function isPoliteCommand(text: string): boolean {
  const trimmed = text.trim().toLowerCase();
  // "can you / could you / would you / will you" + ACTION VERB
  const politeCommandPattern = /^(can|could|would|will|shall)\s+(you\s+)?(please\s+)?(rename|change|set|add|remove|delete|create|update|modify|replace|restructure|split|merge|move|swap|switch|convert|make|put|give|assign|adjust|increase|decrease|reduce|bump|raise|lower)/i;
  if (politeCommandPattern.test(trimmed)) return true;

  // "rename X to Y" / "change X to Y" — direct imperative, even with ? at end
  const imperativePattern = /^(please\s+)?(rename|change|set|add|remove|delete|create|update|modify|replace|restructure|split|merge|move|swap|switch|convert|make|adjust|increase|decrease)\b/i;
  if (imperativePattern.test(trimmed)) return true;

  // "I want you to X" / "I need you to X"
  const wantPattern = /\bi (want|need) (you to |to )(rename|change|set|add|remove|delete|create|update|modify|replace)/i;
  if (wantPattern.test(trimmed)) return true;

  return false;
}

/**
 * Detect if the user's message is a QUESTION (asking for info/advice)
 * vs a COMMAND (telling the AI to do something).
 * Questions should get expert advice, NOT action blocks.
 */
function isUserQuestion(text: string): boolean {
  const trimmed = text.trim().toLowerCase();

  // ── FIRST: Check if this is a polite command disguised as a question ──
  // "Can you rename X?" is a command, not a question
  if (isPoliteCommand(trimmed)) return false;

  // Ends with question mark — but NOT if it's a polite command (already handled above)
  if (trimmed.endsWith('?')) return true;

  // Starts with question words (pure questions) — EXCLUDING "can/could/would/will/shall"
  // when followed by action verbs (those are polite commands, handled above)
  const questionStarters = /^(is|are|was|were|do|does|did|how|what|which|where|when|why|who|whom|whose|isn't|aren't|don't|doesn't|didn't|won't|wouldn't|couldn't|shouldn't|have you|has it|am i)\b/i;
  if (questionStarters.test(trimmed)) return true;

  // "can/could/should" + non-action patterns are still questions
  // e.g. "can we use SS links?" / "should we split the sequence?"
  const questionCanShould = /^(can|could|should)\s+(we|i|you)\s+(?!rename|change|set|add|remove|delete|create|update|modify|replace|restructure|split|merge|move|swap|switch|convert|make|adjust|increase|decrease)/i;
  if (questionCanShould.test(trimmed)) return true;

  // Contains question patterns ANYWHERE in the message (catches hybrid messages
  // like "yes, its a 4 star hotel what typically we have in the second fix")
  const questionPatterns = /\b(what do you think|do you recommend|is it better|which one|how many|how much|what about|is there|are there|should i|should we|can you explain|tell me about|what is|what are|what typically|what usually|what normally|what would|what should|what goes in|what tasks|what trades|what does .+ (include|contain|have|look like|consist of)|how does .+ work|how is .+ done|how do (we|you|i)|typically .+ (have|include|need)|usually .+ (have|include|need)|what .+ (have|need|include|contain|consist)|which .+ (should|would|do)|explain .+ to me|walk me through)\b/i;
  if (questionPatterns.test(trimmed)) return true;

  // Hybrid messages: starts with "yes/ok/sure" BUT then asks a question
  // e.g. "yes, what typically goes in 2nd fix" or "ok but how many crews"
  const hybridPattern = /^(yes|yeah|yep|ok|okay|sure|right|correct|exactly|oui|d'accord),?\s*.*(what|how|which|is it|are there|should|would|typically|usually|normally)\b/i;
  if (hybridPattern.test(trimmed)) return true;

  // French question patterns
  const frenchPatterns = /\b(qu'est.ce|c'est quoi|comment|combien|est-ce que|qu'on met|qu'est-ce qu'on|que met-on|quoi mettre|on met quoi|quel|quelle)\b/i;
  if (frenchPatterns.test(trimmed)) return true;

  return false;
}

/**
 * Detect if the user's question is a FACTUAL/LOOKUP question that deserves a short, direct answer.
 * e.g. "which trades don't have tasks", "how many locations do we have", "list the sequences",
 *      "what's the takt time", "show me the programs"
 * These should get CONCISE answers (just the facts), NOT 3-4 paragraph essays.
 */
function isFactualQuestion(text: string): boolean {
  const trimmed = text.trim().toLowerCase();

  // Pattern 1: "which X don't/have no/are not Y" — lookup/filter style questions
  const filterPattern = /\b(which|what) .+ (don'?t|do not|have no|are not|aren'?t|lack|missing|without|unused|empty|orphan|not assigned|no task|not used)\b/i;
  if (filterPattern.test(trimmed)) return true;

  // Pattern 2: counting/listing questions
  const countListPattern = /\b(how many|how much|list (the|all|my|our|every)|show (me |the |all |my |our |every )|count (the|all)|give me (a |the )?(list|count|number|summary))\b/i;
  if (countListPattern.test(trimmed)) return true;

  // Pattern 3: "what is the X" — asking for specific current state values
  const stateQueryPattern = /\bwhat('s| is| are) (the |our |my |current )?(takt|start|name|count|total|status|max ?crew)/i;
  if (stateQueryPattern.test(trimmed)) return true;

  // Pattern 4: "what trades/sequences/etc do/are/have" — querying project entities
  const entityQueryPattern = /\bwhat (trades|sequences|programs|trains|locations|handoffs|tasks) (do|are|have|exist|does|is)\b/i;
  if (entityQueryPattern.test(trimmed)) return true;

  // Pattern 5: "are there any X" / "do we have X" / "is there a X"
  const existencePattern = /\b(are there any|do we have|is there a|does .+ have|does .+ exist)\b/i;
  if (existencePattern.test(trimmed)) return true;

  // Pattern 6: "tell me which/what/the" — requesting specific information
  const tellMePattern = /\btell me (the |which |what |how many)\b/i;
  if (tellMePattern.test(trimmed)) return true;

  // Pattern 7: "X assigned to Y" / "tasks for X" / "tasks in X" — specific lookups
  const assignmentPattern = /\b(assigned to|tasks (for|in|of|under)|task count|how many tasks|has how many|have how many)\b/i;
  if (assignmentPattern.test(trimmed)) return true;

  // Pattern 8: "so I can delete/remove them" — user wants info to act on
  const deleteIntentPattern = /\bso (i|we) can (delete|remove|clean|drop)\b/i;
  if (deleteIntentPattern.test(trimmed)) return true;

  return false;
}

/**
 * Detect if the user's message is a DIRECTIVE — they've already decided what they want,
 * and the AI should just do it, not write an essay about why it's a good idea.
 * e.g. "we should modify our locations to packages of rooms"
 * e.g. "let's change the rooms to zones instead"
 * e.g. "I think we need to split the sequence"
 */
function isDirective(text: string): boolean {
  const trimmed = text.trim().toLowerCase();
  const directivePatterns = /\b(we should|let'?s (change|modify|replace|restructure|split|merge|update|convert|switch|reorganize|redo)|i (think|want|need) (we|to) (should|change|modify|replace|split|restructure)|instead of .+ (let'?s|we should|i want)|change .+ to |replace .+ with |modify .+ to |switch .+ to |convert .+ to )\b/i;
  return directivePatterns.test(trimmed);
}

/**
 * Detect if the user's message is a "what's next" / "continue" type message
 */
function isWhatsNext(text: string): boolean {
  const trimmed = text.trim().toLowerCase();
  const patterns = /\b(what'?s next|whats next|next step|continue|move on|let'?s move|go ahead|proceed|what now|que fait-on|on continue|la suite|next phase|what do we do)\b/i;
  return patterns.test(trimmed);
}

/**
 * Detect if the user is asking about OPTIMIZATION (lag, compress, overlap, fast-track).
 * These messages should trigger an expert discussion about which tasks can overlap,
 * then produce updateSequence action blocks only after the user confirms.
 */
function isOptimizationRequest(text: string): boolean {
  const trimmed = text.trim().toLowerCase();
  const patterns = /\b(optimi[sz]|compress|overlap|fast[- ]?track|negative lag|lag|too linear|too sequential|too slow|speed up|shorten|accelerat|reduce (the |total )?(duration|time|schedule)|tighten|squeeze|paralleli[sz]|stagger|SS lag|FS lag|FF lag|dependency (type|lag|optimiz))\b/i;
  return patterns.test(trimmed);
}

// ─── Code-Level Factual Answer Generator ────────────────────────────────────
// For questions about project data, generate the answer from ACTUAL data
// instead of trusting GPT (which hallucinates project state).

/**
 * Try to answer a factual question about the project directly from data.
 * Returns null if the question can't be answered code-side (falls through to GPT).
 *
 * APPROACH: Use KEYWORD PRESENCE instead of rigid regex patterns.
 * This handles typos ("dnt" for "don't"), word reordering, and casual phrasing.
 */
function tryAnswerFromProjectData(text: string, project: Project): string | null {
  const trimmed = text.trim().toLowerCase();

  // Helper: check if text contains ANY of the given keywords
  const hasAny = (...words: string[]) => words.some(w => trimmed.includes(w));

  // Build trade → task mapping once
  const tradeTaskMap = new Map<string, Array<{ seqName: string; taskName: string }>>();
  for (const seq of project.sequences) {
    for (const task of seq.tasks) {
      if (!tradeTaskMap.has(task.tradeId)) tradeTaskMap.set(task.tradeId, []);
      tradeTaskMap.get(task.tradeId)!.push({ seqName: seq.name, taskName: task.name });
    }
  }

  // Detect if the message mentions "trade(s)" — central to many queries
  const mentionsTrades = hasAny('trade', 'trades', 'corps de métier', 'corps');
  const mentionsTasks = hasAny('task', 'tasks', 'tâche', 'tâches');
  const mentionsSequences = hasAny('sequence', 'sequences', 'séquence', 'séquences');
  const mentionsNegation = hasAny('don', 'dnt', 'dont', 'not', 'no ', 'without', 'unused', 'orphan', 'unassigned', 'empty', 'zero', 'aucun', 'pas de', 'sans');
  const mentionsWhich = hasAny('which', 'what', 'quel', 'quelle', 'lesquel');
  const mentionsHow = hasAny('how many', 'how much', 'combien');
  const mentionsList = hasAny('list', 'show', 'display', 'affiche', 'montre');
  // Only treat as a command if the command word is the PRIMARY intent, not just mentioned
  // e.g. "set max crews to 20" → command, but "which trades have no tasks so i can delete them" → NOT command
  const hasCommandWord = hasAny('add', 'create', 'remove', 'delete', 'update', 'change', 'modify', 'set', 'make');
  const hasFutureIntent = /\bso (i|we) can\b/i.test(trimmed) || /\b(to|and) (delete|remove|clean)\b/i.test(trimmed);
  const isCommand = hasCommandWord && !hasFutureIntent;

  // ── Q: "which trades don't have tasks" (handles: "dnt", "dont", "don't", "not", "without", "no", etc.) ──
  if (mentionsTrades && mentionsTasks && mentionsNegation && !isCommand) {
    const unused = project.trades.filter(t => !tradeTaskMap.has(t.id) || tradeTaskMap.get(t.id)!.length === 0);
    if (unused.length === 0) {
      return 'All trades have at least one task assigned. No unused trades.';
    }
    const list = unused.map(t => `- ${t.name} (${t.code})`).join('\n');
    return `${unused.length} trade(s) with NO tasks assigned:\n${list}\n\nWant me to remove them?`;
  }

  // ── Q: "which trades don't have any tasks" (broader: trades + negation, tasks implied by "assigned") ──
  if (mentionsTrades && mentionsNegation && hasAny('assigned', 'assign', 'used', 'use') && !isCommand) {
    const unused = project.trades.filter(t => !tradeTaskMap.has(t.id) || tradeTaskMap.get(t.id)!.length === 0);
    if (unused.length === 0) {
      return 'All trades have at least one task assigned. No unused trades.';
    }
    const list = unused.map(t => `- ${t.name} (${t.code})`).join('\n');
    return `${unused.length} trade(s) with NO tasks assigned:\n${list}\n\nWant me to remove them?`;
  }

  // ── Q: "unused trades" / "orphaned trades" (just the keywords are enough) ──
  if (mentionsTrades && hasAny('unused', 'orphan', 'unassigned', 'empty') && !isCommand) {
    const unused = project.trades.filter(t => !tradeTaskMap.has(t.id) || tradeTaskMap.get(t.id)!.length === 0);
    if (unused.length === 0) {
      return 'All trades have at least one task assigned. No unused trades.';
    }
    const list = unused.map(t => `- ${t.name} (${t.code})`).join('\n');
    return `${unused.length} trade(s) with NO tasks assigned:\n${list}\n\nWant me to remove them?`;
  }

  // ── Q: "how many tasks does FIRE have" / "tasks assigned to FIRE" / "FIRE how many tasks" ──
  // Match any trade code or trade name that appears in the message
  if (mentionsTasks && project.trades.length > 0 && !isCommand) {
    for (const trade of project.trades) {
      const codeLower = trade.code.toLowerCase();
      const nameLower = trade.name.toLowerCase();
      // Check if the trade code or name appears in the message
      if (trimmed.includes(codeLower) || trimmed.includes(nameLower)) {
        // And the message is asking about tasks (how many, assigned, etc.)
        if (hasAny('how many', 'assigned', 'has', 'have', 'count', 'combien')) {
          const tasks = tradeTaskMap.get(trade.id) || [];
          if (tasks.length === 0) {
            return `${trade.name} (${trade.code}) has **0 tasks** assigned. It is not used in any sequence.\n\nWant me to remove it?`;
          }
          const taskList = tasks.map(t => `- ${t.seqName} → ${t.taskName}`).join('\n');
          return `${trade.name} (${trade.code}) has **${tasks.length} task(s)** assigned:\n${taskList}`;
        }
      }
    }
  }

  // ── Q: "list all trades" / "show trades" / "what trades do we have" ──
  if (mentionsTrades && (mentionsList || mentionsWhich || mentionsHow) && !isCommand && !mentionsTasks) {
    if (project.trades.length === 0) {
      return 'No trades defined yet.';
    }
    const lines = project.trades.map(t => {
      const tasks = tradeTaskMap.get(t.id) || [];
      const taskInfo = tasks.length > 0
        ? `${tasks.length} task(s): ${tasks.map(tk => tk.taskName).join(', ')}`
        : '⚠ NO TASKS';
      return `- ${t.name} (${t.code}, maxCrews: ${t.maxCrewsGlobal}) — ${taskInfo}`;
    });
    return `${project.trades.length} trades:\n${lines.join('\n')}`;
  }

  // ── Q: "list sequences" / "show sequences" / "what sequences do we have" ──
  if (mentionsSequences && (mentionsList || mentionsWhich || mentionsHow) && !isCommand) {
    if (project.sequences.length === 0) {
      return 'No sequences defined yet.';
    }
    const lines = project.sequences.map(s => {
      const taskCount = s.tasks.length;
      const linkCount = s.links.length;
      return `- "${s.name}": ${taskCount} tasks, ${linkCount} links`;
    });
    return `${project.sequences.length} sequences:\n${lines.join('\n')}`;
  }

  // ── Q: Location-Program cross-reference queries ──
  const mentionsLocations = hasAny('location', 'locations', 'emplacement', 'emplacements', 'zone', 'zones', 'package', 'packages', 'room', 'rooms', 'apartment', 'apartments');
  const mentionsPrograms = hasAny('program', 'programs', 'programme', 'programmes');

  // Helper: get leaf locations (actual work zones)
  const getLeafLocations = () => project.locations.filter(l =>
    !project.locations.some(c => c.parentId === l.id)
  );

  // Helper: get location display name with parent
  const getLocDisplayName = (loc: typeof project.locations[0]) => {
    const parent = loc.parentId ? project.locations.find(p => p.id === loc.parentId) : null;
    return parent ? `${parent.name} > ${loc.name}` : loc.name;
  };

  // "which locations are not in any program" / "locations not assigned to programs" / "unassigned locations"
  if (mentionsLocations && mentionsPrograms && mentionsNegation && !isCommand) {
    if (project.programs.length === 0) {
      return 'No programs exist yet, so no locations are assigned to any program.';
    }
    const assignedIds = new Set<string>();
    for (const prog of project.programs) {
      for (const lid of prog.locationPathIds) assignedIds.add(lid);
    }
    const leaves = getLeafLocations();
    const unassigned = leaves.filter(l => !assignedIds.has(l.id));
    if (unassigned.length === 0) {
      return 'All leaf locations (work zones) are assigned to at least one program.';
    }
    const list = unassigned.map(l => `- ${getLocDisplayName(l)}`).join('\n');
    return `${unassigned.length} location(s) NOT assigned to any program:\n${list}\n\nWant me to create a program for them, or add them to an existing program?`;
  }

  // "which locations are in program X" / "locations assigned to programs"
  if (mentionsLocations && mentionsPrograms && !mentionsNegation && (mentionsWhich || mentionsList || mentionsHow) && !isCommand) {
    if (project.programs.length === 0) {
      return 'No programs defined yet.';
    }
    const lines: string[] = [];
    for (const prog of project.programs) {
      const locNames = prog.locationPathIds.map(lid => {
        const loc = project.locations.find(l => l.id === lid);
        return loc ? getLocDisplayName(loc) : '(deleted)';
      });
      lines.push(`**${prog.name}**: ${locNames.join(' → ')}`);
    }
    // Also check for unassigned
    const assignedIds = new Set<string>();
    for (const prog of project.programs) {
      for (const lid of prog.locationPathIds) assignedIds.add(lid);
    }
    const leaves = getLeafLocations();
    const unassigned = leaves.filter(l => !assignedIds.has(l.id));
    let result = `${project.programs.length} program(s):\n${lines.join('\n')}`;
    if (unassigned.length > 0) {
      result += `\n\n⚠ ${unassigned.length} location(s) NOT in any program:\n${unassigned.map(l => `- ${getLocDisplayName(l)}`).join('\n')}`;
    }
    return result;
  }

  // "unassigned locations" / "orphaned locations" / "locations without program"
  if (mentionsLocations && hasAny('unassigned', 'orphan', 'orphaned', 'without program', 'no program', 'not in program', 'missing program') && !isCommand) {
    if (project.programs.length === 0) {
      return 'No programs exist yet, so all locations are unassigned.';
    }
    const assignedIds = new Set<string>();
    for (const prog of project.programs) {
      for (const lid of prog.locationPathIds) assignedIds.add(lid);
    }
    const leaves = getLeafLocations();
    const unassigned = leaves.filter(l => !assignedIds.has(l.id));
    if (unassigned.length === 0) {
      return 'All leaf locations are assigned to at least one program. No orphaned locations.';
    }
    const list = unassigned.map(l => `- ${getLocDisplayName(l)}`).join('\n');
    return `${unassigned.length} location(s) NOT assigned to any program:\n${list}\n\nWant me to create a program for them, or add them to an existing program?`;
  }

  // ── Q: "how many locations/trades/sequences/programs/trains" ──
  if (mentionsHow) {
    if (hasAny('location')) return `${project.locations.length} locations.`;
    if (mentionsTrades) return `${project.trades.length} trades.`;
    if (mentionsSequences) return `${project.sequences.length} sequences.`;
    if (hasAny('program')) return `${project.programs.length} programs.`;
    if (hasAny('train')) return `${project.taktTrains.length} takt trains.`;
    if (hasAny('handoff')) return `${project.programHandoffs.length} handoffs.`;
  }

  return null; // Can't answer code-side — fall through to GPT
}

// ─── Types ──────────────────────────────────────────────────────────────────

export interface DisplayMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;            // Display text (action blocks stripped)
  timestamp: string;
  actions?: ProjectAction[];  // Parsed action suggestions
  actionsConfirmed?: boolean; // True if user confirmed, false if rejected
  error?: boolean;            // True if this is an error message
}

interface ChatContextValue {
  messages: DisplayMessage[];
  isOpen: boolean;
  isLoading: boolean;
  toggleOpen: () => void;
  setIsOpen: (v: boolean) => void;
  sendMessage: (text: string, project: Project) => Promise<void>;
  confirmActions: (messageId: string, project: Project, saveProject: (p: Project) => void) => void;
  rejectActions: (messageId: string) => void;
  clearHistory: () => void;
}

const ChatCtx = createContext<ChatContextValue | null>(null);

export function useChatContext(): ChatContextValue {
  const ctx = useContext(ChatCtx);
  if (!ctx) throw new Error('useChatContext must be used inside ChatProvider');
  return ctx;
}

// ─── localStorage persistence ───────────────────────────────────────────────

function storageKey(projectId: string): string {
  return `takt_chat_${projectId}`;
}

function loadMessages(projectId: string): DisplayMessage[] {
  try {
    const raw = localStorage.getItem(storageKey(projectId));
    if (!raw) return [];
    return JSON.parse(raw) as DisplayMessage[];
  } catch {
    return [];
  }
}

function saveMessages(projectId: string, messages: DisplayMessage[]): void {
  try {
    // Keep last 100 messages to avoid localStorage bloat
    const toSave = messages.slice(-100);
    localStorage.setItem(storageKey(projectId), JSON.stringify(toSave));
  } catch {
    // localStorage full — silently ignore
  }
}

// ─── Provider ───────────────────────────────────────────────────────────────

export function ChatProvider({ projectId, children }: { projectId: string; children: ReactNode }) {
  const [messages, setMessages] = useState<DisplayMessage[]>(() => loadMessages(projectId));
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  // When projectId changes, reload messages
  useEffect(() => {
    setMessages(loadMessages(projectId));
  }, [projectId]);

  // Persist on every message change
  useEffect(() => {
    if (projectId) saveMessages(projectId, messages);
  }, [messages, projectId]);

  const toggleOpen = useCallback(() => setIsOpen(v => !v), []);

  const sendMessage = useCallback(async (text: string, project: Project) => {
    const apiKey = getApiKey();
    if (!apiKey) {
      setMessages(prev => [...prev, {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: 'Please set your OpenAI API key first. Click the key icon in the chat header.',
        timestamp: new Date().toISOString(),
        error: true,
      }]);
      return;
    }

    // Add user message
    const userMsg: DisplayMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: text,
      timestamp: new Date().toISOString(),
    };
    setMessages(prev => [...prev, userMsg]);
    setIsLoading(true);

    try {
      // ── CODE-LEVEL FACTUAL ANSWER: Try to answer from actual project data first ──
      // This prevents GPT from hallucinating project state (e.g. claiming a trade has tasks when it doesn't)
      const codeLevelAnswer = tryAnswerFromProjectData(text, project);
      if (codeLevelAnswer !== null) {
        console.log('[ChatContext] Answered factual question from project data — skipped GPT');
        setMessages(prev => [...prev, {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: codeLevelAnswer,
          timestamp: new Date().toISOString(),
        }]);
        setIsLoading(false);
        return;
      }

      // Build conversation for API
      const systemPrompt = buildSystemPrompt(project);
      const apiMessages: APIChatMessage[] = [
        { role: 'system', content: systemPrompt },
      ];

      // Few-shot examples showing DEEP ADVISORY conversation style
      apiMessages.push(
        // Example 1: User asks a QUESTION → deep expert answer, NO action block
        { role: 'user', content: 'is second fix done on floor level or by room?' },
        { role: 'assistant', content: 'Great question — this is one of the most important decisions in Takt planning because it directly impacts your program design later.\n\nThe short answer: 2nd Fix is almost always done at the **room or apartment level**, not by floor. Here\'s why:\n\n2nd Fix is all the detail work that happens after walls are closed up — sockets, switches, plumbing fixtures, door hanging, skirting boards, HVAC terminals. These are all room-by-room tasks. A plumber working on bathroom fixtures in Apartment 1 doesn\'t need access to Apartment 2 at the same time.\n\nIn contrast, **1st Fix** (rough-in) is typically done at the **floor level** or by large zone. That\'s because you\'re running pipes and cables through open spaces, across multiple rooms, before walls go up. Crews need that larger area to work efficiently.\n\nSo practically speaking, when we get to the programs step later:\n- Your 1st Fix program will likely use floors as the location path (Floor 1 → Floor 2 → Floor 3...)\n- Your 2nd Fix program will use individual rooms/apartments (Apt 1 → Apt 2 → Apt 3...)\n\nThis also affects takt time — room-level work usually has shorter takt times (2-3 days) vs floor-level work (5-7 days).\n\nWhat type of building is this? That will help me advise on the right granularity.' },

        // Example 2: Hybrid question — "yes, but what typically..." → STILL discuss, NO action block
        { role: 'user', content: 'yes its a 4 star hotel, what typically we have in the second fix' },
        { role: 'assistant', content: 'A 4-star hotel — that changes things compared to standard residential. Hotel 2nd Fix is more complex because you have higher-spec finishes and additional MEP systems.\n\nFor a typical 4-star hotel, the 2nd Fix sequence would include:\n\n**Core tasks (in dependency order):**\n1. **Plasterboard closing** (3-5 days, 2-3 crews) — Walls and ceilings need to close before anything else. In a hotel you often have more complex ceiling details.\n2. **Electrical 2nd fix** (3-4 days, 2 crews) — More outlets per room than residential, plus bedside switching circuits, minibar power, TV/data points, bathroom mirror lighting.\n3. **Plumbing 2nd fix** (2-3 days, 1-2 crews) — Higher-end sanitary ware, rain showers, bathtub connections. Hotels usually have more plumbing points per room.\n4. **HVAC terminals** (2-3 days, 1 crew) — Fan coil units or split systems per room, plus bathroom extract. Hotels need individual room temperature control.\n5. **Joinery & doors** (2-3 days, 1-2 crews) — Fire-rated corridor doors, bathroom doors, wardrobe internals, vanity units.\n6. **Fire protection trim** (1-2 days, 1 crew) — Sprinkler heads, smoke detectors, fire dampers — often forgotten but critical for hotel compliance.\n\n**Key dependencies:**\n- Plasterboard → everything else (FS)\n- Elec and Plumb can run in parallel after plasterboard (both FS from plasterboard)\n- HVAC after plasterboard but can overlap with elec/plumb (SS)\n- Joinery last, after elec and plumb are done (FS)\n- Fire protection can run alongside joinery\n\nFor crew demands, a hotel room is roughly similar to an apartment but with more points per room, so I\'d budget slightly more time.\n\nDoes this match what you have, or do you want to add/remove any trades? For example, some hotel projects also have a separate low-voltage/AV task for the room automation systems.' },

        // Example 3: NOW user confirms → create the action block
        { role: 'user', content: 'ok that looks good, create it' },
        { role: 'assistant', content: 'Setting up the 2nd Fix sequence with the hotel-specific tasks we discussed:\n\n```action\n{ "type": "addSequence", "name": "2nd Fix", "tasks": [\n  { "name": "Plasterboard", "tradeCode": "PLAC", "durationDays": 4, "crewDemand": 2 },\n  { "name": "Electrical 2nd Fix", "tradeCode": "ELEC", "durationDays": 3, "crewDemand": 2 },\n  { "name": "Plumbing 2nd Fix", "tradeCode": "PLOMB", "durationDays": 3, "crewDemand": 1 },\n  { "name": "HVAC Terminals", "tradeCode": "CVC", "durationDays": 2, "crewDemand": 1 },\n  { "name": "Joinery", "tradeCode": "MENU", "durationDays": 3, "crewDemand": 1 },\n  { "name": "Fire Protection", "tradeCode": "FIRE", "durationDays": 2, "crewDemand": 1 }\n], "links": [\n  { "from": "Plasterboard", "to": "Electrical 2nd Fix", "type": "FS", "lagDays": 0 },\n  { "from": "Plasterboard", "to": "Plumbing 2nd Fix", "type": "FS", "lagDays": 0 },\n  { "from": "Plasterboard", "to": "HVAC Terminals", "type": "FS", "lagDays": 0 },\n  { "from": "Electrical 2nd Fix", "to": "Joinery", "type": "FS", "lagDays": 0 },\n  { "from": "Plumbing 2nd Fix", "to": "Joinery", "type": "FS", "lagDays": 0 },\n  { "from": "HVAC Terminals", "to": "Fire Protection", "type": "SS", "lagDays": 1 }\n] }\n```\n\nOnce you apply this, we still need to discuss 3rd Fix / Finitions — for a 4-star hotel that\'s a significant sequence with painting, tiling, floor finishes, and final snagging. Want to talk through that next?' },

        // Example 4: Simple edit command → just do it
        { role: 'user', content: 'change plasterboard crew demand to 3' },
        { role: 'assistant', content: '3 crews for plasterboard — makes sense for a hotel, there\'s a lot of ceiling detail work.\n\n```action\n{ "type": "updateSequence", "name": "2nd Fix", "tasks": [\n  { "name": "Plasterboard", "tradeCode": "PLAC", "durationDays": 4, "crewDemand": 3 },\n  { "name": "Electrical 2nd Fix", "tradeCode": "ELEC", "durationDays": 3, "crewDemand": 2 },\n  { "name": "Plumbing 2nd Fix", "tradeCode": "PLOMB", "durationDays": 3, "crewDemand": 1 },\n  { "name": "HVAC Terminals", "tradeCode": "CVC", "durationDays": 2, "crewDemand": 1 },\n  { "name": "Joinery", "tradeCode": "MENU", "durationDays": 3, "crewDemand": 1 },\n  { "name": "Fire Protection", "tradeCode": "FIRE", "durationDays": 2, "crewDemand": 1 }\n], "links": [\n  { "from": "Plasterboard", "to": "Electrical 2nd Fix", "type": "FS", "lagDays": 0 },\n  { "from": "Plasterboard", "to": "Plumbing 2nd Fix", "type": "FS", "lagDays": 0 },\n  { "from": "Plasterboard", "to": "HVAC Terminals", "type": "FS", "lagDays": 0 },\n  { "from": "Electrical 2nd Fix", "to": "Joinery", "type": "FS", "lagDays": 0 },\n  { "from": "Plumbing 2nd Fix", "to": "Joinery", "type": "FS", "lagDays": 0 },\n  { "from": "HVAC Terminals", "to": "Fire Protection", "type": "SS", "lagDays": 1 }\n] }\n```' },

        // Example 5: FACTUAL question → short, direct answer, NO lecture
        { role: 'user', content: 'which trades don\'t have tasks so I can delete them' },
        { role: 'assistant', content: 'These trades have no tasks assigned:\n- FIRE (Fire Protection)\n- NETT (Nettoyage)\n\nWant me to remove them?' },

        // Example 6: Update trade properties → use updateTrades (NOT addTrades)
        { role: 'user', content: 'set max crews to 20 for all trades' },
        { role: 'assistant', content: 'Updating all trades to 20 max crews:\n\n```action\n{ "type": "updateTrades", "items": [\n  { "code": "PLAC", "maxCrewsGlobal": 20 },\n  { "code": "ELEC", "maxCrewsGlobal": 20 },\n  { "code": "PLOMB", "maxCrewsGlobal": 20 },\n  { "code": "CVC", "maxCrewsGlobal": 20 },\n  { "code": "MENU", "maxCrewsGlobal": 20 }\n] }\n```' },

        // Example 7: Rename locations → use updateLocations (NOT remove+add)
        { role: 'user', content: 'can you rename packages to be like Package X - FL Y instead of just Package X' },
        { role: 'assistant', content: 'Renaming all packages to include the floor number:\n\n```action\n{ "type": "updateLocations", "items": [\n  { "name": "Floor 1 > Package 1", "newName": "Package 1 - FL 1" },\n  { "name": "Floor 1 > Package 2", "newName": "Package 2 - FL 1" },\n  { "name": "Floor 2 > Package 1", "newName": "Package 1 - FL 2" },\n  { "name": "Floor 2 > Package 2", "newName": "Package 2 - FL 2" }\n] }\n```' },

        // Example 8: Optimization question → discuss strategy, NO action block
        { role: 'user', content: 'the sequences are too linear, can we optimize with some lags to compress?' },
        { role: 'assistant', content: 'Absolutely — this is where real planning expertise makes a big difference. Right now everything is FS lag 0 (fully sequential), which is the safest but slowest approach. Let me analyze what we can compress.\n\nLooking at the 2nd Fix sequence, there are several opportunities:\n\n**1. Parallel MEP trades after plasterboard:**\nElec, Plumb, and HVAC can all start right after plasterboard — and they already do (all FS from Plasterboard). But right now Elec and Plumb are independent, and Joinery waits for BOTH to finish. We could stagger them with SS links so they overlap more tightly. For example, if a plumber enters a room 1 day after the electrician, they won\'t conflict — different working heights and areas.\n\n**2. Negative lags (fast-tracking):**\nSince these tasks happen room-by-room in a hotel, we can use negative lags. For example, the electrician can start in rooms where plasterboard is already finished, even while the plasterer is still working in other rooms. An FS lag of -2 on a 4-day plasterboard task means the electrician starts after 2 days instead of 4.\n\n**3. Joinery overlap:**\nJoinery (doors, wardrobes) doesn\'t fully conflict with plumbing — a joiner hanging doors doesn\'t interfere with a plumber connecting taps in the bathroom. We could change the Plumb → Joinery link from FS lag 0 to FS lag -1, gaining a day.\n\n**Realistic compression for this sequence:**\n- Current total (linear): ~17 days through the critical path\n- Optimized (with overlaps): ~12-13 days\n- That\'s about a 25-30% compression, which is typical for well-planned hotel projects\n\nWant me to apply these optimizations? I\'ll update the links — same tasks, just smarter dependency relationships.' },

        // Example 9: User confirms optimization → apply with updateSequence
        { role: 'user', content: 'yes go ahead optimize it' },
        { role: 'assistant', content: 'Compressing the 2nd Fix with overlapping dependencies:\n\n```action\n{ "type": "updateSequence", "name": "2nd Fix", "tasks": [\n  { "name": "Plasterboard", "tradeCode": "PLAC", "durationDays": 4, "crewDemand": 3 },\n  { "name": "Electrical 2nd Fix", "tradeCode": "ELEC", "durationDays": 3, "crewDemand": 2 },\n  { "name": "Plumbing 2nd Fix", "tradeCode": "PLOMB", "durationDays": 3, "crewDemand": 1 },\n  { "name": "HVAC Terminals", "tradeCode": "CVC", "durationDays": 2, "crewDemand": 1 },\n  { "name": "Joinery", "tradeCode": "MENU", "durationDays": 3, "crewDemand": 1 },\n  { "name": "Fire Protection", "tradeCode": "FIRE", "durationDays": 2, "crewDemand": 1 }\n], "links": [\n  { "from": "Plasterboard", "to": "Electrical 2nd Fix", "type": "FS", "lagDays": -2 },\n  { "from": "Plasterboard", "to": "Plumbing 2nd Fix", "type": "FS", "lagDays": -1 },\n  { "from": "Plasterboard", "to": "HVAC Terminals", "type": "FS", "lagDays": -1 },\n  { "from": "Electrical 2nd Fix", "to": "Joinery", "type": "FS", "lagDays": -1 },\n  { "from": "Plumbing 2nd Fix", "to": "Joinery", "type": "FS", "lagDays": -1 },\n  { "from": "HVAC Terminals", "to": "Fire Protection", "type": "SS", "lagDays": 1 }\n] }\n```\n\nKey changes: Plasterboard → Elec now has FS lag -2 (electrician starts when plasterboard is halfway done), MEP trades overlap after plasterboard, and Joinery starts 1 day before Elec/Plumb finish. Should we optimize the other sequences too?' },
      );

      // Include recent history (last 20 messages to stay within token limits)
      const recentMessages = [...messages.slice(-20), userMsg];
      for (const msg of recentMessages) {
        apiMessages.push({ role: msg.role, content: msg.content });
      }

      // ── Detect message type and inject context-aware reminder ──
      const userIsPoliteCommand = isPoliteCommand(text);
      const userIsAskingQuestion = !userIsPoliteCommand && isUserQuestion(text);
      const userIsAskingWhatsNext = isWhatsNext(text);
      const userIsGivingDirective = isDirective(text) || userIsPoliteCommand;
      const userWantsOptimization = isOptimizationRequest(text);

      // Detect project phase for code-level enforcement
      const hasMultiplePrograms = project.programs.length >= 2;
      const hasHandoffs = project.programHandoffs.length > 0;
      const needsHandoffs = hasMultiplePrograms && !hasHandoffs;

      // ── PHASE ENFORCEMENT: Handoffs ALWAYS take priority over message-type reminders ──
      // This fires REGARDLESS of message type (question, directive, what's next, etc.)
      // because GPT keeps ignoring health check warnings and jumping to trains
      if (needsHandoffs) {
        const progList = project.programs.map(p => {
          const locCount = p.locationPathIds.length;
          return `"${p.name}" (${locCount} locations)`;
        }).join(', ');

        apiMessages.push({
          role: 'system',
          content: `⚠⚠⚠ MANDATORY PHASE GATE — PROGRAM HANDOFFS REQUIRED ⚠⚠⚠

You are BLOCKED at STEP 4 — PROGRAM HANDOFFS. There are ${project.programs.length} programs but ZERO handoffs.

THE WORD "TRAIN" MUST NOT APPEAR IN YOUR RESPONSE. Not even as a future step.

YOU MUST:
1. Focus EXCLUSIVELY on program handoffs
2. Identify which program pairs need handoffs (e.g. 1st Fix → 2nd Fix → 3rd Fix)
3. ${userIsAskingQuestion ? 'Since the user asked a question, explain what handoffs are and which ones are needed for their project. Then ask if they want you to create them.' : 'Produce addHandoff action blocks — one per shared location, using hierarchical names like "Floor 1 > Package 1"'}
4. Do NOT mention trains, do NOT mention Step 5, do NOT discuss what comes after handoffs

Programs: ${progList}

A handoff = "Program A must finish at Location X before Program B can start at Location X"
Typical: 1st Fix → 2nd Fix: FS lag 0 at each shared location.`,
        });
      } else if (userWantsOptimization && !userIsGivingDirective) {
        // Optimization discussion — explain what can be compressed, then ask for confirmation
        apiMessages.push({
          role: 'system',
          content: 'CRITICAL REMINDER: The user wants to OPTIMIZE the schedule by adjusting dependency lags. You MUST:\n1. Look at the CURRENT sequences and their dependency links shown in the project state above\n2. Analyze which tasks can overlap — explain SPECIFICALLY for each link why it can or cannot be compressed\n3. Suggest concrete lag values (e.g. "Plasterboard → Elec: FS lag -2 because electrician can start in completed rooms")\n4. Estimate the compression (e.g. "linear: 17 days → optimized: 12 days = 30% reduction")\n5. DISCUSS first — do NOT produce action blocks yet. Wait for the user to confirm which optimizations they want.\n6. Consider safety constraints — some overlaps are dangerous or impractical\n7. Use your 20+ years of construction planning experience to advise on realistic overlaps\n\nThis is an EXPERT ADVISORY conversation. Give a thorough analysis, then ask if they want you to apply the changes.',
        });
      } else if (userIsAskingQuestion) {
        const isFact = isFactualQuestion(text);
        if (isFact) {
          // FACTUAL question — short direct answer, no essays
          apiMessages.push({
            role: 'system',
            content: 'CRITICAL REMINDER: The user asked a FACTUAL question — they want specific data, a list, or a direct answer.\n\nYou MUST:\n1. Answer DIRECTLY and CONCISELY — just give them the information they asked for\n2. If they asked "which trades don\'t have tasks" → just LIST those trades, nothing more\n3. If they asked "how many X" → give the NUMBER and a brief list\n4. Do NOT produce any ```action blocks\n5. Do NOT give unsolicited advice, lectures, or lengthy explanations\n6. Do NOT explain what each trade does or suggest what to do about it\n7. Keep your response SHORT — ideally under 5 lines\n8. If relevant, end with ONE brief question like "Want me to remove the unused ones?"\n\nBe a helpful colleague who answers the question, not a professor giving a lecture.',
          });
        } else {
          // ADVISORY question — deep expert answer
          apiMessages.push({
            role: 'system',
            content: 'CRITICAL REMINDER: The user just asked an ADVISORY question — they want your expert opinion.\n\nYou MUST:\n1. Answer with DEEP construction expertise — explain the reasoning, share real-world knowledge, discuss trade-offs\n2. Do NOT produce any ```action blocks — ZERO action blocks in your response\n3. Give a substantial answer (at least 3-4 paragraphs) — like a senior colleague explaining over coffee\n4. Mention specific trades, typical durations, crew sizes, and dependencies relevant to their question\n5. Consider their building type (residential, hotel, commercial) and tailor your advice\n6. End by asking if they want you to create something based on your advice\n\nYou are a 20-year veteran planner. Show your expertise. Do NOT be generic or shallow.',
          });
        }
      } else if (userIsGivingDirective) {
        apiMessages.push({
          role: 'system',
          content: 'REMINDER: The user just gave a DIRECTIVE — they have already decided what they want changed. Do NOT write a long essay explaining why it\'s a good idea (they already decided). Instead:\n1. Brief acknowledgment (1 sentence max)\n2. Produce ALL the action blocks needed to accomplish the change\n3. If restructuring locations (e.g. replacing rooms with packages), include BOTH removeLocations AND addLocations\n4. Apply the change to ALL relevant items (all floors, all areas), not just one as an example\nBe concise. Act, don\'t lecture.',
        });
      } else if (userIsAskingWhatsNext) {
        apiMessages.push({
          role: 'system',
          content: `REMINDER: The user asked "what's next". Check the PROJECT HEALTH CHECK warnings above. If there are warnings, address the FIRST warning — do NOT skip to a later phase.

PHASE ORDER: Locations → Sequences → Programs → HANDOFFS → Trains.

If handoffs are missing (multiple programs exist but no handoffs): your ONLY next step is to create handoffs. Do NOT mention trains.
If programs are missing: your ONLY next step is to create programs. Do NOT mention handoffs or trains.

Address ONE phase at a time. Produce the action blocks for the CURRENT phase only.`,
        });
      }

      let result = await sendChatCompletion(apiMessages, apiKey);

      // Auto-retry: if GPT claims it did something but produced no action block, nudge it
      // (Only for non-question messages — questions shouldn't have action blocks)
      if (!userIsAskingQuestion && !result.error && parseActions(result.content).length === 0 && looksLikeActionClaim(result.content)) {
        apiMessages.push({ role: 'assistant', content: result.content });
        apiMessages.push({ role: 'user', content: NUDGE_MESSAGE });
        result = await sendChatCompletion(apiMessages, apiKey);
      }

      if (result.error) {
        setMessages(prev => [...prev, {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: result.error!,
          timestamp: new Date().toISOString(),
          error: true,
        }]);
      } else {
        // Parse actions and strip them from display text
        let actions = parseActions(result.content);

        // CODE-LEVEL ENFORCEMENT: If user asked a question, STRIP all action blocks
        // GPT keeps ignoring prompt instructions, so we enforce it here
        if (userIsAskingQuestion && actions.length > 0) {
          console.warn('[ChatContext] Stripped action blocks from question response — GPT ignored instructions');
          actions = [];
        }

        // CODE-LEVEL ENFORCEMENT: If handoffs are needed, STRIP any addTrain actions
        // AND strip train-related paragraphs from the response text
        // GPT keeps jumping to trains before handoffs are done
        if (needsHandoffs) {
          if (actions.length > 0) {
            const trainActions = actions.filter(a => a.type === 'addTrain');
            if (trainActions.length > 0) {
              console.warn(`[ChatContext] Stripped ${trainActions.length} addTrain action(s) — handoffs must be created first`);
              actions = actions.filter(a => a.type !== 'addTrain');
            }
          }
          // Strip paragraphs that discuss trains from the display text
          result.content = result.content
            .split('\n')
            .filter(line => !/\b(takt\s*)?train/i.test(line) || /handoff/i.test(line))
            .join('\n')
            .replace(/\n{3,}/g, '\n\n') // Clean up extra blank lines
            .trim();
        }

        // AUTO-EXPAND: If GPT only restructured one floor, replicate to all matching floors
        if (actions.length > 0) {
          actions = expandLocationRestructuring(actions, project);
        }

        const displayContent = actions.length > 0
          ? stripActionBlocks(result.content)
          : stripActionBlocks(result.content) || result.content;

        setMessages(prev => [...prev, {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: displayContent,
          timestamp: new Date().toISOString(),
          actions: actions.length > 0 ? actions : undefined,
        }]);
      }
    } catch {
      setMessages(prev => [...prev, {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: 'Something went wrong. Please try again.',
        timestamp: new Date().toISOString(),
        error: true,
      }]);
    } finally {
      setIsLoading(false);
    }
  }, [messages]);

  const confirmActions = useCallback((
    messageId: string,
    project: Project,
    saveProject: (p: Project) => void,
  ) => {
    setMessages(prev => {
      const idx = prev.findIndex(m => m.id === messageId);
      if (idx === -1) return prev;
      const msg = prev[idx];
      if (!msg.actions || msg.actionsConfirmed !== undefined) return prev;

      // Apply all actions sequentially
      let current = project;
      const errors: string[] = [];

      for (const action of msg.actions) {
        const result = applyAction(current, action);
        if (result.error) {
          errors.push(`${describeAction(action)}: ${result.error}`);
        } else {
          current = result.project;
        }
      }

      // Save the updated project
      saveProject(current);

      // Mark message as confirmed
      const updated = [...prev];
      updated[idx] = { ...msg, actionsConfirmed: true };

      // If there were errors, add a follow-up message
      if (errors.length > 0) {
        updated.push({
          id: crypto.randomUUID(),
          role: 'assistant',
          content: `Some actions had issues:\n${errors.join('\n')}`,
          timestamp: new Date().toISOString(),
          error: true,
        });
      }

      return updated;
    });
  }, []);

  const rejectActions = useCallback((messageId: string) => {
    setMessages(prev => {
      const idx = prev.findIndex(m => m.id === messageId);
      if (idx === -1) return prev;
      const updated = [...prev];
      updated[idx] = { ...prev[idx], actionsConfirmed: false };
      return updated;
    });
  }, []);

  const clearHistory = useCallback(() => {
    setMessages([]);
  }, []);

  return (
    <ChatCtx.Provider value={{
      messages, isOpen, isLoading,
      toggleOpen, setIsOpen,
      sendMessage, confirmActions, rejectActions, clearHistory,
    }}>
      {children}
    </ChatCtx.Provider>
  );
}
