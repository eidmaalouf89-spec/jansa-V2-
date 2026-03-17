// src/pages/ProjectHome.tsx  –  Project Dashboard
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useProjectContext } from '../context/ProjectContext';
import { ProjectNav } from '../components/ProjectNav';
import { touch } from '../core/model';
import { Button } from '../components/ui/Button';

export default function ProjectHome() {
  const { project, saveProject } = useProjectContext();
  const pid = project.id;

  const [form, setForm] = useState({
    name: project.name,
    description: project.description,
    startDate: project.startDate,
    taktTimeDays: project.taktTimeDays,
  });
  const [saved, setSaved] = useState(false);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    saveProject(touch({ ...project, ...form, taktTimeDays: Number(form.taktTimeDays) }));
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  const counts = [
    { label: 'Locations',    value: project.locations.length,  to: `/project/${pid}/locations` },
    { label: 'Trades',       value: project.trades.length,     to: `/project/${pid}/trades` },
    { label: 'Sequences',    value: project.sequences.length,  to: `/project/${pid}/sequences` },
    { label: 'Programs',     value: project.programs.length,   to: `/project/${pid}/programs` },
    { label: 'Handoffs',     value: project.programHandoffs.length, to: `/project/${pid}/programs` },
    { label: 'Takt Trains',  value: project.taktTrains.length, to: `/project/${pid}/trains` },
  ];

  return (
    <div className="page-container page-container--narrow">
      <ProjectNav projectId={pid} />

      <div className="page-header">
        <h1 className="page-header__title">Dashboard</h1>
        <p className="page-header__subtitle">{project.name}</p>
      </div>

      {/* Summary tiles */}
      <div className="summary-cards" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))' }}>
        {counts.map((c) => (
          <Link key={c.label} to={c.to} style={{ textDecoration: 'none' }}>
            <div className="summary-card" style={{ textAlign: 'center', cursor: 'pointer' }}>
              <div className="summary-card__value" style={{ color: 'var(--c-primary-600)' }}>{c.value}</div>
              <div className="summary-card__label">{c.label}</div>
            </div>
          </Link>
        ))}
      </div>

      {/* Quick-nav */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 'var(--sp-8)', flexWrap: 'wrap' }}>
        <Link to={`/project/${pid}/locations`} style={{ textDecoration: 'none' }}>
          <Button variant="primary" size="sm">Locations</Button>
        </Link>
        <Link to={`/project/${pid}/sequences`} style={{ textDecoration: 'none' }}>
          <Button variant="primary" size="sm">Sequences</Button>
        </Link>
        <Link to={`/project/${pid}/trains`} style={{ textDecoration: 'none' }}>
          <Button variant="primary" size="sm">Takt Trains</Button>
        </Link>
        <Link to={`/project/${pid}/schedule`} style={{ textDecoration: 'none' }}>
          <Button variant="secondary" size="sm">View Schedule</Button>
        </Link>
      </div>

      <hr style={{ border: 'none', borderTop: '1px solid var(--c-gray-200)', margin: '0 0 var(--sp-6)' }} />

      {/* Settings form */}
      <h3 style={{ fontSize: 'var(--text-lg)', fontWeight: 600, marginBottom: 'var(--sp-4)', color: 'var(--c-gray-900)' }}>
        Project Settings
      </h3>
      <form onSubmit={handleSubmit} style={{ maxWidth: 520 }}>
        <Field label="Project Name">
          <input style={s.input} value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })} required />
        </Field>
        <Field label="Description">
          <textarea style={{ ...s.input, height: 70, resize: 'vertical' }}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' }}>
          <Field label="Start Date">
            <input type="date" style={s.input} value={form.startDate}
              onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
          </Field>
          <Field label="Default Takt Time (days)">
            <input type="number" min={1} step={0.5} style={s.input}
              value={form.taktTimeDays}
              onChange={(e) => setForm({ ...form, taktTimeDays: Number(e.target.value) })} />
          </Field>
        </div>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <Button variant="primary" size="md" type="submit">Save Settings</Button>
          {saved && <span style={{ color: 'var(--c-success-600)', fontWeight: 600, fontSize: 'var(--text-sm)' }}>Saved</span>}
        </div>
      </form>

      <div style={{ display: 'flex', gap: 24, marginTop: 'var(--sp-6)', fontSize: 'var(--text-sm)', color: 'var(--c-gray-400)' }}>
        <span>Created: {new Date(project.createdAt).toLocaleString()}</span>
        <span>Updated: {new Date(project.updatedAt).toLocaleString()}</span>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 14 }}>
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

const s: Record<string, React.CSSProperties> = {
  input: {
    width: '100%',
    padding: '8px 12px',
    fontSize: 'var(--text-md)',
    fontFamily: 'var(--font-sans)',
    border: '1px solid var(--c-gray-300)',
    borderRadius: 'var(--radius-md)',
    background: 'var(--c-white)',
    color: 'var(--c-gray-900)',
    boxSizing: 'border-box',
    transition: 'border-color var(--duration-fast) var(--ease-default)',
  },
};
