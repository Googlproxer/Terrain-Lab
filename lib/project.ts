import { clamp, heightAt, paintHeight, type GroundPoint, type HeightBrush } from './heightfield.ts';
import type { SourceBake } from './formats.ts';
import { encodeTrees, validTrees } from './trees.ts';
import { lowestBasin, maxWaterBodies, waterPreview, type WaterBody, type WaterPreview } from './water.ts';

/**
 * Map markers. Deposit kinds are Scrapworks resource IDs; Scrapworks owns their balance and keeps
 * silica and lithium salt deposits shut until the land around them is restored.
 */
export const markerKinds = {
  spawn: { label: 'Player spawn', key: 'P', colour: '#ffc66d' },
  scrap: { label: 'Scrap deposit', key: 'S', colour: '#e1f5cd' },
  coal: { label: 'Coal deposit', key: 'C', colour: '#cfb6fb' },
  'iron-ore': { label: 'Iron ore deposit', key: 'Fe', colour: '#f2b8a2' },
  'copper-ore': { label: 'Copper ore deposit', key: 'Cu', colour: '#f6cf9a' },
  silica: { label: 'Silica deposit', key: 'Si', colour: '#d9cfa6' },
  'lithium-salt': { label: 'Lithium salt deposit', key: 'Li', colour: '#eef0f2' },
  tourmaline: { label: 'Tourmaline deposit', key: 'Tu', colour: '#f5b8e6' },
} as const;
export type MarkerKind = keyof typeof markerKinds;
export const isMarkerKind = (kind: unknown): kind is MarkerKind =>
  typeof kind === 'string' && Object.hasOwn(markerKinds, kind);
export interface Marker {
  id: string;
  kind: MarkerKind;
  x: number;
  z: number;
  quantity: number;
}

export interface Project {
  format: 'terrain-lab-authoring';
  version: 3;
  worldId: string;
  source: string;
  columns: number;
  rows: number;
  low: number;
  high: number;
  base: number[];
  heights: number[];
  waterBodies: WaterBody[];
  authoredWater: boolean;
  markers: Marker[];
  /** One entry per 2 m tile, lowest row first: an index into `treeAreas`. */
  trees: number[];
}

type Version2 = Omit<Project, 'version' | 'trees'> & { version: 2 };
type Version1 = Omit<Version2, 'version' | 'waterBodies' | 'authoredWater'> & { version: 1; water: number | null };

export const labels = Object.fromEntries(Object.entries(markerKinds).map(([kind, { label }]) => [kind, label])) as
  Record<MarkerKind, string>;
export const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,79}$/.test(id);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
/** The parts of a project that shape its ground. */
export type Land = Pick<Project, 'columns' | 'rows' | 'base' | 'heights'>;
const grid = (land: Land, heights = land.heights) => ({ columns: land.columns, rows: land.rows, spacing: 2, heights });

const unpainted = ({ columns, rows }: Pick<Project, 'columns' | 'rows'>) => Array<number>(columns * rows).fill(0);

export function fromBake(bake: SourceBake, heights: number[], worldId: string, source: string): Project {
  return { format: 'terrain-lab-authoring', version: 3, worldId, source,
    columns: bake.columns, rows: bake.rows, low: bake.low, high: bake.high,
    base: heights, heights: heights.slice(), waterBodies: [], authoredWater: false, markers: [],
    trees: unpainted(bake) };
}

export function parseProject(text: string): Project {
  const p = JSON.parse(text) as Project | Version2 | Version1 | null;
  if (p?.format !== 'terrain-lab-authoring' || ![1, 2, 3].includes(p.version) || !validId(p.worldId) ||
    typeof p.source !== 'string' || ![p.columns, p.rows].every(n => Number.isInteger(n) && n > 0 && n <= 512) ||
    !finite(p.low) || !finite(p.high) || p.low >= p.high || (p.version === 1 && p.water !== null && !finite(p.water))) {
    throw new Error('Choose a Terrain Lab Authoring project.');
  }
  for (const heights of [p.base, p.heights])
    if (!Array.isArray(heights) || heights.length !== (p.columns + 1) * (p.rows + 1) ||
      !heights.every(h => finite(h) && h >= p.low && h <= p.high)) throw new Error('The project heightfield is invalid.');
  if (!Array.isArray(p.markers) || p.markers.length > 512) throw new Error('The project marker list is invalid.');
  const ids = new Set<string>();
  let spawn = false;
  for (const marker of p.markers) {
    if (!marker || !validId(marker.id) || ids.has(marker.id) ||
      !isMarkerKind(marker.kind) || !finite(marker.x) || !finite(marker.z) ||
      marker.x < 0 || marker.x >= p.columns * 2 || marker.z < 0 || marker.z >= p.rows * 2 ||
      !Number.isSafeInteger(marker.quantity) || marker.quantity <= 0 ||
      (marker.kind === 'spawn' ? spawn : marker.x % 2 !== 1 || marker.z % 2 !== 1)) {
      throw new Error('A project marker has an invalid ID, quantity, or location.');
    }
    spawn ||= marker.kind === 'spawn';
    ids.add(marker.id);
  }
  if (p.version === 1) {
    const { water, ...legacy } = p;
    const fernwater = p.worldId === 'fernwater-basin-v1';
    return { ...legacy, version: 3, trees: unpainted(p), authoredWater: false, waterBodies: water === null ? [] : [{
      ...lowestBasin(p), id: fernwater ? 'fernwater-lake' : 'lake-1',
      name: fernwater ? 'Fernwater Lake' : 'Lake 1', levelM: water,
    }] };
  }
  if (typeof p.authoredWater !== 'boolean' || !Array.isArray(p.waterBodies) || p.waterBodies.length > maxWaterBodies)
    throw new Error('The project water body list is invalid.');
  for (const body of p.waterBodies) {
    if (!body || !validId(body.id) || ids.has(body.id) || typeof body.name !== 'string' ||
      !body.name.trim() || body.name.length > 80 || !finite(body.levelM) ||
      !finite(body.x) || !finite(body.z) || body.x % 2 !== 1 || body.z % 2 !== 1 ||
      body.x >= p.columns * 2 || body.z >= p.rows * 2) throw new Error('A water body has an invalid ID, level or pin.');
    ids.add(body.id);
  }
  if (p.version === 2) return { ...p, version: 3, trees: unpainted(p) };
  if (!validTrees(p.trees, p.columns * p.rows)) throw new Error('The project tree areas are invalid.');
  return p;
}

