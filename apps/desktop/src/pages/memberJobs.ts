// A team member's own page, the rules apart from the drawing (the redesign's team flow, "Open a member"; item 237l): which jobs it
// shows and how they are read. The page lists what the app already lists, the runtime's jobs, and keeps two states apart that a
// list that came back empty would blur: "the read failed" and "there is nothing" (CodeRabbit rule 2).
import type { JobRow, OlderState } from "../runtime/mission";
import { load, type Load } from "./load";

/** How many of a member's newest jobs its page lists. The rest are in Recent work and on each job's own page. */
export const MEMBER_JOBS_SHOWN = 5;

/** A member's newest jobs, newest first, at most `MEMBER_JOBS_SHOWN`. */
export function lastJobs(jobs: readonly JobRow[], member: string): JobRow[] {
  return jobs
    .filter((j) => j.bot === member)
    .sort((a, b) => b.at - a.at)
    .slice(0, MEMBER_JOBS_SHOWN);
}

/** The jobs of `member` in `shop`, or null when the answer is no longer wanted. An answer is dropped when a later read was started
 *  (`latest`) or when another workspace is shown by the time it lands (`shown`), so a slow read of one workspace never draws in
 *  another's page (rule 1 and rule 5). A refusal is returned as the refusal, never as an empty list. */
export async function readMemberJobs(o: {
  shop: string | null;
  member: string;
  ask: () => Promise<{ jobs: JobRow[]; older?: OlderState }>;
  shown: () => string | null;
  latest: () => boolean;
  /** Whether a switch of workspace is still unresolved. The runtime may already show the new workspace while `shown` still names the
   *  old one (the confirming read of the list failed), so a read made then belongs to neither key: it is dropped. */
  switching?: () => boolean;
  /** Optional permission filter applied to the member's newest jobs (e.g. helper-scoped task visibility). */
  filter?: (jobs: readonly JobRow[]) => JobRow[];
}): Promise<(Load<JobRow[]> & { more?: boolean }) | null> {
  if (o.switching?.()) return null;
  const r = await load(o.ask);
  if (!o.latest() || o.shown() !== o.shop || o.switching?.()) return null;
  if (r.kind !== "ready") return r;
  const value = o.filter ? o.filter(r.value.jobs) : lastJobs(r.value.jobs, o.member);
  // The connected runtime's first read is only its newest jobs across every member (`older: "more"`). When this member has any
  // of them in it, the rest of its work may be further back, so the page says "only the newest was read" and not "none yet"
  // (CodeRabbit on #849, rule 7: say only what is known).
  // Even a full page of this member's jobs does not prove these are its newest: the read is ordered by creation, the page by movement.
  return { kind: "ready", value, ...(r.value.older === "more" ? { more: true } : {}) };
}
