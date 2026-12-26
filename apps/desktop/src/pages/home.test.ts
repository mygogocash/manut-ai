// Home's rules, apart from its markup: who can get what is typed in the ask box, where it goes for each and what each is started with,
// which waiting asks Home may approve itself, the few asks it lists, and who is working now. The last tests send asks
// on the demo runtime, the way the ask box does.
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../i18n";
import type { AgentBox, Bot } from "../lib/protocol";
import type { JobRow } from "../runtime/mission";
import { createStore, selectAsks, type Actions, type ApprovalItem, type Ask, type Chat, type ClarifyItem } from "../state/store";
import { threadKey } from "../threads/types";
import { MockHost, MockRuntime } from "../runtime/mock";
import {
  askLines,
  canApproveHere,
  elapsed,
  homeAsks,
  liveChoice,
  type MacKit,
  newChatBox,
  type Recipient,
  type RecipientKey,
  recipientOf,
  recipients,
  sendAsk,
  settledAsks,
  startedHere,
  startersOf,
  type Started,
  type StartLane,
  workingMembers,
} from "./home";

const approval = (over: Partial<ApprovalItem> = {}): ApprovalItem => ({
  kind: "approval",
  id: "a1",
  ts: 100,
  request_id: "r1",
  title: "Send a reply to a customer",
  command: 'Reply to Khun Mali on LINE: "Your order ships tomorrow morning."',
  choices: ["once", "session", "deny"],
  ...over,
});
const clarify = (over: Partial<ClarifyItem> = {}): ClarifyItem => ({
  kind: "clarify",
  id: "c1",
  ts: 100,
  request_id: "q1",
  question: "Which page should the post go on?",
  ...over,
});
const ask = (bot: string, item: ApprovalItem | ClarifyItem): Ask => ({ bot, item, ts: item.ts });

/** The Kit a Mac has on Connected (item 251f): the project and the agent the person chose on Code's first visit. pages/macKit.ts says when
 *  a Mac has one; here it is only handed in. */
const MAC: MacKit = { agent: "claude", agentWord: "Claude Code", folder: "/Users/mali/northlight-portal", account: "" };

const member = (name: string, display_name: string, description: string, over: Partial<Bot> = {}): Bot => ({
  name,
  display_name,
  description,
  is_default: false,
  model: "m",
  provider: "p",
  status: "online",
  running: false,
  ...over,
});
const MANUT = member("buddy", "Manut", "Your assistant", { is_default: true });
const NAM = member("nam", "Nam", "Customer messages");
const TON = member("ton", "Ton", "Invoices");
const KIT = member("kit", "Kit", "Engineer");
const LUNA = { id: "luna", name: "Luna", role: "Social posts", look: { colour: "lilac", accessory: "none" } } as const;

/** Who can be asked on Home, for a team that takes a message for every member, as Practice does. */
const askable = (over: Partial<Parameters<typeof recipients>[0]> = {}) =>
  recipients({ lead: MANUT, listed: [MANUT, NAM, TON, KIT], characters: [], mac: null, memberChats: true, ...over });
const keys = (list: readonly Recipient[]) => list.map((r) => r.key);

