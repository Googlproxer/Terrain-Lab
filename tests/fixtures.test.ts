import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { firstOverhead, makeCliff } from '../src/cliff.ts';
import { auditMesh } from '../src/mesh-audit.ts';
import { growth, type LandscapeFixture, type Plant, type Terrain } from '../src/model.ts';
import { excluded, nativeScatter, plantRules } from '../src/scatter.ts';
import { chunkSize, heightAt, makeTerrain, routeX, terrainMesh } from '../src/terrain.ts';
import { combinedTerrainMesh, withinReplacement } from '../src/terrain-replacement.ts';
import { bake, seeds } from '../tools/compare.ts';
import { inspectReplacement, inspectValleyCliff, verticalHits } from '../tools/inspect-replacement.ts';

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function checkPlants(terrain: Terrain, plants: readonly Plant[]) {
  assert.equal(new Set(plants.map(plant => plant.id)).size, plants.length);
  assert.ok(plants.length > 100);
  const before = hash(plants);
  for (const plant of plants) {
    const [x, y, z] = plant.root;
    assert.equal(excluded(terrain, plant.kind, x, z), false);
    assert.equal(withinReplacement(terrain, x, z, plantRules[plant.kind].rockBuffer), false);
    assert.ok(Math.abs(heightAt(terrain, x, z) - y) < 0.00001);
    assert.equal(growth(plant, 0, false), 0);
    assert.equal(growth(plant, 1, false), 1);
    for (const patchy of [false, true]) {
      let previous = 0;
      for (let step = 0; step <= 20; step++) {
        const current = growth(plant, step / 20, patchy);
        assert.ok(current >= previous);
        previous = current;
      }
    }
  }
  assert.equal(hash(plants), before);
}

for (const fixture of ['rolling', 'cliff'] satisfies LandscapeFixture[]) {
  for (const seed of seeds) {
    test(`${fixture} seed ${seed} reproduces all available methods and preserves plant identity`, async t => {
      const first = (await bake(seed, true, fixture)).data, second = (await bake(seed, true, fixture)).data;
      assert.equal(hash(first), hash(second));
      for (const item of first.comparisons) checkPlants(first.terrain, item.plants);
      if (first.externalError && /Cannot find package 'topotopo'/.test(first.externalError)) {
        t.diagnostic(first.externalError);
      } else {
        assert.equal(first.externalError, undefined);
        assert.equal(first.comparisons.length, 3);
        assert.ok(first.comparisons[2].metrics.groveTreesPerHectare > first.comparisons[2].metrics.meadowTreesPerHectare);
      }
    });
  }
}

test('native-only bake remains complete and omits the external adapter', async () => {
  const { data } = await bake(42, false);
  assert.equal(data.externalError, undefined);
  assert.deepEqual(data.comparisons.map(item => item.label), ['Slope only', 'Authored masks']);
  assert.ok(data.comparisons[1].metrics.meadowTreesPerHectare < data.comparisons[0].metrics.meadowTreesPerHectare);
  assert.notEqual(hash(nativeScatter(data.terrain, 42, true)), hash(nativeScatter(data.terrain, 137, true)));
});

for (const seed of seeds) {
  test(`valley seed ${seed} reproduces a native forest around the lake and thins it uphill`, async () => {
    const { data } = await bake(seed, true, 'valley');
    assert.equal(hash(data), hash((await bake(seed, true, 'valley')).data));
    assert.equal(data.comparisons.length, 1);
    const [comparison] = data.comparisons;
    assert.equal(comparison.generator, 'native-masks/1');
    checkPlants(data.terrain, comparison.plants);
    const density = comparison.metrics.elevationDensity;
    assert.ok(density && density.floor > density.slopes && density.slopes > 45 && density.high > 0 && density.high < density.slopes);
    const shores = { west: 0, east: 0, south: 0, north: 0 };
    for (const { kind, root: [x, y, z] } of comparison.plants) {
      const dx = (x - 93) / 38, dz = (z - 92) / 46;
      if (kind !== 'tree' || y >= 20 || Math.hypot(dx, dz) > 1.56) continue;
      const shore = Math.abs(dx) > Math.abs(dz) ? (dx < 0 ? 'west' : 'east') : (dz < 0 ? 'south' : 'north');
      shores[shore]++;
    }
    for (const trees of Object.values(shores)) assert.ok(trees >= 12);
  });
}

