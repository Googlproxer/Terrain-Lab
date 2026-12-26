import { labels, markerKinds, type MarkerKind } from '@/lib/project';
import { CommitField } from './commit-field';
import { useEditor } from './editor-context';
import { ToolButton } from './tool-button';

const deposits = [
  ['scrap', 'Scrap'], ['coal', 'Coal'], ['iron-ore', 'Iron ore'], ['copper-ore', 'Copper ore'],
  ['silica', 'Silica'], ['lithium-salt', 'Lithium salt'], ['tourmaline', 'Tourmaline'],
] as const satisfies readonly (readonly [MarkerKind, string])[];

const Key = ({ kind }: { kind: MarkerKind }) =>
  <span className={`key ${kind}`} aria-hidden="true">{markerKinds[kind].key}</span>;

/** The spawn and deposits. */
export function LayoutPanel() {
  const { project, warnings, selectedMarker: marker, select, pickTool, disabled, renameMap, setQuantity, removeMarker } = useEditor();
  const issues = project?.markers.filter(item => warnings.has(item.id)).length ?? 0;
  const warning = marker && warnings.get(marker.id);
  return (
    <section>
      <h2>Game layout</h2>
      <label className="field" htmlFor="world-id">Scrapworks map ID
        <CommitField id="world-id" type="text" maxLength={80} disabled={disabled} value={project?.worldId ?? ''}
          onCommit={input => renameMap(input.value)} />
      </label>
      <ToolButton tool="spawn" className="full"><Key kind="spawn" />Place spawn</ToolButton>
      <div className="paired deposits">
        {deposits.map(([kind, name]) => <ToolButton key={kind} tool={kind}><Key kind={kind} />{name}</ToolButton>)}
      </div>
      <div id="markers" role="group" aria-label="Placed markers">
        {project?.markers.map(item => (
          <button key={item.id} type="button" aria-pressed={item.id === marker?.id} onClick={() => select({ type: 'marker', id: item.id })}>
            <Key kind={item.kind} />{item.kind === 'spawn' ? labels.spawn : `${labels[item.kind]} · ${item.id}`}
          </button>
        ))}
      </div>
      {issues > 0 && (
        <p id="layout-review" className="layout-warning">
          {issues === 1 ? '1 marker needs a placement review.' : `${issues} markers need a placement review.`}
        </p>
      )}
      {marker && (
        <div id="selection" key={marker.id}>
          <p id="marker-position">{`X ${marker.x} m / Z ${marker.z} m from map origin`}</p>
          <p id="placement-note" className={warning ? 'warning' : undefined}>{warning || 'No issues on the current preview'}</p>
          {marker.kind !== 'spawn' && (
            <label className="field" htmlFor="quantity">Quantity
              <CommitField id="quantity" type="number" min="1" step="1" value={marker.quantity} onCommit={input => setQuantity(input.valueAsNumber)} />
            </label>
          )}
          <div className="paired">
            <button type="button" onClick={() => pickTool('move')}>Move</button>
            <button type="button" onClick={removeMarker}>Remove</button>
          </div>
        </div>
      )}
    </section>
  );
}
