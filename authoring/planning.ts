import type { GroundPoint } from '../shared/heightfield.ts';
import { greenhouses, mapRules, type Greenhouse, type Region } from '../shared/game-rules.ts';
import { gardenCentre, previewGarden, type Garden, type GardenPreview } from './garden.ts';
import { tileAt } from './ground.ts';
import type { MapPlan } from './map-check.ts';
import { makePlanner } from './planner.ts';
import type { Project } from './project.ts';
import type { WaterPreview } from './water.ts';

type Colour = readonly [red: number, green: number, blue: number, alpha: number];
interface Band {
  label: string;
  colour: string;
  /** Drawn on every other tile, so it reads as a pattern as well as a colour. */
  dotted?: boolean;
}
interface View {
  bands: readonly Band[];
  note: string;
  /** The band of a tile, or -1 to leave the terrain showing. */
  band?: (plan: MapPlan, tile: number) => number;
}

const ramp = ['#f7f1ff', '#ddcbfc', '#c3a6f5', '#a884ea', '#8d65da', '#7750c4'];
const blocked: Band = { label: 'No route', colour: '#d6483f', dotted: true };

/** Distances in steps, from light to dark. The last step has no end. */
function steps(limits: readonly number[], unit: string): Band[] {
  return ramp.map((colour, i) => ({ colour,
    label: i === limits.length ? `Over ${limits[i - 1]} ${unit}` : `${i ? limits[i - 1] : 0} to ${limits[i]} ${unit}` }));
}
function stepOf(limits: readonly number[], value: number) {
  const step = limits.findIndex(limit => value <= limit);
  return step < 0 ? limits.length : step;
}
const walkLimits = [100, mapRules.firstTrip, 400, 600, 800], driveLimits = [10, 20, 40, 60, 90];
const waterLimits = [30, mapRules.gardenWater, 120, mapRules.sealedWater, 400];
const dry = (plan: MapPlan, tile: number, band: number) => plan.ground.water[tile] ? -1 : band;

const views = {
  none: { bands: [], note: '' },
  foot: {
    bands: [...steps(walkLimits, 'm'), blocked], note: 'Distance along the quickest route on foot from the spawn.',
    band: (plan, tile) => !plan.routes ? -1 : dry(plan, tile, plan.routes.foot.metres[tile] === Infinity ? ramp.length : stepOf(walkLimits, plan.routes.foot.metres[tile])),
  },
  buggy: {
    bands: [...steps(driveLimits, 's'), blocked], note: 'Driving time from the spawn at full speed.',
    band: (plan, tile) => !plan.routes ? -1 : dry(plan, tile, plan.routes.buggy.seconds[tile] === Infinity ? ramp.length : stepOf(driveLimits, plan.routes.buggy.seconds[tile])),
  },
  regions: {
    bands: [], note: `The regions the game will work out. Deposits within ${mapRules.regionLink} m of each other join up.`,
  },
  level: {
    bands: [{ label: 'Level enough to build on', colour: '#f2d14b' }], note: 'Dry ground no steeper than 10°.',
    band: (plan, tile) => plan.ground.level[tile] - 1,
  },
  highland: {
    bands: [{ label: 'Rocky highland', colour: '#b593ee' }], note: 'Restored highland grows no trees unless it is painted or in a garden.',
    band: (plan, tile) => plan.ground.highland[tile] - 1,
  },
  water: {
    bands: steps(waterLimits, 'm'), note: 'Straight-line distance to the nearest water.',
    band: (plan, tile) => dry(plan, tile, stepOf(waterLimits, plan.ground.waterDistance[tile])),
  },
} satisfies Record<string, View>;
type ViewId = keyof typeof views;

/** What the map draws on top of the terrain. */
export interface PlanDrawing {
  regions: readonly Region[];
  spawn?: GroundPoint;
  marks: readonly GroundPoint[];
  garden?: GardenPreview;
}

const field = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const clock = (seconds: number) => {
  const whole = Math.round(seconds);
  return whole < 60 ? `${whole} s` : `${Math.floor(whole / 60)} min ${whole % 60} s`;
};
const icons = { pass: '✓', fail: '!', waiting: '–' } as const;
const states = { pass: 'Passes', fail: 'Needs work', waiting: 'Waiting' } as const;

