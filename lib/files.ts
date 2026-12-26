import { readHeightPng, readManifest, type BakeHeight } from './formats.ts';
import { fromBake, parseProject, type Project } from './project.ts';

export function download(filename: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const toJson = (data: unknown) => JSON.stringify(data) + '\n';

export async function readProjectFile(file: File): Promise<Project> {
  if (file.size > 16 * 1024 * 1024) throw new Error('The authoring project exceeds 16 MB.');
  return parseProject(await file.text());
}

/**
 * Opens a LibreTerrain build folder. `choose` picks between several height outputs, and returns
 * undefined to leave the open map alone.
 */
export async function readBuild(files: readonly File[],
  choose: (heights: readonly BakeHeight[]) => Promise<BakeHeight | undefined>): Promise<Project | undefined> {
  const manifests = files.filter(file => file.name === 'build.json');
  if (manifests.length !== 1) throw new Error('Choose one LibreTerrain build folder containing build.json.');
  const [manifest] = manifests, base = manifest.webkitRelativePath.replace(/build\.json$/, '');
  const bake = readManifest(await manifest.text());
  const entry = bake.heights.length > 1 ? await choose(bake.heights) : bake.heights[0];
  if (!entry) return;
  const height = files.find(file => file.webkitRelativePath === base + entry.file);
  if (!height || height.size > 10 * 1024 * 1024) throw new Error('The selected height PNG is missing or too large.');
  const heights = await readHeightPng(await height.arrayBuffer(), bake);
  const slug = base.split('/').filter(Boolean).at(-1)?.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  return fromBake(bake, heights, slug || 'authored-map', entry.file);
}
