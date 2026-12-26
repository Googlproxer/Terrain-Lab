import { clamp, type GroundPoint } from './heightfield.ts';
import { mapRules, type Region } from './game-rules.ts';
import { planColours, type PlanDrawing } from './plan-views.ts';
import { markerKinds, projectWater, type Project } from './project.ts';
import { takesTrees, treeAreas, type TreeTool } from './trees.ts';
import type { WaterPreview } from './water.ts';

export interface MapSelection {
  type: 'marker' | 'water';
  id: string;
}

/** Everything the map shows. The renderer redraws the slow layers only when their parts change. */
export interface Scene {
  project: Project | null;
  water: WaterPreview | null;
  original: boolean;
  contours: boolean;
  showTrees: boolean;
  /** Strokes change heights and trees in place, so these count the changes that identity can't show. */
  heightDabs: number;
  treeDabs: number;
  cursor: GroundPoint | null;
  brushRadius: number;
  selected: MapSelection | null;
  warnings: ReadonlyMap<string, string>;
  drag: { pin: MapSelection; position?: GroundPoint } | null;
  plan: PlanDrawing;
}

/** Runs `action` when any of the values differs from the last call. */
function whenChanged() {
  let last: readonly unknown[] | undefined;
  return (values: readonly unknown[], action: () => void) => {
    if (last && values.every((value, i) => Object.is(value, last![i]))) return;
    last = values;
    action();
  };
}

/** Map tints for the painted areas. The path tint covers every other tile, so it reads as thinner. */
const treeTints: Record<TreeTool, readonly [red: number, green: number, blue: number, alpha: number]> = {
  unpaint: [0, 0, 0, 0],
  forest: [6, 74, 40, 175],
  meadow: [250, 220, 96, 140],
  path: [255, 150, 80, 215],
};

