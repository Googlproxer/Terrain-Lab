import { heightAt, type GroundPoint } from '../shared/heightfield.ts';
import type { WaterPreview } from './water.ts';

/** One painted tile is a 2 m square, the spacing of the height samples. */
const tileM = 2;

/**
 * Tree density painted over the game's own scattering. Array order is the value saved per tile and
 * `code` is its letter in the Scrapworks layout, so only append to this list.
 */
export const treeAreas = [
  { tool: 'unpaint', label: 'Unpainted', code: 'n' },
  { tool: 'forest', label: 'Dense forest', code: 'f' },
  { tool: 'meadow', label: 'Meadow', code: 'm' },
  { tool: 'path', label: 'Thinned path', code: 'p' },
] as const;
export type TreeTool = (typeof treeAreas)[number]['tool'];
export const isTreeTool = (tool: unknown): tool is TreeTool => treeAreas.some(area => area.tool === tool);

export interface TreeBrush {
  tool: TreeTool;
  radius: number;
}

interface TreeGrid {
  columns: number;
  rows: number;
  trees: number[];
}

export const validTrees = (trees: unknown, tiles: number): trees is number[] =>
  Array.isArray(trees) && trees.length === tiles && trees.every(area => Number.isInteger(area) && area in treeAreas);

/** Mutates the working tree areas for one dab. A tile is painted when its centre is under the brush. */
export function paintTrees({ columns, rows, trees }: TreeGrid, [x, z]: GroundPoint, { tool, radius }: TreeBrush): boolean {
  const area = treeAreas.findIndex(item => item.tool === tool);
  const first = (centre: number) => Math.max(0, Math.ceil((centre - radius) / tileM - .5));
  const last = (centre: number, count: number) => Math.min(count - 1, Math.floor((centre + radius) / tileM - .5));
  let changed = false;
  for (let row = first(z); row <= last(z, rows); row++) {
    for (let column = first(x); column <= last(x, columns); column++) {
      if (Math.hypot((column + .5) * tileM - x, (row + .5) * tileM - z) > radius) continue;
      const id = row * columns + column;
      changed ||= trees[id] !== area;
      trees[id] = area;
    }
  }
  return changed;
}

export function treeAreaAt({ columns, rows, trees }: TreeGrid, [x, z]: GroundPoint) {
  const column = Math.min(columns - 1, Math.floor(x / tileM)), row = Math.min(rows - 1, Math.floor(z / tileM));
  return treeAreas[trees[row * columns + column]];
}

/** Scrapworks grows no trees in water or on ground steeper than about 20 degrees, painted or not. */
export function takesTrees(ground: { columns: number; rows: number; heights: number[] }, water: WaterPreview,
  column: number, row: number): boolean {
  const field = { ...ground, spacing: tileM };
  const x = (column + .5) * tileM, z = (row + .5) * tileM;
  const level = water.levelAt(x, z);
  if (level !== undefined && heightAt(field, x, z) <= level) return false;
  const east = heightAt(field, x + 1, z) - heightAt(field, x - 1, z);
  const north = heightAt(field, x, z + 1) - heightAt(field, x, z - 1);
  return Math.hypot(east / 2, north / 2, 1) <= 1.065;
}

/** Every tile, lowest row first, as run lengths and area letters: `"12n4f"`. */
export function encodeTrees({ columns, rows, trees }: TreeGrid) {
  let runs = '', start = 0;
  for (let id = 1; id <= trees.length; id++) {
    if (id < trees.length && trees[id] === trees[start]) continue;
    runs += `${id - start}${treeAreas[trees[start]].code}`;
    start = id;
  }
  return { columns, rows, runs };
}
