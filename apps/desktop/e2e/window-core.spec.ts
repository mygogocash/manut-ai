// A lane's own window through a reload of main and a reload of itself, with a chat running and an ask open, reading the core itself (items
// 221b and 221c). Main's page runs the mock core (item 218c, `src/sessions/mockCore.ts`), which keeps the journal in local storage; the
// window's page, in the same browser, stands in for the shell as e2e/lane-pane-window.spec.ts does, and answers the core's commands a
// window may make (`core_hello`, `core_subscribe`, `journal_read`, `core_lane_answer`, and since item 221d `core_lane_send` and
// `core_lane_stop`) from that same journal, as the Rust shell answers them from the app's. What is read: the window draws the conversation
// and the open ask from the core while main is away, answers the ask through the core bound to the exact ask it drew, once however often
// it is pressed, says what became of it, shows what came before this run of the app, and says when part of the conversation could not be
// shown; since item 221d it also sends and stops through the core, keeps its words across a reload, and reads a card main settled. The
// shell's own checks (the lane shown, its display, the ask's generation, the command id, the one input path) are held by the Rust tests
// (`agent_chat/adopt.rs`, `windows.rs`, `lib.rs`, `session_core/lane_commands.rs`).
import { expect, test, type Page } from "@playwright/test";
import { mock } from "./term-find-helpers";

const DISK_KEY = "__manutMockCoreJournal";
const FOLDER = "/home/you/code/web-app";
/** The display generation the stood-in shell showed the window the lane under. */
const DISPLAY = 2;

type JournalEntry = { cursor: number; session: string; seq: number; at: number; event: Record<string, unknown> };
type Answered = { session: string; display: number; command: Record<string, unknown> };

test.beforeEach(async () => {
  await mock("mock.reset");
});

/** Main's page, with the mock core on and nothing kept from an earlier test. */
async function openMain(page: Page) {
  await page.addInitScript((diskKey) => {
    const w = window as unknown as Record<string, unknown>;
    w.__manutMockCore = true;
    w.__manutMockAgents = ["claude", "codex", "omh"];
    w.__manutPickFolder = "/home/you/code/web-app";
    if (!sessionStorage.getItem("__mockCoreKept")) {
      sessionStorage.setItem("__mockCoreKept", "1");
      localStorage.removeItem("manut.resume");
      localStorage.removeItem("manut.sessions.recent");
      localStorage.removeItem(diskKey);
      localStorage.removeItem("__manutMockLaneHeld");
    }
  }, DISK_KEY);
  await page.goto("/");
  await expect(page.getByTestId("menu-code")).toBeVisible();
}

const journal = (page: Page, session: string): Promise<JournalEntry[]> =>
  page.evaluate(([k, s]) => (JSON.parse(localStorage.getItem(k!) || "{}") as Record<string, { entries: JournalEntry[] }>)[s!]?.entries ?? [], [DISK_KEY, session]);

/** A Claude Code chat started for a new session with `first`, through the page's own path. Returns the session's id. */
async function startChat(page: Page, first: string): Promise<string> {
  return page.evaluate(
    async ([cwd, text]) => {
      const s = (window as unknown as { __manutSessions: { draftChat(agent: string, cwd?: string): string; start(id: string, first: string): Promise<boolean> } }).__manutSessions;
      const id = s.draftChat("claude", cwd);
      await s.start(id, text!);
      return id;
    },
    [FOLDER, first],
  );
}
async function sendIn(page: Page, id: string, text: string) {
  await page.evaluate(
    async ([i, t]) => {
      await (window as unknown as { __manutSessions: { send(id: string, text: string): Promise<boolean> } }).__manutSessions.send(i!, t!);
    },
    [id, text],
  );
}
/** The journal holds an open approval of `id`'s chat, stamped by the core: its request id and generation. */
async function askOpen(page: Page, id: string): Promise<{ rid: string; gen: number }> {
  await expect.poll(async () => (await journal(page, id)).some((e) => e.event.event === "approval.request")).toBe(true);
  const ask = (await journal(page, id)).filter((e) => e.event.event === "approval.request").at(-1)!;
  expect(typeof ask.event.ask_gen).toBe("number");
  return { rid: String(ask.event.request_id), gen: ask.event.ask_gen as number };
}

/** The window's page: the shell stood in as a second window showing lane `session` sees it, with the core's four window commands answered
 *  from the journal main's mock core keeps. `runFrom` is the seq this run of the app began at: entries before it come only from
 *  `journal_read`, as an earlier run's do. `skip` is a seq the subscription leaves out, as a core that could not send it. */
