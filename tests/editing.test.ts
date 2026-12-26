import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyHistory, historyReducer, type HistoryAction } from '../lib/history.ts';
import { fromBake, type Project } from '../lib/project.ts';
import { startStroke } from '../lib/stroke.ts';
import type { BrushSettings } from '../lib/tools.ts';

const flat = (worldId: string): Project =>
  fromBake({ columns: 20, rows: 20, low: 0, high: 80, heights: [] }, Array<number>(441).fill(10), worldId, 'Flat');
const settings: BrushSettings = { radius: 4, strength: 1, treeRadius: 4, target: '20' };

test('undo and redo step through edits, and a new edit drops what was undone', () => {
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(flat);
  const play = (...actions: HistoryAction[]) => actions.reduce(historyReducer, emptyHistory).project?.worldId;
  const edits: HistoryAction[] = [{ type: 'start', project: a }, { type: 'commit', project: b }, { type: 'commit', project: c }];
  const undo = { type: 'undo' } as const, redo = { type: 'redo' } as const;
  assert.equal(play(...edits, undo), 'b');
  assert.equal(play(...edits, undo, undo, undo), 'a', 'opening a map is not an edit');
  assert.equal(play(...edits, undo, undo, redo, redo, redo), 'c');
  assert.equal(play(...edits, undo, { type: 'commit', project: d }, redo), 'd');
  assert.equal(play(...edits, undo, { type: 'commit', project: d }, undo), 'b');
});

test('history keeps the last 20 edits', () => {
  let history = historyReducer(emptyHistory, { type: 'start', project: flat('map-0') });
  for (let i = 1; i <= 30; i++) history = historyReducer(history, { type: 'commit', project: flat(`map-${i}`) });
  assert.equal(history.past.length, 20);
  while (history.past.length) history = historyReducer(history, { type: 'undo' });
  assert.equal(history.project?.worldId, 'map-10');
});

test('a stroke paints a working copy and leaves the project alone', () => {
  const project = flat('stroke'), untouched = structuredClone(project);
  const stroke = startStroke(project, 'raise', settings, [10, 20])!;
  assert.equal(stroke.extend([10.5, 20]), false, 'short moves wait for the next dab');
  assert.equal(stroke.extend([30, 20]), true);
  for (const x of [10, 20, 30]) assert.ok(stroke.project.heights[10 * 21 + x / 2] > 10, `raised at ${x} m`);
  assert.deepEqual(project, untouched);
  assert.equal(stroke.project.trees, project.trees, 'height brushes share the trees');
});

test('a stroke knows whether it changed anything', () => {
  const project = flat('stroke');
  assert.equal(startStroke(project, 'smooth', settings, [20, 20])?.changed, false);
  assert.equal(startStroke(project, 'forest', settings, [20, 20])?.changed, true);
  assert.equal(startStroke(project, 'unpaint', settings, [20, 20])?.changed, false);
  assert.equal(startStroke(project, 'garden', settings, [20, 20]), undefined);
});
