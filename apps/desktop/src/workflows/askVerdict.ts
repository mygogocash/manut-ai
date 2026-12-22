// Item 272c: whether an ask a workflow's step made is one Kit reads as a read, so that a restart in the middle of the step may send the
// step again as if it had never asked (history.ts `resumePlan`). Item 272 counted every ask: a step that asked anything was never sent
// again, since it may have sent, posted or paid. This decides only whether sending the step again could repeat a send, a post or a
// payment; it never changes whether the person is asked. Every other ask still counts, marked in the task it arrives in (runner.ts
// `onEvent`).
//
// Harmless means an ask Kit's dial lets go alone and Kit's reader, with no folder beside the lane counted as inside and no git setting
// known, reads as a read, which by Kit's rules may look something up on the project's host or registry (`gh pr view`, `npm view`), read
// the machine's state (`ps`, `docker logs`) or one of git's settings (`git --no-pager config user.name`), and judges a shell command's
// paths by their text, so a link inside the lane may lead outside it; none of these sends, posts or pays. It is decided only from what
// Kit itself reads, never from a reader of this page's own, and only when every part is known:
//
// - The ask is live (not history replayed after a reconnect, which Kit's dial never weighed), whole and current: a request id, its
//   choices, its title and command as text, no plan, not outdated, no kind of the connected runtime's (a message, a public post, money)
//   and none of the fields no read's ask carries (`NOT_ON_A_READ`). Its `tool`, which the shell reads from the agent's own message,
//   names a file read or a shell command.
// - Kit's dial, as its rules read the ask now (`dialVerdict` in code/kitAsks.ts), lets it go alone. The dial reads a command from every
//   folder the lane's shell may be in, which the ask itself does not say.
// - Kit's reader (`readAsk` in code/ask.ts), read again from the ask's own folder with no folder beside the lane counted as inside and
//   no git setting known, says `read`: no path outside the lane's own folder by its text, no file that looks like it holds keys,
//   nothing it saves or sends, and nothing it defines for a later command.
// - A shell command is harmless only while the project allows Kit no folder beside it: Kit's dial lets the shell move into such a
//   folder and read there alone, and the ask's own folder does not say where the shell is.
//
// A check (the tests, a type check, a linter, `npm audit`) is never harmless, though Kit's dial lets one go alone at most levels: Kit
// reads every one as a check, not a read. The tests, a linter and a Rust type check also run the project's own code (setup files,
// config, plugins, `build.rs` and macros), which the step itself may have written and which can send, post, pay or write as it runs.
// A git step whose meaning the person's git settings decide (status, diff, log, a fetch) is not harmless either, since those settings
// can make it run a program. Anything Kit cannot read whole, and anything that makes the reading throw, counts as an ask, as before.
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

/** What no read's ask carries (lib/protocol.ts). A coding lane sets `whole` only on an ask whose text must be read whole, an MCP
 *  server's tool's or a computer use step's (agent_chat/claude.rs, computer/tap.rs), and other runtimes set it too; the rest come only
 *  from other runtimes: the gateway's timeout, a notification's brief, a shop's ask and when it was asked, a helper's pass-on and its
 *  note, a member's words and their revision, and Ask again. An ask that carries any of them is not a read, whatever its `tool` says.
 *  A subagent's name and the core's stamp (`ask_gen`) are a coding lane's own, on a read's ask too, and are let through. */
const NOT_ON_A_READ = ["whole", "timeout_s", "brief", "shop", "asked_at", "pass_on", "passed_on", "words", "revision", "ask_again"] as const;

/** Whether `ev` is an ask Kit reads as a read inside `lane`, by the rules above. An ask it cannot tell about is not. */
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
  if (NOT_ON_A_READ.some((k) => ev[k] !== undefined)) return false;
  // Nine of the checks from here on are redundant today: six (`keyFile`, `saves`, `sends`, `unseen`, `defines`, `tags`) repeat what
  // Kit's dial and reader enforce, and the three on `tool` (an object, its `kind`, the reader's `what`) repeat one another, so any one
  // of those three is spare beside the other two, though not all three at once: together they keep an ask with no `tool` counted,
  // which the dial and the reader would read by its words and let go. All nine stay, so that a later change to the dial or the reader
  // cannot widen what counts as harmless here.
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
