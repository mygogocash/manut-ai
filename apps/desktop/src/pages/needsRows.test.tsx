// The Needs you list as the design canvas's ask (Approvals.dc.html) draws it: one card an ask, with who asks and what they
// do, since when it waits (one time), which kind as its amber mark, what is asked with the exact action under it, and Look
// first. Drawn with react-dom/server from the rows it is
// given; the last test builds the rows from the app's own store on the demo runtime.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang } from "../i18n";
import { MockHost, MockRuntime } from "../runtime/mock";
import { APPROVAL_SEED } from "../runtime/mock/seed";
import { createStore, selectAsks } from "../state/store";
import { getSessions } from "../sessions/sessions";
import { holdAsks, resetAskDisplay } from "../windows/askDisplay";
import { NeedsView, needRows, terminalNeedRows, workflowNeedRows, type NeedRow } from "./NeedsPage";
import type { LiveRun } from "../workflows/runner";
import type { RunRec } from "../workflows/history";
import type { SessionRec } from "../sessions/agents";
import { withoutTags } from "../withoutTags";

const words = (html: string) =>
  withoutTags(html)
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
const noop = () => {};

function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  return [el, ...drawn(el.props.children as ReactNode)];
}
const byId = (view: ReactNode, id: string) => drawn(view).filter((e) => e.props["data-testid"] === id);

const row = (over: Partial<NeedRow> = {}): NeedRow => ({ key: "k", who: "Nam", kind: "approval", text: "Allow this?", age: "3m", face: null, open: noop, ...over });

afterEach(() => setLang("en"));

describe("an ask on Needs you", () => {
  const full = row({
    role: "Customer messages",
    title: "Send a reply to a client",
    action: 'Reply to Mali by email: "Your logo files will arrive tomorrow morning."',
    asked: "09:14",
  });

  it("says who asks and what they do, what is asked with its exact action under it, and since when it waits, one time only", () => {
    setLang("en");
    const html = renderToString(<NeedsView rows={[full]} />);
    const text = words(html);
    expect(text).toContain("Send a reply to a client");
    expect(html).toContain('<code class="act quote">Reply to Mali by email: &quot;Your logo files will arrive tomorrow morning.&quot;</code>');
    expect(text).toContain("Nam · Customer messages · Waiting since 09:14");
    // an ask from one of several shops names its shop beside who asks
    expect(words(renderToString(<NeedsView rows={[{ ...full, who: "Manut", role: undefined, shop: "Noi Photography" }]} />))).toContain("Manut · Noi Photography · Waiting since 09:14");
    // one time: when it was asked, not also how long ago
    expect(text).not.toContain("3m");
    // the kind is the card's amber mark, not a button
    // the kind as a noun on its tag, as the Approvals board tags a card (item 85i)
    expect(html).toMatch(/<span class="tag warn">Approval<\/span>/);
    expect(html.match(/<button/g)).toHaveLength(2);
  });

  it("falls back to the ask's one line when the row has no card words, and leaves out what it does not know", () => {
    setLang("en");
    const html = renderToString(<NeedsView rows={[row({ text: "Allow `ls`?" })]} />);
    expect(html).toContain("<code>ls</code>");
    expect(html).not.toContain('class="act"');
    // with no time it was asked, the one time is how long ago
    expect(words(html)).toContain("Nam · 3m Approval");
    expect(words(html)).not.toContain("Waiting since");
  });

  it("has Look first beside the row, and the row opens the ask as well", () => {
    setLang("en");
    const open = vi.fn();
    const rows = [full, row({ key: "q", who: "Pim", kind: "clarify", text: "Which page should the post go on?", open })];
    const html = renderToString(<NeedsView rows={rows} />);
    expect(html.split('data-testid="needs-look"').length - 1).toBe(2);
    expect(words(html.slice(html.indexOf('data-testid="needs-look"')).replace(/^[^>]*>/, ""))).toMatch(/^Look first/);
    const view = NeedsView({ rows });
    (byId(view, "needs-look")[1].props.onClick as () => void)();
    (byId(view, "needs-open")[1].props.onClick as () => void)();
    expect(open).toHaveBeenCalledTimes(2);
  });
});

