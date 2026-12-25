import { pointsBetween, type GroundPoint, type HeightBrush, type HeightTool } from '../shared/heightfield.ts';
import { readHeightPng, readManifest, writeElevationExr } from './formats.ts';
import { makeMap, type MapSelection } from './map.ts';
import { exportLayout, fromBake, isMarkerKind, labels, markerIssue, markerKinds, paint, parseProject, place, placeWater,
  projectWater, sample, validId, type Marker, type MarkerKind, type Project } from './project.ts';
import { makePlanning } from './planning.ts';
import { isTreeTool, paintTrees, treeAreaAt, treeAreas, type TreeTool } from './trees.ts';
import { lowestBasin, maxWaterBodies, type WaterBody, type WaterPreview } from './water.ts';
import fernwaterManifest from '../libreterrain/fernwater-2m/build.json?raw';
import fernwaterPng from '../libreterrain/fernwater-2m/sea-n_0023_height_129.png?url';
import fernwaterSpawn from '../libreterrain/fernwater-scrapworks/nodes/player-spawn.json';
import fernwaterScrap from '../libreterrain/fernwater-scrapworks/nodes/scrap-deposit-1.json';
import fernwaterCoal from '../libreterrain/fernwater-scrapworks/nodes/coal-deposit.json';
import fernwaterWorld from '../libreterrain/fernwater-scrapworks/nodes/world-settings.json';
import fernwaterProfile from '../libreterrain/Fernwater Basin import.json';

type Tool = HeightTool | TreeTool | MarkerKind | 'select' | 'sample' | 'move' | 'add-water' | 'move-water' | 'garden';

interface PinDrag {
  pin: MapSelection;
  pointerId: number;
  origin: GroundPoint;
  start: GroundPoint;
  clientX: number;
  clientY: number;
  position?: GroundPoint;
}
const field = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => field<HTMLInputElement>(id);
const button = (id: string) => field<HTMLButtonElement>(id);
const status = field('status'), canvas = field<HTMLCanvasElement>('terrain-map');
const radius = input('radius'), strength = input('strength'), target = input('target');
const treeRadius = input('tree-radius');
const original = input('original'), contours = input('contours'), showTrees = input('show-trees');
const waterName = input('water-name'), waterLevel = input('water-level');
const waterList = field('water-list');
const markerList = field('markers'), worldId = input('world-id'), quantity = input('quantity');
const toolButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-tool]')];
const draftKey = 'terrain-lab-standalone-authoring-v1';
const historyLimit = 20;
const heightTools = new Set<Tool>(['raise', 'lower', 'flatten', 'smooth']);

let project: Project | null = null;
let selection: MapSelection | null = null;
let preview: WaterPreview | null = null;
let warnings = new Map<string, string>();
let tool: Tool = 'select';
const selectedMarker = () => selection?.type === 'marker' ? project?.markers.find(item => item.id === selection?.id) : undefined;
const selectedWater = () => selection?.type === 'water' ? project?.waterBodies.find(item => item.id === selection?.id) : undefined;
let cursor: GroundPoint | null = null;
let lastPoint: GroundPoint | null = null;
let stroke: {
  previous: Project;
  label: string;
  radius: number;
  last: GroundPoint;
  changed: boolean;
  dab: (point: GroundPoint) => boolean;
  bake: () => void;
} | null = null;
let pan: { x: number; y: number } | null = null;
let gardenDrag = false;
let pinDrag: PinDrag | null = null;
let busy = false, frame = 0, needsBake = true, needsTreeBake = true;
const past: (Project | null)[] = [], future: (Project | null)[] = [];
const map = makeMap(canvas, repaint);
const planning = makePlanning(map, repaint, say);

function say(message: string, error = false) {
  status.textContent = message;
  status.classList.toggle('error', error);
}
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
async function load(action: () => Promise<void>) {
  if (busy || pinDrag) return;
  busy = true;
  refresh();
  try { await action(); } catch (error) { say(errorText(error), true); }
  finally { busy = false; refresh(); }
}

