// @vitest-environment jsdom
// Focused regression suite for UX G01 (#1110): skipping optional setup lands directly on Home with the composer focused
// and no modal obstruction; reloading and switching workspaces never re-prompt skipped or completed setup; optional setup
// stays reachable from Settings; and ChatGPT import is offered once inline after the first result or on explicit request
// with zero file access before selection and consent.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../app/App";
import { resetNewChat } from "../app/newChat";
import { Chat } from "../chat/Chat";
import { Chatgpt } from "../chatgpt/Chatgpt";
import {
  armChatgptOffer,
  claimChatgptAutoOffer,
  computePendingAnchor,
  dismissExplicitChatgptOffer,
  explicitOfferScope,
  isActiveChatgptAutoOffer,
  isExplicitChatgptOfferDismissed,
  recordLiveChatResult,
  resetChatgptOfferForTests,
} from "../chatgpt/offer";
import { closeChatgpt } from "../chatgpt/open";
import { setChatStoreForTests } from "../chatgpt/store";
import { DICT, LANGS, setLang } from "../i18n";
import { BUDDY } from "../lib/lead";
import { MockHost, MockRuntime } from "../runtime/mock";
import { HELPED_SHOP, OWN_SHOP } from "../runtime/mock/shops";
import { folderKey } from "../state/chatKeys";
import { applyOpened, emptyChat, hydratedLocalPairs } from "../state/helpers";
import { createStore, getStore, type MessageItem } from "../state/store";
import { FIRST_RUN_ASK_KEY, ONBOARDED_KEY, startFlow } from "./flow";
import { EMPTY_SHOP, SHOP_KEY } from "./shop";
import { ShopSettings } from "./ShopSettings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Drains pending microtasks and React passive effects deterministically without timers. */
async function drainMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

/** Waits deterministically for a store or DOM predicate via store subscription and MutationObserver (no fixed timer sleep loops). */
async function waitForState(check: () => boolean, label: string): Promise<void> {
  await drainMicrotasks();
  if (check()) return;
  const store = getStore();
  await act(async () => {
    await new Promise<void>((resolve, reject) => {
      let done = false;
      const tryFinish = () => {
        if (done || !check()) return;
        done = true;
        unsub();
        obs.disconnect();
        clearTimeout(deadline);
        resolve();
      };
      const unsub = store.subscribe(tryFinish);
      const obs = new MutationObserver(tryFinish);
      obs.observe(document.body, { childList: true, subtree: true, attributes: true });
      const deadline = setTimeout(() => {
        if (done) return;
        done = true;
        unsub();
        obs.disconnect();
        reject(new Error(`Timed out waiting for: ${label}`));
      }, 2000);
      queueMicrotask(tryFinish);
    });
  });
}

