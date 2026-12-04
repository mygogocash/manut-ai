// The shell's bounded, masked answers. This parser also guards stand-in hosts and an older shell's malformed answer.
// The shell masks a file's text and every line find in files sends before either leaves it (lane_files.rs, with the
// package's patterns read as JavaScript reads them), so the page shows them as they arrive and masks nothing here again
// (item 205): a raw key never enters the page to be masked in it. A path is still refused here when the masker would change
// it, as the shell refuses it, so a name the person types is answered at once.
import { maskSecrets } from "@manut/mask-secrets";
import { compareItemsByFuzzyScore, prepareQuery, scoreItemFuzzy, type FuzzyScorerCache, type IItemAccessor } from "./fuzzy-scorer";

/** What git says of a file in the lane's folder, against HEAD (`git status`): new in the index, changed, not tracked yet, or left unmerged. */
export type FileMark = "added" | "modified" | "untracked" | "conflict";
/** Strongest first: a folder takes the first of these that any file below it has, and a path git names twice keeps the first. */
export const MARK_ORDER: readonly FileMark[] = ["conflict", "modified", "added", "untracked"];
export interface FileMarked { path: string; mark: FileMark }
/** `marks` is git's answer for some of `paths` (item 255; a path with none is unchanged): absent when the shell does not read marks, null when git could not say. */
export interface LaneFiles { paths: string[]; cut: boolean; marks?: FileMarked[] | null }
interface FileHit { path: string; row: number; text: string }
export interface FileSearch { hits: FileHit[]; cut: boolean }
export interface FileView { path: string; kind: "text" | "markdown" | "image" | "binary"; content: string; cut: boolean; hash?: string; tracked?: boolean }
export interface FileSaved { status: "saved" | "conflict"; hash: string }
export interface FilesHost {
  laneFiles?(worktree: string): Promise<LaneFiles | null>;
  laneFile?(worktree: string, path: string): Promise<FileView>;
  laneFindFiles?(worktree: string, query: string): Promise<FileSearch>;
  laneFileEditor?(worktree: string, path: string, editor: string, row?: number): Promise<void>;
  laneFileSave?(worktree: string, path: string, content: string, hash: string): Promise<FileSaved>;
  laneFileNew?(worktree: string, path: string): Promise<void>;
  laneFileRename?(worktree: string, path: string, to: string): Promise<void>;
  laneFileRemove?(worktree: string, path: string, untracked: boolean): Promise<void>;
}
export const relativeFile = (path: string): boolean => !!path && path.length <= 4096 && !/[\\\0]/.test(path) && !/^[a-z]:/i.test(path) && !path.startsWith("~") && path.split("/").every((s) => !!s && s !== "." && s !== ".." && s.toLowerCase() !== ".git") && maskSecrets(path) === path;
const object = (v: unknown): Record<string, unknown> => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
/** The marks of a list: only a path the list holds is marked (a mark never names a file the list withholds), one mark a path, the strongest. */
function readMarks(raw: unknown[], listed: ReadonlySet<string>): FileMarked[] {
  const found = new Map<string, FileMark>();
  for (const v of raw.slice(0, 20_000)) {
    const m = object(v);
    const mark = MARK_ORDER.find((k) => k === m.mark);
    if (typeof m.path !== "string" || !mark || !listed.has(m.path)) continue;
    const had = found.get(m.path);
    if (!had || MARK_ORDER.indexOf(mark) < MARK_ORDER.indexOf(had)) found.set(m.path, mark);
  }
  return [...found].map(([path, mark]) => ({ path, mark }));
}
export function readFiles(raw: unknown): LaneFiles | null {
  const o = object(raw);
  if (!Array.isArray(o.paths) || typeof o.cut !== "boolean") return null;
  const paths = [...new Set(o.paths.slice(0, 20_000).filter((p): p is string => typeof p === "string" && relativeFile(p)))];
  const files: LaneFiles = { paths, cut: o.cut || o.paths.length > 20_000 };
  if (o.marks === null) files.marks = null;
  else if (Array.isArray(o.marks)) files.marks = readMarks(o.marks, new Set(paths));
  return files;
}
export function readFile(raw: unknown): FileView {
  const o = object(raw);
  if (typeof o.path !== "string" || !relativeFile(o.path) || !["text", "markdown", "image", "binary"].includes(String(o.kind)) || typeof o.content !== "string" || typeof o.cut !== "boolean") throw new Error("unread");
  const kind = o.kind as FileView["kind"];
  if (kind === "image" && (!/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(o.content) || o.content.length > 2_800_000)) throw new Error("unread");
  const content = kind === "binary" ? "" : kind === "image" ? o.content : o.content.slice(0, 256 * 1024);
  const cut = o.cut || (kind !== "image" && o.content.length > 256 * 1024);
  return { path: o.path, kind, content, cut,
    ...(typeof o.tracked === "boolean" ? { tracked: o.tracked } : {}),
    // The shell gives a hash only to a whole view it masked nothing in, so a masked or cut view never becomes a save's source.
    ...(!cut && (kind === "text" || kind === "markdown") && typeof o.hash === "string" && /^[a-f0-9]{64}$/.test(o.hash) ? { hash: o.hash } : {}),
  };
}
export function readSaved(raw: unknown): FileSaved {
  const o = object(raw);
  if ((o.status !== "saved" && o.status !== "conflict") || typeof o.hash !== "string" || !/^[a-f0-9]{64}$/.test(o.hash)) throw new Error("unwritten");
  return { status: o.status, hash: o.hash };
}
export function readSearch(raw: unknown): FileSearch {
  const o = object(raw);
  if (!Array.isArray(o.hits) || typeof o.cut !== "boolean") throw new Error("unread");
  return { cut: o.cut || o.hits.length > 500, hits: o.hits.slice(0, 500).flatMap((v) => {
    const h = object(v);
    return typeof h.path === "string" && relativeFile(h.path) && typeof h.row === "number" && Number.isSafeInteger(h.row) && h.row > 0 && typeof h.text === "string" ? [{ path: h.path, row: h.row, text: h.text.slice(0, 4096) }] : [];
  }) };
}

const accessor: IItemAccessor<string> = {
  getItemLabel: (p) => p.slice(p.lastIndexOf("/") + 1),
  getItemDescription: (p) => p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "",
  getItemPath: (p) => p,
};
/** A typed query uses VS Code's ranking; an empty query and score ties put the files opened last first. */
export function rankFiles(paths: readonly string[], query: string, recent: readonly string[] = []): string[] {
  const q = prepareQuery(query.slice(0, 256));
  const cache: FuzzyScorerCache = Object.create(null);
  const order = new Map(recent.map((p, i) => [p, i]));
  const age = (p: string) => order.get(p) ?? Number.MAX_SAFE_INTEGER;
  const files = q.normalized ? paths.filter((p) => scoreItemFuzzy(p, q, true, accessor, cache).score > 0) : [...paths];
  return files.sort((a, b) => (q.normalized ? compareItemsByFuzzyScore(a, b, q, true, accessor, cache) : 0) || age(a) - age(b) || a.localeCompare(b));
}
