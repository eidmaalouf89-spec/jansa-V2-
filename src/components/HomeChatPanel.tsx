// src/components/HomeChatPanel.tsx
// Self-contained chat panel for the ProjectsPage (home level).
// Creates projects rather than modifying them.

import { useRef, useEffect, useState, useCallback } from 'react';
import { ChatMessage as ChatMessageComponent } from './ChatMessage';
import { ChatInput } from './ChatInput';
import {
  hasApiKey, getApiKey, setApiKey, clearApiKey, testApiKey,
  AVAILABLE_MODELS, getSelectedModel, setSelectedModel,
  sendChatCompletion,
  type ChatMessage as APIChatMessage,
} from '../services/openaiService';
import { buildHomeSystemPrompt } from '../services/homeSystemPrompt';
import {
  parseHomeActions, stripHomeActionBlocks, describeHomeAction, applyHomeAction,
  type HomeAction,
} from '../services/homeActionService';
import type { Project } from '../core/model';
import type { DisplayMessage } from '../context/ChatContext';

// ─── Helpers ─────────────────────────────────────────────────────────────────

const ACTION_CLAIM_PATTERNS = /\b(i('ve| have| will) (removed|added|created|updated|deleted|modified|set|changed)|done|completed|successfully|here('s| is) (the|your)|let me (remove|add|create|update|delete))\b/i;

function looksLikeActionClaim(text: string): boolean {
  return ACTION_CLAIM_PATTERNS.test(text);
}

const NUDGE_MESSAGE = 'You said you would do something but didn\'t include an ```action block. Nothing happens without one. Please output the ```action block with the correct JSON now.';
import type { ProjectAction } from '../services/actionService';

// ─── Storage ────────────────────────────────────────────────────────────────

const HOME_CHAT_KEY = 'takt_chat_home';

function loadHomeMessages(): DisplayMessage[] {
  try {
    const raw = localStorage.getItem(HOME_CHAT_KEY);
    return raw ? JSON.parse(raw) as DisplayMessage[] : [];
  } catch { return []; }
}

function saveHomeMessages(messages: DisplayMessage[]): void {
  try {
    localStorage.setItem(HOME_CHAT_KEY, JSON.stringify(messages.slice(-100)));
  } catch { /* ignore */ }
}

// ─── Component ──────────────────────────────────────────────────────────────

interface HomeChatPanelProps {
  projects: Project[];
  onProjectCreated: (project: Project) => void;
}

