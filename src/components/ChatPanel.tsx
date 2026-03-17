// src/components/ChatPanel.tsx
// Collapsible right sidebar chat panel with API key setup

import { useRef, useEffect, useState, useCallback } from 'react';
import { useChatContext } from '../context/ChatContext';
import { useProjectContext } from '../context/ProjectContext';
import { ChatMessage } from './ChatMessage';
import { ChatInput } from './ChatInput';
import { hasApiKey, getApiKey, setApiKey, clearApiKey, testApiKey, AVAILABLE_MODELS, getSelectedModel, setSelectedModel } from '../services/openaiService';

export function ChatPanel() {
  const { messages, isOpen, isLoading, toggleOpen, sendMessage, confirmActions, rejectActions, clearHistory } = useChatContext();
  const { project, saveProject } = useProjectContext();
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const [showSettings, setShowSettings] = useState(false);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  const handleSend = useCallback((text: string) => {
    sendMessage(text, project);
  }, [sendMessage, project]);

  const handleConfirm = useCallback((messageId: string) => {
    confirmActions(messageId, project, saveProject);
  }, [confirmActions, project, saveProject]);

  const handleReject = useCallback((messageId: string) => {
    rejectActions(messageId);
  }, [rejectActions]);

  return (
    <>
      {/* Toggle button (floating, always visible on project pages) */}
      <button
        onClick={toggleOpen}
        style={{
          ...s.toggleBtn,
          ...(isOpen ? s.toggleBtnActive : {}),
        }}
        aria-label={isOpen ? 'Close AI assistant' : 'Open AI assistant'}
        title="AI Assistant"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
        {messages.length > 0 && !isOpen && (
          <span style={s.badge}>{messages.filter(m => m.role === 'assistant').length}</span>
        )}
      </button>

      {/* Sidebar panel */}
      <div style={{
        ...s.panel,
        transform: isOpen ? 'translateX(0)' : 'translateX(100%)',
      }}>
        {/* Header */}
        <div style={s.header}>
          <div style={s.headerLeft}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <path d="M8 14s1.5 2 4 2 4-2 4-2" />
              <line x1="9" y1="9" x2="9.01" y2="9" />
              <line x1="15" y1="9" x2="15.01" y2="9" />
            </svg>
            <span style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>AI Assistant</span>
          </div>
          <div style={s.headerActions}>
            <button
              onClick={() => setShowSettings(v => !v)}
              style={s.iconBtn}
              title="API Key Settings"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
              </svg>
            </button>
            <button
              onClick={clearHistory}
              style={s.iconBtn}
              title="Clear chat history"
            >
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

        {/* Settings panel (collapsible) */}
        {showSettings && (
          <ApiKeySettings onClose={() => setShowSettings(false)} />
        )}

        {/* Messages area */}
        <div style={s.messages}>
          {messages.length === 0 && !isLoading && (
            <div style={s.emptyState}>
              <div style={s.emptyIcon}>
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                </svg>
              </div>
              <p style={s.emptyTitle}>AI Planning Assistant</p>
              <p style={s.emptyText}>
                Describe your project and I'll help you set up locations, trades, sequences, and takt trains.
              </p>
              {!hasApiKey() && (
                <button
                  onClick={() => setShowSettings(true)}
                  style={s.setupBtn}
                >
                  Set up API Key to get started
                </button>
              )}
            </div>
          )}

          {messages.map(msg => (
            <ChatMessage
              key={msg.id}
              message={msg}
              onConfirmActions={handleConfirm}
              onRejectActions={handleReject}
            />
          ))}

          {isLoading && (
            <div style={s.loadingRow}>
              <div style={s.loadingBubble}>
                <span style={s.dot1}>.</span>
                <span style={s.dot2}>.</span>
                <span style={s.dot3}>.</span>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Input */}
        <ChatInput onSend={handleSend} disabled={isLoading} />
      </div>
    </>
  );
}

// ─── API Key Settings Sub-panel ─────────────────────────────────────────────

function ApiKeySettings({ onClose }: { onClose: () => void }) {
  const [key, setKey] = useState(getApiKey() || '');
  const [model, setModel] = useState(getSelectedModel());
  const [testing, setTesting] = useState(false);
  const [status, setStatus] = useState<'idle' | 'valid' | 'invalid'>('idle');
  const [showKey, setShowKey] = useState(false);

  const handleTest = async () => {
    if (!key.trim()) return;
    setTesting(true);
    setStatus('idle');
    setApiKey(key.trim());
    setSelectedModel(model);
    const result = await testApiKey(key.trim());
    setStatus(result.valid ? 'valid' : 'invalid');
    setTesting(false);
  };

  const handleClear = () => {
    clearApiKey();
    setKey('');
    setStatus('idle');
  };

  const handleSave = () => {
    if (key.trim()) {
      setApiKey(key.trim());
      setSelectedModel(model);
      onClose();
    }
  };

  const handleModelChange = (newModel: string) => {
    setModel(newModel);
    setSelectedModel(newModel);
  };

  return (
    <div style={s.settings}>
      {/* API Key */}
      <div style={s.settingsLabel}>OpenAI API Key</div>
      <div style={{ display: 'flex', gap: 6 }}>
        <input
          type={showKey ? 'text' : 'password'}
          value={key}
          onChange={e => { setKey(e.target.value); setStatus('idle'); }}
          placeholder="sk-..."
          style={s.settingsInput}
        />
        <button onClick={() => setShowKey(v => !v)} style={s.iconBtn} title={showKey ? 'Hide' : 'Show'}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            {showKey ? (
              <>
                <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                <line x1="1" y1="1" x2="23" y2="23" />
              </>
            ) : (
              <>
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                <circle cx="12" cy="12" r="3" />
              </>
            )}
          </svg>
        </button>
      </div>

      {/* Model Selector */}
      <div style={{ ...s.settingsLabel, marginTop: 10 }}>Model</div>
      <select
        value={model}
        onChange={e => handleModelChange(e.target.value)}
        style={s.settingsSelect}
      >
        {AVAILABLE_MODELS.map(m => (
          <option key={m.id} value={m.id}>
            {m.label} — {m.description}
          </option>
        ))}
      </select>

      {/* Actions */}
      <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
        <button onClick={handleTest} disabled={testing || !key.trim()} style={s.settingsBtn}>
          {testing ? 'Testing...' : 'Test'}
        </button>
        <button onClick={handleSave} disabled={!key.trim()} style={{ ...s.settingsBtn, background: 'var(--c-primary-600)', color: '#fff' }}>
          Save
        </button>
        <button onClick={handleClear} style={s.settingsBtn}>Clear</button>
      </div>
      {status === 'valid' && <div style={{ color: '#16a34a', fontSize: 12, marginTop: 4 }}>Key is valid with {model}</div>}
      {status === 'invalid' && <div style={{ color: '#dc2626', fontSize: 12, marginTop: 4 }}>Failed — try a different model or check your key</div>}
    </div>
  );
}

// ─── Styles ─────────────────────────────────────────────────────────────────

const s: Record<string, React.CSSProperties> = {
  toggleBtn: {
    position: 'fixed',
    bottom: 24,
    right: 24,
    zIndex: 200,
    width: 48,
    height: 48,
    borderRadius: '50%',
    border: 'none',
    background: 'var(--c-primary-600)',
    color: '#fff',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
    transition: 'all 200ms',
  },
  toggleBtnActive: {
    background: 'var(--c-gray-600)',
  },
  badge: {
    position: 'absolute',
    top: -2,
    right: -2,
    background: '#ef4444',
    color: '#fff',
    fontSize: 10,
    fontWeight: 700,
    width: 18,
    height: 18,
    borderRadius: '50%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },

  panel: {
    position: 'fixed',
    top: 0,
    right: 0,
    bottom: 0,
    width: 380,
    zIndex: 150,
    display: 'flex',
    flexDirection: 'column',
    background: 'var(--c-white)',
    borderLeft: '1px solid var(--c-gray-200)',
    boxShadow: '-4px 0 16px rgba(0,0,0,0.06)',
    transition: 'transform 250ms ease',
  },

  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '12px 16px',
    borderBottom: '1px solid var(--c-gray-200)',
    flexShrink: 0,
  },
  headerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    color: 'var(--c-gray-800)',
  },
  headerActions: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
  },
  iconBtn: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 28,
    height: 28,
    borderRadius: 'var(--radius-md)',
    border: 'none',
    background: 'transparent',
    color: 'var(--c-gray-500)',
    cursor: 'pointer',
  },

  messages: {
    flex: 1,
    overflowY: 'auto',
    paddingTop: 12,
    paddingBottom: 12,
  },

  emptyState: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '40px 24px',
    textAlign: 'center',
  },
  emptyIcon: {
    color: 'var(--c-gray-300)',
    marginBottom: 12,
  },
  emptyTitle: {
    fontWeight: 600,
    fontSize: 'var(--text-base)',
    color: 'var(--c-gray-700)',
    margin: '0 0 8px 0',
  },
  emptyText: {
    fontSize: 'var(--text-sm)',
    color: 'var(--c-gray-500)',
    lineHeight: 1.5,
    margin: 0,
  },
  setupBtn: {
    marginTop: 16,
    padding: '8px 16px',
    fontSize: 'var(--text-sm)',
    fontWeight: 600,
    border: '1px solid var(--c-primary-600)',
    borderRadius: 'var(--radius-md)',
    background: 'transparent',
    color: 'var(--c-primary-600)',
    cursor: 'pointer',
  },

  // Loading indicator
  loadingRow: {
    display: 'flex',
    padding: '4px 16px',
  },
  loadingBubble: {
    background: 'var(--c-gray-100)',
    borderRadius: 12,
    padding: '10px 18px',
    fontSize: 24,
    letterSpacing: 4,
    color: 'var(--c-gray-400)',
    borderBottomLeftRadius: 4,
    animation: 'pulse 1.5s infinite',
  },
  dot1: { animationDelay: '0ms' },
  dot2: { animationDelay: '200ms' },
  dot3: { animationDelay: '400ms' },

  // Settings panel
  settings: {
    padding: '12px 16px',
    borderBottom: '1px solid var(--c-gray-200)',
    background: 'var(--c-gray-50)',
  },
  settingsLabel: {
    fontSize: 'var(--text-xs)',
    fontWeight: 600,
    color: 'var(--c-gray-600)',
    marginBottom: 6,
  },
  settingsInput: {
    flex: 1,
    padding: '6px 10px',
    fontSize: 'var(--text-sm)',
    border: '1px solid var(--c-gray-300)',
    borderRadius: 'var(--radius-md)',
    outline: 'none',
    fontFamily: 'monospace',
  },
  settingsSelect: {
    width: '100%',
    padding: '6px 10px',
    fontSize: 'var(--text-sm)',
    border: '1px solid var(--c-gray-300)',
    borderRadius: 'var(--radius-md)',
    outline: 'none',
    background: 'var(--c-white)',
    color: 'var(--c-gray-800)',
  },
  settingsBtn: {
    padding: '5px 12px',
    fontSize: 'var(--text-xs)',
    fontWeight: 600,
    border: '1px solid var(--c-gray-300)',
    borderRadius: 'var(--radius-md)',
    background: 'var(--c-white)',
    color: 'var(--c-gray-600)',
    cursor: 'pointer',
  },
};
