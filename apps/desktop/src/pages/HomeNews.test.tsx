// @vitest-environment jsdom
// Home's sentence (HomeNews.tsx, item 382a), first for the parts it is given and then on a store of its own over Practice's team: its words in
// each language, where a press on each part leads, and Try again. Which parts are said, and when, is teamNews.test.ts's.
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Connection } from "../app/connection";
import { LANGS, setLang } from "../i18n";
import type { JobRow } from "../runtime/mission";
import type { Store } from "../state/store";
import type { Named, NewsPart } from "./teamNews";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const app = vi.hoisted(() => ({ store: null as unknown, conn: null as unknown }));
vi.mock("../state/store", async (original) => ({
  ...(await original<typeof import("../state/store")>()),
  getStore: () => app.store as Store,
  useStore: () => {
    const st = app.store as Store;
    return useSyncExternalStore(st.subscribe, st.getSnapshot, st.getSnapshot);
  },
}));
vi.mock("../app/connection", async (original) => ({ ...(await original<typeof import("../app/connection")>()), useConnection: () => app.conn as Connection }));

const { createStore } = await import("../state/store");
const { MockHost } = await import("../runtime/mock/host");
const { MockRuntime } = await import("../runtime/mock");
const { clearCharactersCache, getActiveCharacterId, setActiveCharacterId } = await import("../runtime/characters");
const { clearHomeFocus, rememberHomeFocus, takeHomeFocus } = await import("./homeFocus");
const { sharedPause } = await import("./pauseShared");
const { clearSpecialistOrigin } = await import("./specialistPath");
const { clearUnreadResults, jobResult, markResultRead } = await import("./unreadResults");
const { HomeNews, NewsLine } = await import("./HomeNews");

const OPEN: Connection = { open: true, offline: false, trouble: false, away: false };
const OFFLINE: Connection = { open: false, offline: true, trouble: false, away: "offline" };
const NOW = new Date(2026, 11, 26, 8, 30, 0).getTime();
/** Practice's one workspace. */
const SHOP = "practice:own-shop";
const store = () => app.store as Store;
const ui = () => store().getState().ui;

let host: HTMLDivElement;
let root: Root;
const at = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const line = () => at("home-news")!;
/** The sentence as it is read, without the space it starts with. */
const said = () => line().textContent.trim();
const press = (id: string) => act(async () => at(id)!.click());
const key = (id: string, k: string, more: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more });
  act(() => void at(id)!.dispatchEvent(e));
  return e;
};

const who = (id: string, name: string, status: Named["status"] = "working"): Named => ({ id, name, status });
const NAM = who("nam", "Nam");
const PIM = who("pim", "Pim");
const TON = who("ton", "Ton");

beforeEach(async () => {
  setLang("en");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  app.conn = OPEN;
  sharedPause.clear();
  clearCharactersCache();
  clearHomeFocus();
  clearUnreadResults();
  localStorage.clear();
  const s = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
  app.store = s;
  await s.actions.init();
  s.actions.openPage("home");
  host = document.createElement("div");
  host.className = "home";
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  clearSpecialistOrigin();
  clearCharactersCache();
  clearUnreadResults();
  sharedPause.clear();
  vi.useRealTimers();
  setLang("en");
});

