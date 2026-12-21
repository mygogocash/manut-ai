// Item 272c: whether an ask a workflow's step made only reads, so that a restart in the middle of the step may send the step again as
// if it had never asked (history.ts `resumePlan`). Item 272 counted every ask: a step that asked anything was never sent again, since it
// may have sent, posted or paid. An ask that only reads inside the lane changes nothing, so sending its step again repeats nothing anyone
// can see. Every other ask still counts, marked in the task it arrives in (runner.ts `onEvent`).
//
// Harmless is decided only from what Kit itself reads, never from a reader of this page's own, and only when every part is known:
//
// - The ask is live (not history replayed after a reconnect, which Kit's dial never weighed), whole and current: a request id, its
//   choices, its title and command as text, no plan, not outdated, and no kind of the connected runtime's (a message, a public post,
//   money). Its `tool`, which the shell reads from the agent's own message, names a file read or a shell command.
// - Kit's dial, as its rules read the ask now (`dialVerdict` in code/kitAsks.ts), lets it go alone. The dial reads a command from every
//   folder the lane's shell may be in, which the ask itself does not say.
// - Kit's reader (`readAsk` in code/ask.ts), read again from the ask's own folder with no folder beside the lane counted as inside and
//   no git setting known, says it only reads (`read`): nothing outside the lane's own folder, no file that looks like it holds keys,
//   nothing it saves or sends, and nothing it defines for a later command.
// - A shell command counts only while the project allows Kit no folder beside it: Kit's dial lets the shell move into such a folder
//   and read there alone, and the ask's own folder does not say where the shell is.
//
// A check (the tests, a type check, a linter) is never harmless, though Kit's dial lets one go alone at most levels: it runs the
// project's own code, which the step itself may have written, and that code can send, post, pay or write while it runs. A git step
// whose meaning the person's git settings decide (status, diff, log) is not harmless either, since those settings can make it run a
// program. Anything Kit cannot read whole, and anything that makes the reading throw, counts as an ask, as before.
import type { KitLevel } from "@manut/member-grants";
import { readAsk } from "../code/ask";
import { dialVerdict, gnuHere, type AskContext } from "../code/kitAsks";
import { kitProjects, projectOf } from "../code/project";
import type { EventOf } from "../lib/protocol";
import type { ChatEvent } from "../sessions/host";

/** The lane an ask came from, as Kit's dial reads that lane's asks (sessions.ts `askContext`). */
export interface AskLane {
  /** the lane's chat in the app store */
  chat: string;
  /** the lane's own folder (code/laneBranch.ts `workDir`): what Kit reads as inside */
  root: string;
  /** the project's folder, where Kit keeps the project's level, kept rules and the folders it may read beside it */
  project: string;
  home: string | null;
  /** item 273: the workflow's own level, which the dial reads under the project's */
  level?: KitLevel;
}

const isText = (v: unknown): v is string => typeof v === "string";

/** Whether `ev` is an ask that only reads inside `lane`, by the rules above. An ask it cannot tell about is not. */
export function harmlessAsk(ev: ChatEvent, lane: AskLane): boolean {
  try {
    return readsOnly(ev, lane);
  } catch {
    // a reader that throws on a shape it did not expect has said nothing about the ask, so it counts, as every ask did
    return false;
  }
}

function readsOnly(ev: ChatEvent, lane: AskLane): boolean {
  if (ev.event !== "approval.request" || ev.replay === true) return false;
  if (!isText(ev.request_id) || ev.request_id === "" || !isText(ev.title) || !isText(ev.command)) return false;
  if (!Array.isArray(ev.choices) || !ev.choices.every(isText)) return false;
  if (ev.cwd !== undefined && !isText(ev.cwd)) return false;
  if (ev.plan !== undefined || (ev.outdated !== undefined && ev.outdated !== false) || ev.kind !== undefined) return false;
  const tool = ev.tool;
  if (typeof tool !== "object" || tool === null || Array.isArray(tool)) return false;
  const kind = (tool as { kind?: unknown }).kind;
  if (kind !== "read" && kind !== "command") return false;
  const ask = ev as unknown as EventOf<"approval.request">;
  // the dial's own reading, from every folder the lane's shell may be in, at the lane's careful level
  const ctx: AskContext = { chat: lane.chat, root: lane.root, project: lane.project, home: lane.home, careful: true, ...(lane.level ? { level: lane.level } : {}) };
  if (dialVerdict(ask, ctx) !== "allow") return false;
  // Kit's reader again, stricter than the dial: a folder the person let Kit read beside the lane is outside, and every git step the
  // person's settings decide reads as one that runs what nobody has read (`git: null`)
  const read = readAsk(
    { title: ask.title, command: ask.command, ...(ask.cwd ? { cwd: ask.cwd } : {}), tool: ask.tool },
    { cwd: ask.cwd || lane.root, root: lane.root, ...(lane.home ? { home: lane.home } : {}), allowed: [], git: null, gnu: gnuHere() },
  );
  if (!read || read.what !== kind || read.action !== "read") return false;
  if (read.outside.length > 0 || read.keyFile === true || read.saves || read.sends === true || read.unseen === true || read.defines === true || (read.tags?.length ?? 0) > 0) return false;
  // the shell may have moved into a folder the person let Kit read (the dial lets that `cd` go alone), and read there
  return kind !== "command" || projectOf(kitProjects(), lane.project).folders.length === 0;
}
