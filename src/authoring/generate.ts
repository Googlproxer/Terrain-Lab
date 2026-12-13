import { round, smoothstep, unitHash } from '../model.ts';
import { newProject, projectSizes, type TerrainProject } from './project.ts';

export const generatorLabels = {
  hills: 'Rolling hills',
  basin: 'Basin and ridges',
  terraces: 'Terraced plateau',
} as const;

export type TerrainPreset = keyof typeof generatorLabels;

interface TerrainGeneration {
  preset: TerrainPreset;
  seed: number;
  size: number;
  relief: number;
}

function noise(seed: number, u: number, v: number, channel: number): number {
  const x = Math.floor(u), z = Math.floor(v);
  const a = unitHash(seed, x, z, channel), b = unitHash(seed, x + 1, z, channel);
  const c = unitHash(seed, x, z + 1, channel), d = unitHash(seed, x + 1, z + 1, channel);
  const sx = smoothstep(0, 1, u - x), sz = smoothstep(0, 1, v - z);
  const south = a + (b - a) * sx, north = c + (d - c) * sx;
  return south + (north - south) * sz;
}

function terrainRelief(preset: TerrainPreset, seed: number, u: number, v: number): number {
  const broad = noise(seed, u * 4.2, v * 4.2, 1);
  const medium = noise(seed, u * 8.4, v * 8.4, 2);
  const fine = noise(seed, u * 17, v * 17, 3);
  if (preset === 'hills') return 0.67 * broad + 0.25 * medium + 0.08 * fine;

  const x = u - 0.5 + 0.12 * (noise(seed, u * 3, v * 3, 4) - 0.5);
  const z = v - 0.5 + 0.12 * (noise(seed, u * 3, v * 3, 5) - 0.5);
  if (preset === 'basin') {
    const rim = Math.hypot(x / 0.35, z / 0.32);
    const slope = smoothstep(0.72, 1.55, rim);
    const entrance = 1 - (1 - smoothstep(0.055, 0.24, Math.abs(x))) * (1 - smoothstep(0.12, 0.38, v)) * 0.9;
    return 0.22 * smoothstep(0.32, 1.15, rim) + entrance * slope * (0.40 + 0.40 * broad + 0.09 * medium) + 0.027 * fine;
  }

  const distance = Math.hypot((x + 0.07) / 0.46, (z - 0.08) / 0.50) + 0.19 * (broad - 0.5);
  const terraces = 0.37 * (1 - smoothstep(0.35, 0.46, distance)) +
    0.28 * (1 - smoothstep(0.59, 0.70, distance)) + 0.22 * (1 - smoothstep(0.84, 0.96, distance));
  return terraces + 0.08 * medium + 0.019 * fine;
}

export function generateTerrainProject({ preset, seed, size, relief }: TerrainGeneration): TerrainProject {
  if (!Object.hasOwn(generatorLabels, preset) || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff ||
    !projectSizes.includes(size) || !Number.isFinite(relief) || relief < 4 || relief > 72) {
    throw new Error('Use a supported size, a whole-number seed and a relief between 4 and 72 m.');
  }
  const quads = size / 2;
  const heights: number[] = [];
  for (let z = 0; z <= quads; z++) {
    for (let x = 0; x <= quads; x++) heights.push(terrainRelief(preset, seed, x / quads, z / quads));
  }
  const low = Math.min(...heights), span = Math.max(...heights) - low;
  const datum = preset === 'basin' ? -relief * 0.16 : 0;
  return newProject(size, heights.map(value => round(datum + (value - low) / span * relief, 4)));
}
