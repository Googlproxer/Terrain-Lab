import { round, smoothstep } from '../model.ts';

export type GroundPoint = readonly [x: number, z: number];
export type HeightTool = 'raise' | 'lower' | 'flatten' | 'smooth';
export type CliffCrest = 'rounded' | 'stepped' | 'sharp';
export type DropSide = 'left' | 'right';

export interface CliffSettings {
  height: number;
  angle: number;
  side: DropSide;
  crest: CliffCrest;
}

export interface CliffStroke extends CliffSettings {
  id: number;
  points: GroundPoint[];
}

export interface TerrainProject {
  format: 'terrain-lab-project';
  version: 1;
  size: number;
  spacing: 2;
  heights: number[];
  cliffs: CliffStroke[];
}

export interface HeightBrush {
  tool: HeightTool;
  radius: number;
  strength: number;
  target: number;
}

export const cliffDefaults: CliffSettings = { height: 12, angle: 84, side: 'right', crest: 'rounded' };
export const projectSizes = [128, 192, 256];
const minHeight = -120, maxHeight = 180;

export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
export const distance = (a: GroundPoint, b: GroundPoint) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function newProject(size = 128, heights?: readonly number[]): TerrainProject {
  const width = size / 2 + 1;
  return { format: 'terrain-lab-project', version: 1, size, spacing: 2,
    heights: heights ? Array.from(heights) : Array<number>(width * width).fill(0), cliffs: [] };
}

export function heightAtProject(project: TerrainProject, x: number, z: number) {
  const quads = project.size / project.spacing, width = quads + 1;
  const u = clamp(x / project.spacing, 0, quads), v = clamp(z / project.spacing, 0, quads);
  const column = Math.min(quads - 1, Math.floor(u)), row = Math.min(quads - 1, Math.floor(v));
  const a = row * width + column;
  const dx = u - column, dz = v - row;
  const h00 = project.heights[a], h11 = project.heights[a + width + 1];
  if (dx >= dz) {
    const h10 = project.heights[a + 1];
    return h00 + (h10 - h00) * dx + (h11 - h10) * dz;
  }
  const h01 = project.heights[a + width];
  return h00 + (h01 - h00) * dz + (h11 - h01) * dx;
}

/** Mutates only the working height copy for the current undoable stroke. */
export function paintDab(project: TerrainProject, [x, z]: GroundPoint, brush: HeightBrush): boolean {
  const { spacing, size, heights } = project;
  const width = size / spacing + 1;
  const source = brush.tool === 'smooth' ? heights.slice() : heights;
  let changed = false;
  for (let row = Math.max(0, Math.ceil((z - brush.radius) / spacing));
    row <= Math.min(width - 1, Math.floor((z + brush.radius) / spacing)); row++) {
    for (let col = Math.max(0, Math.ceil((x - brush.radius) / spacing));
      col <= Math.min(width - 1, Math.floor((x + brush.radius) / spacing)); col++) {
      const radial = Math.hypot(col * spacing - x, row * spacing - z) / brush.radius;
      if (radial >= 1) continue;
      const weight = 1 - smoothstep(0, 1, radial);
      const id = row * width + col, before = source[id];
      let after = before;
      switch (brush.tool) {
        case 'raise': after += brush.strength * weight; break;
        case 'lower': after -= brush.strength * weight; break;
        case 'flatten': after += (brush.target - before) * weight * Math.min(1, brush.strength / 3); break;
        case 'smooth': {
          let sum = 0, samples = 0;
          for (let dz = -1; dz <= 1; dz++) {
            for (let dx = -1; dx <= 1; dx++) {
              const nx = col + dx, nz = row + dz;
              if (nx < 0 || nx >= width || nz < 0 || nz >= width) continue;
              sum += source[nz * width + nx];
              samples++;
            }
          }
          after += (sum / samples - before) * weight * Math.min(1, brush.strength / 3);
          break;
        }
      }
      heights[id] = round(clamp(after, minHeight, maxHeight), 4);
      changed ||= heights[id] !== before;
    }
  }
  return changed;
}

export function pointsBetween(from: GroundPoint, to: GroundPoint, spacing: number): GroundPoint[] {
  const length = distance(from, to);
  if (length < spacing) return [];
  const count = Math.floor(length / spacing);
  return Array.from({ length: count }, (_, i) => {
    const t = (i + 1) * spacing / length;
    return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
  });
}

export function distanceToSegment(point: GroundPoint, a: GroundPoint, b: GroundPoint): number {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const length = dx * dx + dz * dz;
  const t = length ? clamp(((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / length, 0, 1) : 0;
  return Math.hypot(point[0] - a[0] - dx * t, point[1] - a[1] - dz * t);
}

/** Simplify freehand input while keeping its ends and significant bends editable. */
export function simplifyStroke(points: readonly GroundPoint[]): GroundPoint[] {
  if (points.length <= 2) return [...points];
  let farthest = 0, at = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const offset = distanceToSegment(points[i], points[0], points[points.length - 1]);
    if (offset > farthest) {
      farthest = offset;
      at = i;
    }
  }
  if (farthest < 1.25) return [points[0], points[points.length - 1]];
  return [...simplifyStroke(points.slice(0, at + 1)).slice(0, -1), ...simplifyStroke(points.slice(at))];
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

const between = (value: unknown, a: number, b: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= a && value <= b;

export function parseProject(text: string): TerrainProject {
  const raw = object(JSON.parse(text));
  const { size, heights, cliffs } = raw;
  if (raw.format !== 'terrain-lab-project' || raw.version !== 1 || raw.spacing !== 2 ||
    typeof size !== 'number' || !projectSizes.includes(size) || !Array.isArray(heights) ||
    heights.length !== (size / 2 + 1) ** 2 || !heights.every(height => between(height, minHeight, maxHeight)) ||
    !Array.isArray(cliffs) || cliffs.length > 32) throw new Error('This file is not a supported Terrain Lab project.');
  const ids = new Set<number>();
  const strokes = cliffs.map(value => {
    const { id, height, angle, side, crest, points } = object(value);
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1 || ids.has(id) ||
      !between(height, 2, 36) || !between(angle, 45, 88) ||
      (side !== 'left' && side !== 'right') || (crest !== 'rounded' && crest !== 'sharp' && crest !== 'stepped') ||
      !Array.isArray(points) || points.length < 2 || points.length > 160) {
      throw new Error('This project contains an invalid cliff stroke.');
    }
    const controlPoints: GroundPoint[] = points.map(point => {
      if (!Array.isArray(point) || point.length !== 2 || !between(point[0], 0, size) || !between(point[1], 0, size)) {
        throw new Error('A cliff point is outside the project.');
      }
      return [point[0], point[1]];
    });
    ids.add(id);
    return { id, height, angle, side, crest, points: controlPoints } satisfies CliffStroke;
  });
  return { ...newProject(size, heights), cliffs: strokes };
}
