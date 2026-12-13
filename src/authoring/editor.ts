import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { makeTerrain } from '../terrain.ts';
import type { Pose } from '../scene.ts';
import { bakePaintedTerrain, type PaintedTerrain } from './cliff-mesh.ts';
import { generateTerrainProject, generatorLabels, type TerrainPreset } from './generate.ts';
import {
  clamp, cliffDefaults, distance, distanceToSegment, heightAtProject, newProject, paintDab, parseProject,
  pointsBetween, simplifyStroke, type CliffSettings, type CliffStroke, type GroundPoint, type HeightBrush,
  type HeightTool, type TerrainProject,
} from './project.ts';
import { createEditorViewport } from './viewport.ts';

const storageKey = 'terrain-lab-authoring-v1';
const historyLimit = 40;
type Tool = HeightTool | 'cliff' | 'edit';
type Drag =
  | { type: 'camera'; pan: boolean }
  | { type: 'height'; project: TerrainProject; last: GroundPoint; brush: HeightBrush; changed: boolean }
  | { type: 'cliff'; points: GroundPoint[]; settings: CliffSettings }
  | { type: 'edit'; from: GroundPoint; original: CliffStroke; point?: number; stroke: CliffStroke };

function element<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function snap([x, z]: GroundPoint, size: number): GroundPoint {
  return [clamp(Math.round(x * 100) / 100, 0, size), clamp(Math.round(z * 100) / 100, 0, size)];
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function createAuthoringEditor() {
  const canvas = element<HTMLCanvasElement>('author-canvas');
  const viewport = createEditorViewport(canvas);
  const status = element('author-status'), coordinate = element('author-coordinate');
  const radius = element<HTMLInputElement>('brush-radius'), strength = element<HTMLInputElement>('brush-strength');
  const targetHeight = element<HTMLInputElement>('flatten-height');
  const cliffHeight = element<HTMLInputElement>('cliff-height'), cliffAngle = element<HTMLInputElement>('cliff-angle');
  const side = element<HTMLSelectElement>('cliff-side'), crest = element<HTMLSelectElement>('cliff-crest');
  const strokeList = element<HTMLSelectElement>('cliff-selection');
  const remove = element<HTMLButtonElement>('cliff-remove');
  const undoButton = element<HTMLButtonElement>('author-undo'), redoButton = element<HTMLButtonElement>('author-redo');
  const perspectiveButton = element('author-perspective'), planButton = element('author-plan');
  const tools = [...document.querySelectorAll<HTMLButtonElement>('[data-brush]')];
  const currentTerrain = element<HTMLSelectElement>('terrain-template');
  const newDialog = element<HTMLDialogElement>('new-terrain-dialog');
  const generateDialog = element<HTMLDialogElement>('generate-terrain-dialog');
  const generatePreset = element<HTMLSelectElement>('generate-preset');
  const generateSize = element<HTMLSelectElement>('generate-size');
  const generateSeed = element<HTMLInputElement>('generate-seed');
  const generateRelief = element<HTMLInputElement>('generate-relief');
  const inputFile = element<HTMLInputElement>('project-file');
  const past: TerrainProject[] = [], future: TerrainProject[] = [];
  let project = newProject();
  let baked: PaintedTerrain;
  let openingMessage = 'Ready to paint.';
  try {
    const draft = localStorage.getItem(storageKey);
    if (draft) {
      const restored = parseProject(draft);
      baked = bakePaintedTerrain(restored);
      project = restored;
      openingMessage = 'Local draft restored.';
    } else {
      baked = bakePaintedTerrain(project);
    }
  } catch {
    baked = bakePaintedTerrain(project);
    openingMessage = 'The local draft could not be opened. A blank terrain is ready.';
  }
  let tool: Tool = 'raise';
  let selected: number | undefined;
  let defaults = { ...cliffDefaults };
  let pose: Pose;
  let plan = false, visible = false, frame = 0, geometryDirty = true, guideDirty = true;
  let draft: Drag | undefined, activePointer: number | undefined;
  let brushPoint: Vector3 | undefined;
  let lastBrushPosition: GroundPoint | undefined;
  let keyboardLine: GroundPoint[] = [];

  function settingsFor(stroke: CliffSettings) {
    cliffHeight.value = String(stroke.height);
    cliffAngle.value = String(stroke.angle);
    side.value = stroke.side;
    crest.value = stroke.crest;
  }

  function settings(): CliffSettings {
    if (!cliffHeight.checkValidity() || !cliffAngle.checkValidity() ||
      !Number.isFinite(cliffHeight.valueAsNumber) || !Number.isFinite(cliffAngle.valueAsNumber)) {
      throw new Error('Enter a cliff height of 2–36 m and an angle of 45–88°.');
    }
    return { height: cliffHeight.valueAsNumber, angle: cliffAngle.valueAsNumber,
      side: side.value as CliffSettings['side'], crest: crest.value as CliffSettings['crest'] };
  }

  function selectStroke(id: number | undefined) {
    const stroke = project.cliffs.find(item => item.id === id);
    selected = stroke?.id;
    strokeList.value = selected === undefined ? '' : String(selected);
    remove.disabled = !stroke;
    settingsFor(stroke ?? defaults);
    guideDirty = true;
    repaint();
  }

  function refreshProjectControls() {
    element('project-size').textContent = `${project.size} × ${project.size} m · ${project.spacing} m samples`;
    strokeList.replaceChildren(new Option('New stroke', ''), ...project.cliffs.map(stroke =>
      new Option(`Cliff ${stroke.id}`, String(stroke.id))));
    selectStroke(selected);
    undoButton.disabled = past.length === 0;
    redoButton.disabled = future.length === 0;
  }

  function saveDraft(text: string) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(project));
      status.textContent = text;
    } catch {
      status.textContent = `${text} Autosave is unavailable. Save a project file to keep your work.`;
    }
  }

  function applyProject(next: TerrainProject, mesh: PaintedTerrain) {
    const sizeChanged = project.size !== next.size;
    project = next;
    baked = mesh;
    if (sizeChanged) {
      brushPoint = undefined;
      lastBrushPosition = undefined;
      setCamera(plan);
    }
    geometryDirty = true;
    guideDirty = true;
    refreshProjectControls();
    repaint();
  }

  function commit(next: TerrainProject, text: string): boolean {
    try {
      const mesh = bakePaintedTerrain(next);
      past.push(project);
      if (past.length > historyLimit) past.shift();
      future.length = 0;
      applyProject(next, mesh);
      saveDraft(text);
      return true;
    } catch (error) {
      geometryDirty = true;
      guideDirty = true;
      status.textContent = message(error);
      repaint();
      return false;
    }
  }

  function changeHistory(redo: boolean) {
    unstage();
    const from = redo ? future : past, to = redo ? past : future;
    const next = from.pop();
    if (!next) return;
    to.push(project);
    applyProject(next, bakePaintedTerrain(next));
    saveDraft(redo ? 'Edit redone.' : 'Edit undone.');
  }

  function repaint() {
    if (frame || !visible) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!visible) return;
      if (geometryDirty) {
        try {
          viewport.redrawGeometry(draft?.type === 'height' ? bakePaintedTerrain(draft.project) : baked);
        } catch (error) {
          viewport.redrawGeometry(baked);
          status.textContent = message(error);
        }
        geometryDirty = false;
      }
      if (guideDirty) {
        const shown = draft?.type === 'edit' ? { ...project, cliffs: project.cliffs.map(stroke =>
          stroke.id === selected && draft?.type === 'edit' ? draft.stroke : stroke) } : project;
        viewport.guide(shown, selected, draft?.type === 'cliff' ? draft.points : keyboardLine);
        guideDirty = false;
      }
      viewport.mark(brushPoint, tool === 'cliff' || tool === 'edit' ? 1.15 : radius.valueAsNumber);
      viewport.render(pose);
    });
  }

  function setCamera(topDown: boolean) {
    plan = topDown;
    const middle = project.size / 2;
    pose = { alpha: topDown ? -Math.PI / 2 : -1.91, beta: topDown ? 0.001 : 0.77,
      radius: project.size * (topDown ? 1.48 : 1.58), target: [middle, project.heights[Math.floor(project.heights.length / 2)], middle] };
    planButton.setAttribute('aria-pressed', String(topDown));
    perspectiveButton.setAttribute('aria-pressed', String(!topDown));
    repaint();
  }

  function selectTool(next: Tool) {
    unstage();
    tool = next;
    for (const button of tools) button.setAttribute('aria-pressed', String(button.dataset.brush === next));
    if (next === 'cliff') {
      selectStroke(undefined);
      status.textContent = 'Paint a line at least 6 m long. The drop side is relative to the direction you paint.';
    } else if (next === 'edit') {
      status.textContent = 'Drag a cliff handle to reshape it, or drag the line to move the whole cliff.';
    } else {
      status.textContent = `${next[0].toUpperCase()}${next.slice(1)} brush ready.`;
    }
    repaint();
  }

  function unstage() {
    draft = undefined;
    keyboardLine = [];
    if (activePointer !== undefined && canvas.hasPointerCapture(activePointer)) canvas.releasePointerCapture(activePointer);
    activePointer = undefined;
    geometryDirty = true;
    guideDirty = true;
    repaint();
  }

  function pointAt(event: PointerEvent) {
    const point = viewport.pick(event.clientX, event.clientY);
    brushPoint = point;
    showCoordinates();
    repaint();
    const position = point && snap([point.x, point.z], project.size);
    if (position) lastBrushPosition = position;
    return position;
  }

  function showCoordinates() {
    const point = brushPoint;
    coordinate.textContent = point ? `X ${point.x.toFixed(1)} · Z ${point.z.toFixed(1)} · Y ${point.y.toFixed(1)} m` : '';
  }

  function findStroke(point: GroundPoint): CliffStroke | undefined {
    let nearest: CliffStroke | undefined;
    let closest = Math.max(2, pose.radius * 0.023);
    for (const stroke of project.cliffs) {
      for (let i = 1; i < stroke.points.length; i++) {
        const span = distanceToSegment(point, stroke.points[i - 1], stroke.points[i]);
        if (span < closest) {
          closest = span;
          nearest = stroke;
        }
      }
    }
    return nearest;
  }

  function appendCliff(points: readonly GroundPoint[], config: CliffSettings) {
    if (project.cliffs.length >= 32) {
      status.textContent = 'This project has 32 cliff strokes. Delete one before adding another.';
      return;
    }
    const controls = simplifyStroke(points).map(point => snap(point, project.size));
    if (controls.length < 2) {
      status.textContent = 'Paint a cliff line at least 6 m long.';
      return;
    }
    if (controls.length > 160) {
      status.textContent = 'That cliff line has too many turns. Paint a shorter section.';
      return;
    }
    const id = Math.max(0, ...project.cliffs.map(stroke => stroke.id)) + 1;
    if (commit({ ...project, cliffs: [...project.cliffs, { ...config, id, points: controls }] }, `Cliff ${id} added.`)) {
      selectTool('edit');
      selectStroke(id);
      status.textContent = `Cliff ${id} added. Drag its handles to reshape it.`;
    }
  }

  function brushConfig(): HeightBrush {
    return { tool: tool as HeightTool, radius: radius.valueAsNumber, strength: strength.valueAsNumber,
      target: Number.isFinite(targetHeight.valueAsNumber) ? clamp(targetHeight.valueAsNumber, -120, 180) : 0 };
  }

  function moveCliff(stroke: CliffStroke, dx: number, dz: number, handle?: number): CliffStroke {
    const { size } = project;
    if (handle === undefined) {
      const xs = stroke.points.map(([x]) => x), zs = stroke.points.map(([, z]) => z);
      dx = clamp(dx, -Math.min(...xs), size - Math.max(...xs));
      dz = clamp(dz, -Math.min(...zs), size - Math.max(...zs));
    }
    const points = stroke.points.map((control, index) =>
      handle === undefined || handle === index ? snap([control[0] + dx, control[1] + dz], size) : control);
    return { ...stroke, points };
  }

  function nearestHandle(stroke: CliffStroke, point: GroundPoint, radius: number) {
    let closest = radius, handle: number | undefined;
    for (const [i, control] of stroke.points.entries()) {
      const offset = distance(point, control);
      if (offset < closest) { handle = i; closest = offset; }
    }
    return handle;
  }

  function begin(event: PointerEvent) {
    if (activePointer !== undefined || (event.button !== 0 && event.button !== 1 && event.button !== 2)) return;
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    if (event.button !== 0 || event.shiftKey) {
      draft = { type: 'camera', pan: event.shiftKey || event.button === 1 || plan };
    } else {
      const point = pointAt(event);
      if (!point) return;
      if (tool === 'cliff') {
        try {
          draft = { type: 'cliff', points: [point], settings: settings() };
        } catch (error) {
          status.textContent = message(error);
          return;
        }
      } else if (tool === 'edit') {
        const original = findStroke(point);
        if (!original) return;
        selectStroke(original.id);
        const handle = nearestHandle(original, point, Math.max(1.8, pose.radius * 0.017));
        draft = { type: 'edit', from: point, original, point: handle, stroke: original };
      } else {
        const working = { ...project, heights: [...project.heights] }, brush = brushConfig();
        draft = { type: 'height', project: working, last: point, brush, changed: paintDab(working, point, brush) };
        geometryDirty = true;
      }
    }
    activePointer = event.pointerId;
    canvas.setPointerCapture(event.pointerId);
    guideDirty = true;
    repaint();
  }

  function move(event: PointerEvent) {
    if (activePointer !== undefined && activePointer !== event.pointerId) return;
    if (draft?.type === 'camera') {
      const { movementX: dx, movementY: dy } = event;
      if (draft.pan) {
        const unit = pose.radius / Math.max(canvas.clientHeight, 1);
        const [x, y, z] = pose.target;
        pose.target = [x + (dx * Math.sin(pose.alpha) - dy * Math.cos(pose.alpha)) * unit, y,
          z + (-dx * Math.cos(pose.alpha) - dy * Math.sin(pose.alpha)) * unit];
      } else {
        pose.alpha -= dx * 0.008;
        pose.beta = clamp(pose.beta - dy * 0.008, 0.05, 1.47);
      }
      repaint();
      return;
    }
    const point = pointAt(event);
    if (!point || !draft) return;
    if (draft.type === 'height') {
      const stroke = draft;
      for (const dab of pointsBetween(stroke.last, point, Math.max(0.7, stroke.brush.radius * 0.26))) {
        stroke.changed = paintDab(stroke.project, dab, stroke.brush) || stroke.changed;
        stroke.last = dab;
        geometryDirty = true;
      }
    } else if (draft.type === 'cliff') {
      const stroke = draft;
      stroke.points.push(...pointsBetween(stroke.points.at(-1)!, point, 2));
      guideDirty = true;
    } else {
      const stroke = draft;
      const dx = point[0] - stroke.from[0], dz = point[1] - stroke.from[1];
      stroke.stroke = moveCliff(stroke.original, dx, dz, stroke.point);
      guideDirty = true;
    }
    repaint();
  }

  function end(event: PointerEvent) {
    if (activePointer !== event.pointerId) return;
    const done = draft;
    draft = undefined;
    activePointer = undefined;
    if (done?.type === 'height' && done.changed) commit(done.project, `${done.brush.tool} stroke applied.`);
    if (done?.type === 'cliff') {
      const point = pointAt(event);
      if (point && distance(point, done.points.at(-1)!) >= 0.65) done.points.push(point);
      appendCliff(done.points, done.settings);
    }
    if (done?.type === 'edit' && done.stroke !== done.original) {
      commit({ ...project, cliffs: project.cliffs.map(stroke => stroke.id === done.stroke.id ? done.stroke : stroke) },
        `Cliff ${done.stroke.id} reshaped.`);
    }
    guideDirty = true;
    repaint();
  }

  function keyboard(event: KeyboardEvent) {
    const cursor = brushPoint ?? new Vector3(project.size / 2, 0, project.size / 2);
    const direction: Record<string, GroundPoint> = {
      ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, 2], ArrowDown: [0, -2],
    };
    const delta = direction[event.key];
    if (delta) {
      event.preventDefault();
      const stroke = tool === 'edit' && project.cliffs.find(item => item.id === selected);
      if (stroke && (event.shiftKey || event.ctrlKey)) {
        const handle = event.ctrlKey ? nearestHandle(stroke, [cursor.x, cursor.z], Infinity) : undefined;
        const changed = moveCliff(stroke, delta[0], delta[1], handle);
        commit({ ...project, cliffs: project.cliffs.map(item => item.id === stroke.id ? changed : item) },
          `Cliff ${stroke.id} moved.`);
        return;
      }
      const [x, z] = snap([cursor.x + delta[0], cursor.z + delta[1]], project.size);
      brushPoint = new Vector3(x, heightAtProject(project, x, z), z);
      lastBrushPosition = [x, z];
      showCoordinates();
      repaint();
    } else if (event.code === 'Space') {
      event.preventDefault();
      const point = snap([cursor.x, cursor.z], project.size);
      if (tool === 'cliff') {
        if (!keyboardLine.length || distance(keyboardLine.at(-1)!, point) >= 1) keyboardLine.push(point);
        status.textContent = 'Cliff point added. Space adds a point and Enter finishes the line.';
        guideDirty = true;
      } else if (tool === 'edit') {
        selectStroke(findStroke(point)?.id);
      } else {
        const next = { ...project, heights: [...project.heights] };
        if (paintDab(next, point, brushConfig())) commit(next, `${tool} stroke applied.`);
      }
      repaint();
    } else if (event.key === 'Enter' && keyboardLine.length) {
      event.preventDefault();
      try { appendCliff(keyboardLine, settings()); } catch (error) { status.textContent = message(error); }
      keyboardLine = [];
      guideDirty = true;
      repaint();
    } else if (event.key === 'Escape') {
      unstage();
    }
  }

  function download(name: string, data: unknown) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  canvas.addEventListener('pointerdown', begin);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', unstage);
  canvas.addEventListener('lostpointercapture', () => { if (activePointer !== undefined) unstage(); });
  canvas.addEventListener('pointerleave', () => {
    if (draft) return;
    brushPoint = undefined;
    showCoordinates();
    repaint();
  });
  canvas.addEventListener('contextmenu', event => event.preventDefault());
  canvas.addEventListener('wheel', event => {
    if (event.ctrlKey) return;
    event.preventDefault();
    pose.radius = clamp(pose.radius * Math.exp(clamp(event.deltaY, -100, 100) * 0.002), 10, 560);
    repaint();
  }, { passive: false });
  canvas.addEventListener('keydown', keyboard);
  window.addEventListener('keydown', event => {
    if (!visible || !(event.ctrlKey || event.metaKey) ||
      event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    event.preventDefault();
    changeHistory(key === 'y' || event.shiftKey);
  });
  window.addEventListener('resize', repaint);
  for (const button of tools) button.addEventListener('click', () => selectTool(button.dataset.brush as Tool));
  radius.addEventListener('input', () => {
    element('brush-radius-value').textContent = `${radius.value} m`;
    repaint();
  });
  strength.addEventListener('input', () => { element('brush-strength-value').textContent = `${strength.value} m`; });
  element('sample-height').addEventListener('click', () => {
    const [x, z] = lastBrushPosition ?? [project.size / 2, project.size / 2];
    targetHeight.value = String(Math.round(heightAtProject(project, x, z) * 10) / 10);
    selectTool('flatten');
  });
  strokeList.addEventListener('change', () => {
    selectTool(strokeList.value ? 'edit' : 'cliff');
    selectStroke(strokeList.value ? Number(strokeList.value) : undefined);
  });
  for (const input of [cliffHeight, cliffAngle, side, crest]) input.addEventListener('change', () => {
    try {
      const options = settings();
      if (selected === undefined) {
        defaults = options;
      } else {
        const updated = project.cliffs.map(stroke => stroke.id === selected ? { ...stroke, ...options } : stroke);
        if (!commit({ ...project, cliffs: updated }, `Cliff ${selected} updated.`)) selectStroke(selected);
      }
    } catch (error) {
      status.textContent = message(error);
      selectStroke(selected);
    }
  });
  remove.addEventListener('click', () => {
    const id = selected;
    if (id !== undefined) commit({ ...project, cliffs: project.cliffs.filter(stroke => stroke.id !== id) }, `Cliff ${id} deleted.`);
  });
  undoButton.addEventListener('click', () => changeHistory(false));
  redoButton.addEventListener('click', () => changeHistory(true));
  perspectiveButton.addEventListener('click', () => setCamera(false));
  planButton.addEventListener('click', () => setCamera(true));
  element<HTMLInputElement>('author-wireframe').addEventListener('change', event => {
    viewport.setWireframe((event.currentTarget as HTMLInputElement).checked);
    repaint();
  });
  element('project-new').addEventListener('click', () => {
    newDialog.returnValue = '';
    newDialog.showModal();
  });
  newDialog.addEventListener('close', () => {
    if (newDialog.returnValue !== 'create') return;
    const base = currentTerrain.value === 'valley' ? makeTerrain('valley') : undefined;
    commit(base ? newProject(base.size, base.heights) : newProject(Number(currentTerrain.value)), 'New terrain created.');
    setCamera(false);
  });
  element('project-generate').addEventListener('click', () => {
    generateSize.value = String(project.size);
    generateDialog.returnValue = '';
    generateDialog.showModal();
  });
  generateRelief.addEventListener('input', () => {
    element('generate-relief-value').textContent = `${generateRelief.value} m`;
  });
  element('randomize-terrain-seed').addEventListener('click', () => {
    generateSeed.value = String(crypto.getRandomValues(new Uint32Array(1))[0]);
  });
  generateDialog.addEventListener('close', () => {
    if (generateDialog.returnValue !== 'generate') return;
    const preset = generatePreset.value as TerrainPreset, seed = generateSeed.valueAsNumber;
    try {
      const next = generateTerrainProject({ preset, seed, size: Number(generateSize.value), relief: generateRelief.valueAsNumber });
      unstage();
      if (commit(next, `Generated ${generatorLabels[preset].toLowerCase()} · seed ${seed}.`)) setCamera(false);
    } catch (error) {
      status.textContent = message(error);
    }
  });
  element('project-open').addEventListener('click', () => inputFile.click());
  inputFile.addEventListener('change', async () => {
    const file = inputFile.files?.[0];
    inputFile.value = '';
    if (!file) return;
    try {
      if (file.size > 4 * 1024 * 1024) throw new Error('The project file is too large.');
      const opened = parseProject(await file.text());
      unstage();
      if (commit(opened, `Opened ${file.name}.`)) setCamera(false);
    } catch (error) { status.textContent = message(error); }
  });
  element('project-save').addEventListener('click', () => {
    download('terrain-lab-project.json', project);
    status.textContent = 'Project saved with editable heights and cliff strokes.';
  });
  element('terrain-export').addEventListener('click', () => {
    download('terrain-lab-surface.json', { format: 'terrain-lab-surface', version: 1, units: 'metres',
      axes: 'X east, Y up, Z north', size: project.size, spacing: project.spacing, surface: baked });
    status.textContent = 'Indexed terrain surface exported.';
  });

  setCamera(false);
  refreshProjectControls();
  status.textContent = openingMessage;
  return {
    show() {
      visible = true;
      repaint();
      void viewport.scene.whenReadyAsync().then(repaint);
    },
    hide() { visible = false; unstage(); },
  };
}
