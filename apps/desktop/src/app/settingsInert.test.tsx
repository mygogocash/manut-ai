// @vitest-environment jsdom
// The page behind the Settings window takes no focus and no keys while the window is open (item 326, CodeRabbit on #478): the page stays
// mounted, so a field of it that takes the focus late would otherwise send the person's typing to a page they cannot see. The canvas
// beside the page (item 325) is behind the window too, and is held the same way.
import { beforeEach, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { App } from "./App";
import { getStore } from "../state/store";
import { setLang } from "../i18n";

/** The opening tag of the box that holds the page, and not the terminal or the pause banner beside it. */
const mainTag = (html: string) => /<div class="stage-page"[^>]*>/.exec(html)?.[0] ?? "";
/** The opening tag of the canvas beside the page, while one is open. */
const canvasTag = (html: string) => /<aside class="canvas[^"]*"[^>]*>/.exec(html)?.[0] ?? "";

describe("the page behind the Settings window", () => {
  // Each test starts with the app past its first run, so either can run alone (`-t`): with the first run open, App draws the
  // onboarding instead of the page and the canvas (CodeRabbit on #527).
  beforeEach(async () => {
    setLang("en");
    const store = getStore();
    await store.actions.init();
    store.actions.firstRunDo({ type: "next" });
    store.actions.firstRunEnd();
  });

  it("is inert while Settings is open, and is not once it is closed", () => {
    const store = getStore();
    expect(mainTag(renderToString(<App />))).toMatch(/^<div/);
    expect(mainTag(renderToString(<App />))).not.toContain("inert");

    store.actions.openSettings();
    expect(mainTag(renderToString(<App />))).toContain("inert");

    store.actions.closeSettings();
    expect(mainTag(renderToString(<App />))).not.toContain("inert");
  });

  // CodeRabbit on #525: Settings opened over Updates drew Updates' own back destination behind the window and closed to it, so
  // the feed lost the pages it had loaded. The covered page stays mounted, and the window's own close returns to it.
  it("keeps the page it was opened over mounted, and its close returns there", () => {
    const store = getStore();
    store.actions.openPage("home");
    store.actions.openUpdates();
    expect(store.getState().ui.view).toBe("updates");
    const feed = (html: string) => /data-page="updates"|data-testid="upd-/.test(html);
    expect(feed(renderToString(<App />))).toBe(true);
    store.actions.openSettings();
    expect(store.getState().ui).toMatchObject({ view: "settings", under: "updates" });
    expect(feed(renderToString(<App />))).toBe(true);
    // A second open from inside Settings keeps what it covers.
    store.actions.openSettings("providers");
    expect(store.getState().ui.under).toBe("updates");
    store.actions.closeSettings(true);
    expect(store.getState().ui).toMatchObject({ view: "updates", under: undefined });
    // The page's own back arrow still goes to where the page was opened from.
    store.actions.closeSettings();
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

  it("holds the canvas beside the page the same way", () => {
    const store = getStore();
    store.actions.openJob("late-parcels");
    expect(canvasTag(renderToString(<App />))).toMatch(/^<aside/);
    expect(canvasTag(renderToString(<App />))).not.toContain("inert");
    store.actions.openSettings();
    expect(canvasTag(renderToString(<App />))).toContain("inert");
    store.actions.closeSettings();
    store.actions.closeCanvas();
    expect(canvasTag(renderToString(<App />))).toBe("");
  });
});
