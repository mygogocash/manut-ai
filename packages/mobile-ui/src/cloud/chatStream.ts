// Shared NDJSON chat streaming parser, request ID generator, and wire types matching
// `POST /v1/web/chat/messages` (`Accept: application/x-ndjson, application/json`, `X-Manut-Request-Id`)
// and `POST /v1/web/chat/stop` (`{ shop, requestId }`).

export const REQUEST_ID_HEADER = "x-manut-request-id";
export const STREAM_ACCEPT_HEADER = "application/x-ndjson, application/json";
export const REQUEST_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** How long a client waits for a graceful server `done` frame after `POST /v1/web/chat/stop` before aborting the stream. */
export const STOP_GRACE_MS = 400;

export type ChatStreamOutcome = "done" | "stopped" | "stream_timeout" | "cut" | "error";

const STREAM_OUTCOMES: ReadonlySet<string> = new Set<ChatStreamOutcome>(["done", "stopped", "stream_timeout", "cut", "error"]);

export type ChatStreamFrame =
  | {
      readonly type: "start";
      readonly requestId: string;
      readonly model: string;
      readonly seenAt: string;
    }
  | {
      readonly type: "delta";
      readonly text: string;
    }
  | {
      readonly type: "done";
      readonly outcome: ChatStreamOutcome;
      readonly committed: true;
      readonly model: string;
      readonly thread: unknown;
      readonly message: unknown;
      readonly answer: unknown;
      readonly costSatang: number | null;
    }
  | {
      readonly type: "done";
      readonly outcome: ChatStreamOutcome;
      readonly committed: false;
      readonly model: string;
      readonly costSatang: number | null;
      readonly error?: string;
    }
  | {
      readonly type: "error";
      readonly error: string;
      readonly retryable?: boolean;
      readonly callId?: string;
      readonly committed?: true;
      readonly thread?: unknown;
      readonly message?: unknown;
      readonly answer?: unknown;
    };

export type ChatStopResult =
  | { readonly ok: true; readonly delivered: boolean }
  | { readonly ok: false; readonly status?: number };

export type ChatStreamCallbacks = {
  readonly requestId: string;
  readonly signal?: AbortSignal;
  readonly onStart?: (frame: Extract<ChatStreamFrame, { type: "start" }>) => void;
  readonly onDelta?: (text: string) => void;
  readonly onDone?: (frame: Extract<ChatStreamFrame, { type: "done" }>) => void;
  readonly onErrorFrame?: (frame: Extract<ChatStreamFrame, { type: "error" }>) => void;
};

/** Outcome of a content-negotiated chat send (`Accept: application/x-ndjson, application/json`):
 *  - `"json"`: server answered `200 application/json` (older server, media attachment, or Practice) or a non-200 JSON refusal.
 *  - `"stream_done"`: server streamed `200 application/x-ndjson` and emitted a terminal `done` frame.
 *  - `"stream_error"`: server streamed `200 application/x-ndjson` and emitted a terminal `error` frame.
 *  - `"stream_aborted"`: client aborted the stream explicitly (e.g. after Stop grace or fallback).
 *  - `"stream_dropped"`: stream closed or errored without a terminal frame (unexpected disconnect). */
export type ChatSendStreamOutcome =
  | { readonly kind: "json"; readonly status: number; readonly body: unknown; readonly retryAfter?: number }
  | { readonly kind: "stream_done"; readonly frame: Extract<ChatStreamFrame, { type: "done" }> }
  | { readonly kind: "stream_error"; readonly frame: Extract<ChatStreamFrame, { type: "error" }> }
  | { readonly kind: "stream_aborted" }
  | { readonly kind: "stream_dropped" };

const BASE64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** Generates a crypto-random request id strictly matching `^[A-Za-z0-9_-]{16,64}$`. */
export function generateRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    let out = "req_";
    for (let i = 0; i < bytes.length; i += 1) {
      out += BASE64URL_ALPHABET[bytes[i]! & 63]!;
    }
    return out;
  }
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `req_${crypto.randomUUID().replaceAll("-", "")}`;
  }
  return `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`.slice(0, 32);
}

