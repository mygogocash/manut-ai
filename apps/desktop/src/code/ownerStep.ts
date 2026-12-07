// The owner's one button (item 251d; `docs/code-editor.md`, "The owner's view of Kit's work", "The one button"). The owner's view
// draws the button `nextStep` decides, and for a merge it asks one more question first: has the host said, lately and in a read of
// this very request (item 251g's `readReady`), that it is ready? Never more than the developer's view, sometimes less: this function
// starts from `nextStep`'s answer and can only take its Merge away, never add a button. A value the host did not say is unknown, and
// an unknown offers nothing.
//
// It is pure, the time an argument, so a test can walk every state, and so the lane's timer can draw it again from the read it holds
// at the moment that read turns `PULLS_MAX_AGE` old, without asking the host for anything.
import type { CliSource } from "../tasks/types";
import { PULLS_MAX_AGE, type ReadyRead } from "../tasks/pulls";
import type { NextStep, StepButton } from "./LaneStep";
import type { MergeMark } from "./source";

/** What the owner's line says the merge waits for, when it waits. Each is one line in the four dictionaries (`lane.owner.wait.*`). */
export type OwnerWait =
  /** No read of this request yet: one is on its way. */
  | "reading"
  /** The last ask of the host failed. */
  | "failed"
  /** The read the button would come from is `PULLS_MAX_AGE` old or more. */
  | "stale"
  /** The shell refused an ask for this very head and update time: something changed between the read and the ask. */
  | "changed"
  | "closed"
  | "draft"
  | "conflict"
  | "checksFailed"
  | "changes"
  | "checks"
  /** No checks are listed for a head the app has seen for less than `PULLS_MAX_AGE`: they may not have started yet. */
  | "newHead"
  | "review"
  | "behind"
  | "blocked"
  /** A field the rule reads was not said, or said in a word the app has no case for. */
  | "unknown";

export interface OwnerStep {
  /** The button the owner's view draws: `nextStep`'s, or none where the merge waits. */
  button: StepButton | null;
  /** What the merge waits for; null when there is a button, or when `nextStep` offered no merge in the first place. */
  wait: OwnerWait | null;
  /** How many checks failed, for the `checksFailed` line. */
  failed: number;
  /** The mark a merge is asked with (item 251h): the head judged ready and, when it was judged on an empty list of checks, the update
   *  time as that read said it. Only with a merge button. */
  mark: MergeMark | null;
  /** When the read the line is drawn from was made (ms), for "last checked"; null with no read. */
  readAt: number | null;
  /** The moment the Merge goes again on its own, its read then `PULLS_MAX_AGE` old (ms). Only with a merge button: the lane sets its
   *  one timer for it. */
  until: number | null;
}

export interface OwnerStepInput {
  /** `nextStep`'s answer, which this starts from. */
  next: NextStep;
  /** The host the request is on: GitLab says no `mergeable` and no review, and its `status` holds what the rule reads of both. */
  source: CliSource | null;
  /** The last read of the request that the host answered (`readyFor`), and whether the last ask failed (`readyFailed`). */
  read: ReadyRead | null;
  failed: boolean;
  /** The time of the read (`readAt`) whose mark the shell refused as `changed` at the ask: that read offers nothing, since the shell
   *  has since seen another head or update time, and only a later read is judged again. */
  refused: number | null;
  now: number;
}

const none = (button: StepButton | null, wait: OwnerWait | null, readAt: number | null, failed = 0): OwnerStep => ({ button, wait, failed, mark: null, readAt, until: null });

/** GitHub's `mergeStateStatus` words that say a request may merge with passing commit status. */
const GH_READY = ["CLEAN", "HAS_HOOKS"];

/** What GitHub's `mergeStateStatus` waits for, when it is not one of `GH_READY`. `UNSTABLE` is a check that did not pass, which the
 *  checks' own line says better when they are listed. */
function ghWait(status: string): OwnerWait {
  if (status === "DIRTY") return "conflict";
  if (status === "BEHIND") return "behind";
  if (status === "BLOCKED") return "blocked";
  if (status === "UNSTABLE") return "checks";
  if (status === "DRAFT") return "draft";
  return "unknown";
}

