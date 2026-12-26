// The team's members as rows (items 327 and 381a): what a tile of My team and a row of the side menu both draw, worked out once from what
// the store holds and what the runtime says of its jobs, so that the two places never say different things of one member. Which status a
// member has is team.ts's to say and what its line says is teamLine.ts's; this file puts them beside the member's name, with what the
// member's menu offers and when what the line says came to be.
import type { Bot } from "../lib/protocol";
import { can } from "../runtime";
import type { JobRow } from "../runtime/mission";
import { getRestarts } from "../sidebar/restart";
import { selectAsks, selectSidebarBots, type Actions, type AppState, type Ask, type Chat } from "../state/store";
import type { JobsRead } from "./jobList";
import { failedJobOf } from "./memberWhy";
import { asksOf, memberActions, statusIn, turnOf, type MemberAction, type MemberMenuItem, type MemberStatus } from "./team";
import { teamLine, type TeamLine } from "./teamLine";

/** One member as its tile, or its row in the side menu, shows it. */
export interface TeamRow {
  name: string;
  displayName: string;
  /** what the member does ("Customer messages"), as the runtime describes it */
  description: string;
  status: MemberStatus;
  open: () => void;
  /** pinned to the top of the list */
  pinned?: boolean;
  /** the lead (Manut): it stays at the top of a big team, and can be neither paused alone nor removed */
  lead?: boolean;
  /** what the member's menu offers, in order; a tile without one has no More button */
  menu?: MemberMenuItem[];
  /** what the member is doing, what waits for them or why they are not at work (teamLine.ts); none for a tile that has nothing to add */
  line?: TeamLine | null;
  /** when what the line says came to be, in seconds (`rowAt`); null where there is no such moment to tell */
  at?: number | null;
  /** Look, for a member whose ask waits: opens their chat on that ask */
  look?: () => void;
  /** the chat that ask waits in, so a row whose chat is on screen already can lead somewhere else (the side menu's) */
  lookIn?: string;
  /** what a member at work is on: the job their line names, else the chat their turn runs in (teamNow.ts `watchMember`). Neither is known of
   *  one the runtime only says is working. */
  doing?: { readonly job: string } | { readonly chat: string };
  /** Persistent sign-in prompt when a connection-backed member has no working sign-in ("line" for Nam, "other" for others). */
  needsSignIn?: "line" | "other";
  /** Opens Customize > Connections from the tile's Connect button. */
  onConnect?: () => void;
  /** When this member was last seen live (ms), shown on the tile while offline. */
  asOf?: number | null;
}

/** What the rows need from outside the store: the jobs and how the read of them stands, the holds, and whether the runtime can restart an
 *  agent, and how. */
export interface TeamRowOptions {
  /** whom the rows are for, in order: the listed members when not given */
  members?: readonly Bot[];
  /** the runtime's own `restart` capability when not given */
  canRestart?: boolean;
  /** restarts the agent that serves a member: the restart every other place that offers one uses when not given */
  restart?: (bot: string) => void;
  /** the runtime's jobs, which say what a working member runs and when an idle member's last job was; none when it has none to give */
  jobs?: readonly JobRow[];
  /** how the read of `jobs` stands (jobList.ts); read when not given. Free is said only of jobs that were read. */
  jobsRead?: JobsRead;
  /** when Pause everyone began (seconds), while it holds */
  pausedSince?: number | null;
  /** each member the owner paused alone, with when it began (seconds) */
  pausedMembers?: Readonly<Record<string, number>>;
}

/** The newest of some times that may be missing, or null when none is known. */
const newestOf = (times: readonly (number | null | undefined)[]): number | null =>
  times.reduce<number | null>((max, x) => (x === null || x === undefined ? max : max === null || x > max ? x : max), null);

