import type { MapPlan } from './map-check.ts';
import type { Project } from './project.ts';

/** Works out plans beside the page, so painting never waits for them. Only the latest map matters. */
export function makePlanner(done: (plan: MapPlan, project: Project) => void, failed: () => void) {
  const worker = new Worker(new URL('./planner.worker.ts', import.meta.url), { type: 'module' });
  let working: Project | null = null, waiting: Project | null = null;

  function send(project: Project) {
    working = project;
    // The plan needs neither the original heights nor the painted trees.
    worker.postMessage({ ...project, base: [], trees: [] } satisfies Project);
  }
  function next() {
    const project = waiting;
    working = waiting = null;
    if (project) send(project);
  }
  worker.addEventListener('message', ({ data }: MessageEvent<MapPlan>) => {
    const project = working, stale = waiting !== null;
    next();
    if (project && !stale) done(data, project);
  });
  worker.addEventListener('error', () => { next(); failed(); });
  return (project: Project) => {
    if (working) waiting = project;
    else send(project);
  };
}
