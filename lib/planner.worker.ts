import { planMap } from './map-check.ts';
import type { Project } from './project.ts';

self.addEventListener('message', ({ data }: MessageEvent<Project>) => {
  const plan = planMap(data);
  const arrays = [plan.ground, ...Object.values(plan.routes ?? {})].flatMap(facts => Object.values(facts))
    .filter(value => ArrayBuffer.isView(value));
  self.postMessage(plan, { transfer: arrays.map(array => array.buffer) });
});
