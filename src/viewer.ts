import './style.css';
import type { Bake, CliffFixture, Comparison, LandscapeFixture } from './model.ts';
import { cliffPose, escarpmentDetail, gameplay, makeCliffScene, makeLandscapeScene, overview,
  valleyCliff, valleyOverview, valleyShore, type Pose } from './scene.ts';

function element<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const comparison = element('comparison'), status = element('status');
const health = element<HTMLInputElement>('health'), seed = element<HTMLSelectElement>('seed');
const terrainFixture = element<HTMLSelectElement>('terrain-fixture');
const overlay = element<HTMLInputElement>('overlay'), patchy = element<HTMLInputElement>('patchy');
const presets = [...document.querySelectorAll<HTMLButtonElement>('button[data-health]')];
const cameraPoses = [
  { button: element('overview'), preset: overview, valleyPreset: valleyOverview },
  { button: element('ground-view'), preset: gameplay, valleyPreset: valleyShore },
  { button: element('cliff-detail'), preset: escarpmentDetail, valleyPreset: valleyCliff },
];
const cliffContainer = element('cliff-view');
let valley = terrainFixture.value === 'valley';
let pose = { ...(valley ? valleyOverview : overview) }, geologyPose = { ...cliffPose }, cliffOpen = false, loading = 0;
let authoringOpen = true;
let editor: ReturnType<typeof import('./authoring/editor.ts').createAuthoringEditor> | undefined;
let editorRequest: Promise<void> | undefined;
let pendingFrame = 0, cliffFixture: CliffFixture | undefined;
let cliffScene: ReturnType<typeof makeCliffScene> | undefined;
let panels: { scene: ReturnType<typeof makeLandscapeScene>; count: HTMLElement }[] = [];

function draw() {
  if (authoringOpen) return;
  if (cliffOpen) cliffScene?.render(geologyPose);
  else for (const panel of panels) panel.scene.render(pose);
}

function requestDraw() {
  if (pendingFrame) return;
  pendingFrame = requestAnimationFrame(() => {
    pendingFrame = 0;
    draw();
  });
}

function activePose() {
  return cliffOpen ? geologyPose : pose;
}

function moveCamera(dx: number, dy: number, scale = 1) {
  const active = activePose();
  active.alpha -= dx * 0.009;
  active.beta = Math.max(0.22, Math.min(1.48, active.beta - dy * 0.009));
  active.radius = Math.max(8, Math.min(410, active.radius * scale));
  if (!cliffOpen) {
    for (const { button } of cameraPoses) button.setAttribute('aria-pressed', 'false');
  }
  requestDraw();
}

function createCanvas(name: string) {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-label', name);
  canvas.tabIndex = 0;
  let pointer: number | undefined;
  canvas.addEventListener('pointerdown', event => {
    if (pointer !== undefined || event.button !== 0) return;
    pointer = event.pointerId;
    canvas.setPointerCapture(pointer);
  });
  canvas.addEventListener('pointermove', event => {
    if (pointer === event.pointerId) moveCamera(event.movementX, event.movementY);
  });
  canvas.addEventListener('lostpointercapture', () => { pointer = undefined; });
  canvas.addEventListener('wheel', event => {
    if (event.ctrlKey) return;
    event.preventDefault();
    moveCamera(0, 0, Math.exp(Math.max(-110, Math.min(110, event.deltaY)) * 0.002));
  }, { passive: false });
  canvas.addEventListener('keydown', event => {
    const options: Record<string, [number, number, number?]> = {
      ArrowLeft: [-14, 0], ArrowRight: [14, 0], ArrowUp: [0, 10], ArrowDown: [0, -10],
      '+': [0, 0, 0.87], '=': [0, 0, 0.87], '-': [0, 0, 1.15],
    };
    if (!options[event.key]) return;
    event.preventDefault();
    moveCamera(...options[event.key]);
  });
  return canvas;
}

