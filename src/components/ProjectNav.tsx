// src/components/ProjectNav.tsx – Fixed topbar navigation
import { Link, useLocation } from 'react-router-dom';

export function ProjectNav({ projectId }: { projectId: string }) {
  const pid = projectId;
  const loc = useLocation();

  const links = [
    { to: `/project/${pid}`,           label: 'Home' },
    { to: `/project/${pid}/locations`,  label: 'Locations' },
    { to: `/project/${pid}/trades`,     label: 'Trades' },
    { to: `/project/${pid}/sequences`,  label: 'Sequences' },
    { to: `/project/${pid}/programs`,   label: 'Programs' },
    { to: `/project/${pid}/trains`,     label: 'Trains' },
    { to: `/project/${pid}/schedule`,   label: 'Schedule' },
    { to: `/project/${pid}/board`,      label: 'Board' },
    { to: `/project/${pid}/zones`,     label: 'Floor Plans' },
    { to: `/project/${pid}/sandbox`,   label: 'Sandbox' },
  ];

  return (
    <nav style={styles.nav} aria-label="Project navigation">
      {/* Brand */}
      <Link to="/" style={styles.brand} aria-label="Back to all projects">
        <span style={styles.brandIcon}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="3" width="7" height="7" />
            <rect x="14" y="3" width="7" height="7" />
            <rect x="3" y="14" width="7" height="7" />
            <rect x="14" y="14" width="7" height="7" />
          </svg>
        </span>
        <span style={styles.brandText}>JANSA</span>
      </Link>

      {/* Separator */}
      <div style={styles.separator} />

      {/* Navigation Links */}
      <div style={styles.links}>
        {links.map((lnk) => {
          const active = loc.pathname === lnk.to;
          return (
            <Link
              key={lnk.to}
              to={lnk.to}
              style={{
                ...styles.link,
                ...(active ? styles.linkActive : {}),
              }}
              aria-current={active ? 'page' : undefined}
            >
              {lnk.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

const styles: Record<string, React.CSSProperties> = {
  nav: {
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 100,
    display: 'flex',
    alignItems: 'center',
    gap: 0,
    height: 'var(--nav-height)',
    padding: '0 var(--sp-6)',
    background: 'var(--c-white)',
    borderBottom: '1px solid var(--c-gray-200)',
    boxShadow: '0 1px 3px rgba(0,0,0,0.04), 0 1px 2px rgba(0,0,0,0.03)',
  },
  brand: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    textDecoration: 'none',
    color: 'var(--c-gray-900)',
    flexShrink: 0,
    padding: '6px 4px',
  },
  brandIcon: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 28,
    height: 28,
    borderRadius: 'var(--radius-md)',
    background: 'var(--c-primary-600)',
    color: '#fff',
  },
  brandText: {
    fontWeight: 700,
    fontSize: 'var(--text-lg)',
    letterSpacing: '-0.02em',
    color: 'var(--c-gray-900)',
  },
  separator: {
    width: 1,
    height: 24,
    background: 'var(--c-gray-200)',
    margin: '0 12px 0 16px',
    flexShrink: 0,
  },
  links: {
    display: 'flex',
    alignItems: 'center',
    gap: 2,
    overflowX: 'auto',
    flex: 1,
    scrollbarWidth: 'none' as 'none',
  },
  link: {
    padding: '6px 12px',
    borderRadius: 'var(--radius-md)',
    fontSize: 'var(--text-base)',
    fontWeight: 500,
    textDecoration: 'none',
    color: 'var(--c-gray-600)',
    whiteSpace: 'nowrap',
    transition: 'all var(--duration-fast) var(--ease-default)',
  },
  linkActive: {
    background: 'var(--c-primary-50)',
    color: 'var(--c-primary-700)',
    fontWeight: 600,
  },
};
