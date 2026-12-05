// Home, drawn with react-dom/server as smoke.test.tsx draws the first screen. The view is drawn from the data it is
// given; the last tests build its rows from the app's own store on the demo runtime, approve from Home and look first.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang } from "../i18n";
import { clearDrafts, setDraft } from "../app/drafts";
import type { AgentBox } from "../lib/protocol";
import { createStore, getStore, selectAsks, type ApprovalItem } from "../state/store";
import { MockHost, MockRuntime } from "../runtime/mock";
import { APPROVAL_SEED, CLARIFY_SEED } from "../runtime/mock/seed";
import { settleApproval } from "../chat/cards/respond";
import { holdAsks, resetAskDisplay } from "../windows/askDisplay";
import { HomeView, needsYouRows, workingRows, type HomeAskRow, type HomeViewProps, type WorkingRow } from "./HomePage";
import { HomeBox, type HomeBoxProps } from "./HomeBox";
import { DraftsView, draftWords, type DraftRow } from "./HomeDrafts";
import { HOME_BOX } from "./home";

/** The text a person would read: tags and attribute values removed, entities decoded where tests compare them. */
const words = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
const count = (html: string, needle: string) => html.split(needle).length - 1;
const noop = () => {};

const need = (over: Partial<HomeAskRow> = {}): HomeAskRow => ({
  key: "nam:a1",
  title: "Send a reply to a customer",
  action: 'Reply to Khun Mali on LINE: "Your order ships tomorrow morning."',
  who: "Nam",
  age: "3m",
  face: null,
  settled: null,
  look: noop,
  ...over,
});
const worker = (over: Partial<WorkingRow> = {}): WorkingRow => ({
  name: "pim",
  displayName: "Pim",
  description: "Content",
  status: "Drafting the post",
  elapsed: "38s",
  open: noop,
  ...over,
});

function draw(over: Partial<HomeViewProps> = {}) {
  setLang("en");
  return renderToString(
    <HomeView
      mode="chat"
      modes={["chat", "make"]}
      box={<div data-testid="the-box" />}
      onMode={noop}
      onChip={noop}
      asks={[]}
      waiting={0}
      onSeeAll={noop}
      working={[]}
      onSeeTeam={noop}
      {...over}
    />,
  );
}

