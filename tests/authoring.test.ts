import assert from 'node:assert/strict';
import { test } from 'node:test';
import { auditMesh } from '../src/mesh-audit.ts';
import { bakePaintedTerrain } from '../src/authoring/cliff-mesh.ts';
import { generateTerrainProject, type TerrainPreset } from '../src/authoring/generate.ts';
import { cliffDefaults, heightAtProject, newProject, paintDab, parseProject, pointsBetween,
  type CliffStroke, type GroundPoint } from '../src/authoring/project.ts';
import { verticalHits } from '../tools/inspect-replacement.ts';

const stroke = (id: number, points: GroundPoint[], settings: Partial<CliffStroke> = {}): CliffStroke =>
  ({ ...cliffDefaults, id, points, ...settings });

test('height brushes support raise, lower, flatten and symmetric smoothing', () => {
  const project = newProject();
  const position: GroundPoint = [64, 64], brush = { radius: 5, strength: 3, target: 8 };
  paintDab(project, position, { ...brush, tool: 'raise' });
  assert.equal(heightAtProject(project, ...position), 3);
  assert.equal(heightAtProject(project, 72, 64), 0);
  paintDab(project, position, { ...brush, tool: 'lower' });
  assert.equal(heightAtProject(project, ...position), 0);
  paintDab(project, position, { ...brush, tool: 'flatten' });
  assert.equal(heightAtProject(project, ...position), 8);
  paintDab(project, position, { ...brush, tool: 'smooth' });
  assert.ok(heightAtProject(project, ...position) < 8);
  assert.equal(heightAtProject(project, 62, 64), heightAtProject(project, 66, 64));
  assert.deepEqual(pointsBetween([0, 0], [10, 0], 3), [[3, 0], [6, 0], [9, 0]]);
});

test('cliff parameters and drop side change the baked geometry without overwriting the heightmap', () => {
  const project = newProject();
  project.cliffs = [stroke(1, [[24, 50], [104, 50]], { angle: 88 })];
  const right = bakePaintedTerrain(project);
  assert.equal(verticalHits(right, 64, 52)[0], 0);
  assert.ok(verticalHits(right, 64, 48)[0] < -10);
  assert.equal(verticalHits(right, 14, 48)[0], 0);
  assert.ok(project.heights.every(height => height === 0));
  project.cliffs[0].angle = 55;
  const shallow = bakePaintedTerrain(project);
  assert.ok(verticalHits(shallow, 64, 48)[0] > -6);
  project.cliffs[0].crest = 'stepped';
  const stepped = bakePaintedTerrain(project);
  assert.notDeepEqual(stepped.positions, shallow.positions);
  assert.equal(auditMesh(stepped).boundaryEdges, 256);
  project.cliffs[0].angle = 88;
  project.cliffs[0].side = 'left';
  const left = bakePaintedTerrain(project);
  assert.ok(verticalHits(left, 64, 52)[0] < -10);
  assert.equal(verticalHits(left, 64, 48)[0], 0);
});

test('a 14 m cliff fits the upper and lower surfaces of a 14 m painted plateau', () => {
  const project = newProject();
  const width = project.size / project.spacing + 1;
  project.heights = project.heights.map((_, i) => {
    const z = Math.floor(i / width) * project.spacing;
    return 14 * Math.max(0, Math.min(1, (z - 38) / 16));
  });
  const before = project.heights.slice();
  for (const edge of [38, 46, 54]) {
    project.cliffs = [stroke(1, [[30, edge], [98, edge]], { height: 14 })];
    const baked = bakePaintedTerrain(project);
    assert.equal(verticalHits(baked, 64, edge)[0], 14);
    assert.ok(verticalHits(baked, 64, edge - 2)[0] < 0.24);
    assert.equal(verticalHits(baked, 64, edge + 6)[0], 14);
    assert.equal(verticalHits(baked, 64, 14)[0], 0);
    assert.ok(baked.positions.every((value, i) => i % 3 !== 1 || value >= -1e-8));
    assert.equal(auditMesh(baked).boundaryEdges, 256);
  }
  project.cliffs = [stroke(1, [[98, 50], [30, 50]], { height: 9, side: 'left' })];
  const shorterFace = bakePaintedTerrain(project);
  assert.equal(verticalHits(shorterFace, 64, 50)[0], 14);
  assert.ok(Math.abs(verticalHits(shorterFace, 64, 49.054)[0] - 5) < 0.05);
  assert.deepEqual(project.heights, before);
});

