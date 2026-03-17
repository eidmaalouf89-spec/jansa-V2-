// src/context/SandboxContext.tsx
// State provider for the Sandbox page — manages files, AI conversation, draft extractions, and step tracking.

import { createContext, useContext, useState, useCallback, useEffect, type ReactNode } from 'react';
import type { Project, SandboxFile, SandboxDraft, SandboxStep } from '../core/model';
import { createSandboxDraft } from '../core/model';
import { sendClaudeMessage, getClaudeApiKey, type ClaudeMessage } from '../services/claudeService';
import { buildSandboxSystemPrompt } from '../services/sandboxPrompt';
import { parseExtractions, applyExtractions, stripExtractionBlocks } from '../services/sandboxParser';
import { extractPdfText } from '../services/pdfExtractor';
import { storeFileData, loadAllFileData, removeFileData } from '../services/fileStore';
import { pdfToImages } from '../services/pdfToImage';

// ─── Types ──────────────────────────────────────────────────────────────────

export interface SandboxChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  error?: boolean;
  /** Tags extracted from AI response, e.g. ["Saved to Trades", "Noted 3 constraints"] */
  tags?: string[];
  /** Sections that were extracted from this message */
  extractions?: string[];
}

export const STEP_LABELS: Record<SandboxStep, string> = {
  1: 'Project Type',
  2: 'Extent of Works',
  3: 'Volumetric Analysis',
  4: 'Zone Detail',
  5: 'Technical Analysis',
  6: 'Delivery Method',
  7: 'Scope Details',
};

interface SandboxContextValue {
  // Files
  files: SandboxFile[];
  addFile: (file: File) => void;
  removeFile: (fileId: string) => void;
  updateFileAnnotation: (fileId: string, annotation: string) => void;

  // Chat
  messages: SandboxChatMessage[];
  isLoading: boolean;
  sendMessage: (text: string) => Promise<void>;
  clearChat: () => void;

  // Draft & Steps
  draft: SandboxDraft;
  updateDraft: (updater: (prev: SandboxDraft) => SandboxDraft) => void;
  currentStep: SandboxStep;
  setCurrentStep: (step: SandboxStep) => void;
  completedSteps: SandboxStep[];
  markStepComplete: (step: SandboxStep) => void;
}

const SandboxCtx = createContext<SandboxContextValue | null>(null);

export function useSandboxContext(): SandboxContextValue {
  const ctx = useContext(SandboxCtx);
  if (!ctx) throw new Error('useSandboxContext must be inside SandboxProvider');
  return ctx;
}

// ─── Storage Keys ───────────────────────────────────────────────────────────

function filesKey(projectId: string) { return `jansa_sandbox_files_${projectId}`; }
function chatKey(projectId: string) { return `jansa_sandbox_chat_${projectId}`; }
function draftKey(projectId: string) { return `jansa_sandbox_draft_${projectId}`; }
function stepKey(projectId: string) { return `jansa_sandbox_step_${projectId}`; }
function completedKey(projectId: string) { return `jansa_sandbox_completed_${projectId}`; }

