import { type GroundPoint } from '../shared/heightfield.ts';
import { greenhouses, isResource, mapRegions, mapRules, movers, resources, type Deposit, type MoverId, type Region,
  type Resource } from '../shared/game-rules.ts';
import { analyseGround, distanceTo, patches, tileAt, tileCentre, type Ground } from './ground.ts';
import { projectWater, type Project } from './project.ts';
import { findRoutes, type Routes } from './travel.ts';
import type { WaterPreview } from './water.ts';

export interface CheckResult {
  id: string;
  title: string;
  /** `waiting` rules need a spawn or a deposit before they can be judged. */
  state: 'pass' | 'fail' | 'waiting';
  detail: string;
  /** Places on the map that break the rule, or the place that meets it. */
  places: GroundPoint[];
}

export interface MapPlan {
  ground: Ground;
  regions: Region[];
  /** Missing until the map has a spawn. */
  routes?: Record<MoverId, Routes>;
  checks: CheckResult[];
  gardenSite?: GroundPoint;
}

const metres = (value: number) => `${Math.round(value).toLocaleString('en')} m`;
/** Deposits cover 4 × 4 m from 1 m south-west of their position. */
const middle = ({ x, z }: { x: number; z: number }): GroundPoint => [x + 1, z + 1];
const list = (names: readonly string[]) => names.length < 2 ? names.join('')
  : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
const unique = <T>(items: readonly T[]) => [...new Set(items)];

/** The ground between two people-sized heights hides nothing above the straight line that joins them. */
export function inSight(ground: Ground, from: GroundPoint, to: GroundPoint, eyes: number, target: number) {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const start = ground.centre[tileAt(ground, from)] + eyes, end = ground.centre[tileAt(ground, to)] + target;
  for (let along = 2; along < length; along += 2) {
    const share = along / length;
    const height = ground.centre[tileAt(ground, [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share])];
    if (height > start + (end - start) * share) return false;
  }
  return true;
}

