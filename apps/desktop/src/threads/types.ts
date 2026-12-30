// Bridge ops and events of threads under a bot (bridge `thread.*`). Kept here, not in lib/protocol.ts, so this lane
// merges cleanly beside the others; the shapes are the bridge's (manut_bridge.py op_thread_*).

import { parseFenceLine } from "../lib/linearText";
import type { MsgGiven, MsgJob } from "../lib/protocol";

/** One thread as `thread.list` / `thread.create` give it. `thread` is Hermes' stored session id (stable across
 *  restarts); its events arrive tagged `session: <thread>` and land in the store under `fold:<bot>:<thread>`. */
export interface ThreadRow {
  thread: string;
  /** Without the `manut · ` prefix; "" until the first message names it. */
  title: string;
  cwd: string;
  /** seconds since epoch */
  started_at: number;
  running: boolean;
  /** An approval or question of it waits (as the bridge saw it). */
  needs: boolean;
  message_count: number;
  preview?: string;
  /** seconds since epoch of the last thing that happened in it (set by the app as events arrive) */
  last?: number;
  /** What the thread is, where a runtime lists two kinds (the connected runtime, item 102l-2): a conversation with the bot
   *  (`chat`), or the team's work on one of the shop's tasks, which the bot keeps as its notes (`task`). Absent where every
   *  thread is a conversation, as in Practice. The screens say which, so a conversation is never taken for work the team does. */
  kind?: "chat" | "task";
  /** What a link to it names (item 331b, chat/chatLink.ts): the workspace it lives in and its id there. Only a conversation the
   *  workspace keeps on the API has one; a thread of one Mac, a terminal or a file never does. */
  link?: { workspace: string; chat: string };
}

/** Whether a row is the team's work, which the connected runtime lists beside the chats: nobody types in it, and it is a job as well. */
export const isTeamWork = (row: Pick<ThreadRow, "kind">): boolean => row.kind === "task";

/** Whether a thread's row offers Remove: a conversation with Buddy, on a runtime that marks its threads (the connected runtime). The
 *  team's work (`task`) is never removed from here, and Practice's threads carry no kind and are archived where a screen offers it. */
export const canRemove = (row: Pick<ThreadRow, "kind">): boolean => row.kind === "chat";

/** Whether a thread's row offers Rename (item 366): every conversation in Practice and Connected, and never a Connected task-work
 *  row whose title comes from the task itself. */
export const canRename = (row: Pick<ThreadRow, "kind">): boolean => row.kind !== "task";

/** One message of a thread as `thread.open` and `thread.older` give it. `files` (item 238d2) is on a person's message that carried a
 *  kept text file: its name and its length in characters, never its words. `job` and `given` are as on `Msg` (lib/protocol.ts): the team's
 *  job a message is about, and on a message with no words the member that the one before it was given to. */
interface ThreadMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  ts: number;
  files?: { name: string; chars: number }[];
  job?: MsgJob;
  given?: MsgGiven;
  cut_short?: true;
}

export interface ThreadOpenResult {
  thread: string;
  session_id: string;
  title: string;
  cwd: string;
  messages: ThreadMessage[];
  running: boolean;
  model: string;
  provider: string;
  reasoning: string;
  /** Where a runtime that pages a thread's messages (the connected runtime's conversations, item 102l-6) says there are older ones:
   *  the cursor `thread.older` reads the page before `messages` with. Left out when these are the first messages, and by every
   *  runtime that gives a thread whole. */
  older?: string;
  /** item 400: true when a local sealed chat file could not be read (tampered, renamed, missing key, or newer version). */
  unreadable?: true;
}

export type RemovalApproval = { id: string; revision: number };

export interface ThreadOps {
  "thread.create": { params: { bot: string; title?: string; cwd?: string; key?: string }; result: ThreadRow & { model: string; provider: string; reasoning: string } };
  "thread.list": { params: { bot: string }; result: { threads: ThreadRow[] } };
  "thread.open": { params: { bot: string; thread: string }; result: ThreadOpenResult };
  /** The page of messages before `before` (the cursor `thread.open`'s `older`, or the last page, gave), oldest first, as `thread.open`
   *  draws them, and the cursor for the page before those (null at the first message). Only a runtime that gave an `older` is asked. */
  "thread.older": { params: { bot: string; thread: string; before: string }; result: { messages: ThreadOpenResult["messages"]; older: string | null } };
  /** Practice archives a thread (hidden, kept, restorable). The connected runtime deletes one of Buddy's conversations and every
   *  message in it for good (`archived: false`), consuming the approval the confirmation settled. */
  "thread.removal.ask": { params: { bot: string; thread: string; title: string }; result: { approval: RemovalApproval | null } };
  "thread.removal.decide": { params: { bot: string; thread: string; approval: RemovalApproval; approve: boolean }; result: { settled: true } };
  "thread.remove": { params: { bot: string; thread: string; approval?: string }; result: { thread: string; archived: boolean } };
  /** Renames a chat thread by hand (item 366): trimmed, masked, bounded to 80 code points, and marked custom so no auto-title replaces it. */
  "thread.rename": { params: { bot: string; thread: string; title: string; shop?: string }; result: { thread: string; title: string } };
  /** Writes a short model-generated title once in place of the initial first-words title (item 366); never replaces a manual rename. */
  "thread.auto_title": { params: { bot: string; thread: string; shop?: string }; result: { thread: string; title: string; generated: boolean } };
}

