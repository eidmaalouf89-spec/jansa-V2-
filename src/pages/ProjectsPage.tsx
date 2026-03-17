// src/pages/ProjectsPage.tsx
// Lists all projects and lets user create / open / delete them.

import { useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  loadAllProjects,
  saveProject as persist,
  deleteProject,
  setActiveProjectId,
} from '../core/storage';
import { createProject, touch } from '../core/model';
import { Button } from '../components/ui/Button';
import { HomeChatPanel } from '../components/HomeChatPanel';

export default function ProjectsPage() {
  const [projects, setProjects] = useState(() => loadAllProjects());
  const [name, setName] = useState('');
  const navigate = useNavigate();

  function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const p = createProject({ name: name.trim() });
    persist(p);
    setProjects(loadAllProjects());
    setName('');
  }

  function handleOpen(id: string) {
    setActiveProjectId(id);
    navigate(`/project/${id}`);
  }

  function handleDelete(id: string) {
    if (!confirm('Delete this project?')) return;
    deleteProject(id);
    setProjects(loadAllProjects());
  }

  function handleRename(id: string, newName: string) {
    const all = loadAllProjects();
    const p = all.find((x) => x.id === id);
    if (!p) return;
    persist(touch({ ...p, name: newName }));
    setProjects(loadAllProjects());
  }

  const handleProjectCreated = useCallback((p: import('../core/model').Project) => {
    persist(p);
    setProjects(loadAllProjects());
  }, []);

  return (
    <div className="page-container page-container--narrow">
      {/* Brand header */}
      <div style={s.hero}>
        <div style={s.brandRow}>
          <span style={s.brandIcon}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="7" height="7" />
              <rect x="14" y="3" width="7" height="7" />
              <rect x="3" y="14" width="7" height="7" />
              <rect x="14" y="14" width="7" height="7" />
            </svg>
          </span>
          <h1 style={s.brandTitle}>JANSA</h1>
        </div>
        <p style={s.heroSub}>Construction scheduling with takt-time precision</p>
      </div>

      {/* Create form */}
      <form onSubmit={handleCreate} style={s.form}>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="New project name..."
          style={s.input}
          required
          aria-label="New project name"
        />
        <Button variant="primary" size="md" type="submit">
          Create Project
        </Button>
      </form>

      {/* Empty state */}
      {projects.length === 0 && (
        <div className="empty-state">
          <div className="empty-state__icon">
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
            </svg>
          </div>
          <div className="empty-state__text">
            No projects yet. Create one above to get started.
          </div>
        </div>
      )}

      {/* Projects list */}
      {projects.length > 0 && (
        <div className="data-table-wrap">
          <div className="data-table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Start Date</th>
                  <th style={{ textAlign: 'right' }}>Takt (days)</th>
                  <th>Updated</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {projects.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <InlineEdit
                        value={p.name}
                        onSave={(v) => handleRename(p.id, v)}
                      />
                    </td>
                    <td>
                      <span className="mono" style={{ fontSize: 'var(--text-sm)' }}>{p.startDate}</span>
                    </td>
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{p.taktTimeDays}</td>
                    <td style={{ fontSize: 'var(--text-sm)', color: 'var(--c-gray-500)' }}>
                      {new Date(p.updatedAt).toLocaleString()}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <Button variant="primary" size="sm" onClick={() => handleOpen(p.id)}>Open</Button>
                        <Button variant="danger" size="sm" onClick={() => handleDelete(p.id)}>Delete</Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* AI Chat Panel for project creation */}
      <HomeChatPanel projects={projects} onProjectCreated={handleProjectCreated} />
    </div>
  );
}

// Tiny inline-edit helper
function InlineEdit({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  if (!editing)
    return (
      <span
        style={{
          cursor: 'pointer',
          borderBottom: '1px dashed var(--c-gray-300)',
          fontWeight: 600,
          color: 'var(--c-gray-900)',
        }}
        onDoubleClick={() => { setDraft(value); setEditing(true); }}
        title="Double-click to edit"
      >
        {value}
      </span>
    );

  return (
    <input
      autoFocus
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => { onSave(draft); setEditing(false); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { onSave(draft); setEditing(false); }
        if (e.key === 'Escape') setEditing(false);
      }}
      style={s.input}
    />
  );
}

const s: Record<string, React.CSSProperties> = {
  hero: {
    marginBottom: 'var(--sp-8)',
    paddingTop: 'var(--sp-8)',
  },
  brandRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    marginBottom: 8,
  },
  brandIcon: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 40,
    height: 40,
    borderRadius: 'var(--radius-lg)',
    background: 'var(--c-primary-600)',
    color: '#fff',
  },
  brandTitle: {
    fontSize: 'var(--text-3xl)',
    fontWeight: 700,
    letterSpacing: '-0.03em',
    color: 'var(--c-gray-900)',
  },
  heroSub: {
    fontSize: 'var(--text-md)',
    color: 'var(--c-gray-500)',
    marginTop: 4,
  },
  form: {
    display: 'flex',
    gap: 8,
    marginBottom: 'var(--sp-6)',
  },
  input: {
    flex: 1,
    padding: '8px 12px',
    fontSize: 'var(--text-md)',
    fontFamily: 'var(--font-sans)',
    border: '1px solid var(--c-gray-300)',
    borderRadius: 'var(--radius-md)',
    background: 'var(--c-white)',
    color: 'var(--c-gray-900)',
    transition: 'border-color var(--duration-fast) var(--ease-default)',
  },
};
