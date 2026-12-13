import { Engine } from '@babylonjs/core/Engines/engine.js';
import { Scene } from '@babylonjs/core/scene.js';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera.js';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color.js';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight.js';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight.js';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator.js';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent.js';
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData.js';
import '@babylonjs/core/Meshes/thinInstanceMesh.js';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder.js';
import { CreateLines } from '@babylonjs/core/Meshes/Builders/linesBuilder.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { kaykitTree } from './art/tree.ts';
import { kaykitScatter } from './art/meshes.ts';
import { type CliffFixture, type MeshData, type Plant, type PlantKind, type Point, type Terrain,
  type TerrainReplacement, growth, localHealth, smoothstep } from './model.ts';
import { kinds } from './scatter.ts';
import { chunkSize, interpolate, terrainMesh } from './terrain.ts';
import { combinedTerrainMesh } from './terrain-replacement.ts';
import { valleyJointAt } from './mountain-valley.ts';

const color = (hex: string) => Color3.FromHexString(hex);

export interface Pose {
  alpha: number;
  beta: number;
  radius: number;
  target: Point;
}

export const overview: Pose = { alpha: -1.89, beta: 0.84, radius: 230, target: [70, -5, 63] };
export const gameplay: Pose = { alpha: -1.77, beta: 0.97, radius: 48, target: [55, 3, 68] };
export const escarpmentDetail: Pose = { alpha: -2.77, beta: 1.11, radius: 47, target: [91, 5, 69] };
export const valleyOverview: Pose = { alpha: -1.90, beta: 1.10, radius: 285, target: [96, 16, 98] };
export const valleyShore: Pose = { alpha: -1.54, beta: 1.14, radius: 48, target: [93, 8, 57] };
export const valleyCliff: Pose = { alpha: -2.70, beta: 1.12, radius: 86, target: [137, 22, 103] };
export const cliffPose: Pose = { alpha: -2.71, beta: 1.15, radius: 55, target: [61, 2, 64] };

function matte(scene: Scene, name: string, hex: string): StandardMaterial {
  const material = new StandardMaterial(name, scene);
  material.diffuseColor = color(hex);
  material.specularColor = Color3.Black();
  return material;
}

function createMesh(
  scene: Scene, name: string, source: Readonly<{ positions: readonly number[]; indices: readonly number[] }>,
  normals?: readonly number[],
): Mesh {
  const mesh = new Mesh(name, scene);
  const buffers = new VertexData();
  buffers.positions = Float32Array.from(source.positions);
  buffers.indices = Uint32Array.from(source.indices);
  buffers.normals = Float32Array.from(normals ?? outwardNormals(buffers.positions, buffers.indices));
  buffers.applyToMesh(mesh, true);
  mesh.isPickable = false;
  return mesh;
}

function outwardNormals(positions: number[] | Float32Array, indices: number[] | Uint32Array) {
  const computed: number[] = [];
  VertexData.ComputeNormals(positions, indices, computed, { useRightHandedSystem: true });
  return computed;
}

function valleyRenderSurface(surface: MeshData, normals: number[], cliffStart: number, replacement: TerrainReplacement) {
  const positions = [...surface.positions], indices = [...surface.indices], lightingNormals = [...normals];
  const extras: number[] = [];
  const bands = [0, 0, 0.08, 0.34, 0.76, 0.79, 0.69, 0.24, 0.03, 0, 0];
  const { rowWidth, cut } = replacement;
  for (let i = cliffStart; i < indices.length; i += 3) {
    const band = Math.floor((i - cliffStart) / 6) % (rowWidth - 1);
    const sharpness = bands[band];
    if (!sharpness) continue;
    const corners = surface.indices.slice(i, i + 3);
    const [a, b, c] = corners.map(index => Vector3.FromArray(positions, index * 3));
    const face = Vector3.Cross(b.subtract(a), c.subtract(a)).normalize();
    for (const [corner, vertex] of corners.entries()) {
      const point = Vector3.FromArray(positions, vertex * 3);
      const taper = smoothstep(cut.minZ + 2, cut.minZ + 14, point.z) *
        (1 - smoothstep(cut.maxZ - 14, cut.maxZ - 2, point.z));
      if (taper === 0) continue;
      const smooth = Vector3.FromArray(normals, vertex * 3);
      const normal = Vector3.Lerp(smooth, face, sharpness * taper).normalize();
      indices[i + corner] = positions.length / 3;
      positions.push(point.x, point.y, point.z);
      lightingNormals.push(normal.x, normal.y, normal.z);
      extras.push(vertex);
    }
  }
  return { surface: { positions, indices }, normals: lightingNormals, extras };
}

