// @vitest-environment jsdom
// The page behind the Settings window takes no focus and no keys while the window is open (item 326, CodeRabbit on #478): the page stays
// mounted, so a field of it that takes the focus late would otherwise send the person's typing to a page they cannot see.
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { App } from "./App";
import { getStore } from "../state/store";
import { setLang } from "../i18n";

/** The opening tag of the box that holds the page, and not the terminal or the pause banner beside it. */
const mainTag = (html: string) => /<div style="display:contents"[^>]*>/.exec(html)?.[0] ?? "";

describe("the page behind the Settings window", () => {
  it("is inert while Settings is open, and is not once it is closed", async () => {
    setLang("en");
    const store = getStore();
    await store.actions.init();
    store.actions.firstRunDo({ type: "next" });
    store.actions.firstRunEnd();
    expect(mainTag(renderToString(<App />))).not.toContain("inert");

    store.actions.openSettings();
    expect(mainTag(renderToString(<App />))).toContain("inert");

    store.actions.closeSettings();
    expect(mainTag(renderToString(<App />))).not.toContain("inert");
  });
});
