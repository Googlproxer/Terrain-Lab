import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { GroundPoint } from '@/lib/heightfield';
import { createMapRenderer, type MapSelection } from '@/lib/map-renderer';
import { describeSpot } from '@/lib/plan-views';
import { sample } from '@/lib/project';
import { startStroke, type Stroke } from '@/lib/stroke';
import { brushRadius, ignoresPins, type Tool } from '@/lib/tools';
import { treeAreaAt } from '@/lib/trees';
import { useEditor } from './editor-context';
import { MapHeading } from './map-heading';
import { PlanKey } from './plan-key';

interface PinDrag {
  pin: MapSelection;
  pointerId: number;
  origin: GroundPoint;
  start: GroundPoint;
  clientX: number;
  clientY: number;
  /** Set once the pointer has moved far enough to be a drag rather than a click. */
  position?: GroundPoint;
}

const arrows: Record<string, GroundPoint> = { ArrowUp: [0, 2], ArrowDown: [0, -2], ArrowLeft: [-2, 0], ArrowRight: [2, 0] };

/**
 * The map, and painting and dragging on it. The canvas is drawn by `lib/map-renderer.ts`. React keeps
 * the state and says when to redraw. Things that change many times a second, such as the cursor, stay
 * in this component so that moving the mouse doesn't re-render the panels.
 */
