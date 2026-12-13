import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';
import type { AxeResults } from 'axe-core';
import { createServer } from 'vite';

const existing = process.argv[2];
const server = existing ? undefined : await createServer({ server: { host: '127.0.0.1' } });
await server?.listen();
const origin = existing ?? server?.resolvedUrls?.local[0];
assert.ok(origin, 'Vite did not provide a local URL');
const destination = new URL('../docs/evidence/', import.meta.url);
await mkdir(destination, { recursive: true });

async function settle(page: Page) {
  await page.evaluate(() => new Promise<void>(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  ));
}

async function ready(page: Page, minimumViews = 2) {
  await page.waitForFunction(() => document.querySelector('#comparison')?.getAttribute('aria-busy') === 'false');
  const views = await page.locator('.panel canvas').count();
  assert.ok(views >= minimumViews, (await page.locator('#status').textContent()) ?? 'Expected the terrain to render');
  return views;
}

async function capture(page: Page, file: string) {
  await settle(page);
  await page.screenshot({ path: fileURLToPath(new URL(file, destination)), fullPage: true });
}

async function accessibility(page: Page, mode: string) {
  const axe = await page.evaluate(async () => {
    const runtime = window as unknown as { axe: { run: (options: { runOnly: string[] }) => Promise<AxeResults> } };
    return runtime.axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] });
  });
  assert.deepEqual(axe.violations.map(item => [item.id, item.nodes.map(node => node.target)]), [], mode);
}

try {
  await run(origin);
} finally {
  await server?.close();
}

