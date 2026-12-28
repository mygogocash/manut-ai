// Home's news of the team (item 382a; docs/design/team-first, step 3): which few things the sentence after the greeting says, and in which
// order. It is worked out from the rows My team and the side menu draw (teamRows.ts), so Home never says of a member what their own row
// does not, and it says only what is known (CodeRabbit rule 7):
//
// - A read that failed, or a connection that is gone, is told as that. "Everyone is free" and "Nothing needs your yes" let a person look
//   away, so each is said only when every read it rests on has answered.
// - While the first reads are on their way nothing is said of what they will tell, and the greeting stands alone.
// - A number is a count of what the app holds, and a job goes by its own title, masked and cut. No AI writes any of it.
//
// This file gives parts and no words, so that each rule is tested without a page and each language keeps its own order of words.
// HomeNews.tsx draws them and says where a press goes.
import { maskSecrets } from "../lib/secrets";
import type { JobRow } from "../runtime/mission";
import { clipTitle } from "../sessions/titles";
import type { AppState, Ask } from "../state/store";
import type { JobsRead } from "./jobList";
import type { AsksRead } from "./needsStates";
import { askerOf, asksOf, runningJobOf, type MemberStatus } from "./team";
import type { TeamRow } from "./teamRows";
import { sameNames, tileName } from "./teamTiles";

/** The most members named one by one. With more, two are named and the rest are counted. */
export const NAMED_MAX = 3;

/** The longest title the sentence holds, in characters as a person sees them. A longer one is cut at a word, so that a sentence with two
 *  of them still fits the lines Home keeps for it. */
export const TITLE_MAX = 48;

/** How long a finished draft is news, in seconds: a day, so that what was made overnight is there in the morning. */
export const READY_FOR_S = 86_400;

/** Someone the sentence names. The name opens them. */
export interface Named {
  readonly id: string;
  /** as My team names them, with what they do when two share a name */
  readonly name: string;
  readonly status: MemberStatus;
}

export type NewsPart =
  /** what the team is doing cannot be seen: the connection is gone or a read failed */
  | { readonly say: "unseen" }
  /** the same, after telling of those who can be seen */
  | { readonly say: "unseenRest" }
  /** their work stopped, and they need a look */
  | { readonly say: "look"; readonly who: readonly Named[]; readonly others: number }
  /** at work; `on` is the title of the job, for one member whose job says so */
  | { readonly say: "working"; readonly who: readonly Named[]; readonly others: number; readonly on: string | null }
  /** a draft made for the person to read, which sent nothing */
  | { readonly say: "ready"; readonly who: Named; readonly what: string; readonly job: string }
  | { readonly say: "readyMany"; readonly n: number }
  /** Pause everyone holds */
  | { readonly say: "paused" }
  | { readonly say: "free" }
  /** nobody works, and not everyone is free: one of them is paused alone or cannot be reached */
  | { readonly say: "still" }
  | { readonly say: "question"; readonly who: Named; readonly ask: { readonly bot: string; readonly id: string } }
  | { readonly say: "yes"; readonly n: number }
  /** questions among what waits, or a person who helps and gives no yes */
  | { readonly say: "waiting"; readonly n: number }
  /** what waits for the person cannot be seen */
  | { readonly say: "asksUnseen" }
  | { readonly say: "nothing" };

export interface NewsInput {
  /** the team as My team and the side menu list it, Manut among them */
  readonly rows: readonly Pick<TeamRow, "name" | "displayName" | "description" | "status" | "lead">[];
  /** how the read of the members stands */
  readonly read: AppState["botsRead"];
  /** the connection has been gone for more than a moment, so what is held is how things stood then */
  readonly lost: boolean;
  readonly jobs: readonly JobRow[];
  readonly jobsRead: JobsRead;
  /** every open ask, in every workspace, as the menu counts them */
  readonly asks: readonly Ask[];
  readonly asksRead: AsksRead;
  /** Pause everyone holds */
  readonly paused: boolean;
  /** the person only helps here: the team is its owner's, and so is every yes */
  readonly helping: boolean;
  /** the workspace shown */
  readonly shop: string | null;
  readonly nowS: number;
  /** whether the person opened what a job made */
  readonly opened: (job: string) => boolean;
}

/** A job's title as the sentence quotes it: on one line, with a password or a key in it masked before it is cut, since a cut could leave
 *  half of one, which nothing would know for a key any more. "" when it has no words. */
export const titleWords = (raw: string): string => clipTitle(maskSecrets(raw).replace(/\s+/g, " ").trim(), TITLE_MAX);

