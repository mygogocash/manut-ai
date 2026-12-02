// Settings › Source control (item 75): the choices the page keeps. Saved on this computer in `localStorage` like Settings ›
// Worktrees (`lib/worktrees.ts`), and handed to the shell on each call that needs one, so the shell keeps nothing of its own.
//
// - Automatically pull: default OFF. It reaches the network and moves the developer's own checkout (it writes the files the new
//   commits changed into their folder), which nobody should find has happened without having asked for it. T3 Code's own default
//   is off too. The person who wants it turns it on; it then runs only as `git_pull.rs` says (a clean default branch, a
//   fast-forward, never a lane's folder).
// - Default merge method: default "the last one I chose", which starts as a merge commit (GitHub's and GitLab's own first choice)
//   until the person picks another in a merge's ask. It only picks what the ask starts with: every merge is still asked, with the
//   method shown and changeable there, and no setting merges without asking.
// - Remove agent credits when merging: default OFF. Whose name goes in a merge's message is the person's call, and a co-author
//   line is a credit someone wrote on purpose; the person who wants them out turns it on. It changes only the message the app
//   proposes for its own merge (shown in the ask as sent), never a commit that exists (src-tauri/src/credits.rs).
//
// One project can set its own of the three (item 99, "settings for one project"), each left out to follow every project's choice:
// they are the habits of one repository, as the worktree choices are (`lib/worktrees.ts`). Kept on this computer beside the rest
// (`manut.source.projects`, by the project's folder as `pathKey` spells it) and read with the project the code acts for. A project
// can only choose what the ask STARTS with, and whether the proposed message drops credits: no choice here merges anything, and
// every merge is still asked (code/Review.tsx).
import { readStorage as read, writeStorage as write } from "./storage";
import { useSyncExternalStore } from "react";
import { MERGE_METHODS, type MergeMethod } from "../code/source";
import { pathKey } from "../sessions/folders";
import { changes } from "./changes";

export interface SourceSettings {
  autoPull: boolean;
  /** What a merge's ask starts with: a method, or `last`, the one the person last chose there. */
  mergeMethod: MergeMethod | "last";
  /** The method the person last chose in a merge's ask on this computer. */
  lastMethod: MergeMethod;
  /** Take the recognised agent credit lines out of the merge or squash message the app proposes. */
  dropCredits: boolean;
}

export const SOURCE_DEFAULTS: SourceSettings = { autoPull: false, mergeMethod: "last", lastMethod: "merge", dropCredits: false };

const KEY = "manut.source";
const PULLED_KEY = "manut.source.pulled";

/** A pull of a project's default branch runs at most this often. It is asked for when the Code page opens the project and when
 *  the window is looked at again, never on a timer, so a person who leaves the app open makes no call in the background. Fifteen
 *  minutes, not item 73's hour: a branch an hour behind is one a person notices, and one fetch of one branch costs little. */
export const PULL_EVERY_MS = 15 * 60 * 1000;


/** The saved settings; a value that is not usable is the default. */
export function parseSource(text: string | null): SourceSettings {
  let o: Record<string, unknown> = {};
  try {
    const v: unknown = text ? JSON.parse(text) : {};
    if (v && typeof v === "object") o = v as Record<string, unknown>;
  } catch {
    /* damaged: the defaults */
  }
  const d = SOURCE_DEFAULTS;
  const method = (v: unknown): MergeMethod | undefined => MERGE_METHODS.find((m) => m === v);
  return {
    autoPull: typeof o.autoPull === "boolean" ? o.autoPull : d.autoPull,
    mergeMethod: o.mergeMethod === "last" ? "last" : (method(o.mergeMethod) ?? d.mergeMethod),
    lastMethod: method(o.lastMethod) ?? d.lastMethod,
    dropCredits: typeof o.dropCredits === "boolean" ? o.dropCredits : d.dropCredits,
  };
}

/** The method a merge's ask starts with. */
export const startMethod = (s: SourceSettings): MergeMethod => (s.mergeMethod === "last" ? s.lastMethod : s.mergeMethod);