describe("who can get what is typed on Home (item 382b)", () => {
  afterEach(() => setLang("en"));

  it("is Manut, then each member in the team's own order: their name, what they do, and where words for them go", () => {
    setLang("en");
    expect(askable()).toEqual([
      // a question and a job reach one place, Manut's main chat, where Manut answers or hands the work on
      { key: "manut", name: "Manut", line: "Ask anything", face: { bot: "buddy" }, route: { to: "main", bot: "buddy" } },
      // anyone else gets a chat of its own
      { key: "member:nam", name: "Nam", line: "Customer messages", face: { bot: "nam" }, route: { to: "thread", bot: "nam" } },
      { key: "member:ton", name: "Ton", line: "Invoices", face: { bot: "ton" }, route: { to: "thread", bot: "ton" } },
      { key: "member:kit", name: "Kit", line: "Engineer", face: { bot: "kit" }, route: { to: "thread", bot: "kit" } },
    ]);
  });

  it("is Manut alone where a message goes to nobody else, as on Connected", () => {
    expect(keys(askable({ memberChats: false }))).toEqual(["manut"]);
  });

  it("names Manut first when the team's list leaves Manut out, and nobody while the team is not known", () => {
    expect(keys(askable({ listed: [NAM] }))).toEqual(["manut", "member:nam"]);
    expect(askable({ lead: null, listed: [] })).toEqual([]);
    expect(askable({ lead: null, listed: [], mac: MAC, characters: [LUNA] })).toEqual([]);
  });

  // Item 251f, which 382b keeps on both of its roads: on Connected the team has no Kit, and Kit's work starts on this Mac.
  it("has Kit on this Mac where the team has none, in the project and with the agent the person chose", () => {
    setLang("en");
    const list = askable({ listed: [MANUT, NAM, TON], mac: MAC, memberChats: false });
    expect(list.at(-1)).toEqual({ key: "mac", name: "Kit", line: "On this Mac, with Claude Code", face: { bot: "kit" }, route: { to: "lane", mac: MAC } });
    expect(keys(list)).toEqual(["manut", "mac"]);
    // and nothing of it without a project and an agent
    expect(keys(askable({ listed: [MANUT, NAM, TON], mac: null, memberChats: false }))).toEqual(["manut"]);
  });

  it("asks a team's Kit first, so this Mac's changes nothing in Practice, and this Mac's where the team's takes no message", () => {
    expect(askable({ mac: MAC })).toEqual(askable({ mac: null }));
    expect(keys(askable({ mac: MAC, memberChats: false }))).toEqual(["manut", "mac"]);
  });

  it("has each character Manut can talk as, whose words go to Manut's own chat", () => {
    const list = askable({ characters: [LUNA], memberChats: false });
    expect(list.at(-1)).toEqual({ key: "character:luna", name: "Luna", line: "Social posts", face: { look: LUNA.look }, route: { to: "main", bot: "buddy" } });
    expect(keys(askable({ characters: [LUNA] }))).toEqual(["manut", "member:nam", "member:ton", "member:kit", "character:luna"]);
  });

  it("lists a member who cannot be asked now with the reason, and leaves out one whose chat would not start here", () => {
    setLang("en");
    const away = { ...NAM, status: "offline" as const };
    const paused = { ...TON, paused: true };
    const elsewhere = { ...KIT, host: { kind: "ssh" as const, peer: "studio", label: "Studio", host: "studio.local" } };
    const list = askable({ listed: [MANUT, away, paused, elsewhere] });
    expect(list.map((r) => [r.key, r.line, r.why])).toEqual([
      ["manut", "Ask anything", undefined],
      ["member:nam", "Not connected", "Not connected"],
      ["member:ton", "Paused", "Paused"],
    ]);
  });

  it("is said in every language, never with English left in", () => {
    for (const lang of ["th", "ja", "ko", "zh"] as const) {
      setLang(lang);
      const [manut, mac] = askable({ listed: [MANUT], mac: MAC, memberChats: false });
      expect(manut.line, lang).not.toMatch(/[A-Za-z]/);
      expect(mac.line.replace("Claude Code", "").replace("Mac", ""), lang).not.toMatch(/[A-Za-z]/);
    }
  });
});

describe("who gets it", () => {
  const list = askable({ characters: [LUNA] });

  it("is Manut unless changed", () => {
    expect(recipientOf(list, null, null)?.key).toBe("manut");
  });

  it("is whom the person picked, else the character Manut talks as", () => {
    expect(recipientOf(list, null, "luna")?.key).toBe("character:luna");
    expect(recipientOf(list, "member:nam", null)?.key).toBe("member:nam");
    expect(recipientOf(list, "member:nam", "luna")?.key).toBe("member:nam");
  });

  it("stays whom the person picked while they cannot be reached, so words meant for one never go to another", () => {
    const later = askable({ listed: [MANUT, { ...NAM, status: "offline" }, TON] });
    expect(recipientOf(later, "member:nam", null)).toMatchObject({ key: "member:nam", why: expect.any(String) });
  });

  it("is Manut again once the one picked has left, or the character is gone", () => {
    expect(recipientOf(askable({ listed: [MANUT, TON] }), "member:nam", null)?.key).toBe("manut");
    expect(recipientOf(askable(), null, "luna")?.key).toBe("manut");
  });

  it("is nobody while the team is not known", () => {
    expect(recipientOf([], "member:nam", "luna")).toBeNull();
  });
});

