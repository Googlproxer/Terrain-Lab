import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { readHeightPng, readManifest, writeElevationExr } from '../authoring/formats.ts';
import { paintTrees, takesTrees, treeAreaAt, treeAreas } from '../authoring/trees.ts';
import { exportLayout, fromBake, markerIssue, markerKinds, paint, parseProject, place, projectWater,
  type MarkerKind } from '../authoring/project.ts';

test('paints the original LibreTerrain sample grid and exports signed EXR changes', async () => {
  const folder = new URL('../libreterrain/fernwater-2m/', import.meta.url);
  const manifest = readManifest(await readFile(new URL('build.json', folder), 'utf8'));
  const bytes = await readFile(new URL('sea-n_0023_height_129.png', folder));
  const heights = await readHeightPng(Uint8Array.from(bytes).buffer, manifest);
  assert.equal(manifest.columns, 128);
  assert.equal(heights.length, 129 ** 2);
  assert.ok(Math.abs(Math.min(...heights) - (-3.500636)) < .002);

  const project = fromBake(manifest, heights, 'fernwater-basin-v1', 'Fernwater');
  const index = (x: number, z: number) => z / 2 * 129 + x / 2;
  assert.equal(paint(project, [100, 200], { tool: 'raise', radius: 4, strength: .5, target: 0 }), true);
  assert.equal(paint(project, [200, 100], { tool: 'lower', radius: 4, strength: 1, target: 0 }), true);
  const delta = project.heights.map((h, i) => h - heights[i]);
  assert.equal(delta[index(100, 200)], .5);
  assert.equal(delta[index(200, 100)], -1);
  assert.equal(delta[index(0, 0)], 0);
  assert.deepEqual(parseProject(JSON.stringify(project)), project);

  const bytesExr = writeElevationExr(129, 129, delta);
  const view = new DataView(bytesExr.buffer);
  assert.equal(view.getUint32(0, true), 20000630);
  const scanlineTable = bytesExr.length - 129 * (8 + 129 * 4) - 129 * 8;
  const rowStart = Number(view.getBigUint64(scanlineTable + 8 * 100, true));
  assert.equal(view.getInt32(rowStart, true), 100);
  assert.equal(view.getFloat32(rowStart + 8 + 50 * 4, true), .5);
});

test('exports snapped deposits and a single movable spawn in local metres', () => {
  const project = fromBake({ rows: 4, columns: 7, low: -5, high: 15, heights: [] },
    Array<number>(40).fill(6), 'map-v1', 'Terrain');
  assert.throws(() => exportLayout(project), /player spawn/);
  const spawn = place(project, 'spawn', [3.125, 5]);
  project.markers.push(spawn);
  const moved = place(project, 'spawn', [3, 4]);
  assert.equal(moved.id, spawn.id);
  project.markers = [moved, place(project, 'coal', [6.4, 2.5])];
  assert.deepEqual(exportLayout(project), {
    format: 'terrain-lab-layout', version: 1, worldId: 'map-v1', sizeM: [14, 8],
    spawn: { id: spawn.id, x: 3, z: 4 },
    deposits: [{ id: 'coal-1', x: 7, z: 3, resource: 'coal', quantity: 1000 }],
    treeAreas: { columns: 7, rows: 4, runs: '28n' },
  });
});

test('places and exports a deposit of every Scrapworks resource', async () => {
  const deposits = (Object.keys(markerKinds) as MarkerKind[]).filter(kind => kind !== 'spawn');
  assert.deepEqual(deposits,
    ['scrap', 'coal', 'iron-ore', 'copper-ore', 'silica', 'lithium-salt', 'tourmaline']);
  const html = await readFile(new URL('../authoring/index.html', import.meta.url), 'utf8');
  const project = fromBake({ rows: 4, columns: 40, low: -5, high: 15, heights: [] },
    Array<number>(41 * 5).fill(6), 'resources-v1', 'Terrain');
  project.markers = [place(project, 'spawn', [1, 1])];
  for (const [index, kind] of deposits.entries()) {
    assert.match(html, new RegExp(`data-tool="${kind}"`), `${kind} has a tool button`);
    project.markers.push(place(project, kind, [3 + index * 6, 3]));
  }
  assert.deepEqual(parseProject(JSON.stringify(project)), project);
  assert.deepEqual(exportLayout(project).deposits.map(deposit => deposit.resource), deposits);
  assert.throws(() => parseProject(JSON.stringify({ ...project,
    markers: [...project.markers, { id: 'gold-1', kind: 'gold', x: 39, z: 3, quantity: 1 }] })), /marker/);
});

