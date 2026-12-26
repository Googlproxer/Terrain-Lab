export interface WaterBody {
  id: string;
  name: string;
  x: number;
  z: number;
  levelM: number;
}

interface BasinGrid {
  columns: number;
  rows: number;
  heights: readonly number[];
}

export const maxWaterBodies = 32;

function centreHeight(grid: BasinGrid, cell: number) {
  const start = cell + Math.floor(cell / grid.columns);
  return (grid.heights[start] + grid.heights[start + grid.columns + 2]) / 2;
}

export function lowestBasin(grid: BasinGrid) {
  let lowest = 0;
  for (let cell = 1; cell < grid.columns * grid.rows; cell++)
    if (centreHeight(grid, cell) < centreHeight(grid, lowest)) lowest = cell;
  return { x: lowest % grid.columns * 2 + 1, z: Math.floor(lowest / grid.columns) * 2 + 1 };
}

/** Traverse submerged 2 m tile centres through edges with an opening below the surface. */
function basinTiles({ columns, rows, heights }: BasinGrid, body: WaterBody): number[] {
  const stride = columns + 1, level = body.levelM;
  const centreBelowLevel = (cell: number) => {
    const a = cell + Math.floor(cell / columns);
    return (heights[a] + heights[a + stride + 1]) / 2 < level;
  };
  const seed = Math.floor(body.z / 2) * columns + Math.floor(body.x / 2);
  if (!centreBelowLevel(seed)) return [];
  const queue = [seed], seen = new Uint8Array(columns * rows);
  seen[seed] = 1;
  function visit(cell: number, edgeA: number, edgeB: number) {
    if (seen[cell] || Math.min(heights[edgeA], heights[edgeB]) >= level || !centreBelowLevel(cell)) return;
    seen[cell] = 1;
    queue.push(cell);
  }
  for (let i = 0; i < queue.length; i++) {
    const cell = queue[i], row = Math.floor(cell / columns), col = cell % columns;
    const a = cell + row;
    if (col > 0) visit(cell - 1, a, a + stride);
    if (col + 1 < columns) visit(cell + 1, a + 1, a + stride + 1);
    if (row > 0) visit(cell - columns, a, a + 1);
    if (row + 1 < rows) visit(cell + columns, a + stride, a + stride + 1);
  }
  return queue;
}

const shoreNeighbours = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];

export function waterPreview(grid: BasinGrid, bodies: readonly WaterBody[]) {
  const { columns, rows } = grid;
  const owners = new Uint8Array(columns * rows);
  const issues = new Map<string, string>(), areas = new Map<string, number>();
  bodies.forEach((body, index) => {
    const tiles = basinTiles(grid, body);
    areas.set(body.id, tiles.length * 4);
    if (!tiles.length) issues.set(body.id, 'Raise the level or move the lake pin to lower ground.');
    for (const cell of tiles) {
      if (owners[cell]) {
        const other = bodies[owners[cell] - 1];
        issues.set(body.id, `Overlaps ${other.name}. Lower one of the water levels.`);
        issues.set(other.id, `Overlaps ${body.name}. Lower one of the water levels.`);
      } else {
        owners[cell] = index + 1;
      }
    }
  });
  // Match the game surface extending one tile under the shoreline.
  const shores = owners.slice();
  if (bodies.length) {
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < columns; col++) {
        const cell = row * columns + col;
        if (owners[cell]) continue;
        for (const [dx, dz] of shoreNeighbours) {
          const x = col + dx, z = row + dz;
          if (x >= 0 && x < columns && z >= 0 && z < rows && owners[z * columns + x]) {
            shores[cell] = owners[z * columns + x];
            break;
          }
        }
      }
    }
  }
  return {
    issues, areas,
    /** 1 for every tile the game counts as water, without the shoreline tiles around them. */
    tiles: owners.map(owner => Math.min(owner, 1)),
    levelAt(x: number, z: number) {
      const col = Math.min(columns - 1, Math.floor(x / 2)), row = Math.min(rows - 1, Math.floor(z / 2));
      return bodies[shores[row * columns + col] - 1]?.levelM;
    },
  };
}

export type WaterPreview = ReturnType<typeof waterPreview>;
