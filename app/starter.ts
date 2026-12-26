import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readManifest } from '@/lib/formats';
import type { Starter } from '@/lib/starter';
import heightmap from '@/libreterrain/fernwater-2m/sea-n_0023_height_129.png';
import profile from '@/libreterrain/Fernwater Basin import.json';
import coal from '@/libreterrain/fernwater-scrapworks/nodes/coal-deposit.json';
import spawn from '@/libreterrain/fernwater-scrapworks/nodes/player-spawn.json';
import scrap from '@/libreterrain/fernwater-scrapworks/nodes/scrap-deposit-1.json';
import world from '@/libreterrain/fernwater-scrapworks/nodes/world-settings.json';

/** Gathers the bundled Fernwater map from its LibreTerrain build and Scrapworks marker files. */
export async function loadStarter(): Promise<Starter> {
  const manifest = await readFile(join(process.cwd(), 'libreterrain/fernwater-2m/build.json'), 'utf8');
  const [lake] = profile.lakes, origin = world.position;
  const fixtures = [
    { node: spawn, kind: 'spawn', quantity: 1000 },
    { node: scrap, kind: 'scrap', quantity: scrap.metadata.scrapworks.quantity },
    { node: coal, kind: 'coal', quantity: coal.metadata.scrapworks.quantity },
  ] as const;
  return {
    bake: readManifest(manifest),
    heightsUrl: heightmap.src,
    worldId: world.metadata.scrapworks.id,
    source: 'Fernwater Basin',
    lake: { id: lake.id, name: 'Fernwater Lake', levelM: lake.levelM },
    // The marker files are in Editor centimetres.
    markers: fixtures.map(({ node, kind, quantity }) => ({
      id: node.metadata.scrapworks.id, kind, quantity,
      x: (node.position[0] - origin[0]) / 100, z: (node.position[2] - origin[2]) / 100,
    })),
  };
}
