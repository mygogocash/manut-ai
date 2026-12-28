// The side menu's rules as the chat-first redesign draws it (item 323): which row is lit for each place in the app, More's
// entries, the page each row opens, which member Home's ask box talks to, which threads the chats list, and the day each sits
// under.
import { describe, expect, it } from "vitest";
import { byChatDay, chatDay, currentMore, currentRow, homeBot, MENU_ROWS, MORE_ENTRIES, moreEntries, recentParts, recentThreads, rowPage, TOP_ROWS } from "./menu";
import { threadRowKey } from "./rows";
import type { Ui } from "../state/store";
import type { ThreadRow } from "../threads/types";

/** The row lit with `view` open; Buddy is the lead, as the seed's default member is. */
const at = (view: Ui["view"], selectedBot: string | null = "buddy", thread: string | null = null, open: { member?: string; character?: string } = {}) => currentRow({ view, thread }, selectedBot, "buddy", open);

const row = (thread: string, title: string, started_at: number, last?: number): ThreadRow => ({
  thread,
  title,
  cwd: "",
  started_at,
  running: false,
  needs: false,
  message_count: 0,
  ...(last === undefined ? {} : { last }),
});

describe("the side menu's rows", () => {
  it("are New chat, Search and Needs you at the top; Manut and My team head the team below them (item 381a)", () => {
    expect(TOP_ROWS).toEqual(["new", "search", "needs"]);
  });

  it("keep every page the menu opened, for ⌘K's Go to and the pages' empty states", () => {
    expect(MENU_ROWS).toEqual(["new", "needs", "team", "code", "artifacts", "customize", "history"]);
  });
});

describe("More's entries", () => {
  it("are Customize, Activity, Automations and Machines; what the team made has a row of its own, Library (item 381b)", () => {
    expect(MORE_ENTRIES).toEqual(["customize", "activity", "automations", "machines"]);
    expect(moreEntries(false)).toEqual(MORE_ENTRIES);
  });

  it("leave out of a helper's menu Activity and Automations, which are the owner's pages alone", () => {
    expect(moreEntries(true)).toEqual(["customize", "machines"]);
  });

  it("mark the entry whose page is open: Plugins is Customize's, and Machines is Settings' page", () => {
    const more = (view: Ui["view"], settingsPage = "general") => currentMore({ view, settingsPage });
    for (const e of ["customize", "activity", "automations"] as const) expect(more(e), e).toBe(e);
    expect(more("plugins")).toBe("customize");
    expect(more("settings", "machines")).toBe("machines");
    expect(more("settings", "general")).toBeNull();
    for (const v of ["home", "chat", "needs", "team", "code", "artifacts", "history"] as const) expect(more(v), v).toBeNull();
  });
});

describe("the page a row opens", () => {
  it("is Home for New, and each other row's own page", () => {
    expect(rowPage("new")).toBe("home");
    for (const row of ["needs", "team", "code", "artifacts", "customize", "history"] as const) expect(rowPage(row), row).toBe(row);
  });
});

describe("the lit row", () => {
  it("is New chat on Home, the page New chat opens", () => {
    expect(at("home")).toBe("new");
  });

  it("is New chat before any member is open, as the app starts on Home", () => {
    expect(at("chat", null)).toBe("new");
  });

  it("is Manut on the lead's main chat, and the member's own on any other member's", () => {
    expect(at("chat", "buddy")).toBe("manut");
    for (const bot of ["nam", "pim", "ton", "kit"]) expect(at("chat", bot), bot).toBe(`member:${bot}`);
    // Manut's updates are a page of the Manut page, so its row stays lit there (item 333a)
    expect(at("updates")).toBe("manut");
    // with no lead known, every member's chat is their own
    expect(currentRow({ view: "chat", thread: null }, "buddy")).toBe("member:buddy");
  });

  it("is the character Manut talks as in the lead's chat, and nowhere else", () => {
    expect(at("chat", "buddy", null, { character: "c1" })).toBe("character:c1");
    expect(at("chat", "nam", null, { character: "c1" })).toBe("member:nam");
    expect(at("chat", "buddy", "t1", { character: "c1" })).toBeNull();
    for (const page of ["home", "team", "updates"] as const) expect(at(page, "buddy", null, { character: "c1" }), page).toBe(page === "home" ? "new" : page === "team" ? "team" : "manut");
  });

  it("is the member whose page My team has open, the lead's being Manut's, and My team itself with none open", () => {
    expect(at("team", "buddy", null, { member: "nam" })).toBe("member:nam");
    expect(at("team", "nam", null, { member: "buddy" })).toBe("manut");
    expect(at("team", "nam")).toBe("team");
    // what My team last had open says nothing on another page
    expect(at("needs", "buddy", null, { member: "nam" })).toBe("needs");
  });

  it("is none in a thread, the lead's or another member's: a chat is a conversation, not a place", () => {
    expect(at("chat", "buddy", "t1")).toBeNull();
    expect(at("chat", "kit", "t2")).toBeNull();
  });

  it("is the page's own row on Needs you, My team and Library", () => {
    for (const page of ["needs", "team", "artifacts"] as const) expect(at(page), page).toBe(page);
  });

  it("is Code on the Code page, in a terminal session and on Tasks", () => {
    for (const view of ["code", "session", "tasks"] as const) expect(at(view), view).toBe("code");
  });

  it("is More on Customize, Activity, Automations and Plugins, the pages its menu opens", () => {
    for (const view of ["customize", "activity", "automations", "plugins"] as const) expect(at(view), view).toBe("more");
  });

  it("is none on History, which ⌘K's Search opens, and none in Settings", () => {
    expect(at("history")).toBeNull();
    expect(at("settings")).toBeNull();
  });
});

