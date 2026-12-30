/// The model gateway (docs/model-gateway.md): the one way Manut AI calls a
/// language model for a shop. Every call is priced before it is made, held
/// against the shop's monthly cap, made, and then settled at what the provider
/// bills, so cost per shop is measured call by call and no shop can spend past
/// its cap. The worker adapter contract (docs/phase-0-spikes.md, "Cost") rests
/// on this: a worker never holds a provider key and never calls a model itself.
///
/// The order of one call:
///
/// 1. Check the request, the owner's settings and the provider's key, before
///    anything is held. A picture or a PDF on the newest message (item 238j2)
///    is measured again from its own bytes and must match the measure it came with.
/// 2. Reserve the worst case (the input estimate, any file at its measure's bound,
///    and the whole output allowance at the model's price) in the shop's TenantObject, which refuses with 402
///    `budget_exceeded` when that would pass the cap (model-meter.ts).
/// 3. Call the provider.
/// 4. Settle at the provider's own token counts and release the rest; after a
///    provider failure release it all; when the provider answered but its
///    usage cannot be read, charge the worst case.
///
/// Also here: the operator routes that read a shop's month, set its cap
/// override, and list the shops near or at their caps this month, under the
/// admin gate's exact ADMIN_METHODS entries (index.ts).

import { reportGeneration, type AiObservabilityEnv } from "./ai-observability";
import { readJsonBody } from "./body";
import { CHAT_FILE_MEDIA_TYPES, chatFileBytes, MAX_CHAT_FILE_BASE64_CHARS, measureChatFile } from "./chat-files";
import { isValidTenant } from "./companies";
import type { CapCrossing, CapNotice } from "./model-alerts";
import { FEATURE_ORDER, isModelFeature, type MeterFeature, type ModelFeature } from "./model-features";
import { isMeterMember, isModelMember, orderMeterMembers, type MeterMember, type ModelMember } from "./model-members";
import type { CapOverride, FeatureShares, MemberShares, UsageState } from "./model-meter";
import {
  attachmentInputTokens,
  type AttachmentMeasure,
  bangkokMonth,
  ceilSatang,
  costMillisatang,
  floorSatang,
  gatewaySettings,
  isMonth,
  MAX_CAP_SATANG,
  MILLISATANG_PER_SATANG,
  priceOf,
  worstCaseMillisatang,
} from "./model-price";
import {
  modelProvider,
  ProviderError,
  type ChatAttachment,
  type ChatRequest,
  type ChatResult,
  type ChatUsage,
  type ModelProvider,
  type StreamPiece,
} from "./model-provider";
import { operatorIdentity } from "./pilot";
import { freeCapOrOff, shownCap, type SelfServeCapEnv } from "./self-serve-cap";
import { authCall, tenantCall, type TenantDataEnv } from "./tenant-data";

export type ModelGatewayEnv = Pick<TenantDataEnv, "TENANT"> & {
  /// Anthropic's API key: a Worker secret the owner adds. Without it every call
  /// is refused with 503 `not_configured`, before anything is held or sent.
  ANTHROPIC_API_KEY?: string;
  /// Satang per US dollar, a whole number; ฿35.00 (3500) when unset. A string
  /// or a bare number, as written in wrangler.jsonc (model-price.ts).
  MODEL_SATANG_PER_USD?: string | number;
  /// Each shop's monthly cap in satang unless an operator overrides it; ฿200
  /// (20000) when unset.
  MODEL_DEFAULT_CAP_SATANG?: string | number;
  /// `stand-in` for local runs; Anthropic when unset.
  MODEL_PROVIDER?: string;
} & SelfServeCapEnv & AiObservabilityEnv;

/// Output tokens one call may ask for. The provider waits for the whole answer
/// rather than streaming it, and Anthropic's guidance keeps such requests near
/// 16,000 tokens so they finish well inside an HTTP timeout. A streaming
/// provider is what would raise it.
export const MAX_OUTPUT_TOKENS = 16_000;
/// Text one call may send, in UTF-8 bytes: about the models' one-million-token
/// window, and small enough that every amount stays a safe integer.
const MAX_INPUT_BYTES = 1_000_000;
const MAX_MESSAGES = 1_000;
/// Token counts above this are not a real answer from any model here; a
/// provider reporting them is treated as unreadable.
const MAX_USAGE_TOKENS = 100_000_000;
const MAX_BODY_BYTES = 16 * 1024;