test('fills separate low and hilltop basins and exports their independent levels', () => {
  const columns = 10, rows = 4, stride = columns + 1;
  const heights = Array<number>(stride * (rows + 1)).fill(25);
  for (const [column, floor] of [[1, 2], [4, 1], [7, 12]])
    for (const row of [1, 2]) heights.fill(floor, row * stride + column, row * stride + column + 2);
  const project = fromBake({ rows, columns, low: 0, high: 30, heights: [] }, heights, 'basins', 'Basins');
  project.authoredWater = true;
  project.waterBodies = [
    { id: 'valley', name: 'Valley lake', x: 3, z: 3, levelM: 4 },
    { id: 'hilltop', name: 'Hilltop lake', x: 15, z: 3, levelM: 16 },
  ];
  const spawn = place(project, 'spawn', [9, 3]);
  project.markers = [spawn];
  const water = projectWater(project);
  assert.deepEqual([...water.areas.values()], [4, 4]);
  assert.equal(water.levelAt(3, 3), 4);
  assert.equal(water.levelAt(15, 3), 16);
  assert.equal(water.levelAt(9, 3), undefined, 'an unpinned depression stays dry');
  assert.equal(markerIssue(project, spawn, water), '');
  assert.equal(markerIssue(project, { ...spawn, x: 15 }, water), 'In a water body');
  assert.deepEqual(exportLayout(project).waterBodies, [
    { id: 'valley', x: 3, z: 3, levelM: 4 },
    { id: 'hilltop', x: 15, z: 3, levelM: 16 },
  ]);
  assert.deepEqual(parseProject(JSON.stringify(project)), project);

  project.waterBodies.push({ id: 'same-basin', name: 'Duplicate lake', x: 15, z: 3, levelM: 17 });
  assert.match(projectWater(project).issues.get('hilltop')!, /Overlaps/);
});

test('migrates a saved one-level preview without adding a water override to the layout', () => {
  const { authoredWater, waterBodies, trees, ...project } = fromBake({ rows: 4, columns: 7, low: -5, high: 15, heights: [] },
    Array<number>(40).fill(6), 'legacy-map', 'Terrain');
  const migrated = parseProject(JSON.stringify({ ...project, version: 1, water: 8,
    markers: [{ id: 'spawn-1', kind: 'spawn', x: 5, z: 5, quantity: 1000 }] }));
  assert.equal(migrated.version, 3);
  assert.deepEqual(migrated.trees, trees);
  assert.equal(migrated.waterBodies[0].levelM, 8);
  assert.equal(exportLayout(migrated).waterBodies, undefined);
});