const HTTP_DATE_RE =
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),\s+\d{2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{4}\s+\d{2}:\d{2}:\d{2}\s+GMT$/;

/** Whole seconds from a `retry-after` header (integer delay-seconds or RFC 9110 IMF-fixdate HTTP-date). */
export function parseRetryAfterHeader(value: string | null, nowMs: number = Date.now()): number | undefined {
  if (value === null) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) {
    const n = Number(trimmed);
    return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
  }
  if (!HTTP_DATE_RE.test(trimmed)) return undefined;
  const target = Date.parse(trimmed);
  if (!Number.isFinite(target)) return undefined;
  const remaining = Math.ceil((target - nowMs) / 1000);
  return remaining > 0 && Number.isSafeInteger(remaining) ? remaining : undefined;
}

/** True when the HTTP response is a `200 application/x-ndjson` stream. */
export function isNdjsonResponse(response: Response): boolean {
  if (response.status !== 200) return false;
  const headers: Headers | undefined = response.headers;
  const contentType = headers?.get?.("content-type") ?? "";
  return contentType.toLowerCase().startsWith("application/x-ndjson");
}

function isObj(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Parses one NDJSON line into a typed `ChatStreamFrame`, or null if blank or unrecognized. */
export function parseChatStreamFrame(line: string): ChatStreamFrame | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!isObj(parsed) || typeof parsed.type !== "string") return null;

  switch (parsed.type) {
    case "start": {
      if (typeof parsed.requestId !== "string" || typeof parsed.model !== "string" || typeof parsed.seenAt !== "string") {
        return null;
      }
      return { type: "start", requestId: parsed.requestId, model: parsed.model, seenAt: parsed.seenAt };
    }
    case "delta": {
      if (typeof parsed.text !== "string") return null;
      return { type: "delta", text: parsed.text };
    }
    case "done": {
      if (typeof parsed.outcome !== "string" || !STREAM_OUTCOMES.has(parsed.outcome)) return null;
      if (typeof parsed.committed !== "boolean") return null;
      const outcome = parsed.outcome as ChatStreamOutcome;
      const model = typeof parsed.model === "string" ? parsed.model : "";
      const costSatang = typeof parsed.costSatang === "number" && Number.isFinite(parsed.costSatang) ? parsed.costSatang : null;
      if (parsed.committed) {
        return {
          type: "done",
          outcome,
          committed: true,
          model,
          thread: parsed.thread,
          message: parsed.message,
          answer: parsed.answer,
          costSatang,
        };
      }
      return {
        type: "done",
        outcome,
        committed: false,
        model,
        costSatang,
        ...(typeof parsed.error === "string" && parsed.error ? { error: parsed.error } : {}),
      };
    }
    case "error": {
      if (typeof parsed.error !== "string" || !parsed.error) return null;
      return {
        type: "error",
        error: parsed.error,
        ...(typeof parsed.retryable === "boolean" ? { retryable: parsed.retryable } : {}),
        ...(typeof parsed.callId === "string" && parsed.callId ? { callId: parsed.callId } : {}),
        ...(parsed.committed === true ? { committed: true as const } : {}),
        ...(parsed.thread !== undefined ? { thread: parsed.thread } : {}),
        ...(parsed.message !== undefined ? { message: parsed.message } : {}),
        ...(parsed.answer !== undefined ? { answer: parsed.answer } : {}),
      };
    }
    default:
      return null;
  }
}

/** Reads an `application/x-ndjson` response body incrementally with streaming UTF-8 chunk decoding, partial-line
 *  buffering across chunk boundaries, and clean reader cancellation on abort or terminal frame. */
