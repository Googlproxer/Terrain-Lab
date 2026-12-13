import { type LandscapeFixture, type MeshData, type Terrain, round, smoothstep } from './model.ts';
import { addEscarpment } from './terrain-replacement.ts';
import { makeMountainValley } from './mountain-valley.ts';

export const chunkSize = 64;
const size = 128;
const spacing = 2;
const waterLevel = 0.7;

function oval(x: number, z: number, cx: number, cz: number, rx: number, rz: number): number {
  return Math.hypot((x - cx) / rx, (z - cz) / rz);
}

export function groveAt(x: number, z: number): number {
  const bend = 2.5 * Math.sin(z / 8);
  return 1 - smoothstep(0.44, 1.18, Math.min(
    oval(x + bend, z, 27, 78, 19, 27),
    oval(x - bend, z, 79, 61, 17, 21),
  ));
}

export function meadowAt(x: number, z: number): number {
  return 1 - smoothstep(0.55, 1.15, oval(x, z, 68, 97, 21, 24));
}

export function routeDistance(x: number, z: number): number {
  return Math.abs(x - routeX(z));
}

export function routeX(z: number): number {
  return 45 + 0.15 * z + 4 * Math.sin(z / 16);
}

export function makeTerrain(fixture: LandscapeFixture = 'rolling'): Terrain {
  if (fixture === 'valley') return makeMountainValley();
  const terrain: Terrain = {
    size, spacing, waterLevel, heights: [], masks: { grove: [], meadow: [], route: [], water: [] },
  };
  for (let z = 0; z <= size; z += spacing) {
    for (let x = 0; x <= size; x += spacing) {
      const lake = oval(x + 2 * Math.sin(z / 6), z, 99, 32, 27, 20);
      const plateau = oval(x, z, 108, 99, 20, 24);
      const rolling = 2.8 + 1.5 * Math.sin((x + z) / 17) + 0.9 * Math.cos(z / 10) +
        0.5 * Math.sin(x / 5 + z / 9);
      const upland = Math.max(rolling, 4.2 + 6 * (1 - smoothstep(0.48, 1.4, plateau)));
      const bank = -2.8 + (lake / 0.92) ** 2 * 3.5;
      const blend = smoothstep(0.91, 1.3, lake);
      const hill = upland + (rolling - upland) * (1 - smoothstep(4, 16, routeDistance(x, z))) * 0.74;
      const height = round(bank * (1 - blend) + hill * blend);
      terrain.heights.push(height);
      terrain.masks.grove.push(round(groveAt(x, z)));
      terrain.masks.meadow.push(round(meadowAt(x, z)));
      terrain.masks.route.push(round(1 - smoothstep(2.3, 3.7, routeDistance(x, z))));
      terrain.masks.water.push(height <= waterLevel ? 1 : 0);
    }
  }
  return fixture === 'cliff' ? addEscarpment(terrain) : terrain;
}

export function forestPotentialAt(terrain: Terrain, x: number, z: number): number {
  return terrain.biome ? interpolate(terrain, terrain.masks.grove, x, z) : groveAt(x, z);
}

export function meadowPotentialAt(terrain: Terrain, x: number, z: number): number {
  return terrain.biome ? interpolate(terrain, terrain.masks.meadow, x, z) : meadowAt(x, z);
}

export function interpolate(terrain: Terrain, field: readonly number[], x: number, z: number): number {
  const quads = terrain.size / terrain.spacing;
  const u = Math.max(0, Math.min(quads, x / terrain.spacing));
  const v = Math.max(0, Math.min(quads, z / terrain.spacing));
  const i = Math.min(quads - 1, Math.floor(u));
  const j = Math.min(quads - 1, Math.floor(v));
  const stride = quads + 1;
  const offset = j * stride + i;
  const a = field[offset], b = field[offset + 1], c = field[offset + stride], d = field[offset + stride + 1];
  const dx = u - i, dz = v - j;
  return dx >= dz ? a + (b - a) * dx + (d - b) * dz : a + (c - a) * dz + (d - c) * dx;
}

export function heightAt(terrain: Terrain, x: number, z: number): number {
  return interpolate(terrain, terrain.heights, x, z);
}

export function slopeAt(terrain: Terrain, x: number, z: number): number {
  const dx = (heightAt(terrain, x + 1, z) - heightAt(terrain, x - 1, z)) / 2;
  const dz = (heightAt(terrain, x, z + 1) - heightAt(terrain, x, z - 1)) / 2;
  return Math.atan(Math.hypot(dx, dz)) * 180 / Math.PI;
}

export function terrainMesh(
  terrain: Terrain, x0 = 0, z0 = 0, x1 = terrain.size, z1 = terrain.size,
): MeshData {
  const positions: number[] = [], indices: number[] = [];
  const width = (x1 - x0) / terrain.spacing + 1;
  const cut = terrain.replacement?.cut;
  for (let z = z0; z <= z1; z += terrain.spacing) {
    for (let x = x0; x <= x1; x += terrain.spacing) {
      const i = positions.length / 3;
      positions.push(x, heightAt(terrain, x, z), z);
      const removed = cut && x >= cut.minX && x < cut.maxX && z >= cut.minZ && z < cut.maxZ;
      if (x < x1 && z < z1 && !removed) indices.push(i, i + width + 1, i + 1, i, i + width, i + width + 1);
    }
  }
  return { positions, indices };
}