test('paints forests, meadows and paths per tile and exports them as runs', async () => {
  const html = await readFile(new URL('../authoring/index.html', import.meta.url), 'utf8');
  for (const { tool } of treeAreas) assert.match(html, new RegExp(`data-tool="${tool}"`), `${tool} has a tool button`);
  const project = fromBake({ rows: 3, columns: 8, low: -5, high: 40, heights: [] },
    Array<number>(36).fill(6), 'woods', 'Woods');
  project.markers = [place(project, 'spawn', [1, 1])];
  assert.equal(paintTrees(project, [3, 3], { tool: 'forest', radius: 2 }), true);
  assert.equal(paintTrees(project, [3, 3], { tool: 'forest', radius: 2 }), false);
  assert.equal(paintTrees(project, [15, 5], { tool: 'meadow', radius: 1 }), true);
  assert.equal(paintTrees(project, [16, 0], { tool: 'path', radius: 2 }), true);
  assert.equal(treeAreaAt(project, [3.9, 5.9]).tool, 'forest');
  assert.equal(treeAreaAt(project, [16, 6]).tool, 'meadow');
  assert.deepEqual(exportLayout(project).treeAreas, { columns: 8, rows: 3, runs: '1n1f5n1p3f6n1f5n1m' });
  assert.deepEqual(parseProject(JSON.stringify(project)), project);

  paintTrees(project, [8, 3], { tool: 'unpaint', radius: 80 });
  assert.equal(exportLayout(project).treeAreas.runs, '24n');
  assert.throws(() => parseProject(JSON.stringify({ ...project, trees: [1] })), /tree areas/);
  assert.throws(() => parseProject(JSON.stringify({ ...project, trees: project.trees.map(() => 9) })), /tree areas/);
  const { trees, ...saved } = project;
  assert.deepEqual(parseProject(JSON.stringify({ ...saved, version: 2 })), project, 'older projects open unpainted');
});

test('marks steep and wet ground that stays bare under forest paint', () => {
  const columns = 6, rows = 3, stride = columns + 1;
  const heights = Array.from({ length: stride * (rows + 1) }, (_, i) => [2, 2, 2, 6, 10, 10, 10][i % stride]);
  const project = fromBake({ rows, columns, low: 0, high: 20, heights: [] }, heights, 'slope', 'Slope');
  project.waterBodies = [{ id: 'pond', name: 'Pond', x: 1, z: 3, levelM: 3 }];
  const water = projectWater(project);
  assert.deepEqual([0, 2, 3, 5].map(column => takesTrees(project, water, column, 1)), [false, false, false, true]);
  project.waterBodies = [];
  assert.equal(takesTrees(project, projectWater(project), 0, 1), true);
});

test('rejects LibreTerrain builds and height images it cannot read', async () => {
  const folder = new URL('../libreterrain/fernwater-2m/', import.meta.url);
  const text = await readFile(new URL('build.json', folder), 'utf8');
  const build = JSON.parse(text);
  for (const change of [{ generator: 'Other' }, { resolution: [129] }, { world_size_m: [512, 512] }, { height_range_m: [5, 5] }, { files: null }])
    assert.throws(() => readManifest(JSON.stringify({ ...build, ...change })), /2 m spacing/, JSON.stringify(change));
  assert.throws(() => readManifest(JSON.stringify({ ...build, files: [] })), /PNG 16 export/);

  const manifest = readManifest(text);
  const png = Uint8Array.from(await readFile(new URL('sea-n_0023_height_129.png', folder)));
  await assert.rejects(readHeightPng(png.buffer, { ...manifest, columns: 64 }), /matching, non-interlaced/);
  await assert.rejects(readHeightPng(png.slice(0, -12).buffer, manifest), /incomplete/);
  await assert.rejects(readHeightPng(png.slice(0, 2000).buffer, manifest), /incomplete/);
});

test('rejects projects with broken heights, water or markers', () => {
  const project = fromBake({ rows: 4, columns: 7, low: -5, high: 15, heights: [] },
    Array<number>(40).fill(6), 'map-v1', 'Terrain');
  const lake = { id: 'lake-1', name: 'Lake', x: 3, z: 3, levelM: 7 };
  const reject = (change: object, message: RegExp) =>
    assert.throws(() => parseProject(JSON.stringify({ ...project, ...change })), message, JSON.stringify(change));
  reject({ heights: project.heights.slice(1) }, /heightfield/);
  reject({ heights: project.heights.map(() => 16) }, /heightfield/);
  reject({ markers: {} }, /marker list/);
  reject({ waterBodies: Array(33).fill(lake) }, /water body list/);
  for (const change of [{ name: ' ' }, { x: 4 }, { x: 15 }, { levelM: null }]) reject({ waterBodies: [{ ...lake, ...change }] }, /water body has/);
  reject({ waterBodies: [lake, lake] }, /water body has/);
  assert.deepEqual(parseProject(JSON.stringify({ ...project, waterBodies: [lake] })).waterBodies, [lake]);
});
