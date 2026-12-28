// What each member's row on the Team page says under their name (teamLine.ts), drawn with react-dom/server from the rows it
// is given, and the rows built from the app's own store on the demo runtime: a member who waits on the person has Look
// beside their status, one who is idle says when their last job was, and so on. The words are the design canvas's member
// states (StatesTeam.dc.html).
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang } from "../i18n";
import { MockHost, MockRuntime } from "../runtime/mock";
import { APPROVAL_SEED } from "../runtime/mock/seed";
import type { JobRow } from "../runtime/mission";
import { sendAsk } from "./home";
import { createStore, selectAsks, type Ask, type Chat } from "../state/store";
import { TeamView, teamRows, type TeamRow } from "./TeamPage";
import { rowAt } from "./teamRows";
import type { MemberStatus } from "./team";
import type { TeamLine } from "./teamLine";
import { withoutTags } from "../withoutTags";

const words = (html: string) =>
  withoutTags(html)
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
const noop = () => {};
const NOW = new Date(2026, 10, 22, 12, 0, 0).getTime();
const at = (h: number, m: number, day = 22) => new Date(2026, 10, day, h, m).getTime() / 1000;

function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  return [el, ...drawn(el.props.children as ReactNode)];
}
const byId = (view: ReactNode, id: string) => drawn(view).filter((e) => e.props["data-testid"] === id);
const member = (over: Partial<TeamRow> & { name: string }): TeamRow => ({ displayName: over.name[0].toUpperCase() + over.name.slice(1), description: "", status: "idle", open: noop, ...over });
const line = (html: string, name: string) => {
  const start = html.indexOf(`data-testid="team-line-${name}"`);
  // from the line's opening tag to the end of the row's text, past the tag's own attributes
  return start < 0 ? null : words(html.slice(start, html.indexOf("</span></span>", start) + 14).replace(/^[^>]*>/, ""));
};

afterEach(() => setLang("en"));

describe("a member's line on the Team page", () => {
  it("is drawn under the status with the role under the name, in each state's words", () => {
    setLang("en");
    const html = renderToString(
      <TeamView
        nowMs={NOW}
        members={[
          member({ name: "pim", description: "Content", status: "working", line: { kind: "doing", text: "Drafting the post", since: NOW - 38_000 } }),
          member({ name: "ton", description: "Books", status: "needs", line: { kind: "asks", text: "Allow `refund order SP-2291`?", more: 1 }, look: noop }),
          member({ name: "kit", description: "Engineer", status: "stuck", line: { kind: "stuck", reason: "Shopee did not answer." } }),
          member({ name: "nam", description: "Customer messages", status: "idle", line: { kind: "idle", last: at(9, 20) } }),
          member({ name: "buddy", description: "Your assistant", status: "paused", line: { kind: "paused", since: at(10, 30) } }),
        ]}
      />,
    );
    expect(line(html, "pim")).toBe("Drafting the post 38s");
    expect(line(html, "ton")).toBe("Allow refund order SP-2291 ? +1 more");
    expect(html).toContain("<code>refund order SP-2291</code>");
    expect(line(html, "kit")).toBe("Shopee did not answer.");
    expect(line(html, "nam")).toBe("Nothing to do right now. Last job: 09:20.");
    expect(line(html, "buddy")).toBe("Paused 10:30. Starts nothing new.");
    // the role is under the name, as the redesign's tile sets it (docs/design/redesign/flows/team.md, "See the team")
    expect(html).toMatch(/Pim<\/span><span class="tt-role" title="Content">Content<\/span>/);
    expect(html).toContain('data-kind="asks"');
  });

  it("draws no line for a row that has none, and keeps its role", () => {
    setLang("en");
    const html = renderToString(<TeamView nowMs={NOW} members={[member({ name: "kit", description: "Engineer", status: "offline" })]} />);
    expect(html).not.toContain('data-testid="team-line-kit"');
    expect(words(html)).toContain("Engineer");
  });

  it("has Look only for a member who waits on the person, and it opens that ask", () => {
    setLang("en");
    const look = vi.fn();
    const rows = [member({ name: "ton", status: "needs", line: { kind: "asks", text: "Allow `ls`?", more: 0 }, look }), member({ name: "pim", status: "idle" })];
    const html = renderToString(<TeamView nowMs={NOW} members={rows} />);
    expect(html).toContain('data-testid="team-look-ton"');
    expect(html).not.toContain('data-testid="team-look-pim"');
    expect(words(html.slice(html.indexOf('data-testid="team-look-ton"')).replace(/^[^>]*>/, ""))).toMatch(/^Look /);
    (byId(TeamView({ nowMs: NOW, members: rows }), "team-look-ton")[0].props.onClick as () => void)();
    expect(look).toHaveBeenCalledTimes(1);
  });
});

