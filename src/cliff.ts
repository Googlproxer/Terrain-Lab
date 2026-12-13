import { type CliffFixture, type Point, round, smoothstep } from './model.ts';

function cliffProfile(z: number): Point[] {
  const amount = smoothstep(53, 61, z) * (1 - smoothstep(68, 77, z));
  return [
    [60, 0, z], [60, 2.5, z], [round(60 - 2.8 * amount), 3.35, z],
    [round(60 - 2.2 * amount), 6, z], [64, 6, z],
  ];
}

export function firstOverhead(section: readonly Point[], x: number): number {
  const hits: number[] = [];
  for (let i = 1; i < section.length; i++) {
    const a = section[i - 1], b = section[i];
    if (x > Math.min(a[0], b[0]) && x < Math.max(a[0], b[0])) {
      hits.push(a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]));
    }
  }
  return Math.min(...hits);
}

export function makeCliff(): CliffFixture {
  const firstZ = 44, lastZ = 84, seamZ = 64;
  const positions: number[] = [], indices: number[] = [], rock: number[] = [];
  const excludedQuads: CliffFixture['excludedQuads'] = [];
  const left = [44, 46, 48, 50, 52, 54, 56, 58];
  const right = [66, 68, 70, 72, 74, 76, 78, 80];
  const stride = left.length + cliffProfile(seamZ).length + right.length;
  for (let z = firstZ; z <= lastZ; z += 2) {
    const row: Point[] = [
      ...left.map(x => [x, 0, z] as const), ...cliffProfile(z),
      ...right.map(x => [x, 6, z] as const),
    ];
    for (const point of row) positions.push(...point);
    if (z === lastZ) continue;
    excludedQuads.push({ x: 60, z }, { x: 62, z });
    const first = ((z - firstZ) / 2) * stride;
    for (let column = 0; column < stride - 1; column++) {
      const a = first + column;
      const result = column >= left.length && column < left.length + 4 ? rock : indices;
      result.push(a, a + stride + 1, a + 1, a, a + stride, a + stride + 1);
    }
  }
  const rockIndexStart = indices.length;
  indices.push(...rock);
  const section = cliffProfile(seamZ);
  return {
    mesh: { positions, indices }, rockIndexStart, excludedQuads, seamZ, section,
    clearance: { width: 2, height: round(Math.min(firstOverhead(section, 57.5), firstOverhead(section, 59.5))) },
  };
}
