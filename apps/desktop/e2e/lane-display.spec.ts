// A lane's move to the second window and back, as the main window shows it (item 163g, src/windows/display.ts): the real app in a browser,
// with the shell and its window bridge stood in the page (a browser has neither), and the window's own part played by the test, which asks
// main for things the way the second window's page does (e2e/lane-view.spec.ts is that page). Nothing in the app opens the window yet, so
// the spec reaches the display through the handle the stand-in gives it. What is read is where the lane is: one transcript, one box, one
// card, a draft that is main's whatever happens to the window, a message that goes once, and a lane that comes back when its window could
// not be made, did not come up or was closed.
import { expect, test, type Page } from "@playwright/test";
import { join } from "node:path";
import { openCode } from "./start";
import { mock, usePlatform } from "./term-find-helpers";

const ROOT = "/home/you/code/northlight-portal";

/** The shell and its bridge, stood in the page before it loads. `shell` makes, reads and closes the window as the test says (`openMode`,
 *  `view`); `bridge` is main's side of the mailbox: it keeps what main publishes, hands main one request at a time and keeps what main
 *  completes. `__window.ask` is the second window asking: a request against the view it last read, handed over as a started one. */
async function standIn(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, any>;
    const state = {
      openMode: "ok" as "ok" | "fail",
      view: "unviewed" as "unviewed" | "viewed" | "revoked" | "gone",
      autoView: true,
      opened: [] as any[],
      closed: 0,
      published: [] as any[],
      queue: [] as any[],
      active: null as any,
      completed: [] as any[],
      listeners: new Set<() => void>(),
      target: null as any,
      // the shell's two focus commands (item 163l): which targets were asked to come forward, whether the shell holds the window for
      // them, and how often main was brought forward
      focused: [] as any[],
      holds: true,
      mains: 0,
    };
    w.__standIn = state;
    w.__MANUT_DISPLAY_STAND_IN__ = {
      shell: {
        open: async (target: any) => {
          state.opened.push(target);
          if (state.openMode === "fail") throw "not_available";
          state.target = target;
          state.view = "unviewed";
          return { label: "secondary", role: "secondary", target, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2 };
        },
        close: async () => {
          state.closed += 1;
          state.view = "revoked";
        },
        read: async () => (state.view === "gone" ? null : { target: state.target, lifecycle: state.view === "revoked" ? "revoked" : "ready", displayGeneration: 2, viewed: state.view === "viewed", focused: false }),
        focus: async (target: any) => {
          state.focused.push(target);
          return state.holds;
        },
        focusMain: async () => {
          state.mains += 1;
        },
      },
      bridge: {
        bootstrap: async () => {
          throw new Error("not main's");
        },
        snapshot: async () => ({ ok: false, reason: "not_available" }),
        enqueue: async () => ({ ok: false, reason: "not_available" }),
        receipt: async () => ({ ok: false, reason: "not_available" }),
        publish: async (input: any) => {
          state.published.push(input);
          // the window's page is given its view a moment after main publishes the first one
          if (state.autoView && state.view === "unviewed") setTimeout(() => (state.view === "unviewed" ? (state.view = "viewed") : 0), 60);
          return { ok: true, value: undefined };
        },
        drain: async () => {
          if (state.active || state.view === "revoked") return { ok: true, value: null };
          const next = state.queue.shift();
          if (!next) return { ok: true, value: null };
          state.active = next;
          return { ok: true, value: next };
        },
        complete: async (input: any) => {
          state.completed.push(input);
          if (state.active && state.active.intent.operationId === input.operationId && input.state !== "unknown") state.active = null;
          return { ok: true, value: input };
        },
        forget: async () => ({ ok: true, value: undefined }),
        listen: async (wake: () => void) => {
          state.listeners.add(wake);
          return () => void state.listeners.delete(wake);
        },
        hint: async () => {},
      },
    };
    let op = 0;
    w.__window = {
      ask: (action: unknown) => {
        const last = state.published.at(-1);
        const intent = { kind: "intent", operationId: ++op, startDeadline: Date.now() + 10_000, seen: last.identity, action };
        state.queue.push({ sender: "secondary", target: state.target, intent, receipt: { kind: "receipt", operationId: intent.operationId, identity: last.identity, state: "pending", reason: "started" } });
        state.listeners.forEach((wake) => wake());
        return intent.operationId;
      },
    };
  });
}