/** A store of its own on a fresh demo runtime, listing the whole team as the app does on a first run. */
async function demoStore() {
  const store = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
  await store.actions.init();
  return store;
}
const job = (over: Partial<JobRow> & { id: string }): JobRow => ({ title: "A job", bot: "nam", stage: "sent", at: at(9, 20), ...over });

describe("the rows built from the store", () => {
  afterEach(() => vi.useRealTimers());

  it("say when each idle member's last job was, from the jobs the runtime lists", async () => {
    const store = await demoStore();
    const rows = teamRows(store.getSnapshot(), { canRestart: false, jobs: [job({ id: "a", bot: "nam", at: at(9, 20) }), job({ id: "b", bot: "ton", at: at(8, 2), stage: "checked" })] });
    const by = Object.fromEntries(rows.map((r) => [r.name, r.line]));
    expect(by.nam).toEqual({ kind: "idle", last: at(9, 20) });
    expect(by.ton).toEqual({ kind: "idle", last: at(8, 2) });
    expect(by.pim).toEqual({ kind: "idle", last: null });
    expect(rows.every((r) => r.look === undefined)).toBe(true);
  });

  it("give a member whose ask waits the ask's words and a Look that opens it in their chat", async () => {
    vi.useFakeTimers();
    const store = await demoStore();
    await store.actions.selectBot("nam");
    const sent = store.actions.send("/approve");
    await vi.advanceTimersByTimeAsync(2_000);
    await sent;
    const [ask] = selectAsks(store.getState());
    const nam = teamRows(store.getSnapshot(), { canRestart: false }).find((r) => r.name === "nam")!;
    expect(nam.status).toBe("needs");
    // what the ask does, as its card's first line says it; the message itself is the card's to show (item 381a)
    expect(nam.line).toEqual({ kind: "asks", text: APPROVAL_SEED.how, more: 0 });
    expect(nam.at).toBe(ask.ts);
    // the chat it waits in, so a row knows when that chat is the one on screen
    expect(nam.lookIn).toBe("nam");
    store.actions.openPage("team");
    nam.look!();
    expect(store.getState().ui).toMatchObject({ view: "chat", focusAsk: { bot: "nam", id: ask.item.id } });
    // pressed from inside another chat of the same member, it goes to the main chat the ask is in, and does not stay where it is not
    store.dispatch({ type: "ui.thread", bot: "nam", thread: "t1" });
    nam.look!();
    expect(store.getState().ui).toMatchObject({ view: "chat", thread: null, focusAsk: { bot: "nam", id: ask.item.id } });
  });

  // Item 382c: what a member at work is on, which is where Watch leads.
  it("name what a member at work is on: the chat their turn runs in, a chat of its own too, or the job their line names", async () => {
    vi.useFakeTimers();
    const store = await demoStore();
    const row = (name: string, jobs: JobRow[] = []) => teamRows(store.getSnapshot(), { canRestart: false, jobs }).find((r) => r.name === name)!;
    const { thread } = (await sendAsk(store.actions, { to: "thread", bot: "nam" }, "Draft a reply to Mali")) as { thread: string };
    await vi.advanceTimersByTimeAsync(100);
    expect(row("nam")).toMatchObject({ status: "working", line: { kind: "doing", text: "Reading this chat" }, doing: { chat: `fold:nam:${thread}` } });
    await store.actions.selectBot("pim");
    const said = store.actions.send("Draft the weekend post");
    await vi.advanceTimersByTimeAsync(100);
    expect(row("pim")).toMatchObject({ status: "working", doing: { chat: "pim" } });
    await said;
    // a job is what they are on while no turn of theirs says anything
    expect(row("ton", [job({ id: "books", bot: "ton", title: "The books", stage: "working" })])).toMatchObject({ status: "working", line: { text: "The books" }, doing: { job: "books" } });
    // one who is free, or waits for the person, is on nothing that could be watched
    expect(row("ton").doing).toBeUndefined();
    const s = store.getSnapshot();
    const only = teamRows({ ...s, bots: s.bots.map((b) => (b.name === "kit" ? { ...b, running: true } : b)) }, { canRestart: false }).find((r) => r.name === "kit")!;
    expect([only.status, only.doing]).toEqual(["working", undefined]);
    // nor is Manut on a task that nobody has taken up, though Manut's list holds it
    const lying = [job({ id: "late", bot: "buddy", title: "Not taken up", stage: "working" })];
    const manut = teamRows({ ...s, bots: s.bots.map((b) => (b.name === "buddy" ? { ...b, running: true } : b)) }, { canRestart: false, jobs: lying }).find((r) => r.name === "buddy")!;
    expect([manut.status, manut.line, manut.doing]).toEqual(["working", { kind: "doing", text: "", since: null }, undefined]);
  });

  it("are for the members listed, or for the ones given: the side menu draws Manut in any list", async () => {
    const store = await demoStore();
    const s = store.getSnapshot();
    const names = (rows: { name: string }[]) => rows.map((r) => r.name);
    expect(names(teamRows(s, { canRestart: false }))).toEqual(["buddy", "nam", "pim", "ton", "kit"]);
    expect(names(teamRows(s, { canRestart: false, members: s.bots.filter((b) => b.name === "kit" || b.name === "buddy") }))).toEqual(["buddy", "kit"]);
    expect(teamRows(s, { canRestart: false, members: [] })).toEqual([]);
  });

  it("say since when Pause everyone holds a paused member", async () => {
    const store = await demoStore();
    await store.actions.teamPause();
    // the runtime tells the store the list changed, and the store reads it again
    await vi.waitFor(() => expect(store.getState().bots.find((b) => b.name === "nam")?.paused).toBe(true));
    const rows = teamRows(store.getSnapshot(), { canRestart: false, pausedSince: at(10, 30) });
    expect(rows.find((r) => r.name === "nam")).toMatchObject({ status: "paused", line: { kind: "paused", since: at(10, 30) } });
    // the lead keeps answering while the others are held
    expect(rows.find((r) => r.name === "buddy")?.line?.kind).toBe("idle");
  });

  it("marks a member stuck when their newest job failed or is unconfirmed, and idle again once a newer job finishes (item 359b)", async () => {
    const store = await demoStore();
    const rows = teamRows(store.getSnapshot(), {
      canRestart: false,
      jobs: [
        job({ id: "a", bot: "nam", stage: "failed", at: at(9, 20) }),
        job({ id: "b", bot: "ton", stage: "unconfirmed", at: at(9, 10) }),
        job({ id: "c1", bot: "pim", stage: "failed", at: at(8, 0) }),
        job({ id: "c2", bot: "pim", stage: "checked", at: at(9, 0) }),
      ],
    });
    expect(rows.find((r) => r.name === "nam")).toMatchObject({ status: "stuck", line: { kind: "stuck", reason: "" } });
    expect(rows.find((r) => r.name === "ton")).toMatchObject({ status: "stuck", line: { kind: "stuck", reason: "" } });
    expect(rows.find((r) => r.name === "pim")).toMatchObject({ status: "idle", line: { kind: "idle", last: at(9, 0) } });
  });
});

