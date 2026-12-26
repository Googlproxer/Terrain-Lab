import { useEditor } from './editor-context';
import { ToolButton } from './tool-button';

function Slider({ id, label, value, min, max, step, onChange }: {
  id: string; label: string; value: number; min: number; max: number; step: number; onChange: (value: number) => void;
}) {
  return (
    <>
      <div className="form-row"><label htmlFor={id}>{label}</label><output id={`${id}-value`} htmlFor={id}>{value} m</output></div>
      <input id={id} type="range" min={min} max={max} step={step} value={value}
        onChange={event => onChange(event.currentTarget.valueAsNumber)} />
    </>
  );
}

function Check({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="check">
      <input id={id} type="checkbox" checked={checked} onChange={event => onChange(event.currentTarget.checked)} /> {label}
    </label>
  );
}

/** The elevation brushes, the tree brushes and what the map shows. */
export function BrushPanel() {
  const { brush, changeBrush, view, changeView, disabled, pickTool, canUndo, canRedo, undo, redo } = useEditor();
  return (
    <>
      <section>
        <h2>Elevation</h2>
        <div className="brushes" role="group" aria-label="Map tools">
          <ToolButton tool="raise"><span aria-hidden="true">↟</span>Raise</ToolButton>
          <ToolButton tool="lower"><span aria-hidden="true">↡</span>Lower</ToolButton>
          <ToolButton tool="flatten"><span aria-hidden="true">⎯</span>Flatten</ToolButton>
          <ToolButton tool="smooth"><span aria-hidden="true">≈</span>Smooth</ToolButton>
        </div>
        <Slider id="radius" label="Brush radius" min={2} max={36} step={1} value={brush.radius} onChange={radius => changeBrush({ radius })} />
        <Slider id="strength" label="Strength" min={.1} max={3} step={.1} value={brush.strength} onChange={strength => changeBrush({ strength })} />
        <label className="field" htmlFor="target">Flatten to (m)
          <input id="target" type="number" step=".1" value={brush.target} onChange={event => changeBrush({ target: event.currentTarget.value })} />
        </label>
        <button type="button" className="full" disabled={disabled} onClick={() => pickTool('sample')}>Sample elevation</button>
        <p className="hint">Drag to paint. Use Sample elevation, then click the map to pick a flatten height.</p>
        <div className="paired">
          <button type="button" disabled={!canUndo} onClick={undo}>Undo</button>
          <button type="button" disabled={!canRedo} onClick={redo}>Redo</button>
        </div>
      </section>
      <section aria-labelledby="trees-heading">
        <h2 id="trees-heading">Trees</h2>
        <div className="brushes" role="group" aria-label="Tree tools">
          <ToolButton tool="forest"><span className="swatch forest" aria-hidden="true" />Forest</ToolButton>
          <ToolButton tool="meadow"><span className="swatch meadow" aria-hidden="true" />Meadow</ToolButton>
          <ToolButton tool="path"><span className="swatch path" aria-hidden="true" />Path</ToolButton>
          <ToolButton tool="unpaint"><span className="swatch" aria-hidden="true" />Erase</ToolButton>
        </div>
        <Slider id="tree-radius" label="Tree brush radius" min={2} max={80} step={1} value={brush.treeRadius}
          onChange={treeRadius => changeBrush({ treeRadius })} />
        <p className="hint">Forest is dense, Meadow has no trees and Path has a few. Faded paint is too steep or wet for trees.</p>
      </section>
      <section>
        <h2>View</h2>
        <Check id="contours" label="5 m contours" checked={view.contours} onChange={contours => changeView({ contours })} />
        <Check id="show-trees" label="Tree areas" checked={view.showTrees} onChange={showTrees => changeView({ showTrees })} />
        <Check id="original" label="Original elevation" checked={view.original} onChange={original => changeView({ original })} />
      </section>
    </>
  );
}
