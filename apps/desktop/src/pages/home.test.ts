// Home's rules, apart from its markup: who can get what is typed in the ask box, where it goes for each and what each is started with, and what
// an ask is called on its card and in Home's list. The last tests send asks on the demo runtime, the way the ask box does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../i18n";
import type { AgentBox, Bot } from "../lib/protocol";
import { createStore, selectAsks, type Actions, type ApprovalItem, type ClarifyItem, type Refusal } from "../state/store";
import { threadKey } from "../threads/types";
import { MockHost, MockRuntime } from "../runtime/mock";
import {
  askInShort,
  askLines,
  elapsed,
  liveLevel,
  type MacKit,
  newChatBox,
  type Recipient,
  type RecipientKey,
  recipientOf,
  recipients,
  sendAsk,
  startedHere,
  startersOf,
  type Started,
  type StartLane,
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

/** Who can be asked on Home, for a team that takes a message for every member, each in a chat of its own, as Practice does. */
const askable = (over: Partial<Parameters<typeof recipients>[0]> = {}) =>
  recipients({ lead: MANUT, listed: [MANUT, NAM, TON, KIT], characters: [], mac: null, memberChats: true, ownChats: true, ...over });
const keys = (list: readonly Recipient[]) => list.map((r) => r.key);

describe("who can get what is typed on Home (item 382b)", () => {
  afterEach(() => setLang("en"));

  it("is Manut, then each member in the team's own order: their name, what they do, and where words for them go", () => {
    setLang("en");
    expect(askable()).toEqual([
      // whoever it is for, each thing asked is a chat of its own (item 383c4b)
      { key: "manut", name: "Manut", line: "Ask anything", face: { bot: "buddy" }, route: { to: "thread", bot: "buddy" } },
      { key: "member:nam", name: "Nam", line: "Customer messages", face: { bot: "nam" }, route: { to: "thread", bot: "nam" } },
      { key: "member:ton", name: "Ton", line: "Invoices", face: { bot: "ton" }, route: { to: "thread", bot: "ton" } },
      { key: "member:kit", name: "Kit", line: "Engineer", face: { bot: "kit" }, route: { to: "thread", bot: "kit" } },
    ]);
  });

  it("is Manut alone where a message goes to nobody else, as on Connected", () => {
    expect(keys(askable({ memberChats: false }))).toEqual(["manut"]);
  });

  // Item 383c4b: the box offers a file with the words, so what is asked goes only where both are taken.
  it("keeps Manut's words, and a character's, for his main chat where a chat of its own takes no file, as on a gateway of one's own", () => {
    const list = askable({ ownChats: false, characters: [LUNA] });
    const route = (key: RecipientKey) => list.find((r) => r.key === key)!.route;
    expect(route("manut")).toEqual({ to: "main", bot: "buddy" });
    expect(route("character:luna")).toEqual({ to: "main", bot: "buddy" });
    // a member's, which was always a chat of its own, is left as it was
    expect(route("member:nam")).toEqual({ to: "thread", bot: "nam" });
    // nothing else of the list goes by it
    const words = (all: readonly Recipient[]) => all.map(({ route: _to, ...rest }) => rest);
    expect(words(list)).toEqual(words(askable({ characters: [LUNA] })));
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

  it("has each character Manut can talk as, whose words go to a chat with Manut", () => {
    const list = askable({ characters: [LUNA], memberChats: false });
    expect(list.at(-1)).toEqual({ key: "character:luna", name: "Luna", line: "Social posts", face: { look: LUNA.look }, route: { to: "thread", bot: "buddy" } });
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
    // no files, no workspace named (the box names one, below), and no word that Manut may give the words out (the box says so, below)
    expect(a.sendTo).toHaveBeenCalledWith("buddy", "Explain yesterday’s sales", undefined, undefined, undefined);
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
    expect(a.sendTo).toHaveBeenCalledWith("buddy", "Explain yesterday’s sales", undefined, "shop-a", undefined);
    expect(a.sendAway).toHaveBeenCalledWith("buddy", "Explain yesterday’s sales", undefined, "shop-a", undefined);
    expect(a.newThreadWith).toHaveBeenCalledWith("kit", "Build a pre-order page", false, { shop: "shop-a" });
  });

  // The question about a job and "Something was wrong" are sent through the same function and say nothing of the kind, so it never adds the
  // word itself (canvas/JobCanvas.live.test.tsx, jobActions.test.ts).
  it("says on each of the team's routes that Manut may give the words out, when the box they were typed in says so (item 383c3c)", async () => {
    const a = spies();
    const words = "Write a post about our rain jackets";
    const extra = { shop: "shop-a", mayGive: true };
    await sendAsk(asActions(a), { to: "main", bot: "buddy" }, words, false, extra);
    await sendAsk(asActions(a), { to: "main", bot: "buddy" }, words, true, extra);
    await sendAsk(asActions(a), { to: "thread", bot: "buddy" }, words, false, extra);
    expect(a.sendTo.mock.calls).toEqual([["buddy", words, undefined, "shop-a", true]]);
    expect(a.sendAway.mock.calls).toEqual([["buddy", words, undefined, "shop-a", true]]);
    expect(a.newThreadWith.mock.calls).toEqual([["buddy", words, false, { shop: "shop-a", mayGive: true }]]);
  });
});

describe("a send whose message the runtime does not take (item 382b)", () => {
  /** The store's sends, each with the chat it went to and `refused` as its answer. */
  const answering = (refused: Refusal) => ({ sendTo: async () => refused, sendAway: async () => refused, newThreadWith: async () => ({ thread: "t1", refused }) });
  const main = { to: "main", bot: "buddy" } as const;
  const thread = { to: "thread", bot: "nam" } as const;

  it("is still a send, since its words stand in the chat it went to, and it says what went wrong, or that nobody knows whether it went (item 383c3b)", async () => {
    for (const refused of [{ error: "Nam is paused" }, { error: "No answer came back", unsure: true }] as const) {
      const a = answering(refused);
      for (const stay of [true, false]) {
        expect(await sendAsk(a, main, "What sold best?", stay), `main ${stay}`).toEqual({ to: "main", bot: "buddy", refused });
        expect(await sendAsk(a, thread, "Tell Ploy", stay), `thread ${stay}`).toEqual({ to: "thread", bot: "nam", thread: "t1", refused });
      }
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

// What Home's box shows of a chat that does not exist yet (items 248 and 383c4b): Manut's in Practice, the one member whose box a runtime
// lists. That a new chat then starts so is runtime/mock/buddy.test.ts's.
describe("the box of a chat Home has not made yet", () => {
  /** A box as the agent lists it: two models, two effort levels and two approval levels, with the main chat's own picks. */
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
    effortPicked: true,
    approvals: ["default", "plan"],
    approval: "plan",
  };

  it("has the model and the effort picked for Manut, as his main chat has them, and nothing of what that chat runs", () => {
    expect(newChatBox(BOX, undefined)).toMatchObject({ label: "Claude Code", model: "opus", effort: "high", effortPicked: true, running: "" });
    // with none picked, the agent's own: what the main chat happens to run is no pick
    const { effortPicked: _picked, ...unpicked } = BOX;
    expect(newChatBox({ ...unpicked, model: "" }, undefined)).toMatchObject({ model: "", running: "", effort: "" });
    expect(newChatBox({ ...unpicked, model: "" }, undefined)).not.toHaveProperty("effortPicked");
  });

  it("asks first unless a level is picked for this very chat, whatever the main chat's is", () => {
    expect(newChatBox(BOX, undefined).approval).toBe("default");
    expect(newChatBox({ ...BOX, approval: "default" }, "plan").approval).toBe("plan");
    // a level the agent no longer lists is not shown as if it would be set
    expect(newChatBox(BOX, "bypassPermissions").approval).toBe("default");
    // and an agent with no levels has none to say
    expect(newChatBox({ ...BOX, approvals: [] }, undefined).approval).toBe("");
  });

  it("sends the level with the first message only while the agent lists it, so a stale one is never sent", () => {
    expect(liveLevel(BOX, "plan")).toBe("plan");
    expect(liveLevel(BOX, "bypassPermissions")).toBeUndefined();
    // one never picked stays unpicked
    expect(liveLevel(BOX, undefined)).toBeUndefined();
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

describe("an ask in the few words Home's list has for it (item 382c)", () => {
  beforeEach(() => setLang("en"));
  const LINES = "Dear Mali,\nthe logo files are attached.";

  it("is what is asked and how it goes out, for an ask of the team, and never a part of the message", () => {
    const reply = approval({ command: `Reply to Mali by email: "${LINES}"`, words: LINES, how: "Reply to Mali by email" });
    expect(askInShort(reply)).toEqual({ title: "Send a reply to a customer", how: "Reply to Mali by email" });
    // the same where only its kind says that it is the team's, and where only its sentence says that it is somebody's words
    expect(askInShort(approval({ command: "email.send", approvalKind: "reply", copyText: LINES }))).toEqual({ title: "Send a reply to a customer", how: "" });
    expect(askInShort(approval({ command: `Reply to Mali by email: "${LINES}"` }))).toEqual({ title: "Send a reply to a customer", how: "" });
    expect(askInShort(approval({ command: `Send on LINE: "${LINES}"`, whole: true }))).toEqual({ title: "Send a reply to a customer", how: "" });
  });

  it("without a title, as the live service leaves most, is how it goes out, or what kind of act it is, and still no part of the message", () => {
    const untitled = (over: Partial<ApprovalItem>) => askInShort(approval({ title: "", command: `Send on LINE: "${LINES}"`, ...over }));
    expect(untitled({ title: " ", approvalKind: "reply", how: "Send on LINE" })).toEqual({ title: "Send on LINE", how: "" });
    expect(untitled({ approvalKind: "reply" })).toEqual({ title: "Customer reply", how: "" });
    expect(untitled({ words: LINES })).toEqual({ title: "Customer reply", how: "" });
    expect(untitled({ approvalKind: "public_post" })).toEqual({ title: "Public post", how: "" });
    expect(untitled({ approvalKind: "money" })).toEqual({ title: "Payment", how: "" });
    // one that says nothing of itself is the card's own words for it
    expect(untitled({ whole: true })).toEqual({ title: "Approval needed", how: "" });
  });

  it("is the command a coding agent wants to run, in the side menu's words", () => {
    expect(askInShort(approval({ title: "Run a command", command: "pnpm test", tool: { name: "Bash", kind: "command" } }))).toEqual({ title: "Allow `pnpm test`?", how: "" });
  });

  it("is the plan's own question for an ask that starts on one, whatever its command says", () => {
    expect(askInShort(approval({ title: "Plan", plan: "1. Change the checkout", command: "ExitPlanMode" }))).toEqual({ title: "Start working on this plan?", how: "" });
  });

  it("is what photos are wanted for, for an ask to read them", () => {
    const wants = { jobId: "j", folderPath: "/Users/owner/menu-photos", purpose: "Pick menu photo", durationMs: 60_000 };
    expect(askInShort(approval({ title: "Read photos", approvalKind: "photo_read", command: `photo_read:${JSON.stringify(wants)}` }))).toEqual({ title: "Pick menu photo", how: "" });
    // one that cannot be read says so much by its title, and never its raw words
    expect(askInShort(approval({ title: "Read photos", approvalKind: "photo_read", command: "photo_read:{broken" }))).toEqual({ title: "Read photos", how: "" });
  });

  it("is a question as asked, or an interview's count and first question", () => {
    expect(askInShort(clarify())).toEqual({ title: "Which page should the post go on?", how: "" });
    const questions = [
      { qid: "a", question: "Who is the promotion for?" },
      { qid: "b", question: "Where should it run?" },
    ];
    expect(askInShort(clarify({ questions })).title).toBe(t("ask.questions", { n: 2, first: "Who is the promotion for?" }));
  });

  it("masks a key and shows a character that does not show, whatever kind of ask it is", () => {
    const key = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789";
    // one that cannot be read has only its title to go by
    const photos = approval({ title: `Read photos with ${key}`, approvalKind: "photo_read", command: "photo_read:{broken" });
    for (const item of [approval({ title: `Use ${key}`, words: "Hi" }), approval({ title: "", how: `Reply with ${key}`, words: "Hi" }), approval({ command: `curl -H "x-api-key: ${key}" https://example.com`, tool: { name: "Bash", kind: "command" } }), clarify({ question: `Is ${key} yours?` }), photos]) {
      const { title, how } = askInShort(item);
      expect(title + how).not.toContain(key.slice(14));
      expect(title + how).toContain("••••");
    }
    expect(askInShort(approval({ title: "Run \u202etset", how: "By e\u200bmail", words: "Hi" }))).toEqual({ title: "Run ⟨U+202E⟩tset", how: "By e⟨U+200B⟩mail" });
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
  /** Where Home sends words for `key`, of the team this store lists; `ownChats`: whether a chat of its own takes a file. */
  const routeTo = (store: Awaited<ReturnType<typeof demoStore>>, key: RecipientKey, ownChats = true) => {
    const bots = store.getState().bots;
    const list = recipients({ lead: bots.find((b) => b.is_default) ?? null, listed: bots, characters: [], mac: MAC, memberChats: true, ownChats });
    return list.find((r) => r.key === key)!.route;
  };
  type Items = ReturnType<Awaited<ReturnType<typeof demoStore>>["getState"]>["chats"][string]["items"];
  const saidIn = (items: Items | undefined) => (items ?? []).filter((i) => i.kind === "user").map((i) => (i as { text: string }).text);

  it("starts a chat of its own for each thing asked of Manut, named by its words, and none of it is in his main chat (item 383c4b)", async () => {
    vi.useFakeTimers();
    const store = await demoStore();
    store.actions.openPage("home");
    const before = saidIn(store.getState().chats.buddy?.items);
    const asks = ["Explain yesterday’s sales", "Reply to waiting customers"];
    const threads: string[] = [];
    for (const words of asks) {
      const sent = await sendAsk(store.actions, routeTo(store, "manut"), words);
      expect(sent).toEqual({ to: "thread", bot: "buddy", thread: expect.any(String) });
      const { thread } = sent as { thread: string };
      threads.push(thread);
      // the chat is open, on those words alone
      const s = store.getState();
      expect(s.ui).toMatchObject({ view: "chat", thread });
      expect(s.selectedBot).toBe("buddy");
      expect(saidIn(s.chats[threadKey("buddy", thread)].items)).toEqual([words]);
      expect(s.threads.buddy.find((r) => r.thread === thread)?.title).toBe(words);
    }
    expect(new Set(threads).size).toBe(2);
    expect(saidIn(store.getState().chats.buddy?.items)).toEqual(before);
  });

  it("sends Manut a question or a job in the main chat where a chat of its own takes no file, and starts no thread of its own", async () => {
    vi.useFakeTimers();
    const store = await demoStore();
    store.actions.openPage("history");
    const threadsBefore = store.getState().threads.buddy?.length ?? 0;
    const chat = routeTo(store, "manut", false);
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

  it("Cmd+Enter (stay): starts Manut's chat with the words and leaves Home open", async () => {
    vi.useFakeTimers();
    const store = await demoStore();
    store.actions.openPage("home");
    const before = store.getState().selectedBot;
    const sent = await sendAsk(store.actions, routeTo(store, "manut"), "Reply to waiting customers", true);
    expect(sent).toEqual({ to: "thread", bot: "buddy", thread: expect.any(String) });
    const s = store.getState();
    expect(s.ui).toMatchObject({ view: "home", thread: null });
    expect(s.selectedBot).toBe(before);
    expect(saidIn(s.chats[threadKey("buddy", (sent as { thread: string }).thread)].items)).toEqual(["Reply to waiting customers"]);
  });

  it("Cmd+Enter (stay): sends to Manut's main chat once where that is where his words go, and Home stays open", async () => {
    vi.useFakeTimers();
    const store = await demoStore();
    store.actions.openPage("home");
    const before = store.getState().selectedBot;
    expect(await sendAsk(store.actions, routeTo(store, "manut", false), "Reply to waiting customers", true)).toEqual({ to: "main", bot: "buddy" });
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