function repaint() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    if (!pinDrag && needsBake) {
      if (project && preview) {
        const water = original.checked ? projectWater(project, true) : preview;
        map.bake(project, original.checked, contours.checked, water);
      }
      needsBake = false;
    }
    if (!pinDrag && needsTreeBake) {
      if (project && preview) map.bakeTrees(project, preview);
      needsTreeBake = false;
    }
    const brushRadius = heightTools.has(tool) ? radius.valueAsNumber : isTreeTool(tool) ? treeRadius.valueAsNumber : 0;
    map.draw(project, pinDrag ? null : cursor, brushRadius, selection, warnings, pinDrag, showTrees.checked, planning.drawing());
    if (pinDrag) return;
    field('plan-readout').textContent = planning.readout(cursor);
    const coords = field('readout');
    coords.textContent = project && cursor
      ? `X ${cursor[0].toFixed(1)} m   Z ${cursor[1].toFixed(1)} m   Elevation ${sample(project, cursor, original.checked).toFixed(2)} m   Trees ${treeAreaAt(project, cursor).label}`
      : 'X —   Z —   Elevation —   Trees —';
  });
}

function bakeTrees() { needsTreeBake = true; repaint(); }
function bake() { needsBake = true; bakeTrees(); }

function syncProject(previous: Project | null = null) {
  worldId.value = project?.worldId ?? '';
  const current = project;
  const terrainChanged = !current || !previous || current.columns !== previous.columns || current.rows !== previous.rows ||
    current.base !== previous.base || current.heights !== previous.heights || current.waterBodies !== previous.waterBodies;
  if (terrainChanged) preview = current ? projectWater(current) : null;
  warnings = new Map(preview?.issues);
  if (current && preview) {
    for (const marker of current.markers) {
      const note = markerIssue(current, marker, preview);
      if (note) warnings.set(marker.id, note);
    }
  }
  field('map-name').textContent = project?.source ?? 'Terrain map';
  field('summary').textContent = project ? `${project.columns * 2} × ${project.rows * 2} m / 2 m samples` : '2 m heightfield';
  field('empty').hidden = project !== null;
  refresh();
  renderMarkers();
  renderWater();
  planning.update(project, preview);
  if (terrainChanged) bake();
  else if (current.trees !== previous.trees) bakeTrees();
  else repaint();
}

function remember(message: string) {
  try {
    if (project) localStorage.setItem(draftKey, JSON.stringify(project));
    else localStorage.removeItem(draftKey);
    say(message);
  } catch { say(`${message} Save a project file to keep this draft.`, true); }
}

function refresh() {
  const off = !project || busy;
  toolButtons.forEach(item => { item.disabled = off; });
  for (const id of ['save-project','sample-height','export-exr','export-layout']) button(id).disabled = off;
  for (const id of ['open-build','open-project']) button(id).disabled = busy;
  worldId.disabled = off;
  button('undo').disabled = busy || !past.length;
  button('redo').disabled = busy || !future.length;
}

function commit(previous: Project | null, next: Project | null, message: string) {
  past.push(previous);
  if (past.length > historyLimit) past.shift();
  future.length = 0;
  project = next;
  syncProject(previous);
  remember(message);
}

function stepHistory(from: (Project | null)[], to: (Project | null)[], message: string) {
  if (!from.length || busy || stroke || pinDrag) return;
  const previous = project;
  to.push(previous);
  project = from.pop()!;
  if (tool === 'move' || tool === 'move-water') setTool('select');
  syncProject(previous);
  remember(message);
}

function openProject(next: Project, message: string) {
  selection = null; cursor = null; lastPoint = null;
  original.checked = false;
  setTool('select');
  map.reset();
  planning.reset();
  commit(project, next, message);
}

function setTool(next: Tool) {
  tool = next;
  for (const control of toolButtons) control.setAttribute('aria-pressed', String(control.dataset.tool === next));
  repaint();
}