test('terrain generation produces seeded, editable start surfaces at requested relief', () => {
  const projects = [];
  for (const preset of ['hills', 'basin', 'terraces'] as TerrainPreset[]) {
    const options = { preset, seed: 137, size: 192, relief: 36 };
    const first = generateTerrainProject(options);
    assert.deepEqual(first, generateTerrainProject(options));
    assert.notDeepEqual(first.heights, generateTerrainProject({ ...options, seed: 42 }).heights);
    assert.equal(first.heights.length, 97 ** 2);
    assert.equal(Math.max(...first.heights) - Math.min(...first.heights), 36);
    assert.equal(first.cliffs.length, 0);
    assert.deepEqual(parseProject(JSON.stringify(first)), first);
    projects.push(first.heights);
    assert.ok(paintDab(first, [96, 96], { tool: 'raise', radius: 10, strength: 3, target: 0 }));
  }
  assert.notDeepEqual(projects[0], projects[1]);
  assert.notDeepEqual(projects[1], projects[2]);
});

test('curving and separate cliff strokes stitch to the edited heightfield', () => {
  const project = newProject();
  paintDab(project, [26, 54], { tool: 'raise', radius: 10, strength: 4, target: 0 });
  project.cliffs = [
    stroke(1, [[14, 20], [30, 45], [26, 68], [37, 90]], { side: 'left' }),
    stroke(2, [[84, 20], [94, 54], [89, 91]], { side: 'right', height: 9, crest: 'sharp' }),
  ];
  const mesh = bakePaintedTerrain(project), audit = auditMesh(mesh);
  const edges = new Map<string, number>();
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const [a, b, c] = mesh.indices.slice(i, i + 3);
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const key = `${Math.min(u, v)},${Math.max(u, v)}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  const boundary = [...edges].filter(([, uses]) => uses === 1);
  assert.equal(audit.boundaryEdges, boundary.length);
  for (const [key] of boundary) {
    const [a, b] = key.split(',').map(Number);
    const [x, , z] = mesh.positions.slice(a * 3, a * 3 + 3);
    const [otherX, , otherZ] = mesh.positions.slice(b * 3, b * 3 + 3);
    assert.ok((x === otherX && (x === 0 || x === project.size)) ||
      (z === otherZ && (z === 0 || z === project.size)), 'open edges belong to the perimeter');
  }
  for (const errors of [audit.invalidIndices, audit.invalidVertices, audit.selfIntersections, audit.degenerate,
    audit.inconsistentWindingEdges, audit.nonManifoldEdges]) assert.equal(errors, 0);
  assert.ok(mesh.rock.some(amount => amount > 0.5));
  const restored = parseProject(JSON.stringify(project));
  assert.deepEqual(restored, project);
  assert.deepEqual(bakePaintedTerrain(restored), mesh);
});

test('invalid files, self-crossing and overlapping cliff strokes are rejected', () => {
  assert.throws(() => parseProject('{"version":1,"size":128,"heights":[]}'), /supported Terrain Lab project/);
  const project = newProject();
  project.cliffs = [stroke(1, [[24, 24], [70, 70], [24, 70], [70, 24]])];
  assert.throws(() => bakePaintedTerrain(project), /crosses itself/);
  project.cliffs = [stroke(1, [[24, 44], [104, 44]]), stroke(2, [[25, 43], [104, 43]])];
  assert.throws(() => bakePaintedTerrain(project), /shoulders overlap/);
});