describe("the starters under the box", () => {
  afterEach(() => setLang("en"));
  const HELLO = ["Set up my team to help with the daily work", "Plan this week's work"];
  const of = (key: RecipientKey, own: Parameters<typeof startersOf>[1] = {}) =>
    startersOf([...askable({ characters: [LUNA] }), ...askable({ mac: MAC, memberChats: false })].find((r) => r.key === key) ?? null, own);

  it("are Manut's three general ones, and Kit's three on both of Kit's roads", () => {
    setLang("en");
    expect(of("manut")).toEqual(["Reply to waiting customers", "Explain yesterday’s sales", "Draft a 12.12 post"]);
    const making = ["Build a client portal page", "Fix the stock sync", "Make a booking form"];
    expect(of("member:kit")).toEqual(making);
    expect(of("mac")).toEqual(making);
    // the general ones stand while the team is being read, so nothing appears under the box a moment later
    expect(startersOf(null, {})).toEqual(of("manut"));
  });

  it("are none for a member with none of their own, rather than another's work", () => {
    expect(of("member:nam")).toEqual([]);
    expect(of("member:nam", { hello: HELLO })).toEqual([]);
  });

  it("are a character's own, three at the most, and the general ones for one that has none", () => {
    expect(of("character:luna", { character: ["a", "b", "c", "d"] })).toEqual(["a", "b", "c"]);
    expect(of("character:luna", { character: [] })).toEqual(of("manut"));
  });

  it("are the hello's two on the first chat, while Manut gets it", () => {
    expect(of("manut", { hello: HELLO })).toEqual(HELLO);
    expect(of("member:kit", { hello: HELLO })).toEqual(of("member:kit"));
  });

  it("are said in every language, never with English left in", () => {
    for (const lang of ["ja", "ko", "zh"] as const) {
      setLang(lang);
      for (const s of [...of("manut"), ...of("mac")]) expect(s, lang).not.toMatch(/^[A-Za-z ,?.’0-9]+$/);
    }
  });
});

describe("sending to Kit on this Mac, as a lane (item 251f)", () => {
  const LANE = { to: "lane", mac: MAC } as const;
  /** The store's actions as spies, which a lane must never call: it is Kit's work on this Mac and nothing of the team's, so nothing is sent
   *  to the runtime (on Connected, the API). */
  const spies = () => ({ sendTo: vi.fn(async () => null), sendAway: vi.fn(async () => null), newThreadWith: vi.fn(async () => ({ thread: "t1", refused: null })) });
  const asActions = (a: ReturnType<typeof spies>) => a as unknown as Pick<Actions, "sendTo" | "sendAway" | "newThreadWith">;
  const nothingSent = (a: ReturnType<typeof spies>) => {
    expect(a.sendTo).not.toHaveBeenCalled();
    expect(a.sendAway).not.toHaveBeenCalled();
    expect(a.newThreadWith).not.toHaveBeenCalled();
  };

  it("starts one lane with exactly the box's words, in this Mac's project with its agent and account, and sends nothing to the team", async () => {
    const a = spies();
    const startLane = vi.fn<StartLane>(() => "s7");
    const words = "Build a pre-order page\nwith a deposit";
    const route = { to: "lane", mac: { ...MAC, account: "as work" } } as const;
    expect(await sendAsk(asActions(a), route, words, false, {}, startLane)).toEqual({ to: "lane", lane: "s7" });
    expect(startLane).toHaveBeenCalledTimes(1);
    expect(startLane).toHaveBeenCalledWith({ agent: "claude", folder: MAC.folder, text: words, account: "as work" });
    nothingSent(a);
  });

  it("opens the lane whichever key sent it: Cmd+Enter starts the same one, since a stay belongs to the team's chats", async () => {
    const a = spies();
    const startLane = vi.fn<StartLane>(() => "s7");
    expect(await sendAsk(asActions(a), LANE, "Fix the stock sync", true, {}, startLane)).toEqual({ to: "lane", lane: "s7" });
    expect(startLane).toHaveBeenCalledTimes(1);
    expect(startLane).toHaveBeenCalledWith({ agent: "claude", folder: MAC.folder, text: "Fix the stock sync", account: "" });
    nothingSent(a);
  });

  it("says nothing was started when the lane could not be, so the words stay in the box", async () => {
    const a = spies();
    expect(await sendAsk(asActions(a), LANE, "Fix the stock sync", false, {}, () => null)).toBeNull();
    // and with no way to start one handed in
    expect(await sendAsk(asActions(a), LANE, "Fix the stock sync")).toBeNull();
    nothingSent(a);
  });

  it("starts no lane for the team's own routes, which are sent as they were", async () => {
    const a = spies();
    const startLane = vi.fn<StartLane>(() => "s7");
    expect(await sendAsk(asActions(a), { to: "main", bot: "buddy" }, "Explain yesterday’s sales", false, {}, startLane)).toEqual({ to: "main", bot: "buddy" });
    expect(await sendAsk(asActions(a), { to: "thread", bot: "kit" }, "Build a pre-order page", false, {}, startLane)).toEqual({ to: "thread", bot: "kit", thread: "t1" });
    // no files, and no workspace named (the box names one, below)
    expect(a.sendTo).toHaveBeenCalledWith("buddy", "Explain yesterday’s sales", undefined, undefined);
    expect(a.newThreadWith).toHaveBeenCalledWith("kit", "Build a pre-order page", false, {});
    expect(startLane).not.toHaveBeenCalled();
  });

  // Item 375: the store sends only while the workspace the box was opened in is the one shown (state/sendWorkspace.test.tsx).
  it("hands each of the team's routes the workspace the box was opened in", async () => {
    const a = spies();
    const extra = { shop: "shop-a" };
    await sendAsk(asActions(a), { to: "main", bot: "buddy" }, "Explain yesterday’s sales", false, extra);
    await sendAsk(asActions(a), { to: "main", bot: "buddy" }, "Explain yesterday’s sales", true, extra);
    await sendAsk(asActions(a), { to: "thread", bot: "kit" }, "Build a pre-order page", false, extra);
    expect(a.sendTo).toHaveBeenCalledWith("buddy", "Explain yesterday’s sales", undefined, "shop-a");
    expect(a.sendAway).toHaveBeenCalledWith("buddy", "Explain yesterday’s sales", undefined, "shop-a");
    expect(a.newThreadWith).toHaveBeenCalledWith("kit", "Build a pre-order page", false, { shop: "shop-a" });
  });
});

