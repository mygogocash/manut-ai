/// The one kind of model call the gateway makes: a chat completion. A provider
/// takes the messages, the model and the output allowance, and answers with the
/// text and the token counts it will bill for. Providers know nothing of prices,
/// caps or shops; the gateway (model-gateway.ts) wraps every call in a
/// reservation and a settlement, so no provider can be called around the meter.

import type { FetchImpl } from "./connectors/types";
import { attachmentLine, type ChatAttachment } from "./model-attachment";
import { attachmentInputTokens } from "./model-price";

export type { ChatAttachment } from "./model-attachment";

/// One turn. Only the newest, the owner's, may carry an `attachment` (item 238j2): the gateway's `sendable` refuses it
/// anywhere else.
type ChatMessage = { role: "user" | "assistant"; content: string; attachment?: ChatAttachment };

export type ChatRequest = {
  model: string;
  /// Instructions for the whole conversation, such as who the team member is.
  system?: string;
  messages: ChatMessage[];
  /// The most output tokens the call may produce. A model's thinking counts
  /// against it too, so this bounds what the call can cost.
  maxOutputTokens: number;
};

export type ChatUsage = { inputTokens: number; outputTokens: number };

export type ChatResult = {
  text: string;
  /// Why the model stopped, as the provider says it: `end_turn`, `max_tokens`,
  /// `refusal` and so on. A caller checks it before using the text.
  stopReason: string;
  usage: ChatUsage;
};

/// One piece of a streamed answer, as the gateway reads it (item 304c): some text; the usage the provider has said so far
/// (each count when it says it, a later count replacing an earlier one); and the end, with why the model stopped. A stream
/// that ends without `end` broke part way.
export type StreamPiece =
  | { type: "text"; text: string }
  | { type: "usage"; inputTokens?: number; outputTokens?: number }
  | { type: "end"; stopReason: string };

export interface ModelProvider {
  readonly id: string;
  /// The setting this provider still needs before it can call a model, or null
  /// when it is ready. The gateway refuses up front while one is missing.
  readonly missing: string | null;
  complete(request: ChatRequest): Promise<ChatResult>;
  /// The same call, streamed (item 304c). It resolves once the provider has begun to answer, and throws a `ProviderError`,
  /// as `complete` does, when it never did; the pieces then come as the provider sends them, and stop when `signal` aborts.
  /// A provider without it cannot stream, and the gateway refuses a streamed call to it before anything is held.
  stream?(request: ChatRequest, signal: AbortSignal): Promise<AsyncIterable<StreamPiece>>;
}

/// A call that did not produce a usable answer. Only status codes travel with
/// it, never the provider's message, so no prompt text can reach a log or a
/// response through an error.
export class ProviderError extends Error {
  readonly status: 502 | 503;
  readonly code: "not_configured" | "provider_error";
  /// Whether the same call may succeed if it is tried again later.
  readonly retryable: boolean;
  /// Whether the provider may have charged for the call: it answered, but the
  /// answer could not be read. The gateway then charges the worst case.
  readonly billed: boolean;
  /// The provider's HTTP status when it answered at all.
  readonly upstreamStatus: number | null;

  constructor(init: {
    status: 502 | 503;
    code?: "not_configured" | "provider_error";
    retryable: boolean;
    billed?: boolean;
    upstreamStatus?: number | null;
  }) {
    super(init.code ?? "provider_error");
    this.name = "ProviderError";
    this.status = init.status;
    this.code = init.code ?? "provider_error";
    this.retryable = init.retryable;
    this.billed = init.billed ?? false;
    this.upstreamStatus = init.upstreamStatus ?? null;
  }
}

/// What the stand-in counts for an attached file: one token per 1,000 bytes of it,
/// and never more than the gateway held for it, as a real provider shrinks a large
/// picture before reading it. The base64 is three bytes per four characters.
const STAND_IN_FILE_BYTES_PER_TOKEN = 1_000;

function standInFileTokens(attachment: ChatAttachment): number {
  // Integer steps only: the base64's length is a multiple of four, as the gateway checked.
  const bytes = (attachment.data.length / 4) * 3;
  const tokens = Math.ceil(bytes / STAND_IN_FILE_BYTES_PER_TOKEN);
  return Math.min(tokens, attachmentInputTokens(attachment.measure));
}

