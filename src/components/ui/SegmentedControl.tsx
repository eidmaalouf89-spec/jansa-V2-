// src/components/ui/SegmentedControl.tsx

interface Option<T extends string> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string> {
  options: Option<T>[];
  value: T;
  onChange: (value: T) => void;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
}: SegmentedControlProps<T>) {
  return (
    <div
      style={{
        display: 'inline-flex',
        background: 'var(--c-gray-100)',
        borderRadius: 'var(--radius-md)',
        padding: 2,
        gap: 2,
      }}
      role="tablist"
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            style={{
              padding: '5px 14px',
              fontSize: 'var(--text-sm)',
              fontWeight: active ? 600 : 500,
              fontFamily: 'var(--font-sans)',
              color: active ? 'var(--c-primary-700)' : 'var(--c-gray-600)',
              background: active ? 'var(--c-white)' : 'transparent',
              border: 'none',
              borderRadius: 'var(--radius-sm)',
              cursor: 'pointer',
              transition: 'all var(--duration-fast) var(--ease-default)',
              boxShadow: active ? 'var(--shadow-xs)' : 'none',
              lineHeight: 1,
              whiteSpace: 'nowrap',
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