describe("UX G01 (#1110): skip optional setup and non-blocking inline ChatGPT import", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    setLang("en");
    localStorage.clear();
    resetChatgptOfferForTests();
    resetNewChat();
    closeChatgpt();
    setChatStoreForTests(null);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    const store = getStore();
    await store.actions.init();
    if (store.getState().shops.current !== OWN_SHOP) await store.actions.switchShop(OWN_SHOP);
    // Start from a clean fresh-run state on the shared desktop store.
    store.dispatch({ type: "ui.shop", shop: EMPTY_SHOP });
    store.dispatch({ type: "ui.firstRun", flow: startFlow("welcome", EMPTY_SHOP) });
    store.dispatch({ type: "ui.firstRunAsk", ask: null });
    store.dispatch({ type: "ui.hello", hello: null });
    store.dispatch({ type: "ui.page", page: "home" });
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    closeChatgpt();
    resetChatgptOfferForTests();
    resetNewChat();
    setChatStoreForTests(null);
    vi.restoreAllMocks();
    setLang("en");
  });

  it("fresh run -> Skip lands on Home with the composer focused, no modal obstruction, and no repeated prompt", async () => {
    const store = getStore();
    act(() => {
      root.render(<App />);
    });
    await waitForState(() => host.querySelector('[data-testid="frun-continue"]') !== null, "first-run welcome screen");

    // Welcome -> Name (required workspace setup) -> About (optional chips) -> Skip.
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="frun-continue"]')!.click();
    });
    expect(host.querySelector('[data-testid="first-run"]')?.getAttribute("data-screen")).toBe("name");
    expect(host.querySelector<HTMLButtonElement>('[data-testid="frun-next"]')?.disabled).toBe(true);

    act(() => {
      store.actions.firstRunDo({ type: "name", value: "Northlight Studio" });
    });
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="frun-next"]')!.click();
    });
    expect(host.querySelector('[data-testid="first-run"]')?.getAttribute("data-screen")).toBe("about");

    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="frun-skip"]')!.click();
    });
    await waitForState(
      () =>
        host.querySelector('[data-testid="first-run"]') === null &&
        host.querySelector('[data-testid="composer"]') !== null &&
        document.activeElement === host.querySelector('[data-testid="composer"]'),
      "Home composer focused after Skip",
    );

    // Lands directly on Home with the composer focused, zero modal dialogs, unobstructed, and no repeated prompt.
    expect(host.querySelector('[data-testid="first-run"]')).toBeNull();
    expect(host.querySelector('[data-testid="page-home"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="gpt-offer"]')).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(host.querySelector('[data-testid="first-run-ask"]')).toBeNull();
    expect(host.querySelector('[data-testid="nc-hello-asks"]')).toBeNull();
    const composer = host.querySelector<HTMLTextAreaElement>('[data-testid="composer"]');
    expect(composer).not.toBeNull();
    expect(composer?.closest("[inert]")).toBeNull();
    expect(document.activeElement).toBe(composer);

    // Persisted markers suppress re-prompts across reload and workspace switches, and arm the inline ChatGPT offer.
    expect(localStorage.getItem(ONBOARDED_KEY)).toBe("1");
    expect(localStorage.getItem(FIRST_RUN_ASK_KEY)).toBe("done");
    expect(localStorage.getItem("manut.chatgptOffer")).toBe("pending");
    expect(JSON.parse(localStorage.getItem(SHOP_KEY)!)).toMatchObject({ shop: "Northlight Studio", does: [], places: [] });

    // Switching workspaces never re-triggers setup or skipped prompts.
    await act(async () => {
      await store.actions.switchShop(HELPED_SHOP);
      await store.actions.switchShop(OWN_SHOP);
    });
    expect(host.querySelector('[data-testid="first-run"]')).toBeNull();
    expect(host.querySelector('[data-testid="first-run-ask"]')).toBeNull();
    expect(document.querySelector('[data-testid="gpt-offer"]')).toBeNull();
  });

  it("recovers cleanly when storage refuses Skip, restores focus to Skip, and succeeds on retry", async () => {
    const store = getStore();
    act(() => {
      root.render(<App />);
    });
    await waitForState(() => host.querySelector('[data-testid="frun-continue"]') !== null, "first-run welcome screen");

    act(() => {
      store.actions.firstRunDo({ type: "next" });
      store.actions.firstRunDo({ type: "name", value: "Northlight Studio" });
      store.actions.firstRunDo({ type: "next" });
    });

    const setSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    const skip = host.querySelector<HTMLButtonElement>('[data-testid="frun-skip"]')!;
    act(() => {
      skip.focus();
      skip.click();
    });
    await waitForState(
      () =>
        host.querySelector('[data-testid="frun-make-err"]') !== null &&
        document.activeElement === host.querySelector('[data-testid="frun-skip"]'),
      "storage error announced and focus restored to Skip",
    );

    // Error is announced, setup stays open, nothing was half-saved, and focus returns to Skip for keyboard retry.
    expect(host.querySelector('[data-testid="frun-make-err"]')?.textContent).toBe(DICT.en["onb.makeErr"]);
    expect(localStorage.getItem(ONBOARDED_KEY)).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('[data-testid="frun-skip"]'));

    setSpy.mockRestore();
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="frun-skip"]')!.click();
    });
    await waitForState(
      () =>
        host.querySelector('[data-testid="first-run"]') === null &&
        host.querySelector('[data-testid="composer"]') !== null &&
        document.activeElement === host.querySelector('[data-testid="composer"]'),
      "Home composer focused after Skip",
    );
    expect(host.querySelector('[data-testid="first-run"]')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('[data-testid="composer"]'));
  });

  it("offers ChatGPT import once inline after the first result without touching files, restores focus on dismiss/Escape, and honors explicit requests", async () => {
    const store = getStore();
    const storeSpy = vi.fn(() => {
      throw new Error("chatStore must not be accessed before user selection and consent");
    });
    setChatStoreForTests({ get: storeSpy, heads: storeSpy, put: storeSpy, remove: storeSpy });

    // Finish setup and arm the one-time inline offer.
    localStorage.setItem(ONBOARDED_KEY, "1");
    localStorage.setItem(FIRST_RUN_ASK_KEY, "done");
    store.dispatch({ type: "ui.firstRun", flow: null });
    armChatgptOffer();

    await act(async () => {
      await store.actions.selectBot(BUDDY);
      root.render(
        <>
          <Chat />
          <Chatgpt />
        </>,
      );
    });
    await drainMicrotasks();

    // Before a user message + completed result, Buddy's seeded welcome alone never triggers the inline offer.
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();
    expect(storeSpy).not.toHaveBeenCalled();

    // Simulate a live user message followed by a completed assistant reply.
    act(() => {
      store.dispatch({ type: "local.user", bot: BUDDY, id: "u-first", text: "Plan my week", now: Date.now() });
      store.dispatch({
        type: "event",
        ev: { event: "message", bot: BUDDY, id: "a-first", text: "Here is your weekly plan." },
        now: Date.now(),
      });
    });
    await drainMicrotasks();

    const inline = host.querySelector('[data-testid="gpt-inline-offer"]');
    expect(inline).not.toBeNull();
    expect(inline?.getAttribute("data-trigger")).toBe("first-result");
    expect(inline?.getAttribute("aria-modal")).toBeNull();
    expect(localStorage.getItem("manut.chatgptOffer")).toBe("1");
    expect(storeSpy).not.toHaveBeenCalled();

    // Dismissing with Not now moves focus back to the composer and never shows the auto offer again.
    const noBtn = host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!;
    act(() => {
      noBtn.focus();
      noBtn.click();
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('[data-testid="composer"]'));

    // Switching workspaces and back never resurrects the dismissed auto offer.
    await act(async () => {
      await store.actions.switchShop(HELPED_SHOP);
      await store.actions.switchShop(OWN_SHOP);
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();

    // An explicit chat request surfaces the inline offer even after the one-time offer was dismissed.
    act(() => {
      store.dispatch({ type: "local.user", bot: BUDDY, id: "u-explicit", text: "Import my ChatGPT chats", now: Date.now() });
    });
    await drainMicrotasks();
    const explicit = host.querySelector('[data-testid="gpt-inline-offer"]');
    expect(explicit).not.toBeNull();
    expect(explicit?.getAttribute("data-trigger")).toBe("explicit");
    expect(storeSpy).not.toHaveBeenCalled();

    // Clicking Yes opens the import dialog at step "start" (still zero file access) and Escape returns focus to the composer.
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-yes"]')!.click();
    });
    await drainMicrotasks();
    expect(document.querySelector('[data-testid="gpt-import"]')?.getAttribute("data-step")).toBe("start");
    expect(storeSpy).not.toHaveBeenCalled();

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    await drainMicrotasks();
    expect(document.querySelector('[data-testid="gpt-import"]')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('[data-testid="composer"]'));
  });

  it("clears an active auto inline offer immediately when switching workspaces so it does not leak to workspace 2 or back", async () => {
    const store = getStore();
    localStorage.setItem(ONBOARDED_KEY, "1");
    localStorage.setItem(FIRST_RUN_ASK_KEY, "done");
    store.dispatch({ type: "ui.firstRun", flow: null });
    armChatgptOffer();

    await act(async () => {
      await store.actions.selectBot(BUDDY);
      root.render(<Chat />);
    });
    act(() => {
      store.dispatch({ type: "local.user", bot: BUDDY, id: "u-ws1", text: "Hello", now: Date.now() });
      store.dispatch({ type: "event", ev: { event: "message", bot: BUDDY, id: "a-ws1", text: "Hi there." }, now: Date.now() });
    });
    await drainMicrotasks();
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).not.toBeNull();

    // Switch to workspace 2 and back: the auto offer clears and never reappears.
    await act(async () => {
      await store.actions.switchShop(HELPED_SHOP);
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();
    await act(async () => {
      await store.actions.switchShop(OWN_SHOP);
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();
  });

  it("persists dismissed explicit offers across remount/reload and workspace switches A -> B -> A", async () => {
    const store = getStore();
    localStorage.setItem(ONBOARDED_KEY, "1");
    localStorage.setItem(FIRST_RUN_ASK_KEY, "done");
    localStorage.setItem("manut.chatgptOffer", "1");
    store.dispatch({ type: "ui.firstRun", flow: null });

    await act(async () => {
      await store.actions.selectBot(BUDDY);
      root.render(<Chat />);
    });
    act(() => {
      store.dispatch({ type: "local.user", bot: BUDDY, id: "u-exp-persist", text: "Import my ChatGPT chats", now: Date.now() });
    });
    await drainMicrotasks();
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')?.getAttribute("data-trigger")).toBe("explicit");

    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!.click();
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();

    // Unmount and remount Chat (and simulate a reload by clearing in-memory offer cache while keeping localStorage).
    act(() => {
      root.unmount();
    });
    resetChatgptOfferForTests();
    root = createRoot(host);
    act(() => {
      root.render(<Chat />);
    });
    await drainMicrotasks();
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();

    // Switch workspaces A -> B -> A: dismissed explicit offer must not resurrect.
    await act(async () => {
      await store.actions.switchShop(HELPED_SHOP);
      await store.actions.switchShop(OWN_SHOP);
    });
    await drainMicrotasks();
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();
  });

  it("clears an active auto inline offer on switchShop even while Chat is unmounted", async () => {
    const store = getStore();
    localStorage.setItem(ONBOARDED_KEY, "1");
    localStorage.setItem(FIRST_RUN_ASK_KEY, "done");
    store.dispatch({ type: "ui.firstRun", flow: null });
    armChatgptOffer();

    await act(async () => {
      await store.actions.selectBot(BUDDY);
      root.render(<Chat />);
    });
    act(() => {
      store.dispatch({ type: "local.user", bot: BUDDY, id: "u-unmount", text: "Hello", now: Date.now() });
      store.dispatch({ type: "event", ev: { event: "message", bot: BUDDY, id: "a-unmount", text: "Hi there." }, now: Date.now() });
    });
    await drainMicrotasks();
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')?.getAttribute("data-trigger")).toBe("first-result");
    expect(isActiveChatgptAutoOffer(OWN_SHOP, BUDDY)).toBe(true);

    // Navigate away so Chat (and ChatgptInlineOffer) unmounts, switch A -> B -> A, then return to Chat with history intact.
    act(() => {
      root.unmount();
    });
    await act(async () => {
      await store.actions.switchShop(HELPED_SHOP);
      await store.actions.switchShop(OWN_SHOP);
    });
    expect(isActiveChatgptAutoOffer(OWN_SHOP, BUDDY)).toBe(false);

    root = createRoot(host);
    act(() => {
      store.dispatch({ type: "local.user", bot: BUDDY, id: "u-unmount-2", text: "Hello again", now: Date.now() });
      store.dispatch({ type: "event", ev: { event: "message", bot: BUDDY, id: "a-unmount-2", text: "Hi again." }, now: Date.now() });
      root.render(<Chat />);
    });
    await drainMicrotasks();
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();
  });

  it("moves focus out of ChatgptInlineOffer when the card hides on a state change while holding focus", async () => {
    const store = getStore();
    localStorage.setItem(ONBOARDED_KEY, "1");
    localStorage.setItem(FIRST_RUN_ASK_KEY, "done");
    localStorage.setItem("manut.chatgptOffer", "1");
    store.dispatch({ type: "ui.firstRun", flow: null });

    await act(async () => {
      await store.actions.selectBot(BUDDY);
      root.render(<Chat />);
    });
    act(() => {
      store.dispatch({ type: "local.user", bot: BUDDY, id: "u-focus-hide", text: "Import my ChatGPT chats", now: Date.now() });
    });
    await drainMicrotasks();

    const noBtn = host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!;
    expect(noBtn).not.toBeNull();
    act(() => {
      noBtn.focus();
    });
    expect(document.activeElement).toBe(noBtn);

    // A new non-matching message arrives while the inline offer holds focus, hiding the offer without clicking Not now.
    act(() => {
      store.dispatch({ type: "local.user", bot: BUDDY, id: "u-next-msg", text: "Actually tell me a joke", now: Date.now() });
    });
    await drainMicrotasks();

    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('[data-testid="composer"]'));
  });

  it("scrolls a pinned timeline to the bottom when ChatgptInlineOffer becomes visible and leaves scrollTop untouched when scrolled up", async () => {
    const store = getStore();
    localStorage.setItem(ONBOARDED_KEY, "1");
    localStorage.setItem(FIRST_RUN_ASK_KEY, "done");
    store.dispatch({ type: "ui.firstRun", flow: null });
    const { ChatgptInlineOffer } = await import("../chatgpt/Chatgpt");

    const items = [
      { kind: "user" as const, id: "u-scroll-1", ts: 100, text: "Plan my week" },
      { kind: "assistant" as const, id: "a-scroll-1", ts: 101, text: "Here is your plan." },
    ];

    // Mount ChatgptInlineOffer inside a timeline container with items held constant so only the offer's own visibility changes.
    act(() => {
      root.render(
        <div data-testid="timeline">
          <ChatgptInlineOffer chatKey={BUDDY} items={items} running={false} />
        </div>,
      );
    });
    const timeline = host.querySelector<HTMLElement>('[data-testid="timeline"]')!;
    let scrollHeight = 960;
    Object.defineProperty(timeline, "clientHeight", { configurable: true, get: () => 500 });
    Object.defineProperty(timeline, "scrollHeight", { configurable: true, get: () => scrollHeight });

    // Case 1: timeline pinned near bottom (distance = 960 - 440 - 500 = 20 < 40) -> scrolls to scrollHeight when offer appears.
    timeline.scrollTop = 440;
    act(() => {
      armChatgptOffer();
      recordLiveChatResult(OWN_SHOP, BUDDY);
    });
    await drainMicrotasks();
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).not.toBeNull();
    expect(timeline.scrollTop).toBe(960);

    // Case 2: user scrolled up (distance = 960 - 100 - 500 = 360 >= 40) -> leaves scrollTop untouched when explicit offer appears.
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!.click();
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();
    timeline.scrollTop = 100;
    const explicitItems = [...items, { kind: "user" as const, id: "srv-scroll-up", ts: 102, text: "Import my ChatGPT chats" }];
    act(() => {
      root.render(
        <div data-testid="timeline">
          <ChatgptInlineOffer chatKey={BUDDY} items={explicitItems} running={false} />
        </div>,
      );
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).not.toBeNull();
    expect(timeline.scrollTop).toBe(100);
  });

  it("moves focus out of ChatgptInlineOffer when the whole component unmounts while holding focus", async () => {
    const store = getStore();
    localStorage.setItem(ONBOARDED_KEY, "1");
    localStorage.setItem(FIRST_RUN_ASK_KEY, "done");
    localStorage.setItem("manut.chatgptOffer", "1");
    store.dispatch({ type: "ui.firstRun", flow: null });

    await act(async () => {
      await store.actions.selectBot(BUDDY);
    });
    act(() => {
      store.dispatch({ type: "local.user", bot: BUDDY, id: "u-unmount-focus", text: "Import my ChatGPT chats", now: Date.now() });
    });

    const composer = document.createElement("textarea");
    composer.setAttribute("data-testid", "composer");
    document.body.appendChild(composer);
    const { ChatgptInlineOffer } = await import("../chatgpt/Chatgpt");

    try {
      act(() => {
        root.render(<ChatgptInlineOffer chatKey={BUDDY} items={store.getState().chats[BUDDY]?.items} running={false} />);
      });
      const noBtn = host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!;
      expect(noBtn).not.toBeNull();
      act(() => {
        noBtn.focus();
      });
      expect(document.activeElement).toBe(noBtn);

      // Unmount the entire ChatgptInlineOffer while its button holds focus.
      act(() => {
        root.render(null);
      });
      expect(document.activeElement).toBe(composer);
    } finally {
      composer.remove();
    }
  });

  it("reconciles dismissed local-N explicit offers across history hydration and never collides across restarts", async () => {
    const store = getStore();
    localStorage.setItem(ONBOARDED_KEY, "1");
    localStorage.setItem(FIRST_RUN_ASK_KEY, "done");
    localStorage.setItem("manut.chatgptOffer", "1");
    store.dispatch({ type: "ui.firstRun", flow: null });

    await act(async () => {
      await store.actions.selectBot(BUDDY);
      root.render(<Chat />);
    });
    const nowMs = Date.now();
    // Simulate a live send that assigns a local-1 ID, then user dismisses the explicit offer.
    act(() => {
      store.dispatch({ type: "local.user", bot: BUDDY, id: "local-1", text: "Import my ChatGPT chats", now: nowMs });
    });
    await drainMicrotasks();
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')?.getAttribute("data-trigger")).toBe("explicit");
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!.click();
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();
    // Ephemeral local-1 must NOT be persisted directly into localStorage.
    expect(localStorage.getItem("manut.chatgptOffer.dismissed") ?? "").not.toContain("local-1");

    // (a) History hydration replaces local-1 with durable runtime ID "srv-42": dismissal reconciles and stays suppressed.
    act(() => {
      store.dispatch({
        type: "chat.opened",
        bot: BUDDY,
        now: nowMs + 1000,
        res: {
          session_id: "s1",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [{ id: "srv-42", role: "user", text: "Import my ChatGPT chats", ts: nowMs / 1000 }],
        },
      });
    });
    await drainMicrotasks();
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();
    expect(localStorage.getItem("manut.chatgptOffer.dismissed") ?? "").toContain("srv-42");

    // (b) Simulate an app restart (clearing in-memory offer state and resetting localSeq to 1) with a fresh local-1 request:
    // it must NOT collide with the earlier session's local-1 and MUST show the explicit offer.
    act(() => {
      root.unmount();
    });
    resetChatgptOfferForTests();
    root = createRoot(host);
    act(() => {
      store.dispatch({ type: "local.user", bot: BUDDY, id: "local-1", text: "Import my ChatGPT chats", now: nowMs + 2000 });
      root.render(<Chat />);
    });
    await drainMicrotasks();
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')?.getAttribute("data-trigger")).toBe("explicit");
  });

  it("does not claim pending auto offer from restored hydrated history, then claims once after a new live turn completes", async () => {
    const store = getStore();
    localStorage.setItem(ONBOARDED_KEY, "1");
    localStorage.setItem(FIRST_RUN_ASK_KEY, "done");
    store.dispatch({ type: "ui.firstRun", flow: null });
    armChatgptOffer();
    expect(localStorage.getItem("manut.chatgptOffer")).toBe("pending");

    await act(async () => {
      await store.actions.selectBot(BUDDY);
      root.render(<Chat />);
    });
    const nowSec = Math.floor(Date.now() / 1000) + 60;
    // Hydrate an existing chat with non-seed user + assistant messages from prior history (replacing any prior test items).
    act(() => {
      store.dispatch({
        type: "chat.opened",
        bot: BUDDY,
        now: Date.now(),
        res: {
          session_id: "s-old",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [
            { id: "hist-u-1", role: "user", text: "Old question", ts: nowSec - 10 },
            { id: "hist-a-1", role: "assistant", text: "Old answer", ts: nowSec },
          ],
        },
      });
    });
    await drainMicrotasks();

    // Restored history must NOT claim or burn the pending offer.
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();
    expect(localStorage.getItem("manut.chatgptOffer")).toBe("pending");

    // Completing a new live turn now claims and renders the inline offer once.
    act(() => {
      store.dispatch({ type: "local.user", bot: BUDDY, id: "local-live-1", text: "New task", now: Date.now() });
      store.dispatch({
        type: "event",
        ev: { event: "message", bot: BUDDY, id: "live-a-1", text: "Here is your live result." },
        now: Date.now(),
      });
    });
    await drainMicrotasks();
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')?.getAttribute("data-trigger")).toBe("first-result");
    expect(localStorage.getItem("manut.chatgptOffer")).toBe("1");
  });

  it("preserves an ephemeral local-N explicit dismissal across a reload BEFORE chat.opened hydration and still shows a fresh send after restart", async () => {
    localStorage.setItem(ONBOARDED_KEY, "1");
    localStorage.setItem(FIRST_RUN_ASK_KEY, "done");
    localStorage.setItem("manut.chatgptOffer", "1");
    const sharedStore = getStore();
    sharedStore.dispatch({ type: "ui.firstRun", flow: null });
    const { ChatgptInlineOffer } = await import("../chatgpt/Chatgpt");

    // 1. Perform a REAL send through store.actions.send against a persistent MockHost.
    const mockHost = new MockHost();
    const firstStore = createStore(new MockRuntime(mockHost), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await firstStore.actions.init();
    await firstStore.actions.selectBot(BUDDY);
    await firstStore.actions.send("Import my ChatGPT chats");

    const sentItems = firstStore.getState().chats[BUDDY]?.items ?? [];
    const localMsg = [...sentItems].reverse().find((i) => i.kind === "user");
    expect(localMsg?.id).toBe("local-1");

    // 2. Render the inline offer and dismiss it while the message still has its ephemeral local-1 id.
    act(() => {
      root.render(<ChatgptInlineOffer chatKey={BUDDY} items={sentItems} running={false} />);
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')?.getAttribute("data-trigger")).toBe("explicit");
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!.click();
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();
    expect(localStorage.getItem("manut.chatgptOffer.dismissed") ?? "").not.toContain("local-1");

    // 3. Simulate a full reload BEFORE chat.opened hydration runs: unmount, clear all in-memory offer state, and recreate the store.
    act(() => {
      root.unmount();
    });
    resetChatgptOfferForTests();
    const reloadedStore = createStore(new MockRuntime(mockHost), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await reloadedStore.actions.init();
    await reloadedStore.actions.selectBot(BUDDY);

    // 4. After chat.opened hydrates the persisted runtime row, the dismissed explicit offer remains suppressed.
    const hydratedItems = reloadedStore.getState().chats[BUDDY]?.items ?? [];
    const hydratedUser = [...hydratedItems].reverse().find((i) => i.kind === "user" && !i.id.startsWith("seed-"));
    expect(hydratedUser).toBeDefined();
    expect(hydratedUser?.id.startsWith("local-")).toBe(false);

    root = createRoot(host);
    act(() => {
      root.render(<ChatgptInlineOffer chatKey={BUDDY} items={hydratedItems} running={false} />);
    });
    await drainMicrotasks();
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();

    // 5. A brand-new real send after restart (reusing localSeq = 0 -> local-1) must NOT collide and MUST show the offer.
    await reloadedStore.actions.send("Import my ChatGPT chats");
    const afterRestartItems = reloadedStore.getState().chats[BUDDY]?.items ?? [];
    const freshLocal = [...afterRestartItems].reverse().find((i) => i.kind === "user");
    expect(freshLocal?.id).toBe("local-1");
    act(() => {
      root.render(<ChatgptInlineOffer chatKey={BUDDY} items={afterRestartItems} running={false} />);
    });
    await drainMicrotasks();
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')?.getAttribute("data-trigger")).toBe("explicit");
  });

  it("reconciles a dismissed repeated identical request after an earlier durable request onto the newer message only", async () => {
    const store = getStore();
    localStorage.setItem(ONBOARDED_KEY, "1");
    localStorage.setItem(FIRST_RUN_ASK_KEY, "done");
    localStorage.setItem("manut.chatgptOffer", "1");
    store.dispatch({ type: "ui.firstRun", flow: null });
    const { ChatgptInlineOffer } = await import("../chatgpt/Chatgpt");

    const nowSec = Math.floor(Date.now() / 1000);
    const itemsBeforeReload = [
      { kind: "user" as const, id: "msg-1", ts: nowSec, text: "Import my ChatGPT chats" },
      { kind: "assistant" as const, id: "a-1", ts: nowSec + 1, text: "Sure." },
      { kind: "user" as const, id: "local-1", ts: nowSec + 10, text: "Import my ChatGPT chats" },
    ];
    act(() => {
      root.render(<ChatgptInlineOffer chatKey={BUDDY} items={itemsBeforeReload} running={false} />);
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')?.getAttribute("data-trigger")).toBe("explicit");
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!.click();
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();

    // Reload before chat.opened hydration, then hydrate both identical durable messages within 120s.
    act(() => {
      root.unmount();
    });
    resetChatgptOfferForTests();
    store.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: (nowSec + 15) * 1000,
      res: {
        session_id: "s-repeat-durable",
        model: "",
        provider: "",
        reasoning: "",
        running: false,
        messages: [
          { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: nowSec },
          { id: "a-1", role: "assistant", text: "Sure.", ts: nowSec + 1 },
          { id: "msg-2", role: "user", text: "Import my ChatGPT chats", ts: nowSec + 10 },
        ],
      },
    });

    const shopKey = store.getState().shops.current;
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(shopKey, BUDDY, "msg-2"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(shopKey, BUDDY, "msg-1"))).toBe(false);

    root = createRoot(host);
    act(() => {
      root.render(<ChatgptInlineOffer chatKey={BUDDY} items={store.getState().chats[BUDDY]?.items} running={false} />);
    });
    await drainMicrotasks();
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();
  });

  it("distinguishes two unhydrated identical requests (local-1 and local-2) across reload depending on which one was dismissed", async () => {
    const store = getStore();
    localStorage.setItem(ONBOARDED_KEY, "1");
    localStorage.setItem(FIRST_RUN_ASK_KEY, "done");
    localStorage.setItem("manut.chatgptOffer", "1");
    store.dispatch({ type: "ui.firstRun", flow: null });
    const { ChatgptInlineOffer } = await import("../chatgpt/Chatgpt");

    const nowSec = Math.floor(Date.now() / 1000);
    const shopKey = store.getState().shops.current;

    // (a) Dismiss ONLY local-2 when both local-1 and local-2 are unhydrated within 120s -> msg-2 dismissed, msg-1 untouched.
    act(() => {
      root.render(
        <ChatgptInlineOffer
          chatKey={BUDDY}
          items={[
            { kind: "user", id: "local-1", ts: nowSec, text: "Import my ChatGPT chats" },
            { kind: "user", id: "local-2", ts: nowSec + 10, text: "Import my ChatGPT chats" },
          ]}
          running={false}
        />,
      );
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')?.getAttribute("data-trigger")).toBe("explicit");
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!.click();
    });

    act(() => {
      root.unmount();
    });
    resetChatgptOfferForTests();
    store.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: (nowSec + 15) * 1000,
      res: {
        session_id: "s-two-unhydrated-a",
        model: "",
        provider: "",
        reasoning: "",
        running: false,
        messages: [
          { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: nowSec },
          { id: "msg-2", role: "user", text: "Import my ChatGPT chats", ts: nowSec + 10 },
        ],
      },
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(shopKey, BUDDY, "msg-2"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(shopKey, BUDDY, "msg-1"))).toBe(false);

    root = createRoot(host);
    act(() => {
      root.render(<ChatgptInlineOffer chatKey={BUDDY} items={store.getState().chats[BUDDY]?.items} running={false} />);
    });
    await drainMicrotasks();
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();

    // (b) Fresh state: dismiss ONLY local-1, then user sends local-2 without dismissing, then reload -> msg-1 dismissed, msg-2 STILL shows offer.
    act(() => {
      root.unmount();
    });
    localStorage.removeItem("manut.chatgptOffer.dismissed");
    localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
    resetChatgptOfferForTests();

    root = createRoot(host);
    act(() => {
      root.render(
        <ChatgptInlineOffer
          chatKey={BUDDY}
          items={[{ kind: "user", id: "local-1", ts: nowSec + 100, text: "Import my ChatGPT chats" }]}
          running={false}
        />,
      );
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')?.getAttribute("data-trigger")).toBe("explicit");
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!.click();
    });

    act(() => {
      root.unmount();
    });
    resetChatgptOfferForTests();
    store.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: (nowSec + 120) * 1000,
      res: {
        session_id: "s-two-unhydrated-b",
        model: "",
        provider: "",
        reasoning: "",
        running: false,
        messages: [
          { id: "msg-10", role: "user", text: "Import my ChatGPT chats", ts: nowSec + 100 },
          { id: "msg-11", role: "user", text: "Import my ChatGPT chats", ts: nowSec + 110 },
        ],
      },
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(shopKey, BUDDY, "msg-10"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(shopKey, BUDDY, "msg-11"))).toBe(false);

    root = createRoot(host);
    act(() => {
      root.render(<ChatgptInlineOffer chatKey={BUDDY} items={store.getState().chats[BUDDY]?.items} running={false} />);
    });
    await drainMicrotasks();
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')?.getAttribute("data-trigger")).toBe("explicit");
  });

  it("reconciles two real identical sends >120s apart across reload (chatLoaded=true, chatLoaded=false, and after a durable anchor)", async () => {
    const sharedStore = getStore();
    localStorage.setItem(ONBOARDED_KEY, "1");
    localStorage.setItem(FIRST_RUN_ASK_KEY, "done");
    localStorage.setItem("manut.chatgptOffer", "1");
    sharedStore.dispatch({ type: "ui.firstRun", flow: null });
    await sharedStore.actions.selectBot(BUDDY);
    const { ChatgptInlineOffer } = await import("../chatgpt/Chatgpt");

    // 1. Two real sends 200s apart (>120s) on a loaded chat (chatLoaded = true), dismissing the second send before hydration.
    let clockMs = 1_700_000_100_000;
    const mockHost = new MockHost({ now: () => clockMs / 1000 });
    const firstStore = createStore(new MockRuntime(mockHost), {
      firstRoster: "all",
      hiddenBots: () => [],
      resume: () => null,
      now: () => clockMs,
    });
    await firstStore.actions.init();
    await firstStore.actions.selectBot(BUDDY);
    await firstStore.actions.send("Import my ChatGPT chats");
    clockMs += 200_000;
    await firstStore.actions.send("Import my ChatGPT chats");
    // Wait for MockRuntime's auto-steer on the second send to settle so local-2 is actually delivered (not held).
    await drainMicrotasks();

    const sentItems = firstStore.getState().chats[BUDDY]?.items ?? [];
    const sentUsers = sentItems.filter((i) => i.kind === "user" && !i.id.startsWith("seed-"));
    expect(sentUsers.map((u) => u.id)).toEqual(["local-1", "local-2"]);

    act(() => {
      root.render(<ChatgptInlineOffer chatKey={BUDDY} items={sentItems} running={false} />);
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')?.getAttribute("data-trigger")).toBe("explicit");
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!.click();
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();

    // Reload before chat.opened hydration and hydrate both persisted messages (200s apart).
    act(() => {
      root.unmount();
    });
    resetChatgptOfferForTests();
    const reloadedStore = createStore(new MockRuntime(mockHost), {
      firstRoster: "all",
      hiddenBots: () => [],
      resume: () => null,
      now: () => clockMs + 10_000,
    });
    await reloadedStore.actions.init();
    await reloadedStore.actions.selectBot(BUDDY);
    const hydratedItems = reloadedStore.getState().chats[BUDDY]?.items ?? [];
    const hydratedUsers = hydratedItems.filter((i) => i.kind === "user" && !i.id.startsWith("seed-"));
    expect(hydratedUsers).toHaveLength(2);
    const shopKey = reloadedStore.getState().shops.current;
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(shopKey, BUDDY, hydratedUsers[1]!.id))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(shopKey, BUDDY, hydratedUsers[0]!.id))).toBe(false);

    root = createRoot(host);
    act(() => {
      root.render(<ChatgptInlineOffer chatKey={BUDDY} items={hydratedItems} running={false} />);
    });
    await drainMicrotasks();
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();

    // 2. Unloaded chat (chatLoaded = false) keeps dismissal in memory only (no pendingExplicit written)
    //    and promotes it to durable storage on same-run chat.opened hydration.
    act(() => {
      root.unmount();
    });
    localStorage.removeItem("manut.chatgptOffer.dismissed");
    localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
    resetChatgptOfferForTests();
    const unloadedKey = "unloaded-chat";
    expect(Boolean(sharedStore.getState().chats[unloadedKey]?.loaded)).toBe(false);
    sharedStore.dispatch({ type: "local.user", bot: unloadedKey, id: "local-1", text: "Import my ChatGPT chats", now: 100_000 });
    sharedStore.dispatch({ type: "local.user", bot: unloadedKey, id: "local-2", text: "Import my ChatGPT chats", now: 300_000 });

    root = createRoot(host);
    act(() => {
      root.render(
        <ChatgptInlineOffer chatKey={unloadedKey} items={sharedStore.getState().chats[unloadedKey]?.items} running={false} />,
      );
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')?.getAttribute("data-trigger")).toBe("explicit");
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!.click();
    });
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();
    act(() => {
      sharedStore.dispatch({
        type: "chat.opened",
        bot: unloadedKey,
        now: 310_000,
        res: {
          session_id: "s-unloaded-gap",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [
            { id: "msg-0", role: "user", text: "Import my ChatGPT chats", ts: 10 },
            { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: 100 },
            { id: "msg-2", role: "user", text: "Import my ChatGPT chats", ts: 300 },
          ],
        },
      });
    });
    const sharedShop = sharedStore.getState().shops.current;
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(sharedShop, unloadedKey, "msg-2"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(sharedShop, unloadedKey, "msg-1"))).toBe(false);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(sharedShop, unloadedKey, "msg-0"))).toBe(false);

    act(() => {
      root.render(<ChatgptInlineOffer chatKey={unloadedKey} items={sharedStore.getState().chats[unloadedKey]?.items} running={false} />);
    });
    await drainMicrotasks();
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();

    // 3. After a durable anchor msg-0, two unhydrated identical sends >120s apart: dismissing the second dismisses msg-2 only.
    act(() => {
      root.unmount();
    });
    localStorage.removeItem("manut.chatgptOffer.dismissed");
    localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
    resetChatgptOfferForTests();
    const anchoredKey = "anchored-chat";
    sharedStore.dispatch({
      type: "chat.opened",
      bot: anchoredKey,
      now: 20_000,
      res: {
        session_id: "s-anchored-gap",
        model: "",
        provider: "",
        reasoning: "",
        running: false,
        messages: [{ id: "msg-0", role: "user", text: "Import my ChatGPT chats", ts: 10 }],
      },
    });

    root = createRoot(host);
    act(() => {
      root.render(
        <ChatgptInlineOffer
          chatKey={anchoredKey}
          items={[
            { kind: "user", id: "msg-0", ts: 10, text: "Import my ChatGPT chats" },
            { kind: "user", id: "local-1", ts: 100, text: "Import my ChatGPT chats" },
            { kind: "user", id: "local-2", ts: 300, text: "Import my ChatGPT chats" },
          ]}
          running={false}
        />,
      );
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')?.getAttribute("data-trigger")).toBe("explicit");
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!.click();
    });
    act(() => {
      root.unmount();
    });
    resetChatgptOfferForTests();
    sharedStore.dispatch({
      type: "chat.opened",
      bot: anchoredKey,
      now: 310_000,
      res: {
        session_id: "s-anchored-gap",
        model: "",
        provider: "",
        reasoning: "",
        running: false,
        messages: [
          { id: "msg-0", role: "user", text: "Import my ChatGPT chats", ts: 10 },
          { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: 100 },
          { id: "msg-2", role: "user", text: "Import my ChatGPT chats", ts: 300 },
        ],
      },
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(sharedShop, anchoredKey, "msg-2"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(sharedShop, anchoredKey, "msg-1"))).toBe(false);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(sharedShop, anchoredKey, "msg-0"))).toBe(false);

    root = createRoot(host);
    act(() => {
      root.render(<ChatgptInlineOffer chatKey={anchoredKey} items={sharedStore.getState().chats[anchoredKey]?.items} running={false} />);
    });
    await drainMicrotasks();
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();
  });

  it("keeps unloaded-chat explicit dismissals in memory only without persisting pendingExplicit and promotes them on same-run chat.opened hydration", async () => {
    const sharedStore = getStore();
    localStorage.setItem(ONBOARDED_KEY, "1");
    localStorage.setItem(FIRST_RUN_ASK_KEY, "done");
    localStorage.setItem("manut.chatgptOffer", "1");
    sharedStore.dispatch({ type: "ui.firstRun", flow: null });
    const sharedShop = sharedStore.getState().shops.current;
    const { ChatgptInlineOffer } = await import("../chatgpt/Chatgpt");

    // 1. Unloaded chat: dismissing local-1 suppresses it in memory without writing pendingExplicit;
    //    same-run chat.opened promotes msg-1 into durable storage while leaving earlier msg-0 and later msg-2 undismissed.
    const key1 = "unloaded-mem-1";
    expect(Boolean(sharedStore.getState().chats[key1]?.loaded)).toBe(false);
    act(() => {
      sharedStore.dispatch({ type: "local.user", bot: key1, id: "local-1", text: "Import my ChatGPT chats", now: 300_000 });
      root.render(<ChatgptInlineOffer chatKey={key1} items={sharedStore.getState().chats[key1]?.items} running={false} />);
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')?.getAttribute("data-trigger")).toBe("explicit");
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!.click();
    });
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();
    act(() => {
      sharedStore.dispatch({ type: "local.user", bot: key1, id: "local-2", text: "Import my ChatGPT chats", now: 310_000 });
      sharedStore.dispatch({
        type: "chat.opened",
        bot: key1,
        now: 320_000,
        res: {
          session_id: "s-unloaded-mem-1",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [
            { id: "msg-0", role: "user", text: "Import my ChatGPT chats", ts: 10 },
            { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: 300 },
            { id: "msg-2", role: "user", text: "Import my ChatGPT chats", ts: 310 },
          ],
        },
      });
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(sharedShop, key1, "msg-1"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(sharedShop, key1, "msg-2"))).toBe(false);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(sharedShop, key1, "msg-0"))).toBe(false);
    act(() => {
      root.render(<ChatgptInlineOffer chatKey={key1} items={sharedStore.getState().chats[key1]?.items} running={false} />);
    });
    await drainMicrotasks();
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')?.getAttribute("data-trigger")).toBe("explicit");

    // 2. Held row dismissed while unloaded stays unpersisted if steered before chat.opened, then promotes to pendingExplicit
    //    when chat.opened loads the chat before handoff.
    localStorage.removeItem("manut.chatgptOffer.dismissed");
    localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
    resetChatgptOfferForTests();
    const key2 = "unloaded-held-promote";
    expect(Boolean(sharedStore.getState().chats[key2]?.loaded)).toBe(false);
    act(() => {
      sharedStore.dispatch({ type: "local.user", bot: key2, id: "local-uh1", text: "Import my ChatGPT chats", now: 300_000, held: true });
      root.render(<ChatgptInlineOffer chatKey={key2} items={sharedStore.getState().chats[key2]?.items} running={false} />);
    });
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!.click();
    });
    act(() => {
      sharedStore.dispatch({ type: "queue.steering", bot: key2, id: "local-uh1" });
    });
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();
    act(() => {
      sharedStore.dispatch({ type: "queue.steered", bot: key2, id: "local-uh1", ok: false, now: 301_000 });
      sharedStore.dispatch({
        type: "chat.opened",
        bot: key2,
        now: 302_000,
        res: { session_id: "s-uh", model: "", provider: "", reasoning: "", running: true, messages: [] },
      });
      sharedStore.dispatch({ type: "queue.take", bot: key2, id: "local-uh1", now: 305_000, leaving: true });
      sharedStore.dispatch({ type: "local.handoff", bot: key2, id: "local-uh1", now: 305_000, sent: "Import my ChatGPT chats" });
    });
    const promotedAfterLoad = JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]");
    expect(promotedAfterLoad).toHaveLength(1);
    expect(promotedAfterLoad[0].afterDurableId).toBe("");

    // 3. Unloaded-chat send dispatched while loadChat's initial chat.open is in flight (since=299_000 < local.user now=300_000):
    //    applyOpened swaps local-1 -> msg-1 without checking since, so dismissal reconciliation MUST still promote msg-1!
    act(() => {
      root.unmount();
    });
    root = createRoot(host);
    localStorage.removeItem("manut.chatgptOffer.dismissed");
    localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
    resetChatgptOfferForTests();
    const sSince = createStore(new MockRuntime(new MockHost({ now: () => 300 })), {
      firstRoster: "all",
      hiddenBots: () => [],
      resume: () => null,
      now: () => 300_000,
    });
    sSince.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
    expect(Boolean(sSince.getState().chats[BUDDY]?.loaded)).toBe(false);
    sSince.dispatch({ type: "local.user", bot: BUDDY, id: "local-1", text: "Import my ChatGPT chats", now: 300_000 });
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-1"), true, {
      shop: "shop-a",
      chat: BUDDY,
      text: "Import my ChatGPT chats",
      at: 300,
      afterDurableId: null,
      occurrenceAfter: 0,
    });
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();
    sSince.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: 301_000,
      since: 299_000,
      res: {
        session_id: "s-unloaded-since",
        model: "",
        provider: "",
        reasoning: "",
        running: false,
        messages: [{ id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: 300 }],
      },
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-1"))).toBe(true);
  });

  it("waits for shops.loaded before showing an explicit offer so dismissed workspace offers never flash on startup", async () => {
    const store = getStore();
    localStorage.setItem(ONBOARDED_KEY, "1");
    localStorage.setItem(FIRST_RUN_ASK_KEY, "done");
    localStorage.setItem("manut.chatgptOffer", "1");
    store.dispatch({ type: "ui.firstRun", flow: null });
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "msg-d1"), false);
    const { ChatgptInlineOffer } = await import("../chatgpt/Chatgpt");

    const items = [{ kind: "user" as const, id: "msg-d1", ts: 100, text: "Import my ChatGPT chats" }];
    const realSnap = store.getSnapshot();
    let cachedSnap = { ...realSnap, shops: { ...realSnap.shops, list: [], current: null as string | null, loaded: false } };
    const snapSpy = vi.spyOn(store, "getSnapshot").mockImplementation(() => cachedSnap);

    try {
      // 1. Before shops.list finishes (shops.loaded === false, current === null): must NOT flash.
      act(() => {
        root.render(<ChatgptInlineOffer chatKey={BUDDY} items={items} running={false} />);
      });
      expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();

      // 2. Confirmed workspace-less runtime (shops.loaded === true, current === null): undismissed offer shows.
      cachedSnap = { ...realSnap, shops: { ...realSnap.shops, list: [], current: null, loaded: true } };
      act(() => {
        root.render(<ChatgptInlineOffer chatKey={BUDDY} items={[...items]} running={false} />);
      });
      expect(host.querySelector('[data-testid="gpt-inline-offer"]')?.getAttribute("data-trigger")).toBe("explicit");

      // 3. Workspace-backed runtime (shops.loaded === true, current === "shop-a"): dismissed offer stays hidden.
      cachedSnap = { ...realSnap, shops: { ...realSnap.shops, list: [], current: "shop-a", loaded: true } };
      act(() => {
        root.render(<ChatgptInlineOffer chatKey={BUDDY} items={[...items]} running={false} />);
      });
      expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();
    } finally {
      snapSpy.mockRestore();
    }

    // 4. loadShops() marks shops.loaded = true on a confirmed workspace-less runtime ({ shops: [], current: null }) and on signed_out.
    for (const mode of ["empty", "signed_out"] as const) {
      const rt = new MockRuntime(new MockHost());
      const origRequest = rt.request.bind(rt);
      vi.spyOn(rt, "request").mockImplementation((op, params) => {
        if (op === "shops.list") {
          if (mode === "signed_out") return Promise.reject(Object.assign(new Error("signed out"), { code: "signed_out" }));
          return Promise.resolve({ shops: [], current: null, left: [] }) as ReturnType<typeof origRequest>;
        }
        return origRequest(op, params);
      });
      const bareStore = createStore(rt, { firstRoster: "all", hiddenBots: () => [], resume: () => null });
      await bareStore.actions.init();
      expect(bareStore.getState().shops.loaded, mode).toBe(true);
      expect(bareStore.getState().shops.current, mode).toBeNull();
    }
  });

  it("does not reconcile workspace B's pending dismissal against workspace A's chats on workspace switch A -> B", () => {
    const store = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    const shopA = { id: "shop-a", name: "Shop A", owner: "Fon", role: "owner" as const };
    const shopB = { id: "shop-b", name: "Shop B", owner: "Fon", role: "owner" as const };

    // Workspace A is loaded with a durable message matching the text of workspace B's pending dismissal.
    store.dispatch({ type: "shops", list: [shopA, shopB], current: "shop-a", left: [] });
    store.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: 100_000,
      res: {
        session_id: "s-a",
        model: "",
        provider: "",
        reasoning: "",
        running: false,
        messages: [{ id: "msg-a1", role: "user", text: "Import my ChatGPT chats", ts: 100 }],
      },
    });

    // Pending dismissal belongs to workspace B (not A).
    dismissExplicitChatgptOffer(explicitOfferScope("shop-b", BUDDY, "local-1"), true, {
      shop: "shop-b",
      chat: BUDDY,
      text: "Import my ChatGPT chats",
      at: 100,
      afterDurableId: "",
      occurrenceAfter: 0,
    });

    // Workspace switches A -> B while state.chats still holds workspace A's chats (before showShop clears them).
    store.dispatch({ type: "shops", list: [shopA, shopB], current: "shop-b", left: [] });

    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-b", BUDDY, "msg-a1"))).toBe(false);
    expect(JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit")!)).toHaveLength(1);

    // Once workspace B's own chat hydrates, workspace B's pending dismissal reconciles onto msg-b1 cleanly.
    store.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: 105_000,
      res: {
        session_id: "s-b",
        model: "",
        provider: "",
        reasoning: "",
        running: false,
        messages: [{ id: "msg-b1", role: "user", text: "Import my ChatGPT chats", ts: 100 }],
      },
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-b", BUDDY, "msg-b1"))).toBe(true);
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();
  });

  it("pairs two identical local sends <120s apart 1-to-1 with server rows so dismissing local-2 dismisses only msg-2", () => {
    const prevItems = [
      { kind: "user" as const, id: "local-1", ts: 105, text: "Import my ChatGPT chats", readAt: 105_000 },
      { kind: "user" as const, id: "local-2", ts: 110, text: "Import my ChatGPT chats", readAt: 110_000 },
    ];
    const serverMsgs = [
      { id: "msg-1", role: "user" as const, text: "Import my ChatGPT chats", ts: 105 },
      { id: "msg-2", role: "user" as const, text: "Import my ChatGPT chats", ts: 110 },
    ];
    expect(hydratedLocalPairs(prevItems, serverMsgs)).toEqual([
      ["local-1", "msg-1"],
      ["local-2", "msg-2"],
    ]);

    const opened = applyOpened(
      { ...emptyChat(), items: prevItems },
      { session_id: "s-1to1", model: "", provider: "", reasoning: "", running: false, messages: serverMsgs },
      120_000,
      BUDDY,
    );
    const users = opened.items.filter((i): i is MessageItem => i.kind === "user");
    expect(users.map((u) => [u.id, u.readAt])).toEqual([
      ["msg-1", 105_000],
      ["msg-2", 110_000],
    ]);

    // End-to-end store check: dismiss local-2 only, then hydrate [msg-1, msg-2] -> msg-2 dismissed, msg-1 undismissed.
    const store = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    store.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
    store.dispatch({ type: "local.user", bot: BUDDY, id: "local-1", text: "Import my ChatGPT chats", now: 105_000 });
    store.dispatch({ type: "local.user", bot: BUDDY, id: "local-2", text: "Import my ChatGPT chats", now: 110_000 });
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-2"), true, {
      shop: "shop-a",
      chat: BUDDY,
      text: "Import my ChatGPT chats",
      at: 110,
      afterDurableId: "",
      occurrenceAfter: 1,
    });
    store.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: 120_000,
      res: { session_id: "s-1to1", model: "", provider: "", reasoning: "", running: false, messages: serverMsgs },
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-2"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-1"))).toBe(false);
  });

  it("removes both in-memory and persisted pending dismissal when a dismissed held local row is dropped via queue.drop", async () => {
    const store = getStore();
    localStorage.setItem(ONBOARDED_KEY, "1");
    localStorage.setItem(FIRST_RUN_ASK_KEY, "done");
    localStorage.setItem("manut.chatgptOffer", "1");
    store.dispatch({ type: "ui.firstRun", flow: null });
    const { ChatgptInlineOffer } = await import("../chatgpt/Chatgpt");

    const dropKey = "held-drop-chat";
    act(() => {
      store.dispatch({ type: "chat.opened", bot: dropKey, now: 90_000, res: { session_id: "s-drop", model: "", provider: "", reasoning: "", running: false, messages: [] } });
      store.dispatch({ type: "local.user", bot: dropKey, id: "local-1", text: "Import my ChatGPT chats", now: 100_000, held: true });
    });
    act(() => {
      root.render(<ChatgptInlineOffer chatKey={dropKey} items={store.getState().chats[dropKey]?.items} running={false} />);
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')?.getAttribute("data-trigger")).toBe("explicit");

    // Dismiss offer on held local-1, then drop local-1 via queue.drop.
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!.click();
    });
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).not.toBeNull();
    act(() => {
      store.dispatch({ type: "queue.drop", bot: dropKey, id: "local-1" });
    });
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();

    // Send identical text as local-2 and hydrate as msg-2 -> msg-2's offer must NOT be suppressed.
    act(() => {
      store.dispatch({ type: "local.user", bot: dropKey, id: "local-2", text: "Import my ChatGPT chats", now: 105_000 });
      store.dispatch({
        type: "chat.opened",
        bot: dropKey,
        now: 110_000,
        res: {
          session_id: "s-drop",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [{ id: "msg-2", role: "user", text: "Import my ChatGPT chats", ts: 105 }],
        },
      });
    });
    const shopKey = store.getState().shops.current;
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(shopKey, dropKey, "msg-2"))).toBe(false);
    act(() => {
      root.render(<ChatgptInlineOffer chatKey={dropKey} items={store.getState().chats[dropKey]?.items} running={false} />);
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')?.getAttribute("data-trigger")).toBe("explicit");
  });

  it("matches non-errored local rows before errored ones in shared two-pass twin matching without stealing or duplicating", () => {
    const prevItems: MessageItem[] = [
      { kind: "user", id: "msg-0", ts: 50, text: "Import my ChatGPT chats" },
      { kind: "assistant", id: "a-0", ts: 51, text: "Sure." },
      { kind: "user", id: "local-1", ts: 100, text: "Import my ChatGPT chats", error: "offline" },
      { kind: "user", id: "local-2", ts: 130, text: "Import my ChatGPT chats" },
    ];
    const serverMsgs = [
      { id: "msg-0", role: "user" as const, text: "Import my ChatGPT chats", ts: 50 },
      { id: "a-0", role: "assistant" as const, text: "Sure.", ts: 51 },
      { id: "msg-2", role: "user" as const, text: "Import my ChatGPT chats", ts: 131 },
    ];

    expect(hydratedLocalPairs(prevItems, serverMsgs)).toEqual([["local-2", "msg-2"]]);

    const opened = applyOpened(
      { ...emptyChat(), items: prevItems },
      { session_id: "s-twopass", model: "", provider: "", reasoning: "", running: false, messages: serverMsgs },
      140_000,
      BUDDY,
    );
    const userRows = opened.items.filter((i): i is MessageItem => i.kind === "user");
    expect(userRows.map((u) => [u.id, Boolean(u.error)])).toEqual([
      ["msg-0", false],
      ["local-1", true],
      ["msg-2", false],
    ]);

    // Single lost-answer case still matches in pass 2 when no non-errored local row claims the server row.
    const lostAnswerPrev: MessageItem[] = [
      { kind: "user", id: "msg-0", ts: 50, text: "Import my ChatGPT chats" },
      { kind: "user", id: "local-1", ts: 100, text: "Import my ChatGPT chats", error: "lost connection" },
    ];
    const lostAnswerServer = [
      { id: "msg-0", role: "user" as const, text: "Import my ChatGPT chats", ts: 50 },
      { id: "msg-1", role: "user" as const, text: "Import my ChatGPT chats", ts: 101 },
    ];
    expect(hydratedLocalPairs(lostAnswerPrev, lostAnswerServer)).toEqual([["local-1", "msg-1"]]);
  });

  it("keeps send.failed and steerUnknown dismissals until chat.opened confirms delivery, and clears confirmed unsent rows immediately", async () => {
    const store = getStore();
    localStorage.setItem(ONBOARDED_KEY, "1");
    localStorage.setItem(FIRST_RUN_ASK_KEY, "done");
    localStorage.setItem("manut.chatgptOffer", "1");
    store.dispatch({ type: "ui.firstRun", flow: null });
    const shopKey = store.getState().shops.current;
    const { ChatgptInlineOffer } = await import("../chatgpt/Chatgpt");

    // 1. Lost-answer send.failed: server actually received msg-5 -> reconnect chat.opened keeps dismissal and persists durable scope.
    const lostKey = "lost-answer-chat";
    act(() => {
      store.dispatch({ type: "chat.opened", bot: lostKey, now: 90_000, res: { session_id: "s-la", model: "", provider: "", reasoning: "", running: false, messages: [] } });
      store.dispatch({ type: "local.user", bot: lostKey, id: "local-5", text: "Import my ChatGPT chats", now: 100_000 });
      root.render(<ChatgptInlineOffer chatKey={lostKey} items={store.getState().chats[lostKey]?.items} running={false} />);
    });
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!.click();
    });
    act(() => {
      store.dispatch({ type: "send.failed", bot: lostKey, id: "local-5", error: "connection dropped" });
    });
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).not.toBeNull();
    act(() => {
      store.dispatch({
        type: "chat.opened",
        bot: lostKey,
        now: 110_000,
        res: {
          session_id: "s-la",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [{ id: "msg-5", role: "user", text: "Import my ChatGPT chats", ts: 101 }],
        },
      });
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(shopKey, lostKey, "msg-5"))).toBe(true);
    expect(JSON.parse(localStorage.getItem("manut.chatgptOffer.dismissed")!)).toContain(explicitOfferScope(shopKey, lostKey, "msg-5"));
    act(() => {
      root.render(<ChatgptInlineOffer chatKey={lostKey} items={store.getState().chats[lostKey]?.items} running={false} />);
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();

    // 2. Genuine non-delivery send.failed: chat.opened has no twin -> pending fingerprint cleared so a later fresh send shows the card.
    localStorage.removeItem("manut.chatgptOffer.dismissed");
    localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
    resetChatgptOfferForTests();
    const nondelivKey = "nondelivery-chat";
    act(() => {
      store.dispatch({ type: "chat.opened", bot: nondelivKey, now: 90_000, res: { session_id: "s-nd", model: "", provider: "", reasoning: "", running: false, messages: [] } });
      store.dispatch({ type: "local.user", bot: nondelivKey, id: "local-5", text: "Import my ChatGPT chats", now: 100_000 });
      root.render(<ChatgptInlineOffer chatKey={nondelivKey} items={store.getState().chats[nondelivKey]?.items} running={false} />);
    });
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!.click();
    });
    act(() => {
      store.dispatch({ type: "send.failed", bot: nondelivKey, id: "local-5", error: "offline" });
      store.dispatch({ type: "chat.opened", bot: nondelivKey, now: 102_000, res: { session_id: "s-nd", model: "", provider: "", reasoning: "", running: false, messages: [] } });
    });
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();
    // In-memory dismissal for the visible errored bubble remains suppressed, while a later fresh send shows the card.
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(shopKey, nondelivKey, "local-5"))).toBe(true);
    act(() => {
      store.dispatch({ type: "local.user", bot: nondelivKey, id: "local-6", text: "Import my ChatGPT chats", now: 105_000 });
      store.dispatch({
        type: "chat.opened",
        bot: nondelivKey,
        now: 110_000,
        res: {
          session_id: "s-nd",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [{ id: "msg-6", role: "user", text: "Import my ChatGPT chats", ts: 105 }],
        },
      });
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(shopKey, nondelivKey, "msg-6"))).toBe(false);
    act(() => {
      root.render(<ChatgptInlineOffer chatKey={nondelivKey} items={store.getState().chats[nondelivKey]?.items} running={false} />);
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')?.getAttribute("data-trigger")).toBe("explicit");

    // 3. steerUnknown row dropped via queue.drop still preserves pending fingerprint so server twin stays dismissed.
    localStorage.removeItem("manut.chatgptOffer.dismissed");
    localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
    resetChatgptOfferForTests();
    const steerKey = "steer-unknown-chat";
    act(() => {
      store.dispatch({ type: "chat.opened", bot: steerKey, now: 90_000, res: { session_id: "s-su", model: "", provider: "", reasoning: "", running: true, messages: [] } });
      store.dispatch({ type: "local.user", bot: steerKey, id: "local-7", text: "Import my ChatGPT chats", now: 100_000, held: true });
      store.dispatch({ type: "queue.steered", bot: steerKey, id: "local-7", ok: false, now: 101_000, unknown: true });
      root.render(<ChatgptInlineOffer chatKey={steerKey} items={store.getState().chats[steerKey]?.items} running={false} />);
    });
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!.click();
    });
    act(() => {
      store.dispatch({ type: "queue.drop", bot: steerKey, id: "local-7" });
    });
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).not.toBeNull();
    act(() => {
      store.dispatch({
        type: "chat.opened",
        bot: steerKey,
        now: 110_000,
        res: {
          session_id: "s-su",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [{ id: "msg-7", role: "user", text: "Import my ChatGPT chats", ts: 101 }],
        },
      });
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(shopKey, steerKey, "msg-7"))).toBe(true);

    // 4. Confirmed non-delivery actions (queue.unsent, drafts.cleared, shop.switched) clear both in-memory dismissal and pending fingerprint.
    act(() => {
      root.unmount();
    });
    root = createRoot(host);
    for (const actionKind of ["queue.unsent", "drafts.cleared", "shop.switched"] as const) {
      localStorage.removeItem("manut.chatgptOffer.dismissed");
      localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
      resetChatgptOfferForTests();
      const s = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
      s.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
      s.dispatch({ type: "chat.opened", bot: BUDDY, now: 90_000, res: { session_id: "s-clr", model: "", provider: "", reasoning: "", running: false, messages: [] } });
      s.dispatch({ type: "local.user", bot: BUDDY, id: "local-9", text: "Import my ChatGPT chats", now: 100_000, held: true });
      dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-9"), true, {
        shop: "shop-a",
        chat: BUDDY,
        text: "Import my ChatGPT chats",
        at: 100,
        afterDurableId: "",
        occurrenceAfter: 0,
      });
      if (actionKind === "queue.unsent") s.dispatch({ type: "queue.unsent", bot: BUDDY, id: "local-9" });
      else if (actionKind === "drafts.cleared") s.dispatch({ type: "drafts.cleared" });
      else s.dispatch({ type: "shop.switched" });
      expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "local-9")), actionKind).toBe(false);
      expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit"), actionKind).toBeNull();
    }
  });

  it("narrows shops.list error handling to signed_out and unknown_op, keeping loaded false on other errors, and reconciles on startup and same-workspace refresh", async () => {
    // 1. unknown_op sets shops.loaded = true; other errors (e.g. not_found, network) leave shops.loaded = false.
    for (const [code, expectLoaded] of [
      ["unknown_op", true],
      ["not_found", false],
      ["network", false],
    ] as const) {
      const rt = new MockRuntime(new MockHost());
      const origRequest = rt.request.bind(rt);
      vi.spyOn(rt, "request").mockImplementation((op, params) => {
        if (op === "shops.list") return Promise.reject(Object.assign(new Error(code), { code }));
        return origRequest(op, params);
      });
      const s = createStore(rt, { firstRoster: "all", hiddenBots: () => [], resume: () => null });
      await s.actions.init();
      expect(s.getState().shops.loaded, code).toBe(expectLoaded);
    }

    // 2. Startup adoption (!prev.shops.loaded) and same-workspace refresh (prev.shops.current === state.shops.current) still reconcile loaded chats.
    const shopA = { id: "shop-a", name: "A", owner: "Fon", role: "owner" as const };
    const s = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    s.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: 100_000,
      res: {
        session_id: "s-boot",
        model: "",
        provider: "",
        reasoning: "",
        running: false,
        messages: [{ id: "msg-boot", role: "user", text: "Import my ChatGPT chats", ts: 100 }],
      },
    });
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-1"), true, {
      shop: "shop-a",
      chat: BUDDY,
      text: "Import my ChatGPT chats",
      at: 100,
      afterDurableId: "",
      occurrenceAfter: 0,
    });
    s.dispatch({ type: "shops", list: [shopA], current: "shop-a", left: [] });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-boot"))).toBe(true);

    // Same-workspace refresh reconciles a newly added pending dismissal for an already-loaded message.
    localStorage.removeItem("manut.chatgptOffer.dismissed");
    resetChatgptOfferForTests();
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-2"), true, {
      shop: "shop-a",
      chat: BUDDY,
      text: "Import my ChatGPT chats",
      at: 100,
      afterDurableId: "",
      occurrenceAfter: 0,
    });
    s.dispatch({ type: "shops", list: [shopA], current: "shop-a", left: [] });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-boot"))).toBe(true);
  });

  it("pairs both delivered errored and non-errored local rows monotonically by timestamp (including clock skew)", () => {
    const prevItems: MessageItem[] = [
      { kind: "user", id: "local-1", ts: 100, text: "Import my ChatGPT chats", error: "lost answer" },
      { kind: "user", id: "local-2", ts: 130, text: "Import my ChatGPT chats" },
    ];
    // Normal clock: both reached server -> local-1 -> msg-1, local-2 -> msg-2 (no swap!).
    const serverNormal = [
      { id: "msg-1", role: "user" as const, text: "Import my ChatGPT chats", ts: 101 },
      { id: "msg-2", role: "user" as const, text: "Import my ChatGPT chats", ts: 131 },
    ];
    expect(hydratedLocalPairs(prevItems, serverNormal)).toEqual([
      ["local-1", "msg-1"],
      ["local-2", "msg-2"],
    ]);

    // Clock skew (+50s on server): still pairs monotonically local-1 -> msg-1, local-2 -> msg-2.
    const serverSkewed = [
      { id: "msg-1", role: "user" as const, text: "Import my ChatGPT chats", ts: 151 },
      { id: "msg-2", role: "user" as const, text: "Import my ChatGPT chats", ts: 181 },
    ];
    expect(hydratedLocalPairs(prevItems, serverSkewed)).toEqual([
      ["local-1", "msg-1"],
      ["local-2", "msg-2"],
    ]);

    // Dismissing local-1 promotes onto msg-1 ONLY (never msg-2).
    const s = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    s.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
    s.dispatch({ type: "local.user", bot: BUDDY, id: "local-1", text: "Import my ChatGPT chats", now: 100_000 });
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-1"), true, {
      shop: "shop-a",
      chat: BUDDY,
      text: "Import my ChatGPT chats",
      at: 100,
      afterDurableId: "",
      occurrenceAfter: 0,
    });
    s.dispatch({ type: "send.failed", bot: BUDDY, id: "local-1", error: "lost answer" });
    s.dispatch({ type: "local.user", bot: BUDDY, id: "local-2", text: "Import my ChatGPT chats", now: 130_000 });
    s.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: 140_000,
      res: { session_id: "s-mono", model: "", provider: "", reasoning: "", running: false, messages: serverNormal },
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-1"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-2"))).toBe(false);
  });

  it("defers pendingExplicit persistence for held rows until handoff/steer start, handles queue reorder and in-flight steer deletion", async () => {
    const store = getStore();
    localStorage.setItem(ONBOARDED_KEY, "1");
    localStorage.setItem(FIRST_RUN_ASK_KEY, "done");
    localStorage.setItem("manut.chatgptOffer", "1");
    store.dispatch({ type: "ui.firstRun", flow: null });
    const shopKey = store.getState().shops.current;
    const { ChatgptInlineOffer } = await import("../chatgpt/Chatgpt");

    // 1. Arch 2: dismissing a held request keeps dismissal in memory and leaves pendingExplicit empty across restart.
    const heldKey = "held-defer-chat";
    act(() => {
      store.dispatch({ type: "chat.opened", bot: heldKey, now: 90_000, res: { session_id: "s-hd", model: "", provider: "", reasoning: "", running: true, messages: [] } });
      store.dispatch({ type: "local.user", bot: heldKey, id: "local-h1", text: "Import my ChatGPT chats", now: 100_000, held: true });
      root.render(<ChatgptInlineOffer chatKey={heldKey} items={store.getState().chats[heldKey]?.items} running={false} />);
    });
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!.click();
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();

    // 2. Arch 1: two identical held requests in a loaded chat -> dismiss second -> delete first -> second hands off and hydrates cleanly -> third shows offer.
    const reorderKey = "held-reorder-chat";
    act(() => {
      store.dispatch({ type: "chat.opened", bot: reorderKey, now: 90_000, res: { session_id: "s-hr", model: "", provider: "", reasoning: "", running: true, messages: [] } });
      store.dispatch({ type: "local.user", bot: reorderKey, id: "local-r1", text: "Import my ChatGPT chats", now: 100_000, held: true });
      store.dispatch({ type: "local.user", bot: reorderKey, id: "local-r2", text: "Import my ChatGPT chats", now: 105_000, held: true });
      root.render(<ChatgptInlineOffer chatKey={reorderKey} items={store.getState().chats[reorderKey]?.items} running={false} />);
    });
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!.click();
    });
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();
    act(() => {
      store.dispatch({ type: "queue.drop", bot: reorderKey, id: "local-r1" });
      store.dispatch({ type: "queue.take", bot: reorderKey, id: "local-r2", now: 106_000, leaving: true });
      store.dispatch({ type: "local.handoff", bot: reorderKey, id: "local-r2" });
    });
    expect(JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]")).toHaveLength(1);
    act(() => {
      store.dispatch({
        type: "chat.opened",
        bot: reorderKey,
        now: 110_000,
        res: {
          session_id: "s-hr",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [{ id: "msg-r2", role: "user", text: "Import my ChatGPT chats", ts: 106 }],
        },
      });
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(shopKey, reorderKey, "msg-r2"))).toBe(true);
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();
    // Third identical request still shows the offer.
    act(() => {
      store.dispatch({ type: "local.user", bot: reorderKey, id: "local-r3", text: "Import my ChatGPT chats", now: 115_000 });
      root.render(<ChatgptInlineOffer chatKey={reorderKey} items={store.getState().chats[reorderKey]?.items} running={false} />);
    });
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')?.getAttribute("data-trigger")).toBe("explicit");

    // 3. PRRT_kwDOV4SctM7HUz4F: deleting a held row while steering keeps pending dismissal if steer succeeds, and clears if steer is rejected.
    act(() => {
      root.unmount();
    });
    root = createRoot(host);
    const fixedSteerMs = 1_700_000_500_000;
    const fixedSteerSec = fixedSteerMs / 1000;
    const nowSpy1 = vi.spyOn(Date, "now").mockReturnValue(fixedSteerMs);
    try {
      for (const outcome of ["ok", "rejected"] as const) {
        localStorage.removeItem("manut.chatgptOffer.dismissed");
        localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
        resetChatgptOfferForTests();
        const sKey = `inflight-steer-${outcome}`;
        act(() => {
          store.dispatch({ type: "chat.opened", bot: sKey, now: fixedSteerMs - 10_000, res: { session_id: `s-${outcome}`, model: "", provider: "", reasoning: "", running: true, messages: [] } });
          store.dispatch({ type: "local.user", bot: sKey, id: "local-st1", text: "Import my ChatGPT chats", now: fixedSteerMs, held: true });
          root.render(<ChatgptInlineOffer chatKey={sKey} items={store.getState().chats[sKey]?.items} running={false} />);
        });
        act(() => {
          host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!.click();
        });
        // Steer starts -> pendingExplicit promoted with exact fixedSteerSec; user deletes row while steering is in flight -> must NOT drop pending yet.
        act(() => {
          store.dispatch({ type: "queue.steering", bot: sKey, id: "local-st1" });
          store.dispatch({ type: "queue.drop", bot: sKey, id: "local-st1" });
        });
        const promoted = JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]");
        expect(promoted, outcome).toHaveLength(1);
        expect(promoted[0].at, outcome).toBe(fixedSteerSec);
        if (outcome === "ok") {
          act(() => {
            store.dispatch({ type: "queue.steered", bot: sKey, id: "local-st1", ok: true, now: fixedSteerMs + 1000 });
            store.dispatch({
              type: "chat.opened",
              bot: sKey,
              now: fixedSteerMs + 5000,
              res: {
                session_id: `s-${outcome}`,
                model: "",
                provider: "",
                reasoning: "",
                running: false,
                messages: [{ id: "msg-st1", role: "user", text: "Import my ChatGPT chats", ts: fixedSteerSec + 1 }],
              },
            });
          });
          expect(isExplicitChatgptOfferDismissed(explicitOfferScope(shopKey, sKey, "msg-st1"))).toBe(true);
        } else {
          act(() => {
            store.dispatch({ type: "queue.steered", bot: sKey, id: "local-st1", ok: false, now: fixedSteerMs + 1000 });
          });
          expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();
        }
      }
    } finally {
      nowSpy1.mockRestore();
    }
  });

  it("does not clear an errored local row's pending fingerprint on a stale chat.opened snapshot whose since predates the send", () => {
    const s = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    s.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
    s.dispatch({ type: "chat.opened", bot: BUDDY, now: 90_000, res: { session_id: "s-stale", model: "", provider: "", reasoning: "", running: false, messages: [] } });
    s.dispatch({ type: "local.user", bot: BUDDY, id: "local-s1", text: "Import my ChatGPT chats", now: 100_000 });
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-s1"), true, {
      shop: "shop-a",
      chat: BUDDY,
      text: "Import my ChatGPT chats",
      at: 100,
      afterDurableId: "",
      occurrenceAfter: 0,
    });
    s.dispatch({ type: "send.failed", bot: BUDDY, id: "local-s1", error: "timeout" });

    // Stale chat.opened whose `since` (95_000) predates or equals (`100_000`) the send: must NOT clear the pending fingerprint.
    for (const staleSince of [95_000, 100_000]) {
      s.dispatch({
        type: "chat.opened",
        bot: BUDDY,
        now: 101_000,
        since: staleSince,
        res: { session_id: "s-stale", model: "", provider: "", reasoning: "", running: false, messages: [] },
      });
      expect(JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]"), `since=${staleSince}`).toHaveLength(1);
    }

    // Fresh chat.opened whose `since` (100_001) strictly postdates send time confirms non-delivery and clears the pending fingerprint.
    s.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: 106_000,
      since: 100_001,
      res: { session_id: "s-stale", model: "", provider: "", reasoning: "", running: false, messages: [] },
    });
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();
  });

  it("prefers earlier local row when two non-error sends compete for one server row under positive server clock skew", () => {
    const prevItems: MessageItem[] = [
      { kind: "user", id: "local-1", ts: 100, text: "Import my ChatGPT chats" },
      { kind: "user", id: "local-2", ts: 130, text: "Import my ChatGPT chats" },
    ];
    // Server clock is +50s ahead and local-2 is still in flight: msg-1 (ts=150) belongs to local-1, NOT local-2.
    const serverMsgs = [{ id: "msg-1", role: "user" as const, text: "Import my ChatGPT chats", ts: 150 }];
    expect(hydratedLocalPairs(prevItems, serverMsgs)).toEqual([["local-1", "msg-1"]]);
  });

  it("handles steer timestamp/anchor refresh (>120s held), demote on refused steer, post-sign-out steer refusal, and normal successful steer hydration", async () => {
    const store = getStore();
    localStorage.setItem(ONBOARDED_KEY, "1");
    localStorage.setItem(FIRST_RUN_ASK_KEY, "done");
    localStorage.setItem("manut.chatgptOffer", "1");
    store.dispatch({ type: "ui.firstRun", flow: null });
    const shopKey = store.getState().shops.current;
    const { ChatgptInlineOffer } = await import("../chatgpt/Chatgpt");

    // 1. Normal successful steer of a long-held row (typed >120s before steering) preserves dismissal across reload + hydration.
    let clockMs = 1_700_000_100_000;
    const rtSteer = new MockRuntime(new MockHost({ now: () => clockMs / 1000 }));
    const sSteer = createStore(rtSteer, {
      firstRoster: "all",
      hiddenBots: () => [],
      resume: () => null,
      now: () => clockMs,
    });
    sSteer.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
    sSteer.dispatch({ type: "chat.opened", bot: BUDDY, now: clockMs, res: { session_id: "s-st-ok", model: "", provider: "", reasoning: "", running: true, messages: [] } });
    // Earlier sent message local-0, plus held message local-1 typed at t=100, then dismissed while held.
    sSteer.dispatch({ type: "local.user", bot: BUDDY, id: "local-0", text: "Import my ChatGPT chats", now: clockMs });
    sSteer.dispatch({ type: "local.user", bot: BUDDY, id: "local-1", text: "Import my ChatGPT chats", now: clockMs, held: true });
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-1"), true, {
      shop: "shop-a",
      chat: BUDDY,
      text: "Import my ChatGPT chats",
      at: clockMs / 1000,
      held: true,
    });
    // 200 seconds later (>120s), local-1 starts steering and succeeds at t+200 -> its pending entry must have fresh `at` = (clockMs/1000).
    clockMs += 200_000;
    sSteer.dispatch({ type: "queue.steering", bot: BUDDY, id: "local-1" });
    sSteer.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-1", ok: true, now: clockMs });
    // Reload before chat.opened and hydrate [msg-0 (t=100), msg-1 (t=300)].
    resetChatgptOfferForTests();
    sSteer.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: clockMs + 5_000,
      res: {
        session_id: "s-st-ok",
        model: "",
        provider: "",
        reasoning: "",
        running: false,
        messages: [
          { id: "msg-0", role: "user", text: "Import my ChatGPT chats", ts: (clockMs - 200_000) / 1000 },
          { id: "msg-1", role: "user", text: "Import my ChatGPT chats", ts: clockMs / 1000 },
        ],
      },
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-1"))).toBe(true);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-0"))).toBe(false);

    // 2. Refused steer whose row stays queued demotes pendingExplicit -> held and computes a fresh anchor on later handoff.
    localStorage.removeItem("manut.chatgptOffer.dismissed");
    localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
    resetChatgptOfferForTests();
    const demoteKey = "demote-refused-steer";
    act(() => {
      store.dispatch({
        type: "chat.opened",
        bot: demoteKey,
        now: 95_000,
        res: { session_id: "s-demote", model: "", provider: "", reasoning: "", running: true, messages: [] },
      });
      store.dispatch({ type: "local.user", bot: demoteKey, id: "local-u1", text: "Import my ChatGPT chats", now: 100_000 });
      root.render(<ChatgptInlineOffer chatKey={demoteKey} items={store.getState().chats[demoteKey]?.items} running={false} />);
    });
    // Dismiss local-u1 (start-of-chat anchored, afterDurableId="").
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!.click();
    });
    // Held local-u2 starts steering (promotes local-u2 into pendingExplicit).
    act(() => {
      store.dispatch({ type: "local.user", bot: demoteKey, id: "local-u2", text: "Import my ChatGPT chats", now: 105_000, held: true });
      root.render(<ChatgptInlineOffer chatKey={demoteKey} items={store.getState().chats[demoteKey]?.items} running={false} />);
    });
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!.click();
    });
    act(() => {
      store.dispatch({ type: "queue.steering", bot: demoteKey, id: "local-u2" });
    });
    expect(JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]")).toHaveLength(2);
    // Steer is confirmed rejected while local-u2 stays queued -> local-u2 demoted back to held (only local-u1 remains).
    act(() => {
      store.dispatch({ type: "queue.steered", bot: demoteKey, id: "local-u2", ok: false, now: 106_000 });
    });
    const afterDemote = JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]");
    expect(afterDemote).toHaveLength(1);
    // Later handoff of local-u2 re-promotes it cleanly with a fresh anchor.
    act(() => {
      store.dispatch({ type: "queue.take", bot: demoteKey, id: "local-u2", now: 107_000, leaving: true });
      store.dispatch({ type: "local.handoff", bot: demoteKey, id: "local-u2" });
    });
    expect(JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]")).toHaveLength(2);

    // 3. Steer refused after deliberate sign-out (draftGen incremented while chat.steer in flight) cleans up pendingExplicit.
    act(() => {
      root.unmount();
    });
    root = createRoot(host);
    localStorage.removeItem("manut.chatgptOffer.dismissed");
    localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
    resetChatgptOfferForTests();
    const { raiseDraftGen } = await import("../app/draftScope");
    let resolveSteer!: (v: { status: "rejected" }) => void;
    const signOutRt = new MockRuntime(new MockHost());
    const origReq = signOutRt.request.bind(signOutRt);
    vi.spyOn(signOutRt, "request").mockImplementation((op, params) => {
      if (op === "chat.steer") {
        return new Promise((res) => {
          resolveSteer = res as unknown as typeof resolveSteer;
        }) as ReturnType<typeof origReq>;
      }
      return origReq(op, params);
    });
    const signOutNowMs = 1_700_000_700_000;
    const signOutStore = createStore(signOutRt, { firstRoster: "all", hiddenBots: () => [], resume: () => null, now: () => signOutNowMs });
    await signOutStore.actions.init();
    await signOutStore.actions.selectBot(BUDDY);
    // Start a turn so the next send is held in the steer queue.
    signOutStore.dispatch({ type: "event", ev: { event: "turn.start", bot: BUDDY, turn_id: "t-so" }, now: signOutNowMs });
    await signOutStore.actions.send("Import my ChatGPT chats", "queue");
    const queuedRow = signOutStore.getState().chats[BUDDY]?.items.find((i) => i.kind === "user" && i.held);
    expect(queuedRow).toBeDefined();
    const soShop = signOutStore.getState().shops.current;
    dismissExplicitChatgptOffer(explicitOfferScope(soShop, BUDDY, queuedRow!.id), true, {
      shop: soShop,
      chat: BUDDY,
      text: "Import my ChatGPT chats",
      at: queuedRow!.ts,
      held: true,
    });
    // Start steering -> promotes pendingExplicit; then deliberate sign-out increments draftGen + dispatches drafts.cleared while steering is in flight.
    const steerPromise = signOutStore.actions.queueSteer(queuedRow!.id, BUDDY);
    expect(JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]")).toHaveLength(1);
    raiseDraftGen();
    signOutStore.dispatch({ type: "drafts.cleared" });
    // Still kept while chat.steer is in flight!
    expect(JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]")).toHaveLength(1);
    // Steer returns rejected -> post-sign-out branch clears pendingExplicit!
    resolveSteer({ status: "rejected" });
    await steerPromise;
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();

    // 4. Mid-steer dismissal in ChatgptInlineOffer uses exact deterministic clock so a long-held row dismissed mid-steer gets fresh `at`.
    localStorage.removeItem("manut.chatgptOffer.dismissed");
    localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
    resetChatgptOfferForTests();
    const midKey = "mid-steer-dismiss";
    const fixedMidMs = 1_700_000_900_000;
    const fixedMidSec = fixedMidMs / 1000;
    const nowSpy2 = vi.spyOn(Date, "now").mockReturnValue(fixedMidMs);
    try {
      act(() => {
        store.dispatch({ type: "chat.opened", bot: midKey, now: (fixedMidSec - 300) * 1000, res: { session_id: "s-ms", model: "", provider: "", reasoning: "", running: true, messages: [] } });
        store.dispatch({ type: "local.user", bot: midKey, id: "local-ms1", text: "Import my ChatGPT chats", now: (fixedMidSec - 300) * 1000, held: true });
        store.dispatch({ type: "queue.steering", bot: midKey, id: "local-ms1" });
        root.render(<ChatgptInlineOffer chatKey={midKey} items={store.getState().chats[midKey]?.items} running={false} />);
      });
      act(() => {
        host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-no"]')!.click();
      });
      const midPending = JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]");
      expect(midPending).toHaveLength(1);
      expect(midPending[0].at).toBe(fixedMidSec);
      expect(shopKey).toBeTruthy();
    } finally {
      nowSpy2.mockRestore();
    }
  });

  it("matches errored send inside monotone DP when non-errored sends cannot match earlier server row", () => {
    // CodeRabbit exact trigger: local-1 (ts 100, errored), local-2 (ts 300, ok), local-3 (ts 301, ok)
    // vs history [msg-1 (ts 101), msg-2 (ts 301)] -> local-1 -> msg-1 and local-2 -> msg-2 (no duplicate local-1).
    const prevItems: MessageItem[] = [
      { kind: "user", id: "local-1", ts: 100, text: "Import my ChatGPT chats", error: "lost answer" },
      { kind: "user", id: "local-2", ts: 300, text: "Import my ChatGPT chats" },
      { kind: "user", id: "local-3", ts: 301, text: "Import my ChatGPT chats" },
    ];
    const serverMsgs = [
      { id: "msg-1", role: "user" as const, text: "Import my ChatGPT chats", ts: 101 },
      { id: "msg-2", role: "user" as const, text: "Import my ChatGPT chats", ts: 301 },
    ];
    expect(hydratedLocalPairs(prevItems, serverMsgs)).toEqual([
      ["local-1", "msg-1"],
      ["local-2", "msg-2"],
    ]);
    const opened = applyOpened(
      { ...emptyChat(), items: prevItems },
      { session_id: "s-dp-err", model: "", provider: "", reasoning: "", running: false, messages: serverMsgs },
      310_000,
      BUDDY,
    );
    const userIds = opened.items.filter((i): i is MessageItem => i.kind === "user").map((u) => u.id);
    expect(userIds).toEqual(["msg-1", "msg-2", "local-3"]);
  });

  it("refreshes row ts, pending at, and final wire hash on local.handoff when file preparation takes >120s", () => {
    let clockMs = 1_700_000_100_000;
    const s = createStore(new MockRuntime(new MockHost({ now: () => clockMs / 1000 })), {
      firstRoster: "all",
      hiddenBots: () => [],
      resume: () => null,
      now: () => clockMs,
    });
    s.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
    s.dispatch({ type: "chat.opened", bot: BUDDY, now: clockMs, res: { session_id: "s-ho", model: "", provider: "", reasoning: "", running: false, messages: [] } });
    // Held row typed and taken at t=100, dismissed while held.
    s.dispatch({ type: "local.user", bot: BUDDY, id: "local-f1", text: "Import my ChatGPT chats", now: clockMs, held: true });
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-f1"), true, {
      shop: "shop-a",
      chat: BUDDY,
      text: "Import my ChatGPT chats",
      at: clockMs / 1000,
      held: true,
    });
    s.dispatch({ type: "queue.take", bot: BUDDY, id: "local-f1", now: clockMs, leaving: true });

    // File preparation takes 200 seconds (>120s) and prepends wire prefix before local.handoff.
    clockMs += 200_000;
    const wireText = "Attached file: export.zip\n\nImport my ChatGPT chats";
    s.dispatch({ type: "local.handoff", bot: BUDDY, id: "local-f1", now: clockMs, sent: wireText });

    const row = s.getState().chats[BUDDY]?.items.find((i): i is MessageItem => i.kind === "user" && i.id === "local-f1");
    expect(row?.ts).toBe(clockMs / 1000);
    expect(row?.sent).toBe(wireText);
    const pending = JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]");
    expect(pending).toHaveLength(1);
    expect(pending[0].at).toBe(clockMs / 1000);

    // Reload before chat.opened and hydrate durable row with final wireText and handoff timestamp -> reconciles cleanly!
    resetChatgptOfferForTests();
    s.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: clockMs + 5_000,
      res: {
        session_id: "s-ho",
        model: "",
        provider: "",
        reasoning: "",
        running: false,
        messages: [{ id: "msg-f1", role: "user", text: wireText, ts: clockMs / 1000 }],
      },
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-f1"))).toBe(true);
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();
  });

  it("counts steerUnknown rows in occurrenceAfter and retires dropped unread steerUnknown pending entries on post-send chat.opened", () => {
    // 1. Loaded chat with a steerUnknown row followed by an identical normal send records steerUnknown in uncertainBefore.
    const anchor = computePendingAnchor(
      [
        { kind: "user", id: "local-su", ts: 100, text: "Import my ChatGPT chats", held: true, steerUnknown: true },
        { kind: "user", id: "local-next", ts: 110, text: "Import my ChatGPT chats" },
      ],
      "local-next",
      true,
    );
    expect(anchor).toEqual({ afterDurableId: "", occurrenceAfter: 0, uncertainBefore: 1 });

    // 2. Dropped unread steerUnknown row: post-send chat.opened with NO durable copy retires pendingExplicit so a later send shows offer;
    //    when chat.opened DOES contain the durable copy, the durable dismissal persists.
    for (const delivered of [false, true] as const) {
      localStorage.removeItem("manut.chatgptOffer.dismissed");
      localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
      resetChatgptOfferForTests();
      const s = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
      s.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
      s.dispatch({ type: "chat.opened", bot: BUDDY, now: 90_000, res: { session_id: "s-su-drop", model: "", provider: "", reasoning: "", running: true, messages: [] } });
      s.dispatch({ type: "local.user", bot: BUDDY, id: "local-su1", text: "Import my ChatGPT chats", now: 100_000, held: true });
      s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-su1", ok: false, now: 101_000, unknown: true });
      dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-su1"), true, {
        shop: "shop-a",
        chat: BUDDY,
        text: "Import my ChatGPT chats",
        at: 100,
        afterDurableId: "",
        occurrenceAfter: 0,
      });
      s.dispatch({ type: "queue.drop", bot: BUDDY, id: "local-su1" });
      expect(JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]"), `delivered=${delivered}`).toHaveLength(1);

      s.dispatch({
        type: "chat.opened",
        bot: BUDDY,
        now: 110_000,
        since: 105_000,
        res: {
          session_id: "s-su-drop",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: delivered ? [{ id: "msg-su1", role: "user", text: "Import my ChatGPT chats", ts: 101 }] : [],
        },
      });
      expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit"), `delivered=${delivered}`).toBeNull();
      if (delivered) {
        expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-su1"))).toBe(true);
      } else {
        // Later identical fresh send within 120s is NOT suppressed.
        s.dispatch({
          type: "chat.opened",
          bot: BUDDY,
          now: 120_000,
          res: {
            session_id: "s-su-drop",
            model: "",
            provider: "",
            reasoning: "",
            running: false,
            messages: [{ id: "msg-fresh", role: "user", text: "Import my ChatGPT chats", ts: 115 }],
          },
        });
        expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-fresh"))).toBe(false);
      }
    }
  });

  it("preserves originating shop for steerUnknown rows across shop.switched and drafts.cleared, and cleans visible steerUnknown rows on post-send chat.opened", () => {
    // 1. Bug 1: steerUnknown row in shop-a -> switch to shop-b (shops updates current BEFORE shop.switched) ->
    //    opening same-key chat in shop-b must NOT clear shop-a's pending entry; switching back to shop-a and opening retires it.
    const s = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    s.dispatch({
      type: "shops",
      list: [
        { id: "shop-a", name: "A", owner: "Fon", role: "owner" },
        { id: "shop-b", name: "B", owner: "Fon", role: "owner" },
      ],
      current: "shop-a",
      left: [],
    });
    s.dispatch({ type: "chat.opened", bot: BUDDY, now: 90_000, res: { session_id: "s-sw-a", model: "", provider: "", reasoning: "", running: true, messages: [] } });
    s.dispatch({ type: "local.user", bot: BUDDY, id: "local-sw1", text: "Import my ChatGPT chats", now: 100_000, held: true });
    s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-sw1", ok: false, now: 101_000, unknown: true });
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-sw1"), true, {
      shop: "shop-a",
      chat: BUDDY,
      text: "Import my ChatGPT chats",
      at: 100,
      afterDurableId: "",
      occurrenceAfter: 0,
    });
    // Real switchShop flow: `shops` updates current -> "shop-b" BEFORE `shop.switched` clears shop-a's chats.
    s.dispatch({
      type: "shops",
      list: [
        { id: "shop-a", name: "A", owner: "Fon", role: "owner" },
        { id: "shop-b", name: "B", owner: "Fon", role: "owner" },
      ],
      current: "shop-b",
      left: [],
    });
    s.dispatch({ type: "shop.switched" });
    // Opening same chat key BUDDY in shop-b must NOT delete shop-a's pending entry.
    s.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: 110_000,
      since: 105_000,
      res: { session_id: "s-sw-b", model: "", provider: "", reasoning: "", running: false, messages: [] },
    });
    const afterShopB = JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]");
    expect(afterShopB).toHaveLength(1);
    expect(afterShopB[0].shop).toBe("shop-a");

    // Switching back to shop-a and opening BUDDY with post-send snapshot and no durable copy retires shop-a's pending entry.
    s.dispatch({
      type: "shops",
      list: [
        { id: "shop-a", name: "A", owner: "Fon", role: "owner" },
        { id: "shop-b", name: "B", owner: "Fon", role: "owner" },
      ],
      current: "shop-a",
      left: [],
    });
    s.dispatch({ type: "shop.switched" });
    s.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: 120_000,
      since: 115_000,
      res: { session_id: "s-sw-a", model: "", provider: "", reasoning: "", running: false, messages: [] },
    });
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();

    // 2. drafts.cleared records steerUnknown under originating shop and retires on post-send chat.opened.
    localStorage.removeItem("manut.chatgptOffer.dismissed");
    localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
    resetChatgptOfferForTests();
    s.dispatch({ type: "local.user", bot: BUDDY, id: "local-dc1", text: "Import my ChatGPT chats", now: 200_000, held: true });
    s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-dc1", ok: false, now: 201_000, unknown: true });
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-dc1"), true, {
      shop: "shop-a",
      chat: BUDDY,
      text: "Import my ChatGPT chats",
      at: 200,
      afterDurableId: "",
      occurrenceAfter: 0,
    });
    s.dispatch({ type: "drafts.cleared" });
    expect(JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]")).toHaveLength(1);
    s.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: 210_000,
      since: 205_000,
      res: { session_id: "s-sw-a", model: "", provider: "", reasoning: "", running: false, messages: [] },
    });
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();

    // 3. Visible steerUnknown row (not dropped): post-send chat.opened with no durable copy retires pendingExplicit
    //    while keeping in-memory dismissal so the visible row stays suppressed.
    localStorage.removeItem("manut.chatgptOffer.dismissed");
    localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
    resetChatgptOfferForTests();
    s.dispatch({ type: "local.user", bot: BUDDY, id: "local-vis1", text: "Import my ChatGPT chats", now: 300_000, held: true });
    s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-vis1", ok: false, now: 301_000, unknown: true });
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-vis1"), true, {
      shop: "shop-a",
      chat: BUDDY,
      text: "Import my ChatGPT chats",
      at: 300,
      afterDurableId: "",
      occurrenceAfter: 0,
    });
    s.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: 310_000,
      since: 305_000,
      res: { session_id: "s-sw-a", model: "", provider: "", reasoning: "", running: false, messages: [] },
    });
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "local-vis1"))).toBe(true);
  });

  it("pairs closer errored local row when two errored sends compete for one server message", () => {
    const prevItems: MessageItem[] = [
      { kind: "user", id: "local-1", ts: 100, text: "Import my ChatGPT chats", error: "lost answer 1" },
      { kind: "user", id: "local-2", ts: 200, text: "Import my ChatGPT chats", error: "lost answer 2" },
    ];
    const serverMsgs = [{ id: "msg-1", role: "user" as const, text: "Import my ChatGPT chats", ts: 201 }];
    expect(hydratedLocalPairs(prevItems, serverMsgs)).toEqual([["local-2", "msg-1"]]);
  });

  it("keeps boundScope intact when a delivered steerUnknown row reconciles on chat.opened while dismissed storage throws", () => {
    // 1. Both visible and dropped steerUnknown rows whose steer DID arrive keep boundScope + pendingRetryTarget if
    //    manut.chatgptOffer.dismissed write fails during chat.opened.
    for (const dropBeforeOpen of [false, true] as const) {
      localStorage.removeItem("manut.chatgptOffer.dismissed");
      localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
      resetChatgptOfferForTests();
      const s = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
      s.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
      s.dispatch({ type: "chat.opened", bot: BUDDY, now: 90_000, res: { session_id: "s-su-b3", model: "", provider: "", reasoning: "", running: true, messages: [] } });
      s.dispatch({ type: "local.user", bot: BUDDY, id: "local-su-b3", text: "Import my ChatGPT chats", now: 100_000, held: true });
      s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-su-b3", ok: false, now: 101_000, unknown: true });
      dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-su-b3"), true, {
        shop: "shop-a",
        chat: BUDDY,
        text: "Import my ChatGPT chats",
        at: 100,
        afterDurableId: "",
        occurrenceAfter: 0,
      });
      if (dropBeforeOpen) s.dispatch({ type: "queue.drop", bot: BUDDY, id: "local-su-b3" });

      const origSetItem = Storage.prototype.setItem;
      const setItemSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k: string, v: string) {
        if (k === "manut.chatgptOffer.dismissed") throw new Error("QuotaExceededError");
        origSetItem.call(this, k, v);
      });
      try {
        s.dispatch({
          type: "chat.opened",
          bot: BUDDY,
          now: 110_000,
          since: 105_000,
          res: {
            session_id: "s-su-b3",
            model: "",
            provider: "",
            reasoning: "",
            running: false,
            messages: [{ id: "msg-su-b3", role: "user", text: "Import my ChatGPT chats", ts: 101 }],
          },
        });
      } finally {
        setItemSpy.mockRestore();
      }
      const boundEntries = JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]");
      expect(boundEntries, `drop=${dropBeforeOpen}`).toHaveLength(1);
      expect(boundEntries[0].boundScope, `drop=${dropBeforeOpen}`).toBe(explicitOfferScope("shop-a", BUDDY, "msg-su-b3"));

      // Once storage recovers, retrying chat.opened (even with a second identical message within 120s) dismisses ONLY msg-su-b3.
      s.dispatch({
        type: "chat.opened",
        bot: BUDDY,
        now: 120_000,
        since: 115_000,
        res: {
          session_id: "s-su-b3",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [
            { id: "msg-su-b3", role: "user", text: "Import my ChatGPT chats", ts: 101 },
            { id: "msg-su-other", role: "user", text: "Import my ChatGPT chats", ts: 115 },
          ],
        },
      });
      expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-su-b3")), `drop=${dropBeforeOpen}`).toBe(true);
      expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-su-other")), `drop=${dropBeforeOpen}`).toBe(false);
      expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit"), `drop=${dropBeforeOpen}`).toBeNull();
    }
  });

  it("retires pending dismissal when a row deleted or signed out during an in-flight steer answers uncertain, and protects re-queued steerUnknown on queue.resend", async () => {
    // 1. Deleted while steering is in flight -> steer answers uncertain -> post-send chat.opened with no durable copy retires pendingExplicit.
    let clockMs = 1_700_000_200_000;
    const s1 = createStore(new MockRuntime(new MockHost({ now: () => clockMs / 1000 })), {
      firstRoster: "all",
      hiddenBots: () => [],
      resume: () => null,
      now: () => clockMs,
    });
    s1.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
    s1.dispatch({ type: "chat.opened", bot: BUDDY, now: clockMs, res: { session_id: "s-inf-u", model: "", provider: "", reasoning: "", running: true, messages: [] } });
    s1.dispatch({ type: "local.user", bot: BUDDY, id: "local-inf1", text: "Import my ChatGPT chats", now: clockMs, held: true });
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-inf1"), true, {
      shop: "shop-a",
      chat: BUDDY,
      text: "Import my ChatGPT chats",
      at: clockMs / 1000,
      held: true,
    });
    s1.dispatch({ type: "queue.steering", bot: BUDDY, id: "local-inf1" });
    s1.dispatch({ type: "queue.drop", bot: BUDDY, id: "local-inf1" });
    s1.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-inf1", ok: false, now: clockMs + 1_000, unknown: true });
    expect(JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]")).toHaveLength(1);
    s1.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: clockMs + 10_000,
      since: clockMs + 5_000,
      res: { session_id: "s-inf-u", model: "", provider: "", reasoning: "", running: false, messages: [] },
    });
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();

    // 2. Deliberate sign-out during queueSteer -> chat.steer resolves uncertain -> post-send chat.opened retires pendingExplicit.
    localStorage.removeItem("manut.chatgptOffer.dismissed");
    localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
    resetChatgptOfferForTests();
    const { raiseDraftGen } = await import("../app/draftScope");
    let resolveSteer!: (v: { status: "uncertain" }) => void;
    const rt = new MockRuntime(new MockHost({ now: () => clockMs / 1000 }));
    const origReq = rt.request.bind(rt);
    vi.spyOn(rt, "request").mockImplementation((op, params) => {
      if (op === "chat.steer") {
        return new Promise((res) => {
          resolveSteer = res as unknown as typeof resolveSteer;
        }) as ReturnType<typeof origReq>;
      }
      return origReq(op, params);
    });
    const s2 = createStore(rt, { firstRoster: "all", hiddenBots: () => [], resume: () => null, now: () => clockMs });
    await s2.actions.init();
    await s2.actions.selectBot(BUDDY);
    s2.dispatch({ type: "event", ev: { event: "turn.start", bot: BUDDY, turn_id: "t-inf-so" }, now: clockMs });
    await s2.actions.send("Import my ChatGPT chats", "queue");
    const queuedRow = s2.getState().chats[BUDDY]?.items.find((i) => i.kind === "user" && i.held);
    expect(queuedRow).toBeDefined();
    const soShop = s2.getState().shops.current;
    dismissExplicitChatgptOffer(explicitOfferScope(soShop, BUDDY, queuedRow!.id), true, {
      shop: soShop,
      chat: BUDDY,
      text: "Import my ChatGPT chats",
      at: queuedRow!.ts,
      held: true,
    });
    const steerPromise = s2.actions.queueSteer(queuedRow!.id, BUDDY);
    raiseDraftGen();
    s2.dispatch({ type: "drafts.cleared" });
    resolveSteer({ status: "uncertain" });
    await steerPromise;
    expect(JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]")).toHaveLength(1);
    s2.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: clockMs + 10_000,
      since: clockMs + 5_000,
      res: { session_id: "s-inf-so", model: "", provider: "", reasoning: "", running: false, messages: [] },
    });
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();

    // 3. queue.resend on a steerUnknown row protects its pending entry if the re-queued copy is then dropped via queue.drop.
    localStorage.removeItem("manut.chatgptOffer.dismissed");
    localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
    resetChatgptOfferForTests();
    s1.dispatch({ type: "local.user", bot: BUDDY, id: "local-rs1", text: "Import my ChatGPT chats", now: clockMs + 20_000, held: true });
    s1.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-rs1", ok: false, now: clockMs + 21_000, unknown: true });
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-rs1"), true, {
      shop: "shop-a",
      chat: BUDDY,
      text: "Import my ChatGPT chats",
      at: (clockMs + 20_000) / 1000,
      afterDurableId: "",
      occurrenceAfter: 0,
    });
    s1.dispatch({ type: "queue.resend", bot: BUDDY, id: "local-rs1" });
    s1.dispatch({ type: "queue.drop", bot: BUDDY, id: "local-rs1" });
    // Still kept until chat.opened confirms whether the first steer landed.
    expect(JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]")).toHaveLength(1);
    s1.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: clockMs + 30_000,
      since: clockMs + 25_000,
      res: { session_id: "s-inf-u", model: "", provider: "", reasoning: "", running: false, messages: [] },
    });
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();

    // 4. queue.resend keeps in-memory dismissal and pending entry intact across chat.opened while row is still queued,
    //    then pairs cleanly onto its durable copy once handed off.
    localStorage.removeItem("manut.chatgptOffer.dismissed");
    localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
    resetChatgptOfferForTests();
    s1.dispatch({ type: "local.user", bot: BUDDY, id: "local-rs2", text: "Import my ChatGPT chats", now: clockMs + 40_000, held: true });
    s1.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-rs2", ok: false, now: clockMs + 41_000, unknown: true });
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-rs2"), true, {
      shop: "shop-a",
      chat: BUDDY,
      text: "Import my ChatGPT chats",
      at: (clockMs + 40_000) / 1000,
      afterDurableId: "",
      occurrenceAfter: 0,
    });
    s1.dispatch({ type: "queue.resend", bot: BUDDY, id: "local-rs2" });
    // Post-send chat.opened with no durable copy while local-rs2 is still queued -> must NOT wipe dismissal or pendingExplicit!
    s1.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: clockMs + 50_000,
      since: clockMs + 45_000,
      res: { session_id: "s-inf-u", model: "", provider: "", reasoning: "", running: false, messages: [] },
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "local-rs2"))).toBe(true);
    expect(JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]")).toHaveLength(1);
    // Hand off and pair onto durable copy on the next chat.opened.
    s1.dispatch({ type: "queue.take", bot: BUDDY, id: "local-rs2", now: clockMs + 55_000, leaving: true });
    s1.dispatch({ type: "local.handoff", bot: BUDDY, id: "local-rs2", now: clockMs + 56_000, sent: "Import my ChatGPT chats" });
    s1.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: clockMs + 60_000,
      since: clockMs + 58_000,
      res: {
        session_id: "s-inf-u",
        model: "",
        provider: "",
        reasoning: "",
        running: false,
        messages: [{ id: "msg-rs2", role: "user", text: "Import my ChatGPT chats", ts: (clockMs + 56_000) / 1000 }],
      },
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-rs2"))).toBe(true);
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();

    // 5. MAX_DROPPED_UNKNOWN_LOCALS (200) cap: recording 201 dropped unknown rows evicts the oldest entry (leaving 200 tracked).
    localStorage.removeItem("manut.chatgptOffer.dismissed");
    localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
    resetChatgptOfferForTests();
    const sCap = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    sCap.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
    sCap.dispatch({ type: "chat.opened", bot: BUDDY, now: 90_000, res: { session_id: "s-cap", model: "", provider: "", reasoning: "", running: true, messages: [] } });
    for (let i = 0; i < 201; i += 1) {
      const id = `local-cap-${i}`;
      const tsMs = 100_000 + i * 1_000;
      const text = `Import my ChatGPT chats #${i}`;
      sCap.dispatch({ type: "local.user", bot: BUDDY, id, text, now: tsMs, held: true });
      sCap.dispatch({ type: "queue.steered", bot: BUDDY, id, ok: false, now: tsMs + 100, unknown: true });
      if (i === 0 || i === 1 || i === 200) {
        dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, id), true, {
          shop: "shop-a",
          chat: BUDDY,
          text,
          at: tsMs / 1000,
          afterDurableId: "",
          occurrenceAfter: 0,
        });
      }
      sCap.dispatch({ type: "queue.drop", bot: BUDDY, id });
    }
    expect(JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]")).toHaveLength(3);
    sCap.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: 500_000,
      since: 400_000,
      res: { session_id: "s-cap", model: "", provider: "", reasoning: "", running: false, messages: [] },
    });
    const afterCap = JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]");
    expect(afterCap).toHaveLength(1);
    expect(afterCap[0].at).toBe(100);
  });

  it("refreshes an existing pending dismissal timestamp and anchor when a resent steerUnknown row hands off >120s later", () => {
    let clockMs = 1_700_000_100_000;
    const s = createStore(new MockRuntime(new MockHost({ now: () => clockMs / 1000 })), {
      firstRoster: "all",
      hiddenBots: () => [],
      resume: () => null,
      now: () => clockMs,
    });
    s.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
    s.dispatch({ type: "chat.opened", bot: BUDDY, now: clockMs, res: { session_id: "s-rs-stale", model: "", provider: "", reasoning: "", running: true, messages: [] } });
    // Dismiss held row, then start steering at t=100 -> promotes into pendingExplicit with at=100.
    s.dispatch({ type: "local.user", bot: BUDDY, id: "local-rs-stale", text: "Import my ChatGPT chats", now: clockMs, held: true });
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-rs-stale"), true, {
      shop: "shop-a",
      chat: BUDDY,
      text: "Import my ChatGPT chats",
      at: clockMs / 1000,
      held: true,
    });
    s.dispatch({ type: "queue.steering", bot: BUDDY, id: "local-rs-stale" });
    s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-rs-stale", ok: false, now: clockMs + 1_000, unknown: true });

    // User resends the unknown steer >120s later (t=300) and hands off at t=300 -> preserves prior unknown entry E(100)
    // alongside a fresh resend entry E'(300, uncertainBefore=1).
    clockMs += 200_000;
    s.dispatch({ type: "queue.resend", bot: BUDDY, id: "local-rs-stale" });
    s.dispatch({ type: "queue.take", bot: BUDDY, id: "local-rs-stale", now: clockMs, leaving: true });
    s.dispatch({ type: "local.handoff", bot: BUDDY, id: "local-rs-stale", now: clockMs, sent: "Import my ChatGPT chats" });

    const refreshed = JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]");
    expect(refreshed).toHaveLength(2);
    expect(refreshed[0].at).toBe(1_700_000_100);
    expect(refreshed[1].at).toBe(clockMs / 1000);
    expect(refreshed[1].uncertainBefore).toBe(1);

    // Reload before chat.opened and hydrate durable copy at t=301 -> reconciles cleanly!
    resetChatgptOfferForTests();
    s.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: clockMs + 5_000,
      res: {
        session_id: "s-rs-stale",
        model: "",
        provider: "",
        reasoning: "",
        running: false,
        messages: [{ id: "msg-rs-stale", role: "user", text: "Import my ChatGPT chats", ts: clockMs / 1000 + 1 }],
      },
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-rs-stale"))).toBe(true);
  });

  it("preserves unknown prior steer entry alongside resend entry across refuse-delete, double-unknown, both-delivered, and resend-only traces", () => {
    const prompt = "Import my ChatGPT chats";

    // Trace A (refuse-then-delete): steer at t=1000 (unknown, Hermes saved R1 at 1001) -> resend + re-steer at t=1200 ->
    // refused -> deleted -> chat.opened [R1(1001)] -> R1 STAYS dismissed.
    {
      localStorage.removeItem("manut.chatgptOffer.dismissed");
      localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
      resetChatgptOfferForTests();
      let clockMs = 1_000_000;
      const s = createStore(new MockRuntime(new MockHost({ now: () => clockMs / 1000 })), {
        firstRoster: "all",
        hiddenBots: () => [],
        resume: () => null,
        now: () => clockMs,
      });
      s.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
      s.dispatch({ type: "chat.opened", bot: BUDDY, now: clockMs, res: { session_id: "s-ta", model: "", provider: "", reasoning: "", running: true, messages: [] } });
      s.dispatch({ type: "local.user", bot: BUDDY, id: "local-ta", text: prompt, now: clockMs, held: true });
      dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-ta"), true, {
        shop: "shop-a",
        chat: BUDDY,
        text: prompt,
        at: clockMs / 1000,
        held: true,
      });
      s.dispatch({ type: "queue.steering", bot: BUDDY, id: "local-ta" });
      s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-ta", ok: false, now: clockMs + 1_000, unknown: true });

      clockMs = 1_200_000;
      s.dispatch({ type: "queue.resend", bot: BUDDY, id: "local-ta" });
      s.dispatch({ type: "queue.steering", bot: BUDDY, id: "local-ta" });
      s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-ta", ok: false, now: clockMs + 1_000 });
      s.dispatch({ type: "queue.drop", bot: BUDDY, id: "local-ta" });

      s.dispatch({
        type: "chat.opened",
        bot: BUDDY,
        now: clockMs + 5_000,
        since: clockMs + 2_000,
        res: {
          session_id: "s-ta",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [{ id: "msg-r1", role: "user", text: prompt, ts: 1001 }],
        },
      });
      expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-r1"))).toBe(true);
      expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();
    }

    // Trace B (unknown twice): steer at t=1000 (unknown) -> resend + re-steer at t=1200 (unknown) ->
    // chat.opened [R1(1001)] -> R1 STAYS dismissed and unused E' is retired.
    {
      localStorage.removeItem("manut.chatgptOffer.dismissed");
      localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
      resetChatgptOfferForTests();
      let clockMs = 1_000_000;
      const s = createStore(new MockRuntime(new MockHost({ now: () => clockMs / 1000 })), {
        firstRoster: "all",
        hiddenBots: () => [],
        resume: () => null,
        now: () => clockMs,
      });
      s.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
      s.dispatch({ type: "chat.opened", bot: BUDDY, now: clockMs, res: { session_id: "s-tb", model: "", provider: "", reasoning: "", running: true, messages: [] } });
      s.dispatch({ type: "local.user", bot: BUDDY, id: "local-tb", text: prompt, now: clockMs, held: true });
      dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-tb"), true, {
        shop: "shop-a",
        chat: BUDDY,
        text: prompt,
        at: clockMs / 1000,
        held: true,
      });
      s.dispatch({ type: "queue.steering", bot: BUDDY, id: "local-tb" });
      s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-tb", ok: false, now: clockMs + 1_000, unknown: true });

      clockMs = 1_200_000;
      s.dispatch({ type: "queue.resend", bot: BUDDY, id: "local-tb" });
      s.dispatch({ type: "queue.steering", bot: BUDDY, id: "local-tb" });
      s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-tb", ok: false, now: clockMs + 1_000, unknown: true });

      s.dispatch({
        type: "chat.opened",
        bot: BUDDY,
        now: clockMs + 5_000,
        since: clockMs + 2_000,
        res: {
          session_id: "s-tb",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [{ id: "msg-r1-b", role: "user", text: prompt, ts: 1001 }],
        },
      });
      expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-r1-b"))).toBe(true);
      expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();
    }

    // Trace C (both delivered + restart): steer at t=1000 (unknown) -> resend hands off at t=1200 -> restart ->
    // chat.opened [R1(1001), R2(1201)] -> BOTH R1 and R2 are dismissed.
    {
      localStorage.removeItem("manut.chatgptOffer.dismissed");
      localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
      resetChatgptOfferForTests();
      let clockMs = 1_000_000;
      const s = createStore(new MockRuntime(new MockHost({ now: () => clockMs / 1000 })), {
        firstRoster: "all",
        hiddenBots: () => [],
        resume: () => null,
        now: () => clockMs,
      });
      s.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
      s.dispatch({ type: "chat.opened", bot: BUDDY, now: clockMs, res: { session_id: "s-tc", model: "", provider: "", reasoning: "", running: true, messages: [] } });
      s.dispatch({ type: "local.user", bot: BUDDY, id: "local-tc", text: prompt, now: clockMs, held: true });
      dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-tc"), true, {
        shop: "shop-a",
        chat: BUDDY,
        text: prompt,
        at: clockMs / 1000,
        held: true,
      });
      s.dispatch({ type: "queue.steering", bot: BUDDY, id: "local-tc" });
      s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-tc", ok: false, now: clockMs + 1_000, unknown: true });

      clockMs = 1_200_000;
      s.dispatch({ type: "queue.resend", bot: BUDDY, id: "local-tc" });
      s.dispatch({ type: "queue.take", bot: BUDDY, id: "local-tc", now: clockMs, leaving: true });
      s.dispatch({ type: "local.handoff", bot: BUDDY, id: "local-tc", now: clockMs, sent: prompt });

      resetChatgptOfferForTests();
      const sAfter = createStore(new MockRuntime(new MockHost({ now: () => clockMs / 1000 })), {
        firstRoster: "all",
        hiddenBots: () => [],
        resume: () => null,
        now: () => clockMs,
      });
      sAfter.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
      sAfter.dispatch({
        type: "chat.opened",
        bot: BUDDY,
        now: clockMs + 5_000,
        res: {
          session_id: "s-tc",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [
            { id: "msg-r1-c", role: "user", text: prompt, ts: 1001 },
            { id: "msg-r2-c", role: "user", text: prompt, ts: 1201 },
          ],
        },
      });
      expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-r1-c"))).toBe(true);
      expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-r2-c"))).toBe(true);
      expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();
    }

    // Trace D (only resend delivered + restart): steer at t=1000 (unknown, never reached server) ->
    // resend hands off at t=1200 -> restart -> chat.opened [R2(1201)] -> R2 is dismissed.
    {
      localStorage.removeItem("manut.chatgptOffer.dismissed");
      localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
      resetChatgptOfferForTests();
      let clockMs = 1_000_000;
      const s = createStore(new MockRuntime(new MockHost({ now: () => clockMs / 1000 })), {
        firstRoster: "all",
        hiddenBots: () => [],
        resume: () => null,
        now: () => clockMs,
      });
      s.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
      s.dispatch({ type: "chat.opened", bot: BUDDY, now: clockMs, res: { session_id: "s-td", model: "", provider: "", reasoning: "", running: true, messages: [] } });
      s.dispatch({ type: "local.user", bot: BUDDY, id: "local-td", text: prompt, now: clockMs, held: true });
      dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-td"), true, {
        shop: "shop-a",
        chat: BUDDY,
        text: prompt,
        at: clockMs / 1000,
        held: true,
      });
      s.dispatch({ type: "queue.steering", bot: BUDDY, id: "local-td" });
      s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-td", ok: false, now: clockMs + 1_000, unknown: true });

      clockMs = 1_200_000;
      s.dispatch({ type: "queue.resend", bot: BUDDY, id: "local-td" });
      s.dispatch({ type: "queue.take", bot: BUDDY, id: "local-td", now: clockMs, leaving: true });
      s.dispatch({ type: "local.handoff", bot: BUDDY, id: "local-td", now: clockMs, sent: prompt });

      resetChatgptOfferForTests();
      const sAfter = createStore(new MockRuntime(new MockHost({ now: () => clockMs / 1000 })), {
        firstRoster: "all",
        hiddenBots: () => [],
        resume: () => null,
        now: () => clockMs,
      });
      sAfter.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
      sAfter.dispatch({
        type: "chat.opened",
        bot: BUDDY,
        now: clockMs + 5_000,
        res: {
          session_id: "s-td",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [{ id: "msg-r2-d", role: "user", text: prompt, ts: 1201 }],
        },
      });
      expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-r2-d"))).toBe(true);
    }

    // Gap 1: failed resend (send.failed) keeps prior unknown first-steer entry E1 intact for reconcilePendingExplicitChatgptOffers.
    {
      localStorage.removeItem("manut.chatgptOffer.dismissed");
      localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
      resetChatgptOfferForTests();
      let clockMs = 1_000_000;
      const s = createStore(new MockRuntime(new MockHost({ now: () => clockMs / 1000 })), {
        firstRoster: "all",
        hiddenBots: () => [],
        resume: () => null,
        now: () => clockMs,
      });
      s.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
      s.dispatch({ type: "chat.opened", bot: BUDDY, now: clockMs, res: { session_id: "s-g1", model: "", provider: "", reasoning: "", running: true, messages: [] } });
      s.dispatch({ type: "local.user", bot: BUDDY, id: "local-g1", text: prompt, now: clockMs, held: true });
      dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-g1"), true, {
        shop: "shop-a",
        chat: BUDDY,
        text: prompt,
        at: clockMs / 1000,
        held: true,
      });
      s.dispatch({ type: "queue.steering", bot: BUDDY, id: "local-g1" });
      s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-g1", ok: false, now: clockMs + 1_000, unknown: true });

      clockMs = 1_200_000;
      s.dispatch({ type: "queue.resend", bot: BUDDY, id: "local-g1" });
      s.dispatch({ type: "queue.take", bot: BUDDY, id: "local-g1", now: clockMs, leaving: true });
      s.dispatch({ type: "local.handoff", bot: BUDDY, id: "local-g1", now: clockMs, sent: prompt });
      s.dispatch({ type: "send.failed", bot: BUDDY, id: "local-g1", error: "network down" });

      s.dispatch({
        type: "chat.opened",
        bot: BUDDY,
        now: clockMs + 5_000,
        since: clockMs + 2_000,
        res: {
          session_id: "s-g1",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [{ id: "msg-r1-g1", role: "user", text: prompt, ts: 1001 }],
        },
      });
      expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-r1-g1"))).toBe(true);
      expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();
    }

    // Gap 2a: row dismissed AFTER queue.resend counts its own unknown earlier steer in uncertainBefore so [R1(1001), R2(1201)]
    // dismisses R2 after restart.
    {
      localStorage.removeItem("manut.chatgptOffer.dismissed");
      localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
      resetChatgptOfferForTests();
      let clockMs = 1_000_000;
      const s = createStore(new MockRuntime(new MockHost({ now: () => clockMs / 1000 })), {
        firstRoster: "all",
        hiddenBots: () => [],
        resume: () => null,
        now: () => clockMs,
      });
      s.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
      s.dispatch({ type: "chat.opened", bot: BUDDY, now: clockMs, res: { session_id: "s-g2a", model: "", provider: "", reasoning: "", running: true, messages: [] } });
      s.dispatch({ type: "local.user", bot: BUDDY, id: "local-g2a", text: prompt, now: clockMs, held: true });
      // Steer at t=1000 while UNDISMISSED -> answer lost (Hermes saved R1 at 1001).
      s.dispatch({ type: "queue.steering", bot: BUDDY, id: "local-g2a" });
      s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-g2a", ok: false, now: clockMs + 1_000, unknown: true });

      clockMs = 1_200_000;
      s.dispatch({ type: "queue.resend", bot: BUDDY, id: "local-g2a" });
      // User dismisses the held resent row AFTER queue.resend, then it hands off at t=1200.
      dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-g2a"), true, {
        shop: "shop-a",
        chat: BUDDY,
        text: prompt,
        at: clockMs / 1000,
        held: true,
      });
      s.dispatch({ type: "queue.take", bot: BUDDY, id: "local-g2a", now: clockMs, leaving: true });
      s.dispatch({ type: "local.handoff", bot: BUDDY, id: "local-g2a", now: clockMs, sent: prompt });

      resetChatgptOfferForTests();
      const sAfter = createStore(new MockRuntime(new MockHost({ now: () => clockMs / 1000 })), {
        firstRoster: "all",
        hiddenBots: () => [],
        resume: () => null,
        now: () => clockMs,
      });
      sAfter.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
      sAfter.dispatch({
        type: "chat.opened",
        bot: BUDDY,
        now: clockMs + 5_000,
        res: {
          session_id: "s-g2a",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [
            { id: "msg-r1-g2a", role: "user", text: prompt, ts: 1001 },
            { id: "msg-r2-g2a", role: "user", text: prompt, ts: 1201 },
          ],
        },
      });
      expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-r2-g2a"))).toBe(true);
      expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-r1-g2a"))).toBe(false);
    }

    // Gap 2b: same post-resend dismissal flow where the re-steer is refused -> pendingExplicit is empty while row stays queued.
    {
      localStorage.removeItem("manut.chatgptOffer.dismissed");
      localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
      resetChatgptOfferForTests();
      let clockMs = 1_000_000;
      const s = createStore(new MockRuntime(new MockHost({ now: () => clockMs / 1000 })), {
        firstRoster: "all",
        hiddenBots: () => [],
        resume: () => null,
        now: () => clockMs,
      });
      s.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
      s.dispatch({ type: "chat.opened", bot: BUDDY, now: clockMs, res: { session_id: "s-g2b", model: "", provider: "", reasoning: "", running: true, messages: [] } });
      s.dispatch({ type: "local.user", bot: BUDDY, id: "local-g2b", text: prompt, now: clockMs, held: true });
      s.dispatch({ type: "queue.steering", bot: BUDDY, id: "local-g2b" });
      s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-g2b", ok: false, now: clockMs + 1_000, unknown: true });

      clockMs = 1_200_000;
      s.dispatch({ type: "queue.resend", bot: BUDDY, id: "local-g2b" });
      dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-g2b"), true, {
        shop: "shop-a",
        chat: BUDDY,
        text: prompt,
        at: clockMs / 1000,
        held: true,
      });
      s.dispatch({ type: "queue.steering", bot: BUDDY, id: "local-g2b" });
      expect(JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]")).toHaveLength(1);
      s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-g2b", ok: false, now: clockMs + 1_000 });
      expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();
    }

    // (c) Loaded-chat stale snapshot (snapshotSinceMs): R steered unknown at 1000 (R1@1001) -> resent & steered unknown at 1300 ->
    //     chat.opened(since=1_250_000, [R1]) dismisses R1 AND keeps E2(1300) pending -> chat.opened(since=1_400_000, [R1, R2@1301]) dismisses R2.
    {
      localStorage.removeItem("manut.chatgptOffer.dismissed");
      localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
      resetChatgptOfferForTests();
      let clockMs = 1_000_000;
      const s = createStore(new MockRuntime(new MockHost({ now: () => clockMs / 1000 })), {
        firstRoster: "all",
        hiddenBots: () => [],
        resume: () => null,
        now: () => clockMs,
      });
      s.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
      s.dispatch({ type: "chat.opened", bot: BUDDY, now: clockMs, res: { session_id: "s-stale-l", model: "", provider: "", reasoning: "", running: true, messages: [] } });
      s.dispatch({ type: "local.user", bot: BUDDY, id: "local-sl", text: prompt, now: clockMs, held: true });
      dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-sl"), true, {
        shop: "shop-a",
        chat: BUDDY,
        text: prompt,
        at: clockMs / 1000,
        held: true,
      });
      s.dispatch({ type: "queue.steering", bot: BUDDY, id: "local-sl" });
      s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-sl", ok: false, now: clockMs + 1_000, unknown: true });

      clockMs = 1_300_000;
      s.dispatch({ type: "queue.resend", bot: BUDDY, id: "local-sl" });
      s.dispatch({ type: "queue.steering", bot: BUDDY, id: "local-sl" });
      s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-sl", ok: false, now: clockMs + 1_000, unknown: true });

      // Stale snapshot (since=1_250_000 < 1_300_000) delivers R1 only: R1 is dismissed while E2(1300) stays pending.
      s.dispatch({
        type: "chat.opened",
        bot: BUDDY,
        now: 1_305_000,
        since: 1_250_000,
        res: {
          session_id: "s-stale-l",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [{ id: "msg-sl-r1", role: "user", text: prompt, ts: 1001 }],
        },
      });
      expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-sl-r1"))).toBe(true);
      const pendingAfterStale = JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]");
      expect(pendingAfterStale).toHaveLength(1);
      expect(pendingAfterStale[0].at).toBe(1300);

      // Fresh snapshot (since=1_400_000) delivers [R1, R2@1301]: R2 is also dismissed and pendingExplicit empties.
      s.dispatch({
        type: "chat.opened",
        bot: BUDDY,
        now: 1_405_000,
        since: 1_400_000,
        res: {
          session_id: "s-stale-l",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [
            { id: "msg-sl-r1", role: "user", text: prompt, ts: 1001 },
            { id: "msg-sl-r2", role: "user", text: prompt, ts: 1301 },
          ],
        },
      });
      expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-sl-r2"))).toBe(true);
      expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();
    }

    // (e) Bound-only entry in a loaded chat (storage fails on chat.opened with no newer resend):
    //     repeated chat.opened while storage still fails keeps boundScope intact and does not wipe E1.
    {
      localStorage.removeItem("manut.chatgptOffer.dismissed");
      localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
      resetChatgptOfferForTests();
      let clockMs = 200_000;
      const s = createStore(new MockRuntime(new MockHost({ now: () => clockMs / 1000 })), {
        firstRoster: "all",
        hiddenBots: () => [],
        resume: () => null,
        now: () => clockMs,
      });
      s.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
      s.dispatch({ type: "chat.opened", bot: BUDDY, now: 190_000, res: { session_id: "s-bo", model: "", provider: "", reasoning: "", running: true, messages: [] } });
      s.dispatch({ type: "local.user", bot: BUDDY, id: "local-r-bo", text: prompt, now: clockMs, held: true });
      dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-r-bo"), true, {
        shop: "shop-a",
        chat: BUDDY,
        text: prompt,
        at: 200,
        held: true,
      });
      s.dispatch({ type: "queue.steering", bot: BUDDY, id: "local-r-bo" });
      s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-r-bo", ok: false, now: clockMs + 1_000, unknown: true });

      // Resend attempt fails via send.failed >120s later so matchLocalTwins leaves local-r-bo errored in prevItems.
      clockMs = 350_000;
      s.dispatch({ type: "queue.resend", bot: BUDDY, id: "local-r-bo" });
      s.dispatch({ type: "queue.take", bot: BUDDY, id: "local-r-bo", now: clockMs, leaving: true });
      s.dispatch({ type: "local.handoff", bot: BUDDY, id: "local-r-bo", now: clockMs, sent: prompt });
      s.dispatch({ type: "send.failed", bot: BUDDY, id: "local-r-bo", error: "offline" });

      const origSetItem = Storage.prototype.setItem;
      const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k: string, v: string) {
        if (k === "manut.chatgptOffer.dismissed") throw new Error("QuotaExceededError");
        origSetItem.call(this, k, v);
      });
      try {
        // 1st chat.opened discards failed retry, binds E1 -> msg-bo-r1, and resolves tracking;
        // 2nd chat.opened while storage still fails keeps boundScope intact.
        for (const tOpen of [365_000, 375_000]) {
          s.dispatch({
            type: "chat.opened",
            bot: BUDDY,
            now: tOpen,
            since: tOpen - 5_000,
            res: {
              session_id: "s-bo",
              model: "",
              provider: "",
              reasoning: "",
              running: false,
              messages: [{ id: "msg-bo-r1", role: "user", text: prompt, ts: 201 }],
            },
          });
        }
      } finally {
        spy.mockRestore();
      }
      const pending = JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]");
      expect(pending).toHaveLength(1);
      expect(pending[0].boundScope).toBe(explicitOfferScope("shop-a", BUDDY, "msg-bo-r1"));
    }

    // (g) PRRT_kwDOV4SctM7HY88I: loaded chat, stale chat.opened(since=1_150_000) arrives AFTER a resent row handed off
    //     at t=1200 (createdMs >= since). reconcileExplicitChatgptOfferId persists R1 and retires E1@1000 while keeping
    //     newer E2@1200 pending, and reconcilePendingExplicitChatgptOffers skips unbound E2@1200 until a fresh snapshot dismisses R2!
    {
      localStorage.removeItem("manut.chatgptOffer.dismissed");
      localStorage.removeItem("manut.chatgptOffer.pendingExplicit");
      resetChatgptOfferForTests();
      let clockMs = 1_000_000;
      const s = createStore(new MockRuntime(new MockHost({ now: () => clockMs / 1000 })), {
        firstRoster: "all",
        hiddenBots: () => [],
        resume: () => null,
        now: () => clockMs,
      });
      s.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
      s.dispatch({ type: "chat.opened", bot: BUDDY, now: clockMs, res: { session_id: "s-r7-since", model: "", provider: "", reasoning: "", running: true, messages: [] } });
      s.dispatch({ type: "local.user", bot: BUDDY, id: "local-1", text: prompt, now: clockMs, held: true });
      dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-1"), true, {
        shop: "shop-a",
        chat: BUDDY,
        text: prompt,
        at: 1000,
        held: true,
      });
      s.dispatch({ type: "queue.steering", bot: BUDDY, id: "local-1" });
      s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-1", ok: false, now: clockMs + 1_000, unknown: true });

      clockMs = 1_200_000;
      s.dispatch({ type: "queue.resend", bot: BUDDY, id: "local-1" });
      s.dispatch({ type: "queue.take", bot: BUDDY, id: "local-1", now: clockMs, leaving: true });
      s.dispatch({ type: "local.handoff", bot: BUDDY, id: "local-1", now: clockMs, sent: prompt });

      // Stale chat.opened (since=1_150_000 <= createdMs 1_200_000) returns [R1@1100]:
      // hydratedLocalPairs pairs local-1(1200) -> R1(1100); reconcileExplicitChatgptOfferId dismisses R1 and retires
      // E1@1000 while keeping newer E2@1200 pending for the next fresh snapshot!
      s.dispatch({
        type: "chat.opened",
        bot: BUDDY,
        now: 1_205_000,
        since: 1_150_000,
        res: {
          session_id: "s-r7-since",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [{ id: "msg-r1-s", role: "user", text: prompt, ts: 1100 }],
        },
      });
      expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-r1-s"))).toBe(true);
      const pendingAfterStale = JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]");
      expect(pendingAfterStale).toHaveLength(1);
      expect(pendingAfterStale[0].at).toBe(1200);

      // Next fresh chat.opened (since=1_300_000) returns [R1@1100, R2@1201]: E2 matches and dismisses R2 too!
      s.dispatch({
        type: "chat.opened",
        bot: BUDDY,
        now: 1_305_000,
        since: 1_300_000,
        res: {
          session_id: "s-r7-since",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [
            { id: "msg-r1-s", role: "user", text: prompt, ts: 1100 },
            { id: "msg-r2-s", role: "user", text: prompt, ts: 1201 },
          ],
        },
      });
      expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-r2-s"))).toBe(true);
      expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();
    }
  });

  it("passes handoff timestamp and final wire text through real sendHeld when draining a held message with an attached file", async () => {
    let clockMs = 1_700_000_100_000;
    const rt = new MockRuntime(new MockHost({ now: () => clockMs / 1000 }));
    const origReq = rt.request.bind(rt);
    let sentWire = "";
    let resolveSend!: () => void;
    const sendDone = new Promise<void>((r) => {
      resolveSend = r;
    });
    vi.spyOn(rt, "request").mockImplementation((op, params) => {
      if (op === "chat.attach") {
        return Promise.resolve({
          ref_text: "@file:/tmp/export.txt",
          text: "[User attached file: export.txt]",
        }) as ReturnType<typeof origReq>;
      }
      if (op === "chat.send") {
        sentWire = (params as { text: string }).text;
        resolveSend();
        return Promise.resolve({ ok: true }) as ReturnType<typeof origReq>;
      }
      return origReq(op, params);
    });
    const s = createStore(rt, { firstRoster: "all", hiddenBots: () => [], resume: () => null, now: () => clockMs });
    await s.actions.init();
    await s.actions.selectBot(BUDDY);
    const shopKey = s.getState().shops.current;
    // Start a turn so sendWithFiles holds the message in the steer queue.
    s.dispatch({ type: "event", ev: { event: "turn.start", bot: BUDDY, turn_id: "t-file-held" }, now: clockMs });
    await s.actions.sendWithFiles(
      "Import my ChatGPT chats",
      [
        {
          name: "export.txt",
          size: 12,
          kind: "file",
          url: null,
          attach: "file",
          read: async () => {
            // File reading takes >120s before local.handoff.
            clockMs += 200_000;
            return btoa("chat export!");
          },
        },
      ],
      "queue",
      BUDDY,
    );
    const heldRow = s.getState().chats[BUDDY]?.items.find((i): i is MessageItem => i.kind === "user" && Boolean(i.held));
    expect(heldRow).toBeDefined();
    dismissExplicitChatgptOffer(explicitOfferScope(shopKey, BUDDY, heldRow!.id), true, {
      shop: shopKey,
      chat: BUDDY,
      text: "Import my ChatGPT chats",
      at: heldRow!.ts,
      held: true,
    });
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();

    // Ending the turn triggers flushQueues() -> real sendHeld(), which reads the file (+200s), attaches it, and dispatches local.handoff.
    s.dispatch({ type: "event", ev: { event: "turn.end", bot: BUDDY, outcome: "done" }, now: clockMs });
    await sendDone;
    await drainMicrotasks();

    expect(sentWire).toContain("Import my ChatGPT chats");
    expect(sentWire).not.toBe("Import my ChatGPT chats");
    const handedRow = s.getState().chats[BUDDY]?.items.find((i): i is MessageItem => i.kind === "user" && i.id === heldRow!.id);
    expect(handedRow?.ts).toBe(clockMs / 1000);
    expect(handedRow?.sent).toBe(sentWire);
    const pending = JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]");
    expect(pending).toHaveLength(1);
    expect(pending[0].at).toBe(clockMs / 1000);

    // Reload before chat.opened and hydrate durable row with final wire text and handoff timestamp -> reconciles cleanly.
    resetChatgptOfferForTests();
    s.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: clockMs + 5_000,
      res: {
        session_id: "s-file-held",
        model: "",
        provider: "",
        reasoning: "",
        running: false,
        messages: [{ id: "msg-file-held", role: "user", text: sentWire, ts: clockMs / 1000 }],
      },
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope(shopKey, BUDDY, "msg-file-held"))).toBe(true);
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();
  });

  it("drops late chat.open and thread.open responses after a workspace switch so they never pollute the new workspace or consume its pending dismissals", async () => {
    const prompt = "Import my ChatGPT chats";
    const rt = new MockRuntime(new MockHost({ now: () => 100 }));
    const origReq = rt.request.bind(rt);
    let resolveLateChatOpen!: (v: {
      session_id: string;
      model: string;
      provider: string;
      reasoning: string;
      running: boolean;
      messages: { id: string; role: string; text: string; ts: number }[];
    }) => void;
    let resolveLateThreadOpen!: (v: {
      thread: string;
      model: string;
      provider: string;
      reasoning: string;
      running: boolean;
      messages: { id: string; role: string; text: string; ts: number }[];
    }) => void;
    let interceptChatOpen = false;
    let interceptThreadOpen = false;
    vi.spyOn(rt, "request").mockImplementation((op, params) => {
      if (op === "chat.open" && interceptChatOpen) {
        interceptChatOpen = false;
        return new Promise((res) => {
          resolveLateChatOpen = res as unknown as typeof resolveLateChatOpen;
        }) as ReturnType<typeof origReq>;
      }
      if ((op as string) === "thread.open" && interceptThreadOpen) {
        interceptThreadOpen = false;
        return new Promise((res) => {
          resolveLateThreadOpen = res as unknown as typeof resolveLateThreadOpen;
        }) as ReturnType<typeof origReq>;
      }
      return origReq(op, params);
    });

    const s = createStore(rt, { firstRoster: "all", hiddenBots: () => [], resume: () => null, now: () => 100_000 });
    s.dispatch({
      type: "shops",
      list: [
        { id: "shop-a", name: "A", owner: "Fon", role: "owner" },
        { id: "shop-b", name: "B", owner: "Fon", role: "owner" },
      ],
      current: "shop-a",
      left: [],
    });
    // Pre-seed a pending explicit dismissal belonging to shop-b.
    dismissExplicitChatgptOffer(explicitOfferScope("shop-b", BUDDY, "local-b1"), true, {
      shop: "shop-b",
      chat: BUDDY,
      text: prompt,
      at: 100,
      afterDurableId: "",
      occurrenceAfter: 0,
    });
    expect(JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]")).toHaveLength(1);

    // 1. Start chat.open on shop-a, then switch to shop-b before chat.open resolves.
    interceptChatOpen = true;
    const openPromise = s.actions.selectBot(BUDDY);
    s.dispatch({
      type: "shops",
      list: [
        { id: "shop-a", name: "A", owner: "Fon", role: "owner" },
        { id: "shop-b", name: "B", owner: "Fon", role: "owner" },
      ],
      current: "shop-b",
      left: [],
    });
    s.dispatch({ type: "shop.switched" });
    resolveLateChatOpen({
      session_id: "s-late-a",
      model: "",
      provider: "",
      reasoning: "",
      running: false,
      messages: [{ id: "msg-late-a", role: "user", text: prompt, ts: 100 }],
    });
    await openPromise;

    expect(Boolean(s.getState().chats[BUDDY]?.loaded)).toBe(false);
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-b", BUDDY, "msg-late-a"))).toBe(false);
    expect(JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]")).toHaveLength(1);

    // 2. Start thread.open on shop-b, switch back to shop-a before it resolves -> late thread.open is dropped too.
    interceptThreadOpen = true;
    const threadPromise = s.actions.openThread(BUDDY, "t-late");
    s.dispatch({
      type: "shops",
      list: [
        { id: "shop-a", name: "A", owner: "Fon", role: "owner" },
        { id: "shop-b", name: "B", owner: "Fon", role: "owner" },
      ],
      current: "shop-a",
      left: [],
    });
    s.dispatch({ type: "shop.switched" });
    resolveLateThreadOpen({
      thread: "t-late",
      model: "",
      provider: "",
      reasoning: "",
      running: false,
      messages: [{ id: "msg-late-t", role: "user", text: prompt, ts: 100 }],
    });
    await threadPromise;
    expect(Boolean(s.getState().chats[folderKey(BUDDY, "t-late")]?.loaded)).toBe(false);
  });

  it("retains a boundScope retry entry when dismissed storage throws during same-run hydration of an unloaded-chat dismissal", () => {
    const prompt = "Import my ChatGPT chats";
    const s = createStore(new MockRuntime(new MockHost({ now: () => 300 })), {
      firstRoster: "all",
      hiddenBots: () => [],
      resume: () => null,
      now: () => 300_000,
    });
    s.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
    expect(Boolean(s.getState().chats[BUDDY]?.loaded)).toBe(false);

    s.dispatch({ type: "local.user", bot: BUDDY, id: "local-ul-b", text: prompt, now: 300_000 });
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-ul-b"), true, {
      shop: "shop-a",
      chat: BUDDY,
      text: prompt,
      at: 300,
      afterDurableId: null,
      occurrenceAfter: 0,
    });
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();

    const origSetItem = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k: string, v: string) {
      if (k === "manut.chatgptOffer.dismissed") throw new Error("QuotaExceededError");
      origSetItem.call(this, k, v);
    });
    try {
      s.dispatch({
        type: "chat.opened",
        bot: BUDDY,
        now: 301_000,
        res: {
          session_id: "s-ul-b",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [{ id: "msg-ul-b1", role: "user", text: prompt, ts: 300 }],
        },
      });
    } finally {
      spy.mockRestore();
    }

    const saved = JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]");
    expect(saved).toHaveLength(1);
    expect(saved[0].boundScope).toBe(explicitOfferScope("shop-a", BUDDY, "msg-ul-b1"));

    // Simulate reload with writable storage -> msg-ul-b1 recovers and pendingExplicit empties.
    resetChatgptOfferForTests();
    s.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: 305_000,
      res: {
        session_id: "s-ul-b",
        model: "",
        provider: "",
        reasoning: "",
        running: false,
        messages: [{ id: "msg-ul-b1", role: "user", text: prompt, ts: 300 }],
      },
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-ul-b1"))).toBe(true);
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();
  });

  it("transfers an unloaded-chat resent unknown-steer dismissal on same-run chat.opened even when since predates the resend", () => {
    const prompt = "Import my ChatGPT chats";
    let clockMs = 1_000_000;
    const s = createStore(new MockRuntime(new MockHost({ now: () => clockMs / 1000 })), {
      firstRoster: "all",
      hiddenBots: () => [],
      resume: () => null,
      now: () => clockMs,
    });
    s.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
    expect(Boolean(s.getState().chats[BUDDY]?.loaded)).toBe(false);

    // Unloaded chat: dismiss held request -> steer unknown -> resend + handoff at t=1200 (still unloaded, no pendingExplicit).
    s.dispatch({ type: "local.user", bot: BUDDY, id: "local-ul-rs", text: prompt, now: clockMs, held: true });
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-ul-rs"), true, {
      shop: "shop-a",
      chat: BUDDY,
      text: prompt,
      at: 1000,
      held: true,
    });
    s.dispatch({ type: "queue.steering", bot: BUDDY, id: "local-ul-rs" });
    s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-ul-rs", ok: false, now: clockMs + 1_000, unknown: true });

    clockMs = 1_200_000;
    s.dispatch({ type: "queue.resend", bot: BUDDY, id: "local-ul-rs" });
    s.dispatch({ type: "queue.take", bot: BUDDY, id: "local-ul-rs", now: clockMs, leaving: true });
    s.dispatch({ type: "local.handoff", bot: BUDDY, id: "local-ul-rs", now: clockMs, sent: prompt });
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();

    // Snapshot with since=1_150_000 (< 1_200_000) swaps local-ul-rs -> msg-ul-rs1: because there is no pendingExplicit
    // entry to fall back on, dismissal reconciliation must transfer the in-memory dismissal to msg-ul-rs1!
    s.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: 1_205_000,
      since: 1_150_000,
      res: {
        session_id: "s-ul-rs",
        model: "",
        provider: "",
        reasoning: "",
        running: false,
        messages: [{ id: "msg-ul-rs1", role: "user", text: prompt, ts: 1100 }],
      },
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-ul-rs1"))).toBe(true);
  });

  it("skips unbound pendingExplicit entries at or after snapshot since so a stale chat.opened never consumes a newer retry dismissal against an earlier copy", () => {
    const prompt = "Import my ChatGPT chats";
    let clockMs = 1_000_000;
    const s = createStore(new MockRuntime(new MockHost({ now: () => clockMs / 1000 })), {
      firstRoster: "all",
      hiddenBots: () => [],
      resume: () => null,
      now: () => clockMs,
    });
    s.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
    s.dispatch({ type: "chat.opened", bot: BUDDY, now: clockMs, res: { session_id: "s-stale-u", model: "", provider: "", reasoning: "", running: true, messages: [] } });

    // 1. Steer at t=1000 while UNDISMISSED -> unknown (server saved R1@1001).
    s.dispatch({ type: "local.user", bot: BUDDY, id: "local-su-st", text: prompt, now: clockMs, held: true });
    s.dispatch({ type: "queue.steering", bot: BUDDY, id: "local-su-st" });
    s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-su-st", ok: false, now: clockMs + 1_000, unknown: true });

    // 2. Resend -> user dismisses held retry -> re-steers at t=1100 (E2@1100, within 120s of R1@1001!).
    clockMs = 1_100_000;
    s.dispatch({ type: "queue.resend", bot: BUDDY, id: "local-su-st" });
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-su-st"), true, {
      shop: "shop-a",
      chat: BUDDY,
      text: prompt,
      at: 1100,
      held: true,
    });
    s.dispatch({ type: "queue.steering", bot: BUDDY, id: "local-su-st" });
    s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-su-st", ok: false, now: clockMs + 1_000, unknown: true });

    // 3. Stale chat.opened(since=1_080_000, [R1@1001]) arrives: E2@1100 (1_100_000 >= 1_080_000) must NOT dismiss R1@1001!
    s.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: 1_105_000,
      since: 1_080_000,
      res: {
        session_id: "s-stale-u",
        model: "",
        provider: "",
        reasoning: "",
        running: false,
        messages: [{ id: "msg-st-r1", role: "user", text: prompt, ts: 1001 }],
      },
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-st-r1"))).toBe(false);
    const pendingAfterStale = JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]");
    expect(pendingAfterStale).toHaveLength(1);
    expect(pendingAfterStale[0].at).toBe(1100);

    // 3b. A same-workspace shops refresh arriving before the fresh snapshot must ALSO respect the cached snapshot's since
    //     so E2@1100 still does NOT falsely dismiss R1@1001!
    s.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-st-r1"))).toBe(false);
    expect(JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]")).toHaveLength(1);

    // 4. Once R1@1001 is separately dismissed (or out of window) and fresh chat.opened(since=1_200_000, [R1, R2@1101]) arrives,
    //    E2@1100 reconciles R2@1101 cleanly and empties pendingExplicit.
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "msg-st-r1"), false);
    s.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: 1_205_000,
      since: 1_200_000,
      res: {
        session_id: "s-stale-u",
        model: "",
        provider: "",
        reasoning: "",
        running: false,
        messages: [
          { id: "msg-st-r1", role: "user", text: prompt, ts: 1001 },
          { id: "msg-st-r2", role: "user", text: prompt, ts: 1101 },
        ],
      },
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-st-r2"))).toBe(true);
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();
  });

  it("re-reads the visible unloaded chat when a refused switchShop settles back on the same workspace after dropping an in-flight chat.open", async () => {
    const rt = new MockRuntime(new MockHost({ now: () => 100 }));
    const origReq = rt.request.bind(rt);
    let resolveFirstOpen!: (v: {
      session_id: string;
      model: string;
      provider: string;
      reasoning: string;
      running: boolean;
      messages: { id: string; role: string; text: string; ts: number }[];
    }) => void;
    let chatOpenCalls = 0;
    vi.spyOn(rt, "request").mockImplementation((op, params) => {
      if (op === "chat.open" && (params as { bot?: string; existing_only?: boolean })?.bot === BUDDY && !(params as { existing_only?: boolean })?.existing_only) {
        chatOpenCalls += 1;
        if (chatOpenCalls === 1) {
          return new Promise((res) => {
            resolveFirstOpen = res as unknown as typeof resolveFirstOpen;
          }) as ReturnType<typeof origReq>;
        }
        return Promise.resolve({
          session_id: "s-reloaded-a",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [{ id: "msg-reloaded-a", role: "user", text: "Hello", ts: 100 }],
        }) as ReturnType<typeof origReq>;
      }
      if (op === "shops.switch") {
        return Promise.reject(new Error("switch refused")) as ReturnType<typeof origReq>;
      }
      if (op === "shops.list") {
        return Promise.resolve({
          shops: [
            { id: "shop-a", name: "A", owner: "Fon", role: "owner" },
            { id: "shop-b", name: "B", owner: "Fon", role: "owner" },
          ],
          current: "shop-a",
          left: [],
        }) as ReturnType<typeof origReq>;
      }
      return origReq(op, params);
    });

    const s = createStore(rt, { firstRoster: "all", hiddenBots: () => [], resume: () => null, now: () => 100_000 });
    s.dispatch({
      type: "shops",
      list: [
        { id: "shop-a", name: "A", owner: "Fon", role: "owner" },
        { id: "shop-b", name: "B", owner: "Fon", role: "owner" },
      ],
      current: "shop-a",
      left: [],
    });

    // 1. Start loading shop-a's selected bot chat (chat.open #1 is in flight).
    const firstSelect = s.actions.selectBot(BUDDY);
    expect(chatOpenCalls).toBe(1);
    expect(Boolean(s.getState().chats[BUDDY]?.loaded)).toBe(false);

    // 2. Attempt switchShop("shop-b") while chat.open #1 is in flight -> switch is refused, shops.list still returns "shop-a".
    await s.actions.switchShop("shop-b");

    // 3. Original chat.open #1 resolves late (dropped because shopMoves incremented), while switchShop's recovery re-read loads shop-a cleanly!
    resolveFirstOpen({
      session_id: "s-stale-a",
      model: "",
      provider: "",
      reasoning: "",
      running: false,
      messages: [{ id: "msg-stale-a", role: "user", text: "Stale", ts: 99 }],
    });
    await firstSelect;
    await drainMicrotasks();

    expect(chatOpenCalls).toBe(2);
    expect(Boolean(s.getState().chats[BUDDY]?.loaded)).toBe(true);
    expect(s.getState().chats[BUDDY]?.items.some((i) => i.id === "msg-reloaded-a")).toBe(true);
    expect(s.getState().chats[BUDDY]?.items.some((i) => i.id === "msg-stale-a")).toBe(false);

    // 4. Open-thread branch: refused switchShop while thread.open is in flight re-reads the visible unloaded thread cleanly.
    let resolveFirstThread!: (v: {
      thread: string;
      model: string;
      provider: string;
      reasoning: string;
      running: boolean;
      messages: { id: string; role: string; text: string; ts: number }[];
    }) => void;
    let threadOpenCalls = 0;
    const origSpyImpl = vi.spyOn(rt, "request");
    origSpyImpl.mockImplementation((op, params) => {
      if ((op as string) === "thread.open") {
        threadOpenCalls += 1;
        if (threadOpenCalls === 1) {
          return new Promise((res) => {
            resolveFirstThread = res as unknown as typeof resolveFirstThread;
          }) as ReturnType<typeof origReq>;
        }
        return Promise.resolve({
          thread: "t-refused",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [{ id: "msg-thread-reloaded", role: "user", text: "Thread fresh", ts: 101 }],
        }) as ReturnType<typeof origReq>;
      }
      if (op === "shops.switch") return Promise.reject(new Error("switch refused")) as ReturnType<typeof origReq>;
      if (op === "shops.list") {
        return Promise.resolve({
          shops: [
            { id: "shop-a", name: "A", owner: "Fon", role: "owner" },
            { id: "shop-b", name: "B", owner: "Fon", role: "owner" },
          ],
          current: "shop-a",
          left: [],
        }) as ReturnType<typeof origReq>;
      }
      return origReq(op, params);
    });
    const firstThread = s.actions.openThread(BUDDY, "t-refused");
    expect(threadOpenCalls).toBe(1);
    await s.actions.switchShop("shop-b");
    resolveFirstThread({
      thread: "t-refused",
      model: "",
      provider: "",
      reasoning: "",
      running: false,
      messages: [{ id: "msg-thread-stale", role: "user", text: "Stale thread", ts: 98 }],
    });
    await firstThread;
    await drainMicrotasks();
    const tKey = folderKey(BUDDY, "t-refused");
    expect(threadOpenCalls).toBe(2);
    expect(Boolean(s.getState().chats[tKey]?.loaded)).toBe(true);
    expect(s.getState().chats[tKey]?.items.some((i) => i.id === "msg-thread-reloaded")).toBe(true);
    expect(s.getState().chats[tKey]?.items.some((i) => i.id === "msg-thread-stale")).toBe(false);
  });

  it("does not fire a premature chat.open when an older refused switchShop's shops.list resolves while a newer switchShop is in flight", async () => {
    const rt = new MockRuntime(new MockHost({ now: () => 100 }));
    const origReq = rt.request.bind(rt);
    let chatOpenCalls = 0;
    let resolveList1!: (v: {
      shops: { id: string; name: string; owner: string; role: "owner" }[];
      current: string;
      left: never[];
    }) => void;
    let resolveSwitch2!: () => void;
    const shops = [
      { id: "shop-a", name: "A", owner: "Fon", role: "owner" as const },
      { id: "shop-b", name: "B", owner: "Fon", role: "owner" as const },
      { id: "shop-c", name: "C", owner: "Fon", role: "owner" as const },
    ];
    vi.spyOn(rt, "request").mockImplementation((op, params) => {
      if (op === "chat.open" && (params as { bot?: string; existing_only?: boolean })?.bot === BUDDY && !(params as { existing_only?: boolean })?.existing_only) {
        chatOpenCalls += 1;
        return new Promise(() => {}) as ReturnType<typeof origReq>;
      }
      if (op === "shops.switch") {
        const target = (params as { shop?: string })?.shop;
        if (target === "shop-b") return Promise.reject(new Error("refused b")) as ReturnType<typeof origReq>;
        return new Promise<unknown>((res) => {
          resolveSwitch2 = () => res({ ok: true });
        }) as ReturnType<typeof origReq>;
      }
      if (op === "shops.list") {
        return new Promise((res) => {
          resolveList1 = res as unknown as typeof resolveList1;
        }) as ReturnType<typeof origReq>;
      }
      return origReq(op, params);
    });

    const s = createStore(rt, { firstRoster: "all", hiddenBots: () => [], resume: () => null, now: () => 100_000 });
    s.dispatch({ type: "shops", list: shops, current: "shop-a", left: [] });

    // 1. BUDDY is selected and unloaded (chat.open #1 in flight).
    void s.actions.selectBot(BUDDY);
    expect(chatOpenCalls).toBe(1);

    // 2. Switch #1 ("shop-b") is refused -> enters loadShops() (shops.list #1 in flight).
    const switch1 = s.actions.switchShop("shop-b");
    await drainMicrotasks();

    // 3. Switch #2 ("shop-c") starts while shops.list #1 is still in flight -> hold now belongs to switch #2.
    const switch2 = s.actions.switchShop("shop-c");
    await drainMicrotasks();

    // 4. Switch #1's shops.list resolves with "shop-a": hold was NOT lifted (switch #2 is active), so NO premature chat.open may fire!
    resolveList1({ shops, current: "shop-a", left: [] });
    await switch1;
    await drainMicrotasks();

    expect(chatOpenCalls).toBe(1);
    expect(Boolean(s.getState().chats[BUDDY]?.loaded)).toBe(false);
    // Clean up switch2's pending promise (let switch2 finish settling without hanging).
    resolveSwitch2();
    void switch2;
  });

  it("dismisses paired durable copy AND retains newer post-queue.resend pending entry when a stale chat.opened arrives after handoff", () => {
    const prompt = "Import my ChatGPT chats";
    let clockMs = 1_000_000;
    const s = createStore(new MockRuntime(new MockHost({ now: () => clockMs / 1000 })), {
      firstRoster: "all",
      hiddenBots: () => [],
      resume: () => null,
      now: () => clockMs,
    });
    s.dispatch({ type: "shops", list: [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" }], current: "shop-a", left: [] });
    s.dispatch({ type: "chat.opened", bot: BUDDY, now: clockMs, res: { session_id: "s-f2", model: "", provider: "", reasoning: "", running: true, messages: [] } });

    // 1. Undismissed steer at t=1000 answers unknown (Hermes saved R1@1001).
    s.dispatch({ type: "local.user", bot: BUDDY, id: "local-f2", text: prompt, now: clockMs, held: true });
    s.dispatch({ type: "queue.steering", bot: BUDDY, id: "local-f2" });
    s.dispatch({ type: "queue.steered", bot: BUDDY, id: "local-f2", ok: false, now: clockMs + 1_000, unknown: true });

    // 2. Resend -> user dismisses held retry -> hands off at t=1100 (E2@1100, ub=1).
    clockMs = 1_100_000;
    s.dispatch({ type: "queue.resend", bot: BUDDY, id: "local-f2" });
    dismissExplicitChatgptOffer(explicitOfferScope("shop-a", BUDDY, "local-f2"), true, {
      shop: "shop-a",
      chat: BUDDY,
      text: prompt,
      at: 1100,
      held: true,
    });
    s.dispatch({ type: "queue.take", bot: BUDDY, id: "local-f2", now: clockMs, leaving: true });
    s.dispatch({ type: "local.handoff", bot: BUDDY, id: "local-f2", now: clockMs, sent: prompt });

    // 3. Stale chat.opened(since=1_080_000, [R1@1001]) swaps local-f2 -> R1: R1 MUST be dismissed AND E2@1100 MUST stay pending!
    s.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: 1_105_000,
      since: 1_080_000,
      res: {
        session_id: "s-f2",
        model: "",
        provider: "",
        reasoning: "",
        running: false,
        messages: [{ id: "msg-f2-r1", role: "user", text: prompt, ts: 1001 }],
      },
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-f2-r1"))).toBe(true);
    const pendingAfterStale = JSON.parse(localStorage.getItem("manut.chatgptOffer.pendingExplicit") ?? "[]");
    expect(pendingAfterStale).toHaveLength(1);
    expect(pendingAfterStale[0].at).toBe(1100);

    // 4. Fresh chat.opened(since=1_200_000, [R1@1001, R2@1101]) reconciles E2 onto R2 and empties pendingExplicit!
    s.dispatch({
      type: "chat.opened",
      bot: BUDDY,
      now: 1_205_000,
      since: 1_200_000,
      res: {
        session_id: "s-f2",
        model: "",
        provider: "",
        reasoning: "",
        running: false,
        messages: [
          { id: "msg-f2-r1", role: "user", text: prompt, ts: 1001 },
          { id: "msg-f2-r2", role: "user", text: prompt, ts: 1101 },
        ],
      },
    });
    expect(isExplicitChatgptOfferDismissed(explicitOfferScope("shop-a", BUDDY, "msg-f2-r2"))).toBe(true);
    expect(localStorage.getItem("manut.chatgptOffer.pendingExplicit")).toBeNull();
  });

  it("ignores a stale signed_out shops.list failure after a newer shops.list already succeeded", async () => {
    const rt = new MockRuntime(new MockHost({ now: () => 100 }));
    const origReq = rt.request.bind(rt);
    let rejectList1!: (e: unknown) => void;
    let listCalls = 0;
    const shops = [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" as const }];
    vi.spyOn(rt, "request").mockImplementation((op, params) => {
      if (op === "shops.list") {
        listCalls += 1;
        if (listCalls === 1) {
          return new Promise((_, rej) => {
            rejectList1 = rej;
          }) as ReturnType<typeof origReq>;
        }
        return Promise.resolve({ shops, current: "shop-a", left: [] }) as ReturnType<typeof origReq>;
      }
      return origReq(op, params);
    });

    let onAnyCb!: (ev: unknown) => void;
    const origOnAny = rt.onAny.bind(rt);
    vi.spyOn(rt, "onAny").mockImplementation((fn) => {
      onAnyCb = fn as (ev: unknown) => void;
      return origOnAny(fn);
    });
    const s = createStore(rt, { firstRoster: "all", hiddenBots: () => [], resume: () => null, now: () => 100_000 });
    const initPromise = s.actions.init();
    await drainMicrotasks();
    // Trigger a newer shops.list via a shops.update bridge event while read 1 is still in flight.
    onAnyCb({ event: "shops.update" });
    await drainMicrotasks();
    expect(s.getState().shops.current).toBe("shop-a");
    expect(s.getState().shops.list).toHaveLength(1);

    // Stale read 1 now fails with signed_out -> must NOT wipe the newer shop list or current workspace!
    rejectList1({ code: "signed_out", message: "signed out" });
    await initPromise;
    await drainMicrotasks();
    expect(s.getState().shops.current).toBe("shop-a");
    expect(s.getState().shops.list).toHaveLength(1);
  });

  it("re-reads stale loaded chats and unselected online listed chats when a refused switchShop lifts back on the same workspace", async () => {
    const rt = new MockRuntime(new MockHost({ now: () => 100 }));
    const origReq = rt.request.bind(rt);
    const shops = [
      { id: "shop-a", name: "A", owner: "Fon", role: "owner" as const },
      { id: "shop-b", name: "B", owner: "Fon", role: "owner" as const },
    ];
    const openCounts: Record<string, number> = {};
    vi.spyOn(rt, "request").mockImplementation((op, params) => {
      if (op === "chat.open" && !(params as { existing_only?: boolean })?.existing_only) {
        const bot = (params as { bot: string }).bot;
        openCounts[bot] = (openCounts[bot] ?? 0) + 1;
        if (bot === "pim") return Promise.reject(new Error("pim offline")) as ReturnType<typeof origReq>;
        return Promise.resolve({
          session_id: `s-${bot}-${openCounts[bot]}`,
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [{ id: `msg-${bot}-${openCounts[bot]}`, role: "user", text: "Hello", ts: 100 }],
        }) as ReturnType<typeof origReq>;
      }
      if (op === "shops.switch") return Promise.reject(new Error("switch refused")) as ReturnType<typeof origReq>;
      if (op === "shops.list") return Promise.resolve({ shops, current: "shop-a", left: [] }) as ReturnType<typeof origReq>;
      return origReq(op, params);
    });

    const s = createStore(rt, { firstRoster: "all", hiddenBots: () => [], resume: () => null, now: () => 100_000 });
    s.dispatch({ type: "shops", list: shops, current: "shop-a", left: [] });
    s.dispatch({
      type: "bots",
      bots: [
        { name: BUDDY, status: "running", model: "", provider: "", skills: [] },
        { name: "nam", status: "running", model: "", provider: "", skills: [] },
        { name: "pim", status: "running", model: "", provider: "", skills: [] },
      ] as never,
    });
    s.dispatch({ type: "ui.roster", roster: [BUDDY, "nam", "pim"] });
    // (a) BUDDY is loaded and selected, then marked stale (e.g. reconnect while refused switch runs);
    // (b) "nam" is an unselected online listed bot whose chat is still unloaded;
    // (c) "pim" is a listed background bot whose recovery chat.open rejects silently without clobbering lastError.
    await s.actions.selectBot(BUDDY);
    expect(openCounts[BUDDY]).toBe(1);
    s.dispatch({ type: "conn", status: "open", now: 100_500 });
    s.dispatch({ type: "conn", status: "closed", now: 101_000 });
    expect(s.getState().chats[BUDDY]?.stale).toBe(true);
    expect(Boolean(s.getState().chats.nam?.loaded)).toBe(false);

    // Refused switchShop settles back on shop-a -> lifts hold and recovers stale BUDDY + unloaded "nam",
    // while background "pim" rejection does NOT overwrite lastError (which holds only the switch refusal).
    await s.actions.switchShop("shop-b");
    await drainMicrotasks();

    expect(openCounts[BUDDY]).toBe(2);
    expect(s.getState().chats[BUDDY]?.stale).toBe(false);
    expect(openCounts.nam).toBe(1);
    expect(Boolean(s.getState().chats.nam?.loaded)).toBe(true);
    expect(openCounts.pim).toBe(1);
    expect(s.getState().lastError).toBe("Couldn't open B.");
  });

  it("does not let a superseded switchShop clear a newer workspace's active one-time ChatGPT offer", async () => {
    const rt = new MockRuntime(new MockHost({ now: () => 100 }));
    const origReq = rt.request.bind(rt);
    const shops = [
      { id: "shop-a", name: "A", owner: "Fon", role: "owner" as const },
      { id: "shop-b", name: "B", owner: "Fon", role: "owner" as const },
      { id: "shop-c", name: "C", owner: "Fon", role: "owner" as const },
    ];
    let resolveSwitchB!: () => void;
    let currentShop = "shop-a";
    vi.spyOn(rt, "request").mockImplementation((op, params) => {
      if (op === "shops.switch") {
        const target = (params as { shop?: string })?.shop ?? "";
        if (target === "shop-b") {
          return new Promise<unknown>((res) => {
            resolveSwitchB = () => res({ ok: true });
          }) as ReturnType<typeof origReq>;
        }
        currentShop = target;
        return Promise.resolve({ ok: true }) as ReturnType<typeof origReq>;
      }
      if (op === "shops.list") return Promise.resolve({ shops, current: currentShop, left: [] }) as ReturnType<typeof origReq>;
      return origReq(op, params);
    });

    const s = createStore(rt, { firstRoster: "all", hiddenBots: () => [], resume: () => null, now: () => 100_000 });
    s.dispatch({ type: "shops", list: shops, current: "shop-a", left: [] });

    // 1. Switch #1 to shop-b hangs in flight.
    const switchB = s.actions.switchShop("shop-b");
    await drainMicrotasks();

    // 2. Newer switch #2 to shop-c completes and shop-c claims the one-time inline ChatGPT offer.
    await s.actions.switchShop("shop-c");
    expect(s.getState().shops.current).toBe("shop-c");
    armChatgptOffer();
    expect(claimChatgptAutoOffer("shop-c", BUDDY)).toBe(true);
    expect(isActiveChatgptAutoOffer("shop-c", BUDDY)).toBe(true);

    // 3. Stale switch #1 to shop-b resolves late -> MUST NOT clear shop-c's active offer!
    resolveSwitchB();
    await switchB;
    await drainMicrotasks();
    expect(isActiveChatgptAutoOffer("shop-c", BUDDY)).toBe(true);
  });

  it("advances listShown on signed_out failure so an older in-flight shops.list success cannot overwrite sign-out or trigger showShop", async () => {
    const rt = new MockRuntime(new MockHost({ now: () => 100 }));
    const origReq = rt.request.bind(rt);
    let resolveList1!: (v: {
      shops: { id: string; name: string; owner: string; role: "owner" }[];
      current: string;
      left: never[];
    }) => void;
    let listCalls = 0;
    let countBots = false;
    let botsCallsAfterSignOut = 0;
    const shops = [{ id: "shop-a", name: "A", owner: "Fon", role: "owner" as const }];
    vi.spyOn(rt, "request").mockImplementation((op, params) => {
      if (op === "shops.list") {
        listCalls += 1;
        if (listCalls === 1) {
          return new Promise((res) => {
            resolveList1 = res as unknown as typeof resolveList1;
          }) as ReturnType<typeof origReq>;
        }
        return Promise.reject({ code: "signed_out", message: "signed out" }) as ReturnType<typeof origReq>;
      }
      if (op === "bots.list" && countBots) botsCallsAfterSignOut += 1;
      return origReq(op, params);
    });

    let onAnyCb!: (ev: unknown) => void;
    const origOnAny = rt.onAny.bind(rt);
    vi.spyOn(rt, "onAny").mockImplementation((fn) => {
      onAnyCb = fn as (ev: unknown) => void;
      return origOnAny(fn);
    });

    const s = createStore(rt, { firstRoster: "all", hiddenBots: () => [], resume: () => null, now: () => 100_000 });
    const initPromise = s.actions.init();
    await drainMicrotasks();
    // Read 2 fails with signed_out while read 1 is still in flight.
    onAnyCb({ event: "shops.update" });
    await drainMicrotasks();
    expect(s.getState().shops.loaded).toBe(true);
    expect(s.getState().shops.current).toBeNull();
    expect(s.getState().shops.list).toEqual([]);

    // Older read 1 now resolves with shops -> must be ignored (no overwrite, no showShop/bots.list)!
    countBots = true;
    resolveList1({ shops, current: "shop-a", left: [] });
    await initPromise;
    await drainMicrotasks();
    expect(s.getState().shops.current).toBeNull();
    expect(s.getState().shops.list).toEqual([]);
    expect(botsCallsAfterSignOut).toBe(0);
  });

  it("allows a post-refused-switch unlisted peekAsks to run even while a pre-switch peek for the same bot is still in flight", async () => {
    const rt = new MockRuntime(new MockHost({ now: () => 100 }));
    const origReq = rt.request.bind(rt);
    const shops = [
      { id: "shop-a", name: "A", owner: "Fon", role: "owner" as const },
      { id: "shop-b", name: "B", owner: "Fon", role: "owner" as const },
    ];
    let resolvePeek1!: (v: {
      session_id: string;
      model: string;
      provider: string;
      reasoning: string;
      running: boolean;
      messages: never[];
    }) => void;
    let resolvePeek2!: (v: {
      session_id: string;
      model: string;
      provider: string;
      reasoning: string;
      running: boolean;
      messages: never[];
    }) => void;
    let peekCalls = 0;
    vi.spyOn(rt, "request").mockImplementation((op, params) => {
      const p = params as { bot?: string; existing_only?: boolean } | undefined;
      if (op === "chat.open" && p?.bot === "ghost" && p?.existing_only) {
        peekCalls += 1;
        if (peekCalls === 1) {
          return new Promise((res) => {
            resolvePeek1 = res as unknown as typeof resolvePeek1;
          }) as ReturnType<typeof origReq>;
        }
        if (peekCalls === 2) {
          return new Promise((res) => {
            resolvePeek2 = res as unknown as typeof resolvePeek2;
          }) as ReturnType<typeof origReq>;
        }
        return Promise.resolve({
          session_id: `s-ghost-${peekCalls}`,
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [],
        }) as ReturnType<typeof origReq>;
      }
      if (op === "bots.list") {
        return Promise.resolve({
          bots: [
            { name: BUDDY, status: "running", model: "", provider: "", skills: [] },
            { name: "ghost", status: "running", model: "", provider: "", skills: [] },
          ],
        }) as unknown as ReturnType<typeof origReq>;
      }
      if (op === "shops.switch") return Promise.reject(new Error("switch refused")) as ReturnType<typeof origReq>;
      if (op === "shops.list") return Promise.resolve({ shops, current: "shop-a", left: [] }) as ReturnType<typeof origReq>;
      return origReq(op, params);
    });

    let onAnyCb!: (ev: unknown) => void;
    const origOnAny = rt.onAny.bind(rt);
    vi.spyOn(rt, "onAny").mockImplementation((fn) => {
      onAnyCb = fn as (ev: unknown) => void;
      return origOnAny(fn);
    });

    // firstRoster: "default" puts only BUDDY on the sidebar so "ghost" is unlisted and peeked on init().
    const s = createStore(rt, { firstRoster: "default", hiddenBots: () => [], resume: () => null, now: () => 100_000 });
    const initPromise = s.actions.init();
    await drainMicrotasks();
    expect(peekCalls).toBe(1);

    // Refused switchShop lifts hold back on shop-a while pre-switch peek #1 for "ghost" is still hanging:
    // generation-keyed peeking MUST allow peek #2 to run instead of being suppressed by peek #1!
    await s.actions.switchShop("shop-b");
    await drainMicrotasks();
    expect(peekCalls).toBe(2);

    // Resolve stale peek #1 while peek #2 is still in flight, then trigger a same-generation peek via bot.restarted:
    // guarded finally must NOT delete peek #2's mark, so peekCalls stays 2 (not 3)!
    resolvePeek1({ session_id: "s-ghost-1", model: "", provider: "", reasoning: "", running: false, messages: [] });
    await initPromise;
    await drainMicrotasks();
    onAnyCb({ event: "bot.restarted", bot: "ghost", ok: true });
    await drainMicrotasks();
    expect(peekCalls).toBe(2);

    resolvePeek2({ session_id: "s-ghost-2", model: "", provider: "", reasoning: "", running: false, messages: [] });
    await drainMicrotasks();
  });

  it("ignores replayed message events when no turn is active, keeping manut.chatgptOffer pending until a real live result completes", async () => {
    const store = getStore();
    localStorage.setItem(ONBOARDED_KEY, "1");
    localStorage.setItem(FIRST_RUN_ASK_KEY, "done");
    store.dispatch({ type: "ui.firstRun", flow: null });
    armChatgptOffer();
    expect(localStorage.getItem("manut.chatgptOffer")).toBe("pending");

    await act(async () => {
      await store.actions.selectBot(BUDDY);
      root.render(<Chat />);
    });
    const nowSec = Math.floor(Date.now() / 1000) + 120;
    // Hydrate a prior user message, then emit a replayed assistant message event while no turn is active.
    act(() => {
      store.dispatch({
        type: "chat.opened",
        bot: BUDDY,
        now: Date.now(),
        res: {
          session_id: "s-replay",
          model: "",
          provider: "",
          reasoning: "",
          running: false,
          messages: [{ id: "hist-u-replay", role: "user", text: "Earlier task", ts: nowSec }],
        },
      });
      store.dispatch({
        type: "event",
        ev: { event: "message", bot: BUDDY, id: "hist-a-replay", text: "Replayed answer", replay: true },
        now: Date.now(),
      });
    });
    await drainMicrotasks();

    // Replayed message event must NOT mark history as live or burn the pending offer.
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();
    expect(localStorage.getItem("manut.chatgptOffer")).toBe("pending");

    // A genuine non-replayed live completion now claims and renders the inline offer once.
    act(() => {
      store.dispatch({ type: "local.user", bot: BUDDY, id: "local-after-replay", text: "Live task", now: Date.now() });
      store.dispatch({
        type: "event",
        ev: { event: "message", bot: BUDDY, id: "live-after-replay", text: "Fresh live result." },
        now: Date.now(),
      });
    });
    await drainMicrotasks();
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')?.getAttribute("data-trigger")).toBe("first-result");
    expect(localStorage.getItem("manut.chatgptOffer")).toBe("1");
  });

  it("keeps optional setup reachable from Settings in all four locales and both themes", () => {
    for (const theme of ["light", "dark"] as const) {
      document.documentElement.setAttribute("data-theme", theme);
      for (const lang of LANGS) {
        setLang(lang);
        const onSetUp = vi.fn();
        act(() => {
          root.render(<ShopSettings shop={{ ...EMPTY_SHOP, shop: "Northlight Studio" }} onSetUp={onSetUp} />);
        });
        const btn = host.querySelector<HTMLButtonElement>('[data-testid="set-shop-setup"]');
        expect(btn?.textContent, `${theme}/${lang}`).toBe(DICT[lang]["onb.set.again"]);
        act(() => {
          btn!.click();
        });
        expect(onSetUp).toHaveBeenCalledTimes(1);
      }
    }
    document.documentElement.removeAttribute("data-theme");
  });
});
