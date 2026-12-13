import { type MeshData, type Terrain, type TerrainReplacement, round, smoothstep } from './model.ts';

const cut = { minX: 88, maxX: 96, minZ: 50, maxZ: 106 };

function reliefAt(z: number): number {
  return smoothstep(cut.minZ, 64, z) * (1 - smoothstep(86, cut.maxZ, z));
}

export function addEscarpment(terrain: Terrain): Terrain {
  const { spacing, size } = terrain;
  const width = size / spacing + 1;
  const heights = terrain.heights.map((height, i) => {
    const x = i % width * spacing, z = Math.floor(i / width) * spacing;
    const relief = reliefAt(z);
    const foot = 1 - smoothstep(1, 9, Math.abs(x - cut.minX));
    const shelf = smoothstep(cut.minX, cut.maxX, x) * (1 - smoothstep(98, 119, x));
    return round(height + relief * (-0.65 * foot + (5.6 + 0.5 * Math.sin(z / 8)) * shelf));
  });
  const water = heights.map(height => Number(height <= terrain.waterLevel));
  const shaped = { ...terrain, heights, masks: { ...terrain.masks, water } };
  return replaceTerrainStrip(shaped, cut, (z, base) => {
    const low = base[0], high = base[base.length - 1], relief = reliefAt(z);
    const reach = 1.85 + 0.42 * Math.cos(z / 6);
    const profileX = [cut.minX, cut.minX + 0.22, cut.minX - reach, cut.minX + 1.25, cut.maxX];
    const profileY = [low, low + (high - low) * 0.36, low + (high - low) * 0.51, high - 0.26, high];
    return { x: profileX, y: profileY, relief };
  });
}

/** The profile may bend between lattice samples. Its perimeter always joins the shared grid. */
export function replaceTerrainStrip(
  terrain: Terrain, cut: TerrainReplacement['cut'],
  profileAt: (z: number, base: number[]) => { x: number[]; y: number[]; relief: number },
): Terrain {
  const { spacing, size, heights } = terrain;
  const width = size / spacing + 1;
  const rowWidth = (cut.maxX - cut.minX) / spacing + 1;
  const positions: number[] = [], indices: number[] = [];
  let minX = cut.minX;
  for (let z = cut.minZ; z <= cut.maxZ; z += spacing) {
    const base = heights.slice(z / spacing * width + cut.minX / spacing,
      z / spacing * width + cut.minX / spacing + rowWidth);
    const profile = profileAt(z, base);
    for (let column = 0; column < rowWidth; column++) {
      const baseX = cut.minX + column * spacing;
      const baseY = base[column];
      const border = z === cut.minZ || z === cut.maxZ || column === 0 || column === rowWidth - 1;
      const x = border ? baseX : round(baseX + (profile.x[column] - baseX) * profile.relief);
      const y = border ? baseY : round(baseY + (profile.y[column] - baseY) * profile.relief);
      minX = Math.min(minX, x);
      const i = positions.length / 3;
      positions.push(x, y, z);
      if (z < cut.maxZ && column < rowWidth - 1) {
        indices.push(i, i + rowWidth + 1, i + 1, i, i + rowWidth, i + rowWidth + 1);
      }
    }
  }
  const replacement: TerrainReplacement = { cut, mesh: { positions, indices }, rowWidth, minX };
  return { ...terrain, replacement };
}

/** A conservative footprint prevents candidates from intersecting a face or its underside. */
export function withinReplacement(terrain: Terrain, x: number, z: number, margin = 0): boolean {
  const replacement = terrain.replacement;
  return !!replacement && x >= replacement.minX - margin && x <= replacement.cut.maxX + margin &&
    z >= replacement.cut.minZ - margin && z <= replacement.cut.maxZ + margin;
}

export function combinedTerrainMesh(terrain: Terrain, ground: MeshData): MeshData {
  const replacement = terrain.replacement;
  if (!replacement) return ground;
  const { mesh, rowWidth } = replacement;
  const positions = [...ground.positions];
  const gridWidth = terrain.size / terrain.spacing + 1;
  const lastRow = mesh.positions.length / 3 - rowWidth;
  const remap: number[] = [];
  for (let i = 0; i < mesh.positions.length / 3; i++) {
    const [x, y, z] = mesh.positions.slice(i * 3, i * 3 + 3);
    const column = i % rowWidth;
    if (i < rowWidth || i >= lastRow || column === 0 || column === rowWidth - 1) {
      remap.push(z / terrain.spacing * gridWidth + x / terrain.spacing);
    } else {
      remap.push(positions.length / 3);
      positions.push(x, y, z);
    }
  }
  return {
    positions,
    indices: [...ground.indices, ...mesh.indices.map(index => remap[index])],
  };
}
