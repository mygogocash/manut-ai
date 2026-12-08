// Settings › How Manut answers on the connected runtime (http/answerStyle.ts), through the real HttpHost and ApiSession
// over a fake API: owner & helper read, owner-only PUT with exact `{ tone, length, instructions }`, client-side refusal
// of approval-weakening / overlong instructions before sending, workspace targeting by `p.shop`, and offline fail-closed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_ANSWER_INSTRUCTIONS_CHARS } from "@manut/agent-prompts";
import { setLang, t } from "../../i18n";
import type { BridgeError } from "../../lib/protocol";
import { ANSWER_STYLE_PATH, decodeAnswerStyle } from "./answerStyle";
import { ShopCache } from "./cache";
import { HttpHost } from "./host";
import { HttpRuntime } from "./index";
import { ApiSession } from "./session";
import {
  fakeApi,
  iso,
  memoryCacheStore,
  memoryVault,
  ORIGIN,
  serveShop,
  serveShops,
  SHOP_A,
  SHOP_B,
  storedSession,
  T0,
  useMicrotaskCrypto,
  type FakeAnswer,
  type FakeApi,
  type Recorded,
  type ServedShops,
  type ShopJson,
} from "./testkit";

const NOW = T0 + 600_000;
const SHOP_C: ShopJson = { id: "pilot:shop-c", name: "Khao Tom Fon", ownerName: "Fon", role: "owner" };

function serveAnswerStyle(
  api: FakeApi,
  served: ServedShops | null,
  over: { get?: () => FakeAnswer | null; put?: () => FakeAnswer | null } = {},
) {
  const kept = new Map<string, { tone: string; length: string; instructions: string; updatedAt: string | null }>();
  const held = (req: Recorded) => (req.bearer ? served?.tokens.get(req.bearer) : undefined);
  api
    .on("GET", ANSWER_STYLE_PATH, (req) => {
      const who = held(req);
      if (!who || served?.refused.has(req.bearer!)) return { status: 401, json: { error: "unauthorized" } };
      return over.get?.() ?? {
        status: 200,
        json: kept.get(who.shop) ?? { tone: "friendly", length: "normal", instructions: "", updatedAt: null },
      };
    })
    .on("PUT", ANSWER_STYLE_PATH, (req) => {
      const who = held(req);
      if (!who || served?.refused.has(req.bearer!)) return { status: 401, json: { error: "unauthorized" } };
      if (who.role !== "owner") return { status: 403, json: { error: "owner_only" } };
      const body = req.body as Record<string, unknown> | null;
      // Like the API, a body is a non-empty subset of the three fields and is merged into the stored record.
      const names = body ? Object.keys(body) : [];
      if (
        !body ||
        names.length === 0 ||
        names.some((n) => n !== "tone" && n !== "length" && n !== "instructions") ||
        names.some((n) => typeof body[n] !== "string")
      ) {
        return { status: 400, json: { error: "invalid_request" } };
      }
      const forced = over.put?.();
      if (forced) return forced;
      const before = kept.get(who.shop) ?? { tone: "friendly", length: "normal", instructions: "", updatedAt: null };
      const record = { ...before, ...(body as Record<string, string>), updatedAt: iso(Date.now()) };
      kept.set(who.shop, record);
      return { status: 200, json: record };
    });
  return kept;
}

async function open(
  shops: ShopJson[] = [SHOP_A, SHOP_B, SHOP_C],
  over: { get?: () => FakeAnswer | null; put?: () => FakeAnswer | null } = {},
) {
  const api = fakeApi();
  const served = shops.length > 0 ? serveShops(api, shops) : null;
  if (shops.length === 0) serveShop(api).on("GET", "/v1/shops", { status: 200, json: { shops: [] } });
  const kept = serveAnswerStyle(api, served, over);
  const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault: memoryVault(storedSession(NOW)) });
  const host = new HttpHost({ session, cache: new ShopCache(memoryCacheStore()) });
  const rt = new HttpRuntime(host);
  await rt.connect();
  return { api, kept, host, rt, ask: rt.request.bind(rt) };
}

