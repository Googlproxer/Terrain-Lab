import type { GroundPoint } from './heightfield.ts';
import { mapRules, type Region } from './game-rules.ts';
import type { GardenPreview } from './garden.ts';
import { tileAt } from './ground.ts';
import type { MapPlan } from './map-check.ts';

type Colour = readonly [red: number, green: number, blue: number, alpha: number];
export interface Band {
  label: string;
  colour: string;
  /** Drawn on every other tile, so it reads as a pattern as well as a colour. */
  dotted?: boolean;
}
interface View {
  bands: readonly Band[];
  note: string;
  /** The band of a tile, or -1 to leave the terrain showing. */
  band?: (plan: MapPlan, tile: number) => number;
}

const ramp = ['#f7f1ff', '#ddcbfc', '#c3a6f5', '#a884ea', '#8d65da', '#7750c4'];
const blocked: Band = { label: 'No route', colour: '#d6483f', dotted: true };

/** Distances in steps, from light to dark. The last step has no end. */
function steps(limits: readonly number[], unit: string): Band[] {
  return ramp.map((colour, i) => ({ colour,
    label: i === limits.length ? `Over ${limits[i - 1]} ${unit}` : `${i ? limits[i - 1] : 0} to ${limits[i]} ${unit}` }));
}
function stepOf(limits: readonly number[], value: number) {
  const step = limits.findIndex(limit => value <= limit);
  return step < 0 ? limits.length : step;
}
const walkLimits = [100, mapRules.firstTrip, 400, 600, 800], driveLimits = [10, 20, 40, 60, 90];
const waterLimits = [30, mapRules.gardenWater, 120, mapRules.sealedWater, 400];
const dry = (plan: MapPlan, tile: number, band: number) => plan.ground.water[tile] ? -1 : band;

const views = {
  none: { bands: [], note: '' },
  foot: {
    bands: [...steps(walkLimits, 'm'), blocked], note: 'Distance along the quickest route on foot from the spawn.',
    band: (plan, tile) => !plan.routes ? -1 : dry(plan, tile, plan.routes.foot.metres[tile] === Infinity ? ramp.length : stepOf(walkLimits, plan.routes.foot.metres[tile])),
  },
  buggy: {
    bands: [...steps(driveLimits, 's'), blocked], note: 'Driving time from the spawn at full speed.',
    band: (plan, tile) => !plan.routes ? -1 : dry(plan, tile, plan.routes.buggy.seconds[tile] === Infinity ? ramp.length : stepOf(driveLimits, plan.routes.buggy.seconds[tile])),
  },
  regions: {
    bands: [], note: `The regions the game will work out. Deposits within ${mapRules.regionLink} m of each other join up.`,
  },
  level: {
    bands: [{ label: 'Level enough to build on', colour: '#f2d14b' }], note: 'Dry ground no steeper than 10°.',
    band: (plan, tile) => plan.ground.level[tile] - 1,
  },
  highland: {
    bands: [{ label: 'Rocky highland', colour: '#b593ee' }], note: 'Restored highland grows no trees unless it is painted or in a garden.',
    band: (plan, tile) => plan.ground.highland[tile] - 1,
  },
  water: {
    bands: steps(waterLimits, 'm'), note: 'Straight-line distance to the nearest water.',
    band: (plan, tile) => dry(plan, tile, stepOf(waterLimits, plan.ground.waterDistance[tile])),
  },
} satisfies Record<string, View>;
export type ViewId = keyof typeof views;

export const viewKey = (id: ViewId): Pick<View, 'bands' | 'note'> => views[id];

/** What the map draws on top of the terrain. */
export interface PlanDrawing {
  view: ViewId;
  plan: MapPlan | null;
  regions: readonly Region[];
  marks: readonly GroundPoint[];
  garden?: GardenPreview;
}

function colourOf(band: Band): Colour {
  const value = Number.parseInt(band.colour.slice(1), 16);
  return [value >> 16, value >> 8 & 255, value & 255, 190];
}

/** The colour of each 2 m tile in a view. Tiles without one show the terrain. */
export function planColours(id: ViewId, plan: MapPlan | null): (tile: number) => Colour | undefined {
  const { bands, band }: View = views[id];
  if (!plan || !band) return () => undefined;
  const colours = bands.map(colourOf), { columns } = plan.ground;
  return tile => {
    const index = band(plan, tile);
    return index < 0 || (bands[index].dotted && (tile + Math.floor(tile / columns)) % 2) ? undefined : colours[index];
  };
}

const clock = (seconds: number) => {
  const whole = Math.round(seconds);
  return whole < 60 ? `${whole} s` : `${Math.floor(whole / 60)} min ${whole % 60} s`;
};

/** The line under the map: the way from the spawn to a place, and how far its water is. */
export function describeSpot(plan: MapPlan | null, point: GroundPoint | null) {
  if (!plan || !point) return 'From spawn: on foot —, buggy — \u00a0 Water —';
  const tile = tileAt(plan.ground, point), { routes, ground } = plan;
  const foot = routes && (routes.foot.seconds[tile] === Infinity ? 'no route'
    : `${Math.round(routes.foot.metres[tile])} m, ${clock(routes.foot.seconds[tile])}`);
  const buggy = routes && (routes.buggy.seconds[tile] === Infinity ? 'no route' : clock(routes.buggy.seconds[tile]));
  const away = ground.waterDistance[tile];
  return `From spawn: on foot ${foot ?? '—'}, buggy ${buggy ?? '—'}   Water ${away === Infinity ? 'none' : `${Math.round(away)} m`}`;
}
