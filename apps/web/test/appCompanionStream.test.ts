// Transport tests for web chat NDJSON streaming, 200 application/json single-round-trip fallback,
// Retry-After preservation, and non-deadlocking Stop (`POST /v1/web/chat/stop`) in createHttpApi.
import { describe, expect, it, vi } from "vitest";
import { createHttpApi } from "../src/api/client";
import { WEB_REQUEST_ID_RE } from "../src/api/chatStream";

const ORIGIN = "https://pilot.manut.test";

type Sent = { url: string; init: RequestInit };

function makeClient(answer: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const sent: Sent[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const reqInit = init ?? {};
    sent.push({ url, init: reqInit });
    return answer(url, reqInit);
  });
  return { api: createHttpApi({ origin: ORIGIN, operatorKey: () => "operator-key", fetch }), sent };
}

function headerLookup(headers: HeadersInit | undefined, name: string): string | undefined {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  if (headers instanceof Headers) return headers.get(target) ?? undefined;
  if (Array.isArray(headers)) {
    const found = headers.find(([k]) => k.toLowerCase() === target);
    return found?.[1];
  }
  const entry = Object.entries(headers).find(([k]) => k.toLowerCase() === target);
  return entry?.[1];
}

function chunkedNdjsonResponse(chunks: Uint8Array[]): Response {
  let idx = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (idx < chunks.length) {
        controller.enqueue(chunks[idx++]!);
      } else {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "application/x-ndjson; charset=utf-8" },
  });
}

