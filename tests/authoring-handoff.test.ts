import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { readHeightPng, readManifest, writeElevationExr } from '../authoring/formats.ts';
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
  });
});

test('places and exports a deposit of every Scrapworks resource', async () => {
  const deposits = (Object.keys(markerKinds) as MarkerKind[]).filter(kind => kind !== 'spawn');
  assert.deepEqual(deposits,
    ['scrap', 'coal', 'iron-ore', 'copper-ore', 'wetland-silt', 'lithium-salt', 'rare-crystal']);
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
  const { authoredWater, waterBodies, ...project } = fromBake({ rows: 4, columns: 7, low: -5, high: 15, heights: [] },
    Array<number>(40).fill(6), 'legacy-map', 'Terrain');
  const migrated = parseProject(JSON.stringify({ ...project, version: 1, water: 8,
    markers: [{ id: 'spawn-1', kind: 'spawn', x: 5, z: 5, quantity: 1000 }] }));
  assert.equal(migrated.version, 2);
  assert.equal(migrated.waterBodies[0].levelM, 8);
  assert.equal(exportLayout(migrated).waterBodies, undefined);
});