const listeners = changes();
let cache: { text: string | null; value: SourceSettings } | null = null;

/** What one project sets for itself; each field it leaves out follows every project's choice. */
export type ProjectSource = Partial<Pick<SourceSettings, "autoPull" | "mergeMethod" | "dropCredits">>;
const PROJECTS_KEY = "manut.source.projects";
/** At most this many projects keep their own choices. */
const MAX_PROJECTS = 100;

/** The projects' own choices as kept, each checked as it is read: a value that is not usable is left out, so the project follows
 *  every project's choice there. */
export function parseProjectSource(text: string | null): Record<string, ProjectSource> {
  let v: unknown;
  try {
    v = text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Record<string, ProjectSource> = {};
  for (const [project, o] of Object.entries(v as Record<string, unknown>).slice(0, MAX_PROJECTS)) {
    // an absolute folder: POSIX, a drive letter, or a Windows network share (`pathKey` writes one as \\server\share)
    if (!/^([/]|[A-Za-z]:[\\/]|\\\\)/.test(project) || !o || typeof o !== "object") continue;
    const r = o as Record<string, unknown>;
    const method = r.mergeMethod === "last" ? "last" : MERGE_METHODS.find((m) => m === r.mergeMethod);
    const own: ProjectSource = {
      ...(typeof r.autoPull === "boolean" ? { autoPull: r.autoPull } : {}),
      ...(method ? { mergeMethod: method } : {}),
      ...(typeof r.dropCredits === "boolean" ? { dropCredits: r.dropCredits } : {}),
    };
    if (Object.keys(own).length) out[project] = own;
  }
  return out;
}

let projectsCache: { text: string | null; value: Record<string, ProjectSource> } | null = null;
function allProjectSource(): Record<string, ProjectSource> {
  const text = read(PROJECTS_KEY);
  if (!projectsCache || projectsCache.text !== text) projectsCache = { text, value: parseProjectSource(text) };
  return projectsCache.value;
}

/** A project with none of its own: one object, so a view that reads it (`useSyncExternalStore`) sees the same value each time and
 *  does not draw itself again without end. */
const NONE: ProjectSource = Object.freeze({});

/** Project `project`'s own choices (none: it follows every project's). */
export const projectSource = (project: string): ProjectSource => allProjectSource()[pathKey(project)] ?? NONE;

/** The projects that set any of their own. */
export const projectsWithOwnSource = (): string[] => Object.keys(allProjectSource());

/** The merged settings of each project, kept while neither its own choices nor every project's change: `useSyncExternalStore` needs
 *  the same object for the same state. */
const merged = new Map<string, { base: SourceSettings; own: ProjectSource; value: SourceSettings }>();

/** Every project's choices, or project `project`'s: its own where it set them, every project's where it did not. */
export function sourceSettings(project?: string): SourceSettings {
  const text = read(KEY);
  if (!cache || cache.text !== text) cache = { text, value: parseSource(text) };
  if (!project) return cache.value;
  const own = projectSource(project);
  if (own === NONE) return cache.value;
  const key = pathKey(project);
  const had = merged.get(key);
  if (had && had.base === cache.value && had.own === own) return had.value;
  const value = { ...cache.value, ...own };
  merged.set(key, { base: cache.value, own, value });
  return value;
}

/** The choices for a request of a repository that more than one project folder holds: two checkouts of one repository are two
 *  projects, each with choices of its own, and a Tasks row is the repository's, not one checkout's (item 99c). Each of the three is the
 *  first of `projects`, in path order, that set its own, else every project's, so a choice set for one clone is not lost because another
 *  clone was listed first, and two clones that disagree give the same answer whichever the app listed first this run. One project is
 *  that project's alone, and none is every project's. */
export function sourceSettingsOf(projects: readonly string[]): SourceSettings {
  if (projects.length < 2) return sourceSettings(projects[0]);
  const every = sourceSettings();
  const owns = [...new Set(projects.map(pathKey))].sort().map(projectSource);
  const first = <K extends keyof ProjectSource>(field: K): ProjectSource[K] | undefined => owns.find((o) => o[field] !== undefined)?.[field];
  return { ...every, autoPull: first("autoPull") ?? every.autoPull, mergeMethod: first("mergeMethod") ?? every.mergeMethod, dropCredits: first("dropCredits") ?? every.dropCredits };
}

export function setSourceSettings(patch: Partial<SourceSettings>): void {
  write(KEY, JSON.stringify(parseSource(JSON.stringify({ ...sourceSettings(), ...patch }))));
  listeners.emit();
}

/** The fields a person set, or reset to every project's choice, for a project since its choices were forgotten, by the folder's path.
 *  A reset leaves nothing in what is stored (the key is gone, as it is when never set), so a putting back (`Forgot.undo`) cannot tell a
 *  choice that was reset from one that was only forgotten, and would bring back the very choice the person had just reset (CodeRabbit's
 *  finding on PR 160). Held in memory, as what a refused putting back holds is (sessions/removeFromList.ts): a list begins when
 *  something is forgotten and ends when it is put back. One for each record of project choices. */
export interface Touched {
  /** Begins an empty list for `key`: from now on what is set or reset for it is noted. */
  begin: (key: string) => void;
  /** Notes that `field` of `key` was set or reset, when a list was begun for it. */
  note: (key: string, field: string) => void;
  /** Whether `field` of `key` was set or reset since the list began. */
  has: (key: string, field: string) => boolean;
  /** Ends the list for `key`: what was forgotten is back, or no longer matters. */
  end: (key: string) => void;
}
export function touchedFields(): Touched {
  const seen = new Map<string, Set<string>>();
  return {
    begin: (key) => void seen.set(key, new Set()),
    note: (key, field) => void seen.get(key)?.add(field),
    has: (key, field) => seen.get(key)?.has(field) ?? false,
    end: (key) => void seen.delete(key),
  };
}
const touched = touchedFields();

/** Sets project `project`'s own choices: a value sets it, `null` puts it back to every project's choice. True when the project has the
 *  choices afterwards; false when this Mac did not keep them (more than `MAX_PROJECTS` projects with choices of their own, or storage
 *  that is full or blocked), so the page can say so and not show a switch that springs back without a word. */
export function setProjectSource(project: string, patch: { [K in keyof ProjectSource]?: ProjectSource[K] | null }): boolean {
  const all = { ...allProjectSource() };
  const key = pathKey(project);
  const own: Record<string, unknown> = { ...all[key] };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined) delete own[k];
    else own[k] = v;
  }
  if (Object.keys(own).length) all[key] = own as ProjectSource;
  else delete all[key];
  write(PROJECTS_KEY, JSON.stringify(parseProjectSource(JSON.stringify(all))));
  listeners.emit();
  const kept = projectSource(project) as Record<string, unknown>;
  const took = Object.entries(patch).filter(([k, v]) => (v === null || v === undefined ? kept[k] === undefined : kept[k] === v));
  // what took is noted for a putting back of what was forgotten, which leaves alone what the person set or reset since; a choice that
  // storage refused did not change, so the putting back may still give the old one back
  for (const [k] of took) touched.note(key, k);
  return took.length === Object.keys(patch).length;
}

