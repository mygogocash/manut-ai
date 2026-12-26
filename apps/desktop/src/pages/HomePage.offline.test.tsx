// Home while the connection is gone (CodeRabbit on #1308): who is working now is not known then, so nobody is listed as working, whether
// a turn or a job of theirs was running when it went. The team is Practice's, on the app's own store, drawn with react-dom/server.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import type { Connection } from "../app/connection";
import { setLang } from "../i18n";
import type { JobRow } from "../runtime/mission";
import { withoutTags } from "../withoutTags";

const app = vi.hoisted(() => ({ conn: null as unknown, jobs: [] as unknown[] }));
vi.mock("../app/connection", async (original) => ({ ...(await original<typeof import("../app/connection")>()), useConnection: () => app.conn as Connection }));
vi.mock("./jobList", async (original) => ({
  ...(await original<typeof import("./jobList")>()),
  useJobList: () => ({ jobs: app.jobs as JobRow[], older: undefined, read: "ready", trying: false, reload: () => {} }),
}));

const { getStore } = await import("../state/store");
const { HomePage } = await import("./HomePage");

const OPEN: Connection = { open: true, offline: false, trouble: false, away: false };
/** The members under Working now, as drawn. */
const working = () => {
  const html = renderToString(<HomePage />);
  return html.includes('data-testid="home-working"') ? [...html.matchAll(/data-testid="home-worker"[^>]*>(.*?)<\/button>/gs)].map((m) => withoutTags(m[1]).trim().split(/\s+/)[0]) : null;
};

beforeEach(async () => {
  setLang("en");
  app.conn = OPEN;
  const store = getStore();
  await store.actions.init();
  store.actions.firstRunEnd();
  store.dispatch({ type: "event", ev: { event: "turn.start", bot: "nam" }, now: Date.now() });
  app.jobs = [{ id: "j1", title: "Captions for the portfolio page", bot: "pim", stage: "working", at: 1 }];
});
afterEach(() => setLang("en"));

it("lists who works now, by a turn or by a job, only while it is known", () => {
  expect(working()).toEqual(["Nam", "Pim"]);
  app.conn = { open: false, offline: true, trouble: false, away: "offline" } satisfies Connection;
  expect(working()).toBeNull();
  // the server answers with errors, or a kept copy is on show
  app.conn = { open: true, offline: false, trouble: true, away: "trouble" } satisfies Connection;
  expect(working()).toBeNull();
  // a moment between two tries is not a loss
  app.conn = { open: false, offline: false, trouble: false, away: "connecting" } satisfies Connection;
  expect(working()).toEqual(["Nam", "Pim"]);
});
