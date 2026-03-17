// src/pages/SandboxPage.tsx
// Three-panel Sandbox page: File Library | AI Conversation | Project Intelligence

import { useContext } from 'react';
import { ProjectContext } from '../context/ProjectContext';
import { ProjectNav } from '../components/ProjectNav';
import { SandboxProvider } from '../context/SandboxContext';
import { FileLibrary } from '../components/sandbox/FileLibrary';
import { SandboxChat } from '../components/sandbox/SandboxChat';
import { IntelligencePanel } from '../components/sandbox/IntelligencePanel';

export default function SandboxPage() {
  const { project } = useContext(ProjectContext);

  return (
    <SandboxProvider projectId={project.id} project={project}>
      <div className="sandbox-layout">
        <ProjectNav projectId={project.id} />
        <div className="sandbox-body">
          <FileLibrary />
          <SandboxChat />
          <IntelligencePanel />
        </div>
      </div>
    </SandboxProvider>
  );
}