/// A provider for tests and local runs that never leaves the Worker. It echoes
/// the last customer message, so the same request always gets the same answer,
/// and counts one token per character: never more than the gateway's estimate,
/// which counts one per byte, just as a real tokenizer's count stays below it.
/// An attached file adds its line's characters and `standInFileTokens`.
export function standInProvider(): ModelProvider {
  return {
    id: "stand-in",
    missing: null,
    async complete(request) {
      const asked = request.messages.filter((message) => message.role === "user").at(-1)?.content ?? "";
      const reply = [...`Stand-in reply to: ${asked}`];
      const characters = (text: string | undefined) => (text === undefined ? 0 : [...text].length);
      const file = (message: ChatMessage) =>
        message.attachment === undefined ? 0
          : characters(attachmentLine(message.attachment.measure.kind)) + standInFileTokens(message.attachment);
      const inputTokens = characters(request.system) +
        request.messages.reduce((sum, message) => sum + characters(message.content) + file(message), 0);
      const cut = reply.length > request.maxOutputTokens;
      const kept = cut ? reply.slice(0, request.maxOutputTokens) : reply;
      return {
        text: kept.join(""),
        stopReason: cut ? "max_tokens" : "end_turn",
        usage: { inputTokens, outputTokens: kept.length },
      };
    },
    async stream(request, signal) {
      // The same answer as `complete`, in pieces of a few characters, so a local run shows the words arriving.
      const whole = await this.complete(request);
      const characters = [...whole.text];
      return (async function* (): AsyncGenerator<StreamPiece> {
        yield { type: "usage", inputTokens: whole.usage.inputTokens };
        for (let i = 0; i < characters.length && !signal.aborted; i += STAND_IN_PIECE_CHARS) {
          yield { type: "text", text: characters.slice(i, i + STAND_IN_PIECE_CHARS).join("") };
        }
        if (signal.aborted) return;
        yield { type: "usage", outputTokens: whole.usage.outputTokens };
        yield { type: "end", stopReason: whole.stopReason };
      })();
    },
  };
}

/// Characters in each piece of the stand-in's streamed answer.
const STAND_IN_PIECE_CHARS = 4;