describe("the day a chat sits under", () => {
  // Friday 4 December 2026, 15:00 here
  const NOW = new Date(2026, 11, 4, 15, 0).getTime();
  const sec = (d: number, h = 10, m = 0) => new Date(2026, 11, d, h, m).getTime() / 1000;

  it("is Today from midnight, Yesterday the calendar day before, This week the five before that, and Earlier before", () => {
    expect(chatDay(sec(4, 0, 0), NOW)).toBe("today");
    expect(chatDay(sec(4, 14, 59), NOW)).toBe("today");
    expect(chatDay(sec(3, 23, 59), NOW)).toBe("yesterday");
    expect(chatDay(sec(3, 0, 0), NOW)).toBe("yesterday");
    expect(chatDay(sec(2, 23, 59), NOW)).toBe("week");
    // six calendar days back is the week's first day, and the seventh is Earlier
    expect(chatDay(new Date(2026, 10, 28, 0, 0).getTime() / 1000, NOW)).toBe("week");
    expect(chatDay(new Date(2026, 10, 27, 23, 59).getTime() / 1000, NOW)).toBe("earlier");
    expect(chatDay(0, NOW)).toBe("earlier");
  });

  it("counts a time ahead of the clock as today", () => {
    expect(chatDay(NOW / 1000 + 3600, NOW)).toBe("today");
  });

  it("groups the chats in that order, keeping their order inside a day and leaving out a day with none", () => {
    const rows = [{ id: "a", ts: sec(4) }, { id: "b", ts: sec(4, 9) }, { id: "c", ts: sec(1) }, { id: "d", ts: new Date(2026, 10, 10).getTime() / 1000 }];
    expect(byChatDay(rows, NOW).map((g) => [g.day, g.rows.map((r) => r.id)])).toEqual([
      ["today", ["a", "b"]],
      ["week", ["c"]],
      ["earlier", ["d"]],
    ]);
    expect(byChatDay([], NOW)).toEqual([]);
  });
});

describe("the home member, whom Home's Chat and Team modes talk to", () => {
  const bot = (name: string, is_default = false) => ({ name, is_default });

  it("is the member the runtime marks as its default", () => {
    expect(homeBot([bot("nam"), bot("buddy", true), bot("pim")], ["nam", "buddy", "pim"])).toBe("buddy");
  });

  it("is the first listed member when no member is the default", () => {
    expect(homeBot([bot("nam"), bot("pim")], ["pim", "nam"])).toBe("pim");
  });

  it("is nobody before the team is known", () => {
    expect(homeBot([], [])).toBeNull();
  });
});

describe("the Recent list", () => {
  it("names the three threads with the newest activity, across members", () => {
    const threads = {
      buddy: [row("b1", "Discount for a bulk order", 100, 900), row("b2", "Translate a supplier's message", 200)],
      nam: [row("n1", "Replies about late parcels", 300, 950)],
      pim: [row("p1", "Weekend sale post", 800)],
    };
    expect(recentThreads(threads, ["buddy", "nam", "pim"])).toEqual([
      { bot: "nam", thread: "n1", title: "Replies about late parcels", ts: 950 },
      { bot: "buddy", thread: "b1", title: "Discount for a bulk order", ts: 900 },
      { bot: "pim", thread: "p1", title: "Weekend sale post", ts: 800 },
    ]);
  });

  it("counts a thread from when it started until something happens in it", () => {
    const threads = { kit: [row("k1", "Thai date format", 500), row("k2", "PromptPay QR", 400, 600)] };
    expect(recentThreads(threads, ["kit"]).map((r) => r.thread)).toEqual(["k2", "k1"]);
  });

  it("leaves out the threads of a member who is not listed", () => {
    const threads = { buddy: [row("b1", "Mine", 100)], gone: [row("g1", "Not on the team", 900)] };
    expect(recentThreads(threads, ["buddy"]).map((r) => r.thread)).toEqual(["b1"]);
  });

  it("keeps a thread with no title yet: the menu gives it the untitled name", () => {
    expect(recentThreads({ buddy: [row("b1", "", 100)] }, ["buddy"])).toEqual([{ bot: "buddy", thread: "b1", title: "", ts: 100 }]);
  });

  it("is empty when no member has a thread", () => {
    expect(recentThreads({}, ["buddy", "nam"])).toEqual([]);
  });

  it("names as many as it is asked for", () => {
    const threads = { buddy: [row("b1", "a", 1), row("b2", "b", 2), row("b3", "c", 3), row("b4", "d", 4)] };
    expect(recentThreads(threads, ["buddy"], 2).map((r) => r.thread)).toEqual(["b4", "b3"]);
  });
});

