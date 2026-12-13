import { type Plant, type Terrain } from '../src/model.ts';
import { acceptPoints, excluded, kinds, plantRules, suitability } from '../src/scatter.ts';

export const topoVersion = '0.5.3';

export async function topotopoScatter(terrain: Terrain, seed: number): Promise<Plant[]> {
  const { Engine, Geometry, Heightfield } = await import('topotopo');
  const { createNodeHost } = await import('topotopo/node');
  const engine = new Engine(createNodeHost({ workers: 0 }));
  const width = terrain.size / terrain.spacing + 1;
  const height = Float32Array.from(terrain.heights);
  const plants: Plant[] = [];
  for (const [index, kind] of kinds.entries()) {
    const { min, step } = plantRules[kind];
    const mask = Float32Array.from(height, (_, i) => {
      const x = (i % width) * terrain.spacing, z = Math.floor(i / width) * terrain.spacing;
      return excluded(terrain, kind, x, z) ? 0 : suitability(terrain, kind, x, z);
    });
    const field = new Heightfield(width, width, terrain.spacing, [0, 0], new Map([['height', height], ['mask', mask]]));
    const geo = new Geometry();
    geo.volumes.push(field);
    const result = await engine.cook({
      nodes: {
        region: { type: 'input', params: { index: 0 } },
        scatter: {
          type: 'heightfield_scatter', in: ['region'], params: {
            density: 1 / (step * step), min_distance: min, mask_layer: 'mask',
            sample: 'unreal_triangles', seed: seed + index * 100,
          },
        },
      },
      output: 'scatter',
    }, { inputs: [{ geo, sig: `region:${seed}:${kind}` }] });
    if (!result.ok || !result.geo?.P.length) {
      const detail = [...result.errors, ...result.warnings].map(issue => issue.message).join('. ');
      throw new Error(detail || `No ${kind} points returned`);
    }
    const positions = result.geo.P;
    const points: [number, number][] = [];
    for (let i = 0; i < positions.length; i += 3) points.push([positions[i], positions[i + 2]]);
    // The neutral adapter enforces identical continuous exclusions and ground contact.
    plants.push(...acceptPoints(terrain, seed, kind, points).plants);
  }
  return plants;
}