export type ThreadEvent =
  | {
      event: "thread.added";
      bot: string;
      thread: string;
      title: string;
      /** Set on a prepared conversation's announcement, so the main chat does not take it for its own. */
      session?: string;
      /** Set when a prepared conversation gains its durable workspace-bound API id on first commit (item 383c4e). */
      link?: { workspace: string; chat: string };
    }
  | { event: "thread.removed"; bot: string; thread: string }
  | { event: "thread.renamed"; bot: string; thread: string; title: string; /** Set when a deferred rename sync failed and the title reverted to the server's kept title. */ error?: string }
  /** The bot's main-chat answer (`message`) held an ```manut-thread``` block: the bridge opened `thread` for it and
   *  sent the block's task there. The main chat shows one link line under that answer. */
  | { event: "thread.split"; bot: string; thread: string; title: string; message: string }
  /** The answer held an ```manut-thread-route``` block naming an open thread: the main chat asks "Send this to
   *  <title>?". Nothing moves until the person presses Send there. */
  | { event: "thread.route"; bot: string; thread: string; title: string; message: string };

const THREAD_EVENTS = new Set(["thread.added", "thread.removed", "thread.renamed", "thread.split", "thread.route"]);

/** A `thread.*` frame (not in lib/protocol's BridgeEvent union), or null. */
export function threadEvent(ev: { event: string }): ThreadEvent | null {
  return THREAD_EVENTS.has(ev.event) ? (ev as unknown as ThreadEvent) : null;
}

// The ```manut-thread``` / ```manut-thread-route``` blocks of an answer being written: the bridge acts on the top-level
// ones and the final answer comes without them, so the streaming bubble hides them too. The same line walk as the
// bridge's `split_blocks`: only a top-level fence counts (not in a `>` quote, not inside another fence such as a
// ```` or ~~~ fence quoting one as an example); a block still open at the end is hidden while it streams.
const SPLIT_KINDS = new Set(["manut-thread", "manut-thread-route"]);
const SPLIT_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const SPLIT_INLINE = /^ {0,3}(`{3,})(manut-thread|manut-thread-route)[ \t]+(\{.*\})[ \t]*\1[ \t]*$/;
const closes = (line: string | undefined, fence: string) => {
  const c = line === undefined ? null : SPLIT_CLOSE.exec(line.replace(/\r$/, ""));
  return !!c && c[1][0] === fence[0] && c[1].length >= fence.length;
};

/** What follows an opening line with its JSON is, so far, nothing or the start of its closing fence. */
const streamingClose = (after: string[]) => after.length <= 1 && /^ {0,3}[`~]*[ \t]*\r?$/.test(after[0] ?? "");

export function hideSplitBlocks(text: string): string {
  if (!text.includes("manut-thread")) return text;
  const lines = text.split("\n");
  const keep: string[] = [];
  for (let i = 0; i < lines.length; ) {
    const line = lines[i].replace(/\r$/, "");
    if (SPLIT_INLINE.test(line)) {
      i += 1;
      continue;
    }
    const m = parseFenceLine(line);
    if (!m || line.trimStart().startsWith(">")) {
      keep.push(lines[i]);
      i += 1;
      continue;
    }
    const { fence, info, rest } = m;
    const kind = SPLIT_KINDS.has(info);
    // the JSON on the opening fence line, closed on the very next line, or the last line so far (still streaming)
    const oneLine = kind && rest.startsWith("{") && (closes(lines[i + 1], fence) || streamingClose(lines.slice(i + 1)));
    if (fence[0] === "`" && rest.includes("`") && !oneLine) {
      keep.push(lines[i]); // an inline code span, not a fence
      i += 1;
      continue;
    }
    let j = i + 1;
    while (j < lines.length && !closes(lines[j], fence)) j += 1;
    if (!(kind && (!rest || oneLine))) keep.push(...lines.slice(i, j + 1));
    i = j + 1;
  }
  return keep.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Store key of a thread's chat: the same `fold:<bot>:<id>` the bridge's `session`-tagged events land under. */
export const threadKey = (bot: string, thread: string) => `fold:${bot}:${thread}`;

/** How the id of the line begins that says who a request went to (`MsgGiven`), when the chat it stands in does not keep it: no read of the chat
 *  has it, so it stays where it was put. */
export const UNKEPT_LINE = "given-";

/** A title for a thread Hermes has not named yet: the first words of the first message (the bridge does the same). */
export const firstWords = (text: string, n = 40) => {
  const one = text.split(/\s+/).filter(Boolean).join(" ");
  return one.length <= n ? one : `${one.slice(0, n - 1).trimEnd()}…`;
};
