// A coding chat through a page reload and an app restart, drawn from the mock core (item 218c, `src/sessions/mockCore.ts`). The mock
// core keeps what the app's process keeps (a chat's record, the outbox, the notices) in the tab's storage, so a reload keeps it and a
// restart drops it, and what the app writes to files (the journal) in local storage, which both keep. Nothing is lost, nothing is
// drawn twice, and a turn end that a page replays reaches no callback that acts: no title run, no second notification, no second send.
import { expect, test, type Page } from "@playwright/test";
import { mock } from "./term-find-helpers";

const PROCESS_KEY = "__manutMockCoreProcess";
const DISK_KEY = "__manutMockCoreJournal";
const FOLDER = "/home/you/code/web-app";

type Call = { op: string; [k: string]: unknown };
type Sessions = {
  draftChat(agent: string, cwd?: string): string;
  start(id: string, first: string): Promise<boolean>;
};

test.beforeEach(async () => {
  await mock("mock.reset");
});

/** The page loads with the mock core on. The first load starts from no snapshot; a reload keeps the one the first wrote. */
async function open(page: Page) {
  await page.addInitScript((diskKey) => {
    const w = window as unknown as Record<string, unknown>;
    w.__manutMockCore = true;
    w.__manutMockAgents = ["claude", "codex", "omh"];
    w.__manutPickFolder = "/home/you/code/web-app";
    // every system notification, instead of showing it
    const notes: { title: string; body?: string }[] = [];
    w.__manutNotes = notes;
    // whether the person looks at the app: a notification is shown only while they do not (`notify.ts`: visible and focused is watched).
    // A spec that wants the app unwatched on its next load sets `__mockCoreUnwatched` in the tab's storage, which a reload keeps.
    w.__watched = sessionStorage.getItem("__mockCoreUnwatched") !== "1";
    Object.defineProperty(document, "visibilityState", { get: () => (w.__watched ? "visible" : "hidden") });
    document.hasFocus = () => w.__watched as boolean;
    w.Notification = class {
      static permission = "granted";
      static requestPermission = async () => "granted";
      onclick: null | (() => void) = null;
      constructor(title: string, opts: { body?: string } = {}) {
        notes.push({ title, body: opts.body });
      }
      close() {}
    };
    // the first load starts with no snapshot of an earlier run; a reload (same tab) keeps what the page wrote
    if (!sessionStorage.getItem("__mockCoreKept")) {
      sessionStorage.setItem("__mockCoreKept", "1");
      localStorage.removeItem("manut.resume");
      localStorage.removeItem("manut.sessions.recent");
      localStorage.removeItem(diskKey);
    }
  }, DISK_KEY);
  await page.goto("/");
  await expect(page.getByTestId("menu-code")).toBeVisible();
}

const calls = (page: Page): Promise<Call[]> => page.evaluate(() => (window as unknown as { __manutSessionCalls?: Call[] }).__manutSessionCalls ?? []);
const notes = (page: Page) => page.evaluate(() => (window as unknown as { __manutNotes: { title: string; body?: string }[] }).__manutNotes.map((n) => n.body ?? n.title));
const processOf = (page: Page) =>
  page.evaluate((k) => {
    const p = JSON.parse(sessionStorage.getItem(k) || "null") as { started: string; chats: { id: number; session: string; ends: unknown[]; notices: unknown[]; events: { e: { event: string } }[] }[]; effects: unknown[] } | null;
    return p;
  }, PROCESS_KEY);
const journal = (page: Page, session: string) =>
  page.evaluate(([k, s]) => {
    const j = JSON.parse(localStorage.getItem(k!) || "{}") as Record<string, { seq: number; entries: { seq: number; cursor: number; event: { event: string; text?: string } }[] }>;
    return (j[s!]?.entries ?? []).map((e) => `${e.seq}:${e.event.event}${e.event.text ? `:${e.event.text}` : ""}`);
  }, [DISK_KEY, session]);

/** A Claude Code chat started for a new session by its first message, its answer in, its turn end worked (the outbox empty and its
 *  notice taken). Returns the session's id. */
