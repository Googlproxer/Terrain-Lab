import { type Terrain, round, smoothstep } from './model.ts';
import { replaceTerrainStrip } from './terrain-replacement.ts';

const size = 192;
const spacing = 2;
const waterLevel = 5.8;
const cut = { minX: 132, maxX: 154, minZ: 70, maxZ: 142 };
const mountains = [
  // West ridge. Its southern shoulder leaves the mouth of the valley open.
  [20, 64, 40, 45, 48], [27, 98, 48, 54, 69], [37, 130, 49, 49, 49],
  // North ridgeline, with staggered summits and a saddle between the two highest peaks.
  [51, 157, 59, 40, 67], [91, 174, 56, 45, 81], [118, 160, 46, 39, 58], [145, 164, 47, 47, 69],
  // East mountain rises behind the cliff and its upper drainage notch.
  [168, 122, 50, 57, 73], [166, 89, 49, 53, 63], [168, 52, 37, 39, 42],
] as const;

function mountainRelief(x: number, z: number): number {
  let ridge = 0;
  for (const [cx, cz, rx, rz, height] of mountains) {
    const dx = (x - cx) / rx, dz = (z - cz) / rz;
    const bearing = Math.atan2(dz, dx);
    const flank = 1 + 0.13 * Math.sin(bearing * 3 + cx) + 0.10 * Math.cos(bearing * 5 - cz);
    const radius = Math.hypot(dx, dz) / flank;
    const face = Math.max(0, 1 - radius) ** 1.06;
    ridge = Math.max(ridge, height * face);
  }
  const ribs = Math.sin(x / 4.9 + Math.sin(z / 5.7)) * Math.cos(z / 7.3) + 0.40 * Math.sin((x - z) / 2.8);
  return ridge + smoothstep(2, 26, ridge) * 2.6 * ribs;
}

function cliffRelief(z: number): number {
  return smoothstep(cut.minZ, 88, z) * (1 - smoothstep(115, cut.maxZ, z));
}

function notch(z: number): number {
  return 1 - smoothstep(2.4, 6.6, Math.abs(z - 103));
}

const rockJoints = [84, 94, 112, 125, 136];

export function valleyJointAt(z: number): number {
  const distance = Math.min(...rockJoints.map(joint => Math.abs(z - joint)));
  return 1 - smoothstep(0.15, 2.45, distance);
}

function crestHeight(z: number): number {
  return 41.6 - 3.4 * (1 - smoothstep(83, 91, z)) + 3.8 * smoothstep(112, 121, z) - 2.8 * notch(z);
}

function lowerTerraces(distance: number, mountain: number) {
  const first = smoothstep(1.16, 1.25, distance);
  const second = smoothstep(1.44, 1.53, distance);
  const third = smoothstep(1.66, 1.77, distance);
  const cap = (6.4 * first + 7.7 * second + 6.5 * third) * smoothstep(4, 24, mountain);
  const upper = smoothstep(1.53, 1.83, distance);
  return cap + (mountain - cap) * upper;
}

export function makeMountainValley(): Terrain {
  const terrain: Terrain = {
    biome: 'mountain-valley', size, spacing, waterLevel, heights: [],
    masks: { grove: [], meadow: [], route: [], water: [] },
  };
  for (let z = 0; z <= size; z += spacing) {
    for (let x = 0; x <= size; x += spacing) {
      const lake = Math.hypot((x - 93 + 3.1 * Math.sin((z - 75) / 11)) / (38 + 3 * Math.cos(z / 13)),
        (z - 92 + 2.8 * Math.sin(x / 11)) / 46);
      const floor = 8.8 + 1.25 * Math.sin(x / 15 + z / 19) + 0.85 * Math.cos(z / 10 - x / 23);
      const bank = waterLevel - 11 + 11 * lake ** 2;
      const mountain = mountainRelief(x, z);
      const contour = lake + 0.055 * Math.sin(x / 17 - z / 12) + 0.027 * Math.cos((x + z) / 7);
      const shelves = lowerTerraces(contour, mountain);
      const basinBlend = smoothstep(0.98, 1.20, lake);
      const natural = bank * (1 - basinBlend) + (floor + shelves) * basinBlend;
      const apron = Math.max(bank, waterLevel + 0.92 + 0.28 * Math.sin(z / 9));
      const crest = crestHeight(z);
      const crossSlope = smoothstep(cut.minX, cut.maxX, x);
      const cliffShape = apron + (crest - apron) * crossSlope;
      const shoulder = smoothstep(125, cut.minX, x) * (1 - smoothstep(cut.maxX, 176, x));
      const height = round(natural + (cliffShape - natural) * cliffRelief(z) * shoulder);

      const shore = smoothstep(0.97, 1.07, lake) * (1 - smoothstep(1.51, 2, lake));
      const field = 0.75 + 0.20 * Math.sin(x / 8.2 + z / 13) * Math.cos(z / 10.4 - x / 34) +
        0.10 * Math.cos((x + z) / 5.7);
      const clearing = Math.hypot((x - 91) / 29, (z - 26) / 30);
      const meadow = (1 - smoothstep(0.35, 1.12, clearing)) * (1 - smoothstep(12, 22, height));
      const shelfForest = 0.13 * smoothstep(12, 17, height) * (1 - smoothstep(26, 39, height));
      const forest = (0.25 + 0.65 * shore + shelfForest) * field *
        (1 - smoothstep(17, 52, height)) * (1 - meadow * 0.61);
      terrain.heights.push(height);
      terrain.masks.grove.push(round(forest));
      terrain.masks.meadow.push(round(meadow));
      terrain.masks.route.push(0);
      terrain.masks.water.push(Number(height <= waterLevel));
    }
  }
  return replaceTerrainStrip(terrain, cut, (z, base) => {
    const low = base[0], high = base[base.length - 1];
    const recess = 0.78 * notch(z);
    const ribs = 0.35 * Math.sin(z / 3.1) + 0.37 * Math.sin(z / 7.6);
    const joint = 1.15 * valleyJointAt(z);
    const face = 138.8 + recess + ribs;
    const x = [cut.minX, 134.1, 136.5 + ribs * 0.4, face - 0.8 + joint * 0.22, face - 0.52 + joint * 0.72,
      face - 0.36 + joint, face - 0.08 + joint * 0.94, face + 0.32 + joint * 0.79,
      face + 1.42 + joint * 0.38, 143.8 + ribs, 148.1, cut.maxX];
    const proportions = [0, 0.008, 0.032, 0.104, 0.27, 0.48, 0.72, 0.89, 0.969, 0.997, 1, 1];
    const y = proportions.map(fraction => low + (high - low) * fraction);
    return { x, y, relief: cliffRelief(z) };
  });
}
