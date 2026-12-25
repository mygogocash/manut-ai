// What a member's tile on My team says (status word, detail line, the one sentence a screen reader hears), the order of a
// grid with many members, and how the arrow keys move among tiles. The words are the redesign's team flow, "See the team".
import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import type { MemberMenuItem, MemberStatus } from "./team";
import type { TeamLine } from "./teamLine";
import { MANY_MEMBERS, TILE_TONE, columnsOf, keepTileCount, lastTileCount, memberAsOfLine, memberMenu, mendsByRetry, nameKey, nextTile, offlineLine, orderTiles, removable, sameNames, saidChanges, statusChanges, teamLoad, tileDetail, tileName, tileSentence, tileWord } from "./teamTiles";

const NOW = new Date(2026, 11, 5, 12, 0, 0).getTime();
const at = (h: number, m: number, day = 5) => new Date(2026, 11, day, h, m).getTime() / 1000;

afterEach(() => setLang("en"));

describe("a tile's status", () => {
  it("is one word for each status, in the flow's words", () => {
    setLang("en");
    const words: Record<MemberStatus, string> = {
      working: "Working",
      needs: "Waiting for you",
      stuck: "Needs a look",
      paused: "Paused",
      offline: "Not connected",
      checking: "Checking…",
      idle: "Free",
      unread: "Couldn't check",
    };
    for (const [status, word] of Object.entries(words)) expect(tileWord(status as MemberStatus), status).toBe(word);
  });

  it("is never told by colour alone: every status has a word, and only work, waiting and failing have a colour", () => {
    const tones = Object.fromEntries(Object.entries(TILE_TONE).filter(([, tone]) => tone !== "idle"));
    expect(tones).toEqual({ working: "work", needs: "wait", stuck: "bad" });
    expect(Object.keys(TILE_TONE).sort()).toEqual(["checking", "idle", "needs", "offline", "paused", "stuck", "unread", "working"]);
  });
});

describe("a tile's detail line", () => {
  it("says what a working member is doing and for how long, and only the time when the turn says nothing", () => {
    setLang("en");
    expect(tileDetail({ kind: "doing", text: "Drafting the post", since: NOW - 38_000 }, NOW)).toEqual({ kind: "doing", words: "Drafting the post", meta: "38s" });
    expect(tileDetail({ kind: "doing", text: "", since: NOW - 38_000 }, NOW)).toEqual({ kind: "doing", words: "", meta: "38s" });
    expect(tileDetail({ kind: "doing", text: "", since: null }, NOW)).toBeNull();
  });

  it("says the ask that waits and how many more wait behind it", () => {
    setLang("en");
    expect(tileDetail({ kind: "asks", text: "Allow `refund order SP-2291`?", more: 2 }, NOW)).toEqual({ kind: "asks", words: "Allow `refund order SP-2291`?", meta: "+2 more" });
  });

  it("says why a member stopped, or that it stopped part way when it gave no reason", () => {
    setLang("en");
    expect(tileDetail({ kind: "stuck", reason: "Shopee did not answer." }, NOW)?.words).toBe("Shopee did not answer.");
    expect(tileDetail({ kind: "stuck", reason: "" }, NOW)?.words).toBe("The last job stopped part way.");
  });

  it("says since when a member is paused", () => {
    setLang("en");
    expect(tileDetail({ kind: "paused", since: at(10, 30) }, NOW)?.words).toBe("Paused 10:30. Starts nothing new.");
    expect(tileDetail({ kind: "paused", since: null }, NOW)?.words).toBe("Paused. Starts nothing new.");
  });

  it("says when an idle member's last job was, and nothing when it has none: Free already says it", () => {
    setLang("en");
    expect(tileDetail({ kind: "idle", last: at(9, 20) }, NOW)?.words).toBe("Nothing to do right now. Last job: 09:20.");
    expect(tileDetail({ kind: "idle", last: null }, NOW)).toBeNull();
  });

  it("is nothing for a member the runtime cannot reach, which has no line", () => {
    expect(tileDetail(null, NOW)).toBeNull();
    expect(tileDetail(undefined, NOW)).toBeNull();
  });
});

