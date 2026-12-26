import { readHeightPng, type SourceBake } from './formats.ts';
import { fromBake, type Marker, type Project } from './project.ts';
import { lowestBasin, type WaterBody } from './water.ts';

/** The bundled map that a first visit opens. The heights stay in their PNG until then. */
export interface Starter {
  bake: SourceBake;
  heightsUrl: string;
  worldId: string;
  source: string;
  lake: Pick<WaterBody, 'id' | 'name' | 'levelM'>;
  markers: Marker[];
}

export async function openStarter({ bake, heightsUrl, worldId, source, lake, markers }: Starter): Promise<Project> {
  const response = await fetch(heightsUrl);
  if (!response.ok) throw new Error('The bundled Fernwater heightfield could not be loaded.');
  const project = fromBake(bake, await readHeightPng(await response.arrayBuffer(), bake), worldId, source);
  return { ...project, markers, waterBodies: [{ ...lowestBasin(project), ...lake }] };
}