describe("Home's ask box", () => {
  it("is the canvas's: the brand with the mode's word, the mode at the top left, and the ask box under the brand, over the suggestions", () => {
    const html = draw();
    const text = words(html);
    expect(html).toContain('data-testid="page-home"');
    expect(html).toMatch(/<h1[^>]*>Home<\/h1>/);
    expect(text).toContain("Manut AI chat");
    // the mode at the top left, as ChatGPT names its model there: the brand and the mode in use, a menu behind it
    expect(html).toMatch(/aria-haspopup="menu"[^>]*aria-expanded="false"[^>]*aria-label="Mode: Chat. Change the mode"[^>]*data-testid="home-mode-pick"/);
    expect(html).toMatch(/data-testid="home-mode-now"[^>]*>Chat</);
    // the title stays for screen readers
    expect(html).toMatch(/<h1[^>]*class="vh"[^>]*>Home<\/h1>/);
    // the box is the one the page is given, in the brand's column and before the suggestions
    expect(html).toMatch(/<div class="lockup">.*?<\/div><div data-testid="the-box"><\/div><div class="wide sugg">/s);
    // the old form, with a text field of its own, is gone
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<input");
  });

  it("names the shop under the brand once the first-run setup took its name, and nothing before", () => {
    const html = draw({ shop: "Baan Mali" });
    expect(html).toMatch(/<div class="lockup">.*?<\/div><p class="for" data-testid="home-shop">For Baan Mali<\/p>/s);
    expect(draw()).not.toContain('data-testid="home-shop"');
    expect(draw({ shop: "" })).not.toContain('data-testid="home-shop"');
  });

  it("says each mode's words and suggests the mode's four jobs", () => {
    const chat = draw({ mode: "chat" });
    expect(words(chat)).toContain("Manut AI chat");
    // the suggestions' title, which also names the box (HomeBox): a question or a job, since Chat is the canvas's Chat and
    // Team made one
    expect(words(chat)).toContain("Ask Manut, or give the team a job");
    expect(words(chat)).toMatch(/Reply to waiting customers Explain yesterday’s sales Draft a 12.12 post Set a routine/);
    expect(count(chat, 'data-testid="home-chip"')).toBe(4);
    const make = draw({ mode: "make" });
    expect(words(make)).toContain("Manut AI make");
    expect(words(make)).toMatch(/Ask Manut to make something Build a pre-order page Fix the stock sync Make a booking form Add PromptPay to checkout/);
    expect(count(make, 'data-testid="home-chip"')).toBe(4);
  });

  it("after a send that stayed on Home, one quiet line under the box says where it went, with Open (item 95)", () => {
    const open = vi.fn();
    const html = draw({ started: { name: "Manut", words: "Translate a message", open } });
    // under the box, over the suggestions
    expect(html).toMatch(/<div data-testid="the-box"><\/div><p class="started mo-rise" role="status" data-testid="home-started">/);
    expect(words(html)).toContain("Sent to Manut: Translate a message Open");
    expect(html).toMatch(/<button type="button" class="lk" data-testid="home-started-open">Open<\/button>/);
    expect(draw()).not.toContain('data-testid="home-started"');
  });

  it("offers only the modes it is given", () => {
    const html = draw({ modes: ["chat"] });
    expect(html).not.toContain('data-testid="home-mode-make"');
  });

  it("leaves out what the runtime has no data or setting for: the budget, the quick links, Updates and Careful", () => {
    const html = draw();
    const text = words(html);
    expect(html).not.toContain("฿");
    expect(html).not.toContain("planp");
    for (const w of ["Sales", "Content", "Books", "Stock", "Updates", "Careful", "Routines"]) expect(text, w).not.toContain(w);
  });

  it("shows Automations with how many jobs there are, only when the runtime has them", () => {
    expect(draw()).not.toContain('data-testid="home-automations"');
    const html = draw({ automations: { count: 5, open: noop } });
    expect(html).toContain('data-testid="home-automations"');
    expect(words(html)).toMatch(/Routines 5/);
    expect(words(draw({ automations: { count: 0, open: noop } }))).not.toMatch(/Routines 0/);
  });
});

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
/** The opening tag of the element with this test id, to read its attributes. */
const tagOf = (html: string, testid: string) => new RegExp(`<[a-z]+ [^>]*data-testid="${testid}"[^>]*>`).exec(html)?.[0] ?? "";

