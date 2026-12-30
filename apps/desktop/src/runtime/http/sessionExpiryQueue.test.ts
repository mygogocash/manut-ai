// Two waiting messages both go out in strict FIFO order when the SAME person + SAME workspace signs back in
// after an unexpected session expiry (ended: "expired" / 401), without duplicating already-confirmed messages.
// Security invariants (hard): deliberate Sign Out, signing in as a DIFFERENT person (even owning the same workspace),
// or signing in to a DIFFERENT workspace MUST drop all waiting messages immediately and never leak them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetDraftShop } from "../../app/draftScope";
import { resetDurableThreads } from "../../app/durableThreads";
import { setLang } from "../../i18n";
import { createStore } from "../../state/store";
import { CHAT_MESSAGES_PATH } from "./chat";
import { HttpHost, HttpRuntime } from "./index";
import { ApiSession } from "./session";
import {
  fakeApi,
  memoryVault,
  ORIGIN,
  serveShops,
  SHOP_A,
  SHOP_B,
  shopToken,
  storedSession,
  T0,
  tokens,
  useMicrotaskCrypto,
  type FakeApi,
} from "./testkit";

const NOW = T0 + 600_000;
const OWNER_A = shopToken(SHOP_A.id, "owner");
const SHOP_C = { id: "pilot:shop-c", name: "Baan Suk", ownerName: "Fon", role: "owner" as const };
const OWNER_C = shopToken(SHOP_C.id, "owner");

const tick = async (n = 8) => {
  for (let i = 0; i < n; i += 1) {
    await vi.advanceTimersByTimeAsync(5);
  }
};

const posts = (api: FakeApi) =>
  api.to("POST", CHAT_MESSAGES_PATH).map((c) => [c.bearer, c.body] as const);

async function setupConnectedStore() {
  const api = fakeApi();
  const shops = serveShops(api, [SHOP_A, SHOP_B, SHOP_C], {}, () => NOW);
  const vault = memoryVault(storedSession(NOW, { tenant: "apple:owner-1" }));
  const session = new ApiSession({
    origin: ORIGIN,
    fetch: api.fetch,
    vault,
    now: () => NOW,
  });
  const host = new HttpHost({ session, now: () => NOW });
  const rt = new HttpRuntime(host);
  let clock = NOW;
  const store = createStore(rt, {
    now: () => (clock += 10),
    firstRoster: "all",
    watchSeen: { get: () => null, set: () => {} },
  });
  await store.actions.init();
  await tick(12);
  return { api, shops, session, host, rt, store };
}

/** Forces an unexpected session expiry (ended: "expired") via 401 on refresh, mirroring real API session expiry. */
async function expireSessionUnexpectedly(api: FakeApi, session: ApiSession) {
  api.on("GET", "/v1/shops", { status: 401, json: { error: "unauthorized" } });
  api.on("POST", "/v1/auth/refresh", { status: 401, json: { error: "invalid_grant" } });
  const res = await session.read("/v1/shops");
  expect(res).toEqual({ kind: "signed_out" });
  expect(session.state).toEqual({ kind: "signed_out", ended: "expired" });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  setLang("en");
  useMicrotaskCrypto();
  resetDraftShop();
});

afterEach(() => {
  resetDurableThreads();
  resetDraftShop();
  vi.useRealTimers();
});