function renderMarkers() {
  const marker = selectedMarker();
  const focusedId = document.activeElement instanceof HTMLButtonElement ? document.activeElement.dataset.marker : undefined;
  markerList.replaceChildren();
  for (const item of project?.markers ?? []) {
    const control = document.createElement('button');
    control.type = 'button';
    control.dataset.marker = item.id;
    control.setAttribute('aria-pressed', String(item.id === marker?.id));
    const key = document.createElement('span');
    key.className = `key ${item.kind}`;
    key.setAttribute('aria-hidden', 'true');
    key.textContent = markerKinds[item.kind].key;
    control.append(key, item.kind === 'spawn' ? labels.spawn : `${labels[item.kind]} · ${item.id}`);
    control.addEventListener('click', () => select({ type: 'marker', id: item.id }));
    markerList.append(control);
    if (focusedId === item.id) control.focus();
  }
  const issues = project?.markers.filter(m => warnings.has(m.id)).length ?? 0;
  const review = field('layout-review');
  review.hidden = issues === 0;
  review.textContent = issues === 1 ? '1 marker needs a placement review.' : `${issues} markers need a placement review.`;
  field('selection').hidden = !marker;
  if (marker && project) {
    field('marker-position').textContent = `X ${marker.x} m / Z ${marker.z} m from map origin`;
    const note = warnings.get(marker.id);
    field('placement-note').textContent = note || 'No issues on the current preview';
    field('placement-note').classList.toggle('warning', !!note);
    field('quantity-field').hidden = marker.kind === 'spawn';
    quantity.value = String(marker.quantity);
  }
}

function renderWater() {
  const body = selectedWater();
  const focused = document.activeElement instanceof HTMLButtonElement ? document.activeElement.dataset.water : undefined;
  waterList.replaceChildren();
  for (const item of project?.waterBodies ?? []) {
    const control = document.createElement('button');
    control.type = 'button';
    control.dataset.water = item.id;
    control.setAttribute('aria-pressed', String(item.id === body?.id));
    const key = document.createElement('span');
    key.className = 'key water-key';
    key.setAttribute('aria-hidden', 'true');
    key.textContent = 'W';
    control.append(key, `${item.name} · ${item.levelM} m`);
    control.addEventListener('click', () => select({ type: 'water', id: item.id }));
    waterList.append(control);
    if (focused === item.id) control.focus();
  }
  field('water-selection').hidden = !body;
  field('water-export-note').hidden = !project?.authoredWater;
  if (!body) return;
  waterName.value = body.name;
  waterLevel.value = String(body.levelM);
  const note = warnings.get(body.id);
  field('water-note').textContent = note || `${preview?.areas.get(body.id)?.toLocaleString() ?? '0'} m² at this level`;
  field('water-note').classList.toggle('warning', !!note);
}

function select(next: MapSelection | null) {
  selection = next;
  setTool('select');
  renderMarkers();
  renderWater();
}

function updateWater(bodies: WaterBody[], message: string) {
  if (!project) return;
  commit(project, { ...project, waterBodies: bodies, authoredWater: true }, message);
}

function useWater(point: GroundPoint, moving?: WaterBody) {
  if (!project) return;
  if (!moving && project.waterBodies.length >= maxWaterBodies) {
    say(`This project already has ${maxWaterBodies} water bodies.`, true);
    return;
  }
  const body = placeWater(project, point, moving);
  if (moving && body.x === moving.x && body.z === moving.z) { setTool('select'); return; }
  const bodies = moving ? project.waterBodies.map(item => item.id === body.id ? body : item) : [...project.waterBodies, body];
  selection = { type: 'water', id: body.id };
  setTool('select');
  updateWater(bodies, moving ? 'Water pin moved.' : 'Water body added. Adjust its level to fit the basin.');
}

function at(event: PointerEvent) {
  const p = map.point(event);
  return project && p[0] >= 0 && p[0] <= project.columns * 2 && p[1] >= 0 && p[1] <= project.rows * 2 ? p : null;
}

function pinAt(point: GroundPoint) {
  // Tree areas often start at the spawn or a deposit, so tree brushes paint over pins.
  return isTreeTool(tool) || tool === 'garden' || tool === 'sample' || tool === 'move' || tool === 'move-water' ? null : map.hit(point);
}

