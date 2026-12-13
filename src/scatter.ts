import { type Plant, type PlantKind, type ScatterMetrics, type Terrain, round, smoothstep, unitHash } from './model.ts';
import { forestPotentialAt, heightAt, meadowPotentialAt, routeDistance, slopeAt } from './terrain.ts';
import { withinReplacement } from './terrain-replacement.ts';

export const plantRules = {
  tree: { step: 3.7, min: 2.9, slope: 28, crossing: 3.6, rockBuffer: 1.7, minSize: 0.67, maxSize: 1.2, reveal: [0.52, 0.77] },
  shrub: { step: 2.7, min: 1.45, slope: 32, crossing: 2.8, rockBuffer: 0.6, minSize: 0.72, maxSize: 1.35, reveal: [0.31, 0.58] },
  grass: { step: 1.65, min: 0.85, slope: 37, crossing: 2.1, rockBuffer: 0.25, minSize: 0.65, maxSize: 1.35, reveal: [0.08, 0.34] },
} as const;
export const kinds: PlantKind[] = ['tree', 'shrub', 'grass'];

export function excluded(terrain: Terrain, kind: PlantKind, x: number, z: number): boolean {
  const rule = plantRules[kind];
  const maxSlope = terrain.biome && kind === 'tree' ? 41 : rule.slope;
  return x < 0.5 || z < 0.5 || x > terrain.size - 0.5 || z > terrain.size - 0.5 ||
    heightAt(terrain, x, z) < terrain.waterLevel + 0.22 ||
    slopeAt(terrain, x, z) > maxSlope || (!terrain.biome && routeDistance(x, z) < rule.crossing) ||
    withinReplacement(terrain, x, z, rule.rockBuffer);
}

export function suitability(terrain: Terrain, kind: PlantKind, x: number, z: number): number {
  const grove = forestPotentialAt(terrain, x, z), meadow = meadowPotentialAt(terrain, x, z);
  if (terrain.biome === 'mountain-valley') {
    const height = heightAt(terrain, x, z);
    switch (kind) {
      case 'tree': return (0.045 + 1.02 * grove) * (1 - 0.85 * meadow) * (1 - smoothstep(32, 54, height));
      case 'shrub': return (0.15 + 0.58 * grove) * (1 - 0.38 * meadow) * (1 - smoothstep(23, 62, height));
      case 'grass': return (0.32 + 0.45 * meadow + 0.19 * grove) * (1 - smoothstep(31, 63, height));
    }
  }
  switch (kind) {
    case 'tree': return (0.035 + 0.85 * grove) * (1 - 0.995 * meadow);
    case 'shrub': return (0.11 + 0.75 * grove * (1 - 0.69 * grove)) * (1 - 0.70 * meadow);
    case 'grass': return 0.24 + 0.60 * meadow + 0.12 * (1 - grove);
  }
}

function plantAt(terrain: Terrain, seed: number, kind: PlantKind, x: number, z: number): Plant {
  const qx = round(x), qz = round(z);
  const a = Math.round(qx * 100_000), b = Math.round(qz * 100_000);
  const rule = plantRules[kind];
  return {
    id: `${kind}-${a}-${b}`, kind, root: [qx, round(heightAt(terrain, qx, qz)), qz],
    yaw: round(unitHash(seed, a, b, 8) * 2 * Math.PI),
    size: round(rule.minSize + unitHash(seed, a, b, 9) * (rule.maxSize - rule.minSize)),
    reveal: round(rule.reveal[0] + unitHash(seed, a, b, 10) * (rule.reveal[1] - rule.reveal[0])),
  };
}

export function acceptPoints(
  terrain: Terrain, seed: number, kind: PlantKind, points: readonly (readonly [number, number])[],
): { plants: Plant[]; rejected: number } {
  const step = plantRules[kind].min;
  const accepted = new Map<string, Plant[]>();
  const plants: Plant[] = [];
  let rejected = 0;
  for (const [rawX, rawZ] of points) {
    const x = round(rawX), z = round(rawZ);
    if (!Number.isFinite(x) || !Number.isFinite(z) || excluded(terrain, kind, x, z)) {
      rejected++;
      continue;
    }
    const i = Math.floor(x / step), j = Math.floor(z / step);
    const close = [-1, 0, 1].some(dx => [-1, 0, 1].some(dz =>
      accepted.get(`${i + dx},${j + dz}`)?.some(({ root }) => Math.hypot(x - root[0], z - root[2]) < step),
    ));
    if (close) {
      rejected++;
      continue;
    }
    const plant = plantAt(terrain, seed, kind, x, z);
    const key = `${i},${j}`;
    const bucket = accepted.get(key) ?? [];
    bucket.push(plant);
    accepted.set(key, bucket);
    plants.push(plant);
  }
  return { plants, rejected };
}