export type ModelCallResult =
  | {
      ok: true;
      callId: string;
      text: string;
      stopReason: string;
      usage: ChatUsage;
      costMillisatang: number;
      costSatang: number;
    }
  | { ok: false; status: 400; error: "invalid_request" | "unknown_model" }
  | {
      ok: false;
      status: 402;
      error: "budget_exceeded";
      month: string;
      capSatang: number;
      spentSatang: number;
      heldSatang: number;
      neededSatang: number;
      /// Present when a waiting team reached its self-serve free cap (self-serve-cap.ts), not a counted-in month's cap.
      freeCap?: true;
    }
  | { ok: false; status: 503; error: "not_configured"; setting: string }
  /// A shop its owner made, which no operator has counted in yet (shop-waits.ts): nothing is held or sent.
  | { ok: false; status: 403; error: "not_counted_in" }
  | { ok: false; status: 503; error: "meter_unavailable" }
  | { ok: false; status: 502 | 503; error: "provider_error"; retryable: boolean; callId: string };

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const encoder = new TextEncoder();

/// Whether the request can be sent at all: a known shape, a sendable size and
/// an allowance within the limit. The model is checked against the price table
/// separately, so an unknown model gets its own answer.
function sendable(request: unknown): request is ChatRequest {
  if (!isRecord(request)) return false;
  const { model, system, messages, maxOutputTokens } = request;
  if (typeof model !== "string" || model.length === 0 || model.length > 128) return false;
  if (system !== undefined && (typeof system !== "string" || system.length === 0)) return false;
  if (typeof maxOutputTokens !== "number" || !Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1 ||
      maxOutputTokens > MAX_OUTPUT_TOKENS) {
    return false;
  }
  // The provider takes turns that start with the customer; consecutive turns
  // of one role are allowed and joined by the provider.
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) return false;
  if (!isRecord(messages[0]) || messages[0].role !== "user") return false;
  let bytes = typeof system === "string" ? encoder.encode(system).byteLength : 0;
  for (const [index, message] of messages.entries()) {
    if (!isRecord(message) || (message.role !== "user" && message.role !== "assistant") ||
        typeof message.content !== "string" || message.content.length === 0) {
      return false;
    }
    // One file a call, on the newest message, which is the owner's (item 238j2): a file on any other turn, or a second
    // one, is refused rather than sent unpriced. Later turns carry a line in a file's place, never the file again.
    if (message.attachment !== undefined &&
        (index !== messages.length - 1 || message.role !== "user" || !attachmentShape(message.attachment))) {
      return false;
    }
    bytes += encoder.encode(message.content).byteLength;
    if (bytes > MAX_INPUT_BYTES) return false;
  }
  return true;
}

/// Exactly `{ measure, mediaType, data }`: one of the four types, a measure of the kind that type is and inside the limits
/// `attachmentInputTokens` prices (it throws outside them), and base64 no longer than the largest file's. Whether the
/// bytes are what the measure says is `attachmentMatches`, after this.
function attachmentShape(value: unknown): value is ChatAttachment {
  if (!isRecord(value) || !hasExactly(value, ["measure", "mediaType", "data"])) return false;
  const { measure, mediaType, data } = value;
  if (typeof mediaType !== "string" || !(CHAT_FILE_MEDIA_TYPES as readonly string[]).includes(mediaType)) return false;
  if (typeof data !== "string" || data.length === 0 || data.length > MAX_CHAT_FILE_BASE64_CHARS) return false;
  if (!isRecord(measure)) return false;
  const pdf = mediaType === "application/pdf";
  if (pdf ? !hasExactly(measure, ["kind", "pages"]) || measure.kind !== "pdf"
      : !hasExactly(measure, ["kind", "widthPx", "heightPx"]) || measure.kind !== "image") {
    return false;
  }
  try {
    attachmentInputTokens(measure as AttachmentMeasure);
  } catch {
    return false;
  }
  return true;
}

function hasExactly(record: Record<string, unknown>, keys: readonly string[]): boolean {
  const own = Object.keys(record);
  return own.length === keys.length && keys.every((key) => Object.hasOwn(record, key));
}

/// Whether the file is what its measure says, measured again from its own bytes (`measureChatFile`), so the hold can never
/// be smaller than the file: a caller that measured one picture and attached another, or passed a PDF's page count low,
/// is refused before anything is held. A picture must also come already stripped of its metadata, byte for byte as
/// `measureChatFile` leaves it, so a photo's place and time never reach the provider whoever called. The bytes are read
/// here and dropped when this returns.
async function attachmentMatches(attachment: ChatAttachment): Promise<boolean> {
  const bytes = chatFileBytes(attachment.data);
  if (bytes === null) return false;
  const measured = await measureChatFile(bytes, attachment.mediaType);
  if (!measured.ok || !sameMeasure(measured.measure, attachment.measure)) return false;
  if (measured.bytes.byteLength !== bytes.byteLength) return false;
  for (let i = 0; i < bytes.byteLength; i += 1) if (measured.bytes[i] !== bytes[i]) return false;
  return true;
}