function use(point: GroundPoint) {
  if (!project || busy) return;
  const hit = pinAt(point);
  if (hit || tool === 'select') { select(hit); return; }
  if (tool === 'garden') { planning.moveGarden(point); return; }
  if (tool === 'add-water') { useWater(point); return; }
  if (tool === 'move' || tool === 'move-water') {
    if (selection) movePin(selection, point);
    return;
  }
  if (tool === 'sample') {
    target.value = sample(project, point, original.checked).toFixed(2);
    setTool('flatten');
    say(`Flatten height set to ${target.value} m.`);
    return;
  }
  if (heightTools.has(tool)) {
    const value = target.valueAsNumber;
    if (tool === 'flatten' && !Number.isFinite(value)) { say('Enter a target elevation to flatten the terrain.', true); return; }
    const brush: HeightBrush = { tool: tool as HeightTool, radius: radius.valueAsNumber, strength: strength.valueAsNumber, target: value };
    const previous = project, next = { ...previous, heights: previous.heights.slice() };
    original.checked = false;
    startStroke(next, point, { previous, label: `${tool[0].toUpperCase() + tool.slice(1)} stroke applied.`,
      radius: brush.radius, dab: at => paint(next, at, brush), bake });
    return;
  }
  if (isTreeTool(tool)) {
    const brush = { tool, radius: treeRadius.valueAsNumber };
    const previous = project, next = { ...previous, trees: previous.trees.slice() };
    const area = treeAreas.find(item => item.tool === brush.tool)!;
    showTrees.checked = true;
    startStroke(next, point, { previous, label: tool === 'unpaint' ? 'Tree areas erased.' : `${area.label} painted.`,
      radius: brush.radius, dab: at => paintTrees(next, at, brush), bake: bakeTrees });
    return;
  }
  useMarker(point, tool as MarkerKind);
}

function startStroke(next: Project, point: GroundPoint, details: Omit<NonNullable<typeof stroke>, 'last' | 'changed'>) {
  project = next;
  stroke = { ...details, last: point, changed: details.dab(point) };
  stroke.bake();
}

function useMarker(point: GroundPoint, kind: MarkerKind, moving?: Marker) {
  if (!project) return;
  const marker = place(project, kind, point, moving);
  if (moving && marker.x === moving.x && marker.z === moving.z) { setTool('select'); return; }
  const markers = [...project.markers];
  const index = markers.findIndex(m => m.id === marker.id);
  if (index < 0 && markers.length >= 512) { say('The project already contains 512 markers.', true); return; }
  if (index < 0) markers.push(marker);
  else markers[index] = marker;
  selection = { type: 'marker', id: marker.id };
  commit(project, { ...project, markers }, `${labels[kind]} ${moving ? 'moved' : 'placed'}.`);
  const issue = warnings.get(marker.id);
  if (issue) say(`${labels[kind]}. ${issue}.`, true);
  if (moving || kind === 'spawn') setTool('select');
}

function movePin(pin: MapSelection, point: GroundPoint) {
  if (pin.type === 'water') {
    const body = project?.waterBodies.find(item => item.id === pin.id);
    if (body) useWater(point, body);
  } else {
    const marker = project?.markers.find(item => item.id === pin.id);
    if (marker) useMarker(point, marker.kind, marker);
  }
}

function dragPosition(drag: PinDrag, event: PointerEvent): GroundPoint | undefined {
  if (!drag.position && Math.hypot(event.clientX - drag.clientX, event.clientY - drag.clientY) < 4) return;
  const [x, z] = map.point(event);
  return [drag.origin[0] + x - drag.start[0], drag.origin[1] + z - drag.start[1]];
}

function clearPinDrag() {
  pinDrag = null;
  canvas.classList.remove('dragging-pin');
  repaint();
}

function finishPinDrag(event: PointerEvent, drop = false) {
  const drag = pinDrag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  cursor = at(event);
  if (cursor) lastPoint = cursor;
  const point = drop && cursor ? dragPosition(drag, event) : undefined;
  clearPinDrag();
  if (point) movePin(drag.pin, point);
}

