import { createHash } from 'node:crypto';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { makeCliff } from '../src/cliff.ts';
import { auditMesh } from '../src/mesh-audit.ts';
import { type Bake, type LandscapeFixture, type Plant, round } from '../src/model.ts';
import { nativeScatter, scatterMetrics } from '../src/scatter.ts';
import { chunkSize, makeTerrain } from '../src/terrain.ts';
import { topoVersion, topotopoScatter } from './topotopo.ts';
import { inspectReplacement, inspectValleyCliff } from './inspect-replacement.ts';

const destination = new URL('../public/bakes/', import.meta.url);
export const seeds = [42, 137] as const;
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

export async function bake(seed: number, external = true, fixture: LandscapeFixture = 'rolling') {
  const terrain = makeTerrain(fixture), cliff = makeCliff();
  const data: Bake = {
    version: 1, seed,
    coordinateSystem: { units: 'metres', origin: [0, 0, 0], axes: 'X east, Y up, Z north', chunkSize },
    terrain, comparisons: [], cliff,
  };
  const timings: { label: string; ms: number; bytes: number }[] = [];
  async function compare(label: string, generator: string, run: () => Plant[] | Promise<Plant[]>) {
    const start = performance.now();
    const plants = await run();
    const ms = round(performance.now() - start, 2);
    const comparison = { label, generator, plants, metrics: scatterMetrics(terrain, plants) };
    data.comparisons.push(comparison);
    timings.push({ label, ms, bytes: Buffer.byteLength(JSON.stringify(plants)) });
  }
  if (fixture !== 'valley') await compare('Slope only', 'native-jitter/1', () => nativeScatter(terrain, seed, false));
  await compare('Authored masks', 'native-masks/1', () => nativeScatter(terrain, seed, true));
  if (external && fixture !== 'valley') {
    try {
      await compare('TopoTopo', `topotopo/${topoVersion}`, () => topotopoScatter(terrain, seed));
    } catch (error) {
      data.externalError = `TopoTopo ${topoVersion}: ${error instanceof Error ? error.message : String(error)}`;
    }
  }
  return { data, timings };
}

async function publish(name: string, data: string) {
  const output = new URL(name, destination);
  const temporary = new URL(`${name}.${process.pid}.tmp`, destination);
  await writeFile(temporary, data);
  await rename(temporary, output);
}

async function compareFixture(fixture: LandscapeFixture, external: boolean) {
  const report = [];
  const suffix = fixture === 'rolling' ? '' : `-${fixture}`;
  const integration = fixture === 'valley' ? inspectValleyCliff(makeTerrain(fixture)) :
    fixture === 'cliff' ? inspectReplacement(makeTerrain(fixture)) : undefined;
  for (const seed of seeds) {
    const first = await bake(seed, external, fixture), second = await bake(seed, external, fixture);
    const json = JSON.stringify(first.data);
    const digest = hash(json);
    if (digest !== hash(JSON.stringify(second.data))) throw new Error(`Non-reproducible ${fixture} output for seed ${seed}`);
    await publish(`${seed}${suffix}.json`, json);
    const metrics = first.data.comparisons.map(({ label, generator, metrics }, index) => ({
      generator, ...first.timings[index], repeatMs: second.timings[index].ms, ...metrics,
    }));
    report.push({
      seed, sha256: digest, bakeBytes: Buffer.byteLength(json), comparisons: metrics,
      cliff: { ...auditMesh(first.data.cliff.mesh), ...first.data.cliff.clearance },
      integration,
      externalError: first.data.externalError,
    });
    console.log(`${fixture}, seed ${seed} reproduced: ${digest}`);
    console.table(metrics);
    if (first.data.externalError) console.warn(first.data.externalError);
  }
  await publish(`metrics${suffix}.json`, JSON.stringify(report, null, 2) + '\n');
  if (integration) console.log('Integrated cliff:', integration);
}

async function main() {
  await mkdir(destination, { recursive: true });
  const external = !process.argv.includes('--native-only');
  await compareFixture('rolling', external);
  await compareFixture('cliff', external);
  await compareFixture('valley', false);
}

if (import.meta.main) await main();
