import { heightAt, type GroundPoint } from '../shared/heightfield.ts';
import { greenhouses, maxTreeSteepness, type Greenhouse } from '../shared/game-rules.ts';
import { steepnessAt, tileAt, type Ground } from './ground.ts';
import type { Project } from './project.ts';
import { treeAreaAt } from './trees.ts';
import type { WaterPreview } from './water.ts';

export interface Garden {
  x: number;
  z: number;
  kind: Greenhouse;
}

export interface GardenPreview extends Garden {
  reach: number;
  /** Tiles of land the greenhouse restores. */
  land: number[];
  trees: { x: number; z: number; radius: number }[];
  /** Square metres restored, and the same as a share of the largest possible circle. */
  areaM2: number;
  share: number;
  /** The building fits on the ground at the centre. */
  buildable: boolean;
  /** Metres to water, or Infinity. */
  waterM: number;
}

// The game scatters trees by hashing positions, so the same map always grows the same trees.
// These constants and draws follow Scrapworks' src/core/tree-sites.ts and terrain-scatter.ts.
const square = 10, plots = 3, plot = square / plots, spacing = 2, clearing = 5, landSample = 4;

function hash(x: number, z: number, seed: number) {
  let value = Math.imul(x, 374761393) ^ Math.imul(z, 668265263) ^ seed;
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}

function mapSeed(id: string) {
  let seed = 2166136261;
  for (const letter of id) seed = Math.imul(seed ^ letter.charCodeAt(0), 16777619);
  return seed >>> 0;
}

function circleTouches(x: number, z: number, radius: number, left: number, bottom: number, size: number) {
  const nearX = Math.max(left, Math.min(x, left + size)), nearZ = Math.max(bottom, Math.min(z, bottom + size));
  return (x - nearX) ** 2 + (z - nearZ) ** 2 < radius ** 2;
}

/** What a greenhouse makes of the land around it once it has finished. */
export function previewGarden(project: Project, ground: Ground, water: WaterPreview, garden: Garden): GardenPreview {
  const { columns, rows } = project, field = { ...project, spacing: 2 };
  const { reach } = greenhouses[garden.kind], seed = mapSeed(project.worldId);
  const spawn = project.markers.find(marker => marker.kind === 'spawn');
  const deposits = project.markers.filter(marker => marker.kind !== 'spawn');

  const land: number[] = [];
  let circle = 0;
  const firstSample = (centre: number) => Math.floor((centre - reach) / landSample);
  const lastSample = (centre: number) => Math.floor((centre + reach) / landSample);
  for (let row = firstSample(garden.z); row <= lastSample(garden.z); row++) {
    for (let column = firstSample(garden.x); column <= lastSample(garden.x); column++) {
      if (Math.hypot((column + .5) * landSample - garden.x, (row + .5) * landSample - garden.z) > reach) continue;
      circle++;
      for (const [x, z] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const tileX = column * 2 + x, tileZ = row * 2 + z, tile = tileZ * columns + tileX;
        if (tileX >= 0 && tileZ >= 0 && tileX < columns && tileZ < rows && !ground.water[tile]) land.push(tile);
      }
    }
  }

  function overWater(x: number, z: number, radius: number) {
    for (let row = Math.floor((z - radius) / 2); row <= Math.floor((z + radius) / 2); row++)
      for (let column = Math.floor((x - radius) / 2); column <= Math.floor((x + radius) / 2); column++)
        if (ground.water[row * columns + column] && circleTouches(x, z, radius, column * 2, row * 2, 2)) return true;
    return false;
  }

  const trees: GardenPreview['trees'] = [];
  function grow(x: number, z: number, random: (draw: number) => number) {
    const away = Math.hypot(garden.x - x, garden.z - z);
    if (away > reach || away < clearing) return;
    const height = 2 + random(3), radius = height * .45, room = radius + 1;
    if (x < room || z < room || x + room > columns * 2 || z + room > rows * 2) return;
    const area = treeAreaAt(project, [x, z]).tool;
    if (random(2) >= (area === 'forest' ? .9 : area === 'meadow' ? 0 : away <= reach / 2 ? .8 : .5)) return;
    if (spawn && Math.hypot(x - spawn.x, z - spawn.z) < radius + 2) return;
    const surface = water.levelAt(x, z);
    if (steepnessAt(field, x, z) > maxTreeSteepness || (surface !== undefined && heightAt(field, x, z) < surface) ||
      overWater(x, z, room)) return;
    if (deposits.some(deposit => circleTouches(x, z, room, deposit.x - 1, deposit.z - 1, 4))) return;
    trees.push({ x, z, radius });
  }
  for (let row = Math.floor((garden.z - reach) / square); row * square <= garden.z + reach; row++) {
    for (let column = Math.floor((garden.x - reach) / square); column * square <= garden.x + reach; column++) {
      const random = (draw: number) => hash(column, row, seed ^ (31337 + draw * 7919));
      const x = column * square + 1.5 + random(0) * 7, z = row * square + 1.5 + random(1) * 7;
      grow(x, z, random);
      for (let index = 0; index < plots ** 2; index++) {
        const plotColumn = column * plots + index % plots, plotRow = row * plots + Math.floor(index / plots);
        const plotRandom = (draw: number) => hash(plotColumn, plotRow, seed ^ (60493 + draw * 7919));
        const plotX = (plotColumn + .24 + plotRandom(0) * .52) * plot, plotZ = (plotRow + .24 + plotRandom(1) * .52) * plot;
        if (Math.hypot(plotX - x, plotZ - z) >= spacing) grow(plotX, plotZ, plotRandom);
      }
    }
  }
  const tile = tileAt(ground, [garden.x, garden.z]);
  // The building covers 4 × 3 m, so it can reach one tile past its centre.
  const footprint = [-2, 1.9].flatMap(x => [-1.5, 1.4].map(z => tileAt(ground, [garden.x + x, garden.z + z])));
  return { ...garden, reach, land, trees, areaM2: land.length * 4, share: land.length / (circle * 4),
    buildable: footprint.every(each => ground.level[each]), waterM: ground.waterDistance[tile] };
}

export const gardenCentre = (project: Project, [x, z]: GroundPoint): GroundPoint =>
  [Math.max(0, Math.min(project.columns * 2 - 1, Math.round(x))), Math.max(0, Math.min(project.rows * 2 - 1, Math.round(z)))];