describe("Home's ask box is the chat's own box (item 248)", () => {
  const MAIN = { to: "main", bot: "buddy" } as const;
  const NEW = { to: "thread", bot: "buddy" } as const;
  const drawBox = (over: Partial<HomeBoxProps> = {}) => {
    setLang("en");
    return renderToString(createElement(HomeBox, { mode: "chat", route: MAIN, after: "open", onSent: noop, ...over }));
  };
  afterEach(() => {
    clearDrafts();
    getStore().dispatch({ type: "agentBox", key: "buddy", box: null });
  });

  it("is the Composer every chat draws: its field named for the mode, the + for files, and Send that waits for words", () => {
    const html = drawBox();
    expect(html).toContain('data-testid="home-box"');
    const field = tagOf(html, "composer");
    expect(field).toMatch(/^<textarea/);
    expect(field).toContain('placeholder="Ask anything or give the team a job, in Thai or English"');
    expect(field).toContain('aria-label="Ask Manut, or give the team a job"');
    // the + is there because a message from Home takes files as a chat's does
    expect(html).toContain('data-testid="attach"');
    expect(tagOf(html, "send")).toContain('disabled=""');
    // the microphone is not Home's
    expect(html).not.toContain('data-testid="voice-mic"');
    // and no second field of the old kind
    expect(html).not.toContain("home-ask");
    expect(html).not.toContain("<input type=\"text\"");
  });

  it("says each mode's words in its box", () => {
    expect(tagOf(drawBox(), "composer")).toContain('placeholder="Ask anything or give the team a job, in Thai or English"');
    const make = drawBox({ mode: "make", route: { to: "thread", bot: "kit" } });
    expect(tagOf(make, "composer")).toContain('placeholder="What should Manut make?"');
    expect(tagOf(make, "composer")).toContain('aria-label="Ask Manut to make something"');
  });

  it("holds what was typed in it as any chat's box does (kept under its own key), and Send goes once there is someone to take it", () => {
    setDraft(HOME_BOX, "Reply to waiting customers");
    const html = drawBox();
    expect(html).toContain(">Reply to waiting customers</textarea>");
    expect(tagOf(html, "send")).not.toContain("disabled");
    // nobody to take the ask: the box keeps the words and Send waits
    const alone = drawBox({ route: null });
    expect(alone).toContain(">Reply to waiting customers</textarea>");
    expect(tagOf(alone, "send")).toContain('disabled=""');
  });

  it("Send's tooltip says what it does here, and what Cmd+Enter does instead", () => {
    expect(tagOf(drawBox(), "send")).toMatch(/title="Send and open the chat \((⌘|Ctrl\+)Enter sends and stays here\)"/);
    expect(tagOf(drawBox({ after: "stay" }), "send")).toMatch(/title="Send and stay here \((⌘|Ctrl\+)Enter sends and opens the chat\)"/);
  });

  // Item 251f: Make on Connected starts a lane on this Mac, and the person is told so before they press Send.
  const LANE = { to: "lane", mac: { agent: "claude", agentWord: "Claude Code", folder: "/Users/mali/baanmali-preorder", account: "" } } as const;

  it("Send's tooltip says where a Make goes when it starts a lane on this Mac, and says nothing of Cmd+Enter, which a lane ignores", () => {
    const send = tagOf(drawBox({ mode: "make", route: LANE }), "send");
    expect(send).toMatch(/title="Start a lane in baanmali-preorder with Claude Code on this Mac and open it"/);
    expect(send).not.toMatch(/Enter sends/);
    // the lane's words win over Settings' stay, and a team's route keeps the two tooltips above
    expect(tagOf(drawBox({ mode: "make", route: LANE, after: "stay" }), "send")).toContain("Start a lane in baanmali-preorder");
    expect(drawBox({ mode: "make", route: { to: "thread", bot: "kit" } })).not.toContain("Start a lane");
  });

  it("offers no + and no member's controls for a lane, which starts with words alone and is no member's chat", () => {
    getStore().dispatch({ type: "agentBox", key: "buddy", box: BOX });
    const html = drawBox({ mode: "make", route: LANE });
    expect(html).not.toContain('data-testid="attach"');
    expect(html).not.toContain('data-testid="model-pill"');
  });

  it("says where a lane goes in every language, with the folder and the agent in the words", () => {
    for (const lang of ["ja", "ko", "zh"] as const) {
      setLang(lang);
      const send = tagOf(renderToString(createElement(HomeBox, { mode: "make", route: LANE, after: "open", onSent: noop })), "send");
      expect(send, lang).toMatch(/title="[^"]*baanmali-preorder[^"]*Claude Code[^"]*"|title="[^"]*Claude Code[^"]*baanmali-preorder[^"]*"/);
      expect(send, lang).not.toContain("Start a lane");
      expect(send, lang).not.toContain("{folder}");
    }
    setLang("en");
  });

  it("is Home's own box for no chat: its key is `home`, which Drafts writes as Home", () => {
    expect(HOME_BOX).toBe("home");
  });

  it("carries Manut's model and approval level when the runtime lists them: the main chat as it stands, a new thread as it will start", () => {
    getStore().dispatch({ type: "agentBox", key: "buddy", box: BOX });
    const main = drawBox();
    expect(main).toMatch(/data-testid="model-label"[^>]*>Opus 5.5</);
    expect(tagOf(main, "box-approval")).toContain("Plan");
    // a new thread starts at the agent's own model and effort and at its first level, not at the main chat's picks
    const fresh = drawBox({ mode: "chat", route: NEW });
    expect(fresh).toMatch(/data-testid="model-label"[^>]*>Claude Code</);
    expect(fresh).not.toContain("Opus 5.5");
    expect(fresh).not.toContain('data-testid="reasoning-label"');
    expect(tagOf(fresh, "box-approval")).not.toContain("Plan");
  });

  it("offers a folder and a teammate to name, with Manut's box as a chat with Manut does, and none where no agent of the person's answers", () => {
    getStore().dispatch({ type: "agentBox", key: "buddy", box: BOX });
    expect(tagOf(drawBox(), "attach")).toContain('aria-label="Add context"');
    expect(tagOf(drawBox({ mode: "make", route: { to: "thread", bot: "kit" } }), "attach")).not.toContain('aria-label="Add context"');
    expect(drawBox({ mode: "make", route: { to: "thread", bot: "kit" } })).not.toContain('data-testid="model-pill"');
  });

  it("is the same component, not a copy: Home draws the Composer and declares no field of its own", () => {
    const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
    expect(read("./HomeBox.tsx")).toMatch(/import \{ Composer \} from "\.\.\/chat\/parts\/Composer"/);
    expect(read("./HomeBox.tsx")).toContain("<Composer");
    for (const file of ["./HomeBox.tsx", "./HomePage.tsx"]) expect(read(file), file).not.toMatch(/<(input|textarea)\b/);
  });
});

