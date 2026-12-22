// The frame's rules, each on its own (src/frame/model.ts, item 330): which chats there are and which one the app opens on,
// the drawer's days, the greeting, what an approval offers this phone, which approval the sheet shows next and when it
// goes, and when a swipe counts. Nothing here draws anything.
import type { ApprovalAsk, AskState, ChatRow, ChatView, MacRemote, MacView, Machines, OpenChat, QuestionAsk } from "@manut/machine-client";
import { describe, expect, it } from "vitest";
import {
  EDGE_PX,
  FOLD_LINES,
  SWIPE_PX,
  allClear,
  approvalChannelOf,
  approvalOffer,
  byDay,
  canUsePairedMacAction,
  chatLive,
  chatsOf,
  classifyMobileRoute,
  firstChat,
  folds,
  forgetSheets,
  greetingAt,
  listsPartial,
  listsSettled,
  memberOf,
  rememberSheet,
  samePlace,
  sheetAsk,
  sheetDone,
  sheetKey,
  suggestions,
  swipeOf,
  waitingChats,
  type PhoneChat,
} from "../src/frame/model";

type Paired = Extract<MacView, { phase: "paired" }>;

const paired = (over: Partial<Paired> = {}): Paired => ({
  phase: "paired",
  link: "live",
  down: null,
  confirmedAt: 1,
  cleared: false,
  forgotten: false,
  chats: [],
  // Listed unless a test says otherwise: a live link with a list on it, as the shared client leaves it once the Mac has
  // answered (`over.link` and `over.chats` are read here, since the spread below has not run yet).
  listed: (over.link ?? "live") === "live" && over.chats !== null,
  open: null,
  chatGone: false,
  forgetting: false,
  notify: {} as Paired["notify"],
  machine: null,
  projects: [],
  operation: { busy: false, note: null, confirm: null },
  ...over,
});

/** Machines with the views given; only `view` is read by the rules under test. */
const machines = (...views: MacView[]): Pick<Machines, "entries"> => ({
  entries: views.map((view, i) => ({ id: `mac${i + 1}`, remote: { view } as unknown as MacRemote })) as unknown as Machines["entries"],
});

const row = (chat: string, state: ChatRow["state"], updatedAt: number, title = chat): ChatRow => ({ chat, title, state, updatedAt });
const chat = (host: string, r: ChatRow, machine: string | null = null): PhoneChat => ({ host, machine, row: r });

const approval = (id: string, over: Partial<ApprovalAsk> = {}): ApprovalAsk => ({
  kind: "approval",
  id,
  revision: 1,
  open: true,
  ts: 10,
  title: `Send ${id}`,
  command: "line send",
  offers: ["once", "deny"],
  ...over,
});
const question = (id: string): QuestionAsk => ({ kind: "question", id, revision: 1, open: true, ts: 9, question: "Which day?" });

const idle: AskState = { busy: null, note: null, confirm: null };
const open = (id: string, asks: ChatView["asks"], states: Record<string, AskState> = {}, over: Partial<OpenChat> = {}): OpenChat => ({
  view: { chat: id, title: id, state: "needs_you", step: null, messages: [], asks },
  asks: new Map(Object.entries(states)),
  stopping: false,
  stopNote: null,
  loaded: true,
  current: true,
  asOf: 1,
  slow: false,
  ...over,
});

/** A Mac's `may`, as `MacRemote` answers it: only what the set names. */
const mayOnly = (...names: string[]) => ({ may: (name: string) => names.includes(name) }) as unknown as Pick<MacRemote, "may">;
const ALL = mayOnly("allow", "reply");