function sameMeasure(a: AttachmentMeasure, b: AttachmentMeasure): boolean {
  if (a.kind === "pdf" || b.kind === "pdf") return a.kind === "pdf" && b.kind === "pdf" && a.pages === b.pages;
  return a.widthPx === b.widthPx && a.heightPx === b.heightPx;
}

/// Whether a provider's answer can be priced. One that cannot is charged its
/// worst case: the provider answered, so it may well have billed.
function priceable(result: ChatResult): boolean {
  const count = (value: unknown) =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_USAGE_TOKENS;
  return isRecord(result) && typeof result.text === "string" && typeof result.stopReason === "string" &&
    isRecord(result.usage) && count(result.usage.inputTokens) && count(result.usage.outputTokens);
}

function meterWrite(env: ModelGatewayEnv, tenant: string, path: string, body: Record<string, unknown>): Promise<Response> {
  return tenantCall(env, tenant, path, {
    method: "POST",
    headers: { "content-type": "application/json", "x-model": "1" },
    body: JSON.stringify({ tenant, ...body }),
  });
}

/// Writes that close a call already made. If one is lost, the hold it was meant
/// to close stays counted at its worst case and is charged that when it
/// expires, which is never below the truth, so the caller still gets its answer.
async function closeCall(env: ModelGatewayEnv, tenant: string, path: string, body: Record<string, unknown>): Promise<void> {
  try {
    const response = await meterWrite(env, tenant, path, body);
    await response.body?.cancel();
  } catch {
    // See above: the hold's expiry charges the worst case instead.
  }
}

/// One chat-completion call for `tenant`, metered and capped. `feature` is what
/// made the call (model-features.ts) and `member` is which team member made it
/// (model-members.ts), both named by the caller's route in code: the meter counts
/// the call's cost in both shares of the month, and an unknown feature or member
/// is refused before anything is held. `provider` and `now` exist for tests and
/// the Phase 2 stand-in worker; in production the provider comes from the
/// environment and the time from the clock.
export async function callModel(
  env: ModelGatewayEnv,
  tenant: string,
  feature: ModelFeature,
  member: ModelMember,
  request: ChatRequest,
  options: { provider?: ModelProvider; now?: () => number } = {},
): Promise<ModelCallResult> {
  const result = await callModelNamed(env, tenant, feature, member, request, options);
  // `already_sent` needs a request key, which this road never sends; were it ever answered, the meter is not behaving.
  return result.ok || result.status !== 409 ? result : { ok: false, status: 503, error: "meter_unavailable" };
}

/// One whole-answer call as `callModel` makes it, whose caller names its request (`requestKey`, item 237t2), so the meter
/// refuses a second delivery of it (model-meter.ts, `already_sent`) with nothing held or sent, as a streamed call's is.
export async function callModelNamed(
  env: ModelGatewayEnv,
  tenant: string,
  feature: ModelFeature,
  member: ModelMember,
  request: ChatRequest,
  options: { provider?: ModelProvider; now?: () => number; requestKey?: string } = {},
): Promise<ModelCallResult | { ok: false; status: 409; error: "already_sent" }> {
  // The types keep a caller to the known lists; this keeps a caller that reached round them (a cast, plain JavaScript) out too.
  if (!isValidTenant(tenant) || !isModelFeature(feature) || !isModelMember(member) || !sendable(request)) {
    return { ok: false, status: 400, error: "invalid_request" };
  }
  const price = priceOf(request.model);
  if (!price) return { ok: false, status: 400, error: "unknown_model" };
  const attachment = request.messages.at(-1)?.attachment;
  if (attachment !== undefined && !(await attachmentMatches(attachment))) {
    return { ok: false, status: 400, error: "invalid_request" };
  }
  const settings = gatewaySettings(env);
  if (!settings.ok) return { ok: false, status: 503, error: "not_configured", setting: settings.setting };
  const provider = options.provider ?? modelProvider(env);
  if (provider.missing) return { ok: false, status: 503, error: "not_configured", setting: provider.missing };
  const now = options.now ?? Date.now;
  const { satangPerUsd } = settings.settings;

  // A call the meter cannot hold is never made: an unmetered call is exactly
  // what the gateway exists to prevent.
  const held = await hold(env, tenant, feature, member, request, price, settings.settings, now, options.requestKey);
  if (!held.ok) return held;
  const { callId } = held;

  // Each call that reached the provider is reported to PostHog (ai-observability.ts), with what the gateway settled.
  const startedMs = Date.now();
  const report = (outcome: string, usage: ChatUsage | null, extra: { httpStatus?: number; costMillisatang?: number } = {}) =>
    reportGeneration(env, {
      tenant, feature, callId, model: request.model, provider: provider.id,
      inputTokens: usage?.inputTokens ?? null, outputTokens: usage?.outputTokens ?? null,
      latencyMs: Date.now() - startedMs, stream: false, maxTokens: request.maxOutputTokens, outcome, ...extra,
    });

  let result: ChatResult;
  try {
    result = await provider.complete(request);
  } catch (caught) {
    const failure = caught instanceof ProviderError ? caught : new ProviderError({ status: 502, retryable: false });
    if (failure.billed) await closeCall(env, tenant, "/model/settle", { callId, unreadable: true, nowMs: now() });
    else await closeCall(env, tenant, "/model/release", { callId, nowMs: now() });
    report("error", null, { httpStatus: failure.status });
    return { ok: false, status: failure.status, error: "provider_error", retryable: failure.retryable, callId };
  }
  if (!priceable(result)) {
    await closeCall(env, tenant, "/model/settle", { callId, unreadable: true, nowMs: now() });
    report("error", null, { httpStatus: 502 });
    return { ok: false, status: 502, error: "provider_error", retryable: false, callId };
  }
  const usage: ChatUsage = { inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens };
  const cost = costMillisatang(price, usage, satangPerUsd);
  await closeCall(env, tenant, "/model/settle", { callId, ...usage, millisatang: cost, nowMs: now() });
  report("done", usage, { costMillisatang: cost });
  return { ok: true, callId, text: result.text, stopReason: result.stopReason, usage, costMillisatang: cost, costSatang: ceilSatang(cost) };
}