const stood = (page: Page) =>
  page.evaluate(() => {
    const s = (window as any).__standIn;
    return {
      opened: s.opened as any[],
      closed: s.closed as number,
      published: s.published as any[],
      completed: (s.completed as any[]).map((r) => ({ id: r.operationId, state: r.state, reason: r.reason })),
      focused: s.focused as any[],
      mains: s.mains as number,
    };
  });
const ask = (page: Page, action: Record<string, unknown>) => page.evaluate((a) => (window as any).__window.ask(a) as number, action);
const display = (page: Page, call: "open" | "giveBack" | "dismissNote", ...args: unknown[]) => page.evaluate(([name, rest]) => (window as any).__manutDisplay[name as string](...(rest as unknown[])), [call, args] as const);
const view = (page: Page, key: string, value: string) => page.evaluate(([k, v]) => ((window as any).__standIn[k] = v), [key, value]);

/** The part of src/windows/askDisplay.ts this spec reads, from the page's own copy of it. */
type AskDisplay = { askDisplay(chat: string): "main" | "elsewhere"; onAskDisplay(fn: () => void): () => void };
/** Which window has the live buttons of the lane's asks: this one ("main"), or the one the lane was moved to ("elsewhere"). */
const buttonsIn = (page: Page, id: string) =>
  page.evaluate(async (lane) => {
    const { askDisplay } = (await import(/* @vite-ignore */ "/src/windows/askDisplay.ts" as string)) as AskDisplay;
    return askDisplay((window as any).__manutSessions.chatKey(lane) as string);
  }, id);
/** Counts, from now on, each time any lane's buttons go to another window or come back. Returns how to read the count. */
async function buttonMoves(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(async () => {
    const { onAskDisplay } = (await import(/* @vite-ignore */ "/src/windows/askDisplay.ts" as string)) as AskDisplay;
    (window as any).__buttonMoves = 0;
    onAskDisplay(() => ((window as any).__buttonMoves += 1));
  });
  return () => page.evaluate(() => (window as any).__buttonMoves as number);
}

async function startLane(page: Page, first = "Add a PromptPay QR to the checkout."): Promise<string> {
  return page.evaluate(
    async ([root, text]) => {
      const s = (window as any).__manutSessions;
      await s.loadAgents();
      const id = s.draft("claude");
      s.setDraft(id, { cwd: root });
      await s.start(id, text);
      return id as string;
    },
    [ROOT, first],
  );
}
const openSession = (page: Page, id: string) =>
  page.evaluate(async (i) => {
    const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: { openSession(id: string): void } } };
    store.getStore().actions.openSession(i);
  }, id);
const sends = async (page: Page) => ((await page.evaluate(() => (window as any).__manutSessionCalls ?? [])) as { op: string; input?: { kind: string; text?: string } }[]).filter((c) => c.op === "chat.input" && c.input?.kind === "send").map((c) => c.input!.text);
const composer = (page: Page) => page.getByTestId("composer");
const placeholder = (page: Page) => page.getByTestId("session-moved");

test.beforeEach(async ({ page }) => {
  await page.addInitScript((root) => {
    (window as any).__manutBranches = { [root]: "main" };
    (window as any).__manutMockTaken = [];
  }, ROOT);
  await standIn(page);
  await page.goto("/");
});

/** A lane in view with half a message typed in its box. */
async function laneWithDraft(page: Page, draft = "half typed, not sent") {
  const id = await startLane(page);
  await openSession(page, id);
  await expect(page.getByTestId("session-chat")).toBeVisible();
  await composer(page).fill(draft);
  return id;
}