export async function consumeChatNdjsonResponse(
  response: Response,
  callbacks: Pick<ChatStreamCallbacks, "signal" | "onStart" | "onDelta" | "onDone" | "onErrorFrame">,
): Promise<Exclude<ChatSendStreamOutcome, { kind: "json" }>> {
  const body = response.body;
  if (!body || typeof body.getReader !== "function") {
    // Fallback for test environments that pass a string Response without a ReadableStream body.
    try {
      const text = await response.text();
      if (callbacks.signal?.aborted) return { kind: "stream_aborted" };
      let terminal: Exclude<ChatSendStreamOutcome, { kind: "json" }> | null = null;
      for (const line of text.split(/\r?\n/)) {
        const frame = parseChatStreamFrame(line);
        if (!frame) continue;
        if (frame.type === "start") callbacks.onStart?.(frame);
        else if (frame.type === "delta") callbacks.onDelta?.(frame.text);
        else if (frame.type === "done") {
          callbacks.onDone?.(frame);
          terminal = { kind: "stream_done", frame };
          break;
        } else if (frame.type === "error") {
          callbacks.onErrorFrame?.(frame);
          terminal = { kind: "stream_error", frame };
          break;
        }
      }
      return terminal ?? { kind: "stream_dropped" };
    } catch {
      return callbacks.signal?.aborted ? { kind: "stream_aborted" } : { kind: "stream_dropped" };
    }
  }

  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let terminal: Exclude<ChatSendStreamOutcome, { kind: "json" }> | null = null;
  let readerDone = false;

  const onAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  if (callbacks.signal) {
    if (callbacks.signal.aborted) {
      onAbort();
    } else {
      callbacks.signal.addEventListener("abort", onAbort, { once: true });
    }
  }

  const processLine = (line: string) => {
    if (terminal) return;
    const frame = parseChatStreamFrame(line);
    if (!frame) return;
    if (frame.type === "start") {
      callbacks.onStart?.(frame);
    } else if (frame.type === "delta") {
      callbacks.onDelta?.(frame.text);
    } else if (frame.type === "done") {
      callbacks.onDone?.(frame);
      terminal = { kind: "stream_done", frame };
    } else if (frame.type === "error") {
      callbacks.onErrorFrame?.(frame);
      terminal = { kind: "stream_error", frame };
    }
  };

  try {
    while (!terminal) {
      if (callbacks.signal?.aborted) return { kind: "stream_aborted" };
      const { value, done } = await reader.read();
      if (done) {
        readerDone = true;
        buffer += decoder.decode();
        if (buffer) processLine(buffer);
        break;
      }
      if (value) {
        buffer += decoder.decode(value, { stream: true });
        let nl = buffer.indexOf("\n");
        while (nl >= 0 && !terminal) {
          const line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          processLine(line);
          nl = buffer.indexOf("\n");
        }
      }
    }
    if (terminal) return terminal;
    return callbacks.signal?.aborted ? { kind: "stream_aborted" } : { kind: "stream_dropped" };
  } catch {
    return callbacks.signal?.aborted ? { kind: "stream_aborted" } : { kind: "stream_dropped" };
  } finally {
    callbacks.signal?.removeEventListener("abort", onAbort);
    if (!readerDone) {
      void reader.cancel().catch(() => undefined);
    }
    try {
      reader.releaseLock();
    } catch {
      // Lock may already be released after cancel.
    }
  }
}

/** Coordinates graceful `POST /v1/web/chat/stop` with cross-isolate fallback abort:
 *  calls `stopRequest()` first, and aborts `controller` immediately if `{ delivered: false }`,
 *  if the stop request fails, or if no terminal `done` frame arrives within `graceMs` (~400ms). */
export function coordinateStreamStop(options: {
  stopRequest: () => Promise<ChatStopResult>;
  controller: AbortController;
  isSettled: () => boolean;
  graceMs?: number;
}): () => void {
  const { stopRequest, controller, isSettled, graceMs = STOP_GRACE_MS } = options;
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => {
    timer = undefined;
    if (!cancelled && !isSettled()) controller.abort();
  }, graceMs);

  const cleanup = () => {
    cancelled = true;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  void stopRequest()
    .then((res) => {
      if (cancelled || isSettled()) {
        cleanup();
        return;
      }
      if (!res.ok || !res.delivered) {
        cleanup();
        controller.abort();
      }
    })
    .catch(() => {
      if (cancelled || isSettled()) {
        cleanup();
        return;
      }
      cleanup();
      controller.abort();
    });

  return cleanup;
}