describe("the rows built from the store", () => {
  afterEach(() => vi.useRealTimers());

  it("carry who asks and what they do, the card's title and exact action, and when the ask was made", async () => {
    vi.useFakeTimers();
    const store = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await store.actions.init();
    await store.actions.selectBot("nam");
    const sent = store.actions.send("/approve");
    await vi.advanceTimersByTimeAsync(2_000);
    await sent;
    expect(selectAsks(store.getState())).toHaveLength(1);
    const [r] = needRows(store.getSnapshot(), Date.now());
    expect(r).toMatchObject({ who: "Nam", role: "Customer messages", kind: "approval", title: APPROVAL_SEED.title, action: APPROVAL_SEED.command });
    expect(r.asked).toMatch(/^\d{2}:\d{2}$/);
    const html = renderToString(<NeedsView rows={[r]} />);
    expect(words(html)).toContain(`Nam · Customer messages · Waiting since ${r.asked}`);
  });
});

describe("an ask whose lane is shown in a window of its own", () => {
  afterEach(() => {
    vi.useRealTimers();
    resetAskDisplay();
  });

  it("is still one summary here, with Look first and no control that settles it, so the ask is listed once and answered where its card is", async () => {
    vi.useFakeTimers();
    setLang("en");
    const store = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await store.actions.init();
    await store.actions.selectBot("nam");
    const sent = store.actions.send("/approve");
    await vi.advanceTimersByTimeAsync(2_000);
    await sent;
    const here = needRows(store.getSnapshot(), Date.now());
    const release = holdAsks("nam");
    const away = needRows(store.getSnapshot(), Date.now());
    // the same one row, with the same words: the ask neither appears twice nor disappears from the list that counts it
    expect(away).toHaveLength(1);
    expect(away.map((r) => [r.key, r.title, r.action, r.kind])).toEqual(here.map((r) => [r.key, r.title, r.action, r.kind]));
    const html = renderToString(<NeedsView rows={away} />);
    expect(words(html)).toContain(APPROVAL_SEED.title);
    expect(byId(NeedsView({ rows: away }), "needs-row")).toHaveLength(1);
    expect(html).not.toContain("Approve</button>");
    expect(html).not.toMatch(/data-choice/);
    release();
  });
});

it("lists only live terminal waits, and opening one only selects it, leaving the CLI prompt unanswered", () => {
  const waiting: SessionRec = { id: "s152", agent: "claude", cwd: "/stand-in/shop", open: "terminal", view: "terminal", status: "running", startedAt: 1, terminalState: { state: "needs_you", at: 2000 } };
  const open = vi.fn();
  const rows = terminalNeedRows([
    waiting,
    { ...waiting, id: "done", terminalState: { state: "done", at: 3000 } },
    { ...waiting, id: "working", terminalState: { state: "working", at: 4000 } },
    { ...waiting, id: "ended", status: "exited" },
    { ...waiting, id: "chat", open: undefined, view: "chat" },
  ], null, 5000, open);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ kind: "terminal", key: "terminal:s152" });
  const html = renderToString(<NeedsView rows={rows} />);
  expect(words(html)).toContain("Claude Code is waiting for you in its terminal");
  expect(words(html)).toContain("Needs you");
  expect(html).not.toContain("Approve</button>");
  for (const id of ["needs-look", "needs-open"]) (byId(NeedsView({ rows }), id)[0].props.onClick as () => void)();
  expect(open.mock.calls).toEqual([["s152"], ["s152"]]);
  expect(waiting.terminalState).toEqual({ state: "needs_you", at: 2000 });
});

