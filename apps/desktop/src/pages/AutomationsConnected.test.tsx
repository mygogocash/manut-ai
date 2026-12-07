// The Automations page's "New watch" on Connected (item 238c2). A watch is made through `automations.add`, which Connected
// refuses, so the control is left out there; on Practice it is as it was, and "+ New" (the routine form) is on both.
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang } from "../i18n";
import { OWN_SHOP } from "../runtime/mock/shops";
import { getStore } from "../state/store";
import { AutomationsPage } from "./Automations";

const kind = vi.hoisted(() => ({ current: "mock" as "mock" | "http" }));
vi.mock("../runtime", async (original) => ({ ...(await original<typeof import("../runtime")>()), runtimeKind: () => kind.current }));

const has = (html: string, testid: string) => html.includes(`data-testid="${testid}"`);

async function ready() {
  setLang("en");
  const store = getStore();
  await store.actions.init();
  store.actions.firstRunEnd();
  for (let i = 0; i < 200 && !store.getState().shops.loaded; i += 1) await new Promise((r) => setTimeout(r, 5));
  await store.actions.switchShop(OWN_SHOP);
}

afterEach(() => {
  kind.current = "mock";
});

describe("New watch on the Automations page", () => {
  it("is drawn on Practice, beside + New", async () => {
    await ready();
    const html = renderToString(<AutomationsPage />);
    expect(has(html, "watch-new")).toBe(true);
    expect(has(html, "auto-new")).toBe(true);
  });

  it("is left out on Connected, where + New stays", async () => {
    await ready();
    kind.current = "http";
    const html = renderToString(<AutomationsPage />);
    expect(has(html, "watch-new")).toBe(false);
    expect(html).not.toContain("New watch");
    expect(has(html, "auto-new")).toBe(true);
  });
});