/** Draws the map on a canvas and keeps its zoom and position. It knows nothing about React. */
export function createMapRenderer(canvas: HTMLCanvasElement, requestDraw: () => void) {
  const ctx = canvas.getContext('2d')!;
  const terrain = document.createElement('canvas');
  const raster = terrain.getContext('2d')!;
  const cover = document.createElement('canvas');
  const coverRaster = cover.getContext('2d')!;
  const plan = document.createElement('canvas');
  const planRaster = plan.getContext('2d')!;
  let zoom = 1, panX = 0, panY = 0;
  let view = { left: 0, top: 0, scale: 1, width: 1, depth: 1 };

  let hits: { selection: MapSelection; x: number; y: number; radius: number }[] = [];

  function bake(project: Project, original: boolean, contour: boolean, water: WaterPreview) {
    const stride = project.columns + 1;
    const subdivisions = Math.max(1, Math.ceil(380 / Math.max(project.columns, project.rows)));
    const cols = project.columns * subdivisions + 1, rows = project.rows * subdivisions + 1;
    terrain.width = cols;
    terrain.height = rows;
    const picture = raster.createImageData(cols, rows), pixels = picture.data;
    const source = original ? project.base : project.heights;
    const heights = new Float32Array(cols * rows);
    for (let z = 0; z < rows; z++) {
      const row = Math.min(project.rows - 1, Math.floor(z / subdivisions)), dz = z / subdivisions - row;
      for (let x = 0; x < cols; x++) {
        const col = Math.min(project.columns - 1, Math.floor(x / subdivisions)), dx = x / subdivisions - col;
        const i = row * stride + col, h = source[i], next = source[i + stride + 1];
        const side = dx >= dz ? source[i + 1] : source[i + stride];
        heights[z * cols + x] = h + (side - h) * Math.max(dx, dz) + (next - side) * Math.min(dx, dz);
      }
    }
    const baseline = project.low;
    const relief = Math.max(20, heights.reduce((top, height) => Math.max(top, height), baseline) - baseline);
    for (let z = 0; z < rows; z++) {
      for (let x = 0; x < cols; x++) {
        const id = z * cols + x, h = heights[id];
        const west = heights[id - (x > 0 ? 1 : 0)], east = heights[id + (x < cols - 1 ? 1 : 0)];
        const south = heights[id - (z > 0 ? cols : 0)], north = heights[id + (z < rows - 1 ? cols : 0)];
        const normalX = (west - east) * subdivisions / 4, normalZ = (south - north) * subdivisions / 4;
        const sun = (.88 - .42 * normalX + .56 * normalZ) / Math.hypot(normalX, normalZ, 1);
        const elevation = clamp((h - baseline) / relief, 0, 1);
        const steep = clamp(Math.hypot(normalX, normalZ) * .62 - .14, 0, 1);
        const level = water.levelAt(x * 2 / subdivisions, z * 2 / subdivisions);
        let red = 108 + 38 * elevation + 45 * steep;
        let green = 131 + 25 * elevation - 12 * steep;
        let blue = 79 + 30 * elevation + 26 * steep;
        let light = .66 + .44 * clamp(sun, 0, 1.3);
        if (level !== undefined && h < level) {
          const shallow = clamp(1 - (level - h) / 7, 0, 1);
          red = 24 + 40 * shallow; green = 65 + 64 * shallow; blue = 82 + 50 * shallow;
          light = 1;
        } else if (contour && Math.floor(h / 5) !== Math.floor(Math.min(h, west, south) / 5)) {
          light *= .74;
        }
        const dst = ((rows - 1 - z) * cols + x) * 4;
        pixels[dst] = red * light;
        pixels[dst + 1] = green * light;
        pixels[dst + 2] = blue * light;
        pixels[dst + 3] = 255;
      }
    }
    raster.putImageData(picture, 0, 0);
  }

  function bakeTrees(project: Project, water: WaterPreview) {
    const { columns, rows, trees } = project;
    cover.width = columns;
    cover.height = rows;
    const picture = coverRaster.createImageData(columns, rows);
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const { tool } = treeAreas[trees[row * columns + column]];
        if (tool === 'unpaint' || (tool === 'path' && (row + column) % 2)) continue;
        const [red, green, blue, alpha] = treeTints[tool];
        const faded = tool !== 'meadow' && !takesTrees(project, water, column, row);
        picture.data.set([red, green, blue, faded ? alpha * .3 : alpha], ((rows - 1 - row) * columns + column) * 4);
      }
    }
    coverRaster.putImageData(picture, 0, 0);
  }

  /** Colours the 2 m tiles for a planning view. Tiles without a colour show the terrain. */
  function bakePlan(columns: number, rows: number, colour: (tile: number) => readonly number[] | undefined) {
    plan.width = columns;
    plan.height = rows;
    const picture = planRaster.createImageData(columns, rows);
    for (let tile = 0; tile < columns * rows; tile++) {
      const value = colour(tile);
      if (value) picture.data.set(value, ((rows - 1 - Math.floor(tile / columns)) * columns + tile % columns) * 4);
    }
    planRaster.putImageData(picture, 0, 0);
  }

  function point(event: Pick<PointerEvent, 'clientX' | 'clientY'>): GroundPoint {
    const box = canvas.getBoundingClientRect();
    return [(event.clientX - box.left - view.left) / view.scale,
      view.depth - (event.clientY - box.top - view.top) / view.scale];
  }

  const terrainLayer = whenChanged(), treeLayer = whenChanged(), planLayer = whenChanged();

  function draw({ project, water, original, contours, showTrees, heightDabs, treeDabs, cursor, brushRadius: radius,
    selected, warnings, drag, plan: planning }: Scene) {
    hits = [];
    if (project && water) {
      const { heights, trees } = project;
      terrainLayer([original ? project.base : heights, water, original, contours, heightDabs], () =>
        bake(project, original, contours, original ? projectWater(project, true) : water));
      treeLayer([trees, heights, water, heightDabs, treeDabs], () => bakeTrees(project, water));
    }
    planLayer([planning.view, planning.plan], () => {
      const { columns, rows } = planning.plan?.ground ?? { columns: 1, rows: 1 };
      bakePlan(columns, rows, planColours(planning.view, planning.plan));
    });
    const { width, height } = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (!project || width < 32 || height < 32) return;
    const mapW = project.columns * 2, mapD = project.rows * 2;
    const scale = Math.min((width - 36) / mapW, (height - 36) / mapD) * zoom;
    const left = (width - mapW * scale) / 2 + panX, top = (height - mapD * scale) / 2 + panY;
    view = { scale, left, top, width: mapW, depth: mapD };
    const x = (value: number) => left + value * scale;
    const y = (value: number) => top + (mapD - value) * scale;
    ctx.drawImage(terrain, left, top, mapW * scale, mapD * scale);
    if (showTrees) {
      // Keep painted tiles crisp when zoomed in. Smooth the path checks once tiles near pixel size.
      ctx.imageSmoothingEnabled = scale * dpr < 2;
      ctx.drawImage(cover, left, top, mapW * scale, mapD * scale);
      ctx.imageSmoothingEnabled = true;
    }
    ctx.imageSmoothingEnabled = scale * dpr < 2;
    ctx.drawImage(plan, left, top, mapW * scale, mapD * scale);
    ctx.imageSmoothingEnabled = true;
    ctx.strokeStyle = '#8c9d83';
    ctx.lineWidth = 1;
    ctx.strokeRect(left, top, mapW * scale, mapD * scale);
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, mapW * scale, mapD * scale);
    ctx.clip();
    function circle(px: number, py: number, size: number) {
      ctx.moveTo(px + size, py);
      ctx.arc(px, py, size, 0, Math.PI * 2);
    }
    /** Text that stays readable over any terrain. */
    function label(text: string, px: number, py: number) {
      ctx.font = '650 13px system-ui';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#15231e';
      ctx.strokeText(text, px, py);
      ctx.fillStyle = '#fffceb';
      ctx.fillText(text, px, py);
    }
    /** Half the joining distance around each deposit, so circles that touch belong to one region. */
    function outline(region: Region) {
      ctx.beginPath();
      if (!region.resource) circle(x(region.x), y(region.z), mapRules.startZone * scale);
      else for (const deposit of region.deposits) circle(x(deposit.x + 1), y(deposit.z + 1), mapRules.regionLink / 2 * scale);
      const { colour } = markerKinds[region.resource ?? 'spawn'];
      ctx.fillStyle = colour + '59';
      ctx.fill();
      ctx.strokeStyle = colour;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    planning.regions.forEach(outline);
    const { garden } = planning;
    if (garden) {
      ctx.fillStyle = '#3f9a45d9';
      for (const tile of garden.land) {
        const column = tile % project.columns, row = Math.floor(tile / project.columns);
        ctx.fillRect(x(column * 2), y(row * 2 + 2), 2 * scale + .5, 2 * scale + .5);
      }
      ctx.beginPath();
      for (const tree of garden.trees) circle(x(tree.x), y(tree.z), tree.radius * scale);
      ctx.fillStyle = '#0d4a26';
      ctx.fill();
      ctx.fillStyle = garden.buildable ? '#fffceb' : '#ffb3a1';
      ctx.fillRect(x(garden.x - 2), y(garden.z + 1.5), 4 * scale, 3 * scale);
      ctx.beginPath();
      circle(x(garden.x), y(garden.z), garden.reach * scale);
      ctx.strokeStyle = '#15231e';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.strokeStyle = '#fffceb';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    function pin(selection: MapSelection, px: number, py: number, fill: string, letter: string) {
      const active = selection.id === selected?.id && selection.type === selected.type;
      const size = active ? 9 : 6.5;
      hits.push({ selection, x: px, y: py, radius: size + 4 });
      ctx.beginPath();
      ctx.arc(px, py, size, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = warnings.has(selection.id) ? '#a21c22' : '#15231e';
      ctx.lineWidth = active ? 3 : 2;
      ctx.stroke();
      ctx.fillStyle = '#17251e';
      ctx.font = letter.length > 1 ? 'bold 8px system-ui' : 'bold 10px system-ui';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(letter, px, py + .5);
    }
    for (const body of project.waterBodies) {
      const [east, north] = drag?.pin.type === 'water' && drag.pin.id === body.id && drag.position ? drag.position : [body.x, body.z];
      pin({ type: 'water', id: body.id }, x(east), y(north), '#b4e8ee', 'W');
    }
    for (const marker of project.markers) {
      const [east, north] = drag?.pin.type === 'marker' && drag.pin.id === marker.id && drag.position ? drag.position : [marker.x, marker.z];
      const offset = marker.kind === 'spawn' ? 0 : 1;
      const { colour: fill, key } = markerKinds[marker.kind];
      if (offset) {
        ctx.fillStyle = fill + '44';
        ctx.fillRect(x(east - 1), y(north + 3), 4 * scale, 4 * scale);
      }
      pin({ type: 'marker', id: marker.id }, x(east + offset), y(north + offset), fill, key);
    }
    for (const region of planning.regions) {
      const reach = region.resource ? mapRules.regionLink / 2 : mapRules.startZone;
      const norths = region.resource ? region.deposits.map(deposit => deposit.z + 1) : [region.z];
      const above = y(Math.max(...norths) + reach) - 10;
      label(region.name, x(region.x), above > top + 10 ? above : y(Math.min(...norths) - reach) + 12);
    }
    for (const [east, north] of planning.marks) {
      ctx.beginPath();
      circle(x(east), y(north), 17);
      ctx.strokeStyle = '#15231e';
      ctx.lineWidth = 7;
      ctx.stroke();
      ctx.strokeStyle = '#ffd080';
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    if (cursor) {
      ctx.beginPath();
      ctx.arc(x(cursor[0]), y(cursor[1]), Math.max(4, radius * scale), 0, Math.PI * 2);
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#17251e';
      ctx.stroke();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = '#fffceb';
      ctx.stroke();
    }
    ctx.restore();

    ctx.font = '600 11px system-ui';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#dee9d4';
    const scaleM = scale * 20 > 140 ? 10 : 20;
    ctx.fillText(`${scaleM} m`, 17, height - 24);
    ctx.fillRect(17, height - 17, scaleM * scale, 2);
  }

  const resize = new ResizeObserver(requestDraw);
  resize.observe(canvas);
  return {
    draw, point,
    destroy: () => resize.disconnect(),
    hit([x, z]: GroundPoint) {
      const px = view.left + x * view.scale, py = view.top + (view.depth - z) * view.scale;
      let selected: MapSelection | null = null, nearest = Infinity;
      for (const item of hits) {
        const distance = Math.hypot(px - item.x, py - item.y);
        if (distance <= item.radius && distance <= nearest) {
          selected = item.selection;
          nearest = distance;
        }
      }
      return selected;
    },
    zoom(factor: number, clientX?: number, clientY?: number) {
      const next = clamp(zoom * factor, 1, 8), box = canvas.getBoundingClientRect();
      if (clientX !== undefined && clientY !== undefined) {
        const ratio = next / zoom, x = clientX - box.left - box.width / 2, y = clientY - box.top - box.height / 2;
        panX = x - (x - panX) * ratio;
        panY = y - (y - panY) * ratio;
      }
      zoom = next;
      if (zoom === 1) panX = panY = 0;
      requestDraw();
    },
    /** Brings places into view, keeping the zoom unless `metres` asks to see about that much. */
    show(points: readonly GroundPoint[], metres?: number) {
      if (!points.length) return;
      const box = canvas.getBoundingClientRect();
      const fit = Math.min((box.width - 36) / view.width, (box.height - 36) / view.depth);
      if (metres) zoom = clamp(Math.min(box.width, box.height) / (metres * fit), 1, 8);
      const middle = (axis: 0 | 1) => (Math.min(...points.map(p => p[axis])) + Math.max(...points.map(p => p[axis]))) / 2;
      const scale = fit * zoom;
      const inside = ([x, z]: GroundPoint, left: number, top: number) => {
        const px = left + x * scale, py = top + (view.depth - z) * scale;
        return px > 20 && py > 20 && px < box.width - 20 && py < box.height - 20;
      };
      const left = (box.width - view.width * scale) / 2, top = (box.height - view.depth * scale) / 2;
      if (metres || !points.every(p => inside(p, left + panX, top + panY))) {
        panX = (view.width / 2 - middle(0)) * scale;
        panY = (middle(1) - view.depth / 2) * scale;
        // Places too far apart for this zoom are only all visible on the whole map.
        if (!points.every(p => inside(p, left + panX, top + panY))) { zoom = 1; panX = panY = 0; }
        else if (zoom === 1) panX = panY = 0;
      }
      requestDraw();
    },
    pan(x: number, y: number) {
      panX += x; panY += y; requestDraw();
    },
    reset() { zoom = 1; panX = panY = 0; requestDraw(); },
  };
}
export type MapRenderer = ReturnType<typeof createMapRenderer>;