export function setupTerrainScene(canvas: HTMLCanvasElement) {
  const engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: false }, true);
  engine.setHardwareScalingLevel(Math.max(1, window.devicePixelRatio / 1.5));
  const scene = new Scene(engine);
  scene.clearColor = new Color4(0.79, 0.84, 0.86, 1);
  scene.skipPointerMovePicking = true;
  const camera = new ArcRotateCamera('shared pose', 0, 1, 150, Vector3.Zero(), scene);
  camera.fov = 0.8;
  camera.minZ = 0.3;
  camera.maxZ = 650;
  const fill = new HemisphericLight('sky fill', new Vector3(0.18, 1, -0.2), scene);
  fill.intensity = 0.78;
  fill.groundColor = color('#6b7583');
  const sun = new DirectionalLight('late morning', new Vector3(0.52, -1, 0.35), scene);
  sun.diffuse = color('#fff1d9');
  sun.intensity = 0.48;
  sun.position = new Vector3(15, 100, 26);

  function render(pose: Pose) {
    camera.setTarget(Vector3.FromArray(pose.target));
    camera.alpha = pose.alpha;
    camera.beta = pose.beta;
    camera.radius = pose.radius;
    const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    if (aspect < 1.04) camera.radius *= 1.04 / Math.max(0.6, aspect);
    engine.resize();
    scene.render();
  }
  return { scene, sun, camera, render, dispose: () => engine.dispose() };
}

function terrainSkirt(terrain: Terrain, surface: MeshData): MeshData {
  const stride = terrain.size / terrain.spacing + 1;
  const edge = [
    ...Array.from({ length: stride }, (_, i) => i),
    ...Array.from({ length: stride - 1 }, (_, i) => (i + 2) * stride - 1),
    ...Array.from({ length: stride - 1 }, (_, i) => stride * stride - 2 - i),
    ...Array.from({ length: stride - 2 }, (_, i) => (stride - 2 - i) * stride),
  ];
  const positions: number[] = [], indices: number[] = [];
  edge.forEach((index, i) => {
    const [x, y, z] = surface.positions.slice(index * 3, index * 3 + 3);
    positions.push(x, y, z, x, -4.2, z);
    const a = 2 * i, b = 2 * ((i + 1) % edge.length);
    indices.push(a, b, b + 1, a, b + 1, a + 1);
  });
  return { positions, indices };
}