describe("which chats there are", () => {
  it("lists every chat of every paired Mac, newest first, each with its Mac", () => {
    const a = paired({ chats: [row("old", "done", 100), row("new", "working", 300)], machine: { status: { name: "Shop Mac" } } as Paired["machine"] });
    const b = paired({ chats: [row("mid", "needs_you", 200)] });
    const all = chatsOf(machines(a, b));
    expect(all.map((c) => [c.host, c.row.chat, c.machine])).toEqual([
      ["mac1", "new", "Shop Mac"],
      ["mac2", "mid", null],
      ["mac1", "old", "Shop Mac"],
    ]);
  });

  it("adds nothing for a Mac whose list has not come, or that is not paired", () => {
    expect(chatsOf(machines(paired({ chats: null }), { phase: "checking" }, { phase: "unpaired", failed: null }))).toEqual([]);
  });

  it("keeps two Macs' chats of the same name apart by the Mac they are on", () => {
    const all = chatsOf(machines(paired({ chats: [row("buddy", "done", 2)] }), paired({ chats: [row("buddy", "done", 1)] })));
    expect(all.map((c) => c.host)).toEqual(["mac1", "mac2"]);
    expect(samePlace({ host: "mac1", chat: "buddy" }, { host: "mac2", chat: "buddy" })).toBe(false);
    expect(samePlace({ host: "mac1", chat: "buddy" }, { host: "mac1", chat: "buddy" })).toBe(true);
    expect(samePlace(null, { host: "mac1", chat: "buddy" })).toBe(false);
  });
});

describe("when the app may choose where to open", () => {
  it("waits while a connecting Mac has not said which chats it has", () => {
    expect(listsSettled(machines(paired({ chats: null, link: "connecting" })))).toBe(false);
    expect(listsSettled(machines(paired({ chats: [] })))).toBe(true);
  });

  it("does not wait for a Mac that will not answer soon: down, cleared or forgotten", () => {
    expect(listsSettled(machines(paired({ chats: null, link: "down", down: "lost" })))).toBe(true);
    expect(listsSettled(machines(paired({ chats: null, cleared: true, link: "down" })))).toBe(true);
    expect(listsSettled(machines(paired({ chats: null, forgotten: true })))).toBe(true);
  });

  it("waits for every Mac, not the first", () => {
    expect(listsSettled(machines(paired({ chats: [] }), paired({ chats: null, link: "connecting" })))).toBe(false);
  });

  it("is still waiting only while the shared client is checking", () => {
    expect(listsSettled(machines({ phase: "checking" }))).toBe(false);
    expect(listsSettled(machines({ phase: "unavailable" }))).toBe(true);
  });

  it("waits for a live Mac's answer on its new link, though it still holds the list from before", () => {
    expect(listsSettled(machines(paired({ chats: [], listed: false })))).toBe(false);
    expect(listsSettled(machines(paired({ chats: [], listed: true })))).toBe(true);
  });
});

