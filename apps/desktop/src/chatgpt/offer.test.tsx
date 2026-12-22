// The one-time inline ChatGPT import offer (item 311d, updated in UX G01 #1110): armed after first run, drawn inline once
// after the first completed chat result or anytime on an explicit request, never blocking the first composer, and reading
// nothing before file selection and consent.
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { DICT, LANGS, setLang } from "../i18n";
import type { ChatItem } from "../state/types";
import { InlineOfferView, OfferView } from "./Chatgpt";
import {
  armChatgptOffer,
  chatgptOfferMade,
  chatgptOfferPending,
  claimChatgptAutoOffer,
  clearChatgptAutoOfferOnScopeChange,
  dismissChatgptAutoOffer,
  dismissExplicitChatgptOffer,
  explicitOfferScope,
  hasCompletedChatResult,
  isActiveChatgptAutoOffer,
  isEphemeralMessageId,
  isExplicitChatgptOfferDismissed,
  latestChatUserMessage,
  markChatgptOffered,
  matchChatgptImportRequest,
  MAX_CHATGPT_MATCH_CHARS,
  MAX_DISMISSED_EXPLICIT_SCOPES,
  MAX_PENDING_EXPLICIT_SCOPES,
  noteLocalSendAfterPendingExplicit,
  reconcileExplicitChatgptOfferId,
  reconcilePendingExplicitChatgptOffers,
  resetChatgptOfferForTests,
  setupSeen,
  shouldOfferChatgpt,
  shouldShowInlineChatgptOffer,
  undoLocalSendAfterPendingExplicit,
} from "./offer";
import { chatgptOpen, closeChatgpt, openChatgpt } from "./open";
import { setChatStoreForTests } from "./store";

const KEY = "manut.chatgptOffer";
const words = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const made = { offered: true, folders: [] };
const unmade = { offered: false, folders: [] };
const base = { firstRun: false, made: false, bring: made, bringComes: false };

/** Every element in a drawn tree that has a testid, found without a DOM: the dialog's `foot` holds the buttons. */
function byTestId(node: ReactNode, id: string): ReactElement<{ onClick?: () => void }> | null {
  if (!isValidElement(node)) return null;
  const p = node.props as { "data-testid"?: string; children?: ReactNode; foot?: ReactNode };
  if (p["data-testid"] === id) return node as ReactElement<{ onClick?: () => void }>;
  for (const c of [...Children.toArray(p.children), ...Children.toArray(p.foot)]) {
    const f = byTestId(c, id);
    if (f) return f;
  }
  return null;
}
/** A function component's own output, one level, so the dialog's props can be walked. */
const drawn = (el: ReactElement) => (typeof el.type === "function" ? (el.type as (p: unknown) => ReactElement)(el.props) : el);

/** This test environment has no localStorage: a small one, which can be made to fail, stands in for it. */
function fakeStorage(fail?: "get" | "set") {
  const m = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => {
      if (fail === "get") throw new Error("blocked");
      return m.get(k) ?? null;
    },
    setItem: (k: string, v: string) => {
      if (fail === "set") throw new Error("full");
      m.set(k, v);
    },
    removeItem: (k: string) => {
      m.delete(k);
    },
  });
  return m;
}

beforeEach(() => {
  resetChatgptOfferForTests();
});
afterEach(() => {
  setLang("en");
  closeChatgpt();
  setChatStoreForTests(null);
  vi.unstubAllGlobals();
});

describe("when the offer is drawn", () => {
  it("is eligible once the setup is out of the way and it was not made", () => {
    expect(shouldOfferChatgpt(base)).toBe(true);
  });
  it("is not eligible while the first-run setup fills the window", () => {
    expect(shouldOfferChatgpt({ ...base, firstRun: true })).toBe(false);
  });
  it("is not eligible again once made", () => {
    expect(shouldOfferChatgpt({ ...base, made: true })).toBe(false);
  });
  it("waits for Bring over's own offer when this launch has one, and comes after it was made", () => {
    expect(shouldOfferChatgpt({ ...base, bringComes: true, bring: unmade })).toBe(false);
    expect(shouldOfferChatgpt({ ...base, bringComes: true, bring: made })).toBe(true);
  });
  it("requires both armed pending state and a completed first result for the inline auto offer", () => {
    expect(shouldShowInlineChatgptOffer({ ...base, pending: false, hasResult: true })).toBe(false);
    expect(shouldShowInlineChatgptOffer({ ...base, pending: true, hasResult: false })).toBe(false);
    expect(shouldShowInlineChatgptOffer({ ...base, pending: true, hasResult: true })).toBe(true);
    expect(shouldShowInlineChatgptOffer({ ...base, pending: true, made: true, hasResult: true })).toBe(false);
  });
});

describe("which launch finishes the setup", () => {
  it("is offered only on a launch that saw the setup open and then close", () => {
    let s = { saw: false, finished: false };
    s = setupSeen(s, false);
    expect(s.finished).toBe(false);
    const open = setupSeen({ saw: false, finished: false }, true);
    expect(open).toEqual({ saw: true, finished: false });
    expect(setupSeen(open, true)).toBe(open);
    expect(setupSeen(open, false)).toEqual({ saw: true, finished: true });
  });
});

