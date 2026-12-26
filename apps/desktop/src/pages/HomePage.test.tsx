// Home, drawn with react-dom/server as smoke.test.tsx draws the first screen. The view is drawn from the data it is
// given; the last tests build its rows from the app's own store on the demo runtime, approve from Home and look first.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang } from "../i18n";
import { clearDrafts, setDraft } from "../app/drafts";
import type { AgentBox, Bot } from "../lib/protocol";
import { createStore, getStore, selectAsks, type ApprovalItem } from "../state/store";
import { MockHost, MockRuntime } from "../runtime/mock";
import { APPROVAL_SEED, CLARIFY_SEED } from "../runtime/mock/seed";
import { settleApproval } from "../chat/cards/respond";
import { holdAsks, resetAskDisplay } from "../windows/askDisplay";
import { HomeView, needsYouRows, workingRows, type HomeAskRow, type HomeViewProps, type WorkingRow } from "./HomePage";
import { HomeBox, type HomeBoxProps } from "./HomeBox";
import { DraftsView, draftWords, type DraftRow } from "./HomeDrafts";
import { HOME_BOX } from "./home";
import { withoutTags } from "../withoutTags";

/** The text a person would read: tags and attribute values removed, entities decoded where tests compare them. */
const words = (html: string) =>
  withoutTags(html)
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

const CHAT_CARDS = ["Reply to waiting customers", "Explain yesterday’s sales", "Draft a 12.12 post"];

function draw(over: Partial<HomeViewProps> = {}) {
  setLang("en");
  return renderToString(
    <HomeView
      greeting="Afternoon, Fronk."
      mode="chat"
      modes={["chat", "make"]}
      kit="Kit"
      box={<div data-testid="the-box" />}
      onMode={noop}
      starters={CHAT_CARDS}
      onStarter={noop}
      asks={[]}
      waiting={0}
      onSeeAll={noop}
      working={[]}
      onSeeTeam={noop}
      {...over}
    />,
  );
}

