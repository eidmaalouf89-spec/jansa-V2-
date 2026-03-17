// src/components/ui/Button.tsx
import type { ButtonHTMLAttributes, ReactNode } from 'react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type Size = 'sm' | 'md';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  icon?: ReactNode;
  children: ReactNode;
}

const base: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  fontFamily: 'var(--font-sans)',
  fontWeight: 500,
  borderRadius: 'var(--radius-md)',
  border: '1px solid transparent',
  cursor: 'pointer',
  whiteSpace: 'nowrap',
  transition: 'all var(--duration-fast) var(--ease-default)',
  lineHeight: 1,
};

const sizes: Record<Size, React.CSSProperties> = {
  sm: { padding: '6px 12px', fontSize: 'var(--text-sm)' },
  md: { padding: '8px 16px', fontSize: 'var(--text-base)' },
};

const variants: Record<Variant, React.CSSProperties> = {
  primary: {
    background: 'var(--c-primary-600)',
    color: '#fff',
    borderColor: 'var(--c-primary-600)',
  },
  secondary: {
    background: 'var(--c-white)',
    color: 'var(--c-gray-700)',
    borderColor: 'var(--c-gray-300)',
  },
  ghost: {
    background: 'transparent',
    color: 'var(--c-gray-600)',
    borderColor: 'transparent',
  },
  danger: {
    background: 'var(--c-error-600)',
    color: '#fff',
    borderColor: 'var(--c-error-600)',
  },
};

const hoverMap: Record<Variant, React.CSSProperties> = {
  primary: { background: 'var(--c-primary-700)', borderColor: 'var(--c-primary-700)' },
  secondary: { background: 'var(--c-gray-50)', borderColor: 'var(--c-gray-400)' },
  ghost: { background: 'var(--c-gray-100)' },
  danger: { background: 'var(--c-error-700)', borderColor: 'var(--c-error-700)' },
};

export function Button({
  variant = 'secondary',
  size = 'sm',
  icon,
  children,
  disabled,
  style,
  onMouseEnter,
  onMouseLeave,
  ...rest
}: ButtonProps) {
  const handleEnter = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!disabled) {
      const s = e.currentTarget.style;
      const h = hoverMap[variant];
      if (h.background) s.background = h.background as string;
      if (h.borderColor) s.borderColor = h.borderColor as string;
    }
    onMouseEnter?.(e);
  };

  const handleLeave = (e: React.MouseEvent<HTMLButtonElement>) => {
    const v = variants[variant];
    const s = e.currentTarget.style;
    s.background = v.background as string;
    s.borderColor = v.borderColor as string;
    onMouseLeave?.(e);
  };

  return (
    <button
      {...rest}
      disabled={disabled}
      style={{
        ...base,
        ...sizes[size],
        ...variants[variant],
        opacity: disabled ? 0.5 : 1,
        cursor: disabled ? 'not-allowed' : 'pointer',
        ...style,
      }}
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
    >
      {icon && <span style={{ display: 'flex', fontSize: '1em' }}>{icon}</span>}
      {children}
    </button>
  );
}
