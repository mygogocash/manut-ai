// The tabs of a lane's Files (item 352), as VS Code has them. These are the pure rules: which tab a click opens, replaces or closes.
// fileStore.ts holds the tabs by the lane's folder and calls these; whether a tab has edits not saved yet is asked through `dirty`, since
// the buffers (editBuffers.ts) live elsewhere and import the store.

/** The most tabs kept open in one lane's Files. At it, opening another closes the oldest tab with nothing unsaved. */
export const FILES_TABS_MAX = 8;

export interface FileTab {
  path: string;
  /** A preview tab (its title in italics): the next single click replaces it, unless the person keeps it by a double click or an edit. */
  preview: boolean;
}
export type HowOpened = "preview" | "keep";

/** The tabs after `path` is opened. A tab that has unsaved edits is never closed, and is never the one a preview replaces. When every tab has
 *  unsaved edits and the limit is reached, the file opens in a preview tab beyond the limit and nothing closes, so at most one tab is over it. */
export function openTab(tabs: readonly FileTab[], path: string, how: HowOpened, dirty: (path: string) => boolean): FileTab[] {
  const at = tabs.findIndex((t) => t.path === path);
  if (at >= 0) return tabs.map((t, i) => i === at && how === "keep" ? { ...t, preview: false } : t);
  const replaceable = how === "preview" ? tabs.findIndex((t) => t.preview && !dirty(t.path)) : -1;
  if (replaceable >= 0) return tabs.map((t, i) => i === replaceable ? { path, preview: true } : t);
  const next: FileTab[] = [...tabs, { path, preview: how === "preview" }];
  while (next.length > FILES_TABS_MAX) {
    const oldest = next.findIndex((t) => t.path !== path && !dirty(t.path));
    if (oldest < 0) {
      // Nothing can close: the new file is a preview, and it was not asked to be kept past the limit.
      const last = next.length - 1;
      next[last] = { path, preview: true };
      break;
    }
    next.splice(oldest, 1);
  }
  return next;
}

/** The tab that takes the focus of the file column when the open tab `path` closes: its right neighbour, else its left, else none. */
export function neighbourOf(tabs: readonly FileTab[], path: string): string | null {
  const at = tabs.findIndex((t) => t.path === path);
  if (at < 0) return null;
  return tabs[at + 1]?.path ?? tabs[at - 1]?.path ?? null;
}

/** Keeps a preview tab, as a double click or an edit does. */
export const keepTab = (tabs: readonly FileTab[], path: string): FileTab[] => tabs.map((t) => t.path === path && t.preview ? { ...t, preview: false } : t);

/** The tabs without `path`. */
export const withoutTab = (tabs: readonly FileTab[], path: string): FileTab[] => tabs.filter((t) => t.path !== path);

/** The tab `from` renamed to `to` (a file renamed or moved), in the same place. A tab already open for `to` is dropped so no path shows twice. */
export function renamedTab(tabs: readonly FileTab[], from: string, to: string): FileTab[] {
  if (from === to || !tabs.some((t) => t.path === from)) return [...tabs];
  return tabs.filter((t) => t.path === from || t.path !== to).map((t) => t.path === from ? { ...t, path: to } : t);
}