test('mountain valley has a single enclosed lake, three mountain sides and a stitched waterfall face', () => {
  const terrain = makeTerrain('valley');
  assert.equal(terrain.size, 192);
  const width = terrain.size / terrain.spacing + 1;
  const index = (x: number, z: number) => z * width + x;
  const centre = index(46, 46);
  const wet = terrain.masks.water;
  assert.equal(wet[centre], 1);
  const visited = new Set<number>([centre]), queue = [centre];
  for (let i = 0; i < queue.length; i++) {
    const cell = queue[i];
    const x = cell % width, z = Math.floor(cell / width);
    assert.ok(x > 0 && x < width - 1 && z > 0 && z < width - 1, 'the lake is inland');
    for (const next of [cell - 1, cell + 1, cell - width, cell + width]) {
      if (!wet[next] || visited.has(next)) continue;
      visited.add(next);
      queue.push(next);
    }
  }
  assert.ok(visited.size > 1000);
  assert.equal(visited.size, wet.reduce((sum, sample) => sum + sample, 0));
  const mountainZones = [[8, 50, 48, 136], [50, 140, 144, 190], [150, 44, 190, 150]];
  for (const [x0, z0, x1, z1] of mountainZones) {
    const surface = terrainMesh(terrain, x0, z0, x1, z1);
    const peak = Math.max(...surface.positions.filter((_, i) => i % 3 === 1));
    assert.ok(peak > 55);
  }
  for (let z = 0; z <= 40; z++) assert.ok(heightAt(terrain, 93, z) < 16, 'the southern valley mouth stays open');
  const audit = inspectValleyCliff(terrain);
  assert.equal(audit.boundaryEdges, audit.expectedPerimeterEdges);
  const replacement = terrain.replacement;
  assert.ok(replacement);
  assert.equal(audit.cliffCrossingsAtSeam, replacement.rowWidth - 1);
  for (const count of [audit.invalidVertices, audit.invalidIndices, audit.degenerate, audit.selfIntersections,
    audit.nonManifoldEdges, audit.inconsistentWindingEdges]) assert.equal(count, 0);
  assert.ok(audit.face.rise > 20 && audit.face.slope > 84);
  const crest = (z: number, column: number) =>
    replacement.mesh.positions[((z - replacement.cut.minZ) / terrain.spacing * replacement.rowWidth + column) * 3 + 1];
  const lip = replacement.rowWidth - 2;
  assert.equal(crest(92, lip), crest(96, lip), 'the crest has a level landing');
  assert.ok(crest(96, lip) - crest(102, lip) > 2, 'the dry notch cuts into the landing');
  assert.ok(crest(102, lip) - crest(102, lip - 1) < 0.18, 'the head of the notch opens onto a shelf');

  const base = terrainMesh(terrain);
  const joined = combinedTerrainMesh(terrain, base);
  const groundIndices = new Set(base.indices);
  const rockIndices = new Set(joined.indices.slice(base.indices.length));
  const { cut } = replacement;
  for (let z = cut.minZ; z <= cut.maxZ; z += terrain.spacing) {
    for (let x = cut.minX; x <= cut.maxX; x += terrain.spacing) {
      if (x !== cut.minX && x !== cut.maxX && z !== cut.minZ && z !== cut.maxZ) continue;
      const borderVertex = index(x / terrain.spacing, z / terrain.spacing);
      assert.ok(groundIndices.has(borderVertex) && rockIndices.has(borderVertex), 'the cliff and ground share a vertex');
    }
  }
});

test('2 m height grid repeats the exact 64 m boundaries in every chunk', () => {
  const terrain = makeTerrain();
  const tiles = [[0, 0], [64, 0], [0, 64], [64, 64]].map(([x, z]) =>
    terrainMesh(terrain, x, z, x + chunkSize, z + chunkSize).positions,
  );
  const border = (points: number[], axis: number) => points.flatMap((value, i) =>
    i % 3 === 0 && points[i + axis] === chunkSize ? [value, points[i + 1], points[i + 2]] : [],
  );
  assert.equal(tiles[0].length, 33 * 33 * 3);
  assert.deepEqual(border(tiles[0], 0), border(tiles[1], 0));
  assert.deepEqual(border(tiles[2], 0), border(tiles[3], 0));
  assert.deepEqual(border(tiles[0], 2), border(tiles[2], 2));
  assert.deepEqual(border(tiles[1], 2), border(tiles[3], 2));
});

