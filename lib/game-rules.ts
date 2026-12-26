/**
 * What Terrain Lab needs to know about Scrapworks to plan a map. Scrapworks owns every value here
 * except `mapRules`, which holds the starting values from its exploration and regional goals design.
 * `npm run check:game -- <Scrapworks checkout>` compares this file and the planning tools with the game.
 */

const degrees = (angle: number) => Math.tan(angle * Math.PI / 180);

/** Deposit resources, with where the game uses each one and the land health that opens its deposits. */
export const resources = {
  scrap: { name: 'Scrap', use: 'now', sealed: false },
  coal: { name: 'Coal', use: 'now', sealed: false },
  'iron-ore': { name: 'Iron', use: 'now', sealed: false },
  'copper-ore': { name: 'Copper', use: 'now', sealed: false },
  // Agreed for the glass in the third greenhouse tier.
  silica: { name: 'Silica', use: 'planned', sealed: true },
  'lithium-salt': { name: 'Lithium salt', use: 'none', sealed: true },
  tourmaline: { name: 'Tourmaline', use: 'none', sealed: false },
} as const satisfies Record<string, { name: string; use: 'now' | 'planned' | 'none'; sealed: boolean }>;
export type Resource = keyof typeof resources;
export const isResource = (kind: string): kind is Resource => Object.hasOwn(resources, kind);

/** Reach in metres of each greenhouse tier. */
export const greenhouses = {
  greenhouse: { label: 'Greenhouse', reach: 16 },
  'heated-greenhouse': { label: 'Heated greenhouse', reach: 24 },
} as const;
export type Greenhouse = keyof typeof greenhouses;

/** The steepest ground a building can stand on. */
export const maxBuildingGrade = degrees(10);

/** Trees need ground no steeper than this length of the surface normal over its height, about 20 degrees. */
export const maxTreeSteepness = 1.065;

/** Nobody walks or drives into water deeper than this, in metres. */
export const maxWadingDepth = .45;

export interface Mover {
  /** Metres per second on level ground. */
  speed: number;
  /** The steepest ground it can climb, as rise over run. */
  maxGrade: number;
  /** Metres to keep between a tile's centre and a tile with deep water, whose edge stops wide vehicles. */
  deepWaterGap: number;
  /** Metres per second across the map while climbing a grade. */
  climb: (grade: number) => number;
  /** Metres per second across the map while going down a grade. */
  descend: (grade: number) => number;
}

/** Share of the distance along a slope that is progress across the map. */
const across = (grade: number) => 1 / Math.sqrt(1 + grade * grade);
const buggySlows = degrees(27), buggyLimit = degrees(30);

/**
 * Climbing speeds were measured in the game's physics, on even slopes. The limits leave a margin
 * for uneven ground: on an even slope the player climbs 38 degrees and the buggy 36.
 */
export const movers = {
  /** Running, which costs the player nothing. */
  foot: { speed: 3, maxGrade: degrees(36), deepWaterGap: 0, climb: grade => 3 * across(grade) ** 2, descend: () => 3 },
  buggy: {
    speed: 12, maxGrade: buggyLimit, deepWaterGap: 3,
    climb: grade => across(grade) * (12 - 2 * Math.max(0, grade - buggySlows) / (buggyLimit - buggySlows)),
    descend: grade => 12 * across(grade),
  },
} as const satisfies Record<string, Mover>;
export type MoverId = keyof typeof movers;

/** Starting values for the map rules, in metres. Tune them after playtests. */
export const mapRules = {
  /** Everything this close to the spawn is the start zone. */
  startZone: 130,
  /** Other deposits within this distance of each other form one region. */
  regionLink: 120,
  /** Connected level ground the start zone needs for a first factory, in square metres. */
  startBuildingArea: 2000,
  /** The first garden's centre is this close to water. */
  gardenWater: 60,
  /** Another resource is this short a trip from the spawn. */
  firstTrip: 250,
  /** Water is within reach of a pipe from a sealed deposit. */
  sealedWater: 200,
  /** A landmark this tall can be seen from this far away through the game's haze. */
  landmarkHeight: 6,
  landmarkSight: 600,
  eyeHeight: 1.7,
} as const;

export interface Deposit {
  id: string;
  kind: Resource;
  x: number;
  z: number;
  quantity: number;
}

export interface Region {
  id: string;
  name: string;
  /** The resource the region is named after. The start zone has none. */
  resource?: Resource;
  deposits: Deposit[];
  /** The middle of its deposits, or the spawn. */
  x: number;
  z: number;
}

const byId = (a: { id: string }, b: { id: string }) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/**
 * Works out the regions of a map. The result depends only on the spawn and the deposits, never on
 * their order, because saves will refer to regions.
 */
export function mapRegions(spawn: { x: number; z: number }, deposits: readonly Deposit[]): Region[] {
  const fromSpawn = (point: { x: number; z: number }) => Math.hypot(point.x - spawn.x, point.z - spawn.z);
  const start: Region = { id: 'start', name: 'Start zone', deposits: [], x: spawn.x, z: spawn.z };
  const rest: Deposit[] = [];
  for (const deposit of [...deposits].sort(byId)) (fromSpawn(deposit) <= mapRules.startZone ? start.deposits : rest).push(deposit);

  const regions: Region[] = [];
  while (rest.length) {
    const group = [rest.shift()!];
    for (const member of group) {
      for (let i = rest.length - 1; i >= 0; i--)
        if (Math.hypot(rest[i].x - member.x, rest[i].z - member.z) <= mapRules.regionLink) group.push(...rest.splice(i, 1));
    }
    group.sort(byId);
    const totals = new Map<Resource, number>();
    for (const { kind, quantity } of group) totals.set(kind, (totals.get(kind) ?? 0) + quantity);
    const [resource] = [...totals].sort(([a, most], [b, next]) => next - most || (a < b ? -1 : 1))[0];
    const middle = (axis: 'x' | 'z') => group.reduce((sum, deposit) => sum + deposit[axis], 0) / group.length;
    regions.push({ id: group[0].id, name: `${resources[resource].name} field`, resource, deposits: group, x: middle('x'), z: middle('z') });
  }
  regions.sort((a, b) => fromSpawn(a) - fromSpawn(b) || byId(a, b));
  const names = new Map<string, number>();
  for (const region of regions) {
    const count = (names.get(region.name) ?? 0) + 1;
    names.set(region.name, count);
    if (count > 1) region.name += ` ${count}`;
  }
  return [start, ...regions];
}