describe("what is kept and claimed once", () => {
  it("is armed as pending, claimed once for one chat, and persisted as done across reloads", () => {
    const kept = fakeStorage();
    expect(chatgptOfferMade()).toBe(false);
    expect(chatgptOfferPending()).toBe(false);

    armChatgptOffer();
    expect(chatgptOfferPending()).toBe(true);
    expect(kept.get(KEY)).toBe("pending");

    // Claiming for the first result marks storage done immediately and stays idempotent for StrictMode remounts.
    expect(claimChatgptAutoOffer("shop-a", "buddy")).toBe(true);
    expect(claimChatgptAutoOffer("shop-a", "buddy")).toBe(true);
    expect(kept.get(KEY)).toBe("1");
    expect(chatgptOfferMade()).toBe(true);
    expect(chatgptOfferPending()).toBe(false);
    expect(isActiveChatgptAutoOffer("shop-a", "buddy")).toBe(true);
    expect(isActiveChatgptAutoOffer("shop-b", "buddy")).toBe(false);

    // Claiming from another chat or workspace is refused.
    expect(claimChatgptAutoOffer("shop-b", "buddy")).toBe(false);

    // Switching workspaces clears the active claim so switching back never resurrects it.
    clearChatgptAutoOfferOnScopeChange("shop-b", "buddy");
    expect(isActiveChatgptAutoOffer("shop-a", "buddy")).toBe(false);

    // Re-arming after done is a no-op and a simulated reload reads done.
    armChatgptOffer();
    expect(chatgptOfferPending()).toBe(false);
    resetChatgptOfferForTests();
    expect(chatgptOfferMade()).toBe(true);
    expect(chatgptOfferPending()).toBe(false);
  });

  it("dismisses an active auto offer cleanly and writes done only once", () => {
    const kept = fakeStorage();
    const set = vi.spyOn(kept, "set");
    armChatgptOffer();
    expect(claimChatgptAutoOffer("shop-a", "buddy")).toBe(true);
    dismissChatgptAutoOffer();
    expect(isActiveChatgptAutoOffer("shop-a", "buddy")).toBe(false);
    markChatgptOffered();
    expect(set).toHaveBeenCalledTimes(2); // "pending" then "1"
    expect(kept.get(KEY)).toBe("1");
  });

  it("reads as made when storage cannot be read, so it never nags", () => {
    fakeStorage("get");
    expect(chatgptOfferMade()).toBe(true);
    expect(chatgptOfferPending()).toBe(false);
  });

  it("holds up when storage cannot be written", () => {
    fakeStorage("set");
    armChatgptOffer();
    expect(chatgptOfferPending()).toBe(true);
    markChatgptOffered();
    expect(chatgptOfferMade()).toBe(true);
  });

  it("persists dismissed explicit scopes across reloads and drops the oldest entry past MAX_DISMISSED_EXPLICIT_SCOPES", () => {
    const kept = fakeStorage();
    const firstScope = explicitOfferScope("shop-a", "buddy", "msg-0");
    for (let i = 0; i <= MAX_DISMISSED_EXPLICIT_SCOPES; i += 1) {
      dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", `msg-${i}`));
    }
    const lastScope = explicitOfferScope("shop-a", "buddy", `msg-${MAX_DISMISSED_EXPLICIT_SCOPES}`);
    expect(isExplicitChatgptOfferDismissed(firstScope)).toBe(false);
    expect(isExplicitChatgptOfferDismissed(lastScope)).toBe(true);
    expect(JSON.parse(kept.get("manut.chatgptOffer.dismissed")!)).toHaveLength(MAX_DISMISSED_EXPLICIT_SCOPES);

    // Simulated reload reads persisted dismissals back from localStorage.
    resetChatgptOfferForTests();
    expect(isExplicitChatgptOfferDismissed(firstScope)).toBe(false);
    expect(isExplicitChatgptOfferDismissed(lastScope)).toBe(true);
  });
  it("caps persisted pre-hydration pending explicit dismissals at MAX_PENDING_EXPLICIT_SCOPES, drops oldest, and stores no raw text or local-N ids", () => {
    const kept = fakeStorage();
    for (let i = 0; i <= MAX_PENDING_EXPLICIT_SCOPES; i += 1) {
      dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", `local-${i + 1}`), true, {
        shop: "shop-a",
        chat: "buddy",
        text: `Import ChatGPT batch ${i}`,
        at: 1000 + i,
      });
    }
    const raw = kept.get("manut.chatgptOffer.pendingExplicit")!;
    expect(JSON.parse(raw)).toHaveLength(MAX_PENDING_EXPLICIT_SCOPES);
    expect(raw).not.toContain("local-");
    expect(raw).not.toContain("Import ChatGPT batch");

    // Simulate reload before chat.opened: oldest (batch 0) dropped, newest (batch MAX) reconciles to durable id.
    resetChatgptOfferForTests();
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "srv-0", role: "user", text: "Import ChatGPT batch 0", ts: 1000 },
      { id: "srv-last", role: "user", text: `Import ChatGPT batch ${MAX_PENDING_EXPLICIT_SCOPES}`, ts: 1000 + MAX_PENDING_EXPLICIT_SCOPES },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "srv-0"))).toBe(false);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "srv-last"))).toBe(true);
  });

  it("handles repeated identical requests, paginated tail fallback, and malformed/duplicate pending entries safely", () => {
    const kept = fakeStorage();
    // Pre-seed malformed entries plus a valid duplicate pair to verify validation and deduplication on read.
    kept.set(
      "manut.chatgptOffer.pendingExplicit",
      JSON.stringify([
        { shop: "shop-a", chat: "buddy", hash: "bad-no-anchor", at: 1000 },
        { shop: "shop-a", chat: "buddy", hash: "bad-occ", at: 1000, afterDurableId: null, occurrenceAfter: -1 },
        { shop: "shop-a", chat: "buddy", hash: "bad-ephemeral-anchor", at: 1000, afterDurableId: "local-1", occurrenceAfter: 0 },
      ]),
    );
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-ignore", role: "user", text: "Import my ChatGPT chats", ts: 1000 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-ignore"))).toBe(false);

    // 1. Repeated identical request after an earlier durable identical request (msg-1 + local-1 within 120s).
    const afterDurableItems: ChatItem[] = [
      { kind: "user", id: "msg-1", ts: 1000, text: "Import my ChatGPT chats" },
      { kind: "user", id: "local-1", ts: 1010, text: "Import my ChatGPT chats" },
    ];
    const latestAfterDurable = latestChatUserMessage(afterDurableItems);
    expect(latestAfterDurable?.afterDurableId).toBe("msg-1");
    expect(latestAfterDurable?.occurrenceAfter).toBe(0);
    // Dismissing twice deduplicates identical pending entries.
    for (let k = 0; k < 2; k += 1) {
      dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-1"), true, {
        shop: "shop-a",
        chat: "buddy",
        text: latestAfterDurable!.sent,
        at: latestAfterDurable!.ts,
        afterDurableId: latestAfterDurable!.afterDurableId,
        occurrenceAfter: latestAfterDurable!.occurrenceAfter,
      });
    }
    expect(JSON.parse(kept.get("manut.chatgptOffer.pendingExplicit")!)).toHaveLength(1);

    resetChatgptOfferForTests();
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: 1000 },
      { id: "msg-2", role: "user", text: "Import my ChatGPT chats", ts: 1010 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-2"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-1"))).toBe(false);

    // 2. Paginated tail fallback when afterDurableId scrolled off: picks closest non-dismissed match (ties -> newest).
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-9"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: "Import my ChatGPT chats",
      at: 2010,
      afterDurableId: "msg-scrolled-off",
      occurrenceAfter: 0,
    });
    resetChatgptOfferForTests();
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-20", role: "user", text: "Import my ChatGPT chats", ts: 2005 },
      { id: "msg-21", role: "user", text: "Import my ChatGPT chats", ts: 2015 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-21"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-20"))).toBe(false);
  });

  it("keeps occurrenceAfter and candidate filtering consistent when two unhydrated identical requests are >120s apart", () => {
    fakeStorage();
    const twoFarApart: ChatItem[] = [
      { kind: "user", id: "local-1", ts: 100, text: "Import my ChatGPT chats" },
      { kind: "user", id: "local-2", ts: 300, text: "Import my ChatGPT chats" },
    ];

    // 1. chatLoaded = true: anchored at start of chat (""), occurrenceAfter = 1 (all preceding ephemeral same-hash).
    const loadedLatest = latestChatUserMessage(twoFarApart);
    expect(loadedLatest?.afterDurableId).toBe("");
    expect(loadedLatest?.occurrenceAfter).toBe(1);
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-2"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: loadedLatest!.sent,
      at: loadedLatest!.ts,
      afterDurableId: loadedLatest!.afterDurableId,
      occurrenceAfter: loadedLatest!.occurrenceAfter,
    });
    resetChatgptOfferForTests();
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: 100 },
      { id: "msg-2", role: "user", text: "Import my ChatGPT chats", ts: 300 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-2"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-1"))).toBe(false);

    // 2. chatLoaded = false: unanchored (null), occurrenceAfter counts only within ±120s (0).
    const kept2 = fakeStorage();
    resetChatgptOfferForTests();
    const unloadedLatest = latestChatUserMessage(twoFarApart, false);
    expect(unloadedLatest?.afterDurableId).toBeNull();
    expect(unloadedLatest?.occurrenceAfter).toBe(0);
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-2"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: unloadedLatest!.sent,
      at: unloadedLatest!.ts,
      afterDurableId: unloadedLatest!.afterDurableId,
      occurrenceAfter: unloadedLatest!.occurrenceAfter,
    });
    expect(JSON.parse(kept2.get("manut.chatgptOffer.pendingExplicit")!)).toHaveLength(1);
    resetChatgptOfferForTests();
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-0", role: "user", text: "Import my ChatGPT chats", ts: 10 },
      { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: 100 },
      { id: "msg-2", role: "user", text: "Import my ChatGPT chats", ts: 300 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-2"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-1"))).toBe(false);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-0"))).toBe(false);

    // 3. After durable anchor msg-0: anchored to "msg-0", occurrenceAfter = 1 even when >120s apart.
    fakeStorage();
    resetChatgptOfferForTests();
    const anchoredLatest = latestChatUserMessage([
      { kind: "user", id: "msg-0", ts: 10, text: "Import my ChatGPT chats" },
      ...twoFarApart,
    ]);
    expect(anchoredLatest?.afterDurableId).toBe("msg-0");
    expect(anchoredLatest?.occurrenceAfter).toBe(1);
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-2"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: anchoredLatest!.sent,
      at: anchoredLatest!.ts,
      afterDurableId: anchoredLatest!.afterDurableId,
      occurrenceAfter: anchoredLatest!.occurrenceAfter,
    });
    resetChatgptOfferForTests();
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-0", role: "user", text: "Import my ChatGPT chats", ts: 10 },
      { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: 100 },
      { id: "msg-2", role: "user", text: "Import my ChatGPT chats", ts: 300 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-2"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-1"))).toBe(false);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-0"))).toBe(false);
  });

  it("matches unloaded-chat dismissals from the tail even when an earlier unloaded durable message precedes them", () => {
    fakeStorage();
    // Unloaded earlier durable msg-0 (t=10, outside ±120s window) + local-1 (t=300), dismissing local-1.
    const latest = latestChatUserMessage([{ kind: "user", id: "local-1", ts: 300, text: "Import my ChatGPT chats" }], false);
    expect(latest?.afterDurableId).toBeNull();
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-1"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: latest!.sent,
      at: latest!.ts,
      afterDurableId: latest!.afterDurableId,
      occurrenceAfter: latest!.occurrenceAfter,
    });
    resetChatgptOfferForTests();
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-0", role: "user", text: "Import my ChatGPT chats", ts: 10 },
      { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: 300 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-1"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-0"))).toBe(false);

    // Dismiss local-1 (t=300), note a subsequent send local-2, then undo local-2 on drop -> msg-1 still matches cleanly despite unloaded msg-0 (t=10).
    fakeStorage();
    resetChatgptOfferForTests();
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-1"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: "Import my ChatGPT chats",
      at: 300,
      afterDurableId: null,
      occurrenceAfter: 0,
    });
    noteLocalSendAfterPendingExplicit("shop-a", "buddy", "local-2", "Import my ChatGPT chats");
    undoLocalSendAfterPendingExplicit("local-2");
    resetChatgptOfferForTests();
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-0", role: "user", text: "Import my ChatGPT chats", ts: 10 },
      { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: 300 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-1"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-0"))).toBe(false);

    // Fallback when another device appended a much newer identical message after reload so tail index is outside ±120s.
    fakeStorage();
    resetChatgptOfferForTests();
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-1"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: "Import my ChatGPT chats",
      at: 105,
      afterDurableId: null,
      occurrenceAfter: 0,
    });
    resetChatgptOfferForTests();
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: 105 },
      { id: "msg-other-device", role: "user", text: "Import my ChatGPT chats", ts: 500 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-1"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-other-device"))).toBe(false);
  });

  it("retains pending fingerprint when persisting manut.chatgptOffer.dismissed fails so recovery succeeds after restart", () => {
    const m = new Map<string, string>();
    let failDismissedWrite = false;
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (failDismissedWrite && k === "manut.chatgptOffer.dismissed") throw new Error("QuotaExceededError");
        m.set(k, v);
      },
      removeItem: (k: string) => {
        m.delete(k);
      },
    });

    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-1"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: "Import my ChatGPT chats",
      at: 100,
      afterDurableId: "",
      occurrenceAfter: 0,
      uncertainBefore: 0,
    });
    expect(m.get("manut.chatgptOffer.pendingExplicit")).toBeDefined();

    // Simulate reload where persisting manut.chatgptOffer.dismissed throws while pendingExplicit writes still work.
    resetChatgptOfferForTests();
    failDismissedWrite = true;
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: 100 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-1"))).toBe(true);
    expect(m.get("manut.chatgptOffer.dismissed")).toBeUndefined();
    expect(JSON.parse(m.get("manut.chatgptOffer.pendingExplicit") ?? "[]")).toHaveLength(1);

    // Next restart with storage healthy recovers from the retained pending fingerprint and clears pendingExplicit.
    failDismissedWrite = false;
    resetChatgptOfferForTests();
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: 100 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-1"))).toBe(true);
    expect(JSON.parse(m.get("manut.chatgptOffer.dismissed")!)).toContain(explicitOfferScope("shop-a", "buddy", "msg-1"));
    expect(m.get("manut.chatgptOffer.pendingExplicit")).toBeUndefined();
  });

  it("binds a kept pending fingerprint to its original target scope on storage failure so a second identical message within 120s is never dismissed", () => {
    const m = new Map<string, string>();
    let failDismissedWrite = false;
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (failDismissedWrite && k === "manut.chatgptOffer.dismissed") throw new Error("QuotaExceededError");
        m.set(k, v);
      },
      removeItem: (k: string) => {
        m.delete(k);
      },
    });

    // Unanchored pending dismissal for local-1 (ts=100).
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-1"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: "Import my ChatGPT chats",
      at: 100,
      afterDurableId: null,
      occurrenceAfter: 0,
    });
    // First hydration fails writing manut.chatgptOffer.dismissed: msg-1 is dismissed in memory and pending fingerprint stays bound to msg-1.
    failDismissedWrite = true;
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: 100 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-1"))).toBe(true);
    expect(JSON.parse(m.get("manut.chatgptOffer.pendingExplicit") ?? "[]")).toHaveLength(1);

    // Same run: a second identical message msg-2 arrives within 120s and storage recovers. The kept fingerprint MUST persist msg-1 only, never msg-2.
    failDismissedWrite = false;
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: 100 },
      { id: "msg-2", role: "user", text: "Import my ChatGPT chats", ts: 110 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-1"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-2"))).toBe(false);
    expect(JSON.parse(m.get("manut.chatgptOffer.dismissed")!)).toEqual([explicitOfferScope("shop-a", "buddy", "msg-1")]);
    expect(m.get("manut.chatgptOffer.pendingExplicit")).toBeUndefined();
  });

  it("persists boundScope across restart on storage failure so another device's identical message within 120s is never dismissed", () => {
    const m = new Map<string, string>();
    let failDismissedWrite = false;
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (failDismissedWrite && k === "manut.chatgptOffer.dismissed") throw new Error("QuotaExceededError");
        m.set(k, v);
      },
      removeItem: (k: string) => {
        m.delete(k);
      },
    });

    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-1"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: "Import my ChatGPT chats",
      at: 100,
      afterDurableId: null,
      occurrenceAfter: 0,
    });
    // Hydration fails writing manut.chatgptOffer.dismissed: boundScope must be persisted on the pending entry.
    failDismissedWrite = true;
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: 100 },
    ]);
    expect(JSON.parse(m.get("manut.chatgptOffer.pendingExplicit") ?? "[]")).toHaveLength(1);

    // Full restart clears in-memory pendingRetryTarget; another device appends msg-2 within 120s before storage recovers.
    resetChatgptOfferForTests();
    failDismissedWrite = false;
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: 100 },
      { id: "msg-2", role: "user", text: "Import my ChatGPT chats", ts: 110 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-1"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-2"))).toBe(false);
    expect(JSON.parse(m.get("manut.chatgptOffer.dismissed")!)).toEqual([explicitOfferScope("shop-a", "buddy", "msg-1")]);
    expect(m.get("manut.chatgptOffer.pendingExplicit")).toBeUndefined();
  });

  it("rejects and retires an ambiguous unanchored pending dismissal when another device appends an identical message within 120s", () => {
    const kept = fakeStorage();
    // Unloaded chat: dismiss local-1 (at=100, afterCount=0), then another device appends msg-2 (ts=130) within 120s.
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-1"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: "Import my ChatGPT chats",
      at: 100,
      afterDurableId: null,
      occurrenceAfter: 0,
    });
    resetChatgptOfferForTests();
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: 101 },
      { id: "msg-2", role: "user", text: "Import my ChatGPT chats", ts: 130 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-2"))).toBe(false);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-1"))).toBe(false);
    expect(kept.get("manut.chatgptOffer.pendingExplicit")).toBeUndefined();

    // Unambiguous local afterCount = 1 with [msg-1(101), msg-2(110)] still dismisses msg-1 only and leaves msg-2 undismissed.
    const kept2 = fakeStorage();
    resetChatgptOfferForTests();
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-1"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: "Import my ChatGPT chats",
      at: 100,
      afterDurableId: null,
      occurrenceAfter: 0,
    });
    noteLocalSendAfterPendingExplicit("shop-a", "buddy", "local-2", "Import my ChatGPT chats");
    resetChatgptOfferForTests();
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: 101 },
      { id: "msg-2", role: "user", text: "Import my ChatGPT chats", ts: 110 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-1"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-2"))).toBe(false);
    expect(kept2.get("manut.chatgptOffer.pendingExplicit")).toBeUndefined();
  });

  it("preserves unloaded dismissal of the second local identical send (occurrenceAfter=1), rejects extra earlier msg-0 inside 120s, and validates boundScope on read", () => {
    // 1. Two identical sends from this device in an unloaded chat -> dismiss local-2 (occurrenceAfter=1, afterCount=0) -> msg-2 stays dismissed.
    const kept = fakeStorage();
    const latest = latestChatUserMessage(
      [
        { kind: "user", id: "local-1", ts: 100, text: "Import my ChatGPT chats" },
        { kind: "user", id: "local-2", ts: 110, text: "Import my ChatGPT chats" },
      ],
      false,
    );
    expect(latest?.afterDurableId).toBeNull();
    expect(latest?.occurrenceAfter).toBe(1);
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-2"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: latest!.sent,
      at: latest!.ts,
      afterDurableId: latest!.afterDurableId,
      occurrenceAfter: latest!.occurrenceAfter,
    });
    resetChatgptOfferForTests();
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: 100 },
      { id: "msg-2", role: "user", text: "Import my ChatGPT chats", ts: 110 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-2"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-1"))).toBe(false);
    expect(kept.get("manut.chatgptOffer.pendingExplicit")).toBeUndefined();

    // 2. Extra earlier unloaded msg-0 inside 120s window (3 messages > 1 + 0 + 1) -> ambiguous -> retired without dismissing.
    const kept2 = fakeStorage();
    resetChatgptOfferForTests();
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-2"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: "Import my ChatGPT chats",
      at: 110,
      afterDurableId: null,
      occurrenceAfter: 1,
    });
    resetChatgptOfferForTests();
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-0", role: "user", text: "Import my ChatGPT chats", ts: 100 },
      { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: 105 },
      { id: "msg-2", role: "user", text: "Import my ChatGPT chats", ts: 110 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-2"))).toBe(false);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-1"))).toBe(false);
    expect(kept2.get("manut.chatgptOffer.pendingExplicit")).toBeUndefined();

    // 3. Malformed boundScope values in localStorage (wrong prefix, empty id, ephemeral local-N id) are stripped on read so normal matching runs.
    const kept3 = fakeStorage();
    resetChatgptOfferForTests();
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-1"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: "Import my ChatGPT chats",
      at: 100,
      afterDurableId: "",
      occurrenceAfter: 0,
      uncertainBefore: 0,
    });
    const validHash = JSON.parse(kept3.get("manut.chatgptOffer.pendingExplicit")!)[0].hash as string;
    for (const badBound of ["other-shop:buddy:msg-evil", "shop-a:buddy:", "shop-a:buddy:local-9"]) {
      const m = fakeStorage();
      resetChatgptOfferForTests();
      m.set(
        "manut.chatgptOffer.pendingExplicit",
        JSON.stringify([
          { shop: "shop-a", chat: "buddy", hash: validHash, at: 100, afterDurableId: "", occurrenceAfter: 0, afterCount: 0, boundScope: badBound },
        ]),
      );
      reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
        { id: "msg-real", role: "user", text: "Import my ChatGPT chats", ts: 100 },
      ]);
      expect(isExplicitChatgptOfferDismissed(badBound), badBound).toBe(false);
      expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-real")), badBound).toBe(true);
    }
  });

  it("binds boundScope inside reconcileExplicitChatgptOfferId when persisting manut.chatgptOffer.dismissed fails", () => {
    const m = new Map<string, string>();
    let failDismissedWrite = false;
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (failDismissedWrite && k === "manut.chatgptOffer.dismissed") throw new Error("QuotaExceededError");
        m.set(k, v);
      },
      removeItem: (k: string) => {
        m.delete(k);
      },
    });

    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-1"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: "Import my ChatGPT chats",
      at: 100,
      afterDurableId: null,
      occurrenceAfter: 0,
    });
    failDismissedWrite = true;
    reconcileExplicitChatgptOfferId("shop-a", "buddy", "local-1", "msg-1");
    const saved = JSON.parse(m.get("manut.chatgptOffer.pendingExplicit") ?? "[]");
    expect(saved).toHaveLength(1);
    expect(saved[0].boundScope).toBe(explicitOfferScope("shop-a", "buddy", "msg-1"));

    // After restart with storage healthy and a second identical message msg-2 within 120s, ONLY msg-1 is persisted.
    resetChatgptOfferForTests();
    failDismissedWrite = false;
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: 100 },
      { id: "msg-2", role: "user", text: "Import my ChatGPT chats", ts: 110 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-1"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-2"))).toBe(false);
    expect(m.get("manut.chatgptOffer.pendingExplicit")).toBeUndefined();
  });

  it("tracks afterInWindowCount separately so an out-of-window local send does not mask an in-window other-device append", () => {
    // CodeRabbit exact 5-step trace:
    // 1. Local A at t=100 dismissed (afterCount=0, afterInWindowCount=0)
    // 2. Other device sends B at t=110 (in-window, unknown locally)
    // 3. Local sends C at t=221 (>120s after t=100 -> afterCount=1, afterInWindowCount=0)
    // 4. Hydration returns [A(100), B(110), C(221)] -> 2 in-window messages > 1 + 0 + 0 -> retired, B NOT dismissed!
    const kept = fakeStorage();
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-a"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: "Import my ChatGPT chats",
      at: 100,
      afterDurableId: null,
      occurrenceAfter: 0,
    });
    noteLocalSendAfterPendingExplicit("shop-a", "buddy", "local-c", "Import my ChatGPT chats", 221);
    resetChatgptOfferForTests();
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-a", role: "user", text: "Import my ChatGPT chats", ts: 100 },
      { id: "msg-b", role: "user", text: "Import my ChatGPT chats", ts: 110 },
      { id: "msg-c", role: "user", text: "Import my ChatGPT chats", ts: 221 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-b"))).toBe(false);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-a"))).toBe(false);
    expect(kept.get("manut.chatgptOffer.pendingExplicit")).toBeUndefined();

    // Existing local in-window case: A(100) dismissed, local B(110) sent (afterCount=1, afterInWindowCount=1) -> msg-1 dismissed unambiguously.
    const kept2 = fakeStorage();
    resetChatgptOfferForTests();
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-1"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: "Import my ChatGPT chats",
      at: 100,
      afterDurableId: null,
      occurrenceAfter: 0,
    });
    noteLocalSendAfterPendingExplicit("shop-a", "buddy", "local-2", "Import my ChatGPT chats", 110);
    resetChatgptOfferForTests();
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: 101 },
      { id: "msg-2", role: "user", text: "Import my ChatGPT chats", ts: 110 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-1"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-2"))).toBe(false);
    expect(kept2.get("manut.chatgptOffer.pendingExplicit")).toBeUndefined();
  });

  it("uses uncertainBefore interval safely: matches single eligible candidate, retires ambiguous >1 candidates under clock skew, and allows already-dismissed or out-of-window predecessors", () => {
    const prompt = "Import my ChatGPT chats";

    // 1. Only B delivered under +50s server clock skew (A was steerUnknown and never reached server) -> B stays dismissed after restart.
    const kept1 = fakeStorage();
    const latest1 = latestChatUserMessage(
      [
        { kind: "user", id: "local-a", ts: 100, text: prompt, held: true, steerUnknown: true },
        { kind: "user", id: "local-b", ts: 130, text: prompt },
      ],
      true,
    );
    expect(latest1?.afterDurableId).toBe("");
    expect(latest1?.occurrenceAfter).toBe(0);
    expect(latest1?.uncertainBefore).toBe(1);
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-b"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: prompt,
      at: 130,
      afterDurableId: latest1!.afterDurableId,
      occurrenceAfter: latest1!.occurrenceAfter,
      uncertainBefore: latest1!.uncertainBefore,
    });
    resetChatgptOfferForTests();
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [{ id: "msg-b", role: "user", text: prompt, ts: 180 }]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-b"))).toBe(true);
    expect(kept1.get("manut.chatgptOffer.pendingExplicit")).toBeUndefined();

    // 2. Fix 3 (PRRT_kwDOV4SctM7HX0NE): +50s server clock skew with both A(150) and B(180) undismissed in window ->
    //    retired as ambiguous, NEITHER A nor B is falsely dismissed, and pendingExplicit is emptied.
    const kept2 = fakeStorage();
    resetChatgptOfferForTests();
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-b"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: prompt,
      at: 130,
      afterDurableId: "",
      occurrenceAfter: 0,
      uncertainBefore: 1,
    });
    resetChatgptOfferForTests();
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-a", role: "user", text: prompt, ts: 150 },
      { id: "msg-b", role: "user", text: prompt, ts: 180 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-a"))).toBe(false);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-b"))).toBe(false);
    expect(kept2.get("manut.chatgptOffer.pendingExplicit")).toBeUndefined();

    // 3. A already dismissed -> only B is eligible in [0..1] -> B IS dismissed.
    const kept3 = fakeStorage();
    resetChatgptOfferForTests();
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "msg-a"), false);
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-b"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: prompt,
      at: 130,
      afterDurableId: "",
      occurrenceAfter: 0,
      uncertainBefore: 1,
    });
    resetChatgptOfferForTests();
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-a", role: "user", text: prompt, ts: 150 },
      { id: "msg-b", role: "user", text: prompt, ts: 180 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-b"))).toBe(true);
    expect(kept3.get("manut.chatgptOffer.pendingExplicit")).toBeUndefined();

    // 4. A outside ±120s window ([A(100), B(300)], B at 300) -> only B is eligible -> B IS dismissed, A is NOT dismissed.
    const kept4 = fakeStorage();
    resetChatgptOfferForTests();
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-b"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: prompt,
      at: 300,
      afterDurableId: "",
      occurrenceAfter: 0,
      uncertainBefore: 1,
    });
    resetChatgptOfferForTests();
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-a", role: "user", text: prompt, ts: 100 },
      { id: "msg-b", role: "user", text: prompt, ts: 300 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-b"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-a"))).toBe(false);
    expect(kept4.get("manut.chatgptOffer.pendingExplicit")).toBeUndefined();
  });

  it("validates malformed uncertainBefore on read, skips self-counting on resend, and preserves already-bound boundScope on resend handoff", async () => {
    const { promoteHeldExplicitDismissalToPending } = await import("./offer");
    const prompt = "Import my ChatGPT chats";

    // 1. Malformed uncertainBefore (-1, 1.5, "1", null) entries are dropped on read; >0 on unanchored normalizes to 0.
    const validHashStore = fakeStorage();
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-h"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: prompt,
      at: 100,
      afterDurableId: "",
      occurrenceAfter: 0,
    });
    const validHash = JSON.parse(validHashStore.get("manut.chatgptOffer.pendingExplicit")!)[0].hash as string;

    const m1 = fakeStorage();
    resetChatgptOfferForTests();
    m1.set(
      "manut.chatgptOffer.pendingExplicit",
      JSON.stringify([
        { shop: "shop-a", chat: "buddy", hash: validHash, at: 100, afterDurableId: "", occurrenceAfter: 0, uncertainBefore: -1, afterCount: 0, afterInWindowCount: 0 },
        { shop: "shop-a", chat: "buddy", hash: validHash, at: 100, afterDurableId: "", occurrenceAfter: 0, uncertainBefore: 1.5, afterCount: 0, afterInWindowCount: 0 },
        { shop: "shop-a", chat: "buddy", hash: validHash, at: 100, afterDurableId: "", occurrenceAfter: 0, uncertainBefore: "1", afterCount: 0, afterInWindowCount: 0 },
        { shop: "shop-a", chat: "buddy", hash: validHash, at: 100, afterDurableId: "", occurrenceAfter: 0, uncertainBefore: null, afterCount: 0, afterInWindowCount: 0 },
        { shop: "shop-a", chat: "buddy", hash: validHash, at: 100, afterDurableId: null, occurrenceAfter: 0, uncertainBefore: 2, afterCount: 0, afterInWindowCount: 0 },
      ]),
    );
    // Trigger readPendingExplicit via noteLocalSendAfterPendingExplicit (different chat keeps entries intact while validating):
    // Reconcile against unrelated message to keep unanchored entry, or verify directly by reconciling [msg-1(100)].
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-1", role: "user", text: prompt, ts: 100 },
      { id: "msg-2", role: "user", text: prompt, ts: 105 },
    ]);
    // All 4 malformed entries were dropped on read; the 5th unanchored entry ignored its `uncertainBefore` on read and
    // retired because 2 in-window messages exceeded its unanchored budget (1 + 0 + 0), dismissing neither.
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-1"))).toBe(false);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-2"))).toBe(false);
    expect(m1.get("manut.chatgptOffer.pendingExplicit")).toBeUndefined();

    // 2. Own-entry skip: calling noteLocalSendAfterPendingExplicit for a localId whose own unanchored entry is in storage
    //    must NOT increment its own afterCount.
    const m2 = fakeStorage();
    resetChatgptOfferForTests();
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-self"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: prompt,
      at: 100,
      afterDurableId: null,
      occurrenceAfter: 0,
    });
    noteLocalSendAfterPendingExplicit("shop-a", "buddy", "local-self", prompt, 120);
    const savedSelf = JSON.parse(m2.get("manut.chatgptOffer.pendingExplicit") ?? "[]");
    expect(savedSelf).toHaveLength(1);
    expect(savedSelf[0].afterCount).toBe(0);

    // 3. Bound early return: resend handoff leaves an already-bound boundScope entry untouched.
    const m3 = new Map<string, string>();
    let failDismissed = false;
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => m3.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (failDismissed && k === "manut.chatgptOffer.dismissed") throw new Error("QuotaExceededError");
        m3.set(k, v);
      },
      removeItem: (k: string) => {
        m3.delete(k);
      },
    });
    resetChatgptOfferForTests();
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-bound"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: prompt,
      at: 100,
      afterDurableId: "",
      occurrenceAfter: 0,
    });
    failDismissed = true;
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [{ id: "msg-bound", role: "user", text: prompt, ts: 101 }]);
    const beforeResend = JSON.parse(m3.get("manut.chatgptOffer.pendingExplicit") ?? "[]");
    expect(beforeResend).toHaveLength(1);
    expect(beforeResend[0].boundScope).toBe(explicitOfferScope("shop-a", "buddy", "msg-bound"));

    promoteHeldExplicitDismissalToPending("local-bound", {
      afterDurableId: "",
      occurrenceAfter: 0,
      uncertainBefore: 0,
      at: 300,
      text: prompt,
    });
    const afterResend = JSON.parse(m3.get("manut.chatgptOffer.pendingExplicit") ?? "[]");
    expect(afterResend).toHaveLength(1);
    expect(afterResend[0].at).toBe(100);
    expect(afterResend[0].boundScope).toBe(explicitOfferScope("shop-a", "buddy", "msg-bound"));

    // 4. MAX_PENDING_ATTEMPTS_PER_LOCAL (10) cap: 11 preserveExisting attempts evict the oldest entry from storage too.
    const m4 = fakeStorage();
    resetChatgptOfferForTests();
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-cap11"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: prompt,
      at: 100,
      held: true,
    });
    for (let i = 0; i < 11; i += 1) {
      promoteHeldExplicitDismissalToPending(
        "local-cap11",
        { afterDurableId: "", occurrenceAfter: 0, uncertainBefore: 0, at: 100 + i * 200, text: prompt },
        { preserveExisting: i > 0 },
      );
    }
    const storedCap11 = JSON.parse(m4.get("manut.chatgptOffer.pendingExplicit") ?? "[]");
    expect(storedCap11).toHaveLength(10);
    expect(storedCap11[0].at).toBe(300);
    expect(storedCap11[9].at).toBe(2100);
  });

  it("preserves existing boundScope while appending a separate resend entry (and keeps boundScope on same-run reconcileExplicitChatgptOfferId)", async () => {
    const { promoteHeldExplicitDismissalToPending } = await import("./offer");
    const prompt = "Import my ChatGPT chats";

    // 1. Bound steerUnknown entry -> resend (preserveExisting: true) preserves boundScope AND appends separate resend entry
    //    (repeated notification is idempotent; uncertainBefore does NOT count already-bound entry) -> restart dismisses BOTH.
    const m = new Map<string, string>();
    let failDismissed = false;
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (failDismissed && k === "manut.chatgptOffer.dismissed") throw new Error("QuotaExceededError");
        m.set(k, v);
      },
      removeItem: (k: string) => {
        m.delete(k);
      },
    });
    resetChatgptOfferForTests();
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-b1"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: prompt,
      at: 100,
      afterDurableId: "",
      occurrenceAfter: 0,
    });
    failDismissed = true;
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [{ id: "msg-1", role: "user", text: prompt, ts: 101 }]);
    // Resend at t=300 anchored after durable msg-1:
    promoteHeldExplicitDismissalToPending(
      "local-b1",
      { afterDurableId: "msg-1", occurrenceAfter: 0, uncertainBefore: 0, at: 300, text: prompt },
      { preserveExisting: true },
    );
    // Repeated notification for the same resend attempt must be idempotent (no duplicate entry).
    promoteHeldExplicitDismissalToPending(
      "local-b1",
      { afterDurableId: "msg-1", occurrenceAfter: 0, uncertainBefore: 0, at: 300, text: prompt },
      { preserveExisting: true },
    );
    const saved = JSON.parse(m.get("manut.chatgptOffer.pendingExplicit") ?? "[]");
    expect(saved).toHaveLength(2);
    expect(saved[0].boundScope).toBe(explicitOfferScope("shop-a", "buddy", "msg-1"));
    expect(saved[1].at).toBe(300);
    expect(saved[1].afterDurableId).toBe("msg-1");
    expect(saved[1].uncertainBefore ?? 0).toBe(0);

    // Restart with storage healthy -> BOTH msg-1 (via boundScope) and msg-2 (via resend entry) are dismissed.
    resetChatgptOfferForTests();
    failDismissed = false;
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-1", role: "user", text: prompt, ts: 101 },
      { id: "msg-2", role: "user", text: prompt, ts: 301 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-1"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-2"))).toBe(true);
    expect(m.get("manut.chatgptOffer.pendingExplicit")).toBeUndefined();

    // 2. Same-run hydration of resent local-b2 -> msg-2 via reconcileExplicitChatgptOfferId while msg-1 is bound must NOT
    //    delete msg-1's boundScope entry so reconcilePendingExplicitChatgptOffers right after can retry persisting msg-1!
    m.clear();
    resetChatgptOfferForTests();
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-b2"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: prompt,
      at: 100,
      afterDurableId: "",
      occurrenceAfter: 0,
    });
    failDismissed = true;
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [{ id: "msg-1", role: "user", text: prompt, ts: 101 }]);
    promoteHeldExplicitDismissalToPending(
      "local-b2",
      { afterDurableId: "msg-1", occurrenceAfter: 0, uncertainBefore: 0, at: 300, text: prompt },
      { preserveExisting: true },
    );
    failDismissed = false;
    reconcileExplicitChatgptOfferId("shop-a", "buddy", "local-b2", "msg-2");
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-2"))).toBe(true);
    const leftForPending = JSON.parse(m.get("manut.chatgptOffer.pendingExplicit") ?? "[]");
    expect(leftForPending).toHaveLength(1);
    expect(leftForPending[0].boundScope).toBe(explicitOfferScope("shop-a", "buddy", "msg-1"));
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-1", role: "user", text: prompt, ts: 101 },
      { id: "msg-2", role: "user", text: prompt, ts: 301 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-1"))).toBe(true);
    expect(m.get("manut.chatgptOffer.pendingExplicit")).toBeUndefined();
  });

  it("tracks and rolls back afterCount/afterInWindowCount per retry attempt even when the retried request itself was not dismissed", async () => {
    const { discardLatestPendingAttempt } = await import("./offer");
    const prompt = "Import my ChatGPT chats";

    // (a) Unloaded chat: undismissed unknown C1 at t=100 precedes dismissed B at t=110; C retried as C2 at t=120
    //     (bumps B.afterCount -> 1), then C2 is discarded -> B.afterCount rolls back to 0 so [C1, B] dismisses B only.
    const m1 = fakeStorage();
    resetChatgptOfferForTests();
    noteLocalSendAfterPendingExplicit("shop-a", "buddy", "local-c", prompt, 100);
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-b"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: prompt,
      at: 110,
      afterDurableId: null,
      occurrenceAfter: 1,
    });
    noteLocalSendAfterPendingExplicit("shop-a", "buddy", "local-c", prompt, 120, { preserveExisting: true });
    expect(JSON.parse(m1.get("manut.chatgptOffer.pendingExplicit")!)[0].afterCount).toBe(1);
    discardLatestPendingAttempt("local-c");
    expect(JSON.parse(m1.get("manut.chatgptOffer.pendingExplicit")!)[0].afterCount).toBe(0);
    resetChatgptOfferForTests();
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-c1", role: "user", text: prompt, ts: 100 },
      { id: "msg-b", role: "user", text: prompt, ts: 110 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-b"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-c1"))).toBe(false);

    // (b) Unloaded chat: dismissed B at t=90, undismissed C1 at t=100 (B.afterCount=1), C2 resent at t=120 (B.afterCount=2).
    //     If both C1 and C2 reach history [B, C1, C2], B stays dismissed; if C2 is discarded, B.afterCount rolls back 2 -> 1!
    const m2 = fakeStorage();
    resetChatgptOfferForTests();
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-b"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: prompt,
      at: 90,
      afterDurableId: null,
      occurrenceAfter: 0,
    });
    noteLocalSendAfterPendingExplicit("shop-a", "buddy", "local-c", prompt, 100);
    noteLocalSendAfterPendingExplicit("shop-a", "buddy", "local-c", prompt, 120, { preserveExisting: true });
    const afterC2 = JSON.parse(m2.get("manut.chatgptOffer.pendingExplicit")!);
    expect(afterC2[0].afterCount).toBe(2);
    expect(afterC2[0].afterInWindowCount).toBe(2);

    // Reconciling a snapshot with [B, C1, C2] dismisses B only.
    const snapshotSaved = m2.get("manut.chatgptOffer.pendingExplicit")!;
    resetChatgptOfferForTests();
    reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
      { id: "msg-b", role: "user", text: prompt, ts: 90 },
      { id: "msg-c1", role: "user", text: prompt, ts: 100 },
      { id: "msg-c2", role: "user", text: prompt, ts: 120 },
    ]);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-b"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-c1"))).toBe(false);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-c2"))).toBe(false);

    // Now test C2 discarded -> B.afterCount rolls back from 2 to 1 (preserving C1's unknown contribution!).
    const m3 = fakeStorage();
    resetChatgptOfferForTests();
    expect(snapshotSaved).toBeTruthy();
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-b"), true, {
      shop: "shop-a",
      chat: "buddy",
      text: prompt,
      at: 90,
      afterDurableId: null,
      occurrenceAfter: 0,
    });
    noteLocalSendAfterPendingExplicit("shop-a", "buddy", "local-c", prompt, 100);
    noteLocalSendAfterPendingExplicit("shop-a", "buddy", "local-c", prompt, 120, { preserveExisting: true });
    discardLatestPendingAttempt("local-c");
    const afterDiscardC2 = JSON.parse(m3.get("manut.chatgptOffer.pendingExplicit")!);
    expect(afterDiscardC2[0].afterCount).toBe(1);
    expect(afterDiscardC2[0].afterInWindowCount).toBe(1);
  });

  it("protects boundScope entries across cap eviction, reconcileExplicitChatgptOfferId failure, undo, and demote", async () => {
    const { promoteHeldExplicitDismissalToPending, demotePendingExplicitToHeld, undoLocalSendAfterPendingExplicit } =
      await import("./offer");
    const prompt = "Import my ChatGPT chats";

    const stubFailingDismissed = () => {
      const m = new Map<string, string>();
      let failDismissed = false;
      vi.stubGlobal("localStorage", {
        getItem: (k: string) => m.get(k) ?? null,
        setItem: (k: string, v: string) => {
          if (failDismissed && k === "manut.chatgptOffer.dismissed") throw new Error("QuotaExceededError");
          m.set(k, v);
        },
        removeItem: (k: string) => {
          m.delete(k);
        },
      });
      return { m, setFail: (v: boolean) => (failDismissed = v) };
    };

    // 1. MAX_PENDING_ATTEMPTS_PER_LOCAL (10) cap eviction skips bound entries and evicts oldest unbound entry instead.
    {
      const { m, setFail } = stubFailingDismissed();
      resetChatgptOfferForTests();
      dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-cap-b"), true, {
        shop: "shop-a",
        chat: "buddy",
        text: prompt,
        at: 100,
        afterDurableId: "",
        occurrenceAfter: 0,
      });
      setFail(true);
      reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [{ id: "msg-cap-bound", role: "user", text: prompt, ts: 101 }]);
      for (let i = 1; i <= 10; i += 1) {
        promoteHeldExplicitDismissalToPending(
          "local-cap-b",
          { afterDurableId: "msg-cap-bound", occurrenceAfter: 0, uncertainBefore: 0, at: 100 + i * 200, text: prompt },
          { preserveExisting: true },
        );
      }
      const saved = JSON.parse(m.get("manut.chatgptOffer.pendingExplicit") ?? "[]");
      expect(saved).toHaveLength(10);
      expect(saved[0].boundScope).toBe(explicitOfferScope("shop-a", "buddy", "msg-cap-bound"));
      // Attempt i=1 (at=300, oldest unbound) was evicted; attempt i=2 (at=500) is now the oldest unbound kept.
      expect(saved[1].at).toBe(500);
      expect(saved[9].at).toBe(2100);
    }

    // 2. reconcileExplicitChatgptOfferId storage-failure path keeps older bound entry intact while binding latest entry.
    {
      const { m, setFail } = stubFailingDismissed();
      resetChatgptOfferForTests();
      dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-rec-b"), true, {
        shop: "shop-a",
        chat: "buddy",
        text: prompt,
        at: 100,
        afterDurableId: "",
        occurrenceAfter: 0,
      });
      setFail(true);
      reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [{ id: "msg-rec-1", role: "user", text: prompt, ts: 101 }]);
      promoteHeldExplicitDismissalToPending(
        "local-rec-b",
        { afterDurableId: "msg-rec-1", occurrenceAfter: 0, uncertainBefore: 0, at: 300, text: prompt },
        { preserveExisting: true },
      );
      reconcileExplicitChatgptOfferId("shop-a", "buddy", "local-rec-b", "msg-rec-2");
      const saved = JSON.parse(m.get("manut.chatgptOffer.pendingExplicit") ?? "[]");
      expect(saved).toHaveLength(2);
      expect(saved[0].boundScope).toBe(explicitOfferScope("shop-a", "buddy", "msg-rec-1"));
      expect(saved[1].boundScope).toBe(explicitOfferScope("shop-a", "buddy", "msg-rec-2"));

      // 2b. In-memory-only pendingRetryTarget (both dismissed AND pendingExplicit writes throw so boundScope is not persisted):
      //     reconcileExplicitChatgptOfferId failure path still preserves older entry via pendingRetryTarget.
      const mMem = new Map<string, string>();
      let failAllWrites = false;
      vi.stubGlobal("localStorage", {
        getItem: (k: string) => mMem.get(k) ?? null,
        setItem: (k: string, v: string) => {
          if (failAllWrites && (k === "manut.chatgptOffer.dismissed" || k === "manut.chatgptOffer.pendingExplicit")) {
            throw new Error("QuotaExceededError");
          }
          mMem.set(k, v);
        },
        removeItem: (k: string) => {
          mMem.delete(k);
        },
      });
      resetChatgptOfferForTests();
      dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", "local-mem-b"), true, {
        shop: "shop-a",
        chat: "buddy",
        text: prompt,
        at: 100,
        afterDurableId: "",
        occurrenceAfter: 0,
      });
      failAllWrites = true;
      reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [{ id: "msg-mem-1", role: "user", text: prompt, ts: 101 }]);
      promoteHeldExplicitDismissalToPending(
        "local-mem-b",
        { afterDurableId: "msg-mem-1", occurrenceAfter: 0, uncertainBefore: 0, at: 300, text: prompt },
        { preserveExisting: true },
      );
      reconcileExplicitChatgptOfferId("shop-a", "buddy", "local-mem-b", "msg-mem-2");
      // Storage recovers: reconcilePendingExplicitChatgptOffers persists BOTH msg-mem-1 (via in-memory pendingRetryTarget) and msg-mem-2.
      failAllWrites = false;
      reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [
        { id: "msg-mem-1", role: "user", text: prompt, ts: 101 },
        { id: "msg-mem-2", role: "user", text: prompt, ts: 301 },
      ]);
      expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-mem-1"))).toBe(true);
      expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", "buddy", "msg-mem-2"))).toBe(true);
      expect(mMem.get("manut.chatgptOffer.pendingExplicit")).toBeUndefined();
    }

    // 3. undoLocalSendAfterPendingExplicit and demotePendingExplicitToHeld both keep boundScope entries intact.
    for (const op of ["undo", "demote"] as const) {
      const { m, setFail } = stubFailingDismissed();
      resetChatgptOfferForTests();
      dismissExplicitChatgptOffer(explicitOfferScope("shop-a", "buddy", `local-${op}-b`), true, {
        shop: "shop-a",
        chat: "buddy",
        text: prompt,
        at: 100,
        afterDurableId: "",
        occurrenceAfter: 0,
      });
      setFail(true);
      reconcilePendingExplicitChatgptOffers("shop-a", "buddy", [{ id: `msg-${op}-1`, role: "user", text: prompt, ts: 101 }]);
      if (op === "undo") undoLocalSendAfterPendingExplicit(`local-${op}-b`);
      else demotePendingExplicitToHeld(`local-${op}-b`);
      const saved = JSON.parse(m.get("manut.chatgptOffer.pendingExplicit") ?? "[]");
      expect(saved, op).toHaveLength(1);
      expect(saved[0].boundScope, op).toBe(explicitOfferScope("shop-a", "buddy", `msg-${op}-1`));
    }
  });
});