async function chatWith(page: Page, first: string): Promise<string> {
  const id = await page.evaluate(
    async ([cwd, text]) => {
      const s = (window as unknown as { __manutSessions: Sessions }).__manutSessions;
      const id = s.draftChat("claude", cwd);
      await s.start(id, text!);
      return id;
    },
    [FOLDER, first],
  );
  await turnsEnded(page, 1);
  return id;
}
/** Say `text` in session `id`'s chat, through the page's own send path. */
async function sendIn(page: Page, id: string, text: string, ends: number) {
  await page.evaluate(
    async ([i, t]) => {
      const s = (window as unknown as { __manutSessions: { send(id: string, text: string): Promise<boolean> } }).__manutSessions;
      await s.send(i!, t!);
    },
    [id, text],
  );
  await turnsEnded(page, ends);
}
/** The core has recorded `n` turn ends of the chat, and the page has worked them (the outbox is empty, every notice taken). */
async function turnsEnded(page: Page, n: number) {
  await expect
    .poll(async () => {
      const p = await processOf(page);
      const c = p?.chats[0];
      return c ? { ends: c.events.filter((x) => x.e.event === "turn.end").length, effects: p!.effects.length, notices: c.notices.length } : null;
    })
    .toEqual({ ends: n, effects: 0, notices: 0 });
}
async function show(page: Page, id: string) {
  await page.evaluate(async (i) => {
    const { getStore } = (await import("/src/state/store.ts" as string)) as typeof import("../src/state/store");
    getStore().actions.openSession(i);
  }, id);
  await expect(page.getByTestId("session-chat")).toBeVisible();
}
/** The word each bubble of `who` carries (a bubble also holds its Copy button's and its cost line's words, which are not this spec's). */
const said = async (page: Page, who: "user" | "bot") =>
  (await page.getByTestId(`bubble-${who}`).allTextContents()).map((t) => /(first|second|third|fourth)/.exec(who === "bot" ? t.replace(/^.*You said: /, "") : t)?.[1] ?? t);

/** The ids of the effects this page took from the core's outbox, in order, and those it reported done. */
const taken = async (page: Page) => (await calls(page)).filter((c) => c.op === "outbox.take").flatMap((c) => c.keep as string[]);
const done = async (page: Page) => (await calls(page)).filter((c) => c.op === "outbox.done").flatMap((c) => c.keep as string[]);
const noticesTaken = async (page: Page) => (await calls(page)).filter((c) => c.op === "notice.take").map((c) => [c.size, c.answer]);
/** What a page started or sent on its own: a replay must cause none of it. */
const sends = async (page: Page) => (await calls(page)).filter((c) => ["chat.start", "chat.input"].includes(c.op)).map((c) => c.op);
const REPLY = (w: string) => `(Claude Code, Practice) You said: ${w}`;

test("a chat goes on through a page reload: nothing lost, nothing drawn twice, and the replayed ends run nothing", async ({ page }) => {
  await open(page);
  const id = await chatWith(page, "first");
  await sendIn(page, id, "second", 2);
  await show(page, id);
  await expect.poll(() => said(page, "bot")).toEqual(["first", "second"]);
  const before = await journal(page, id);
  const process = await processOf(page);
  // each live end was worked once by the page that heard it: its four effects taken and done, and its notice taken
  const ids = await taken(page);
  expect(ids).toHaveLength(8);
  expect(new Set(ids).size).toBe(8);
  expect(await done(page)).toEqual(ids);
  expect((await noticesTaken(page)).map((n) => n[1])).toEqual(["given", "given"]);

  await page.reload();
  await expect(page.getByTestId("menu-code")).toBeVisible();
  await show(page, id);
  // the same chat, taken up from the core's record: both exchanges, once each, in order
  await expect.poll(() => said(page, "user")).toEqual(["first", "second"]);
  await expect.poll(() => said(page, "bot")).toEqual(["first", "second"]);
  expect((await processOf(page))!.started).toBe(process!.started);
  // the replay was state only: no new agent, no message sent, no work taken or done, no notice taken, no notification, no second journal entry
  await expect.poll(() => processOf(page).then((p) => p!.chats[0]!.session)).toBe(id);
  expect(await sends(page)).toEqual([]);
  expect(await taken(page)).toEqual([]);
  expect(await done(page)).toEqual([]);
  expect(await noticesTaken(page)).toEqual([]);
  expect(await notes(page)).toEqual([]);
  expect(await journal(page, id)).toEqual(before);

  // the chat is live in the new page: the next message reaches the same agent and joins the journal after what was there
  await sendIn(page, id, "third", 3);
  await expect.poll(() => said(page, "bot")).toEqual(["first", "second", "third"]);
  expect(await sends(page)).toEqual(["chat.input"]);
  expect((await journal(page, id)).slice(0, before.length)).toEqual(before);
  expect((await journal(page, id)).filter((l) => l.includes(":user.message:"))).toEqual(before.filter((l) => l.includes(":user.message:")).concat([expect.stringMatching(/^\d+:user\.message:third$/) as unknown as string]));
  expect(REPLY("third")).toContain("third");
});

