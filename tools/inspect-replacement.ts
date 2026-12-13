import { type MeshData, type Terrain, type TerrainReplacement, round } from '../src/model.ts';
import { auditMesh } from '../src/mesh-audit.ts';
import { combinedTerrainMesh, withinReplacement } from '../src/terrain-replacement.ts';
import { chunkSize, routeX, terrainMesh } from '../src/terrain.ts';

/** Intersect a vertical line with the triangles, merging hits sharing a geometric edge. */
export function verticalHits(mesh: MeshData, x: number, z: number): number[] {
  const { positions, indices } = mesh;
  const heights = new Set<number>();
  for (let i = 0; i < indices.length; i += 3) {
    const a = 3 * indices[i], b = 3 * indices[i + 1], c = 3 * indices[i + 2];
    const ax = positions[a], az = positions[a + 2];
    const dx = positions[b] - ax, dz = positions[b + 2] - az;
    const ex = positions[c] - ax, ez = positions[c + 2] - az;
    const area = dx * ez - dz * ex;
    if (Math.abs(area) < 1e-9) continue;
    const u = ((x - ax) * ez - (z - az) * ex) / area;
    const v = (dx * (z - az) - dz * (x - ax)) / area;
    if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9) continue;
    const ay = positions[a + 1];
    heights.add(round(ay + u * (positions[b + 1] - ay) + v * (positions[c + 1] - ay)));
  }
  return [...heights].sort((a, b) => a - b)
    .filter((height, i, sorted) => i === 0 || height - sorted[i - 1] > 1e-4);
}

function inspectSurface(terrain: Terrain, replacement: TerrainReplacement) {
  const { cut, rowWidth, mesh } = replacement;
  const combined = combinedTerrainMesh(terrain, terrainMesh(terrain));
  const metrics = auditMesh(combined);
  const expectedPerimeterEdges = 4 * terrain.size / terrain.spacing;
  const cutQuads = (cut.maxX - cut.minX) * (cut.maxZ - cut.minZ) / terrain.spacing ** 2;
  const firstSeam = Math.floor(cut.minZ / chunkSize + 1) * chunkSize;
  const seamCount = Math.max(0, Math.ceil((cut.maxZ - firstSeam) / chunkSize));
  const geometry = {
    ...metrics, expectedPerimeterEdges, cutQuads,
    cliffTriangles: mesh.indices.length / 3, cliffCrossingsAtSeam: seamCount * (rowWidth - 1),
  };
  return { geometry, combined };
}

export function inspectReplacement(terrain: Terrain) {
  const replacement = terrain.replacement;
  if (!replacement) throw new Error('Expected an integrated cliff');
  const { geometry, combined } = inspectSurface(terrain, replacement);
  let routeEncroachments = 0;
  for (let z = 0; z <= terrain.size; z++) {
    if (withinReplacement(terrain, routeX(z), z, 3.6)) routeEncroachments++;
  }
  const probe = { x: replacement.cut.minX - 1, z: chunkSize };
  const hits = verticalHits(combined, probe.x, probe.z);
  const headroom = hits.length >= 3 ? round(hits[1] - hits[0]) : null;
  return {
    ...geometry,
    routeEncroachments, probe: { ...probe, hits, headroom },
  };
}

export function inspectValleyCliff(terrain: Terrain) {
  const replacement = terrain.replacement;
  if (!replacement) throw new Error('Expected a valley cliff');
  const { geometry } = inspectSurface(terrain, replacement);
  const { cut, mesh, rowWidth } = replacement;
  const z = 102;
  const row = (z - cut.minZ) / terrain.spacing * rowWidth;
  const low = (row + 3) * 3, high = (row + 7) * 3;
  const rise = mesh.positions[high + 1] - mesh.positions[low + 1];
  const run = Math.abs(mesh.positions[high] - mesh.positions[low]);
  return {
    ...geometry,
    face: { z, rise: round(rise, 2), slope: round(Math.atan2(rise, run) * 180 / Math.PI, 1) },
    waterElevation: terrain.waterLevel,
    highestPoint: Math.max(...terrain.heights),
  };
}