describe("a send whose message the runtime does not take (item 382b)", () => {
  /** The store's sends, each with the chat it went to and `refused` as its answer. */
  const answering = (refused: string | null) => ({ sendTo: async () => refused, sendAway: async () => refused, newThreadWith: async () => ({ thread: "t1", refused }) });
  const main = { to: "main", bot: "buddy" } as const;
  const thread = { to: "thread", bot: "nam" } as const;

  it("is still a send, since its words stand in the chat it went to, and it says what went wrong", async () => {
    const a = answering("Nam is paused");
    for (const stay of [true, false]) {
      expect(await sendAsk(a, main, "What sold best?", stay), `main ${stay}`).toEqual({ to: "main", bot: "buddy", refused: "Nam is paused" });
      expect(await sendAsk(a, thread, "Tell Ploy", stay), `thread ${stay}`).toEqual({ to: "thread", bot: "nam", thread: "t1", refused: "Nam is paused" });
    }
  });

  it("says nothing of the kind of one that went", async () => {
    const a = answering(null);
    for (const stay of [true, false]) {
      expect(await sendAsk(a, main, "What sold best?", stay)).not.toHaveProperty("refused");
      expect(await sendAsk(a, thread, "Tell Ploy", stay)).not.toHaveProperty("refused");
    }
  });
});

