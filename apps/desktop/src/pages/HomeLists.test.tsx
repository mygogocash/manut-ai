// @vitest-environment jsdom
// Home's two lists (item 382c), over Practice's team on a store of its own: what waits for the person and who is at work, what a row of each
// says, where its one button leads, where the keyboard goes when a row leaves, and what is left for Recent work under them. That nothing on
// Home gives a yes is the first test. How an ask is put in a few words is home.test.ts's, who asks is asker.test.tsx's, and what a member is on
// is teamRows.test.tsx's.
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Connection } from "../app/connection";
import { setLang } from "../i18n";
import type { JobRow } from "../runtime/mission";
import type { Store } from "../state/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const app = vi.hoisted(() => ({ store: null as unknown, conn: null as unknown, jobs: [] as unknown[] }));
vi.mock("../state/store", async (original) => ({
  ...(await original<typeof import("../state/store")>()),
  getStore: () => app.store as Store,
  useStore: () => {
    const st = app.store as Store;
    return useSyncExternalStore(st.subscribe, st.getSnapshot, st.getSnapshot);
  },
}));
vi.mock("../app/connection", async (original) => ({ ...(await original<typeof import("../app/connection")>()), useConnection: () => app.conn as Connection }));
vi.mock("./jobList", async (original) => ({
  ...(await original<typeof import("./jobList")>()),
  useJobList: () => ({ jobs: app.jobs as JobRow[], older: undefined, read: "ready", trying: false, reload: () => {} }),
}));

const { createStore, selectAsks } = await import("../state/store");
const { MockHost } = await import("../runtime/mock/host");
const { MockRuntime } = await import("../runtime/mock");
const { HELPED_SHOP } = await import("../runtime/mock/shops");
const { clearCharactersCache } = await import("../runtime/characters");
const { clearDrafts } = await import("../app/drafts");
const { clearHomeFocus, takeHomeFocus } = await import("./homeFocus");
const { sharedPause } = await import("./pauseShared");
const { clearUnreadResults } = await import("./unreadResults");
const { sendAsk } = await import("./home");
const { HomeLists, useRecentWork } = await import("./HomeLists");
const { HomePage } = await import("./HomePage");

const OPEN: Connection = { open: true, offline: false, trouble: false, away: false };
const NOW = new Date(2026, 11, 26, 8, 30, 0).getTime();
const store = () => app.store as Store;
const ui = () => store().getState().ui;

let host: HTMLDivElement;
let root: Root;
const at = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const all = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const press = (el: HTMLElement) => act(async () => el.click());
const draw = (key = "home") => act(async () => root.render(<HomePage key={key} />));
const dispatch = (a: Parameters<Store["dispatch"]>[0]) => act(async () => store().dispatch(a));
type Asked = Extract<Parameters<Store["dispatch"]>[0], { type: "event" }>["ev"] & { event: "approval.request" };
const ask = (bot: string, id: string, over: Partial<Asked> = {}, ago = 60_000) =>
  dispatch({ type: "event", ev: { event: "approval.request", bot, request_id: id, title: "Send a reply to a client", command: "email.send", kind: "reply", choices: ["once", "deny"], ...over }, now: NOW - ago });

const question = (bot: string, id: string, words: string, ago = 60_000) =>
  dispatch({ type: "event", ev: { event: "clarify.request", bot, request_id: id, question: words, choices: ["Yes", "No"] }, now: NOW - ago });
/** An ask is over without the person at this Mac: it was answered on the phone. */
const settle = (bot: string, id: string) => dispatch({ type: "event", ev: { event: "prompt.expired", bot, request_id: id, reason: "resolved", via: "phone" }, now: NOW });
/** `bot` starts to work, in its main chat or in the chat `session`, and says what on. */
const works = async (bot: string, on: string, ago = 38_000, session?: string) => {
  const where = { bot, ...(session ? { session } : {}) };
  await dispatch({ type: "event", ev: { event: "turn.start", ...where }, now: NOW - ago });
  await dispatch({ type: "event", ev: { event: "status", text: on, ...where }, now: NOW - ago });
};
/** The rows of a list as they read: the line on top, then the one under it. */
const rows = (id: "home-need" | "home-worker") => all(id).map((r) => [r.querySelector(".hsay")!.textContent, r.querySelector(".l2")!.textContent]);
/** What a control is called for someone who cannot see it: the words its `aria-labelledby` points at, which must all be there. */
const called = (el: HTMLElement) => el.getAttribute("aria-labelledby")!.split(" ").map((id) => document.getElementById(id)!.textContent).join(" ");
const buttonsOf = (id: "home-need" | "home-worker") => all(id).map((r) => r.querySelector("button")!);
const focused = () => document.activeElement as HTMLElement;

