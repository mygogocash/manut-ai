// What a worker or the control plane reports to a task, and the checks that decide what the task keeps of it: which agent
// events the log may hold (`isAgentEvent`), how an outpost's tool calls start and end its rows (`toolEventId`,
// `endsCall`, `closingEnd`), and which drafts are kept as given (`isDraft`). They are apart from `task-object.ts` so each
// check reads on its own, away from the routes that apply it (rfc7a: moved out of it unchanged).
import {
  ABOUT_ID,
  ABOUT_KEY,
  DRAFT_FIELDS,
  MAX_ABOUT,
  MAX_AGENT_EVENT_BYTES,
  MAX_DRAFT_BYTES,
  MAX_ROW_ID,
  REASON_CODE,
} from "./task-limits";
import type { DraftJSON } from "./task-types";

/// The call id of a tool event, or null for any other event or an id no row is kept under.
export function toolEventId(event: unknown): string | null {
  const { type, id } = event as { type?: unknown; id?: unknown };
  if (type !== "toolStarted" && type !== "toolUpdated") return null;
  return typeof id === "string" && id.length > 0 && id.length <= MAX_ROW_ID ? id : null;
}

/// Whether a tool event ends its call: an update, or a start, that carries a status other than running. A start or an
/// update with no status, or a running one, leaves the call as it is.
export function endsCall(event: unknown): boolean {
  const { type, update, call } = event as { type?: unknown; update?: { status?: unknown }; call?: { status?: unknown } };
  const status = type === "toolUpdated" ? update?.status : type === "toolStarted" ? call?.status : undefined;
  return status !== undefined && status !== "running";
}

/// The end the control plane gives a row whose report did not land: failed, cut off (`packages/agent-events`, a call
/// whose outcome is unknown, which readers show as unconfirmed rather than as a failure), with why as a code. Nothing the
/// step read or typed is in it. A step the outpost itself reported failed, whose report was taken back, ends failed
/// with the outpost's code and no cut-off mark: that much is known.
export function closingEnd(id: string, code: string, known: "failed" | "unknown"): Record<string, unknown> {
  return { type: "toolUpdated", id, update: { status: "failed", output: code, ...(known === "unknown" ? { cutOff: true } : {}) } };
}

/// An agent event the log can keep: one object with a `type` naming its kind (packages/agent-events), small enough to
/// store whole. The kind is not checked against any list, so a kind this build does not know is kept, as the
/// contract asks; a reader decodes it as `unknown` and still shows that something arrived.
export function isAgentEvent(value: unknown): boolean {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const type = (value as { type?: unknown }).type;
  if (typeof type !== "string" || type.length === 0 || type.length > 64) return false;
  return new TextEncoder().encode(JSON.stringify(value)).byteLength <= MAX_AGENT_EVENT_BYTES;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/// A draft the task can keep as given: known fields only, codes for who wrote it and what for, and ids for what it is
/// about, so nothing but the draft's own words can carry free text. A field the task does not know is refused, not
/// dropped, so a caller's mistake shows.
export function isDraft(value: unknown): value is Omit<DraftJSON, "attemptId" | "at"> {
  if (!isPlainObject(value) || !Object.keys(value).every((key) => DRAFT_FIELDS.has(key))) return false;
  const { member, job, text, about, send } = value;
  if (typeof member !== "string" || !REASON_CODE.test(member) || typeof job !== "string" || !REASON_CODE.test(job)) {
    return false;
  }
  if (typeof text !== "string" || text.trim().length === 0) return false;
  if (about !== undefined) {
    if (!isPlainObject(about)) return false;
    const entries = Object.entries(about);
    if (entries.length > MAX_ABOUT ||
        !entries.every(([key, id]) => ABOUT_KEY.test(key) && typeof id === "string" && ABOUT_ID.test(id))) {
      return false;
    }
  }
  if (send !== undefined) {
    if (!isPlainObject(send) || Object.keys(send).some((key) => key !== "answer" && key !== "kind")) return false;
    if ((send.answer !== "draft_only" && send.answer !== "ask") || typeof send.kind !== "string" ||
        !REASON_CODE.test(send.kind)) {
      return false;
    }
  }
  return new TextEncoder().encode(JSON.stringify(value)).byteLength <= MAX_DRAFT_BYTES;
}
