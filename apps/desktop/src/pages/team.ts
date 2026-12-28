// The Team page's status for each member, decided from what the store already holds: the member as the runtime lists
// it, its main chat, the asks waiting on the person, and the runtime's jobs. The words are the design canvas's
// (StatesFaces.dc.html): Needs you, Working, Could not finish and Idle, plus Not connected for a member the runtime cannot
// reach. My team, the side menu, Home and the faces all read it here, so a member never has two statuses at once.
import type { Bot } from "../lib/protocol";
import type { JobRow } from "../runtime/mission";
import { chatTarget, folderKey, selectAsks, type AppState, type Ask, type Chat, type Turn } from "../state/store";
import { turnRuns } from "../threads/status";
import type { JobsRead } from "./jobList";
import { failedJobOf } from "./memberWhy";

export type MemberStatus = "paused" | "needs" | "offline" | "checking" | "working" | "stuck" | "idle" | "unread";

/** Paused wins over everything, as on the canvas's pause board: a member Pause everyone holds does nothing, even when an ask
 *  of theirs waits (it keeps waiting, and Needs you still lists it). Then Needs you, because it is the one status that waits
 *  on the person. A member who cannot be reached is not working, whatever its last turn says. A member whose agent is still
 *  starting is Checking: its status is not known yet, and the page never guesses it (the team flow's Partial state: "its
 *  line reads Checking… and never guesses"). A member works while a turn of theirs or a job of theirs runs. The lead's list also
 *  holds the tasks nobody has taken up, which the live service calls working for as long as they lie there, so for the lead only
 *  the runtime's own word (`running`) counts. A member whose last turn ended in an error or whose newest job failed or is
 *  unconfirmed (`failedJobOf`, item 359b) is stuck ("Needs a look"); a turn or job the person stopped is not a failure.
 *
 *  Free says that nothing of theirs runs and nothing failed, so it waits for the jobs to say so (item 381a): `read` is how the read
 *  of them stands. While the first is on its way the member is Checking, and when it failed the status is `unread` ("Couldn't check").
 *  The jobs an earlier read left say how things stood then, so they are not heard, and neither are the ones Show older read (`older`).
 *  A caller that knows nothing of the jobs leaves both out and is told what the chat and the asks say. */
export function memberStatus(
  bot: Pick<Bot, "status" | "running" | "paused"> & Partial<Pick<Bot, "is_default">>,
  chat: Pick<Chat, "turn" | "lastTurn"> | undefined,
  asks: number,
  jobs: readonly Pick<JobRow, "stage" | "at" | "older">[] = [],
  read: JobsRead = "ready",
): MemberStatus {
  if (bot.paused) return "paused";
  if (asks > 0) return "needs";
  if (bot.status === "offline") return "offline";
  if (bot.status === "starting") return "checking";
  const known = read === "ready" ? jobs : [];
  if (bot.running || chat?.turn || (!bot.is_default && runningJobOf(known))) return "working";
  if (chat?.lastTurn?.outcome === "error" || failedJobOf(known) !== null) return "stuck";
  return read === "loading" ? "checking" : read === "failed" ? "unread" : "idle";
}

/** Where a member's turn runs. */
export interface TurnAt {
  /** the chat's key: the member's main chat, or one they were asked one thing in (`fold:<member>:<thread>`) */
  readonly chat: string;
  /** null where only the runtime's list says that the chat runs, since it was not read yet */
  readonly turn: Turn | null;
}

type Chats = Pick<AppState, "chats"> & Partial<Pick<AppState, "threads">>;

/** The turn a member is at, the one that started last when several run; null when none does. What the runtime says of a member (`running`)
 *  is about their main chat alone, and since item 382b each thing asked of a member from Home has a chat of its own, so without this one who
 *  works there would be called free. A chat that was not read goes by the runtime's list, as its own row in the side menu does
 *  (threads/status.ts `turnRuns`), but for the live service's tasks: Manut's list holds every member's, and those nobody has taken up. */
export function turnOf(s: Chats, member: string): TurnAt | null {
  const own = folderKey(member, "");
  let at: { chat: string; turn: Turn } | null = null;
  for (const [chat, { turn }] of Object.entries(s.chats))
    if (turn && (chat === member || chat.startsWith(own)) && (at === null || turn.startedAt > at.turn.startedAt)) at = { chat, turn };
  if (at) return at;
  const listed = s.threads?.[member]?.find((r) => r.kind !== "task" && turnRuns(s.chats[folderKey(member, r.thread)], r.running));
  return listed ? { chat: folderKey(member, listed.thread), turn: null } : null;
}