async function openWindow(page: Page, session: string, opts: { runFrom?: number; skip?: number } = {}) {
  await page.addInitScript(
    ([lane, diskKey, display, runFrom, skip]) => {
      const w = window as unknown as Record<string, any>;
      w.__MANUT_IN_PROCESS__ = true;
      let n = 0;
      const target = { kind: "lane", laneId: lane };
      const secondary = { label: "secondary", role: "secondary", target, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: display };
      const state = { sequence: 0, snapshot: null as unknown, away: false, commands: [] as string[], answers: [] as unknown[], receipt: { status: "accepted" } as unknown, handlers: [] as number[], sends: [] as unknown[], sendRefuse: "", sendLost: false, stops: [] as (number | string)[], stopArgs: [] as Record<string, unknown>[], stopReceipt: { status: "stopped" } as unknown };
      w.__shell = state;
      // the shell's hints come down the channel the page gave `windows_hear` (item 266), each message written with its index
      let hinted = 0;
      const hint = () => state.handlers.forEach((h) => w[`_${h}`]?.({ message: "changed", index: hinted++ }));
      w.__shellPublish = (view: unknown) => {
        state.sequence += 1;
        state.snapshot = { kind: "snapshot", identity: { version: 1, ownerEpoch: 1, scopeGeneration: 1, displayGeneration: display, target, sequence: state.sequence }, view };
        state.away = false;
        hint();
      };
      // main's page is reloading: the shell has nothing from it for now
      w.__shellAway = () => {
        state.away = true;
        hint();
      };
      const entries = (): any[] => (JSON.parse(localStorage.getItem(diskKey) || "{}")[lane]?.entries ?? []);
      const heldKey = "__manutMockLaneHeld";
      const heldAll = (): any[] => JSON.parse(localStorage.getItem(heldKey) || "[]");
      w.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "secondary" }, currentWebview: { label: "secondary", windowLabel: "secondary" } },
        transformCallback: (callback: unknown) => {
          const id = ++n;
          w[`_${id}`] = callback;
          return id;
        },
        unregisterCallback: () => {},
        invoke: async (cmd: string, args: any) => {
          state.commands.push(cmd);
          switch (cmd) {
            case "windows_bootstrap":
              return secondary;
            case "windows_snapshot":
              if (state.away) throw "not_available";
              if (!state.snapshot) throw "snapshot_required";
              return state.snapshot;
            case "windows_hear":
              state.handlers.push(args.onHint.id);
              return null;
            case "core_hello":
              return { protocol: 1, started: "spec-run", cursor: Math.max(0, ...entries().map((e) => e.cursor)), page: 1 };
            case "core_subscribe": {
              // this run's entries after the cursor, then each as the core keeps it, on the page's channel in order
              let index = 0;
              let last = args.after;
              const send = (replay: boolean) => {
                for (const e of entries()) {
                  if (e.cursor <= last || e.seq < runFrom || e.seq === skip) continue;
                  last = e.cursor;
                  w[`_${args.onEvent.id}`]?.({ message: { ...e, replay }, index: index++ });
                }
              };
              send(true);
              setInterval(() => send(false), 50);
              return { subscription: 1, from: args.after, missing: [] };
            }
            case "journal_read": {
              if (args.session !== lane) throw "this window does not show that lane";
              const older = entries().filter((e) => args.before === undefined || e.seq < args.before);
              const page = older.slice(-50);
              return { entries: page, more: page.length > 0 && page[0].seq > 1 };
            }
            case "core_lane_answer":
              if (args.session !== lane || args.display !== display) throw "this window does not show that lane";
              state.answers.push({ session: args.session, display: args.display, command: args.command });
              return state.receipt;
            // item 221d: a send and a stop of the lane, refused for any other lane or display as the shell refuses them; a lost answer is a
            // call that never comes back with one. Since item 221e a send is held for main's page under its command id, once, in the store
            // main's mock core takes it from (`CORE_HELD_KEY`), and a Stop names its turn
            case "core_lane_send": {
              if (args.session !== lane || args.display !== display) throw "this window does not show that lane";
              state.sends.push({ commandId: args.commandId, text: args.text });
              if (state.sendLost) throw "the connection to the app was lost";
              if (state.sendRefuse) return { status: "refused", code: state.sendRefuse };
              const all = heldAll();
              if (!all.some((r) => r.session === lane && r.command_id === args.commandId)) {
                all.push({ session: lane, command_id: args.commandId, state: "held", text: args.text });
                localStorage.setItem(heldKey, JSON.stringify(all));
              }
              return { status: "held" };
            }
            case "core_lane_held":
              if (args.session !== lane || args.display !== display) throw "this window does not show that lane";
              return heldAll()
                .filter((r) => r.session === lane && r.state !== "with_main" && r.state !== "cancelled")
                .map((r) => ({ command_id: r.command_id, state: r.state, ...(r.state !== "going" && typeof r.text === "string" ? { text: r.text } : {}) }));
            case "core_lane_unsend": {
              if (args.session !== lane || args.display !== display) throw "this window does not show that lane";
              const all = heldAll();
              const r = all.find((x) => x.session === lane && x.command_id === args.commandId);
              if (!r) return null;
              if (!["held", "not_sent", "unconfirmed", "expired"].includes(r.state)) return { command_id: r.command_id, state: r.state };
              const text = r.text;
              r.state = "cancelled";
              delete r.text;
              localStorage.setItem(heldKey, JSON.stringify(all));
              return { command_id: r.command_id, state: "cancelled", text };
            }
            case "core_lane_stop":
              if (args.session !== lane || args.display !== display) throw "this window does not show that lane";
              state.stopArgs.push({ ...(args.turn !== undefined ? { turn: args.turn } : {}), ...(args.turnId !== undefined ? { turnId: args.turnId } : {}) });
              state.stops.push(args.turn ?? args.turnId);
              return state.stopReceipt;
            // item 221j: the running turn's words main's mock core keeps beside the journal, masked (`CORE_STREAM_KEY`), refused for any
            // other lane or display as the shell refuses them
            case "core_lane_stream": {
              if (args.session !== lane || args.display !== display) throw "this window does not show that lane";
              const kept = JSON.parse(localStorage.getItem("__manutMockCoreStream") || "{}")[lane];
              return kept ?? null;
            }
            default:
              return null;
          }
        },
      };
    },
    [session, DISK_KEY, DISPLAY, opts.runFrom ?? 0, opts.skip ?? -1] as const,
  );
  await page.goto("/");
  await expect(page.getByTestId("second-window")).toHaveAttribute("data-screen", "loading");
}