test("a window that could not be made leaves the lane in main, with its box and its draft, and says why", async ({ page }) => {
  const id = await laneWithDraft(page);
  const moves = await buttonMoves(page);
  await page.evaluate(() => ((window as any).__standIn.openMode = "fail"));
  expect(await display(page, "open", id)).toEqual({ ok: false, reason: "not_available" });
  // the lane never left: its chat, its box and the words typed in it are as they were, and nothing moved
  await expect(placeholder(page)).toHaveCount(0);
  await expect(page.getByTestId("session-chat")).toBeVisible();
  await expect(composer(page)).toHaveValue("half typed, not sent");
  await expect(page.getByTestId("session-moved-note")).toContainText("This lane could not be opened in its own window, so it stays here.");
  const seen = await stood(page);
  expect(seen.opened).toEqual([{ kind: "lane", laneId: id }]);
  // nothing was bound to a window that is not there: no snapshot published, nothing to close, and the asks' buttons never left main
  expect(seen.published).toEqual([]);
  expect(seen.closed).toBe(0);
  expect(await moves()).toBe(0);
  expect(await buttonsIn(page, id)).toBe("main");
  // the note says its piece once, and the next try is made: the shell can make the window now
  await page.getByTestId("session-moved-dismiss").click();
  await expect(page.getByTestId("session-moved-note")).toHaveCount(0);
  await page.evaluate(() => ((window as any).__standIn.openMode = "ok"));
  expect(await display(page, "open", id)).toEqual({ ok: true });
  await expect(placeholder(page)).toHaveAttribute("data-phase", "secondary");
});

test("the lane in its window has one transcript, one box and one card: main's chat and box are a placeholder, and the window is given the lane", async ({ page }) => {
  const id = await startLane(page, "Add a PromptPay QR to the checkout.");
  await page.evaluate(([i, t]) => (window as any).__manutSessions.send(i, t), [id, "/kit install"]);
  await openSession(page, id);
  await expect(page.getByTestId("session-status")).toHaveText("Needs you");
  await composer(page).fill("words left in the box");
  expect(await display(page, "open", id)).toEqual({ ok: true });
  // main's pane for the lane gave way once the window was given its view
  await expect(placeholder(page)).toHaveAttribute("data-phase", "secondary");
  await expect(placeholder(page)).toContainText("This lane is open in its own window");
  await expect(page.getByTestId("session-chat")).toHaveCount(0);
  await expect(composer(page)).toHaveCount(0);
  await expect(page.getByTestId("timeline")).toHaveCount(0);
  // what the window was given is the lane: its words, and the one ask as one card with every button main's card shows for it, and the draft
  // (item 265: a coding lane's card carries Always allow in this project beside Deny and Allow once)
  const { published } = await stood(page);
  const lastView = published.at(-1).view;
  expect(lastView.kind).toBe("lane");
  expect(lastView.draft).toBe("words left in the box");
  expect(JSON.stringify(lastView.items)).toContain("Add a PromptPay QR to the checkout.");
  const asks = lastView.items.filter((i: { kind: string }) => i.kind === "ask");
  expect(asks).toHaveLength(1);
  expect(asks[0]).toMatchObject({ askKind: "approval", state: "open" });
  expect(asks[0].options.map((o: { id: string }) => o.id)).toEqual(["deny", "once", "always"]);
  // the shell's registration was asked for once, for this lane
  expect((await stood(page)).opened).toEqual([{ kind: "lane", laneId: id }]);
  // a second lane cannot take the window while the first is in it
  const second = await startLane(page, "Another lane.");
  expect(await display(page, "open", second)).toEqual({ ok: false, reason: "busy" });
  expect((await stood(page)).opened).toEqual([{ kind: "lane", laneId: id }]);
});

test("a draft typed in the window is main's: it is waiting in the box when the lane comes back", async ({ page }) => {
  const id = await laneWithDraft(page, "typed in main first");
  await display(page, "open", id);
  await expect(placeholder(page)).toHaveAttribute("data-phase", "secondary");
  const first = await ask(page, { kind: "draft", text: "typed in the window, and not in main" });
  await expect.poll(async () => (await stood(page)).completed.find((r) => r.id === first)?.state).toBe("accepted");
  await page.getByTestId("session-moved-return").click();
  await expect(placeholder(page)).toHaveCount(0);
  await expect(page.getByTestId("session-chat")).toBeVisible();
  await expect(composer(page)).toHaveValue("typed in the window, and not in main");
  // the window was closed once, and nothing was sent by moving
  expect((await stood(page)).closed).toBe(1);
  expect(await sends(page)).toEqual(["Add a PromptPay QR to the checkout."]);
});

