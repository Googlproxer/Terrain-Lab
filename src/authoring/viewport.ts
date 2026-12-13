import { Color3, Color4 } from '@babylonjs/core/Maths/math.color.js';
import { Ray } from '@babylonjs/core/Culling/ray.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { CreateLines } from '@babylonjs/core/Meshes/Builders/linesBuilder.js';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder.js';
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { smoothstep } from '../model.ts';
import { setupTerrainScene } from '../scene.ts';
import type { PaintedTerrain } from './cliff-mesh.ts';
import { heightAtProject, type CliffStroke, type GroundPoint, type TerrainProject } from './project.ts';

const grass = Color3.FromHexString('#839c66'), high = Color3.FromHexString('#bbaa86');
const stone = Color3.FromHexString('#8c9082'), shade = Color3.FromHexString('#65726c');
const outline = Color3.FromHexString('#96edcf'), pale = Color3.FromHexString('#e9cd88');

function terrainNormals(points: Float32Array, indices: readonly number[]) {
  const normals = new Float32Array(points.length);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const ux = points[b] - points[a], uy = points[b + 1] - points[a + 1], uz = points[b + 2] - points[a + 2];
    const vx = points[c] - points[a], vy = points[c + 1] - points[a + 1], vz = points[c + 2] - points[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    // Keep narrow split triangles from steering the shading of larger faces.
    for (const index of [a, b, c]) {
      normals[index] += nx;
      normals[index + 1] += ny;
      normals[index + 2] += nz;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= length;
    normals[i + 1] /= length;
    normals[i + 2] /= length;
  }
  return normals;
}

export function createEditorViewport(canvas: HTMLCanvasElement) {
  const context = setupTerrainScene(canvas);
  const { scene } = context;
  scene.clearColor = new Color4(0.73, 0.81, 0.83, 1);
  const mesh = new Mesh('editable terrain', scene);
  const soil = new StandardMaterial('editor ground', scene);
  soil.specularColor = Color3.Black();
  soil.backFaceCulling = false;
  mesh.material = soil;
  const handleMaterial = new StandardMaterial('cliff handles', scene);
  handleMaterial.disableLighting = true;
  handleMaterial.emissiveColor = outline;
  const ringPoints = Array.from({ length: 49 }, () => Vector3.Zero());
  const ring = CreateLines('brush footprint', { points: ringPoints, updatable: true }, scene);
  ring.color = outline;
  ring.isPickable = false;
  ring.setEnabled(false);
  const guides: Mesh[] = [];

  function redrawGeometry(data: PaintedTerrain) {
    const points = Float32Array.from(data.positions);
    const normals = terrainNormals(points, data.indices);
    const colors: number[] = [];
    for (let i = 0; i < data.rock.length; i++) {
      const x = points[i * 3], y = points[i * 3 + 1], z = points[i * 3 + 2];
      const slope = 1 - Math.max(0, normals[i * 3 + 1]);
      const relief = Color3.Lerp(grass, high, smoothstep(8, 44, y) * 0.72);
      const grit = Math.max(data.rock[i], smoothstep(0.20, 0.67, slope) * 0.64);
      const stratum = smoothstep(-0.85, 0.95, Math.cos((y * 0.95 + x * 0.125 - z * 0.045) / 1.6));
      const painted = Color3.Lerp(relief, Color3.Lerp(stone, shade, stratum * 0.48), grit);
      // A light metre grid is easiest to see on unpainted, level ground.
      const grid = Math.min(Math.abs(x - Math.round(x / 8) * 8), Math.abs(z - Math.round(z / 8) * 8));
      colors.push(...Color3.Lerp(painted, shade, grid < 0.03 ? 0.10 : 0).asArray(), 1);
    }
    const buffers = new VertexData();
    buffers.positions = points;
    buffers.indices = Uint32Array.from(data.indices);
    buffers.normals = normals;
    buffers.colors = Float32Array.from(colors);
    buffers.applyToMesh(mesh, true);
    mesh.refreshBoundingInfo();
  }

  function pick(clientX: number, clientY: number) {
    const box = canvas.getBoundingClientRect();
    const hit = scene.pick(clientX - box.left, clientY - box.top, candidate => candidate === mesh);
    return hit?.pickedPoint ?? undefined;
  }

  function mark(point: Vector3 | undefined, radius: number) {
    ring.setEnabled(!!point);
    if (!point) return;
    for (const [i, vertex] of ringPoints.entries()) {
      const angle = i * 2 * Math.PI / (ringPoints.length - 1);
      vertex.set(point.x + Math.cos(angle) * radius, point.y + 0.18, point.z + Math.sin(angle) * radius);
    }
    CreateLines('brush footprint', { points: ringPoints, instance: ring }, scene);
  }

  function guide(project: TerrainProject, selected: number | undefined, pending: readonly GroundPoint[]) {
    for (const mesh of guides.splice(0)) mesh.dispose();
    const toWorld = ([x, z]: GroundPoint) => {
      const ray = new Ray(new Vector3(x, 220, z), Vector3.Down(), 390);
      const hit = scene.pickWithRay(ray, candidate => candidate === mesh);
      return new Vector3(x, (hit?.pickedPoint?.y ?? heightAtProject(project, x, z)) + 0.32, z);
    };
    function line(points: Vector3[], active: boolean) {
      if (points.length < 2) return;
      const overlay = CreateLines('cliff stroke', { points }, scene);
      overlay.color = active ? outline : pale;
      overlay.isPickable = false;
      guides.push(overlay);
    }
    function strokeGuide(stroke: CliffStroke) {
      const active = selected === stroke.id;
      const points = stroke.points.map(toWorld);
      line(points, active);
      if (!active) return;
      for (const point of points) {
        const handle = CreateSphere('cliff control point', { diameter: 0.82, segments: 6 }, scene);
        handle.position.copyFrom(point);
        handle.material = handleMaterial;
        handle.isPickable = false;
        guides.push(handle);
      }
      const [a, b] = stroke.points;
      const dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz);
      if (!length) return;
      const sign = stroke.side === 'left' ? 1 : -1;
      const center: GroundPoint = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const tail = toWorld(center);
      const tip = new Vector3(tail.x - dz / length * sign * 5, tail.y - 0.3, tail.z + dx / length * sign * 5);
      line([tail, tip], true);
    }
    project.cliffs.forEach(strokeGuide);
    line(pending.map(toWorld), true);
  }

  return { ...context, redrawGeometry, pick, mark, guide,
    setWireframe: (enabled: boolean) => { soil.wireframe = enabled; } };
}
