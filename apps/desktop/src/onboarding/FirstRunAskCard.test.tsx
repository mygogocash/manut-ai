// @vitest-environment jsdom
// Manut's one-time in-chat follow-up for skipped first-run chip questions (item 329b): chip selection,
// runtime memory persistence, focus movement on save and skip, error recovery, tailored starters, and
// scoping (shown on Home hello and Manut's main chat, hidden in helped workspaces and other members' chats).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DICT, LANGS, setLang } from "../i18n";
import { BUDDY } from "../lib/lead";
import { HELPED_SHOP, OWN_SHOP } from "../runtime/mock/shops";
import { getStore } from "../state/store";
import { withoutTags } from "../withoutTags";
import { FIRST_RUN_ASK_KEY } from "./flow";
import { FirstRunAskCard, FirstRunAskCardView } from "./FirstRunAskCard";
import { EMPTY_SHOP } from "./shop";
import { HomePage } from "../pages/HomePage";
import { Chat } from "../chat/Chat";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const words = (html: string) =>
  withoutTags(html)
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

/** Flush pending microtasks and timers so async store actions settle cleanly in jsdom. */
async function flush() {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

describe("FirstRunAskCardView", () => {
  afterEach(() => setLang("en"));

  it("renders all 12 chips, disables Save until one is picked, and translates across all 4 locales", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const html = renderToString(
        <FirstRunAskCardView
          where="chat"
          does={[]}
          places={[]}
          onToggleDoes={() => undefined}
          onTogglePlace={() => undefined}
          onSave={() => undefined}
          onSkip={() => undefined}
        />,
      );
      const text = words(html);
      expect(text, lang).toContain(DICT[lang]["onb.chatAsk.lead"]);
      expect(text, lang).toContain(DICT[lang]["onb.chatAsk.save"]);
      expect(text, lang).toContain(DICT[lang]["onb.skip"]);
      expect(html.split('role="checkbox"').length - 1, lang).toBe(12);
      expect(html, lang).toMatch(/disabled=""[^>]*data-testid="first-run-ask-save"/);
    }
  });

  it("renders busy spinner, error alert, and settled confirmation with tailored starters in chat", () => {
    const busyHtml = renderToString(
      <FirstRunAskCardView
        where="chat"
        does={["products"]}
        places={[]}
        busy
        onToggleDoes={() => undefined}
        onTogglePlace={() => undefined}
        onSave={() => undefined}
        onSkip={() => undefined}
      />,
    );
    expect(busyHtml).toContain('aria-busy="true"');
    expect(busyHtml).toContain('aria-disabled="true"');
    expect(busyHtml).toContain("Saving…");

    const errHtml = renderToString(
      <FirstRunAskCardView
        where="chat"
        does={["products"]}
        places={[]}
        error="Couldn't save your answers. Try again."
        onToggleDoes={() => undefined}
        onTogglePlace={() => undefined}
        onSave={() => undefined}
        onSkip={() => undefined}
      />,
    );
    expect(errHtml).toMatch(/role="status"[^>]*aria-live="polite"[^>]*data-testid="first-run-ask-err"/);

    const settledHtml = renderToString(
      <FirstRunAskCardView
        where="chat"
        does={[]}
        places={[]}
        settled={{ shop: { ...EMPTY_SHOP, shop: "Northlight Studio", does: ["food"], places: ["line"] }, remembered: true }}
        onToggleDoes={() => undefined}
        onTogglePlace={() => undefined}
        onSave={() => undefined}
        onSkip={() => undefined}
        onPickStarter={() => undefined}
      />,
    );
    expect(settledHtml).toContain("Saved. Manut will remember this.");
    expect(settledHtml).toContain("Help me answer customers who write to me on LINE");
    expect(settledHtml).toContain("Plan this week");

    const localHtml = renderToString(
      <FirstRunAskCardView
        where="home"
        does={[]}
        places={[]}
        settled={{ shop: { ...EMPTY_SHOP, shop: "Northlight Studio", does: ["food"], places: [] }, remembered: false }}
        onToggleDoes={() => undefined}
        onTogglePlace={() => undefined}
        onSave={() => undefined}
        onSkip={() => undefined}
      />,
    );
    expect(localHtml).toContain("Saved on this computer.");
    expect(localHtml).not.toContain('data-testid="first-run-ask-starters"');
  });
});