function loadFiles(projectId: string): SandboxFile[] {
  try {
    const raw = localStorage.getItem(filesKey(projectId));
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

function saveFiles(projectId: string, files: SandboxFile[]) {
  try {
    const slim = files.map(f => ({ ...f, dataUrl: undefined }));
    localStorage.setItem(filesKey(projectId), JSON.stringify(slim));
  } catch { /* full */ }
}

function loadChat(projectId: string): SandboxChatMessage[] {
  try {
    const raw = localStorage.getItem(chatKey(projectId));
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

function saveChat(projectId: string, msgs: SandboxChatMessage[]) {
  try { localStorage.setItem(chatKey(projectId), JSON.stringify(msgs.slice(-60))); }
  catch { /* full */ }
}

function loadDraft(projectId: string): SandboxDraft {
  try {
    const raw = localStorage.getItem(draftKey(projectId));
    if (!raw) return createSandboxDraft();
    const parsed = JSON.parse(raw);
    // Ensure pendingNotes exists (backwards compat)
    if (!parsed.pendingNotes) {
      parsed.pendingNotes = { locations: [], trades: [], sequences: [], dates: [], constraints: [] };
    }
    return parsed;
  } catch { return createSandboxDraft(); }
}

function saveDraft(projectId: string, draft: SandboxDraft) {
  try { localStorage.setItem(draftKey(projectId), JSON.stringify(draft)); }
  catch { /* full */ }
}

function loadStep(projectId: string): SandboxStep {
  try {
    const raw = localStorage.getItem(stepKey(projectId));
    return raw ? (Number(raw) as SandboxStep) : 1;
  } catch { return 1; }
}

function saveStep(projectId: string, step: SandboxStep) {
  localStorage.setItem(stepKey(projectId), String(step));
}

function loadCompleted(projectId: string): SandboxStep[] {
  try {
    const raw = localStorage.getItem(completedKey(projectId));
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

function saveCompleted(projectId: string, completed: SandboxStep[]) {
  try { localStorage.setItem(completedKey(projectId), JSON.stringify(completed)); }
  catch { /* full */ }
}

// ─── File reader helpers ─────────────────────────────────────────────────────

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

// ─── Tag extraction from AI responses ────────────────────────────────────────

/** Extracts inline annotation tags like [Saved to Trades], [Noted 3 constraints — Step 5] */
function extractTags(content: string): string[] {
  const tagPattern = /\[(?:Saved to|Noted|Stored for|Tagged for|Found for)\s+[^\]]+\]/gi;
  const matches = content.match(tagPattern);
  return matches || [];
}

// ─── Provider ───────────────────────────────────────────────────────────────

export function SandboxProvider({
  projectId,
  project,
  children,
}: {
  projectId: string;
  project: Project;
  children: ReactNode;
}) {
  const [files, setFiles] = useState<SandboxFile[]>(() => loadFiles(projectId));
  const [messages, setMessages] = useState<SandboxChatMessage[]>(() => loadChat(projectId));
  const [isLoading, setIsLoading] = useState(false);
  const [draft, setDraft] = useState<SandboxDraft>(() => loadDraft(projectId));
  const [currentStep, setCurrentStepState] = useState<SandboxStep>(() => loadStep(projectId));
  const [completedSteps, setCompletedSteps] = useState<SandboxStep[]>(() => loadCompleted(projectId));

  // Persist on changes
  useEffect(() => { saveFiles(projectId, files); }, [files, projectId]);
  useEffect(() => { saveChat(projectId, messages); }, [messages, projectId]);
  useEffect(() => { saveDraft(projectId, draft); }, [draft, projectId]);
  useEffect(() => { saveStep(projectId, currentStep); }, [currentStep, projectId]);
  useEffect(() => { saveCompleted(projectId, completedSteps); }, [completedSteps, projectId]);

  // Restore dataUrl from IndexedDB on mount (localStorage strips it to save space)
  useEffect(() => {
    loadAllFileData(projectId).then(dataMap => {
      if (dataMap.size === 0) return;
      setFiles(prev => prev.map(f => {
        if (!f.dataUrl && dataMap.has(f.id)) {
          return { ...f, dataUrl: dataMap.get(f.id) };
        }
        return f;
      }));
    });
  }, [projectId]);

  // ── Step management ────────────────────────────────────────────────────────

  const setCurrentStep = useCallback((step: SandboxStep) => {
    setCurrentStepState(step);
  }, []);

  const markStepComplete = useCallback((step: SandboxStep) => {
    setCompletedSteps(prev => {
      if (prev.includes(step)) return prev;
      return [...prev, step].sort();
    });
    // Auto-advance to next incomplete step
    if (step < 7) {
      const nextStep = (step + 1) as SandboxStep;
      setCurrentStepState(nextStep);
    }
  }, []);

  // ── Draft update ───────────────────────────────────────────────────────────

  const updateDraft = useCallback((updater: (prev: SandboxDraft) => SandboxDraft) => {
    setDraft(prev => updater(prev));
  }, []);

  // ── Add file ──────────────────────────────────────────────────────────────

  const addFile = useCallback((file: File) => {
    const id = crypto.randomUUID();
    const entry: SandboxFile = {
      id,
      name: file.name,
      type: file.type,
      size: file.size,
      status: 'reading',
      uploadedAt: new Date().toISOString(),
    };

    setFiles(prev => [...prev, entry]);

    (async () => {
      try {
        let textContent: string | undefined;
        let dataUrl: string | undefined;

        if (
          file.type.startsWith('text/') ||
          file.name.endsWith('.csv') ||
          file.name.endsWith('.txt') ||
          file.name.endsWith('.xml')
        ) {
          textContent = await readFileAsText(file);
        }

        if (file.type.startsWith('image/')) {
          dataUrl = await readFileAsDataUrl(file);
        }

        if (file.type === 'application/pdf') {
          dataUrl = await readFileAsDataUrl(file);
          // Try to extract text from PDF
          const pdfText = await extractPdfText(file);
          if (pdfText && pdfText.trim().length > 50) {
            textContent = pdfText;
          } else {
            // Scanned/image PDF — no extractable text, will rely on vision
            textContent = '[Scanned PDF — no extractable text. Floor plan will be analyzed via image vision when sent to AI.]';
          }
        }

        // Persist dataUrl in IndexedDB (survives page reloads, unlike localStorage)
        if (dataUrl) {
          storeFileData(projectId, id, dataUrl).catch(() => {});
        }

        setFiles(prev => prev.map(f =>
          f.id === id ? { ...f, status: 'done' as const, textContent, dataUrl } : f
        ));
      } catch {
        setFiles(prev => prev.map(f =>
          f.id === id ? { ...f, status: 'error' as const } : f
        ));
      }
    })();
  }, [projectId]);

  // ── Remove file ───────────────────────────────────────────────────────────

  const removeFile = useCallback((fileId: string) => {
    setFiles(prev => prev.filter(f => f.id !== fileId));
    removeFileData(projectId, fileId).catch(() => {});
  }, [projectId]);

  // ── Update annotation ─────────────────────────────────────────────────────

  const updateFileAnnotation = useCallback((fileId: string, annotation: string) => {
    setFiles(prev => prev.map(f =>
      f.id === fileId ? { ...f, annotation } : f
    ));
  }, []);

  // ── Send chat message ─────────────────────────────────────────────────────

  const sendMessage = useCallback(async (text: string) => {
    const apiKey = getClaudeApiKey();
    if (!apiKey) {
      setMessages(prev => [...prev, {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: 'Please set your Claude API key first. Click the key icon in the header.',
        timestamp: new Date().toISOString(),
        error: true,
      }]);
      return;
    }

    const userMsg: SandboxChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: text,
      timestamp: new Date().toISOString(),
    };
    setMessages(prev => [...prev, userMsg]);
    setIsLoading(true);

    try {
      const systemPrompt = buildSandboxSystemPrompt(project, files, draft, currentStep, completedSteps);

      const apiMessages: ClaudeMessage[] = [];
      const recentMessages = [...messages.slice(-20), userMsg];
      for (const msg of recentMessages) {
        apiMessages.push({ role: msg.role, content: msg.content });
      }

      // Attach image/PDF content to the last user message for vision analysis.
      // Only attach when: first message, or user mentions relevant keywords
      const shouldAttachImages = messages.length === 0 ||
        /\b(plan|image|floor|look|analy[sz]e|see|read|photo|drawing|scan|pdf|document|show|view)\b/i.test(text);

      if (shouldAttachImages && apiMessages.length > 0) {
        const lastMsg = apiMessages[apiMessages.length - 1];
        if (lastMsg.role === 'user') {
          const contentBlocks: import('../services/claudeService').ClaudeContentBlock[] = [
            { type: 'text', text: typeof lastMsg.content === 'string' ? lastMsg.content : '' },
          ];

          // Attach direct image files
          const imageFiles = files.filter(f =>
            f.status === 'done' && f.dataUrl && f.type.startsWith('image/')
          );
          for (const imgFile of imageFiles) {
            if (!imgFile.dataUrl) continue;
            const match = imgFile.dataUrl.match(/^data:([^;]+);base64,(.+)$/);
            if (match && match[1].startsWith('image/')) {
              contentBlocks.push({
                type: 'image',
                source: { type: 'base64', media_type: match[1], data: match[2] },
              });
            }
          }

          // Render PDF pages to images for vision analysis (max 3 PDFs, 2 pages each to stay within limits)
          const pdfFiles = files.filter(f =>
            f.status === 'done' && f.dataUrl && f.type === 'application/pdf'
          );
          // Limit total vision content to avoid hitting API size limits
          const maxPdfs = Math.min(pdfFiles.length, 3);
          for (let i = 0; i < maxPdfs; i++) {
            const pf = pdfFiles[i];
            if (!pf.dataUrl) continue;
            try {
              const pageImages = await pdfToImages(pf.dataUrl, 2, 1.2);
              for (const pi of pageImages) {
                contentBlocks.push({
                  type: 'image',
                  source: { type: 'base64', media_type: pi.mediaType, data: pi.base64Data },
                });
              }
            } catch {
              // Skip this PDF silently
            }
          }

          if (contentBlocks.length > 1) {
            lastMsg.content = contentBlocks;
          }
        }
      }

      const result = await sendClaudeMessage(systemPrompt, apiMessages, apiKey);

      if (result.error) {
        setMessages(prev => [...prev, {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: result.error!,
          timestamp: new Date().toISOString(),
          error: true,
        }]);
      } else {
        // Parse structured extraction blocks from the response
        const extractions = parseExtractions(result.content);
        if (extractions.length > 0) {
          // Apply extractions to draft
          setDraft(prev => applyExtractions(prev, extractions));
        }

        // Strip JSON blocks from displayed content, keep conversational text
        const displayContent = stripExtractionBlocks(result.content);
        const tags = extractTags(displayContent);

        setMessages(prev => [...prev, {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: displayContent,
          timestamp: new Date().toISOString(),
          tags: tags.length > 0 ? tags : undefined,
          extractions: extractions.length > 0 ? extractions.map(e => e.section) : undefined,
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
  }, [messages, project, files, draft, currentStep, completedSteps]);

  // ── Clear chat ────────────────────────────────────────────────────────────

  const clearChat = useCallback(() => { setMessages([]); }, []);

  return (
    <SandboxCtx.Provider value={{
      files, addFile, removeFile, updateFileAnnotation,
      messages, isLoading, sendMessage, clearChat,
      draft, updateDraft,
      currentStep, setCurrentStep, completedSteps, markStepComplete,
    }}>
      {children}
    </SandboxCtx.Provider>
  );
}