test("a turn that ends while the page reloads is drawn once, worked once and told once, and a second reload does none of it again", async ({ page }) => {
  await open(page);
  const id = await chatWith(page, "first");
  // the agent finished another turn while no page listened: the core's recorder kept it, and sent it to nobody
  await page.evaluate((i) => {
    const away = (window as unknown as { __manutMockCoreAway: (s: string, e: unknown[]) => void }).__manutMockCoreAway;
    away(i, [{ event: "turn.start" }, { event: "message", id: "m2", text: `(Claude Code, Practice) You said: second` }, { event: "turn.end", outcome: "done" }]);
  }, id);
  const waiting = await processOf(page);
  expect(waiting!.chats[0]!.notices).toHaveLength(1);
  expect(waiting!.effects).toHaveLength(4);

  // the person is elsewhere when the page loads, so the turn that ended in the dark is told to them once, in a system notification
  await page.evaluate(() => sessionStorage.setItem("__mockCoreUnwatched", "1"));
  await page.reload();
  await expect(page.getByTestId("menu-code")).toBeVisible();
  await show(page, id);
  await expect.poll(() => said(page, "bot")).toEqual(["first", "second"]);
  // its work came to this page once, and was reported done once; its notice was given once
  await expect.poll(() => done(page)).toHaveLength(4);
  const ids = await taken(page);
  expect(ids).toHaveLength(4);
  expect(ids.every((x) => x.startsWith(`${id}:`))).toBe(true);
  expect(ids.map((x) => x.split(":")[2])).toEqual(["finished", "agent_title", "branch", "title_run"]);
  expect(await done(page)).toEqual(ids);
  expect((await noticesTaken(page)).map((n) => n[1])).toEqual(["given"]);
  await expect.poll(() => notes(page)).toHaveLength(1);
  expect((await notes(page))[0]).toContain("second");
  // item 219a: every turn-end follow-up is now in the core outbox, so the temporary reload caveat line is gone
  await expect(page.getByText("This turn ended while Manut AI reloaded")).toHaveCount(0);
  expect(await sends(page)).toEqual([]);
  const after = await processOf(page);
  expect(after!.effects).toEqual([]);
  expect(after!.chats[0]!.notices).toEqual([]);

  // a second reload replays both ends again: neither is worked or told a second time, and nothing is drawn twice
  const journalled = await journal(page, id);
  await page.reload();
  await expect(page.getByTestId("menu-code")).toBeVisible();
  await show(page, id);
  await expect.poll(() => said(page, "bot")).toEqual(["first", "second"]);
  expect(await taken(page)).toEqual([]);
  expect(await done(page)).toEqual([]);
  expect(await noticesTaken(page)).toEqual([]);
  expect(await notes(page)).toEqual([]);
  expect(await sends(page)).toEqual([]);
  expect(await journal(page, id)).toEqual(journalled);
});

