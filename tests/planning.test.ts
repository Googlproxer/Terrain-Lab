import assert from 'node:assert/strict';
import { test } from 'node:test';
import { previewGarden } from '../authoring/garden.ts';
import { analyseGround, distanceTo, patches, tileAt } from '../authoring/ground.ts';
import { inSight, planMap, type CheckResult } from '../authoring/map-check.ts';
import { fromBake, place, projectWater, type MarkerKind, type Project } from '../authoring/project.ts';
import { findRoutes } from '../authoring/travel.ts';
import { paintTrees } from '../authoring/trees.ts';
import { mapRegions, mapRules, movers, type Deposit, type Resource } from '../shared/game-rules.ts';

/** A map with a height for every sample, in metres from the south-west corner. */
function makeProject(columns: number, rows: number, height: (x: number, z: number) => number): Project {
  const heights = Array.from({ length: (columns + 1) * (rows + 1) }, (_, i) =>
    height(i % (columns + 1) * 2, Math.floor(i / (columns + 1)) * 2));
  return fromBake({ columns, rows, low: 0, high: 80, heights: [] }, heights, 'plan-map', 'Plan');
}
function put(project: Project, kind: MarkerKind, x: number, z: number) {
  const marker = place(project, kind, [x, z]);
  project.markers = [...project.markers.filter(other => other.id !== marker.id), marker];
}
const analyse = (project: Project) => analyseGround(project, projectWater(project));
const states = (checks: readonly CheckResult[]) => Object.fromEntries(checks.map(check => [check.id, check.state]));
const near = (actual: number, expected: number, within: number) =>
  assert.ok(Math.abs(actual - expected) <= within, `${actual} is not within ${within} of ${expected}`);

test('regions join nearby deposits, whatever order they come in', () => {
  const deposit = (id: string, kind: Resource, x: number, z = 0, quantity = 1000): Deposit => ({ id, kind, x, z, quantity });
  const deposits = [
    deposit('scrap-1', 'scrap', 130), deposit('coal-1', 'coal', 131),
    // A chain: the ends are 200 m apart, but each is close to the middle.
    deposit('copper-1', 'copper-ore', 400), deposit('iron-1', 'iron-ore', 500, 0, 3000), deposit('copper-2', 'copper-ore', 600),
    deposit('copper-3', 'copper-ore', 721), deposit('copper-4', 'copper-ore', 0, 900),
  ];
  const regions = mapRegions({ x: 0, z: 0 }, deposits);
  assert.deepEqual(regions.map(({ id, name, deposits }) => [id, name, deposits.length]), [
    ['start', 'Start zone', 1], ['coal-1', 'Coal field', 1], ['copper-1', 'Iron field', 3],
    ['copper-3', 'Copper field', 1], ['copper-4', 'Copper field 2', 1]]);
  assert.deepEqual(mapRegions({ x: 0, z: 0 }, deposits.toReversed()), regions);
});

test('finds level, steep, high and wet ground', () => {
  // Level at 5 m, then a 20 degree slope up to level ground at 40 m.
  const project = makeProject(80, 20, x => Math.min(40, 5 + Math.max(0, x - 40) * Math.tan(Math.PI / 9)));
  project.waterBodies = [{ id: 'pond', name: 'Pond', x: 9, z: 9, levelM: 5.4 }];
  const ground = analyse(project), at = (x: number) => tileAt(ground, [x, 21]);
  assert.equal(ground.water[at(5)], 1);
  assert.equal(ground.deep[at(5)], 0, 'shallow water can be waded');
  project.waterBodies[0].levelM = 5.5;
  assert.equal(analyse(project).deep[at(5)], 1);
  project.waterBodies = [];
  const land = analyse(project);
  assert.deepEqual([21, 61, 151].map(x => land.level[at(x)]), [1, 0, 1]);
  assert.deepEqual([21, 61, 151].map(x => land.highland[at(x)]), [0, 1, 1]);
  assert.equal(land.waterDistance[at(5)], Infinity);
});

test('measures straight-line distance to the nearest marked tile', () => {
  const columns = 23, rows = 17, marked = new Uint8Array(columns * rows);
  for (const tile of [30, 31, 200, 388]) marked[tile] = 1;
  const distances = distanceTo(columns, rows, marked);
  for (let tile = 0; tile < marked.length; tile++) {
    const nearest = Math.min(...[30, 31, 200, 388].map(other => 2 * Math.hypot(tile % columns - other % columns,
      Math.floor(tile / columns) - Math.floor(other / columns))));
    near(distances[tile], nearest, 1e-4);
  }
  assert.deepEqual(patches(columns, marked).map(patch => patch.length), [2, 1, 1]);
});