describe("a tile's sentence for a screen reader", () => {
  it("reads name, role, status and what is going on, as one sentence", () => {
    setLang("en");
    const doing: TeamLine = { kind: "doing", text: "Replying to Khun Fon", since: NOW - 5_000 };
    expect(tileSentence({ name: "Mali", role: "Customer replies", status: "working", detail: tileDetail(doing, NOW) })).toBe("Mali, Customer replies, Working, Replying to Khun Fon 5s");
  });

  it("leaves out a role the runtime did not give, and a detail there is none of", () => {
    setLang("en");
    expect(tileSentence({ name: "Kit", role: "", status: "idle", detail: null })).toBe("Kit, Free");
  });

  it("says the word it is given in place of its status's own: a member just added reads Just joined", () => {
    setLang("en");
    expect(tileSentence({ name: "Nok", role: "Customer replies", status: "idle", detail: null, word: "Just joined" })).toBe("Nok, Customer replies, Just joined");
  });

  it("reads an ask's command as words, not as the marks the page sets it in as code", () => {
    setLang("en");
    const detail = tileDetail({ kind: "asks", text: "Allow `refund order SP-2291`?", more: 0 }, NOW);
    expect(tileSentence({ name: "Arm", role: "Orders and payments", status: "needs", detail })).toBe("Arm, Orders and payments, Waiting for you, Allow refund order SP-2291?");
  });

  it("joins with the language's own mark", () => {
    setLang("ja");
    expect(tileSentence({ name: "Nam", role: "営業チャット", status: "idle", detail: null })).toBe("Nam、営業チャット、待機中");
    setLang("zh");
    expect(tileSentence({ name: "Nam", role: "销售聊天", status: "idle", detail: null })).toBe("Nam，销售聊天，空闲");
  });
});

describe("the order of the grid", () => {
  const m = (name: string, status: MemberStatus, extra: { pinned?: boolean; lead?: boolean } = {}) => ({ name, status, ...extra });

  it("keeps the order the team is listed in for up to eight members", () => {
    const rows = Array.from({ length: MANY_MEMBERS }, (_, i) => m(`m${i}`, i % 2 ? "working" : "idle"));
    expect(orderTiles(rows).map((r) => r.name)).toEqual(rows.map((r) => r.name));
  });

  it("puts the lead and the pinned first, then who waits, then who works, over eight, each group in its own order", () => {
    const rows = [
      m("idle1", "idle"),
      m("work1", "working"),
      m("manut", "idle", { lead: true }),
      m("needs1", "needs"),
      m("idle2", "idle"),
      m("work2", "working"),
      m("pin", "idle", { pinned: true }),
      m("needs2", "needs"),
      m("idle3", "idle"),
    ];
    expect(rows.length).toBeGreaterThan(MANY_MEMBERS);
    expect(orderTiles(rows).map((r) => r.name)).toEqual(["manut", "pin", "needs1", "needs2", "work1", "work2", "idle1", "idle2", "idle3"]);
  });

  it("does not change the list it is given", () => {
    const rows = Array.from({ length: 10 }, (_, i) => m(`m${i}`, i === 9 ? "needs" : "idle"));
    const before = rows.map((r) => r.name);
    orderTiles(rows);
    expect(rows.map((r) => r.name)).toEqual(before);
  });
});

describe("moving among tiles with the arrow keys", () => {
  // seven tiles, three to a row:  0 1 2 / 3 4 5 / 6
  it("moves along a row and stops at the ends of the grid", () => {
    expect(nextTile(0, "ArrowRight", 7, 3)).toBe(1);
    expect(nextTile(6, "ArrowRight", 7, 3)).toBe(6);
    expect(nextTile(2, "ArrowLeft", 7, 3)).toBe(1);
    expect(nextTile(0, "ArrowLeft", 7, 3)).toBe(0);
  });

  it("moves between rows, and lands on the last tile from the row above a short last row", () => {
    expect(nextTile(1, "ArrowDown", 7, 3)).toBe(4);
    expect(nextTile(4, "ArrowDown", 7, 3)).toBe(6);
    expect(nextTile(6, "ArrowDown", 7, 3)).toBe(6);
    expect(nextTile(4, "ArrowUp", 7, 3)).toBe(1);
    expect(nextTile(1, "ArrowUp", 7, 3)).toBe(1);
  });

  it("goes to the first and last tile with Home and End, and ignores every other key", () => {
    expect(nextTile(4, "Home", 7, 3)).toBe(0);
    expect(nextTile(4, "End", 7, 3)).toBe(6);
    expect(nextTile(4, "a", 7, 3)).toBeNull();
    expect(nextTile(0, "ArrowRight", 0, 3)).toBeNull();
  });

  it("reads the columns from how far each tile is from the top", () => {
    expect(columnsOf([10, 10, 10, 120, 120, 120, 230])).toBe(3);
    expect(columnsOf([10, 10])).toBe(2);
    expect(columnsOf([10])).toBe(1);
    expect(columnsOf([])).toBe(1);
    // a single column: every tile is lower than the one before it
    expect(columnsOf([10, 120, 230])).toBe(1);
  });
});

