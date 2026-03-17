// src/pages/ZonesPage.tsx
// Three-panel Visual Zoning Editor: Floor Navigator | Drawing Canvas | Zone Panel
// v3

import { useContext, useCallback } from 'react';
import { ProjectContext } from '../context/ProjectContext';
import { ProjectNav } from '../components/ProjectNav';
import { ZonesProvider } from '../context/ZonesContext';
import { FloorNavigator } from '../components/zones/FloorNavigator';
import { PdfCanvas } from '../components/zones/PdfCanvas';
import { ZonePanel } from '../components/zones/ZonePanel';
import type { FloorPlan } from '../core/model';

export default function ZonesPage() {
  const { project, saveProject } = useContext(ProjectContext);

  const handleFloorPlansChange = useCallback((plans: FloorPlan[]) => {
    saveProject({ ...project, floorPlans: plans });
  }, [project, saveProject]);

  return (
    <ZonesProvider
      projectId={project.id}
      initialFloorPlans={project.floorPlans ?? []}
      onFloorPlansChange={handleFloorPlansChange}
    >
      <div className="zones-layout">
        <ProjectNav projectId={project.id} />
        <div className="zones-body">
          <FloorNavigator />
          <PdfCanvas />
          <ZonePanel />
        </div>
      </div>
    </ZonesProvider>
  );
}