/// Anthropic's Messages API, as the `claude-api` skill documents it for raw HTTP
/// (checked 23 November 2026): POST with `x-api-key`, `anthropic-version` and a
/// JSON body of `model`, `max_tokens`, `messages` and an optional `system`. The
/// answer's `content` is a list of blocks; the text is in the `text` blocks, and
/// `usage` carries `input_tokens`, `output_tokens` and the two cache counts.
/// This uses fetch rather than Anthropic's SDK because the gateway adds no
/// dependency; the SDK would replace this one function.
export const ANTHROPIC_MESSAGES_URL = "https://api.anthropic.com/v1/messages";
/// Version 2026-10-21 refuses `temperature`, `top_p` and `top_k`, so none is sent.
export const ANTHROPIC_VERSION = "2026-10-21";
/// The same ceiling Anthropic's SDKs use by default. A reservation outlives it
/// (model-meter.ts), so an answer that arrives at the last moment still settles.
const ANTHROPIC_TIMEOUT_MS = 10 * 60 * 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/// The text, stop reason and usage of a Messages API answer, or null when any
/// part of the usage is missing or impossible.
function readMessage(body: unknown): ChatResult | null {
  if (!isRecord(body) || !Array.isArray(body.content) || !isRecord(body.usage)) return null;
  const usage = body.usage;
  const input = count(usage.input_tokens);
  const output = count(usage.output_tokens);
  const cacheWrite = usage.cache_creation_input_tokens == null ? 0 : count(usage.cache_creation_input_tokens);
  const cacheRead = usage.cache_read_input_tokens == null ? 0 : count(usage.cache_read_input_tokens);
  if (input === null || output === null || cacheWrite === null || cacheRead === null) return null;
  const text = body.content
    .filter((block): block is { type: "text"; text: string } => isRecord(block) && block.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("");
  return {
    text,
    stopReason: typeof body.stop_reason === "string" ? body.stop_reason : "unknown",
    // This provider asks for no prompt caching, so both cache counts are zero.
    // Should one appear, a cache write is counted twice (it costs up to twice an
    // input token) and a read once (it costs a tenth), so the meter can only
    // overstate. `input_tokens` excludes both.
    usage: { inputTokens: input + 2 * cacheWrite + cacheRead, outputTokens: output },
  };
}

/// Whether a failed answer is worth trying again: Anthropic's `x-should-retry`
/// header when it gives one, and otherwise the statuses its SDKs retry (408,
/// 409, 429 and 5xx, 529 "overloaded" among them).
function retryableStatus(response: Response): boolean {
  const hint = response.headers.get("x-should-retry");
  if (hint === "true") return true;
  if (hint === "false") return false;
  return response.status === 408 || response.status === 409 || response.status === 429 || response.status >= 500;
}

/// One turn as the Messages API takes it. A turn without a file stays a string, as before. The one with a file becomes a
/// list of blocks (`docs/buddy-files.md`, "The gateway and the provider"): the material line first, so the model knows
/// what the file is before it reads it, then the file as an `image` or a `document` block with a base64 source, then the
/// owner's words. The bytes go as the gateway was given them; nothing here copies them anywhere else.
function anthropicMessage(message: ChatMessage): { role: ChatMessage["role"]; content: unknown } {
  const { role, content, attachment } = message;
  if (attachment === undefined) return { role, content };
  const source = { type: "base64", media_type: attachment.mediaType, data: attachment.data };
  return {
    role,
    content: [
      { type: "text", text: attachmentLine(attachment.measure.kind) },
      { type: attachment.measure.kind === "pdf" ? "document" : "image", source },
      { type: "text", text: content },
    ],
  };
}

/// The key is the Worker secret ANTHROPIC_API_KEY, which the owner adds; until
/// then the provider names it as missing and refuses every call, sending nothing.
export function anthropicProvider(
  apiKey: string | undefined,
  fetchImpl: FetchImpl = (url, init) => fetch(url, init),
): ModelProvider {
  return {
    id: "anthropic",
    missing: apiKey ? null : "ANTHROPIC_API_KEY",
    async complete(request) {
      if (!apiKey) throw new ProviderError({ status: 503, code: "not_configured", retryable: false });
      let response: Response;
      try {
        response = await fetchImpl(ANTHROPIC_MESSAGES_URL, {
          method: "POST",
          headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": ANTHROPIC_VERSION },
          body: JSON.stringify({
            model: request.model,
            max_tokens: request.maxOutputTokens,
            ...(request.system === undefined ? {} : { system: request.system }),
            messages: request.messages.map(anthropicMessage),
          }),
          signal: AbortSignal.timeout(ANTHROPIC_TIMEOUT_MS),
        });
      } catch {
        // No answer arrived (a network failure or the timeout): nothing to bill,
        // and a later attempt may well get through.
        throw new ProviderError({ status: 503, retryable: true });
      }
      if (!response.ok) {
        // An error answer is not billed. Its body is dropped unread.
        const retryable = retryableStatus(response);
        await response.body?.cancel().catch(() => undefined);
        throw new ProviderError({ status: retryable ? 503 : 502, retryable, upstreamStatus: response.status });
      }
      const parsed = readMessage(await response.json().catch(() => null));
      if (!parsed) throw new ProviderError({ status: 502, retryable: false, billed: true, upstreamStatus: response.status });
      return parsed;
    },
    async stream(request, signal) {
      if (!apiKey) throw new ProviderError({ status: 503, code: "not_configured", retryable: false });
      let response: Response;
      try {
        response = await fetchImpl(ANTHROPIC_MESSAGES_URL, {
          method: "POST",
          headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": ANTHROPIC_VERSION },
          body: JSON.stringify({
            model: request.model,
            max_tokens: request.maxOutputTokens,
            stream: true,
            ...(request.system === undefined ? {} : { system: request.system }),
            messages: request.messages.map(anthropicMessage),
          }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(ANTHROPIC_TIMEOUT_MS)]),
        });
      } catch {
        // As for `complete`, no answer arrived. But a call the caller's own disconnect aborted may already have been sent, and
        // Anthropic bills a request that was on track to succeed even when the client goes away, so the meter must not
        // record less (CodeRabbit on #934, model-meter.ts, "never records less"): it is billed here, which the gateway
        // settles at the hold's worst case. A network failure or the timeout, with the caller still there, stays unbilled.
        throw new ProviderError({ status: 503, retryable: true, billed: signal.aborted });
      }
      if (!response.ok || !response.body) {
        const retryable = retryableStatus(response);
        await response.body?.cancel().catch(() => undefined);
        throw new ProviderError({ status: retryable ? 503 : 502, retryable, upstreamStatus: response.status });
      }
      return anthropicPieces(response.body);
    },
  };
}

