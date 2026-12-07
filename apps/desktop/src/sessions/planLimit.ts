// A turn that failed because the person's own plan (their Claude Code or Codex subscription) is at its limit (item 293).
//
// The owner decided on 6 Dec 2026 that such a job stops: it waits for the plan, and it never moves to the AI budget, which is
// the team's money in satang and not the developer's. So there is no "use the AI budget for this job" anywhere: the turn ends,
// the chat says why and when it may be sent again, and the lane says it stopped at the plan's limit and spent nothing.
//
// The words are the ones the helper rules already read as a spent plan (`jobs/rules.ts`, GoSpark's list, lower case), so a
// helper and a coding lane agree on what a plan at its limit sounds like. A rate limit of a few seconds ("429", "too many
// requests") is not a plan at its limit and is left as the agent said it.
import { t as tr } from "../i18n";

/** The fragments, lower case, that name a plan at its limit: Claude Code's "Claude AI usage limit reached|<time>" and
 *  "You've hit your limit", Codex's "You've hit your usage limit" and its `usage_limit_exceeded`, and the extra-usage
 *  wording. Kept to GoSpark's own (`INFRA_WORDS` in `jobs/rules.ts`), with "5-hour limit" and "weekly limit", which
 *  Claude Code's newer plans name their windows by. */
const LIMIT_WORDS = ["usage limit", "hit your limit", "usage_limit", "limit reached", "out of extra usage", "5-hour limit", "weekly limit"] as const;

/** Whether an agent's failure words say the person's plan is at its limit. */
export function isPlanLimit(words: string): boolean {
  const lower = words.toLowerCase();
  return LIMIT_WORDS.some((w) => lower.includes(w));
}

/** When the plan comes back (ms), if the words say it as Claude Code's older form does: "...limit reached|<seconds>". */
export function planResetsAt(words: string): number | undefined {
  const m = /limit reached\|(\d{9,11})\b/i.exec(words);
  return m ? Number(m[1]) * 1000 : undefined;
}

/** The words a failed turn shows: for a plan at its limit, the app's own sentence in the person's language, with the time
 *  it comes back when the agent gave one (`time` formats it); anything else as it was. */
export function planLimitSaid(words: string, time: (ms: number) => string): string {
  if (!isPlanLimit(words)) return words;
  const at = planResetsAt(words);
  return at === undefined ? tr("ss.planLimit") : tr("ss.planLimitUntil", { time: time(at) });
}
