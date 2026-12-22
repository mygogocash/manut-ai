// A second window's screens (items 163f and 163g), as markup, in all four languages. There is no document in this node test, so each screen
// is drawn to a string; the page's own mount is tested in secondary.test.ts, what a person does in the lane in laneActions.test.ts, and the
// real browser in e2e/window-bootstrap.spec.ts and e2e/lane-view.spec.ts.
import { afterEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DICT, LANGS, setLang, type Key, type Lang } from "../i18n";
import type { WindowBridge } from "./bridge";
import { LaneView, type LaneClient } from "./LaneView";
import type { LaneActions, LaneState } from "./laneActions";
import { PROTOCOL_VERSION, type Snapshot, type ViewItem } from "./protocol";
import type { CoreFeed, FeedState } from "./coreFeed";
import { SecondaryView } from "./SecondaryView";
import type { Screen, SecondaryModel } from "./secondaryModel";
import type { ViewState } from "./viewClient";

const modelOf = (screen: Screen): SecondaryModel => ({ getSnapshot: () => screen, subscribe: () => () => {}, stop() {} });
const lanePage = (items: ViewItem[] = [], title = "Fix the cart", draft = ""): Snapshot => ({
  kind: "snapshot",
  identity: { version: PROTOCOL_VERSION, ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2, target: { kind: "lane", laneId: "lane-1" }, sequence: 1 },
  view: { kind: "lane", title, draft, offset: 0, hasMore: false, items },
});
/** A client that holds `snapshot`, which the lane host starts its actions from, and answers nothing else. */
const clientOf = (snapshot: Snapshot | null = lanePage(), ready = true): LaneClient => ({
  getSnapshot: (): ViewState => ({ snapshot, ready, reason: ready ? null : "not_available" }),
  subscribe: () => () => {},
  send: async () => ({ ok: false, reason: "not_available" }),
  resync: async () => {},
});
const bridge: Pick<WindowBridge, "receipt"> = { receipt: async () => ({ ok: false, reason: "not_available" }) };
const draw = (screen: Screen, client: LaneClient = clientOf()) => renderToStaticMarkup(<SecondaryView model={modelOf(screen)} client={client} bridge={bridge} />);
const WORDS: Record<"loading" | "disconnected" | "failed", [Key, Key]> = {
  loading: ["second.loadingTitle", "second.loadingNote"],
  disconnected: ["second.disconnectedTitle", "second.disconnectedNote"],
  failed: ["second.failedTitle", "second.failedNote"],
};
const escaped = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");

afterEach(() => setLang("en"));