describe("when the app may say nothing needs the person", () => {
  const none: PhoneChat[] = [];
  const waiting = [chat("mac1", row("w", "needs_you", 5))];

  it("is when every Mac is connected, has said its chats, and none waits", () => {
    expect(allClear(machines(paired({ chats: [] })), none)).toBe(true);
    expect(allClear(machines(paired({ chats: [row("a", "done", 1)] }), paired({ chats: [] })), [chat("mac1", row("a", "done", 1))])).toBe(true);
  });

  it("is not while a chat waits", () => {
    expect(allClear(machines(paired({ chats: [row("w", "needs_you", 5)] })), waiting)).toBe(false);
  });

  it("is not over a Mac that cannot be asked, whose list may be short, old or missing", () => {
    expect(allClear(machines(paired({ chats: null, link: "connecting" })), none)).toBe(false);
    expect(allClear(machines(paired({ chats: null, link: "down", down: "lost" })), none)).toBe(false);
    // a list kept from before the link went down is not news
    expect(allClear(machines(paired({ chats: [], link: "down", down: "lost" })), none)).toBe(false);
    expect(allClear(machines(paired({ chats: [], cleared: true, link: "down" })), none)).toBe(false);
    expect(allClear(machines(paired({ chats: [], forgotten: true })), none)).toBe(false);
  });

  it("is not on a list the Mac has not confirmed on the link that is up: back on a live link, or back in view, with the old list still shown", () => {
    // A Mac that was down or out of view keeps its list for the greyed view; an approval may have come since.
    expect(allClear(machines(paired({ chats: [], listed: false })), none)).toBe(false);
    expect(allClear(machines(paired({ chats: [row("a", "done", 1)], listed: false })), [chat("mac1", row("a", "done", 1))])).toBe(false);
    expect(allClear(machines(paired({ chats: [], listed: true })), none)).toBe(true);
    // one Mac's list that is old is enough
    expect(allClear(machines(paired({ chats: [] }), paired({ chats: [], listed: false })), none)).toBe(false);
  });

  it("is not over a list a Mac says is partial, its window closed while a chat it does not record may wait (item 222b)", () => {
    expect(allClear(machines(paired({ chats: [], partial: true })), none)).toBe(false);
    expect(allClear(machines(paired({ chats: [] }), paired({ chats: [row("a", "done", 1)], partial: true })), [chat("mac2", row("a", "done", 1))])).toBe(false);
    expect(allClear(machines(paired({ chats: [], partial: false })), none)).toBe(true);
    expect(listsPartial(machines(paired({ chats: [] }), paired({ chats: [], partial: true })))).toBe(true);
    expect(listsPartial(machines(paired({ chats: [] }), paired({ chats: [], partial: false })))).toBe(false);
  });

  it("is not while any one Mac of several is away", () => {
    expect(allClear(machines(paired({ chats: [] }), paired({ chats: null, link: "down", down: "lost" })), none)).toBe(false);
  });

  it("is not before a Mac is paired", () => {
    expect(allClear(machines({ phase: "checking" }), none)).toBe(false);
  });
});

describe("the chat the app opens on", () => {
  const list = [chat("m", row("newest", "done", 300)), chat("m", row("waiting", "needs_you", 200)), chat("m", row("older-waiting", "needs_you", 100))];

  it("is the newest chat that needs the person, so a notification lands on what it was about", () => {
    expect(firstChat(list)?.row.chat).toBe("waiting");
  });

  it("is the newest chat when none needs the person", () => {
    expect(firstChat([chat("m", row("a", "done", 3)), chat("m", row("b", "working", 2))])?.row.chat).toBe("a");
  });

  it("is none with no chats, which opens Manut's greeting", () => {
    expect(firstChat([])).toBeNull();
  });

  it("lists what waits oldest first on Needs you, so nothing hides under newer chats", () => {
    expect(waitingChats(list).map((c) => c.row.chat)).toEqual(["older-waiting", "waiting"]);
  });

  it("suggests what waits first, then the newest, three at most", () => {
    const many = [...list, chat("m", row("x", "done", 50)), chat("m", row("y", "working", 40))];
    expect(suggestions(many).map((c) => c.row.chat)).toEqual(["waiting", "older-waiting", "newest"]);
    expect(suggestions(many, 5).map((c) => c.row.chat)).toEqual(["waiting", "older-waiting", "newest", "x", "y"]);
    expect(suggestions([])).toEqual([]);
  });
});

describe("the drawer's days and the greeting, by the shop's clock", () => {
  // 17:00 on 5 December 2026 in Bangkok (UTC+7).
  const now = Date.parse("2026-12-05T10:00:00Z");
  const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);

  it("groups chats into Today, Yesterday and Earlier on the shop's calendar, newest first, leaving out an empty day", () => {
    const chats = [
      chat("m", row("just-after-midnight", "done", at("2026-12-04T17:30:00Z"))), // 00:30 on the 5th in Bangkok: today
      chat("m", row("yesterday-evening", "done", at("2026-12-04T10:00:00Z"))),
      chat("m", row("last-week", "done", at("2026-11-28T10:00:00Z"))),
    ];
    expect(byDay(chats, now).map((d) => [d.day, d.chats.map((c) => c.row.chat)])).toEqual([
      ["today", ["just-after-midnight"]],
      ["yesterday", ["yesterday-evening"]],
      ["earlier", ["last-week"]],
    ]);
    expect(byDay(chats.slice(2), now).map((d) => d.day)).toEqual(["earlier"]);
    expect(byDay([], now)).toEqual([]);
  });

  it("greets by the hour in Bangkok: morning until noon, afternoon until six, evening after", () => {
    expect(greetingAt(Date.parse("2026-12-05T04:59:00Z"))).toBe("morning");
    expect(greetingAt(Date.parse("2026-12-05T05:00:00Z"))).toBe("afternoon");
    expect(greetingAt(Date.parse("2026-12-05T10:59:00Z"))).toBe("afternoon");
    expect(greetingAt(Date.parse("2026-12-05T11:00:00Z"))).toBe("evening");
    // 03:00 the next morning in Bangkok is still the first greeting of a new day.
    expect(greetingAt(Date.parse("2026-12-05T20:00:00Z"))).toBe("morning");
  });
});

