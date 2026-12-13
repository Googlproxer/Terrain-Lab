import { type MeshData, round, smoothstep } from '../model.ts';
import { clamp, distance, heightAtProject, type CliffStroke, type GroundPoint, type TerrainProject } from './project.ts';

export interface PaintedTerrain extends MeshData {
  rock: number[];
}

interface Sample {
  x: number;
  y: number;
  z: number;
  distance: number;
  influence: number;
  crest: number;
  floor: number;
}

interface Knot {
  distance: number;
  drop: number;
  stone: number;
  fitting?: { weight: number; drop: number };
}

interface CliffField {
  stroke: CliffStroke;
  samples: (Sample | undefined)[];
  profile: Knot[];
  followsGround: boolean;
}

function profileFor(cliff: CliffStroke): Knot[] {
  const run = cliff.height / Math.tan(cliff.angle * Math.PI / 180);
  const apron = 7 + cliff.height * 1.15;
  const profile: Knot[] = [
    { distance: -run - apron, drop: 0, stone: 0 },
    { distance: -run - apron * 0.76, drop: 0.18, stone: 0 },
    { distance: -run - apron * 0.32, drop: 0.84, stone: 0 },
    { distance: -run - 3.2, drop: 0.98, stone: 0.05 },
    { distance: -run, drop: 1, stone: 0.48 },
  ];
  if (cliff.crest === 'stepped') {
    profile.push({ distance: -run * 0.66, drop: 0.58, stone: 0.90 },
      { distance: -run * 0.41, drop: 0.58, stone: 0.33 }, { distance: -run * 0.09, drop: 0.07, stone: 0.88 });
  } else if (cliff.crest === 'rounded') {
    profile.push({ distance: -run * 0.80, drop: 0.91, stone: 0.95 },
      { distance: -run * 0.19, drop: 0.11, stone: 0.91 });
  } else {
    profile.push({ distance: -run * 0.63, drop: 0.63, stone: 1 }, { distance: -run * 0.17, drop: 0.17, stone: 1 });
  }
  profile.push({ distance: 0, drop: 0, stone: 0.08 }, { distance: 0.85, drop: 0, stone: 0 });
  return profile;
}

function crosses(a: GroundPoint, b: GroundPoint, c: GroundPoint, d: GroundPoint): boolean {
  const turn = (p: GroundPoint, q: GroundPoint, r: GroundPoint) =>
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  if (Math.max(Math.min(a[0], b[0]), Math.min(c[0], d[0])) > Math.min(Math.max(a[0], b[0]), Math.max(c[0], d[0])) ||
    Math.max(Math.min(a[1], b[1]), Math.min(c[1], d[1])) > Math.min(Math.max(a[1], b[1]), Math.max(c[1], d[1]))) {
    return false;
  }
  return turn(a, b, c) * turn(a, b, d) <= 0 && turn(c, d, a) * turn(c, d, b) <= 0;
}

