import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';
import type { AxeResults } from 'axe-core';
import { createServer } from 'vite';
import { newProject, parseProject } from '../src/authoring/project.ts';
import { verticalHits } from './inspect-replacement.ts';

const existing = process.argv[2];
const server = existing ? undefined : await createServer({ server: { host: '127.0.0.1' } });
await server?.listen();
const origin = existing ?? server?.resolvedUrls?.local[0];
assert.ok(origin);
// tools/coverage.ts sets this to collect what the editor runs in the browser.
const coverage = process.env.TERRAIN_LAB_COVERAGE;
const projectDigest = (text: string) => createHash('sha256').update(JSON.stringify(parseProject(text))).digest('hex');

async function axes(page: Page, mode: string) {
  const violations = await page.evaluate(async () => {
    const runtime = window as unknown as { axe: { run: (options: { runOnly: string[] }) => Promise<AxeResults> } };
    return (await runtime.axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] })).violations
      .map(item => [item.id, item.nodes.map(node => node.target)]);
  });
  assert.deepEqual(violations, [], mode);
}

async function settle(page: Page) {
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

async function recordCoverage(page: Page, name: string) {
  if (!coverage) return;
  // File URLs let the report merge these scripts with the same files run by the unit tests.
  const scripts = (await page.coverage.stopJSCoverage()).flatMap(script => {
    const path = script.url.startsWith(origin!) ? new URL(script.url).pathname : '';
    return /^\/(src|shared)\/.+\.ts$/.test(path) ? [{ ...script, url: new URL(`..${path}`, import.meta.url).href }] : [];
  });
  await mkdir(coverage, { recursive: true });
  await writeFile(join(coverage, `${name}.json`), JSON.stringify(scripts));
}

try {
  const browser = await chromium.launch({ executablePath: process.env.TERRAIN_LAB_CHROMIUM,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1480, height: 950 }, acceptDownloads: true });
    const errors: string[] = [];
    page.on('pageerror', error => { errors.push(error.message); });
    page.on('console', item => { if (item.type() === 'error') errors.push(item.text()); });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const canvas = page.locator('#author-canvas');
    const status = page.locator('#author-status');
    const wait = (text: RegExp) => status.getByText(text).waitFor();
    const selection = page.getByLabel('Stroke', { exact: true });
    async function saved() {
      const [download] = await Promise.all([page.waitForEvent('download'), button('Save project').click()]);
      return readFile(await download.path(), 'utf8');
    }
    async function drag(from: [number, number], to: [number, number]) {
      await page.mouse.move(...from);
      await page.mouse.down();
      await page.mouse.move(...to, { steps: 18 });
      await page.mouse.up();
      await settle(page);
    }
    if (coverage) await page.coverage.startJSCoverage();
    await page.goto(origin);
    await wait(/Ready to paint/);
    await page.addScriptTag({ path: fileURLToPath(import.meta.resolve('axe-core/axe.min.js')) });
    await axes(page, 'new terrain desktop');
    await button('Top down').click();
    await settle(page);
    const box = await canvas.boundingBox();
    assert.ok(box);
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    const flat = await canvas.evaluate(canvas => (canvas as HTMLCanvasElement).toDataURL());
    await drag([x - 150, y - 60], [x + 146, y - 26]);
    await wait(/raise stroke applied/i);
    const raised = parseProject(await saved());
    assert.ok(Math.max(...raised.heights) > 1);
    assert.notEqual(await canvas.evaluate(canvas => (canvas as HTMLCanvasElement).toDataURL()), flat);
    await button('Undo').click();
    assert.ok(parseProject(await saved()).heights.every(height => height === 0));
    await button('Redo').click();
    assert.deepEqual(parseProject(await saved()).heights, raised.heights);

    await button('Lower').click();
    await canvas.focus();
    await canvas.press('ArrowDown');
    await canvas.press('Space');
    await wait(/lower stroke applied/i);
    await button('Flatten').click();
    await page.getByLabel('Flatten to (m)', { exact: true }).fill('6');
    await drag([x - 125, y - 48], [x + 103, y - 38]);
    await wait(/flatten stroke applied/i);
    await button('Smooth').click();
    await drag([x - 122, y - 48], [x + 95, y - 39]);
    await wait(/smooth stroke applied/i);

    await button('Paint cliff').click();
    await drag([x - 125, y - 4], [x + 136, y + 12]);
    await wait(/Cliff 1 added/);
    assert.equal(await selection.inputValue(), '1');
    const cliff = parseProject(await saved()).cliffs[0];
    await page.getByLabel('Height (m)', { exact: true }).fill('16');
    await page.getByLabel('Angle (°)', { exact: true }).fill('82');
    await page.getByLabel('Drop side', { exact: true }).selectOption('left');
    await page.getByLabel('Crest', { exact: true }).selectOption('stepped');
    const adjusted = parseProject(await saved()).cliffs[0];
    assert.deepEqual([adjusted.height, adjusted.angle, adjusted.side, adjusted.crest], [16, 82, 'left', 'stepped']);
    assert.deepEqual(adjusted.points, cliff.points);
    await canvas.focus();
    await canvas.press('Shift+ArrowUp');
    await wait(/Cliff 1 moved/);
    const moved = parseProject(await saved());
    assert.deepEqual(moved.cliffs[0].points,
      cliff.points.map(([px, pz]) => [px, Math.round((pz + 2) * 100) / 100]));
    await drag([x + 5, y - 3], [x + 26, y + 17]);
    await wait(/Cliff 1 reshaped/);
    const final = await saved();
    assert.notDeepEqual(parseProject(final).cliffs[0].points, moved.cliffs[0].points);

    const [exported] = await Promise.all([page.waitForEvent('download'), button('Export terrain').click()]);
    const baked = JSON.parse(await readFile(await exported.path(), 'utf8'));
    assert.equal(baked.format, 'terrain-lab-surface');
    assert.ok(baked.surface.indices.length > 8192 * 3);
    assert.ok(baked.surface.rock.some((amount: number) => amount > 0.75));

    await button('Perspective').click();
    await settle(page);
    await page.mouse.move(x - 180, y);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(x + 213, y + 5, { steps: 24 });
    await page.mouse.up({ button: 'right' });
    await settle(page);
    const output = new URL('../docs/evidence/', import.meta.url);
    await mkdir(output, { recursive: true });
    await page.screenshot({ path: fileURLToPath(new URL('17-terrain-editor.png', output)), fullPage: true });
    // The browser drops what the first page ran once it reloads.
    await recordCoverage(page, 'before-reload');
    if (coverage) await page.coverage.startJSCoverage();
    await page.reload();
    await wait(/Local draft restored/);
    assert.equal(projectDigest(await saved()), projectDigest(final));
    await page.addScriptTag({ path: fileURLToPath(import.meta.resolve('axe-core/axe.min.js')) });
    await button('New terrain').click();
    await axes(page, 'new terrain dialog');
    await button('Create terrain').click();
    await wait(/New terrain created/);
    assert.equal(parseProject(await saved()).cliffs.length, 0);
    await page.locator('#project-file').setInputFiles({ name: 'painted.json', mimeType: 'application/json', buffer: Buffer.from(final) });
    await wait(/Opened painted.json/);
    assert.equal(projectDigest(await saved()), projectDigest(final));
    await page.locator('#project-file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
    await wait(/not a supported Terrain Lab project/);
    assert.equal(projectDigest(await saved()), projectDigest(final));
    await button('Generate terrain').click();
    await axes(page, 'generate terrain dialog');
    await page.getByLabel('Landscape', { exact: true }).selectOption('terraces');
    await page.getByLabel('Size', { exact: true }).selectOption('192');
    await page.getByRole('spinbutton', { name: 'Seed', exact: true }).fill('137');
    await button('Generate').click();
    await wait(/Generated terraced plateau · seed 137/);
    const generated = parseProject(await saved());
    assert.equal(generated.size, 192);
    assert.equal(generated.cliffs.length, 0);
    assert.ok(Math.max(...generated.heights) >= 32);
    await button('Raise').click();
    await canvas.focus();
    await canvas.press('ArrowUp');
    await canvas.press('Space');
    await wait(/raise stroke applied/i);
    assert.notDeepEqual(parseProject(await saved()).heights, generated.heights);
    await button('Undo').click();
    await settle(page);
    await page.screenshot({ path: fileURLToPath(new URL('18-generated-terrain.png', output)), fullPage: true });
    await button('Undo').click();
    assert.equal(projectDigest(await saved()), projectDigest(final));

    const plateau = newProject(192);
    const width = plateau.size / plateau.spacing + 1;
    plateau.heights = plateau.heights.map((_, i) =>
      14 * Math.max(0, Math.min(1, (Math.floor(i / width) * plateau.spacing - 80) / 16)));
    await page.locator('#project-file').setInputFiles({
      name: 'plateau.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(plateau)),
    });
    await wait(/Opened plateau.json/);
    await button('Paint cliff').click();
    await page.getByLabel('Height (m)', { exact: true }).fill('14');
    await canvas.focus();
    for (let step = 0; step < 16; step++) await canvas.press('ArrowLeft');
    await canvas.press('Space');
    for (let step = 0; step < 32; step++) await canvas.press('ArrowRight');
    await canvas.press('Space');
    await canvas.press('Enter');
    await wait(/Cliff 1 added/);
    const [plateauDownload] = await Promise.all([page.waitForEvent('download'), button('Export terrain').click()]);
    const { surface } = JSON.parse(await readFile(await plateauDownload.path(), 'utf8'));
    assert.equal(verticalHits(surface, 96, 96)[0], 14);
    assert.ok(verticalHits(surface, 96, 94)[0] < 0.25);
    assert.ok(surface.positions.every((value: number, i: number) => i % 3 !== 1 || value >= -1e-8));
    await page.setViewportSize({ width: 420, height: 920 });
    await settle(page);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await axes(page, 'editor mobile');
    assert.deepEqual(errors, []);
    await recordCoverage(page, 'after-reload');
    console.log('Verified height brushes, cliff editing and plateau fit, generation, undo/redo, files, export and accessibility.');
  } finally {
    await browser.close();
  }
} finally {
  await server?.close();
}