/** What each of GitLab's `detailed_merge_status` values waits for. Source: GitLab's merge requests API page, "Merge status"
 *  (docs.gitlab.com/api/merge_requests/, read 7 Dec 2026), which lists 24 values; `mergeable` is the one that offers Merge and has no
 *  wait, so 23 are here. The older `merge_status` field is deprecated since GitLab 15.6 and is not read. Values GitLab says while it is
 *  still working something out (`approvals_syncing`, `checking`, `preparing`, `unchecked`) are "unknown", whose line says the host has
 *  not yet said it is ready; a pipeline or status check that must pass is "checks"; every other rule the project sets (discussions,
 *  Jira, a blocking request, a merge time, locks, a title pattern, policies, an absent source branch) is "blocked". */
const GL_WAIT: Readonly<Record<string, OwnerWait>> = {
  approvals_syncing: "unknown",
  checking: "unknown",
  ci_must_pass: "checks",
  ci_still_running: "checks",
  commits_status: "blocked",
  conflict: "conflict",
  discussions_not_resolved: "blocked",
  draft_status: "draft",
  jira_association_missing: "blocked",
  locked_lfs_files: "blocked",
  locked_paths: "blocked",
  merge_request_blocked: "blocked",
  merge_time: "blocked",
  need_rebase: "behind",
  not_approved: "review",
  not_open: "closed",
  preparing: "unknown",
  requested_changes: "changes",
  security_policy_pipeline_check: "checks",
  security_policy_violations: "blocked",
  status_checks_must_pass: "checks",
  title_regex: "blocked",
  unchecked: "unknown",
};

/** What GitLab's `detailed_merge_status` waits for, when it is not `mergeable`. A word the table has no case for (a value GitLab adds
 *  later) is unknown, and an own-property check keeps `constructor` and its kin from reading the prototype. */
export function glWait(status: string): OwnerWait {
  return Object.hasOwn(GL_WAIT, status) ? GL_WAIT[status]! : "unknown";
}

/** The owner's step: `nextStep`'s button, with its Merge only where the host said lately that the request is ready (the rule under
 *  "How a request is known to be ready"), and otherwise the line saying what the merge waits for. */
export function ownerStep(i: OwnerStepInput): OwnerStep {
  const { next, read, now } = i;
  // the owner's view never offers what the developer's does not: no merge from `nextStep`, nothing more to ask
  if (next.button !== "merge") return none(next.button, null, null);
  const readAt = read?.readAt ?? null;
  if (i.failed) return none(null, "failed", readAt);
  if (!read) return none(null, "reading", null);
  // a read is good for `PULLS_MAX_AGE` from its ask, while the line is drawn and for as long as it stays drawn
  if (now - read.readAt >= PULLS_MAX_AGE || now < read.readAt) return none(null, "stale", readAt);
  const s = read.said;
  if (s.head === null || s.updated === null || s.state === null || s.draft === null || s.status === null || s.checks === null) return none(null, "unknown", readAt);
  if (i.refused !== null && i.refused >= read.readAt) return none(null, "changed", readAt);
  if (s.state !== "open") return none(null, "closed", readAt);
  if (s.draft) return none(null, "draft", readAt);
  const gitlab = i.source === "gitlab";
  if (!gitlab) {
    // GitHub's three words of its own, each needed: `UNKNOWN` mergeability is GitHub not having worked it out, and an absent review
    // decision is an unknown (an empty one, `none`, is the host saying no rule has decided, which `BLOCKED` covers when one must)
    if (s.mergeable === "CONFLICTING") return none(null, "conflict", readAt);
    if (s.mergeable !== "MERGEABLE" || s.review === null) return none(null, "unknown", readAt);
  }
  const c = s.checks;
  if (c.failed > 0) return none(null, "checksFailed", readAt, c.failed);
  if (!gitlab && s.review === "changes") return none(null, "changes", readAt);
  if (c.pending > 0) return none(null, "checks", readAt);
  if (!gitlab && s.review === "required") return none(null, "review", readAt);
  if (gitlab ? s.status !== "mergeable" : !GH_READY.includes(s.status)) return none(null, gitlab ? glWait(s.status) : ghWait(s.status), readAt);
  // a list of no checks is none only once this head with this update time has been seen for `PULLS_MAX_AGE` before the read: a host
  // lists no checks for a head until they start
  const empty = c.total === 0;
  if (empty && (read.headSince === null || read.readAt - read.headSince < PULLS_MAX_AGE)) return none(null, "newHead", readAt);
  return {
    button: "merge",
    wait: null,
    failed: 0,
    mark: empty ? { head: s.head, updated: s.updated } : { head: s.head },
    readAt,
    until: read.readAt + PULLS_MAX_AGE,
  };
}