/// The most one server-sent event of Anthropic's stream may hold, in UTF-8 bytes. A text delta is a few tokens, so a line
/// past this is not a real event; the stream is read as broken there, and the gateway settles it as one.
export const MAX_STREAM_EVENT_BYTES = 64 * 1024;
const encoder = new TextEncoder();

/// The pieces of an Anthropic Messages stream (server-sent events, one `data:` line of JSON each): `message_start` carries
/// the input count in `message.usage`, each `content_block_delta` of type `text_delta` some text, `message_delta` the
/// output count so far in `usage` and the stop reason in `delta`, and `message_stop` the end. An `error` event, a line
/// that is not JSON, or one past `MAX_STREAM_EVENT_BYTES` ends the pieces without an end, which is a broken stream.
async function* anthropicPieces(body: ReadableStream<Uint8Array>): AsyncGenerator<StreamPiece> {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let held = "";
  let stopReason = "unknown";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      held += value;
      let end: number;
      while ((end = held.indexOf("\n")) >= 0) {
        const line = held.slice(0, end).replace(/\r$/, "");
        held = held.slice(end + 1);
        // Measured whole as well as while it is still arriving (below), so a line that came in one chunk is held to it too.
        if (encoder.encode(line).byteLength > MAX_STREAM_EVENT_BYTES) return;
        if (!line.startsWith("data:")) continue;
        let event: unknown;
        try {
          event = JSON.parse(line.slice("data:".length));
        } catch {
          return;
        }
        if (!isRecord(event)) return;
        switch (event.type) {
          case "message_start": {
            const usage = isRecord(event.message) && isRecord(event.message.usage) ? event.message.usage : null;
            const input = usage ? inputCount(usage) : null;
            if (input !== null) yield { type: "usage", inputTokens: input };
            break;
          }
          case "content_block_delta":
            if (isRecord(event.delta) && event.delta.type === "text_delta" && typeof event.delta.text === "string") {
              yield { type: "text", text: event.delta.text };
            }
            break;
          case "message_delta": {
            if (isRecord(event.delta) && typeof event.delta.stop_reason === "string") stopReason = event.delta.stop_reason;
            const usage = isRecord(event.usage) ? event.usage : null;
            const output = usage ? count(usage.output_tokens) : null;
            const input = usage && usage.input_tokens != null ? inputCount(usage) : null;
            if (output !== null || input !== null) {
              yield { type: "usage", ...(input === null ? {} : { inputTokens: input }), ...(output === null ? {} : { outputTokens: output }) };
            }
            break;
          }
          case "message_stop":
            yield { type: "end", stopReason };
            return;
          case "error":
            return;
        }
      }
      if (encoder.encode(held).byteLength > MAX_STREAM_EVENT_BYTES) return;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/// The input count of a usage block, with the cache counts as `readMessage` takes them, or null when unreadable.
function inputCount(usage: Record<string, unknown>): number | null {
  const input = count(usage.input_tokens);
  const cacheWrite = usage.cache_creation_input_tokens == null ? 0 : count(usage.cache_creation_input_tokens);
  const cacheRead = usage.cache_read_input_tokens == null ? 0 : count(usage.cache_read_input_tokens);
  return input === null || cacheWrite === null || cacheRead === null ? null : input + 2 * cacheWrite + cacheRead;
}

function unconfigured(setting: string): ModelProvider {
  return {
    id: "unconfigured",
    missing: setting,
    async complete() {
      throw new ProviderError({ status: 503, code: "not_configured", retryable: false });
    },
  };
}

/// The provider an environment names: Anthropic unless MODEL_PROVIDER says
/// `stand-in` (for local runs). Any other value is refused rather than read as
/// Anthropic, so a typo can never send real traffic somewhere unintended.
export function modelProvider(env: { ANTHROPIC_API_KEY?: string; MODEL_PROVIDER?: string }): ModelProvider {
  switch (env.MODEL_PROVIDER ?? "anthropic") {
    case "anthropic":
      return anthropicProvider(env.ANTHROPIC_API_KEY);
    case "stand-in":
      return standInProvider();
    default:
      return unconfigured("MODEL_PROVIDER");
  }
}