/** What forgetting a project's choices did: whether any changed, and how to put them back as they were. */
export interface Forgot {
  changed: boolean;
  /** Puts back what was forgotten, and says whether this Mac kept it: storage can refuse a write (full or blocked) without a word, so
   *  the choices are read back, and a false means they are still forgotten, which whoever holds this must not lose track of (the
   *  person's choices are in it, CodeRabbit's finding on PR 151). It puts back only what the forgetting removed, and of that only what
   *  the person has neither set nor reset since, so a later try never overwrites a choice made in between, nor brings back one that was
   *  reset, nor one that stayed and was cleared (CodeRabbit's findings on PR 160). */
  undo: () => boolean;
}
export const NOTHING_FORGOTTEN: Forgot = { changed: false, undo: () => true };

/** Forgets project `project`'s own choices, as when its folder is removed from the list (sessions/removeFromList.ts): they are kept by
 *  the folder's path, so ones left behind would be inherited by whatever is checked out at that path next (item 99c). An own
 *  "Automatically pull: off" stays, though: it only ever makes the app do less, and a folder that stays on screen (a session still runs
 *  there) would start pulling its default branch if it went, which the person turned off for it (the review of 99c). Nothing else changes.
 *
 *  Null when this Mac did not keep the forgetting (storage that is full or blocked), and then nothing changed. Otherwise what it did, with
 *  `undo` to put the choices back, for a removal that must be whole or nothing. */
