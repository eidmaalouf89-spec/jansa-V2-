// src/pages/ProgramsPage.tsx – Module 1.3
// Programs = ordered location paths. Plus cross-program Handoffs.
import { useState } from 'react';
import { useProjectContext } from '../context/ProjectContext';
import { ProjectNav } from '../components/ProjectNav';
import {
  Program,
  createProgram, createProgramHandoff, touch,
} from '../core/model';

export default function ProgramsPage() {
  const { project, saveProject } = useProjectContext();

  // Program list state
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editProgName, setEditProgName]     = useState('');
  const [editProgTakt, setEditProgTakt]     = useState<number>(0);
  const [editProgId, setEditProgId] = useState<string | null>(null);

  // Location picker for path building
  const [pickedLocId, setPickedLocId] = useState('');

  // Handoff form
  const [hof, setHof] = useState<{
    fromProgramId: string; fromLocationId: string;
    toProgramId: string; toLocationId: string;
    relation: 'FS' | 'SS' | 'FF' | 'SF'; lagDays: number;
  }>({ fromProgramId: '', fromLocationId: '', toProgramId: '', toLocationId: '', relation: 'FS', lagDays: 0 });
  const [hofError, setHofError] = useState('');

  const selected = project.programs.find((p) => p.id === selectedId) ?? null;

  // ── helpers ───────────────────────────────────────────────────────────────────

  function updateProg(updated: Program) {
    saveProject({
      ...project,
      programs: project.programs.map((p) => p.id === updated.id ? touch(updated) : p),
    });
  }

  function locLabel(id: string) {
    const loc = project.locations.find((l) => l.id === id);
    if (!loc) return '(deleted)';
    return (loc.code ? `${loc.code} – ` : '') + loc.name;
  }

  function getProgName(id: string) {
    return project.programs.find((p) => p.id === id)?.name ?? '—';
  }

  function locsInProgram(progId: string): string[] {
    return project.programs.find((p) => p.id === progId)?.locationPathIds ?? [];
  }

  // Locations not yet in THIS program's path (prevents duplicate within one program).
  // Locations that appear in OTHER programs are still available — reuse is allowed.
  const availableLocs = (prog: Program) =>
    project.locations
      .filter((l) => !prog.locationPathIds.includes(l.id))
      .sort((a, b) => (a.code ?? a.name).localeCompare(b.code ?? b.name));

  // Check if a location is used in other programs (for informational label)
  const locUsedInOtherPrograms = (locId: string, currentProgId: string): string[] =>
    project.programs
      .filter((p) => p.id !== currentProgId && p.locationPathIds.includes(locId))
      .map((p) => p.name);

  // ── Program CRUD ──────────────────────────────────────────────────────────────

  function handleProgSubmit(e: React.FormEvent) {
    e.preventDefault();
    const name = editProgName.trim();
    if (!name) return;
    let programs: Program[];
    if (editProgId) {
      programs = project.programs.map((p) =>
        p.id === editProgId ? touch({ ...p, name, taktTimeDays: editProgTakt }) : p,
      );
    } else {
      programs = [...project.programs, createProgram({ name, taktTimeDays: editProgTakt })];
    }
    saveProject({ ...project, programs });
    setEditProgName(''); setEditProgTakt(0); setEditProgId(null);
  }

  function startEditProg(p: Program) {
    setEditProgId(p.id);
    setEditProgName(p.name);
    setEditProgTakt(p.taktTimeDays ?? 0);
  }

  function deleteProg(id: string) {
    // Check handoffs
    const usedByHandoff = project.programHandoffs.some(
      (h) => h.fromProgramId === id || h.toProgramId === id,
    );
    const usedByTrain = project.taktTrains.some((tr) => tr.programId === id);
    if (usedByHandoff || usedByTrain) {
      alert('This program is referenced by a Takt Train or Handoff. Remove those references first.');
      return;
    }
    if (!confirm('Delete this program?')) return;
    saveProject({ ...project, programs: project.programs.filter((p) => p.id !== id) });
    if (selectedId === id) setSelectedId(null);
  }

  // ── Location path CRUD ────────────────────────────────────────────────────────

  function addToPath() {
    if (!selected || !pickedLocId) return;
    updateProg({ ...selected, locationPathIds: [...selected.locationPathIds, pickedLocId] });
    setPickedLocId('');
  }

  function removeFromPath(locId: string) {
    if (!selected) return;
    // Check handoffs that reference this location in this program
    const hofRef = project.programHandoffs.some(
      (h) => (h.fromProgramId === selected.id && h.fromLocationId === locId)
           || (h.toProgramId === selected.id && h.toLocationId === locId),
    );
    if (hofRef) {
      alert('A handoff references this location in this program. Remove the handoff first.');
      return;
    }
    updateProg({ ...selected, locationPathIds: selected.locationPathIds.filter((id) => id !== locId) });
  }

  function moveLoc(locId: string, dir: -1 | 1) {
    if (!selected) return;
    const ids = [...selected.locationPathIds];
    const idx = ids.indexOf(locId);
    if (idx < 0 || idx + dir < 0 || idx + dir >= ids.length) return;
    [ids[idx], ids[idx + dir]] = [ids[idx + dir], ids[idx]];
    updateProg({ ...selected, locationPathIds: ids });
  }

  // ── Handoffs ──────────────────────────────────────────────────────────────────

  function handleHandoffSubmit(e: React.FormEvent) {
    e.preventDefault();
    setHofError('');
    const { fromProgramId, fromLocationId, toProgramId, toLocationId, relation, lagDays } = hof;

    if (!fromProgramId || !fromLocationId || !toProgramId || !toLocationId) {
      setHofError('All program and location fields are required.'); return;
    }
    if (fromProgramId === toProgramId && fromLocationId === toLocationId) {
      setHofError('From and To must differ (same program and same location is not valid).'); return;
    }

    // Validate locations belong to respective programs
    const fromIds = locsInProgram(fromProgramId);
    const toIds   = locsInProgram(toProgramId);
    if (!fromIds.includes(fromLocationId)) {
      setHofError('From Location is not in the From Program path.'); return;
    }
    if (!toIds.includes(toLocationId)) {
      setHofError('To Location is not in the To Program path.'); return;
    }

    const handoff = createProgramHandoff({
      fromProgramId, fromLocationId,
      toProgramId, toLocationId,
      relation, lagDays: Number(lagDays),
    });
    saveProject({ ...project, programHandoffs: [...project.programHandoffs, handoff] });
    setHof({ fromProgramId: '', fromLocationId: '', toProgramId: '', toLocationId: '', relation: 'FS', lagDays: 0 });
  }

  function deleteHandoff(id: string) {
    if (!confirm('Delete this handoff?')) return;
    saveProject({ ...project, programHandoffs: project.programHandoffs.filter((h) => h.id !== id) });
  }

  // ── render ────────────────────────────────────────────────────────────────────

  return (
    <div style={s.page}>
      <ProjectNav projectId={project.id} />
      <h2 style={s.h2}>Programs</h2>
      <p style={s.hint}>
        A <strong>Program</strong> is an ordered list of locations — the path through which takt trains flow.
        Multiple trains can share the same program (e.g. "First Fix" and "Second Fix" both flowing through "Building A — Levels").
        Locations can appear in multiple programs — they are not locked to a single sequence or train.
      </p>

      {project.locations.length === 0 && <Warn>⚠ No locations defined. Add locations first.</Warn>}

      {/* ══ PROGRAMS SECTION ══ */}
      <div style={s.layout}>
        {/* LEFT: program list */}
        <div style={s.left}>
          <form onSubmit={handleProgSubmit} style={s.box}>
            <h4 style={s.boxTitle}>{editProgId ? 'Edit Program' : 'New Program'}</h4>
            <Field label="Name *">
              <input style={s.input} value={editProgName} required
                onChange={(e) => setEditProgName(e.target.value)} />
            </Field>
            <Field label="Takt Time (days)">
              <input type="number" min={0} step={0.5} style={s.input}
                value={editProgTakt}
                onChange={(e) => setEditProgTakt(Number(e.target.value))} />
              <span style={{ fontSize: 11, color: '#6b7280' }}>0 = use global default ({project.taktTimeDays}d)</span>
            </Field>
            <Row>
              <Btn type="submit">{editProgId ? 'Update' : 'Add Program'}</Btn>
              {editProgId && <BtnSec onClick={() => { setEditProgId(null); setEditProgName(''); setEditProgTakt(0); }}>Cancel</BtnSec>}
            </Row>
          </form>

          {project.programs.length === 0 && <p style={s.emptyText}>No programs yet.</p>}
          {project.programs.map((p) => {
            const trainsUsing = project.taktTrains.filter(tr => tr.programId === p.id);
            return (
            <div
              key={p.id}
              style={{ ...s.card, ...(selectedId === p.id ? s.cardActive : {}) }}
              onClick={() => { setSelectedId(p.id); setPickedLocId(''); }}
            >
              <div style={s.cardTitle}>{p.name}</div>
              <div style={s.cardMeta}>
                {p.locationPathIds.length} location(s)
                <span style={{ marginLeft: 6 }}> · takt: {(p.taktTimeDays && p.taktTimeDays > 0) ? `${p.taktTimeDays}d` : `${project.taktTimeDays}d (global)`}</span>
              </div>
              {trainsUsing.length > 0 && (
                <div style={{ fontSize: 11, color: '#6366f1', marginTop: 2 }}>
                  Used by: {trainsUsing.map(t => t.name).join(', ')}
                </div>
              )}
              {p.locationPathIds.length > 0 && (
                <div style={s.flowPreview}>
                  {p.locationPathIds.map((lid, i) => (
                    <span key={lid}>
                      {i > 0 && <span style={{ color: '#9ca3af' }}> → </span>}
                      <span>{locLabel(lid)}</span>
                    </span>
                  ))}
                </div>
              )}
              <Row style={{ marginTop: 6 }}>
                <SmBtn onClick={(e) => { e.stopPropagation(); startEditProg(p); }}>Edit</SmBtn>
                <SmBtn danger onClick={(e) => { e.stopPropagation(); deleteProg(p.id); }}>Del</SmBtn>
              </Row>
            </div>
          );
          })}
        </div>

        {/* RIGHT: path builder */}
        <div style={s.right}>
          {!selected ? (
            <div style={s.noSel}>← Select a program to build its location path</div>
          ) : (
            <>
              <h3 style={{ marginTop: 0 }}>Path Builder — <em>{selected.name}</em></h3>
              <p style={s.hint}>
                Add locations in the order the takt train will flow through them.
                A Takt Train assigned to this program inherits this path.
                Locations can appear in multiple programs — they are shared, not exclusive.
              </p>

              {/* Add location row */}
              <div style={s.addRow}>
                <select
                  style={{ ...s.input, maxWidth: 340 }}
                  value={pickedLocId}
                  onChange={(e) => setPickedLocId(e.target.value)}
                >
                  <option value="">— pick a location to add —</option>
                  {availableLocs(selected).map((l) => {
                    const otherProgs = locUsedInOtherPrograms(l.id, selected.id);
                    const suffix = otherProgs.length > 0 ? ` (also in: ${otherProgs.join(', ')})` : '';
                    return (
                      <option key={l.id} value={l.id}>{locLabel(l.id)}{suffix}</option>
                    );
                  })}
                </select>
                <Btn onClick={addToPath} disabled={!pickedLocId}>Add to Path ›</Btn>
                {availableLocs(selected).length === 0 && project.locations.length > 0 && (
                  <span style={{ fontSize: 12, color: '#15803d' }}>All locations added.</span>
                )}
              </div>

              {/* Flow preview banner */}
              {selected.locationPathIds.length > 1 && (
                <div style={s.flowBanner}>
                  {selected.locationPathIds.map((lid, i) => (
                    <span key={lid} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      {i > 0 && <span style={{ color: '#93c5fd' }}>→</span>}
                      <span style={s.flowChip}>{locLabel(lid)}</span>
                    </span>
                  ))}
                </div>
              )}

              {/* Path table */}
              <table style={s.table}>
                <thead><tr style={s.thead}>
                  <th style={s.th}>Position</th>
                  <th style={s.th}>Location</th>
                  <th style={s.th}>Actions</th>
                </tr></thead>
                <tbody>
                  {selected.locationPathIds.map((locId, i) => (
                    <tr key={locId} style={i % 2 === 0 ? {} : s.alt}>
                      <td style={{ ...s.td, width: 80, color: '#6b7280' }}>{i + 1}</td>
                      <td style={s.td}><strong>{locLabel(locId)}</strong></td>
                      <td style={s.td}>
                        <SmBtn onClick={() => moveLoc(locId, -1)}>▲</SmBtn>{' '}
                        <SmBtn onClick={() => moveLoc(locId,  1)}>▼</SmBtn>{' '}
                        <SmBtn danger onClick={() => removeFromPath(locId)}>Remove</SmBtn>
                      </td>
                    </tr>
                  ))}
                  {selected.locationPathIds.length === 0 && (
                    <tr><td colSpan={3} style={s.emptyCell}>No locations yet. Add from the picker above.</td></tr>
                  )}
                </tbody>
              </table>
            </>
          )}
        </div>
      </div>

      {/* ══ HANDOFFS SECTION ══ */}
      <hr style={{ margin: '36px 0 24px', borderColor: '#e5e7eb' }} />
      <h3 style={{ marginTop: 0 }}>Program Handoffs</h3>
      <p style={s.hint}>
        Define cross-program dependencies at a specific location.
        Example: <em>1st Fix Zone 1 must finish (FS) before 2nd Fix Zone 1 can start.</em>
      </p>

      {project.programs.length < 2 && <Warn>⚠ You need at least 2 programs to create a handoff.</Warn>}

      {/* Handoff add form */}
      <form onSubmit={handleHandoffSubmit} style={{ ...s.box, maxWidth: 900 }}>
        <h4 style={s.boxTitle}>Add Handoff</h4>
        <div style={s.grid3}>
          <Field label="From Program *">
            <select style={s.input} value={hof.fromProgramId} required
              onChange={(e) => setHof({ ...hof, fromProgramId: e.target.value, fromLocationId: '' })}>
              <option value="">— select —</option>
              {project.programs.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </Field>
          <Field label="From Location *">
            <select style={s.input} value={hof.fromLocationId} required
              onChange={(e) => setHof({ ...hof, fromLocationId: e.target.value })}
              disabled={!hof.fromProgramId}>
              <option value="">— select —</option>
              {locsInProgram(hof.fromProgramId).map((lid) => (
                <option key={lid} value={lid}>{locLabel(lid)}</option>
              ))}
            </select>
          </Field>
          <div /> {/* spacer */}

          <Field label="To Program *">
            <select style={s.input} value={hof.toProgramId} required
              onChange={(e) => setHof({ ...hof, toProgramId: e.target.value, toLocationId: '' })}>
              <option value="">— select —</option>
              {project.programs.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </Field>
          <Field label="To Location *">
            <select style={s.input} value={hof.toLocationId} required
              onChange={(e) => setHof({ ...hof, toLocationId: e.target.value })}
              disabled={!hof.toProgramId}>
              <option value="">— select —</option>
              {locsInProgram(hof.toProgramId).map((lid) => (
                <option key={lid} value={lid}>{locLabel(lid)}</option>
              ))}
            </select>
          </Field>
          <div />

          <Field label="Relation">
            <select style={s.input} value={hof.relation}
              onChange={(e) => setHof({ ...hof, relation: e.target.value as 'FS' | 'SS' | 'FF' | 'SF' })}>
              <option value="FS">FS – Finish-to-Start</option>
              <option value="SS">SS – Start-to-Start</option>
              <option value="FF">FF – Finish-to-Finish</option>
              <option value="SF">SF – Start-to-Finish</option>
            </select>
          </Field>
          <Field label="Lag (days)">
            <input type="number" step={0.5} style={s.input} value={hof.lagDays}
              onChange={(e) => setHof({ ...hof, lagDays: Number(e.target.value) })} />
            <span style={{ fontSize: 11, color: '#6b7280' }}>Negative = lead time</span>
          </Field>
          <div />
        </div>
        {hofError && <div style={s.error}>{hofError}</div>}
        <Btn type="submit" disabled={project.programs.length < 2}>Add Handoff</Btn>
      </form>

      {/* Handoffs table */}
      <table style={s.table}>
        <thead><tr style={s.thead}>
          <th style={s.th}>From Program</th>
          <th style={s.th}>From Location</th>
          <th style={s.th}>Relation</th>
          <th style={s.th}>Lag</th>
          <th style={s.th}>To Program</th>
          <th style={s.th}>To Location</th>
          <th style={s.th}>Actions</th>
        </tr></thead>
        <tbody>
          {project.programHandoffs.map((h, i) => (
            <tr key={h.id} style={i % 2 === 0 ? {} : s.alt}>
              <td style={s.td}><strong>{getProgName(h.fromProgramId)}</strong></td>
              <td style={s.td}>{locLabel(h.fromLocationId)}</td>
              <td style={s.td}><code style={s.code}>{h.relation}</code></td>
              <td style={s.td}>{h.lagDays !== 0 ? `${h.lagDays > 0 ? '+' : ''}${h.lagDays}d` : '—'}</td>
              <td style={s.td}><strong>{getProgName(h.toProgramId)}</strong></td>
              <td style={s.td}>{locLabel(h.toLocationId)}</td>
              <td style={s.td}><SmBtn danger onClick={() => deleteHandoff(h.id)}>Del</SmBtn></td>
            </tr>
          ))}
          {project.programHandoffs.length === 0 && (
            <tr><td colSpan={7} style={s.emptyCell}>No handoffs defined.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

// ── shared micro-components ───────────────────────────────────────────────────

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 10 }}>
      <label style={{ display: 'block', fontWeight: 600, fontSize: 12, marginBottom: 3, color: '#4b5563' }}>{label}</label>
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
  page:       { fontFamily: 'var(--font-sans)', maxWidth: 1200, margin: '0 auto', padding: '24px', paddingTop: 'calc(var(--nav-height) + 24px)' },
  h2:         { marginTop: 0 },
  hint:       { color: '#6b7280', fontSize: 13, marginBottom: 16 },
  layout:     { display: 'flex', gap: 24, alignItems: 'flex-start' },
  left:       { width: 280, flexShrink: 0 },
  right:      { flex: 1, minWidth: 0 },
  noSel:      { color: '#9ca3af', padding: '40px 0', fontSize: 14 },
  box:        { background: '#f8fafc', border: '1px solid #e5e7eb', borderRadius: 6, padding: 14, marginBottom: 14 },
  boxTitle:   { margin: '0 0 10px', fontSize: 14 },
  card:       { border: '1px solid #e5e7eb', borderRadius: 6, padding: '10px 12px', marginBottom: 8, cursor: 'pointer' },
  cardActive: { borderColor: '#1a56db', background: '#eff6ff' },
  cardTitle:  { fontWeight: 600, fontSize: 14 },
  cardMeta:   { fontSize: 12, color: '#6b7280', marginTop: 2 },
  flowPreview:{ fontSize: 11, color: '#374151', marginTop: 4, wordBreak: 'break-word' as const },
  addRow:     { display: 'flex', gap: 10, alignItems: 'center', marginBottom: 14, flexWrap: 'wrap' as const },
  flowBanner: { display: 'flex', flexWrap: 'wrap' as const, gap: 4, padding: '10px 14px', background: '#1e40af', borderRadius: 6, marginBottom: 14, alignItems: 'center' },
  flowChip:   { background: 'rgba(255,255,255,0.18)', color: '#fff', padding: '3px 8px', borderRadius: 3, fontSize: 12, fontWeight: 600 },
  grid3:      { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0 16px' },
  input:      { width: '100%', padding: '6px 10px', fontSize: 13, border: '1px solid #d1d5db', borderRadius: 4, boxSizing: 'border-box' as const },
  table:      { width: '100%', borderCollapse: 'collapse' as const, fontSize: 13 },
  thead:      { background: '#f3f4f6' },
  th:         { padding: '8px 10px', textAlign: 'left' as const, fontWeight: 600, borderBottom: '2px solid #e5e7eb' },
  td:         { padding: '7px 10px', borderBottom: '1px solid #f3f4f6', verticalAlign: 'middle' as const },
  alt:        { background: '#f9fafb' },
  code:       { background: '#eff6ff', color: '#1e40af', padding: '1px 5px', borderRadius: 3, fontSize: 11 },
  emptyText:  { color: '#9ca3af', fontSize: 13 },
  emptyCell:  { textAlign: 'center' as const, padding: 20, color: '#9ca3af' },
  error:      { color: '#b91c1c', fontSize: 13, marginBottom: 8, padding: '6px 10px', background: '#fef2f2', borderRadius: 4 },
};
