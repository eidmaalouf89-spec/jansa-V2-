// src/components/ui/Badge.tsx
import type { CSSProperties, ReactNode } from 'react';

type BadgeVariant = 'default' | 'primary' | 'success' | 'warning' | 'error' | 'info';

interface BadgeProps {
  variant?: BadgeVariant;
  children: ReactNode;
  style?: CSSProperties;
  dot?: boolean;
}

const variantStyles: Record<BadgeVariant, CSSProperties> = {
  default: { background: 'var(--c-gray-100)', color: 'var(--c-gray-700)' },
  primary: { background: 'var(--c-primary-100)', color: 'var(--c-primary-800)' },
  success: { background: 'var(--c-success-100)', color: 'var(--c-success-700)' },
  warning: { background: 'var(--c-warn-100)', color: 'var(--c-warn-800)' },
  error: { background: 'var(--c-error-100)', color: 'var(--c-error-800)' },
  info: { background: 'var(--c-info-100)', color: 'var(--c-info-800)' },
};

const dotColors: Record<BadgeVariant, string> = {
  default: 'var(--c-gray-400)',
  primary: 'var(--c-primary-500)',
  success: 'var(--c-success-500)',
  warning: 'var(--c-warn-500)',
  error: 'var(--c-error-500)',
  info: 'var(--c-info-500)',
};

export function Badge({ variant = 'default', children, style, dot }: BadgeProps) {
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 5,
        padding: '2px 8px',
        borderRadius: 'var(--radius-full)',
        fontSize: 'var(--text-xs)',
        fontWeight: 600,
        lineHeight: 1.4,
        whiteSpace: 'nowrap',
        ...variantStyles[variant],
        ...style,
      }}
    >
      {dot && (
        <span
          style={{
            width: 6,
            height: 6,
            borderRadius: '50%',
            background: dotColors[variant],
            flexShrink: 0,
          }}
        />
      )}
      {children}
    </span>
  );
}

// Trade chip: colored background with white text
interface TradeChipProps {
  color: string;
  children: ReactNode;
  size?: 'sm' | 'md';
}

export function TradeChip({ color, children, size = 'sm' }: TradeChipProps) {
  const isSm = size === 'sm';
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: isSm ? '1px 5px' : '2px 7px',
        borderRadius: 'var(--radius-xs)',
        fontSize: isSm ? '10px' : 'var(--text-xs)',
        fontWeight: 700,
        color: '#fff',
        background: color,
        lineHeight: 1.3,
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </span>
  );
}

// Code badge for IDs/codes
export function CodeBadge({ children }: { children: ReactNode }) {
  return (
    <code
      style={{
        padding: '1px 5px',
        borderRadius: 'var(--radius-xs)',
        fontSize: '10px',
        fontFamily: 'var(--font-mono)',
        background: 'var(--c-primary-50)',
        color: 'var(--c-primary-700)',
        fontWeight: 500,
      }}
    >
      {children}
    </code>
  );
}
