// The second line of a member's row on the Team page: what they are doing, what waits for them, or why they are not at
// work. These are the design canvas's member states (StatesTeam.dc.html: Working, Needs you, Idle, Paused, Could not
// finish). The line is decided from what the store already holds (the member's turn, their asks, why their last turn
// stopped) and from the runtime's jobs, so it is never a number or a sentence of the page's own: a runtime that cannot
// say gives less to say, and the row then says less.
import { t } from "../i18n";
import type { JobRow, JobStage } from "../runtime/mission";
import { maskSecrets, revealHidden } from "../lib/secrets";
import { askText, WORKING, type Ask, type Turn } from "../state/store";
import { elapsed } from "./home";
import { whenText } from "./job";
import { sinceText } from "./pause";
import { runningJobOf, type MemberStatus } from "./team";

/** What a member's line says. The words come from `lineWords`, so that they can follow the clock and the language. */
export type TeamLine =
  /** at work: what the turn says it is doing, else the title of the job that runs, which `job` then names, or nothing; and when the turn
   *  began (ms) */
  | { kind: "doing"; text: string; since: number | null; job?: string }
  /** waiting on the person: the newest ask in one line (`askLine`), and how many more wait behind it */
  | { kind: "asks"; text: string; more: number }
  /** held by Pause everyone, or by the owner pausing this member alone (`alone`), since then (seconds), when the runtime says */
  | { kind: "paused"; since: number | null; alone?: boolean }
  /** the last turn stopped, and the reason it gave ("" when it gave none) */
  | { kind: "stuck"; reason: string }
  /** nothing to do: when the last finished job moved (seconds), when the runtime lists one */
  | { kind: "idle"; last: number | null };

/** The stages in which a job is over, one way or another. A job that is still open is not the member's last. */
const FINISHED: ReadonlySet<JobStage> = new Set<JobStage>(["sent", "checked", "failed", "unconfirmed", "cancelled", "partly", "drafted"]);

/** The longest reason a line keeps. The row cuts what its width cannot show; this only keeps a long error short. */
const REASON_MAX = 140;

/** The first line of an error, trimmed and cut with an ellipsis when it is long. A member's page cuts a failed step's words the same way
 *  (memberWhy.ts), so its reason and its tile's are one length. A password or a key in it is masked first: the cut could leave half of one,
 *  which nothing would know for a key any more. */
export function reasonOf(error: string | undefined): string {
  const first =
    maskSecrets(error ?? "")
      .split("\n")
      .map((l) => l.trim())
      .find(Boolean) ?? "";
  return first.length > REASON_MAX ? `${first.slice(0, REASON_MAX - 1).trimEnd()}…` : first;
}

/** What an ask is, in as few words as it has: how its words go out ("Send on LINE"), which is also the first line of its card, else the
 *  store's one-line words. The message itself is the card's to show, whole, where it is answered (item 381a). The line is on every page, in
 *  the side menu, so what the card masks is masked here too. */
export const askLine = (item: Ask["item"]): string => (item.kind === "approval" && item.how ? revealHidden(maskSecrets(item.how)) : maskSecrets(askText(item)));

/** What a member's row says under their name, or null when the status already says all there is (a member the runtime
 *  cannot reach, or whose status is not known yet or could not be read). `turn` is the turn the member is at (team.ts `turnOf`), `asks` are the open asks of the member (any order),
 *  `jobs` are the runtime's jobs of this member, `error` is why the last turn stopped and `pausedSince` is when Pause
 *  everyone began, in seconds. `lead` is Manut: that list also holds the tasks nobody has taken up (team.ts `memberStatus`), so no title in it
 *  says what Manut is doing. */
export function teamLine(i: {
  status: MemberStatus;
  turn: Pick<Turn, "status" | "startedAt"> | null | undefined;
  asks: readonly Ask[];
  jobs: readonly JobRow[];
  error: string | undefined;
  pausedSince: number | null;
  /** when the owner paused this member alone (seconds), while that holds */
  pausedAlone?: number | null;
  lead?: boolean;
}): TeamLine | null {
  switch (i.status) {
    case "offline":
    // A member whose agent is still starting has no line either: its status is not known, and a line would guess one. Nor has one
    // whose jobs could not be read.
    case "checking":
    case "unread":
      return null;
    case "working": {
      // The placeholder a turn found running on open carries is not words about the work.
      const said = i.turn?.status && i.turn.status !== WORKING ? i.turn.status : "";
      const job = said || i.lead ? undefined : runningJobOf(i.jobs);
      // The line is on every page, in the side menu, and either can quote a command with a key in it.
      return { kind: "doing", text: maskSecrets(said || job?.title || ""), since: i.turn?.startedAt ?? null, ...(job ? { job: job.id } : {}) };
    }
    case "needs": {
      const newest = [...i.asks].sort((a, b) => b.ts - a.ts);
      return newest.length ? { kind: "asks", text: askLine(newest[0].item), more: newest.length - 1 } : null;
    }
    case "paused":
      // Pause everyone says the wider pause; a member paused alone says it was the owner who paused it (the flow's "the status
      // says who paused it").
      if (i.pausedSince === null && i.pausedAlone !== null && i.pausedAlone !== undefined) return { kind: "paused", since: i.pausedAlone, alone: true };
      return { kind: "paused", since: i.pausedSince };
    case "stuck":
      return { kind: "stuck", reason: reasonOf(i.error) };
    case "idle": {
      const last = i.jobs.filter((j) => FINISHED.has(j.stage)).reduce<number | null>((at, j) => (at === null || j.at > at ? j.at : at), null);
      return { kind: "idle", last };
    }
  }
}

/** A line as words: what it says, and a quiet part beside it (how long the turn has run, how many more asks wait). */
export function lineWords(line: TeamLine, nowMs: number): { words: string; meta: string | null } {
  switch (line.kind) {
    case "doing":
      return { words: line.text || t("team.line.working"), meta: line.since === null ? null : elapsed(line.since, nowMs) };
    case "asks":
      return { words: line.text, meta: line.more > 0 ? t("needs.more", { n: line.more }) : null };
    case "paused":
      if (line.alone) return { words: line.since === null ? t("team.line.pausedByYou") : t("team.line.pausedByYouSince", { since: sinceText(line.since, nowMs) }), meta: null };
      return { words: line.since === null ? t("team.line.paused") : t("team.line.pausedSince", { since: sinceText(line.since, nowMs) }), meta: null };
    case "stuck":
      return { words: line.reason || t("team.line.stuck"), meta: null };
    case "idle":
      return { words: line.last === null ? t("team.line.idle") : t("team.line.idleLast", { when: whenText(line.last, nowMs) }), meta: null };
  }
}
