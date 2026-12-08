// History finds a chat by any message kept in it, shows the matching line, and opens the chat at that message (item 302).
import { afterEach, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang } from "../i18n";
import { MockHost, MockRuntime } from "../runtime/mock";
import { createStore } from "../state/store";
import { clearJump, takeJump } from "../chat/parts/jump";
import { HistoryView, historyDays, type HistoryRowView } from "./HistoryPage";
import { MessageIndex } from "./messageIndex";
import { jobKey, pastKey } from "./historySearch";

async function storeWithChats() {
  const store = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
  await store.actions.init();
  const at = Date.now() / 1000;
  const thread = (id: string, title: string) => ({ thread: id, title, cwd: "", started_at: at, running: false, needs: false, message_count: 2, kind: "chat" as const });
  store.dispatch({ type: "threads", bot: "buddy", threads: [thread("c1", "Price questions"), thread("c2", "Parcels")] });
  return store;
}
const rows = (days: ReturnType<typeof historyDays>) => days.flatMap((d) => d.rows);

afterEach(() => {
  clearJump();
  setLang("en");
});

describe("a chat found by a message in it", () => {
  it("is listed with the matching line, though neither its title nor its latest message holds the words", async () => {
    const store = await storeWithChats();
    const index = new MessageIndex();
    index.set("buddy:c1", "s", [{ id: "m1", text: "Do you ship abroad?" }, { id: "m2", text: "Our returns take fourteen days.\nRefunds go back to the card." }]);
    const hits = index.search("refunds", ["buddy:c1", "buddy:c2"]);
    const found = rows(historyDays(store.getSnapshot(), "refunds", Date.now(), [], "all", {}, [], undefined, hits)).filter((r) => r.bot === "buddy");
    expect(found.map((r) => r.title)).toEqual(["Price questions"]);
    expect(found[0].line).toBe("Refunds go back to the card.");
  });

  it("finds a job through a message in its thread, in the one row the job already has", async () => {
    const store = await storeWithChats();
    const index = new MessageIndex();
    index.set("buddy:c1", "s", [{ id: "m1", text: "Item ZX-42 is out of stock." }]);
    const hits = index.search("zx-42", ["buddy:c1", "buddy:c2"]);
    const job = { id: "c1", title: "Inventory", bot: "buddy", stage: "sent" as const, at: Date.now() / 1000 };
    const found = rows(historyDays(store.getSnapshot(), "zx-42", Date.now(), [job], "all", {}, [], undefined, hits)).filter((r) => r.bot === "buddy");
    expect(found.map((r) => [r.key, r.title])).toEqual([["job:c1", "Inventory"]]);
    expect(found[0].line).toBe("Item ZX-42 is out of stock.");
  });

  it("finds a job run by another member through the message in its thread, which Buddy lists", async () => {
    const store = await storeWithChats();
    const index = new MessageIndex();
    index.set("buddy:c1", "s", [{ id: "m1", text: "Item ZX-42 is out of stock." }]);
    const hits = index.search("zx-42", ["buddy:c1", "buddy:c2"]);
    // the job's own bot is the member that ran it, while its backing thread stays under Buddy
    const job = { id: "c1", title: "Inventory", bot: "kit", stage: "sent" as const, at: Date.now() / 1000 };
    const found = rows(historyDays(store.getSnapshot(), "zx-42", Date.now(), [job], "all", {}, [], undefined, hits)).filter((r) => r.key === "job:c1");
    expect(found.map((r) => r.title)).toEqual(["Inventory"]);
    expect(found[0].line).toBe("Item ZX-42 is out of stock.");
  });

  it("finds a past Claude Code conversation by a message in it, and shows the line", async () => {
    const store = await storeWithChats();
    const chat = { agent: "claude" as const, id: "c1", cwd: "/w/app", title: "Untitled work", named: false, at: Date.now() / 1000 };
    const other = { ...chat, id: "c2", title: "Another" };
    const index = new MessageIndex();
    index.set(pastKey(chat), "s", [{ id: "p-0", text: "Why does the login test flake?" }, { id: "p-1", text: "A race in the cookie jar." }]);
    const hits = index.search("cookie jar", [pastKey(chat), pastKey(other)]);
    const found = rows(historyDays(store.getSnapshot(), "cookie jar", Date.now(), [], "all", {}, [chat, other], () => {}, hits)).filter((r) => r.kind === "past");
    expect(found.map((r) => [r.title, r.line])).toEqual([["Untitled work", "A race in the cookie jar."]]);
  });

  it("finds a job by what its own page says, with no thread behind it", async () => {
    const store = await storeWithChats();
    const j = { id: "j9", title: "Weekly summary", bot: "buddy", stage: "sent" as const, at: Date.now() / 1000 };
    const index = new MessageIndex();
    index.set(jobKey(j.id), "s", [{ id: "draft", text: "Dear Somchai, your parcel is late." }]);
    const hits = index.search("somchai", [jobKey(j.id)]);
    const found = rows(historyDays(store.getSnapshot(), "somchai", Date.now(), [j], "all", {}, [], undefined, hits)).filter((r) => r.kind === "job");
    expect(found.map((r) => [r.title, r.line])).toEqual([["Weekly summary", "Dear Somchai, your parcel is late."]]);
  });

  it("opens the chat at that message: the thread is shown and its timeline is asked for the message", async () => {
    const store = await storeWithChats();
    const index = new MessageIndex();
    index.set("buddy:c1", "s", [{ id: "m2", text: "Refunds go back to the card." }]);
    const hits = index.search("refunds", ["buddy:c1"]);
    const [row] = rows(historyDays(store.getSnapshot(), "refunds", Date.now(), [], "all", {}, [], undefined, hits)).filter((r) => r.bot === "buddy");
    row.open();
    expect(takeJump("fold:buddy:c1", () => true)).toBe("m2");
    expect(store.getSnapshot().ui.thread).toBe("c1");
  });

  it("is unchanged for a chat found by its title: no line, and it opens with no jump", async () => {
    const store = await storeWithChats();
    const [row] = rows(historyDays(store.getSnapshot(), "parcels", Date.now())).filter((r) => r.bot === "buddy");
    expect(row.title).toBe("Parcels");
    expect(row.line).toBeUndefined();
    row.open();
    expect(takeJump("fold:buddy:c2", () => true)).toBeNull();
  });

  it("lists every chat, with no line, when nothing is searched", async () => {
    const store = await storeWithChats();
    const all = rows(historyDays(store.getSnapshot(), "", Date.now())).filter((r) => r.bot === "buddy");
    expect(all.map((r) => r.title).sort()).toEqual(["Parcels", "Price questions"]);
    expect(all.every((r) => r.line === undefined)).toBe(true);
  });
});