describe("FirstRunAskCard on the desktop store", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    setLang("en");
    localStorage.clear();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    const store = getStore();
    await store.actions.init();
    if (store.getState().shops.current !== OWN_SHOP) await store.actions.switchShop(OWN_SHOP);
    // Reset to a freshly skipped first run so every test starts from a known pending state.
    localStorage.setItem("manut.onboarded", "1");
    localStorage.setItem("manut.shop", JSON.stringify({ ...EMPTY_SHOP, shop: "Northlight Studio" }));
    localStorage.setItem(FIRST_RUN_ASK_KEY, "pending");
    store.dispatch({ type: "ui.shop", shop: { ...EMPTY_SHOP, shop: "Northlight Studio" } });
    store.dispatch({ type: "ui.firstRun", flow: null });
    store.dispatch({ type: "ui.firstRunAsk", ask: "pending" });
    store.dispatch({ type: "ui.hello", hello: { asks: true } });
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    setLang("en");
  });

  it("answers skipped questions in Manut's chat, persists to memory, focuses settled status, and prefills starters", async () => {
    const store = getStore();
    const picked: string[] = [];
    act(() => {
      root.render(<FirstRunAskCard where="chat" onPickStarter={(words) => picked.push(words)} />);
    });

    const save = () => host.querySelector<HTMLButtonElement>('[data-testid="first-run-ask-save"]')!;
    expect(host.querySelector('[data-testid="first-run-ask-row"]')).not.toBeNull();
    expect(save().disabled).toBe(true);

    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="fra-does-products"]')!.click();
      host.querySelector<HTMLButtonElement>('[data-testid="fra-place-line"]')!.click();
    });
    expect(save().disabled).toBe(false);

    act(() => {
      save().click();
    });
    await flush();

    const settled = host.querySelector<HTMLElement>('[data-testid="first-run-ask-settled"]');
    expect(settled?.textContent).toBe("Saved. Manut will remember this.");
    expect(document.activeElement).toBe(settled);
    expect(localStorage.getItem(FIRST_RUN_ASK_KEY)).toBe("done");
    expect(store.getState().ui.firstRunAsk).toBeNull();
    expect(store.getState().ui.shop).toMatchObject({ does: ["products"], places: ["line"] });

    const { facts } = await store.actions.memoryList();
    expect(facts.some((f) => f.text === "Work: Sell things. People write on LINE." && f.status === "confirmed")).toBe(true);

    // Clicking a tailored starter passes its words to onPickStarter without sending automatically.
    const starters = host.querySelectorAll<HTMLButtonElement>('[data-testid="first-run-ask-starter"]');
    expect(starters.length).toBe(2);
    act(() => {
      starters[0]!.click();
    });
    expect(picked).toEqual(["Help me answer customers who write to me on LINE"]);
  });

  it("shows an error alert when storage refuses the write, keeps selections, and succeeds on retry", async () => {
    const setSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    act(() => {
      root.render(<FirstRunAskCard where="chat" />);
    });
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="fra-does-food"]')!.click();
    });
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="first-run-ask-save"]')!.click();
    });
    await flush();

    expect(host.querySelector('[data-testid="first-run-ask-err"]')?.textContent).toBe("Couldn't save your answers. Try again.");
    // Selection stays checked so the person can retry without picking again.
    expect(host.querySelector('[data-testid="fra-does-food"]')?.getAttribute("aria-checked")).toBe("true");

    setSpy.mockRestore();
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="first-run-ask-save"]')!.click();
    });
    await flush();
    expect(host.querySelector('[data-testid="first-run-ask-settled"]')?.textContent).toBe("Saved. Manut will remember this.");
  });

  it("dismisses permanently on Skip and moves focus to the composer textarea", () => {
    const store = getStore();
    act(() => {
      root.render(
        <div>
          <FirstRunAskCard where="chat" />
          <textarea data-testid="composer" />
        </div>,
      );
    });
    const composer = host.querySelector<HTMLTextAreaElement>('[data-testid="composer"]')!;
    const skip = host.querySelector<HTMLButtonElement>('[data-testid="first-run-ask-skip"]')!;
    act(() => {
      skip.focus();
      skip.click();
    });
    expect(host.querySelector('[data-testid="first-run-ask"]')).toBeNull();
    expect(localStorage.getItem(FIRST_RUN_ASK_KEY)).toBe("done");
    expect(store.getState().ui.firstRunAsk).toBeNull();
    expect(document.activeElement).toBe(composer);
  });

  it("hides in a helped workspace and renders in Manut's chat but never in another member's chat", async () => {
    const store = getStore();
    await act(async () => {
      await store.actions.selectBot(BUDDY);
      root.render(<Chat />);
    });
    expect(host.querySelector('[data-testid="first-run-ask"]')).not.toBeNull();

    // Switching to another member's chat hides the card.
    const other = store.getState().bots.find((b) => b.name !== BUDDY)!.name;
    await act(async () => {
      await store.actions.selectBot(other);
    });
    expect(host.querySelector('[data-testid="first-run-ask"]')).toBeNull();

    // Switching back to Manut in a helped workspace also hides the card.
    await act(async () => {
      await store.actions.selectBot(BUDDY);
      await store.actions.switchShop(HELPED_SHOP);
    });
    expect(host.querySelector('[data-testid="first-run-ask"]')).toBeNull();
    await act(async () => {
      await store.actions.switchShop(OWN_SHOP);
    });
  });

  it("shows on Home under the first-run hello and immediately updates Home's starter cards when answered", async () => {
    act(() => {
      root.render(<HomePage />);
    });
    expect(host.querySelector('[data-testid="nc-hello-asks"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="first-run-ask"][data-where="home"]')).not.toBeNull();
    // Before answering, starters are general.
    expect(host.textContent).toContain("Set up my team to help with the daily work");

    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="fra-does-service"]')!.click();
      host.querySelector<HTMLButtonElement>('[data-testid="fra-place-instagram"]')!.click();
    });
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="first-run-ask-save"]')!.click();
    });
    await flush();

    // Hint disappears, settled line stays mounted in place with focus, and Home's starter cards switch to tailored picks.
    expect(host.querySelector('[data-testid="nc-hello-asks"]')).toBeNull();
    const settled = host.querySelector<HTMLElement>('[data-testid="first-run-ask-settled"]');
    expect(settled?.textContent).toBe("Saved. Manut will remember this.");
    expect(document.activeElement).toBe(settled);
    expect(host.textContent).toContain("Help me answer customers who write to me on Instagram");
    expect(host.textContent).toContain("Draft a reply to someone asking about my prices");
  });

  it("stays mounted on Home while memory.remember is in flight after ui.firstRunAsk clears, then focuses settled confirmation", async () => {
    const store = getStore();
    let finishSave!: (res: { ok: true; shop: typeof EMPTY_SHOP; remembered: boolean }) => void;
    const spy = vi.spyOn(store.actions, "answerFirstRunAsk").mockImplementation(() => {
      // Mirrors createStore's synchronous store updates before `await bridge.request("memory.remember", ...)`.
      const nextShop = { ...EMPTY_SHOP, shop: "Northlight Studio", does: ["food" as const], places: [] };
      store.dispatch({ type: "ui.shop", shop: nextShop });
      store.dispatch({ type: "ui.firstRunAsk", ask: null });
      store.dispatch({ type: "ui.hello", hello: { asks: false } });
      return new Promise((resolve) => {
        finishSave = resolve;
      });
    });

    act(() => {
      root.render(<HomePage />);
    });
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="fra-does-food"]')!.click();
    });
    const save = host.querySelector<HTMLButtonElement>('[data-testid="first-run-ask-save"]')!;
    act(() => {
      save.focus();
      save.click();
    });

    // Even after ui.firstRunAsk and ui.hello.asks cleared mid-flight, the card stays mounted and busy without losing focus.
    expect(store.getState().ui.firstRunAsk).toBeNull();
    expect(host.querySelector('[data-testid="first-run-ask"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="first-run-ask-save"]')?.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(save);

    act(() => {
      finishSave({ ok: true, shop: { ...EMPTY_SHOP, shop: "Northlight Studio", does: ["food"], places: [] }, remembered: false });
    });
    await flush();
    spy.mockRestore();

    const settled = host.querySelector<HTMLElement>('[data-testid="first-run-ask-settled"]');
    expect(settled?.textContent).toBe("Saved on this computer.");
    expect(document.activeElement).toBe(settled);
  });

  it("uses an enabled fallback when the composer is disabled on Skip and keeps the card retryable if storage blocks Skip", () => {
    const store = getStore();
    act(() => {
      root.render(
        <div>
          <h1 id="page-home-title" tabIndex={-1}>
            Home
          </h1>
          <FirstRunAskCard where="chat" />
          <textarea data-testid="composer" disabled />
        </div>,
      );
    });
    const heading = host.querySelector<HTMLElement>("#page-home-title")!;
    const skip = host.querySelector<HTMLButtonElement>('[data-testid="first-run-ask-skip"]')!;

    // When storage refuses writing "done", Skip stays mounted with a retryable error and keeps focus on Skip.
    const setSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    act(() => {
      skip.focus();
      skip.click();
    });
    expect(host.querySelector('[data-testid="first-run-ask"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="first-run-ask-err"]')?.textContent).toBe("Couldn't save your answers. Try again.");
    expect(store.getState().ui.firstRunAsk).toBe("pending");
    expect(document.activeElement).toBe(skip);

    // Once storage works, Skip ignores the disabled composer and moves focus to the enabled heading before unmounting.
    setSpy.mockRestore();
    act(() => {
      skip.click();
    });
    expect(host.querySelector('[data-testid="first-run-ask"]')).toBeNull();
    expect(localStorage.getItem(FIRST_RUN_ASK_KEY)).toBe("done");
    expect(document.activeElement).toBe(heading);
  });

  it("drops a stale save completion after switching workspaces without showing settled confirmation or moving focus", async () => {
    const store = getStore();
    let finishSave!: (res: { ok: true; shop: typeof EMPTY_SHOP; remembered: boolean }) => void;
    const spy = vi.spyOn(store.actions, "answerFirstRunAsk").mockImplementation(
      () =>
        new Promise((resolve) => {
          finishSave = resolve;
        }),
    );

    act(() => {
      root.render(
        <div>
          <button type="button" data-testid="outside-btn">
            Other control
          </button>
          <FirstRunAskCard where="chat" />
        </div>,
      );
    });
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="fra-does-coding"]')!.click();
    });
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="first-run-ask-save"]')!.click();
    });
    expect(host.querySelector('[data-testid="first-run-ask-save"]')?.getAttribute("aria-busy")).toBe("true");

    // Switch to a second owned workspace while the save from workspace 1 is still in flight.
    const outside = host.querySelector<HTMLButtonElement>('[data-testid="outside-btn"]')!;
    const prevShops = store.getState().shops;
    act(() => {
      store.dispatch({
        type: "shops",
        list: [...prevShops.list, { ...prevShops.list[0]!, id: "practice:second-own", name: "Second Studio" }],
        current: "practice:second-own",
        left: prevShops.left,
      });
      outside.focus();
    });
    expect(document.activeElement).toBe(outside);

    // Resolve the stale save from workspace 1: workspace 2 must show no settled banner and keep focus on outside.
    act(() => {
      finishSave({ ok: true, shop: { ...EMPTY_SHOP, shop: "Northlight Studio", does: ["coding"], places: [] }, remembered: true });
    });
    await flush();
    spy.mockRestore();

    expect(host.querySelector('[data-testid="first-run-ask-settled"]')).toBeNull();
    expect(document.activeElement).toBe(outside);

    // Restore original shops list for subsequent tests.
    act(() => {
      store.dispatch({ type: "shops", list: prevShops.list, current: OWN_SHOP, left: prevShops.left });
    });
  });
});
