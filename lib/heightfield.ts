export type GroundPoint = readonly [x: number, z: number];
export type HeightTool = 'raise' | 'lower' | 'flatten' | 'smooth';

export interface HeightBrush {
  tool: HeightTool;
  radius: number;
  strength: number;
  target: number;
}

export interface Heightfield {
  columns: number;
  rows: number;
  spacing: number;
  heights: number[];
}

export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
export const distance = (a: GroundPoint, b: GroundPoint) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function heightAt({ columns, rows, spacing, heights }: Heightfield, x: number, z: number) {
  const u = clamp(x / spacing, 0, columns), v = clamp(z / spacing, 0, rows);
  const column = Math.min(columns - 1, Math.floor(u)), row = Math.min(rows - 1, Math.floor(v));
  const width = columns + 1, a = row * width + column, dx = u - column, dz = v - row;
  const h00 = heights[a], h11 = heights[a + width + 1];
  if (dx >= dz) {
    const h10 = heights[a + 1];
    return h00 + (h10 - h00) * dx + (h11 - h10) * dz;
  }
  const h01 = heights[a + width];
  return h00 + (h01 - h00) * dz + (h11 - h01) * dx;
}

/** Mutates the working height samples for one dab. */
export function paintHeight(
  { columns, rows, spacing, heights }: Heightfield, [x, z]: GroundPoint, brush: HeightBrush,
  constrain: (height: number) => number,
): boolean {
  const width = columns + 1;
  const source = brush.tool === 'smooth' ? heights.slice() : heights;
  let changed = false;
  for (let row = Math.max(0, Math.ceil((z - brush.radius) / spacing));
    row <= Math.min(rows, Math.floor((z + brush.radius) / spacing)); row++) {
    for (let col = Math.max(0, Math.ceil((x - brush.radius) / spacing));
      col <= Math.min(columns, Math.floor((x + brush.radius) / spacing)); col++) {
      const radial = Math.hypot(col * spacing - x, row * spacing - z) / brush.radius;
      if (radial >= 1) continue;
      const weight = 1 - radial * radial * (3 - 2 * radial);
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
              if (nx < 0 || nx > columns || nz < 0 || nz > rows) continue;
              sum += source[nz * width + nx];
              samples++;
            }
          }
          after += (sum / samples - before) * weight * Math.min(1, brush.strength / 3);
          break;
        }
      }
      heights[id] = constrain(after);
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