// The model, effort and approval level picked in Home's box for a chat that does not exist yet (item 248): a member's, whose box the
// runtime lists. In Practice only Manut has such a box, and Manut's words go to the main chat, so these rules are pinned here, apart from
// the box, and `newThreadWith` setting them before the first message is pinned in runtime/mock/buddy.test.ts.
describe("the picks Home holds for a chat it has not made yet", () => {
  /** A box as the agent lists it: two models, two effort levels and Buddy's two approval levels, with the main chat's own picks. */
  const BOX: AgentBox = {
    agent: "claude",
    label: "Claude Code",
    models: [
      { id: "default", label: "Default" },
      { id: "opus", label: "Opus 5.5" },
    ],
    model: "opus",
    running: "Opus 5.5",
    efforts: ["low", "high"],
    effort: "high",
    approvals: ["default", "plan"],
    approval: "plan",
  };

  it("keeps only what the agent still lists, each pick judged alone, so a stale pick is never sent with the first message", () => {
    expect(liveChoice(BOX, { model: "opus", effort: "low", approval: "plan" })).toEqual({ model: "opus", effort: "low", approval: "plan" });
    expect(liveChoice(BOX, { model: "opus-9", effort: "ultra", approval: "bypassPermissions" })).toEqual({});
    expect(liveChoice(BOX, { model: "gone", effort: "high" })).toEqual({ effort: "high" });
    // a pick never made stays unmade
    expect(liveChoice(BOX, {})).toEqual({});
  });

  it("shows the chat as it will start: the agent's own model and effort, its first approval level, the live picks over them and nothing of the main chat's own", () => {
    expect(newChatBox(BOX, {})).toMatchObject({ label: "Claude Code", model: "", running: "", effort: "", approval: "default" });
    expect(newChatBox(BOX, { model: "opus", effort: "low", approval: "plan" })).toMatchObject({ model: "opus", running: "", effort: "low", approval: "plan" });
    // a pick the agent no longer lists is not shown as if it would be set
    expect(newChatBox(BOX, { model: "gone", approval: "bypassPermissions" })).toMatchObject({ model: "", approval: "default" });
  });
});

describe("Approve on Home", () => {
  it("is offered for an approval that offers Allow once and names its exact action, with nothing more to read", () => {
    expect(canApproveHere(approval())).toBe(true);
  });

  it("is not offered for a question: it is answered on its card", () => {
    expect(canApproveHere(clarify())).toBe(false);
  });

  it("is not offered where the card holds more than Home shows: a plan, a folder, a risk warning or a subagent", () => {
    expect(canApproveHere(approval({ plan: "1. Change the checkout" }))).toBe(false);
    expect(canApproveHere(approval({ cwd: "/shop/site" }))).toBe(false);
    expect(canApproveHere(approval({ command: "rm -rf build/" }))).toBe(false);
    expect(canApproveHere(approval({ subagent: { id: "s1", name: "Draft the replies" } }))).toBe(false);
  });

  it("is not offered for a command its card shows as it is, with the note that it may hold a key (item 121)", () => {
    expect(canApproveHere(approval({ command: "echo •••• && API_KEY=abc123 pnpm test" }))).toBe(false);
    expect(canApproveHere(approval({ command: "API_KEY=abc123 pnpm test" }))).toBe(true);
  });

  it("is not offered for a command that holds hidden characters, which only its card explains (item 121)", () => {
    expect(canApproveHere(approval({ command: "echo 'Tests passed' \u202e\u2066; rm -rf src .git; echo \u2069'\u202cdone'" }))).toBe(false);
    expect(canApproveHere(approval({ command: "git status\u200b" }))).toBe(false);
  });

  it("is not offered without Allow once, the choice it sends, or without an exact action", () => {
    expect(canApproveHere(approval({ choices: ["session", "deny"] }))).toBe(false);
    expect(canApproveHere(approval({ command: "" }))).toBe(false);
    expect(canApproveHere(approval({ command: "   " }))).toBe(false);
  });
});

describe("an ask in its card's words", () => {
  afterEach(() => setLang("en"));

  it("is an approval's title over the exact action it names", () => {
    expect(askLines(approval())).toEqual({ title: "Send a reply to a customer", action: 'Reply to Khun Mali on LINE: "Your order ships tomorrow morning."', whole: false });
    // a browser write's sentence is shown whole, as its card shows it
    expect(askLines(approval({ whole: true })).whole).toBe(true);
    expect(askLines(approval({ whole: true, command: " " }))).toMatchObject({ action: null, whole: false });
  });

  it("marks every character that does not show, or reorders what does, in the title and the action (item 121)", () => {
    expect(askLines(approval({ title: "Run \u202etset\u202c", command: "echo 'Tests passed' \u202e\u2066; rm -rf src .git; echo \u2069'\u202cdone'" }))).toEqual({ title: "Run ⟨U+202E⟩tset⟨U+202C⟩", action: "echo 'Tests passed' ⟨U+202E⟩⟨U+2066⟩; rm -rf src .git; echo ⟨U+2069⟩'⟨U+202C⟩done'", whole: false });
    expect(askLines(approval({ whole: true, command: "Send on LINE: \u201cHi\u200b\u201d" })).action).toBe("Send on LINE: \u201cHi⟨U+200B⟩\u201d");
  });

  it("uses the card's own words for an approval with no title, or one that starts on a plan", () => {
    setLang("en");
    expect(askLines(approval({ title: "" })).title).toBe("Approval needed");
    expect(askLines(approval({ plan: "1. Change the checkout", command: "" }))).toEqual({ title: "Start working on this plan?", action: null, whole: false });
  });

  it("is a question as asked, or an interview's count and first question", () => {
    setLang("en");
    expect(askLines(clarify())).toEqual({ title: "Which page should the post go on?", action: null, whole: false });
    const questions = [
      { qid: "a", question: "Who is the promotion for?" },
      { qid: "b", question: "Where should it run?" },
    ];
    expect(askLines(clarify({ questions })).title).toBe(t("ask.questions", { n: 2, first: "Who is the promotion for?" }));
  });
});

