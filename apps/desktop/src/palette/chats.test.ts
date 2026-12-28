// The chats ⌘K offers (item 323): History's rows as the palette's candidates, minus the ones the person archived. An archived chat
// is neither one of the newest chats Search opens on before anything is typed, nor found by a word typed, because the sidebar leaves
// it out too and History's Archive is where it is found (sidebar/ChatList.tsx).
import { afterEach, describe, expect, it, vi } from "vitest";
import { MockHost, MockRuntime } from "../runtime/mock";
import type { JobRow } from "../runtime/mission";
import { createStore } from "../state/store";
import { threadRowKey, type RowMarks } from "../sidebar/rows";
import { chatRows } from "./chats";
import { buildGroups, flat, RECENT_LIMIT } from "./groups";
import type { PaletteCtx } from "./registry";

const noop = () => {};
/** The palette with only the parts it cannot be built without: these tests read its chats, not its pages and actions. */
const ctx: PaletteCtx = {
  lang: "en",
  bots: [],
  buddy: null,
  people: false,
  places: {},
  openPage: noop,
  openHistory: noop,
  openSettings: noop,
  newThread: noop,
  setLanguage: noop,
  openNewSessionMenu: noop,
  openKeySheet: noop,
  openLaneSwitcher: noop,
  toggleSide: noop,
  workflows: [],
  runWorkflow: noop,
};

/** A store of its own on a fresh demo runtime, listing the whole team as the app does on a first run. */
async function demoStore() {
  const store = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
  await store.actions.init();
  return store;
}