/// Text one streamed answer may carry, in UTF-8 bytes (item 304c): far above any real answer of `MAX_OUTPUT_TOKENS` tokens
/// (a token is a few bytes), so only a provider that went wrong reaches it. At it the call is stopped and settled as broken
/// (`streamModel`), and the caller is told the answer was cut.
export const MAX_STREAM_TEXT_BYTES = 256 * 1024;
/// How long a streamed answer may go without a piece from the provider, which sends a ping at least every few seconds
/// while it thinks. Past it the call is stopped and settled as broken, so a stalled provider never holds the answer, or
/// the person's screen, for the whole ten minutes.
export const STREAM_IDLE_MS = 30_000;

/// How a streamed call ended, once it is settled.
/// - `done`: the provider finished and said its usage; settled at its counts.
/// - `cut`: the answer passed `MAX_STREAM_TEXT_BYTES` and was stopped.
/// - `stopped`: the caller stopped it (the person's Stop, or the connection to them closed).
/// - `broken`: the provider's stream broke, went idle past `STREAM_IDLE_MS`, or ended without its usage.
///
/// Every end but `done` settles at the provider's counts when it had said both of them, and otherwise at the hold's worst
/// case (`unreadable`), as `callModel` settles an answer whose usage it cannot read: the provider had begun to answer, so it
/// may have billed, and the worst case is never below what it could have. `charged` says which.
export type StreamEnd = {
  outcome: "done" | "cut" | "stopped" | "broken";
  stopReason: string | null;
  charged: "counted" | "worst_case";
  costMillisatang: number | null;
};

/// A streamed call that the provider has begun to answer, held in the meter. `text` gives the answer's pieces as they come
/// and finishes once the call is settled; `ended` says how, and resolves once; `stop` ends it early. Whatever ends it, it is
/// settled exactly once (`settleOnce`), and the meter refuses a second settlement of the same hold besides.
export type ModelStream = {
  callId: string;
  text: AsyncIterable<string>;
  ended: Promise<StreamEnd>;
  stop(): void;
};

export type StreamOpenResult = { ok: true; stream: ModelStream } | Exclude<ModelCallResult, { ok: true }>
  /// The meter has this request already (its `requestKey`): a second delivery, refused with nothing held or sent.
  | { ok: false; status: 409; error: "already_sent" };