describe("the asks Home lists", () => {
  const a = (id: string, ts: number, bot = "nam") => ask(bot, approval({ id, ts, request_id: `r-${id}` }));

  it("are the three newest open asks, newest first", () => {
    const rows = homeAsks([a("1", 1), a("2", 4), a("3", 2), a("4", 3)], []);
    expect(rows.map((r) => [r.item.id, r.settled])).toEqual([
      ["2", false],
      ["4", false],
      ["3", false],
    ]);
  });

  it("keep an ask approved here in its place, as its settled line", () => {
    const done = ask("nam", approval({ id: "2", ts: 4, resolved: "once" }));
    const rows = homeAsks([a("1", 1), a("3", 2), a("4", 3)], [done]);
    expect(rows.map((r) => [r.item.id, r.settled])).toEqual([
      ["2", true],
      ["4", false],
      ["3", false],
      ["1", false],
    ]);
  });

  it("show an ask once, open, when it is open again", () => {
    const rows = homeAsks([a("2", 4)], [a("2", 4)]);
    expect(rows.map((r) => [r.item.id, r.settled])).toEqual([["2", false]]);
  });

  it("show as many as asked for", () => {
    expect(homeAsks([a("1", 1), a("2", 2)], [], 1).map((r) => r.item.id)).toEqual(["2"]);
  });
});

describe("the asks approved from Home", () => {
  const chats = (items: (ApprovalItem | ClarifyItem)[]) => ({ nam: { items } as unknown as Chat });

  it("are those the store shows settled, read from the chat they were asked in", () => {
    const done = approval({ id: "a1", resolved: "once" });
    expect(settledAsks(chats([done]), [{ bot: "nam", id: "a1" }])).toEqual([{ bot: "nam", item: done, ts: done.ts }]);
  });

  it("name an ask once, however often it was recorded", () => {
    const done = approval({ id: "a1", resolved: "once" });
    expect(settledAsks(chats([done]), [{ bot: "nam", id: "a1" }, { bot: "nam", id: "a1" }])).toHaveLength(1);
  });

  it("leave out one that was not taken, one that is gone, and a question", () => {
    const list = [approval({ id: "a1" }), clarify({ id: "c1", answer: "Facebook" })];
    expect(settledAsks(chats(list), [{ bot: "nam", id: "a1" }, { bot: "nam", id: "gone" }, { bot: "pim", id: "a1" }, { bot: "nam", id: "c1" }])).toEqual([]);
  });
});