const named = (rows: NewsInput["rows"]): ((r: NewsInput["rows"][number]) => Named) => {
  const twice = sameNames(rows);
  return (r) => ({ id: r.name, name: tileName(r, twice), status: r.status });
};

const some = (all: readonly Named[]): { who: readonly Named[]; others: number } =>
  all.length > NAMED_MAX ? { who: all.slice(0, NAMED_MAX - 1), others: all.length - (NAMED_MAX - 1) } : { who: all, others: 0 };

/** What the team is doing: two things at the most. */
function theirNews(i: NewsInput): NewsPart[] {
  if (i.lost || i.read === "failed") return [{ say: "unseen" }];
  if (i.read === "pending") return [];
  const name = named(i.rows);
  const at = (status: MemberStatus) => i.rows.filter((r) => r.status === status);

  const stopped = at("stuck").map(name);
  const look: NewsPart[] = stopped.length ? [{ say: "look", ...some(stopped) }] : [];

  const busy = at("working");
  // The lead's list also holds the jobs nobody has taken up (team.ts `memberStatus`), so its titles are not what Manut is doing.
  const running = busy.length === 1 && !busy[0].lead && i.jobsRead === "ready" ? runningJobOf(i.jobs.filter((j) => j.bot === busy[0].name)) : undefined;
  const working: NewsPart[] = busy.length ? [{ say: "working", ...some(busy.map(name)), on: (running && titleWords(running.title)) || null }] : [];

  // Whoever is at work is known from their own chat, but who else is, and what is finished, only the jobs say.
  if (i.jobsRead === "failed") return look.length + working.length ? [...look, ...working, { say: "unseenRest" }] : [{ say: "unseen" }];

  const ready = readyNews(i, name);
  if (i.paused) return [{ say: "paused" }, ...ready];
  // With all three, who is at work is left to the list under the box: the other two are for the person to act on.
  const parts = look.length && ready.length ? [...look, ...ready] : [...look, ...working, ...ready];
  return parts.length ? parts : restNews(i);
}

/** The drafts made in the last day that the person has not opened, by members who are on the team. */
function readyNews(i: NewsInput, name: ReturnType<typeof named>): NewsPart[] {
  if (i.jobsRead !== "ready") return [];
  const made = i.jobs.filter((j) => j.stage === "drafted" && !j.older && j.at >= i.nowS - READY_FOR_S && !i.opened(j.id) && i.rows.some((r) => r.name === j.bot));
  if (made.length === 0) return [];
  const by = i.rows.find((r) => r.name === made[0].bot);
  const what = titleWords(made[0].title);
  return made.length === 1 && by && what ? [{ say: "ready", who: name(by), what, job: made[0].id }] : [{ say: "readyMany", n: made.length }];
}

/** The words for a team at rest. They are said only when nothing waits for the person either: a member who waits for a yes is not free. A
 *  team of Manut alone has nobody to say them of. */
function restNews(i: NewsInput): NewsPart[] {
  if (i.jobsRead !== "ready" || i.asksRead !== "ready" || i.asks.length > 0 || i.rows.length < 2) return [];
  if (i.rows.every((r) => r.status === "idle")) return [{ say: "free" }];
  // One whose status is still being read, or could not be, may be at work.
  return i.rows.some((r) => r.status === "checking" || r.status === "unread") ? [] : [{ say: "still" }];
}

/** What waits for the person. */
function yourNews(i: NewsInput, seen: boolean): NewsPart[] {
  const n = i.asks.length;
  if (n === 0) {
    // The asks are in the members' chats, so without the members there is no knowing that none waits.
    if (i.helping || i.lost || i.read !== "read" || i.asksRead === "loading") return [];
    if (i.asksRead === "failed") return seen ? [{ say: "asksUnseen" }] : [];
    return [{ say: "nothing" }];
  }
  if (i.helping) return [{ say: "waiting", n }];
  if (i.asks.every((a) => a.item.kind === "approval")) return [{ say: "yes", n }];
  const [only] = i.asks;
  // The two workspaces of one person can each have a Nam, so a name is given only to a member of the one shown (team.ts `asksOf`).
  const asker = n === 1 ? i.rows.find((r) => r.name === askerOf(only) && asksOf([only], r.name, i.shop).length > 0) : undefined;
  return asker ? [{ say: "question", who: named(i.rows)(asker), ask: { bot: only.bot, id: only.item.id } }] : [{ say: "waiting", n }];
}

/** The parts of the sentence, in the order they are said: the team first, then what waits for the person. */
export function teamNews(i: NewsInput): NewsPart[] {
  const team = i.helping ? [] : theirNews(i);
  return [...team, ...yourNews(i, !team.some((p) => p.say === "unseen" || p.say === "unseenRest"))];
}
