// Two waiting messages both go out in strict FIFO order when the SAME person + SAME workspace signs back in
// after an unexpected session expiry (ended: "expired" / 401), without duplicating already-confirmed messages.
// Security invariants (hard): deliberate Sign Out, signing in as a DIFFERENT person (even owning the same workspace),
// or signing in to a DIFFERENT workspace MUST drop all waiting messages immediately and never leak them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetDraftShop } from "../../app/draftScope";
import { clearDrafts, draftRev, getDraft, moveDraft, setDraft, setUnsentWords, unsentWordsOf } from "../../app/drafts";
import { resetDurableThreads } from "../../app/durableThreads";
import { setLang, t } from "../../i18n";
import { withBuddyReach } from "../../jobs/buddyReachBridge";
import type { BridgeEvent } from "../../lib/protocol";
import { createStore, type BridgeLike } from "../../state/store";
import type { OutFile } from "../../state/types";
import { canRemove, type ThreadRow } from "../../threads/types";
import { OpError } from "../opError";
import { CHAT_MESSAGES_PATH } from "./chat";
import { CHAT_JOBS_PATH } from "./chatAsk";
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
  const rt = withBuddyReach(new HttpRuntime(host), () => null);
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
  clearDrafts();
  resetDraftShop();
});

afterEach(() => {
  resetDurableThreads();
  clearDrafts();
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

  it("preserves strict [msg1, msg2] FIFO order when a 2nd 401 hits during replay of waiting messages", async () => {
    const { api, shops, session, store } = await setupConnectedStore();

    // Expiry #1
    await expireSessionUnexpectedly(api, session);
    await tick(10);

    // Queue 2 waiting messages in order [msg1, msg2].
    await store.actions.send("Replay first");
    await store.actions.send("Replay second");
    await tick(6);
    expect(store.getState().chats.buddy.queue).toHaveLength(2);

    // Re-sign-in #1, but the FIRST replay POST hits a 2nd 401 expiry!
    let failReplayPost = true;
    let armedExpiry = false;
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-1") });
    Object.defineProperty(shops, "chatRefusal", {
      configurable: true,
      get() {
        if (!failReplayPost) return null;
        if (!armedExpiry) {
          armedExpiry = true;
          api
            .on("POST", "/v1/shops/session", { status: 401, json: { error: "unauthorized" } })
            .on("POST", "/v1/auth/refresh", { status: 401, json: { error: "invalid_grant" } });
        }
        return { status: 401, json: { error: "unauthorized" } };
      },
    });

    await session.signIn("identity-token", "nonce");
    await tick(20);
    expect(session.state).toEqual({ kind: "signed_out", ended: "expired" });
    expect(store.getState().chats.buddy.queue).toHaveLength(2);

    // Re-sign-in #2: restore routes and sign back in as the SAME person.
    failReplayPost = false;
    Object.defineProperty(shops, "chatRefusal", { configurable: true, writable: true, value: null });
    serveShops(api, [SHOP_A, SHOP_B, SHOP_C], {}, () => NOW);
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(3, "apple:owner-1") });
    await session.signIn("identity-token", "nonce");
    await tick(24);

    // Last 2 confirmed deliveries MUST be strictly ["Replay first", "Replay second"], never reversed!
    const allTexts = posts(api).map(([, b]) => (b as { text: string }).text);
    expect(allTexts.slice(-2)).toEqual(["Replay first", "Replay second"]);
    expect(store.getState().chats.buddy.queue ?? []).toEqual([]);
  });

  it("SECURITY (FAIL CLOSED): expiry with null account/shop drops waiting messages and never leaks to another account", async () => {
    const api = fakeApi();
    serveShops(api, [SHOP_A], {}, () => NOW);
    // Start with an initially expired / unverified session (shops.list fails 401 before current shop/account is ever loaded).
    api.on("GET", "/v1/shops", { status: 401, json: { error: "unauthorized" } });
    api.on("POST", "/v1/auth/refresh", { status: 401, json: { error: "invalid_grant" } });
    const vault = memoryVault(storedSession(NOW, { tenant: "apple:owner-1" }));
    const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault, now: () => NOW });
    const host = new HttpHost({ session, now: () => NOW });
    const rt = withBuddyReach(new HttpRuntime(host), () => null);
    let clock = NOW;
    const store = createStore(rt, {
      now: () => (clock += 10),
      firstRoster: "all",
      watchSeen: { get: () => null, set: () => {} },
    });
    // Note: HttpRuntime.connect() waits until the host opens (after sign-in), so advance ticks without awaiting init() yet.
    const initP = store.actions.init();
    await tick(12);

    expect(store.getState().shops.current).toBeNull();
    // Seed a chat row and attempt to send while account/shop are unverified.
    store.dispatch({
      type: "chat.opened",
      bot: "buddy",
      res: { session_id: "s-buddy", messages: [], running: false, model: "", provider: "", reasoning: "" },
      now: NOW,
    });
    await store.actions.send("Should never leak to Person B");
    await tick(6);
    expect(store.getState().chats.buddy.queue ?? []).toEqual([]);

    // Now Person B signs in to SHOP_A: init settles and ZERO messages leak!
    serveShops(api, [SHOP_A], {}, () => NOW);
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-2") });
    await session.signIn("identity-token", "nonce");
    await tick(24);
    await initP;
    expect(posts(api)).toEqual([]);

    // Sub-case B: pre-existing held message on an account-scoped bridge whose account/shop are null when `expired`
    // fires MUST be dropped fail-closed immediately and never delivered when a different account signs in.
    let activeAccount: string | null = null;
    let activeShops: { shops: { id: string; name: string; owner: string; role: "owner" }[]; current: string | null; left: [] } = {
      shops: [],
      current: null,
      left: [],
    };
    const sentTexts: string[] = [];
    const anyHandlers = new Set<(ev: unknown) => void>();
    const statusHandlers = new Set<(s: "open" | "closed") => void>();
    const fakeBridge: BridgeLike = {
      account: () => activeAccount,
      connect: async () => {
        for (const fn of statusHandlers) fn("open");
      },
      onAny: (fn) => {
        anyHandlers.add(fn as (ev: unknown) => void);
        return () => void anyHandlers.delete(fn as (ev: unknown) => void);
      },
      onStatus: (fn) => {
        statusHandlers.add(fn);
        return () => void statusHandlers.delete(fn);
      },
      request: (async (op: string, params?: Record<string, unknown>) => {
        if (op === "shops.list") return activeShops;
        if (op === "bots.list") {
          return {
            bots: [
              { name: "buddy", display_name: "Manut", description: "", is_default: true, model: "", provider: "", status: "online", running: false },
            ],
          };
        }
        if (op === "chat.open") return { session_id: "s-buddy", messages: [], running: false, model: "", provider: "", reasoning: "" };
        if (op === "chat.send") {
          sentTexts.push(String(params?.text ?? ""));
          return { input_id: "in-1" };
        }
        if (op === "thread.list") return { threads: [] };
        return {};
      }) as BridgeLike["request"],
    };
    const storeB = createStore(fakeBridge, {
      now: () => (clock += 10),
      firstRoster: "all",
      watchSeen: { get: () => null, set: () => {} },
    });
    await storeB.actions.init();
    await tick(6);
    // Start a turn so the message is held in the queue while account/shop are null.
    for (const fn of anyHandlers) fn({ event: "turn.start", bot: "buddy" });
    await storeB.actions.send("Pre-existing held message with null identity");
    expect(storeB.getState().chats.buddy.queue).toHaveLength(1);

    // Unexpected expiry fires with null account/shop -> MUST fail closed and clear drafts/queue immediately!
    for (const fn of anyHandlers) fn({ event: "shops.update", signedOut: "expired" });
    await tick(6);
    expect(storeB.getState().chats.buddy.queue ?? []).toEqual([]);

    // Account B signs in and turn ends -> ZERO leaked sends!
    activeAccount = "apple:owner-2";
    activeShops = { shops: [{ id: SHOP_A.id, name: SHOP_A.name, owner: SHOP_A.ownerName, role: "owner" }], current: SHOP_A.id, left: [] };
    for (const fn of anyHandlers) fn({ event: "turn.end", bot: "buddy", outcome: "done" });
    for (const fn of anyHandlers) fn({ event: "shops.update" });
    await tick(12);
    expect(sentTexts).toEqual([]);
  });

  it("delivers BOTH waiting messages on an unlinked prepared chat-new-... thread (0 confirmed messages before expiry)", async () => {
    const { api, session, store } = await setupConnectedStore();

    // Create an empty prepared thread (0 confirmed messages -> no durable server thread id yet).
    const preparedId = await store.actions.newThread("buddy");
    expect(preparedId).toMatch(/^chat-new-/);
    await tick(8);

    // Unexpected expiry before any message was confirmed.
    await expireSessionUnexpectedly(api, session);
    await tick(10);

    // Two messages wait on that prepared thread.
    await store.actions.threadSend("buddy", preparedId!, "Prepared waiting 1");
    await store.actions.threadSend("buddy", preparedId!, "Prepared waiting 2");
    await tick(6);
    expect(posts(api)).toHaveLength(0);

    // Same person signs back in to same workspace.
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-1") });
    await session.signIn("identity-token", "nonce");
    await tick(28);

    expect(posts(api).map(([, b]) => (b as { text: string }).text)).toEqual([
      "Prepared waiting 1",
      "Prepared waiting 2",
    ]);
    // Second message landed in the same server thread created by the first message.
    const secondBody = posts(api)[1][1] as { thread?: string; text: string };
    expect(secondBody.thread).toBeTruthy();
  });

  it("drops waiting messages fail-closed when a durable server thread was deleted while expired", async () => {
    const { api, shops, session, store } = await setupConnectedStore();

    // Create a durable thread with 1 confirmed message.
    const made = await store.actions.newThreadWith("buddy", "Before deletion");
    expect(made).not.toBeNull();
    await tick(12);
    const threadId = made!.thread;
    expect(posts(api)).toHaveLength(1);

    // Unexpected expiry.
    await expireSessionUnexpectedly(api, session);
    await tick(10);

    // Queue 2 messages on that thread.
    await store.actions.threadSend("buddy", threadId, "Ghost message 1");
    await store.actions.threadSend("buddy", threadId, "Ghost message 2");
    await tick(6);

    // Delete the thread on the server while expired!
    shops.chat[SHOP_A.id] = [];

    // Same person signs back in: deleted thread's waiting messages MUST be dropped fail-closed (not sent, not stranded).
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-1") });
    await session.signIn("identity-token", "nonce");
    await tick(24);

    expect(posts(api).map(([, b]) => (b as { text: string }).text)).toEqual(["Before deletion"]);
    const remainingQueued = Object.values(store.getState().chats).flatMap((c) => c.queue ?? []);
    expect(remainingQueued).toEqual([]);
  });

  it("never re-holds a threadSend marked noRehold: true when 401 expiry hits mid-send", async () => {
    const { api, shops, session, store } = await setupConnectedStore();
    const scratch = await store.actions.newThread("buddy", true);
    expect(scratch).toBeTruthy();
    await tick(8);

    shops.chatRefusal = { status: 401, json: { error: "unauthorized" } };
    api
      .on("POST", "/v1/shops/session", { status: 401, json: { error: "unauthorized" } })
      .on("POST", "/v1/auth/refresh", { status: 401, json: { error: "invalid_grant" } });

    const refused = await store.actions.threadSend("buddy", scratch!, "Synthetic summarize prompt", undefined, false, { noRehold: true });
    await tick(8);

    expect(refused).not.toBeNull();
    expect(session.state).toEqual({ kind: "signed_out", ended: "expired" });
    const scratchKey = `fold:buddy:${scratch}`;
    expect(store.getState().chats[scratchKey]?.queue ?? []).toEqual([]);

    // Signing back in MUST NOT auto-send the failed summarize prompt.
    shops.chatRefusal = null;
    serveShops(api, [SHOP_A, SHOP_B, SHOP_C], {}, () => NOW);
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-1") });
    await session.signIn("identity-token", "nonce");
    await tick(20);
    // Only the initial 401 attempt happened; zero replay posts after re-sign-in.
    expect(posts(api)).toHaveLength(1);
  });

  it("C1: never sends a duplicate billed POST when session expires mid-POST and the server answers 200 (direct send)", async () => {
    const { api, session, store } = await setupConnectedStore();

    // Hold the chat POST open while it is already in flight on the server.
    const holdPost = api.hold("POST", CHAT_MESSAGES_PATH);
    const sendP = store.actions.send("Billed once on direct send");
    await tick(4);
    expect(posts(api)).toHaveLength(1);

    // A background read observes session expiry while the 10-30s reply POST is still open.
    await expireSessionUnexpectedly(api, session);
    await tick(6);

    // The in-flight POST answers 200 with question and answer already saved on the server.
    holdPost.release();
    await sendP;
    await tick(8);

    // Same person signs back in: MUST NOT send a second duplicate POST!
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-1") });
    await session.signIn("identity-token", "nonce");
    await tick(24);

    const matching = posts(api).filter(([, b]) => (b as { text: string }).text === "Billed once on direct send");
    expect(matching).toHaveLength(1);
    expect(store.getState().chats.buddy.queue ?? []).toEqual([]);
  });

  it("C4: stillTheirs pre-POST abort behind an in-flight POST still re-holds and delivers the unsent message while never duplicating the in-flight one", async () => {
    const { api, session, store } = await setupConnectedStore();

    const holdPost = api.hold("POST", CHAT_MESSAGES_PATH);
    const p1 = store.actions.send("In-flight already sent");
    const p2 = store.actions.send("Waiting in inTurn before POST");
    await tick(4);
    // Only p1 reached the server; p2 is waiting in BuddyChat.inTurn before its POST ever left.
    expect(posts(api)).toHaveLength(1);

    await expireSessionUnexpectedly(api, session);
    await tick(6);
    holdPost.release();
    await Promise.all([p1, p2]);
    await tick(8);

    // p1 was NOT re-held (mid-POST expiry); p2 WAS re-held (stillTheirs pre-POST abort).
    expect(store.getState().chats.buddy.queue).toHaveLength(1);

    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-1") });
    await session.signIn("identity-token", "nonce");
    await tick(24);

    expect(posts(api).map(([, b]) => (b as { text: string }).text)).toEqual([
      "In-flight already sent",
      "Waiting in inTurn before POST",
    ]);
    expect(store.getState().chats.buddy.queue ?? []).toEqual([]);
  });

  it("C2: never sends a duplicate billed POST when session expires mid-POST during sendHeld replay and the server answers 200", async () => {
    const { api, session, store } = await setupConnectedStore();

    // Expiry #1 -> queue a waiting message.
    await expireSessionUnexpectedly(api, session);
    await tick(8);
    await store.actions.send("Billed once on sendHeld");
    await tick(4);
    expect(store.getState().chats.buddy.queue).toHaveLength(1);

    // Re-sign-in #1 starts sendHeld; hold its POST open.
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-1") });
    const holdPost = api.hold("POST", CHAT_MESSAGES_PATH);
    await session.signIn("identity-token", "nonce");
    await tick(12);
    expect(posts(api)).toHaveLength(1);

    // Expiry #2 hits while sendHeld's POST is in flight, then the POST answers 200.
    await expireSessionUnexpectedly(api, session);
    await tick(6);
    holdPost.release();
    await tick(8);

    // Re-sign-in #2 as the same person: MUST NOT send a second duplicate POST!
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(3, "apple:owner-1") });
    await session.signIn("identity-token", "nonce");
    await tick(24);

    const matching = posts(api).filter(([, b]) => (b as { text: string }).text === "Billed once on sendHeld");
    expect(matching).toHaveLength(1);
    expect(store.getState().chats.buddy.queue ?? []).toEqual([]);
  });

  it("C3: never starts a duplicate team job when session expires while asked() POST /v1/chat/jobs is in flight and answers 200", async () => {
    const { api, shops, session, store } = await setupConnectedStore();
    shops.chatJobs = () => ({ kind: "post", member: "pim" });

    // Hold POST /v1/chat/jobs open while it is in flight.
    const holdJob = api.hold("POST", CHAT_JOBS_PATH);
    const sendP = store.actions.send("Write a post about the rainy day sale", undefined, true);
    await tick(4);
    expect(api.to("POST", CHAT_JOBS_PATH)).toHaveLength(1);

    // Session expires while the job-start POST is in flight, then server answers 200 (job started).
    await expireSessionUnexpectedly(api, session);
    await tick(6);
    holdJob.release();
    await sendP;
    await tick(8);

    // Same person signs back in: MUST NOT send a second /v1/chat/jobs POST or start a 2nd job!
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-1") });
    await session.signIn("identity-token", "nonce");
    await tick(24);

    expect(api.to("POST", CHAT_JOBS_PATH)).toHaveLength(1);
    expect(shops.work[SHOP_A.id].tasks).toHaveLength(1);
    expect(store.getState().chats.buddy.queue ?? []).toEqual([]);
  });

  it("D1: wrong email code after expiry keeps waiting messages, reply chips, and draft intact, then right code delivers both in FIFO order", async () => {
    const { api, session, store } = await setupConnectedStore();

    await expireSessionUnexpectedly(api, session);
    await tick(8);

    // Preserve waiting messages, reply chip, and ui.draft across a wrong email code.
    await store.actions.send("Email retry 1");
    await store.actions.send("Email retry 2");
    store.actions.setReplyTo({ session_id: "s-line-1", source: "line", place: "Customer Line", kind: "thread" }, "buddy");
    store.dispatch({ type: "ui.draft", bot: "buddy", text: "Half typed note" });
    await tick(6);
    expect(store.getState().chats.buddy.queue).toHaveLength(2);
    expect(store.getState().replyTo.buddy?.place).toBe("Customer Line");
    expect(store.getState().ui.draft?.text).toBe("Half typed note");

    // Enter a wrong 6-digit email code: MUST NOT dispatch drafts.cleared!
    api.on("POST", "/v1/auth/exchange", { status: 401, json: { error: "wrong_code", triesLeft: 4 } });
    const wrong = await session.signInWithCode("owner@shop.test", "000000");
    expect(wrong).toEqual({ kind: "wrong_code", triesLeft: 4 });
    await tick(10);

    expect(store.getState().chats.buddy.queue).toHaveLength(2);
    expect(store.getState().replyTo.buddy?.place).toBe("Customer Line");
    expect(store.getState().ui.draft?.text).toBe("Half typed note");

    // Now enter the right email code for the SAME person: both waiting messages deliver in FIFO order!
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-1") });
    const ok = await session.signInWithCode("owner@shop.test", "123456");
    expect(ok.kind).toBe("signed_in");
    await tick(24);

    expect(posts(api).map(([, b]) => (b as { text: string }).text)).toEqual([
      "Email retry 1",
      "Email retry 2",
    ]);
    expect(store.getState().chats.buddy.queue ?? []).toEqual([]);
  });

  it("D2: 503 from /v1/auth/exchange after expiry keeps waiting messages intact, then retry delivers both in FIFO order", async () => {
    const { api, session, store } = await setupConnectedStore();

    await expireSessionUnexpectedly(api, session);
    await tick(8);
    await store.actions.send("Exchange 503 first");
    await store.actions.send("Exchange 503 second");
    await tick(6);
    expect(store.getState().chats.buddy.queue).toHaveLength(2);

    // First exchange fails with 503 unavailable: MUST NOT drop waiting messages!
    api.on("POST", "/v1/auth/exchange", { status: 503, json: { error: "unavailable" } });
    const failed = await session.signIn("identity-token", "nonce");
    expect(failed).toEqual({ kind: "signed_out", failure: "unavailable" });
    await tick(10);
    expect(store.getState().chats.buddy.queue).toHaveLength(2);

    // Subsequent sign-in by the SAME person delivers both waiting messages in strict FIFO order.
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-1") });
    await session.signIn("identity-token", "nonce");
    await tick(24);

    expect(posts(api).map(([, b]) => (b as { text: string }).text)).toEqual([
      "Exchange 503 first",
      "Exchange 503 second",
    ]);
    expect(store.getState().chats.buddy.queue ?? []).toEqual([]);
  });

  it("D3: after a failed sign-in attempt keeps waiting messages intact, a DIFFERENT person signing in still gets nothing", async () => {
    const { api, session, store } = await setupConnectedStore();

    await expireSessionUnexpectedly(api, session);
    await tick(8);
    await store.actions.send("Person A after wrong code 1");
    await store.actions.send("Person A after wrong code 2");
    await tick(6);

    // Failed code attempt must NOT wipe queue prematurely...
    api.on("POST", "/v1/auth/exchange", { status: 401, json: { error: "wrong_code", triesLeft: 4 } });
    await session.signInWithCode("owner@shop.test", "000000");
    await tick(10);
    expect(store.getState().chats.buddy.queue).toHaveLength(2);

    // ...and then a DIFFERENT person signing in (even owning SHOP_A) MUST drop them fail-closed!
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-2") });
    await session.signIn("identity-token", "nonce");
    await tick(24);

    expect(posts(api)).toEqual([]);
    expect(store.getState().chats.buddy?.queue ?? []).toEqual([]);
  });

  it("E1: saved chat with waiting message survives a 503 on GET /v1/chat/threads during re-sign-in and delivers cleanly while preserving prior row metadata", async () => {
    const { api, session, store } = await setupConnectedStore();

    // Create a saved durable chat with 1 confirmed message.
    const made = await store.actions.newThreadWith("buddy", "Saved opener");
    expect(made).not.toBeNull();
    await tick(12);
    const threadId = made!.thread;
    expect(posts(api)).toHaveLength(1);
    const beforeRow = (store.getState().threads.buddy ?? []).find((r) => r.thread === threadId);
    expect(beforeRow).toBeDefined();
    expect(beforeRow?.kind).toBe("chat");
    expect(beforeRow?.title).toBeTruthy();
    expect(beforeRow?.link).toEqual({ workspace: SHOP_A.id, chat: expect.any(String) });

    // Unexpected expiry while viewing that saved chat; queue 1 waiting message.
    await expireSessionUnexpectedly(api, session);
    await tick(10);
    await store.actions.threadSend("buddy", threadId, "Waiting across list 503");
    await tick(6);
    expect(posts(api)).toHaveLength(1);

    // Same person signs back in while GET /v1/chat/threads answers 503 once!
    // Only 404 thread_not_found on the chat itself proves deletion, never a failed list read.
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    api.on("GET", "/v1/chat/threads", { status: 503, json: { error: "unavailable" } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-1") });
    await session.signIn("identity-token", "nonce");
    await tick(28);

    expect(posts(api).map(([, b]) => (b as { text: string }).text)).toEqual([
      "Saved opener",
      "Waiting across list 503",
    ]);
    const restoredRow = (store.getState().threads.buddy ?? []).find(
      (r) => r.thread === beforeRow!.link!.chat || r.thread === threadId,
    );
    expect(restoredRow).toBeDefined();
    expect(restoredRow?.kind).toBe(beforeRow!.kind);
    expect(restoredRow?.title).toBe(beforeRow!.title);
    expect(restoredRow?.link).toEqual(beforeRow!.link);
  });

  it("H1: opening a chat directly for a member whose thread list was never read does not block selectBot from loading all rows", async () => {
    const statusHandlers = new Set<(s: "open" | "closed") => void>();
    const threadListCalls: string[] = [];
    const pimRows: ThreadRow[] = [
      { thread: "thr-1", title: "First chat", cwd: "/w", started_at: 100, last: 100, running: false, needs: false, message_count: 1, kind: "chat" },
      { thread: "thr-2", title: "Second chat", cwd: "/w", started_at: 200, last: 200, running: false, needs: false, message_count: 2, kind: "chat" },
    ];
    const fakeBridge: BridgeLike = {
      connect: async () => {
        for (const fn of statusHandlers) fn("open");
      },
      onAny: () => () => {},
      onStatus: (fn) => {
        statusHandlers.add(fn);
        return () => void statusHandlers.delete(fn);
      },
      request: (async (op: string, params?: Record<string, unknown>) => {
        if (op === "hello") return { ok: true, protocol: 1 };
        if (op === "shops.list") return { shops: [], current: null, left: [] };
        if (op === "bots.list") {
          return {
            bots: [
              { name: "buddy", display_name: "Manut", description: "", is_default: true, model: "", provider: "", status: "online", running: false },
              { name: "pim", display_name: "Pim", description: "", is_default: false, model: "", provider: "", status: "online", running: false },
            ],
          };
        }
        if (op === "chat.open") return { session_id: `s-${String(params?.bot ?? "")}`, messages: [], running: false, model: "", provider: "", reasoning: "" };
        if (op === "thread.list") {
          const bot = String(params?.bot ?? "");
          threadListCalls.push(bot);
          return { threads: bot === "pim" ? pimRows : [] };
        }
        if (op === "thread.open") {
          const thread = String(params?.thread ?? "");
          return { thread, session_id: thread, title: "First chat", cwd: "/w", messages: [], running: false, model: "", provider: "", reasoning: "" };
        }
        return {};
      }) as BridgeLike["request"],
    };

    let clock = NOW;
    // Only seed "buddy" into the initial roster so "pim"'s thread list has never been read at startup.
    const store = createStore(fakeBridge, {
      now: () => (clock += 10),
      hiddenBots: () => ["pim"],
      watchSeen: { get: () => null, set: () => {} },
    });
    await store.actions.init();
    await tick(10);

    expect(store.getState().threads.pim).toBeUndefined();
    expect(threadListCalls.includes("pim")).toBe(false);

    // Open a chat directly for "pim" (as JobCanvas, RecentWork, History, or palette do).
    expect(await store.actions.openThread("pim", "thr-1")).toBe(true);
    // Opening a single thread directly MUST NOT fabricate a 1-row state.threads["pim"].
    expect(store.getState().threads.pim).toBeUndefined();

    // Selecting "pim" afterwards MUST fetch thread.list and show ALL rows.
    await store.actions.selectBot("pim");
    await tick(8);
    expect(threadListCalls.filter((b) => b === "pim")).toHaveLength(1);
    expect((store.getState().threads.pim ?? []).map((r) => r.thread)).toEqual(["thr-1", "thr-2"]);
  });

  it("H2: direct Practice thread open never fabricates kind:'chat', and resync restores exact prior row kind/title/link after failed thread.list", async () => {
    const statusHandlers = new Set<(s: "open" | "closed") => void>();
    let listReturnsEmpty = false;
    const pracRows: ThreadRow[] = [
      { thread: "prac-1", title: "Practice notes", cwd: "/w", started_at: 100, last: 100, running: false, needs: false, message_count: 1 },
      { thread: "prac-2", title: "Practice draft", cwd: "/w", started_at: 200, last: 200, running: false, needs: false, message_count: 2 },
    ];
    const buddyRows: ThreadRow[] = [
      {
        thread: "task-9",
        title: "Daily order check",
        cwd: "/w",
        started_at: 300,
        last: 300,
        running: false,
        needs: false,
        message_count: 1,
        kind: "task",
        link: { workspace: "shop-1", chat: "task-9" },
      },
    ];
    const fakeBridge: BridgeLike = {
      connect: async () => {
        for (const fn of statusHandlers) fn("open");
      },
      onAny: () => () => {},
      onStatus: (fn) => {
        statusHandlers.add(fn);
        return () => void statusHandlers.delete(fn);
      },
      request: (async (op: string, params?: Record<string, unknown>) => {
        if (op === "hello") return { ok: true, protocol: 1 };
        if (op === "shops.list") return { shops: [], current: null, left: [] };
        if (op === "bots.list") {
          return {
            bots: [
              { name: "buddy", display_name: "Manut", description: "", is_default: true, model: "", provider: "", status: "online", running: false },
              { name: "pim", display_name: "Pim", description: "", is_default: false, model: "", provider: "", status: "online", running: false },
            ],
          };
        }
        if (op === "chat.open") return { session_id: `s-${String(params?.bot ?? "")}`, messages: [], running: false, model: "", provider: "", reasoning: "" };
        if (op === "thread.list") {
          if (listReturnsEmpty) return { threads: [] };
          return { threads: params?.bot === "pim" ? pracRows : buddyRows };
        }
        if (op === "thread.open") {
          const thread = String(params?.thread ?? "");
          return { thread, session_id: thread, title: "Changed or blank", cwd: "/w", messages: [], running: false, model: "", provider: "", reasoning: "" };
        }
        return {};
      }) as BridgeLike["request"],
    };

    let clock = NOW;
    const store = createStore(fakeBridge, {
      now: () => (clock += 10),
      hiddenBots: () => ["pim"],
      watchSeen: { get: () => null, set: () => {} },
    });
    await store.actions.init();
    await tick(10);

    // 1. Direct Practice open must NOT fabricate a row with kind: "chat" (canRemove === true).
    expect(await store.actions.openThread("pim", "prac-1")).toBe(true);
    expect(store.getState().threads.pim).toBeUndefined();

    // 2. Load pim's list via selectBot -> Practice rows keep kind === undefined (canRemove === false).
    await store.actions.selectBot("pim");
    await tick(8);
    expect((store.getState().threads.pim ?? []).every((r) => r.kind === undefined && !canRemove(r))).toBe(true);

    // Also open buddy's task row so both loaded threads go through resync().
    expect(await store.actions.openThread("buddy", "task-9")).toBe(true);
    await tick(8);

    // 3. Reconnect while thread.list returns empty (transient 503 fallback): resync() restores ONLY exact prior rows
    // with original kind, title, and link (never fabricating kind: "chat").
    listReturnsEmpty = true;
    for (const fn of statusHandlers) fn("closed");
    for (const fn of statusHandlers) fn("open");
    await tick(16);

    const restoredPrac = (store.getState().threads.pim ?? []).find((r) => r.thread === "prac-1");
    expect(restoredPrac).toBeDefined();
    expect(restoredPrac?.kind).toBeUndefined();
    expect(canRemove(restoredPrac!)).toBe(false);
    expect(restoredPrac?.title).toBe("Practice notes");

    const restoredTask = (store.getState().threads.buddy ?? []).find((r) => r.thread === "task-9");
    expect(restoredTask).toBeDefined();
    expect(restoredTask?.kind).toBe("task");
    expect(canRemove(restoredTask!)).toBe(false);
    expect(restoredTask?.title).toBe("Daily order check");
    expect(restoredTask?.link).toEqual({ workspace: "shop-1", chat: "task-9" });
  });

  it("Thread #19: moves unsent composer draft text, draft revision, and ui.draft when resync rekeys durable and unlinked prepared threads", async () => {
    const { api, session, store } = await setupConnectedStore();

    // 1. Durable rekey path: prepared thread commits 1 message, user types an unsent draft in its composer,
    // session expires, and re-sign-in rekeys prepared -> durable id.
    const made = await store.actions.newThreadWith("buddy", "First durable msg");
    expect(made).not.toBeNull();
    await tick(12);
    const preparedId = made!.thread;
    const oldDurableKey = `fold:buddy:${preparedId}`;
    const durableId = (store.getState().threads.buddy ?? []).find((r) => r.thread === preparedId)?.link?.chat;
    expect(durableId).toBeTruthy();

    setDraft(oldDurableKey, "Unsent typed reply in durable chat", SHOP_A.id);
    const revBeforeDurable = draftRev(oldDurableKey, SHOP_A.id);
    expect(revBeforeDurable).toBeGreaterThan(0);

    // 2. Unlinked prepared thread re-create path: empty prepared thread with 1 waiting message + unsent composer draft.
    const emptyPreparedId = await store.actions.newThread("buddy");
    expect(emptyPreparedId).toBeTruthy();
    const oldPreparedKey = `fold:buddy:${emptyPreparedId}`;
    setDraft(oldPreparedKey, "Unsent typed reply in unlinked prepared chat", SHOP_A.id);
    const revBeforePrepared = draftRev(oldPreparedKey, SHOP_A.id);
    expect(revBeforePrepared).toBeGreaterThan(0);
    store.dispatch({ type: "ui.draft", bot: oldPreparedKey, text: "Queued ui draft" });

    await expireSessionUnexpectedly(api, session);
    await tick(8);
    await store.actions.threadSend("buddy", emptyPreparedId!, "Queued msg on unlinked prepared");
    await tick(6);

    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-1") });
    await session.signIn("identity-token", "nonce");
    await tick(28);

    // Durable rekey moved both text AND exact draft revision from old prepared key to durable key!
    const newDurableKey = `fold:buddy:${durableId}`;
    expect(getDraft(oldDurableKey, SHOP_A.id)).toBe("");
    expect(getDraft(newDurableKey, SHOP_A.id)).toBe("Unsent typed reply in durable chat");
    expect(draftRev(newDurableKey, SHOP_A.id)).toBe(revBeforeDurable);

    // Unlinked prepared re-creation moved text, exact draft revision, AND ui.draft to the newly created thread key!
    const recreatedKey = Object.keys(store.getState().chats).find(
      (k) => k.startsWith("fold:buddy:") && k !== newDurableKey && k !== oldPreparedKey,
    );
    expect(recreatedKey).toBeTruthy();
    expect(getDraft(oldPreparedKey, SHOP_A.id)).toBe("");
    expect(getDraft(recreatedKey!, SHOP_A.id)).toBe("Unsent typed reply in unlinked prepared chat");
    expect(draftRev(recreatedKey!, SHOP_A.id)).toBe(revBeforePrepared);
    expect(store.getState().ui.draft?.bot).toBe(recreatedKey);
  });

  it("N1: ordinary reconnect (no expiry) keeps an open prepared chat working on the same conversation and shows the second answer", async () => {
    const { api, host, store } = await setupConnectedStore();

    // Start a new chat and get the first answer.
    const made = await store.actions.newThreadWith("buddy", "First message before wifi drop");
    expect(made).not.toBeNull();
    await tick(12);
    const preparedId = made!.thread;
    expect(store.getState().ui.thread).toBe(preparedId);
    expect(posts(api)).toHaveLength(1);
    const firstChatId = (store.getState().threads.buddy ?? []).find((r) => r.thread === preparedId)?.link?.chat;
    expect(firstChatId).toBeTruthy();

    // Ordinary link drop (503 on poll, NO session expiry / NO forget()) -> host link drops to "unavailable" (kept read), then comes back to "open" triggering resync().
    api.on("GET", "/v1/shops", { status: 503, json: { error: "unavailable" } });
    await vi.advanceTimersByTimeAsync(60_000);
    await tick(8);
    expect(host.link).toBe("unavailable");

    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    await vi.advanceTimersByTimeAsync(15_000);
    await tick(16);
    expect(host.link).toBe("open");
    expect(store.getState().conn).toBe("open");

    // Second message sent in the open chat MUST post to the SAME conversation and its answer MUST appear in the open chat!
    const openThread = store.getState().ui.thread;
    expect(openThread).toBe(preparedId);
    const refused = await store.actions.threadSend("buddy", openThread!, "Second message after reconnect");
    await tick(12);
    expect(refused).toBeNull();
    expect(posts(api).map(([, b]) => (b as { text: string }).text)).toEqual([
      "First message before wifi drop",
      "Second message after reconnect",
    ]);
    const secondBody = posts(api)[1][1] as { thread?: string; text: string };
    expect(secondBody.thread).toBe(firstChatId);
    const openKey = `fold:buddy:${openThread}`;
    const assistantReplies = (store.getState().chats[openKey]?.items ?? []).filter((i) => i.kind === "assistant");
    expect(assistantReplies.length).toBeGreaterThanOrEqual(2);
  });

  it("N2: ordinary reconnect with GET /v1/chat/threads returning 503 still keeps an open prepared chat working on the same conversation", async () => {
    const { api, host, store } = await setupConnectedStore();

    const made = await store.actions.newThreadWith("buddy", "First message before 503 reconnect");
    expect(made).not.toBeNull();
    await tick(12);
    const preparedId = made!.thread;
    expect(posts(api)).toHaveLength(1);
    const firstChatId = (store.getState().threads.buddy ?? []).find((r) => r.thread === preparedId)?.link?.chat;
    expect(firstChatId).toBeTruthy();

    // Ordinary link drop (NO expiry).
    api.on("GET", "/v1/shops", { status: 503, json: { error: "unavailable" } });
    await vi.advanceTimersByTimeAsync(60_000);
    await tick(8);
    expect(host.link).toBe("unavailable");

    // Link returns while GET /v1/chat/threads answers 503!
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    api.on("GET", "/v1/chat/threads", { status: 503, json: { error: "unavailable" } });
    await vi.advanceTimersByTimeAsync(15_000);
    await tick(16);
    expect(host.link).toBe("open");
    expect(store.getState().conn).toBe("open");

    const openThread = store.getState().ui.thread;
    expect(openThread).toBe(preparedId);
    const refused = await store.actions.threadSend("buddy", openThread!, "Second message across 503 reconnect");
    await tick(12);
    expect(refused).toBeNull();
    expect(posts(api).map(([, b]) => (b as { text: string }).text)).toEqual([
      "First message before 503 reconnect",
      "Second message across 503 reconnect",
    ]);
    const secondBody = posts(api)[1][1] as { thread?: string; text: string };
    expect(secondBody.thread).toBe(firstChatId);
    const openKey = `fold:buddy:${openThread}`;
    const assistantReplies = (store.getState().chats[openKey]?.items ?? []).filter((i) => i.kind === "assistant");
    expect(assistantReplies.length).toBeGreaterThanOrEqual(2);
  });

  it("O: open new chat with typed draft or unsent file words (no waiting message) stays open after expiry and re-sign-in, while empty untouched chat may close", async () => {
    const { api, session, store } = await setupConnectedStore();

    // 1. Empty untouched prepared chat (away) -> may close after expiry.
    const untouchedId = await store.actions.newThread("buddy", true);
    expect(untouchedId).toBeTruthy();

    // 2. Prepared chat with unsent file words only (away, no queued message) -> MUST survive and move unsent words.
    const fileOnlyId = await store.actions.newThread("buddy", true);
    expect(fileOnlyId).toBeTruthy();
    const oldFileKey = `fold:buddy:${fileOnlyId}`;
    setUnsentWords(oldFileKey, ["Drafted words from attached file"], "box-file", SHOP_A.id);

    // 3. Open new prepared chat with typed words in the composer (no waiting queued message) -> MUST stay open!
    const typedId = await store.actions.newThread("buddy");
    expect(typedId).toBeTruthy();
    expect(store.getState().ui.thread).toBe(typedId);
    const oldTypedKey = `fold:buddy:${typedId}`;
    setDraft(oldTypedKey, "Half typed words in new chat", SHOP_A.id);

    await expireSessionUnexpectedly(api, session);
    await tick(8);

    // Same person signs back into the same workspace.
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-1") });
    await session.signIn("identity-token", "nonce");
    await tick(28);

    // Open chat with typed words MUST remain open with the typed words in its box!
    const currentThread = store.getState().ui.thread;
    expect(currentThread).toBeTruthy();
    expect(currentThread).not.toBe(typedId);
    const openKey = `fold:buddy:${currentThread}`;
    expect(getDraft(openKey, SHOP_A.id)).toBe("Half typed words in new chat");
    expect(getDraft(oldTypedKey, SHOP_A.id)).toBe("");

    // Prepared chat with unsent file words MUST survive and immediately show those words in the live composer's
    // `getDraft` (while clearing `unsentWordsOf` so restart never duplicates them)!
    const survivingThreads = (store.getState().threads.buddy ?? []).map((r) => r.thread);
    const recreatedFileThread = survivingThreads.find(
      (tid) => tid !== currentThread && getDraft(`fold:buddy:${tid}`, SHOP_A.id) === "Drafted words from attached file",
    );
    expect(recreatedFileThread).toBeTruthy();
    expect(unsentWordsOf(`fold:buddy:${recreatedFileThread}`, SHOP_A.id)).toBe("");
    expect(unsentWordsOf(oldFileKey, SHOP_A.id)).toBe("");

    // Empty untouched prepared chat closed cleanly (only the 2 surviving recreated chats exist).
    expect(survivingThreads).not.toContain(untouchedId);
    expect(survivingThreads).toHaveLength(2);
  });

  it("Thread #10: merging waiting queues across prepared and durable keys in chat.rekey preserves oldest-first send order (Opener, A, B)", async () => {
    const { api, session, store } = await setupConnectedStore();

    // Confirm Opener on prepared chat -> gains durable id.
    const made = await store.actions.newThreadWith("buddy", "Opener");
    expect(made).not.toBeNull();
    await tick(12);
    const preparedId = made!.thread;
    const preparedKey = `fold:buddy:${preparedId}`;
    const durableId = (store.getState().threads.buddy ?? []).find((r) => r.thread === preparedId)?.link?.chat;
    expect(durableId).toBeTruthy();
    const durableKey = `fold:buddy:${durableId}`;

    // Expire session, enqueue A (older) under preparedKey and B (newer) under durableKey!
    await expireSessionUnexpectedly(api, session);
    await tick(8);
    await store.actions.threadSend("buddy", preparedId, "Waiting A (older)");
    await tick(4);
    await store.actions.threadSend("buddy", durableId!, "Waiting B (newer)");
    await tick(6);
    expect(store.getState().chats[preparedKey]?.queue).toHaveLength(1);
    expect(store.getState().chats[durableKey]?.queue).toHaveLength(1);

    // Same person signs back in -> resync merges preparedKey into durableKey and delivers strictly [Opener, A, B]!
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-1") });
    await session.signIn("identity-token", "nonce");
    await tick(28);

    expect(posts(api).map(([, b]) => (b as { text: string }).text)).toEqual([
      "Opener",
      "Waiting A (older)",
      "Waiting B (newer)",
    ]);
    expect(store.getState().chats[durableKey]?.queue ?? []).toEqual([]);
  });

  it("Connected HttpRuntime forwards stopReason on emitted message bridge events", async () => {
    const { shops, store } = await setupConnectedStore();
    shops.chatAnswer = () => ({ text: "", stopReason: "stream_timeout" });
    const seen: BridgeEvent[] = [];
    const off = store.actions.onBridgeEvent((ev) => {
      if (ev.event === "message") seen.push(ev);
    });
    try {
      await store.actions.send("Trigger timed out reply");
      await tick(12);
    } finally {
      off();
    }
    expect(seen).toHaveLength(1);
    expect(seen[0].event === "message" ? seen[0].text : "").toBe(t("rt.chat.answerTimedOut"));
    expect(seen[0].event === "message" ? seen[0].stopReason : undefined).toBe("stream_timeout");
  });

  it("preserves an active unhanded file drain when resync rekeys a prepared chat after expiry and delivers in strict FIFO order", async () => {
    const { api, session, store } = await setupConnectedStore();

    // 1. Start a prepared chat with one confirmed message so it gains a durable server id.
    const made = await store.actions.newThreadWith("buddy", "Opener");
    expect(made).not.toBeNull();
    await tick(12);
    const preparedId = made!.thread;
    const preparedKey = `fold:buddy:${preparedId}`;
    const durableId = (store.getState().threads.buddy ?? []).find((r) => r.thread === preparedId)?.link?.chat;
    expect(durableId).toBeTruthy();
    const durableKey = `fold:buddy:${durableId}`;

    // 2. While a turn is running on preparedKey, queue file msg 1 (slow first f.read()) and msg 2 behind it.
    store.dispatch({ type: "event", ev: { event: "turn.start", bot: "buddy", session: preparedId }, now: NOW });
    let resolveFirstRead!: (data: string) => void;
    let readCalls = 0;
    const slowFile: OutFile = {
      name: "notes.txt",
      size: 18,
      kind: "file",
      url: null,
      attach: "file",
      read: () => {
        readCalls += 1;
        if (readCalls === 1) {
          return new Promise<string>((resolve) => {
            resolveFirstRead = resolve;
          });
        }
        return Promise.resolve(btoa("attached file body"));
      },
    };
    await store.actions.threadSendWithFiles("buddy", preparedId, "File msg 1", [slowFile], undefined, SHOP_A.id);
    await store.actions.threadSend("buddy", preparedId, "Msg 2 behind file");
    await tick(4);
    expect(store.getState().chats[preparedKey]?.queue).toHaveLength(2);

    // 3. End the turn so sendHeld takes "File msg 1" (leaving: true) and pauses inside slow first f.read() (unhanded).
    store.dispatch({ type: "event", ev: { event: "turn.end", bot: "buddy", session: preparedId, outcome: "done" }, now: NOW + 10 });
    await tick(8);
    expect(readCalls).toBe(1);
    expect(store.getState().chats[preparedKey]?.items.some((i) => i.kind === "user" && i.text === "File msg 1" && i.leaving)).toBe(true);

    // 4. While first f.read() is still pending (unhanded), expire session and sign the same person back in so resync rekeys preparedKey -> durableKey.
    await expireSessionUnexpectedly(api, session);
    await tick(8);
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-1") });
    await session.signIn("identity-token", "nonce");
    await tick(20);

    // 5. Now resolve the superseded first f.read() and let all drains settle.
    resolveFirstRead(btoa("attached file body"));
    await tick(32);

    // File msg 1 must have drained cleanly ahead of Msg 2 in strict FIFO order on durableId (never stuck leaving or failed).
    expect(posts(api).map(([, b]) => (b as { text: string }).text)).toEqual([
      "Opener",
      "File msg 1",
      "Msg 2 behind file",
    ]);
    const filePost = posts(api)[1][1] as { thread?: string; text: string; file?: { name: string } };
    const secondPost = posts(api)[2][1] as { thread?: string; text: string };
    expect(filePost.thread).toBe(durableId);
    expect(filePost.file?.name).toBe("notes.txt");
    expect(secondPost.thread).toBe(durableId);
    const finalItems = store.getState().chats[durableKey]?.items ?? [];
    expect(finalItems.some((i) => i.kind === "user" && (i.leaving || i.error))).toBe(false);
    expect(store.getState().chats[durableKey]?.queue ?? []).toEqual([]);
  });

  it("overlapping resync or second expiry while thread.create is in flight keeps rekeyPreparedAfterExpiry and delivers all waiting messages even when thread.list returns 503", async () => {
    const { api, host, rt, session, store } = await setupConnectedStore();

    // Create 1 durable saved chat (d1) + 2 unlinked prepared chats (p1, p2).
    const madeD1 = await store.actions.newThreadWith("buddy", "Saved opener");
    expect(madeD1).not.toBeNull();
    await tick(12);
    const d1Id = (store.getState().threads.buddy ?? []).find((r) => r.thread === madeD1!.thread)?.link?.chat;
    expect(d1Id).toBeTruthy();

    const p1 = await store.actions.newThread("buddy", true);
    const p2 = await store.actions.newThread("buddy", true);
    expect(p1).toBeTruthy();
    expect(p2).toBeTruthy();

    // Mirror real apps/api behavior: GET /v1/chat/threads/<unknown-prepared-id> answers 404 thread_not_found.
    api.on("GET", `/v1/chat/threads/${p1}`, { status: 404, json: { error: "thread_not_found" } });
    api.on("GET", `/v1/chat/threads/${p2}`, { status: 404, json: { error: "thread_not_found" } });

    // Expire session and queue waiting messages on d1, p1, and p2.
    await expireSessionUnexpectedly(api, session);
    await tick(8);
    await store.actions.threadSend("buddy", d1Id!, "Wait D1");
    await store.actions.threadSend("buddy", p1!, "Wait P1");
    await store.actions.threadSend("buddy", p2!, "Wait P2");
    await tick(6);

    // Pause the FIRST `thread.create` call inside resync #1 so an overlapping resync #2 starts mid-loop.
    let releaseFirstCreate!: () => void;
    const firstCreateGate = new Promise<void>((resolve) => {
      releaseFirstCreate = resolve;
    });
    let sawFirstCreate = false;
    const origRequest = rt.request.bind(rt);
    vi.spyOn(rt, "request").mockImplementation((op, params) => {
      if (String(op) === "thread.create" && !sawFirstCreate) {
        sawFirstCreate = true;
        return firstCreateGate.then(() => origRequest(op as never, params as never));
      }
      return origRequest(op as never, params as never);
    });

    // Also make GET /v1/chat/threads fail with 503 right after the new sign-in!
    api.on("GET", "/v1/chat/threads", { status: 503, json: { error: "unavailable" } });
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-1") });
    await session.signIn("identity-token", "nonce");
    await tick(16);
    expect(sawFirstCreate).toBe(true);

    // Trigger an overlapping resync #2 (real 503 -> 200 link flicker) while resync #1 is still awaiting thread.create!
    // Today, resync #1 cleared rekeyPreparedAfterExpiry before the loop, so resync #2 calls thread.open(p1/p2) -> 404 thread_not_found -> drops Wait P1 & Wait P2!
    api.on("GET", "/v1/shops", { status: 503, json: { error: "unavailable" } });
    await vi.advanceTimersByTimeAsync(60_000);
    await tick(8);
    expect(host.link).toBe("unavailable");
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    await vi.advanceTimersByTimeAsync(15_000);
    await tick(20);

    // Release resync #1's paused thread.create; resync #1 must NOT drop held messages and resync #2 must have kept rekeyPreparedAfterExpiry!
    releaseFirstCreate();
    await tick(32);

    const sentTexts = posts(api).map(([, b]) => (b as { text: string }).text);
    expect(sentTexts).toContain("Saved opener");
    expect(sentTexts).toContain("Wait D1");
    expect(sentTexts).toContain("Wait P1");
    expect(sentTexts).toContain("Wait P2");
  });

  it("second expiry while resync awaits thread.create does not drop held messages on the aborted resync", async () => {
    const { api, rt, session, store } = await setupConnectedStore();

    const p1 = await store.actions.newThread("buddy", true);
    expect(p1).toBeTruthy();
    api.on("GET", `/v1/chat/threads/${p1}`, { status: 404, json: { error: "thread_not_found" } });

    await expireSessionUnexpectedly(api, session);
    await tick(8);
    await store.actions.threadSend("buddy", p1!, "Wait across second expiry");
    await tick(6);

    // Pause the FIRST `thread.create` call inside resync #1.
    let releaseFirstCreate!: () => void;
    const firstCreateGate = new Promise<void>((resolve) => {
      releaseFirstCreate = resolve;
    });
    let sawFirstCreate = false;
    const origRequest = rt.request.bind(rt);
    vi.spyOn(rt, "request").mockImplementation((op, params) => {
      if (String(op) === "thread.create" && !sawFirstCreate) {
        sawFirstCreate = true;
        return firstCreateGate.then(() => origRequest(op as never, params as never));
      }
      return origRequest(op as never, params as never);
    });

    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-1") });
    await session.signIn("identity-token", "nonce");
    await tick(16);
    expect(sawFirstCreate).toBe(true);

    // Second expiry occurs while resync #1 is awaiting thread.create, then thread.create resolves while expired!
    await expireSessionUnexpectedly(api, session);
    await tick(8);
    releaseFirstCreate();
    await tick(12);

    // Same person signs back in again -> waiting message MUST NOT have been dropped by aborted resync #1!
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(3, "apple:owner-1") });
    await session.signIn("identity-token", "nonce");
    await tick(32);

    expect(posts(api).map(([, b]) => (b as { text: string }).text)).toEqual(["Wait across second expiry"]);
  });

  it("transient offline failure on thread.create during post-expiry resync keeps held messages and retries cleanly on next reconnect", async () => {
    const { api, host, rt, session, store } = await setupConnectedStore();

    const p1 = await store.actions.newThread("buddy", true);
    expect(p1).toBeTruthy();
    api.on("GET", `/v1/chat/threads/${p1}`, { status: 404, json: { error: "thread_not_found" } });

    await expireSessionUnexpectedly(api, session);
    await tick(8);
    await store.actions.threadSend("buddy", p1!, "Survive offline create");
    await tick(6);

    // Fail the first thread.create transiently with `offline`, then allow the next reconnect's thread.create to succeed.
    let failedOnce = false;
    const origRequest = rt.request.bind(rt);
    vi.spyOn(rt, "request").mockImplementation((op, params) => {
      if (String(op) === "thread.create" && !failedOnce) {
        failedOnce = true;
        return Promise.reject(new OpError("offline", "Offline"));
      }
      return origRequest(op as never, params as never);
    });

    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-1") });
    await session.signIn("identity-token", "nonce");
    await tick(20);
    expect(failedOnce).toBe(true);
    expect(posts(api)).toHaveLength(0);

    // Next reconnect recovers cleanly: rekeyPreparedAfterExpiry stayed set, held message was not dropped, and it drains now!
    api.on("GET", "/v1/shops", { status: 503, json: { error: "unavailable" } });
    await vi.advanceTimersByTimeAsync(60_000);
    await tick(8);
    expect(host.link).toBe("unavailable");
    api.on("GET", "/v1/shops", { status: 200, json: { shops: [SHOP_A, SHOP_B, SHOP_C] } });
    await vi.advanceTimersByTimeAsync(15_000);
    await tick(32);

    expect(posts(api).map(([, b]) => (b as { text: string }).text)).toEqual(["Survive offline create"]);
  });

  it("moveDraft with foldUnsent folds source unsent file words into live draft without deleting destination's existing unsent words", () => {
    const fromKey = "fold:buddy:chat-new-src";
    const toKey = "fold:buddy:cht-dest";
    setUnsentWords(fromKey, ["Source file words"], "box-src", SHOP_A.id);
    setUnsentWords(toKey, ["Existing destination file words"], "box-dest", SHOP_A.id);

    moveDraft(fromKey, toKey, SHOP_A.id, { foldUnsent: true });

    expect(getDraft(toKey, SHOP_A.id)).toBe("Source file words");
    expect(unsentWordsOf(fromKey, SHOP_A.id)).toBe("");
    expect(unsentWordsOf(toKey, SHOP_A.id)).toBe("Existing destination file words");
  });
});
