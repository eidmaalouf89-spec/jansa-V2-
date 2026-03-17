// src/pages/TaktPreview.tsx – Module 2: Takt Board (Time-based Gantt)
import { useState, useMemo } from 'react';
import { useProjectContext } from '../context/ProjectContext';
import { ProjectNav } from '../components/ProjectNav';
import { computeFullSchedule, computeScheduleConstantMob, computeScheduleFastest } from '../engine/scheduler';
import { TimeBoard } from '../components/TimeBoard';
import { Badge } from '../components/ui/Badge';
import { SegmentedControl } from '../components/ui/SegmentedControl';
import { Select } from '../components/ui/Select';

type ScheduleMode = 'takt' | 'constant_mob' | 'fastest';

export default function TaktPreview() {
  const { project } = useProjectContext();
  const [trainFilter, setTrainFilter] = useState<string>('__all__');
  const [scheduleMode, setScheduleMode] = useState<ScheduleMode>('takt');

  // ── Compute schedule (mode-dependent) ─────────────────────────────────────────
  const result = useMemo(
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

  // ── Counts ────────────────────────────────────────────────────────────────────
  const errorCount = result.issues.filter(i => i.severity === 'ERROR').length;
  const warnCount  = result.issues.filter(i => i.severity === 'WARN').length;

  return (
    <div className="page-container">
      <ProjectNav projectId={project.id} />

      {/* Page Header */}
      <div className="page-header">
        <h1 className="page-header__title">Takt Board</h1>
        <p className="page-header__subtitle">
          Time-based view &middot; {result.projectName} &middot; Start: {result.projectStartDate}
        </p>
      </div>

      {/* Summary Cards */}
      <div className="summary-cards">
        <div className="summary-card">
          <div className="summary-card__value" style={{ color: 'var(--c-primary-600)' }}>{filteredItems.length}</div>
          <div className="summary-card__label">Tasks</div>
        </div>
        <div className="summary-card">
          <div className="summary-card__value" style={{ color: 'var(--c-info-600)' }}>{project.taktTrains.length}</div>
          <div className="summary-card__label">Trains</div>
        </div>
        <div className="summary-card">
          <div className="summary-card__value" style={{ color: errorCount > 0 ? 'var(--c-error-600)' : 'var(--c-gray-400)' }}>{errorCount}</div>
          <div className="summary-card__label">Errors</div>
        </div>
        <div className="summary-card">
          <div className="summary-card__value" style={{ color: warnCount > 0 ? 'var(--c-warn-600)' : 'var(--c-gray-400)' }}>{warnCount}</div>
          <div className="summary-card__label">Warnings</div>
        </div>
      </div>

      {/* Train filter + mode + issues */}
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
          <Select label="Train" value={trainFilter} onChange={e => setTrainFilter(e.target.value)} style={{ minWidth: 180 }}>
            <option value="__all__">All Trains ({result.items.length})</option>
            {trainOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </Select>
        </div>
        <div style={{ flex: 1 }} />
        {(errorCount > 0 || warnCount > 0) && (
          <div className="controls-bar__group">
            {errorCount > 0 && <Badge variant="error" dot>{errorCount} error{errorCount > 1 ? 's' : ''}</Badge>}
            {warnCount > 0 && <Badge variant="warning" dot>{warnCount} warning{warnCount > 1 ? 's' : ''}</Badge>}
          </div>
        )}
      </div>

      {/* Empty state */}
      {result.items.length === 0 && (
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
            No schedule to display. Define takt trains with sequences and programs, then return here.
          </div>
        </div>
      )}

      {/* Time Board */}
      {filteredItems.length > 0 && (
        <TimeBoard
          items={filteredItems}
          locations={project.locations}
          trades={project.trades}
          projectStartDate={result.projectStartDate}
        />
      )}
    </div>
  );
}