describe("the chats ⌘K offers", () => {
  afterEach(() => vi.useRealTimers());

  async function withThreads() {
    vi.useFakeTimers();
    const store = await demoStore();
    await store.actions.startTaskThread("buddy", "Discount for a bulk order", "What can we offer for twenty candles?");
    await store.actions.startTaskThread("buddy", "Weekend sale post", "Draft the weekend sale post.");
    await vi.advanceTimersByTimeAsync(5_000);
    await store.actions.loadThreads("buddy");
    const s = store.getSnapshot();
    return { s, key: (title: string) => threadRowKey("buddy", s.threads.buddy.find((r) => r.title === title)!.thread) };
  }
  const labels = (rows: { label: string }[]) => rows.map((r) => r.label).sort();

  it("are every chat there is while none is archived, each named by its title and the member it is with", async () => {
    const { s } = await withThreads();
    const rows = chatRows(s, [], {}, Date.now());
    expect(labels(rows)).toEqual(["Discount for a bulk order", "Weekend sale post"]);
    // the member's name as the store shows it, which a rename of the lead (item 320) must not break
    const who = s.bots.find((b) => b.name === "buddy")!.display_name;
    expect(new Set(rows.map((r) => r.hint))).toEqual(new Set([who]));
    expect(rows.every((r) => r.id.startsWith("chat:buddy:"))).toBe(true);
    expect(rows.every((r) => r.icon === "message")).toBe(true);
    expect(rows.every((r) => typeof r.when === "string" && r.when.length > 0)).toBe(true);
  });

  it("formats today's chats as HH:MM and yesterday's chats as Yesterday", async () => {
    const store = await demoStore();
    const nowMs = new Date(2026, 11, 28, 15, 0, 0).getTime();
    const todayAt = new Date(2026, 11, 28, 14, 2, 0).getTime() / 1000;
    const yesterdayAt = new Date(2026, 11, 27, 10, 15, 0).getTime() / 1000;
    const base = store.getSnapshot();
    const s = {
      ...base,
      threads: {
        ...base.threads,
        buddy: [
          { thread: "t-today", title: "Today order", cwd: "", started_at: todayAt, last: todayAt, running: false, needs: false, message_count: 1, kind: "chat" as const },
          { thread: "t-yest", title: "Yesterday order", cwd: "", started_at: yesterdayAt, last: yesterdayAt, running: false, needs: false, message_count: 1, kind: "chat" as const },
        ],
      },
    };
    const rows = chatRows(s, [], {}, nowMs);
    expect(rows.find((r) => r.label === "Today order")?.when).toBe("14:02");
    expect(rows.find((r) => r.label === "Yesterday order")?.when).toBe("Yesterday");
  });

  it("leave an archived chat out of Recent, which Search opens on before anything is typed", async () => {
    const { s, key } = await withThreads();
    const marks: RowMarks = { [key("Weekend sale post")]: { archived: 5 } };
    const recent = buildGroups(ctx, "", chatRows(s, [], marks, Date.now())).find((g) => g.key === "recent");
    expect(recent && labels(recent.rows)).toEqual(["Discount for a bulk order"]);
    // with no mark of it the same chat is among the newest, so the mark is what keeps it out
    const unmarked = buildGroups(ctx, "", chatRows(s, [], {}, Date.now())).find((g) => g.key === "recent");
    expect(unmarked && labels(unmarked.rows)).toEqual(["Discount for a bulk order", "Weekend sale post"]);
  });

  // Item 383c4c: Recent is the word of the side menu's list too, which holds the chats alone.
  it("are what Search opens on, without the team's work, which a typed word finds beside them", async () => {
    const { s } = await withThreads();
    const now = Date.now();
    const at = now / 1000 + 60;
    // newer than every chat, and more than Recent has room for, so one listed there would take a chat's place
    const jobs: JobRow[] = Array.from({ length: RECENT_LIMIT + 1 }, (_, i) => ({ id: `j${i}`, title: `Weekend replies ${i}`, bot: "nam", stage: "checked", at }));
    // the connected runtime gives each job as a thread of Manut's as well, and Search has those until it has read the jobs
    const kept = { thread: "worker-task-9", title: "Weekend prices", cwd: "", started_at: at, last: at, running: false, needs: false, message_count: 2, kind: "task" as const };
    const connected = { ...s, threads: { ...s.threads, buddy: [kept, ...s.threads.buddy] } };
    const rows = chatRows(connected, jobs, {}, now);
    const recent = buildGroups(ctx, "", rows).find((g) => g.key === "recent");
    expect(recent && labels(recent.rows)).toEqual(["Discount for a bulk order", "Weekend sale post"]);
    const typed = (q: string) => labels(flat(buildGroups(ctx, q, rows)).filter((r) => r.id.startsWith("chat:")));
    expect(typed("weekend replies 3")).toEqual(["Weekend replies 3"]);
    expect(typed("weekend prices")).toEqual(["Weekend prices"]);
    expect(typed("weekend sale")).toEqual(["Weekend sale post"]);
  });

  it("open Search on no Recent at all while there is no chat, whatever the team did", async () => {
    const store = await demoStore();
    const job: JobRow = { id: "j1", title: "Weekend replies", bot: "nam", stage: "checked", at: Date.now() / 1000 };
    const rows = chatRows(store.getSnapshot(), [job], {}, Date.now());
    expect(labels(rows)).toContain("Weekend replies");
    expect(buildGroups(ctx, "", rows).map((g) => g.key)).not.toContain("recent");
  });

  it("leave an archived chat out of what a typed word finds, and keep finding the others", async () => {
    const { s, key } = await withThreads();
    const marks: RowMarks = { [key("Weekend sale post")]: { archived: 5 } };
    const found = (q: string) => flat(buildGroups(ctx, q, chatRows(s, [], marks, Date.now()))).filter((r) => r.id.startsWith("chat:"));
    expect(found("weekend sale")).toEqual([]);
    expect(labels(found("bulk order"))).toEqual(["Discount for a bulk order"]);
  });

  it("keep a pinned, snoozed or settled chat, which is still in the list: only archiving puts a chat away", async () => {
    const { s, key } = await withThreads();
    const marks: RowMarks = { [key("Weekend sale post")]: { snoozed: Date.now() + 3_600_000 }, [key("Discount for a bulk order")]: { pinned: 1 } };
    expect(labels(chatRows(s, [], marks, Date.now()))).toEqual(["Discount for a bulk order", "Weekend sale post"]);
  });
});
