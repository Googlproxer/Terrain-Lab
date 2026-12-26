import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { saveDraft, readDraft } from '@/lib/draft';
import { download, readBuild, readProjectFile, toJson } from '@/lib/files';
import { writeElevationExr, type BakeHeight } from '@/lib/formats';
import { greenhouses } from '@/lib/game-rules';
import type { GroundPoint } from '@/lib/heightfield';
import { emptyHistory, historyReducer } from '@/lib/history';
import type { MapRenderer, MapSelection } from '@/lib/map-renderer';
import { exportLayout, isMarkerKind, labels, markerIssue, place, placeWater, projectWater, sample, validId,
  type Marker, type MarkerKind, type Project } from '@/lib/project';
import { openStarter, type Starter } from '@/lib/starter';
import { toolHint, type BrushSettings, type Tool } from '@/lib/tools';
import { maxWaterBodies, type WaterBody } from '@/lib/water';
import { usePlanning } from './use-planning';

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

/** A question that waits for the height dialog. */
export interface HeightQuestion {
  heights: readonly BakeHeight[];
  answer: (height?: BakeHeight) => void;
}

/**
 * The editor's state and everything people can do to it. Components read it through `useEditor`.
 * Rules about maps belong in `lib/`; this only decides when to apply them.
 */