describe("the places Mission Control adds", () => {
  it("lights More for the activity log, More's Activity", () => {
    expect(at("activity")).toBe("more");
  });
});

describe("Recent with pinned, settled, snoozed and archived chats", () => {
  const NOW = 10_000;
  const threads = {
    buddy: [row("b1", "one", 100, 900), row("b2", "two", 100, 800), row("b3", "three", 100, 700), row("b4", "four", 100, 600), row("b5", "five", 100, 500), row("b6", "six", 100, 400)],
  };
  const calm = () => false;
  const key = (t: string) => threadRowKey("buddy", t);
  const ids = (xs: { thread: string }[]) => xs.map((x) => x.thread);

  it("carries what the runtime says a thread is (item 102l-6), so a conversation's row can offer Remove and Practice's threads cannot", () => {
    const kinds = { buddy: [{ ...row("c1", "chat", 100, 900), kind: "chat" as const }, row("p1", "plain", 100, 700)] };
    const p = recentParts(kinds, ["buddy"], {}, calm, NOW);
    expect(Object.fromEntries(p.recent.map((r) => [r.thread, r.kind]))).toEqual({ c1: "chat", p1: undefined });
    // a thread of a runtime that marks none has no `kind` key at all
    expect("kind" in p.recent[1]).toBe(false);
  });

  it("is the three newest and nothing else when no chat is marked", () => {
    const p = recentParts(threads, ["buddy"], {}, calm, NOW);
    expect(ids(p.recent)).toEqual(["b1", "b2", "b3"]);
    expect(p.pinned).toEqual([]);
    expect(p.settled).toEqual([]);
  });

  it("puts the pinned on top in the order pinned, whatever their age, and they do not count against the three", () => {
    const p = recentParts(threads, ["buddy"], { [key("b6")]: { pinned: 2 }, [key("b4")]: { pinned: 1 } }, calm, NOW);
    expect(ids(p.pinned)).toEqual(["b4", "b6"]);
    expect(ids(p.recent)).toEqual(["b1", "b2", "b3"]);
  });

  it("leaves a snoozed chat out until its time, and an archived one out for good, and the next newest take their places", () => {
    const marks = { [key("b1")]: { snoozed: NOW + 1 }, [key("b2")]: { archived: 5 } };
    expect(ids(recentParts(threads, ["buddy"], marks, calm, NOW).recent)).toEqual(["b3", "b4", "b5"]);
    // its time has come
    expect(ids(recentParts(threads, ["buddy"], marks, calm, NOW + 1).recent)).toEqual(["b1", "b3", "b4"]);
  });

  it("lists a settled chat below the others, and brings a snoozed or settled chat back the moment it asks something", () => {
    const marks = { [key("b1")]: { settled: true as const }, [key("b2")]: { snoozed: NOW + 5_000 } };
    const quiet = recentParts(threads, ["buddy"], marks, calm, NOW);
    expect(ids(quiet.settled)).toEqual(["b1"]);
    expect(ids(quiet.recent)).toEqual(["b3", "b4", "b5"]);
    const asked = recentParts(threads, ["buddy"], marks, (_bot, r) => r.thread === "b1" || r.thread === "b2", NOW);
    expect(ids(asked.recent)).toEqual(["b1", "b2", "b3"]);
    expect(asked.settled).toEqual([]);
  });
});