/** What main publishes of the lane before it goes away: its title and the person's first message, as main's projection drew it. */
const publishLane = (page: Page, words: string) =>
  page.evaluate((w) => (window as any).__shellPublish({ kind: "lane", title: "Clean the build", draft: "", offset: 0, hasMore: false, items: [{ kind: "text", itemId: "local-s1", text: w }] }), words);
const away = (page: Page) => page.evaluate(() => (window as any).__shellAway());
const answers = (page: Page): Promise<Answered[]> => page.evaluate(() => (window as any).__shell.answers);
const commands = (page: Page): Promise<string[]> => page.evaluate(() => [...new Set((window as any).__shell.commands as string[])].sort());
/** Everything a lane's window may ask of the shell: its bridge and the core's four window commands (`CORE_WINDOW_COMMANDS`). */
const ALLOWED = new Set(["windows_bootstrap", "windows_snapshot", "windows_hear", "windows_enqueue", "windows_receipt", "windows_menu_take", "plugin:event|listen", "core_hello", "core_subscribe", "journal_read", "core_lane_answer", "core_lane_send", "core_lane_stop", "core_lane_held", "core_lane_unsend", "core_lane_stream"]);
const card = (page: Page) => page.getByTestId("second-ask");

test("main reloads with a chat running and an ask open: the window goes on from the core and answers the ask through it, once", async ({ page, context }) => {
  await openMain(page);
  const id = await startChat(page, "/approve clean the build");
  const ask = await askOpen(page, id);
  const win = await context.newPage();
  await openWindow(win, id);
  await publishLane(win, "/approve clean the build");
  await expect(win.getByTestId("second-window")).toHaveAttribute("data-screen", "ready");

  // main's page reloads: the shell has nothing from it, and the window draws the conversation and the open ask from the core
  await away(win);
  await page.reload();
  await expect(page.getByTestId("menu-code")).toBeVisible();
  await expect(win.getByTestId("second-waiting")).toBeVisible();
  await expect(card(win)).toHaveCount(1);
  await expect(card(win)).toHaveAttribute("data-state", "open");
  await expect(card(win).locator("h2")).toHaveText("Run a command on this Mac?");
  await expect(win.getByTestId("second-ask-action")).toContainText("rm -rf ./build");
  // the person's message is drawn once: main's row and the core's are the same row
  await expect(win.getByTestId("second-row").filter({ hasText: "/approve clean the build" })).toHaveCount(1);
  await expect(win.getByTestId("second-older-in-main")).toHaveCount(0);
  await expect(win.getByTestId("second-feed-cut")).toHaveCount(0);

  // its buttons do not wait for main: pressed twice, the core is asked once, for the exact ask the window drew
  const approve = win.getByTestId("second-ask-once");
  await expect(approve).toBeEnabled();
  await approve.dblclick();
  await expect(win.getByTestId("second-ask-settled")).toContainText("Approved");
  await expect(win.getByTestId("second-ask-once")).toHaveCount(0);
  const sent = await answers(win);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toEqual({ session: id, display: DISPLAY, command: { command_id: expect.stringMatching(/^window-/), request_id: ask.rid, option: "once", seen_revision: 1, ask_gen: ask.gen, by: "local:owner" } });
  // and it asked the shell for nothing past what a lane's window may
  for (const c of await commands(win)) expect(ALLOWED.has(c), c).toBe(true);
});