describe("whose face a reply wears", () => {
  const family = { mali: 1, kit: 2 };
  it("is Manut's in its own chat, Kit's in a coding lane, and a member's in theirs", () => {
    expect(memberOf("buddy", family)).toBe("manut");
    expect(memberOf("agent:lane-3", family)).toBe("kit");
    expect(memberOf("mali", family)).toBe("mali");
  });
  it("is nobody's for any other chat, even one named like a property of every object", () => {
    expect(memberOf("launch", family)).toBeNull();
    expect(memberOf("constructor", family)).toBeNull();
    expect(memberOf("toString", family)).toBeNull();
  });
});

describe("what an approval offers this phone", () => {
  it("offers Allow once and No where the Mac offers them, the level allows them and the chat is live", () => {
    expect(approvalOffer(approval("a"), null, ALL, true)).toEqual({ once: true, no: true, answerable: true, settled: false, busy: null });
  });

  it("offers only what the level allows", () => {
    expect(approvalOffer(approval("a"), null, mayOnly("reply"), true)).toMatchObject({ once: false, no: true, answerable: true });
    expect(approvalOffer(approval("a"), null, mayOnly("allow"), true)).toMatchObject({ once: true, no: false, answerable: true });
    expect(approvalOffer(approval("a"), null, mayOnly(), true)).toMatchObject({ once: false, no: false, answerable: false });
    // A closed ask is never answerable even before AskState receives a local note (#1127).
    expect(approvalOffer(approval("a", { open: false }), null, ALL, true)).toMatchObject({ answerable: false, settled: true });
  });

  it("keeps paired-Mac capabilities strictly separated from cloud workspace asks (#1127)", () => {
    expect(approvalChannelOf("cloud")).toBe("cloud_workspace");
    expect(approvalChannelOf("paired_mac")).toBe("paired_mac");
    expect(canUsePairedMacAction("paired_mac", ALL, "allow")).toBe(true);
    expect(canUsePairedMacAction("paired_mac", ALL, "deny")).toBe(true);
    expect(canUsePairedMacAction("cloud", ALL, "allow")).toBe(false);
    expect(canUsePairedMacAction("cloud", ALL, "deny")).toBe(false);
    expect(canUsePairedMacAction("paired_mac", null, "allow")).toBe(false);
  });

  it("classifies supported routes vs deferred deep links and unknown routes while stripping secrets (#1127)", () => {
    for (const ok of ["", "#", "#today", "#home", "#needs", "#manut", "#chat", "#more", "#mac", "#shops", "#scheduled", "#customize", "#sites", "#data", "#pair=abc"]) {
      expect(classifyMobileRoute(ok), ok).toEqual({ supported: true });
    }
    // Deferred deep-link routes (#1006, #1007, #1012) are explicitly unsupported and never carry query/token secrets.
    const approvalLink = classifyMobileRoute("#approval/req-99?token=secret123");
    expect(approvalLink).toEqual({ supported: false, kind: "deferred_link", label: "#approval/req-99" });
    expect(classifyMobileRoute("manut://approval/req-1?secret=xyz")).toEqual({ supported: false, kind: "deferred_link", label: "manut://approval/req-1" });
    expect(classifyMobileRoute("/app/task/t-1?code=999999")).toEqual({ supported: false, kind: "deferred_link", label: "/app/task/t-1" });
    // Long opaque approval link tokens and API secrets in the URL path are redacted cleanly.
    const opaqueToken = "aB1cD2eF3gH4iJ5kL6mN7oP8qR9sT0";
    const redactedPath = classifyMobileRoute(`/app/approve/${opaqueToken}`);
    expect(redactedPath).toEqual({ supported: false, kind: "deferred_link", label: "/app/approve/[redacted]" });
    const secretInPath = classifyMobileRoute("#approval/sk-1234567890abcdefghij");
    expect(secretInPath.supported).toBe(false);
    if (!secretInPath.supported) expect(secretInPath.label).not.toContain("sk-1234567890abcdefghij");
    expect(classifyMobileRoute("#unknown-tab?k=v")).toEqual({ supported: false, kind: "unknown_route", label: "#unknown-tab" });
  });

  it("offers only what the Mac offers for this ask", () => {
    expect(approvalOffer(approval("a", { offers: ["deny"] }), null, ALL, true)).toMatchObject({ once: false, no: true });
    expect(approvalOffer(approval("a", { offers: [] }), null, ALL, true)).toMatchObject({ answerable: false });
  });

  it("offers nothing to press while the chat is not live, or when the Mac needs an update to answer it", () => {
    expect(approvalOffer(approval("a"), null, ALL, false).answerable).toBe(false);
    expect(approvalOffer(approval("a", { needsUpdate: true }), null, ALL, true).answerable).toBe(false);
  });

  it("is settled once the answer went through, either way, and says what is on its way", () => {
    expect(approvalOffer(approval("a"), { ...idle, note: "allowed" }, ALL, true).settled).toBe(true);
    expect(approvalOffer(approval("a"), { ...idle, note: "declined" }, ALL, true).settled).toBe(true);
    expect(approvalOffer(approval("a"), { ...idle, note: "changed" }, ALL, true).settled).toBe(false);
    expect(approvalOffer(approval("a"), { ...idle, busy: "allow" }, ALL, true).busy).toBe("allow");
  });

  it("is live only when the link is up and the Mac has answered for this chat on it", () => {
    expect(chatLive(paired({ open: open("c", []) }))).toBe(true);
    expect(chatLive(paired({ open: open("c", [], {}, { current: false }) }))).toBe(false);
    expect(chatLive(paired({ link: "down", open: open("c", []) }))).toBe(false);
    expect(chatLive(paired())).toBe(false);
  });
});