describe("first result and explicit request detection", () => {
  const seedUser: ChatItem = { kind: "user", id: "seed-nam-0", ts: 100, text: "Seed question" };
  const seedReply: ChatItem = { kind: "assistant", id: "seed-nam-1", ts: 101, text: "Seed reply" };
  const liveUser: ChatItem = { kind: "user", id: "u-1", ts: 200, text: "Help me plan my week" };
  const liveReply: ChatItem = { kind: "assistant", id: "a-1", ts: 201, text: "Here is a plan for your week." };

  it("counts only a completed live assistant reply after a non-seeded user message", () => {
    expect(hasCompletedChatResult(undefined, false)).toBe(false);
    expect(hasCompletedChatResult([], false)).toBe(false);
    expect(hasCompletedChatResult([seedReply], false)).toBe(false);
    expect(hasCompletedChatResult([seedUser, seedReply], false)).toBe(false);
    expect(hasCompletedChatResult([liveUser, liveReply], true)).toBe(false);
    expect(hasCompletedChatResult([liveUser, { ...liveReply, partial: "stopped" }], false)).toBe(false);
    expect(hasCompletedChatResult([liveUser, { ...liveReply, watch: { name: "daily", ts: 201 } }], false)).toBe(false);
    expect(hasCompletedChatResult([{ ...liveUser, error: "offline" }, liveReply], false)).toBe(false);
    expect(hasCompletedChatResult([seedReply, liveUser, liveReply], false)).toBe(true);
  });

  it("guards against malformed messages missing string id or text without throwing", () => {
    const missingIdUser = { kind: "user", id: undefined, ts: 100, text: "Import my ChatGPT chats" } as unknown as ChatItem;
    const missingTextAssistant = { kind: "assistant", id: "a-missing", ts: 101, text: undefined } as unknown as ChatItem;
    expect(isEphemeralMessageId(undefined as unknown as string)).toBe(false);
    expect(hasCompletedChatResult([missingIdUser, liveReply], false)).toBe(false);
    expect(hasCompletedChatResult([liveUser, missingTextAssistant], false)).toBe(false);
    expect(latestChatUserMessage([missingIdUser])).toBeNull();
  });

  it("finds the newest non-seeded user message", () => {
    expect(latestChatUserMessage([seedUser, seedReply])).toBeNull();
    expect(latestChatUserMessage([seedUser, liveUser, liveReply])).toEqual({
      id: "u-1",
      text: "Help me plan my week",
      sent: "Help me plan my week",
      ts: 200,
      held: false,
      leaving: false,
      steerUnknown: false,
      afterDurableId: "",
      occurrenceAfter: 0,
      uncertainBefore: 0,
    });
  });

  it("matches explicit ChatGPT import requests across EN, TH, JA, KO, and ZH while rejecting negations and oversize input", () => {
    for (const q of [
      "Import my ChatGPT chats",
      "Can I bring over from ChatGPT?",
      "Help me export from chat gpt",
      "Move my chats from ChatGPT",
      "Transfer ChatGPT history here",
      "Upload my ChatGPT export",
      "Load ChatGPT conversations",
      "นำเข้าแชตจาก ChatGPT ให้หน่อย",
      "ChatGPT の履歴を取り込みたい",
      "ChatGPT 채팅 가져오기",
      "帮我导入 ChatGPT 聊天记录",
      "导入 ChatGPT 记录，不要删原件",
    ]) {
      expect(matchChatgptImportRequest(q), q).toBe(true);
    }

    const prefix = "Import my ChatGPT chats ";
    const atLimit = prefix + "a".repeat(MAX_CHATGPT_MATCH_CHARS - prefix.length);
    const overLimit = `${atLimit}a`;
    expect(atLimit.length).toBe(MAX_CHATGPT_MATCH_CHARS);
    expect(overLimit.length).toBe(MAX_CHATGPT_MATCH_CHARS + 1);
    expect(matchChatgptImportRequest(atLimit)).toBe(true);
    expect(matchChatgptImportRequest(overLimit)).toBe(false);

    for (const nope of [
      "",
      "Help me plan my week",
      "I used ChatGPT yesterday for ideas",
      "Move the ChatGPT draft into my notes",
      "Upload a ChatGPT screenshot to Slack",
      "Don't import my ChatGPT chats",
      "Don't export my ChatGPT chats",
      "I don't want to import my ChatGPT chats",
      "Do not bring over from ChatGPT",
      "ไม่ต้องนำเข้าแชตจาก ChatGPT",
      "ไม่ต้องส่งออก ChatGPT",
      "ChatGPT は取り込まないで",
      "ChatGPT のエクスポートはしない",
      "ChatGPT のインポートは不要",
      "ChatGPT の履歴は持ち込まないで",
      "ChatGPT에서 가져오지 마세요",
      "ChatGPT에서 내보내지 마세요",
      "ChatGPT 이전하지 마세요",
      "不要导入 ChatGPT 聊天记录",
      "不要 导入 ChatGPT 聊天记录",
      "不要导出 ChatGPT 记录",
      "不要 导出 ChatGPT 记录",
      "别导入 ChatGPT 记录",
      "别导出 ChatGPT",
      "别 导出 ChatGPT",
    ]) {
      expect(matchChatgptImportRequest(nope), nope).toBe(false);
    }
  });
});

