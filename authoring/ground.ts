import { heightAt, type GroundPoint, type Heightfield } from '../shared/heightfield.ts';
import { maxBuildingGrade, maxTreeSteepness, maxWadingDepth } from '../shared/game-rules.ts';
import type { WaterPreview } from './water.ts';

const tileM = 2;

export interface GroundGrid {
  columns: number;
  rows: number;
  heights: readonly number[];
}

/** Facts about every 2 m tile, lowest row first. */
export interface Ground {
  columns: number;
  rows: number;
  /** Height of the tile's centre. */
  centre: Float32Array;
  /** The steepest rise over run on the tile. */
  grade: Float32Array;
  /** 1 where the game counts the tile as water. */
  water: Uint8Array;
  /** 1 where some of the water is too deep to wade. */
  deep: Uint8Array;
  /** 1 on dry ground a building can stand on. */
  level: Uint8Array;
  /** 1 where the game counts the land as rocky highland. */
  highland: Uint8Array;
  /** 1 on dry ground where trees can grow. */
  gentle: Uint8Array;
  /** Metres to the nearest water tile, or Infinity on a dry map. */
  waterDistance: Float32Array;
}

export const tileAt = ({ columns, rows }: Pick<Ground, 'columns' | 'rows'>, [x, z]: GroundPoint) =>
  Math.min(rows - 1, Math.max(0, Math.floor(z / tileM))) * columns + Math.min(columns - 1, Math.max(0, Math.floor(x / tileM)));
export const tileCentre = ({ columns }: Pick<Ground, 'columns'>, tile: number): GroundPoint =>
  [(tile % columns + .5) * tileM, (Math.floor(tile / columns) + .5) * tileM];

/** Length of the surface normal over its height, measured like the game does for habitats and trees. */
export function steepnessAt(field: Heightfield, x: number, z: number) {
  const dx = (heightAt(field, x + 1, z) - heightAt(field, x - 1, z)) / 2;
  const dz = (heightAt(field, x, z + 1) - heightAt(field, x, z - 1)) / 2;
  return Math.hypot(dx, dz, 1);
}

/** The game decides habitats on 4 m squares. Highland is high or steep, and never touches water. */
const habitatTiles = 2, highlandRock = .35;

export function analyseGround({ columns, rows, heights: samples }: GroundGrid, preview: WaterPreview): Ground {
  const heights = samples as number[], stride = columns + 1, tiles = columns * rows;
  const field = { columns, rows, spacing: tileM, heights };
  const centre = new Float32Array(tiles), grade = new Float32Array(tiles);
  const water = preview.tiles, deep = new Uint8Array(tiles), level = new Uint8Array(tiles);
  const highland = new Uint8Array(tiles), gentle = new Uint8Array(tiles);
  for (let row = 0, tile = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++, tile++) {
      const a = row * stride + column;
      const sw = heights[a], se = heights[a + 1], nw = heights[a + stride], ne = heights[a + stride + 1];
      const middle = (sw + ne) / 2, x = (column + .5) * tileM, z = (row + .5) * tileM;
      centre[tile] = middle;
      // Each tile is two flat triangles that share the edge from south-west to north-east.
      const lower = Math.hypot(se - sw, ne - se), upper = Math.hypot(ne - nw, nw - sw);
      grade[tile] = Math.max(lower, upper) / tileM;
      const surface = preview.levelAt(x, z);
      deep[tile] = Number(surface !== undefined && surface - Math.min(sw, se, nw, ne) > maxWadingDepth);
      if (water[tile]) continue;
      level[tile] = Number(grade[tile] <= maxBuildingGrade);
      gentle[tile] = Number((surface === undefined || middle > surface) && steepnessAt(field, x, z) <= maxTreeSteepness);
    }
  }
  for (let row = 0; row < rows; row += habitatTiles) {
    for (let column = 0; column < columns; column += habitatTiles) {
      const endColumn = Math.min(columns, column + habitatTiles), endRow = Math.min(rows, row + habitatTiles);
      const x = (column + endColumn) / 2 * tileM, z = (row + endRow) / 2 * tileM;
      const rock = Math.min(1, Math.max(0, (heightAt(field, x, z) - 9) / 16 + (steepnessAt(field, x, z) - 1) * 2));
      if (rock < highlandRock || hasShore(column, row, endColumn, endRow)) continue;
      for (let z = row; z < endRow; z++)
        for (let x = column; x < endColumn; x++) highland[z * columns + x] = 1 - water[z * columns + x];
    }
  }

  function hasShore(left: number, bottom: number, right: number, top: number) {
    for (let row = bottom; row < top; row++) {
      for (let column = left; column < right; column++) {
        const tile = row * columns + column;
        if (water[tile]) continue;
        if ((column > 0 && water[tile - 1]) || (column + 1 < columns && water[tile + 1]) ||
          (row > 0 && water[tile - columns]) || (row + 1 < rows && water[tile + columns])) return true;
      }
    }
    return false;
  }
  return { columns, rows, centre, grade, water, deep, level, highland, gentle, waterDistance: distanceTo(columns, rows, water) };
}

/** Straight-line metres from every tile centre to the nearest marked one (Felzenszwalb and Huttenlocher). */
export function distanceTo(columns: number, rows: number, marked: Uint8Array): Float32Array {
  const longest = Math.max(columns, rows), squares = new Float64Array(columns * rows);
  const line = new Float64Array(longest), parabola = new Int32Array(longest), edge = new Float64Array(longest + 1);
  for (let tile = 0; tile < squares.length; tile++) squares[tile] = marked[tile] ? 0 : Infinity;

  function sweep(start: number, step: number, count: number) {
    let last = -1;
    for (let q = 0; q < count; q++) {
      const value = line[q] = squares[start + q * step];
      if (value === Infinity) continue;
      let from = -Infinity;
      while (last >= 0) {
        const p = parabola[last];
        from = (value + q * q - line[p] - p * p) / (2 * (q - p));
        if (from > edge[last]) break;
        last--;
        from = -Infinity;
      }
      last++;
      parabola[last] = q;
      edge[last] = from;
    }
    if (last < 0) return;
    for (let q = 0, k = 0; q < count; q++) {
      while (k < last && edge[k + 1] < q) k++;
      squares[start + q * step] = (q - parabola[k]) ** 2 + line[parabola[k]];
    }
  }
  for (let column = 0; column < columns; column++) sweep(column, columns, rows);
  for (let row = 0; row < rows; row++) sweep(row * columns, 1, columns);
  return Float32Array.from(squares, square => Math.sqrt(square) * tileM);
}

/** Connected groups of marked tiles that share an edge, largest first. */
export function patches(columns: number, marked: Uint8Array): number[][] {
  const seen = new Uint8Array(marked.length), groups: number[][] = [];
  for (let first = 0; first < marked.length; first++) {
    if (!marked[first] || seen[first]) continue;
    const group = [first];
    seen[first] = 1;
    for (const tile of group) {
      const column = tile % columns;
      for (const next of [column > 0 ? tile - 1 : -1, column + 1 < columns ? tile + 1 : -1, tile - columns, tile + columns]) {
        if (next < 0 || next >= marked.length || seen[next] || !marked[next]) continue;
        seen[next] = 1;
        group.push(next);
      }
    }
    groups.push(group);
  }
  return groups.sort((a, b) => b.length - a.length);
}
