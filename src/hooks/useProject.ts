// src/hooks/useProject.ts
import { useState, useCallback } from 'react';
import { Project, touch } from '../core/model';
import { saveProject as persist } from '../core/storage';

export function useProject(initial: Project) {
  const [project, setProject] = useState<Project>(initial);

  const saveProject = useCallback((updated: Project) => {
    const stamped = touch(updated);
    setProject(stamped);
    persist(stamped);
  }, []);

  return { project, saveProject };
}
