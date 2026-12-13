import type { MeshData, Point } from './model.ts';

const epsilon = 1e-7;
const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Point, b: Point): Point =>
  [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: Point) => Math.hypot(...a);
const axes = [0, 1, 2] as const;
const edgeCorners = [[0, 1], [1, 2], [2, 0]] as const;

interface Triangle {
  ids: [number, number, number];
  p: [Point, Point, Point];
  normal: Point;
  min: Point;
  max: Point;
}

function contains(t: Triangle, p: Point): boolean {
  return edgeCorners.every(([a, b]) =>
    dot(cross(sub(t.p[b], t.p[a]), sub(p, t.p[a])), t.normal) >= -epsilon,
  );
}

function segmentHitsTriangle(a: Point, b: Point, t: Triangle, shared: readonly Point[]): boolean {
  const from = dot(t.normal, sub(a, t.p[0])), to = dot(t.normal, sub(b, t.p[0]));
  if (Math.abs(from - to) <= epsilon) return false;
  const step = from / (from - to);
  if (step < -epsilon || step > 1 + epsilon) return false;
  const point = axes.map(i => a[i] + step * (b[i] - a[i])) as unknown as Point;
  return contains(t, point) && !shared.some(vertex => length(sub(vertex, point)) < 1e-5);
}

function coplanarOverlap(a: Triangle, b: Triangle): boolean {
  // Convex polygon clipping measures shared area and gives touching edges zero area.
  const axis = axes.reduce((i, j) => Math.abs(a.normal[j]) > Math.abs(a.normal[i]) ? j : i);
  const [u, v] = axes.filter(i => i !== axis);
  const side = (p: Point, q: Point, r: Point) =>
    (q[u] - p[u]) * (r[v] - p[v]) - (q[v] - p[v]) * (r[u] - p[u]);
  const winding = Math.sign(side(...b.p));
  let polygon = [...a.p];
  for (const [i, j] of edgeCorners) {
    const input = polygon;
    polygon = [];
    for (let k = 0; k < input.length; k++) {
      const p = input[k], q = input[(k + 1) % input.length];
      const ps = winding * side(b.p[i], b.p[j], p), qs = winding * side(b.p[i], b.p[j], q);
      if (ps >= 0) polygon.push(p);
      if ((ps >= 0) !== (qs >= 0)) {
        const fraction = ps / (ps - qs);
        polygon.push([p[0] + fraction * (q[0] - p[0]), p[1] + fraction * (q[1] - p[1]),
          p[2] + fraction * (q[2] - p[2])]);
      }
    }
  }
  let twiceArea = 0;
  for (let i = 1; i + 1 < polygon.length; i++) twiceArea += side(polygon[0], polygon[i], polygon[i + 1]);
  return Math.abs(twiceArea) > epsilon;
}

function intersects(a: Triangle, b: Triangle): boolean {
  const shared = a.p.filter((_, i) => b.ids.includes(a.ids[i]));
  if (b.p.every(p => Math.abs(dot(a.normal, sub(p, a.p[0]))) <= epsilon)) return coplanarOverlap(a, b);
  if (shared.length >= 2) return false;
  return edgeCorners.some(([i, j]) =>
    segmentHitsTriangle(a.p[i], a.p[j], b, shared) || segmentHitsTriangle(b.p[i], b.p[j], a, shared),
  );
}

export function auditMesh(mesh: MeshData) {
  const { positions, indices } = mesh;
  const vertexIds: number[] = [], vertices: Point[] = [], weld = new Map<string, number>();
  let invalidVertices = Number(positions.length % 3 !== 0);
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const p: Point = [positions[i], positions[i + 1], positions[i + 2]];
    if (!p.every(Number.isFinite)) {
      invalidVertices++;
      vertexIds.push(-1);
      continue;
    }
    const key = p.map(value => Math.round(value * 100_000)).join(',');
    const known = weld.get(key);
    const id = known ?? vertices.length;
    if (known === undefined) {
      weld.set(key, id);
      vertices.push(p);
    }
    vertexIds.push(id);
  }

  const triangles: Triangle[] = [];
  const edges = new Map<string, { uses: number; direction: number }>();
  let invalidIndices = Number(indices.length % 3 !== 0), degenerate = 0;
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const ids: Triangle['ids'] = [vertexIds[indices[i]], vertexIds[indices[i + 1]], vertexIds[indices[i + 2]]];
    if (ids.some(id => id === undefined || id < 0)) {
      invalidIndices++;
      continue;
    }
    const p: Triangle['p'] = [vertices[ids[0]], vertices[ids[1]], vertices[ids[2]]];
    const n = cross(sub(p[1], p[0]), sub(p[2], p[0])), area2 = length(n);
    if (area2 <= epsilon) {
      degenerate++;
      continue;
    }
    const normal: Point = [n[0] / area2, n[1] / area2, n[2] / area2];
    const bounds = (choose: typeof Math.min): Point => [
      choose(p[0][0], p[1][0], p[2][0]), choose(p[0][1], p[1][1], p[2][1]),
      choose(p[0][2], p[1][2], p[2][2]),
    ];
    triangles.push({ ids, p, normal, min: bounds(Math.min), max: bounds(Math.max) });
    for (const [a, b] of edgeCorners) {
      const from = ids[a], to = ids[b];
      const key = from < to ? `${from},${to}` : `${to},${from}`;
      const edge = edges.get(key) ?? { uses: 0, direction: 0 };
      edge.uses++;
      edge.direction += from < to ? 1 : -1;
      edges.set(key, edge);
    }
  }

  // Sweep along X, then reject disjoint Y and Z bounds before triangle tests.
  triangles.sort((a, b) => a.min[0] - b.min[0]);
  let selfIntersections = 0;
  for (let i = 0; i < triangles.length; i++) {
    const a = triangles[i];
    for (let j = i + 1; j < triangles.length && triangles[j].min[0] <= a.max[0] + epsilon; j++) {
      const b = triangles[j];
      if (a.min[1] > b.max[1] + epsilon || b.min[1] > a.max[1] + epsilon ||
        a.min[2] > b.max[2] + epsilon || b.min[2] > a.max[2] + epsilon) continue;
      if (intersects(a, b)) selfIntersections++;
    }
  }

  const topology = [...edges.values()];
  return {
    triangles: Math.floor(indices.length / 3), invalidVertices, invalidIndices, degenerate, selfIntersections,
    boundaryEdges: topology.filter(edge => edge.uses === 1).length,
    nonManifoldEdges: topology.filter(edge => edge.uses > 2).length,
    inconsistentWindingEdges: topology.filter(edge => edge.uses === 2 && edge.direction !== 0).length,
  };
}
