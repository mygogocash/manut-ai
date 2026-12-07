// @vitest-environment jsdom
// The page behind the Settings window takes no focus and no keys while the window is open (item 326, CodeRabbit on #478): the page stays
// mounted, so a field of it that takes the focus late would otherwise send the person's typing to a page they cannot see. The canvas
// beside the page (item 325) is behind the window too, and is held the same way.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "./App";
import { getStore } from "../state/store";
import { setLang } from "../i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("the page behind the Settings window", () => {
  let host: HTMLElement;
  let root: Root;

  // Each test starts with the app past its first run, so either can run alone (`-t`): with the first run open, App draws the
  // onboarding instead of the page and the canvas (CodeRabbit on #527).
  beforeEach(async () => {
    setLang("en");
    const store = getStore();
    await store.actions.init();
    store.actions.firstRunDo({ type: "next" });
    store.actions.firstRunEnd();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    const store = getStore();
    store.actions.closeSettings();
    store.actions.closeCanvas();
  });

  /** Mounts App and commits each Suspense resolution tick inside act() until `ready()` passes (Perf Plan #9). */
  const renderApp = async (ready: () => boolean = () => true) => {
    await act(async () => {
      root.render(<App />);
    });
    for (let i = 0; i < 60 && !ready(); i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
    }
  };

  /** Runs a store action inside act() and flushes any newly triggered lazy chunk (such as Settings.slot). */
  const step = async (fn: () => void) => {
    await act(async () => {
      fn();
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });
  };

  const stagePage = () => host.querySelector<HTMLElement>(".stage-page");
  const canvasAside = () => host.querySelector<HTMLElement>("aside.canvas");

  it("is inert while Settings is open, and is not once it is closed", async () => {
    const store = getStore();
    await renderApp(() => stagePage() !== null);
    expect(stagePage()).not.toBeNull();
    expect(stagePage()!.hasAttribute("inert")).toBe(false);

    await step(() => store.actions.openSettings());
    expect(stagePage()!.hasAttribute("inert")).toBe(true);

    await step(() => store.actions.closeSettings());
    expect(stagePage()!.hasAttribute("inert")).toBe(false);
  });

  // CodeRabbit on #525: Settings opened over Updates drew Updates' own back destination behind the window and closed to it, so
  // the feed lost the pages it had loaded. The covered page stays mounted, and the window's own close returns to it.
  it("keeps the page it was opened over mounted, and its close returns there", async () => {
    const store = getStore();
    store.actions.openPage("home");
    store.actions.openUpdates();
    expect(store.getState().ui.view).toBe("updates");
    const hasFeed = () => host.querySelector('[data-page="updates"], [data-testid^="upd-"]') !== null;
    await renderApp(hasFeed);
    expect(hasFeed()).toBe(true);
    await step(() => store.actions.openSettings());
    expect(store.getState().ui).toMatchObject({ view: "settings", under: "updates" });
    expect(hasFeed()).toBe(true);
    // A second open from inside Settings keeps what it covers.
    await step(() => store.actions.openSettings("providers"));
    expect(store.getState().ui.under).toBe("updates");
    await step(() => store.actions.closeSettings(true));
    expect(store.getState().ui).toMatchObject({ view: "updates", under: undefined });
    // The page's own back arrow still goes to where the page was opened from.
    await step(() => store.actions.closeSettings());
    expect(store.getState().ui.view).toBe("home");
  });

  it("leaves the shortcuts' close landing where the covered page returns, whatever the Settings window covered", () => {
    const store = getStore();
    store.actions.openPage("home");
    store.actions.openUpdates();
    store.actions.openSettings();
    store.actions.closeSettings();
    // Where the covered page itself returns, as before, not the covered page.
    expect(store.getState().ui.view).toBe("home");
  });

  it("holds the canvas beside the page the same way", async () => {
    const store = getStore();
    store.actions.openJob("late-parcels");
    await renderApp(() => canvasAside() !== null);
    expect(canvasAside()).not.toBeNull();
    expect(canvasAside()!.hasAttribute("inert")).toBe(false);
    await step(() => store.actions.openSettings());
    expect(canvasAside()!.hasAttribute("inert")).toBe(true);
    await step(() => {
      store.actions.closeSettings();
      store.actions.closeCanvas();
    });
    expect(canvasAside()).toBeNull();
  });
});