describe("the offline line", () => {
  it("says when the team was last read, or that it is the last known when it never was", () => {
    setLang("en");
    expect(offlineLine(new Date(2026, 11, 5, 14, 2).getTime())).toBe("Offline. Showing the team as of 14:02.");
    expect(offlineLine(null)).toBe("Offline. Showing the team as it was last known.");
    expect(memberAsOfLine(new Date(2026, 11, 5, 14, 2).getTime())).toBe("As of 14:02");
    expect(memberAsOfLine(null)).toBeNull();
    expect(tileSentence({ name: "Nam", role: "Customer replies", status: "idle", detail: null, extra: ["Needs LINE", "As of 14:02"] })).toBe("Nam, Customer replies, Free, Needs LINE, As of 14:02");
  });
});

describe("how reading the team stands", () => {
  it("is loading until the first read, then ready, and never loading once there is a team to show", () => {
    expect(teamLoad({ conn: "connecting", read: false, members: 0 })).toBe("loading");
    expect(teamLoad({ conn: "open", read: false, members: 0 })).toBe("loading");
    expect(teamLoad({ conn: "open", read: true, members: 0 })).toBe("ready");
    expect(teamLoad({ conn: "open", read: true, members: 3 })).toBe("ready");
    expect(teamLoad({ conn: "open", read: false, members: 3 })).toBe("ready");
  });

  it("is an error when the runtime could not be reached and nothing was ever read", () => {
    expect(teamLoad({ conn: "closed", read: false, members: 0 })).toBe("error");
  });

  it("is offline once the team was read and the connection is lost, so the last known tiles stay, connecting again included", () => {
    expect(teamLoad({ conn: "closed", read: true, members: 3 })).toBe("offline");
    expect(teamLoad({ conn: "connecting", read: true, members: 3 })).toBe("offline");
    expect(teamLoad({ conn: "closed", read: false, members: 2 })).toBe("offline");
  });

  it("is unread when the members are known and the connection is open but the team's own read was refused in a way that asking again may mend (CodeRabbit, 5 Dec 2026)", () => {
    expect(teamLoad({ conn: "open", read: true, members: 3, retry: true })).toBe("unread");
    expect(teamLoad({ conn: "open", read: false, members: 3, retry: true })).toBe("unread");
    // the other states keep their own words: no connection is offline whatever the read said, and nothing known yet is still loading
    expect(teamLoad({ conn: "closed", read: true, members: 3, retry: true })).toBe("offline");
    expect(teamLoad({ conn: "open", read: false, members: 0, retry: true })).toBe("loading");
    expect(teamLoad({ conn: "open", read: true, members: 3, retry: false })).toBe("ready");
  });
});

describe("a refused read of the team", () => {
  it("is worth asking again when the connection or the runtime failed for the moment", () => {
    for (const code of ["disconnected", "offline", "unavailable", "internal"]) expect(mendsByRetry(code), code).toBe(true);
  });

  it("is not when a runtime has no team ops or will not show its team to this person, since it would say the same again", () => {
    for (const code of ["unknown_op", "not_yet", "owner_only", "not_permitted", "no_shop"]) expect(mendsByRetry(code), code).toBe(false);
  });
});

describe("who a menu offers Remove… for", () => {
  const members = ["nam", "friren"];
  it("is a member the team's state lists, where the runtime lets the owner choose the team and the tile is not the lead's", () => {
    expect(removable({ templates: ["pim"], lead: false, name: "friren", members })).toBe(true);
    expect(removable({ templates: [], lead: false, name: "nam", members })).toBe(true);
  });

  it("is not a standalone profile that is on the page and not on the team, which team.removal would refuse before it opened an approval (CodeRabbit, 5 Dec 2026)", () => {
    expect(removable({ templates: ["pim"], lead: false, name: "omh-tui", members })).toBe(false);
  });

  it("is not the lead, and not where the runtime lists no templates", () => {
    expect(removable({ templates: ["pim"], lead: true, name: "friren", members })).toBe(false);
    expect(removable({ templates: undefined, lead: false, name: "friren", members })).toBe(false);
  });
});