describe("the three screens", () => {
  it("say what is wrong in English, in the words of their own keys", () => {
    setLang("en");
    expect(draw({ kind: "loading" })).toContain("Getting this view ready");
    expect(draw({ kind: "loading" })).toContain("The main window is sending it. This takes a moment.");
    expect(draw({ kind: "disconnected" })).toContain("Waiting for the main window");
    expect(draw({ kind: "disconnected" })).toContain("keeps trying and shows the view again as soon as it can");
    expect(draw({ kind: "failed" })).toContain("This view cannot be shown here");
    expect(draw({ kind: "failed" })).toContain("Close this window and try again from the main window.");
  });

  it("read in every language, each with its own words and not English's", () => {
    for (const lang of LANGS) {
      setLang(lang);
      for (const [kind, [title, note]] of Object.entries(WORDS) as [keyof typeof WORDS, [Key, Key]][]) {
        const markup = draw({ kind });
        for (const key of [title, note]) {
          expect(markup, `${lang} ${key}`).toContain(escaped(DICT[lang][key]));
          if (lang !== "en") expect(DICT[lang][key], `${lang} ${key}`).not.toBe(DICT.en[key]);
        }
      }
    }
  });

  it("are one landmark with one heading, a status that is polite for a wait and an alert for a view that cannot be shown", () => {
    for (const kind of ["loading", "disconnected", "failed"] as const) {
      const markup = draw({ kind });
      expect(markup.match(/<main /g), kind).toHaveLength(1);
      expect(markup.match(/<h1 /g), kind).toHaveLength(1);
      expect(markup, kind).toContain('data-testid="second-window"');
      expect(markup, kind).toContain(`data-screen="${kind}"`);
      expect(markup.match(/role="/g), kind).toHaveLength(1);
      expect(markup, kind).toContain(kind === "failed" ? 'role="alert"' : 'role="status"');
    }
    expect(draw({ kind: "loading" })).toContain('aria-busy="true"');
    expect(draw({ kind: "disconnected" })).toContain('aria-busy="false"');
    expect(draw({ kind: "failed" })).toContain('aria-busy="false"');
  });

  it("have nothing to press or follow: no button, link, field or handler", () => {
    for (const screen of [{ kind: "loading" }, { kind: "disconnected" }, { kind: "failed" }] as Screen[]) {
      const markup = draw(screen);
      expect(markup, screen.kind).not.toMatch(/<(button|a|input|textarea|select|form|iframe|img|svg)[\s>]/i);
      expect(markup, screen.kind).not.toMatch(/\son[a-z]+=|href=|tabindex=/i);
    }
  });
});

const noActions: LaneActions = {
  getState: () => idle,
  subscribe: () => () => {},
  type() {},
  append: () => false,
  putBack: async () => false,
  send: async () => ({ kind: "unavailable" }),
  stop: async () => ({ kind: "unavailable" }),
  answer: async () => ({ kind: "unavailable" }),
  giveBack: async () => ({ kind: "unavailable" }),
  dispose() {},
};
const idle: LaneState = { text: "", sending: false, stopping: false, returning: false, note: null, answering: [], askNotes: {}, locked: false };
const ask = (over: Partial<Extract<ViewItem, { kind: "ask" }>> = {}): ViewItem => ({
  kind: "ask",
  askKind: "approval",
  itemId: "approval-r1",
  requestId: "r1",
  renderReceipt: "receipt-1",
  presentationVersion: 1,
  title: "Run the tests",
  exactAction: "pnpm test --filter @manut/desktop",
  options: [
    { id: "deny", label: "Deny" },
    { id: "once", label: "Allow once" },
  ],
  state: "open",
  ...over,
});
const view = (items: ViewItem[], over: { state?: Partial<LaneState>; waiting?: boolean; title?: string; offset?: number } = {}) =>
  renderToStaticMarkup(
    <LaneView
      view={{ kind: "lane", title: over.title ?? "Fix the cart", draft: "", offset: over.offset ?? 0, hasMore: (over.offset ?? 0) > 0, items }}
      state={{ ...idle, ...over.state }}
      waiting={over.waiting ?? false}
      actions={noActions}
      // these tests are of the lane's conversation, which both views draw alike; the views themselves are laneCodeView.test.tsx's
      codeView="developer"
    />,
  );

describe("the ready screen is the lane", () => {
  it("is one landmark with the lane's title as its one heading, the conversation as one list of rows, and the box, with Return, Stop and Send", () => {
    const markup = draw({ kind: "ready", title: "Fix the cart", stale: false }, clientOf(lanePage([{ kind: "text", itemId: "a1", text: "hello there" }, { kind: "text", itemId: "a2", text: "and again" }])));
    expect(markup.match(/<main /g)).toHaveLength(1);
    expect(markup).toContain('data-screen="ready"');
    expect(markup.match(/<h1 /g)).toHaveLength(1);
    expect(markup).toContain(">Fix the cart</h1>");
    // one transcript, in order, as text
    expect(markup.match(/data-testid="second-transcript"/g)).toHaveLength(1);
    expect(markup.match(/data-testid="second-row"/g)).toHaveLength(2);
    expect(markup.indexOf("hello there")).toBeLessThan(markup.indexOf("and again"));
    expect(markup.match(/data-testid="second-box"/g)).toHaveLength(1);
    for (const id of ["second-return", "second-stop", "second-send", "second-input"]) expect(markup.match(new RegExp(`data-testid="${id}"`, "g")), id).toHaveLength(1);
    expect(markup).toContain("Return to the main window");
    expect(markup).toContain(">Stop<");
    expect(markup).toContain(">Send<");
  });

  it("is an ask as one card with the whole of what it asks and its choices in the order main gave them, once", () => {
    const markup = view([{ kind: "text", itemId: "a1", text: "before" }, ask(), { kind: "text", itemId: "a2", text: "after" }]);
    expect(markup.match(/data-testid="second-ask"/g)).toHaveLength(1);
    expect(markup).toContain(">Run the tests</h2>");
    expect(markup).toContain(">pnpm test --filter @manut/desktop</pre>");
    expect(markup.indexOf("second-ask-deny")).toBeLessThan(markup.indexOf("second-ask-once"));
    expect(markup).toContain(">Deny</button>");
    expect(markup).toContain(">Allow once</button>");
    // the card sits where it came in the conversation
    expect(markup.indexOf("before")).toBeLessThan(markup.indexOf("second-ask"));
    expect(markup.indexOf("second-ask")).toBeLessThan(markup.indexOf("after"));
  });

  it("offers every button main's card shows, with Allow once the one filled button (item 265)", () => {
    const markup = view([ask({ options: [{ id: "deny", label: "No" }, { id: "once", label: "Allow once" }, { id: "always", label: "Always allow in this project" }] })]);
    expect(markup).toContain(">Always allow in this project</button>");
    expect(markup.match(/class="lane-act primary"[^>]*data-testid="second-ask-once"/g)).toHaveLength(1);
    expect(markup).not.toMatch(/class="lane-act primary"[^>]*data-testid="second-ask-(deny|always)"/);
  });

  it("draws a question as its choices and a field for the person's own words with its Answer, and the field is no button (item 265)", () => {
    const options = [{ id: "c0", label: "Blue" }, { id: "c1", label: "Green" }, { id: "other", label: "Something else" }];
    const markup = view([ask({ askKind: "clarification", itemId: "clarify-q1", title: "Which colour?", exactAction: "", options })]);
    expect(markup).toContain(">Which colour?</h2>");
    expect(markup).toContain(">Blue</button>");
    expect(markup).toContain(">Green</button>");
    expect(markup).not.toContain("second-ask-other");
    expect(markup).toMatch(/<input[^>]*placeholder="Something else"[^>]*aria-label="Something else"[^>]*data-testid="second-ask-words"/);
    // nothing typed yet: Answer waits for words
    expect(markup).toMatch(/<button type="submit"[^>]*disabled=""[^>]*data-testid="second-ask-answer"[^>]*>Answer<\/button>/);
    const settled = view([ask({ askKind: "clarification", itemId: "clarify-q1", title: "Which colour?", exactAction: "", state: "settled", options: [{ id: "answered", label: "Green" }] })]);
    expect(settled).toContain("Answered: Green");
    expect(settled).not.toContain("second-ask-words");
  });

  it("draws a multi-pick question with checkboxes, optional Other field, and one filled Answer button (item 265b)", () => {
    const options = [{ id: "c0", label: "Lint" }, { id: "c1", label: "Tests" }, { id: "other", label: "Something else (added to your picks)" }];
    const markup = view([ask({ askKind: "clarification", itemId: "clarify-m1", title: "Which checks?", exactAction: "", multi: true, options })]);
    expect(markup).toContain('data-testid="second-ask-multi"');
    expect(markup).toMatch(/<input type="checkbox"[^>]*data-testid="second-ask-c0"/);
    expect(markup).toMatch(/<input type="checkbox"[^>]*data-testid="second-ask-c1"/);
    expect(markup).toMatch(/<input[^>]*data-testid="second-ask-words"/);
    // one filled primary button, disabled until at least one pick or custom text is given
    expect(markup.match(/k-btn k-primary/g)).toHaveLength(1);
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*data-testid="second-ask-answer"/);
    // pending announces politely once without duplicate live regions
    const pending = view([ask({ askKind: "clarification", itemId: "clarify-m1", title: "Which checks?", exactAction: "", multi: true, state: "pending", options })]);
    expect(pending).not.toContain('data-testid="second-ask-c0"');
    expect(pending.match(/data-testid="second-ask-pending"/g)).toHaveLength(1);
  });

  it("draws a multi-question interview with grouped fieldsets, radios, checkboxes, Other inputs, count, and one filled Submit button (item 265b)", () => {
    const ivAsk = ask({
      askKind: "clarification",
      itemId: "clarify-iv1",
      title: "3 questions",
      exactAction: "",
      options: [{ id: "submit", label: "Submit" }],
      questions: [
        { id: "q0", question: "Target?", multi: false, options: [{ id: "c0", label: "Staging" }, { id: "c1", label: "Prod" }, { id: "other", label: "Something else" }] },
        { id: "q1", question: "Checks?", multi: true, options: [{ id: "c0", label: "Lint" }, { id: "c1", label: "Tests" }, { id: "other", label: "Something else (added to your picks)" }] },
        { id: "q2", question: "Notes?", multi: false, options: [{ id: "other", label: "Your answer (optional)" }] },
      ],
    });
    const markup = view([ivAsk]);
    expect(markup).toContain('data-testid="second-ask-interview"');
    expect(markup).toContain('data-testid="second-iv-q-q0"');
    expect(markup).toContain('data-testid="second-iv-q-q1"');
    expect(markup).toContain('data-testid="second-iv-q-q2"');
    expect(markup).toContain('role="radiogroup"');
    expect(markup).toMatch(/role="radio"[^>]*data-testid="second-iv-q0-c0"/);
    expect(markup).toMatch(/<input type="checkbox"[^>]*data-testid="second-iv-q1-c0"/);
    expect(markup).toMatch(/data-testid="second-iv-q2-words"/);
    expect(markup).toContain("0 of 3 answered");
    expect(markup).toContain("3 will be skipped");
    expect(markup.match(/k-btn k-primary/g)).toHaveLength(1);
    expect(markup).toMatch(/<button[^>]*data-testid="second-ask-submit"[^>]*>Submit<\/button>/);
    // waiting disables all controls
    const waitingMarkup = view([ivAsk], { waiting: true });
    expect(waitingMarkup).toMatch(/<button[^>]*disabled=""[^>]*data-testid="second-ask-submit"/);
    expect(waitingMarkup).toMatch(/<input type="checkbox"[^>]*disabled=""[^>]*data-testid="second-iv-q1-c0"/);
  });


  it("has no buttons on an ask that is going or settled, and says which; and none for an ask answered while it is being answered", () => {
    const going = view([ask({ state: "pending" })]);
    expect(going).not.toContain("second-ask-once");
    expect(going).toContain("Sending your answer");
    const done = view([ask({ state: "settled", options: [{ id: "once", label: "Allowed once" }] })]);
    expect(done).not.toContain('data-testid="second-ask-once"');
    expect(done).toContain("Answered: Allowed once");
    const busy = view([ask()], { state: { answering: ["approval-r1"] } });
    expect(busy.match(/<button[^>]*disabled=""[^>]*data-testid="second-ask-(deny|once)"/g) ?? []).toHaveLength(2);
  });

  it("holds every button but its own while main does not answer, says so, and keeps the box", () => {
    const markup = view([ask()], { waiting: true });
    expect(markup).toContain('data-testid="second-waiting"');
    expect(markup).toContain("Waiting for the main window");
    for (const id of ["second-return", "second-stop", "second-send", "second-ask-deny", "second-ask-once"]) expect(markup, id).toMatch(new RegExp(`<button[^>]*disabled=""[^>]*data-testid="${id}"`));
    expect(markup).toContain('data-testid="second-input"');
  });

  it("offers Send only for words, never while one goes, and Return only until it was asked for", () => {
    const send = (state: Partial<LaneState>) => view([], { state }).match(/<button[^>]*data-testid="second-send"[^>]*>/)![0];
    expect(send({ text: "" })).toContain("disabled");
    expect(send({ text: "   " })).toContain("disabled");
    expect(send({ text: "words" })).not.toContain("disabled");
    expect(send({ text: "words", sending: true })).toContain("disabled");
    const back = (state: Partial<LaneState>) => view([], { state }).match(/<button[^>]*data-testid="second-return"[^>]*>/)![0];
    expect(back({})).not.toContain("disabled");
    expect(back({ returning: true })).toContain("disabled");
    expect(view([], { state: { returning: true } })).toContain("Returning");
  });

  // item 163o: the draft in the first view held a key, which main showed as the mask, so the box is a copy for reading
  it("draws a locked box read only, with Send off even for words and a note that says why, and Stop and Return as they were", () => {
    const markup = view([], { state: { text: "key is ••••", locked: true } });
    expect(markup.match(/<textarea[^>]*data-testid="second-input"[^>]*>/)![0]).toMatch(/\sreadonly=""/i);
    expect(markup.match(/<button[^>]*data-testid="second-send"[^>]*>/)![0]).toContain("disabled");
    expect(markup).toContain("Your message so far holds a key, which this window does not show.");
    expect(markup.match(/<button[^>]*data-testid="second-stop"[^>]*>/)![0]).not.toContain("disabled");
    expect(markup.match(/<button[^>]*data-testid="second-return"[^>]*>/)![0]).not.toContain("disabled");
    // an unlocked box is none of that, and a note about the last action is said before this one
    const open = view([], { state: { text: "words" } });
    expect(open.match(/<textarea[^>]*data-testid="second-input"[^>]*>/)![0]).not.toMatch(/readonly/i);
    expect(open).not.toContain("holds a key");
    expect(view([], { state: { text: "key is ••••", locked: true, note: "nothing_to_stop" } })).toContain("Nothing was running when you pressed Stop");
  });

  it("says what became of the last action beside the box, and of an answer beside its ask", () => {
    expect(view([], { state: { note: "not_sent" } })).toContain("Not sent. Your words are still in the box.");
    expect(view([], { state: { note: "unconfirmed" } })).toContain("Look in the conversation before sending it again");
    expect(view([], { state: { note: "not_saved" } })).toContain("kept in this box");
    expect(view([], { state: { note: "nothing_to_stop" } })).toContain("Nothing was running when you pressed Stop");
    expect(view([], { state: { note: "return_failed" } })).toContain("Use Return in the main window");
    expect(view([ask()], { state: { askNotes: { "approval-r1": "not_taken" } } })).toContain("That answer was not taken");
    expect(view([ask()], { state: { askNotes: { "approval-r1": "unconfirmed" } } })).toContain("Could not confirm your answer");
  });

  it("says how many earlier messages stay in the main window, only when there are some", () => {
    expect(view([], { offset: 7 })).toContain("7 earlier messages stay in the main window.");
    expect(view([])).not.toContain("second-older");
  });

  it("draws what main sent as text, never as markup, in the title, the rows and the ask", () => {
    const hostile = '<img src=x onerror=alert(1)> & "quoted" <script>boom()</script>';
    const markup = view([{ kind: "text", itemId: "a1", text: hostile }, ask({ title: hostile, exactAction: hostile })], { title: hostile });
    expect(markup).toContain(escaped(hostile));
    expect(markup).not.toContain("<img");
    expect(markup).not.toContain("<script");
  });

  it("is an empty landmark for a view that has no lane (a terminal's, until 163j)", () => {
    const terminal: Snapshot = { ...lanePage(), view: { kind: "terminal", offset: 0, totalBytes: 0, data: "", columns: 80, rows: 24 } };
    const markup = draw({ kind: "ready", title: "", stale: false }, clientOf(terminal));
    expect(markup).toContain('data-screen="ready"');
    expect(markup).not.toContain("<h1");
    expect(markup).not.toContain("<button");
  });

  it("reads in every language, each with its own words and not English's", () => {
    const keys = ["second.return", "second.send", "second.stop", "second.transcript", "second.composerLabel", "second.composerPlaceholder", "second.noteWaiting", "second.askChoices"] as const;
    for (const lang of LANGS) {
      setLang(lang);
      const markup = view([ask()], { waiting: true });
      for (const key of keys) {
        expect(markup, `${lang} ${key}`).toContain(escaped(DICT[lang][key]));
        if (lang !== "en") expect(DICT[lang][key], `${lang} ${key}`).not.toBe(DICT.en[key]);
      }
    }
  });
});

describe("the words", () => {
  it("are the same keys in all four dictionaries, with no placeholder left over and the slots English has", () => {
    const keys = (lang: Lang) => Object.keys(DICT[lang]).filter((k) => k.startsWith("second.")).sort();
    // the six of the screens, and the lane's and the main window's (items 163f and 163g); a terminal's window has words of its own
    // (second.term*, second.why*: terminalMove.test.ts), held to the same keys and slots in every dictionary by the loop below (163j)
    expect(keys("en").length).toBeGreaterThanOrEqual(Object.values(WORDS).flat().length);
    for (const key of Object.values(WORDS).flat()) expect(keys("en")).toContain(key);
    const slots = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    for (const lang of LANGS) {
      expect(keys(lang), lang).toEqual(keys("en"));
      for (const key of keys(lang) as Key[]) {
        expect(DICT[lang][key], `${lang} ${key}`).not.toMatch(/TODO|xxx/i);
        expect(slots(DICT[lang][key]), `${lang} ${key}`).toEqual(slots(DICT.en[key]));
      }
    }
  });
});

// Item 221b: the lane's window reads the core itself, and draws what it folded only while main's snapshot is not answering.
describe("the lane while main is not answering", () => {
  const feedOf = (rows: ViewItem[], more: Partial<FeedState> = {}) => {
    let reads = 0;
    const state: FeedState = { status: "live", rows, cut: false, older: "none", asks: new Set(), answers: { answering: [], notes: {} }, olderRead: "idle", canOlder: false, ...more };
    const feed: CoreFeed = { getSnapshot: () => (reads++, state), subscribe: () => () => {}, answer: async () => "unavailable", send: async () => "unavailable", stopTurn: async () => "unavailable", showOlder: async () => {}, heldReader: () => null, stop() {} };
    return { feed, reads: () => reads };
  };
  const page = lanePage([{ kind: "text", itemId: "q1", text: "what is 2+2?" }, { kind: "text", itemId: "act-1", text: "Working" }]);
  const drawWith = (stale: boolean, feed: CoreFeed) =>
    renderToStaticMarkup(<SecondaryView model={modelOf({ kind: "ready", title: "Fix the cart", stale })} client={clientOf(page)} bridge={bridge} feed={feed} />);

  it("goes on with the core's words, and draws none of main's rows twice", () => {
    const { feed } = feedOf([{ kind: "text", itemId: "q1", text: "what is 2+2?" }, { kind: "text", itemId: "act-2", text: "Worked for 3s" }, { kind: "text", itemId: "m1", text: "four" }]);
    const markup = drawWith(true, feed);
    expect(markup.match(/data-testid="second-row"/g)).toHaveLength(3);
    expect(markup.match(/what is 2\+2\?/g)).toHaveLength(1);
    expect(markup).toContain("four");
    expect(markup).not.toContain(">Working<");
  });

  it("draws main's snapshot alone, and never reads the feed, while main answers", () => {
    const { feed, reads } = feedOf([{ kind: "text", itemId: "m1", text: "four" }]);
    const markup = drawWith(false, feed);
    expect(markup).not.toContain("four");
    expect(markup.match(/data-testid="second-row"/g)).toHaveLength(2);
    expect(reads()).toBe(0);
  });

  // Item 221c: a card drawn from the core is answered through it, so its buttons do not wait for main; main's own card still does.
  const card = (itemId: string, gen: number): ViewItem => ({
    kind: "ask", askKind: "approval", itemId, requestId: itemId.replace("approval-", ""), renderReceipt: `core-${gen}`, presentationVersion: gen,
    title: "Run a command on this Mac?", exactAction: "rm -rf ./build", options: [{ id: "deny", label: "Deny" }, { id: "once", label: "Approve" }], state: "open",
  });
  const buttons = (markup: string, item: string) => {
    const at = markup.indexOf(`data-item="${item}"`);
    const li = markup.slice(at, markup.indexOf("</li>", at));
    return [...li.matchAll(/<button[^>]*data-testid="second-ask-(\w+)"[^>]*>/g)].map((m) => `${m[1]}${/ disabled=""/.test(m[0]) ? " off" : ""}`);
  };

  // Item 221d: with the core to send and stop through, the box does not wait for main, and the banner says why it may still be used.
  it("offers Stop while main is away when the window reads the core, and waits for main when it does not", () => {
    const stop = (markup: string) => /<button[^>]*data-testid="second-stop"[^>]*>/.exec(markup)![0];
    const { feed } = feedOf([{ kind: "text", itemId: "m1", text: "four" }]);
    const withCore = drawWith(true, feed);
    expect(stop(withCore)).not.toContain('disabled=""');
    expect(withCore).toContain("The main window is reloading. What you send here waits and goes from the main window once it is back. You can still stop here, and what you type is kept.");
    const without = renderToStaticMarkup(<SecondaryView model={modelOf({ kind: "ready", title: "Fix the cart", stale: true })} client={clientOf(page)} bridge={bridge} feed={null} />);
    expect(stop(without)).toContain('disabled=""');
    expect(without).toContain("Waiting for the main window. Sending is paused, and what you type is kept.");
  });

  it("offers a card the core drew while main is away, and keeps main's own card waiting for main", () => {
    const withMainsAsk = lanePage([{ kind: "text", itemId: "q1", text: "what is 2+2?" }, { ...card("approval-old", 1), renderReceipt: "main-1" } as ViewItem]);
    const { feed } = feedOf([{ kind: "text", itemId: "q1", text: "what is 2+2?" }, card("approval-r1", 4)], { asks: new Set(["approval-r1"]) });
    const markup = renderToStaticMarkup(<SecondaryView model={modelOf({ kind: "ready", title: "Fix the cart", stale: true })} client={clientOf(withMainsAsk)} bridge={bridge} feed={feed} />);
    expect(buttons(markup, "approval-r1")).toEqual(["deny", "once"]);
    expect(buttons(markup, "approval-old")).toEqual(["deny off", "once off"]);
  });

  it("says under a card what the core answered, and takes its buttons away once the core said it is over", () => {
    const notes = { "approval-r1:4": "elsewhere", "approval-r2:5": "unconfirmed" } as const;
    const { feed } = feedOf([card("approval-r1", 4), card("approval-r2", 5)], { asks: new Set(["approval-r1", "approval-r2"]), answers: { answering: [], notes } });
    const markup = drawWith(true, feed);
    expect(buttons(markup, "approval-r1")).toEqual([]);
    expect(markup).toContain("Answered elsewhere");
    // an answer that went and was lost may be pressed again: the core decides the ask once whatever is sent
    expect(buttons(markup, "approval-r2")).toEqual(["deny", "once"]);
    expect(markup).toContain(DICT.en["second.askCoreUnconfirmed"]);
  });

  // CodeRabbit on #969: a read that failed before any row came is still said, over main's last rows, and answers nothing through the core.
  it("says the core's history status over main's rows even when the core has no rows to draw", () => {
    const { feed } = feedOf([], { status: "failed", older: "in_main" });
    const markup = drawWith(true, feed);
    expect(markup).toContain(DICT.en["second.olderInMain"]);
    expect(markup.match(/data-testid="second-row"/g)).toHaveLength(2);
    expect(markup).not.toContain(">four<");
  });

  it("says when older messages show in main, and when part of the conversation could not be shown, and neither while main answers", () => {
    const { feed } = feedOf([{ kind: "text", itemId: "m1", text: "four" }], { older: "in_main", cut: true });
    const markup = drawWith(true, feed);
    expect(markup).toContain(DICT.en["second.olderInMain"]);
    expect(markup).toContain(DICT.en["second.feedCut"]);
    const quiet = drawWith(true, feedOf([{ kind: "text", itemId: "m1", text: "four" }]).feed);
    expect(quiet).not.toContain('data-testid="second-older-in-main"');
    expect(quiet).not.toContain('data-testid="second-feed-cut"');
    const answering = drawWith(false, feed);
    expect(answering).not.toContain(DICT.en["second.olderInMain"]);
    expect(answering).not.toContain(DICT.en["second.feedCut"]);
  });
});