interface MapView {
  bakePlan: (columns: number, rows: number, colour: (tile: number) => Colour | undefined) => void;
  show: (points: readonly GroundPoint[], metres?: number) => void;
}

/** Painted trees and names change nothing in a plan. */
const sameLand = (a: Project, b: Project) => a.heights === b.heights && a.waterBodies === b.waterBodies && a.markers === b.markers;

/** The map check, planning views and garden preview. None of it is saved in the project. */
export function makePlanning(map: MapView, repaint: () => void, say: (message: string, error?: boolean) => void) {
  const view = field<HTMLSelectElement>('plan-view'), kind = field<HTMLSelectElement>('garden-kind');
  const rows = field('check-rows'), summary = field('check-summary');
  let project: Project | null = null, water: WaterPreview | null = null, plan: MapPlan | null = null;
  let asked: Project | null = null, marked = '', garden: Garden | null = null, preview: GardenPreview | undefined;
  for (const [id, { label, reach }] of Object.entries(greenhouses)) kind.add(new Option(`${label}, ${reach} m`, id));

  const request = makePlanner((next, of) => {
    if (!project || !sameLand(of, project)) return;
    plan = next;
    refresh();
  }, () => { summary.textContent = 'Map check: not available'; say('The map check stopped working. Reload the page to try again.', true); });

  function colourOf(band: Band): Colour {
    const value = Number.parseInt(band.colour.slice(1), 16);
    return [value >> 16, value >> 8 & 255, value & 255, 190];
  }

  function renderView() {
    const { bands, note, band }: View = views[view.value as ViewId];
    field('plan-note').textContent = note;
    field('plan-key').hidden = !note;
    field('plan-legend').replaceChildren(...bands.map(item => {
      const row = document.createElement('li'), swatch = document.createElement('span');
      swatch.className = item.dotted ? 'swatch dotted' : 'swatch';
      swatch.style.setProperty('--band', item.colour);
      row.append(swatch, item.label);
      return row;
    }));
    const colours = bands.map(colourOf);
    if (plan) {
      const { columns, rows } = plan.ground, current = plan;
      map.bakePlan(columns, rows, tile => {
        const index = band ? band(current, tile) : -1;
        return index < 0 || (bands[index].dotted && (tile + Math.floor(tile / columns)) % 2) ? undefined : colours[index];
      });
    } else map.bakePlan(1, 1, () => undefined);
    repaint();
  }

  function renderChecks() {
    const checks = plan?.checks ?? [], judged = checks.filter(check => check.state !== 'waiting');
    const passed = judged.filter(check => check.state === 'pass').length;
    summary.textContent = checks.length ? `Map check: ${passed} of ${checks.length} pass` : project ? 'Map check: working…' : 'Map check: no map';
    const focused = document.activeElement instanceof HTMLButtonElement ? document.activeElement.dataset.check : undefined;
    rows.replaceChildren(...checks.map(check => {
      const row = document.createElement('li'), button = document.createElement('button'), icon = document.createElement('span');
      const text = document.createElement('span'), title = document.createElement('strong'), state = document.createElement('span');
      button.type = 'button';
      button.className = `check-row ${check.state}`;
      button.dataset.check = check.id;
      button.setAttribute('aria-pressed', String(marked === check.id));
      button.disabled = !check.places.length;
      icon.className = 'check-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = icons[check.state];
      state.className = 'sr-only';
      state.textContent = `${states[check.state]}. `;
      title.textContent = check.title;
      text.append(state, title, ` ${check.detail}`);
      button.append(icon, text);
      button.addEventListener('click', () => {
        marked = marked === check.id ? '' : check.id;
        if (marked) map.show(check.places);
        renderChecks();
        repaint();
      });
      row.append(button);
      return row;
    }));
    if (focused) rows.querySelector<HTMLButtonElement>(`[data-check="${focused}"]`)?.focus();
  }

  function renderGarden() {
    const ready = garden && project && water && plan;
    preview = ready ? previewGarden(project!, plan!.ground, water!, garden!) : undefined;
    for (const id of ['show-garden', 'remove-garden']) field<HTMLButtonElement>(id).disabled = !garden;
    const facts = !preview ? ['Shows what a greenhouse restores and the trees that grow.'] : [
      `Restores ${preview.areaM2.toLocaleString('en')} m² of land, ${Math.round(preview.share * 100)}% of its reach.`,
      preview.trees.length === 1 ? 'Grows 1 tree.' : `Grows ${preview.trees.length} trees.`,
      preview.buildable ? 'The building fits here.' : 'The ground is too wet or steep for the building.',
      preview.waterM === Infinity ? 'No water on this map.' : `Water is ${Math.round(preview.waterM)} m away.`,
    ];
    field('garden-facts').textContent = facts.join(' ');
    repaint();
  }

  function refresh() {
    if (marked && !plan?.checks.some(check => check.id === marked && check.places.length)) marked = '';
    renderChecks();
    renderView();
    renderGarden();
  }

  view.addEventListener('change', renderView);
  kind.addEventListener('change', () => {
    if (garden) garden = { ...garden, kind: kind.value as Greenhouse };
    renderGarden();
  });
  field('remove-garden').addEventListener('click', () => { garden = null; renderGarden(); say('Garden preview removed.'); });
  const showGarden = () => { if (garden) map.show([[garden.x, garden.z]], greenhouses[garden.kind].reach * 5); };
  field('show-garden').addEventListener('click', showGarden);
  summary.addEventListener('click', () => field('map-check').scrollIntoView({ block: 'nearest' }));

  return {
    /** Checks the map again. A changed map keeps its last plan on screen until the new one is ready. */
    update(next: Project | null, nextWater: WaterPreview | null) {
      if (!next || !plan || plan.ground.columns !== next.columns || plan.ground.rows !== next.rows) plan = null;
      project = next;
      water = nextWater;
      if (next && !(asked && sameLand(asked, next))) request(asked = next);
      refresh();
    },
    /** Another map opened: nothing on screen belongs to it. */
    reset() { plan = null; asked = null; garden = null; marked = ''; },
    drawing(): PlanDrawing {
      const spawn = project?.markers.find(marker => marker.kind === 'spawn');
      return {
        regions: view.value === 'regions' ? plan?.regions ?? [] : [],
        spawn: spawn && [spawn.x, spawn.z],
        marks: plan?.checks.find(check => check.id === marked)?.places ?? [],
        garden: preview,
      };
    },
    readout(point: GroundPoint | null) {
      if (!plan || !point) return 'From spawn: on foot —, buggy —   Water —';
      const tile = tileAt(plan.ground, point), { routes, ground } = plan;
      const foot = routes && (routes.foot.seconds[tile] === Infinity ? 'no route'
        : `${Math.round(routes.foot.metres[tile])} m, ${clock(routes.foot.seconds[tile])}`);
      const buggy = routes && (routes.buggy.seconds[tile] === Infinity ? 'no route' : clock(routes.buggy.seconds[tile]));
      const away = ground.waterDistance[tile];
      return `From spawn: on foot ${foot ?? '—'}, buggy ${buggy ?? '—'}   Water ${away === Infinity ? 'none' : `${Math.round(away)} m`}`;
    },
    /** Starts the preview at the best first garden site, so there is something to drag. */
    startGarden() {
      if (!project || garden) return;
      const spawn = project.markers.find(marker => marker.kind === 'spawn');
      const [x, z] = gardenCentre(project, plan?.gardenSite ?? (spawn ? [spawn.x, spawn.z] : [project.columns, project.rows]));
      garden = { x, z, kind: kind.value as Greenhouse };
      renderGarden();
      showGarden();
    },
    moveGarden(point: GroundPoint) {
      if (!project) return;
      const [x, z] = gardenCentre(project, point);
      if (garden?.x === x && garden.z === z) return;
      garden = { x, z, kind: kind.value as Greenhouse };
      renderGarden();
    },
  };
}