// Item 221i: Kit's words under a command are main's reading, given to the core once per ask and generation; the window draws them from the
// core while main reloads, and the core holds them once however often main's page changes or loads again.
test("Kit's line under a command is kept by the core once, drawn in the window under the command, and still there when main reloads", async ({ page, context }) => {
  await openMain(page);
  const id = await startChat(page, "/approve clean the build");
  const ask = await askOpen(page, id);
  const saysLines = async () => (await journal(page, id)).filter((e) => e.event.event === "ask.says");
  await expect.poll(async () => (await saysLines()).length).toBe(1);
  const kept = (await saysLines())[0]!.event;
  expect(kept).toMatchObject({ request_id: ask.rid, ask_gen: ask.gen });
  const words = (kept.says as string[])[0]!;
  expect(words.length).toBeGreaterThan(0);
  const win = await context.newPage();
  await openWindow(win, id);
  await publishLane(win, "/approve clean the build");
  await expect(win.getByTestId("second-window")).toHaveAttribute("data-screen", "ready");
  await away(win);
  await page.reload();
  await expect(page.getByTestId("menu-code")).toBeVisible();
  await expect(card(win)).toHaveAttribute("data-state", "open");
  const action = win.getByTestId("second-ask-action");
  await expect(action).toContainText("rm -rf ./build");
  await expect(action).toContainText(words);
  await win.screenshot({ path: "/tmp/lead-cc/shots/221i/window-kit-line.png" });
  // main's page loaded again and read the same ask: the core still holds one line for it
  await expect.poll(async () => (await saysLines()).length).toBe(1);
  // the line is words only: the window's buttons are the plain card's and the answer goes as before
  await win.getByTestId("second-ask-once").click();
  await expect(win.getByTestId("second-ask-settled")).toContainText("Approved");
  expect((await answers(win)).length).toBe(1);
});

test("the window reloads with a chat running and an ask open: it reads the core again, shows what came before this run, and says an ask settled elsewhere", async ({ page, context }) => {
  await openMain(page);
  const id = await startChat(page, "first");
  await expect.poll(async () => (await journal(page, id)).some((e) => e.event.event === "turn.end")).toBe(true);
  const runFrom = (await journal(page, id)).length + 1;
  await sendIn(page, id, "/approve clean the build");
  await askOpen(page, id);
  // the first turn is an earlier run's here: the window reads it from the journal's file, not its subscription
  const win = await context.newPage();
  await openWindow(win, id, { runFrom });
  await publishLane(win, "first");
  await expect(win.getByTestId("second-window")).toHaveAttribute("data-screen", "ready");

  // the window's page reloads, main answers it again, then main goes away
  await win.reload();
  await publishLane(win, "first");
  await expect(win.getByTestId("second-window")).toHaveAttribute("data-screen", "ready");
  await away(win);
  await expect(win.getByTestId("second-waiting")).toBeVisible();
  await expect(card(win)).toHaveCount(1);
  // what came before this run is drawn once, above this run's, and the journal reached the session's start, so nothing is said of older
  await expect(win.getByTestId("second-row").filter({ hasText: /^first$/ })).toHaveCount(1);
  await expect(win.getByTestId("second-row").filter({ hasText: "You said: first" })).toHaveCount(1);
  await expect(win.getByTestId("second-row").filter({ hasText: "/approve clean the build" })).toHaveCount(1);
  await expect(win.getByTestId("second-older-in-main")).toHaveCount(0);
  expect(await win.evaluate(() => ((window as any).__shell.commands as string[]).filter((c) => c === "journal_read").length)).toBe(1);

  // someone else decided first (main, a phone): the core refuses the window's late answer, and the window says so and offers nothing more
  await win.evaluate(() => ((window as any).__shell.receipt = { status: "refused", code: "already_decided", decided_by: "phone:dev-7", option: "deny" }));
  await win.getByTestId("second-ask-deny").click();
  await expect(win.getByTestId("second-ask-note")).toHaveText("Answered elsewhere");
  await expect(win.getByTestId("second-ask-deny")).toHaveCount(0);
  expect(await answers(win)).toHaveLength(1);
});