function finishStroke(cancel = false) {
  if (!stroke || !project) return;
  const { previous, changed, label, bake: rebake } = stroke;
  stroke = null;
  if (!cancel && changed) commit(previous, project, label);
  else { project = previous; rebake(); }
}

canvas.addEventListener('pointerdown', event => {
  if (pinDrag || stroke || pan || busy) return;
  if (event.button === 1 || event.button === 2) {
    pan = { x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
    return;
  }
  if (event.button !== 0) return;
  const point = at(event);
  if (!point) return;
  canvas.focus();
  cursor = lastPoint = point;
  const pin = pinAt(point);
  if (pin) {
    select(pin);
    const item = pin.type === 'marker' ? selectedMarker() : selectedWater();
    if (item) {
      pinDrag = { pin, pointerId: event.pointerId, origin: [item.x, item.z], start: point,
        clientX: event.clientX, clientY: event.clientY };
      canvas.setPointerCapture(event.pointerId);
    }
    return;
  }
  use(point);
  gardenDrag = tool === 'garden';
  if (stroke || gardenDrag) canvas.setPointerCapture(event.pointerId);
  repaint();
});
canvas.addEventListener('pointermove', event => {
  if (pinDrag) {
    if (pinDrag.pointerId !== event.pointerId) return;
    pinDrag.position = dragPosition(pinDrag, event);
    if (pinDrag.position) {
      canvas.classList.add('dragging-pin');
      repaint();
    }
    return;
  }
  if (pan) {
    map.pan(event.clientX - pan.x, event.clientY - pan.y);
    pan = { x: event.clientX, y: event.clientY };
    return;
  }
  cursor = at(event);
  if (cursor) lastPoint = cursor;
  if (gardenDrag && cursor) planning.moveGarden(cursor);
  if (stroke && project && cursor) {
    const dabs = pointsBetween(stroke.last, cursor, Math.max(.75, stroke.radius / 4));
    for (const dab of dabs) stroke.changed = stroke.dab(dab) || stroke.changed;
    if (dabs.length) { stroke.last = dabs.at(-1)!; stroke.bake(); }
  }
  repaint();
});
canvas.addEventListener('pointerup', event => {
  if (pinDrag) { finishPinDrag(event, true); return; }
  pan = null;
  gardenDrag = false;
  finishStroke();
});
canvas.addEventListener('lostpointercapture', event => {
  if (pinDrag) { finishPinDrag(event); return; }
  pan = null;
  gardenDrag = false;
  finishStroke();
});
canvas.addEventListener('pointercancel', event => {
  if (pinDrag) { finishPinDrag(event); return; }
  pan = null;
  gardenDrag = false;
  finishStroke(true);
});
canvas.addEventListener('pointerleave', () => { if (!stroke && !pinDrag) { cursor = null; repaint(); } });
canvas.addEventListener('contextmenu', event => event.preventDefault());
canvas.addEventListener('wheel', event => {
  if (!project || stroke || pinDrag) return;
  event.preventDefault();
  map.zoom(event.deltaY < 0 ? 1.2 : 1 / 1.2, event.clientX, event.clientY);
}, { passive: false });
canvas.addEventListener('keydown', event => {
  if (pinDrag) {
    if (event.key === 'Escape') {
      event.preventDefault();
      const { pointerId } = pinDrag;
      clearPinDrag();
      canvas.releasePointerCapture(pointerId);
    }
    return;
  }
  if (!project || busy || stroke) return;
  const point = lastPoint ?? [project.columns, project.rows];
  const directions: Record<string, GroundPoint> = { ArrowUp: [0, 2], ArrowDown: [0, -2], ArrowLeft: [-2, 0], ArrowRight: [2, 0] };
  const direction = directions[event.key];
  if (direction) {
    event.preventDefault();
    cursor = lastPoint = [Math.max(0, Math.min(project.columns * 2, point[0] + direction[0])),
      Math.max(0, Math.min(project.rows * 2, point[1] + direction[1]))];
    repaint();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    setTool('select');
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    cursor = lastPoint = point;
    use(point);
    finishStroke();
    repaint();
  }
});

for (const control of toolButtons) control.addEventListener('click', () => {
  setTool(control.dataset.tool as Tool);
  if (tool === 'garden') { planning.startGarden(); say('Click or drag on the map to move the garden.'); }
  else if (tool === 'add-water') say('Click the basin floor to place a water pin.');
  else if (tool === 'select') say('Click a pin to select it or drag it to move it.');
  else if (isTreeTool(tool)) say(tool === 'unpaint' ? 'Drag to erase tree areas.' : `Drag to paint ${treeAreas.find(area => area.tool === tool)!.label.toLowerCase()}.`);
  else if (isMarkerKind(tool)) say(`Click the map to place ${labels[tool].toLowerCase()}.`);
});
for (const knob of [radius, strength, treeRadius]) knob.addEventListener('input', () => {
  field(knob.id + '-value').textContent = knob.valueAsNumber + ' m';
  repaint();
});
button('sample-height').onclick = () => { setTool('sample'); say('Click the map to sample an elevation.'); };
button('undo').onclick = () => stepHistory(past, future, 'Edit undone.');
button('redo').onclick = () => stepHistory(future, past, 'Edit redone.');
button('zoom-in').onclick = () => map.zoom(1.25);
button('zoom-out').onclick = () => map.zoom(.8);
button('fit').onclick = map.reset;
contours.onchange = original.onchange = bake;
showTrees.onchange = repaint;
waterLevel.onchange = () => {
  const body = selectedWater();
  if (!body || !project) return;
  const levelM = waterLevel.valueAsNumber;
  if (!Number.isFinite(levelM)) { renderWater(); say('Enter an elevation for this water body.', true); return; }
  if (levelM !== body.levelM)
    updateWater(project.waterBodies.map(item => item.id === body.id ? { ...item, levelM } : item), 'Water level updated.');
};
waterName.onchange = () => {
  const body = selectedWater(), name = waterName.value.trim();
  if (!body || !project) return;
  if (!name) { renderWater(); say('Enter a name for this water body.', true); return; }
  if (name !== body.name)
    commit(project, { ...project, waterBodies: project.waterBodies.map(item => item.id === body.id ? { ...item, name } : item) }, 'Water body renamed.');
};
button('move-water').onclick = () => { setTool('move-water'); say('Click the new basin floor location.'); };
button('remove-water').onclick = () => {
  const body = selectedWater();
  if (!project || !body) return;
  selection = null;
  setTool('select');
  updateWater(project.waterBodies.filter(item => item.id !== body.id), 'Water body removed.');
};
worldId.onchange = () => {
  if (!project) return;
  const text = worldId.value.trim();
  if (!validId(text)) { worldId.value = project.worldId; say('Use lowercase letters, numbers and dashes for the map ID.', true); return; }
  if (text !== project.worldId) commit(project, { ...project, worldId: text }, 'Map ID updated.');
};
button('move').onclick = () => { setTool('move'); say('Click the new marker location.'); };
button('remove').onclick = () => {
  const marker = selectedMarker();
  if (!project || !marker) return;
  const markers = project.markers.filter(m => m.id !== marker.id);
  selection = null;
  setTool('select');
  commit(project, { ...project, markers }, 'Marker removed.');
};
quantity.onchange = () => {
  const marker = selectedMarker();
  if (!project || !marker) return;
  const value = quantity.valueAsNumber;
  if (!Number.isSafeInteger(value) || value < 1) { renderMarkers(); say('Enter a positive whole number for the deposit quantity.', true); return; }
  if (marker.quantity !== value)
    commit(project, { ...project, markers: project.markers.map(m => m.id === marker.id ? { ...m, quantity: value } : m) }, 'Deposit quantity updated.');
};

function save(filename: string, data: BlobPart, mime: string) {
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  const link = document.createElement('a');
  link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const json = (data: unknown) => JSON.stringify(data) + '\n';
button('save-project').onclick = () => {
  if (!project) return;
  save(project.worldId + '.project.json', json(project), 'application/json');
  say('Editable project downloaded.');
};
button('export-exr').onclick = () => {
  if (!project) return;
  const base = project.base;
  const bytes = writeElevationExr(project.columns + 1, project.rows + 1, project.heights.map((h, i) => h - base[i]));
  save(project.worldId + '.elevation-edits.exr', bytes, 'image/x-exr');
  say('Signed elevation changes downloaded in metres.');
};
button('export-layout').onclick = () => {
  if (!project) return;
  try {
    save(project.worldId + '.layout.json', json(exportLayout(project)), 'application/json');
    say('Scrapworks layout downloaded.');
  } catch (error) { say(errorText(error), true); }
};

const buildFiles = input('build-files'), projectFile = input('project-file');
button('open-build').onclick = () => buildFiles.click();
button('open-project').onclick = () => projectFile.click();
projectFile.onchange = () => {
  const file = projectFile.files?.[0];
  projectFile.value = '';
  if (file) void load(async () => {
    if (file.size > 16 * 1024 * 1024) throw new Error('The authoring project exceeds 16 MB.');
    openProject(parseProject(await file.text()), 'Project opened.');
  });
};
const picker = field<HTMLDialogElement>('height-dialog'), choice = field<HTMLSelectElement>('height-choice');
buildFiles.onchange = () => {
  const files = [...(buildFiles.files ?? [])];
  buildFiles.value = '';
  if (!files.length) return;
  void load(async () => {
    const manifests = files.filter(file => file.name === 'build.json');
    if (manifests.length !== 1) throw new Error('Choose one LibreTerrain build folder containing build.json.');
    const manifest = manifests[0], base = manifest.webkitRelativePath.replace(/build\.json$/, '');
    const bake = readManifest(await manifest.text());
    let entry = bake.heights[0];
    if (bake.heights.length > 1) {
      choice.replaceChildren(...bake.heights.map((item, i) => new Option(item.file, String(i))));
      const result = await new Promise<string>(resolve => {
        picker.returnValue = 'cancel';
        picker.addEventListener('close', () => resolve(picker.returnValue), { once: true });
        picker.showModal();
      });
      if (result !== 'open') return;
      entry = bake.heights[Number(choice.value)];
    }
    const height = files.find(file => file.webkitRelativePath === base + entry.file);
    if (!height || height.size > 10 * 1024 * 1024) throw new Error('The selected height PNG is missing or too large.');
    const heights = await readHeightPng(await height.arrayBuffer(), bake);
    const slug = base.split('/').filter(Boolean).at(-1)?.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
    openProject(fromBake(bake, heights, slug || 'authored-map', entry.file), 'Heightfield opened.');
  });
};

async function openFernwater() {
  const response = await fetch(fernwaterPng);
  if (!response.ok) throw new Error('The bundled Fernwater heightfield could not be loaded.');
  const bake = readManifest(fernwaterManifest), heights = await readHeightPng(await response.arrayBuffer(), bake);
  const next = fromBake(bake, heights, fernwaterWorld.metadata.scrapworks.id, 'Fernwater Basin');
  const lake = fernwaterProfile.lakes[0];
  next.waterBodies = [{ ...lowestBasin(next), id: lake.id, name: 'Fernwater Lake', levelM: lake.levelM }];
  const origin = fernwaterWorld.position;
  const fixtures = [
    { node: fernwaterSpawn, kind: 'spawn', quantity: 1000 },
    { node: fernwaterScrap, kind: 'scrap', quantity: fernwaterScrap.metadata.scrapworks.quantity },
    { node: fernwaterCoal, kind: 'coal', quantity: fernwaterCoal.metadata.scrapworks.quantity },
  ] as const;
  next.markers = fixtures.map(({ node, kind, quantity }) => ({
    id: node.metadata.scrapworks.id, x: (node.position[0] - origin[0]) / 100, z: (node.position[2] - origin[2]) / 100,
    kind, quantity,
  }));
  project = next;
  syncProject();
  say(draftLost ? 'The local draft could not be restored. Fernwater is open instead.' : 'Fernwater ready for authoring.');
}
let draftLost = false;
try {
  const draft = localStorage.getItem(draftKey);
  if (draft) project = parseProject(draft);
} catch { draftLost = true; }
syncProject();
if (!project) void load(openFernwater);
else say('Local authoring draft restored.');