describe("the new-chat screen (item 324)", () => {
  it("is one column: the greeting as the page's h1, the strip, the box, then three starter cards, and no top bar", () => {
    const html = draw();
    expect(html).toContain('data-testid="page-home"');
    expect(html).toMatch(/<section class="mpage nc-page" aria-labelledby="page-home-title" data-testid="page-home">/);
    expect(html).toMatch(/<h1 id="page-home-title" class="nc-hi" data-testid="nc-greeting">Afternoon, Fronk\.<\/h1>/);
    // the order the flow gives, which is the Tab order too: strip, box, cards
    const at = (needle: string) => html.indexOf(needle);
    expect(at('data-testid="nc-greeting"')).toBeLessThan(at('data-testid="nc-strip"'));
    expect(at('data-testid="nc-strip"')).toBeLessThan(at('data-testid="the-box"'));
    expect(at('data-testid="the-box"')).toBeLessThan(at('data-testid="nc-starters"'));
    // no top bar, no lockup, no mode menu at the top left, no Automations button: the menu has those now
    for (const gone of ['class="top"', "lockup", "home-mode-pick", "home-automations", "home-chip"]) expect(html, gone).not.toContain(gone);
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<input");
  });

  it("runs the team's news on after the greeting, which stays the page's heading alone, and keeps the news's room (item 382a)", () => {
    const news = <p data-testid="the-news"> Everyone is free.</p>;
    const html = draw({ news });
    expect(html).toMatch(/<div class="nc-say" data-room="true"><h1 [^>]*>Afternoon, Fronk\.<\/h1><p data-testid="the-news"> Everyone is free\.<\/p><\/div>/);
    expect(words(html)).toContain("Afternoon, Fronk. Everyone is free.");
    // no news yet, as on the first chat's hello: no empty room under the greeting
    expect(draw()).toMatch(/<div class="nc-say"><h1 /);
    // a helper is told a few words at the most, and whose shop it is right under them
    expect(draw({ news, helped: { name: "Noi Photography", owner: "Noi" } })).toMatch(/<div class="nc-say"><h1 /);
  });

  it("repeats none of the side menu's ways: no mark, no tabs, no workspace's name (item 382a)", () => {
    const html = draw({ news: <p />, asks: [need()], waiting: 1, working: [worker()], recent: [] });
    for (const gone of ["nc-mark", "hc-surface", "home-destinations", "dest-chat", "home-current-shop", "home-returning", "home-empty-starter"]) expect(html, gone).not.toContain(gone);
  });

  it("draws the strip as a radio group, Chat and Make with Kit, the mode in use checked", () => {
    const html = draw();
    expect(html).toMatch(/class="ui-modes k-seg nc-strip" role="radiogroup" aria-label="What this chat is for" data-testid="nc-strip"/);
    expect(html).toMatch(/role="radio" aria-checked="true" class="ui-mode">Chat</);
    expect(html).toMatch(/role="radio" aria-checked="false" class="ui-mode">Make with Kit</);
    expect(draw({ mode: "make" })).toMatch(/aria-checked="true" class="ui-mode">Make with Kit</);
    // Kit is named as the team calls Kit
    expect(words(draw({ kit: "Kiet" }))).toContain("Make with Kiet");
  });

  it("shows no strip while the team can take only Chat", () => {
    expect(draw({ modes: ["chat"] })).not.toContain('data-testid="nc-strip"');
  });

  it("offers three starter cards, each a button read as a starter, and draws none when there are none", () => {
    const html = draw();
    expect(count(html, 'data-testid="nc-starter"')).toBe(3);
    expect(html).toMatch(/role="group" aria-label="Starters" data-testid="nc-starters"/);
    expect(html).toContain('aria-label="Starter: Reply to waiting customers"');
    expect(words(html)).toMatch(/Reply to waiting customers Explain yesterday’s sales Draft a 12.12 post/);
    // the flow's Error: cards that could not be written are simply not shown, and the box stays
    const none = draw({ starters: null });
    expect(none).not.toContain("nc-starters");
    expect(none).toContain('data-testid="the-box"');
  });

  it("draws three skeleton cards while the cards are written (the flow's Loading), with the box already there", () => {
    const html = draw({ starters: "loading" });
    expect(html).toMatch(/aria-busy="true" data-testid="nc-starters"/);
    expect(count(html, "nc-card-skel")).toBe(3);
    expect(html).not.toContain('data-testid="nc-starter"');
    expect(html).toContain('data-testid="the-box"');
  });

  it("offline: a banner above the greeting says what waits, and Make with Kit is off with the reason (the flow's Offline)", () => {
    const html = draw({ offline: true });
    expect(html.indexOf('data-testid="nc-offline"')).toBeLessThan(html.indexOf('data-testid="nc-greeting"'));
    expect(words(html)).toContain("You're offline. What you type waits here until you're back.");
    const make = /<button[^>]*>Make with Kit/.exec(html)?.[0] ?? "";
    expect(make).toContain('aria-disabled="true"');
    expect(make).toContain('aria-describedby="nc-strip-make-why"');
    expect(make).toContain('title="Needs a connection"');
    expect(make).not.toContain("disabled=\"\"");
    expect(html).toContain('<span id="nc-strip-make-why" class="k-vh">Needs a connection</span>');
    // Chat stays as it was, and the box is still there
    expect(/<button[^>]*>Chat<\/button>/.exec(html)?.[0]).not.toContain("aria-disabled");
    expect(html).toContain('data-testid="the-box"');
    expect(draw()).not.toContain("nc-offline");
  });

  it("server trouble: tells trouble apart from offline, reassures about the team's work, and invents no status link (item 237v)", () => {
    const html = draw({ trouble: true });
    expect(html.indexOf('data-testid="nc-trouble"')).toBeLessThan(html.indexOf('data-testid="nc-greeting"'));
    expect(html).not.toContain('data-testid="nc-offline"');
    expect(words(html)).toContain("Manut AI is having trouble. Your team's work is safe.");
    // No invented status link until the owner gives an address.
    expect(html).not.toContain("<a ");
    const make = /<button[^>]*>Make with Kit/.exec(html)?.[0] ?? "";
    expect(make).toContain('aria-disabled="true"');
    expect(make).toContain('title="Waiting for Manut AI"');
    expect(/<button[^>]*>Chat<\/button>/.exec(html)?.[0]).not.toContain("aria-disabled");
    expect(html).toContain('data-testid="the-box"');
    expect(draw()).not.toContain("nc-trouble");
  });

  it("a person whose chat is switched off sees one sentence and who to ask, and no box (the flow's No permission)", () => {
    const html = draw({ chatOff: { owner: "Fronk" } });
    expect(words(html)).toContain("Chat is switched off for you");
    expect(words(html)).toContain("Ask Fronk to let you chat with the team.");
    for (const gone of ["the-box", "nc-strip", "nc-starters"]) expect(html, gone).not.toContain(gone);
    expect(words(draw({ chatOff: { owner: "" } }))).toContain("Ask the owner to let you chat with the team.");
  });

  it("tells a helper whose shop it is, under the greeting, and never who is working (the team is the owner's)", () => {
    const html = draw({ helped: { name: "Ran Pa Noi", owner: "Noi" }, working: [worker()] });
    expect(html).toMatch(/<p class="nc-for" data-testid="home-shop">Helping Noi at Ran Pa Noi<\/p>/);
    expect(html).not.toContain('data-testid="home-working"');
    expect(draw()).not.toContain('data-testid="home-shop"');
  });

  it("after a send that stayed on Home, one quiet line under the box says where it went, with Open (item 95)", () => {
    const open = vi.fn();
    const html = draw({ started: { name: "Manut", words: "Translate a message", open } });
    // under the box, over the cards
    expect(html).toMatch(/<div data-testid="the-box"><\/div><p class="started mo-rise" role="status" data-testid="home-started">/);
    expect(words(html)).toContain("Sent to Manut: Translate a message Open");
    expect(html).toMatch(/<button type="button" class="lk" data-testid="home-started-open">Open<\/button>/);
    expect(draw()).not.toContain('data-testid="home-started"');
  });

  it("is the flow's Empty for a new workspace: the cards, and no Needs you, Working now or Recent work", () => {
    const html = draw();
    for (const gone of ["home-needs", "home-working", "home-recent", "home-idle", "home-needs-empty"]) expect(html, gone).not.toContain(gone);
  });

  it("leaves out what the runtime has no data or setting for: the budget, the quick links, Updates and Careful", () => {
    const html = draw();
    const text = words(html);
    expect(html).not.toContain("฿");
    expect(html).not.toContain("planp");
    for (const w of ["Sales", "Content", "Books", "Stock", "Updates", "Careful", "Routines"]) expect(text, w).not.toContain(w);
  });
});

