import { useRef } from 'react';
import { useEditor } from './editor-context';

export function Toolbar() {
  const { busy, disabled, openBuild, openProject, saveProject } = useEditor();
  const buildFiles = useRef<HTMLInputElement>(null), projectFile = useRef<HTMLInputElement>(null);
  return (
    <header className="toolbar">
      <div className="brand">
        <span className="brand-icon" aria-hidden="true">≋</span>
        <div><h1>Terrain Authoring</h1><span>Terrain Lab</span></div>
      </div>
      <nav aria-label="Project files">
        <button type="button" disabled={busy} onClick={() => buildFiles.current?.click()}>Open LibreTerrain build</button>
        <button type="button" disabled={busy} onClick={() => projectFile.current?.click()}>Open project</button>
        <button type="button" disabled={disabled} onClick={saveProject}>Save project</button>
      </nav>
      <input ref={buildFiles} id="build-files" type="file" webkitdirectory="" hidden onChange={({ currentTarget }) => {
        const files = [...(currentTarget.files ?? [])];
        // Clearing it lets the same folder be opened twice in a row.
        currentTarget.value = '';
        if (files.length) void openBuild(files);
      }} />
      <input ref={projectFile} id="project-file" type="file" accept=".json,application/json" hidden onChange={({ currentTarget }) => {
        const file = currentTarget.files?.[0];
        currentTarget.value = '';
        if (file) void openProject(file);
      }} />
    </header>
  );
}
