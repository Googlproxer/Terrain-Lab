import type { GroundPoint } from '../shared/heightfield.ts';
import type { Mover } from '../shared/game-rules.ts';
import { distanceTo, tileAt, type Ground } from './ground.ts';

export interface Routes {
  /** Seconds from the start to every tile, or Infinity where there is no route. */
  seconds: Float32Array;
  /** Metres across the map along the fastest route. */
  metres: Float32Array;
}

/** Steps to the 16 nearest directions. A long or diagonal step also passes over the tiles listed after it. */
const steps = [[1, 0], [1, 1], [2, 1], [1, 2]].flatMap(([x, z]) =>
  [[x, z], [-z, x], [-x, -z], [z, -x]].map(([dx, dz]) => {
    const sx = Math.sign(dx), sz = Math.sign(dz);
    const over = !dx || !dz ? [] : Math.abs(dx) === Math.abs(dz) ? [[dx, 0], [0, dz]]
      : Math.abs(dx) > 1 ? [[sx, 0], [sx, dz]] : [[0, sz], [dx, sz]];
    return { dx, dz, metres: Math.hypot(dx, dz) * 2, over };
  }));

/** The fastest way from a point to everywhere it can reach, over the 2 m tiles. */
export function findRoutes(ground: Ground, start: GroundPoint, mover: Mover): Routes {
  const { columns, rows, centre, grade, deep } = ground, tiles = columns * rows;
  const seconds = new Float32Array(tiles).fill(Infinity), metres = new Float32Array(tiles).fill(Infinity);
  const open = new Uint8Array(tiles), deepM = mover.deepWaterGap ? distanceTo(columns, rows, deep) : undefined;
  for (let tile = 0; tile < tiles; tile++)
    open[tile] = Number(!deep[tile] && grade[tile] <= mover.maxGrade && !(deepM && deepM[tile] <= mover.deepWaterGap));

  // Tiles wait in half-second slots, so finding the next one never needs a sorted queue.
  const slotSeconds = .5, slots: number[][] = [];
  function reach(tile: number, time: number, distance: number) {
    seconds[tile] = time;
    metres[tile] = distance;
    (slots[Math.floor(time / slotSeconds)] ??= []).push(tile);
  }
  reach(tileAt(ground, start), 0, 0);
  const moves = steps.map(({ dx, dz, metres, over }) => ({ dx, dz, metres, tile: dz * columns + dx, over: over.map(([x, z]) => z * columns + x) }));
  for (let slot = 0; slot < slots.length; slot++) {
    const waiting = slots[slot];
    if (!waiting) continue;
    // A step within the slot can shorten a route in it, so it may grow while it is read.
    for (const tile of waiting) {
      const time = seconds[tile], column = tile % columns, row = (tile - column) / columns;
      if (Math.floor(time / slotSeconds) !== slot) continue;
      for (const move of moves) {
        const x = column + move.dx, z = row + move.dz;
        if (x < 0 || z < 0 || x >= columns || z >= rows) continue;
        const next = tile + move.tile;
        if (!open[next] || move.over.some(between => !open[tile + between])) continue;
        const rise = (centre[next] - centre[tile]) / move.metres;
        if (rise > mover.maxGrade) continue;
        const arrival = Math.fround(time + move.metres / (rise > 0 ? mover.climb(rise) : mover.descend(-rise)));
        if (arrival < seconds[next]) reach(next, arrival, metres[tile] + move.metres);
      }
    }
  }
  return { seconds, metres };
}