export function planMap(project: Project, water: WaterPreview = projectWater(project)): MapPlan {
  const ground = analyseGround(project, water), { columns, rows } = ground;
  const deposits: Deposit[] = project.markers.flatMap(({ id, kind, x, z, quantity }) => isResource(kind) ? [{ id, kind, x, z, quantity }] : []);
  const spawnMarker = project.markers.find(marker => marker.kind === 'spawn');
  const unused = unique(deposits.map(deposit => deposit.kind)).filter(kind => resources[kind].use === 'none');
  const sealed = deposits.filter(deposit => resources[deposit.kind].sealed);
  const parched = sealed.filter(deposit => ground.waterDistance[tileAt(ground, middle(deposit))] > mapRules.sealedWater);

  const everywhere: Record<'sealed' | 'used', CheckResult> = {
    sealed: {
      id: 'sealed-water', title: 'Sealed deposits have water', places: parched.map(middle),
      state: parched.length ? 'fail' : 'pass',
      detail: !sealed.length ? 'No sealed deposits on this map.'
        : parched.length ? `${parched.length} of ${sealed.length} ${sealed.length === 1 ? 'is' : 'are'} over ${metres(mapRules.sealedWater)} from water.`
          : `All within ${metres(mapRules.sealedWater)} of water.`,
    },
    used: {
      id: 'used', title: 'Every resource has a use', state: unused.length ? 'fail' : 'pass',
      detail: unused.length ? `Nothing uses ${list(unused.map(kind => resources[kind].name.toLowerCase()))} yet.`
        : deposits.length ? 'The game uses or will use them all.' : 'No deposits yet.',
      places: deposits.filter(deposit => unused.includes(deposit.kind)).map(middle),
    },
  };
  if (!spawnMarker) {
    const waiting = (id: string, title: string): CheckResult => ({ id, title, state: 'waiting', detail: 'Place a spawn to check this.', places: [] });
    return { ground, regions: [], checks: [
      waiting('start-zone', titles.start), waiting('garden', titles.garden), waiting('first-trip', titles.trip),
      waiting('second-tier', titles.tier), waiting('landmarks', titles.landmarks), everywhere.sealed, everywhere.used,
      waiting('reachable', titles.reachable)] };
  }

  const spawn: GroundPoint = [spawnMarker.x, spawnMarker.z];
  const regions = mapRegions(spawnMarker, deposits);
  const routes = { foot: findRoutes(ground, spawn, movers.foot), buggy: findRoutes(ground, spawn, movers.buggy) };
  /** Metres on foot to a deposit, counting the tiles beside it because the deposit itself is in the way. */
  function walk(deposit: Deposit) {
    let least = Infinity;
    for (const [dx, dz] of beside) least = Math.min(least, routes.foot.metres[tileAt(ground, [deposit.x + dx, deposit.z + dz])]);
    return least;
  }
  const drives = (deposit: Deposit) => beside.some(([dx, dz]) => routes.buggy.seconds[tileAt(ground, [deposit.x + dx, deposit.z + dz])] < Infinity);
  const walks = new Map(deposits.map(deposit => [deposit, walk(deposit)]));
  const nearest = (matches: (kind: Resource) => boolean) => deposits.filter(deposit => matches(deposit.kind))
    .reduce<Deposit | undefined>((best, deposit) => !best || walks.get(deposit)! < walks.get(best)! ? deposit : best, undefined);

  // The start zone.
  const zone = new Uint8Array(columns * rows);
  let zoneWater: GroundPoint | undefined;
  for (let tile = 0; tile < zone.length; tile++) {
    const [x, z] = tileCentre(ground, tile);
    if (Math.hypot(x - spawn[0], z - spawn[1]) > mapRules.startZone) continue;
    if (ground.water[tile]) zoneWater ??= [x, z];
    zone[tile] = ground.level[tile];
  }
  const building = (patches(columns, zone)[0]?.length ?? 0) * 4;
  const hasScrap = regions[0].deposits.some(deposit => deposit.kind === 'scrap');
  const missing = [...hasScrap ? [] : ['scrap'], ...zoneWater ? [] : ['water'],
    ...building >= mapRules.startBuildingArea ? [] : ['level building space']];
  const start: CheckResult = {
    id: 'start-zone', title: titles.start, state: missing.length ? 'fail' : 'pass', places: [spawn],
    detail: missing.length ? `No ${list(missing).replace(' and ', ' or ')} within ${metres(mapRules.startZone)}.`
      : `Scrap, water and ${building.toLocaleString('en')} m² of level ground.`,
  };

  // The first garden: far enough from any wet or steep tile, near water, and closest to the spawn.
  const rough = ground.gentle.map(gentle => 1 - gentle), roughM = distanceTo(columns, rows, rough);
  const { reach } = greenhouses.greenhouse;
  let gardenSite: GroundPoint | undefined, gardenAway: number = mapRules.startZone;
  for (let tile = 0; tile < roughM.length; tile++) {
    if (roughM[tile] < reach + 1 || ground.waterDistance[tile] > mapRules.gardenWater || !ground.level[tile]) continue;
    const point = tileCentre(ground, tile), away = Math.hypot(point[0] - spawn[0], point[1] - spawn[1]);
    if (Math.min(point[0], point[1], columns * 2 - point[0], rows * 2 - point[1]) < reach || away >= gardenAway) continue;
    if (routes.foot.seconds[tile] === Infinity) continue;
    gardenSite = point;
    gardenAway = away;
  }
  const garden: CheckResult = {
    id: 'garden', title: titles.garden, state: gardenSite ? 'pass' : 'fail', places: [gardenSite ?? spawn],
    detail: gardenSite ? gardenAway < 5 ? 'Right beside the spawn.' : `Nearest is ${metres(gardenAway)} from the spawn.`
      : `No dry, gentle ${reach} m circle within ${metres(mapRules.gardenWater)} of water.`,
  };

  // Trips.
  const other = nearest(kind => kind !== 'scrap');
  const otherWalk = other ? walks.get(other)! : Infinity;
  const trip: CheckResult = {
    id: 'first-trip', title: titles.trip, places: other ? [middle(other)] : [],
    state: !other ? 'waiting' : otherWalk <= mapRules.firstTrip ? 'pass' : 'fail',
    detail: !other ? 'Place a deposit other than scrap.'
      : otherWalk === Infinity ? 'No other resource can be reached on foot.'
        : `${resources[other.kind].name} is ${metres(otherWalk)} away on foot.`,
  };
  const silica = nearest(kind => kind === 'silica'), silicaWalk = silica ? walks.get(silica)! : Infinity;
  const tierNeeds = (['copper-ore', 'coal'] as const).map(kind => ({ kind, deposit: nearest(each => each === kind) }));
  const absent = tierNeeds.filter(({ deposit }) => !deposit || walks.get(deposit) === Infinity);
  const late = tierNeeds.filter(({ deposit }) => deposit && walks.get(deposit)! < Infinity && walks.get(deposit)! >= silicaWalk);
  const names = (needs: typeof tierNeeds) => list(needs.map(({ kind }) => resources[kind].name.toLowerCase()));
  const tier: CheckResult = {
    id: 'second-tier', title: titles.tier, state: absent.length || late.length ? 'fail' : 'pass',
    detail: absent.length ? `No ${names(absent).replace(' and ', ' or ')} that can be reached on foot.`
      : late.length ? `Silica is nearer than ${names(late)}.`
        : silica ? 'Both are nearer than silica.' : 'Both can be reached. No silica on this map.',
    places: [...late.length ? [silica!, ...late.map(({ deposit }) => deposit!)] : tierNeeds.flatMap(({ deposit }) => deposit ?? [])].map(middle),
  };

  // Landmarks.
  const lookouts = (region: Region) => [...region.resource ? [] : [spawn], ...region.deposits.map(middle)];
  const blind = regions.filter(region => !regions.some(next => next !== region && next.deposits.some(deposit =>
    lookouts(region).some(from => Math.hypot(deposit.x + 1 - from[0], deposit.z + 1 - from[1]) <= mapRules.landmarkSight &&
      inSight(ground, from, middle(deposit), mapRules.eyeHeight, mapRules.landmarkHeight)))));
  const alone = regions.length < 2;
  const landmarks: CheckResult = {
    id: 'landmarks', title: titles.landmarks, state: alone ? 'waiting' : blind.length ? 'fail' : 'pass',
    detail: alone ? 'Place a deposit outside the start zone.'
      : blind.length ? `Nothing in sight from ${list(blind.map(region => region.name.replace('Start zone', 'the start zone')))}.` : 'Every region has another in sight.',
    places: blind.map(region => region.resource ? middle(region) : spawn),
  };

  // Reaching everything.
  const offFoot = deposits.filter(deposit => walks.get(deposit) === Infinity), offRoad = deposits.filter(deposit => !drives(deposit));
  const cut = unique([...offFoot, ...offRoad]);
  const cutRegions = regions.filter(region => region.deposits.some(deposit => cut.includes(deposit)));
  const reachable: CheckResult = {
    id: 'reachable', title: titles.reachable, state: !deposits.length ? 'waiting' : cut.length ? 'fail' : 'pass',
    detail: !deposits.length ? 'Place a deposit to check this.'
      : cut.length ? `No ${offFoot.length ? 'way' : 'buggy route'} to part of ${list(cutRegions.map(region => region.name.replace('Start zone', 'the start zone')))}.`
        : 'Every deposit can be reached both ways.',
    places: cut.map(middle),
  };
  return { ground, regions, routes, gardenSite,
    checks: [start, garden, trip, tier, landmarks, everywhere.sealed, everywhere.used, reachable] };
}

const beside = [[-2, 0], [4, 0], [0, -2], [0, 4], [-2, 2], [4, 2], [2, -2], [2, 4]] as const;
const titles = {
  start: 'Start zone has the basics',
  garden: 'Good first garden site',
  trip: 'Another resource is a short trip away',
  tier: 'Copper and coal come before silica',
  landmarks: 'Each region can see another',
  reachable: 'Everything can be reached on foot and by buggy',
} as const;