describe("the skeleton's tile count", () => {
  const mem = (start?: string): Pick<Storage, "getItem" | "setItem"> & { got: () => string | null } => {
    let v: string | null = start ?? null;
    return { getItem: () => v, setItem: (_k, x) => void (v = x), got: () => v };
  };

  it("is three the first time, and the count kept after that", () => {
    expect(lastTileCount(mem())).toBe(3);
    const store = mem();
    keepTileCount(5, store);
    expect(lastTileCount(store)).toBe(5);
  });

  it("never draws more than a screenful of grey, and keeps nothing for an empty team", () => {
    const store = mem();
    keepTileCount(30, store);
    expect(lastTileCount(store)).toBe(MANY_MEMBERS);
    const empty = mem();
    keepTileCount(0, empty);
    expect(empty.got()).toBeNull();
  });

  it("falls back to three for what is not a count, and survives a storage that refuses", () => {
    expect(lastTileCount(mem("many"))).toBe(3);
    expect(lastTileCount(mem("-4"))).toBe(3);
    expect(lastTileCount(mem("2.5"))).toBe(3);
    const refusing = { getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); } };
    expect(lastTileCount(refusing)).toBe(3);
    expect(() => keepTileCount(4, refusing)).not.toThrow();
    expect(lastTileCount(null)).toBe(3);
    expect(() => keepTileCount(4, null)).not.toThrow();
  });
});

describe("a member's menu in the flow's order", () => {
  const item = (action: MemberMenuItem["action"]): MemberMenuItem => ({ action, run: () => {} });
  const actions = (items: MemberMenuItem[]) => items.map((i) => i.action);
  const on = { paused: false, run: () => {} };

  it("is Message, Edit look, Pause, then Pin and Restart, and Remove… last", () => {
    setLang("en");
    const menu = memberMenu({ own: [item("new"), item("pin"), item("restart")], look: () => {}, pause: on, remove: () => {}, offline: false });
    expect(actions(menu)).toEqual(["new", "look", "pause", "pin", "restart", "remove"]);
  });

  it("puts Edit look first for a member that offers no new thread, and leaves out what the runtime does not give", () => {
    setLang("en");
    expect(actions(memberMenu({ own: [item("pin"), item("start")], look: () => {}, pause: on, remove: null, offline: false }))).toEqual(["look", "pause", "pin", "start"]);
    // Manut: no look to change, no pause alone, nothing to remove
    expect(actions(memberMenu({ own: [item("new"), item("pin")], look: null, pause: null, remove: null, offline: false }))).toEqual(["new", "pin"]);
  });

  it("draws Pause with its reason where the runtime cannot pause one member, and it does nothing when chosen", () => {
    setLang("en");
    const pause = memberMenu({ own: [], look: null, pause: { paused: false, run: null }, remove: null, offline: false })[0];
    expect(pause).toMatchObject({ action: "pause", why: "Pausing one member is not offered here. Pause everyone stops the whole team." });
  });

  it("offers Pause for a member at work and Resume for one paused alone, each running what the page gave it", () => {
    setLang("en");
    let ran = 0;
    const entry = (paused: boolean) => memberMenu({ own: [], look: null, pause: { paused, run: () => { ran++; } }, remove: null, offline: false })[0];
    expect(entry(false)).toMatchObject({ action: "pause" });
    expect(entry(false).why).toBeUndefined();
    expect(entry(true)).toMatchObject({ action: "resume" });
    void entry(true).run();
    expect(ran).toBe(1);
  });

  it("waits for a connection to Pause or Resume one member, and says why", () => {
    setLang("en");
    expect(memberMenu({ own: [], look: null, pause: { paused: false, run: () => {} }, remove: null, offline: true })[0].why).toBe("You're offline");
    expect(memberMenu({ own: [], look: null, pause: { paused: true, run: () => {} }, remove: null, offline: true })[0]).toMatchObject({ action: "resume", why: "You're offline" });
  });

  it("waits for a connection to Remove…, and says why", () => {
    setLang("en");
    const remove = (offline: boolean) => memberMenu({ own: [], look: null, pause: null, remove: () => {}, offline }).find((i) => i.action === "remove")!;
    expect(remove(true).why).toBe("You're offline");
    expect(remove(false).why).toBeUndefined();
  });
});