function terrainColors(
  terrain: Terrain, source: MeshData, health: number, patchy: boolean, overlay: boolean, normals?: number[],
) {
  const result: number[] = [];
  const dry = color('#a28169'), sand = color('#ae9776'), fertile = color('#829854');
  const grass = color('#9cad65'), scrub = color('#727c50'), peak = color('#a5977e');
  const slate = color('#798180'), sunlitStone = color('#b6b4a3'), recess = color('#747c75');
  const valley = terrain.biome === 'mountain-valley';
  const overlayGrove = color('#3b7766'), overlayMeadow = color('#ead17f'), overlayRoute = color('#975283');
  for (let i = 0; i < source.positions.length / 3; i++) {
    const x = source.positions[i * 3], elevation = source.positions[i * 3 + 1], z = source.positions[i * 3 + 2];
    const local = localHealth(x, z, health, patchy);
    const variation = smoothstep(-0.5, 0.65, Math.sin(x / 8) * Math.sin(z / 10) + 0.3 * Math.cos((x + z) / 6));
    const grove = terrain.masks.grove[i] ?? interpolate(terrain, terrain.masks.grove, x, z);
    const meadow = terrain.masks.meadow[i] ?? interpolate(terrain, terrain.masks.meadow, x, z);
    const route = terrain.masks.route[i] ?? 0;
    const soil = Color3.Lerp(dry, sand, variation);
    const foliage = Color3.Lerp(Color3.Lerp(fertile, grass, Math.max(meadow, variation * 0.65)), scrub, grove * 0.46);
    let shade = Color3.Lerp(soil, foliage, smoothstep(0.04, 0.85, local) * (1 - route * 0.75));
    if (valley) {
      const up = Math.max(0, Math.min(1, normals?.[i * 3 + 1] ?? 1));
      const slope = Math.acos(up) * 180 / Math.PI;
      const exposed = Math.max(smoothstep(33, 68, elevation) * 0.96,
        smoothstep(27, 52, slope) * smoothstep(7, 18, elevation));
      const strata = smoothstep(-0.9, 0.9, Math.sin((elevation + x * 0.13 - z * 0.08) / 2.65) +
        0.23 * Math.sin(z / 4.1 + x / 3.7));
      const onFace = smoothstep(135, 138, x) * (1 - smoothstep(140, 143, x)) *
        smoothstep(76, 89, z) * (1 - smoothstep(122, 135, z)) *
        smoothstep(10, 16, elevation) * (1 - smoothstep(30, 38, elevation));
      const stone = Color3.Lerp(slate, sunlitStone, 0.23 + 0.56 * strata);
      shade = Color3.Lerp(shade, Color3.Lerp(stone, recess, 0.43 * onFace * valleyJointAt(z)), exposed);
      shade = Color3.Lerp(shade, sand, (1 - smoothstep(0, 2.35, elevation - terrain.waterLevel)) * 0.76);
    } else {
      shade = Color3.Lerp(shade, peak, smoothstep(7.3, 10.2, elevation) * 0.48);
    }
    shade = Color3.Lerp(shade, sand, (1 - smoothstep(0.65, 1.9, elevation)) * 0.68);
    if (overlay) {
      shade = Color3.Lerp(shade, overlayGrove, grove * 0.88);
      shade = Color3.Lerp(shade, overlayMeadow, meadow * 0.82);
      shade = Color3.Lerp(shade, overlayRoute, route * 0.85);
    }
    result.push(shade.r, shade.g, shade.b, 1);
  }
  return result;
}

function makeCliffOverlay(scene: Scene, terrain: Terrain, replacement: TerrainReplacement) {
  const { mesh, rowWidth, cut } = replacement;
  const rows = mesh.positions.length / 3 / rowWidth;
  const lower = Array.from({ length: rows }, (_, i) => i * rowWidth);
  const upper = lower.map(index => index + rowWidth - 1).reverse();
  const along = Array.from({ length: rowWidth }, (_, i) => i);
  const last = lower[rows - 1];
  const boundary = [...lower, ...along.slice(1, -1).map(index => last + index), ...upper, ...along.slice(0, -1).reverse()];
  const points = (indices: number[]) => indices.map(index =>
    new Vector3(mesh.positions[index * 3], mesh.positions[index * 3 + 1] + 0.065, mesh.positions[index * 3 + 2]),
  );
  const outline = CreateLines('cliff perimeter', { points: points(boundary) }, scene);
  outline.color = color('#b34e1b');
  const seams: (typeof outline)[] = [];
  for (let z = (Math.floor(cut.minZ / chunkSize) + 1) * chunkSize; z < cut.maxZ; z += chunkSize) {
    const seamIndex = (z - cut.minZ) / terrain.spacing * rowWidth;
    const seam = CreateLines('cliff chunk seam', { points: points(along.map(index => index + seamIndex)) }, scene);
    seam.color = outline.color;
    seams.push(seam);
  }

  return (overlay: boolean) => {
    outline.setEnabled(overlay);
    for (const seam of seams) seam.setEnabled(overlay);
  };
}