describe("Home's Needs you", () => {
  it("lists each ask in its card's words, with who asks and how long ago, Look first on each and Approve only where offered", () => {
    const html = draw({
      waiting: 4,
      asks: [
        need({ key: "nam:a1", approve: noop }),
        need({ key: "pim:c1", title: "Which page should the post go on?", action: null, who: "Pim", age: "now" }),
      ],
    });
    const text = words(html);
    expect(count(html, 'data-testid="home-need"')).toBe(2);
    expect(text).toContain("Send a reply to a customer");
    // the exact action, as the card shows it
    expect(html).toContain('<code class="act">Reply to Khun Mali on LINE: &quot;Your order ships tomorrow morning.&quot;</code>');
    expect(text).toContain("Which page should the post go on?");
    expect(text).toMatch(/Nam · 3m/);
    expect(text).toMatch(/Pim · now/);
    expect(count(html, 'data-testid="home-approve"')).toBe(1);
    expect(count(html, 'data-testid="home-look"')).toBe(2);
    expect(text).toContain("Approve");
    expect(text).toContain("Look first");
    // the count of every open ask, and the way to them all
    expect(html).toMatch(/data-testid="home-see-all"[^>]*>See all 4</);
    expect(text).not.toContain("Nothing needs you yet");
  });

  it("turns an ask approved here into its settled line, in its place", () => {
    const html = draw({ waiting: 1, asks: [need({ key: "nam:a1", settled: "Allowed once" }), need({ key: "pim:a2", title: "Post the weekend sale" })] });
    const text = words(html);
    expect(count(html, 'data-testid="home-settled"')).toBe(1);
    expect(html).toMatch(/data-testid="home-settled"[^>]*>.*Allowed once/);
    expect(text.indexOf("Allowed once")).toBeLessThan(text.indexOf("Post the weekend sale"));
    expect(count(html, 'data-testid="home-need"')).toBe(1);
  });

  it("says why an approval was not taken, on its row", () => {
    expect(words(draw({ waiting: 1, asks: [need({ approve: noop, error: "offline" })] }))).toContain("Not sent · offline");
  });

  it("holds the row's buttons while its approval is on its way", () => {
    expect(draw({ waiting: 1, asks: [need({ approve: noop, busy: true })] })).toMatch(/<button[^>]*disabled=""[^>]*data-testid="home-approve"/);
  });

  it("says nothing waits, in the canvas's words, when no ask is open", () => {
    const html = draw();
    const text = words(html);
    expect(text).toContain("Needs you Nothing waiting");
    expect(text).toContain("Nothing needs you yet");
    expect(text).toContain("When the team wants to send, post or pay, the request waits here for your approval.");
    expect(html).not.toContain('data-testid="home-see-all"');
  });
});

