import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportLayout, fromBake, labels, markerKinds, parseProject, sample, type MarkerKind, type Project } from '../authoring/project.ts';
import { treeAreaAt } from '../authoring/trees.ts';
import { maxWaterBodies } from '../authoring/water.ts';
import type { GroundPoint } from '../shared/heightfield.ts';
import { checkPage } from './browser-check.ts';

const file = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));

/** A 128 m map: open ground at 10 m, two separate 24 m wide hollows and a hill in the north-east. */
function testMap(): Project {
  const columns = 64, rows = 64;
  const heights = Array.from({ length: (columns + 1) * (rows + 1) }, (_, i) => {
    const x = i % (columns + 1) * 2, z = Math.floor(i / (columns + 1)) * 2;
    if (z >= 20 && z <= 44 && x >= 20 && x <= 44) return 2;
    if (z >= 20 && z <= 44 && x >= 80 && x <= 104) return 4;
    return x >= 100 && z >= 96 ? 30 : 10;
  });
  return fromBake({ columns, rows, low: -20, high: 60, heights: [] }, heights, 'test-map', 'Test map');
}
const hollow: GroundPoint = [33, 33], otherHollow: GroundPoint = [93, 33];

await checkPage({
  // Leaves the usual port free for `npm run author`.
  server: { configFile: file('authoring/vite.config.ts'), server: { port: 4331, strictPort: false } },
  status: '#status', existing: process.argv[2],
}, async ({ page, reload, axes, status, download, settle }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const canvas = page.locator('#terrain-map'), readout = page.locator('#readout');
  const markers = page.locator('#markers button'), waterBodies = page.locator('#water-list button');
  const saved = async () => parseProject((await download('Save project')).toString());
  const picture = async () => { await settle(); return canvas.evaluate(node => (node as HTMLCanvasElement).toDataURL()); };

  /** Where a map position is on screen while the whole map fits the view. */
  async function screen([x, z]: GroundPoint, sizeM = 128) {
    const box = await canvas.boundingBox();
    assert.ok(box);
    const scale = (Math.min(box.width, box.height) - 36) / sizeM;
    return [box.x + box.width / 2 + (x - sizeM / 2) * scale, box.y + box.height / 2 - (z - sizeM / 2) * scale] as const;
  }
  const click = async (point: GroundPoint) => { await page.mouse.click(...await screen(point)); await settle(); };
  async function press(from: GroundPoint, to: GroundPoint) {
    await page.mouse.move(...await screen(from));
    await page.mouse.down();
    await page.mouse.move(...await screen(to), { steps: 12 });
    await settle();
  }
  async function drag(from: GroundPoint, to: GroundPoint) {
    await press(from, to);
    await page.mouse.up();
    await settle();
  }
  /** Sets a field the way typing and leaving it does. */
  async function enter(name: string, value: string) {
    await field(name).fill(value);
    await field(name).blur();
  }
  const open = async (text: string) => page.locator('#project-file')
    .setInputFiles({ name: 'map.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  async function openMap(project: Project) {
    await open(JSON.stringify(project));
    await page.locator('#map-name').getByText(project.source, { exact: true }).waitFor();
    await status(/Project opened/);
  }

  // A first visit opens the bundled map.
  await status(/Fernwater ready for authoring/);
  assert.equal(await page.locator('#summary').textContent(), '256 × 256 m / 2 m samples');
  assert.equal(await markers.count(), 3);
  await waterBodies.getByText('Fernwater Lake').waitFor();
  await axes('Fernwater');
  const fernwater = await saved();
  assert.deepEqual(fernwater.heights, fernwater.base);

  // Heights.
  await openMap(testMap());
  assert.deepEqual(await saved(), testMap());
  await button('Undo').click();
  await status(/Edit undone/);
  assert.equal((await saved()).source, 'Fernwater Basin', 'undo brings back the previous map');
  await button('Redo').click();
  await status(/Edit redone/);

  await button('Raise').click();
  await drag([50, 60], [80, 60]);
  await status(/Raise stroke applied/);
  const raised = await saved();
  for (const x of [50, 66, 80]) assert.ok(sample(raised, [x, 60]) > 10.5, `raised at ${x} m`);
  assert.equal(sample(raised, [66, 80]), 10);
  await button('Undo').click();
  assert.deepEqual((await saved()).heights, testMap().heights);
  await button('Redo').click();
  assert.deepEqual((await saved()).heights, raised.heights);

  await canvas.focus();
  await button('Lower').click();
  await field('Brush radius').fill('4');
  await field('Strength').fill('2');
  assert.equal(await page.locator('#radius-value').textContent(), '4 m');
  await click([20, 80]);
  await status(/Lower stroke applied/);
  assert.equal(sample(await saved(), [20, 80]), 8);
  await button('Smooth').click();
  await click([20, 80]);
  await status(/Smooth stroke applied/);
  assert.ok(sample(await saved(), [20, 80]) > 8);

  await button('Sample elevation').click();
  await status(/sample an elevation/);
  await click([116, 116]);
  await status(/Flatten height set to 30.00 m/);
  await field('Brush radius').fill('8');
  for (let i = 0; i < 20; i++) await click([20, 100]);
  assert.ok(Math.abs(sample(await saved(), [20, 100]) - 30) < .01);
  await field('Flatten to (m)').fill('');
  await click([20, 60]);
  await status(/Enter a target elevation/);
  assert.equal(sample(await saved(), [20, 60]), 10);

  // The browser can interrupt a stroke, such as when a touch becomes a system gesture.
  await button('Raise').click();
  const beforeCancel = await saved();
  await press([60, 100], [70, 100]);
  await canvas.dispatchEvent('pointercancel');
  await page.mouse.up();
  assert.deepEqual((await saved()).heights, beforeCancel.heights);

  // Trees.
  await openMap(testMap());
  const tree = (project: Project, x: number, z: number) => treeAreaAt(project, [x, z]).tool;
  await field('Tree brush radius').fill('6');
  await button('Forest').click();
  await status(/Drag to paint dense forest/);
  await drag([20, 70], [110, 70]);
  await status(/Dense forest painted/);
  await button('Meadow').click();
  await drag([50, 70], [64, 70]);
  await status(/Meadow painted/);
  await button('Path').click();
  await drag([80, 70], [94, 70]);
  await status(/Thinned path painted/);
  await page.mouse.move(...await screen([87, 70]));
  await settle();
  assert.match(await readout.textContent() ?? '', /X 8[67]\.\d m +Z (69|70)\.\d m +Elevation 10\.00 m +Trees Thinned path/);
  await button('Erase').click();
  await status(/Drag to erase/);
  await drag([20, 70], [30, 70]);
  await status(/Tree areas erased/);
  const planted = await saved();
  assert.deepEqual([24, 40, 57, 72, 87, 105].map(x => tree(planted, x, 70)),
    ['unpaint', 'forest', 'meadow', 'forest', 'path', 'forest']);
  await page.mouse.move(5, 5);
  const withTrees = await picture();
  await field('Tree areas').uncheck();
  assert.notEqual(await picture(), withTrees);
  await field('Tree areas').check();
  assert.equal(await picture(), withTrees);

  // View.
  await button('Raise').click();
  await field('Strength').fill('3');
  await click([64, 100]);
  await button('Select').click();
  await status(/Click a pin to select it/);
  await page.mouse.move(...await screen([64, 100]));
  await settle();
  assert.match(await readout.textContent() ?? '', /Elevation 1[23]\.\d\d m/);
  await field('Original elevation').check();
  await page.mouse.move(...await screen([64, 100]));
  await settle();
  assert.match(await readout.textContent() ?? '', /Elevation 10\.00 m/);
  await field('Original elevation').uncheck();
  await page.mouse.move(5, 5);
  const withContours = await picture();
  await field('5 m contours').uncheck();
  assert.notEqual(await picture(), withContours);
  await field('5 m contours').check();
  await button('Zoom in').click();
  assert.notEqual(await picture(), withContours);
  await button('Zoom out').click();
  assert.equal(await picture(), withContours);

  const corner = await screen([20, 20]);
  await page.mouse.move(...corner);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -100);
  await settle();
  assert.match(await readout.textContent() ?? '', /X (19|20)\.\d m +Z (19|20)\.\d m/, 'the wheel zooms around the cursor');
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(corner[0] + 100, corner[1]);
  await page.mouse.up({ button: 'right' });
  await page.mouse.move(...corner);
  await settle();
  const pannedX = Number(/X ([\d.]+)/.exec(await readout.textContent() ?? '')?.[1]);
  assert.ok(pannedX < 15, `right-drag pans the map (${pannedX})`);
  await button('Fit').click();
  await page.mouse.move(5, 5);
  assert.equal(await picture(), withContours);

  // Spawn and deposits.
  await openMap(testMap());
  await page.getByRole('button', { name: 'Scrapworks layout' }).click();
  await status(/Place a player spawn before exporting/);
  await button('Place spawn').click();
  await click([60, 60]);
  await status(/Player spawn placed/);
  const deposits = (Object.keys(markerKinds) as MarkerKind[]).filter(kind => kind !== 'spawn');
  for (const [index, kind] of deposits.entries()) {
    await page.locator(`[data-tool="${kind}"]`).click();
    await status(new RegExp(`Click the map to place ${labels[kind].toLowerCase()}`));
    await click([13 + index * 14, 81]);
    await status(new RegExp(`${labels[kind]} placed`));
  }
  assert.deepEqual((await saved()).markers.map(({ kind, x, z }) => [kind, x, z]).slice(1),
    deposits.map((kind, index) => [kind, 13 + index * 14, 81]));

  await button('Select').click();
  await click([28, 82]);
  assert.equal(await page.locator('#marker-position').textContent(), 'X 27 m / Z 81 m from map origin');
  await enter('Quantity', '2500');
  await status(/Deposit quantity updated/);
  await enter('Quantity', '1.5');
  await status(/positive whole number/);
  assert.equal(await field('Quantity').inputValue(), '2500');
  await button('Move').click();
  await status(/Click the new marker location/);
  await click([27, 101]);
  await status(/Coal deposit moved/);
  await drag([28, 102], [48, 102]);
  await status(/Coal deposit moved/);
  const coal = async () => (await saved()).markers.find(marker => marker.kind === 'coal');
  assert.deepEqual(await coal(), { id: 'coal-1', kind: 'coal', x: 47, z: 101, quantity: 2500 });
  await press([48, 102], [70, 102]);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.equal((await coal())?.x, 47, 'Escape puts a dragged pin back');
  await press([48, 102], [70, 102]);
  await canvas.dispatchEvent('pointercancel', { pointerId: 1 });
  await page.mouse.up();
  assert.equal((await coal())?.x, 47);
  await click([48, 102]);
  await button('Move').click();
  await click([47, 101]);
  assert.equal(await button('Select').getAttribute('aria-pressed'), 'true', 'moving a pin nowhere changes nothing');

  // Placement problems.
  const note = page.locator('#placement-note'), review = page.locator('#layout-review');
  assert.equal(await note.textContent(), 'No issues on the current preview');
  assert.equal(await review.isVisible(), false);
  await drag([48, 102], [15, 83]);
  await status(/Coal deposit\. Overlaps another deposit/);
  assert.equal(await review.textContent(), '2 markers need a placement review.');
  await drag([17, 85], [102, 112]);
  await status(/Ground exceeds 10°/);
  assert.equal(await review.textContent(), '1 marker needs a placement review.');
  await axes('selected deposit');
  await button('Remove').click();
  await status(/Marker removed/);
  assert.equal(await coal(), undefined);
  assert.equal(await review.isVisible(), false);

  // Lakes.
  await button('Add water body').click();
  await status(/Click the basin floor/);
  await click(hollow);
  await status(/Water body added/);
  assert.equal(await field('Water level (m)').inputValue(), '3');
  assert.match(await page.locator('#water-note').textContent() ?? '', /^\d+ m² at this level$/);
  await enter('Water level (m)', '6.5');
  await status(/Water level updated/);
  await enter('Water level (m)', '');
  await status(/Enter an elevation for this water body/);
  await enter('Name', 'Mill pond');
  await status(/Water body renamed/);
  await enter('Name', ' ');
  await status(/Enter a name for this water body/);
  assert.equal(await field('Name').inputValue(), 'Mill pond');
  await button('Add water body').click();
  await click(otherHollow);
  await enter('Water level (m)', '3');
  await page.locator('#water-note').getByText(/Raise the level/).waitFor();
  await enter('Water level (m)', '7');
  await button('Move pin').click();
  await status(/new basin floor location/);
  await click([39, 39]);
  await status(/Water pin moved/);
  await page.locator('#water-note').getByText(/Overlaps Mill pond/).waitFor();
  await drag([39, 39], [87, 39]);
  await status(/Water pin moved/);
  const wet = await saved();
  assert.deepEqual(wet.waterBodies, [
    { id: 'lake-1', name: 'Mill pond', x: 33, z: 33, levelM: 6.5 },
    { id: 'lake-2', name: 'Lake 2', x: 87, z: 39, levelM: 7 },
  ]);
  await markers.getByText('Player spawn').click();
  await drag([60, 60], hollow);
  await status(/Player spawn\. In a water body/);
  await button('Undo').click();
  await waterBodies.getByText('Lake 2').click();
  await axes('selected lake');

  // Map check. The test map has no spawn at first, then one with everything it needs but far resources.
  const summary = page.locator('#check-summary'), rule = (id: string) => page.locator(`[data-check="${id}"]`);
  const ruleState = (id: string, text: RegExp) => rule(id).getByText(text).waitFor();
  const wetMap = await saved();
  await openMap(testMap());
  await ruleState('start-zone', /Place a spawn to check this/);
  assert.equal(await page.locator('#check-rows > li').count(), 8);
  await button('Place spawn').click();
  await click([60, 60]);
  await ruleState('start-zone', /No scrap or water within 130 m/);
  await page.locator('[data-tool="scrap"]').click();
  await click([50, 70]);
  await button('Add water body').click();
  await click(hollow);
  await enter('Water level (m)', '8');
  await ruleState('start-zone', /Scrap, water and [\d,]+ m² of level ground/);
  await ruleState('garden', /Right beside the spawn|Nearest is \d+ m from the spawn/);
  await page.locator('[data-tool="tourmaline"]').click();
  await click([70, 80]);
  await ruleState('used', /Nothing uses tourmaline yet/);
  await summary.getByText(/^Map check: \d of 8 pass$/).waitFor();
  await summary.click();
  await page.mouse.move(5, 5);
  const unmarked = await picture();
  await rule('used').click();
  assert.equal(await rule('used').getAttribute('aria-pressed'), 'true');
  assert.notEqual(await picture(), unmarked, 'the map shows where a rule fails');
  await axes('marked rule');
  await rule('used').click();
  assert.equal(await picture(), unmarked);
  await button('Undo').click();
  await ruleState('used', /The game uses or will use them all/);
  await button('Redo').click();
  await ruleState('used', /Nothing uses tourmaline yet/);

  // A rule on a zoomed map brings its places into view.
  await page.mouse.move(...await screen([10, 10]));
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -100);
  await rule('used').click();
  await settle();
  const frame = await canvas.boundingBox();
  assert.ok(frame);
  await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2);
  await settle();
  assert.match(await readout.textContent() ?? '', /^X (69|70|71|72)\.\d m +Z (79|80|81|82)\.\d m/);
  await rule('used').click();
  await button('Fit').click();

  // Planning views.
  const planReadout = page.locator('#plan-readout'), planView = field('Colour by');
  await page.mouse.move(...await screen([60, 90]));
  await settle();
  assert.match(await planReadout.textContent() ?? '', /^From spawn: on foot (28|30|32) m, (9|10|11) s, buggy [23] s +Water \d+ m$/);
  await page.mouse.move(5, 5);
  const pictures = new Set([await picture()]);
  for (const view of ['Distance on foot', 'Time by buggy', 'Regions', 'Level ground', 'Highland', 'Distance to water']) {
    await planView.selectOption(view);
    pictures.add(await picture());
    assert.equal(await page.locator('#plan-key').isVisible(), true);
    if (view === 'Distance on foot') await axes('planning view');
  }
  assert.equal(pictures.size, 7, 'every view looks different');
  await planView.selectOption('Terrain only');
  assert.ok(pictures.has(await picture()));

  // Garden preview.
  const garden = page.locator('#garden-facts');
  assert.equal(await button('Remove garden').isDisabled(), true);
  await button('Place garden').click();
  await status(/Click or drag on the map to move the garden/);
  await garden.getByText(/Restores [\d,]+ m² of land, 100% of its reach/).waitFor();
  await button('Fit').click();
  await click([33, 33]);
  await garden.getByText(/The ground is too wet or steep for the building/).waitFor();
  await drag([33, 33], [70, 40]);
  await garden.getByText(/The building fits here/).waitFor();
  const small = await garden.textContent();
  await field('Greenhouse').selectOption('Heated greenhouse, 24 m');
  assert.notEqual(await garden.textContent(), small);
  await button('Zoom to it').click();
  await axes('garden preview');
  await button('Fit').click();
  await button('Remove garden').click();
  await status(/Garden preview removed/);
  assert.equal((await saved()).markers.length, 3, 'the preview is not part of the map');
  await openMap(wetMap);
  await waterBodies.getByText('Lake 2').click();

  // Exports.
  assert.equal(await field('Scrapworks map ID').inputValue(), 'test-map');
  await enter('Scrapworks map ID', 'Not Valid');
  await status(/Use lowercase letters/);
  await enter('Scrapworks map ID', 'finished-map');
  await status(/Map ID updated/);
  const finished = await saved();
  assert.equal(finished.worldId, 'finished-map');
  assert.deepEqual(JSON.parse((await download('Scrapworks layout JSON')).toString()), exportLayout(finished));
  const exr = await download('Elevation changes EXR');
  assert.equal(exr.readUInt32LE(0), 20000630);
  assert.ok(exr.length > 65 * 65 * 4);
  await button('Remove').click();
  await status(/Water body removed/);
  assert.equal(await waterBodies.count(), 1);

  // Keyboard only.
  await openMap(testMap());
  await button('Raise').click();
  await canvas.focus();
  for (let i = 0; i < 4; i++) await canvas.press('ArrowRight');
  for (const key of ['ArrowUp', 'ArrowUp', 'ArrowLeft', 'ArrowDown']) await canvas.press(key);
  await canvas.press('Enter');
  await status(/Raise stroke applied/);
  assert.ok(sample(await saved(), [70, 66]) > 12);
  await canvas.press('Escape');
  assert.equal(await button('Select').getAttribute('aria-pressed'), 'true');

  // The draft survives a reload. A draft that can't be read gives way to the bundled map.
  const draft = await saved();
  await reload();
  await status(/Local authoring draft restored/);
  assert.deepEqual(await saved(), draft);
  await page.evaluate(() => { for (const key of Object.keys(localStorage)) localStorage.setItem(key, '{}'); });
  await reload();
  await status(/local draft could not be restored. Fernwater is open instead/);

  // Files that don't fit leave the open map alone.
  await openMap(testMap());
  await open('{}');
  await status(/Choose a Terrain Lab Authoring project/);
  await open(' '.repeat(16 * 1024 * 1024 + 1));
  await status(/exceeds 16 MB/);
  assert.deepEqual(await saved(), testMap());

  // Limits.
  const full = testMap();
  full.source = 'Full map';
  full.markers = Array.from({ length: 512 }, (_, i) => (
    { id: `scrap-${i + 1}`, kind: 'scrap', x: i % 32 * 4 + 1, z: Math.floor(i / 32) * 4 + 61, quantity: 1 }));
  full.waterBodies = Array.from({ length: maxWaterBodies }, (_, i) => ({ id: `lake-${i + 1}`, name: `Lake ${i + 1}`, x: 1, z: 1, levelM: 0 }));
  await openMap(full);
  await button('Coal').click();
  await click([60, 50]);
  await status(/already contains 512 markers/);
  await button('Add water body').click();
  await click([60, 50]);
  await status(new RegExp(`already has ${maxWaterBodies} water bodies`));

  // LibreTerrain builds.
  const builds = page.locator('#build-files');
  await builds.setInputFiles(file('libreterrain/release-basin-2m'));
  await status(/Heightfield opened/);
  assert.equal(await page.locator('#summary').textContent(), '1024 × 1024 m / 2 m samples');
  assert.equal(await field('Scrapworks map ID').inputValue(), 'release-basin-2m');

  const folder = await mkdtemp(join(tmpdir(), 'terrain-lab-'));
  try {
    const build = join(folder, 'Two Heights!');
    await mkdir(build);
    await writeFile(join(folder, 'notes.txt'), '');
    await cp(file('libreterrain/fernwater-2m/sea-n_0023_height_129.png'), join(build, 'water.png'));
    const manifest = JSON.parse(await readFile(file('libreterrain/fernwater-2m/build.json'), 'utf8'));
    const height = manifest.files.find((item: { data: string; format: string }) => item.data === 'heightfield' && item.format === 'png16');
    manifest.files = [{ ...height, file: 'missing.png' }, { ...height, file: 'water.png' }];
    await writeFile(join(build, 'build.json'), JSON.stringify(manifest));
    const dialog = page.getByRole('dialog');

    await builds.setInputFiles(build);
    await dialog.waitFor();
    await axes('height choice');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#summary').textContent(), '1024 × 1024 m / 2 m samples');
    await builds.setInputFiles(build);
    await dialog.getByRole('button', { name: 'Open heightfield' }).click();
    await status(/height PNG is missing/);
    await builds.setInputFiles(build);
    await dialog.getByRole('combobox').selectOption('water.png');
    await dialog.getByRole('button', { name: 'Open heightfield' }).click();
    await status(/Heightfield opened/);
    assert.equal(await page.locator('#map-name').textContent(), 'water.png');
    assert.equal(await field('Scrapworks map ID').inputValue(), 'two-heights');
    await rm(join(build, 'build.json'));
    await builds.setInputFiles(build);
    await status(/Choose one LibreTerrain build folder/);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }

  // A full or blocked browser store still lets you save to a file.
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); }; });
  await openMap(testMap());
  await status(/Save a project file to keep this draft/);

  await page.setViewportSize({ width: 420, height: 920 });
  await settle();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await axes('mobile');
});
console.log('Verified heights, trees, deposits, lakes, views, the map check, planning views, gardens, keyboard use, drafts, files, exports and accessibility.');