describe("which approval the sheet shows", () => {
  const place = { host: "mac1", chat: "launch" };
  const none: ReadonlySet<string> = new Set();

  it("is the oldest open approval of the chat on screen that this phone can answer", () => {
    const view = paired({ open: open("launch", [question("q"), approval("first", { ts: 10 }), approval("second", { ts: 11 })]) });
    expect(sheetAsk(view, place, ALL, none)?.id).toBe("first");
  });

  it("is the oldest by its own time, not by where it sits in the list: an older one that came after a newer one is first", () => {
    const view = paired({ open: open("launch", [approval("newer", { ts: 20 }), approval("older", { ts: 10 }), approval("middle", { ts: 15 })]) });
    expect(sheetAsk(view, place, ALL, none)?.id).toBe("older");
    // the oldest that can still be answered: one already answered is skipped, and then the next oldest is
    const answered = paired({ open: open("launch", [approval("newer", { ts: 20 }), approval("older", { ts: 10 }), approval("middle", { ts: 15 })], { older: { ...idle, note: "allowed" } }) });
    expect(sheetAsk(answered, place, ALL, none)?.id).toBe("middle");
    // two with the same time keep the order they came in
    const tied = paired({ open: open("launch", [approval("a", { ts: 10 }), approval("b", { ts: 10 })]) });
    expect(sheetAsk(tied, place, ALL, none)?.id).toBe("a");
  });

  it("skips a question, a closed ask, one this phone cannot answer, and one the Mac is waiting to be updated for", () => {
    expect(sheetAsk(paired({ open: open("launch", [question("q")]) }), place, ALL, none)).toBeNull();
    expect(sheetAsk(paired({ open: open("launch", [approval("a", { open: false, outcome: "allowed" })]) }), place, ALL, none)).toBeNull();
    expect(sheetAsk(paired({ open: open("launch", [approval("a")]) }), place, mayOnly(), none)).toBeNull();
    expect(sheetAsk(paired({ open: open("launch", [approval("a", { needsUpdate: true })]) }), place, ALL, none)).toBeNull();
  });

  it("skips one this phone already answered, until the Mac closes it", () => {
    const view = paired({ open: open("launch", [approval("a")], { a: { ...idle, note: "allowed" } }) });
    expect(sheetAsk(view, place, ALL, none)).toBeNull();
  });

  it("does not put up a sheet shown before, closed or answered: closing is not an answer, and the card waits in the chat", () => {
    const view = paired({ open: open("launch", [approval("first", { ts: 10 }), approval("second", { ts: 11 })]) });
    const shown = rememberSheet(none, sheetKey(place, "first"));
    expect(sheetAsk(view, place, ALL, shown)?.id).toBe("second");
    expect(sheetAsk(view, place, ALL, rememberSheet(shown, sheetKey(place, "second")))).toBeNull();
  });

  it("is none while the chat is not live, for another chat, or before the Mac is paired", () => {
    const ask = [approval("a")];
    expect(sheetAsk(paired({ open: open("launch", ask, {}, { current: false }) }), place, ALL, none)).toBeNull();
    expect(sheetAsk(paired({ link: "down", open: open("launch", ask) }), place, ALL, none)).toBeNull();
    expect(sheetAsk(paired({ open: open("another", ask) }), place, ALL, none)).toBeNull();
    expect(sheetAsk(paired(), place, ALL, none)).toBeNull();
    expect(sheetAsk({ phase: "checking" }, place, ALL, none)).toBeNull();
  });

  it("remembers by Mac and chat and ask, so another Mac's chat of the same name has its own", () => {
    const here = sheetKey({ host: "mac1", chat: "buddy" }, "a");
    expect(here).not.toBe(sheetKey({ host: "mac2", chat: "buddy" }, "a"));
    expect(here).not.toBe(sheetKey({ host: "mac1", chat: "buddy" }, "b"));
    const set = rememberSheet(rememberSheet(new Set<string>(), here), sheetKey({ host: "mac2", chat: "buddy" }, "a"));
    expect([...set]).toHaveLength(2);
  });

  it("forgets every sheet of one chat, and only that chat's, when a card opens it again", () => {
    const keys = [
      sheetKey({ host: "mac1", chat: "launch" }, "a"),
      sheetKey({ host: "mac1", chat: "launch" }, "b"),
      sheetKey({ host: "mac2", chat: "launch" }, "a"),
      sheetKey({ host: "mac1", chat: "other" }, "a"),
    ];
    const kept = forgetSheets(new Set(keys), { host: "mac1", chat: "launch" });
    expect([...kept]).toEqual([keys[2], keys[3]]);
  });

  it("keeps a chat whose name only begins like another's, and one with a quote or a comma in its name", () => {
    const awkward = { host: "mac1", chat: 'a","b' };
    const keys = [sheetKey(awkward, "x"), sheetKey({ host: "mac1", chat: "a" }, 'b","x'), sheetKey({ host: "mac1", chat: "a," }, "x")];
    expect([...forgetSheets(new Set(keys), awkward)]).toEqual([keys[1], keys[2]]);
    expect([...forgetSheets(new Set(keys), { host: "mac1", chat: "a" })]).toEqual([keys[0], keys[2]]);
  });

  it("does not change the set it was given", () => {
    const place = { host: "a", chat: "b" };
    const first: ReadonlySet<string> = new Set([sheetKey(place, "x")]);
    rememberSheet(first, "y");
    forgetSheets(first, place);
    expect([...first]).toEqual([sheetKey(place, "x")]);
  });
});

