// src/App.tsx – Module 2
import { BrowserRouter, Routes, Route, Navigate, useParams } from 'react-router-dom';
import { ProjectContext } from './context/ProjectContext';
import { ChatProvider } from './context/ChatContext';
import { useProject } from './hooks/useProject';
import { loadProject } from './core/storage';
import { Project } from './core/model';
import { ChatPanel } from './components/ChatPanel';

import ProjectsPage   from './pages/ProjectsPage';
import ProjectHome    from './pages/ProjectHome';
import LocationsPage  from './pages/LocationsPage';
import TradesPage     from './pages/TradesPage';
import SequencesPage  from './pages/SequencesPage';
import ProgramsPage   from './pages/ProgramsPage';
import TaktTrainsPage from './pages/TaktTrainsPage';
import TaktPreview    from './pages/TaktPreview';
import SchedulePage   from './pages/SchedulePage';
import SandboxPage    from './pages/SandboxPage';
import ZonesPage      from './pages/ZonesPage';

function ProjectRoute({ page }: { page: React.ReactNode }) {
  const { projectId } = useParams<{ projectId: string }>();
  const existing = projectId ? loadProject(projectId) : null;
  if (!existing) {
    return (
      <div style={{ fontFamily: 'sans-serif', padding: 40, textAlign: 'center' }}>
        <h2>Project not found</h2>
        <a href="/">← Back to all projects</a>
      </div>
    );
  }
  return <ProjectWrapper project={existing}>{page}</ProjectWrapper>;
}

function ProjectWrapper({ project: initial, children }: { project: Project; children: React.ReactNode }) {
  const { project, saveProject } = useProject(initial);
  return (
    <ProjectContext.Provider value={{ project, saveProject }}>
      <ChatProvider projectId={project.id}>
        {children}
        <ChatPanel />
      </ChatProvider>
    </ProjectContext.Provider>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/"                                 element={<ProjectsPage />} />
        <Route path="/project/:projectId"               element={<ProjectRoute page={<ProjectHome />} />} />
        <Route path="/project/:projectId/locations"     element={<ProjectRoute page={<LocationsPage />} />} />
        <Route path="/project/:projectId/trades"        element={<ProjectRoute page={<TradesPage />} />} />
        <Route path="/project/:projectId/sequences"     element={<ProjectRoute page={<SequencesPage />} />} />
        <Route path="/project/:projectId/programs"      element={<ProjectRoute page={<ProgramsPage />} />} />
        <Route path="/project/:projectId/trains"        element={<ProjectRoute page={<TaktTrainsPage />} />} />
        <Route path="/project/:projectId/schedule"    element={<ProjectRoute page={<SchedulePage />} />} />
        <Route path="/project/:projectId/board"         element={<ProjectRoute page={<TaktPreview />} />} />
        <Route path="/project/:projectId/zones"        element={<ProjectRoute page={<ZonesPage />} />} />
        <Route path="/project/:projectId/sandbox"      element={<ProjectRoute page={<SandboxPage />} />} />
        {/* Legacy redirects */}
        <Route path="/project/:projectId/templates"     element={<Navigate to="../sequences" replace />} />
        <Route path="/project/:projectId/constraints"   element={<Navigate to="../trades" replace />} />
        <Route path="*"                                 element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