test('routes go around cliffs and deep water, and slow down uphill', () => {
  const flat = analyse(makeProject(100, 60, () => 5));
  const { seconds, metres } = findRoutes(flat, [21, 21], movers.foot);
  near(metres[tileAt(flat, [121, 21])], 100, .01);
  near(seconds[tileAt(flat, [121, 21])], 100 / 3, .01);
  near(metres[tileAt(flat, [161, 91])], Math.hypot(140, 70), 5);
  near(findRoutes(flat, [21, 21], movers.buggy).seconds[tileAt(flat, [141, 21])], 10, .01);

  // A wall with a gap at the north end.
  const wall = analyse(makeProject(100, 60, (x, z) => x >= 60 && x <= 64 && z < 90 ? 40 : 5));
  const around = findRoutes(wall, [21, 21], movers.foot).metres[tileAt(wall, [121, 21])];
  assert.ok(around > 160 && around < 200, `${around}`);
  assert.equal(findRoutes(wall, [21, 21], movers.foot).seconds[tileAt(wall, [63, 21])], Infinity);

  // 33 degrees: the player climbs it, the buggy does not.
  const hill = analyse(makeProject(100, 10, x => 5 + Math.max(0, Math.min(40, x - 60)) * Math.tan(33 * Math.PI / 180)));
  const top = tileAt(hill, [121, 9]), up = findRoutes(hill, [21, 9], movers.foot).seconds[top];
  assert.ok(up > 100 / 3 + 4, `${up}`);
  near(findRoutes(hill, [121, 9], movers.foot).seconds[tileAt(hill, [21, 9])], 100 / 3, .01);
  assert.equal(findRoutes(hill, [21, 9], movers.buggy).seconds[top], Infinity);

  // A lake across the map, except for a 2 m strip that is too close to deep water for a buggy.
  const project = makeProject(100, 40, (x, z) => x >= 60 && x <= 100 && z <= 76 ? 2 : 5);
  project.waterBodies = [{ id: 'lake', name: 'Lake', x: 81, z: 21, levelM: 4.5 }];
  const lake = analyse(project), far = tileAt(lake, [121, 21]);
  assert.ok(findRoutes(lake, [21, 21], movers.foot).metres[far] > 140);
  assert.equal(findRoutes(lake, [21, 21], movers.buggy).metres[far], Infinity);
});

test('hills hide what is behind them', () => {
  const ground = analyse(makeProject(100, 10, x => x === 60 ? 15 : 5));
  assert.equal(inSight(ground, [21, 9], [51, 9], 1.7, 6), true);
  assert.equal(inSight(ground, [21, 9], [121, 9], 1.7, 6), false);
  assert.equal(inSight(ground, [21, 9], [121, 9], 1.7, 30), true);
});

/** 700 m wide, gently rolling, with a lake near the spawn. */
function goodMap() {
  const project = makeProject(350, 150, (x, z) => Math.hypot(x - 180, z - 100) < 24 ? 3 : 6);
  project.waterBodies = [{ id: 'lake', name: 'Lake', x: 181, z: 101, levelM: 5 }];
  put(project, 'spawn', 100, 100);
  put(project, 'scrap', 80, 60);
  put(project, 'coal', 280, 100);
  put(project, 'copper-ore', 280, 60);
  put(project, 'silica', 340, 160);
  return project;
}

test('a well laid out map passes every rule', () => {
  const plan = planMap(goodMap());
  for (const check of plan.checks) assert.equal(check.state, 'pass', `${check.title}: ${check.detail}`);
  assert.equal(plan.checks.length, 8);
  assert.ok(plan.gardenSite && Math.hypot(plan.gardenSite[0] - 180, plan.gardenSite[1] - 100) < mapRules.gardenWater + 24);
});

