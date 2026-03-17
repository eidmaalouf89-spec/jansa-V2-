// src/components/sandbox/IntelligencePanel.tsx
// Right panel — Project Intelligence panel showing extraction status per section.
// Phase 3: expandable sections with editable item lists, remove, pending notes, step labels.

import { useState } from 'react';
import { useSandboxContext, STEP_LABELS } from '../../context/SandboxContext';
import type { SandboxDraft, SandboxStep, SandboxSectionStatus } from '../../core/model';

interface SectionInfo {
  key: string;
  icon: string;
  label: string;
  countField: 'locations' | 'trades' | 'sequences' | 'constraints';
  statusField: 'locations' | 'trades' | 'sequences' | 'dates' | 'constraints';
  notesField: 'locations' | 'trades' | 'sequences' | 'dates' | 'constraints';
  /** Which intake steps feed this section */
  sourceSteps: SandboxStep[];
}

const SECTIONS: SectionInfo[] = [
  { key: 'locations',   icon: '📍', label: 'Locations',     countField: 'locations',   statusField: 'locations',   notesField: 'locations',   sourceSteps: [3, 4] },
  { key: 'trades',      icon: '👷', label: 'Trades',        countField: 'trades',      statusField: 'trades',      notesField: 'trades',      sourceSteps: [6, 7] },
  { key: 'sequences',   icon: '📋', label: 'Sequences',     countField: 'sequences',   statusField: 'sequences',   notesField: 'sequences',   sourceSteps: [1, 7] },
  { key: 'dates',       icon: '📅', label: 'Dates & Takt',  countField: 'locations',   statusField: 'dates',       notesField: 'dates',       sourceSteps: [1, 2, 3] },
  { key: 'constraints', icon: '🔗', label: 'Constraints',   countField: 'constraints', statusField: 'constraints', notesField: 'constraints', sourceSteps: [5] },
];

const STATUS_LABELS: Record<string, string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  ready: 'Ready to review',
  confirmed: 'Confirmed',
};

const STATUS_COLORS: Record<string, string> = {
  not_started: '#94a3b8',
  in_progress: '#f59e0b',
  ready: '#3b82f6',
  confirmed: '#22c55e',
};