test("the window says when part of the conversation could not be shown, never a silent gap", async ({ page, context }) => {
  await openMain(page);
  const id = await startChat(page, "/approve clean the build");
  await askOpen(page, id);
  const win = await context.newPage();
  // the core could not send the turn's start: the window holds the message before it and the ask after it
  const skip = (await journal(page, id)).find((e) => e.event.event === "turn.start")!.seq;
  await openWindow(win, id, { skip });
  await publishLane(win, "/approve clean the build");
  await expect(win.getByTestId("second-window")).toHaveAttribute("data-screen", "ready");
  await away(win);
  await expect(win.getByTestId("second-feed-cut")).toHaveText("Part of this conversation could not be shown here. Check the main window for more of it.");
});

// Item 221d: while main reloads, the window's Send and Stop go through the core and do not wait for main, its words survive a reload of
// either page, and a card settled elsewhere reads settled once the core says so. Item 221e: a send is held for main's page, which sends it
// through its own send when it is back, once; one taken back before is never sent; and a Stop names the turn the window was shown.
const sends = (page: Page): Promise<{ commandId: string; text: string }[]> => page.evaluate(() => (window as any).__shell.sends);
const stops = (page: Page): Promise<number[]> => page.evaluate(() => (window as any).__shell.stops);
const shellSet = (page: Page, patch: Record<string, unknown>) => page.evaluate((p) => Object.assign((window as any).__shell, p), patch);
const said = (entries: JournalEntry[], text: string) => entries.filter((e) => e.event.event === "user.message" && e.event.text === text);

test("main away: the window's message is held once, taken back or sent by main when it is back, and Stop names its turn", async ({ page, context }) => {
  await openMain(page);
  const id = await startChat(page, "first");
  await expect.poll(async () => (await journal(page, id)).some((e) => e.event.event === "turn.end")).toBe(true);
  const win = await context.newPage();
  await openWindow(win, id);
  await publishLane(win, "first");
  await expect(win.getByTestId("second-window")).toHaveAttribute("data-screen", "ready");

  // main's page is gone for now: nothing of it can take a message
  await away(win);
  await page.goto("about:blank");
  await expect(win.getByTestId("second-waiting")).toHaveText("The main window is reloading. What you send here waits and goes from the main window once it is back. You can still stop here, and what you type is kept.");

  // Send does not wait for main: pressed twice, one message is held, under one command id, and the box clears
  const input = win.getByTestId("second-input");
  await input.fill("check the totals");
  await win.getByTestId("second-send").dblclick();
  await expect(input).toHaveValue("");
  expect(await sends(win)).toEqual([{ commandId: expect.stringMatching(/^window-/), text: "check the totals" }]);
  const rows = win.getByTestId("second-held-row");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveAttribute("data-state", "held");
  await expect(rows.first().getByTestId("second-held-state")).toHaveText("Waiting for the main window. It is sent from there once it is back.");

  // a second message, taken back before main is back: its words return to the box, by keyboard, and it is never sent
  await input.fill("not this one");
  await win.getByTestId("second-send").click();
  await expect(rows).toHaveCount(2);
  await input.fill("kept");
  await rows.nth(1).getByTestId("second-held-back").focus();
  await win.keyboard.press("Enter");
  await expect(input).toHaveValue("kept\n\nnot this one");
  await expect(input).toBeFocused();
  await expect(rows).toHaveCount(1);

  // the lane holds as many as it may: refused, and the words stay
  await shellSet(win, { sendRefuse: "full" });
  await win.getByTestId("second-send").click();
  await expect(win.getByTestId("second-note")).toHaveText("Not sent: several messages are already waiting for the main window. Send this once they have gone.");
  await expect(input).toHaveValue("kept\n\nnot this one");
  // the answer is lost: said so, kept as unknown, and never sent again by itself
  await shellSet(win, { sendRefuse: "", sendLost: true });
  await win.getByTestId("second-send").click();
  await expect(win.getByTestId("second-note")).toHaveText("Could not confirm it was sent. Look in the conversation before sending it again.");
  await expect(input).toHaveValue("kept\n\nnot this one");
  await shellSet(win, { sendLost: false });
  expect(new Set((await sends(win)).map((s) => s.commandId)).size).toBe(4);

  // one that waited past the core's time (item 221f, `HELD_WAIT`) is said so, never sent later, and its words go back in the box by keyboard
  await win.evaluate((lane) => {
    const all = JSON.parse(localStorage.getItem("__manutMockLaneHeld") ?? "[]");
    all.push({ session: lane, command_id: "window-old", state: "expired", text: "too late" });
    localStorage.setItem("__manutMockLaneHeld", JSON.stringify(all));
  }, id);
  const expired = win.locator('[data-testid="second-held-row"][data-state="expired"]');
  await expect(expired).toHaveCount(1);
  await expect(expired.getByTestId("second-held-state")).toHaveText("Not sent: the main window did not come back in time, so it will not be sent later.");
  await expired.getByTestId("second-held-back").focus();
  await win.keyboard.press("Enter");
  await expect(input).toHaveValue("kept\n\nnot this one\n\ntoo late");
  await expect(input).toBeFocused();
  await expect(expired).toHaveCount(0);

  // main is back: it takes the chat up and sends the held message through its own send, once
  await page.goto("/");
  await expect(page.getByTestId("menu-code")).toBeVisible();
  await expect.poll(async () => said(await journal(page, id), "check the totals").length).toBe(1);
  expect(said(await journal(page, id), "not this one")).toEqual([]);
  expect(said(await journal(page, id), "too late")).toEqual([]);
  // under main's own id: it went the way every message of main's goes
  expect(said(await journal(page, id), "check the totals")[0]!.event.id).toMatch(/^local-s/);
  // main has it: the window lists it no more
  await expect(rows).toHaveCount(0);
  await page.waitForTimeout(1_000);
  expect(said(await journal(page, id), "check the totals")).toHaveLength(1);

  // a turn runs: the window's Stop names the turn the core numbered, and one that has ended is said so
  await sendIn(page, id, "/approve clean the build");
  await askOpen(page, id);
  const running = (await journal(page, id)).filter((e) => e.event.event === "turn.start").at(-1)!.event.turn;
  expect(typeof running).toBe("number");
  await win.getByTestId("second-stop").click();
  await expect.poll(() => stops(win)).toEqual([running]);
  await expect(win.getByTestId("second-note")).toHaveText("");
  await shellSet(win, { stopReceipt: { status: "refused", code: "ended" } });
  await win.getByTestId("second-stop").click();
  await expect(win.getByTestId("second-note")).toHaveText("That turn had already ended, so nothing was stopped.");
  for (const c of await commands(win)) expect(ALLOWED.has(c), c).toBe(true);
});

