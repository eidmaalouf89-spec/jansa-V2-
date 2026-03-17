// src/context/ProjectContext.tsx
import { createContext, useContext } from 'react';
import { Project } from '../core/model';

interface ProjectContextValue {
  project: Project;
  saveProject: (p: Project) => void;
}

export const ProjectContext = createContext<ProjectContextValue | null>(null);

export function useProjectContext(): ProjectContextValue {
  const ctx = useContext(ProjectContext);
  if (!ctx) throw new Error('useProjectContext must be used inside ProjectProvider');
  return ctx;
}