describe("when the sheet goes by itself", () => {
  const place = { host: "mac1", chat: "launch" };

  it("stays while the ask waits", () => {
    expect(sheetDone(paired({ open: open("launch", [approval("a")]) }), place, "a")).toBe(false);
  });

  it("stays while an answer is on its way, even if the ask looks settled: it cannot be swiped away for that second", () => {
    const view = paired({ open: open("launch", [approval("a", { open: false })], { a: { ...idle, busy: "allow" } }) });
    expect(sheetDone(view, place, "a")).toBe(false);
  });

  it("goes once this phone's answer settled it, either way", () => {
    expect(sheetDone(paired({ open: open("launch", [approval("a")], { a: { ...idle, note: "allowed" } }) }), place, "a")).toBe(true);
    expect(sheetDone(paired({ open: open("launch", [approval("a")], { a: { ...idle, note: "declined" } }) }), place, "a")).toBe(true);
  });

  it("goes once the Mac settled or ended it, or it is gone from the chat", () => {
    expect(sheetDone(paired({ open: open("launch", [approval("a", { open: false, outcome: "expired" })]) }), place, "a")).toBe(true);
    expect(sheetDone(paired({ open: open("launch", []) }), place, "a")).toBe(true);
  });

  it("goes when the chat on screen is another, or the Mac is no longer paired", () => {
    expect(sheetDone(paired({ open: open("another", [approval("a")]) }), place, "a")).toBe(true);
    expect(sheetDone(paired(), place, "a")).toBe(true);
    expect(sheetDone({ phase: "checking" }, place, "a")).toBe(true);
  });

  it("stays through a refusal that was not an answer (a changed ask), which the card then says", () => {
    expect(sheetDone(paired({ open: open("launch", [approval("a")], { a: { ...idle, note: "changed" } }) }), place, "a")).toBe(false);
  });
});

