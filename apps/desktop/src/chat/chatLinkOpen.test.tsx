// A chat link followed in the desktop (chatLinkOpen.ts, item 331b): it opens the chat when this Mac is signed in to that
// workspace as its owner, switching to it first, and otherwise says plainly that the chat isn't in this app, with the browser as
// the way. It starts, sends and approves nothing. And Copy link in a chat's menu, only on a chat that has a link.
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../i18n";
import type { ShopRow } from "../lib/protocol";
import type { ThreadRow } from "../threads/types";
import { rowExtra, type RecentItem } from "../sidebar/ChatList";
import { RowMenu } from "../sidebar/RowMenu";
import { withoutTags } from "../withoutTags";
import { CopyChatLink } from "./ChatLinkEntry";
import { copyChatLink, drainChatLinks, followChatLink, type ChatLinkDeps } from "./chatLinkOpen";

const CHAT = "cht-mq3k9x2ab-7fd-1a2b3c4d";
const OWNED: ShopRow = { id: "pilot:northlight", name: "Northlight Studio", owner: "Fon", role: "owner" };
const OTHER: ShopRow = { id: "pilot:sabai-tea", name: "Sabai Tea", owner: "Fon", role: "owner" };
const HELPED: ShopRow = { id: "pilot:khao-soi", name: "Khao Soi Nimman", owner: "Lek", role: "helper" };

const row = (workspace: string, chat = CHAT): ThreadRow => ({ thread: `chat-new-x-${chat.slice(-4)}`, title: "Songkran", cwd: "", started_at: 0,
  running: false, needs: false, message_count: 2, kind: "chat", link: { workspace, chat } });

/** An app with `list` and `current`, whose threads for each workspace are `threads`; it records every call. */
function app(list: ShopRow[], current: string | null, threads: Record<string, ThreadRow[]> = {}, opts: { switchRefused?: boolean; threadGone?: boolean; origin?: string | null } = {}) {
  const calls: string[] = [];
  const said: { text: string; action?: string; run?: () => void }[] = [];
  const opened: string[] = [];
  let shown = current;
  const deps: ChatLinkDeps = {
    shops: () => ({ list, current: shown }),
    threads: (bot) => (bot === "buddy" && shown ? (threads[shown] ?? []) : []),
    switchShop: async (shop) => {
      calls.push(`switch ${shop}`);
      if (!opts.switchRefused) shown = shop;
    },
    loadThreads: async (bot) => void calls.push(`load ${bot}`),
    openThread: async (bot, thread) => {
      calls.push(`open ${bot} ${thread}`);
      return !opts.threadGone;
    },
    origin: () => (opts.origin === undefined ? "https://dev.manut.xyz" : opts.origin),
    openUrl: async (url) => void opened.push(url),
    say: (text, extra) => {
      const action = typeof extra === "object" ? extra.action : undefined;
      said.push({ text, ...(action ? { action: action.label, run: action.run } : {}) });
      return 1;
    },
  };
  return { deps, calls, said, opened };
}

afterEach(() => setLang("en"));

