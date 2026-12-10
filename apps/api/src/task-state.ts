// The task's life as a state machine: the states a task can be in and the moves between them that are legal, the lifecycle
// commands a client may send, and where an action stands in time. They are apart from `task-object.ts` so the rules that
// decide a move read in one place, away from the storage and the routes that apply them (rfc7a: moved out of it
// unchanged; `task-object.ts` still exports each name it exported before).
import type { ActionProposalJSON, TaskDocJSON } from "./task-types";

/// Legal state transitions, mirroring SparkTaskState.canTransition in Swift.
/// Terminal states never leave; failed may retry through queued.
const TRANSITIONS: Record<string, string[]> = {
  draft: ["draft", "queued", "cancelled"],
  queued: ["queued", "running", "cancelled", "failed"],
  running: [
    "running",
    "verifying",
    "waitingForInput",
    "waitingForAuthorization",
    "waitingForProvider",
    "paused",
    "recovering",
    "failed",
    "cancelled",
  ],
  verifying: ["verifying", "completed", "failed", "running", "paused", "recovering", "cancelled"],
  waitingForInput: ["waitingForInput", "running", "paused", "cancelled", "failed"],
  waitingForAuthorization: ["waitingForAuthorization", "running", "paused", "cancelled", "failed"],
  waitingForProvider: ["waitingForProvider", "running", "paused", "cancelled", "failed"],
  paused: ["paused", "queued", "running", "cancelled", "failed", "recovering"],
  recovering: ["recovering", "running", "failed", "cancelled"],
  failed: ["failed", "queued", "cancelled"],
  completed: ["completed"],
  cancelled: ["cancelled"],
};

/// Every state a task can be in. The task list (task-list.ts) refuses a filter on any other.
export const KNOWN_STATES: ReadonlySet<string> = new Set(Object.keys(TRANSITIONS));
export const KNOWN_FUNDING = new Set(["localProvider", "cloudBYOK", "managedAI"]);

export function canTransition(from: string, to: string): boolean {
  return from === to || (TRANSITIONS[from] ?? []).includes(to);
}

/// A completed or cancelled task is finished for good: it never leaves those
/// states, so nothing may start or continue work on it. Attempts and action
/// dispatch share this one rule.
export function isSettled(doc: TaskDocJSON): boolean {
  return doc.state === "completed" || doc.state === "cancelled";
}

/// Why the begin gate will not move an action in `state` (anything but approved or dispatching): settled already,
/// waiting for its decision, or decided against.
export function notBeginReason(state: ActionProposalJSON["state"]): string {
  if (state === "confirmed" || state === "failed" || state === "unknown") return "already_settled";
  return state === "proposed" ? "not_approved" : "already_decided";
}

/// Client-submittable lifecycle commands. Every edge is legal in the base
/// table except replan, which returns a paused or failed task to draft for a
/// new plan: a deliberate, recorded extension, not a silent extra.
/// No command reaches running, verifying, or completed; those stay on the
/// trusted execution path with their evidence.
export const COMMANDS: Record<string, { from: string[]; to: string }> = {
  queue: { from: ["draft", "paused", "failed"], to: "queued" },
  pause: {
    from: ["running", "verifying", "waitingForInput", "waitingForAuthorization", "waitingForProvider"],
    to: "paused",
  },
  cancel: {
    from: [
      "draft",
      "queued",
      "running",
      "verifying",
      "waitingForInput",
      "waitingForAuthorization",
      "waitingForProvider",
      "paused",
      "recovering",
      "failed",
    ],
    to: "cancelled",
  },
  retry: { from: ["failed", "paused"], to: "queued" },
  replan: { from: ["paused", "failed"], to: "draft" },
};

/// An action's state as it stands in time: a request that ran out without a decision keeps its stored action `proposed`
/// (`readRequest` computes its standing and writes nothing), so a `proposed` action past its time reads as `expired`.
export function effectiveActionState(action: Pick<ActionProposalJSON, "state" | "expiresAt">, nowMs: number):
  ActionProposalJSON["state"] {
  return action.state === "proposed" && Date.parse(action.expiresAt) <= nowMs ? "expired" : action.state;
}
