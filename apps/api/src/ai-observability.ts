/// PostHog AI observability for the model gateway (model-gateway.ts): one `$ai_generation` event per model call, so the
/// owner can see each call's model, tokens, latency, cost and failures in PostHog's AI observability views.
///
/// What is sent, and what is not:
///
/// - Sent: the model, the provider, the token counts the gateway settled at, the latency, whether the answer streamed and
///   its time to first piece, how it ended, the HTTP status of a failure, the feature that made the call and its cost in
///   millisatang. The trace id is the meter's call id, so an event can be matched to the meter's record of the same call.
/// - Not sent: the prompt, the answer or any file. They are a shop's own conversations with its customers, and PostHog
///   needs none of them to count tokens, latency or cost. Sending them would be a separate decision for the owner.
///
/// The person is the shop (the tenant), the one stable id the gateway has. Its person profile is not processed, because a
/// shop is not a person and these events need no profile to be counted.
///
/// Reporting never changes a call: it is skipped when PostHog is not configured, runs after the call in `waitUntil`, and a
/// failure to send is logged and dropped.

import { waitUntil } from "cloudflare:workers";
import { PostHog } from "posthog-node";

export type AiObservabilityEnv = {
  /// The PostHog project token (a public, write-only key) the events go to. Unset, nothing is sent.
  POSTHOG_PROJECT_TOKEN?: string;
  /// PostHog's ingestion host, e.g. https://us.i.posthog.com. Unset, the US cloud is used.
  POSTHOG_HOST?: string;
};

const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

/// One model call as the gateway ended it.
export type Generation = {
  tenant: string;
  /// What made the call (model-features.ts).
  feature: string;
  /// The meter's call id: one call, one trace.
  callId: string;
  model: string;
  provider: string;
  /// The counts the gateway settled at, or null when the provider never said them.
  inputTokens: number | null;
  outputTokens: number | null;
  /// From just before the provider was called to the end of its answer.
  latencyMs: number;
  stream: boolean;
  /// A streamed answer's wait for its first piece of text, when one came.
  timeToFirstTokenMs?: number | null;
  maxTokens?: number;
  /// How the call ended: `done` for a whole answer, or a stream's end (model-gateway.ts, `StreamEnd`), or `error`.
  outcome: string;
  /// The status the gateway answered a failed call with.
  httpStatus?: number;
  costMillisatang?: number | null;
};

/// The `$ai_generation` event for one call. Exported for its tests.
export function generationEvent(generation: Generation) {
  const failed = generation.outcome === "error" || generation.outcome === "broken";
  return {
    distinctId: generation.tenant,
    event: "$ai_generation",
    options: { process_person_profile: false },
    properties: {
      $ai_trace_id: generation.callId,
      $ai_span_name: generation.feature,
      // Each call stands alone in the gateway: the conversation it belongs to is the caller's, and the gateway does not
      // know it. Null says so explicitly rather than leaving the session missing.
      $ai_session_id: null,
      $ai_model: generation.model,
      $ai_provider: generation.provider,
      // The provider's input count already folds in its cache counts at their prices (model-provider.ts,
      // `readMessage`), so no cache counts are sent beside it and PostHog is told they are included.
      $ai_cache_reporting_exclusive: false,
      ...(generation.inputTokens === null ? {} : { $ai_input_tokens: generation.inputTokens }),
      ...(generation.outputTokens === null ? {} : { $ai_output_tokens: generation.outputTokens }),
      $ai_latency: generation.latencyMs / 1000,
      $ai_stream: generation.stream,
      ...(generation.timeToFirstTokenMs == null ? {} : { $ai_time_to_first_token: generation.timeToFirstTokenMs / 1000 }),
      ...(generation.maxTokens === undefined ? {} : { $ai_max_tokens: generation.maxTokens }),
      $ai_is_error: failed,
      ...(failed ? { $ai_error: generation.outcome } : {}),
      ...(generation.httpStatus === undefined ? {} : { $ai_http_status: generation.httpStatus }),
      model_feature: generation.feature,
      model_outcome: generation.outcome,
      ...(generation.costMillisatang == null ? {} : { cost_millisatang: generation.costMillisatang }),
    },
  };
}

let warnedMissing = false;

/// Reports one call to PostHog in the background, or does nothing when PostHog is not configured. Never throws.
export function reportGeneration(env: AiObservabilityEnv, generation: Generation): void {
  const token = env.POSTHOG_PROJECT_TOKEN?.trim();
  if (!token) {
    // A server keeps running without PostHog, but says once per isolate that the events are being missed.
    if (!warnedMissing) {
      warnedMissing = true;
      console.warn(
        "POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once POSTHOG_PROJECT_TOKEN is configured",
      );
    }
    return;
  }
  try {
    waitUntil(send(token, env.POSTHOG_HOST?.trim() || DEFAULT_POSTHOG_HOST, generation));
  } catch (caught) {
    console.warn("PostHog AI event not sent", caught instanceof Error ? caught.message : "unknown error");
  }
}

/// One client per event, sent at once and shut down: a Worker may stop as soon as its last `waitUntil` settles, so
/// nothing may wait in a batch.
async function send(token: string, host: string, generation: Generation): Promise<void> {
  const client = new PostHog(token, { host, flushAt: 1, flushInterval: 0 });
  try {
    await client.captureAiImmediate(generationEvent(generation));
  } catch (caught) {
    console.warn("PostHog AI event not sent", caught instanceof Error ? caught.message : "unknown error");
  } finally {
    await client.shutdown().catch(() => undefined);
  }
}