test("the words typed while main reloads survive the window's own reload, and start the box again", async ({ page, context }) => {
  await openMain(page);
  const id = await startChat(page, "first");
  const win = await context.newPage();
  await openWindow(win, id);
  await publishLane(win, "first");
  await expect(win.getByTestId("second-window")).toHaveAttribute("data-screen", "ready");
  await away(win);
  await page.reload();
  await win.getByTestId("second-input").fill("half a thought, typed while main was away");
  // the window loads again, and main answers with its older draft, which never had these words
  await win.reload();
  await publishLane(win, "first");
  await expect(win.getByTestId("second-window")).toHaveAttribute("data-screen", "ready");
  await expect(win.getByTestId("second-input")).toHaveValue("half a thought, typed while main was away");
});

test("a card main settles while the window reads the core reads settled in the window, with nothing pressed there", async ({ page, context }) => {
  await openMain(page);
  const id = await startChat(page, "/approve clean the build");
  await askOpen(page, id);
  const win = await context.newPage();
  await openWindow(win, id);
  await publishLane(win, "/approve clean the build");
  await expect(win.getByTestId("second-window")).toHaveAttribute("data-screen", "ready");
  await away(win);
  await page.reload();
  await expect(page.getByTestId("menu-code")).toBeVisible();
  await expect(card(win)).toHaveAttribute("data-state", "open");

  // main's own card, after its reload, decides the ask: the core journals the decision, and the window reads it
  await page.evaluate(async (i) => {
    const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: { openSession(id: string): void } } };
    store.getStore().actions.openSession(i);
  }, id);
  await page.getByTestId("timeline").getByTestId("card-approval").getByRole("button", { name: "Approve", exact: true }).click();
  await expect.poll(async () => (await journal(page, id)).some((e) => e.event.event === "ask.decided")).toBe(true);
  await expect(card(win)).toHaveAttribute("data-state", "settled");
  await expect(win.getByTestId("second-ask-once")).toHaveCount(0);
  expect(await answers(win)).toEqual([]);
});

