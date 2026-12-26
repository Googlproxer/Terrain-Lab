import type { MapPlan } from './map-check.ts';
import type { Project } from './project.ts';

type Done = (plan: MapPlan) => void;
interface Request {
  project: Project;
  done: Done;
}

/** Works out plans beside the page, so painting never waits for them. Only the latest map matters. */
export function createPlanner(failed: () => void) {
  const worker = new Worker(new URL('./planner.worker.ts', import.meta.url), { type: 'module' });
  let working: Request | null = null, waiting: Request | null = null;

  function send(request: Request) {
    working = request;
    // The plan needs neither the original heights nor the painted trees.
    worker.postMessage({ ...request.project, base: [], trees: [] } satisfies Project);
  }
  function next() {
    const request = waiting;
    working = waiting = null;
    if (request) send(request);
  }
  worker.addEventListener('message', ({ data }: MessageEvent<MapPlan>) => {
    const finished = working, stale = waiting !== null;
    next();
    if (finished && !stale) finished.done(data);
  });
  worker.addEventListener('error', () => { next(); failed(); });
  return {
    request(project: Project, done: Done) {
      if (working) waiting = { project, done };
      else send({ project, done });
    },
    close: () => worker.terminate(),
  };
}
export type Planner = ReturnType<typeof createPlanner>;
