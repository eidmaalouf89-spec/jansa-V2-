// src/pages/LocationsPage.tsx – Multi-level location hierarchy editor
import { useState } from 'react';
import { useProjectContext } from '../context/ProjectContext';
import { ProjectNav } from '../components/ProjectNav';
import { Location, createLocation, touch } from '../core/model';
import { Button } from '../components/ui/Button';
import { CodeBadge } from '../components/ui/Badge';

interface FormState {
  name: string; code: string; description: string; parentId: string;
}
const emptyForm = (): FormState => ({ name: '', code: '', description: '', parentId: '' });

export default function LocationsPage() {
  const { project, saveProject } = useProjectContext();
  const [form, setForm] = useState<FormState>(emptyForm());
  const [editId, setEditId] = useState<string | null>(null);

  // ── helpers ──────────────────────────────────────────────────────────────────

  function siblings(parentId: string | null): Location[] {
    return project.locations
      .filter((l) => l.parentId === (parentId ?? null))
      .sort((a, b) => a.order - b.order);
  }

  function nextOrder(parentId: string | null): number {
    const sibs = siblings(parentId);
    return sibs.length === 0 ? 0 : Math.max(...sibs.map((l) => l.order)) + 1;
  }

  function reorderSiblings(
    locs: Location[],
    parentId: string | null,
    id: string,
    dir: -1 | 1,
  ): Location[] {
    const sibs = [...locs.filter((l) => l.parentId === (parentId ?? null)).sort((a, b) => a.order - b.order)];
    const idx = sibs.findIndex((l) => l.id === id);
    if (idx < 0 || idx + dir < 0 || idx + dir >= sibs.length) return locs;
    [sibs[idx], sibs[idx + dir]] = [sibs[idx + dir], sibs[idx]];
    const reindexed = sibs.map((l, i) => touch({ ...l, order: i }));
    const others = locs.filter((l) => l.parentId !== (parentId ?? null));
    return [...others, ...reindexed];
  }

  // ── CRUD ─────────────────────────────────────────────────────────────────────

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const parentId = form.parentId || null;

    if (editId) {
      const updated = project.locations.map((l) =>
        l.id === editId
          ? touch({ ...l, name: form.name.trim(), code: form.code.trim(), description: form.description.trim(), parentId })
          : l,
      );
      saveProject({ ...project, locations: updated });
      setEditId(null);
    } else {
      const loc = createLocation({
        name: form.name.trim(), code: form.code.trim(),
        description: form.description.trim(), parentId,
        order: nextOrder(parentId),
      });
      saveProject({ ...project, locations: [...project.locations, loc] });
    }
    setForm(emptyForm());
  }

  function startEdit(loc: Location) {
    setEditId(loc.id);
    setForm({ name: loc.name, code: loc.code ?? '', description: loc.description ?? '', parentId: loc.parentId ?? '' });
  }

  function handleDelete(id: string) {
    const hasChildren = project.locations.some((l) => l.parentId === id);
    if (hasChildren) { alert('Delete all child locations first.'); return; }
    if (!confirm('Delete this location?')) return;
    saveProject({ ...project, locations: project.locations.filter((l) => l.id !== id) });
  }

  function move(id: string, parentId: string | null, dir: -1 | 1) {
    saveProject({ ...project, locations: reorderSiblings(project.locations, parentId, id, dir) });
  }

  // ── recursive tree renderer ───────────────────────────────────────────────────

  function renderTree(parentId: string | null, depth: number): React.ReactNode {
    const sibs = siblings(parentId);
    if (sibs.length === 0) return null;
    return sibs.map((loc) => (
      <tbody key={loc.id}>
        <tr>
          <td style={styles.td}>
            <span style={{ paddingLeft: depth * 24, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              {depth > 0 && <span style={{ color: 'var(--c-gray-300)', fontSize: 'var(--text-sm)', flexShrink: 0 }}>{'└'}</span>}
              {loc.code ? <CodeBadge>{loc.code}</CodeBadge> : null}
              <strong style={{ fontWeight: 600, color: 'var(--c-gray-900)' }}>{loc.name}</strong>
            </span>
          </td>
          <td style={styles.td}>
            <span style={{ color: loc.description ? 'var(--c-gray-600)' : 'var(--c-gray-300)' }}>
              {loc.description || '—'}
            </span>
          </td>
          <td style={{ ...styles.td, textAlign: 'center', fontVariantNumeric: 'tabular-nums', color: 'var(--c-gray-500)' }}>
            {loc.order}
          </td>
          <td style={{ ...styles.td, color: 'var(--c-gray-500)', fontSize: 'var(--text-sm)' }}>
            {new Date(loc.updatedAt).toLocaleDateString()}
          </td>
          <td style={styles.td}>
            <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              <button onClick={() => move(loc.id, loc.parentId ?? null, -1)} style={styles.iconBtn} title="Move up" aria-label="Move up">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="18 15 12 9 6 15" /></svg>
              </button>
              <button onClick={() => move(loc.id, loc.parentId ?? null,  1)} style={styles.iconBtn} title="Move down" aria-label="Move down">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9" /></svg>
              </button>
              <Button variant="ghost" size="sm" onClick={() => startEdit(loc)}>Edit</Button>
              <Button variant="danger" size="sm" onClick={() => handleDelete(loc.id)}>Del</Button>
            </div>
          </td>
        </tr>
        {renderTree(loc.id, depth + 1)}
      </tbody>
    ));
  }

  return (
    <div className="page-container" style={{ maxWidth: 1060 }}>
      <ProjectNav projectId={project.id} />

      {/* Page Header */}
      <div className="page-header">
        <h1 className="page-header__title">Locations</h1>
        <p className="page-header__subtitle">
          Build a multi-level location hierarchy. Order controls execution sequence among siblings.
        </p>
      </div>

      {/* Form */}
      <form onSubmit={handleSubmit} style={styles.formCard}>
        <h3 style={styles.formTitle}>{editId ? 'Edit Location' : 'Add Location'}</h3>

        <div style={styles.formGrid}>
          <Field label="Name *">
            <input style={styles.input} value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </Field>
          <Field label="Code">
            <input style={styles.input} value={form.code} placeholder="e.g. F1"
              onChange={(e) => setForm({ ...form, code: e.target.value })} />
          </Field>
          <Field label="Parent Location">
            <select style={styles.input} value={form.parentId}
              onChange={(e) => setForm({ ...form, parentId: e.target.value })}>
              <option value="">— top-level —</option>
              {[...project.locations]
                .sort((a, b) => a.name.localeCompare(b.name))
                .filter((l) => l.id !== editId)
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {getAncestorPath(project.locations, l.id)}
                  </option>
                ))}
            </select>
          </Field>
        </div>

        <Field label="Description">
          <input style={styles.input} value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>

        <div style={{ display: 'flex', gap: 8, marginTop: 'var(--sp-1)' }}>
          <Button variant="primary" size="md" type="submit">
            {editId ? 'Update' : 'Add Location'}
          </Button>
          {editId && (
            <Button variant="secondary" size="md" type="button"
              onClick={() => { setEditId(null); setForm(emptyForm()); }}>
              Cancel
            </Button>
          )}
        </div>
      </form>

      {/* Tree table */}
      <div className="data-table-wrap">
        <div className="data-table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ minWidth: 220 }}>Name / Code</th>
                <th style={{ minWidth: 140 }}>Description</th>
                <th style={{ textAlign: 'center', width: 60 }}>Order</th>
                <th style={{ width: 100 }}>Updated</th>
                <th style={{ width: 180 }}>Actions</th>
              </tr>
            </thead>
            {renderTree(null, 0)}
            {project.locations.length === 0 && (
              <tbody>
                <tr>
                  <td colSpan={5}>
                    <div className="empty-state">
                      <div className="empty-state__icon">
                        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                          <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                          <circle cx="12" cy="10" r="3" />
                        </svg>
                      </div>
                      <div className="empty-state__text">
                        No locations yet. Add your first location above.
                      </div>
                    </div>
                  </td>
                </tr>
              </tbody>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}

function getAncestorPath(locations: Location[], id: string): string {
  const loc = locations.find((l) => l.id === id);
  if (!loc) return id;
  if (!loc.parentId) return loc.name;
  return getAncestorPath(locations, loc.parentId) + ' > ' + loc.name;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 'var(--sp-3)' }}>
      <label style={{
        display: 'block',
        fontWeight: 600,
        fontSize: 'var(--text-sm)',
        marginBottom: 4,
        color: 'var(--c-gray-600)',
      }}>
        {label}
      </label>
      {children}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  formCard: {
    background: 'var(--c-white)',
    border: '1px solid var(--c-gray-200)',
    borderRadius: 'var(--radius-lg)',
    padding: 'var(--sp-5)',
    marginBottom: 'var(--sp-6)',
    maxWidth: 760,
  },
  formTitle: {
    margin: '0 0 var(--sp-4)',
    fontSize: 'var(--text-lg)',
    fontWeight: 600,
    color: 'var(--c-gray-900)',
  },
  formGrid: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr 1fr',
    gap: '0 var(--sp-4)',
  },
  input: {
    width: '100%',
    padding: '7px 10px',
    fontSize: 'var(--text-base)',
    fontFamily: 'var(--font-sans)',
    border: '1px solid var(--c-gray-300)',
    borderRadius: 'var(--radius-md)',
    background: 'var(--c-white)',
    color: 'var(--c-gray-900)',
    boxSizing: 'border-box' as const,
    transition: 'border-color var(--duration-fast) var(--ease-default)',
  },
  td: {
    padding: 'var(--sp-2) var(--sp-3)',
    borderBottom: '1px solid var(--c-gray-100)',
    verticalAlign: 'middle' as const,
  },
  iconBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 28,
    height: 28,
    padding: 0,
    border: '1px solid var(--c-gray-200)',
    borderRadius: 'var(--radius-sm)',
    background: 'var(--c-white)',
    color: 'var(--c-gray-500)',
    cursor: 'pointer',
    transition: 'all var(--duration-fast) var(--ease-default)',
    flexShrink: 0,
  },
};
