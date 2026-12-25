import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import { previewGarden } from '../authoring/garden.ts';
import { analyseGround, tileCentre } from '../authoring/ground.ts';
import { projectWater, type MarkerKind, type Project } from '../authoring/project.ts';
import { greenhouses, maxBuildingGrade, maxWadingDepth, movers, resources, type Greenhouse, type Resource } from '../shared/game-rules.ts';

// Compares the planning tools with a Scrapworks checkout, using the map that the game ships. Local only.
const game = resolve(process.argv[2] ?? '../Scrapworks');
const folders = ['app', 'core', 'game', 'simulation', 'contracts', 'environments', 'content'];
const server = await createServer({
  root: game, configFile: false, logLevel: 'error', appType: 'custom',
  server: { middlewareMode: true, watch: null }, optimizeDeps: { noDiscovery: true, include: [] },
  resolve: { alias: Object.fromEntries(folders.map(name => [`@${name}`, join(game, 'src', name)])) },
});

interface Point { x: number; z: number }
interface World {
  id: string;
  grid: { origin: Point; columns: number; rows: number };
  landscape: { water: { id: string; elevation: number; runs: { column: number; row: number; length: number }[] }[] };
  spawn: Point;
  deposits: { id: string; kind: MarkerKind; quantity: number; position: Point }[];
}
interface Recipe { inputs: { item: string }[] }