describe("the sentence's words", () => {
  const opened: string[] = [];
  const ways = {
    member: (id: string, from: string) => void opened.push(`member ${id} ${from}`),
    question: (ask: { bot: string; id: string }, from: string) => void opened.push(`question ${ask.bot} ${ask.id} ${from}`),
    team: (from: string) => void opened.push(`team ${from}`),
    job: (id: string) => void opened.push(`job ${id}`),
    results: (from: string) => void opened.push(`results ${from}`),
    needs: (from: string) => void opened.push(`needs ${from}`),
  };
  const draw = (parts: NewsPart[], retry: { trying: boolean; again: () => void } | null = null) => act(() => root.render(<NewsLine parts={parts} ways={ways} retry={retry} />));
  beforeEach(() => {
    opened.length = 0;
  });

  it("says each part as one whole sentence, one after the other", () => {
    const all: [NewsPart[], string][] = [
      [[{ say: "unseen" }], "Can't see what the team is doing right now."],
      [[{ say: "working", who: [NAM], others: 0, on: null }, { say: "unseenRest" }], "Nam is working. Can't see what the others are doing right now."],
      [[{ say: "look", who: [NAM], others: 0 }], "Nam needs a look."],
      [[{ say: "look", who: [NAM, PIM], others: 0 }], "Nam and Pim need a look."],
      [[{ say: "working", who: [NAM], others: 0, on: "Replies about project dates" }], "Nam is working on “Replies about project dates”."],
      [[{ say: "working", who: [NAM, PIM, TON], others: 0, on: null }], "Nam, Pim and Ton are working."],
      [[{ say: "working", who: [NAM, PIM], others: 3, on: null }], "Nam, Pim and 3 others are working."],
      [[{ say: "ready", who: TON, what: "A price list", job: "j1" }], "Ton has “A price list” ready."],
      [[{ say: "readyMany", n: 1 }], "One thing is ready to look at."],
      [[{ say: "readyMany", n: 4 }], "Four things are ready to look at."],
      [[{ say: "paused" }, { say: "nothing" }], "The team is paused. Nothing needs your yes."],
      [[{ say: "free" }, { say: "nothing" }], "Everyone is free. Nothing needs your yes."],
      [[{ say: "still" }], "Nobody is working right now."],
      [[{ say: "question", who: PIM, ask: { bot: "pim", id: "q1" } }], "Pim has a question for you."],
      [[{ say: "yes", n: 1 }], "One thing needs your yes."],
      [[{ say: "yes", n: 9 }], "Nine things need your yes."],
      [[{ say: "yes", n: 10 }], "10 things need your yes."],
      [[{ say: "waiting", n: 1 }], "One thing is waiting for you."],
      [[{ say: "waiting", n: 2 }], "Two things are waiting for you."],
      [[{ say: "asksUnseen" }], "Can't see what is waiting for you right now."],
    ];
    for (const [parts, words] of all) {
      draw(parts);
      expect(said()).toBe(words);
    }
  });

  it("keeps each language's own order of words, its own quotes and its own gap between two sentences", () => {
    const parts: NewsPart[] = [
      { say: "ready", who: TON, what: "A price list", job: "j1" },
      { say: "yes", n: 2 },
    ];
    const words = Object.fromEntries(
      LANGS.map((l) => {
        setLang(l);
        draw([{ say: "working", who: [NAM, PIM], others: 0, on: null }, ...parts]);
        return [l, line().textContent];
      }),
    );
    expect(words).toEqual({
      en: " Nam and Pim are working. Ton has “A price list” ready. Two things need your yes.",
      th: " Nam และ Pim กำลังทำงานอยู่ Ton เตรียม “A price list” ไว้ให้แล้ว มี 2 เรื่องรอคุณอนุมัติ",
      ko: " Nam 및 Pim이(가) 작업 중이에요. Ton이(가) “A price list”을(를) 준비했어요. 허락을 기다리는 일이 2개 있어요.",
      ja: "Nam、Pimが作業中です。Tonの「A price list」ができています。あなたの許可を待っているものが2件あります。",
      zh: "Nam和Pim正在工作。Ton做好了“A price list”。有 2 件事等你同意。",
    });
  });

  it("reads out a name, a title and a count alone, each as something to press, and never a face", () => {
    draw([{ say: "working", who: [NAM, PIM], others: 2, on: null }, { say: "ready", who: TON, what: "A price list", job: "j1" }, { say: "yes", n: 2 }]);
    const buttons = [...line().querySelectorAll<HTMLElement>('[role="button"]')];
    expect(buttons.map((b) => [b.dataset.testid, b.textContent, b.tabIndex])).toEqual([
      ["news-member-nam", "Nam", 0],
      ["news-member-pim", "Pim", 0],
      ["news-others", "2 others", 0],
      ["news-member-ton", "Ton", 0],
      ["news-job", "A price list", 0],
      ["news-needs", "Two things need your yes.", 0],
    ]);
    const faces = [...line().querySelectorAll(".ui-av")];
    expect(faces).toHaveLength(3);
    for (const f of faces) expect(f.getAttribute("aria-hidden")).toBe("true");
    // the needs colour is what waits for the person's, and nobody else's
    expect(buttons.filter((b) => b.classList.contains("waits")).map((b) => b.dataset.testid)).toEqual(["news-needs"]);
    // it is no live region: a sentence that spoke at every change of every member would never be quiet
    expect(line().closest("[aria-live], [role=status], [role=alert]")).toBeNull();
    expect(line().querySelector("[aria-live], [role=status], [role=alert]")).toBeNull();
  });

  it("holds the first word of a name to its face, and not a word too long for a narrow column", () => {
    draw([{ say: "working", who: [who("a", "Nam (Customer messages)"), who("b", "ผู้ช่วยฝ่ายบริการลูกค้าออนไลน์ประจำร้าน")], others: 0, on: null }]);
    expect([...line().querySelectorAll(".nc-held")].map((h) => h.textContent)).toEqual(["Nam", ""]);
    expect(at("news-member-a")!.textContent).toBe("Nam (Customer messages)");
    expect(at("news-member-b")!.textContent).toBe("ผู้ช่วยฝ่ายบริการลูกค้าออนไลน์ประจำร้าน");
  });

  it("hands each press to its own way, with what was pressed", () => {
    draw([{ say: "look", who: [NAM, PIM], others: 2 }, { say: "ready", who: TON, what: "A price list", job: "j1" }, { say: "yes", n: 2 }]);
    for (const id of ["news-member-nam", "news-others", "news-member-ton", "news-job", "news-needs"]) act(() => at(id)!.click());
    draw([{ say: "readyMany", n: 3 }, { say: "question", who: PIM, ask: { bot: "pim", id: "q1" } }]);
    for (const id of ["news-results", "news-member-pim"]) act(() => at(id)!.click());
    expect(opened).toEqual([
      "member nam news-member-nam",
      "team news-others",
      "member ton news-member-ton",
      "job j1",
      "needs news-needs",
      "results news-results",
      "question pim q1 news-member-pim",
    ]);
  });

  it("is pressed by Enter and by Space, once for a key held down, and by no other key", () => {
    draw([{ say: "yes", n: 2 }]);
    expect(key("news-needs", "Enter").defaultPrevented).toBe(true);
    // Space would scroll the page under it
    expect(key("news-needs", " ").defaultPrevented).toBe(true);
    expect(opened).toHaveLength(2);
    key("news-needs", "Enter", { repeat: true });
    expect(key("news-needs", "a").defaultPrevented).toBe(false);
    expect(key("news-needs", "Tab").defaultPrevented).toBe(false);
    expect(opened).toHaveLength(2);
  });

  it("offers Try again right after the words that say what cannot be seen, and takes no press while it tries", () => {
    let tries = 0;
    const again = () => void (tries += 1);
    draw([{ say: "unseen" }, { say: "yes", n: 2 }], { trying: false, again });
    expect(said()).toBe("Can't see what the team is doing right now. Try again Two things need your yes.");
    act(() => at("news-retry")!.click());
    expect(tries).toBe(1);
    draw([{ say: "unseen" }, { say: "yes", n: 2 }], { trying: true, again });
    expect(at("news-retry")!.textContent).toBe("Checking…");
    expect(at("news-retry")!.getAttribute("aria-disabled")).toBe("true");
    act(() => at("news-retry")!.click());
    key("news-retry", "Enter");
    expect(tries).toBe(1);
    draw([{ say: "unseen" }], null);
    expect(at("news-retry")).toBeNull();
  });

  it("gives the keyboard to the sentence once Try again has gone, and takes it from nobody else", () => {
    draw([{ say: "unseen" }], { trying: false, again: () => {} });
    at("news-retry")!.focus();
    draw([{ say: "free" }, { say: "nothing" }]);
    expect(document.activeElement).toBe(line());

    const field = document.createElement("textarea");
    document.body.append(field);
    draw([{ say: "unseen" }], { trying: false, again: () => {} });
    field.focus();
    draw([{ say: "free" }, { say: "nothing" }]);
    expect(document.activeElement).toBe(field);
    field.remove();
  });
});