export const sample = (project: Land, [x, z]: GroundPoint, original = false) =>
  heightAt(grid(project, original ? project.base : project.heights), x, z);

export const paint = (project: Project, point: GroundPoint, brush: HeightBrush) =>
  paintHeight(grid(project), point, brush, height => clamp(height, project.low, project.high));

export function place(project: Project, kind: MarkerKind, [x, z]: GroundPoint, selected?: Marker): Marker {
  const previous = kind === 'spawn' ? project.markers.find(m => m.kind === 'spawn') : selected;
  const ids = new Set([...project.markers, ...project.waterBodies].map(item => item.id));
  let number = 1;
  while (ids.has(`${kind}-${number}`)) number++;
  return {
    id: previous?.id ?? `${kind}-${number}`, kind,
    x: kind === 'spawn' ? clamp(Math.round(x * 100) / 100, 0, project.columns * 2 - .01) : 1 + 2 * clamp(Math.floor(x / 2), 0, project.columns - 1),
    z: kind === 'spawn' ? clamp(Math.round(z * 100) / 100, 0, project.rows * 2 - .01) : 1 + 2 * clamp(Math.floor(z / 2), 0, project.rows - 1),
    quantity: previous?.quantity ?? 1000,
  };
}

export function placeWater(project: Project, [x, z]: GroundPoint, previous?: WaterBody): WaterBody {
  const pin = {
    x: 1 + 2 * clamp(Math.floor(x / 2), 0, project.columns - 1),
    z: 1 + 2 * clamp(Math.floor(z / 2), 0, project.rows - 1),
  };
  if (previous) return { ...previous, ...pin };
  const ids = new Set([...project.markers, ...project.waterBodies].map(item => item.id));
  let number = 1;
  while (ids.has(`lake-${number}`)) number++;
  return {
    ...pin, id: `lake-${number}`, name: `Lake ${number}`,
    levelM: Math.round((sample(project, [pin.x, pin.z]) + 1) * 100) / 100,
  };
}

export function projectWater(project: Land & Pick<Project, 'waterBodies'>, original = false) {
  return waterPreview(grid(project, original ? project.base : project.heights), project.waterBodies);
}

export function markerIssue(project: Land & Pick<Project, 'markers'>, marker: Marker, water: WaterPreview): string {
  const { x, z } = marker;
  const wet = (east: number, north: number, height: number) => {
    const level = water.levelAt(east, north);
    return level !== undefined && height <= level;
  };
  if (marker.kind === 'spawn') return wet(x, z, sample(project, [x, z])) ? 'In a water body' : '';
  if (x < 2 || z < 2 || x + 4 > project.columns * 2 || z + 4 > project.rows * 2) return 'Needs 1 m of clearance inside the map';
  if (project.markers.some(other => other.id !== marker.id && other.kind !== 'spawn' &&
    Math.abs(x - other.x) < 4 && Math.abs(z - other.z) < 4)) return 'Overlaps another deposit';
  const maxGrade = Math.tan(Math.PI / 18);
  let steep = false;
  for (let north = z - 2; north < z + 4; north++) {
    for (let east = x - 2; east < x + 4; east++) {
      const a = sample(project, [east, north]), b = sample(project, [east + 1, north]);
      const c = sample(project, [east, north + 1]), d = sample(project, [east + 1, north + 1]);
      if (wet(east + .5, north + .5, Math.min(a, b, c, d))) return 'In a water body';
      steep ||= Math.max(Math.hypot(b - a, d - b), Math.hypot(d - c, c - a)) > maxGrade;
    }
  }
  return steep ? 'Ground exceeds 10° in the clearance area' : '';
}

export function exportLayout(project: Project) {
  const spawn = project.markers.find(m => m.kind === 'spawn');
  if (!spawn) throw new Error('Place a player spawn before exporting the Scrapworks layout.');
  return {
    format: 'terrain-lab-layout', version: 1, worldId: project.worldId,
    sizeM: [project.columns * 2, project.rows * 2],
    spawn: { id: spawn.id, x: spawn.x, z: spawn.z },
    deposits: project.markers.filter(m => m.kind !== 'spawn').map(({ id, x, z, kind, quantity }) =>
      ({ id, x, z, resource: kind, quantity })),
    ...(project.authoredWater && {
      waterBodies: project.waterBodies.map(({ id, x, z, levelM }) => ({ id, x, z, levelM })),
    }),
    treeAreas: encodeTrees(project),
  };
}