describe("a tile's name", () => {
  it("is the name alone, and the name with the role after it for two members who share a name", () => {
    setLang("en");
    const rows = [
      { displayName: "Mali", description: "Customer replies" },
      { displayName: "mali ", description: "Writes posts" },
      { displayName: "Arm", description: "Orders" },
    ];
    const twice = sameNames(rows);
    expect([...twice]).toEqual(["mali"]);
    expect(tileName(rows[0], twice)).toBe("Mali · Customer replies");
    expect(tileName(rows[1], twice)).toBe("mali  · Writes posts");
    expect(tileName(rows[2], twice)).toBe("Arm");
  });

  it("stays the name for a member with no role, even when the name is shared", () => {
    setLang("en");
    const rows = [{ displayName: "Kit", description: "" }, { displayName: "Kit", description: "Builds things" }];
    const twice = sameNames(rows);
    expect(tileName(rows[0], twice)).toBe("Kit");
    expect(tileName(rows[1], twice)).toBe("Kit · Builds things");
  });

  it("finds two members sharing a name by the key Add's name check uses too: one normal form, and a case lower-casing alone keeps apart (CodeRabbit, 5 Dec 2026)", () => {
    setLang("en");
    // a combining acute and the one character are one name; "ΟΣ" lower-cased alone ends in the final sigma, where "οσ" does not
    const rows = [
      { displayName: "Café", description: "Orders" },
      { displayName: "CAFÉ", description: "Posts" },
      { displayName: "ΟΣ", description: "Books" },
      { displayName: "οσ", description: "Replies" },
    ];
    const twice = sameNames(rows);
    expect(twice.size).toBe(2);
    expect(rows.map((r) => tileName(r, twice))).toEqual(["Café · Orders", "CAFÉ · Posts", "ΟΣ · Books", "οσ · Replies"]);
  });
});

describe("the key two names are compared by (CodeRabbit, 5 Dec 2026)", () => {
  it("drops the spaces around a name and its case, and takes one normal form", () => {
    expect(nameKey("  Mali ")).toBe("mali");
    expect(nameKey("Café")).toBe(nameKey("café"));
    expect(nameKey("ΟΣ")).toBe(nameKey("οσ"));
    expect(nameKey("ฝ้าย")).toBe("ฝ้าย");
  });

  it("keeps names that only look near apart", () => {
    expect(nameKey("Cafe")).not.toBe(nameKey("Café"));
    expect(nameKey("Nok")).not.toBe(nameKey("Noke"));
  });
});

describe("what a screen reader is told when statuses change (CodeRabbit, 5 Dec 2026)", () => {
  it("names a member as its tile does: two members who share a name are told apart by their roles, so two changes are two announcements", () => {
    setLang("en");
    const rows = [
      { displayName: "Nok", description: "Sales", status: "Working" },
      { displayName: "Nok", description: "Content", status: "Working" },
    ];
    const said = saidChanges(rows, sameNames(rows));
    expect(said).toBe("Nok · Sales: Working. Nok · Content: Working");
    // the same words twice would be one announcement heard once: here they differ
    const [first, second] = said.split(". ");
    expect(first).not.toBe(second);
  });

  it("is the name alone for a member whose name is its own, and says every change in one sentence", () => {
    setLang("en");
    const rows = [
      { displayName: "Mali", description: "Customer replies", status: "Paused" },
      { displayName: "Arm", description: "Orders", status: "Free" },
    ];
    expect(saidChanges(rows, sameNames(rows))).toBe("Mali: Paused. Arm: Free");
  });
});

describe("which changes of status are said aloud", () => {
  const row = (name: string, status: MemberStatus) => ({ name, status });

  it("says nothing the first time it sees the team, nor for a member it has not seen", () => {
    const first = statusChanges(null, [row("nam", "idle")]);
    expect(first.changed).toEqual([]);
    expect(statusChanges(first.seen, [row("nam", "idle"), row("pim", "working")]).changed).toEqual([]);
  });

  it("says each member whose status is another one than the last", () => {
    const { seen } = statusChanges(null, [row("nam", "idle"), row("pim", "working")]);
    expect(statusChanges(seen, [row("nam", "needs"), row("pim", "working")]).changed).toEqual([row("nam", "needs")]);
  });

  it("says nothing of a check that failed, and then only what really changed across it", () => {
    let { seen } = statusChanges(null, [row("nam", "idle"), row("pim", "working")]);
    const failed = statusChanges(seen, [row("nam", "unread"), row("pim", "unread")]);
    expect(failed.changed).toEqual([]);
    seen = failed.seen;
    // Nam was free before the check failed and is free after it, which is no news; Pim has finished meanwhile, which is
    expect(statusChanges(seen, [row("nam", "idle"), row("pim", "idle")]).changed).toEqual([row("pim", "idle")]);
  });
});
