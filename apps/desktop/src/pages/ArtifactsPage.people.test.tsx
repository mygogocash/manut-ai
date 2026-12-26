// @vitest-environment jsdom
// Library's filter by person on the page itself (item 381b): the chips and the list are MadeList.test.tsx's, and here is what the page does
// with a choice, and with an item that is opened (item 382a). The team is Practice's, on the app's own store; what they made is this file's.
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { MadeItem } from "../runtime/made";
import type { Store } from "../state/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const app = vi.hoisted(() => ({ store: null as unknown }));
vi.mock("../state/store", async (original) => ({
  ...(await original<typeof import("../state/store")>()),
  getStore: () => app.store as Store,
  useStore: () => {
    const st = app.store as Store;
    return useSyncExternalStore(st.subscribe, st.getSnapshot, st.getSnapshot);
  },
}));

const { createStore } = await import("../state/store");
const { MockHost } = await import("../runtime/mock/host");
const { MockRuntime } = await import("../runtime/mock");
const { ArtifactsPage } = await import("./ArtifactsPage");
const { clearUnreadResults, isResultUnread, jobResult } = await import("./unreadResults");

const made = (id: string, who: string, kind: MadeItem["kind"], at: number, over: Partial<MadeItem> = {}): MadeItem => ({ id, who, kind, title: id, at, status: "done", body: { format: "text", text: `The words of ${id}` }, chat: null, ...over });
/** What each workspace holds, newest first: in the first, Ton's work is newer than Nam's, though Nam comes first in the team. */
const HELD: Record<string, MadeItem[]> = {
  a: [
    made("prices", "ton", "sheet", 300, { status: "draft", chat: { bot: "ton", job: "price-list" } }),
    made("replies", "nam", "file", 200, { status: "making", body: null, chat: { bot: "nam", job: "late-replies" } }),
    made("spring post", "pim", "post", 100),
  ],
  b: [made("other prices", "ton", "sheet", 300), made("other post", "pim", "post", 100)],
};

let host: HTMLDivElement;
let root: Root;
const store = () => app.store as Store;
const all = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const titles = () => all("made-item").map((r) => r.querySelector(".made-title")!.textContent);
const people = () => all("made-person").map((c) => c.dataset.who);
const chosen = () => [...all("made-person"), ...all("made-chip")].filter((c) => c.getAttribute("aria-checked") === "true").map((c) => c.dataset.who ?? c.dataset.chip);
const press = (sel: string) => act(async () => host.querySelector<HTMLElement>(sel)!.click());
const show = (shop: string) =>
  act(async () => store().dispatch({ type: "shops", list: ["a", "b"].map((id) => ({ id, name: `Shop ${id}`, owner: "Fon", role: "owner" as const })), current: shop, left: [] }));

beforeEach(async () => {
  setLang("en");
  clearUnreadResults();
  const s = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
  await s.actions.init();
  s.actions.madeList = async () => {
    const shop = s.getState().shops.current;
    return { shop, items: HELD[shop ?? ""] ?? [], next: null, missing: [], older: "end" };
  };
  app.store = s;
  await show("a");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<ArtifactsPage />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  Reflect.deleteProperty(navigator, "clipboard");
});

it("offers the people in My team's order, whoever made the newest", () => {
  expect(titles()).toEqual(["prices", "replies", "spring post"]);
  expect(people()).toEqual(["", "nam", "pim", "ton"]);
});

it("starts with everyone's again in another workspace, whose team has members of the same name", async () => {
  await press('[data-who="ton"]');
  expect([titles(), chosen()]).toEqual([["prices"], ["ton", "all"]]);
  await show("b");
  expect([titles(), chosen()]).toEqual([["other prices", "other post"], ["", "all"]]);
});

it("Show all undoes the person and the kind together", async () => {
  await press('[data-who="nam"]');
  await press('[data-chip="post"]');
  expect(titles()).toEqual([]);
  expect(all("made-nomatch")[0].textContent).toBe("Nothing by Nam in Posts.Show all");
  await press('[data-testid="made-showall"]');
  expect([titles(), chosen()]).toEqual([["prices", "replies", "spring post"], ["", "all"]]);
});

it("does not say Copied for a copy that ended after another person was chosen, as after another kind", async () => {
  for (const other of ['[data-who="nam"]', '[data-chip="sheet"]']) {
    let copied = () => {};
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => new Promise<void>((done) => (copied = done)) } });
    await press('[data-testid="made-item"]');
    const button = () => all("made-copy")[0];
    const words = button().textContent;
    await act(async () => button().click());
    await press(other);
    await act(async () => copied());
    expect(button().textContent, other).toBe(words);
    // the same copy with nothing chosen meanwhile says so
    await act(async () => button().click());
    await act(async () => copied());
    expect(button().textContent, other).not.toBe(words);
    await press('[data-who=""]');
  }
});

it("counts the job as opened with what it made, in this workspace, and not while the thing is still being made", async () => {
  const jobs = () => ["price-list", "late-replies"].filter((job) => isResultUnread("a", jobResult(job)));
  expect(jobs()).toEqual(["price-list", "late-replies"]);
  await press('[data-testid="made-item"]');
  expect(jobs()).toEqual(["late-replies"]);
  expect(isResultUnread("b", jobResult("price-list"))).toBe(true);
  await act(async () => all("made-item")[1].click());
  expect(jobs()).toEqual(["late-replies"]);
});
