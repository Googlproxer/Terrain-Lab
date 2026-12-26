import type { Project } from './project.ts';

/** Projects are never changed once they are here, so undo only has to swap which one is current. */
export interface History {
  project: Project | null;
  past: readonly (Project | null)[];
  future: readonly (Project | null)[];
}

export type HistoryAction =
  /** Shows a project without making it an edit. */
  | { type: 'start'; project: Project }
  | { type: 'commit'; project: Project }
  | { type: 'undo' }
  | { type: 'redo' };

const limit = 20;
export const emptyHistory: History = { project: null, past: [], future: [] };

export function historyReducer({ project, past, future }: History, action: HistoryAction): History {
  switch (action.type) {
    case 'start': return { ...emptyHistory, project: action.project };
    case 'commit': return { project: action.project, past: [...past, project].slice(-limit), future: [] };
    case 'undo': return past.length ? { project: past.at(-1)!, past: past.slice(0, -1), future: [...future, project] } : { project, past, future };
    case 'redo': return future.length ? { project: future.at(-1)!, past: [...past, project], future: future.slice(0, -1) } : { project, past, future };
  }
}