export function MapView() {
  const editor = useEditor();
  const { project, water, warnings, selection, tool, brush, view, busy, planning, rendererRef } = editor;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [cursor, setCursor] = useState<GroundPoint | null>(null);
  const [drag, setDrag] = useState<PinDrag | null>(null);
  /** The working copy while painting. `dabs` goes up as it changes in place. */
  const [painting, setPainting] = useState<Pick<Stroke, 'project' | 'paints'> & { dabs: number } | null>(null);
  // Refs hold what a gesture needs between events without redrawing anything.
  const stroke = useRef<Stroke>(null);
  const pan = useRef<{ x: number; y: number }>(null);
  const gardenDrag = useRef(false);
  const lastPoint = useRef<GroundPoint>(null);

  const shown = painting?.project ?? project;
  const drawScene = useEffectEvent(() => rendererRef.current?.draw({
    project: shown, water, original: view.original, contours: view.contours, showTrees: view.showTrees,
    heightDabs: painting?.paints === 'heights' ? painting.dabs : 0, treeDabs: painting?.paints === 'trees' ? painting.dabs : 0,
    cursor: drag ? null : cursor, brushRadius: brushRadius(tool, brush), selected: selection, warnings, drag, plan: planning.drawing,
  }));

  // Draws at most once a frame, however many changes ask for it.
  const frame = useRef(0);
  const requestDraw = useEffectEvent(() => {
    frame.current ||= requestAnimationFrame(() => { frame.current = 0; drawScene(); });
  });
  useLayoutEffect(() => {
    const created = rendererRef.current = createMapRenderer(canvas.current!, () => requestDraw());
    return () => {
      created.destroy();
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      if (rendererRef.current === created) rendererRef.current = null;
    };
  }, [rendererRef]);
  // No dependency list: every render of this component is a change to the map.
  useLayoutEffect(() => { requestDraw(); });

  // React listens for the wheel passively, which would let the page scroll too.
  const zoomAt = useEffectEvent((event: WheelEvent) => {
    if (!project || stroke.current || drag) return;
    event.preventDefault();
    rendererRef.current?.zoom(event.deltaY < 0 ? 1.2 : 1 / 1.2, event.clientX, event.clientY);
  });
  useEffect(() => {
    const element = canvas.current!, listener = (event: WheelEvent) => zoomAt(event);
    element.addEventListener('wheel', listener, { passive: false });
    return () => element.removeEventListener('wheel', listener);
  }, []);

  /** The map position under the pointer, or null outside the map. */
  function at(event: PointerEvent): GroundPoint | null {
    if (!project || !rendererRef.current) return null;
    const point = rendererRef.current.point(event);
    return point[0] >= 0 && point[0] <= project.columns * 2 && point[1] >= 0 && point[1] <= project.rows * 2 ? point : null;
  }
  function moveCursor(point: GroundPoint | null) {
    setCursor(point);
    if (point) lastPoint.current = point;
  }

  /** Uses the current tool where there is no pin. */
  function applyTool(point: GroundPoint) {
    if (!project || busy) return;
    if (tool === 'flatten' && !Number.isFinite(Number.parseFloat(brush.target))) {
      editor.say('Enter a target elevation to flatten the terrain.', true);
      return;
    }
    const started = startStroke(project, tool, brush, point);
    if (!started) { editor.clickMap(point); return; }
    stroke.current = started;
    // Painting shows what it changes.
    editor.changeView(started.paints === 'heights' ? { original: false } : { showTrees: true });
    setPainting({ project: started.project, paints: started.paints, dabs: 1 });
  }
  function finishStroke(cancel = false) {
    const finished = stroke.current;
    if (!finished) return;
    stroke.current = null;
    setPainting(null);
    // An undo from the keyboard can replace the map in the middle of a stroke.
    if (!cancel && finished.changed && finished.previous === project) editor.commit(finished.project, finished.label);
  }
  function endGesture(cancel = false) {
    pan.current = null;
    gardenDrag.current = false;
    finishStroke(cancel);
  }

  function dragPosition(from: PinDrag, event: PointerEvent): GroundPoint | undefined {
    if (!from.position && Math.hypot(event.clientX - from.clientX, event.clientY - from.clientY) < 4) return;
    const [x, z] = rendererRef.current!.point(event);
    return [from.origin[0] + x - from.start[0], from.origin[1] + z - from.start[1]];
  }
  function finishDrag(from: PinDrag, event: PointerEvent, drop = false) {
    if (event.pointerId !== from.pointerId) return;
    const point = at(event), position = drop && point ? dragPosition(from, event) : undefined;
    moveCursor(point);
    setDrag(null);
    if (position) editor.movePin(from.pin, position);
  }

  function pointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (drag || stroke.current || pan.current || busy) return;
    const { currentTarget, pointerId, clientX, clientY } = event;
    if (event.button === 1 || event.button === 2) {
      pan.current = { x: clientX, y: clientY };
      currentTarget.setPointerCapture(pointerId);
      return;
    }
    const point = event.button === 0 && at(event);
    if (!point) return;
    currentTarget.focus();
    moveCursor(point);
    const pin = pinAt(tool, point);
    if (pin) {
      editor.select(pin);
      const item = (pin.type === 'marker' ? project!.markers : project!.waterBodies).find(({ id }) => id === pin.id)!;
      setDrag({ pin, pointerId, origin: [item.x, item.z], start: point, clientX, clientY });
      currentTarget.setPointerCapture(pointerId);
      return;
    }
    applyTool(point);
    gardenDrag.current = tool === 'garden';
    if (stroke.current || gardenDrag.current) currentTarget.setPointerCapture(pointerId);
  }
  const pinAt = (current: Tool, point: GroundPoint) => ignoresPins(current) ? null : rendererRef.current?.hit(point) ?? null;

  function pointerMove(event: PointerEvent<HTMLCanvasElement>) {
    if (drag) {
      const position = event.pointerId === drag.pointerId && dragPosition(drag, event);
      if (position) setDrag({ ...drag, position });
      return;
    }
    if (pan.current) {
      rendererRef.current?.pan(event.clientX - pan.current.x, event.clientY - pan.current.y);
      pan.current = { x: event.clientX, y: event.clientY };
      return;
    }
    const point = at(event);
    moveCursor(point);
    if (!point) return;
    if (gardenDrag.current) planning.moveGarden(point);
    if (stroke.current?.extend(point)) setPainting(current => current && { ...current, dabs: current.dabs + 1 });
  }

  function keyDown(event: KeyboardEvent<HTMLCanvasElement>) {
    if (drag) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setDrag(null);
      event.currentTarget.releasePointerCapture(drag.pointerId);
      return;
    }
    if (!project || busy || stroke.current) return;
    const point = lastPoint.current ?? [project.columns, project.rows], arrow = arrows[event.key];
    if (arrow) {
      event.preventDefault();
      moveCursor([Math.max(0, Math.min(project.columns * 2, point[0] + arrow[0])),
        Math.max(0, Math.min(project.rows * 2, point[1] + arrow[1]))]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      editor.select(selection);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      moveCursor(point);
      const pin = pinAt(tool, point);
      if (pin) editor.select(pin);
      else applyTool(point);
      finishStroke();
    }
  }

  return (
    <section className="atlas" aria-labelledby="map-name">
      <MapHeading />
      <div className="map-frame">
        <canvas ref={canvas} id="terrain-map" className={drag?.position ? 'dragging-pin' : undefined} tabIndex={0}
          aria-label="Terrain map" aria-describedby="map-keys"
          onPointerDown={pointerDown} onPointerMove={pointerMove}
          onPointerUp={event => { if (drag) finishDrag(drag, event, true); else endGesture(); }}
          onLostPointerCapture={event => { if (drag) finishDrag(drag, event); else endGesture(); }}
          onPointerCancel={event => { if (drag) finishDrag(drag, event); else endGesture(true); }}
          onPointerLeave={() => { if (!stroke.current && !drag) setCursor(null); }}
          onContextMenu={event => event.preventDefault()} onKeyDown={keyDown} />
        <span className="north" role="img" aria-label="North is up">↑ <b>N</b></span>
        <PlanKey view={planning.view} />
        {!project && !busy && (
          <div className="empty" id="empty">
            <p>Open a LibreTerrain build to begin.</p>
            <span>Choose the folder containing build.json and the PNG 16 heightfield.</span>
          </div>
        )}
      </div>
      <div className="map-footer">
        <span id="map-keys">Click pins to select. Drag pins to move. Arrows move cursor. Enter uses the tool. Right-drag pans.</span>
        <span id="readout">
          {shown && cursor
            ? `X ${cursor[0].toFixed(1)} m   Z ${cursor[1].toFixed(1)} m   Elevation ${sample(shown, cursor, view.original).toFixed(2)} m   Trees ${treeAreaAt(shown, cursor).label}`
            : 'X — \u00a0 Z — \u00a0 Elevation — \u00a0 Trees —'}
        </span>
        <span id="plan-readout">{describeSpot(planning.plan, cursor)}</span>
      </div>
    </section>
  );
}