async function run(origin: string) {
  const browser = await chromium.launch({
    executablePath: process.env.TERRAIN_LAB_CHROMIUM,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1480, height: 875 } });
    const errors: string[] = [];
    page.on('pageerror', error => { errors.push(error.message); });
    page.on('console', message => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.goto(origin);
    await page.getByRole('button', { name: 'Restoration', exact: true }).click();
    assert.equal(await ready(page, 1), 1);
    await page.waitForLoadState('networkidle');
    await page.addScriptTag({ path: fileURLToPath(import.meta.resolve('axe-core/axe.min.js')) });
    const counts = () => page.locator('.panel-metrics div:first-child dd').allTextContents();
    const terrain = page.getByLabel('Terrain', { exact: true });
    assert.equal(await terrain.inputValue(), 'valley');
    const valleyPlants = await counts();
    assert.equal(valleyPlants.length, 1);
    assert.ok(Number(valleyPlants[0].replaceAll(',', '')) > 100);
    await capture(page, '14-valley-overview.png');
    await accessibility(page, 'mountain valley WCAG AA rules');
    await page.getByRole('button', { name: 'Cliff detail' }).click();
    await capture(page, '15-valley-cliff.png');
    await page.getByRole('button', { name: 'Gameplay scale' }).click();
    await capture(page, '16-valley-lakeshore.png');
    await page.getByRole('button', { name: 'Recovering' }).click();
    assert.notDeepEqual(await counts(), valleyPlants);
    await page.getByRole('button', { name: 'Restored' }).click();
    assert.deepEqual(await counts(), valleyPlants);
    await page.getByRole('button', { name: 'Overview' }).click();
    await page.locator('#restoration').getByLabel('Seed', { exact: true }).selectOption('137');
    assert.equal(await ready(page, 1), 1);
    assert.notDeepEqual(await counts(), valleyPlants);
    await page.locator('#restoration').getByLabel('Seed', { exact: true }).selectOption('42');
    assert.equal(await ready(page, 1), 1);
    await terrain.selectOption('cliff');
    const views = await ready(page);
    const integrated = await counts();
    await capture(page, '09-integrated-restored.png');
    await accessibility(page, 'integrated terrain WCAG AA rules');
    await page.getByRole('button', { name: 'Cliff detail' }).click();
    await capture(page, '10-integrated-detail.png');
    await page.getByRole('checkbox', { name: 'Suitability overlay', exact: true }).check();
    await page.getByText('Cliff joins and chunk seam', { exact: true }).waitFor();
    await capture(page, '11-integrated-joins.png');
    await page.getByRole('checkbox', { name: 'Suitability overlay', exact: true }).uncheck();
    await page.getByRole('button', { name: 'Overview' }).click();
    await page.getByRole('button', { name: 'Recovering' }).click();
    await page.getByLabel('Patchy recovery').check();
    assert.notDeepEqual(await counts(), integrated);
    await capture(page, '12-integrated-patchy.png');
    await page.getByRole('button', { name: 'Restored' }).click();
    await terrain.selectOption('rolling');
    assert.equal(await ready(page), views);
    const full = await counts();
    assert.notDeepEqual(full, integrated);
    await page.getByRole('button', { name: 'Cliff detail' }).click();
    await capture(page, '13-rolling-detail.png');
    await page.getByRole('button', { name: 'Overview' }).click();
    assert.ok(full.every(value => Number(value.replaceAll(',', '')) > 100));
    await settle(page);
    const restoredCanvas = await page.locator('.panel canvas').first().evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
    await capture(page, '01-restored.png');
    await accessibility(page, 'restoration WCAG AA rules');

    await page.getByRole('button', { name: 'Barren' }).click();
    assert.deepEqual(await counts(), Array.from({ length: views }, () => '0'));
    await capture(page, '02-barren.png');
    const bareCanvas = await page.locator('.panel canvas').first().evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
    assert.notEqual(restoredCanvas, bareCanvas, 'Health changes the rendered scene');

    await page.getByRole('button', { name: 'Recovering' }).click();
    const recovering = await counts();
    assert.ok(recovering.every((value, index) =>
      value !== '0' && Number(value.replaceAll(',', '')) < Number(full[index].replaceAll(',', '')),
    ));
    await capture(page, '03-recovering.png');
    await page.getByLabel('Patchy recovery').check();
    assert.notDeepEqual(await counts(), recovering);
    await capture(page, '04-patchy.png');
    await page.getByRole('checkbox', { name: 'Suitability overlay', exact: true }).check();
    await page.getByText('Protected route', { exact: true }).waitFor();
    await capture(page, '05-suitability.png');

    await page.getByRole('button', { name: 'Restored' }).click();
    assert.deepEqual(await counts(), full);
    await page.getByRole('checkbox', { name: 'Suitability overlay', exact: true }).uncheck();
    await page.getByRole('button', { name: 'Gameplay scale' }).click();
    await settle(page);
    const cameras = page.locator('.panel canvas');
    const cameraImages = () => cameras.evaluateAll(canvases =>
      canvases.map(canvas => (canvas as HTMLCanvasElement).toDataURL()),
    );
    const gameplayBefore = await cameraImages();
    await cameras.first().press('ArrowRight');
    await settle(page);
    const gameplayAfter = await cameraImages();
    assert.ok(gameplayAfter.every((image, index) => image !== gameplayBefore[index]), 'A keyboard orbit moves all cameras');
    await page.getByRole('button', { name: 'Gameplay scale' }).click();
    await capture(page, '06-gameplay.png');

    await page.locator('#restoration').getByLabel('Seed', { exact: true }).selectOption('137');
    assert.equal(await ready(page), views);
    assert.notDeepEqual(await counts(), full);
    await page.getByRole('button', { name: 'Cliff geometry' }).click();
    await page.getByText(/2\.65 m minimum headroom/).waitFor();
    await page.locator('#cliff-view canvas[data-ready="true"]').waitFor();
    await capture(page, '07-cliff.png');
    await accessibility(page, 'cliff WCAG AA rules');
    const solid = await page.locator('#cliff-view canvas').evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
    await page.locator('#cliff').getByRole('checkbox', { name: 'Wireframe', exact: true }).check();
    await capture(page, '08-wireframe.png');
    const wireframe = await page.locator('#cliff-view canvas').evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
    assert.notEqual(wireframe, solid, 'Wireframe changes the rendered cliff');

    await page.getByRole('button', { name: 'Restoration', exact: true }).click();
    await page.setViewportSize({ width: 420, height: 880 });
    await settle(page);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await accessibility(page, 'mobile WCAG AA rules');
    assert.deepEqual(errors, []);
    console.log(`Captured 16 views and verified the valley and ${views}-panel comparisons, both seeds, controls and desktop/mobile AXE checks.`);
  } finally {
    await browser.close();
  }
}
