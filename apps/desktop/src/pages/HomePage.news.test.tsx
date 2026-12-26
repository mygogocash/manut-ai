// The team's news on Home itself (item 382a): whose Home says it, and when Home says nothing of a team. What it says is teamNews.test.ts's, and
// where a press leads HomeNews.test.tsx's. Drawn with react-dom/server on the app's own store, over Practice's team.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import type { Connection } from "../app/connection";
import { setLang } from "../i18n";
import type { JobRow } from "../runtime/mission";
import { withoutTags } from "../withoutTags";

const app = vi.hoisted(() => ({ jobs: [] as unknown[] }));
vi.mock("../app/connection", async (original) => ({
  ...(await original<typeof import("../app/connection")>()),
  useConnection: () => ({ open: true, offline: false, trouble: false, away: false }) satisfies Connection,
}));
vi.mock("./jobList", async (original) => ({
  ...(await original<typeof import("./jobList")>()),
  useJobList: () => ({ jobs: app.jobs as JobRow[], older: undefined, read: "ready", trying: false, reload: () => {} }),
}));

const { getStore } = await import("../state/store");
const { HomePage } = await import("./HomePage");

const store = getStore();
/** The greeting with what runs on after it, as it is read; null when Home has no news to say at all. */
const said = () => {
  const html = renderToString(<HomePage />);
  const say = /<div class="nc-say"[^>]*>(.*?)<\/div>/s.exec(html)![1];
  return { news: html.includes('data-testid="home-news"'), room: html.includes('data-room="true"'), words: withoutTags(say.replaceAll("<!-- -->", "")).replaceAll("&#x27;", "'").replace(/\s+/g, " ").trim() };
};
const shops = (role: "owner" | "helper") => store.dispatch({ type: "shops", list: [{ id: "a", name: "Noi Photography", owner: "Noi", role }], current: "a", left: [] });

beforeEach(async () => {
  setLang("en");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 26, 14, 30, 0));
  await store.actions.init();
  store.actions.firstRunEnd();
  store.dispatch({ type: "ui.shop", shop: { ...store.getState().ui.shop, person: "Fronk" } });
  shops("owner");
  app.jobs = [{ id: "j1", title: "Replies about project dates", bot: "nam", stage: "working", at: 1 }];
});
afterEach(() => {
  store.dispatch({ type: "ui.hello", hello: null });
  store.dispatch({ type: "shops.switching", to: null });
  vi.useRealTimers();
  setLang("en");
});

it("greets the person by the part of the day, and goes on with what the team is doing", () => {
  expect(said()).toEqual({ news: true, room: true, words: "Afternoon, Fronk. Nam is working on “Replies about project dates”." });
});

it("greets a person who helps, and says nothing of a team that is its owner's", () => {
  shops("helper");
  expect(said()).toEqual({ news: true, room: false, words: "Afternoon, Fronk." });
});

it("says no news on the first chat's hello, which asks its own question", () => {
  store.dispatch({ type: "ui.hello", hello: { asks: true } });
  const hello = said();
  expect(hello).toMatchObject({ news: false, room: false });
  expect(hello.words).toMatch(/^Hi, I'm Manut\./);
});

it("says nothing of the workspace being left while a switch is on its way, and keeps the box where it is", () => {
  store.dispatch({ type: "shops.switching", to: "b" });
  expect(said()).toEqual({ news: false, room: true, words: "Afternoon, Fronk." });
  store.dispatch({ type: "shops.switching", to: null });
  expect(said().news).toBe(true);
});