export function HomeChatPanel({ projects, onProjectCreated }: HomeChatPanelProps) {
  const [messages, setMessages] = useState<DisplayMessage[]>(loadHomeMessages);
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // We store home actions separately since they're not ProjectAction type
  const [homeActionsMap] = useState<Map<string, HomeAction[]>>(() => new Map());

  useEffect(() => { saveHomeMessages(messages); }, [messages]);
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  const toggleOpen = useCallback(() => setIsOpen(v => !v), []);

  const handleSend = useCallback(async (text: string) => {
    const apiKey = getApiKey();
    if (!apiKey) {
      setMessages(prev => [...prev, {
        id: crypto.randomUUID(), role: 'assistant',
        content: 'Please set your OpenAI API key first. Click the key icon in the chat header.',
        timestamp: new Date().toISOString(), error: true,
      }]);
      return;
    }

    const userMsg: DisplayMessage = {
      id: crypto.randomUUID(), role: 'user', content: text,
      timestamp: new Date().toISOString(),
    };
    setMessages(prev => [...prev, userMsg]);
    setIsLoading(true);

    try {
      const systemPrompt = buildHomeSystemPrompt(projects);
      const apiMessages: APIChatMessage[] = [
        { role: 'system', content: systemPrompt },
      ];

      // Few-shot example — locations only, no trades/sequences/programs/trains
      apiMessages.push(
        { role: 'user', content: 'Create a project for a 3-apartment building' },
        { role: 'assistant', content: 'I\'ll create the project with the location hierarchy.\n\n```action\n{\n  "type": "createProject",\n  "name": "3-Apartment Building",\n  "startDate": "2025-06-01",\n  "taktTimeDays": 5,\n  "locations": [\n    { "name": "Building", "code": "BLDG" },\n    { "name": "Apt 1", "code": "AP1", "parentName": "Building" },\n    { "name": "Apt 2", "code": "AP2", "parentName": "Building" },\n    { "name": "Apt 3", "code": "AP3", "parentName": "Building" }\n  ]\n}\n```\n\nOnce created, open the project to define your work sequences, trades, programs, and trains.' },
      );

      const recent = [...messages.slice(-20), userMsg];
      for (const msg of recent) {
        apiMessages.push({ role: msg.role, content: msg.content });
      }

      let result = await sendChatCompletion(apiMessages, apiKey);

      // Auto-retry: if GPT claims it did something but produced no action block, nudge it
      if (!result.error && parseHomeActions(result.content).length === 0 && looksLikeActionClaim(result.content)) {
        apiMessages.push({ role: 'assistant', content: result.content });
        apiMessages.push({ role: 'user', content: NUDGE_MESSAGE });
        result = await sendChatCompletion(apiMessages, apiKey);
      }

      if (result.error) {
        setMessages(prev => [...prev, {
          id: crypto.randomUUID(), role: 'assistant',
          content: result.error!, timestamp: new Date().toISOString(), error: true,
        }]);
      } else {
        const homeActions = parseHomeActions(result.content);
        const displayContent = homeActions.length > 0
          ? stripHomeActionBlocks(result.content)
          : result.content;

        const msgId = crypto.randomUUID();

        // Store home actions for this message ID so we can apply them on confirm
        if (homeActions.length > 0) {
          homeActionsMap.set(msgId, homeActions);
        }

        // Convert to DisplayMessage with fake ProjectAction[] for the UI
        const fakeActions: ProjectAction[] | undefined = homeActions.length > 0
          ? homeActions.map(ha => ({
              type: 'modifyProject' as const,
              name: describeHomeAction(ha),
            }))
          : undefined;

        setMessages(prev => [...prev, {
          id: msgId, role: 'assistant',
          content: displayContent, timestamp: new Date().toISOString(),
          actions: fakeActions,
        }]);
      }
    } catch {
      setMessages(prev => [...prev, {
        id: crypto.randomUUID(), role: 'assistant',
        content: 'Something went wrong. Please try again.',
        timestamp: new Date().toISOString(), error: true,
      }]);
    } finally {
      setIsLoading(false);
    }
  }, [messages, projects, homeActionsMap]);

  const handleConfirm = useCallback((messageId: string) => {
    const homeActions = homeActionsMap.get(messageId);
    if (!homeActions || homeActions.length === 0) return;

    const errors: string[] = [];
    for (const action of homeActions) {
      const result = applyHomeAction(action);
      if (result.error) {
        errors.push(result.error);
      }
      // Notify parent to persist and refresh
      onProjectCreated(result.project);
    }

    setMessages(prev => {
      const idx = prev.findIndex(m => m.id === messageId);
      if (idx === -1) return prev;
      const updated = [...prev];
      updated[idx] = { ...prev[idx], actionsConfirmed: true };
      if (errors.length > 0) {
        updated.push({
          id: crypto.randomUUID(), role: 'assistant',
          content: `Created with issues: ${errors.join(', ')}`,
          timestamp: new Date().toISOString(), error: true,
        });
      }
      return updated;
    });
  }, [homeActionsMap, onProjectCreated]);

  const handleReject = useCallback((messageId: string) => {
    setMessages(prev => {
      const idx = prev.findIndex(m => m.id === messageId);
      if (idx === -1) return prev;
      const updated = [...prev];
      updated[idx] = { ...prev[idx], actionsConfirmed: false };
      return updated;
    });
  }, []);

  const clearHistory = useCallback(() => setMessages([]), []);

  // Override describeAction for home-level display
  const messagesWithHomeDescriptions = messages.map(msg => {
    if (!msg.actions || msg.actionsConfirmed !== undefined) return msg;
    const homeActions = homeActionsMap.get(msg.id);
    if (!homeActions) return msg;
    // Replace fake actions with proper descriptions
    return {
      ...msg,
      actions: homeActions.map(ha => ({
        type: 'addLocations' as const,
        items: [{ name: describeHomeAction(ha) }],
      })),
    };
  });

  return (
    <>
      {/* Toggle button */}
      <button
        onClick={toggleOpen}
        style={{ ...s.toggleBtn, ...(isOpen ? s.toggleBtnActive : {}) }}
        aria-label={isOpen ? 'Close AI assistant' : 'Open AI assistant'}
        title="AI Assistant"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
      </button>

      {/* Sidebar panel */}
      <div style={{ ...s.panel, transform: isOpen ? 'translateX(0)' : 'translateX(100%)' }}>
        {/* Header */}
        <div style={s.header}>
          <div style={s.headerLeft}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <path d="M8 14s1.5 2 4 2 4-2 4-2" />
              <line x1="9" y1="9" x2="9.01" y2="9" />
              <line x1="15" y1="9" x2="15.01" y2="9" />
            </svg>
            <span style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>AI Assistant — Projects</span>
          </div>
          <div style={s.headerActions}>
            <button onClick={() => setShowSettings(v => !v)} style={s.iconBtn} title="Settings">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
              </svg>
            </button>
            <button onClick={clearHistory} style={s.iconBtn} title="Clear">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              </svg>
            </button>
            <button onClick={toggleOpen} style={s.iconBtn} title="Close">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        </div>

        {showSettings && <HomeApiSettings onClose={() => setShowSettings(false)} />}

        {/* Messages */}
        <div style={s.messages}>
          {messagesWithHomeDescriptions.length === 0 && !isLoading && (
            <div style={s.emptyState}>
              <p style={s.emptyTitle}>Project Planning Assistant</p>
              <p style={s.emptyText}>
                Describe your construction project and I'll help you create it with the right locations, trades, and sequences.
              </p>
              {!hasApiKey() && (
                <button onClick={() => setShowSettings(true)} style={s.setupBtn}>
                  Set up API Key to get started
                </button>
              )}
            </div>
          )}

          {messagesWithHomeDescriptions.map(msg => (
            <ChatMessageComponent
              key={msg.id}
              message={msg}
              onConfirmActions={handleConfirm}
              onRejectActions={handleReject}
            />
          ))}

          {isLoading && (
            <div style={s.loadingRow}>
              <div style={s.loadingBubble}>...</div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        <ChatInput onSend={handleSend} disabled={isLoading} placeholder="Describe your project..." />
      </div>
    </>
  );
}

// ─── Reusable API Key Settings ──────────────────────────────────────────────

function HomeApiSettings({ onClose }: { onClose: () => void }) {
  const [key, setKey] = useState(getApiKey() || '');
  const [model, setModel] = useState(getSelectedModel());
  const [testing, setTesting] = useState(false);
  const [status, setStatus] = useState<'idle' | 'valid' | 'invalid'>('idle');

  return (
    <div style={s.settings}>
      <div style={s.settingsLabel}>OpenAI API Key</div>
      <input
        type="password"
        value={key}
        onChange={e => { setKey(e.target.value); setStatus('idle'); }}
        placeholder="sk-..."
        style={s.settingsInput}
      />
      <div style={{ ...s.settingsLabel, marginTop: 10 }}>Model</div>
      <select value={model} onChange={e => { setModel(e.target.value); setSelectedModel(e.target.value); }} style={s.settingsSelect}>
        {AVAILABLE_MODELS.map(m => (
          <option key={m.id} value={m.id}>{m.label} — {m.description}</option>
        ))}
      </select>
      <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
        <button onClick={async () => {
          if (!key.trim()) return;
          setTesting(true); setApiKey(key.trim()); setSelectedModel(model);
          const r = await testApiKey(key.trim());
          setStatus(r.valid ? 'valid' : 'invalid'); setTesting(false);
        }} disabled={testing || !key.trim()} style={s.settingsBtn}>
          {testing ? 'Testing...' : 'Test'}
        </button>
        <button onClick={() => { if (key.trim()) { setApiKey(key.trim()); setSelectedModel(model); onClose(); } }}
          disabled={!key.trim()} style={{ ...s.settingsBtn, background: 'var(--c-primary-600)', color: '#fff' }}>
          Save
        </button>
        <button onClick={() => { clearApiKey(); setKey(''); setStatus('idle'); }} style={s.settingsBtn}>Clear</button>
      </div>
      {status === 'valid' && <div style={{ color: '#16a34a', fontSize: 12, marginTop: 4 }}>Key valid</div>}
      {status === 'invalid' && <div style={{ color: '#dc2626', fontSize: 12, marginTop: 4 }}>Failed — try different model/key</div>}
    </div>
  );
}

// ─── Styles (same as ChatPanel) ─────────────────────────────────────────────

const s: Record<string, React.CSSProperties> = {
  toggleBtn: {
    position: 'fixed', bottom: 24, right: 24, zIndex: 200,
    width: 48, height: 48, borderRadius: '50%', border: 'none',
    background: 'var(--c-primary-600)', color: '#fff', cursor: 'pointer',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    boxShadow: '0 4px 12px rgba(0,0,0,0.15)', transition: 'all 200ms',
  },
  toggleBtnActive: { background: 'var(--c-gray-600)' },
  panel: {
    position: 'fixed', top: 0, right: 0, bottom: 0, width: 380, zIndex: 150,
    display: 'flex', flexDirection: 'column', background: 'var(--c-white)',
    borderLeft: '1px solid var(--c-gray-200)', boxShadow: '-4px 0 16px rgba(0,0,0,0.06)',
    transition: 'transform 250ms ease',
  },
  header: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    padding: '12px 16px', borderBottom: '1px solid var(--c-gray-200)', flexShrink: 0,
  },
  headerLeft: { display: 'flex', alignItems: 'center', gap: 8, color: 'var(--c-gray-800)' },
  headerActions: { display: 'flex', alignItems: 'center', gap: 4 },
  iconBtn: {
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    width: 28, height: 28, borderRadius: 'var(--radius-md)',
    border: 'none', background: 'transparent', color: 'var(--c-gray-500)', cursor: 'pointer',
  },
  messages: { flex: 1, overflowY: 'auto', paddingTop: 12, paddingBottom: 12 },
  emptyState: {
    display: 'flex', flexDirection: 'column', alignItems: 'center',
    justifyContent: 'center', padding: '40px 24px', textAlign: 'center',
  },
  emptyTitle: { fontWeight: 600, fontSize: 'var(--text-base)', color: 'var(--c-gray-700)', margin: '0 0 8px 0' },
  emptyText: { fontSize: 'var(--text-sm)', color: 'var(--c-gray-500)', lineHeight: 1.5, margin: 0 },
  setupBtn: {
    marginTop: 16, padding: '8px 16px', fontSize: 'var(--text-sm)', fontWeight: 600,
    border: '1px solid var(--c-primary-600)', borderRadius: 'var(--radius-md)',
    background: 'transparent', color: 'var(--c-primary-600)', cursor: 'pointer',
  },
  loadingRow: { display: 'flex', padding: '4px 16px' },
  loadingBubble: {
    background: 'var(--c-gray-100)', borderRadius: 12, padding: '10px 18px',
    fontSize: 24, letterSpacing: 4, color: 'var(--c-gray-400)', borderBottomLeftRadius: 4,
  },
  settings: { padding: '12px 16px', borderBottom: '1px solid var(--c-gray-200)', background: 'var(--c-gray-50)' },
  settingsLabel: { fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--c-gray-600)', marginBottom: 6 },
  settingsInput: {
    width: '100%', padding: '6px 10px', fontSize: 'var(--text-sm)',
    border: '1px solid var(--c-gray-300)', borderRadius: 'var(--radius-md)',
    outline: 'none', fontFamily: 'monospace', boxSizing: 'border-box',
  },
  settingsSelect: {
    width: '100%', padding: '6px 10px', fontSize: 'var(--text-sm)',
    border: '1px solid var(--c-gray-300)', borderRadius: 'var(--radius-md)',
    outline: 'none', background: 'var(--c-white)', color: 'var(--c-gray-800)',
  },
  settingsBtn: {
    padding: '5px 12px', fontSize: 'var(--text-xs)', fontWeight: 600,
    border: '1px solid var(--c-gray-300)', borderRadius: 'var(--radius-md)',
    background: 'var(--c-white)', color: 'var(--c-gray-600)', cursor: 'pointer',
  },
};