try {
  const load = (path: string) => server.ssrLoadModule(join(game, path));
  const [compile, terrain, ecology, sites, environment, catalogue, opening, vehicles, rules, construction] = await Promise.all([
    'tools/world/compile.ts', 'src/core/world-terrain.ts', 'src/core/land-ecology.ts', 'src/core/tree-sites.ts',
    'src/content/environment.ts', 'src/content/resources.ts', 'src/content/opening.ts', 'src/content/vehicles.ts',
    'src/simulation/world-rules.ts', 'src/simulation/construction.ts'].map(load));

  // Values.
  for (const [kind, { reach }] of Object.entries(environment.GREENHOUSES as Record<string, { reach: number }>))
    assert.equal(greenhouses[kind as Greenhouse]?.reach, reach, `${kind} reach`);
  assert.deepEqual(Object.keys(resources), Object.keys(catalogue.RESOURCES));
  const used = new Set((opening.NEW_GAME_OPENING.recipes as Recipe[]).flatMap(recipe => recipe.inputs.map(input => input.item)));
  for (const [id, { use, sealed }] of Object.entries(resources)) {
    assert.equal(sealed, catalogue.resourceGate(id) !== null, `${id} is sealed`);
    assert.equal(use === 'now', used.has(id), `a recipe uses ${id}`);
  }
  assert.equal(movers.foot.speed, rules.SPRINT_SPEED);
  assert.equal(movers.buggy.speed, vehicles.VEHICLE_SETTINGS['scrap-buggy'].maxSpeed);
  assert.equal(maxWadingDepth, terrain.MAX_WADING_DEPTH);

  // The shipped map, rebuilt as a project.
  const world = await compile.compileWorld(pathToFileURL(join(game, 'assets/game.scene'))) as World;
  const { origin, columns, rows } = world.grid;
  const height = (x: number, z: number): number => terrain.terrainHeight(world, origin.x + x, origin.z + z);
  const heights = Array.from({ length: (columns + 1) * (rows + 1) }, (_, i) => height(i % (columns + 1) * 2, Math.floor(i / (columns + 1)) * 2));
  const project: Project = {
    format: 'terrain-lab-authoring', version: 3, worldId: world.id, source: 'Scrapworks', columns, rows, low: 0, high: 80,
    base: heights, heights, authoredWater: true, trees: Array<number>(columns * rows).fill(0),
    waterBodies: world.landscape.water.map(({ id, elevation, runs: [run] }) =>
      ({ id, name: id, levelM: elevation, x: run.column * 2 + 1, z: run.row * 2 + 1 })),
    markers: [{ id: 'spawn', kind: 'spawn', x: world.spawn.x - origin.x, z: world.spawn.z - origin.z, quantity: 1 },
      ...world.deposits.map(({ id, kind, quantity, position }) => ({ id, kind, quantity, x: position.x - origin.x, z: position.z - origin.z }))],
  };
  const water = projectWater(project), ground = analyseGround(project, water);
  let wet = 0, high = 0, level = 0;
  for (let tile = 0; tile < columns * rows; tile++) {
    const column = tile % columns, row = Math.floor(tile / columns), at = `tile ${column}, ${row}`;
    const isWater = terrain.waterAtTile(world, { column, row }) !== undefined;
    assert.equal(ground.water[tile], Number(isWater), `water at ${at}`);
    wet += ground.water[tile];
    if (isWater) continue;
    const sample = ecology.landSample(world, { column: Math.floor(column / 2), row: Math.floor(row / 2) });
    assert.equal(ground.highland[tile], Number(sample.habitat === 'highland'), `highland at ${at}`);
    high += ground.highland[tile];
    // Building ground: each of the four 1 m cells, on its own.
    const [x, z] = tileCentre(ground, tile);
    const cells = [-1, 0].flatMap(dz => [-1, 0].map(dx => construction.buildingFoundation(world,
      { buildingId: 'conveyor', cell: { column: x + dx, row: z + dz }, rotation: 0 }).invalid.length));
    assert.equal(ground.level[tile], Number(cells.every(invalid => !invalid)), `level ground at ${at} (${maxBuildingGrade})`);
    level += ground.level[tile];
  }

  // Trees in gardens, spread over the map and beside every deposit and lake.
  const spots = [...project.markers, ...project.waterBodies].map(({ x, z }) => [Math.round(x) + 9, Math.round(z) - 7]);
  for (let i = 0; i < 60; i++) spots.push([(i * 397 + 40) % (columns * 2 - 60) + 30, (i * 619 + 90) % (rows * 2 - 60) + 30]);
  const cellsOf = (project.markers.filter(marker => marker.kind !== 'spawn')).flatMap(({ x, z }) => {
    const first = Math.floor(z / 2) * columns + Math.floor(x / 2);
    return [first, first + 1, first + columns, first + columns + 1];
  });
  const blocked = new Set(cellsOf);
  let trees = 0;
  for (const kind of Object.keys(greenhouses) as Greenhouse[]) {
    for (const [x, z] of spots) {
      const mine = previewGarden(project, ground, water, { x, z, kind }), { reach } = mine;
      const garden = { id: 'garden', x: origin.x + x, z: origin.z + z, radius: reach };
      const theirs: string[] = [];
      for (let bottom = Math.floor((z - reach) / 64); bottom * 64 <= z + reach; bottom++) {
        for (let left = Math.floor((x - reach) / 64); left * 64 <= x + reach; left++) {
          for (const tree of sites.treeSites(world, origin.x + left * 64, origin.z + bottom * 64, [garden]))
            if (tree.garden && sites.treeHasRoom(tree, world, blocked)) theirs.push(`${(tree.x - origin.x).toFixed(3)},${(tree.z - origin.z).toFixed(3)}`);
        }
      }
      assert.deepEqual(mine.trees.map(tree => `${tree.x.toFixed(3)},${tree.z.toFixed(3)}`).sort(), theirs.sort(), `trees around ${x}, ${z}`);
      trees += theirs.length;
    }
  }
  const share = (tiles: number) => `${Math.round(tiles / (columns * rows) * 100)}%`;
  console.log(`Matches Scrapworks on ${world.id}: water ${share(wet)}, highland ${share(high)}, level ${share(level)}, ` +
    `${trees.toLocaleString('en')} trees in ${spots.length * 2} gardens.`);
} finally {
  await server.close();
}
