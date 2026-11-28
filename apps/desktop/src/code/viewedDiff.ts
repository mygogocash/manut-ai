// Viewed is a local reading mark, never an instruction to an agent or a file operation. A new version of a path has a new key.
import type { DiffFile } from "../lib/protocol";
import { sha256Hex } from "../runtime/http/sha256";

const keys = new WeakMap<DiffFile, string>();

/** The shell's full, bounded diff is hashed before the page trims its lines; events have only their supplied lines to hash. */
export function diffKey(file: DiffFile): string {
  let key = keys.get(file);
  if (!key) {
    key = `${file.path}\u0000${sha256Hex(JSON.stringify([file.diffHash, file.lines, file.kind, file.from, file.note, file.more]))}`;
    keys.set(file, key);
  }
  return key;
}

export function setViewed(marks: ReadonlySet<string>, file: DiffFile, viewed: boolean): ReadonlySet<string> {
  const next = new Set(marks);
  const key = diffKey(file);
  if (viewed) next.add(key);
  else next.delete(key);
  return next;
}

export const viewedCount = (files: readonly DiffFile[], marks: ReadonlySet<string>): number => files.filter((file) => marks.has(diffKey(file))).length;

const LOCKS = new Set(["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "Cargo.lock"]);

/** Attributes are used only when the existing answer supplies them. This never asks git for more information. */
export const generatedFile = (file: DiffFile): boolean => file.generated === true || LOCKS.has(file.path.split("/").at(-1) ?? "") || /(?:\.min\.js|\.map)$/.test(file.path);

export interface DiffFolds {
  collapsed: ReadonlySet<string>;
  expandedGroups: ReadonlySet<string>;
}

export const OPEN_FILES: DiffFolds = { collapsed: new Set(), expandedGroups: new Set() };

export function foldAll(entries: readonly { key: string; section: { id: string } }[], collapse: boolean): DiffFolds {
  return { collapsed: new Set(collapse ? entries.map((entry) => entry.key) : []), expandedGroups: new Set(collapse ? [] : entries.map((entry) => entry.section.id)) };
}
