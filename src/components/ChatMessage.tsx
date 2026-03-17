// src/components/ChatMessage.tsx
// Renders individual chat messages with action confirmation cards

import type { DisplayMessage } from '../context/ChatContext';
import type { ProjectAction } from '../services/actionService';
import { describeAction } from '../services/actionService';

interface ChatMessageProps {
  message: DisplayMessage;
  onConfirmActions?: (messageId: string) => void;
  onRejectActions?: (messageId: string) => void;
}

export function ChatMessage({ message, onConfirmActions, onRejectActions }: ChatMessageProps) {
  const isUser = message.role === 'user';
  const isError = message.error;

  return (
    <div style={{
      ...s.row,
      justifyContent: isUser ? 'flex-end' : 'flex-start',
    }}>
      <div style={{
        ...s.bubble,
        ...(isUser ? s.userBubble : s.assistantBubble),
        ...(isError ? s.errorBubble : {}),
      }}>
        {/* Message text */}
        <div style={s.text}>
          {message.content.split('\n').map((line, i) => (
            <span key={i}>
              {line}
              {i < message.content.split('\n').length - 1 && <br />}
            </span>
          ))}
        </div>

        {/* Action cards */}
        {message.actions && message.actions.length > 0 && (
          <ActionCard
            actions={message.actions}
            confirmed={message.actionsConfirmed}
            messageId={message.id}
            onConfirm={onConfirmActions}
            onReject={onRejectActions}
          />
        )}

        {/* Timestamp */}
        <div style={s.time}>
          {formatTime(message.timestamp)}
        </div>
      </div>
    </div>
  );
}

// ─── Action Card ────────────────────────────────────────────────────────────

function ActionCard({ actions, confirmed, messageId, onConfirm, onReject }: {
  actions: ProjectAction[];
  confirmed?: boolean;
  messageId: string;
  onConfirm?: (id: string) => void;
  onReject?: (id: string) => void;
}) {
  const isPending = confirmed === undefined;

  return (
    <div style={s.actionCard}>
      <div style={s.actionHeader}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
        </svg>
        <span style={{ fontWeight: 600, fontSize: 'var(--text-xs)' }}>
          Suggested Changes
        </span>
      </div>

      <ul style={s.actionList}>
        {actions.map((action, i) => (
          <li key={i} style={s.actionItem}>
            {describeAction(action)}
          </li>
        ))}
      </ul>

      {isPending && (
        <div style={s.actionButtons}>
          <button
            onClick={() => onConfirm?.(messageId)}
            style={s.confirmBtn}
          >
            Apply
          </button>
          <button
            onClick={() => onReject?.(messageId)}
            style={s.rejectBtn}
          >
            Dismiss
          </button>
        </div>
      )}

      {confirmed === true && (
        <div style={s.actionStatus}>
          <span style={{ color: 'var(--c-green-600, #16a34a)' }}>Applied</span>
        </div>
      )}
      {confirmed === false && (
        <div style={s.actionStatus}>
          <span style={{ color: 'var(--c-gray-500)' }}>Dismissed</span>
        </div>
      )}
    </div>
  );
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

// ─── Styles ─────────────────────────────────────────────────────────────────

const s: Record<string, React.CSSProperties> = {
  row: {
    display: 'flex',
    padding: '4px 16px',
  },
  bubble: {
    maxWidth: '85%',
    padding: '10px 14px',
    borderRadius: 12,
    fontSize: 'var(--text-sm)',
    lineHeight: 1.5,
    wordBreak: 'break-word',
  },
  userBubble: {
    background: 'var(--c-primary-50, #eff6ff)',
    color: 'var(--c-gray-900)',
    borderBottomRightRadius: 4,
  },
  assistantBubble: {
    background: 'var(--c-gray-50, #f9fafb)',
    color: 'var(--c-gray-900)',
    border: '1px solid var(--c-gray-200)',
    borderBottomLeftRadius: 4,
  },
  errorBubble: {
    background: '#fef2f2',
    border: '1px solid #fecaca',
    color: '#991b1b',
  },
  text: {
    whiteSpace: 'pre-wrap',
  },
  time: {
    fontSize: 11,
    color: 'var(--c-gray-400)',
    marginTop: 4,
    textAlign: 'right' as const,
  },

  // Action card
  actionCard: {
    marginTop: 10,
    padding: '10px 12px',
    background: 'var(--c-white)',
    border: '1px solid var(--c-gray-200)',
    borderRadius: 'var(--radius-md)',
  },
  actionHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    color: 'var(--c-primary-700, #1d4ed8)',
    marginBottom: 8,
  },
  actionList: {
    margin: '0 0 8px 0',
    padding: '0 0 0 18px',
    fontSize: 'var(--text-xs)',
    lineHeight: 1.6,
    color: 'var(--c-gray-700)',
  },
  actionItem: {
    marginBottom: 2,
  },
  actionButtons: {
    display: 'flex',
    gap: 8,
    marginTop: 8,
  },
  confirmBtn: {
    flex: 1,
    padding: '6px 12px',
    fontSize: 'var(--text-xs)',
    fontWeight: 600,
    border: 'none',
    borderRadius: 'var(--radius-md)',
    background: 'var(--c-primary-600)',
    color: '#fff',
    cursor: 'pointer',
  },
  rejectBtn: {
    flex: 1,
    padding: '6px 12px',
    fontSize: 'var(--text-xs)',
    fontWeight: 600,
    border: '1px solid var(--c-gray-300)',
    borderRadius: 'var(--radius-md)',
    background: 'var(--c-white)',
    color: 'var(--c-gray-600)',
    cursor: 'pointer',
  },
  actionStatus: {
    fontSize: 'var(--text-xs)',
    fontWeight: 600,
    marginTop: 4,
  },
};
