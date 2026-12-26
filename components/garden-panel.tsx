import { greenhouses, type Greenhouse } from '@/lib/game-rules';
import type { GardenPreview } from '@/lib/garden';
import { useEditor } from './editor-context';
import { ToolButton } from './tool-button';

const describe = ({ areaM2, share, trees, buildable, waterM }: GardenPreview) => [
  `Restores ${areaM2.toLocaleString('en')} m² of land, ${Math.round(share * 100)}% of its reach.`,
  trees.length === 1 ? 'Grows 1 tree.' : `Grows ${trees.length} trees.`,
  buildable ? 'The building fits here.' : 'The ground is too wet or steep for the building.',
  waterM === Infinity ? 'No water on this map.' : `Water is ${Math.round(waterM)} m away.`,
].join(' ');

export function GardenPanel() {
  const { planning: { garden, gardenSpot, gardenKind, setGardenKind, removeGarden }, showGarden, say } = useEditor();
  return (
    <section aria-labelledby="garden-heading">
      <h2 id="garden-heading">Garden preview</h2>
      <div className="field">
        <label htmlFor="garden-kind">Greenhouse</label>
        <select id="garden-kind" value={gardenKind} onChange={event => setGardenKind(event.currentTarget.value as Greenhouse)}>
          {Object.entries(greenhouses).map(([id, { label, reach }]) => <option key={id} value={id}>{`${label}, ${reach} m`}</option>)}
        </select>
      </div>
      <ToolButton tool="garden" className="full">Place garden</ToolButton>
      <p className="hint" id="garden-facts">{garden ? describe(garden) : 'Shows what a greenhouse restores and the trees that grow.'}</p>
      <div className="paired">
        <button type="button" disabled={!gardenSpot} onClick={() => showGarden(gardenSpot)}>Zoom to it</button>
        <button type="button" disabled={!gardenSpot} onClick={() => { removeGarden(); say('Garden preview removed.'); }}>Remove garden</button>
      </div>
    </section>
  );
}
