// Settings › General's Your shop group, drawn with react-dom/server: who and which shop the first-run setup kept, and the
// one button that opens the setup again on Your shop.
import { afterEach, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang } from "../i18n";
import { EMPTY_SHOP } from "./shop";
import { ShopSettings } from "./ShopSettings";
import { withoutTags } from "../withoutTags";

const words = (html: string) => withoutTags(html).replace(/\s+/g, " ");
const noop = () => {};

describe("Settings' Your workspace group", () => {
  afterEach(() => setLang("en"));

  it("names the workspace the setup kept, and offers to set them up again", () => {
    setLang("en");
    const html = renderToString(<ShopSettings shop={{ ...EMPTY_SHOP, person: "Fon", shop: "Northlight Studio", places: ["line"] }} onSetUp={noop} />);
    const text = words(html);
    expect(text).toMatch(/Your workspace Northlight Studio Its name, what you do and where people write to you, kept on this computer. Set up again/);
    expect(html).toMatch(/<button type="button" class="st-btn"[^>]*data-testid="set-shop-setup"[^>]*>Set up again<\/button>/);
    expect(html.split("<button").length - 1).toBe(1);
  });

  it("says nothing is set up yet when the setup was skipped before anything was typed", () => {
    setLang("en");
    const text = words(renderToString(<ShopSettings shop={EMPTY_SHOP} onSetUp={noop} />));
    expect(text).toMatch(/Your workspace Not set up yet .* Set up $/);
  });
});

describe("Settings › General on the app's store", () => {
  afterEach(() => setLang("en"));

  // Settings loads every one of its pages' modules (Accounts, Terminal, Agents and the rest), which takes a few seconds on
  // a cold run, so this test waits longer than the default five seconds.
  it("opens with the Your workspace group, whose button opens the setup again on the name", { timeout: 30_000 }, async () => {
    setLang("en");
    const { getStore } = await import("../state/store");
    const { default: Settings } = await import("../settings/Settings.slot");
    const store = getStore();
    await store.actions.init();
    store.actions.firstRunEnd();
    store.actions.openSettings("general");
    const html = renderToString(<Settings page="general" onClose={noop} />);
    // the first group of the General page, before its notification choices. Appearance is a page of its own since item 326 (a list
    // entry, drawn before any page), so it is no longer a group of this page and this page does not hold it
    const page = html.slice(html.indexOf('data-testid="settings-page-general"'));
    expect(page.indexOf('data-testid="set-shop"')).toBeGreaterThan(-1);
    expect(page.indexOf('data-testid="set-shop"')).toBeLessThan(page.indexOf(">Notifications<"));
    expect(page).not.toContain('data-testid="appearance"');
    expect(words(html)).toContain("Not set up yet");
    store.actions.openFirstRun();
    expect(store.getState().ui.firstRun?.screen).toBe("name");
  });
});
