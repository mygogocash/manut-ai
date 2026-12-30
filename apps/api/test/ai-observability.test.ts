import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generationEvent, type Generation } from "../src/ai-observability";
import type { Env } from "../src/index";
import { callModel, streamModel } from "../src/model-gateway";
import { ProviderError, type ChatRequest, type ChatResult, type StreamPiece } from "../src/model-provider";

// PostHog AI observability on the model gateway, in workerd. The global fetch answers every call with 599, as in
// model-gateway.test.ts, so nothing here reaches PostHog: the events the gateway would send are read off that fetch.

const bindings = env as unknown as Env;
const POSTHOG_HOST = "https://posthog.manut.test";
const POSTHOG_ORIGIN = new URL(POSTHOG_HOST).origin;
const withPostHog = { ...bindings, POSTHOG_PROJECT_TOKEN: "phc_test_token", POSTHOG_HOST };

function isPostHogUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.origin === POSTHOG_ORIGIN && parsed.hostname === "posthog.manut.test";
  } catch {
    return false;
  }
}
const NOW = Date.UTC(2026, 10, 23, 3, 0, 0);

let counter = 0;
const fresh = (label: string) => `model:${label}-${Date.now()}-${counter++}`;

const request: ChatRequest = {
  model: "claude-sonnet-5-5",
  messages: [{ role: "user", content: "a private message from a shop's customer" }],
  maxOutputTokens: 100,
};

let fetchSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ error: "unexpected_outbound_call" }, { status: 599 }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

/// The bodies of the requests sent to the test PostHog host so far, as text, unzipped when the SDK zipped them.
async function postHogBodies(): Promise<string[]> {
  const bodies: string[] = [];
  for (const [input, init] of fetchSpy.mock.calls as [RequestInfo | URL, RequestInit | undefined][]) {
    const url = input instanceof Request ? input.url : String(input);
    if (!isPostHogUrl(url)) continue;
    const raw = new Response(init?.body ?? (input instanceof Request ? input.body : null));
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    const encoding = headers.get("content-encoding");
    bodies.push(encoding === "gzip"
      ? await new Response(raw.body!.pipeThrough(new DecompressionStream("gzip"))).text()
      : await raw.text());
  }
  return bodies;
}

function scripted(usage = { inputTokens: 120, outputTokens: 30 }) {
  return {
    id: "anthropic",
    missing: null,
    async complete(): Promise<ChatResult> {
      return { text: "a private answer", stopReason: "end_turn", usage };
    },
  };
}

const generation: Generation = {
  tenant: "model:shop-1",
  feature: "manut_chat",
  callId: "call-0abc-000-12345678",
  model: "claude-sonnet-5-5",
  provider: "anthropic",
  inputTokens: 120,
  outputTokens: 30,
  latencyMs: 1500,
  stream: true,
  timeToFirstTokenMs: 250,
  maxTokens: 100,
  outcome: "done",
  costMillisatang: 4200,
};

describe("generationEvent", () => {
  it("describes the call in PostHog's $ai_generation properties, against the shop, with no profile", () => {
    const event = generationEvent(generation);
    expect(event.event).toBe("$ai_generation");
    expect(event.distinctId).toBe("model:shop-1");
    expect(event.options).toEqual({ process_person_profile: false });
    expect(event.properties).toMatchObject({
      $ai_trace_id: "call-0abc-000-12345678",
      $ai_span_name: "manut_chat",
      $ai_session_id: null,
      $ai_model: "claude-sonnet-5-5",
      $ai_provider: "anthropic",
      $ai_input_tokens: 120,
      $ai_output_tokens: 30,
      $ai_cache_reporting_exclusive: false,
      $ai_latency: 1.5,
      $ai_stream: true,
      $ai_time_to_first_token: 0.25,
      $ai_max_tokens: 100,
      $ai_is_error: false,
      cost_millisatang: 4200,
    });
  });

  it("never carries the prompt or the answer", () => {
    const properties = generationEvent(generation).properties;
    expect(properties).not.toHaveProperty("$ai_input");
    expect(properties).not.toHaveProperty("$ai_output_choices");
  });

  it("marks a failed call as an error, with its status and without counts the provider never said", () => {
    const properties = generationEvent({
      ...generation, outcome: "error", httpStatus: 503, inputTokens: null, outputTokens: null, costMillisatang: null,
    }).properties;
    expect(properties).toMatchObject({ $ai_is_error: true, $ai_error: "error", $ai_http_status: 503 });
    expect(properties).not.toHaveProperty("$ai_input_tokens");
    expect(properties).not.toHaveProperty("$ai_output_tokens");
    expect(properties).not.toHaveProperty("cost_millisatang");
  });
});