describe("the sentence on Practice's team", () => {
  type List = Parameters<typeof HomeNews>[0]["list"];
  const job = (id: string, bot: string, stage: JobRow["stage"], title: string, ago = 600): JobRow => ({ id, title, bot, stage, at: NOW / 1000 - ago });
  let list: List;
  let reloads: number;
  const draw = (helping = false) => act(async () => root.render(<HomeNews key="" lead="buddy" list={list} helping={helping} />));
  const dispatch = (a: Parameters<Store["dispatch"]>[0]) => act(async () => store().dispatch(a));
  const jobs = async (rows: JobRow[], over: Partial<List> = {}) => {
    list = { ...list, jobs: rows, ...over };
    await draw();
  };
  const ask = (bot: string, id: string) =>
    dispatch({ type: "event", ev: { event: "approval.request", bot, request_id: id, title: "Reply", command: "line.send", how: "Send the reply to Ploy", choices: ["once", "deny"] }, now: NOW - 60_000 });

  beforeEach(() => {
    reloads = 0;
    list = { jobs: [], older: undefined, read: "ready", trying: false, reload: () => void (reloads += 1) } as unknown as List;
  });

  it("says that everyone is free, and that nothing needs a yes, once all of it was read", async () => {
    await jobs([], { read: "loading" });
    // the asks were read and the jobs were not: nothing is said of the team yet
    expect(said()).toBe("Nothing needs your yes.");
    await jobs([], { read: "ready" });
    expect(said()).toBe("Everyone is free. Nothing needs your yes.");
  });

  it("follows the team: who works on what, what is ready, and how many things wait", async () => {
    await jobs([job("j1", "nam", "working", "Replies about project dates"), job("j2", "ton", "drafted", "A price list")]);
    expect(said()).toBe("Nam is working on “Replies about project dates”. Ton has “A price list” ready. Nothing needs your yes.");
    await ask("pim", "a1");
    expect(said()).toMatch(/One thing needs your yes\.$/);
    await ask("ton", "a2");
    expect(said()).toMatch(/Two things need your yes\.$/);
  });

  it("opens a member where the side menu does: anyone's page on My team, and Manut's own chat with Manut answering", async () => {
    await jobs([job("j1", "nam", "working", "Replies"), job("j2", "buddy", "drafted", "A plan")]);
    await press("news-member-nam");
    expect(ui()).toMatchObject({ view: "team", memberOpen: { shop: SHOP, bot: "nam" } });
    expect(takeHomeFocus(SHOP)).toBe("news-member-nam");
    // a character that answered in Manut's place gives way, as when Manut's own row is pressed
    setActiveCharacterId(SHOP, "someone");
    await press("news-member-buddy");
    expect(getActiveCharacterId(SHOP)).toBeNull();
    expect(ui().view).toBe("chat");
    expect(store().getState().selectedBot).toBe("buddy");
    expect(takeHomeFocus(SHOP)).toBe("news-member-buddy");
  });

  it("opens a finished draft at its job, which then is news no more", async () => {
    await jobs([job("j2", "ton", "drafted", "A price list")]);
    await press("news-job");
    expect(ui().canvas).toEqual({ kind: "job", job: "j2" });
    // Home stays beside it, so there is no way back to remember: the canvas gives the keyboard back itself
    expect(takeHomeFocus(SHOP)).toBeNull();
    await act(async () => markResultRead(SHOP, jobResult("j2")));
    expect(said()).toBe("Everyone is free. Nothing needs your yes.");
  });

  it("opens Library for several drafts, Needs you for the count, and My team for the ones it did not name", async () => {
    await jobs(["nam", "pim", "ton", "kit"].map((bot, i) => job(`w${i}`, bot, "working", `Job ${i}`)));
    expect(said()).toMatch(/^Nam, Pim and 2 others are working\./);
    await press("news-others");
    expect(ui()).toMatchObject({ view: "team", memberOpen: null });
    await jobs([job("j1", "ton", "drafted", "A price list"), job("j2", "nam", "drafted", "Replies")]);
    await press("news-results");
    expect(ui().view).toBe("artifacts");
    await ask("pim", "a1");
    await press("news-needs");
    expect(ui().view).toBe("needs");
  });

  describe("coming back to Home", () => {
    const WORK = [job("j1", "nam", "working", "Replies")];
    /** The side menu's button that led back here, which has the keyboard as Home opens. */
    let menu: HTMLButtonElement;
    beforeEach(() => {
      menu = document.createElement("button");
      document.body.append(menu);
      menu.focus();
      rememberHomeFocus(SHOP, "news-member-nam");
    });
    afterEach(() => menu.remove());

    it("puts the keyboard on the name it was left by, which is drawn only once the jobs are read", async () => {
      await jobs([], { read: "loading" });
      expect(at("news-member-nam")).toBeNull();
      expect(document.activeElement).toBe(menu);
      await jobs(WORK, { read: "ready" });
      expect(document.activeElement).toBe(at("news-member-nam"));
      // once: a keyboard that then goes elsewhere is not called back
      menu.focus();
      await ask("pim", "a1");
      expect(document.activeElement).toBe(menu);
    });

    it("leaves the keyboard where the person has put it while the jobs were read", async () => {
      await jobs([], { read: "loading" });
      const other = document.createElement("button");
      document.body.append(other);
      other.focus();
      await ask("pim", "a1");
      // back on the button that led here, by their own hand: Home has let go by now
      menu.focus();
      other.remove();
      await jobs(WORK, { read: "ready" });
      expect(document.activeElement).toBe(menu);
    });

    it("never takes the cursor out of Home's box", async () => {
      const box = document.createElement("textarea");
      const page = document.createElement("div");
      page.className = "home";
      page.append(box);
      document.body.append(page);
      box.focus();
      await jobs(WORK);
      expect(document.activeElement).toBe(box);
      page.remove();
    });

    it("lets the place go when everything has been read and it is not there", async () => {
      await jobs([]);
      expect(said()).toBe("Everyone is free. Nothing needs your yes.");
      await jobs(WORK);
      expect(at("news-member-nam")).not.toBeNull();
      expect(document.activeElement).toBe(menu);
    });
  });

  it("opens a question in the chat it was asked in, on its card", async () => {
    const jump = vi.spyOn(store().actions, "jumpToAsk").mockImplementation(async () => {});
    await jobs([]);
    await dispatch({ type: "event", ev: { event: "clarify.request", bot: "pim", request_id: "q1", question: "Which photo?", choices: ["The boxes", "None"] }, now: NOW - 60_000 });
    expect(said()).toMatch(/Pim has a question for you\.$/);
    await press("news-member-pim");
    const [open] = store().getState().chats.pim.items.filter((i) => i.kind === "clarify");
    expect(jump.mock.calls).toEqual([["pim", open.id]]);
  });

  it("tells a person who only helps what waits for them, and nothing of the team", async () => {
    await jobs([job("j1", "nam", "working", "Replies")]);
    await draw(true);
    expect(said()).toBe("");
    await ask("pim", "a1");
    await draw(true);
    expect(said()).toBe("One thing is waiting for you.");
  });

  it("reads the jobs again when they are what failed, and says so while it does", async () => {
    await jobs([], { read: "failed" });
    expect(said()).toBe("Can't see what the team is doing right now. Try again Nothing needs your yes.");
    const reread = vi.spyOn(store().actions, "rereadAsks");
    await press("news-retry");
    expect(reloads).toBe(1);
    // the members and the asks were read, so they are not asked for again
    expect(reread).not.toHaveBeenCalled();
    await jobs([], { trying: true });
    expect(at("news-retry")!.textContent).toBe("Checking…");
    await press("news-retry");
    expect(reloads).toBe(1);
  });

  it("reads the members and the asks again when they are what failed, once for two presses", async () => {
    await jobs([]);
    // a switch starts the read of the members anew, and that read fails
    await dispatch({ type: "shop.switched" });
    await dispatch({ type: "bots.failed" });
    expect(said()).toBe("Can't see what the team is doing right now. Try again");
    let answer = (_ok: boolean) => {};
    const reread = vi.spyOn(store().actions, "rereadAsks").mockImplementation(() => new Promise<boolean>((ok) => (answer = ok)));
    await press("news-retry");
    expect(at("news-retry")!.textContent).toBe("Checking…");
    await press("news-retry");
    expect(reread).toHaveBeenCalledTimes(1);
    expect(reloads).toBe(0);
    // refused again: the way to try stays
    await act(async () => answer(false));
    expect(at("news-retry")!.textContent).toBe("Try again");
    await dispatch({ type: "bots", bots: store().getState().bots });
    expect(said()).toBe("Everyone is free. Nothing needs your yes.");
  });

  it("without a connection says that it cannot see, and offers nothing to try on it; what it holds is still counted", async () => {
    await jobs([job("j1", "nam", "working", "Replies")]);
    await ask("pim", "a1");
    app.conn = OFFLINE;
    await draw();
    expect(said()).toBe("Can't see what the team is doing right now. One thing needs your yes.");
    expect(at("news-retry")).toBeNull();
  });

  it("takes Try again away with the connection it would try on", async () => {
    await jobs([]);
    await dispatch({ type: "shop.switched" });
    await dispatch({ type: "bots.failed" });
    expect(at("news-retry")).not.toBeNull();
    app.conn = OFFLINE;
    await draw();
    expect(said()).toBe("Can't see what the team is doing right now.");
  });
});