test("a message from the window reaches the lane's agent once, and its words are not left behind as a draft", async ({ page }) => {
  const id = await laneWithDraft(page, "going out");
  await display(page, "open", id);
  await expect(placeholder(page)).toHaveAttribute("data-phase", "secondary");
  const sent = await ask(page, { kind: "send", text: "going out" });
  await expect.poll(async () => (await stood(page)).completed.find((r) => r.id === sent)?.state).toBe("accepted");
  await page.waitForTimeout(500);
  expect((await sends(page)).filter((t) => t === "going out")).toHaveLength(1);
  // back in main: the words are in the transcript once, and the box is empty, not holding what was sent
  await page.getByTestId("session-moved-return").click();
  await expect(composer(page)).toBeVisible();
  await expect(composer(page)).toHaveValue("");
  await expect(page.getByTestId("session-chat").getByText("going out", { exact: true })).toHaveCount(1);
  expect((await sends(page)).filter((t) => t === "going out")).toHaveLength(1);
});

test("Return is one return: pressed twice, and asked by the window as well, it closes the window once and puts the box back", async ({ page }) => {
  const id = await laneWithDraft(page);
  await display(page, "open", id);
  await expect(placeholder(page)).toHaveAttribute("data-phase", "secondary");
  // two presses of Return in main and the window's own request, all before any of them is answered
  await page.evaluate(() => {
    const button = document.querySelector<HTMLButtonElement>('[data-testid="session-moved-return"]')!;
    button.click();
    button.click();
    (window as any).__window.ask({ kind: "return" });
  });
  await expect(placeholder(page)).toHaveCount(0);
  await expect(composer(page)).toHaveValue("half typed, not sent");
  expect((await stood(page)).closed).toBe(1);
  // nothing is left to answer, and nothing closes a window that is gone: a pause later it is still one return
  await page.waitForTimeout(1_200);
  expect((await stood(page)).closed).toBe(1);
  await expect(page.getByTestId("session-moved-note")).toHaveCount(0);
});

test("a window that is closed brings the lane back with what was typed, and says so", async ({ page }) => {
  const id = await laneWithDraft(page);
  await display(page, "open", id);
  await expect(placeholder(page)).toHaveAttribute("data-phase", "secondary");
  expect(await buttonsIn(page, id)).toBe("elsewhere");
  await ask(page, { kind: "draft", text: "typed before the window was closed" });
  await expect.poll(async () => (await stood(page)).completed.length).toBe(1);
  // the person closes the window with its red button: the shell revokes its registration and tells main
  await view(page, "view", "revoked");
  await page.evaluate(() => (window as any).__standIn.listeners.forEach((wake: () => void) => wake()));
  await expect(placeholder(page)).toHaveCount(0);
  await expect(page.getByTestId("session-chat")).toBeVisible();
  await expect(composer(page)).toHaveValue("typed before the window was closed");
  await expect(page.getByTestId("session-moved-note")).toContainText("The window was closed. The lane is back here, with what you typed.");
  // and the asks' buttons are main's again
  expect(await buttonsIn(page, id)).toBe("main");
});

test("a window that never comes up is taken back with the lane intact", async ({ page }) => {
  test.setTimeout(45_000);
  const id = await laneWithDraft(page);
  await page.evaluate(() => ((window as any).__standIn.autoView = false));
  await display(page, "open", id);
  // made, and bound to the lane, but its page has not been given the view
  await expect(placeholder(page)).toHaveAttribute("data-phase", "opening");
  await expect(placeholder(page)).toContainText("Opening this lane in its own window");
  // after the time the window itself would have waited, the lane is main's again
  await expect(placeholder(page)).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId("session-chat")).toBeVisible();
  await expect(composer(page)).toHaveValue("half typed, not sent");
  await expect(page.getByTestId("session-moved-note")).toContainText("The new window did not come up, so the lane is back here.");
  expect((await stood(page)).closed).toBe(1);
});