describe("the rows while the jobs are read, and when they could not be", () => {
  const free = job({ id: "a", bot: "nam", at: at(9, 20) });

  it("say Checking… before the first read has answered, and nobody is called Free", async () => {
    const store = await demoStore();
    const rows = teamRows(store.getSnapshot(), { canRestart: false, jobs: [], jobsRead: "loading" });
    expect(rows.length).toBeGreaterThan(1);
    expect(new Set(rows.map((r) => r.status))).toEqual(new Set(["checking"]));
    expect(rows.every((r) => r.line === null && r.at === null)).toBe(true);
  });

  it("say the check failed once it has, with no line and no time from the list read before it", async () => {
    const store = await demoStore();
    const nam = (jobsRead: "ready" | "failed") => teamRows(store.getSnapshot(), { canRestart: false, jobs: [free], jobsRead }).find((r) => r.name === "nam")!;
    expect(nam("ready")).toMatchObject({ status: "idle", line: { kind: "idle", last: at(9, 20) } });
    expect(nam("failed")).toMatchObject({ status: "unread", line: null, at: null });
  });

  it("still say what is known without the jobs: an ask that waits, and a turn that runs", async () => {
    vi.useFakeTimers();
    try {
      const store = await demoStore();
      await store.actions.selectBot("nam");
      const sent = store.actions.send("/approve");
      await vi.advanceTimersByTimeAsync(2_000);
      await sent;
      const stale = job({ id: "old", bot: "pim", stage: "working", title: "Captions", at: at(8, 0) });
      const s = store.getSnapshot();
      const rows = teamRows({ ...s, bots: s.bots.map((b) => (b.name === "pim" ? { ...b, running: true } : b)) }, { canRestart: false, jobs: [stale], jobsRead: "failed" });
      expect(rows.find((r) => r.name === "nam")).toMatchObject({ status: "needs" });
      // at work by the runtime's own word, and not by a job read before the read that failed
      expect(rows.find((r) => r.name === "pim")).toMatchObject({ status: "working", line: { kind: "doing", text: "" } });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("when what a row says came to be", () => {
  const chat = (over: Partial<Chat> = {}) => ({ messages: [], lastTurn: null, ...over }) as Pick<Chat, "messages" | "lastTurn">;
  const said = (ts: number) => ({ id: String(ts), role: "assistant" as const, text: "Done.", ts });
  const ask = (ts: number) => ({ bot: "nam", ts, item: {} }) as unknown as Ask;
  const when = (status: MemberStatus, over: { line?: TeamLine | null; asks?: Ask[]; jobs?: JobRow[]; chat?: Pick<Chat, "messages" | "lastTurn"> } = {}) =>
    rowAt({ status, line: over.line ?? null, asks: over.asks ?? [], jobs: over.jobs ?? [], chat: over.chat });

  it("is when the newest ask was raised", () => {
    expect(when("needs", { asks: [ask(at(9, 0)), ask(at(10, 5)), ask(at(8, 0))] })).toBe(at(10, 5));
  });

  it("is when the pause began, and none when the runtime does not say", () => {
    expect(when("paused", { line: { kind: "paused", since: at(10, 30) } })).toBe(at(10, 30));
    expect(when("paused", { line: { kind: "paused", since: null } })).toBeNull();
  });

  it("is when the turn stopped or the job failed, whichever was later", () => {
    const lastTurn = { outcome: "error", endedAt: at(9, 0) * 1000 } as Chat["lastTurn"];
    const failed = job({ id: "f", stage: "failed", at: at(9, 40) });
    expect(when("stuck", { chat: chat({ lastTurn }) })).toBe(at(9, 0));
    expect(when("stuck", { jobs: [failed] })).toBe(at(9, 40));
    expect(when("stuck", { chat: chat({ lastTurn }), jobs: [failed] })).toBe(at(9, 40));
    // a turn that ended well after the job failed is not why the member needs a look
    expect(when("stuck", { chat: chat({ lastTurn: { outcome: "ok", endedAt: at(11, 0) * 1000 } as unknown as Chat["lastTurn"] }), jobs: [failed] })).toBe(at(9, 40));
  });

  it("is the last thing that happened with a member who is free: a finished job, or the last message of their chat", () => {
    const last: TeamLine = { kind: "idle", last: at(9, 20) };
    expect(when("idle", { line: last })).toBe(at(9, 20));
    expect(when("idle", { line: last, chat: chat({ messages: [said(at(8, 0)), said(at(10, 0))] }) })).toBe(at(10, 0));
    expect(when("idle", { line: { kind: "idle", last: null }, chat: chat() })).toBeNull();
  });

  it("is none for a member at work, one who cannot be reached, and one whose status is not known", () => {
    const busy = { asks: [ask(at(9, 0))], jobs: [job({ id: "a" })], chat: chat({ messages: [said(at(9, 0))] }) };
    for (const status of ["working", "offline", "checking", "unread"] as const) expect(when(status, busy), status).toBeNull();
  });
});
