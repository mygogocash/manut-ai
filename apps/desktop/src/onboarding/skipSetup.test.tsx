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
import { armChatgptOffer, isActiveChatgptAutoOffer, resetChatgptOfferForTests } from "../chatgpt/offer";
import { closeChatgpt } from "../chatgpt/open";
import { setChatStoreForTests } from "../chatgpt/store";
import { DICT, LANGS, setLang } from "../i18n";
import { BUDDY } from "../lib/lead";
import { HELPED_SHOP, OWN_SHOP } from "../runtime/mock/shops";
import { getStore } from "../state/store";
import { FIRST_RUN_ASK_KEY, ONBOARDED_KEY, startFlow } from "./flow";
import { EMPTY_SHOP, SHOP_KEY } from "./shop";
import { ShopSettings } from "./ShopSettings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function flush(turns = 4) {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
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
    await flush();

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
    await flush();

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
    await flush();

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
    await flush();

    // Error is announced, setup stays open, nothing was half-saved, and focus returns to Skip for keyboard retry.
    expect(host.querySelector('[data-testid="frun-make-err"]')?.textContent).toBe(DICT.en["onb.makeErr"]);
    expect(localStorage.getItem(ONBOARDED_KEY)).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('[data-testid="frun-skip"]'));

    setSpy.mockRestore();
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="frun-skip"]')!.click();
    });
    await flush();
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
    await flush();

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
    await flush();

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
    await flush();
    const explicit = host.querySelector('[data-testid="gpt-inline-offer"]');
    expect(explicit).not.toBeNull();
    expect(explicit?.getAttribute("data-trigger")).toBe("explicit");
    expect(storeSpy).not.toHaveBeenCalled();

    // Clicking Yes opens the import dialog at step "start" (still zero file access) and Escape returns focus to the composer.
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="gpt-inline-yes"]')!.click();
    });
    await flush();
    expect(document.querySelector('[data-testid="gpt-import"]')?.getAttribute("data-step")).toBe("start");
    expect(storeSpy).not.toHaveBeenCalled();

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    await flush();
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
    await flush();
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
    await flush();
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
    await flush();
    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();

    // Switch workspaces A -> B -> A: dismissed explicit offer must not resurrect.
    await act(async () => {
      await store.actions.switchShop(HELPED_SHOP);
      await store.actions.switchShop(OWN_SHOP);
    });
    await flush();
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
    await flush();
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
    await flush();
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
    await flush();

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
    await flush();

    expect(host.querySelector('[data-testid="gpt-inline-offer"]')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('[data-testid="composer"]'));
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