export function nativeScatter(terrain: Terrain, seed: number, weighted: boolean): Plant[] {
  return kinds.flatMap((kind, k) => {
    const step = terrain.biome && kind === 'tree' ? 3.15 : plantRules[kind].step;
    const points: { point: [number, number]; priority: number }[] = [];
    const count = Math.ceil(terrain.size / step);
    const flatDensity = kind === 'tree' ? 0.29 : kind === 'shrub' ? 0.25 : 0.50;
    for (let j = 0; j < count; j++) {
      for (let i = 0; i < count; i++) {
        const x = (i + unitHash(seed, i, j, k * 8 + 1)) * step;
        const z = (j + unitHash(seed, i, j, k * 8 + 2)) * step;
        if (unitHash(seed, i, j, k * 8 + 3) < (weighted ? suitability(terrain, kind, x, z) : flatDensity)) {
          points.push({ point: [x, z], priority: unitHash(seed, i, j, k * 8 + 4) });
        }
      }
    }
    points.sort((a, b) => a.priority - b.priority);
    return acceptPoints(terrain, seed, kind, points.map(item => item.point)).plants;
  });
}

export function scatterMetrics(terrain: Terrain, plants: readonly Plant[]): ScatterMetrics {
  const trees = plants.filter(({ kind }) => kind === 'tree');
  let groveArea = 0, meadowArea = 0;
  const elevationBand = (height: number) => height < 16 ? 'floor' : height < 32 ? 'slopes' : 'high';
  const area = { floor: 0, slopes: 0, high: 0 };
  for (let z = 1; z < terrain.size; z += 2) {
    for (let x = 1; x < terrain.size; x += 2) {
      if (terrain.biome) {
        const height = heightAt(terrain, x, z);
        if (height > terrain.waterLevel && !withinReplacement(terrain, x, z)) area[elevationBand(height)] += 4;
      }
      if (excluded(terrain, 'tree', x, z)) continue;
      if (forestPotentialAt(terrain, x, z) >= 0.55) groveArea += 4;
      if (meadowPotentialAt(terrain, x, z) >= 0.55) meadowArea += 4;
    }
  }
  const nearest = trees.length < 2 ? [] : trees.map((plant) => {
    const [x, , z] = plant.root;
    return Math.min(...trees.filter(other => other !== plant).map(({ root }) => Math.hypot(root[0] - x, root[2] - z)));
  }).sort((a, b) => a - b);
  const medianIndex = Math.floor(nearest.length / 2);
  const median = nearest.length % 2 ? nearest[medianIndex] : (nearest[medianIndex - 1] + nearest[medianIndex]) / 2;
  const density = (count: number, area: number) => area > 0 ? round(10_000 * count / area, 1) : 0;
  const metrics: ScatterMetrics = {
    count: plants.length, trees: trees.length,
    groveTreesPerHectare: density(trees.filter(({ root }) => forestPotentialAt(terrain, root[0], root[2]) >= 0.55).length, groveArea),
    meadowTreesPerHectare: density(trees.filter(({ root }) => meadowPotentialAt(terrain, root[0], root[2]) >= 0.55).length, meadowArea),
    nearestTreeMin: nearest.length ? round(nearest[0], 2) : null,
    nearestTreeMedian: nearest.length ? round(median, 2) : null,
    exclusionViolations: plants.filter(({ kind, root }) => excluded(terrain, kind, root[0], root[2])).length,
  };
  if (terrain.biome) {
    const treesByBand = { floor: 0, slopes: 0, high: 0 };
    for (const tree of trees) treesByBand[elevationBand(tree.root[1])]++;
    metrics.elevationDensity = {
      floor: density(treesByBand.floor, area.floor),
      slopes: density(treesByBand.slopes, area.slopes),
      high: density(treesByBand.high, area.high),
    };
  }
  return metrics;
}