describe("the gateway's reports", () => {
  it("sends nothing to PostHog when it is not configured, and the call still answers", async () => {
    const result = await callModel(bindings, fresh("off"), "manut_chat", "manut", request, { provider: scripted(), now: () => NOW });
    expect(result.ok).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await postHogBodies()).toEqual([]);
  });

  it("reports a whole answer with its settled counts, and no words of it", async () => {
    const tenant = fresh("whole");
    const result = await callModel(withPostHog, tenant, "manut_chat", "manut", request, { provider: scripted(), now: () => NOW });
    expect(result.ok).toBe(true);
    await vi.waitFor(async () => expect((await postHogBodies()).length).toBeGreaterThan(0));
    const body = (await postHogBodies()).join("\n");
    expect(body).toContain("$ai_generation");
    expect(body).toContain(tenant);
    expect(body).toContain('"$ai_input_tokens":120');
    expect(body).toContain('"$ai_output_tokens":30');
    expect(body).not.toContain("private");
  });

  it("reports a provider failure as an error, and the caller still gets the gateway's answer", async () => {
    const provider = {
      id: "anthropic",
      missing: null,
      async complete(): Promise<ChatResult> {
        throw new ProviderError({ status: 503, retryable: true });
      },
    };
    const result = await callModel(withPostHog, fresh("fail"), "manut_chat", "manut", request, { provider, now: () => NOW });
    expect(result).toMatchObject({ ok: false, status: 503, error: "provider_error" });
    await vi.waitFor(async () => expect((await postHogBodies()).join("\n")).toContain('"$ai_is_error":true'));
  });

  it("reports a streamed answer once it is settled, as streamed", async () => {
    const provider = {
      id: "anthropic",
      missing: null,
      async complete(): Promise<ChatResult> {
        throw new Error("not used");
      },
      async stream(): Promise<AsyncIterable<StreamPiece>> {
        return (async function* () {
          yield { type: "usage", inputTokens: 80 } as StreamPiece;
          yield { type: "text", text: "a private streamed answer" } as StreamPiece;
          yield { type: "usage", outputTokens: 12 } as StreamPiece;
          yield { type: "end", stopReason: "end_turn" } as StreamPiece;
        })();
      },
    };
    const opened = await streamModel(withPostHog, fresh("stream"), "manut_chat", "manut", request, { provider, now: () => NOW });
    if (!opened.ok) throw new Error(`stream refused: ${opened.error}`);
    for await (const _ of opened.stream.text) void _;
    expect((await opened.stream.ended).outcome).toBe("done");
    await vi.waitFor(async () => expect((await postHogBodies()).join("\n")).toContain('"$ai_stream":true'));
    const body = (await postHogBodies()).join("\n");
    expect(body).toContain('"$ai_input_tokens":80');
    expect(body).toContain('"$ai_output_tokens":12');
    expect(body).not.toContain("private");
  });

  it("matches only the exact PostHog origin and ignores lookalike hostnames", async () => {
    await fetch("https://posthog.manut.test.evil.example/capture", { method: "POST", body: "lookalike-subdomain" });
    await fetch("https://posthog.manut.test@evil.example/capture", { method: "POST", body: "lookalike-userinfo" });
    await fetch("http://posthog.manut.test/capture", { method: "POST", body: "wrong-scheme" });
    await fetch("https://posthog.manut.test/batch/", { method: "POST", body: "exact-origin-event" });
    expect(await postHogBodies()).toEqual(["exact-origin-event"]);
  });
});