describe("Home's Working now", () => {
  it("lists each member at work with what the turn says and for how long, and leads to the team", () => {
    const html = draw({ working: [worker(), worker({ name: "nam", displayName: "Nam", description: "Sales chat", status: "", elapsed: null })] });
    const text = words(html);
    expect(count(html, 'data-testid="home-worker"')).toBe(2);
    expect(text).toMatch(/Pim Content Drafting the post 38s/);
    // a turn that says nothing yet reads as Working
    expect(text).toMatch(/Nam Sales chat Working/);
    expect(html).toMatch(/data-testid="home-see-team"[^>]*>See the team</);
    expect(count(html, 'class="ui-av"')).toBe(2);
  });

  it("says nothing is running while nobody works", () => {
    const text = words(draw());
    expect(text).toContain("Working now See the team");
    expect(text).toContain("Nothing is running right now.");
  });
});

/** A store of its own on a fresh demo runtime, listing the whole team as the app does. */
async function demoStore() {
  const store = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
  await store.actions.init();
  return store;
}

describe("Home on the demo runtime", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("lists Nam's real ask with its exact action, offers Approve beside Look first, and Look first opens Nam's chat on it", async () => {
    vi.useFakeTimers();
    setLang("en");
    const store = await demoStore();
    await store.actions.selectBot("nam");
    const sent = store.actions.send("/approve");
    await vi.advanceTimersByTimeAsync(2_000);
    await sent;
    const [ask] = selectAsks(store.getState());
    const approved: string[] = [];
    const rows = needsYouRows(store.getSnapshot(), [], {}, Date.now(), (a) => approved.push(a.item.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ title: APPROVAL_SEED.title, action: APPROVAL_SEED.command, who: "Nam", settled: null });
    // Approve hands the ask to the page, which settles it through the card's own path
    rows[0].approve!();
    expect(approved).toEqual([ask.item.id]);
    store.actions.openPage("home");
    rows[0].look();
    await vi.advanceTimersByTimeAsync(10);
    expect(store.getState().ui).toMatchObject({ view: "chat", thread: null, focusAsk: { bot: "nam", id: ask.item.id } });
    expect(store.getState().selectedBot).toBe("nam");
  });

  it("offers no Approve for an ask whose lane another window holds, keeps its one row with Look first, and the press that still arrives settles nothing", async () => {
    vi.useFakeTimers();
    setLang("en");
    const store = await demoStore();
    await store.actions.selectBot("nam");
    const sent = store.actions.send("/approve");
    await vi.advanceTimersByTimeAsync(2_000);
    await sent;
    const [ask] = selectAsks(store.getState());
    const reached = vi.spyOn(store.actions, "respondApproval");
    const release = holdAsks("nam");
    try {
      // by the app's own display state, and by a display a test names
      for (const rows of [needsYouRows(store.getSnapshot(), [], {}, Date.now(), noop), needsYouRows(store.getSnapshot(), [], {}, Date.now(), noop, () => "elsewhere")]) {
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ title: APPROVAL_SEED.title, who: "Nam" });
        expect(rows[0].approve).toBeUndefined();
        expect(typeof rows[0].look).toBe("function");
      }
      // a press made from a row drawn before the lane moved is refused at the settlement entry, which sends nothing
      expect(await settleApproval(store, "nam", ask.item as ApprovalItem, "once", undefined, { from: "home" })).toBe("Answer this in the other window");
      expect(reached).not.toHaveBeenCalled();
    } finally {
      release();
    }
    // the lane came back: the row offers Approve again
    expect(needsYouRows(store.getSnapshot(), [], {}, Date.now(), noop)[0].approve).toBeTypeOf("function");
    resetAskDisplay();
  });

  it("shows an approval settled here as its settled line, and a question with Look first only", async () => {
    vi.useFakeTimers();
    setLang("en");
    const store = await demoStore();
    await store.actions.selectBot("nam");
    const a = store.actions.send("/approve");
    await vi.advanceTimersByTimeAsync(2_000);
    await a;
    await store.actions.selectBot("pim");
    const q = store.actions.send("/clarify");
    await vi.advanceTimersByTimeAsync(2_000);
    await q;
    const approval = selectAsks(store.getState()).find((x) => x.bot === "nam")!;
    expect(await settleApproval(store, "nam", approval.item as ApprovalItem, "once")).toBeNull();
    const rows = needsYouRows(store.getSnapshot(), [{ bot: "nam", id: approval.item.id }], {}, Date.now(), noop);
    expect(rows.map((r) => [r.who, r.settled, !!r.approve])).toEqual([
      ["Pim", null, false],
      ["Nam", "Allowed once", false],
    ]);
    expect(rows[0].title).toBe(CLARIFY_SEED.question);
    const html = draw({ asks: rows, waiting: selectAsks(store.getState()).length });
    expect(words(html)).toMatch(/Allowed once/);
    expect(html).toMatch(/data-testid="home-see-all"[^>]*>See all 1</);
  });

  it("lists a member whose turn runs under Working now, with what the turn says, and the row opens their chat", async () => {
    vi.useFakeTimers();
    setLang("en");
    const store = await demoStore();
    await store.actions.selectBot("pim");
    const sent = store.actions.send("Draft the weekend post");
    await vi.advanceTimersByTimeAsync(100);
    await sent;
    const rows = workingRows(store.getSnapshot(), Date.now());
    expect(rows.map((r) => [r.displayName, r.description, r.status])).toEqual([["Pim", "Content", "Looking into it…"]]);
    expect(rows[0].elapsed).toBe("0s");
    store.actions.openPage("home");
    rows[0].open();
    expect(store.getState().ui.view).toBe("chat");
    expect(store.getState().selectedBot).toBe("pim");
    // once the turn ends, nobody is working
    await vi.advanceTimersByTimeAsync(3_000);
    expect(workingRows(store.getSnapshot(), Date.now())).toEqual([]);
  });
});