test('each rule reports what is wrong and where', () => {
  function failing(change: (project: Project) => void) {
    const project = goodMap();
    change(project);
    return Object.fromEntries(planMap(project).checks.filter(check => check.state === 'fail').map(check => [check.id, check]));
  }
  const remove = (kind: MarkerKind) => (project: Project) => { project.markers = project.markers.filter(marker => marker.kind !== kind); };

  assert.match(failing(remove('scrap'))['start-zone'].detail, /^No scrap within 130 m/);
  const dry = failing(project => { project.waterBodies = []; });
  assert.deepEqual(Object.keys(dry), ['start-zone', 'garden', 'sealed-water']);
  assert.match(dry['sealed-water'].detail, /1 of 1 is over 200 m/);
  assert.deepEqual(dry['sealed-water'].places, [[342, 162]]);

  const bumpy = failing(project => { project.heights = project.heights.map((h, i) => h + (i % 2 ? .5 : 0)); });
  assert.match(bumpy['start-zone'].detail, /No level building space/);

  const swapped = failing(project => { remove('silica')(project); put(project, 'silica', 240, 100); });
  assert.deepEqual(Object.keys(swapped), ['second-tier']);
  assert.match(swapped['second-tier'].detail, /Silica is nearer than copper and coal/);
  assert.match(failing(remove('copper-ore'))['second-tier'].detail, /No copper that can be reached/);

  const far = failing(project => { for (const kind of ['coal', 'copper-ore'] as const) remove(kind)(project);
    put(project, 'coal', 400, 100); put(project, 'copper-ore', 410, 60); remove('silica')(project); });
  assert.deepEqual(Object.keys(far), ['first-trip']);

  const unused = failing(project => put(project, 'tourmaline', 300, 200));
  assert.deepEqual(Object.keys(unused), ['used']);
  assert.match(unused.used.detail, /Nothing uses tourmaline yet/);

  // A cliff all the way across cuts the silica off and hides it.
  const cut = failing(project => { project.heights = project.heights.map((h, i) => i % 351 === 156 ? 60 : h); });
  assert.deepEqual(Object.keys(cut), ['reachable']);
  assert.match(cut.reachable.detail, /No way to part of Coal field/);
  assert.deepEqual(cut.reachable.places, [[342, 162]]);

  const alone = failing(project => { put(project, 'iron-ore', 690, 280);
    project.heights = project.heights.map((h, i) => i % 351 === 320 && i < 351 * 145 ? 60 : h); });
  assert.deepEqual(Object.keys(alone), ['landmarks']);
  assert.match(alone.landmarks.detail, /Iron field/);
});

test('a map without a spawn waits for one, and still checks its deposits', () => {
  const project = goodMap();
  project.markers = project.markers.filter(marker => marker.kind !== 'spawn');
  const plan = planMap(project);
  assert.equal(plan.routes, undefined);
  assert.deepEqual(states(plan.checks), { 'start-zone': 'waiting', garden: 'waiting', 'first-trip': 'waiting', 'second-tier': 'waiting',
    landmarks: 'waiting', 'sealed-water': 'pass', used: 'pass', reachable: 'waiting' });
  const empty = makeProject(20, 20, () => 5);
  put(empty, 'spawn', 20, 20);
  const { checks } = planMap(empty);
  assert.deepEqual(checks.filter(check => check.state === 'waiting').map(check => check.id), ['first-trip', 'landmarks', 'reachable']);
});

test('previews the land and trees a greenhouse restores', () => {
  const project = goodMap(), water = projectWater(project), ground = analyseGround(project, water);
  const open = previewGarden(project, ground, water, { x: 100, z: 200, kind: 'greenhouse' });
  assert.equal(open.share, 1);
  near(open.areaM2, Math.PI * 16 ** 2, 60);
  assert.ok(open.trees.length > 25 && open.trees.length < 70, `${open.trees.length}`);
  assert.ok(open.trees.every(tree => { const away = Math.hypot(tree.x - 100, tree.z - 200); return away >= 5 && away <= 16; }));
  assert.equal(open.buildable, true);
  assert.deepEqual(previewGarden(project, ground, water, { x: 100, z: 200, kind: 'greenhouse' }), open);

  const heated = previewGarden(project, ground, water, { x: 100, z: 200, kind: 'heated-greenhouse' });
  assert.ok(heated.areaM2 > open.areaM2 * 2 && heated.trees.length > open.trees.length);

  const wet = previewGarden(project, ground, water, { x: 180, z: 100, kind: 'heated-greenhouse' });
  assert.equal(wet.buildable, false);
  assert.equal(wet.waterM, 0);
  assert.ok(wet.share < .3);

  paintTrees(project, [100, 200], { tool: 'meadow', radius: 40 });
  assert.equal(previewGarden(project, ground, water, { x: 100, z: 200, kind: 'greenhouse' }).trees.length, 0);
  const corner = previewGarden(project, ground, water, { x: 0, z: 0, kind: 'greenhouse' });
  assert.ok(corner.share > .2 && corner.share < .3);
});
