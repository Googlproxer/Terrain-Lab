import { pointsBetween, type GroundPoint } from './heightfield.ts';
import { paint, type Project } from './project.ts';
import { isHeightTool, type BrushSettings, type Tool } from './tools.ts';
import { isTreeTool, paintTrees, treeAreas } from './trees.ts';

export interface Stroke {
  /** The project before the stroke, untouched. */
  readonly previous: Project;
  /** A working copy that each dab changes in place, because copying a large map on every move is too slow. */
  readonly project: Project;
  readonly paints: 'heights' | 'trees';
  /** The message for a finished stroke. */
  readonly label: string;
  readonly changed: boolean;
  /** Paints from the last point to this one. Returns whether it reached far enough for another dab. */
  extend: (to: GroundPoint) => boolean;
}

/** Starts a brush stroke with its first dab, or returns undefined if the tool isn't a brush. */
export function startStroke(previous: Project, tool: Tool, settings: BrushSettings, start: GroundPoint): Stroke | undefined {
  if (isHeightTool(tool)) {
    const { radius, strength } = settings, project = { ...previous, heights: previous.heights.slice() };
    const brush = { tool, radius, strength, target: Number.parseFloat(settings.target) };
    return makeStroke({ previous, project, paints: 'heights', label: `${tool[0].toUpperCase() + tool.slice(1)} stroke applied.` },
      radius, start, point => paint(project, point, brush));
  }
  if (isTreeTool(tool)) {
    const radius = settings.treeRadius, project = { ...previous, trees: previous.trees.slice() };
    const { label } = treeAreas.find(area => area.tool === tool)!;
    return makeStroke({ previous, project, paints: 'trees', label: tool === 'unpaint' ? 'Tree areas erased.' : `${label} painted.` },
      radius, start, point => paintTrees(project, point, { tool, radius }));
  }
}

function makeStroke(details: Pick<Stroke, 'previous' | 'project' | 'paints' | 'label'>, radius: number, start: GroundPoint,
  dab: (point: GroundPoint) => boolean): Stroke {
  let last = start, changed = dab(start);
  return {
    ...details,
    get changed() { return changed; },
    extend(to) {
      const points = pointsBetween(last, to, Math.max(.75, radius / 4));
      for (const point of points) changed = dab(point) || changed;
      last = points.at(-1) ?? last;
      return points.length > 0;
    },
  };
}