describe("Drafts at the top of Home (item 95)", () => {
  const row = (over: Partial<DraftRow> = {}): DraftRow => ({
    id: "d1",
    words: "Plan the 12.12 sale",
    meta: "From Home · 3m",
    back: noop,
    backTo: "Home",
    places: [{ key: "nam", label: "Nam's chat", pick: noop }],
    remove: noop,
    ...over,
  });
  const drawDrafts = (rows: DraftRow[], dropped: string | null = null) => {
    setLang("en");
    return renderToString(<DraftsView rows={rows} dropped={dropped} onUndo={noop} />);
  };

  it("draws nothing without drafts, and a band over the rows with them, each with Move to and ×", () => {
    expect(drawDrafts([])).toBe("");
    const html = drawDrafts([row(), row({ id: "d2", words: "Reply to Khun Mali", meta: "1 file · From Kami · now" })]);
    expect(html).toMatch(/role="region" aria-labelledby="home-drafts-h" data-testid="home-drafts"/);
    expect(words(html)).toContain("Drafts 2 of 5");
    expect(count(html, 'data-testid="home-draft"')).toBe(2);
    expect(words(html)).toContain("Reply to Khun Mali 1 file · From Kami · now");
    expect(html).toMatch(/title="Put it back into Home"/);
    expect(count(html, 'data-testid="home-draft-move"')).toBe(2);
    expect(html).toMatch(/aria-label="Delete the draft “Plan the 12.12 sale”"/);
  });

  it("says which draft went when a sixth let the oldest go, with Undo", () => {
    const html = drawDrafts([row()], "the oldest one");
    expect(words(html)).toContain("Drafts keeps 5, so the oldest went: the oldest one Undo");
    expect(html).toMatch(/role="status" data-testid="home-draft-dropped"/);
  });

  it("puts a draft's first line with words on one line, cut where a row would cut it", () => {
    expect(draftWords("\n\n  first   line \nsecond")).toBe("first line");
    expect(draftWords("x".repeat(100))).toHaveLength(90);
  });
});