function makeTerrainRock(scene: Scene, terrain: Terrain, replacement: TerrainReplacement) {
  const { mesh, rowWidth, cut } = replacement;
  const positions = mesh.indices.flatMap(vertex => mesh.positions.slice(vertex * 3, vertex * 3 + 3));
  const cliff = createMesh(scene, 'integrated cliff faces', { positions, indices: mesh.indices.map((_, i) => i) });
  const material = matte(scene, 'painted rock', '#ffffff');
  material.backFaceCulling = false;
  cliff.material = material;
  cliff.receiveShadows = true;
  const palette = ['#a89074', '#806f5e', '#b59b80', '#a58e73'].map(color);
  const lichen = color('#899161');
  const gridWidth = terrain.size / terrain.spacing + 1;

  function repaint(ground: number[], health: number, patchy: boolean) {
    const colours: number[] = [];
    for (const [i, vertex] of mesh.indices.entries()) {
      const band = Math.floor(i / 6) % (rowWidth - 1);
      const x = mesh.positions[vertex * 3], z = mesh.positions[vertex * 3 + 2];
      const groundIndex = (Math.round(z / terrain.spacing) * gridWidth + Math.round(x / terrain.spacing)) * 4;
      const soil = new Color3(ground[groundIndex], ground[groundIndex + 1], ground[groundIndex + 2]);
      const recovery = localHealth(x, z, health, patchy);
      const weathered = Color3.Lerp(palette[band], lichen, recovery * (band === rowWidth - 2 ? 0.24 : 0.08));
      const taper = smoothstep(cut.minZ, cut.minZ + 10, z) * (1 - smoothstep(cut.maxZ - 10, cut.maxZ, z));
      const column = vertex % rowWidth;
      const edgeBlend = column === 0 || column === rowWidth - 1 ? 0.55 : 1;
      const blend = taper * edgeBlend;
      const painted = Color3.Lerp(soil, weathered, blend);
      colours.push(painted.r, painted.g, painted.b, 1);
    }
    cliff.setVerticesData('color', colours, true);
  }
  return { cliff, repaint };
}

function plantMesh(scene: Scene, kind: PlantKind): Mesh {
  const source = kind === 'tree' ? kaykitTree : kaykitScatter.find(mesh => mesh.kind === kind)!;
  const mesh = createMesh(scene, kind, source, source.normals);
  mesh.material = matte(scene, kind, kind === 'tree' ? '#e3ebc8' : kind === 'shrub' ? '#698247' : '#a6ad65');
  mesh.material.backFaceCulling = false;
  if (kind === 'tree') {
    const colours: number[] = [];
    for (let i = 0; i < kaykitTree.colours.length; i += 4) {
      const red = kaykitTree.colours[i], green = kaykitTree.colours[i + 1];
      if (red > green) colours.push(0.40, 0.28, 0.19, 1);
      else if (green > 0.6) colours.push(0.37, 0.55, 0.28, 1);
      else colours.push(0.25, 0.43, 0.26, 1);
    }
    mesh.setVerticesData('color', colours, false);
  }
  mesh.doNotSyncBoundingInfo = true;
  mesh.alwaysSelectAsActiveMesh = true;
  return mesh;
}

