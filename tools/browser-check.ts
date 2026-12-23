import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { AxeResults } from 'axe-core';
import { chromium, type Page } from 'playwright';
import { createServer, type InlineConfig } from 'vite';

export interface PageCheck {
  page: Page;
  /** Reloads through this keep the coverage recorded so far; the browser would otherwise drop it. */
  reload: () => Promise<void>;
  axes: (mode: string) => Promise<void>;
  /** Waits for a message in the page's status line. */
  status: (text: RegExp) => Promise<void>;
  /** Clicks a button that downloads a file, and reads the file. */
  download: (button: string) => Promise<Buffer>;
  settle: () => Promise<void>;
}

/** Drives a page in Chromium, on its own Vite server unless `existing` is given, and fails on any logged error. */
export async function checkPage(options: { server: InlineConfig; status: string; existing?: string },
  check: (tools: PageCheck) => Promise<void>) {
  const server = options.existing ? undefined : await createServer(options.server);
  await server?.listen();
  try {
    const origin = options.existing ?? server?.resolvedUrls?.local[0];
    assert.ok(origin);
    const browser = await chromium.launch({ executablePath: process.env.TERRAIN_LAB_CHROMIUM,
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    try {
      const page = await browser.newPage({ viewport: { width: 1480, height: 950 }, acceptDownloads: true });
      page.setDefaultTimeout(15_000);
      const errors: string[] = [];
      page.on('pageerror', error => { errors.push(error.message); });
      page.on('console', item => { if (item.type() === 'error') errors.push(item.text()); });
      const coverage = server && await recordCoverage(page, origin, server.config.root);
      await page.goto(origin);
      await check({
        page,
        async reload() {
          await coverage?.stop();
          await coverage?.start();
          await page.reload();
        },
        axes: mode => axes(page, mode),
        status: text => page.locator(options.status).getByText(text).waitFor(),
        async download(name) {
          const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name, exact: true }).click()]);
          return readFile(await file.path());
        },
        settle: () => page.evaluate(() =>
          new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))),
      });
      assert.deepEqual(errors, []);
      await coverage?.stop();
    } finally {
      await browser.close();
    }
  } finally {
    await server?.close();
  }
}

async function axes(page: Page, mode: string) {
  if (!await page.evaluate(() => 'axe' in window))
    await page.addScriptTag({ path: fileURLToPath(import.meta.resolve('axe-core/axe.min.js')) });
  const violations = await page.evaluate(async () => {
    const runtime = window as unknown as { axe: { run: (options: { runOnly: string[] }) => Promise<AxeResults> } };
    return (await runtime.axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] })).violations
      .map(item => [item.id, item.nodes.map(node => node.target)]);
  });
  assert.deepEqual(violations, [], mode);
}

/** tools/coverage.ts names the folder that collects what a check runs in the browser. */
async function recordCoverage(page: Page, origin: string, root: string) {
  const folder = process.env.TERRAIN_LAB_COVERAGE;
  if (!folder) return;
  const repository = new URL('..', import.meta.url).href;
  let parts = 0;
  const start = () => page.coverage.startJSCoverage();
  await start();
  return {
    start,
    async stop() {
      // File URLs let the report merge these scripts with the same files run by the unit tests.
      const scripts = (await page.coverage.stopJSCoverage()).flatMap(script => {
        if (!script.url.startsWith(origin)) return [];
        const path = decodeURIComponent(new URL(script.url).pathname);
        // Vite serves files from outside its root by absolute path.
        const url = pathToFileURL(path.startsWith('/@fs/') ? resolve('/', path.slice(5)) : join(root, path)).href;
        return url.startsWith(repository) && !url.includes('/node_modules/') && url.endsWith('.ts') ? [{ ...script, url }] : [];
      });
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, `page-${++parts}.json`), JSON.stringify(scripts));
    },
  };
}
