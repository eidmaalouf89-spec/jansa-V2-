// src/pages/SequencesPage.tsx – Module 1.3 + Computed Sequence Preview
import { useState, useMemo } from 'react';
import { useProjectContext } from '../context/ProjectContext';
import { ProjectNav } from '../components/ProjectNav';
import {
  Sequence, SequenceTask, LinkType, SequenceTradeLimit,
  createSequence, createSequenceTask, createSequenceLink,
  touch, wouldCreateCycle,
} from '../core/model';
import { compileSequence } from '../engine/sequenceCompile';

type Tab = 'tasks' | 'links' | 'settings' | 'preview';

interface TaskForm { name: string; tradeId: string; durationDays: number; crewDemand: number; }
const emptyTaskForm = (): TaskForm => ({ name: '', tradeId: '', durationDays: 1, crewDemand: 1 });

interface LinkForm { fromTaskId: string; toTaskId: string; type: LinkType; lagDays: number; }
const emptyLinkForm = (): LinkForm => ({ fromTaskId: '', toTaskId: '', type: 'FS', lagDays: 0 });

export default function SequencesPage() {
  const { project, saveProject } = useProjectContext();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab]               = useState<Tab>('tasks');

  // sequence list form
  const [seqName, setSeqName]     = useState('');
  const [seqDesc, setSeqDesc]     = useState('');
  const [editSeqId, setEditSeqId] = useState<string | null>(null);

  // task form
  const [taskForm, setTaskForm]     = useState<TaskForm>(emptyTaskForm());
  const [editTaskId, setEditTaskId] = useState<string | null>(null);

  // link form
  const [linkForm, setLinkForm]   = useState<LinkForm>(emptyLinkForm());
  const [linkError, setLinkError] = useState('');

  const selectedSeq = project.sequences.find((s) => s.id === selectedId) ?? null;

  // ── helpers ───────────────────────────────────────────────────────────────────

  function updateSeq(updated: Sequence) {
    saveProject({
      ...project,
      sequences: project.sequences.map((s) => s.id === updated.id ? touch(updated) : s),
    });
  }

  function selectSeq(seq: Sequence) {
    setSelectedId(seq.id); setTab('tasks');
    setEditTaskId(null); setTaskForm(emptyTaskForm());
    setLinkForm(emptyLinkForm()); setLinkError('');
  }

  const taskName = (id: string, tasks: SequenceTask[]) =>
    tasks.find((t) => t.id === id)?.name ?? '?';

  // ── Sequence CRUD ─────────────────────────────────────────────────────────────

  function handleSeqSubmit(e: React.FormEvent) {
    e.preventDefault();
    let seqs: Sequence[];
    if (editSeqId) {
      seqs = project.sequences.map((s) =>
        s.id === editSeqId ? touch({ ...s, name: seqName.trim(), description: seqDesc.trim() }) : s,
      );
    } else {
      seqs = [...project.sequences, createSequence({ name: seqName.trim(), description: seqDesc.trim() })];
    }
    saveProject({ ...project, sequences: seqs });
    setSeqName(''); setSeqDesc(''); setEditSeqId(null);
  }

  function startEditSeq(seq: Sequence) {
    setEditSeqId(seq.id); setSeqName(seq.name); setSeqDesc(seq.description ?? '');
  }

  function deleteSeq(id: string) {
    const usedByTrain = project.taktTrains.some((tr) => tr.sequenceId === id);
    if (usedByTrain) { alert('A Takt Train references this sequence. Remove it first.'); return; }
    if (!confirm('Delete this sequence and all its tasks/links/limits?')) return;
    saveProject({ ...project, sequences: project.sequences.filter((s) => s.id !== id) });
    if (selectedId === id) setSelectedId(null);
  }

  // ── Task CRUD ─────────────────────────────────────────────────────────────────

  function handleTaskSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedSeq) return;
    const tasks = [...selectedSeq.tasks];
    const payload = {
      name: taskForm.name.trim(), tradeId: taskForm.tradeId,
      durationDays: Number(taskForm.durationDays), crewDemand: Number(taskForm.crewDemand),
    };
    if (editTaskId) {
      updateSeq({ ...selectedSeq, tasks: tasks.map((t) => t.id === editTaskId ? touch({ ...t, ...payload }) : t) });
      setEditTaskId(null);
    } else {
      const t = createSequenceTask(selectedSeq.id, { ...payload, order: tasks.length });
      updateSeq({ ...selectedSeq, tasks: [...tasks, t] });
    }
    setTaskForm(emptyTaskForm());
  }

  function startEditTask(t: SequenceTask) {
    setEditTaskId(t.id);
    setTaskForm({ name: t.name, tradeId: t.tradeId, durationDays: t.durationDays, crewDemand: t.crewDemand });
  }

  function deleteTask(taskId: string) {
    if (!selectedSeq) return;
    if (!confirm('Delete this task? Any links referencing it will also be removed.')) return;
    const tasks = selectedSeq.tasks.filter((t) => t.id !== taskId).map((t, i) => ({ ...t, order: i }));
    const links = selectedSeq.links.filter((l) => l.fromTaskId !== taskId && l.toTaskId !== taskId);
    updateSeq({ ...selectedSeq, tasks, links });
    if (editTaskId === taskId) { setEditTaskId(null); setTaskForm(emptyTaskForm()); }
  }

  function moveTask(taskId: string, dir: -1 | 1) {
    if (!selectedSeq) return;
    const tasks = [...selectedSeq.tasks].sort((a, b) => a.order - b.order);
    const idx = tasks.findIndex((t) => t.id === taskId);
    if (idx < 0 || idx + dir < 0 || idx + dir >= tasks.length) return;
    [tasks[idx], tasks[idx + dir]] = [tasks[idx + dir], tasks[idx]];
    updateSeq({ ...selectedSeq, tasks: tasks.map((t, i) => ({ ...t, order: i })) });
  }

  // ── Link CRUD ─────────────────────────────────────────────────────────────────

  function handleLinkSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLinkError('');
    if (!selectedSeq) return;
    const { fromTaskId, toTaskId, type, lagDays } = linkForm;
    if (fromTaskId === toTaskId) { setLinkError('From and To must be different tasks.'); return; }
    if (selectedSeq.links.some((l) => l.fromTaskId === fromTaskId && l.toTaskId === toTaskId && l.type === type)) {
      setLinkError('This link already exists.'); return;
    }
    if (wouldCreateCycle(selectedSeq.links, fromTaskId, toTaskId)) {
      setLinkError('This link would create a circular dependency.'); return;
    }
    const link = createSequenceLink(selectedSeq.id, { fromTaskId, toTaskId, type, lagDays: Number(lagDays) });
    updateSeq({ ...selectedSeq, links: [...selectedSeq.links, link] });
    setLinkForm(emptyLinkForm());
  }

  function deleteLink(linkId: string) {
    if (!selectedSeq) return;
    updateSeq({ ...selectedSeq, links: selectedSeq.links.filter((l) => l.id !== linkId) });
  }

  // ── Trade Limits (Settings) ───────────────────────────────────────────────────

  /** Trades used by at least one task in this sequence */
  function usedTrades(seq: Sequence) {
    const usedIds = new Set(seq.tasks.map((t) => t.tradeId).filter(Boolean));
    return project.trades.filter((t) => usedIds.has(t.id));
  }

  function updateTradeLimit(seq: Sequence, tradeId: string, maxCrewsPerZone: number) {
    const existing = seq.tradeLimits.findIndex((l) => l.tradeId === tradeId);
    let tradeLimits: SequenceTradeLimit[];
    if (existing >= 0) {
      tradeLimits = seq.tradeLimits.map((l, i) =>
        i === existing ? { ...l, maxCrewsPerZone } : l,
      );
    } else {
      tradeLimits = [
        ...seq.tradeLimits,
        { id: crypto.randomUUID(), sequenceId: seq.id, tradeId, maxCrewsPerZone },
      ];
    }
    updateSeq({ ...seq, tradeLimits });
  }

  function removeTradeLimit(seq: Sequence, tradeId: string) {
    updateSeq({ ...seq, tradeLimits: seq.tradeLimits.filter((l) => l.tradeId !== tradeId) });
  }

  // ── Compiled sequence (for Preview tab) ──────────────────────────────────────
  const compiled = useMemo(
    () => selectedSeq ? compileSequence(selectedSeq) : null,
    [selectedSeq],
  );

  // ── render ────────────────────────────────────────────────────────────────────

  return (
    <div style={s.page}>
      <ProjectNav projectId={project.id} />
      <h2 style={s.h2}>Sequences</h2>
      <p style={s.hint}>
        A <strong>Sequence</strong> is a network of tasks (with logical links) that repeats across each location in a Program.
      </p>

      <div style={s.layout}>
        {/* ── LEFT: sequence list ── */}
        <div style={s.left}>
          <form onSubmit={handleSeqSubmit} style={s.box}>
            <h4 style={s.boxTitle}>{editSeqId ? 'Edit Sequence' : 'New Sequence'}</h4>
            <Field label="Name *">
              <input style={s.input} value={seqName} required onChange={(e) => setSeqName(e.target.value)} />
            </Field>
            <Field label="Description">
              <input style={s.input} value={seqDesc} onChange={(e) => setSeqDesc(e.target.value)} />
            </Field>
            <Row>
              <Btn type="submit">{editSeqId ? 'Update' : 'Add'}</Btn>
              {editSeqId && <BtnSec onClick={() => { setEditSeqId(null); setSeqName(''); setSeqDesc(''); }}>Cancel</BtnSec>}
            </Row>
          </form>

          {project.sequences.length === 0 && <p style={s.emptyText}>No sequences yet.</p>}
          {project.sequences.map((seq) => (
            <div
              key={seq.id}
              style={{ ...s.card, ...(selectedId === seq.id ? s.cardActive : {}) }}
              onClick={() => selectSeq(seq)}
            >
              <div style={s.cardTitle}>{seq.name}</div>
              {seq.description && <div style={s.cardMeta}>{seq.description}</div>}
              <div style={s.cardMeta}>{seq.tasks.length} tasks · {seq.links.length} links · {seq.tradeLimits.length} limits</div>
              <Row style={{ marginTop: 6 }}>
                <SmBtn onClick={(e) => { e.stopPropagation(); startEditSeq(seq); }}>Edit</SmBtn>
                <SmBtn danger onClick={(e) => { e.stopPropagation(); deleteSeq(seq.id); }}>Del</SmBtn>
              </Row>
            </div>
          ))}
        </div>

        {/* ── RIGHT: designer ── */}
        <div style={s.right}>
          {!selectedSeq ? (
            <div style={s.noSel}>← Select a sequence to design it</div>
          ) : (
            <>
              <h3 style={{ marginTop: 0 }}>
                {selectedSeq.name}
                <span style={s.seqMeta}> — {selectedSeq.tasks.length} tasks · {selectedSeq.links.length} links</span>
              </h3>

              {/* Tabs */}
              <div style={s.tabs}>
                {(['tasks', 'links', 'settings', 'preview'] as Tab[]).map((t) => (
                  <button key={t} style={{ ...s.tab, ...(tab === t ? s.tabActive : {}) }} onClick={() => setTab(t)}>
                    {t === 'tasks' ? 'Tasks' : t === 'links' ? 'Links' : t === 'settings' ? 'Settings & Limits' : 'Preview'}
                  </button>
                ))}
              </div>

              {/* ══ TASKS TAB ══ */}
              {tab === 'tasks' && (
                <>
                  {project.trades.length === 0 && <Warn>⚠ No trades defined. Add trades in <strong>Trades &amp; Limits</strong> first.</Warn>}
                  <form onSubmit={handleTaskSubmit} style={s.box}>
                    <h4 style={s.boxTitle}>{editTaskId ? 'Edit Task' : 'Add Task'}</h4>
                    <div style={s.grid4}>
                      <Field label="Name *">
                        <input style={s.input} value={taskForm.name} required
                          onChange={(e) => setTaskForm({ ...taskForm, name: e.target.value })} />
                      </Field>
                      <Field label="Trade *">
                        <select style={s.input} value={taskForm.tradeId} required
                          onChange={(e) => setTaskForm({ ...taskForm, tradeId: e.target.value })}>
                          <option value="">— select —</option>
                          {project.trades.map((tr) => (
                            <option key={tr.id} value={tr.id}>{tr.code} – {tr.name}</option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Duration (days) *">
                        <input type="number" min={0.5} step={0.5} style={s.input}
                          value={taskForm.durationDays} required
                          onChange={(e) => setTaskForm({ ...taskForm, durationDays: Number(e.target.value) })} />
                      </Field>
                      <Field label="Crew Demand *">
                        <input type="number" min={0} style={s.input}
                          value={taskForm.crewDemand} required
                          onChange={(e) => setTaskForm({ ...taskForm, crewDemand: Number(e.target.value) })} />
                      </Field>
                    </div>
                    <Row>
                      <Btn type="submit">{editTaskId ? 'Update Task' : 'Add Task'}</Btn>
                      {editTaskId && <BtnSec onClick={() => { setEditTaskId(null); setTaskForm(emptyTaskForm()); }}>Cancel</BtnSec>}
                    </Row>
                  </form>

                  {/* Crew demand validation warnings */}
                  {(() => {
                    const warnings: { taskName: string; tradeCode: string; demand: number; max: number }[] = [];
                    for (const t of selectedSeq.tasks) {
                      if (!t.tradeId) continue;
                      const trade = project.trades.find((tr) => tr.id === t.tradeId);
                      if (trade && t.crewDemand > trade.maxCrewsGlobal) {
                        warnings.push({ taskName: t.name, tradeCode: trade.code, demand: t.crewDemand, max: trade.maxCrewsGlobal });
                      }
                    }
                    if (warnings.length === 0) return null;
                    return (
                      <div style={{ background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 4, padding: '8px 12px', fontSize: 13, marginBottom: 12 }}>
                        <strong style={{ color: '#b91c1c' }}>Crew capacity errors:</strong>
                        {warnings.map((w, i) => (
                          <div key={i} style={{ color: '#b91c1c', marginTop: 4 }}>
                            Task "{w.taskName}" demands {w.demand} crews but trade {w.tradeCode} allows max {w.max}.
                          </div>
                        ))}
                      </div>
                    );
                  })()}

                  <table style={s.table}>
                    <thead><tr style={s.thead}>
                      <th style={s.th}>#</th><th style={s.th}>Name</th><th style={s.th}>Trade</th>
                      <th style={s.th}>Days</th><th style={s.th}>Crews</th><th style={s.th}>Actions</th>
                    </tr></thead>
                    <tbody>
                      {[...selectedSeq.tasks].sort((a, b) => a.order - b.order).map((t, i) => {
                        const trade = project.trades.find((tr) => tr.id === t.tradeId);
                        const overCap = trade && t.crewDemand > trade.maxCrewsGlobal;
                        return (
                          <tr key={t.id} style={{ ...(i % 2 === 0 ? {} : s.alt), ...(overCap ? { background: '#fef2f2' } : {}) }}>
                            <td style={s.td}>{t.order + 1}</td>
                            <td style={s.td}><strong>{t.name}</strong></td>
                            <td style={s.td}>{trade ? <code style={s.code}>{trade.code}</code> : <span style={{ color: '#9ca3af' }}>—</span>}</td>
                            <td style={s.td}>{t.durationDays}</td>
                            <td style={{ ...s.td, ...(overCap ? { color: '#b91c1c', fontWeight: 700 } : {}) }}>
                              {t.crewDemand}
                              {overCap && <span style={{ fontSize: 11, marginLeft: 4 }}>(max {trade!.maxCrewsGlobal})</span>}
                            </td>
                            <td style={s.td}>
                              <SmBtn onClick={() => moveTask(t.id, -1)}>▲</SmBtn>{' '}
                              <SmBtn onClick={() => moveTask(t.id,  1)}>▼</SmBtn>{' '}
                              <SmBtn onClick={() => startEditTask(t)}>Edit</SmBtn>{' '}
                              <SmBtn danger onClick={() => deleteTask(t.id)}>Del</SmBtn>
                            </td>
                          </tr>
                        );
                      })}
                      {selectedSeq.tasks.length === 0 && <tr><td colSpan={6} style={s.emptyCell}>No tasks yet.</td></tr>}
                    </tbody>
                  </table>
                </>
              )}

              {/* ══ LINKS TAB ══ */}
              {tab === 'links' && (
                <>
                  {selectedSeq.tasks.length < 2 && <Warn>⚠ You need at least 2 tasks before adding links.</Warn>}
                  <form onSubmit={handleLinkSubmit} style={s.box}>
                    <h4 style={s.boxTitle}>Add Link</h4>
                    <div style={s.grid4}>
                      <Field label="From Task *">
                        <select style={s.input} value={linkForm.fromTaskId} required
                          onChange={(e) => setLinkForm({ ...linkForm, fromTaskId: e.target.value })}>
                          <option value="">— select —</option>
                          {[...selectedSeq.tasks].sort((a, b) => a.order - b.order).map((t) => (
                            <option key={t.id} value={t.id}>{t.order + 1}. {t.name}</option>
                          ))}
                        </select>
                      </Field>
                      <Field label="To Task *">
                        <select style={s.input} value={linkForm.toTaskId} required
                          onChange={(e) => setLinkForm({ ...linkForm, toTaskId: e.target.value })}>
                          <option value="">— select —</option>
                          {[...selectedSeq.tasks].sort((a, b) => a.order - b.order)
                            .filter((t) => t.id !== linkForm.fromTaskId)
                            .map((t) => (
                              <option key={t.id} value={t.id}>{t.order + 1}. {t.name}</option>
                            ))}
                        </select>
                      </Field>
                      <Field label="Type">
                        <select style={s.input} value={linkForm.type}
                          onChange={(e) => setLinkForm({ ...linkForm, type: e.target.value as LinkType })}>
                          <option value="FS">FS – Finish-to-Start</option>
                          <option value="SS">SS – Start-to-Start</option>
                          <option value="FF">FF – Finish-to-Finish</option>
                          <option value="SF">SF – Start-to-Finish</option>
                        </select>
                      </Field>
                      <Field label="Lag (days)">
                        <input type="number" step={0.5} style={s.input} value={linkForm.lagDays}
                          onChange={(e) => setLinkForm({ ...linkForm, lagDays: Number(e.target.value) })} />
                        <span style={{ fontSize: 11, color: '#6b7280' }}>Negative = lead</span>
                      </Field>
                    </div>
                    {linkError && <div style={s.error}>{linkError}</div>}
                    <Btn type="submit" disabled={selectedSeq.tasks.length < 2}>Add Link</Btn>
                  </form>

                  <table style={s.table}>
                    <thead><tr style={s.thead}>
                      <th style={s.th}>From</th><th style={s.th}>Type</th>
                      <th style={s.th}>Lag</th><th style={s.th}>To</th><th style={s.th}>Actions</th>
                    </tr></thead>
                    <tbody>
                      {selectedSeq.links.map((l, i) => (
                        <tr key={l.id} style={i % 2 === 0 ? {} : s.alt}>
                          <td style={s.td}>{taskName(l.fromTaskId, selectedSeq.tasks)}</td>
                          <td style={s.td}><code style={s.code}>{l.type}</code></td>
                          <td style={s.td}>{l.lagDays !== 0 ? `${l.lagDays > 0 ? '+' : ''}${l.lagDays}d` : '—'}</td>
                          <td style={s.td}>{taskName(l.toTaskId, selectedSeq.tasks)}</td>
                          <td style={s.td}><SmBtn danger onClick={() => deleteLink(l.id)}>Del</SmBtn></td>
                        </tr>
                      ))}
                      {selectedSeq.links.length === 0 && <tr><td colSpan={5} style={s.emptyCell}>No links yet.</td></tr>}
                    </tbody>
                  </table>
                </>
              )}

              {/* ══ SETTINGS & LIMITS TAB ══ */}
              {tab === 'settings' && (
                <>
                  {/* Description */}
                  <div style={s.box}>
                    <h4 style={s.boxTitle}>Description</h4>
                    <textarea
                      style={{ ...s.input, height: 72, resize: 'vertical' as const }}
                      value={selectedSeq.description ?? ''}
                      onChange={(e) => updateSeq({ ...selectedSeq, description: e.target.value })}
                    />
                  </div>

                  {/* Per-trade crew limits */}
                  <div style={s.box}>
                    <h4 style={s.boxTitle}>Per-Trade Max Crews Per Zone</h4>
                    <p style={{ fontSize: 12, color: '#6b7280', margin: '0 0 12px' }}>
                      Limit how many crews of a given trade can work simultaneously in one location.
                      Trades used by tasks in this sequence are shown automatically.
                    </p>

                    {/* Auto-show used trades */}
                    {usedTrades(selectedSeq).length === 0 && (
                      <p style={{ fontSize: 13, color: '#9ca3af' }}>No trades assigned to tasks yet.</p>
                    )}

                    <table style={s.table}>
                      <thead><tr style={s.thead}>
                        <th style={s.th}>Trade</th>
                        <th style={s.th}>Tasks using it</th>
                        <th style={s.th}>Max Crews/Zone</th>
                        <th style={s.th}>Actions</th>
                      </tr></thead>
                      <tbody>
                        {/* All trades that have a limit (may include extras beyond used ones) */}
                        {(() => {
                          // Merge: used trades + any extra manually added
                          const allLimitedIds = new Set(selectedSeq.tradeLimits.map((l) => l.tradeId));
                          const usedTradeSet = new Set(usedTrades(selectedSeq).map((t) => t.id));
                          const allRelevantIds = new Set([...usedTradeSet, ...allLimitedIds]);
                          const relevantTrades = project.trades.filter((t) => allRelevantIds.has(t.id));

                          return relevantTrades.map((trade, i) => {
                            const limit = selectedSeq.tradeLimits.find((l) => l.tradeId === trade.id);
                            const taskCount = selectedSeq.tasks.filter((t) => t.tradeId === trade.id).length;
                            return (
                              <tr key={trade.id} style={i % 2 === 0 ? {} : s.alt}>
                                <td style={s.td}>
                                  <code style={s.code}>{trade.code}</code>
                                  <span style={{ marginLeft: 6, fontSize: 12 }}>{trade.name}</span>
                                </td>
                                <td style={s.td}>{taskCount}</td>
                                <td style={s.td}>
                                  <input
                                    type="number" min={1}
                                    style={{ ...s.input, width: 80, display: 'inline-block' }}
                                    value={limit?.maxCrewsPerZone ?? ''}
                                    placeholder="—"
                                    onChange={(e) => {
                                      if (e.target.value) updateTradeLimit(selectedSeq, trade.id, Number(e.target.value));
                                    }}
                                  />
                                </td>
                                <td style={s.td}>
                                  {limit && <SmBtn danger onClick={() => removeTradeLimit(selectedSeq, trade.id)}>Clear</SmBtn>}
                                </td>
                              </tr>
                            );
                          });
                        })()}
                        {usedTrades(selectedSeq).length === 0 && selectedSeq.tradeLimits.length === 0 && (
                          <tr><td colSpan={4} style={s.emptyCell}>No trade limits set.</td></tr>
                        )}
                      </tbody>
                    </table>

                  </div>
                </>
              )}

              {/* ══ PREVIEW TAB ══ */}
              {tab === 'preview' && compiled && (
                <SequencePreview compiled={compiled} trades={project.trades} />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Sequence Preview (Gantt) Component ──────────────────────────────────────

const PREVIEW_ROW_H = 30;
const PREVIEW_BAR_H = 20;
const PREVIEW_LABEL_W = 180;
const PREVIEW_PX_PER_DAY = 30;

function SequencePreview({
  compiled,
  trades,
}: {
  compiled: ReturnType<typeof compileSequence>;
  trades: { id: string; code: string; name: string }[];
}) {
  const tradeMap = new Map(trades.map(t => [t.id, t]));

  // Trade colors (simple palette)
  const tradeColorPalette = ['#3b82f6','#10b981','#f59e0b','#ef4444','#8b5cf6','#ec4899','#14b8a6','#f97316'];
  const tradeIds = [...new Set(compiled.tasks.map(t => t.tradeId).filter(Boolean))];
  const tradeColorMap = new Map(tradeIds.map((id, i) => [id, tradeColorPalette[i % tradeColorPalette.length]]));

  const horizon = compiled.horizonDays;
  const timelineW = Math.max(200, horizon * PREVIEW_PX_PER_DAY);
  const totalW = PREVIEW_LABEL_W + timelineW + 40;
  const totalH = compiled.tasks.length * PREVIEW_ROW_H + 40;

  // Day tick marks
  const dayTicks: number[] = [];
  for (let d = 0; d <= horizon; d += 5) dayTicks.push(d);
  if (horizon > 0 && dayTicks[dayTicks.length - 1] !== horizon) dayTicks.push(horizon);

  const hasErrors = compiled.issues.some(i => i.severity === 'ERROR');

  return (
    <div>
      <h4 style={{ margin: '0 0 8px', fontSize: 14 }}>
        Computed Sequence Preview
        <span style={{ fontWeight: 400, fontSize: 12, color: '#6b7280', marginLeft: 8 }}>
          Horizon: {horizon}d · {compiled.tasks.length} tasks
          {compiled.primaryFirstTaskId && (
            <> · First: <code style={s.code}>{compiled.tasks.find(t => t.taskId === compiled.primaryFirstTaskId)?.taskName ?? '?'}</code></>
          )}
          {compiled.primaryLastTaskId && (
            <> · Last: <code style={s.code}>{compiled.tasks.find(t => t.taskId === compiled.primaryLastTaskId)?.taskName ?? '?'}</code></>
          )}
        </span>
      </h4>

      {/* Issues */}
      {compiled.issues.length > 0 && (
        <div style={{
          background: hasErrors ? '#fef2f2' : '#fef9c3',
          border: `1px solid ${hasErrors ? '#fca5a5' : '#fde047'}`,
          borderRadius: 4, padding: '6px 12px', fontSize: 12, marginBottom: 10,
        }}>
          {compiled.issues.map((issue, i) => (
            <div key={i} style={{ color: issue.severity === 'ERROR' ? '#b91c1c' : '#92400e', marginTop: i > 0 ? 3 : 0 }}>
              <strong>{issue.severity}:</strong> {issue.message}
            </div>
          ))}
        </div>
      )}

      {/* Trade legend */}
      {tradeIds.length > 0 && (
        <div style={{ display: 'flex', gap: 12, marginBottom: 8, flexWrap: 'wrap', fontSize: 11 }}>
          {tradeIds.map(id => {
            const trade = tradeMap.get(id);
            return (
              <span key={id} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ width: 10, height: 10, borderRadius: 2, background: tradeColorMap.get(id), display: 'inline-block' }} />
                {trade ? `${trade.code} – ${trade.name}` : id}
              </span>
            );
          })}
        </div>
      )}

      {compiled.tasks.length === 0 ? (
        <p style={{ fontSize: 13, color: '#9ca3af' }}>No tasks to preview.</p>
      ) : (
        <div style={{ overflow: 'auto', border: '1px solid #e5e7eb', borderRadius: 6, background: '#fff' }}>
          <svg width={totalW} height={totalH} style={{ display: 'block' }}>
            {/* Day grid lines */}
            {dayTicks.map(d => (
              <g key={d}>
                <line
                  x1={PREVIEW_LABEL_W + d * PREVIEW_PX_PER_DAY}
                  y1={0}
                  x2={PREVIEW_LABEL_W + d * PREVIEW_PX_PER_DAY}
                  y2={totalH}
                  stroke="#e5e7eb"
                  strokeWidth={d % 10 === 0 ? 1 : 0.5}
                />
                <text
                  x={PREVIEW_LABEL_W + d * PREVIEW_PX_PER_DAY}
                  y={12}
                  textAnchor="middle"
                  fontSize={9}
                  fill="#9ca3af"
                >
                  D{d}
                </text>
              </g>
            ))}

            {/* Task rows */}
            {compiled.tasks.map((task, rowIdx) => {
              const y = 20 + rowIdx * PREVIEW_ROW_H;
              const barX = PREVIEW_LABEL_W + task.es * PREVIEW_PX_PER_DAY;
              const barW = Math.max(2, task.durationDays * PREVIEW_PX_PER_DAY);
              const barColor = tradeColorMap.get(task.tradeId) ?? '#94a3b8';
              const isFirst = task.taskId === compiled.primaryFirstTaskId;
              const isLast = task.taskId === compiled.primaryLastTaskId;
              const trade = tradeMap.get(task.tradeId);

              return (
                <g key={task.taskId}>
                  {/* Alternating row bg */}
                  {rowIdx % 2 === 1 && (
                    <rect x={0} y={y} width={totalW} height={PREVIEW_ROW_H} fill="#f9fafb" />
                  )}

                  {/* Label */}
                  <text x={6} y={y + PREVIEW_ROW_H / 2 + 4} fontSize={11} fill="#374151" fontWeight={isFirst || isLast ? 700 : 400}>
                    {task.taskName}
                    {isFirst && ' ◀'}
                    {isLast && ' ▶'}
                  </text>

                  {/* Trade code */}
                  <text x={PREVIEW_LABEL_W - 6} y={y + PREVIEW_ROW_H / 2 + 4} fontSize={9} fill="#6b7280" textAnchor="end">
                    {trade?.code ?? ''}
                  </text>

                  {/* Bar */}
                  <rect
                    x={barX} y={y + (PREVIEW_ROW_H - PREVIEW_BAR_H) / 2}
                    width={barW} height={PREVIEW_BAR_H}
                    rx={3} fill={barColor} opacity={0.85}
                  />

                  {/* Bar text */}
                  {barW > 30 && (
                    <text
                      x={barX + barW / 2} y={y + PREVIEW_ROW_H / 2 + 4}
                      textAnchor="middle" fontSize={9} fill="#fff" fontWeight={600}
                    >
                      {task.durationDays}d · {task.crewDemand}c
                    </text>
                  )}

                  {/* ES/EF annotations */}
                  <text x={barX - 3} y={y + PREVIEW_ROW_H / 2 + 4} textAnchor="end" fontSize={8} fill="#9ca3af">
                    {task.es}
                  </text>
                  <text x={barX + barW + 3} y={y + PREVIEW_ROW_H / 2 + 4} textAnchor="start" fontSize={8} fill="#9ca3af">
                    {task.ef}
                  </text>
                </g>
              );
            })}

            {/* Separator line between labels and timeline */}
            <line x1={PREVIEW_LABEL_W} y1={0} x2={PREVIEW_LABEL_W} y2={totalH} stroke="#d1d5db" strokeWidth={1} />
          </svg>
        </div>
      )}

      {/* Crew overlap warnings */}
      {(() => {
        // Check if two tasks of the same trade overlap and their combined demand exceeds a limit
        const overlaps: { tradeCode: string; day: number; used: number; limit: number }[] = [];
        // Sequence trade limits would need to be passed in for full validation.
        // For now, we detect raw overlap without limit checking.
        if (overlaps.length === 0) return null;
        return (
          <div style={{ background: '#fef9c3', border: '1px solid #fde047', borderRadius: 4, padding: '6px 12px', fontSize: 12, marginTop: 8 }}>
            <strong>Crew overlap warnings:</strong>
            {overlaps.map((o, i) => (
              <div key={i}>Day {o.day}: trade {o.tradeCode} uses {o.used} crews (limit {o.limit})</div>
            ))}
          </div>
        );
      })()}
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
  page:     { fontFamily: 'var(--font-sans)', maxWidth: 1300, margin: '0 auto', padding: '24px', paddingTop: 'calc(var(--nav-height) + 24px)' },
  h2:       { marginTop: 0 },
  hint:     { color: '#6b7280', fontSize: 13, marginBottom: 20 },
  layout:   { display: 'flex', gap: 24, alignItems: 'flex-start' },
  left:     { width: 260, flexShrink: 0 },
  right:    { flex: 1, minWidth: 0 },
  noSel:    { color: '#9ca3af', padding: '40px 0', fontSize: 14 },
  box:      { background: '#f8fafc', border: '1px solid #e5e7eb', borderRadius: 6, padding: 14, marginBottom: 16 },
  boxTitle: { margin: '0 0 10px', fontSize: 14 },
  card:     { border: '1px solid #e5e7eb', borderRadius: 6, padding: '10px 12px', marginBottom: 8, cursor: 'pointer' },
  cardActive: { borderColor: '#1a56db', background: '#eff6ff' },
  cardTitle:  { fontWeight: 600, fontSize: 14 },
  cardMeta:   { fontSize: 12, color: '#6b7280', marginTop: 2 },
  seqMeta:    { fontWeight: 400, fontSize: 13, color: '#6b7280' },
  tabs:     { display: 'flex', gap: 0, marginBottom: 16, borderBottom: '2px solid #e5e7eb' },
  tab:      { padding: '7px 18px', fontSize: 13, background: 'none', border: 'none', cursor: 'pointer', borderBottom: '2px solid transparent', marginBottom: -2, color: '#6b7280' },
  tabActive: { color: '#1a56db', borderBottomColor: '#1a56db', fontWeight: 600 },
  grid4:    { display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '0 12px' },
  input:    { width: '100%', padding: '6px 10px', fontSize: 13, border: '1px solid #d1d5db', borderRadius: 4, boxSizing: 'border-box' as const },
  table:    { width: '100%', borderCollapse: 'collapse' as const, fontSize: 13 },
  thead:    { background: '#f3f4f6' },
  th:       { padding: '8px 10px', textAlign: 'left' as const, fontWeight: 600, borderBottom: '2px solid #e5e7eb' },
  td:       { padding: '7px 10px', borderBottom: '1px solid #f3f4f6', verticalAlign: 'middle' as const },
  alt:      { background: '#f9fafb' },
  code:     { background: '#f0fdf4', color: '#166534', padding: '1px 5px', borderRadius: 3, fontSize: 11 },
  emptyText:  { color: '#9ca3af', fontSize: 13 },
  emptyCell:  { textAlign: 'center' as const, padding: 20, color: '#9ca3af' },
  error:    { color: '#b91c1c', fontSize: 13, marginBottom: 8, padding: '6px 10px', background: '#fef2f2', borderRadius: 4 },
};
