// src/components/sandbox/SandboxChat.tsx
// Center panel — AI conversation for project intake with step progress indicator.

import { useState, useRef, useEffect, useCallback } from 'react';
import { useSandboxContext, STEP_LABELS } from '../../context/SandboxContext';
import { hasClaudeApiKey, setClaudeApiKey, getClaudeApiKey } from '../../services/claudeService';
import type { SandboxStep } from '../../core/model';

export function SandboxChat() {
  const {
    messages, isLoading, sendMessage,
    currentStep, setCurrentStep, completedSteps,
  } = useSandboxContext();
  const [input, setInput] = useState('');
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [keyInput, setKeyInput] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isLoading]);

  const handleSend = useCallback(async () => {
    const text = input.trim();
    if (!text || isLoading) return;
    setInput('');
    await sendMessage(text);
  }, [input, isLoading, sendMessage]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }, [handleSend]);

  const saveKey = () => {
    if (keyInput.trim()) {
      setClaudeApiKey(keyInput.trim());
      setShowKeyModal(false);
      setKeyInput('');
    }
  };

  /** Render message content with highlighted annotation tags */
  const renderContent = (content: string) => {
    // Split on annotation tags like [Saved to Trades], [Noted 3 constraints — Step 5]
    const tagPattern = /(\[(?:Saved to|Noted|Stored for|Tagged for|Found for)\s+[^\]]+\])/gi;
    const parts = content.split(tagPattern);

    if (parts.length === 1) return <>{content}</>;

    return (
      <>
        {parts.map((part, i) => {
          if (tagPattern.test(part)) {
            // Reset regex lastIndex after test
            tagPattern.lastIndex = 0;
            return (
              <span key={i} className="sandbox-chat__tag">
                {part}
              </span>
            );
          }
          tagPattern.lastIndex = 0;
          return <span key={i}>{part}</span>;
        })}
      </>
    );
  };

  const allSteps: SandboxStep[] = [1, 2, 3, 4, 5, 6, 7];

  return (
    <div className="sandbox-panel sandbox-chat">
      {/* Header */}
      <div className="sandbox-panel__header">
        <h3 className="sandbox-panel__title">AI Assistant</h3>
        <button
          className="sandbox-chat__key-btn"
          onClick={() => { setKeyInput(getClaudeApiKey() || ''); setShowKeyModal(true); }}
          title="Claude API Key"
        >
          {hasClaudeApiKey() ? '🔑' : '⚠️'}
        </button>
      </div>

      {/* Step Progress Bar */}
      <div className="sandbox-steps">
        <div className="sandbox-steps__bar">
          {allSteps.map(step => {
            const isCompleted = completedSteps.includes(step);
            const isCurrent = step === currentStep;
            return (
              <button
                key={step}
                className={[
                  'sandbox-steps__item',
                  isCompleted ? 'sandbox-steps__item--done' : '',
                  isCurrent ? 'sandbox-steps__item--active' : '',
                ].join(' ')}
                onClick={() => setCurrentStep(step)}
                title={`Step ${step}: ${STEP_LABELS[step]}`}
              >
                <span className="sandbox-steps__num">
                  {isCompleted ? '✓' : step}
                </span>
                <span className="sandbox-steps__label">{STEP_LABELS[step]}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* API Key Modal */}
      {showKeyModal && (
        <div className="sandbox-chat__key-modal">
          <div className="sandbox-chat__key-modal-content">
            <h4>Claude API Key</h4>
            <p>Enter your Anthropic API key to use the AI assistant.</p>
            <input
              type="password"
              value={keyInput}
              onChange={e => setKeyInput(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && saveKey()}
              placeholder="sk-ant-..."
              className="sandbox-chat__key-input"
              autoFocus
            />
            <div className="sandbox-chat__key-actions">
              <button onClick={() => setShowKeyModal(false)} className="sandbox-btn sandbox-btn--ghost">Cancel</button>
              <button onClick={saveKey} className="sandbox-btn sandbox-btn--primary">Save</button>
            </div>
          </div>
        </div>
      )}

      {/* Messages */}
      <div className="sandbox-chat__messages" ref={scrollRef}>
        {messages.length === 0 && (
          <div className="sandbox-chat__welcome">
            <div className="sandbox-chat__welcome-icon">🏗️</div>
            <h4>Project Intelligence Sandbox</h4>
            <p>Upload project documents on the left, then I'll help you extract locations, trades, and sequences through a guided 7-step intake process.</p>
            <p>Currently on <strong>Step {currentStep}: {STEP_LABELS[currentStep]}</strong></p>
          </div>
        )}

        {messages.map(msg => (
          <div key={msg.id} className={`sandbox-chat__msg sandbox-chat__msg--${msg.role} ${msg.error ? 'sandbox-chat__msg--error' : ''}`}>
            <div className="sandbox-chat__msg-avatar">
              {msg.role === 'user' ? '👤' : '🤖'}
            </div>
            <div className="sandbox-chat__msg-content">
              {renderContent(msg.content)}
              {msg.extractions && msg.extractions.length > 0 && (
                <div className="sandbox-chat__extractions">
                  {msg.extractions.map((section, i) => (
                    <span key={i} className="sandbox-chat__extraction-badge">
                      ✓ Updated {section}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}

        {isLoading && (
          <div className="sandbox-chat__msg sandbox-chat__msg--assistant">
            <div className="sandbox-chat__msg-avatar">🤖</div>
            <div className="sandbox-chat__msg-content sandbox-chat__msg--typing">
              <span className="sandbox-typing-dot" />
              <span className="sandbox-typing-dot" />
              <span className="sandbox-typing-dot" />
            </div>
          </div>
        )}
      </div>

      {/* Input */}
      <div className="sandbox-chat__input-area">
        <textarea
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={`Step ${currentStep}: ${STEP_LABELS[currentStep]} — Type a message...`}
          rows={2}
          className="sandbox-chat__textarea"
          disabled={isLoading}
        />
        <button
          onClick={handleSend}
          disabled={!input.trim() || isLoading}
          className="sandbox-btn sandbox-btn--primary sandbox-chat__send"
        >
          Send
        </button>
      </div>
    </div>
  );
}
