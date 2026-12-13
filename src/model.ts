export type PlantKind = 'grass' | 'shrub' | 'tree';
export type Point = readonly [x: number, y: number, z: number];

export interface MeshData {
  positions: number[];
  indices: number[];
}

export interface TerrainReplacement {
  /** Grid-aligned rectangle of base quads removed from the physical surface. */
  cut: { minX: number; maxX: number; minZ: number; maxZ: number };
  mesh: MeshData;
  /** Each end row has the same vertices as the original heightfield edge. */
  rowWidth: number;
  /** Horizontal bounds of the replacement, including the overhang. */
  minX: number;
}

export type LandscapeFixture = 'rolling' | 'cliff' | 'valley';

export interface Terrain {
  biome?: 'mountain-valley';
  size: number;
  spacing: number;
  waterLevel: number;
  heights: number[];
  masks: { grove: number[]; meadow: number[]; route: number[]; water: number[] };
  replacement?: TerrainReplacement;
}

export interface Plant {
  id: string;
  kind: PlantKind;
  root: Point;
  yaw: number;
  size: number;
  reveal: number;
}

export interface ScatterMetrics {
  count: number;
  trees: number;
  groveTreesPerHectare: number;
  meadowTreesPerHectare: number;
  nearestTreeMin: number | null;
  nearestTreeMedian: number | null;
  exclusionViolations: number;
  elevationDensity?: { floor: number; slopes: number; high: number };
}

export interface Comparison {
  label: string;
  generator: string;
  plants: Plant[];
  metrics: ScatterMetrics;
}

export interface CliffFixture {
  mesh: MeshData;
  rockIndexStart: number;
  excludedQuads: { x: number; z: number }[];
  seamZ: number;
  section: Point[];
  clearance: { width: number; height: number };
}

export interface Bake {
  version: 1;
  seed: number;
  coordinateSystem: { units: 'metres'; origin: Point; axes: 'X east, Y up, Z north'; chunkSize: number };
  terrain: Terrain;
  comparisons: Comparison[];
  cliff: CliffFixture;
  externalError?: string;
}

export function round(value: number, digits = 5): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function unitHash(seed: number, x: number, z: number, salt: number): number {
  let hash = seed ^ Math.imul(x, 0x9e3779b1) ^ Math.imul(z, 0x85ebca77) ^ Math.imul(salt, 0xc2b2ae3d);
  hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
  hash = Math.imul(hash ^ (hash >>> 15), 0x846ca68b);
  return ((hash ^ (hash >>> 16)) >>> 0) / 0x100000000;
}

export function smoothstep(start: number, end: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

export function localHealth(x: number, z: number, health: number, patchy: boolean): number {
  return patchy
    ? Math.max(0, Math.min(1, health + 0.33 * Math.cos((x - 25) / 24) + 0.16 * Math.sin(z / 18)))
    : health;
}

export function growth(plant: Plant, health: number, patchy: boolean): number {
  const [x, , z] = plant.root;
  const local = localHealth(x, z, health, patchy);
  if (local <= plant.reveal) return 0;
  return 0.24 + 0.76 * smoothstep(plant.reveal, Math.min(plant.reveal + 0.24, 1), local);
}
