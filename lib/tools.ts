import type { HeightTool } from './heightfield.ts';
import { isMarkerKind, labels, type MarkerKind } from './project.ts';
import { isTreeTool, treeAreas, type TreeTool } from './trees.ts';

/** What a click or drag on the map does. */
export type Tool = HeightTool | TreeTool | MarkerKind
  | 'select' | 'sample' | 'move' | 'add-water' | 'move-water' | 'garden';

export const isHeightTool = (tool: Tool): tool is HeightTool =>
  tool === 'raise' || tool === 'lower' || tool === 'flatten' || tool === 'smooth';

/** Tools that work on the ground under a pin instead of picking the pin up. */
export const ignoresPins = (tool: Tool) =>
  // Tree areas often start at the spawn or a deposit, so tree brushes paint over pins.
  isTreeTool(tool) || tool === 'garden' || tool === 'sample' || tool === 'move' || tool === 'move-water';

export interface BrushSettings {
  radius: number;
  strength: number;
  treeRadius: number;
  /** The flatten height as typed. It may be empty. */
  target: string;
}

export const brushRadius = (tool: Tool, { radius, treeRadius }: BrushSettings) =>
  isHeightTool(tool) ? radius : isTreeTool(tool) ? treeRadius : 0;

/** What to tell people when they pick a tool. */
export function toolHint(tool: Tool): string | undefined {
  if (isTreeTool(tool)) {
    return tool === 'unpaint' ? 'Drag to erase tree areas.'
      : `Drag to paint ${treeAreas.find(area => area.tool === tool)!.label.toLowerCase()}.`;
  }
  if (isMarkerKind(tool)) return `Click the map to place ${labels[tool].toLowerCase()}.`;
  switch (tool) {
    case 'garden': return 'Click or drag on the map to move the garden.';
    case 'add-water': return 'Click the basin floor to place a water pin.';
    case 'move-water': return 'Click the new basin floor location.';
    case 'move': return 'Click the new marker location.';
    case 'sample': return 'Click the map to sample an elevation.';
    case 'select': return 'Click a pin to select it or drag it to move it.';
  }
}