describe("when a swipe counts", () => {
  it("is a swipe right, left or down of at least 48 pixels, mostly along its way", () => {
    expect(SWIPE_PX).toBe(48);
    expect(swipeOf(10, 300, 70, 305)).toBe("open");
    expect(swipeOf(200, 300, 140, 296)).toBe("close");
    expect(swipeOf(100, 100, 104, 160)).toBe("down");
  });

  it("is not a swipe when it is short, diagonal, or up", () => {
    expect(swipeOf(10, 300, 57, 300)).toBeNull();
    expect(swipeOf(10, 300, 70, 360)).toBeNull();
    expect(swipeOf(100, 100, 100, 20)).toBeNull();
    expect(swipeOf(100, 100, 150, 140)).toBeNull();
    expect(swipeOf(5, 5, 5, 5)).toBeNull();
  });

  it("opens the drawer only from the edge, as iOS's own swipes do", () => {
    expect(EDGE_PX).toBe(24);
  });
});

describe("a message that is too long to show whole", () => {
  it("is folded past twelve lines, by its own breaks and its length", () => {
    expect(FOLD_LINES).toBe(12);
    expect(folds("one line")).toBe(false);
    expect(folds(Array.from({ length: 12 }, (_, i) => `line ${i}`).join("\n"))).toBe(false);
    expect(folds(Array.from({ length: 13 }, (_, i) => `line ${i}`).join("\n"))).toBe(true);
    expect(folds("x".repeat(48 * 12))).toBe(false);
    expect(folds("x".repeat(48 * 12 + 1))).toBe(true);
  });

  it("counts a blank line as a line, and a character of any script once", () => {
    expect(folds("\n".repeat(12))).toBe(true);
    expect(folds("ก".repeat(48 * 12))).toBe(false);
    expect(folds("😀".repeat(48 * 12 + 1))).toBe(true);
    expect(folds("")).toBe(false);
  });
});