function panelShell(item: Comparison) {
  const panel = document.createElement('article');
  panel.className = 'panel';
  const header = document.createElement('div');
  header.className = 'panel-header';
  const title = document.createElement('h3');
  title.textContent = item.label;
  const description = document.createElement('p');
  const methods: Record<string, string> = {
    'Slope only': 'Jittered scatter over suitable ground',
    'Authored masks': 'Native scatter guided by groves and meadow',
    TopoTopo: 'Heightfield scatter with the same masks',
  };
  description.textContent = valley ? 'Trees per hectare by elevation at full recovery' : methods[item.label];
  header.append(title, description);
  const viewport = document.createElement('div');
  viewport.className = 'viewport';
  const canvas = createCanvas(`${item.label} terrain view`);
  canvas.setAttribute('aria-describedby', 'camera-help');
  viewport.append(canvas);
  const metrics = document.createElement('dl');
  metrics.className = 'panel-metrics';
  function stat(label: string, value: string) {
    const entry = document.createElement('div'), term = document.createElement('dt'), detail = document.createElement('dd');
    term.textContent = label;
    detail.textContent = value;
    entry.append(term, detail);
    metrics.append(entry);
    return detail;
  }
  const count = stat('Visible plants', '0');
  const elevations = item.metrics.elevationDensity;
  if (elevations) {
    stat('Valley floor · below 16 m', elevations.floor.toFixed(1));
    stat('Slopes · 16–32 m', elevations.slopes.toFixed(1));
    stat('High ground · 32 m and up', elevations.high.toFixed(1));
  } else {
    stat('Grove trees / ha', item.metrics.groveTreesPerHectare.toFixed(1));
    stat('Meadow trees / ha', item.metrics.meadowTreesPerHectare.toFixed(1));
  }
  panel.append(header, viewport, metrics);
  comparison.append(panel);
  return { canvas, count };
}

function updateHealth() {
  const value = Number(health.value);
  element('health-value').textContent = `${value}%`;
  presets.forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.health) === value)));
  element('legend').hidden = !overlay.checked;
  for (const panel of panels) {
    panel.count.textContent = panel.scene.reveal(value / 100, patchy.checked, overlay.checked).toLocaleString('en-AU');
  }
  requestDraw();
}

async function loadBake() {
  const job = ++loading;
  const selected = seed.value;
  const fixture = terrainFixture.value as LandscapeFixture;
  comparison.setAttribute('aria-busy', 'true');
  status.textContent = `Loading seed ${selected}…`;
  try {
    const suffix = fixture === 'rolling' ? '' : `-${fixture}`;
    const response = await fetch(`./bakes/${selected}${suffix}.json`);
    if (!response.ok || !response.headers.get('content-type')?.includes('json')) {
      throw new Error('Run npm run compare to bake the terrain fixtures, then reload this page.');
    }
    const data: Bake = await response.json();
    if (job !== loading) return;
    const sourceFixture = data.terrain.biome ? 'valley' : data.terrain.replacement ? 'cliff' : 'rolling';
    if (data.version !== 1 || data.seed !== Number(selected) || sourceFixture !== fixture) {
      throw new Error('Bake version or fixture mismatch. Run npm run compare.');
    }
    for (const panel of panels) panel.scene.dispose();
    panels = [];
    comparison.replaceChildren();
    if (valley !== (fixture === 'valley')) {
      valley = fixture === 'valley';
      chooseCamera(cameraPoses[0]);
    }
    comparison.classList.toggle('valley-preview', valley);
    element('restoration-title').textContent = valley ? 'Mountain valley' : data.comparisons.length === 3 ?
      'The same landscape, three ways' : 'Compare the same landscape';
    element('restoration-description').textContent = valley
      ? 'Forest around the lake gives way to sparse growth and bare ridges uphill.'
      : fixture === 'cliff' ? 'An escarpment reshapes the plateau above the grove. Compare how vegetation recovers around it.'
      : 'Compare forest edges, meadow openings and route clearance as the ground recovers.';
    element('cliff-legend').hidden = !data.terrain.replacement;
    element('route-legend').hidden = valley;
    cliffFixture = data.cliff;
    for (const item of data.comparisons) {
      const view = panelShell(item);
      const scene = makeLandscapeScene(view.canvas, data.terrain, item.plants);
      panels.push({ count: view.count, scene });
    }
    if (cliffOpen) showCliff();
    updateHealth();
    await Promise.all(panels.map(panel => panel.scene.scene.whenReadyAsync()));
    if (job !== loading) return;
    draw();
    status.textContent = data.externalError ??
      (!valley && data.comparisons.length < 3 ? 'Native bake. Run npm run compare to try TopoTopo.' : '');
  } catch (error) {
    if (job !== loading) return;
    for (const panel of panels) panel.scene.dispose();
    panels = [];
    comparison.replaceChildren();
    status.textContent = error instanceof Error ? error.message : String(error);
  } finally {
    if (job === loading) comparison.setAttribute('aria-busy', 'false');
  }
}

