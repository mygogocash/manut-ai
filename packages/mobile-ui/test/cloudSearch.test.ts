// Cloud full-text search client and parser tests (item 348c): POST body-only enforcement (zero URL query parameters),
// AbortSignal propagation, cookie-renewal retry once on 401 signed_out, field-by-field parsing at the 50-hit and 400-char
// bounds, verbatim masked snippet preservation, and honest refusal classification.
import { describe, expect, it, vi } from "vitest";
import { cloudClient, webTransport, type CloudReply, type CloudRequest } from "../src/cloud/client";
import {
  CLOUD_SEARCH_MAX_HITS,
  CLOUD_SEARCH_MAX_SNIPPET,
  cloudSearchOf,
  readCloudSearch,
  readCloudSearchAnswer,
} from "../src/cloud/search";

const AT = "2026-12-07T08:00:00.000Z";

function hit(id: string, kind: "approval" | "thread" | "message" | "routine" | "fact" = "message", snippet = "masked •••• snippet") {
  const opens =
    kind === "approval"
      ? { kind: "approval", taskId: "task-1", requestId: id }
      : kind === "thread"
        ? { kind: "thread", threadId: id }
        : kind === "message"
          ? { kind: "thread", threadId: "cht-1", messageId: id }
          : kind === "routine"
            ? { kind: "routine", routineId: id }
            : { kind: "fact", factId: id };
  return { kind, id, opens, at: AT, snippet };
}

describe("CloudClient.search", () => {
  it("sends words strictly in the POST JSON body with no URL query parameters and cache no-store", async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const transport = webTransport({
      origin: "https://api.manut.example",
      fetch: async (input, init) => {
        calls.push({ url: String(input), init });
        return new Response(JSON.stringify({ hits: [hit("m1")], partial: false }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });
    const client = cloudClient(transport);
    const controller = new AbortController();
    const res = await client.search(
      { workspace: "shop_1", q: "secret invoice", scope: "chat", limit: 15 },
      { signal: controller.signal },
    );
    expect(res.ok).toBe(true);
    expect(calls).toHaveLength(1);
    // Security invariant: words never appear in the URL or any query string.
    expect(calls[0]!.url).toBe("https://api.manut.example/v1/web/search");
    expect(calls[0]!.url).not.toContain("?");
    expect(calls[0]!.url).not.toContain("secret");
    expect(calls[0]!.init?.method).toBe("POST");
    expect(calls[0]!.init?.cache).toBe("no-store");
    expect(calls[0]!.init?.signal).toBe(controller.signal);
    expect(calls[0]!.init?.credentials).toBe("same-origin");
    const headers = calls[0]!.init?.headers as Record<string, string> | undefined;
    expect(headers?.["x-manut-web"]).toBe("1");
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
      shop: "shop_1",
      q: "secret invoice",
      scope: "chat",
      limit: 15,
    });
  });

  it("retries once through the cookie gate when a search answers 401 signed_out, and skips sending if already aborted", async () => {
    const sent: CloudRequest[] = [];
    let attempt = 0;
    const client = cloudClient({
      send: async (req): Promise<CloudReply> => {
        sent.push(req);
        attempt += 1;
        if (attempt === 1) return { status: 401, body: { error: "signed_out" } };
        return { status: 200, body: { hits: [hit("a1", "approval")], partial: false } };
      },
      forget: async () => true,
    });
    const first = await client.search({ workspace: "shop_1", q: "invoice" });
    expect(sent).toHaveLength(2);
    expect(sent.every((r) => r.method === "POST" && r.path === "/v1/web/search" && r.query === undefined)).toBe(true);
    expect(readCloudSearch(first)).toMatchObject({ state: "ok", answer: { partial: false } });

    const aborted = new AbortController();
    aborted.abort();
    const before = sent.length;
    const cancelled = await client.search({ workspace: "shop_1", q: "never sent" }, { signal: aborted.signal });
    expect(sent).toHaveLength(before);
    expect(readCloudSearch(cancelled)).toEqual({ state: "offline" });
  });
});

