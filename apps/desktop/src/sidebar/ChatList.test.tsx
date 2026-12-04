// The sidebar's chats (ChatList.tsx, item 323), drawn with react-dom/server at a fixed time: grouped by day, fifty at a time,
// the pinned, working and settled groups in their places, the loading and empty states, and the key that deletes.
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import { ChatList, chatGroups, isDeleteKey, type RecentItem } from "./ChatList";
import { CHAT_PAGE } from "./menu";

const noop = () => {};
/** The words drawn, without each row's "⋯" (its menu button's glyph). */
const words = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/⋯/g, " ").replace(/\s+/g, " ").trim();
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
    expect(g.more).toBe(2);
    expect(g.settled).toEqual([]);
    expect(g.order.map((r) => r.key)).toEqual(["c0", "c1", "c2"]);
  });

  it("names the chat the next page begins with, which takes the focus from Show more, and none once all are drawn", () => {
    const recent = [chat("p", at(0), { place: "pinned" }), ...Array.from({ length: 5 }, (_, i) => chat(`c${i}`, at(i))), chat("s", at(2), { place: "settled" })];
    // the pinned and the settled are not paged: the next page begins with the first chat of the days not drawn yet
    expect(chatGroups(recent, [], NOW, 3).next).toBe("c3");
    expect(chatGroups(recent, [], NOW, 4).next).toBe("c4");
    expect(chatGroups(recent, [], NOW, 5).next).toBeNull();
    expect(chatGroups(recent, [], NOW, CHAT_PAGE).next).toBeNull();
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

  it("offers the next chats at the end of a long list, and draws the settled ones after the last", () => {
    setLang("en");
    const many = Array.from({ length: CHAT_PAGE + 3 }, (_, i) => chat(`c${i}`, at(0) - i));
    const html = renderToString(<ChatList recent={[...many, chat("s", at(1), { place: "settled" })]} working={[]} now={NOW} />);
    expect(html.split('data-testid="menu-recent"').length - 1).toBe(CHAT_PAGE);
    expect(html).toMatch(/<ul class="sb-recent" aria-label="More chats"><li class="sb-more-li"><button type="button" class="sb-more-chats" data-testid="menu-more-chats">Show 3 more<\/button>/);
    expect(html).not.toContain("menu-settled");
  });

  it("shows quiet bars while the chats are read, and a line when there are none", () => {
    setLang("en");
    const loading = renderToString(<ChatList recent={[]} working={[]} loading now={NOW} />);
    expect(loading).toMatch(/<div class="sb-skel-list" aria-busy="true" aria-label="Loading your chats" data-testid="menu-chats-loading">(<span class="sb-skel mo-loading"><\/span>){3}<\/div>/);
    expect(renderToString(<ChatList recent={[]} working={[]} now={NOW} />)).toBe('<p class="sb-none" data-testid="menu-chats-empty">No chats yet. New chat starts one.</p>');
    // chats already read are drawn while the rest are read
    expect(renderToString(<ChatList recent={[chat("Cake order", at(0))]} working={[]} loading now={NOW} />)).toContain("Cake order");
  });

  it("has its words in every language", () => {
    setLang("ko");
    expect(words(renderToString(<ChatList recent={[chat("a", at(0)), chat("b", at(1)), chat("c", at(4)), chat("d", at(9))]} working={[]} now={NOW} />))).toBe("오늘 a 어제 b 이번 주 c 이전 d");
  });
});