test("an app restart draws the chat from the journal: nothing lost, nothing doubled, and nothing started or worked", async ({ page }) => {
  await open(page);
  const id = await chatWith(page, "first");
  await sendIn(page, id, "second", 2);
  // an exchange only the journal holds: it ended while no page listened, so the page's own snapshot (`manut.resume`) never saw it
  await page.evaluate((i) => {
    const away = (window as unknown as { __manutMockCoreAway: (s: string, e: unknown[]) => void }).__manutMockCoreAway;
    away(i, [{ event: "turn.start" }, { event: "message", id: "m9", text: "(Claude Code, Practice) You said: fourth" }, { event: "turn.end", outcome: "done" }]);
  }, id);
  expect((await journal(page, id)).some((l) => l.includes("You said: fourth"))).toBe(true);
  const before = await journal(page, id);
  const process = await processOf(page);
  // the app's process starts again: its chats, outbox and notices are gone, its journal file stays
  await page.evaluate(() => (window as unknown as { __manutMockCoreRestart: () => void }).__manutMockCoreRestart());
  await page.reload();
  await expect(page.getByTestId("menu-code")).toBeVisible();
  await show(page, id);
  await expect.poll(() => said(page, "user")).toEqual(["first", "second"]);
  // the answer only the journal held is drawn once, beside the history the snapshot has: this fails if the journal is not restored
  await expect.poll(() => said(page, "bot")).toEqual(["first", "second", "fourth"]);
  const after = await processOf(page);
  expect(after!.started).not.toBe(process!.started);
  expect(after!.chats).toEqual([]);
  // no agent was started for it, nothing was sent, no work or notice came from the process that is gone, and the journal is as it was
  expect(await sends(page)).toEqual([]);
  expect(await taken(page)).toEqual([]);
  expect(await noticesTaken(page)).toEqual([]);
  expect(await notes(page)).toEqual([]);
  expect(await journal(page, id)).toEqual(before);
});

test("a core-backed steer queue survives reload without duplicating drafts and drains across an away turn end (item 219b)", async ({ page }) => {
  await open(page);
  const id = await chatWith(page, "first");
  await show(page, id);

  // Start a turn that pauses on a plan approval so it remains running while we hold a follow-up message in the core steer queue.
  await page.evaluate(async (i) => {
    const s = (window as unknown as { __manutSessions: { send(id: string, text: string): Promise<boolean> } }).__manutSessions;
    await s.send(i, "/plan");
  }, id);
  await expect(page.getByTestId("card-approval").getByText("Start working on this plan?")).toBeVisible();

  await page.evaluate(async (i) => {
    const s = (window as unknown as { __manutSessions: { send(id: string, text: string): Promise<boolean> } }).__manutSessions;
    await s.send(i, "second");
  }, id);
  await expect
    .poll(() =>
      page.evaluate(([k, s]) => {
        const p = JSON.parse(sessionStorage.getItem(k!) || "null") as { steerQueue?: Record<string, { text: string }[]> } | null;
        return (p?.steerQueue?.[s!] ?? []).map((x) => x.text);
      }, [PROCESS_KEY, id]),
    )
    .toEqual(["second"]);

  // Reload while the turn is still running: core restores the waiting bubble without duplicating it into the composer draft.
  await page.reload();
  await expect(page.getByTestId("menu-code")).toBeVisible();
  await show(page, id);
  await expect.poll(() => said(page, "user").then((u) => u.filter((x) => x === "second"))).toEqual(["second"]);
  await expect
    .poll(() =>
      page.evaluate(async (i) => {
        const { getDraft } = (await import("/src/app/drafts.ts" as string)) as typeof import("../src/app/drafts");
        return getDraft(`agent:${i}`);
      }, id),
    )
    .toBe("");

  // Turn ends while no page listens: core drains the waiting message, records it in the journal and replay ring, and empties the queue.
  await page.evaluate((i) => {
    const away = (window as unknown as { __manutMockCoreAway: (s: string, e: unknown[]) => void }).__manutMockCoreAway;
    away(i, [{ event: "turn.end", outcome: "done" }]);
  }, id);
  await expect
    .poll(() =>
      page.evaluate(([k, s]) => {
        const p = JSON.parse(sessionStorage.getItem(k!) || "null") as { steerQueue?: Record<string, { text: string }[]> } | null;
        return p?.steerQueue?.[s!] ?? [];
      }, [PROCESS_KEY, id]),
    )
    .toEqual([]);

  // Reload after the away drain: the drained user message appears once, nothing stays queued, and the journal holds it.
  await page.reload();
  await expect(page.getByTestId("menu-code")).toBeVisible();
  await show(page, id);
  await expect.poll(() => said(page, "user").then((u) => u.filter((x) => x === "second"))).toEqual(["second"]);
  expect((await journal(page, id)).some((l) => l.includes(":user.message:second"))).toBe(true);
});
