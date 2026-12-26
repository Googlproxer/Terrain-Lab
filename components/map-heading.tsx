import type { ViewId } from '@/lib/plan-views';
import { useEditor } from './editor-context';
import { ToolButton } from './tool-button';

function checkSummary({ project, busy, planning: { plan, failed } }: ReturnType<typeof useEditor>) {
  if (failed) return 'Map check: not available';
  if (!plan) return project || busy ? 'Map check: working…' : 'Map check: no map';
  return `Map check: ${plan.checks.filter(check => check.state === 'pass').length} of ${plan.checks.length} pass`;
}

/** The map's name, its planning view, the map check result and the zoom controls. */
export function MapHeading() {
  const editor = useEditor(), { project, planning, rendererRef } = editor;
  return (
    <header className="map-heading">
      <div>
        <h2 id="map-name">{project?.source ?? 'Terrain map'}</h2>
        <p id="summary">{project ? `${project.columns * 2} × ${project.rows * 2} m / 2 m samples` : '2 m heightfield'}</p>
      </div>
      <div className="plan-view">
        <label htmlFor="plan-view">Colour by</label>
        <select id="plan-view" value={planning.view} onChange={event => planning.setView(event.currentTarget.value as ViewId)}>
          <option value="none">Terrain only</option>
          <option value="foot">Distance on foot</option>
          <option value="buggy">Time by buggy</option>
          <option value="regions">Regions</option>
          <option value="level">Level ground</option>
          <option value="highland">Highland</option>
          <option value="water">Distance to water</option>
        </select>
      </div>
      <button type="button" id="check-summary" onClick={() => document.getElementById('map-check')?.scrollIntoView({ block: 'nearest' })}>
        {checkSummary(editor)}
      </button>
      <div className="zoom" role="group" aria-label="Map controls">
        <ToolButton tool="select">Select</ToolButton>
        <button type="button" aria-label="Zoom out" onClick={() => rendererRef.current?.zoom(.8)}>−</button>
        <button type="button" onClick={() => rendererRef.current?.reset()}>Fit</button>
        <button type="button" aria-label="Zoom in" onClick={() => rendererRef.current?.zoom(1.25)}>+</button>
      </div>
    </header>
  );
}