function fieldFor(project: TerrainProject, stroke: CliffStroke): CliffField {
  const { size, spacing, heights } = project;
  const width = size / spacing + 1;
  let length = 0;
  const { points } = stroke;
  const segments = points.slice(1).map((b, i) => {
    const a = points[i], span = distance(a, b);
    if (span < 0.04) throw new Error('Keep cliff control points separated.');
    const segment = { a, b, x: (b[0] - a[0]) / span, z: (b[1] - a[1]) / span, span, start: length };
    length += span;
    return segment;
  });
  if (length < 6) throw new Error('Paint a cliff line at least 6 m long.');
  for (let i = 0; i < segments.length; i++) {
    for (let j = i + 2; j < segments.length; j++) {
      const a = segments[i], b = segments[j];
      if (crosses(a.a, a.b, b.a, b.b)) throw new Error('The cliff line crosses itself. Move a point or repaint that section.');
    }
  }
  const profile = profileFor(stroke);
  const reach = -profile[0].distance + 2 * spacing;
  const faceRun = -profile[4].distance;
  const lowerReach = -profile[0].distance;
  const upperReach = clamp(stroke.height * 1.15 + 4, 8, 24);
  const fromX = Math.max(0, Math.floor((Math.min(...points.map(point => point[0])) - reach) / spacing));
  const toX = Math.min(width - 1, Math.ceil((Math.max(...points.map(point => point[0])) + reach) / spacing));
  const fromZ = Math.max(0, Math.floor((Math.min(...points.map(point => point[1])) - reach) / spacing));
  const toZ = Math.min(width - 1, Math.ceil((Math.max(...points.map(point => point[1])) + reach) / spacing));
  const samples: (Sample | undefined)[] = [];
  const capLength = Math.min(length * 0.34, Math.max(4, stroke.height * 0.55));
  let followsGround = false;
  const anchors = new Map<number, { crest: number; floor: number }>();
  for (let j = fromZ; j <= toZ; j++) {
    for (let i = fromX; i <= toX; i++) {
      const x = i * spacing, z = j * spacing;
      let closest = Infinity, signed = 0, station = 0, nearest = segments[0];
      for (const segment of segments) {
        const dx = x - segment.a[0], dz = z - segment.a[1];
        const t = clamp(dx * segment.x + dz * segment.z, 0, segment.span);
        const d2 = (dx - t * segment.x) ** 2 + (dz - t * segment.z) ** 2;
        if (d2 >= closest) continue;
        closest = d2;
        signed = Math.sqrt(d2) * (segment.x * dz - segment.z * dx >= 0 ? 1 : -1);
        station = t;
        nearest = segment;
      }
      const sign = stroke.side === 'right' ? 1 : -1;
      signed *= sign;
      const along = nearest.start + station;
      const influence = smoothstep(0, capLength, Math.min(along, length - along));
      const anchorKey = Math.round(along * 2);
      let anchor = anchors.get(anchorKey);
      if (!anchor) {
        // Sample both sides of the stroke at a fixed station so the face spans
        // a single elevation range. Terrain outside the profile stays untouched.
        const t = clamp(anchorKey / 2 - nearest.start, 0, nearest.span);
        const ax = nearest.a[0] + nearest.x * t, az = nearest.a[1] + nearest.z * t;
        const across = (offset: number) =>
          heightAtProject(project, ax - nearest.z * sign * offset, az + nearest.x * sign * offset);
        anchor = {
          crest: Math.max(...[0, 0.27, 0.55, 0.80, 1].map(fraction => across(upperReach * fraction))),
          floor: Math.min(...[0.12, 0.30, 0.55, 0.78, 1].map(fraction =>
            across(-faceRun - (lowerReach - faceRun) * fraction))),
        };
        anchors.set(anchorKey, anchor);
      }
      if (influence > 0.25 && anchor.crest - anchor.floor >= Math.min(1.25, stroke.height * 0.18)) followsGround = true;
      samples[j * width + i] = { x, y: heights[j * width + i], z, distance: signed, influence, ...anchor };
    }
  }
  if (followsGround) {
    for (const knot of profile) {
      if (knot.distance <= -faceRun) knot.fitting = { weight: knot.drop, drop: 1 };
      else knot.fitting = { weight: 1, drop: knot.drop };
    }
    profile.push({ distance: upperReach * 0.78, drop: 0, stone: 0, fitting: { weight: 1, drop: 0 } },
      { distance: upperReach * 0.90, drop: 0, stone: 0, fitting: { weight: 0.62, drop: 0 } },
      { distance: upperReach, drop: 0, stone: 0, fitting: { weight: 0, drop: 0 } });
  }
  for (const sample of samples) {
    if (!sample) continue;
    // Keep nearly coincident contour intersections on the grid corner.
    const close = profile.find(knot => Math.abs(knot.distance - sample.distance) < 0.001);
    if (close) sample.distance = close.distance;
  }
  return { stroke, samples, profile, followsGround };
}

function interpolate(a: Sample, b: Sample, t: number): Sample {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t,
    distance: a.distance + (b.distance - a.distance) * t, influence: a.influence + (b.influence - a.influence) * t,
    crest: a.crest + (b.crest - a.crest) * t, floor: a.floor + (b.floor - a.floor) * t };
}

function clip(input: Sample[], limit: number, above: boolean): Sample[] {
  const output: Sample[] = [];
  for (let i = 0; i < input.length; i++) {
    const a = input[i], b = input[(i + 1) % input.length];
    const keep = (distance: number) => above ? distance >= limit : distance <= limit;
    if (keep(a.distance)) output.push(a);
    if (keep(a.distance) !== keep(b.distance)) {
      const point = interpolate(a, b, (limit - a.distance) / (b.distance - a.distance));
      output.push({ ...point, distance: limit });
    }
  }
  return output;
}

type Triangle = readonly [number, number, number];
const edges = [[0, 1], [1, 2], [2, 0]] as const;
const edgeKey = (a: number, b: number) => a < b ? `${a},${b}` : `${b},${a}`;