/** A box as the agent lists it: two models, two effort levels and Manut's two approval levels, with the main chat's own picks. */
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
    getStore().dispatch({ type: "bots", bots: [] });
  });

  const team = (): Bot[] =>
    // the lead's id stays `buddy`; the team reads its name as Manut (item 320)
    ["buddy", "kit"].map((name) => ({ name, display_name: name === "kit" ? "Kit" : "Manut", is_default: name === "buddy", model: "", provider: "", description: "", status: "online", running: false }));

  it("is the Composer every chat draws: its field named for who takes the ask, the + for files, and Send that waits for words", () => {
    getStore().dispatch({ type: "bots", bots: team() });
    const html = drawBox();
    expect(html).toContain('data-testid="home-box"');
    const field = tagOf(html, "composer");
    expect(field).toMatch(/^<textarea/);
    // the flow's words (item 324): "Ask Manut anything", read as "Message Manut"
    expect(field).toContain('placeholder="Ask Manut anything"');
    expect(field).toContain('aria-label="Message Manut"');
    // the + is there because a message from Home takes files as a chat's does
    expect(html).toContain('data-testid="attach"');
    expect(tagOf(html, "send")).toContain('disabled=""');
    // the microphone is not Home's
    expect(html).not.toContain('data-testid="voice-mic"');
    // and no second field of the old kind
    expect(html).not.toContain("home-ask");
    expect(html).not.toContain("<input type=\"text\"");
  });

  it("says each mode's words in its box, naming the member who takes the ask, and the app while nobody can", () => {
    getStore().dispatch({ type: "bots", bots: team() });
    expect(tagOf(drawBox(), "composer")).toContain('placeholder="Ask Manut anything"');
    const make = drawBox({ mode: "make", route: { to: "thread", bot: "kit" } });
    expect(tagOf(make, "composer")).toContain('placeholder="What should Kit make?"');
    expect(tagOf(make, "composer")).toContain('aria-label="Message Kit"');
    getStore().dispatch({ type: "bots", bots: [] });
    expect(tagOf(drawBox({ route: null }), "composer")).toContain('placeholder="Ask Manut AI anything"');
  });

  it("offline, still takes words and keeps them, with Send waiting and a chip that says so (item 324)", () => {
    setDraft(HOME_BOX, "Reply to waiting customers");
    const html = drawBox({ away: "offline" });
    expect(html).toContain(">Reply to waiting customers</textarea>");
    expect(tagOf(html, "composer")).not.toContain("disabled");
    expect(tagOf(html, "send")).toContain('disabled=""');
    expect(html).toMatch(/<span class="bx-away" role="status" data-testid="composer-away">Offline · kept as a draft<\/span>/);
    expect(drawBox()).not.toContain("composer-away");
  });

  it("server trouble, still keeps the draft and names trouble rather than offline in its chip without duplicating status announcements (item 237v)", () => {
    setDraft(HOME_BOX, "Reply to waiting customers");
    const html = drawBox({ away: "trouble" });
    expect(html).toContain(">Reply to waiting customers</textarea>");
    expect(tagOf(html, "composer")).not.toContain("disabled");
    expect(tagOf(html, "send")).toContain('disabled=""');
    expect(html).toMatch(/<span class="bx-away" data-testid="composer-away">Manut AI is having trouble · kept as a draft<\/span>/);
  });

  it("counts from 18,000 of the flow's 20,000 characters beside Send, and says the count in words with the field (item 324)", () => {
    getStore().dispatch({ type: "bots", bots: team() });
    setDraft(HOME_BOX, "a".repeat(17_999));
    expect(drawBox()).not.toContain("composer-count");
    setDraft(HOME_BOX, "ก".repeat(18_000));
    const html = drawBox();
    expect(html).toMatch(/<span class="bx-count" aria-hidden="true" data-testid="composer-count">18,000 \/ 20,000<\/span><span id="([^"]+)" class="vh">18,000 of 20,000 characters<\/span>/);
    const id = /<span id="([^"]+)" class="vh">/.exec(html)![1];
    expect(tagOf(html, "composer")).toContain(`aria-describedby="${id}"`);
    expect(tagOf(html, "send")).not.toContain("disabled");
    expect(html).not.toContain("composer-too-long");
  });

  it("while the connection is only being made, Send waits without a chip; an empty box has nothing to say is kept", () => {
    setDraft(HOME_BOX, "Reply to waiting customers");
    const connecting = drawBox({ away: "connecting" });
    expect(tagOf(connecting, "composer")).not.toContain("disabled");
    expect(tagOf(connecting, "send")).toContain('disabled=""');
    expect(connecting).not.toContain("composer-away");
    setDraft(HOME_BOX, "");
    expect(drawBox({ away: "offline" })).not.toContain("composer-away");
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
  const LANE = { to: "lane", mac: { agent: "claude", agentWord: "Claude Code", folder: "/Users/mali/northlight-portal", account: "" } } as const;

  it("Send's tooltip says where a Make goes when it starts a lane on this Mac, and says nothing of Cmd+Enter, which a lane ignores", () => {
    const send = tagOf(drawBox({ mode: "make", route: LANE }), "send");
    expect(send).toMatch(/title="Start a lane in northlight-portal with Claude Code on this Mac and open it"/);
    expect(send).not.toMatch(/Enter sends/);
    // the lane's words win over Settings' stay, and a team's route keeps the two tooltips above
    expect(tagOf(drawBox({ mode: "make", route: LANE, after: "stay" }), "send")).toContain("Start a lane in northlight-portal");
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
      expect(send, lang).toMatch(/title="[^"]*northlight-portal[^"]*Claude Code[^"]*"|title="[^"]*Claude Code[^"]*northlight-portal[^"]*"/);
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
    expect(html).toContain('<code class="act quote">Reply to Khun Mali on LINE: &quot;Your order ships tomorrow morning.&quot;</code>');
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

  it("is not drawn while no ask is open: the menu's Needs you row says so, and the new-chat screen stays a new chat (item 324)", () => {
    const html = draw();
    expect(html).not.toContain('data-testid="home-needs"');
    expect(html).not.toContain('data-testid="home-see-all"');
    expect(words(html)).not.toContain("Nothing needs you yet");
  });

  it("keeps an ask settled here in view, with its settled line, even once nothing else waits", () => {
    const html = draw({ waiting: 0, asks: [need({ key: "nam:a1", settled: "Allowed once" })] });
    expect(words(html)).toContain("Needs you Nothing waiting");
    expect(count(html, 'data-testid="home-settled"')).toBe(1);
  });
});

describe("Home's Working now", () => {
  it("lists each member at work with what the turn says and for how long, and leads to the team", () => {
    const html = draw({ working: [worker(), worker({ name: "nam", displayName: "Nam", description: "Customer messages", status: "", elapsed: null })] });
    const text = words(html);
    expect(count(html, 'data-testid="home-worker"')).toBe(2);
    expect(text).toMatch(/Pim Content Drafting the post 38s/);
    // a turn that says nothing yet reads as Working
    expect(text).toMatch(/Nam Customer messages Working/);
    expect(html).toMatch(/data-testid="home-see-team"[^>]*>See the team</);
    expect(count(html, 'class="ui-av"')).toBe(2);
  });

  it("is not drawn while nobody works: the menu's rows carry the working dot", () => {
    const html = draw();
    expect(html).not.toContain('data-testid="home-working"');
    expect(words(html)).not.toContain("Nothing is running right now.");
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
      ["Nam", "Approved", false],
    ]);
    expect(rows[0].title).toBe(CLARIFY_SEED.question);
    const html = draw({ asks: rows, waiting: selectAsks(store.getState()).length });
    expect(words(html)).toMatch(/Approved/);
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
