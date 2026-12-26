/// What made a model call (item 304f; docs/model-gateway.md, "Spend by feature"): the closed list every caller of the
/// gateway picks its feature from. The route names it in code, never the page or a body field, so a person cannot move
/// a call's cost from one feature to another. The meter refuses a reservation whose feature is not on this list, and the
/// gateway refuses the call before anything is held, so a call never lands in a feature by accident.
///
/// Adding a caller of the gateway means adding its feature here, and the four dictionaries' name for it in the desktop
/// (`bai.f.*`), where Settings shows the month's spend by feature.

export const MODEL_FEATURES = [
  /// The owner's chat with Manut: an answer and a chat's title (chat.ts, `POST /v1/chat/messages` and `/v1/chat/threads/title`),
  /// and what they asked for read into a job (chat-jobs.ts, `POST /v1/chat/jobs`).
  "manut_chat",
  /// A worker of the team doing a job (job-flow.ts, the worker port's `callModel`).
  "team_work",
  /// The daily summary (daily-summary.ts).
  "daily_summary",
  /// Buddy's chat on the hosted allowance, answered whole (buddy-hosted.ts, `POST /v1/buddy/hosted/chat`).
  "buddy_chat",
  /// Buddy's chat on the hosted allowance, its answer streamed (`POST /v1/buddy/hosted/stream`).
  "buddy_stream",
  /// A routine read in the owner's words (`POST /v1/buddy/hosted/routine`).
  "buddy_routine",
] as const;

export type ModelFeature = (typeof MODEL_FEATURES)[number];

/// The bucket a record, a hold or a month's spend written before features were counted reads as. It is a reading only:
/// no caller can name it, and the meter refuses a reservation that does.
export const BEFORE_FEATURES = "before_features";

/// A feature as a month or a record reads: one of the list, or the bucket for what came before it.
export type MeterFeature = ModelFeature | typeof BEFORE_FEATURES;

/// Whether `value` is a feature a caller may name. Anything else, `before_features` included, is refused.
export function isModelFeature(value: unknown): value is ModelFeature {
  return typeof value === "string" && (MODEL_FEATURES as readonly string[]).includes(value);
}

/// The order a month's spend by feature is listed in: the list, then what came before it.
export const FEATURE_ORDER: readonly MeterFeature[] = [...MODEL_FEATURES, BEFORE_FEATURES];