test('integrated cliff replaces base faces, closes both ends and shares the chunk seam', () => {
  const terrain = makeTerrain('cliff');
  const replacement = terrain.replacement;
  assert.ok(replacement);
  const { cut, mesh, rowWidth } = replacement;
  const ground = terrainMesh(terrain);
  const segments = (cut.maxZ - cut.minZ) / terrain.spacing;
  assert.equal(ground.indices.length + mesh.indices.length, terrainMesh(makeTerrain()).indices.length);
  const position = (index: number) => mesh.positions.slice(index * 3, index * 3 + 3);
  for (let row = 0; row <= segments; row++) {
    for (let column = 0; column < rowWidth; column++) {
      if (row !== 0 && row !== segments && column !== 0 && column !== rowWidth - 1) continue;
      const x = cut.minX + column * terrain.spacing, z = cut.minZ + row * terrain.spacing;
      assert.deepEqual(position(row * rowWidth + column), [x, heightAt(terrain, x, z), z]);
    }
  }
  const seamStart = (chunkSize - cut.minZ) / terrain.spacing * rowWidth;
  for (let n = 0; n < rowWidth - 1; n++) {
    const a = seamStart + n, b = a + 1;
    const sides: number[] = [];
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const triangle = mesh.indices.slice(i, i + 3);
      if (!triangle.includes(a) || !triangle.includes(b)) continue;
      const third = triangle.find(index => index !== a && index !== b)!;
      sides.push(Math.sign(position(third)[2] - chunkSize));
    }
    assert.deepEqual(sides.sort(), [-1, 1]);
  }
  const audit = inspectReplacement(terrain);
  assert.equal(audit.boundaryEdges, audit.expectedPerimeterEdges);
  for (const count of [audit.invalidVertices, audit.invalidIndices, audit.degenerate, audit.selfIntersections,
    audit.nonManifoldEdges, audit.inconsistentWindingEdges, audit.routeEncroachments]) assert.equal(count, 0);
  assert.equal(audit.probe.hits.length, 3, 'one floor and two overhead surfaces');
  assert.equal(verticalHits(ground, audit.probe.x, audit.probe.z).length, 1);
  assert.ok(audit.probe.headroom && audit.probe.headroom > 2);
  const baseline = makeTerrain();
  for (let z = 0; z <= terrain.size; z++) {
    const x = routeX(z);
    assert.equal(heightAt(terrain, x, z), heightAt(baseline, x, z));
  }
});

test('the cliff stitches both ground surfaces and shares all seam edges', () => {
  const { mesh, excludedQuads, seamZ, clearance, rockIndexStart, section } = makeCliff();
  const audit = auditMesh(mesh);
  assert.deepEqual(audit, {
    triangles: 800, invalidVertices: 0, invalidIndices: 0, degenerate: 0, selfIntersections: 0,
    boundaryEdges: 80, nonManifoldEdges: 0, inconsistentWindingEdges: 0,
  });
  const meshEdges = new Map<string, number>();
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const triangle = mesh.indices.slice(i, i + 3);
    if (i < rockIndexStart) {
      const xs = triangle.map(id => mesh.positions[id * 3]);
      assert.ok(Math.max(...xs) <= 60 || Math.min(...xs) >= 64);
    }
    triangle.forEach((a, edge) => {
      const b = triangle[(edge + 1) % 3];
      if (mesh.positions[a * 3 + 2] !== seamZ || mesh.positions[b * 3 + 2] !== seamZ) return;
      const key = [a, b].sort((u, v) => u - v).join(',');
      meshEdges.set(key, (meshEdges.get(key) ?? 0) + 1);
    });
  }
  assert.equal(meshEdges.size, 20);
  for (const incidence of meshEdges.values()) assert.equal(incidence, 2);
  assert.equal(excludedQuads.length, 40);
  for (let x = 57.5; x <= 59.5; x += 0.1) {
    assert.ok(firstOverhead(section, x) >= clearance.height - 1e-5);
  }
  assert.ok(clearance.height > 1.7 && clearance.height < 6);
});

test('mesh audit flags crossing triangles, coplanar overlaps, bad indices, winding and degenerate faces', () => {
  const positions = [
    0, 0, 0, 3, 0, 0, 0, 0, 3,
    1, -1, 1, 1, 1, 1, 3, 0, 2,
    0.2, 0, 0.2, 0.2, 0, 0.4, 0.4, 0, 0.2,
  ];
  const result = auditMesh({ positions, indices: [0, 1, 2, 3, 4, 5, 6, 7, 8, 1, 1, 2, 0, 1, 90] });
  assert.equal(result.selfIntersections, 2);
  assert.equal(result.invalidIndices, 1);
  assert.equal(result.degenerate, 1);
  assert.equal(auditMesh({ positions, indices: [0, 1, 2, 0, 1, 4] }).inconsistentWindingEdges, 1);
});
