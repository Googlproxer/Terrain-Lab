import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { auditMesh } from '../src/mesh-audit.ts';
import type { MeshData } from '../src/model.ts';

const pin = 'ba753d551db27356f650e82af07ba095e4bbd605';
const checkout = new URL('../.work/SeedRock/', import.meta.url);
const destination = new URL('../public/bakes/seedrock/', import.meta.url);

interface DisposableGeometry { dispose(): void }
type Preset = { erosion: Record<string, unknown> };
interface GlbDocument {
  meshes: { primitives: { mode?: number; attributes: { POSITION: number }; indices?: number }[] }[];
  accessors: { bufferView: number; componentType: number; byteOffset?: number; count: number; type: string }[];
  bufferViews: { byteOffset?: number; byteStride?: number }[];
}

// The upstream exporter reads geometry-only Blobs through a browser FileReader.
class BinaryFileReader {
  result: ArrayBuffer | null = null;
  onloadend?: () => void;
  readAsArrayBuffer(blob: Blob) {
    void blob.arrayBuffer().then(data => {
      this.result = data;
      this.onloadend?.();
    });
  }
}

function exportedMesh(glb: Buffer): MeshData {
  if (glb.readUInt32LE(0) !== 0x46546c67 || glb.readUInt32LE(4) !== 2 ||
    glb.readUInt32LE(16) !== 0x4e4f534a) throw new Error('Expected a GLB 2.0 mesh');
  const jsonEnd = 20 + glb.readUInt32LE(12);
  const doc: GlbDocument = JSON.parse(glb.toString('utf8', 20, jsonEnd));
  if (glb.readUInt32LE(jsonEnd + 4) !== 0x004e4942) throw new Error('GLB has no binary chunk');
  const start = jsonEnd + 8;
  const [primitive] = doc.meshes[0].primitives;
  if (doc.meshes.length !== 1 || doc.meshes[0].primitives.length !== 1 ||
    (primitive.mode !== undefined && primitive.mode !== 4)) throw new Error('Expected one triangle primitive');
  function read(index: number, count: number, shape: string, validTypes: number[]) {
    const accessor = doc.accessors[index], view = doc.bufferViews[accessor.bufferView];
    if (accessor.type !== shape || !validTypes.includes(accessor.componentType)) {
      throw new Error(`Unexpected ${accessor.type} accessor type ${accessor.componentType}`);
    }
    const componentType = accessor.componentType;
    const stride = componentType === 5121 ? 1 : componentType === 5123 ? 2 : 4;
    const offset = start + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    const values: number[] = [];
    for (let i = 0; i < accessor.count; i++) {
      for (let j = 0; j < count; j++) {
        const at = offset + i * (view.byteStride ?? stride * count) + j * stride;
        values.push(componentType === 5126 ? glb.readFloatLE(at) : glb.readUIntLE(at, stride));
      }
    }
    return values;
  }
  const positions = read(primitive.attributes.POSITION, 3, 'VEC3', [5126]);
  const indices = primitive.indices === undefined ? Array.from({ length: positions.length / 3 }, (_, i) => i) :
    read(primitive.indices, 1, 'SCALAR', [5121, 5123, 5125]);
  return { positions, indices };
}

async function investigate() {
  const source = process.argv[2] ? pathToFileURL(resolve(process.argv[2]) + '/') : checkout;
  const revision = execFileSync('git', ['-C', fileURLToPath(source), 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (revision !== pin) throw new Error(`Expected SeedRock ${pin}; found ${revision}`);
  const { version } = JSON.parse(await readFile(new URL('package.json', source), 'utf8')) as { version: string };
  const load = (path: string) => import(new URL(path, source).href) as Promise<unknown>;
  const { generate } = await load('src/api/seedrock.js') as {
    generate(options: { species: string; seed: number; style: string }): { geometry: DisposableGeometry; shaped: Preset };
  };
  const { generateCliffGeometry } = await load('src/generator/cliff.js') as {
    generateCliffGeometry(preset: unknown, seed: number): DisposableGeometry;
  };
  const { generateRockGeometry } = await load('src/generator/mesh.js') as {
    generateRockGeometry(preset: Preset, seed: number): DisposableGeometry;
  };
  const { exportGLB } = await load('src/export/glb.js') as {
    exportGLB(mesh: unknown): Promise<ArrayBuffer>;
  };
  const threePath = 'three/webgpu';
  const { Mesh, MeshStandardMaterial } = await import(threePath) as {
    Mesh: new (geometry: DisposableGeometry, material: unknown) => unknown;
    MeshStandardMaterial: new () => { dispose(): void };
  };
  Object.defineProperty(globalThis, 'FileReader', { value: BinaryFileReader, configurable: true });
  const tests = [];
  try {
    for (const seed of [42, 137]) {
      const rock = generate({ species: 'granite', seed, style: 'pbr' });
      const cliff = generateCliffGeometry(rock.shaped, seed);
      const unweathered = generateRockGeometry({
        ...rock.shaped,
        erosion: { thermal: { enabled: false }, hydraulic: { enabled: false },
          edgeWear: { enabled: false }, pebbleAbrade: { enabled: false } },
      }, seed);
      const material = new MeshStandardMaterial();
      try {
        const samples = [['cliff', cliff], ['boulder', rock.geometry], ['boulder-no-erosion', unweathered]] as const;
        for (const [kind, geometry] of samples) {
          const name = `granite-${kind}-${seed}.glb`;
          const glb = Buffer.from(await exportGLB(new Mesh(geometry, material)));
          await writeFile(new URL(name, destination), glb);
          tests.push({
            seed, kind, file: name, bytes: glb.byteLength,
            sha256: createHash('sha256').update(glb).digest('hex'), ...auditMesh(exportedMesh(glb)),
          });
        }
      } finally {
        material.dispose();
        cliff.dispose();
        unweathered.dispose();
        rock.geometry.dispose();
      }
    }
  } finally {
    Reflect.deleteProperty(globalThis, 'FileReader');
  }
  return { version, revision, species: 'granite', tests };
}

await mkdir(destination, { recursive: true });
try {
  const report = await investigate();
  await writeFile(new URL('metrics.json', destination), JSON.stringify(report, null, 2) + '\n');
  console.table(report.tests.map(({ file, sha256: _, ...test }) => test));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  await writeFile(new URL('metrics.json', destination), JSON.stringify({ revision: pin, error: message }, null, 2) + '\n');
  console.error(message);
  process.exitCode = 1;
}
