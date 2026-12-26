import { parseProject, type Project } from './project.ts';

/** The autosave in this browser. Changing this key would lose everyone's draft. */
const key = 'terrain-lab-standalone-authoring-v1';

/** Throws when the draft is unreadable or the browser blocks storage. */
export function readDraft(): Project | null {
  const text = localStorage.getItem(key);
  return text ? parseProject(text) : null;
}

/** Returns false when the browser has no room for the draft or blocks storage. */
export function saveDraft(project: Project | null): boolean {
  try {
    if (project) localStorage.setItem(key, JSON.stringify(project));
    else localStorage.removeItem(key);
    return true;
  } catch { return false; }
}
