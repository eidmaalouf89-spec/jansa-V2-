// src/core/storage.ts – Module 1.3
import { Project, migrateProject } from './model';

const PROJECTS_KEY = 'takt_projects_v1';
const ACTIVE_KEY   = 'takt_active_project_v1';

export function loadAllProjects(): Project[] {
  try {
    const raw = localStorage.getItem(PROJECTS_KEY);
    if (!raw) return [];
    return (JSON.parse(raw) as Record<string, unknown>[]).map(migrateProject);
  } catch {
    console.error('[storage] Failed to load projects');
    return [];
  }
}

export function saveProject(project: Project): void {
  const all = loadAllProjects();
  const idx = all.findIndex((p) => p.id === project.id);
  if (idx >= 0) all[idx] = project; else all.push(project);
  localStorage.setItem(PROJECTS_KEY, JSON.stringify(all));
}

export function deleteProject(id: string): void {
  const all = loadAllProjects().filter((p) => p.id !== id);
  localStorage.setItem(PROJECTS_KEY, JSON.stringify(all));
  if (getActiveProjectId() === id) clearActiveProjectId();
}

export function loadProject(id: string): Project | null {
  return loadAllProjects().find((p) => p.id === id) ?? null;
}

export function getActiveProjectId(): string | null { return localStorage.getItem(ACTIVE_KEY); }
export function setActiveProjectId(id: string): void { localStorage.setItem(ACTIVE_KEY, id); }
export function clearActiveProjectId(): void { localStorage.removeItem(ACTIVE_KEY); }
