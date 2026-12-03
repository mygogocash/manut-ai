// The files a coding session changed, for the Diff beside its lane (LanePane.tsx) where the shell cannot read the folder: each file once, with
// the total of what the session did to it, from the `tool.diff` events of the session (item 249; until then only its newest change showed). A
// change reaches the chat on the step that made it (`Step.diff`), and the chat is what a rewind takes back: Rewind to before a turn cuts that
// turn's steps, so the changes it made go with them and the earlier turns' stay. The agent's own rewind of the last message cuts the chat the
// same way, though it leaves the files where they were, so after it the list holds what the chat still holds (docs/code-editor.md). Nothing is
// kept here: the chat's steps are the one record, and the same lines the timeline draws are drawn again.
import type { DiffFile } from "../lib/protocol";
import type { Chat } from "../state/store";

/** What each step of the chat changed: a step's own list of files, as the chat holds it (so the same list while its words stream
 *  in, which `sameDiffs` relies on), oldest step first. Steps that changed no file are left out. */
export function diffsOf(chat: Pick<Chat, "items"> | undefined): DiffFile[][] {
  const out: DiffFile[][] = [];
  for (const item of chat?.items ?? []) {
    if (item.kind !== "activity") continue;
    for (const step of item.turn.steps) if (step.diff?.length) out.push(step.diff);
  }
  return out;
}

/** Whether two readings of the chat hold the very same lists, so what is drawn from them need not be drawn again. */
export const sameDiffs = (a: readonly DiffFile[][], b: readonly DiffFile[][]): boolean => a.length === b.length && a.every((list, i) => list === b[i]);

/** The most lines of one file's total that are kept; the rest are counted in `more`, as a page counts what it does not draw. A file an agent
 *  rewrites fifty times would otherwise be fifty diffs in one list. */
export const TOTAL_LINES = 400;

/** A bare hunk header, which starts a hunk no number can be read from (diffLayout.ts `rowsOf`): put before a change that has no header of
 *  its own, so its lines take no number from the change before it, which they would otherwise follow on from. */
const NO_NUMBERS = "@@";

/** One file's changes, oldest first, as the one total of what the session did to it (item 249). The lines are each change's in turn and
 *  the counts are their sums, so the counts say what the lines draw. It is the sum of the edits and not git's net difference (a line written
 *  and then written again counts twice): the app does not read the file's text, and where the shell can read the folder it is git that says
 *  the net. A file made in the session and taken out again is no change to the folder and is left out (null); one made, taken out and made
 *  again is the last making; one that was there and is taken out is its removal alone. */
function totalOf(changes: readonly DiffFile[]): DiffFile | null {
  const last = changes[changes.length - 1];
  // the session made it (its first change is the file's making), so it was not there before and what came before its last removal is no change
  const made = changes[0].kind === "add";
  if (last.kind === "delete") return made ? null : last;
  let removedAt = -1;
  changes.forEach((c, i) => {
    if (c.kind === "delete") removedAt = i;
  });
  const since = made ? changes.slice(removedAt + 1) : changes;
  if (since.length === 1) return since[0];
  const lines: string[] = [];
  let more = 0;
  for (const c of since) {
    if (lines.length > 0 && !c.lines[0]?.startsWith("@@")) lines.push(NO_NUMBERS);
    lines.push(...c.lines);
    more += c.more ?? 0;
  }
  const total: DiffFile = {
    ...last,
    kind: made ? "add" : "update",
    lines: lines.slice(0, TOTAL_LINES),
    added: since.reduce((n, c) => n + c.added, 0),
    removed: since.reduce((n, c) => n + c.removed, 0),
  };
  more += Math.max(0, lines.length - TOTAL_LINES);
  if (more > 0) total.more = more;
  else delete total.more;
  return total;
}

/** The files of `steps` once each, in the order of their newest change: the newest step first, and a step's own files in the order it gave
 *  them. A file changed more than once, in several steps or twice in one, is the total of its changes (`totalOf`), not its later change alone. */
export function newestFirst(steps: readonly DiffFile[][]): DiffFile[] {
  const changes = new Map<string, DiffFile[]>();
  for (const step of steps) {
    for (const f of step) {
      const list = changes.get(f.path);
      if (list) list.push(f);
      else changes.set(f.path, [f]);
    }
  }
  const seen = new Set<string>();
  const out: DiffFile[] = [];
  for (let i = steps.length - 1; i >= 0; i--) {
    // a Set keeps the first place of a path in the step
    for (const path of new Set(steps[i].map((x) => x.path))) {
      if (seen.has(path)) continue;
      seen.add(path);
      const total = totalOf(changes.get(path)!);
      if (total) out.push(total);
    }
  }
  return out;
}

/** The files the session changed, each as the total of its changes, the file that changed last first. */
export const changedFiles = (chat: Pick<Chat, "items"> | undefined): DiffFile[] => newestFirst(diffsOf(chat));