describe("the inline offer and dialog views", () => {
  it("draws the inline offer non-modally in every supported language without touching the chat store", () => {
    const spy = vi.fn(() => {
      throw new Error("the store must stay shut");
    });
    setChatStoreForTests({ get: spy, heads: spy, put: spy, remove: spy });

    for (const lang of LANGS) {
      setLang(lang);
      const html = renderToString(<InlineOfferView trigger="first-result" onYes={() => {}} onNo={() => {}} />);
      expect(html, lang).not.toContain('aria-modal="true"');
      expect(html, lang).toContain('data-testid="gpt-inline-offer"');
      expect(html, lang).toContain('data-trigger="first-result"');
      expect(html, lang).toContain('data-testid="gpt-inline-yes"');
      expect(html, lang).toContain('data-testid="gpt-inline-no"');
      const text = words(html);
      expect(text, lang).toContain(DICT[lang]["gptoffer.title"]);
      expect(text, lang).toContain(DICT[lang]["gptoffer.promise"]);
      expect(text, lang).toContain(DICT[lang]["gptoffer.yes"]);
      expect(text, lang).toContain(DICT[lang]["gptoffer.no"]);
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it("asks one question in OfferView, says nothing is read until the file is chosen, and reads in every language", () => {
    setLang("en");
    const html = renderToString(<OfferView onYes={() => {}} onNo={() => {}} />);
    expect(html).toMatch(/role="dialog"[^>]*aria-modal="true"/);
    expect(words(html)).toContain("Coming from ChatGPT?");
    expect(words(html)).toContain("Nothing is read or uploaded until you choose your export file");
    expect(html).toContain('data-testid="gpt-offer-yes"');
    expect(html).toContain('data-testid="gpt-offer-no"');
    for (const lang of ["ja", "ko", "zh"] as const) {
      setLang(lang);
      expect(words(renderToString(<OfferView onYes={() => {}} onNo={() => {}} />))).not.toContain("Coming from ChatGPT?");
    }
    expect(Object.keys(DICT.en).filter((k) => k.startsWith("gptoffer."))).toHaveLength(5);
  });

  it("presses through to the right callback: Yes is Yes and Not now is No", () => {
    const onYes = vi.fn();
    const onNo = vi.fn();
    const tree = drawn(<OfferView onYes={onYes} onNo={onNo} />);
    byTestId(tree, "gpt-offer-no")?.props.onClick?.();
    expect(onNo).toHaveBeenCalledTimes(1);
    expect(onYes).not.toHaveBeenCalled();
    byTestId(tree, "gpt-offer-yes")?.props.onClick?.();
    expect(onYes).toHaveBeenCalledTimes(1);
  });

  it("is a dialog kind of its own that a later open replaces", () => {
    openChatgpt({ kind: "offer" });
    expect(chatgptOpen()?.kind).toBe("offer");
    openChatgpt({ kind: "import" });
    expect(chatgptOpen()?.kind).toBe("import");
  });

  it("reads nothing: drawing the offer never opens the chat store", () => {
    const spy = vi.fn(() => {
      throw new Error("the store must stay shut");
    });
    setChatStoreForTests({ get: spy, heads: spy, put: spy, remove: spy });
    renderToString(<OfferView onYes={() => {}} onNo={() => {}} />);
    expect(spy).not.toHaveBeenCalled();
  });
});
