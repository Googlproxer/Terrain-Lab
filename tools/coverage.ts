import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, matchesGlob } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodedMap, FlattenMap } from '@jridgewell/trace-mapping';
import { MCR, type CoverageFile } from 'monocart-coverage-reports';
import { transformWithOxc } from 'vite';

// Runs the unit tests and the browser check, then reports on them together. CI runs each part as its own step.
const root = fileURLToPath(new URL('..', import.meta.url));
const raw = (part: string) => join(root, 'coverage/raw', part);
const metrics = ['lines', 'statements', 'functions', 'branches'] as const;
const areas = [
  { name: 'Interface', includes: ['components/**', 'hooks/**'] },
  { name: 'Map code', includes: ['lib/**'] },
];
const matches = (path: string, globs: string[]) => globs.some(glob => matchesGlob(path, glob));
const inScope = (path: string) => areas.some(area => matches(path, area.includes));

function run(args: string[], env: Record<string, string>) {
  const { status } = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
  if (status !== 0) process.exit(status ?? 1);
}

function summarise(files: CoverageFile[]) {
  const rows = areas.map(area => {
    const inArea = files.filter(file => matches(file.sourcePath, area.includes));
    assert.ok(inArea.length, `No coverage for ${area.name}`);
    const cells = metrics.map(metric => {
      const covered = inArea.reduce((sum, file) => sum + file.summary[metric].covered, 0);
      const total = inArea.reduce((sum, file) => sum + file.summary[metric].total, 0);
      return total ? `${(covered / total * 100).toFixed(2)}% (${covered}/${total})` : 'n/a';
    });
    return `| ${[area.name, ...cells].join(' | ')} |`;
  });
  return ['## Test coverage', '', '| Report | Lines | Statements | Functions | Branches |',
    '| --- | ---: | ---: | ---: | ---: |', ...rows, '',
    'Coverage is informational; no minimum thresholds are enforced.', ''].join('\n');
}

interface Script {
  url: string;
  source: string;
}

/** Next.js writes source maps in sections, which the report can't read, so this joins them up. */
async function readMap({ url, source }: Script) {
  const name = /\/\/# sourceMappingURL=(\S+)/.exec(source)?.[1];
  return name && encodedMap(new FlattenMap(await readFile(new URL(name, url), 'utf8')));
}

async function report() {
  const output = join(root, 'coverage/report');
  const coverage = MCR({
    name: 'Terrain Lab coverage',
    baseDir: root,
    outputDir: output,
    cleanCache: true,
    logging: 'error',
    reports: ['v8', 'lcovonly', 'json-summary'],
    entryFilter: ({ url }) => !url.includes('/node_modules/') && /\/(lib|out\/_next)\//.test(url),
    // The build's source maps name files like `turbopack:///[project]/lib/water.ts`.
    sourcePath: path => decodeURIComponent(path).replace(/^.*\[project\]\//, ''),
    sourceFilter: path => inScope(path),
    // Files that no test loads count as uncovered.
    all: {
      dir: ['components', 'hooks', 'lib'].map(folder => join(root, folder)),
      transformer: async entry => {
        const { code, map } = await transformWithOxc(entry.source, fileURLToPath(entry.url));
        entry.source = code;
        entry.sourceMap = map;
      },
    },
  });
  await coverage.addFromDir(raw('unit'));
  for (const page of await readdir(raw('app'))) {
    const scripts = (JSON.parse(await readFile(join(raw('app'), page), 'utf8')) as Script[]).filter(({ url }) => url.endsWith('.js'));
    await coverage.add(await Promise.all(scripts.map(async script => ({ ...script, sourceMap: await readMap(script) }))));
  }
  const results = await coverage.generate();
  assert.ok(results, 'No coverage was collected');
  const summary = summarise(results.files);
  console.log(summary);
  await writeFile(join(root, 'coverage/summary.md'), summary);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
}

const parts = {
  async unit() {
    await rm(raw('unit'), { recursive: true, force: true });
    await mkdir(raw('unit'), { recursive: true });
    run(['--import', 'monocart-coverage-reports/register', '--test', 'tests/*.test.ts'], { NODE_V8_COVERAGE: raw('unit') });
  },
  /** Checks the site in `out/`, so build it first. */
  async app() {
    await rm(raw('app'), { recursive: true, force: true });
    run(['tools/check-app.ts'], { TERRAIN_LAB_COVERAGE: raw('app') });
  },
  report,
};

const [part] = process.argv.slice(2);
if (part === undefined) for (const step of Object.values(parts)) await step();
else if (part in parts) await parts[part as keyof typeof parts]();
else throw new Error('Usage: node tools/coverage.ts [unit|app|report]');
