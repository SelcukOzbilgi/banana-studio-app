/** Fork: whether the Content Factory scene strip is collapsed, kept in localStorage. */
export const SCENE_STRIP_KEY = 'cf.sceneStrip.collapsed';

type StripStorage = Pick<Storage, 'getItem' | 'setItem'>;
const browserStorage = (): StripStorage | null => {
  try { return typeof window !== 'undefined' ? window.localStorage : null; } catch { return null; }
};

/** Expanded unless the user collapsed it earlier; an unreadable storage reads as expanded. */
export function readStripCollapsed(storage: StripStorage | null = browserStorage()): boolean {
  try { return storage?.getItem(SCENE_STRIP_KEY) === '1'; } catch { return false; }
}

/** Remembers the choice; a full or blocked storage only loses the memory, never the toggle. */
export function writeStripCollapsed(collapsed: boolean, storage: StripStorage | null = browserStorage()): void {
  try { storage?.setItem(SCENE_STRIP_KEY, collapsed ? '1' : '0'); } catch { /* best effort */ }
}