export function makeLandscapeScene(canvas: HTMLCanvasElement, terrain: Terrain, plants: readonly Plant[]) {
  const context = setupTerrainScene(canvas);
  const { scene, sun } = context;
  const grid = terrainMesh(terrain);
  const valley = terrain.biome === 'mountain-valley';
  const surface = valley ? combinedTerrainMesh(terrain, grid) : grid;
  const normals = valley ? outwardNormals(surface.positions, surface.indices) : undefined;
  const presentation = terrain.replacement && normals &&
    valleyRenderSurface(surface, normals, grid.indices.length, terrain.replacement);
  const skirt = createMesh(scene, 'terrain cross-section', terrainSkirt(terrain, grid));
  skirt.material = matte(scene, 'strata', '#81756b');
  skirt.material.backFaceCulling = false;
  const ground = createMesh(scene, 'terrain', presentation?.surface ?? surface, presentation?.normals ?? normals);
  ground.material = matte(scene, 'painted soil', '#ffffff');
  ground.material.backFaceCulling = false;
  ground.receiveShadows = true;
  const water = CreateGround('water level', { width: terrain.size, height: terrain.size }, scene);
  water.position.set(terrain.size / 2, terrain.waterLevel, terrain.size / 2);
  const waterMaterial = matte(scene, 'lake', terrain.biome === 'mountain-valley' ? '#426f7d' : '#538b97');
  waterMaterial.emissiveColor = color('#12313a').scale(0.34);
  water.material = waterMaterial;
  const shadows = new ShadowGenerator(768, sun);
  shadows.usePercentageCloserFiltering = true;
  shadows.darkness = 0.57;
  shadows.bias = 0.001;
  const rock = !valley && terrain.replacement ? makeTerrainRock(scene, terrain, terrain.replacement) : undefined;
  const showCliffOverlay = terrain.replacement && makeCliffOverlay(scene, terrain, terrain.replacement);
  if (rock) shadows.addShadowCaster(rock.cliff);
  const series = kinds.map(kind => ({
    kind, mesh: plantMesh(scene, kind), plants: plants.filter(plant => plant.kind === kind),
  }));
  shadows.addShadowCaster(series[0].mesh);
  const matrix = Matrix.Identity(), position = Vector3.Zero(), scale = Vector3.One();

  function reveal(health: number, patchy: boolean, overlay: boolean): number {
    const colours = terrainColors(terrain, surface, health, patchy, overlay, normals);
    if (presentation) {
      for (const vertex of presentation.extras) {
        const offset = vertex * 4;
        colours.push(colours[offset], colours[offset + 1], colours[offset + 2], 1);
      }
    }
    ground.setVerticesData('color', colours, true);
    rock?.repaint(colours, health, patchy);
    showCliffOverlay?.(overlay);
    let visible = 0;
    for (const item of series) {
      const matrices: number[] = [];
      for (const plant of item.plants) {
        const stage = growth(plant, health, patchy);
        if (!stage) continue;
        position.set(...plant.root);
        const base = plant.size * stage * (item.kind === 'tree' ? 1.08 : item.kind === 'shrub' ? 1.5 : 0.57);
        scale.set(base * (item.kind === 'grass' ? 1.5 : 1), base, base * (item.kind === 'grass' ? 1.5 : 1));
        Matrix.ComposeToRef(scale, Quaternion.RotationAxis(Vector3.Up(), plant.yaw), position, matrix);
        matrix.copyToArray(matrices, matrices.length);
        visible++;
      }
      item.mesh.thinInstanceSetBuffer('matrix', Float32Array.from(matrices), 16, false);
      item.mesh.setEnabled(matrices.length > 0);
    }
    return visible;
  }
  return { ...context, reveal };
}

export function makeCliffScene(canvas: HTMLCanvasElement, fixture: CliffFixture) {
  const context = setupTerrainScene(canvas);
  const { scene } = context;
  const positions: number[] = [], indices: number[] = [], colours: number[] = [];
  const turf = color('#99a170'), base = color('#a18871'), underside = color('#79685d'), face = color('#b69a7f');
  // Split the presentation vertices at face boundaries so ledges have distinct lighting.
  for (let i = 0; i < fixture.mesh.indices.length; i += 3) {
    const triangle = fixture.mesh.indices.slice(i, i + 3).map(index =>
      fixture.mesh.positions.slice(index * 3, index * 3 + 3),
    );
    const y = (triangle[0][1] + triangle[1][1] + triangle[2][1]) / 3;
    const shade = i < fixture.rockIndexStart || y === 6 ? turf : y < 2.5 ? base : y < 3.6 ? underside : face;
    positions.push(...triangle.flat());
    indices.push(i, i + 1, i + 2);
    for (const _ of triangle) colours.push(shade.r, shade.g, shade.b, 1);
  }
  const mesh = createMesh(scene, 'stitched escarpment', { positions, indices });
  mesh.setVerticesData('color', colours);
  const material = matte(scene, 'cliff and ground', '#ffffff');
  material.backFaceCulling = false;
  mesh.material = material;
  const seam = [[44, 0, fixture.seamZ], ...fixture.section, [80, 6, fixture.seamZ]];
  const line = CreateLines('chunk boundary', { points: seam.map(point =>
    new Vector3(point[0] - 0.01, point[1] + 0.04, point[2])),
  }, scene);
  line.color = color('#b95c39');
  return { ...context, wireframe: (show: boolean) => { material.wireframe = show; } };
}
