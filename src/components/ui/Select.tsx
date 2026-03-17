// src/components/ui/Select.tsx
import type { SelectHTMLAttributes } from 'react';

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
}

export function Select({ label, style, ...rest }: SelectProps) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      {label && (
        <label
          style={{
            fontSize: 'var(--text-sm)',
            fontWeight: 600,
            color: 'var(--c-gray-500)',
            textTransform: 'uppercase',
            letterSpacing: '0.04em',
            whiteSpace: 'nowrap',
          }}
        >
          {label}
        </label>
      )}
      <select
        style={{
          padding: '6px 28px 6px 10px',
          fontSize: 'var(--text-base)',
          fontFamily: 'var(--font-sans)',
          color: 'var(--c-gray-700)',
          border: '1px solid var(--c-gray-300)',
          borderRadius: 'var(--radius-md)',
          background: 'var(--c-white)',
          cursor: 'pointer',
          appearance: 'none',
          backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%236b7280' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'%3E%3C/polyline%3E%3C/svg%3E")`,
          backgroundRepeat: 'no-repeat',
          backgroundPosition: 'right 8px center',
          transition: 'border-color var(--duration-fast) var(--ease-default)',
          ...style,
        }}
        {...rest}
      />
    </div>
  );
}