describe("createHttpApi chat streaming & Stop transport", () => {
  it("sends Accept + X-Manut-Request-Id with zero extra body keys or query params and decodes chunked UTF-8 Thai NDJSON split mid-codepoint", async () => {
    const encoder = new TextEncoder();
    const lines = [
      JSON.stringify({ type: "start", requestId: "req_abc1234567890123", model: "alpha-model-4", seenAt: "2026-12-30T03:00:00.000Z" }),
      JSON.stringify({ type: "delta", text: "สวัสดี " }),
      JSON.stringify({ type: "delta", text: "ยอดขายวันนี้ 12,450 บาท" }),
      JSON.stringify({
        type: "done",
        outcome: "done",
        committed: true,
        model: "alpha-model-4",
        thread: { id: "cht-1", segment: 1 },
        message: { id: "m1", from: "owner", text: "สรุปยอดวันนี้", at: "2026-12-30T03:00:00.000Z", seenAt: "2026-12-30T03:00:00.000Z" },
        answer: { id: "m2", from: "buddy", text: "สวัสดี ยอดขายวันนี้ 12,450 บาท (บันทึกแล้ว)", at: "2026-12-30T03:00:02.000Z", model: "alpha-model-4" },
        costSatang: 15,
      }),
    ].join("\n") + "\n";
    const fullBytes = encoder.encode(lines);
    // Split at odd byte boundaries so UTF-8 3-byte Thai codepoints and JSON lines straddle chunks.
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < fullBytes.length; i += 7) {
      chunks.push(fullBytes.slice(i, i + 7));
    }

    const { api, sent } = makeClient(() => chunkedNdjsonResponse(chunks));
    const starts: unknown[] = [];
    const deltas: string[] = [];
    const dones: unknown[] = [];

    const outcome = await api.webChatSendStream!(
      { shop: "shop-1", thread: "companion", text: "สรุปยอดวันนี้" },
      {
        requestId: "req_abc1234567890123",
        onStart: (f) => starts.push(f),
        onDelta: (d) => deltas.push(d),
        onDone: (f) => dones.push(f),
      },
    );

    expect(sent).toHaveLength(1);
    const req = sent[0]!;
    expect(req.url).toBe(`${ORIGIN}/v1/web/chat/messages`);
    expect(req.init.method).toBe("POST");
    expect(req.init.credentials).toBe("same-origin");
    expect(headerLookup(req.init.headers, "x-manut-web")).toBe("1");
    expect(headerLookup(req.init.headers, "accept")).toBe("application/x-ndjson, application/json");
    const reqId = headerLookup(req.init.headers, "x-manut-request-id") ?? "";
    expect(WEB_REQUEST_ID_RE.test(reqId)).toBe(true);
    expect(reqId).toBe("req_abc1234567890123");
    // Exact body schema: zero new body keys and zero query params.
    expect(JSON.parse(String(req.init.body))).toEqual({ shop: "shop-1", thread: "companion", text: "สรุปยอดวันนี้" });

    expect(starts).toEqual([
      { type: "start", requestId: "req_abc1234567890123", model: "alpha-model-4", seenAt: "2026-12-30T03:00:00.000Z" },
    ]);
    expect(deltas).toEqual(["สวัสดี ", "ยอดขายวันนี้ 12,450 บาท"]);
    expect(dones).toHaveLength(1);
    expect(outcome.kind).toBe("stream_done");
    if (outcome.kind === "stream_done" && outcome.frame.committed) {
      expect(outcome.frame.outcome).toBe("done");
      expect(outcome.frame.model).toBe("alpha-model-4");
      expect((outcome.frame.answer as { text: string }).text).toBe("สวัสดี ยอดขายวันนี้ 12,450 บาท (บันทึกแล้ว)");
    }
  });

  it("falls back seamlessly in 1 round trip when the server answers 200 application/json (zero retry / zero double-send)", async () => {
    const payload = {
      thread: { id: "cht-1", segment: 1 },
      message: { id: "m1", from: "owner", text: "Hello", at: "2026-12-30T03:00:00.000Z" },
      answer: { id: "m2", from: "buddy", text: "Buffered reply", at: "2026-12-30T03:00:01.000Z", model: "alpha-model-4" },
    };
    const { api, sent } = makeClient(
      () => new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } }),
    );
    const outcome = await api.webChatSendStream!(
      { shop: "shop-1", thread: "companion", text: "Hello" },
      { requestId: "req_jsonfallback1234" },
    );

    expect(sent).toHaveLength(1);
    expect(outcome).toEqual({ kind: "json", status: 200, body: payload });
  });

  it("preserves HTTP error status codes and Retry-After / resetAt across refusals", async () => {
    const statuses = [400, 401, 402, 403, 404, 409, 413, 415, 429, 502, 503] as const;
    for (const status of statuses) {
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (status === 429) headers["retry-after"] = "180";
      const body = status === 429 ? { error: "rate_limited", resetAt: "2026-12-30T03:05:00.000Z" } : { error: `err_${status}` };
      const { api, sent } = makeClient(() => new Response(JSON.stringify(body), { status, headers }));
      const outcome = await api.webChatSendStream!(
        { shop: "shop-1", thread: "companion", text: "Hi" },
        { requestId: `req_status_${status}_000000` },
      );
      expect(sent).toHaveLength(1);
      expect(outcome.kind).toBe("json");
      if (outcome.kind === "json") {
        expect(outcome.status).toBe(status);
        expect(outcome.body).toEqual(body);
        if (status === 429) expect(outcome.retryAfter).toBe(180);
      }
    }
  });

  it("never deadlocks webChatStop behind webTail either while streaming an NDJSON body or before streaming headers arrive", async () => {
    // 1. Pre-header Stop: streaming fetch headers are still pending; webChatStop MUST bypass webTail immediately!
    let releaseHeaders!: (res: Response) => void;
    const { api: preHeaderApi, sent: preSent } = makeClient((url) => {
      if (url.endsWith("/v1/web/chat/stop")) {
        return new Response(JSON.stringify({ ok: true, delivered: false }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Promise<Response>((resolve) => {
        releaseHeaders = resolve;
      });
    });

    const controller = new AbortController();
    const pendingStream = preHeaderApi.webChatSendStream!(
      { shop: "shop-1", thread: "companion", text: "Wait for headers" },
      { requestId: "req_preheader1234567", signal: controller.signal },
    );

    const stopRes = await preHeaderApi.webChatStop!({ shop: "shop-1", requestId: "req_preheader1234567" });
    expect(stopRes).toEqual({ status: 200, body: { ok: true, delivered: false } });
    const stopReq = preSent.find((r) => r.url.endsWith("/v1/web/chat/stop"))!;
    expect(stopReq.init.method).toBe("POST");
    expect(stopReq.init.credentials).toBe("same-origin");
    expect(headerLookup(stopReq.init.headers, "x-manut-web")).toBe("1");
    expect(JSON.parse(String(stopReq.init.body))).toEqual({ shop: "shop-1", requestId: "req_preheader1234567" });

    releaseHeaders(
      new Response(JSON.stringify({ thread: { id: "cht-1" }, message: { id: "m1" }, answer: { id: "m2" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    await pendingStream;

    // 2. Mid-stream Stop AND concurrent approval/read call: webTail is released once headers arrive!
    let streamController!: ReadableStreamDefaultController<Uint8Array>;
    const openStream = new ReadableStream<Uint8Array>({
      start(ctrl) {
        streamController = ctrl;
        ctrl.enqueue(
          new TextEncoder().encode(
            `${JSON.stringify({ type: "start", requestId: "req_midstream1234567", model: "alpha-4", seenAt: "2026-12-30T03:00:00.000Z" })}\n`,
          ),
        );
      },
    });
    const { api: midApi } = makeClient((url) => {
      if (url.endsWith("/v1/web/chat/messages")) {
        return new Response(openStream, { status: 200, headers: { "content-type": "application/x-ndjson" } });
      }
      if (url.endsWith("/v1/web/chat/stop")) {
        return new Response(JSON.stringify({ ok: true, delivered: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ approvals: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    let started = false;
    const streamPromise = midApi.webChatSendStream!(
      { shop: "shop-1", thread: "companion", text: "Long answer" },
      {
        requestId: "req_midstream1234567",
        onStart: () => {
          started = true;
        },
      },
    );

    // Wait briefly for start frame
    await vi.waitFor(() => expect(started).toBe(true));

    // Both concurrent webApprovals (queued on webTail) and webChatStop complete immediately while stream stays open!
    const [approvalsRes, midStopRes] = await Promise.all([
      midApi.webApprovals("shop-1", "open"),
      midApi.webChatStop!({ shop: "shop-1", requestId: "req_midstream1234567" }),
    ]);
    expect(approvalsRes.status).toBe(200);
    expect(midStopRes).toEqual({ status: 200, body: { ok: true, delivered: true } });

    // Close stream with committed stopped done frame
    streamController.enqueue(
      new TextEncoder().encode(
        `${JSON.stringify({
          type: "done",
          outcome: "stopped",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m1", from: "owner", text: "Long answer", at: "2026-12-30T03:00:00.000Z" },
          answer: { id: "m2", from: "buddy", text: "Partial saved.", at: "2026-12-30T03:00:01.000Z", model: "alpha-4" },
          costSatang: 3,
        })}\n`,
      ),
    );
    streamController.close();

    const final = await streamPromise;
    expect(final.kind).toBe("stream_done");
    if (final.kind === "stream_done") {
      expect(final.frame.outcome).toBe("stopped");
      expect(final.frame.committed).toBe(true);
    }
  });
});