/// One streamed chat call for `tenant`, held and settled as `callModel` holds and settles one (item 304c). It resolves when
/// the provider has begun to answer, or with the refusal or failure that came first, with the hold released or settled
/// exactly as `callModel` would. `requestKey` names the caller's request, so the meter refuses a second delivery of it
/// (model-meter.ts, `already_sent`). `signal` is the caller's connection: once it aborts, the call stops however far it has
/// got, the wait for the provider's first answer included, and the hold is released or settled as any stop is. `idleMs`
/// exists for tests.
export async function streamModel(
  env: ModelGatewayEnv,
  tenant: string,
  feature: ModelFeature,
  member: ModelMember,
  request: ChatRequest,
  options: { provider?: ModelProvider; now?: () => number; idleMs?: number; requestKey?: string; signal?: AbortSignal } = {},
): Promise<StreamOpenResult> {
  if (!isValidTenant(tenant) || !isModelFeature(feature) || !isModelMember(member) || !sendable(request)) {
    return { ok: false, status: 400, error: "invalid_request" };
  }
  const price = priceOf(request.model);
  if (!price) return { ok: false, status: 400, error: "unknown_model" };
  // A streamed call carries words only for now: a file is priced and checked by `callModel`'s road alone.
  if (request.messages.some((message) => message.attachment !== undefined)) return { ok: false, status: 400, error: "invalid_request" };
  const settings = gatewaySettings(env);
  if (!settings.ok) return { ok: false, status: 503, error: "not_configured", setting: settings.setting };
  const provider = options.provider ?? modelProvider(env);
  if (provider.missing) return { ok: false, status: 503, error: "not_configured", setting: provider.missing };
  if (!provider.stream) return { ok: false, status: 503, error: "not_configured", setting: "MODEL_PROVIDER" };
  const now = options.now ?? Date.now;
  const { satangPerUsd } = settings.settings;

  const held = await hold(env, tenant, feature, member, request, price, settings.settings, now, options.requestKey);
  if (!held.ok) return held;
  const { callId } = held;

  const abort = new AbortController();
  // Before the provider answers, the caller's closed connection aborts the open itself; after, it is a Stop (`stopNow`).
  let stopNow: (() => void) | null = null;
  const onCallerGone = () => (stopNow ? stopNow() : abort.abort());
  options.signal?.addEventListener("abort", onCallerGone, { once: true });
  if (options.signal?.aborted) abort.abort();
  // Each streamed call that reached the provider is reported to PostHog once it is settled (ai-observability.ts).
  const startedMs = Date.now();
  let firstTextMs: number | null = null;
  const report = (outcome: string, usage: { inputTokens: number | null; outputTokens: number | null }, extra: { httpStatus?: number; costMillisatang?: number | null } = {}) =>
    reportGeneration(env, {
      tenant, feature, callId, model: request.model, provider: provider.id, ...usage,
      latencyMs: Date.now() - startedMs, stream: true, timeToFirstTokenMs: firstTextMs === null ? null : firstTextMs - startedMs,
      maxTokens: request.maxOutputTokens, outcome, ...extra,
    });
  let pieces: AsyncIterable<StreamPiece>;
  try {
    if (abort.signal.aborted) throw new ProviderError({ status: 502, retryable: false });
    pieces = await provider.stream(request, abort.signal);
  } catch (caught) {
    options.signal?.removeEventListener("abort", onCallerGone);
    const failure = caught instanceof ProviderError ? caught : new ProviderError({ status: 502, retryable: false });
    if (failure.billed) await closeCall(env, tenant, "/model/settle", { callId, unreadable: true, nowMs: now() });
    else await closeCall(env, tenant, "/model/release", { callId, nowMs: now() });
    report("error", { inputTokens: null, outputTokens: null }, { httpStatus: failure.status });
    return { ok: false, status: failure.status, error: "provider_error", retryable: failure.retryable, callId };
  }

  // The one settlement. Every way the stream ends calls this, and only the first call writes: a second (a Stop arriving as
  // the provider finishes, say) gets the same promise back.
  let settling: Promise<StreamEnd> | null = null;
  const usage: { inputTokens: number | null; outputTokens: number | null } = { inputTokens: null, outputTokens: null };
  let stopReason: string | null = null;
  const settleOnce = (outcome: StreamEnd["outcome"]): Promise<StreamEnd> => {
    settling ??= (async () => {
      abort.abort();
      const { inputTokens, outputTokens } = usage;
      if (inputTokens !== null && outputTokens !== null) {
        const counted = { inputTokens, outputTokens };
        const cost = costMillisatang(price, counted, satangPerUsd);
        await closeCall(env, tenant, "/model/settle", { callId, ...counted, millisatang: cost, nowMs: now() });
        report(outcome, counted, { costMillisatang: cost });
        return { outcome, stopReason, charged: "counted", costMillisatang: cost };
      }
      await closeCall(env, tenant, "/model/settle", { callId, unreadable: true, nowMs: now() });
      const endedAs = outcome === "done" ? "broken" : outcome;
      report(endedAs, { ...usage });
      return { outcome: endedAs, stopReason, charged: "worst_case", costMillisatang: null };
    })();
    return settling;
  };

  let resolveEnded!: (end: StreamEnd) => void;
  const ended = new Promise<StreamEnd>((resolve) => (resolveEnded = resolve));
  let stopped = false;
  let started = false;
  const iterator = pieces[Symbol.asyncIterator]();
  const idleMs = options.idleMs ?? STREAM_IDLE_MS;

  async function* text(): AsyncGenerator<string> {
    started = true;
    let bytes = 0;
    let outcome: StreamEnd["outcome"] = "broken";
    try {
      for (;;) {
        if (stopped) {
          outcome = "stopped";
          break;
        }
        const next = await nextWithin(iterator, idleMs, abort.signal);
        if (next === "idle" || next === "aborted") {
          outcome = stopped ? "stopped" : "broken";
          break;
        }
        if (next.done) break;
        const piece = next.value;
        if (piece.type === "usage") {
          if (piece.inputTokens !== undefined && readCount(piece.inputTokens)) usage.inputTokens = piece.inputTokens;
          if (piece.outputTokens !== undefined && readCount(piece.outputTokens)) usage.outputTokens = piece.outputTokens;
        } else if (piece.type === "end") {
          stopReason = piece.stopReason;
          outcome = "done";
          break;
        } else if (piece.text !== "") {
          bytes += encoder.encode(piece.text).byteLength;
          if (bytes > MAX_STREAM_TEXT_BYTES) {
            outcome = "cut";
            break;
          }
          firstTextMs ??= Date.now();
          yield piece.text;
        }
      }
    } catch {
      outcome = stopped ? "stopped" : "broken";
    } finally {
      // Reached on every way out, the reader's own early return included (a person's Stop that ends the response).
      if (outcome === "broken" && stopped) outcome = "stopped";
      void iterator.return?.().catch(() => undefined);
      resolveEnded(await settleOnce(outcome));
    }
  }

  // A Stop settles here in every state: a generator that never started never runs its `finally`, and one suspended at a
  // `yield` runs it only if its reader calls `next()` or `return()` again, which a caller that only stops never does. When
  // the generator does finish, its own way out gets the same `settleOnce` promise back, so the settlement is written once.
  const stop = () => {
    stopped = true;
    abort.abort();
    if (!started) void iterator.return?.().catch(() => undefined);
    void settleOnce("stopped").then(resolveEnded);
  };
  stopNow = stop;
  if (options.signal?.aborted) stop();
  void ended.then(() => options.signal?.removeEventListener("abort", onCallerGone));

  return { ok: true, stream: { callId, text: text(), ended, stop } };
}

function readCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value <= MAX_USAGE_TOKENS;
}

/// The next piece, or `idle` when none came within `idleMs`, or `aborted` when `signal` aborted first.
async function nextWithin<T>(iterator: AsyncIterator<T>, idleMs: number, signal: AbortSignal):
  Promise<IteratorResult<T> | "idle" | "aborted"> {
  if (signal.aborted) return "aborted";
  const next = iterator.next();
  // The race's loser may still reject later (the provider's read, aborted): that rejection is expected and handled here.
  next.catch(() => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      next,
      new Promise<"idle">((resolve) => (timer = setTimeout(() => resolve("idle"), idleMs))),
      new Promise<"aborted">((resolve) => {
        onAbort = () => resolve("aborted");
        signal.addEventListener("abort", onAbort, { once: true });
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

type Held = { ok: true; callId: string } | Exclude<ModelCallResult, { ok: true }> | { ok: false; status: 409; error: "already_sent" };

/// Holds a call's worst case in the meter, or the refusal, exactly as `callModel` does.
async function hold(env: ModelGatewayEnv, tenant: string, feature: ModelFeature, member: ModelMember, request: ChatRequest,
  price: NonNullable<ReturnType<typeof priceOf>>,
  settings: { satangPerUsd: number; defaultCapSatang: number }, now: () => number, requestKey?: string): Promise<Held> {
  const worst = worstCaseMillisatang(price, request, settings.satangPerUsd);
  let reserved: Response;
  try {
    reserved = await meterWrite(env, tenant, "/model/reserve", {
      model: request.model,
      feature,
      member,
      worstMillisatang: worst,
      defaultCapSatang: settings.defaultCapSatang,
      freeCapSatang: freeCapOrOff(env),
      nowMs: now(),
      ...(requestKey === undefined ? {} : { requestKey }),
    });
  } catch {
    return { ok: false, status: 503, error: "meter_unavailable" };
  }
  if (reserved.status === 400) {
    await reserved.body?.cancel();
    return { ok: false, status: 400, error: "invalid_request" };
  }
  if (reserved.status === 409 && requestKey !== undefined) {
    const refusal = (await reserved.json().catch(() => null)) as { error?: unknown } | null;
    return refusal?.error === "already_sent" ? { ok: false, status: 409, error: "already_sent" }
      : { ok: false, status: 503, error: "meter_unavailable" };
  }
  if (reserved.status === 402) {
    const refusal = await reserved.json<{
      month: string; capSatang: number; spentMillisatang: number; heldMillisatang: number; freeCap?: unknown;
    }>();
    return {
      ok: false, status: 402, error: "budget_exceeded", month: refusal.month, capSatang: refusal.capSatang,
      spentSatang: ceilSatang(refusal.spentMillisatang), heldSatang: ceilSatang(refusal.heldMillisatang),
      neededSatang: ceilSatang(worst), ...(refusal.freeCap === true ? { freeCap: true as const } : {}),
    };
  }
  if (reserved.status === 403) {
    const refusal = (await reserved.json().catch(() => null)) as { error?: unknown } | null;
    return refusal?.error === "not_counted_in" ? { ok: false, status: 403, error: "not_counted_in" }
      : { ok: false, status: 503, error: "meter_unavailable" };
  }
  if (!reserved.ok) {
    await reserved.body?.cancel();
    return { ok: false, status: 503, error: "meter_unavailable" };
  }
  const { callId } = await reserved.json<{ callId: string }>();
  return { ok: true, callId };
}

/// `/v1/admin/model/*`, after the admin gate. Answers null for any other path.
export async function modelAdminRoute(
  request: Request,
  url: URL,
  env: ModelGatewayEnv & Pick<TenantDataEnv, "AUTH">,
  ctx: ExecutionContext,
): Promise<Response | null> {
  if (!url.pathname.startsWith("/v1/admin/model/")) return null;
  const route = `${request.method} ${url.pathname}`;
  if (route === "GET /v1/admin/model/usage") return readMonth(env, url);
  if (route === "PUT /v1/admin/model/cap") return writeCap(request, env, ctx);
  if (route === "GET /v1/admin/model/alerts") return readAlerts(env);
  return json({ error: "not_found" }, 404);
}

/// A crossing as the routes show it: the spend that reached it rounded up for reading, as every spend here is, beside
/// the exact millisatang.
function crossingView(crossing: CapCrossing) {
  return {
    percent: crossing.percent,
    at: crossing.at,
    capSatang: crossing.capSatang,
    spentSatang: ceilSatang(crossing.spentMillisatang),
    spentMillisatang: crossing.spentMillisatang,
  };
}

/// A month's spend by feature as the routes show it, in the list's order with
/// `before_features` last, only the features that made a call: each share's
/// millisatang, and its satang rounded up as every spend here is, so the rounded
/// shares can add up to a satang or two more than the rounded whole, never less.
export function featureView(shares: FeatureShares): { feature: MeterFeature; spentSatang: number; spentMillisatang: number; calls: number }[] {
  return FEATURE_ORDER.flatMap((feature) => {
    const share = shares[feature];
    return share ? [{ feature, spentSatang: ceilSatang(share.spentMillisatang), spentMillisatang: share.spentMillisatang,
      calls: share.calls }] : [];
  });
}

/// A month's spend by team member as the routes show it, in roster order, then custom characters alphabetically,
/// then `no_member`, with `before_members` last, only for members that made a call: each share's millisatang, and its
/// satang rounded up as every spend here is, so the rounded shares can add up to a satang or two more than the
/// rounded whole, never less.
export function memberView(shares: MemberShares): { member: MeterMember; spentSatang: number; spentMillisatang: number; calls: number }[] {
  return orderMeterMembers(Object.keys(shares).filter(isMeterMember)).flatMap((member) => {
    const share = shares[member];
    return share ? [{ member, spentSatang: ceilSatang(share.spentMillisatang), spentMillisatang: share.spentMillisatang,
      calls: share.calls }] : [];
  });
}

/// `GET /v1/admin/model/usage?tenant=&month=`: a shop's spend, cap and calls for
/// one Bangkok month, the current one unless `month` (`YYYY-MM`) names another.
/// Spend and holds are rounded up and what is left rounded down, so the page
/// never shows a shop more room than it has.
async function readMonth(env: ModelGatewayEnv, url: URL): Promise<Response> {
  const tenant = url.searchParams.get("tenant") ?? "";
  if (!isValidTenant(tenant)) return json({ error: "tenant_required" }, 400);
  const asked = url.searchParams.get("month");
  if (asked !== null && !isMonth(asked)) return json({ error: "invalid_request" }, 400);
  const month = asked ?? bangkokMonth(Date.now());
  const settings = gatewaySettings(env);
  if (!settings.ok) return json({ error: "not_configured", setting: settings.setting }, 503);
  const response = await tenantCall(env, tenant, `/model/usage?tenant=${encodeURIComponent(tenant)}&month=${month}`);
  if (!response.ok) return json({ error: "meter_unavailable" }, 503);
  const state = await response.json<UsageState>();
  // The cap the meter holds this team to, the free cap for a waiting team when it is on (self-serve-cap.ts).
  const cap = shownCap(env, settings.settings.defaultCapSatang, state);
  const spent = state.totals.spentMillisatang;
  const held = state.holds.reduce((sum, hold) => sum + hold.worstMillisatang, 0);
  const left = cap.capSatang * MILLISATANG_PER_SATANG - spent - held;
  const { ok, failed, unreadable, abandoned, refused } = state.totals;
  return json({
    tenant,
    month,
    capSatang: cap.capSatang,
    capSource: cap.source,
    capOverride: state.capOverride,
    ...(cap.freeCap ? { freeCap: true } : {}),
    spentSatang: ceilSatang(spent),
    spentMillisatang: spent,
    heldSatang: ceilSatang(held),
    heldMillisatang: held,
    remainingSatang: left > 0 ? floorSatang(left) : 0,
    counts: { ok, failed, unreadable, abandoned, refused },
    tokens: { input: state.totals.inputTokens, output: state.totals.outputTokens },
    // The thresholds the month's charged spend has reached, lowest first (docs/model-gateway.md, "Alerts near the cap").
    crossings: (state.totals.crossings ?? []).map(crossingView),
    // The month's spend by feature (item 304f) and by team member (item 412), each adding up to `spentMillisatang`.
    byFeature: featureView(state.totals.features),
    byMember: memberView(state.totals.members),
    calls: state.calls,
    holds: state.holds.map((hold) => ({
      callId: hold.callId,
      model: hold.model,
      worstMillisatang: hold.worstMillisatang,
      at: new Date(hold.at).toISOString(),
      expiresAt: new Date(hold.expiresAt).toISOString(),
    })),
  });
}

/// `PUT /v1/admin/model/cap` with `{ tenant, capSatang }`: sets the shop's
/// monthly cap in whole satang, or with `capSatang: null` clears the override
/// so the default applies again. `capSatang` must be present, so a body that
/// forgot it never clears a cap by accident. The record keeps the operator's
/// Access identity, when Access gives one.
async function writeCap(request: Request, env: ModelGatewayEnv, ctx: ExecutionContext): Promise<Response> {
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body)) return json({ error: "invalid_request" }, 400);
  if (!isValidTenant(body.tenant)) return json({ error: "tenant_required" }, 400);
  const cap = body.capSatang;
  if (cap !== null && (typeof cap !== "number" || !Number.isSafeInteger(cap) || cap < 0 || cap > MAX_CAP_SATANG)) {
    return json({ error: "invalid_request" }, 400);
  }
  const settings = gatewaySettings(env);
  if (!settings.ok) return json({ error: "not_configured", setting: settings.setting }, 503);
  // The default cap and the time go too, so the meter measures this month against the new cap in the same write: a
  // lowered cap notes a threshold the spend is already past, and a raised one takes off one it is back under.
  const written = await meterWrite(env, body.tenant, "/model/cap", {
    capSatang: cap,
    setBy: await operatorIdentity(ctx),
    defaultCapSatang: settings.settings.defaultCapSatang,
    freeCapSatang: freeCapOrOff(env),
    nowMs: Date.now(),
  });
  if (!written.ok) return json({ error: "meter_unavailable" }, 503);
  const { capOverride, teamWaits } = await written.json<{ capOverride: CapOverride | null; teamWaits?: true }>();
  const effective = shownCap(env, settings.settings.defaultCapSatang, { capOverride, ...(teamWaits ? { teamWaits } : {}) });
  return json({ tenant: body.tenant, capSatang: effective.capSatang, capSource: effective.source, capOverride,
    ...(effective.freeCap ? { freeCap: true } : {}) });
}

/// `GET /v1/admin/model/alerts`: the shops whose charged model spend has reached 80% or 100% of their cap this Bangkok
/// month, across all shops, read from AuthObject's record alone (model-alerts.ts): one bounded read, however many shops
/// there are, and no shop's own object is asked. The shops at their cap come first, then those near it, the latest to
/// cross first within each. `truncated` says the month had more rows than one read lists.
async function readAlerts(env: Pick<TenantDataEnv, "AUTH">): Promise<Response> {
  const month = bangkokMonth(Date.now());
  let response: Response;
  try {
    response = await authCall(env, `/model-alerts?month=${month}`);
  } catch {
    return json({ error: "alerts_unavailable" }, 503);
  }
  if (!response.ok) {
    await response.body?.cancel();
    return json({ error: "alerts_unavailable" }, 503);
  }
  const { rows, truncated } = await response.json<{ rows: CapNotice[]; truncated: boolean }>();
  const latest = (row: CapNotice) => row.crossings.reduce((at, crossing) => (crossing.at > at ? crossing.at : at), "");
  const shops = rows
    .filter((row) => row.crossings.length > 0)
    .map((row) => ({
      tenant: row.tenant,
      percent: Math.max(...row.crossings.map((crossing) => crossing.percent)),
      latest: latest(row),
      crossings: row.crossings.map(crossingView),
    }))
    .sort((a, b) => b.percent - a.percent || (a.latest < b.latest ? 1 : a.latest > b.latest ? -1 : 0) ||
      (a.tenant < b.tenant ? -1 : a.tenant > b.tenant ? 1 : 0))
    .map(({ latest: _latest, ...shop }) => shop);
  return json({ month, shops, truncated });
}