test("the palette and the lane's More menu bring the lane back, and offer it only while it is away", async ({ page }) => {
  await usePlatform(page);
  const id = await laneWithDraft(page);
  const mod = await page.evaluate(() => (/Mac/.test(navigator.platform) ? "Meta" : "Control"));
  const palette = async () => {
    await page.keyboard.press(`${mod}+k`);
    await expect(page.getByTestId("palette")).toBeVisible();
    await page.getByTestId("palette-input").fill("bring this lane");
  };
  // not offered while the lane is in main
  await palette();
  await expect(page.getByTestId("palette").getByRole("option", { name: /Bring this lane back/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await openCode(page);
  await page.getByTestId(`lane-${id}`).click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Try another way from here" })).toBeVisible();
  await expect(page.getByTestId("lane-return")).toHaveCount(0);
  await page.keyboard.press("Escape");
  // the lane's view is open in main when it moves, so its placeholder is where its chat was; asking for the lane afterwards brings its
  // window forward and shows nothing in main (item 163l)
  await openSession(page, id);
  await display(page, "open", id);
  await expect(placeholder(page)).toHaveAttribute("data-phase", "secondary");
  // the More menu has it
  await openCode(page);
  await page.getByTestId(`lane-${id}`).click({ button: "right" });
  await expect(page.getByTestId("lane-return")).toBeVisible();
  await page.keyboard.press("Escape");
  // and the palette: one row, and Enter on it is the same return
  await palette();
  const row = page.getByTestId("palette").getByRole("option", { name: /Bring this lane back/ });
  await expect(row).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await stood(page)).closed).toBe(1);
  await openSession(page, id);
  await expect(placeholder(page)).toHaveCount(0);
  await expect(composer(page)).toHaveValue("half typed, not sent");
});

// item 163l: the window that holds the lane comes forward when the person asks for the lane, and main stays where it is
test("Show its window, and asking to open the lane that is already there, bring the window forward and move, make and send nothing", async ({ page }) => {
  const id = await laneWithDraft(page);
  await display(page, "open", id);
  await expect(placeholder(page)).toHaveAttribute("data-phase", "secondary");
  const sentBefore = await sends(page);
  await page.getByTestId("session-moved-show").click();
  await expect.poll(async () => (await stood(page)).focused).toEqual([{ kind: "lane", laneId: id }]);
  // the other way to ask: open the lane again, which the shell answers with the window it already holds
  expect(await display(page, "open", id)).toEqual({ ok: true });
  expect((await stood(page)).focused).toHaveLength(2);
  // nothing moved: main's placeholder is where it was, no window was made or closed, nothing was sent, and main was not raised
  await expect(placeholder(page)).toHaveAttribute("data-phase", "secondary");
  const seen = await stood(page);
  expect(seen.opened).toEqual([{ kind: "lane", laneId: id }]);
  expect(seen.closed).toBe(0);
  expect(seen.mains).toBe(0);
  expect(await sends(page)).toEqual(sentBefore);
});

test("a window the shell no longer holds gives its lane back when the person asks for it, and the box is there", async ({ page }) => {
  const id = await laneWithDraft(page);
  await display(page, "open", id);
  await expect(placeholder(page)).toHaveAttribute("data-phase", "secondary");
  await page.evaluate(() => ((window as any).__standIn.holds = false));
  await page.getByTestId("session-moved-show").click();
  // the lane is main's again before what was asked for is shown: its box, with its words, and a note that says what happened
  await expect(placeholder(page)).toHaveCount(0);
  await expect(composer(page)).toHaveValue("half typed, not sent");
  await expect(page.getByTestId("session-moved-note")).toContainText("The window was closed. The lane is back here, with what you typed.");
  expect((await stood(page)).closed).toBe(1);
  // nothing asked main to come forward: the person was in it
  expect((await stood(page)).mains).toBe(0);
});

test("main comes forward for a return the person asked for, and not for a window that was closed", async ({ page }) => {
  const id = await laneWithDraft(page);
  await display(page, "open", id);
  await expect(placeholder(page)).toHaveAttribute("data-phase", "secondary");
  await page.getByTestId("session-moved-return").click();
  await expect(placeholder(page)).toHaveCount(0);
  await expect.poll(async () => (await stood(page)).mains).toBe(1);
  // the window closed by the person's red button brings the lane back with a note and leaves the keyboard where it is
  await display(page, "open", id);
  await expect(placeholder(page)).toHaveAttribute("data-phase", "secondary");
  await view(page, "view", "revoked");
  await page.evaluate(() => (window as any).__standIn.listeners.forEach((wake: () => void) => wake()));
  await expect(placeholder(page)).toHaveCount(0);
  await page.waitForTimeout(400);
  expect((await stood(page)).mains).toBe(1);
});

// Item 163m (docs/second-window.md "Runtime changes, sign-out or shop switch"): the person's own switch of shop brings the lane in the window
// back first, under the shop it was moved under and with the words the window passed on, and only then is the other shop shown.
test("a switch of shop brings the lane back first, with what its window passed on, and then shows the other shop", async ({ page }) => {
  const owned = { id: "pilot:a", name: "Northlight Studio", owner: "Fon", role: "owner" };
  const helped = { id: "pilot:b", name: "Ran Pa Noi", owner: "Noi", role: "helper" };
  await mock("mock.shops", { shops: [owned, helped] });
  // what the page sends the bridge, in the page's own order: the request for another shop is read off the socket itself
  await page.addInitScript(() => {
    const w = window as unknown as { __order: string[] };
    w.__order = [];
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (this: WebSocket, data: Parameters<WebSocket["send"]>[0]) {
      try {
        if (JSON.parse(String(data))?.op === "shops.switch") w.__order.push("shops.switch");
      } catch {
        /* not a request of the app's */
      }
      return send.call(this, data);
    };
  });
  try {
    // the shops are read as the page starts
    await page.reload();
    const shown = () =>
      page.evaluate(async () => {
        const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { getState(): { shops: { current: string | null } } } };
        return store.getStore().getState().shops.current;
      });
    await expect.poll(shown).toBe(owned.id);
    const id = await laneWithDraft(page, "typed in main first");
    await display(page, "open", id);
    await expect(placeholder(page)).toHaveAttribute("data-phase", "secondary");
    const typed = await ask(page, { kind: "draft", text: "typed in the window before the switch" });
    await expect.poll(async () => (await stood(page)).completed.find((r) => r.id === typed)?.state).toBe("accepted");
    // The person switches shop. Read in the page's own order: when the window was given back, when the bridge was asked for the other shop,
    // and how often the window had been given back by the moment the other shop became the one shown.
    const closedWhenSwitched = await page.evaluate(async (shop) => {
      type Store = { getState(): { shops: { current: string | null } }; subscribe(fn: () => void): () => void; actions: { switchShop(id: string): Promise<void> } };
      const store = ((await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): Store }).getStore();
      const w = window as any;
      const shell = w.__MANUT_DISPLAY_STAND_IN__.shell;
      const close = shell.close;
      shell.close = async () => {
        w.__order.push("close");
        return close();
      };
      let closed: number | null = null;
      const off = store.subscribe(() => {
        if (closed === null && store.getState().shops.current === shop) closed = w.__standIn.closed;
      });
      await store.actions.switchShop(shop);
      off();
      return closed;
    }, helped.id);
    expect(await page.evaluate(() => (window as any).__order)).toEqual(["close", "shops.switch"]);
    expect(closedWhenSwitched).toBe(1);
    await expect.poll(shown).toBe(helped.id);
    // the lane is main's again, with the words its window passed on, and the person is told why
    await openSession(page, id);
    await expect(placeholder(page)).toHaveCount(0);
    await expect(composer(page)).toHaveValue("typed in the window before the switch");
    await expect(page.getByTestId("session-moved-note")).toContainText("The workspace or the connection changed, so the lane is back here.");
    expect((await stood(page)).closed).toBe(1);
    // nothing was sent by the move or by the switch
    expect(await sends(page)).toEqual(["Add a PromptPay QR to the checkout."]);
  } finally {
    await mock("mock.shops", { shops: [] });
  }
});

// LANE_VIEW_SHOTS=<dir> keeps pictures of the main window while the lane is in its own window, and of the note when it could not be.
const SHOTS = process.env.LANE_VIEW_SHOTS;
for (const theme of ["dark", "light"] as const) {
  test(`pictures: the placeholder and the note, ${theme}`, async ({ page }) => {
    test.skip(!SHOTS, "set LANE_VIEW_SHOTS=<dir> to keep pictures");
    await page.evaluate((t) => (localStorage.setItem("manut.theme", t), location.reload()), theme);
    await page.waitForLoadState("networkidle");
    const id = await laneWithDraft(page);
    await page.evaluate(() => ((window as any).__standIn.openMode = "fail"));
    await display(page, "open", id);
    await expect(page.getByTestId("session-moved-note")).toBeVisible();
    await page.screenshot({ path: join(SHOTS!, `main-note-${theme}.png`) });
    await page.evaluate(() => ((window as any).__standIn.openMode = "ok"));
    await display(page, "open", id);
    await expect(placeholder(page)).toHaveAttribute("data-phase", "secondary");
    await page.screenshot({ path: join(SHOTS!, `main-placeholder-${theme}.png`) });
  });
}