describe("the page", () => {
  const row = (over: Partial<HistoryRowView> = {}): HistoryRowView => ({ key: "a", bot: "buddy", title: "Price questions", who: "Buddy", status: "idle", time: "09:12", open: () => {}, ...over });
  const view = (r: HistoryRowView, reading = false) => renderToString(<HistoryView days={[{ key: "d", label: "Today", date: null, rows: [r] }]} query="refunds" hasThreads onQuery={() => {}} reading={reading} />);

  it("draws the matching line under the title", () => {
    const html = view(row({ line: "Refunds go back to the card." }));
    expect(html).toContain('data-testid="history-line"');
    expect(html).toContain("Refunds go back to the card.");
    expect(html.indexOf("Price questions")).toBeLessThan(html.indexOf("Refunds go back"));
    expect(view(row())).not.toContain("history-line");
  });

  it("says older chats are still being read only while they are", () => {
    expect(view(row(), true)).toContain('data-testid="history-reading"');
    expect(view(row())).not.toContain("history-reading");
  });

  it("puts the reading and the partial-search notes in one polite status region", () => {
    const html = renderToString(<HistoryView days={[{ key: "d", label: "Today", date: null, rows: [row()] }]} query="refunds" hasThreads onQuery={() => {}} pastMore="partial" />);
    const region = html.slice(html.indexOf('data-testid="history-search-status"'));
    expect(html).toContain('role="status" aria-live="polite" data-testid="history-search-status"');
    expect(region.indexOf("history-past-more")).toBeGreaterThan(0);
    // the search notes share one region; the only other is the imported chats' own (item 311b), which holds none of them
    expect(html.match(/role="status"/g)?.length).toBe(2);
    expect(html.match(/data-testid="history-search-status"/g)?.length).toBe(1);
  });

  it("puts the no-match line in the same single polite region as the partial note", () => {
    const html = renderToString(<HistoryView days={[]} query="zzz" hasThreads onQuery={() => {}} pastMore="partial" />);
    const region = html.slice(html.indexOf('data-testid="history-search-status"'));
    expect(region.indexOf("history-none")).toBeGreaterThan(0);
    expect(region.indexOf("history-past-more")).toBeGreaterThan(region.indexOf("history-none"));
    // the search notes share one region; the only other is the imported chats' own (item 311b), which holds none of them
    expect(html.match(/role="status"/g)?.length).toBe(2);
    expect(html.match(/data-testid="history-search-status"/g)?.length).toBe(1);
  });

  it("names its search box for every message, in all four languages", () => {
    const ph = (lang: "en" | "ja" | "ko" | "zh") => {
      setLang(lang);
      return /placeholder="([^"]*)"/.exec(view(row()))?.[1];
    };
    expect(ph("en")).toBe("Search titles and every message");
    expect(ph("ja")).toBe("タイトルとすべてのメッセージを検索");
    expect(ph("ko")).toBe("제목과 모든 메시지 검색");
    expect(ph("zh")).toBe("搜索标题和所有消息");
  });
});