describe("cloudSearchOf", () => {
  it("reads every valid hit kind field by field and preserves masked snippets verbatim", () => {
    const body = {
      hits: [
        hit("req-1", "approval", "Send reply with key ••••"),
        hit("cht-1", "thread", "Monthly invoice check"),
        hit("msg-1", "message", "…paid •••• yesterday…"),
        hit("rt-1", "routine", "Morning summary"),
        hit("f-1", "fact", "Closed Mondays"),
      ],
      partial: true,
    };
    const parsed = cloudSearchOf(body);
    expect(parsed).not.toBeNull();
    expect(parsed!.partial).toBe(true);
    expect(parsed!.hits.map((h) => h.kind)).toEqual(["approval", "thread", "message", "routine", "fact"]);
    expect(parsed!.hits[0]!.snippet).toBe("Send reply with key ••••");
    expect(parsed!.hits[2]!.snippet).toBe("…paid •••• yesterday…");
  });

  it("enforces the 50-hit and 400-character snippet bounds (limit and limit plus one) and drops malformed entries", () => {
    const atLimit = Array.from({ length: CLOUD_SEARCH_MAX_HITS }, (_, i) => hit(`m${i}`, "message", "a".repeat(CLOUD_SEARCH_MAX_SNIPPET)));
    expect(cloudSearchOf({ hits: atLimit, partial: false })?.hits).toHaveLength(CLOUD_SEARCH_MAX_HITS);

    const overLimit = [...atLimit, hit("m-over", "message", "extra")];
    const capped = cloudSearchOf({ hits: overLimit, partial: false });
    expect(capped?.hits).toHaveLength(CLOUD_SEARCH_MAX_HITS);
    expect(capped?.hits.some((h) => h.id === "m-over")).toBe(false);

    const mixed = {
      hits: [
        hit("ok", "routine", "x".repeat(CLOUD_SEARCH_MAX_SNIPPET)),
        hit("too-long", "routine", "x".repeat(CLOUD_SEARCH_MAX_SNIPPET + 1)),
        { kind: "unknown", id: "bad-kind", opens: { kind: "routine", routineId: "r" }, at: AT, snippet: "hi" },
        { kind: "approval", id: "mismatch", opens: { kind: "fact", factId: "f" }, at: AT, snippet: "hi" },
        { kind: "fact", id: "bad-date", opens: { kind: "fact", factId: "f" }, at: "not-a-date", snippet: "hi" },
      ],
      partial: false,
    };
    const cleaned = cloudSearchOf(mixed);
    expect(cleaned?.hits.map((h) => h.id)).toEqual(["ok"]);
    expect(cloudSearchOf({ hits: "not-array", partial: false })).toBeNull();
    expect(cloudSearchOf({ hits: [], partial: "yes" })).toBeNull();
  });
});

describe("readCloudSearch refusal classification", () => {
  it("separates offline, 403 owner_only, 401/403 session ended, 429 rate_limited, 400 query_too_long and 503 failed", () => {
    expect(readCloudSearch({ ok: false, refusal: { kind: "offline" } })).toEqual({ state: "offline" });
    expect(readCloudSearch({ ok: false, refusal: { kind: "failed" } })).toEqual({ state: "failed" });
    expect(readCloudSearchAnswer({ status: 403, body: { error: "owner_only" } })).toEqual({ state: "owner_only" });
    expect(readCloudSearchAnswer({ status: 403, body: { error: "not_a_member" } })).toEqual({ state: "ended" });
    expect(readCloudSearchAnswer({ status: 401, body: { error: "signed_out" } })).toEqual({ state: "ended" });
    expect(readCloudSearchAnswer({ status: 429, body: { error: "rate_limited" } })).toEqual({ state: "rate_limited" });
    expect(readCloudSearchAnswer({ status: 400, body: { error: "query_too_long", maxChars: 100 } })).toEqual({ state: "too_long" });
    expect(readCloudSearchAnswer({ status: 503, body: { error: "search_unavailable" } })).toEqual({ state: "failed" });
    expect(readCloudSearchAnswer({ status: 200, body: { broken: true } })).toEqual({ state: "failed" });
  });

  it("never logs search words on any call path", async () => {
    const spies = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    const client = cloudClient({
      send: async () => ({ status: 200, body: { hits: [], partial: false } }),
      forget: async () => true,
    });
    await client.search({ workspace: "shop_1", q: "confidential payroll" });
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
