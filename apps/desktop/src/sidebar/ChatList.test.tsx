// The sidebar's chats (ChatList.tsx, item 323), drawn with react-dom/server at a fixed time: grouped by day, fifty at a time,
// the pinned, working and settled groups in their places, the loading and empty states, and the key that deletes.
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import { ChatList, chatGroups, isDeleteKey, type RecentItem } from "./ChatList";
import { CHAT_PAGE } from "./menu";
import { withoutTags } from "../withoutTags";

const noop = () => {};
/** The words drawn, without each row's "⋯" (its menu button's glyph). */
const words = (html: string) => withoutTags(html).replace(/⋯/g, " ").replace(/\s+/g, " ").trim();
// Friday 4 December 2026, 15:00 here
const NOW = new Date(2026, 11, 4, 15, 0).getTime();
/** Seconds since epoch, `back` days before NOW's day, at 10:00. */
const at = (back: number) => new Date(2026, 11, 4 - back, 10, 0).getTime() / 1000;
const chat = (key: string, ts: number, over: Partial<RecentItem> = {}): RecentItem => ({ key, title: key, open: noop, ts, rowKey: `thread:buddy:${key}`, ...over });

afterEach(() => setLang("en"));

describe("the key that deletes a focused chat", () => {
  const key = (k: string, mods: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {}) => ({ key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });

  it("is ⌘⌫ on a Mac", () => {
    expect(isDeleteKey(key("Backspace", { metaKey: true }), true)).toBe(true);
    expect(isDeleteKey(key("Backspace"), true)).toBe(false);
    expect(isDeleteKey(key("Backspace", { ctrlKey: true }), true)).toBe(false);
    expect(isDeleteKey(key("Delete"), true)).toBe(false);
  });

  it("is Ctrl+Backspace or Delete elsewhere", () => {
    expect(isDeleteKey(key("Backspace", { ctrlKey: true }), false)).toBe(true);
    expect(isDeleteKey(key("Delete"), false)).toBe(true);
    expect(isDeleteKey(key("Backspace"), false)).toBe(false);
    expect(isDeleteKey(key("Backspace", { metaKey: true }), false)).toBe(false);
  });

  it("is never a key with Shift or Option held", () => {
    expect(isDeleteKey(key("Backspace", { metaKey: true, shiftKey: true }), true)).toBe(false);
    expect(isDeleteKey(key("Delete", { altKey: true }), false)).toBe(false);
  });
});