// The connected runtime lists the team's newest jobs beside the chats, so a request asked of Manut would stand there twice.
describe("the team's work, which a runtime lists beside the chats (item 383c4c)", () => {
  const NOW = 10_000;
  const chat = (id: string, last: number) => ({ ...row(id, id, 100, last), kind: "chat" as const });
  const job = (id: string, last: number) => ({ ...row(id, id, 100, last), kind: "task" as const });
  const threads = { buddy: [job("j1", 990), chat("c1", 900), job("j2", 890), job("j3", 880), chat("c2", 800), row("p1", "p1", 100, 700)] };
  const key = (t: string) => threadRowKey("buddy", t);
  const ids = (xs: { thread: string }[]) => xs.map((x) => x.thread);
  const only = (...ts: string[]) => (_bot: string, r: { thread: string }) => ts.includes(r.thread);

  it("is no chat, so it is not listed and takes no chat's place", () => {
    const p = recentParts(threads, ["buddy"], {}, () => false, NOW, 3);
    expect(p).toEqual({ pinned: [], recent: [expect.objectContaining({ thread: "c1" }), expect.objectContaining({ thread: "c2" }), expect.objectContaining({ thread: "p1" })], settled: [], working: [] });
  });

  it("is not listed while it runs or waits for the person either, whom its member's row and Needs you tell", () => {
    const p = recentParts(threads, ["buddy"], {}, only("j1", "c2"), NOW, 3, { working: only("j2", "c1"), group: true });
    expect(ids(p.recent)).toEqual(["c2", "p1"]);
    expect(ids(p.working)).toEqual(["c1"]);
    expect(p.recent[0]).toMatchObject({ thread: "c2", needs: true });
  });

  it("stays where the person pinned it, and any other mark on it lists it nowhere", () => {
    const pinned = recentParts(threads, ["buddy"], { [key("j2")]: { pinned: 2 }, [key("c2")]: { pinned: 1 } }, () => false, NOW, 3);
    expect(ids(pinned.pinned)).toEqual(["c2", "j2"]);
    expect(pinned.pinned[1]).toMatchObject({ thread: "j2", kind: "task" });
    expect(ids(pinned.recent)).toEqual(["c1", "p1"]);
    const marks = { [key("j1")]: { settled: true as const }, [key("j2")]: { snoozed: 5 }, [key("j3")]: { back: 7 } };
    const others = recentParts(threads, ["buddy"], marks, () => false, NOW, 3);
    expect(ids(others.recent)).toEqual(["c1", "c2", "p1"]);
    expect(others.settled).toEqual([]);
  });
});

describe("the Working group (item 94)", () => {
  const NOW = 10_000;
  const threads = {
    buddy: [row("b1", "one", 100, 900), row("b2", "two", 100, 800), row("b3", "three", 100, 700), row("b4", "four", 100, 600), row("b5", "five", 100, 500)],
  };
  const key = (t: string) => threadRowKey("buddy", t);
  const ids = (xs: { thread: string }[]) => xs.map((x) => x.thread);
  const busy = (...ts: string[]) => (_bot: string, r: { thread: string }) => ts.includes(r.thread);

  it("is empty while it is off, and a working chat stays in Recent", () => {
    const p = recentParts(threads, ["buddy"], {}, () => false, NOW, 3, { working: busy("b1", "b2") });
    expect(p.working).toEqual([]);
    expect(ids(p.recent)).toEqual(["b1", "b2", "b3"]);
  });

  it("holds the working chats when on, newest first, and the next newest take their places in Recent", () => {
    const p = recentParts(threads, ["buddy"], {}, () => false, NOW, 3, { working: busy("b1", "b3"), group: true });
    expect(ids(p.working)).toEqual(["b1", "b3"]);
    expect(ids(p.recent)).toEqual(["b2", "b4", "b5"]);
  });

  it("never holds a chat that asks something: it stays in Recent", () => {
    const p = recentParts(threads, ["buddy"], {}, busy("b1"), NOW, 3, { working: busy("b1", "b2"), group: true });
    expect(ids(p.working)).toEqual(["b2"]);
    expect(ids(p.recent)).toEqual(["b1", "b3", "b4"]);
  });

  it("leaves a pinned, settled or snoozed chat where its mark puts it", () => {
    const marks = { [key("b1")]: { pinned: 1 }, [key("b2")]: { settled: true as const }, [key("b3")]: { untilDone: 5 } };
    const p = recentParts(threads, ["buddy"], marks, () => false, NOW, 3, { working: busy("b1", "b2", "b3"), group: true });
    expect(ids(p.pinned)).toEqual(["b1"]);
    expect(ids(p.settled)).toEqual(["b2"]);
    expect(p.working).toEqual([]);
    expect(ids(p.recent)).toEqual(["b4", "b5"]);
  });

  it("gives a chat back to the top of Recent when it finishes: its turn's end is its newest activity", () => {
    // b5 worked; its turn ended now, which the store writes as its last activity (store.ts, turn.end)
    const after = { buddy: threads.buddy.map((r) => (r.thread === "b5" ? { ...r, last: 1_000 } : r)) };
    const p = recentParts(after, ["buddy"], {}, () => false, NOW, 3, { working: busy(), group: true });
    expect(p.working).toEqual([]);
    expect(ids(p.recent)).toEqual(["b5", "b1", "b2"]);
  });
});