export function useMapEditor(starter: Starter) {
  const [history, dispatch] = useReducer(historyReducer, emptyHistory);
  const { project } = history;
  const [selection, setSelection] = useState<MapSelection | null>(null);
  const [tool, setTool] = useState<Tool>('select');
  const [brush, setBrush] = useState<BrushSettings>({ radius: 8, strength: .8, treeRadius: 12, target: '8' });
  const [view, setView] = useState({ contours: true, showTrees: true, original: false });
  const [status, setStatus] = useState({ text: 'Opening the map…', error: false });
  const [busy, setBusy] = useState(true);
  const [question, setQuestion] = useState<HeightQuestion | null>(null);
  /** Goes up when another map opens, so the map view starts afresh. */
  const [mapNumber, setMapNumber] = useState(0);
  /** The map view fills this in, for the few actions that move the map from outside it. */
  const rendererRef = useRef<MapRenderer>(null);

  const say = (text: string, error = false) => setStatus({ text, error });
  const changeBrush = (change: Partial<BrushSettings>) => setBrush(current => ({ ...current, ...change }));
  const changeView = (change: Partial<typeof view>) => setView(current => ({ ...current, ...change }));

  // Everything below follows from the project, so it is worked out rather than stored.
  const { columns, rows, base, heights, waterBodies, markers } = project ?? {};
  const water = useMemo(() => columns && rows && base && heights && waterBodies
    ? projectWater({ columns, rows, base, heights, waterBodies }) : null, [columns, rows, base, heights, waterBodies]);
  const warnings = useMemo(() => {
    const found = new Map(water?.issues);
    for (const marker of markers ?? []) {
      const issue = markerIssue({ columns: columns!, rows: rows!, base: base!, heights: heights!, markers: markers! }, marker, water!);
      if (issue) found.set(marker.id, issue);
    }
    return found;
  }, [columns, rows, base, heights, markers, water]);
  const selectedMarker = selection?.type === 'marker' ? markers?.find(item => item.id === selection.id) : undefined;
  const selectedWater = selection?.type === 'water' ? waterBodies?.find(item => item.id === selection.id) : undefined;
  const planning = usePlanning(project, water, mapNumber, () =>
    say('The map check stopped working. Reload the page to try again.', true));

  // A Client Component also renders during the build, where there is no draft to read. That waits for the browser.
  useEffect(() => {
    let left = false;
    async function start() {
      let opened: Project | null = null, message = 'Local authoring draft restored.', error = false;
      try {
        try { opened = readDraft(); message = opened ? message : 'Fernwater ready for authoring.'; }
        catch { message = 'The local draft could not be restored. Fernwater is open instead.'; }
        opened ??= await openStarter(starter);
      } catch (reason) { message = errorText(reason); error = true; }
      if (left) return;
      if (opened) dispatch({ type: 'start', project: opened });
      setStatus({ text: message, error });
      setBusy(false);
    }
    void start();
    return () => { left = true; };
  }, [starter]);

  function remember(next: Project | null, message: string) {
    if (saveDraft(next)) say(message);
    else say(`${message} Save a project file to keep this draft.`, true);
  }
  function commit(next: Project, message: string) {
    dispatch({ type: 'commit', project: next });
    remember(next, message);
  }
  function step(type: 'undo' | 'redo') {
    const from = type === 'undo' ? history.past : history.future;
    if (busy || !from.length) return;
    dispatch({ type });
    if (tool === 'move' || tool === 'move-water') setTool('select');
    remember(from.at(-1)!, type === 'undo' ? 'Edit undone.' : 'Edit redone.');
  }

  /** Runs one file task at a time and reports what goes wrong. */
  async function load(read: () => Promise<Project | undefined>, message: string) {
    if (busy) return;
    setBusy(true);
    try {
      const next = await read();
      if (!next) return;
      setSelection(null);
      setTool('select');
      changeView({ original: false });
      planning.reset();
      setMapNumber(number => number + 1);
      commit(next, message);
    } catch (error) { say(errorText(error), true); }
    finally { setBusy(false); }
  }
  const askHeight = (choices: readonly BakeHeight[]) => new Promise<BakeHeight | undefined>(resolve => {
    setQuestion({ heights: choices, answer(height) { setQuestion(null); resolve(height); } });
  });

  function pickTool(next: Tool) {
    setTool(next);
    const hint = toolHint(next);
    if (hint) say(hint);
    if (next === 'garden') showGarden(planning.startGarden());
  }
  function showGarden(spot: GroundPoint | null | undefined) {
    if (spot) rendererRef.current?.show([spot], greenhouses[planning.gardenKind].reach * 5);
  }
  function select(next: MapSelection | null) {
    setSelection(next);
    setTool('select');
  }

  function putMarker(point: GroundPoint, kind: MarkerKind, moving?: Marker) {
    if (!project || !water) return;
    const marker = place(project, kind, point, moving);
    if (moving && marker.x === moving.x && marker.z === moving.z) { setTool('select'); return; }
    const known = project.markers.some(item => item.id === marker.id);
    if (!known && project.markers.length >= 512) { say('The project already contains 512 markers.', true); return; }
    const next = { ...project, markers: known ? project.markers.map(item => item.id === marker.id ? marker : item) : [...project.markers, marker] };
    setSelection({ type: 'marker', id: marker.id });
    commit(next, `${labels[kind]} ${moving ? 'moved' : 'placed'}.`);
    const issue = markerIssue(next, marker, water);
    if (issue) say(`${labels[kind]}. ${issue}.`, true);
    if (moving || kind === 'spawn') setTool('select');
  }
  function putWater(point: GroundPoint, moving?: WaterBody) {
    if (!project) return;
    if (!moving && project.waterBodies.length >= maxWaterBodies) {
      say(`This project already has ${maxWaterBodies} water bodies.`, true);
      return;
    }
    const body = placeWater(project, point, moving);
    setTool('select');
    if (moving && body.x === moving.x && body.z === moving.z) return;
    setSelection({ type: 'water', id: body.id });
    const bodies = moving ? project.waterBodies.map(item => item.id === body.id ? body : item) : [...project.waterBodies, body];
    commit({ ...project, waterBodies: bodies, authoredWater: true },
      moving ? 'Water pin moved.' : 'Water body added. Adjust its level to fit the basin.');
  }
  function movePin(pin: MapSelection, point: GroundPoint) {
    if (pin.type === 'water') {
      const body = project?.waterBodies.find(item => item.id === pin.id);
      if (body) putWater(point, body);
    } else {
      const marker = project?.markers.find(item => item.id === pin.id);
      if (marker) putMarker(point, marker.kind, marker);
    }
  }

  return {
    project, water, warnings, selection, selectedMarker, selectedWater, tool, brush, view, status, busy, question, mapNumber,
    planning, rendererRef,
    /** Map tools need a map, and wait while a file opens. */
    disabled: !project || busy,
    canUndo: !busy && history.past.length > 0,
    canRedo: !busy && history.future.length > 0,
    say, changeBrush, changeView, commit, pickTool, select, movePin, showGarden,
    undo: () => step('undo'),
    redo: () => step('redo'),

    /** One click with any tool that isn't a brush. */
    clickMap(point: GroundPoint) {
      if (!project) return;
      if (tool === 'select') select(null);
      else if (tool === 'garden') planning.moveGarden(point);
      else if (tool === 'add-water') putWater(point);
      else if (tool === 'move' || tool === 'move-water') { if (selection) movePin(selection, point); }
      else if (tool === 'sample') {
        const target = sample(project, point, view.original).toFixed(2);
        changeBrush({ target });
        setTool('flatten');
        say(`Flatten height set to ${target} m.`);
      } else if (isMarkerKind(tool)) putMarker(point, tool);
    },

    // The fields below return false when the value isn't usable, so the field goes back to the last good one.
    renameMap(text: string) {
      const worldId = text.trim();
      if (!project) return false;
      if (!validId(worldId)) { say('Use lowercase letters, numbers and dashes for the map ID.', true); return false; }
      if (worldId !== project.worldId) commit({ ...project, worldId }, 'Map ID updated.');
      return true;
    },
    setQuantity(quantity: number) {
      if (!project || !selectedMarker) return false;
      if (!Number.isSafeInteger(quantity) || quantity < 1) { say('Enter a positive whole number for the deposit quantity.', true); return false; }
      if (quantity !== selectedMarker.quantity) {
        commit({ ...project, markers: project.markers.map(item => item.id === selectedMarker.id ? { ...item, quantity } : item) },
          'Deposit quantity updated.');
      }
      return true;
    },
    setWaterLevel(levelM: number) {
      if (!project || !selectedWater) return false;
      if (!Number.isFinite(levelM)) { say('Enter an elevation for this water body.', true); return false; }
      if (levelM !== selectedWater.levelM) {
        commit({ ...project, authoredWater: true,
          waterBodies: project.waterBodies.map(item => item.id === selectedWater.id ? { ...item, levelM } : item) }, 'Water level updated.');
      }
      return true;
    },
    renameWater(text: string) {
      const name = text.trim();
      if (!project || !selectedWater) return false;
      if (!name) { say('Enter a name for this water body.', true); return false; }
      if (name !== selectedWater.name) {
        commit({ ...project, waterBodies: project.waterBodies.map(item => item.id === selectedWater.id ? { ...item, name } : item) },
          'Water body renamed.');
      }
      return true;
    },
    removeMarker() {
      if (!project || !selectedMarker) return;
      select(null);
      commit({ ...project, markers: project.markers.filter(item => item.id !== selectedMarker.id) }, 'Marker removed.');
    },
    removeWater() {
      if (!project || !selectedWater) return;
      select(null);
      commit({ ...project, authoredWater: true, waterBodies: project.waterBodies.filter(item => item.id !== selectedWater.id) },
        'Water body removed.');
    },

    openProject: (file: File) => load(() => readProjectFile(file), 'Project opened.'),
    openBuild: (files: readonly File[]) => load(() => readBuild(files, askHeight), 'Heightfield opened.'),
    saveProject() {
      if (!project) return;
      download(`${project.worldId}.project.json`, toJson(project), 'application/json');
      say('Editable project downloaded.');
    },
    exportElevation() {
      if (!project) return;
      const changes = project.heights.map((height, i) => height - project.base[i]);
      download(`${project.worldId}.elevation-edits.exr`, writeElevationExr(project.columns + 1, project.rows + 1, changes), 'image/x-exr');
      say('Signed elevation changes downloaded in metres.');
    },
    exportLayout() {
      if (!project) return;
      try {
        download(`${project.worldId}.layout.json`, toJson(exportLayout(project)), 'application/json');
        say('Scrapworks layout downloaded.');
      } catch (error) { say(errorText(error), true); }
    },
  };
}
export type MapEditorState = ReturnType<typeof useMapEditor>;