// Item 221h: a long history is paged back, a page at a time, above what the window shows, and nothing is drawn twice.
test("the window pages back through a long history by the button and by scrolling to the top, and says nothing of older once it reached the start", async ({ page, context }) => {
  await openMain(page);
  const id = await startChat(page, "first");
  await expect.poll(async () => (await journal(page, id)).some((e) => e.event.event === "turn.end")).toBe(true);
  // 120 earlier entries in the journal's file: the real ones move up behind them, so this run begins at seq 121 and the mock core's page of
  // 50 makes three pages of older history (50, 50 and 20)
  const OLD = 120;
  await page.evaluate(
    ([key, session, n]) => {
      const j = JSON.parse(localStorage.getItem(key as string) || "{}");
      const mine = j[session as string].entries as { cursor: number; seq: number; at: number; session: string; event: unknown }[];
      const shifted = mine.map((e) => ({ ...e, cursor: e.cursor + (n as number), seq: e.seq + (n as number) }));
      const old = Array.from({ length: n as number }, (_, i) => ({ cursor: i + 1, session, seq: i + 1, at: 1_700_000_000_000 + i, event: { event: "message", id: `old-${i + 1}`, text: `old ${i + 1}` } }));
      j[session as string].entries = [...old, ...shifted];
      localStorage.setItem(key as string, JSON.stringify(j));
    },
    [DISK_KEY, id, OLD],
  );
  const win = await context.newPage();
  await openWindow(win, id, { runFrom: OLD + 1 });
  await publishLane(win, "first");
  await expect(win.getByTestId("second-window")).toHaveAttribute("data-screen", "ready");
  await away(win);
  await expect(win.getByTestId("second-waiting")).toBeVisible();

  const row = (words: string) => win.getByTestId("second-row").filter({ hasText: new RegExp(`^${words}$`) });
  // the first page is read at the start: 71 to 120, and the rest is one press away, not said as only in main's window
  await expect(row("old 120")).toHaveCount(1);
  await expect(row("old 71")).toHaveCount(1);
  await expect(row("old 70")).toHaveCount(0);
  await expect(win.getByTestId("second-older-show")).toBeVisible();
  await expect(win.getByTestId("second-older-in-main")).toHaveCount(0);
  await win.screenshot({ path: "/tmp/lead-cc/shots/221h/older-button.png" });

  // the button reads the page before the oldest one held: 21 to 70, above, and the rows the person was reading have not moved apart
  await win.getByTestId("second-older-show").click();
  await expect(row("old 21")).toHaveCount(1);
  await expect(row("old 20")).toHaveCount(0);
  await expect(row("old 71")).toHaveCount(1);

  // scrolling to the top reads the last page, which reaches the session's start
  await win.getByTestId("second-transcript").evaluate((el) => {
    el.scrollTop = 0;
    el.dispatchEvent(new Event("scroll"));
  });
  await expect(row("old 1")).toHaveCount(1);
  await expect(row("old 20")).toHaveCount(1);
  await expect(win.getByTestId("second-older-show")).toHaveCount(0);
  await expect(win.getByTestId("second-older-in-main")).toHaveCount(0);
  // each row once, whatever the page it came on
  for (const n of [1, 20, 21, 70, 71, 120]) await expect(row(`old ${n}`)).toHaveCount(1);
  await win.screenshot({ path: "/tmp/lead-cc/shots/221h/older-paged.png" });
  // one read for the first page and one for each press; the shell was asked for nothing a lane's window may not ask
  expect(await win.evaluate(() => ((window as any).__shell.commands as string[]).filter((c) => c === "journal_read").length)).toBe(3);
  for (const c of await commands(win)) expect(ALLOWED.has(c), c).toBe(true);
});

// Item 221j: a running turn's words, which the journal never keeps, drawn in the window while main reloads, from what the core keeps beside
// the journal; and once the turn ends, the final words in their place, drawn once.
test("main reloads while a turn is writing its answer: the window shows the words as they come, then the final answer once", async ({ page, context }) => {
  await openMain(page);
  const id = await startChat(page, "first");
  await expect.poll(async () => (await journal(page, id)).some((e) => e.event.event === "turn.end")).toBe(true);
  const win = await context.newPage();
  await openWindow(win, id);
  await publishLane(win, "first");
  await expect(win.getByTestId("second-window")).toHaveAttribute("data-screen", "ready");

  // main's page reloads, and meanwhile the agent starts a turn and writes, as the app's process hears it with no page listening
  await away(win);
  await page.reload();
  await expect(page.getByTestId("menu-code")).toBeVisible();
  const coreAway = (events: unknown[]) => page.evaluate(([s, e]) => (window as any).__manutMockCoreAway(s, e), [id, events] as const);
  await coreAway([
    { event: "turn.start" },
    { event: "delta", text: "Reading the build script.\n" },
    { event: "delta", text: "The cache key is sk-ant-api03-AbCdEfGhIj" },
    { event: "delta", text: "KlMnOpQrStUvWxYz0123456789AbCdEfGhIjKl.\nNow clea" },
  ]);
  const rows = win.getByTestId("second-row");
  await expect(rows.filter({ hasText: "Reading the build script." })).toHaveCount(1);
  await expect(rows.filter({ hasText: "The cache key is" })).toHaveCount(1);
  // masked before it was kept, and the line still being written is not shown, as in main's chat
  await expect(win.getByTestId("second-window")).not.toContainText("AbCdEfGhIjKlMn");
  await expect(win.getByTestId("second-window")).not.toContainText("Now clea");
  await win.screenshot({ path: "/tmp/lead-cc/shots/221j/streaming.png" });

  // more words come
  await coreAway([{ event: "delta", text: "ning the folder.\n" }]);
  await expect(rows.filter({ hasText: "Now cleaning the folder." })).toHaveCount(1);

  // the turn ends: its message holds the words now, drawn once, and the streamed copy is gone
  await coreAway([
    { event: "message", id: "m9", text: "Reading the build script.\nNow cleaning the folder.\nDone: the build folder is clean." },
    { event: "turn.end", outcome: "done" },
  ]);
  await expect(rows.filter({ hasText: "Done: the build folder is clean." })).toHaveCount(1);
  await expect(rows.filter({ hasText: "Now cleaning the folder." })).toHaveCount(1);
  await expect(rows.filter({ hasText: "The cache key is" })).toHaveCount(0);
  await win.screenshot({ path: "/tmp/lead-cc/shots/221j/final.png" });
  for (const c of await commands(win)) expect(ALLOWED.has(c), c).toBe(true);
  expect(await win.evaluate(() => ((window as any).__shell.commands as string[]).includes("core_lane_stream"))).toBe(true);
});