export function IntelligencePanel() {
  const { draft, updateDraft, currentStep, completedSteps } = useSandboxContext();
  const [expandedSections, setExpandedSections] = useState<Set<string>>(new Set());

  const toggleSection = (key: string) => {
    setExpandedSections(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const removeLocation = (id: string) => {
    updateDraft(prev => ({
      ...prev,
      locations: prev.locations.filter(l => l.id !== id),
      sectionStatus: {
        ...prev.sectionStatus,
        locations: prev.locations.filter(l => l.id !== id).length === 0
          ? 'not_started' as SandboxSectionStatus
          : prev.sectionStatus.locations,
      },
    }));
  };

  const removeTrade = (id: string) => {
    updateDraft(prev => ({
      ...prev,
      trades: prev.trades.filter(t => t.id !== id),
      sectionStatus: {
        ...prev.sectionStatus,
        trades: prev.trades.filter(t => t.id !== id).length === 0
          ? 'not_started' as SandboxSectionStatus
          : prev.sectionStatus.trades,
      },
    }));
  };

  const removeSequence = (id: string) => {
    updateDraft(prev => ({
      ...prev,
      sequences: prev.sequences.filter(s => s.id !== id),
      sectionStatus: {
        ...prev.sectionStatus,
        sequences: prev.sequences.filter(s => s.id !== id).length === 0
          ? 'not_started' as SandboxSectionStatus
          : prev.sectionStatus.sequences,
      },
    }));
  };

  const removeConstraint = (idx: number) => {
    updateDraft(prev => ({
      ...prev,
      constraints: prev.constraints.filter((_, i) => i !== idx),
      sectionStatus: {
        ...prev.sectionStatus,
        constraints: prev.constraints.filter((_, i) => i !== idx).length === 0
          ? 'not_started' as SandboxSectionStatus
          : prev.sectionStatus.constraints,
      },
    }));
  };

  const getCount = (section: SectionInfo): number => {
    if (section.key === 'dates') {
      let count = 0;
      if (draft.projectInfo.startDate) count++;
      if (draft.projectInfo.taktTimeDays) count++;
      if (draft.projectInfo.projectType) count++;
      if (draft.projectInfo.extentOfWorks) count++;
      return count;
    }
    return draft[section.countField]?.length ?? 0;
  };

  const getPendingNotes = (section: SectionInfo): string[] => {
    return draft.pendingNotes?.[section.notesField] ?? [];
  };

  const getStepHint = (section: SectionInfo): string | null => {
    const status = draft.sectionStatus[section.statusField];
    if (status === 'confirmed') return null;
    if (status === 'ready') return 'Ready to review';

    const relevantCompleted = section.sourceSteps.filter(s => completedSteps.includes(s));
    const isCurrentlyActive = section.sourceSteps.includes(currentStep);

    if (isCurrentlyActive) {
      return `Active — Step ${currentStep}: ${STEP_LABELS[currentStep]}`;
    }
    if (relevantCompleted.length > 0) {
      return `From Step${relevantCompleted.length > 1 ? 's' : ''} ${relevantCompleted.join(', ')}`;
    }

    const nextRelevant = section.sourceSteps.find(s => !completedSteps.includes(s));
    if (nextRelevant) {
      return `Pending — Step ${nextRelevant}: ${STEP_LABELS[nextRelevant]}`;
    }
    return null;
  };

  const renderItems = (section: SectionInfo) => {
    const items: { label: string; detail?: string; id?: string; idx?: number; removable: boolean }[] = [];
    const isEditable = draft.sectionStatus[section.statusField] !== 'confirmed';

    if (section.key === 'locations') {
      draft.locations.forEach(loc => {
        const depth = getLocationDepth(loc.id, draft);
        items.push({ label: '\u00A0\u00A0'.repeat(depth) + loc.name, detail: loc.code, id: loc.id, removable: isEditable });
      });
    } else if (section.key === 'trades') {
      draft.trades.forEach(t => items.push({ label: t.name, detail: t.code, id: t.id, removable: isEditable }));
    } else if (section.key === 'sequences') {
      draft.sequences.forEach(s => items.push({ label: s.name, detail: `${s.tasks?.length ?? 0} tasks`, id: s.id, removable: isEditable }));
    } else if (section.key === 'dates') {
      if (draft.projectInfo.projectType) items.push({ label: 'Project Type', detail: draft.projectInfo.projectType, removable: false });
      if (draft.projectInfo.extentOfWorks) items.push({ label: 'Extent', detail: draft.projectInfo.extentOfWorks, removable: false });
      if (draft.projectInfo.startDate) items.push({ label: 'Start Date', detail: draft.projectInfo.startDate, removable: false });
      if (draft.projectInfo.taktTimeDays) items.push({ label: 'Takt Time', detail: `${draft.projectInfo.taktTimeDays}d`, removable: false });
    } else if (section.key === 'constraints') {
      draft.constraints.forEach((c, i) => items.push({ label: c.description, idx: i, removable: isEditable }));
    }

    return items;
  };

  const handleRemove = (section: SectionInfo, item: { id?: string; idx?: number }) => {
    if (section.key === 'locations' && item.id) removeLocation(item.id);
    else if (section.key === 'trades' && item.id) removeTrade(item.id);
    else if (section.key === 'sequences' && item.id) removeSequence(item.id);
    else if (section.key === 'constraints' && item.idx !== undefined) removeConstraint(item.idx);
  };

  return (
    <div className="sandbox-panel sandbox-intel">
      <div className="sandbox-panel__header">
        <h3 className="sandbox-panel__title">Project Intelligence</h3>
      </div>

      <div className="sandbox-intel__sections">
        {SECTIONS.map(section => {
          const count = getCount(section);
          const status = draft.sectionStatus[section.statusField];
          const isExpanded = expandedSections.has(section.key);
          const pendingNotes = getPendingNotes(section);
          const stepHint = getStepHint(section);
          const items = renderItems(section);

          return (
            <div key={section.key} className={`sandbox-intel__section sandbox-intel__section--${status}`}>
              <div
                className="sandbox-intel__section-header"
                onClick={() => toggleSection(section.key)}
                style={{ cursor: 'pointer' }}
              >
                <span className="sandbox-intel__section-icon">{section.icon}</span>
                <div className="sandbox-intel__section-info">
                  <span className="sandbox-intel__section-label">{section.label}</span>
                  {stepHint && (
                    <span className="sandbox-intel__step-hint">{stepHint}</span>
                  )}
                </div>
                <span className="sandbox-intel__section-count">
                  {count > 0 ? count : pendingNotes.length > 0 ? `${pendingNotes.length} noted` : '—'}
                </span>
                <span className={`sandbox-intel__expand ${isExpanded ? 'sandbox-intel__expand--open' : ''}`}>
                  ›
                </span>
              </div>

              <div className="sandbox-intel__section-status">
                <span
                  className="sandbox-intel__status-dot"
                  style={{ backgroundColor: STATUS_COLORS[status] }}
                />
                <span className="sandbox-intel__status-text">{STATUS_LABELS[status]}</span>
              </div>

              {isExpanded && (
                <div className="sandbox-intel__section-body">
                  {items.length > 0 && (
                    <div className="sandbox-intel__items">
                      {items.map((item, i) => (
                        <div key={item.id || i} className="sandbox-intel__item">
                          <span className="sandbox-intel__item-label">{item.label}</span>
                          {item.detail && (
                            <span className="sandbox-intel__item-detail">{item.detail}</span>
                          )}
                          {item.removable && (
                            <button
                              className="sandbox-intel__item-remove"
                              onClick={(e) => { e.stopPropagation(); handleRemove(section, item); }}
                              title="Remove item"
                            >
                              ×
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {pendingNotes.length > 0 && (
                    <div className="sandbox-intel__notes">
                      <div className="sandbox-intel__notes-title">Noted from earlier steps:</div>
                      {pendingNotes.map((note, i) => (
                        <div key={i} className="sandbox-intel__note">{note}</div>
                      ))}
                    </div>
                  )}

                  {items.length === 0 && pendingNotes.length === 0 && (
                    <div className="sandbox-intel__empty">
                      No items extracted yet.
                    </div>
                  )}
                </div>
              )}

              {status === 'confirmed' && (
                <div className="sandbox-intel__section-confirmed">✓ Pushed to planning tool</div>
              )}
            </div>
          );
        })}
      </div>

      <div className="sandbox-intel__footer">
        <p className="sandbox-intel__hint">
          Click a section to expand. Extraction results appear as the AI processes your documents.
        </p>
      </div>
    </div>
  );
}

function getLocationDepth(locId: string, draft: SandboxDraft): number {
  const loc = draft.locations.find(l => l.id === locId);
  if (!loc || !loc.parentId) return 0;
  return 1 + getLocationDepth(loc.parentId, draft);
}