/** A reply too long to be seen whole in a list. */
const LONG = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of what we agreed about the logo files, the invoice and the date.`).join("\n");

beforeEach(async () => {
  setLang("en");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  app.conn = OPEN;
  app.jobs = [];
  sharedPause.clear();
  clearCharactersCache();
  clearHomeFocus();
  clearUnreadResults();
  clearDrafts();
  localStorage.clear();
  const s = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
  app.store = s;
  await s.actions.init();
  s.actions.openPage("home");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await draw();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a yes is given where all of it is shown", () => {
  it("with a long reply waiting, sends nothing whatever is pressed on Home", async () => {
    const settled = vi.spyOn(store().actions, "respondApproval");
    await ask("nam", "a1", { title: "Send a reply to a client", command: `Reply to Mali by email: "${LONG}"`, words: LONG, revision: 1, how: "Reply to Mali by email" });
    const waits = () => selectAsks(store().getState()).map((a) => a.item.id);
    const before = waits();
    expect(before).toHaveLength(1);
    // Everything that can be pressed, once each, until nothing is left. It goes by a button's name, with a number where several have it, and not
    // by its place: a press may open a menu, which fades out in its own time, so the places move and one of them would be passed over.
    const buttons = () => {
      const met = new Map<string, number>();
      return [...host.querySelectorAll<HTMLElement>('button, [role="button"]')].map((el) => {
        const name = el.dataset.testid ?? el.textContent;
        met.set(name, (met.get(name) ?? 0) + 1);
        return { name: `${name} ${met.get(name)}`, el };
      });
    };
    const pressed = new Set<string>();
    const next = () => buttons().find((b) => !pressed.has(b.name));
    for (let b = next(); b; b = next()) {
      pressed.add(b.name);
      await press(b.el);
    }
    // the test has something to say only if the row was there to be pressed
    expect([...pressed].some((name) => name.startsWith("home-look"))).toBe(true);
    expect(settled).not.toHaveBeenCalled();
    expect(waits()).toEqual(before);
    // and nothing of the reply stands in the list, where it could be taken for all of it
    expect(at("home-needs")!.textContent).not.toContain("Line 1 of what we agreed");
  });

  it("opens the ask's own card, where all of it is, with the row's one button", async () => {
    await ask("nam", "a1", { words: LONG, revision: 1, how: "Reply to Mali by email" });
    const [row] = all("home-need");
    const buttons = [...row.querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["Look"]);
    const [waiting] = selectAsks(store().getState());
    await press(buttons[0]);
    expect(ui()).toMatchObject({ view: "chat", focusAsk: { bot: "nam", id: waiting.item.id } });
    expect(store().getState().selectedBot).toBe("nam");
  });
});

describe("what waits for the person", () => {
  it("is the three that have waited longest, the longest first, and a way to them all only when there are more", async () => {
    await ask("nam", "a1", { title: "One" }, 5 * 60_000);
    await ask("pim", "a2", { title: "Two" }, 9 * 60_000);
    await ask("ton", "a3", { title: "Three" }, 60_000);
    expect(rows("home-need").map(([says]) => says)).toEqual(["Two", "One", "Three"]);
    expect(at("home-see-all")).toBeNull();
    await ask("kit", "a4", { title: "Four" }, 30_000);
    expect(rows("home-need").map(([says]) => says)).toEqual(["Two", "One", "Three"]);
    expect(at("home-see-all")!.textContent).toBe("See all 4");
    await press(at("home-see-all")!);
    expect(ui().view).toBe("needs");
  });

  it("says what is asked, then whose it is, how it goes out, the workspace when it names one, and for how long it has waited", async () => {
    await ask("nam", "a1", { how: "Reply to Mali by email" }, 3 * 60_000);
    await ask("buddy", "a2", { title: "Post the price list", member: "Pim", member_id: "pim", shop: { id: "b", name: "Baan Coffee", owner: "Fon", role: "owner" } }, 2 * 60_000);
    await question("ton", "q1", "Which page should the post go on?", 0);
    expect(rows("home-need")).toEqual([
      ["Send a reply to a client", "Nam · Reply to Mali by email · 3m"],
      ["Post the price list", "Pim · Baan Coffee · 2m"],
      ["Which page should the post go on?", "Ton · now"],
    ]);
  });

  it("draws a command that is asked for as one", async () => {
    await ask("nam", "a1", { title: "Run `pnpm test`" });
    expect(all("home-need")[0].querySelector(".hsay code")!.textContent).toBe("pnpm test");
  });

  it("names each button by what is asked, for someone who hears the buttons without the rows", async () => {
    await ask("nam", "a1", { title: "Send a reply to a client" }, 3 * 60_000);
    await question("ton", "q1", "Which page should the post go on?");
    expect(buttonsOf("home-need").map((b) => b.textContent)).toEqual(["Look", "Look"]);
    expect(buttonsOf("home-need").map(called)).toEqual(["Look Send a reply to a client", "Look Which page should the post go on?"]);
  });

  it("has the member's own face and name on an ask from a chat of their own, and opens that chat", async () => {
    let thread = "";
    await act(async () => {
      thread = ((await sendAsk(store().actions, { to: "thread", bot: "nam" }, "Reply to Mali")) as { thread: string }).thread;
      store().actions.openPage("home");
    });
    await ask("nam", "a1", { session: thread });
    expect(all("home-need")[0].querySelector("[data-face]")!.getAttribute("data-face")).toBe("nam");
    expect(rows("home-need")[0][1]).toBe("Nam · 1m");
    await press(buttonsOf("home-need")[0]);
    expect(ui()).toMatchObject({ view: "chat", thread, focusAsk: { bot: `fold:nam:${thread}` } });
  });

  it("has the face of the member it names, when it was asked in Manut's chat", async () => {
    await ask("buddy", "a1", { member: "Pim", member_id: "pim" });
    expect(all("home-need")[0].querySelector("[data-face]")!.getAttribute("data-face")).toBe("pim");
    expect(rows("home-need")[0][1]).toBe("Pim · 1m");
  });
});

describe("who is at work now", () => {
  const job = (id: string, bot: string, title: string): JobRow => ({ id, bot, title, stage: "working", at: 1 });

  it("is each member whose turn or job runs, by what they are doing, with who they are and since when it is known", async () => {
    app.jobs = [job("j1", "pim", "Captions for the portfolio page")];
    await works("nam", "Writing to Mali");
    expect(rows("home-worker")).toEqual([
      ["Writing to Mali", "Nam · 38s"],
      ["Captions for the portfolio page", "Pim"],
    ]);
    // the dot stands beside the words, so that a long line cannot cut it away
    for (const r of all("home-worker")) expect(r.querySelector(".l1 > .dotst.run")).not.toBeNull();
    // both faces say so too, though Pim's own state knows nothing of the job
    expect(all("home-worker").map((r) => r.querySelector("[data-face]")!.getAttribute("data-s"))).toEqual(["work", "work"]);
    expect(at("home-need")).toBeNull();
  });

  it("opens the chat that the turn runs in", async () => {
    await works("nam", "Writing to Mali");
    const [watch] = buttonsOf("home-worker");
    expect([watch.textContent, called(watch)]).toEqual(["Watch", "Watch Nam"]);
    await press(watch);
    expect(ui()).toMatchObject({ view: "chat", thread: null });
    expect(store().getState().selectedBot).toBe("nam");
  });

  it("lists who works in a chat of their own, and opens that chat", async () => {
    await works("nam", "Reading the brief", 5_000, "t-own");
    expect(rows("home-worker")).toEqual([["Reading the brief", "Nam · 5s"]]);
    // the store makes the way to a chat as it is made or opened there
    const { setChatRoute } = await import("../state/store");
    const open = vi.fn();
    setChatRoute("fold:nam:t-own", { send: vi.fn(), interrupt: vi.fn(), approve: vi.fn(), clarify: vi.fn(), label: "Nam", open });
    await press(buttonsOf("home-worker")[0]);
    setChatRoute("fold:nam:t-own", null);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("opens a job beside Home, which stays, with nothing remembered of a way back to it", async () => {
    app.jobs = [job("j1", "pim", "Captions for the portfolio page")];
    await draw();
    await press(at("home-watch-pim")!);
    expect(ui()).toMatchObject({ view: "home", canvas: { kind: "job", job: "j1" } });
    expect(takeHomeFocus(store().getState().shops.current ?? "local")).toBeNull();
  });

  it("is five at the most, with the way to the team only when there are more", async () => {
    const team = store().getState().bots;
    const more = [...team, ...["may", "ice"].map((name) => ({ ...team[1], name, display_name: name === "may" ? "May" : "Ice" }))];
    await dispatch({ type: "bots", bots: more.map((b) => ({ ...b, running: b.name !== "ice" && b.name !== "may" })) });
    await act(async () => ["may", "ice"].forEach((name) => store().actions.listBot(name, true)));
    expect(all("home-worker")).toHaveLength(5);
    expect(at("home-see-team")).toBeNull();
    await dispatch({ type: "bots", bots: more.map((b) => ({ ...b, running: b.name !== "ice" })) });
    expect(all("home-worker")).toHaveLength(5);
    expect(at("home-see-team")!.textContent).toBe("See the team");
    await press(at("home-see-team")!);
    expect(ui().view).toBe("team");
  });

  it("leaves out who waits for the person, who is under Needs you instead", async () => {
    await works("nam", "Writing to Mali");
    await ask("nam", "a1");
    expect(all("home-need")).toHaveLength(1);
    expect(at("home-working")).toBeNull();
  });

  it("tells two members of one name apart by what they do", async () => {
    const bots = store().getState().bots.map((b) => (b.name === "pim" ? { ...b, display_name: "Nam" } : b));
    await dispatch({ type: "bots", bots: bots.map((b) => ({ ...b, running: b.name === "nam" || b.name === "pim" })) });
    expect(rows("home-worker").map(([, under]) => under)).toEqual(["Nam · Customer messages", "Nam · Content"]);
    expect(buttonsOf("home-worker").map(called)).toEqual(["Watch Nam · Customer messages", "Watch Nam · Content"]);
    // with one of the two at work it is still told which, as the side menu tells it
    await dispatch({ type: "bots", bots: bots.map((b) => ({ ...b, running: b.name === "pim" })) });
    expect(rows("home-worker").map(([, under]) => under)).toEqual(["Nam · Content"]);
  });

  it("is nobody of the last workspace's team while this one's is read, nor when that read failed", async () => {
    const bots = store().getState().bots.map((b) => (b.name === "nam" ? { ...b, running: true } : b));
    await dispatch({ type: "bots", bots });
    expect(all("home-worker")).toHaveLength(1);
    // the members listed until the read answers are the last workspace's
    await dispatch({ type: "shop.switched" });
    expect(at("home-working")).toBeNull();
    await dispatch({ type: "bots.failed" });
    expect(at("home-working")).toBeNull();
    await dispatch({ type: "bots", bots });
    expect(all("home-worker")).toHaveLength(1);
  });

  it("is nobody for a person who only helps in the workspace, whose team is its owner's", async () => {
    await works("nam", "Writing to Mali");
    await act(async () => root.render(<HomeLists lead="buddy" list={{ jobs: [], read: "ready" }} helping />));
    expect(at("home-working")).toBeNull();
    await act(async () => root.render(<HomeLists lead="buddy" list={{ jobs: [], read: "ready" }} helping={false} />));
    expect(all("home-worker")).toHaveLength(1);
    // Home knows by itself where the person only helps: not even Manut is listed there
    await act(async () => store().actions.switchShop(HELPED_SHOP));
    await draw("helping");
    await works("buddy", "Reading the mail");
    expect(store().getState().chats.buddy.turn).not.toBeNull();
    expect(at("home-working")).toBeNull();
  });
});

describe("both lists", () => {
  it("are not there with nothing to show, nor while another workspace is on its way", async () => {
    expect([at("home-needs"), at("home-working")]).toEqual([null, null]);
    await ask("nam", "a1");
    await works("pim", "Drafting the post");
    expect([at("home-needs"), at("home-working")].every(Boolean)).toBe(true);
    await dispatch({ type: "shops.switching", to: "another" });
    expect([at("home-needs"), at("home-working")]).toEqual([null, null]);
  });

  /** Home drawn again on a clock that the test moves. */
  const ticking = async () => {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(NOW);
    root = createRoot(host);
    await draw();
  };

  it("count the time on by themselves, what waits while nobody works", async () => {
    await ticking();
    await ask("nam", "a1", {}, 100_000);
    expect(rows("home-need")[0][1]).toBe("Nam · 1m");
    // as the minute is full, and not when Home itself is next drawn
    await act(async () => vi.advanceTimersByTime(20_000));
    expect(rows("home-need")[0][1]).toBe("Nam · 2m");
  });

  it("count the time on by themselves, who works while nothing waits", async () => {
    await ticking();
    await works("pim", "Drafting the post");
    expect(rows("home-worker")[0][1]).toBe("Pim · 38s");
    await act(async () => vi.advanceTimersByTime(10_000));
    expect(rows("home-worker")[0][1]).toBe("Pim · 48s");
  });

  it("mark the rows that ask, which never move into place as the others may (docs/motion.md)", async () => {
    await ask("nam", "a1");
    await works("pim", "Drafting the post");
    expect([all("home-need")[0], all("home-worker")[0]].map((r) => r.hasAttribute("data-ask"))).toEqual([true, false]);
  });

  it("say Look and Watch, and their names, in each language", async () => {
    await ask("nam", "a1");
    await works("pim", "Drafting the post");
    const seen = { look: new Set<string>(), watch: new Set<string>(), needs: new Set<string>(), working: new Set<string>() };
    for (const lang of ["en", "th", "ja", "ko", "zh"] as const) {
      setLang(lang);
      await draw(lang);
      seen.look.add(buttonsOf("home-need")[0].textContent);
      seen.watch.add(buttonsOf("home-worker")[0].textContent);
      seen.needs.add(called(at("home-needs")!));
      seen.working.add(called(at("home-working")!));
    }
    expect(Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v.size]))).toEqual({ look: 5, watch: 5, needs: 5, working: 5 });
  });
});

describe("Recent work, under them", () => {
  const job = (id: string, stage: JobRow["stage"], at: number, bot = "nam"): JobRow => ({ id, bot, title: id, stage, at });
  const jobs = [job("runs", "working", 9), job("waits", "proposed", 8, "pim"), job("held", "paused", 7), job("sent", "sent", 6), job("failed", "failed", 5), job("older", "checked", 4)];
  const recent = () => all("recent-row").map((r) => r.querySelector(".l1")!.textContent);
  /** Home with `list` as the runtime's jobs. */
  const withJobs = async (...list: JobRow[]) => {
    app.jobs = list;
    await draw(`with ${list.map((j) => j.id).join()}`);
  };
  /** What the runtime says of `bot` changes. */
  const told = (bot: string, over: object) => dispatch({ type: "bots", bots: store().getState().bots.map((b) => (b.name === bot ? { ...b, ...over } : b)) });

  it("has neither the job that At work now names nor the one that an ask is about, and the next jobs in their place", async () => {
    await withJobs(...jobs);
    await ask("pim", "a1");
    expect(rows("home-worker")).toEqual([["runs", "Nam"]]);
    expect(recent()).toEqual(["held", "sent", "failed"]);
  });

  it("keeps a job that waits while no ask of its member's is there to say so, as in Practice's sample", async () => {
    await withJobs(...jobs);
    expect(at("home-needs")).toBeNull();
    expect(recent()).toEqual(["waits", "held", "sent"]);
    // another member's ask says nothing of it
    await ask("ton", "a1");
    expect(recent()).toEqual(["waits", "held", "sent"]);
    // nor does one of a member with the same id on another team
    await ask("pim", "a2", { shop: { id: "b", name: "Baan Coffee", owner: "Fon", role: "owner" } });
    expect(recent()).toEqual(["waits", "held", "sent"]);
  });

  it("keeps a job that runs while At work now does not speak of it", async () => {
    await withJobs(job("runs", "working", 9), job("second", "working", 8), job("Manut's", "working", 7, "buddy"));
    // one row a member, with the newest job of theirs, and never a job's title for Manut
    expect(rows("home-worker")).toEqual([["runs", "Nam"]]);
    expect(recent()).toEqual(["second", "Manut's"]);
    // a turn of theirs is what the row speaks of now
    await works("nam", "Reading this chat");
    expect(rows("home-worker")).toEqual([["Reading this chat", "Nam · 38s"]]);
    expect(recent()).toEqual(["runs", "second", "Manut's"]);
  });

  it("keeps it while its member is paused, out of reach or waiting for an answer, and once the connection is gone", async () => {
    await withJobs(job("runs", "working", 9));
    expect(recent()).toEqual([]);
    for (const over of [{ paused: true }, { status: "offline" }]) {
      await told("nam", { paused: false, status: "online", ...over });
      expect([at("home-working"), recent()], JSON.stringify(over)).toEqual([null, ["runs"]]);
    }
    await told("nam", { paused: false, status: "online" });
    expect(recent()).toEqual([]);
    await ask("nam", "a1");
    expect([at("home-working"), recent()]).toEqual([null, ["runs"]]);
    await settle("nam", "a1");
    expect(recent()).toEqual([]);
    app.conn = { ...OPEN, open: false, offline: true };
    await draw("offline");
    expect([at("home-working"), recent()]).toEqual([null, ["runs"]]);
  });

  it("has them all for a person who only helps, whose Home does not say who is at work", async () => {
    const Left = (p: Parameters<typeof useRecentWork>[0]) => useRecentWork(p).map((j) => j.id).join(" ");
    const left = async (helping: boolean) => {
      await act(async () => root.render(<Left lead="buddy" list={{ jobs, read: "ready" }} helping={helping} />));
      return host.textContent;
    };
    expect(await left(false)).toBe("waits held sent failed older");
    expect(await left(true)).toBe("runs waits held sent failed older");
    // Home knows by itself where that is
    app.jobs = jobs;
    await act(async () => store().actions.switchShop(HELPED_SHOP));
    await draw("helping");
    expect(at("home-working")).toBeNull();
    expect(recent()).toEqual(["runs", "waits", "held"]);
  });

  it("opens the originating chat when tapping a Recent work job that came from a chat, and falls back to the job canvas otherwise (383i)", async () => {
    const thread = await store().actions.newThread("buddy", true);
    expect(thread).toBeTruthy();
    const chatKey = `fold:buddy:${thread}`;
    await dispatch({
      type: "chat.opened",
      bot: chatKey,
      now: NOW,
      res: {
        session_id: thread!,
        messages: [
          { id: "m1", role: "user", text: "Reply to Somchai", ts: NOW / 1000 - 20 },
          { id: "m2", role: "assistant", text: "", ts: NOW / 1000 - 19, job: { id: "sent", draft: false }, given: { kind: "reply", member: "nam" } },
        ],
        running: false,
        model: "",
        provider: "",
        reasoning: "",
      },
    });
    await withJobs(job("sent", "sent", 6), job("orphan", "checked", 5));
    expect(recent()).toEqual(["sent", "orphan"]);

    // Tapping "sent" opens the originating own chat.
    await press(all("recent-row")[0]);
    expect(ui().view).toBe("chat");
    expect(store().getState().selectedBot).toBe("buddy");
    expect(ui().thread).toBe(thread);

    // Return to Home and tap "orphan" (no originating chat): falls back to opening the job canvas.
    await act(async () => store().actions.openPage("home"));
    await draw("after-return");
    await press(all("recent-row")[1]);
    expect(ui().canvas?.job).toBe("orphan");

    // Soft-deleted (hidden) originating chat must also fall back to opening the job canvas instead of reopening the deleted thread.
    await act(async () => store().actions.closeCanvas());
    await dispatch({ type: "thread.hide", bot: "buddy", thread: thread! });
    await draw("after-hide");
    await press(all("recent-row")[0]);
    expect(ui().canvas?.job).toBe("sent");
  });
});

describe("the keyboard", () => {
  const three = async () => {
    await ask("nam", "a1", { title: "One" }, 3 * 60_000);
    await ask("pim", "a2", { title: "Two" }, 2 * 60_000);
    await ask("ton", "a3", { title: "Three" }, 60_000);
  };

  it("goes on to the row that takes the place of the one it was on, then to the last, and with the list gone to the sentence", async () => {
    await three();
    act(() => buttonsOf("home-need")[1].focus());
    await settle("pim", "a2");
    expect(called(focused())).toBe("Look Three");
    await settle("ton", "a3");
    expect(called(focused())).toBe("Look One");
    await settle("nam", "a1");
    expect(at("home-needs")).toBeNull();
    expect(focused().dataset.testid).toBe("home-news");
  });

  it("follows its own row when one above it leaves, so the next one to go hands it on from there", async () => {
    await three();
    await ask("kit", "a4", { title: "Four" }, 1_000);
    await ask("buddy", "a5", { title: "Five" }, 0);
    act(() => buttonsOf("home-need")[1].focus());
    await settle("nam", "a1");
    expect(called(focused())).toBe("Look Two");
    // it is on the first of three now, and Three comes up to that place
    await settle("pim", "a2");
    expect(rows("home-need").map(([says]) => says)).toEqual(["Three", "Four", "Five"]);
    expect(called(focused())).toBe("Look Three");
  });

  it("counts the rows alone, so the way to them all, which goes when three are left, does not send it one row too far", async () => {
    await three();
    await ask("kit", "a4", { title: "Four" }, 0);
    expect(at("home-see-all")).not.toBeNull();
    act(() => buttonsOf("home-need")[1].focus());
    await settle("pim", "a2");
    expect(at("home-see-all")).toBeNull();
    expect(rows("home-need").map(([says]) => says)).toEqual(["One", "Three", "Four"]);
    expect(called(focused())).toBe("Look Three");
  });

  it("goes from the way to them all to the first row, when three are left and there is no such way", async () => {
    await three();
    await ask("kit", "a4", { title: "Four" }, 0);
    act(() => at("home-see-all")!.focus());
    await settle("ton", "a3");
    expect(at("home-see-all")).toBeNull();
    expect(called(focused())).toBe("Look One");
  });

  it("goes to the greeting with the list gone where the sentence has nothing to say, as for a person who only helps", async () => {
    await act(async () => store().actions.switchShop(HELPED_SHOP));
    await draw("helping");
    await ask("buddy", "a1");
    act(() => buttonsOf("home-need")[0].focus());
    await settle("buddy", "a1");
    expect(at("home-needs")).toBeNull();
    expect(at("home-news")!.textContent).toBe("");
    expect(focused().id).toBe("page-home-title");
  });

  it("goes on in the same way when the runtime itself moves to another workspace, as when the person is taken off the one shown", async () => {
    const other = { id: "b", name: "Baan Coffee", owner: "Fon", role: "owner" as const };
    await ask("nam", "a1", { title: "One" }, 2 * 60_000);
    // an ask that names its workspace is listed in every one
    await ask("buddy", "a2", { title: "Two", shop: other }, 60_000);
    act(() => buttonsOf("home-need")[0].focus());
    await dispatch({ type: "shops", list: [{ ...other }], current: other.id, left: [] });
    await dispatch({ type: "shop.switched" });
    expect(rows("home-need").map(([says]) => says)).toEqual(["Two"]);
    expect(called(focused())).toBe("Look Two");
  });

  it("does not go to the other list when its own is gone", async () => {
    await ask("nam", "a1");
    await works("pim", "Drafting the post");
    act(() => buttonsOf("home-worker")[0].focus());
    await dispatch({ type: "event", ev: { event: "turn.end", bot: "pim", outcome: "done" }, now: NOW });
    expect(at("home-working")).toBeNull();
    expect(focused().dataset.testid).toBe("home-news");
  });

  it("stays where the person has put it since", async () => {
    await three();
    act(() => buttonsOf("home-need")[0].focus());
    const box = host.querySelector("textarea")!;
    act(() => box.focus());
    await settle("nam", "a1");
    expect(focused()).toBe(box);
    // and one who clicked beside the list has no place in it either
    act(() => buttonsOf("home-need")[0].focus());
    act(() => focused().blur());
    await settle("pim", "a2");
    expect(focused()).toBe(document.body);
  });

  it("is back on the button Home was left by", async () => {
    await three();
    await ask("kit", "a4", { title: "Four" }, 0);
    await works("buddy", "Reading the mail");
    for (const id of [buttonsOf("home-need")[1].dataset.testid!, "home-see-all", "home-watch-buddy"]) {
      act(() => at(id)!.focus());
      await press(at(id)!);
      await act(async () => root.render(null));
      expect(focused()).toBe(document.body);
      await act(async () => store().actions.openPage("home"));
      await draw(`back from ${id}`);
      expect(focused().dataset.testid).toBe(id);
    }
  });
});