// Item 221l: a kept daemon lane's running turn has a `cl-` row id and no numeric `turn`, and its `turn.start` may come from an older
// journal page across an app restart. Stop sends `turnId` (never `turn`) through `core_lane_stop`, handles `stopped` and `ended`, and
// asks nothing once `turn.end` arrives.
test("main away on a kept lane across restart: Stop names the cl- turn id from the older page and stops asking once it ends", async ({ page, context }) => {
  await openMain(page);
  const id = await startChat(page, "first");
  await expect.poll(async () => (await journal(page, id)).some((e) => e.event.event === "turn.end")).toBe(true);
  const keptTurnId = "cl-0123456789abcdef-3";
  // Replace the session's journal with a kept lane turn whose `turn.start` happened before this run (`seq: 2`, below `runFrom: 3`).
  await page.evaluate(
    ([key, session, turnId]) => {
      const j = JSON.parse(localStorage.getItem(key as string) || "{}");
      j[session as string] = {
        entries: [
          { cursor: 1, session, seq: 1, at: 1_700_000_000_001, event: { event: "user.message", id: "local-kept-1", text: "kept task" } },
          { cursor: 2, session, seq: 2, at: 1_700_000_000_002, event: { event: "turn.start", turn_id: turnId } },
        ],
      };
      localStorage.setItem(key as string, JSON.stringify(j));
    },
    [DISK_KEY, id, keptTurnId],
  );
  const win = await context.newPage();
  await openWindow(win, id, { runFrom: 3 });
  await publishLane(win, "first");
  await expect(win.getByTestId("second-window")).toHaveAttribute("data-screen", "ready");
  await away(win);
  await expect(win.getByTestId("second-waiting")).toBeVisible();
  // Wait for the older page (seq 1..2) to be read into the feed before pressing Stop.
  await expect(win.getByTestId("second-row").filter({ hasText: "kept task" })).toHaveCount(1);

  await win.getByTestId("second-stop").click();
  await expect.poll(() => win.evaluate(() => (window as any).__shell.stopArgs)).toEqual([{ turnId: keptTurnId }]);
  await expect(win.getByTestId("second-note")).toHaveText("");

  // A refusal saying that turn already ended surfaces the same note as a local numbered turn.
  await shellSet(win, { stopReceipt: { status: "refused", code: "ended" } });
  await win.getByTestId("second-stop").click();
  await expect(win.getByTestId("second-note")).toHaveText("That turn had already ended, so nothing was stopped.");

  // Once `turn.end` lands in this run, Stop reports nothing running without calling `core_lane_stop` again.
  await page.evaluate(
    ([key, session, turnId]) => {
      const j = JSON.parse(localStorage.getItem(key as string) || "{}");
      j[session as string].entries.push(
        {
          cursor: 3,
          session,
          seq: 3,
          at: 1_700_000_000_003,
          event: { event: "message", id: "m-kept-end", text: "Stopped cleanly." },
        },
        {
          cursor: 4,
          session,
          seq: 4,
          at: 1_700_000_000_004,
          event: { event: "turn.end", outcome: "interrupted", turn_id: turnId },
        },
      );
      localStorage.setItem(key as string, JSON.stringify(j));
    },
    [DISK_KEY, id, keptTurnId],
  );
  await expect(win.getByTestId("second-row").filter({ hasText: "Stopped cleanly." })).toHaveCount(1);
  await win.getByTestId("second-stop").click();
  await expect(win.getByTestId("second-note")).toHaveText("Nothing was running when you pressed Stop, so nothing was stopped.");
  expect(await win.evaluate(() => ((window as any).__shell.stopArgs as unknown[]).length)).toBe(2);
  for (const c of await commands(win)) expect(ALLOWED.has(c), c).toBe(true);
});
