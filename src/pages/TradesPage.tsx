// src/pages/TradesPage.tsx – Trades & Limits
import { useState } from 'react';
import { useProjectContext } from '../context/ProjectContext';
import { ProjectNav } from '../components/ProjectNav';
import { Trade, createTrade, touch } from '../core/model';

interface FormState { code: string; name: string; maxCrewsGlobal: number; }
const emptyForm = (): FormState => ({ code: '', name: '', maxCrewsGlobal: 1 });

export default function TradesPage() {
  const { project, saveProject } = useProjectContext();
  const [form, setForm] = useState<FormState>(emptyForm());
  const [editId, setEditId] = useState<string | null>(null);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const payload = {
      code: form.code.trim().toUpperCase(),
      name: form.name.trim(),
      maxCrewsGlobal: Number(form.maxCrewsGlobal),
    };

    let trades: Trade[];
    if (editId) {
      trades = project.trades.map((t) => t.id === editId ? touch({ ...t, ...payload }) : t);
    } else {
      trades = [...project.trades, createTrade(payload)];
    }
    saveProject({ ...project, trades });
    setForm(emptyForm());
    setEditId(null);
  }

  function startEdit(t: Trade) {
    setEditId(t.id);
    setForm({ code: t.code, name: t.name, maxCrewsGlobal: t.maxCrewsGlobal });
  }

  function handleDelete(id: string) {
    // check if any sequence step references this trade
    const used = project.sequences.some((seq) => seq.tasks.some((st: { tradeId: string }) => st.tradeId === id));
    if (used) { alert('This trade is referenced by one or more sequence steps. Remove those steps first.'); return; }
    if (!confirm('Delete this trade?')) return;
    saveProject({ ...project, trades: project.trades.filter((t) => t.id !== id) });
  }

  return (
    <div style={s.page}>
      <ProjectNav projectId={project.id} />
      <h2 style={s.h2}>Trades &amp; Limits</h2>
      <p style={s.hint}>Define the trades (work disciplines) active in this project and their global crew limits.</p>

      {/* Form */}
      <form onSubmit={handleSubmit} style={s.formBox}>
        <h3 style={{ margin: '0 0 12px' }}>{editId ? 'Edit Trade' : 'Add Trade'}</h3>
        <div style={s.grid3}>
          <Field label="Code *">
            <input style={s.input} value={form.code} placeholder="e.g. ELEC" maxLength={10}
              onChange={(e) => setForm({ ...form, code: e.target.value })} required />
          </Field>
          <Field label="Name *">
            <input style={s.input} value={form.name} placeholder="e.g. Electricians"
              onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </Field>
          <Field label="Max Crews (global) *">
            <input type="number" min={1} style={s.input} value={form.maxCrewsGlobal}
              onChange={(e) => setForm({ ...form, maxCrewsGlobal: Number(e.target.value) })} required />
          </Field>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="submit" style={s.btn}>{editId ? 'Update' : 'Add Trade'}</button>
          {editId && (
            <button type="button" style={s.btnSec}
              onClick={() => { setEditId(null); setForm(emptyForm()); }}>Cancel</button>
          )}
        </div>
      </form>

      {/* Table */}
      <table style={s.table}>
        <thead>
          <tr style={{ background: '#f3f4f6' }}>
            <th style={s.th}>Code</th>
            <th style={s.th}>Name</th>
            <th style={s.th}>Max Crews (global)</th>
            <th style={s.th}>Updated</th>
            <th style={s.th}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {project.trades.map((t, i) => (
            <tr key={t.id} style={i % 2 === 0 ? {} : { background: '#f9fafb' }}>
              <td style={s.td}><code style={s.code}>{t.code}</code></td>
              <td style={s.td}><strong>{t.name}</strong></td>
              <td style={s.td}>{t.maxCrewsGlobal}</td>
              <td style={s.td}>{new Date(t.updatedAt).toLocaleDateString()}</td>
              <td style={s.td}>
                <button onClick={() => startEdit(t)} style={s.smBtn}>Edit</button>{' '}
                <button onClick={() => handleDelete(t.id)} style={{ ...s.smBtn, color: '#b91c1c' }}>Del</button>
              </td>
            </tr>
          ))}
          {project.trades.length === 0 && (
            <tr><td colSpan={5} style={s.empty}>No trades yet.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 12 }}>
      <label style={{ display: 'block', fontWeight: 600, fontSize: 12, marginBottom: 4, color: '#4b5563' }}>{label}</label>
      {children}
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  page:    { fontFamily: 'var(--font-sans)', maxWidth: 900, margin: '0 auto', padding: '24px', paddingTop: 'calc(var(--nav-height) + 24px)' },
  h2:      { marginTop: 0 },
  hint:    { color: '#6b7280', fontSize: 13, marginBottom: 20 },
  formBox: { background: '#f8fafc', border: '1px solid #e5e7eb', borderRadius: 6, padding: 20, marginBottom: 28, maxWidth: 680 },
  grid3:   { display: 'grid', gridTemplateColumns: '1fr 2fr 1fr', gap: '0 14px' },
  input:   { width: '100%', padding: '6px 10px', fontSize: 13, border: '1px solid #d1d5db', borderRadius: 4, boxSizing: 'border-box' as const },
  btn:     { padding: '7px 18px', fontSize: 13, background: '#1a56db', color: '#fff', border: 'none', borderRadius: 4, cursor: 'pointer' },
  btnSec:  { padding: '7px 18px', fontSize: 13, background: '#6b7280', color: '#fff', border: 'none', borderRadius: 4, cursor: 'pointer' },
  smBtn:   { padding: '3px 8px', fontSize: 12, background: '#e5e7eb', border: '1px solid #d1d5db', borderRadius: 3, cursor: 'pointer' },
  table:   { width: '100%', borderCollapse: 'collapse' as const, fontSize: 13 },
  th:      { padding: '8px 10px', textAlign: 'left' as const, fontWeight: 600, borderBottom: '2px solid #e5e7eb' },
  td:      { padding: '7px 10px', borderBottom: '1px solid #f3f4f6', verticalAlign: 'middle' as const },
  code:    { background: '#e0f2fe', color: '#0369a1', padding: '1px 5px', borderRadius: 3 },
  empty:   { textAlign: 'center' as const, padding: 24, color: '#9ca3af' },
};