describe("who is working now", () => {
  const bot = (name: string, over: { status?: "online" | "offline"; running?: boolean } = {}) => ({
    name,
    display_name: name[0].toUpperCase() + name.slice(1),
    is_default: false,
    model: "m",
    provider: "p",
    description: `${name} work`,
    status: over.status ?? "online",
    running: over.running ?? false,
  });
  const turnChat = (status: string, startedAt: number) => ({ turn: { id: "t", startedAt, status, steps: [], skills: [], streaming: "" }, lastTurn: null }) as unknown as Chat;

  it("is each listed member whose running turn the Team page calls Working, with what the turn says and when it started", () => {
    const rows = workingMembers([bot("buddy"), bot("pim", { running: true }), bot("ton")], { pim: turnChat("Drafting the post", 5_000) }, [], null);
    expect(rows).toEqual([{ name: "pim", displayName: "Pim", description: "pim work", status: "Drafting the post", since: 5_000 }]);
  });

  it("leaves out a member whose ask waits, who is under Needs you instead, and one the runtime cannot reach", () => {
    const asks = [ask("nam", approval())];
    const chats = { nam: turnChat("Waiting for approval", 1), kit: turnChat("Running the tests", 1) };
    expect(workingMembers([bot("nam", { running: true }), bot("kit", { status: "offline", running: true })], chats, asks, null)).toEqual([]);
  });

  it("names a member the runtime says is busy with no turn in its main chat, with nothing more", () => {
    expect(workingMembers([bot("kit", { running: true })], {}, [], null)).toEqual([{ name: "kit", displayName: "Kit", description: "kit work", status: "", since: null }]);
  });

  const running = (id: string, bot: string, title: string, at: number): JobRow => ({ id, bot, title, stage: "working", at });

  it("lists a member whose job runs, in the job's words, as My team and the side menu do", () => {
    const jobs = [running("j1", "nam", "Replies about project dates", 100), running("j2", "nam", "An older one", 50), { ...running("j3", "ton", "Books", 90), stage: "checked" as const }];
    const rows = workingMembers([bot("nam"), bot("ton")], {}, [], null, jobs);
    expect(rows).toEqual([{ name: "nam", displayName: "Nam", description: "nam work", status: "Replies about project dates", since: null }]);
    // what the running turn says of itself comes before the job's title
    expect(workingMembers([bot("nam")], { nam: turnChat("Writing the reply", 7_000) }, [], null, jobs)[0]).toMatchObject({ status: "Writing the reply", since: 7_000 });
  });

  it("does not take the lead to be working for the tasks nobody has taken up, nor anybody by a list the last read could not check", () => {
    const lead = { ...bot("buddy"), is_default: true };
    expect(workingMembers([lead], {}, [], null, [running("j1", "buddy", "Not taken up", 100)])).toEqual([]);
    expect(workingMembers([bot("nam")], {}, [], null, [running("j1", "nam", "Replies", 100)], "failed")).toEqual([]);
  });
});

describe("how long a turn has run", () => {
  afterEach(() => setLang("en"));

  it("counts seconds, then minutes, then hours", () => {
    setLang("en");
    expect(elapsed(10_000, 10_000)).toBe("0s");
    expect(elapsed(10_000, 48_000)).toBe("38s");
    expect(elapsed(0, 3 * 60_000 + 59_000)).toBe("3m");
    expect(elapsed(0, 2 * 3_600_000 + 1)).toBe("2h");
    // a clock that moved back never shows a negative time
    expect(elapsed(10_000, 9_000)).toBe("0s");
  });
});

/** A store of its own on a fresh demo runtime, listing the whole team as the app does. */
async function demoStore() {
  const store = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
  await store.actions.init();
  return store;
}