describe("following a chat link", () => {
  it("opens the chat in the workspace shown, and does nothing else", async () => {
    const a = app([OWNED], OWNED.id, { [OWNED.id]: [row(OWNED.id)] });
    expect(await followChatLink({ workspace: OWNED.id, chat: CHAT }, a.deps)).toBe(true);
    expect(a.calls).toEqual(["load buddy", `open buddy ${row(OWNED.id).thread}`]);
    expect(a.said).toEqual([]);
  });

  it("switches to the workspace the link names first, when this Mac is signed in to it as its owner", async () => {
    const a = app([OWNED, OTHER], OWNED.id, { [OTHER.id]: [row(OTHER.id)] });
    expect(await followChatLink({ workspace: OTHER.id, chat: CHAT }, a.deps)).toBe(true);
    expect(a.calls).toEqual([`switch ${OTHER.id}`, "load buddy", `open buddy ${row(OTHER.id).thread}`]);
  });

  it("says the chat isn't in this app, with the browser as the way, for a workspace this Mac is not signed in to", async () => {
    const a = app([OWNED], OWNED.id);
    expect(await followChatLink({ workspace: "pilot:elsewhere", chat: CHAT }, a.deps)).toBe(false);
    expect(a.calls).toEqual([]);
    expect(a.said.map(({ text, action }) => [text, action])).toEqual([[t("clink.notHere"), t("clink.browser")]]);
    a.said[0]!.run!();
    expect(a.opened).toEqual([`https://dev.manut.xyz/app/chat/pilot:elsewhere/${CHAT}`]);
  });

  it("says the same for a workspace the person only helps at, whose chats with Manut only the owner reads", async () => {
    const a = app([OWNED, HELPED], OWNED.id, { [HELPED.id]: [row(HELPED.id)] });
    expect(await followChatLink({ workspace: HELPED.id, chat: CHAT }, a.deps)).toBe(false);
    expect(a.calls).toEqual([]);
    expect(a.said[0]?.text).toBe(t("clink.notHere"));
  });

  it("offers the browser when the chat was deleted between the list and the open", async () => {
    const gone = app([OWNED], OWNED.id, { [OWNED.id]: [row(OWNED.id)] }, { threadGone: true });
    expect(await followChatLink({ workspace: OWNED.id, chat: CHAT }, gone.deps)).toBe(false);
    expect(gone.said[0]?.text).toBe(t("clink.notHere"));
  });

  it("says the same for a chat the workspace does not hold, and for a switch that was refused", async () => {
    const missing = app([OWNED], OWNED.id, { [OWNED.id]: [row(OWNED.id, "cht-000000000-000-00000000")] });
    expect(await followChatLink({ workspace: OWNED.id, chat: CHAT }, missing.deps)).toBe(false);
    expect(missing.calls).toEqual(["load buddy"]);
    expect(missing.said[0]?.text).toBe(t("clink.notHere"));

    const refused = app([OWNED, OTHER], OWNED.id, { [OTHER.id]: [row(OTHER.id)] }, { switchRefused: true });
    expect(await followChatLink({ workspace: OTHER.id, chat: CHAT }, refused.deps)).toBe(false);
    expect(refused.calls).toEqual([`switch ${OTHER.id}`]);
    expect(refused.said[0]?.text).toBe(t("clink.notHere"));
  });

  it("opens nothing when the person switched workspace while the chat list loaded", async () => {
    const a = app([OWNED, OTHER], OWNED.id, { [OWNED.id]: [row(OWNED.id)] });
    // The list for the linked workspace arrives after the person chose the other one.
    const shops = a.deps.shops;
    let switched = false;
    a.deps.shops = () => ({ ...shops(), current: switched ? OTHER.id : shops().current });
    a.deps.loadThreads = async (bot) => {
      a.calls.push(`load ${bot}`);
      switched = true;
    };
    expect(await followChatLink({ workspace: OWNED.id, chat: CHAT }, a.deps)).toBe(false);
    expect(a.calls).toEqual(["load buddy"]);
    expect(a.said[0]?.text).toBe(t("clink.notHere"));
  });

  it("takes waiting links from one queue, so a link is followed once and never again after a reload", async () => {
    const ref = { workspace: OWNED.id, chat: CHAT };
    let queue: unknown[] = [ref];
    const take = async () => queue.splice(0);
    const followed: unknown[] = [];
    const follow = async (r: unknown) => {
      followed.push(r);
      return true;
    };
    await drainChatLinks(take, Promise.resolve(), follow as never);
    await drainChatLinks(take, Promise.resolve(), follow as never);
    expect(followed).toEqual([ref]);
    queue = [{ workspace: "x", chat: "bad" }];
    await drainChatLinks(take, Promise.resolve(), follow as never);
    expect(followed).toEqual([ref]);
  });

  it("says to open the link in a browser when the app knows no web app to send it to, and follows no malformed link", async () => {
    const a = app([], null, {}, { origin: null });
    expect(await followChatLink({ workspace: "pilot:elsewhere", chat: CHAT }, a.deps)).toBe(false);
    expect(a.said).toEqual([{ text: t("clink.notHereNoBrowser") }]);
    const b = app([OWNED], OWNED.id);
    expect(await followChatLink({ workspace: OWNED.id, chat: "chat-new-abc-1" }, b.deps)).toBe(false);
    expect([b.calls, b.said]).toEqual([[], []]);
  });

  it("has the not-in-this-app words in every language", () => {
    for (const lang of ["ja", "ko", "zh"] as const) {
      setLang(lang);
      expect(t("clink.notHere")).not.toBe("This chat isn't in this app. It may be in a workspace this Mac isn't signed in to.");
      expect(t("clink.notHere")).toContain("Mac");
    }
  });
});

describe("Copy link", () => {
  const LINK = `https://dev.manut.xyz/open/chat/pilot:northlight/${CHAT}`;
  const item = (over: Partial<RecentItem> = {}): RecentItem => ({ key: "k", title: "Songkran", open: () => {}, rowKey: "thread:buddy:k", ...over });
  const menu = (it: RecentItem) => {
    const extra = rowExtra(it, false);
    return withoutTags(renderToString(<RowMenu rowKey="thread:buddy:k" kind="chat" mark={undefined} name="Songkran" at={{ x: 0, y: 0 }} onDismiss={() => {}} extra={extra} />));
  };

  it("is in the menu of a chat that has a link, before Delete…, and in no other", () => {
    const linked = menu(item({ copyLink: LINK, remove: { bot: "buddy", thread: "k", title: "Songkran" } }));
    expect(linked).toContain("Copy link");
    expect(linked.indexOf("Copy link")).toBeLessThan(linked.indexOf("Delete…"));
    expect(menu(item({ remove: { bot: "buddy", thread: "k", title: "Songkran" } }))).not.toContain("Copy link");
    expect(menu(item())).not.toContain("Copy link");
    expect(rowExtra(item(), false)).toBeUndefined();
  });

  it("closes the menu and copies the link", () => {
    const done = vi.fn();
    const copy = vi.fn(async () => true);
    const el = CopyChatLink({ url: LINK, done, copy });
    (el.props as { onClick: () => void }).onClick();
    expect(done).toHaveBeenCalledOnce();
    expect(copy).toHaveBeenCalledWith(LINK);
  });

  it("says the link was copied, or that it could not be", async () => {
    const said: string[] = [];
    const say = (text: string) => (said.push(text), 1);
    expect(await copyChatLink(LINK, async () => undefined, say)).toBe(true);
    expect(await copyChatLink(LINK, async () => Promise.reject(new Error("denied")), say)).toBe(false);
    expect(said).toEqual([t("clink.copied"), t("clink.copyFailed")]);
  });
});
