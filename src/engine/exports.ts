// src/engine/exports.ts – Module 2: CSV + JSON export utilities

import type { FullScheduleResult, ScheduledTask } from './types';

// ─── CSV ───────────────────────────────────────────────────────────────────────

const CSV_COLUMNS: { key: keyof ScheduledTask; label: string }[] = [
  { key: 'trainName',       label: 'Train' },
  { key: 'locationCode',    label: 'Location Code' },
  { key: 'locationName',    label: 'Location' },
  { key: 'taskCode',        label: 'Task Code' },
  { key: 'taskName',        label: 'Task' },
  { key: 'tradeCode',       label: 'Trade Code' },
  { key: 'tradeName',       label: 'Trade' },
  { key: 'crewDemand',      label: 'Crew Demand' },
  { key: 'durationDays',    label: 'Duration (days)' },
  { key: 'startOffsetDays', label: 'Start Offset' },
  { key: 'endOffsetDays',   label: 'End Offset' },
  { key: 'startDate',       label: 'Start Date' },
  { key: 'endDate',         label: 'End Date' },
];

function csvEscape(val: unknown): string {
  const str = val == null ? '' : String(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

export function exportCSV(result: FullScheduleResult): string {
  const header = CSV_COLUMNS.map(c => csvEscape(c.label)).join(',');
  const rows = result.items.map(item =>
    CSV_COLUMNS.map(c => csvEscape(item[c.key])).join(',')
  );
  return [header, ...rows].join('\n');
}

// ─── JSON (Schedule Report — legacy format) ──────────────────────────────────

export function exportScheduleReportJSON(result: FullScheduleResult): string {
  return JSON.stringify({
    exportKind: 'schedule_report_v1',
    projectName: result.projectName,
    projectStartDate: result.projectStartDate,
    generatedAt: result.generatedAt,
    itemCount: result.items.length,
    issueCount: result.issues.length,
    items: result.items,
    issues: result.issues,
  }, null, 2);
}

// ─── Download ──────────────────────────────────────────────────────────────────

export function downloadFile(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
