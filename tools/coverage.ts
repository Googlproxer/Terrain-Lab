import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, matchesGlob } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MCR, type CoverageFile } from 'monocart-coverage-reports';
import { transformWithOxc } from 'vite';

// Runs the unit tests and the editor check, then reports on both. CI runs each part as its own step.
const root = fileURLToPath(new URL('..', import.meta.url));
const unit = join(root, 'coverage/raw/unit');
const editor = join(root, 'coverage/raw/editor');
const metrics = ['lines', 'statements', 'functions', 'branches'] as const;
const areas = [
  { name: 'Terrain Lab', includes: ['src/**/*.ts', 'shared/**/*.ts'] },
  { name: 'Map authoring', includes: ['authoring/**/*.ts'] },
  { name: 'Tools', includes: ['tools/**/*.ts'] },
];
// Build settings, this report, and the scripts that need a browser or a separate checkout.
const excluded = ['authoring/vite.config.ts', 'authoring/dist/**', 'tools/coverage.ts', 'tools/check-editor.ts',
  'tools/capture.ts', 'tools/seedrock.ts'];

const matches = (path: string, globs: string[]) => globs.some(glob => matchesGlob(path, glob));
const inScope = (path: string) => !matches(path, excluded) && areas.some(area => matches(path, area.includes));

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

async function report() {
  const output = join(root, 'coverage/report');
  const coverage = MCR({
    name: 'Terrain Lab coverage',
    baseDir: root,
    outputDir: output,
    cleanCache: true,
    logging: 'error',
    reports: ['v8', 'lcovonly', 'json-summary'],
    entryFilter: ({ url }) => !url.includes('/node_modules/') && /\/(src|shared|authoring|tools)\//.test(url),
    // Vite serves each module on its own, with a source map that names only the file.
    sourcePath: (path, { distFile }) => distFile ?? path,
    outputFilter: ({ sourcePath }) => inScope(sourcePath),
    // Files that no test loads count as uncovered.
    all: {
      dir: ['src', 'shared', 'authoring', 'tools'].map(folder => join(root, folder)),
      filter: path => path.endsWith('.ts'),
      transformer: async entry => {
        const { code, map } = await transformWithOxc(entry.source, fileURLToPath(entry.url));
        entry.source = code;
        entry.sourceMap = map;
      },
    },
  });
  await coverage.addFromDir(unit);
  for (const page of ['before-reload', 'after-reload'])
    await coverage.add(JSON.parse(await readFile(join(editor, `${page}.json`), 'utf8')));
  const results = await coverage.generate();
  assert.ok(results, 'No coverage was collected');
  const summary = summarise(results.files);
  console.log(summary);
  await writeFile(join(root, 'coverage/summary.md'), summary);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
}

const parts = {
  async unit() {
    await rm(unit, { recursive: true, force: true });
    await mkdir(unit, { recursive: true });
    run(['--import', 'monocart-coverage-reports/register', '--test', 'tests/*.test.ts'], { NODE_V8_COVERAGE: unit });
  },
  async editor() {
    await rm(editor, { recursive: true, force: true });
    run(['tools/check-editor.ts'], { TERRAIN_LAB_COVERAGE: editor });
  },
  report,
};

const [part] = process.argv.slice(2);
if (part === undefined) for (const step of Object.values(parts)) await step();
else if (part in parts) await parts[part as keyof typeof parts]();
else throw new Error('Usage: node tools/coverage.ts [unit|editor|report]');