describe("the chats' groups", () => {
  it("puts the pinned on top, the working under them, then the days, and the settled last", () => {
    const recent = [chat("p", at(0), { place: "pinned" }), chat("a", at(0)), chat("b", at(1)), chat("c", at(3)), chat("d", at(30)), chat("s", at(2), { place: "settled" })];
    const g = chatGroups(recent, [chat("w", at(0))], NOW, CHAT_PAGE);
    expect(g.pinned.map((r) => r.key)).toEqual(["p"]);
    expect(g.working.map((r) => r.key)).toEqual(["w"]);
    expect(g.days.map((d) => [d.day, d.rows.map((r) => r.key)])).toEqual([
      ["today", ["a"]],
      ["yesterday", ["b"]],
      ["week", ["c"]],
      ["earlier", ["d"]],
    ]);
    expect(g.settled.map((r) => r.key)).toEqual(["s"]);
    expect(g.more).toBe(0);
    // the keyboard's selection moves through them in the order they are drawn
    expect(g.order.map((r) => r.key)).toEqual(["p", "w", "a", "b", "c", "d", "s"]);
  });

  it("draws a page at a time, and the settled group only once every day is drawn", () => {
    const recent = [...Array.from({ length: 5 }, (_, i) => chat(`c${i}`, at(i))), chat("s", at(2), { place: "settled" })];
    const g = chatGroups(recent, [], NOW, 3);
    expect(g.days.flatMap((d) => d.rows.map((r) => r.key))).toEqual(["c0", "c1", "c2"]);
    // the settled chat is paged with the days (CodeRabbit on #473): the next page is c3, c4 and then it
    expect(g.more).toBe(3);
    expect(g.settled).toEqual([]);
    expect(g.order.map((r) => r.key)).toEqual(["c0", "c1", "c2"]);
  });

  it("names the chat the next page begins with, which takes the focus from Show more, and none once all are drawn", () => {
    const recent = [chat("p", at(0), { place: "pinned" }), ...Array.from({ length: 5 }, (_, i) => chat(`c${i}`, at(i))), chat("s", at(2), { place: "settled" })];
    // the pinned are not paged; the settled are, after the days: the next page begins with the first chat not drawn yet
    expect(chatGroups(recent, [], NOW, 3).next).toBe("c3");
    expect(chatGroups(recent, [], NOW, 4).next).toBe("c4");
    // every day is drawn and the settled chat has no room left on the page: it begins the next
    expect(chatGroups(recent, [], NOW, 5).next).toBe("s");
    expect(chatGroups(recent, [], NOW, 6).next).toBeNull();
    expect(chatGroups(recent, [], NOW, CHAT_PAGE).next).toBeNull();
  });

  describe("a long settled group", () => {
    // A chat settles by itself after 3 quiet days, so the settled group is the long tail of a shop that has been used a while: it
    // is paged on the days' budget, never mounted whole (CodeRabbit on #473).
    const quiet = (n: number) => Array.from({ length: n }, (_, i) => chat(`s${i}`, at(10 + i), { place: "settled" }));
    const keys = (rows: readonly RecentItem[]) => rows.map((r) => r.key);

    it("is drawn a page at a time when no other chat is there to take the page", () => {
      const settled = quiet(CHAT_PAGE * 2 + 20);
      const g = chatGroups(settled, [], NOW, CHAT_PAGE);
      expect(g.days).toEqual([]);
      expect(keys(g.settled)).toEqual(keys(settled.slice(0, CHAT_PAGE)));
      expect(g.more).toBe(CHAT_PAGE + 20);
      expect(g.next).toBe(`s${CHAT_PAGE}`);
      // the keyboard's selection moves through what is drawn, no more
      expect(keys(g.order)).toEqual(keys(g.settled));
    });

    it("takes what the days leave of the page, and the next pages after them", () => {
      const days = Array.from({ length: 30 }, (_, i) => chat(`c${i}`, at(0) - i));
      const recent = [...days, ...quiet(80)];
      const first = chatGroups(recent, [], NOW, CHAT_PAGE);
      expect(first.days.flatMap((d) => d.rows).length).toBe(30);
      expect(first.settled.length).toBe(CHAT_PAGE - 30);
      expect(first.more).toBe(60);
      expect(first.next).toBe("s20");
      const second = chatGroups(recent, [], NOW, CHAT_PAGE * 2);
      expect(second.settled.length).toBe(70);
      expect(second.more).toBe(10);
      expect(chatGroups(recent, [], NOW, CHAT_PAGE * 3)).toMatchObject({ more: 0, next: null });
      expect(chatGroups(recent, [], NOW, CHAT_PAGE * 3).settled.length).toBe(80);
    });

    it("never starts before every day is drawn, and leaves the pinned and working rows out of the page", () => {
      const days = Array.from({ length: CHAT_PAGE + 5 }, (_, i) => chat(`c${i}`, at(0) - i));
      const recent = [chat("p", at(0), { place: "pinned" }), ...days, ...quiet(3)];
      const g = chatGroups(recent, [chat("w", at(0))], NOW, CHAT_PAGE);
      expect(g.settled).toEqual([]);
      expect(g.more).toBe(5 + 3);
      expect(g.pinned.length).toBe(1);
      expect(g.working.length).toBe(1);
    });
  });

  it("counts a chat with no time as now", () => {
    expect(chatGroups([{ key: "x", title: "x", open: noop }], [], NOW, CHAT_PAGE).days.map((d) => d.day)).toEqual(["today"]);
  });
});