describe("item 273b: a workflow run waiting on an ask step", () => {
  const T0 = Date.UTC(2026, 11, 7, 2, 0, 0);
  const steps: LiveRun["steps"] = [
    { kind: "say", text: "Run the tests." },
    { kind: "ask", text: "Shall I publish the fix?" },
    { kind: "wait", minutes: 5 },
  ];
  const live = (over: Partial<LiveRun> = {}): LiveRun => ({ run: "r1", session: "s1", step: 1, steps, waiting: { kind: "ask", at: T0 }, ...over });
  const runs = [{ id: "r1", name: "Nightly tests" }] as RunRec[];
  /** The lane's chat key, as the sessions store holds it while the lane's session is open; `null` once the session is closed (item 362). */
  const laneChat = (key: string | null) => vi.spyOn(getSessions(), "chatKey").mockImplementation((id) => (id === "s1" ? key : null));
  afterEach(() => vi.restoreAllMocks());

  it("is one row naming the workflow and the step's question, which opens the lane's chat and settles nothing", () => {
    setLang("en");
    // the lane's session is open, so its chat is there: a row whose chat is gone is the next test
    laneChat("agent:s1");
    const open = vi.fn();
    const rows = workflowNeedRows({ "nightly.json": live() }, runs, T0 + 180_000, open);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: "workflow:nightly.json:r1:1", who: "Nightly tests", kind: "workflow", at: T0, age: "3m" });
    expect(rows[0]!.text).toBe(
      "Step 2 of 3 asks you: Shall I publish the fix? Open its lane to read it; Go on or End the run is on the workflow's card in Settings › Workflows.",
    );
    rows[0]!.open();
    expect(open).toHaveBeenCalledExactlyOnceWith("s1");
    const html = renderToString(<NeedsView rows={rows} />);
    expect(html).toMatch(/<span class="tag warn">Workflow<\/span>/);
    expect(words(html)).toContain("Nightly tests");
    // only Look first and the card's own button: no Go on, End the run or Approve is offered here
    expect(html.match(/<button/g)).toHaveLength(2);
    expect(words(html)).not.toMatch(/Go on<|End the run<|Approve</);
    // its chat is there, so it is not called a deleted one
    expect(rows[0]!.gone).toBeUndefined();
    expect(words(html)).not.toContain("From a deleted chat");
  });

  it("is marked as from a deleted chat when the lane's chat is gone, and has no button to open what is not there", () => {
    setLang("en");
    laneChat(null);
    const open = vi.fn();
    const rows = workflowNeedRows({ "nightly.json": live() }, runs, T0 + 180_000, open);
    expect(rows).toHaveLength(1);
    // still listed: the run waits, whatever happened to the chat it asked in (the flow: "A card whose chat was deleted still shows here")
    expect(rows[0]).toMatchObject({ key: "workflow:nightly.json:r1:1", who: "Nightly tests", gone: true });
    const html = renderToString(<NeedsView rows={rows} />);
    expect(words(html)).toContain("Nightly tests · Waiting since");
    expect(words(html)).toContain("From a deleted chat");
    expect(words(html)).toContain("Shall I publish the fix?");
    // nothing to open: no Look first, and the card is not a button, but it can be reached by J and K
    expect(html).not.toContain("<button");
    expect(byId(NeedsView({ rows }), "needs-open")).toHaveLength(0);
    expect(byId(NeedsView({ rows }), "needs-look")).toHaveLength(0);
    expect(byId(NeedsView({ rows }), "needs-gone")).toHaveLength(1);
    expect(open).not.toHaveBeenCalled();
  });

  it("leaves out a wait step, a message step, a run with no lane yet, and a run that no longer waits", () => {
    const rows = workflowNeedRows(
      {
        wait: live({ step: 2, waiting: { kind: "wait", until: T0 } }),
        say: live({ step: 0, waiting: undefined }),
        nolane: live({ session: null }),
        starting: live({ step: -1, waiting: undefined }),
        stale: live({ step: 0, waiting: { kind: "ask", at: T0 } }),
      },
      runs,
      T0,
      vi.fn(),
    );
    expect(rows).toEqual([]);
  });

  it("falls back to the file's name, and keeps two workflows' asks apart", () => {
    const rows = workflowNeedRows({ "a.json": live({ run: "x" }), "b.json": live({ run: "r1", waiting: { kind: "ask", at: T0 + 1000 } }) }, runs, T0, vi.fn());
    expect(rows.map((r) => [r.key, r.who])).toEqual([["workflow:a.json:x:1", "a.json"], ["workflow:b.json:r1:1", "Nightly tests"]]);
  });
});
