// src/pages/SchedulePage.tsx – Module 2: Premium Schedule Dashboard
import { useState, useMemo, useCallback, useEffect, Fragment } from 'react';
import { useProjectContext } from '../context/ProjectContext';
import { ProjectNav } from '../components/ProjectNav';
import { computeFullSchedule, computeScheduleConstantMob, computeScheduleFastest } from '../engine/scheduler';
import { exportCSV, exportScheduleReportJSON, downloadFile } from '../engine/exports';
import { exportCanonicalScheduleJSON } from '../engine/canonicalExport';
import { exportCanonicalToXER } from '../engine/p6ExportService';
import { buildCrewCurve, getPeakCrews } from '../engine/utilization';
import { CrewUtilChart } from '../components/CrewUtilChart';
import { GanttBoard } from '../components/board/GanttBoard';
import { Button } from '../components/ui/Button';
import { Badge, TradeChip, CodeBadge } from '../components/ui/Badge';
import { SegmentedControl } from '../components/ui/SegmentedControl';
import { Select } from '../components/ui/Select';
import type { FullScheduleResult, ScheduledTask, IssueSeverity } from '../engine/types';

type ViewTab = 'table' | 'board' | 'gantt';
type BoardSort = 'location' | 'train';
type ScheduleMode = 'takt' | 'constant_mob' | 'fastest';

