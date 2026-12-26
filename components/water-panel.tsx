import { CommitField } from './commit-field';
import { useEditor } from './editor-context';
import { ToolButton } from './tool-button';

export function WaterPanel() {
  const { project, water, warnings, selectedWater: body, select, pickTool, setWaterLevel, renameWater, removeWater } = useEditor();
  const warning = body && warnings.get(body.id);
  return (
    <section aria-labelledby="water-heading">
      <h2 id="water-heading">Water bodies</h2>
      <ToolButton tool="add-water" className="full">Add water body</ToolButton>
      <div id="water-list" role="group" aria-label="Water bodies">
        {project?.waterBodies.map(item => (
          <button key={item.id} type="button" aria-pressed={item.id === body?.id} onClick={() => select({ type: 'water', id: item.id })}>
            <span className="key water-key" aria-hidden="true">W</span>{`${item.name} · ${item.levelM} m`}
          </button>
        ))}
      </div>
      {project?.authoredWater && <p className="hint" id="water-export-note">The layout will use these water bodies in Scrapworks.</p>}
      {body && (
        // The key gives each water body its own fields, so half-typed text never carries over.
        <div id="water-selection" key={body.id}>
          <label className="field" htmlFor="water-name">Name
            <CommitField id="water-name" maxLength={80} value={body.name} onCommit={input => renameWater(input.value)} />
          </label>
          <label className="field" htmlFor="water-level">Water level (m)
            <CommitField id="water-level" type="number" step="any" value={body.levelM} onCommit={input => setWaterLevel(input.valueAsNumber)} />
          </label>
          <p id="water-note" className={warning ? 'warning' : undefined}>
            {warning || `${water?.areas.get(body.id)?.toLocaleString() ?? '0'} m² at this level`}
          </p>
          <div className="paired">
            <button type="button" onClick={() => pickTool('move-water')}>Move pin</button>
            <button type="button" onClick={removeWater}>Remove</button>
          </div>
        </div>
      )}
    </section>
  );
}