describe("unexpected session expiry with two waiting messages", () => {
  it("delivers BOTH waiting messages in strict FIFO order when the SAME person + SAME workspace signs back in, without duplicating confirmed messages", async () => {
    const { api, session, store } = await setupConnectedStore();
    expect(store.getState().shops.current).toBe(SHOP_A.id);

    // Confirm message #0 before expiry: must NEVER be duplicated on re-sign-in.
    await store.actions.send("Confirmed before expiry");
    await tick(10);
    expect(posts(api)).toEqual([[OWNER_A, { text: "Confirmed before expiry" }]]);

    // Session expires unexpectedly (401 -> ended: "expired").
    await expireSessionUnexpectedly(api, session);
    await tick(10);
    expect(store.getState().conn).toBe("closed");

    // Two messages wait while expired on the same chat.
    await store.actions.send("First waiting message");
    await store.actions.send("Second waiting message");
    await tick(6);
    expect(posts(api)).toHaveLength(1);
    expect(store.getState().chats.buddy.queue).toHaveLength(2);

    // SAME person (apple:owner-1) signs back in to the SAME workspace (SHOP_A).
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-1") });
    await session.signIn("identity-token", "nonce");
    await tick(24);

    expect(store.getState().conn).toBe("open");
    expect(store.getState().shops.current).toBe(SHOP_A.id);
    expect(posts(api).map(([, b]) => (b as { text: string }).text)).toEqual([
      "Confirmed before expiry",
      "First waiting message",
      "Second waiting message",
    ]);
    // Both waiting messages landed in the same conversation in strict FIFO order and queue is now empty.
    const secondBody = posts(api)[2][1] as { thread?: string; text: string };
    expect(secondBody.thread).toBeTruthy();
    expect(store.getState().chats.buddy.queue ?? []).toEqual([]);
  });

  it("delivers BOTH waiting messages in strict FIFO order on an open thread after same-person re-sign-in", async () => {
    const { api, session, store } = await setupConnectedStore();

    // Start a real thread with one confirmed message first.
    const made = await store.actions.newThreadWith("buddy", "Thread opener");
    expect(made).not.toBeNull();
    await tick(12);
    const threadId = made!.thread;
    expect(posts(api)).toHaveLength(1);

    // Unexpected expiry while viewing that thread.
    await expireSessionUnexpectedly(api, session);
    await tick(10);

    // Two messages wait on that thread.
    await store.actions.threadSend("buddy", threadId, "Thread waiting 1");
    await store.actions.threadSend("buddy", threadId, "Thread waiting 2");
    await tick(6);
    expect(posts(api)).toHaveLength(1);

    // Same person signs back in.
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-1") });
    await session.signIn("identity-token", "nonce");
    await tick(24);

    expect(posts(api).map(([, b]) => (b as { text: string }).text)).toEqual([
      "Thread opener",
      "Thread waiting 1",
      "Thread waiting 2",
    ]);
  });

  it("re-holds and delivers BOTH messages when two sends hit 401 expiry right as they go out", async () => {
    const { api, shops, session, store } = await setupConnectedStore();

    // Next chat POST hits 401 and refresh fails -> unexpected session expiry mid-send.
    shops.chatRefusal = { status: 401, json: { error: "unauthorized" } };
    api
      .on("POST", "/v1/shops/session", { status: 401, json: { error: "unauthorized" } })
      .on("POST", "/v1/auth/refresh", { status: 401, json: { error: "invalid_grant" } });

    const p1 = store.actions.send("In-flight 1");
    const p2 = store.actions.send("In-flight 2");
    await Promise.all([p1, p2]);
    await tick(10);

    expect(session.state).toEqual({ kind: "signed_out", ended: "expired" });
    expect(store.getState().chats.buddy.queue).toHaveLength(2);

    // Restore chat & shop session routes and sign back in as the SAME person + SAME workspace.
    shops.chatRefusal = null;
    serveShops(api, [SHOP_A, SHOP_B, SHOP_C], {}, () => NOW);
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-1") });
    await session.signIn("identity-token", "nonce");
    await tick(24);

    // Filter out the initial 401 attempt before re-sign-in by checking the two deliveries after re-sign-in.
    const allTexts = posts(api).map(([, b]) => (b as { text: string }).text);
    expect(allTexts.slice(-2)).toEqual(["In-flight 1", "In-flight 2"]);
    expect(store.getState().chats.buddy.queue ?? []).toEqual([]);
  });

  it("SECURITY: deliberate Sign Out drops all waiting messages even when the same person signs back in", async () => {
    const { api, session, store } = await setupConnectedStore();

    // First expire and queue 2 waiting messages, then perform a deliberate Sign Out.
    await expireSessionUnexpectedly(api, session);
    await tick(10);
    await store.actions.send("Private 1");
    await store.actions.send("Private 2");
    await tick(6);
    expect(store.getState().chats.buddy.queue).toHaveLength(2);

    // Deliberate Sign Out must drop all waiting messages immediately.
    api.on("DELETE", "/v1/auth/session", { status: 200, json: { revoked: true } });
    await session.signOut();
    await tick(10);
    expect(store.getState().chats.buddy.queue ?? []).toEqual([]);

    // Same person signs back in: ZERO waiting messages go out!
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-1") });
    await session.signIn("identity-token", "nonce");
    await tick(24);
    expect(posts(api)).toEqual([]);
  });

  it("SECURITY: signing in as a DIFFERENT person (even owning the SAME workspace) drops all waiting messages", async () => {
    const { api, session, store } = await setupConnectedStore();

    await expireSessionUnexpectedly(api, session);
    await tick(10);
    await store.actions.send("Person A secret 1");
    await store.actions.send("Person A secret 2");
    await tick(6);
    expect(store.getState().chats.buddy.queue).toHaveLength(2);

    // DIFFERENT account signs in owning the exact same workspace SHOP_A!
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-2") });
    await session.signIn("identity-token", "nonce");
    await tick(24);

    expect(posts(api)).toEqual([]);
    expect(store.getState().chats.buddy?.queue ?? []).toEqual([]);
  });

  it("SECURITY: signing in to a DIFFERENT workspace drops all waiting messages", async () => {
    const { api, session, store } = await setupConnectedStore();

    await expireSessionUnexpectedly(api, session);
    await tick(10);
    await store.actions.send("Shop A secret 1");
    await store.actions.send("Shop A secret 2");
    await tick(6);
    expect(store.getState().chats.buddy.queue).toHaveLength(2);

    // SAME person signs back in, but now only SHOP_C is returned/viewed!
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_C] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-1") });
    await session.signIn("identity-token", "nonce");
    await tick(24);

    expect(store.getState().shops.current).toBe(SHOP_C.id);
    expect(posts(api)).toEqual([]);
    expect(store.getState().chats.buddy?.queue ?? []).toEqual([]);
    expect(posts(api).filter(([bearer]) => bearer === OWNER_C)).toEqual([]);
  });
});
