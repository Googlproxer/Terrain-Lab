import { round } from '../model.ts';
import { clamp, heightAt, paintHeight, type GroundPoint, type HeightBrush } from '../../shared/heightfield.ts';
export { clamp, distance, pointsBetween } from '../../shared/heightfield.ts';
export type { GroundPoint, HeightBrush, HeightTool } from '../../shared/heightfield.ts';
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

export const cliffDefaults: CliffSettings = { height: 12, angle: 84, side: 'right', crest: 'rounded' };
export const projectSizes = [128, 192, 256];
const minHeight = -120, maxHeight = 180;

export function newProject(size = 128, heights?: readonly number[]): TerrainProject {
  const width = size / 2 + 1;
  return { format: 'terrain-lab-project', version: 1, size, spacing: 2,
    heights: heights ? Array.from(heights) : Array<number>(width * width).fill(0), cliffs: [] };
}

function heightfield(project: TerrainProject) {
  const quads = project.size / project.spacing;
  return { columns: quads, rows: quads, spacing: project.spacing, heights: project.heights };
}

export function heightAtProject(project: TerrainProject, x: number, z: number) {
  return heightAt(heightfield(project), x, z);
}

export function paintDab(project: TerrainProject, point: GroundPoint, brush: HeightBrush): boolean {
  return paintHeight(heightfield(project), point, brush, height => round(clamp(height, minHeight, maxHeight), 4));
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