describe("the chats as drawn", () => {
  it("heads each day's chats with its day, in order, leaving out a day with none", () => {
    setLang("en");
    const html = renderToString(<ChatList recent={[chat("Cake order", at(0)), chat("Christmas post", at(5)), chat("Receipts", at(40))]} working={[]} now={NOW} />);
    expect(words(html)).toBe("Today Cake order This week Christmas post Earlier Receipts");
    expect(html).toMatch(/<div class="sb-h" id="menu-day-today-h">Today<\/div><ul class="sb-recent" aria-labelledby="menu-day-today-h" data-testid="menu-day-today"/);
    expect(html).not.toContain("menu-day-yesterday");
  });

  it("cuts a long title with an ellipsis, whole in its tooltip", () => {
    setLang("en");
    const title = "Reply to the customer who asked about a wholesale price for two hundred boxes";
    const html = renderToString(<ChatList recent={[chat(title, at(0))]} working={[]} now={NOW} />);
    expect(html).toContain(`title="${title}"`);
    expect(html).toContain(`<span class="rec-t">${title}</span>`);
  });

  it("marks the row of the chat that is open, in whichever group it stands, and no other (item 383c4b)", () => {
    setLang("en");
    const marked = (html: string) => [...html.matchAll(/<button type="button" class="rec"([^>]*)>/g)].flatMap((m) => (m[1].includes('aria-current="page"') ? [/title="([^"]*)"/.exec(m[1])?.[1]] : []));
    const rows = (open: string) => [chat("p", at(0), { place: "pinned" }), chat("a", at(0)), chat("b", at(1)), chat("s", at(2), { place: "settled" })].map((r) => ({ ...r, current: r.key === open }));
    for (const open of ["p", "a", "b", "s"]) expect(marked(renderToString(<ChatList recent={rows(open)} working={[]} now={NOW} />)), open).toEqual([open]);
    expect(renderToString(<ChatList recent={rows("w").slice(0, 2)} working={[chat("w", at(0), { current: true })]} now={NOW} />)).toMatch(/title="w"[^>]*aria-current="page"|aria-current="page"[^>]*title="w"/);
    // with none open, nothing says so
    expect(renderToString(<ChatList recent={rows("")} working={[]} now={NOW} />)).not.toContain("aria-current");
  });

  it("offers the next chats at the end of a long list, and draws the settled ones after the last", () => {
    setLang("en");
    const many = Array.from({ length: CHAT_PAGE + 3 }, (_, i) => chat(`c${i}`, at(0) - i));
    const html = renderToString(<ChatList recent={[...many, chat("s", at(1), { place: "settled" })]} working={[]} now={NOW} />);
    expect(html.split('data-testid="menu-recent"').length - 1).toBe(CHAT_PAGE);
    // the three chats not drawn and the settled one, which counts in the page and begins the group after the days
    expect(html).toMatch(/<ul class="sb-recent" aria-label="More chats"><li class="sb-more-li"><button type="button" class="sb-more-chats" data-testid="menu-more-chats">Show 4 more<\/button>/);
    expect(html).not.toContain("menu-settled");
  });

  it("draws fifty of a long settled group and offers the rest after it, where the rest will be drawn", () => {
    setLang("en");
    const quiet = Array.from({ length: CHAT_PAGE + 20 }, (_, i) => chat(`s${i}`, at(10 + i), { place: "settled" }));
    const html = renderToString(<ChatList recent={quiet} working={[]} now={NOW} />);
    // the first fifty rows, not all seventy: the group is paged as the days are
    expect(html.split('data-testid="menu-recent"').length - 1).toBe(CHAT_PAGE);
    expect(html).toContain('data-testid="menu-settled"');
    expect(html).toContain('title="s49"');
    expect(html).not.toContain('title="s50"');
    expect(html).toMatch(/data-testid="menu-more-chats">Show 20 more<\/button>/);
    // Show more sits below the settled rows it adds to, never between the days and the group
    expect(html.indexOf('data-testid="menu-settled"')).toBeLessThan(html.indexOf('data-testid="menu-more-chats"'));
  });

  it("draws a short settled group whole, with no button", () => {
    setLang("en");
    const html = renderToString(<ChatList recent={[chat("a", at(0)), chat("s", at(5), { place: "settled" })]} working={[]} now={NOW} />);
    expect(words(html)).toBe("Today a Done for now s");
    expect(html).not.toContain("menu-more-chats");
  });

  it("shows quiet bars while the chats are read, and a line when there are none", () => {
    setLang("en");
    const loading = renderToString(<ChatList recent={[]} working={[]} loading now={NOW} />);
    expect(loading).toMatch(/<div class="sb-skel-list" aria-busy="true" aria-label="Loading your chats" data-testid="menu-chats-loading">(<span class="sb-skel mo-loading"><\/span>){3}<\/div>/);
    expect(renderToString(<ChatList recent={[]} working={[]} now={NOW} />)).toBe('<p class="sb-none" data-testid="menu-chats-empty">No chats yet. New chat starts one.</p>');
    // A person who only helps at the workspace sees helper-appropriate copy instead of owner-only New chat wording (382f).
    expect(renderToString(<ChatList recent={[]} working={[]} helping now={NOW} />)).toBe(
      '<p class="sb-none" data-testid="menu-chats-empty">No chats here. Only the workspace owner can start chats with Manut.</p>',
    );
    setLang("th");
    expect(renderToString(<ChatList recent={[]} working={[]} helping now={NOW} />)).toBe(
      '<p class="sb-none" data-testid="menu-chats-empty">ยังไม่มีแชตที่นี่ เฉพาะเจ้าของพื้นที่ทำงานที่เริ่มแชตกับ Manut ได้</p>',
    );
    setLang("en");
    // chats already read are drawn while the rest are read
    expect(renderToString(<ChatList recent={[chat("Cake order", at(0))]} working={[]} loading now={NOW} />)).toContain("Cake order");
  });

  it("has its words in every language", () => {
    setLang("ko");
    expect(words(renderToString(<ChatList recent={[chat("a", at(0)), chat("b", at(1)), chat("c", at(4)), chat("d", at(9))]} working={[]} now={NOW} />))).toBe("오늘 a 어제 b 이번 주 c 이전 d");
  });
});