export function forgetProjectSource(project: string): Forgot | null {
  const all = { ...allProjectSource() };
  const key = pathKey(project);
  const own = all[key];
  if (!own) return NOTHING_FORGOTTEN;
  const keep: ProjectSource | undefined = own.autoPull === false ? { autoPull: false } : undefined;
  // an own "off" and nothing else is already what is kept
  if (keep && Object.keys(own).length === 1) return NOTHING_FORGOTTEN;
  // what this takes away, and so all that a putting back has to give: what stays was not taken, and the person may clear it meanwhile
  const gone: Record<string, unknown> = { ...own };
  if (keep) delete gone.autoPull;
  if (keep) all[key] = keep;
  else delete all[key];
  const text = JSON.stringify(all);
  write(PROJECTS_KEY, text);
  // a write that storage refused leaves the old text, and is told as such, not as done
  if (read(PROJECTS_KEY) !== text) return null;
  merged.delete(key);
  listeners.emit();
  touched.begin(key);
  return {
    changed: true,
    // What was taken goes back, under whatever the project has now, and not the whole record as it was: a try later in the run
    // (sessions/removeFromList.ts) must not undo what the person changed for another project meanwhile, nor for this one, nor bring back
    // a choice of this one that the person reset or cleared (`touched`).
    undo: () => {
      const now = { ...allProjectSource() };
      const back = Object.fromEntries(Object.entries(gone).filter(([k]) => !touched.has(key, k)));
      if (!Object.keys(back).length) {
        touched.end(key);
        return true;
      }
      const want = { ...back, ...now[key] } as ProjectSource;
      // written as every setter writes it (checked, each entry in its own order), so a putting back of all of it is the text it was
      write(PROJECTS_KEY, JSON.stringify(parseProjectSource(JSON.stringify({ ...now, [key]: want }))));
      merged.delete(key);
      listeners.emit();
      // read back through the parser, which is what every reader does, so an entry it would drop (too many projects) is not told as kept
      const kept = projectSource(project) as Record<string, unknown>;
      const done = Object.entries(want).every(([k, v]) => kept[k] === v);
      if (done) touched.end(key);
      return done;
    },
  };
}

/** The settings now, drawn again when they change: every project's, or project `project`'s. */
export function useSourceSettings(project?: string): SourceSettings {
  const get = () => sourceSettings(project);
  return useSyncExternalStore((l) => listeners.subscribe(l), get, get);
}

export function useProjectSource(project: string): ProjectSource {
  const get = () => projectSource(project);
  return useSyncExternalStore((l) => listeners.subscribe(l), get, get);
}

/** Whether a pull of project `root` is due: never ran, or the last run was at least [`PULL_EVERY_MS`] ago (or the clock went
 *  back). */
export function pullDue(now: number, last: number | undefined): boolean {
  return last === undefined || !Number.isFinite(last) || now - last >= PULL_EVERY_MS || now < last;
}

function pulledMap(): Record<string, number> {
  try {
    const v: unknown = JSON.parse(read(PULLED_KEY) ?? "{}");
    return v && typeof v === "object" ? (v as Record<string, number>) : {};
  } catch {
    return {};
  }
}
export const lastPull = (root: string): number | undefined => (typeof pulledMap()[root] === "number" ? pulledMap()[root] : undefined);
/** Notes that project `root` was asked for now; the newest fifty projects are kept. */
export function markPull(root: string, now: number): void {
  const keep = Object.entries({ ...pulledMap(), [root]: now })
    .sort((a, b) => b[1] - a[1])
    .slice(0, 50);
  write(PULLED_KEY, JSON.stringify(Object.fromEntries(keep)));
}
