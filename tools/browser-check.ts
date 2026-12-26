import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AxeResults } from 'axe-core';
import { chromium, type Page } from 'playwright';
import { serveSite } from './serve.ts';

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

/** Drives the built site in Chromium, or the one at `existing`, and fails on any logged error. */
export async function checkPage(options: { status: string; existing?: string }, check: (tools: PageCheck) => Promise<void>) {
  const site = options.existing ? undefined : await serveSite();
  try {
    const origin = options.existing ?? site!.url;
    const browser = await chromium.launch({ executablePath: process.env.TERRAIN_LAB_CHROMIUM,
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    try {
      const page = await browser.newPage({ viewport: { width: 1480, height: 950 }, acceptDownloads: true });
      page.setDefaultTimeout(15_000);
      const errors: string[] = [];
      page.on('pageerror', error => { errors.push(error.message); });
      page.on('console', item => { if (item.type() === 'error') errors.push(item.text()); });
      const coverage = site && await recordCoverage(page, origin);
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
    await site?.close();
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
async function recordCoverage(page: Page, origin: string) {
  const folder = process.env.TERRAIN_LAB_COVERAGE;
  if (!folder) return;
  let parts = 0;
  const start = () => page.coverage.startJSCoverage();
  await start();
  return {
    start,
    async stop() {
      const scripts = (await page.coverage.stopJSCoverage()).filter(script => script.url.startsWith(origin));
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, `page-${++parts}.json`), JSON.stringify(scripts.map(script => ({
        // A file address lets the report find each script's source map beside it.
        ...script, url: new URL(`../out/${script.url.slice(origin.length) || 'index.html'}`, import.meta.url).href,
      }))));
    },
  };
}