function drawSection(fixture: CliffFixture) {
  const canvas = element<HTMLCanvasElement>('profile'), context = canvas.getContext('2d');
  if (!context) return;
  const x = (position: number) => 35 + (position - 53) * 29;
  const y = (elevation: number) => 235 - elevation * 31;
  const points = [[53, 0], ...fixture.section, [70, 6]];
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#c7b199';
  context.beginPath();
  context.moveTo(x(53), y(0));
  for (const point of points) context.lineTo(x(point[0]), y(point[1]));
  context.lineTo(x(70), 256);
  context.lineTo(x(53), 256);
  context.closePath();
  context.fill();
  context.beginPath();
  context.moveTo(x(53), y(0));
  for (const point of points) context.lineTo(x(point[0]), y(point[1]));
  context.strokeStyle = '#485040';
  context.lineWidth = 3;
  context.stroke();
  const left = x(57.5), top = y(fixture.clearance.height), width = 29 * fixture.clearance.width;
  context.fillStyle = '#5d977a48';
  context.fillRect(left, top, width, y(0) - top);
  context.strokeStyle = '#38664f';
  context.lineWidth = 2;
  context.setLineDash([5, 4]);
  context.strokeRect(left, top, width, y(0) - top);
  context.setLineDash([]);
  context.fillStyle = '#31463e';
  context.font = '17px Segoe UI, sans-serif';
  context.fillText('Clearance strip', 37, 111);
  context.fillText('6 m plateau', x(64.4), 37);
}

function showCliff() {
  if (cliffScene || !cliffFixture) return;
  const canvas = createCanvas('Escarpment geometry view');
  cliffContainer.append(canvas);
  cliffScene = makeCliffScene(canvas, cliffFixture);
  drawSection(cliffFixture);
  const { clearance, excludedQuads } = cliffFixture;
  element('clearance').textContent = `${clearance.height.toFixed(2)} m minimum headroom across a ${clearance.width} m strip at the seam.`;
  element('exclusions').textContent = `${excludedQuads.length} base quads replaced. Orange marks the shared chunk edge.`;
  void cliffScene.scene.whenReadyAsync().then(() => {
    if (cliffOpen) draw();
    canvas.dataset.ready = 'true';
  });
}

function mode(next: 'authoring' | 'restoration' | 'cliff') {
  authoringOpen = next === 'authoring';
  cliffOpen = next === 'cliff';
  for (const name of ['authoring', 'restoration', 'cliff'] as const) {
    element(name).hidden = next !== name;
    element(`${name}-mode`).setAttribute('aria-pressed', String(next === name));
  }
  if (authoringOpen) {
    if (editor) editor.show();
    else if (!editorRequest) {
      editorRequest = import('./authoring/editor.ts').then(({ createAuthoringEditor }) => {
        editor = createAuthoringEditor();
        if (authoringOpen) editor.show();
      }).catch(error => {
        element('author-status').textContent = error instanceof Error ? error.message : String(error);
        editorRequest = undefined;
      });
    }
  } else {
    editor?.hide();
    if (loading === 0) void loadBake();
    if (cliffOpen) showCliff();
    requestDraw();
  }
}

function chooseCamera(camera: typeof cameraPoses[number]) {
  pose = { ...(valley ? camera.valleyPreset : camera.preset) };
  for (const entry of cameraPoses) entry.button.setAttribute('aria-pressed', String(entry === camera));
  requestDraw();
}

health.addEventListener('input', updateHealth);
patchy.addEventListener('change', updateHealth);
overlay.addEventListener('change', updateHealth);
seed.addEventListener('change', () => { void loadBake(); });
terrainFixture.addEventListener('change', () => { void loadBake(); });
presets.forEach(button => button.addEventListener('click', () => {
  health.value = button.dataset.health!;
  patchy.checked = false;
  updateHealth();
}));
for (const camera of cameraPoses) camera.button.addEventListener('click', () => chooseCamera(camera));
element('authoring-mode').addEventListener('click', () => mode('authoring'));
element('restoration-mode').addEventListener('click', () => mode('restoration'));
element('cliff-mode').addEventListener('click', () => mode('cliff'));
element('reset-cliff').addEventListener('click', () => { geologyPose = { ...cliffPose }; requestDraw(); });
element<HTMLInputElement>('wireframe').addEventListener('change', event => {
  cliffScene?.wireframe((event.currentTarget as HTMLInputElement).checked);
  requestDraw();
});
window.addEventListener('resize', requestDraw);
mode('authoring');
