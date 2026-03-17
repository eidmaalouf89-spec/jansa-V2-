// src/pages/TaktTrainsPage.tsx – Module 1.3
// TaktTrain: name + sequenceId + programId + taktTimeDays
import { useState } from 'react';
import { useProjectContext } from '../context/ProjectContext';
import { ProjectNav } from '../components/ProjectNav';
import { TaktTrain, createTaktTrain, touch } from '../core/model';

interface TrainForm { name: string; sequenceId: string; programId: string; taktTimeDays: number; }
const emptyForm = (): TrainForm => ({ name: '', sequenceId: '', programId: '', taktTimeDays: 0 });

export default function TaktTrainsPage() {
  const { project, saveProject } = useProjectContext();

  const [form, setForm]     = useState<TrainForm>(emptyForm());
  const [editId, setEditId] = useState<string | null>(null);

  // ── helpers ───────────────────────────────────────────────────────────────────

  function locLabel(locId: string) {
    const l = project.locations.find((l) => l.id === locId);
    return l ? (l.code ? `${l.code} – ${l.name}` : l.name) : '(deleted)';
  }

  function pathPreview(programId: string): string {
    const prog = project.programs.find((p) => p.id === programId);
    if (!prog || prog.locationPathIds.length === 0) return 'no path defined';
    return prog.locationPathIds.map(locLabel).join(' → ');
  }

  // orphaned train: programId empty or program deleted
  function isOrphaned(tr: TaktTrain): boolean {
    return !tr.programId || !project.programs.find((p) => p.id === tr.programId);
  }

  // ── Train CRUD ────────────────────────────────────────────────────────────────

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const payload = {
      name: form.name.trim(),
      sequenceId: form.sequenceId,
      programId: form.programId,
      taktTimeDays: Number(form.taktTimeDays),
    };
    let trains: TaktTrain[];
    if (editId) {
      trains = project.taktTrains.map((tr) =>
        tr.id === editId ? touch({ ...tr, ...payload }) : tr,
      );
    } else {
      trains = [...project.taktTrains, createTaktTrain(payload)];
    }
    saveProject({ ...project, taktTrains: trains });
    setForm(emptyForm()); setEditId(null);
  }

  function startEdit(tr: TaktTrain) {
    setEditId(tr.id);
    setForm({ name: tr.name, sequenceId: tr.sequenceId, programId: tr.programId, taktTimeDays: tr.taktTimeDays });
  }

  function deleteTrain(id: string) {
    if (!confirm('Delete this takt train?')) return;
    saveProject({ ...project, taktTrains: project.taktTrains.filter((tr) => tr.id !== id) });
    if (editId === id) { setEditId(null); setForm(emptyForm()); }
  }

  // ── render ────────────────────────────────────────────────────────────────────

  const orphanCount = project.taktTrains.filter(isOrphaned).length;

  return (
    <div style={s.page}>
      <ProjectNav projectId={project.id} />
      <h2 style={s.h2}>Takt Trains</h2>
      <p style={s.hint}>
        A <strong>Takt Train</strong> binds one <strong>Sequence</strong> (the activity network) to one <strong>Program</strong> (the ordered location path) with a fixed takt beat.
        Multiple trains can share the same program with different sequences (e.g. "First Fix" and "Second Fix" through the same building levels).
        Define sequences in the <em>Sequences</em> page and paths in the <em>Programs</em> page.
      </p>

      {project.sequences.length === 0 && <Warn>⚠ No sequences defined. Create a Sequence first.</Warn>}
      {project.programs.length === 0 && <Warn>⚠ No programs defined. Create a Program with a location path first.</Warn>}
      {orphanCount > 0 && (
        <Warn>⚠ {orphanCount} train(s) have no program assigned (migrated from an older version). Edit them to assign a program.</Warn>
      )}

      {/* ── Create / Edit form ── */}
      <form onSubmit={handleSubmit} style={s.formBox}>
        <h3 style={{ marginTop: 0 }}>{editId ? 'Edit Train' : 'New Train'}</h3>
        <div style={s.grid2}>
          <Field label="Train Name *">
            <input style={s.input} value={form.name} required
              onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label="Takt Time (days)">
            <input type="number" min={0} step={0.5} style={s.input}
              value={form.taktTimeDays}
              onChange={(e) => setForm({ ...form, taktTimeDays: Number(e.target.value) })} />
            <span style={{ fontSize: 11, color: '#6b7280' }}>0 = inherit from program / global</span>
          </Field>
          <Field label="Sequence *">
            <select style={s.input} value={form.sequenceId} required
              onChange={(e) => setForm({ ...form, sequenceId: e.target.value })}>
              <option value="">— select sequence —</option>
              {project.sequences.map((seq) => (
                <option key={seq.id} value={seq.id}>
                  {seq.name} ({seq.tasks.length} tasks, {seq.links.length} links)
                </option>
              ))}
            </select>
          </Field>
          <Field label="Program *">
            <select style={s.input} value={form.programId} required
              onChange={(e) => setForm({ ...form, programId: e.target.value })}>
              <option value="">— select program —</option>
              {project.programs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.locationPathIds.length} locations)
                </option>
              ))}
            </select>
          </Field>
        </div>

        {/* Live previews */}
        {form.sequenceId && (
          <div style={s.preview}>
            <span style={s.previewLabel}>Sequence tasks:</span>
            {[...project.sequences.find((s) => s.id === form.sequenceId)!.tasks]
              .sort((a, b) => a.order - b.order)
              .map((t, i) => (
                <span key={t.id}>
                  {i > 0 && <span style={{ color: '#9ca3af' }}> → </span>}
                  <span style={s.previewChip}>{t.name}</span>
                </span>
              ))}
          </div>
        )}
        {form.programId && (
          <div style={s.preview}>
            <span style={s.previewLabel}>Location path:</span>
            <span style={{ fontSize: 13, color: '#374151' }}>{pathPreview(form.programId)}</span>
          </div>
        )}

        <Row>
          <Btn type="submit">{editId ? 'Update Train' : 'Create Train'}</Btn>
          {editId && <BtnSec onClick={() => { setEditId(null); setForm(emptyForm()); }}>Cancel</BtnSec>}
        </Row>
      </form>

      {/* ── Train list ── */}
      <h3>Trains ({project.taktTrains.length})</h3>
      {project.taktTrains.length === 0 && <p style={s.emptyText}>No trains yet.</p>}

      <div style={s.trainGrid}>
        {project.taktTrains.map((tr) => {
          const prog = project.programs.find((p) => p.id === tr.programId);
          const seq  = project.sequences.find((s) => s.id === tr.sequenceId);
          const orphan = isOrphaned(tr);
          const siblingTrains = project.taktTrains.filter(
            (t) => t.id !== tr.id && t.programId === tr.programId && tr.programId,
          );

          return (
            <div key={tr.id} style={{ ...s.trainCard, ...(orphan ? s.trainCardOrphan : {}) }}>
              <div style={s.trainName}>{tr.name}</div>
              {orphan && <div style={s.orphanBadge}>⚠ No program assigned</div>}
              {siblingTrains.length > 0 && (
                <div style={{ fontSize: 11, color: '#6366f1', marginBottom: 6, padding: '3px 8px', background: '#eff6ff', borderRadius: 4, display: 'inline-block' }}>
                  Shares program with: {siblingTrains.map(t => t.name).join(', ')}
                </div>
              )}

              <table style={s.infoTable}>
                <tbody>
                  <tr>
                    <td style={s.infoLabel}>Sequence</td>
                    <td style={s.infoVal}>{seq ? seq.name : <span style={{ color: '#9ca3af' }}>—</span>}</td>
                  </tr>
                  <tr>
                    <td style={s.infoLabel}>Program</td>
                    <td style={s.infoVal}>{prog ? prog.name : <span style={{ color: '#ef4444' }}>not set</span>}</td>
                  </tr>
                  <tr>
                    <td style={s.infoLabel}>Takt Time</td>
                    <td style={s.infoVal}>
                      {tr.taktTimeDays > 0
                        ? <strong>{tr.taktTimeDays}d</strong>
                        : <span style={{ color: '#6b7280' }}>
                            inherit ({(prog?.taktTimeDays && prog.taktTimeDays > 0) ? `${prog.taktTimeDays}d prog` : `${project.taktTimeDays}d global`})
                          </span>
                      }
                    </td>
                  </tr>
                  {seq && (
                    <tr>
                      <td style={s.infoLabel}>Tasks</td>
                      <td style={s.infoVal}>{seq.tasks.length} tasks · {seq.links.length} links</td>
                    </tr>
                  )}
                  {prog && prog.locationPathIds.length > 0 && (
                    <tr>
                      <td style={s.infoLabel}>Path</td>
                      <td style={{ ...s.infoVal, fontSize: 11 }}>{pathPreview(tr.programId)}</td>
                    </tr>
                  )}
                </tbody>
              </table>

              <Row style={{ marginTop: 12 }}>
                <SmBtn onClick={() => startEdit(tr)}>Edit</SmBtn>
                <SmBtn danger onClick={() => deleteTrain(tr.id)}>Delete</SmBtn>
              </Row>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── shared micro-components ───────────────────────────────────────────────────

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 12 }}>
      <label style={{ display: 'block', fontWeight: 600, fontSize: 12, marginBottom: 4, color: '#4b5563' }}>{label}</label>
      {children}
    </div>
  );
}
function Row({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return <div style={{ display: 'flex', gap: 6, ...style }}>{children}</div>;
}
function Btn({ children, type = 'button', onClick, disabled }: { children: React.ReactNode; type?: 'button'|'submit'; onClick?: () => void; disabled?: boolean }) {
  return <button type={type} onClick={onClick} disabled={disabled}
    style={{ padding: '7px 16px', fontSize: 13, background: disabled ? '#9ca3af' : '#1a56db', color: '#fff', border: 'none', borderRadius: 4, cursor: disabled ? 'default' : 'pointer' }}>{children}</button>;
}
function BtnSec({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) {
  return <button type="button" onClick={onClick}
    style={{ padding: '7px 16px', fontSize: 13, background: '#6b7280', color: '#fff', border: 'none', borderRadius: 4, cursor: 'pointer' }}>{children}</button>;
}
function SmBtn({ children, onClick, danger }: { children: React.ReactNode; onClick?: React.MouseEventHandler; danger?: boolean }) {
  return <button type="button" onClick={onClick}
    style={{ padding: '3px 7px', fontSize: 12, background: '#e5e7eb', border: '1px solid #d1d5db', borderRadius: 3, cursor: 'pointer', color: danger ? '#b91c1c' : undefined }}>{children}</button>;
}
function Warn({ children }: { children: React.ReactNode }) {
  return <div style={{ background: '#fef9c3', border: '1px solid #fde047', borderRadius: 4, padding: '8px 12px', fontSize: 13, marginBottom: 12 }}>{children}</div>;
}

const s: Record<string, React.CSSProperties> = {
  page:        { fontFamily: 'var(--font-sans)', maxWidth: 1100, margin: '0 auto', padding: '24px', paddingTop: 'calc(var(--nav-height) + 24px)' },
  h2:          { marginTop: 0 },
  hint:        { color: '#6b7280', fontSize: 13, marginBottom: 16 },
  formBox:     { background: '#f8fafc', border: '1px solid #e5e7eb', borderRadius: 8, padding: 20, marginBottom: 32, maxWidth: 760 },
  grid2:       { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' },
  input:       { width: '100%', padding: '6px 10px', fontSize: 13, border: '1px solid #d1d5db', borderRadius: 4, boxSizing: 'border-box' as const },
  preview:     { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' as const, padding: '8px 12px', background: '#fff', border: '1px solid #e5e7eb', borderRadius: 4, marginBottom: 10, fontSize: 13 },
  previewLabel:{ fontWeight: 600, color: '#6b7280', fontSize: 12, marginRight: 4, flexShrink: 0 },
  previewChip: { background: '#dbeafe', color: '#1e40af', padding: '2px 7px', borderRadius: 3, fontSize: 11, fontWeight: 600 },
  trainGrid:   { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 16 },
  trainCard:   { border: '1px solid #e5e7eb', borderRadius: 8, padding: 16, background: '#fff' },
  trainCardOrphan: { borderColor: '#fca5a5', background: '#fff7f7' },
  trainName:   { fontWeight: 700, fontSize: 16, marginBottom: 10, color: '#111827' },
  orphanBadge: { fontSize: 12, color: '#dc2626', background: '#fef2f2', padding: '3px 8px', borderRadius: 4, marginBottom: 10, display: 'inline-block' },
  infoTable:   { width: '100%', borderCollapse: 'collapse' as const, fontSize: 13 },
  infoLabel:   { padding: '3px 8px 3px 0', color: '#6b7280', fontWeight: 600, fontSize: 12, width: '35%', verticalAlign: 'top' as const },
  infoVal:     { padding: '3px 0', color: '#111827', verticalAlign: 'top' as const },
  emptyText:   { color: '#9ca3af', fontSize: 13 },
};