export default function SchedulePage() {
  const { project, saveProject } = useProjectContext();
  const [trainFilter, setTrainFilter] = useState<string>('__all__');
  const [viewTab, setViewTab] = useState<ViewTab>('table');
  const [compact, setCompact] = useState(false);
  const [issuesOpen, setIssuesOpen] = useState(true);
  const [issueLimit, setIssueLimit] = useState(8);
  const [issueSeverityFilter, setIssueSeverityFilter] = useState<'ALL' | IssueSeverity>('ALL');
  const [boardSort, setBoardSort] = useState<BoardSort>('location');
  const [utilTradeFilter, setUtilTradeFilter] = useState<string>('__all__');
  const [utilSeqFilter, setUtilSeqFilter] = useState<string>('__all__');
  const [utilOpen, setUtilOpen] = useState(true);
  const [scheduleMode, setScheduleMode] = useState<ScheduleMode>('takt');

  const isFrozen = ((project as unknown as Record<string, unknown>)['isFrozen'] as boolean | undefined) ?? false;

  // ── Lock body scroll when in Gantt view ────────────────────────────────────
  useEffect(() => {
    if (viewTab === 'gantt') {
      const prev = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => { document.body.style.overflow = prev; };
    }
  }, [viewTab]);

  // ── Compute schedule ─────────────────────────────────────────────────────────
  const result: FullScheduleResult = useMemo(
    () => {
      switch (scheduleMode) {
        case 'constant_mob': return computeScheduleConstantMob(project);
        case 'fastest':      return computeScheduleFastest(project);
        default:             return computeFullSchedule(project);
      }
    },
    [project, scheduleMode],
  );

  // ── Filtered items ───────────────────────────────────────────────────────────
  const filteredItems = useMemo(() => {
    if (trainFilter === '__all__') return result.items;
    return result.items.filter(i => i.trainId === trainFilter);
  }, [result.items, trainFilter]);

  // ── Train options ─────────────────────────────────────────────────────────────
  const trainOptions = useMemo(() =>
    project.taktTrains.map(t => [t.id, t.name] as [string, string]),
    [project.taktTrains],
  );

  // ── Issues filtered ──────────────────────────────────────────────────────────
  const filteredIssues = useMemo(() => {
    let issues = result.issues;
    if (trainFilter !== '__all__') {
      issues = issues.filter(i => !i.trainId || i.trainId === trainFilter);
    }
    if (issueSeverityFilter !== 'ALL') {
      issues = issues.filter(i => i.severity === issueSeverityFilter);
    }
    return issues;
  }, [result.issues, trainFilter, issueSeverityFilter]);

  // ── Location lookup ──────────────────────────────────────────────────────────
  const locMap = useMemo(
    () => new Map(project.locations.map(l => [l.id, l])),
    [project.locations],
  );

  // ── Trade color helper ───────────────────────────────────────────────────────
  const tradeColors = useMemo(() => {
    const palette = ['#6366f1','#10b981','#f59e0b','#ef4444','#8b5cf6','#06b6d4','#f97316','#ec4899','#14b8a6','#84cc16'];
    const map = new Map<string, string>();
    project.trades.forEach((t, i) => map.set(t.id, palette[i % palette.length]));
    return map;
  }, [project.trades]);

  // ── Crew utilisation curve ──────────────────────────────────────────────────
  const utilSequenceOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const item of result.items) {
      if (!seen.has(item.sequenceId)) seen.set(item.sequenceId, item.sequenceName);
    }
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [result.items]);

  const utilCurve = useMemo(() => buildCrewCurve(
    filteredItems,
    {
      tradeId: utilTradeFilter !== '__all__' ? utilTradeFilter : undefined,
      sequenceId: utilSeqFilter !== '__all__' ? utilSeqFilter : undefined,
    },
  ), [filteredItems, utilTradeFilter, utilSeqFilter]);

  const utilPeak = useMemo(() => getPeakCrews(utilCurve), [utilCurve]);

  const utilLimit = useMemo(() => {
    if (utilTradeFilter === '__all__') return undefined;
    const trade = project.trades.find(t => t.id === utilTradeFilter);
    return trade?.maxCrewsGlobal;
  }, [utilTradeFilter, project.trades]);

  const utilAccentColor = useMemo(() => {
    if (utilTradeFilter !== '__all__') return tradeColors.get(utilTradeFilter) ?? '#6366f1';
    return '#6366f1';
  }, [utilTradeFilter, tradeColors]);

  const utilTitle = useMemo(() => {
    const parts: string[] = ['Crew Utilisation'];
    if (utilTradeFilter !== '__all__') {
      const trade = project.trades.find(t => t.id === utilTradeFilter);
      if (trade) parts.push(`— ${trade.code}`);
    }
    if (utilSeqFilter !== '__all__') {
      const name = utilSequenceOptions.find(([id]) => id === utilSeqFilter)?.[1];
      if (name) parts.push(`/ ${name}`);
    }
    return parts.join(' ');
  }, [utilTradeFilter, utilSeqFilter, project.trades, utilSequenceOptions]);

  // ── Location hierarchy depth helper ──────────────────────────────────────────
  const locDepth = useMemo(() => {
    const depths = new Map<string, number>();
    function getDepth(locId: string): number {
      if (depths.has(locId)) return depths.get(locId)!;
      const loc = locMap.get(locId);
      if (!loc || !loc.parentId) {
        depths.set(locId, 0);
        return 0;
      }
      const d = getDepth(loc.parentId) + 1;
      depths.set(locId, d);
      return d;
    }
    for (const loc of project.locations) getDepth(loc.id);
    return depths;
  }, [project.locations, locMap]);

  // ── Location parent name helper ──────────────────────────────────────────────
  const locParentName = useCallback((locId: string): string | null => {
    const loc = locMap.get(locId);
    if (!loc || !loc.parentId) return null;
    const parent = locMap.get(loc.parentId);
    return parent?.name ?? null;
  }, [locMap]);

  // ── Geo-temporal board data (Teamoty-style) ──────────────────────────────────
  // Axes: Rows = Locations, Columns = Tasks (in sequence order)
  // Cells keyed by trainId__taskId__locationId
  const geoBoard = useMemo(() => {
    // Group items by train
    const byTrain = new Map<string, ScheduledTask[]>();
    for (const item of filteredItems) {
      if (!byTrain.has(item.trainId)) byTrain.set(item.trainId, []);
      byTrain.get(item.trainId)!.push(item);
    }

    // Collect task columns (from sequences, in order)
    type TaskCol = {
      taskId: string;
      taskName: string;
      taskCode: string;
      tradeId: string;
      tradeName: string;
      tradeCode: string;
      order: number;
      trainId: string;
      trainName: string;
    };

    const taskCols: TaskCol[] = [];
    const seenTaskKeys = new Set<string>();

    for (const [trainId, items] of byTrain) {
      const train = project.taktTrains.find(t => t.id === trainId);
      const sequence = train ? project.sequences.find(s => s.id === train.sequenceId) : null;
      const tasks = (sequence?.tasks ?? []).slice().sort((a, b) => a.order - b.order);

      for (const t of tasks) {
        const key = `${trainId}__${t.id}`;
        if (!seenTaskKeys.has(key)) {
          seenTaskKeys.add(key);
          // Find a matching item for trade info
          const sample = items.find(i => i.taskId === t.id);
          taskCols.push({
            taskId: t.id,
            taskName: t.name,
            taskCode: (t as unknown as Record<string, unknown>)['code'] as string || '',
            tradeId: t.tradeId,
            tradeName: sample?.tradeName ?? '',
            tradeCode: sample?.tradeCode ?? '',
            order: t.order,
            trainId,
            trainName: train?.name ?? trainId,
          });
        }
      }
    }

    // Collect location rows (from programs, in order, with hierarchy)
    type LocRow = {
      locationId: string;
      locationName: string;
      locationCode: string;
      depth: number;
      parentName: string | null;
    };

    const locRows: LocRow[] = [];
    const seenLocs = new Set<string>();

    for (const [, ] of byTrain) {
      // Get locations from programs in order
    }

    // Collect from all programs that are used by filtered trains
    const trainIds = new Set(byTrain.keys());
    for (const train of project.taktTrains) {
      if (!trainIds.has(train.id)) continue;
      const program = project.programs.find(p => p.id === train.programId);
      if (!program) continue;
      for (const locId of program.locationPathIds) {
        if (!seenLocs.has(locId)) {
          seenLocs.add(locId);
          const loc = locMap.get(locId);
          locRows.push({
            locationId: locId,
            locationName: loc?.name ?? locId,
            locationCode: loc?.code ?? '',
            depth: locDepth.get(locId) ?? 0,
            parentName: locParentName(locId) ?? null,
          });
        }
      }
    }

    // Sort location rows by hierarchy if boardSort === 'location'
    if (boardSort === 'location') {
      // Build hierarchical order: group by parent, then by their order in the project.locations list
      const locOrder = new Map<string, number>();
      project.locations.forEach((l, i) => locOrder.set(l.id, i));
      locRows.sort((a, b) => (locOrder.get(a.locationId) ?? 0) - (locOrder.get(b.locationId) ?? 0));
    }

    // Sort task columns
    if (boardSort === 'train') {
      taskCols.sort((a, b) => {
        if (a.trainName !== b.trainName) return a.trainName.localeCompare(b.trainName);
        return a.order - b.order;
      });
    } else {
      taskCols.sort((a, b) => {
        if (a.order !== b.order) return a.order - b.order;
        return a.trainName.localeCompare(b.trainName);
      });
    }

    // Build cell lookup: key = trainId__taskId__locationId
    const cells = new Map<string, ScheduledTask>();
    for (const item of filteredItems) {
      cells.set(`${item.trainId}__${item.taskId}__${item.locationId}`, item);
    }

    return { taskCols, locRows, cells };
  }, [filteredItems, project.taktTrains, project.programs, project.sequences, locMap, locDepth, locParentName, boardSort, project.locations]);

  // ── Color helpers ─────────────────────────────────────────────────────────────
  function contrastText(hex: string): string {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return lum > 0.55 ? '#1a1a1a' : '#ffffff';
  }

  function lighten(hex: string, amount: number): string {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    const nr = Math.min(255, Math.round(r + (255 - r) * amount));
    const ng = Math.min(255, Math.round(g + (255 - g) * amount));
    const nb = Math.min(255, Math.round(b + (255 - b) * amount));
    return `#${nr.toString(16).padStart(2, '0')}${ng.toString(16).padStart(2, '0')}${nb.toString(16).padStart(2, '0')}`;
  }

  // ── Exports ──────────────────────────────────────────────────────────────────
  const handleExportCSV = useCallback(() => {
    const filtered: FullScheduleResult = { ...result, items: filteredItems };
    const csv = exportCSV(filtered);
    const safeName = project.name.replace(/[^a-zA-Z0-9]/g, '_');
    downloadFile(csv, `${safeName}_schedule.csv`, 'text/csv;charset=utf-8;');
  }, [result, filteredItems, project.name]);

  const handleExportJSON = useCallback(() => {
    const filtered: FullScheduleResult = { ...result, items: filteredItems };
    const json = exportScheduleReportJSON(filtered);
    const safeName = project.name.replace(/[^a-zA-Z0-9]/g, '_');
    downloadFile(json, `${safeName}_schedule.json`, 'application/json');
    console.log(`[Export] Schedule Report JSON exported (${filteredItems.length} items)`);
  }, [result, filteredItems, project.name]);

  const [p6Exporting, setP6Exporting] = useState(false);

  const handleExportCanonical = useCallback(async () => {
    try {
      setP6Exporting(true);
      console.log('[Export] Building canonical schedule…');

      // 1. Build canonical JSON (already implemented)
      const json = exportCanonicalScheduleJSON(project, result);
      console.log(`[Export] Canonical JSON ready (${json.length} chars)`);

      // 2. POST to backend → MPXJ converts to XER → blob comes back
      const { blob, filename } = await exportCanonicalToXER(json);

      // 3. Trigger browser download (no intermediate JSON file)
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      console.log(`[Export] XER generated successfully — ${filename} (${blob.size} bytes)`);
    } catch (err) {
      console.error('[Export] XER export failed:', err);
      alert(`P6 export failed:\n${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setP6Exporting(false);
    }
  }, [project, result]);

  // ── Counts ───────────────────────────────────────────────────────────────────
  const errorCount = result.issues.filter(i => i.severity === 'ERROR').length;
  const warnCount  = result.issues.filter(i => i.severity === 'WARN').length;

  // ── Render ───────────────────────────────────────────────────────────────────
  const isGanttView = viewTab === 'gantt' && filteredItems.length > 0;

  return (
    <div
      className="page-container"
      style={isGanttView ? { height: '100vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' } : undefined}
    >
      <ProjectNav projectId={project.id} />

      {/* ── Page Header ── */}
      <div className="page-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <h1 className="page-header__title">Schedule</h1>
          {isFrozen && <Badge variant="error" dot>Frozen</Badge>}
        </div>
        <p className="page-header__subtitle">
          {result.projectName} &middot; Start: {result.projectStartDate} &middot;
          Generated {new Date(result.generatedAt).toLocaleTimeString()}
        </p>
      </div>

      {/* ── Summary Cards ── (hidden in gantt view) */}
      {!isGanttView && <div className="summary-cards">
        <div className="summary-card">
          <div className="summary-card__value" style={{ color: 'var(--c-primary-600)' }}>
            {filteredItems.length}
          </div>
          <div className="summary-card__label">Items</div>
        </div>
        <div className="summary-card">
          <div className="summary-card__value" style={{ color: errorCount > 0 ? 'var(--c-error-600)' : 'var(--c-gray-400)' }}>
            {errorCount}
          </div>
          <div className="summary-card__label">Errors</div>
        </div>
        <div className="summary-card">
          <div className="summary-card__value" style={{ color: warnCount > 0 ? 'var(--c-warn-600)' : 'var(--c-gray-400)' }}>
            {warnCount}
          </div>
          <div className="summary-card__label">Warnings</div>
        </div>
        <div className="summary-card">
          <div className="summary-card__value" style={{ color: 'var(--c-info-600)' }}>
            {project.taktTrains.length}
          </div>
          <div className="summary-card__label">Trains</div>
        </div>
      </div>}

      {/* ── Controls Bar ── */}
      <div className="controls-bar">
        <div className="controls-bar__group">
          <span className="controls-bar__label">Mode</span>
          <SegmentedControl
            options={[
              { value: 'takt' as ScheduleMode, label: 'Takt Time' },
              { value: 'constant_mob' as ScheduleMode, label: 'Constant Mobilization' },
              { value: 'fastest' as ScheduleMode, label: 'Fastest Schedule' },
            ]}
            value={scheduleMode}
            onChange={setScheduleMode}
          />
        </div>

        <div className="controls-bar__separator" />

        <div className="controls-bar__group">
          <Select
            label="Train"
            value={trainFilter}
            onChange={e => setTrainFilter(e.target.value)}
            style={{ minWidth: 180 }}
          >
            <option value="__all__">All Trains ({result.items.length})</option>
            {trainOptions.map(([id, name]) => (
              <option key={id} value={id}>{name}</option>
            ))}
          </Select>
        </div>

        <div className="controls-bar__separator" />

        <div className="controls-bar__group">
          <span className="controls-bar__label">View</span>
          <SegmentedControl
            options={[
              { value: 'table' as ViewTab, label: 'Table' },
              { value: 'board' as ViewTab, label: 'Takt Board' },
              { value: 'gantt' as ViewTab, label: 'Gantt' },
            ]}
            value={viewTab}
            onChange={setViewTab}
          />
        </div>

        {viewTab === 'table' && (
          <>
            <div className="controls-bar__separator" />
            <div className="controls-bar__group">
              <span className="controls-bar__label">Density</span>
              <SegmentedControl
                options={[
                  { value: 'comfortable', label: 'Comfortable' },
                  { value: 'compact', label: 'Compact' },
                ]}
                value={compact ? 'compact' : 'comfortable'}
                onChange={(v) => setCompact(v === 'compact')}
              />
            </div>
          </>
        )}

        {viewTab === 'board' && (
          <>
            <div className="controls-bar__separator" />
            <div className="controls-bar__group">
              <span className="controls-bar__label">Sort</span>
              <SegmentedControl
                options={[
                  { value: 'location' as BoardSort, label: 'By Location' },
                  { value: 'train' as BoardSort, label: 'By Train' },
                ]}
                value={boardSort}
                onChange={setBoardSort}
              />
            </div>
          </>
        )}

        <div style={{ flex: 1 }} />

        <div className="controls-bar__group">
          <Button variant="secondary" size="sm" onClick={handleExportCSV}>
            CSV
          </Button>
          <Button variant="secondary" size="sm" onClick={handleExportJSON}>
            Schedule Report
          </Button>
          <Button variant="primary" size="sm" onClick={handleExportCanonical} disabled={p6Exporting}>
            {p6Exporting ? 'Exporting…' : 'P6 Export'}
          </Button>
        </div>
      </div>

      {/* ── Issues Panel ── (hidden in gantt view) */}
      {!isGanttView && result.issues.length > 0 && (
        <div className="issues-panel">
          <div
            className="issues-panel__header"
            onClick={() => setIssuesOpen(!issuesOpen)}
            role="button"
            aria-expanded={issuesOpen}
            tabIndex={0}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setIssuesOpen(!issuesOpen); }}}
          >
            <span className="issues-panel__title">Issues</span>
            {errorCount > 0 && <Badge variant="error" dot>{errorCount} error{errorCount > 1 ? 's' : ''}</Badge>}
            {warnCount > 0 && <Badge variant="warning" dot>{warnCount} warning{warnCount > 1 ? 's' : ''}</Badge>}

            <div className="issues-panel__filters" onClick={e => e.stopPropagation()}>
              <select
                value={issueSeverityFilter}
                onChange={e => setIssueSeverityFilter(e.target.value as 'ALL' | IssueSeverity)}
                style={{
                  padding: '3px 8px', fontSize: 'var(--text-sm)', border: '1px solid var(--c-gray-200)',
                  borderRadius: 'var(--radius-sm)', background: 'var(--c-white)', fontFamily: 'var(--font-sans)',
                  cursor: 'pointer',
                }}
                aria-label="Filter issues by severity"
              >
                <option value="ALL">All</option>
                <option value="ERROR">Errors</option>
                <option value="WARN">Warnings</option>
                <option value="INFO">Info</option>
              </select>
            </div>

            <span className={`issues-panel__chevron${issuesOpen ? ' issues-panel__chevron--open' : ''}`}>
              &#9660;
            </span>
          </div>
          {issuesOpen && (
            <div className="issues-panel__body">
              {filteredIssues.slice(0, issueLimit).map((issue, i) => (
                <div key={i} className="issues-panel__row">
                  <Badge
                    variant={issue.severity === 'ERROR' ? 'error' : issue.severity === 'WARN' ? 'warning' : 'info'}
                  >
                    {issue.severity}
                  </Badge>
                  <span style={{ lineHeight: 'var(--leading-relaxed)', color: 'var(--c-gray-700)' }}>
                    {issue.message}
                  </span>
                </div>
              ))}
              {filteredIssues.length > issueLimit && (
                <div
                  className="issues-panel__more"
                  onClick={() => setIssueLimit(prev => prev + 20)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={e => { if (e.key === 'Enter') setIssueLimit(prev => prev + 20); }}
                >
                  Show {Math.min(filteredIssues.length - issueLimit, 20)} more
                  ({filteredIssues.length - issueLimit} remaining)
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── Crew Utilisation Curve ── (hidden in gantt view) */}
      {!isGanttView && filteredItems.length > 0 && (
        <div style={{ marginBottom: 0 }}>
          {/* Collapsible header + filters */}
          <div style={US.header}>
            <button
              onClick={() => setUtilOpen(!utilOpen)}
              style={US.toggleBtn}
              aria-expanded={utilOpen}
            >
              <span style={US.toggleChevron}>{utilOpen ? '\u25BC' : '\u25B6'}</span>
              <span style={US.headerTitle}>Crew Utilisation</span>
            </button>

            {utilOpen && (
              <div style={US.filters}>
                <Select
                  label="Trade"
                  value={utilTradeFilter}
                  onChange={e => setUtilTradeFilter(e.target.value)}
                  style={{ minWidth: 160 }}
                >
                  <option value="__all__">All Trades</option>
                  {project.trades.map(t => (
                    <option key={t.id} value={t.id}>{t.code} — {t.name}</option>
                  ))}
                </Select>

                <Select
                  label="Sequence"
                  value={utilSeqFilter}
                  onChange={e => setUtilSeqFilter(e.target.value)}
                  style={{ minWidth: 160 }}
                >
                  <option value="__all__">All Sequences</option>
                  {utilSequenceOptions.map(([id, name]) => (
                    <option key={id} value={id}>{name}</option>
                  ))}
                </Select>

                {/* Capacity badge */}
                {utilCurve.length > 0 && utilLimit !== undefined && utilLimit > 0 && (
                  utilPeak > utilLimit
                    ? <Badge variant="error" dot>Capacity exceeded ({utilPeak}/{utilLimit})</Badge>
                    : <Badge variant="success" dot>Within capacity ({utilPeak}/{utilLimit})</Badge>
                )}
                {utilCurve.length > 0 && (utilLimit === undefined || utilLimit <= 0) && (
                  <span style={{ fontSize: 'var(--text-xs)', color: 'var(--c-gray-400)' }}>
                    Peak: {utilPeak} crews
                  </span>
                )}
              </div>
            )}
          </div>

          {utilOpen && (
            <CrewUtilChart
              curve={utilCurve}
              limit={utilLimit}
              title={utilTitle}
              accentColor={utilAccentColor}
            />
          )}
        </div>
      )}

      {/* ── Empty state ── (hidden in gantt view) */}
      {!isGanttView && result.items.length === 0 && result.issues.length === 0 && (
        <div className="empty-state">
          <div className="empty-state__icon">
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
              <line x1="16" y1="2" x2="16" y2="6" />
              <line x1="8" y1="2" x2="8" y2="6" />
              <line x1="3" y1="10" x2="21" y2="10" />
            </svg>
          </div>
          <div className="empty-state__text">
            No schedule to display. Define takt trains with sequences and programs, then return here to see the computed schedule.
          </div>
        </div>
      )}

      {/* ── Table View ── */}
      {viewTab === 'table' && filteredItems.length > 0 && (
        <div className="data-table-wrap">
          <div className="data-table-scroll">
            <table className={`data-table${compact ? ' data-table--compact' : ''}`}>
              <thead>
                <tr>
                  <th>Train</th>
                  <th>Location</th>
                  <th>Task</th>
                  <th>Trade</th>
                  <th style={{ textAlign: 'right' }}>Crews</th>
                  <th>Start</th>
                  <th>Finish</th>
                  <th>Offsets</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((item) => {
                  const color = tradeColors.get(item.tradeId) ?? '#6b7280';
                  return (
                    <tr key={item.id}>
                      <td>
                        <Badge variant="primary">{item.trainName}</Badge>
                      </td>
                      <td>
                        <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          {item.locationCode && <CodeBadge>{item.locationCode}</CodeBadge>}
                          <span>{item.locationName}</span>
                        </span>
                      </td>
                      <td>
                        <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          {item.taskCode && <CodeBadge>{item.taskCode}</CodeBadge>}
                          <strong style={{ fontWeight: 600, color: 'var(--c-gray-900)' }}>{item.taskName}</strong>
                        </span>
                      </td>
                      <td>
                        <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                          <TradeChip color={color} size="md">{item.tradeCode}</TradeChip>
                          <span style={{ color: 'var(--c-gray-500)', fontSize: 'var(--text-sm)' }}>{item.tradeName}</span>
                        </span>
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                        {item.crewDemand}
                      </td>
                      <td>
                        <span className="mono" style={{ fontSize: 'var(--text-sm)', color: 'var(--c-gray-700)' }}>
                          {item.startDate}
                        </span>
                      </td>
                      <td>
                        <span className="mono" style={{ fontSize: 'var(--text-sm)', color: 'var(--c-gray-700)' }}>
                          {item.endDate}
                        </span>
                      </td>
                      <td>
                        <span className="mono" style={{ fontSize: 'var(--text-xs)', color: 'var(--c-gray-500)' }}>
                          D{item.startOffsetDays} &rarr; D{item.endOffsetDays}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {viewTab === 'table' && filteredItems.length === 0 && result.items.length > 0 && (
        <div className="empty-state">
          <div className="empty-state__icon" style={{ fontSize: '2rem' }}>
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </div>
          <div className="empty-state__text">No items match the current filter.</div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════
          Geo-Temporal Takt Board (Teamoty-style)
          Rows = Locations (hierarchical)
          Columns = Tasks (in sequence order, colored by trade)
          ═══════════════════════════════════════════════════════════════════ */}
      {viewTab === 'board' && geoBoard.locRows.length > 0 && (
        <div>
          {/* Trade legend bar */}
          <div style={BS.legend}>
            {project.trades.map(t => {
              const color = tradeColors.get(t.id) ?? '#6b7280';
              return (
                <div key={t.id} style={BS.legendItem}>
                  <div style={{ ...BS.legendSwatch, background: color }} />
                  <span style={BS.legendLabel}>{t.code} — {t.name}</span>
                </div>
              );
            })}
          </div>

          {/* Scrollable matrix */}
          <div style={BS.scrollWrap}>
            <table style={BS.table} cellSpacing={0} cellPadding={0}>
              {/* ── Column headers: Tasks ── */}
              <thead>
                {/* If showing by train, add a train-group header row */}
                {boardSort === 'train' && (() => {
                  // Group consecutive task cols by train
                  const groups: { trainName: string; count: number }[] = [];
                  let prev = '';
                  for (const col of geoBoard.taskCols) {
                    if (col.trainId !== prev) {
                      groups.push({ trainName: col.trainName, count: 1 });
                      prev = col.trainId;
                    } else {
                      groups[groups.length - 1].count++;
                    }
                  }
                  return (
                    <tr>
                      <th style={BS.trainGroupCorner} />
                      {groups.map((g, i) => (
                        <th
                          key={i}
                          colSpan={g.count}
                          style={BS.trainGroupHead}
                        >
                          {g.trainName}
                        </th>
                      ))}
                    </tr>
                  );
                })()}
                <tr>
                  {/* Corner: Location label */}
                  <th style={BS.corner}>
                    <span>Zones / Locations</span>
                  </th>
                  {/* Task columns */}
                  {geoBoard.taskCols.map((col, ci) => {
                    const color = tradeColors.get(col.tradeId) ?? '#6b7280';
                    return (
                      <th
                        key={`${col.trainId}__${col.taskId}__${ci}`}
                        style={{
                          ...BS.colHead,
                          borderBottom: `3px solid ${color}`,
                        }}
                      >
                        <div style={{ ...BS.colTradeBadge, background: color, color: contrastText(color) }}>
                          {col.tradeCode}
                        </div>
                        <div style={BS.colTaskName}>{col.taskName}</div>
                        {trainFilter === '__all__' && boardSort !== 'train' && (
                          <div style={BS.colTrainTag}>{col.trainName}</div>
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              {/* ── Location rows ── */}
              <tbody>
                {(() => {
                  let lastParent = '';
                  return geoBoard.locRows.map((locRow, ri) => {
                    const showParentHeader = locRow.parentName && locRow.parentName !== lastParent;
                    if (locRow.parentName) lastParent = locRow.parentName;

                    return (
                      <Fragment key={locRow.locationId}>
                        {showParentHeader && (
                          <tr>
                            <td
                              colSpan={geoBoard.taskCols.length + 1}
                              style={BS.parentSeparator}
                            >
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--c-gray-500)" strokeWidth="2.5" strokeLinecap="round" style={{ flexShrink: 0 }}>
                                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                              </svg>
                              {locRow.parentName}
                            </td>
                          </tr>
                        )}
                        <tr>
                          {/* Location row header */}
                          <td
                            style={{
                              ...BS.rowHead,
                              paddingLeft: 12 + (locRow.depth * 16),
                            }}
                          >
                            <div style={BS.rowHeadInner}>
                              {locRow.locationCode && (
                                <span style={BS.rowCode}>{locRow.locationCode}</span>
                              )}
                              <span style={BS.rowName}>{locRow.locationName}</span>
                            </div>
                          </td>
                          {/* Cells */}
                          {geoBoard.taskCols.map((col, ci) => {
                            const cellKey = `${col.trainId}__${col.taskId}__${locRow.locationId}`;
                            const cell = geoBoard.cells.get(cellKey);

                            if (!cell) {
                              return (
                                <td
                                  key={`${col.trainId}__${col.taskId}__${ci}`}
                                  style={{
                                    ...BS.cellEmpty,
                                    background: ri % 2 === 0 ? 'var(--c-white)' : 'var(--c-gray-25)',
                                  }}
                                />
                              );
                            }

                            const color = tradeColors.get(cell.tradeId) ?? '#6b7280';
                            const bg = lighten(color, 0.78);
                            const border = lighten(color, 0.45);

                            return (
                              <td
                                key={`${col.trainId}__${col.taskId}__${ci}`}
                                style={BS.cell}
                                title={`${cell.taskName} @ ${cell.locationName}\n${cell.tradeName} · ${cell.crewDemand} crew · ${cell.durationDays}d\n${cell.startDate} → ${cell.endDate}`}
                              >
                                <div
                                  style={{
                                    ...BS.cellFill,
                                    background: bg,
                                    borderColor: border,
                                  }}
                                >
                                  <div style={BS.cellDateRow}>
                                    <span style={BS.cellDate}>{cell.startDate.slice(5)}</span>
                                    <span style={BS.cellDateSep}>→</span>
                                    <span style={BS.cellDate}>{cell.endDate.slice(5)}</span>
                                  </div>
                                  <div style={BS.cellMeta}>
                                    {cell.crewDemand}c · {cell.durationDays}d
                                  </div>
                                </div>
                              </td>
                            );
                          })}
                        </tr>
                      </Fragment>
                    );
                  });
                })()}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {viewTab === 'board' && geoBoard.locRows.length === 0 && filteredItems.length > 0 && (
        <div className="empty-state">
          <div className="empty-state__text">No board data for selected filter.</div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════
          Gantt View – Timeline bars with SVG links + Details Panel
          ═══════════════════════════════════════════════════════════════════ */}
      {viewTab === 'gantt' && filteredItems.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, border: '1px solid var(--c-gray-300)', borderRadius: 'var(--radius-lg)', overflow: 'hidden' }}>
          <GanttBoard
            items={filteredItems}
            activities={result.activities}
            relationships={result.relationships}
            drivingPredsByActivity={result.drivingPredsByActivity}
            drivingSuccsByActivity={result.drivingSuccsByActivity}
            project={project}
            tradeColors={tradeColors}
            onProjectSave={saveProject}
          />
        </div>
      )}

      {viewTab === 'gantt' && filteredItems.length === 0 && (
        <div className="empty-state">
          <div className="empty-state__text">No items to display in Gantt view.</div>
        </div>
      )}
    </div>
  );
}

// ── Board Styles (BS) ─────────────────────────────────────────────────────────
const BS: Record<string, React.CSSProperties> = {
  // Legend
  legend: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 14,
    marginBottom: 16,
    padding: '10px 16px',
    background: 'var(--c-white)',
    border: '1px solid var(--c-gray-200)',
    borderRadius: 'var(--radius-lg)',
  },
  legendItem: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
  },
  legendSwatch: {
    width: 14,
    height: 14,
    borderRadius: 3,
    flexShrink: 0,
  },
  legendLabel: {
    fontSize: 'var(--text-sm)',
    fontWeight: 500,
    color: 'var(--c-gray-700)',
  },

  // Scroll container
  scrollWrap: {
    overflow: 'auto',
    maxHeight: 720,
    border: '1px solid var(--c-gray-300)',
    borderRadius: 'var(--radius-lg)',
    background: 'var(--c-white)',
  },

  // Table
  table: {
    borderCollapse: 'collapse',
    fontSize: 'var(--text-sm)',
    minWidth: '100%',
  },

  // Corner cell
  corner: {
    position: 'sticky',
    left: 0,
    top: 0,
    zIndex: 30,
    background: '#1e293b',
    color: 'rgba(255,255,255,0.85)',
    padding: '10px 14px',
    fontSize: 11,
    fontWeight: 700,
    textTransform: 'uppercase' as const,
    letterSpacing: '0.06em',
    minWidth: 180,
    borderBottom: '3px solid #475569',
    borderRight: '2px solid #475569',
    whiteSpace: 'nowrap' as const,
  },

  // Train group header (when sorting by train)
  trainGroupCorner: {
    position: 'sticky',
    left: 0,
    top: 0,
    zIndex: 30,
    background: '#0f172a',
    borderBottom: '1px solid #334155',
    borderRight: '2px solid #334155',
    padding: 0,
    minWidth: 180,
  },
  trainGroupHead: {
    position: 'sticky',
    top: 0,
    zIndex: 20,
    background: '#0f172a',
    color: '#94a3b8',
    padding: '5px 10px',
    fontSize: 11,
    fontWeight: 700,
    textTransform: 'uppercase' as const,
    letterSpacing: '0.06em',
    textAlign: 'center' as const,
    borderBottom: '1px solid #334155',
    borderRight: '1px solid #334155',
  },

  // Task column headers
  colHead: {
    position: 'sticky',
    top: 0,
    zIndex: 15,
    background: '#334155',
    color: '#fff',
    padding: '6px 8px',
    textAlign: 'center' as const,
    fontWeight: 600,
    minWidth: 120,
    maxWidth: 160,
    borderRight: '1px solid #475569',
    verticalAlign: 'bottom' as const,
  },
  colTradeBadge: {
    display: 'inline-block',
    fontSize: 10,
    fontWeight: 800,
    padding: '2px 6px',
    borderRadius: 3,
    marginBottom: 4,
    letterSpacing: '0.04em',
  },
  colTaskName: {
    fontSize: 11,
    fontWeight: 600,
    lineHeight: 1.3,
    whiteSpace: 'normal' as const,
    wordBreak: 'break-word' as const,
  },
  colTrainTag: {
    fontSize: 9,
    marginTop: 3,
    opacity: 0.6,
    fontWeight: 500,
  },

  // Parent location separator row
  parentSeparator: {
    padding: '6px 12px',
    background: 'var(--c-gray-100)',
    fontWeight: 700,
    fontSize: 'var(--text-xs)',
    color: 'var(--c-gray-600)',
    borderBottom: '1px solid var(--c-gray-200)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.04em',
    display: 'flex',
    alignItems: 'center',
    gap: 6,
  },

  // Location row header
  rowHead: {
    position: 'sticky',
    left: 0,
    zIndex: 10,
    background: 'var(--c-gray-50)',
    padding: '7px 10px',
    fontWeight: 500,
    fontSize: 'var(--text-sm)',
    borderRight: '2px solid var(--c-gray-300)',
    borderBottom: '1px solid var(--c-gray-200)',
    minWidth: 180,
    whiteSpace: 'nowrap' as const,
  },
  rowHeadInner: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
  },
  rowCode: {
    fontFamily: 'var(--font-mono)',
    fontSize: 10,
    color: 'var(--c-primary-600)',
    fontWeight: 700,
    background: 'var(--c-primary-50)',
    padding: '1px 5px',
    borderRadius: 3,
    flexShrink: 0,
  },
  rowName: {
    color: 'var(--c-gray-800)',
    fontWeight: 600,
    overflow: 'hidden' as const,
    textOverflow: 'ellipsis' as const,
  },

  // Empty cell
  cellEmpty: {
    borderRight: '1px solid var(--c-gray-100)',
    borderBottom: '1px solid var(--c-gray-100)',
    minWidth: 120,
    padding: 2,
    height: 44,
  },

  // Filled cell
  cell: {
    borderRight: '1px solid var(--c-gray-100)',
    borderBottom: '1px solid var(--c-gray-100)',
    minWidth: 120,
    padding: 2,
  },
  cellFill: {
    borderRadius: 4,
    border: '1px solid',
    padding: '4px 6px',
    minHeight: 38,
    display: 'flex',
    flexDirection: 'column' as const,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    gap: 1,
    transition: 'box-shadow 0.12s ease',
  },
  cellDateRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 3,
  },
  cellDate: {
    fontFamily: 'var(--font-mono)',
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--c-gray-800)',
    lineHeight: 1.3,
  },
  cellDateSep: {
    fontSize: 9,
    color: 'var(--c-gray-500)',
  },
  cellMeta: {
    fontSize: 9,
    color: 'var(--c-gray-600)',
    fontWeight: 500,
  },
};

// ── Utilisation Section Styles (US) ──────────────────────────────────────────
const US: Record<string, React.CSSProperties> = {
  header: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    flexWrap: 'wrap' as const,
    marginBottom: 8,
  },
  toggleBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    padding: '4px 0',
  },
  toggleChevron: {
    fontSize: 10,
    color: 'var(--c-gray-400)',
    width: 14,
    textAlign: 'center' as const,
  },
  headerTitle: {
    fontSize: 'var(--text-sm)',
    fontWeight: 700,
    color: 'var(--c-gray-700)',
    letterSpacing: '0.01em',
    textTransform: 'uppercase' as const,
  },
  filters: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap' as const,
  },
};