export function bakePaintedTerrain(project: TerrainProject): PaintedTerrain {
  const { size, spacing, heights, cliffs } = project;
  const width = size / spacing + 1;
  const fields = cliffs.map(stroke => fieldFor(project, stroke));
  const triangles: Triangle[] = [];
  for (let z = 0; z < width - 1; z++) {
    for (let x = 0; x < width - 1; x++) {
      const a = z * width + x;
      triangles.push([a, a + width + 1, a + 1], [a, a + width, a + width + 1]);
    }
  }
  if (!fields.length) {
    return {
      positions: heights.flatMap((height, i) => [i % width * spacing, height, Math.floor(i / width) * spacing]),
      indices: triangles.flat(), rock: heights.map(() => 0),
    };
  }
  const active = new Map<number, { field: CliffField; corners: Sample[] }>();
  const seams = new Map<string, { field: CliffField; cuts: number[] }>();
  const overlap = () => new Error('Cliff shoulders overlap. Move a stroke farther away or reduce its height.');
  for (const [index, triangle] of triangles.entries()) {
    for (const field of fields) {
      const corners = triangle.map(id => field.samples[id]).filter((sample): sample is Sample => !!sample);
      if (corners.length !== 3 || !corners.some(sample => sample.influence > 0)) continue;
      const min = Math.min(...corners.map(point => point.distance)), max = Math.max(...corners.map(point => point.distance));
      if (min >= field.profile.at(-1)!.distance || max <= field.profile[0].distance) continue;
      if (active.has(index)) throw overlap();
      active.set(index, { field, corners });
      for (const [u, v] of edges) {
        const key = edgeKey(triangle[u], triangle[v]), previous = seams.get(key);
        if (previous && previous.field !== field) throw overlap();
        const [a, b] = triangle[u] < triangle[v] ? [corners[u], corners[v]] : [corners[v], corners[u]];
        const cuts = field.profile.map(knot => (knot.distance - a.distance) / (b.distance - a.distance))
          .filter(t => t > 0 && t < 1).sort((first, second) => first - second);
        seams.set(key, { field, cuts });
      }
    }
  }

  const positions: number[] = [], indices: number[] = [], rock: number[] = [];
  const indexByPosition = new Map<string, number>();
  const ground = (i: number): Sample => ({ x: i % width * spacing, y: heights[i], z: Math.floor(i / width) * spacing,
    distance: 0, influence: 0, crest: 0, floor: 0 });
  function vertex(point: Sample, cliff?: CliffField): number {
    const x = round(point.x, 6), z = round(point.z, 6);
    let y = point.y, stone = 0;
    if (cliff) {
      const next = cliff.profile.findIndex(knot => knot.distance >= point.distance);
      if (next > 0) {
        const a = cliff.profile[next - 1], b = cliff.profile[next];
        const t = (point.distance - a.distance) / (b.distance - a.distance);
        let rockInfluence = point.influence;
        if (cliff.followsGround && a.fitting && b.fitting) {
          const drop = clamp(point.crest - point.floor, 0, cliff.stroke.height);
          const level = point.crest - (a.fitting.drop + (b.fitting.drop - a.fitting.drop) * t) * drop;
          const blend = a.fitting.weight + (b.fitting.weight - a.fitting.weight) * t;
          y += (level - y) * blend * point.influence * smoothstep(0, 0.85, drop);
          rockInfluence *= smoothstep(0.15, 2, drop);
        } else {
          y -= (a.drop + (b.drop - a.drop) * t) * point.influence * cliff.stroke.height;
        }
        stone = (a.stone + (b.stone - a.stone) * t) * rockInfluence;
      }
    }
    const key = `${x},${z}`, existing = indexByPosition.get(key);
    if (existing !== undefined) {
      if (Math.abs(positions[existing * 3 + 1] - y) > 0.0002) throw overlap();
      rock[existing] = Math.max(rock[existing], stone);
      return existing;
    }
    const id = positions.length / 3;
    indexByPosition.set(key, id);
    positions.push(point.x, y, point.z);
    rock.push(stone);
    return id;
  }

  function polygon(samples: Sample[], field?: CliffField) {
    let area = 0;
    for (let i = 0; i < samples.length; i++) {
      const a = samples[i], b = samples[(i + 1) % samples.length];
      area += a.z * b.x - a.x * b.z;
    }
    if (area <= 1e-9) return;
    const perimeter = [...new Set(samples.map(point => vertex(point, field)))];
    if (perimeter.length < 3) return;
    // A convex polygon may have extra samples along an edge. A centre fan keeps
    // those samples in the topology of both triangles adjoining that edge.
    if (perimeter.length === 3) {
      indices.push(...perimeter);
      return;
    }
    const scale = 1 / samples.length;
    const center = samples.reduce((a, p) => ({
      x: a.x + p.x * scale, y: a.y + p.y * scale, z: a.z + p.z * scale,
      distance: a.distance + p.distance * scale, influence: a.influence + p.influence * scale,
      crest: a.crest + p.crest * scale, floor: a.floor + p.floor * scale,
    }), { x: 0, y: 0, z: 0, distance: 0, influence: 0, crest: 0, floor: 0 });
    const middle = vertex(center, field);
    perimeter.forEach((id, i) => indices.push(middle, id, perimeter[(i + 1) % perimeter.length]));
  }

  for (const [index, triangle] of triangles.entries()) {
    const cut = active.get(index);
    if (cut) {
      let rest = cut.corners;
      for (const knot of cut.field.profile) {
        if (rest.every(point => point.distance <= knot.distance)) break;
        if (rest.every(point => point.distance >= knot.distance)) continue;
        polygon(clip(rest, knot.distance, false), cut.field);
        rest = clip(rest, knot.distance, true);
      }
      polygon(rest, cut.field);
    } else {
      const samples = edges.flatMap(([u, v]) => {
        const a = triangle[u], b = triangle[v];
        const from = ground(a), to = ground(b), split = seams.get(edgeKey(a, b))?.cuts ?? [];
        const points = a < b ? split : split.map(t => 1 - t).reverse();
        return [from, ...points.map(t => interpolate(from, to, t))];
      });
      polygon(samples);
    }
  }
  return { positions, indices, rock };
}