/** When what a member's row says came to be, in seconds: the newest ask was raised, the pause began, the turn stopped or the job failed,
 *  or the last thing happened with a member who is free (a job of theirs that ended, or the last message of their main chat). Null where
 *  there is no such moment to tell: a member at work is at it now, and one who cannot be reached or whose status is not known has none. */
export function rowAt(i: {
  status: MemberStatus;
  line: TeamLine | null;
  asks: readonly Ask[];
  jobs: readonly Pick<JobRow, "stage" | "at" | "older">[];
  chat: Pick<Chat, "messages" | "lastTurn"> | undefined;
}): number | null {
  switch (i.status) {
    case "needs":
      return newestOf(i.asks.map((a) => a.ts));
    case "paused":
      return i.line?.kind === "paused" ? i.line.since : null;
    case "stuck": {
      const turn = i.chat?.lastTurn;
      return newestOf([turn?.outcome === "error" && turn.endedAt !== undefined ? turn.endedAt / 1000 : null, failedJobOf(i.jobs)?.at]);
    }
    case "idle":
      return newestOf([i.line?.kind === "idle" ? i.line.last : null, i.chat?.messages.at(-1)?.ts]);
    case "working":
    case "offline":
    case "checking":
    case "unread":
      return null;
  }
}

/** The rows for the listed members (or for `opts.members`), each opening that member's chat, with the menu of what else can be done with
 *  them. */
export function teamRows(s: AppState & Actions, opts: TeamRowOptions = {}): TeamRow[] {
  const asks = selectAsks(s);
  const canRestart = opts.canRestart ?? can("restart");
  const restart = opts.restart ?? ((bot: string) => void getRestarts().press(bot));
  const read = opts.jobsRead ?? "ready";
  return (opts.members ?? selectSidebarBots(s)).map((b) => {
    const pinned = s.ui.pinned.includes(b.name);
    // Edit look, Pause and Remove are the page's to add (TeamPage.tsx): the look editor is the page's, pausing one member is
    // drawn and not built, and removing is offered where the runtime lets the owner choose the team.
    const run: Record<Exclude<MemberAction, "look" | "pause" | "resume" | "remove">, () => void | Promise<unknown>> = {
      new: () => s.newThread(b.name),
      pin: () => s.pinBot(b.name, true),
      unpin: () => s.pinBot(b.name, false),
      restart: () => restart(b.name),
      start: () => restart(b.name),
    };
    const chat = s.chats[b.name];
    const mine = asksOf(asks, b.name, s.shops.current);
    // What an earlier read left says how the jobs stood then, so once a read has failed it gives a member no status and no words.
    const theirs = read === "ready" ? (opts.jobs ?? []).filter((j) => j.bot === b.name) : [];
    const status = statusIn(s, b, theirs, read);
    const newest = [...mine].sort((x, y) => y.ts - x.ts)[0];
    const runs = turnOf(s, b.name);
    const line = teamLine({ status, turn: runs?.turn, asks: mine, jobs: theirs, error: chat?.lastTurn?.error, pausedSince: opts.pausedSince ?? null, pausedAlone: opts.pausedMembers?.[b.name] ?? null, lead: b.is_default });
    const doing = line?.kind !== "doing" ? undefined : line.job !== undefined ? { job: line.job } : runs ? { chat: runs.chat } : undefined;
    return {
      name: b.name,
      displayName: b.display_name,
      description: b.description,
      status,
      open: () => void s.selectBot(b.name),
      line,
      at: rowAt({ status, line, asks: mine, jobs: theirs, chat }),
      ...(status === "needs" && newest ? { look: () => void s.jumpToAsk(newest.bot, newest.item.id), lookIn: newest.bot } : {}),
      ...(doing ? { doing } : {}),
      ...(pinned ? { pinned } : {}),
      ...(b.is_default ? { lead: true } : {}),
      menu: memberActions({ pinned, offline: b.status === "offline", remote: !!b.host, canRestart }).map((action) => ({ action, run: run[action] })),
    };
  });
}
