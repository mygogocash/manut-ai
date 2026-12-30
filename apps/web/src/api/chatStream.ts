// Zero-dependency NDJSON chat stream helper for `apps/web/src/api/client.ts`.
// Kept inside `apps/web/src/api` so standalone link pages (/approve/, /delete/, /join/)
// that import the API client never pull in `@manut/mobile-ui`.

export const WEB_REQUEST_ID_HEADER = "x-manut-request-id";
export const WEB_STREAM_ACCEPT_HEADER = "application/x-ndjson, application/json";
export const WEB_REQUEST_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;

export type WebChatStreamOutcome = "done" | "stopped" | "stream_timeout" | "cut" | "error";

const OUTCOMES: ReadonlySet<string> = new Set<WebChatStreamOutcome>(["done", "stopped", "stream_timeout", "cut", "error"]);

export type WebChatStreamFrame =
  | { readonly type: "start"; readonly requestId: string; readonly model: string; readonly seenAt: string }
  | { readonly type: "delta"; readonly text: string }
  | {
      readonly type: "done";
      readonly outcome: WebChatStreamOutcome;
      readonly committed: true;
      readonly model: string;
      readonly thread: unknown;
      readonly message: unknown;
      readonly answer: unknown;
      readonly costSatang: number | null;
    }
  | {
      readonly type: "done";
      readonly outcome: WebChatStreamOutcome;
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

export type WebChatStreamCallbacks = {
  readonly requestId: string;
  readonly signal?: AbortSignal;
  readonly onStart?: (frame: Extract<WebChatStreamFrame, { type: "start" }>) => void;
  readonly onDelta?: (text: string) => void;
  readonly onDone?: (frame: Extract<WebChatStreamFrame, { type: "done" }>) => void;
  readonly onErrorFrame?: (frame: Extract<WebChatStreamFrame, { type: "error" }>) => void;
};

export type WebChatSendStreamOutcome =
  | { readonly kind: "json"; readonly status: number; readonly body: unknown; readonly retryAfter?: number }
  | { readonly kind: "stream_done"; readonly frame: Extract<WebChatStreamFrame, { type: "done" }> }
  | { readonly kind: "stream_error"; readonly frame: Extract<WebChatStreamFrame, { type: "error" }> }
  | { readonly kind: "stream_aborted" }
  | { readonly kind: "stream_dropped" };

const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export function createWebRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    let out = "req_";
    for (let i = 0; i < bytes.length; i += 1) out += BASE64URL[bytes[i]! & 63]!;
    return out;
  }
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `req_${crypto.randomUUID().replaceAll("-", "")}`;
  }
  return `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`.slice(0, 32);
}

const HTTP_DATE_RE =
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),\s+\d{2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{4}\s+\d{2}:\d{2}:\d{2}\s+GMT$/;

export function retryAfterHeaderSeconds(value: string | null, nowMs: number = Date.now()): number | undefined {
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

export function isWebNdjsonResponse(response: Response): boolean {
  const headers: Headers | undefined = response.headers;
  return response.status === 200 && (headers?.get?.("content-type") ?? "").toLowerCase().startsWith("application/x-ndjson");
}

function isObj(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function parseWebChatStreamFrame(line: string): WebChatStreamFrame | null {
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
    case "start":
      if (typeof parsed.requestId !== "string" || typeof parsed.model !== "string" || typeof parsed.seenAt !== "string") return null;
      return { type: "start", requestId: parsed.requestId, model: parsed.model, seenAt: parsed.seenAt };
    case "delta":
      return typeof parsed.text === "string" ? { type: "delta", text: parsed.text } : null;
    case "done": {
      if (typeof parsed.outcome !== "string" || !OUTCOMES.has(parsed.outcome) || typeof parsed.committed !== "boolean") return null;
      const outcome = parsed.outcome as WebChatStreamOutcome;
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
    case "error":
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
    default:
      return null;
  }
}

export async function consumeWebNdjsonResponse(
  response: Response,
  callbacks: Pick<WebChatStreamCallbacks, "signal" | "onStart" | "onDelta" | "onDone" | "onErrorFrame">,
): Promise<Exclude<WebChatSendStreamOutcome, { kind: "json" }>> {
  const body = response.body;
  if (!body || typeof body.getReader !== "function") {
    try {
      const text = await response.text();
      if (callbacks.signal?.aborted) return { kind: "stream_aborted" };
      let terminal: Exclude<WebChatSendStreamOutcome, { kind: "json" }> | null = null;
      for (const line of text.split(/\r?\n/)) {
        const frame = parseWebChatStreamFrame(line);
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
  let terminal: Exclude<WebChatSendStreamOutcome, { kind: "json" }> | null = null;
  let readerDone = false;

  const onAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  if (callbacks.signal) {
    if (callbacks.signal.aborted) onAbort();
    else callbacks.signal.addEventListener("abort", onAbort, { once: true });
  }

  const processLine = (line: string) => {
    if (terminal) return;
    const frame = parseWebChatStreamFrame(line);
    if (!frame) return;
    if (frame.type === "start") callbacks.onStart?.(frame);
    else if (frame.type === "delta") callbacks.onDelta?.(frame.text);
    else if (frame.type === "done") {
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
    if (!readerDone) void reader.cancel().catch(() => undefined);
    try {
      reader.releaseLock();
    } catch {
      // Already released.
    }
  }
}