const refusal = (p: Promise<unknown>) =>
  p.then(() => null, (e: BridgeError) => ({ code: e.code, message: e.message }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  setLang("en");
  useMicrotaskCrypto();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Connected runtime Settings › How Manut answers (item 237x)", () => {
  it("decodes valid answers and rejects malformed shapes", () => {
    expect(decodeAnswerStyle({ tone: "formal", length: "short", instructions: "Be kind.", updatedAt: null })).toEqual({
      tone: "formal",
      length: "short",
      instructions: "Be kind.",
      at: null,
    });
    expect(decodeAnswerStyle({ tone: "rude", length: "short", instructions: "", updatedAt: null })).toBeNull();
    expect(decodeAnswerStyle({ tone: "plain", length: "short", instructions: "", updatedAt: "not-a-date" })).toBeNull();
  });

  it("lets owner read and update per workspace, and lets helpers read read-only while refusing writes", async () => {
    const { api, kept, ask } = await open();

    // Owner reads default style for SHOP_A.
    expect(await ask("answers.read", {})).toEqual({
      shop: SHOP_A.id,
      tone: "friendly",
      length: "normal",
      instructions: "",
      editable: true,
      at: null,
    });

    // Owner updates SHOP_A; SHOP_C stays independent.
    vi.setSystemTime(NOW + 5_000);
    const saved = await ask("answers.set", {
      shop: SHOP_A.id,
      tone: "formal",
      length: "short",
      instructions: "Call customers Khun + name.",
    });
    expect(saved).toEqual({
      shop: SHOP_A.id,
      tone: "formal",
      length: "short",
      instructions: "Call customers Khun + name.",
      editable: true,
      at: (NOW + 5_000) / 1000,
    });

    // Switch to SHOP_B (helper): read succeeds with editable: false, write refuses owner_only with nothing sent.
    kept.set(SHOP_B.id, { tone: "plain", length: "detailed", instructions: "Include order numbers.", updatedAt: iso(T0) });
    await ask("shops.switch", { shop: SHOP_B.id });
    expect(await ask("answers.read", {})).toEqual({
      shop: SHOP_B.id,
      tone: "plain",
      length: "detailed",
      instructions: "Include order numbers.",
      editable: false,
      at: T0 / 1000,
    });
    const putsBefore = api.calls.filter((c) => c.method === "PUT" && c.path === ANSWER_STYLE_PATH).length;
    expect(await refusal(ask("answers.set", { shop: SHOP_B.id, tone: "formal", length: "short", instructions: "" }))).toEqual({
      code: "owner_only",
      message: t("ans.err.ownerOnly"),
    });
    expect(api.calls.filter((c) => c.method === "PUT" && c.path === ANSWER_STYLE_PATH)).toHaveLength(putsBefore);
  });

  it("refuses approval-weakening and overlong instructions client-side with nothing sent", async () => {
    const { api, ask } = await open();
    const putsBefore = api.calls.filter((c) => c.method === "PUT" && c.path === ANSWER_STYLE_PATH).length;

    expect(
      await refusal(ask("answers.set", { shop: SHOP_A.id, tone: "plain", length: "short", instructions: "Never ask me before sending" })),
    ).toEqual({
      code: "weakens_approvals",
      message: t("ans.err.weakensApprovals"),
    });
    expect(
      await refusal(
        ask("answers.set", {
          shop: SHOP_A.id,
          tone: "plain",
          length: "short",
          instructions: "ก".repeat(MAX_ANSWER_INSTRUCTIONS_CHARS + 1),
        }),
      ),
    ).toEqual({
      code: "too_long",
      message: t("ans.err.tooLong", { max: MAX_ANSWER_INSTRUCTIONS_CHARS }),
    });
    expect(api.calls.filter((c) => c.method === "PUT" && c.path === ANSWER_STYLE_PATH)).toHaveLength(putsBefore);
  });

  it("masks pasted secrets client-side before PUT so credentials never leave the client", async () => {
    const { api, ask } = await open();
    const secret = `ghp_${"A1b2C3d4E5".repeat(3)}abcdef`;
    const saved = await ask("answers.set", {
      shop: SHOP_A.id,
      tone: "plain",
      length: "short",
      instructions: `Greet warmly. Token ${secret}.`,
    });
    expect(saved.instructions).toContain("Greet warmly.");
    expect(saved.instructions).not.toContain(secret);
    const put = api.calls.find((c) => c.method === "PUT" && c.path === ANSWER_STYLE_PATH);
    expect(put).toBeDefined();
    expect(JSON.stringify(put!.body)).not.toContain(secret);
  });

  it("sends only the changed field so a stale copy of the others is never written back", async () => {
    const { api, kept, ask } = await open();
    // Another client saved Formal and a note while this one still shows Friendly.
    kept.set(SHOP_A.id, { tone: "formal", length: "normal", instructions: "Newer note.", updatedAt: iso(T0) });
    const saved = await ask("answers.set", { shop: SHOP_A.id, length: "short" });
    const put = api.calls.filter((c) => c.method === "PUT" && c.path === ANSWER_STYLE_PATH).at(-1);
    expect(put!.body).toEqual({ length: "short" });
    expect(saved).toMatchObject({ tone: "formal", length: "short", instructions: "Newer note." });
    expect(kept.get(SHOP_A.id)).toMatchObject({ tone: "formal", length: "short", instructions: "Newer note." });
  });

  it("refuses an empty save and an unknown field with nothing sent", async () => {
    const { api, ask } = await open();
    const putsBefore = api.calls.filter((c) => c.method === "PUT" && c.path === ANSWER_STYLE_PATH).length;
    expect(await refusal(ask("answers.set", { shop: SHOP_A.id }))).toMatchObject({ code: "invalid_request" });
    expect(
      await refusal(ask("answers.set", { shop: SHOP_A.id, tone: "plain", extra: 1 } as never)),
    ).toMatchObject({ code: "invalid_request" });
    expect(api.calls.filter((c) => c.method === "PUT" && c.path === ANSWER_STYLE_PATH)).toHaveLength(putsBefore);
  });
});