/** A member's status from what the store holds: what the rows, the faces and the list behind @ all show of them. */
export function statusIn(s: Chats & Pick<AppState, "shops">, bot: Bot, jobs?: readonly Pick<JobRow, "stage" | "at" | "older">[], read?: JobsRead): MemberStatus {
  const asks = asksOf(selectAsks(s), bot.name, s.shops.current);
  return memberStatus({ ...bot, running: bot.running || turnOf(s, bot.name) !== null }, s.chats[bot.name], asks.length, jobs, read);
}

/** The newest of a member's jobs that runs, whose title says what they do while their turn says nothing; undefined when none runs. One that
 *  Show older read ran when it was read, and may have ended since. */
export const runningJobOf = <T extends Pick<JobRow, "stage" | "at" | "older">>(jobs: readonly T[]): T | undefined =>
  jobs.filter((j) => j.stage === "working" && !j.older).sort((a, b) => b.at - a.at)[0];

/** The member whose ask it is: the one it says is asking, as the live service raises every request in Manut's chat (item 381a), else the
 *  one whose main chat, thread or folder chat (`fold:<member>:<id>`) it waits in. */
export const askerOf = (a: Ask): string => (a.item.kind === "approval" && a.item.memberId) || chatTarget(a.bot).bot;

/** The asks of one member of the workspace shown (`shop`). An ask that names another workspace is nobody's here: the two teams have
 *  members of the same id, and a member of this one never asked it. Needs you lists it all the same. */
export function asksOf(asks: readonly Ask[], member: string, shop: string | null): Ask[] {
  return asks.filter((a) => {
    const about = a.item.kind === "approval" ? a.item.shop?.id : a.item.shopId;
    return askerOf(a) === member && (about === undefined || about === shop);
  });
}

/** What a member's menu on the Team page can do, in the order it lists them. These are the actions the sidebar's member rows
 *  had before the side menu replaced them: a new thread with the member, pinning them to the top of the list, and restarting
 *  the agent that serves them (Start for one that is not running). The page adds its own three: Edit look (item 322), for every
 *  member but Manut, Pause (item 327), or Resume for a member the owner paused alone, drawn for every member but Manut and
 *  unavailable where the runtime cannot pause one member alone, and Remove from team, where the runtime lets the owner choose the team. */
export type MemberAction = "new" | "pin" | "unpin" | "restart" | "start" | "look" | "pause" | "resume" | "remove";

/** The actions a member's menu offers. A new thread needs a member the runtime can reach, and not one that runs on another
 *  computer (the thread would start there). A restart is offered only where the runtime can restart an agent (`canRestart`,
 *  the runtime's own `restart` capability), as the app offers nothing a runtime cannot do; for a member that is not running it
 *  reads Start. Pinning works everywhere: it is only the order of this list, kept on this computer. */
export function memberActions(m: { pinned: boolean; offline: boolean; remote: boolean; canRestart: boolean }): Exclude<MemberAction, "look" | "pause" | "resume" | "remove">[] {
  return [
    ...(!m.offline && !m.remote ? (["new"] as const) : []),
    m.pinned ? "unpin" : "pin",
    ...(m.canRestart ? [m.offline ? ("start" as const) : ("restart" as const)] : []),
  ];
}

/** One entry of a member's menu: the action and what it does. A new thread is asked of the runtime, so it answers when it
 *  has an answer; the others return at once. An entry with a `why` is drawn but cannot be chosen now, and says why where the
 *  person can read it, as the kit's controls do: it stays in reach of the keyboard, so the reason is found. */
export interface MemberMenuItem {
  action: MemberAction;
  run: () => void | Promise<unknown>;
  why?: string;
}

/** Runs a store action that reports a failed request only through the store's `lastError` (a new thread the runtime does not
 *  start, as the connected one does not yet), and says how it went: null when it went through, otherwise the runtime's own
 *  words. An error left from something earlier is cleared first, so it is never read as this action's. Home's ask box does
 *  the same for its new thread. */
export async function tryAction(
  store: { getState(): { lastError: string | null }; dispatch(a: { type: "error"; message: string | null }): void },
  run: () => unknown,
): Promise<string | null> {
  store.dispatch({ type: "error", message: null });
  await run();
  return store.getState().lastError || null;
}