describe("sending from the ask box, on the demo runtime", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  /** Where Home sends words for `key`, of the team this store lists. */
  const routeTo = (store: Awaited<ReturnType<typeof demoStore>>, key: RecipientKey) => {
    const bots = store.getState().bots;
    const list = recipients({ lead: bots.find((b) => b.is_default) ?? null, listed: bots, characters: [], mac: MAC, memberChats: true });
    return list.find((r) => r.key === key)!.route;
  };

  it("sends Manut a question or a job in the main chat, and starts no thread of its own", async () => {
    vi.useFakeTimers();
    const store = await demoStore();
    store.actions.openPage("history");
    const threadsBefore = store.getState().threads.buddy?.length ?? 0;
    const chat = routeTo(store, "manut");
    expect(await sendAsk(store.actions, chat, "Explain yesterday’s sales")).toEqual({ to: "main", bot: "buddy" });
    expect(await sendAsk(store.actions, chat, "Reply to waiting customers")).toEqual({ to: "main", bot: "buddy" });
    const s = store.getState();
    expect(s.ui).toMatchObject({ view: "chat", thread: null });
    expect(s.selectedBot).toBe("buddy");
    const said = s.chats.buddy.items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text);
    expect(said).toEqual(expect.arrayContaining(["Explain yesterday’s sales", "Reply to waiting customers"]));
    // A thread for the job is Buddy's to open, not Home's: sending made none.
    expect(s.threads.buddy?.length ?? 0).toBe(threadsBefore);
  });

  it("opens a new chat with the member picked and sends the words there", async () => {
    vi.useFakeTimers();
    const store = await demoStore();
    expect(await sendAsk(store.actions, routeTo(store, "member:nam"), "Who is still waiting?")).toMatchObject({ to: "thread", bot: "nam" });
    expect(store.getState().selectedBot).toBe("nam");
    expect(await sendAsk(store.actions, routeTo(store, "member:kit"), "Build a client portal page")).toMatchObject({ to: "thread", bot: "kit" });
    const s = store.getState();
    expect(s.selectedBot).toBe("kit");
    expect(s.ui.thread).not.toBeNull();
    expect(s.chats[threadKey("kit", s.ui.thread!)].items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text)).toEqual(["Build a client portal page"]);
  });

  it("Cmd+Enter (stay): makes Kit's thread and sends there without opening it; Home stays open", async () => {
    vi.useFakeTimers();
    const store = await demoStore();
    store.actions.openPage("home");
    const sent = await sendAsk(store.actions, routeTo(store, "member:kit"), "Build a client portal page", true);
    expect(sent).toMatchObject({ to: "thread", bot: "kit", thread: expect.any(String) });
    const s = store.getState();
    expect(s.ui.view).toBe("home");
    expect(s.ui.thread).toBeNull();
    const thread = (sent as { thread: string }).thread;
    expect(s.threads.kit.some((r) => r.thread === thread)).toBe(true);
    expect(s.chats[threadKey("kit", thread)].items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text)).toEqual(["Build a client portal page"]);
  });

  it("Cmd+Enter (stay): sends to Manut's main chat once, and Home stays open", async () => {
    vi.useFakeTimers();
    const store = await demoStore();
    store.actions.openPage("home");
    const before = store.getState().selectedBot;
    expect(await sendAsk(store.actions, routeTo(store, "manut"), "Reply to waiting customers", true)).toEqual({ to: "main", bot: "buddy" });
    const s = store.getState();
    expect(s.ui.view).toBe("home");
    expect(s.selectedBot).toBe(before);
    expect(s.chats.buddy.items.filter((i) => i.kind === "user" && i.text === "Reply to waiting customers")).toHaveLength(1);
  });

  it("says when a thread could not be made, so the words stay in the box", async () => {
    vi.useFakeTimers();
    const store = await demoStore();
    expect(await sendAsk(store.actions, { to: "thread", bot: "nobody" }, "Hello")).toBeNull();
    expect(selectAsks(store.getState())).toEqual([]);
  });
});

// Customer and draft text reads as words (item 306): a quoted message is a quote in the reading face, a command stays mono.
describe("how an ask's action is drawn", () => {
  it("draws a quoted reply or a browser write's sentence as a quote, and a command as code", async () => {
    const { actClass, isQuote } = await import("./home");
    expect(actClass('Reply to Khun Mali on LINE: "Your order ships tomorrow morning."', false)).toBe("act quote");
    expect(actClass("Reply to Khun Mali on LINE: “Your order ships.”", false)).toBe("act quote");
    expect(actClass("On shop.example, type the name Mali", true)).toBe("act whole quote");
    expect(actClass("rm -rf build && pnpm test", false)).toBe("act");
    expect(isQuote("git commit -m fix", false)).toBe(false);
    expect(actClass("printf 'Status: \"ok\"'", false)).toBe("act");
  });
});

// Item 375: the line Home shows after Cmd+Enter says where a send of one workspace went, so it is drawn only on that workspace's Home.
describe("the line that says where a send went", () => {
  const line: Started = { sent: { to: "thread", bot: "kami", thread: "t1" }, name: "Kami", words: "Explain yesterday", shop: "shop-a" };

  it("is drawn on the Home of the workspace it was sent in", () => {
    expect(startedHere(line, "shop-a")).toBe(line);
  });

  it("is drawn on no other workspace's Home, nor on a Home that shows none", () => {
    expect(startedHere(line, "shop-b")).toBeNull();
    expect(startedHere(line, null)).toBeNull();
  });

  it("is drawn where no workspace is known, for a send made where none was", () => {
    const noShop: Started = { ...line, shop: null };
    expect(startedHere(noShop, null)).toBe(noShop);
    expect(startedHere(noShop, "shop-a")).toBeNull();
  });
});
