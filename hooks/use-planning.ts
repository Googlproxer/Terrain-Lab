import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import type { Greenhouse } from '@/lib/game-rules';
import { gardenCentre, previewGarden } from '@/lib/garden';
import type { GroundPoint } from '@/lib/heightfield';
import type { MapPlan } from '@/lib/map-check';
import type { PlanDrawing, ViewId } from '@/lib/plan-views';
import { createPlanner, type Planner } from '@/lib/planner';
import type { Project } from '@/lib/project';
import type { WaterPreview } from '@/lib/water';

/**
 * The map check, planning views and garden preview. None of it is saved in the project.
 * `mapNumber` changes when another map opens, so nothing from the last one stays on screen.
 */
export function usePlanning(project: Project | null, water: WaterPreview | null, mapNumber: number, onFail: () => void) {
  const [result, setResult] = useState<{ plan: MapPlan; mapNumber: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<ViewId>('none');
  const [markedId, setMarkedId] = useState('');
  const [gardenSpot, setGardenSpot] = useState<GroundPoint | null>(null);
  const [gardenKind, setGardenKind] = useState<Greenhouse>('greenhouse');

  // The worker belongs to the page for as long as the editor is on it.
  const planner = useRef<Planner>(null);
  const fail = useEffectEvent(() => { setFailed(true); onFail(); });
  useEffect(() => {
    const created = planner.current = createPlanner(() => fail());
    return () => created.close();
  }, []);

  // Checks the map again after an edit. Painted trees and names change nothing in a plan.
  const check = useEffectEvent(() => {
    if (!project) return;
    planner.current?.request(project, plan => {
      setResult({ plan, mapNumber });
      setMarkedId(id => plan.checks.some(item => item.id === id && item.places.length) ? id : '');
    });
  });
  const heights = project?.heights, waterBodies = project?.waterBodies, markers = project?.markers;
  useEffect(() => { check(); }, [heights, waterBodies, markers]);

  // An edited map keeps its last plan on screen until the new one is ready.
  const plan = result && project && result.mapNumber === mapNumber && result.plan.ground.columns === project.columns &&
    result.plan.ground.rows === project.rows ? result.plan : null;
  const marked = plan?.checks.find(item => item.id === markedId && item.places.length);
  const garden = useMemo(() => project && water && plan && gardenSpot
    ? previewGarden(project, plan.ground, water, { x: gardenSpot[0], z: gardenSpot[1], kind: gardenKind }) : undefined,
  [project, water, plan, gardenSpot, gardenKind]);
  const drawing: PlanDrawing = {
    view, plan, garden, marks: marked?.places ?? [], regions: view === 'regions' ? plan?.regions ?? [] : [],
  };

  return {
    plan, failed, view, setView, marked, setMarkedId, drawing,
    garden, gardenSpot, gardenKind, setGardenKind,
    /** Starts the preview at the best first garden site, so there is something to drag. Returns the new spot. */
    startGarden() {
      if (!project || gardenSpot) return;
      const spawn = project.markers.find(marker => marker.kind === 'spawn');
      const spot = gardenCentre(project, plan?.gardenSite ?? (spawn ? [spawn.x, spawn.z] : [project.columns, project.rows]));
      setGardenSpot(spot);
      return spot;
    },
    moveGarden(point: GroundPoint) {
      if (!project) return;
      const next = gardenCentre(project, point);
      setGardenSpot(spot => spot?.[0] === next[0] && spot[1] === next[1] ? spot : next);
    },
    removeGarden: () => setGardenSpot(null),
    /** Another map opened. */
    reset() { setGardenSpot(null); setMarkedId(''); },
  };
}
