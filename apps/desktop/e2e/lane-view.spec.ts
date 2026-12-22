// A lane in its own window, as the second window's page draws it (item 163g, src/windows/LaneView.tsx), driven in a real browser over a
// stood-in shell: the shell names the window secondary and holds the view main publishes, queues what the page asks of main and answers
// its receipts. What is read is what the page asks of main: it asks and never does, so a message "sent once" is one intent in the shell's
// queue, and an ask "answered once" is one answer. Main's side of the same moves (the display, the placeholder, the way back, a window
// that could not be made) is e2e/lane-display.spec.ts.
import { expect, test, type Page } from "@playwright/test";
import { join } from "node:path";

const PORT = Number(process.env.MANUT_PORT || 5307);

test.use({
  storageState: {
    cookies: [],
    origins: [
      {
        origin: `http://127.0.0.1:${PORT}`,
        localStorage: [
          { name: "manut.onboarded", value: "1" },
          { name: "manut.lang", value: "en" },
          { name: "manut.notify.quiet", value: "00:00-00:00" },
        ],
      },
    ],
  },
});

type Row = { kind: "text"; itemId: string; text: string } | Record<string, unknown>;
type Outcome = "accepted" | "refused" | "unknown" | "hang";
interface Queued {
  kind: "intent";
  operationId: number;
  startDeadline: number;
  seen: { sequence: number; displayGeneration: number; target: { kind: string; laneId: string } };
  action: { kind: string } & Record<string, unknown>;
}

/** The desktop shell stood in the page as a secondary window sees it. `windows_bootstrap` names the window secondary with the lane
 *  `lane-1`; `windows_snapshot` answers what the test last published (or says there is none, or that it cannot answer); `windows_enqueue`
 *  keeps each intent, in order, and `windows_receipt` answers for it as `outcome` says, after one poll that says it has begun. The page's
 *  listeners for the shell's hint are kept, so a publish reaches the page at once, as the shell's hint does. */
async function shell(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, any>;
    w.__MANUT_IN_PROCESS__ = true;
    let n = 0;
    const secondary = { label: "secondary", role: "secondary", target: { kind: "lane", laneId: "lane-1" }, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2 };
    const state = {
      sequence: 0,
      snapshot: null as unknown,
      queued: [] as any[],
      commands: [] as string[],
      polls: new Map<number, number>(),
      outcome: "accepted" as string,
      down: false,
      handlers: [] as number[],
    };
    w.__shell = state;
    const identity = (sequence: number) => ({ version: 1, ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2, target: secondary.target, sequence });
    const hint = () => state.handlers.forEach((h) => w[`_${h}`]?.({ event: "windows-changed", id: 0, payload: null }));
    w.__shellPublish = (view: unknown) => {
      state.sequence += 1;
      state.snapshot = { kind: "snapshot", identity: identity(state.sequence), view };
      hint();
    };
    w.__shellHint = hint;
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "secondary" }, currentWebview: { label: "secondary", windowLabel: "secondary" } },
      transformCallback: (callback: unknown) => {
        const id = ++n;
        w[`_${id}`] = callback;
        return id;
      },
      invoke: async (cmd: string, args: any) => {
        state.commands.push(cmd);
        switch (cmd) {
          case "windows_bootstrap":
            return secondary;
          case "windows_snapshot":
            if (state.down) throw "not_available";
            if (!state.snapshot) throw "snapshot_required";
            return state.snapshot;
          case "windows_enqueue": {
            state.queued.push(args.input);
            return { kind: "receipt", operationId: args.input.operationId, identity: args.input.seen, state: "pending", reason: "queued" };
          }
          case "windows_receipt": {
            const polled = (state.polls.get(args.operationId) ?? 0) + 1;
            state.polls.set(args.operationId, polled);
            const base = { kind: "receipt", operationId: args.operationId, identity: args.seen };
            if (polled < 2 || state.outcome === "hang") return { ...base, state: "pending", reason: "started" };
            if (state.outcome === "refused") return { ...base, state: "refused", reason: "not_available" };
            if (state.outcome === "unknown") return { ...base, state: "unknown", reason: "outcome_unknown" };
            return { ...base, state: "accepted", reason: "completed" };
          }
          case "plugin:event|listen":
            state.handlers.push(args.handler);
            return args.handler;
          default:
            return null;
        }
      },
    };
  });
}

const text = (itemId: string, words: string): Row => ({ kind: "text", itemId, text: words });
const ask = (over: Record<string, unknown> = {}): Row => ({
  kind: "ask",
  askKind: "approval",
  itemId: "approval-r1",
  requestId: "r1",
  renderReceipt: "receipt-1",
  presentationVersion: 1,
  title: "Run the tests",
  exactAction: "pnpm test --filter @manut/desktop",
  options: [
    { id: "deny", label: "Not now" },
    { id: "once", label: "Approve" },
  ],
  state: "open",
  ...over,
});
const lane = (items: Row[], over: { title?: string; draft?: string; offset?: number } = {}) => ({ kind: "lane", title: over.title ?? "Fix the cart", draft: over.draft ?? "", offset: over.offset ?? 0, hasMore: (over.offset ?? 0) > 0, items });
const publish = (page: Page, view: unknown) => page.evaluate((v) => (window as any).__shellPublish(v), view);
const queued = (page: Page): Promise<Queued[]> => page.evaluate(() => (window as any).__shell.queued);
const kinds = async (page: Page, kind: string) => (await queued(page)).filter((i) => i.action.kind === kind);
const outcome = (page: Page, value: Outcome) => page.evaluate((v) => ((window as any).__shell.outcome = v), value);
const input = (page: Page) => page.getByTestId("second-input");
const screen = (page: Page) => page.getByTestId("second-window");

async function open(page: Page, view = lane([text("a1", "hello"), text("a2", "and a longer answer")])) {
  await page.clock.install();
  await shell(page);
  await page.goto("/");
  await expect(screen(page)).toHaveAttribute("data-screen", "loading");
  await publish(page, view);
  await expect(screen(page)).toHaveAttribute("data-screen", "ready");
}

test("shows the lane as one transcript, in order, with one card for its ask, whole, and the box", async ({ page }) => {
  const long = `pnpm test --filter @manut/desktop -- ${"--reporter=verbose ".repeat(20)}`.trim();
  await open(page, lane([text("a1", "first words"), ask({ exactAction: long }), text("a2", "last words")], { title: "Add a PromptPay QR" }));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Add a PromptPay QR");
  // one transcript, whatever main publishes next: the rows in order, and one card at the place the ask came in
  await expect(page.getByTestId("second-transcript")).toHaveCount(1);
  await expect(page.getByTestId("second-transcript").locator("> li")).toHaveCount(3);
  await expect(page.getByTestId("second-transcript").locator("> li").nth(0)).toHaveText("first words");
  await expect(page.getByTestId("second-transcript").locator("> li").nth(1)).toHaveAttribute("data-testid", "second-ask");
  await expect(page.getByTestId("second-transcript").locator("> li").nth(2)).toHaveText("last words");
  await expect(page.getByTestId("second-ask")).toHaveCount(1);
  // the card says what it asks for, whole and as text, with Deny before Approve
  await expect(page.getByTestId("second-ask").getByRole("heading")).toHaveText("Run the tests");
  await expect(page.getByTestId("second-ask-action")).toHaveText(long);
  await expect(page.getByTestId("second-ask").getByRole("button")).toHaveText(["Not now", "Approve"]);
  // a newer view with more in it is still one transcript and one card
  await publish(page, lane([text("a1", "first words"), ask({ exactAction: long }), text("a2", "last words"), text("a3", "a new row")]));
  await expect(page.getByTestId("second-transcript").locator("> li")).toHaveCount(4);
  await expect(page.getByTestId("second-transcript")).toHaveCount(1);
  await expect(page.getByTestId("second-ask")).toHaveCount(1);
  // nothing was asked of main by looking
  expect(await queued(page)).toEqual([]);
});

test("draws what main sent as text, never as markup", async ({ page }) => {
  const hostile = '<img src=x onerror="window.__pwned=1"> & <script>window.__pwned=2</script>';
  await open(page, lane([text("a1", hostile), ask({ title: hostile, exactAction: hostile })], { title: hostile }));
  await expect(page.getByTestId("second-row")).toHaveText(hostile);
  await expect(page.getByTestId("second-ask-action")).toHaveText(hostile);
  await expect(page.locator("#root img, #root script")).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__pwned)).toBeUndefined();
});

test("sends a message once, however many times Send is pressed, and clears the box when main has it", async ({ page }) => {
  await open(page);
  await input(page).fill("ship it");
  // Enter, Enter and a press of Send while the first goes
  await input(page).press("Enter");
  await input(page).press("Enter");
  await page.getByTestId("second-send").click({ force: true });
  await expect(input(page)).toHaveValue("", { timeout: 10_000 });
  await page.clock.runFor(1_500);
  const sends = await kinds(page, "send");
  expect(sends).toHaveLength(1);
  expect(sends[0].action).toEqual({ kind: "send", text: "ship it" });
  // the intent is for this lane, against the view the person saw, with a deadline the shell allows and an id that is a whole number
  expect(sends[0].seen).toMatchObject({ sequence: 1, displayGeneration: 2, target: { kind: "lane", laneId: "lane-1" } });
  expect(sends[0].startDeadline - Date.now()).toBeGreaterThan(0);
  expect(sends[0].startDeadline - Date.now()).toBeLessThanOrEqual(30_000);
  expect(Number.isSafeInteger(sends[0].operationId)).toBe(true);
  // and nothing else was asked but the draft being cleared in main, which is the same words as nothing
  for (const i of await queued(page)) expect(["send", "draft"]).toContain(i.action.kind);
  const ids = (await queued(page)).map((i) => i.operationId);
  expect([...ids].sort((a, b) => a - b)).toEqual(ids);
  expect(new Set(ids).size).toBe(ids.length);
});

test("breaks the line on Shift+Enter and sends nothing for it, nor for words that are blank", async ({ page }) => {
  await open(page);
  await input(page).fill("one");
  await input(page).press("Shift+Enter");
  await input(page).type("two");
  await expect(input(page)).toHaveValue("one\ntwo");
  await input(page).fill("   ");
  await expect(page.getByTestId("second-send")).toBeDisabled();
  await input(page).press("Enter");
  await page.clock.runFor(800);
  expect(await kinds(page, "send")).toEqual([]);
});

// Item 163n: what a screen reader is given, read off the accessibility tree Chromium builds (VoiceOver on a Mac is the checklist's): one
// heading, the conversation as a labelled list, the ask's choices as a labelled group of named buttons, the box by its name, and the notes
// as polite statuses that are said without moving the person.
test("gives a screen reader a heading, a labelled conversation and box, named buttons and polite notes", async ({ page }) => {
  await open(page, lane([text("a1", "first words"), ask(), text("a2", "last words")], { title: "Add a PromptPay QR" }));
  await expect(page.getByRole("heading", { level: 1, name: "Add a PromptPay QR" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Conversation" }).getByRole("listitem")).toHaveCount(3);
  await expect(page.getByRole("group", { name: "Your answer" }).getByRole("button")).toHaveText(["Not now", "Approve"]);
  await expect(page.getByRole("textbox", { name: "Message to this lane's agent" })).toBeVisible();
  for (const name of ["Send", "Stop", "Return to the main window"]) await expect(page.getByRole("button", { name })).toBeVisible();
  // the note under the box is a status, so what it says is read out when it changes, and nothing takes the keyboard
  await expect(page.getByTestId("second-note")).toHaveAttribute("role", "status");
  await input(page).focus();
  await expect(input(page)).toBeFocused();
});

// Item 163n: Reduce Motion. Nothing in the second window moves, whether or not the person asked for less motion: its stylesheets hold no
// animation or transition, and the conversation follows its newest row by moving straight there, never by a smooth scroll.
for (const reducedMotion of ["reduce", "no-preference"] as const) {
  test(`moves nothing in the window, with Reduce Motion ${reducedMotion === "reduce" ? "on" : "off"}, as rows arrive and the box is used`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    await open(page);
    await publish(page, lane(Array.from({ length: 60 }, (_, n) => text(`r${n}`, `row ${n} `.repeat(12)))));
    await expect(page.getByTestId("second-transcript").locator("> li")).toHaveCount(60);
    await input(page).fill("words");
    await page.getByTestId("second-transcript").hover();
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
    const moving = await page.evaluate(() =>
      [...document.querySelectorAll("#root *")].filter((el) => {
        const s = getComputedStyle(el);
        return s.animationName !== "none" || s.transitionDuration.split(",").some((d) => parseFloat(d) > 0) || s.scrollBehavior === "smooth";
      }).map((el) => el.className),
    );
    expect(moving).toEqual([]);
  });
}

// Item 163n: an input method in the lane view's box. The Enter that commits a composition (Japanese, Chinese, Korean) is the input method's,
// as WebKit reports it: with `isComposing` set while a composition runs, and as keyCode 229 for the key that ends it, before the words are
// in. Neither sends; the person's own Enter after it sends the committed words, once. A real input method on a Mac is for the checklist.
test("lets an input method's Enter commit its words and sends nothing for it; the next Enter sends them once", async ({ page }) => {
  await open(page);
  // the words are in the box when the input method's Enter comes, so an Enter that were taken would send them
  await input(page).fill("ร้านค้า 日本語");
  await input(page).click();
  await page.evaluate(() => {
    const box = document.querySelector<HTMLTextAreaElement>('[data-testid="second-input"]')!;
    const enter = (init: KeyboardEventInit, keyCode = 13) => {
      const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Enter", code: "Enter", ...init });
      Object.defineProperty(e, "keyCode", { value: keyCode });
      box.dispatchEvent(e);
    };
    box.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
    // the candidate is chosen with Enter while the composition runs
    enter({ isComposing: true });
    // and WebKit's own report of the key that ends it, before its words are in
    enter({}, 229);
    box.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "日本語" }));
  });
  await page.clock.runFor(800);
  await expect(input(page)).toHaveValue("ร้านค้า 日本語");
  expect(await kinds(page, "send")).toEqual([]);
  await input(page).press("Enter");
  await expect(input(page)).toHaveValue("", { timeout: 10_000 });
  const sends = await kinds(page, "send");
  expect(sends.map((s) => s.action)).toEqual([{ kind: "send", text: "ร้านค้า 日本語" }]);
});

test("keeps the words and says it was not sent when main refuses it, and sends again only when the person presses Send again", async ({ page }) => {
  await open(page);
  await outcome(page, "refused");
  await input(page).fill("not going");
  await input(page).press("Enter");
  await expect(page.getByTestId("second-note")).toHaveText("Not sent. Your words are still in the box.");
  await expect(input(page)).toHaveValue("not going");
  await expect(page.getByTestId("second-send")).toBeEnabled();
  await page.clock.runFor(1_200);
  expect(await kinds(page, "send")).toHaveLength(1);
  await outcome(page, "accepted");
  await input(page).press("Enter");
  await expect(input(page)).toHaveValue("");
  expect(await kinds(page, "send")).toHaveLength(2);
});

test("does not send again when main could not say whether it went: the words stay, it says so, and one send was made", async ({ page }) => {
  await open(page);
  await outcome(page, "unknown");
  await input(page).fill("maybe went");
  await input(page).press("Enter");
  await expect(page.getByTestId("second-note")).toHaveText("Could not confirm it was sent. Look in the conversation before sending it again.");
  await expect(input(page)).toHaveValue("maybe went");
  await page.clock.runFor(2_500);
  expect(await kinds(page, "send")).toHaveLength(1);
});

test("passes typing to main as the draft, as one draft after a pause, and never takes main's copy of it back over what is typed", async ({ page }) => {
  await open(page, lane([text("a1", "hello")], { draft: "left in main" }));
  await expect(input(page)).toHaveValue("left in main");
  await input(page).press("End");
  await input(page).type(" and more words", { delay: 30 });
  await page.clock.runFor(350);
  await expect.poll(async () => (await kinds(page, "draft")).length, { timeout: 5_000 }).toBeGreaterThan(0);
  await page.clock.runFor(800);
  const drafts = await kinds(page, "draft");
  expect(drafts.at(-1)!.action).toEqual({ kind: "draft", text: "left in main and more words" });
  // far fewer than keys: a burst is not a draft for each key
  expect(drafts.length).toBeLessThanOrEqual(2);
  // main publishes a newer view that carries its own (older, or masked) copy of the draft: the box is not given it back
  await publish(page, lane([text("a1", "hello"), text("a2", "new row")], { draft: "left in main" }));
  await expect(page.getByTestId("second-transcript").locator("> li")).toHaveCount(2);
  await expect(input(page)).toHaveValue("left in main and more words");
  expect(await kinds(page, "send")).toEqual([]);
});

test("shows a draft that holds a key as its copy, locked: nothing typed is passed to main, Send is off, and Return still goes (item 163o)", async ({ page }) => {
  // main shows a draft with a key in it as the mask, and the window's box is that copy, which it must never write back as the draft
  await open(page, lane([text("a1", "hello")], { draft: "use \u2022\u2022\u2022\u2022 to log in" }));
  await expect(input(page)).toHaveValue("use \u2022\u2022\u2022\u2022 to log in");
  await expect(input(page)).toHaveJSProperty("readOnly", true);
  await expect(page.getByTestId("second-send")).toBeDisabled();
  await expect(page.getByTestId("second-note")).toContainText("holds a key");
  // typing and Enter change nothing and ask main for nothing
  await input(page).click();
  await page.keyboard.type(" now");
  await page.keyboard.press("Enter");
  await page.clock.runFor(1_800);
  await expect(input(page)).toHaveValue("use \u2022\u2022\u2022\u2022 to log in");
  expect(await queued(page)).toEqual([]);
  // nothing is unsent, so the return goes at once and alone
  await page.getByTestId("second-return").click();
  await expect.poll(async () => (await queued(page)).map((i) => i.action.kind), { timeout: 10_000 }).toEqual(["return"]);
});

test("passes on the words not yet in main before it asks for the lane back, so a return keeps the draft", async ({ page }) => {
  await open(page);
  await input(page).fill("typed just before returning");
  // at once: before the pause that would have sent it
  await page.getByTestId("second-return").click();
  await expect.poll(async () => (await queued(page)).map((i) => i.action.kind), { timeout: 10_000 }).toEqual(["draft", "return"]);
  const [draft, back] = await queued(page);
  expect(draft.action).toEqual({ kind: "draft", text: "typed just before returning" });
  expect(back.operationId).toBeGreaterThan(draft.operationId);
  await expect(page.getByTestId("second-return")).toHaveText("Returning");
  await expect(page.getByTestId("second-return")).toBeDisabled();
  // one return, however many presses
  await page.getByTestId("second-return").click({ force: true });
  await page.clock.runFor(800);
  expect((await queued(page)).filter((i) => i.action.kind === "return")).toHaveLength(1);
});

test("answers an ask once, with the receipt and version it was shown, whatever is pressed while the answer goes", async ({ page }) => {
  await open(page, lane([text("a1", "hello"), ask({ renderReceipt: "receipt-xyz", presentationVersion: 3 })]));
  const allow = page.getByTestId("second-ask-once");
  await allow.dblclick();
  await page.getByTestId("second-ask-deny").click({ force: true });
  await expect.poll(async () => (await kinds(page, "approval-response")).length, { timeout: 10_000 }).toBe(1);
  await page.clock.runFor(1_500);
  const answers = await kinds(page, "approval-response");
  expect(answers).toHaveLength(1);
  // an answer carries the ask, the receipt and version it was shown and an offered choice: no command, no identity of its own
  expect(answers[0].action).toEqual({ kind: "approval-response", itemId: "approval-r1", requestId: "r1", renderReceipt: "receipt-xyz", presentationVersion: 3, choiceId: "once" });
  // main publishes it as going, and then as settled: no buttons for either, and the card says what became of it
  await publish(page, lane([text("a1", "hello"), ask({ renderReceipt: "receipt-xyz", presentationVersion: 3, state: "pending" })]));
  await expect(page.getByTestId("second-ask-pending")).toHaveText("Sending your answer");
  await expect(page.getByTestId("second-ask").getByRole("button")).toHaveCount(0);
  await publish(page, lane([text("a1", "hello"), ask({ renderReceipt: "settled", presentationVersion: 3, state: "settled", options: [{ id: "once", label: "Approved" }] })]));
  await expect(page.getByTestId("second-ask-settled")).toHaveText("Answered: Approved");
  await expect(page.getByTestId("second-ask")).toHaveCount(1);
  await expect(page.getByTestId("second-ask").getByRole("button")).toHaveCount(0);
});

test("answers a question with a choice or with the person's own words, each carrying the receipt it was shown (item 265)", async ({ page }) => {
  const question = (over: Record<string, unknown> = {}) =>
    ask({ askKind: "clarification", itemId: "clarify-q1", requestId: "q1", title: "Which colour for the banner?", exactAction: "", options: [{ id: "c0", label: "Blue" }, { id: "c1", label: "Green" }, { id: "other", label: "Something else" }], ...over });
  await open(page, lane([text("a1", "hello"), question()]));
  await expect(page.getByTestId("second-ask").getByRole("button")).toHaveText(["Blue", "Green", "Answer"]);
  await expect(page.getByTestId("second-ask-answer")).toBeDisabled();
  await page.getByTestId("second-ask-words").fill("Red, please");
  await page.getByTestId("second-ask-words").press("Enter");
  await expect.poll(async () => (await kinds(page, "clarification-response")).length, { timeout: 10_000 }).toBe(1);
  expect((await kinds(page, "clarification-response"))[0].action).toEqual({ kind: "clarification-response", itemId: "clarify-q1", requestId: "q1", renderReceipt: "receipt-1", presentationVersion: 1, choiceId: "other", text: "Red, please" });
  // a fresh question: a choice goes as its id, with no words
  await publish(page, lane([text("a1", "hello"), question({ renderReceipt: "receipt-2", presentationVersion: 2, title: "Which size for the banner?" })]));
  // the window has drawn the fresh question only when its own title is up; the old card's buttons are still on screen until then, so a
  // click before it would carry receipt-1
  await expect(page.getByText("Which size for the banner?")).toBeVisible();
  await page.getByTestId("second-ask-c1").click();
  await expect.poll(async () => (await kinds(page, "clarification-response")).length, { timeout: 10_000 }).toBe(2);
  expect((await kinds(page, "clarification-response"))[1].action).toMatchObject({ choiceId: "c1", text: "", renderReceipt: "receipt-2", presentationVersion: 2 });
  await publish(page, lane([text("a1", "hello"), question({ renderReceipt: "settled", presentationVersion: 2, state: "settled", options: [{ id: "answered", label: "Green" }] })]));
  await expect(page.getByTestId("second-ask-settled")).toHaveText("Answered: Green");
  await expect(page.getByTestId("second-ask-words")).toHaveCount(0);
});

test("answers a multi-pick question and a multi-question interview with checkboxes, radios, optional Other, and single Submit (item 265b)", async ({ page }) => {
  const multi = (over: Record<string, unknown> = {}) =>
    ask({
      askKind: "clarification",
      itemId: "clarify-m1",
      requestId: "m1",
      title: "Which checks should run?",
      exactAction: "",
      multi: true,
      options: [
        { id: "c0", label: "Lint" },
        { id: "c1", label: "Unit tests" },
        { id: "other", label: "Something else (added to your picks)" },
      ],
      ...over,
    });
  await open(page, lane([text("a1", "Checking options"), multi()]));
  await expect(page.getByTestId("second-ask-answer")).toBeDisabled();
  await page.getByTestId("second-ask-c0").check();
  await page.getByTestId("second-ask-words").fill("Typecheck");
  await expect(page.getByTestId("second-ask-answer")).toBeEnabled();
  await page.getByTestId("second-ask-answer").click();
  await expect.poll(async () => (await kinds(page, "clarification-response")).length, { timeout: 10_000 }).toBe(1);
  expect((await kinds(page, "clarification-response"))[0].action).toEqual({
    kind: "clarification-response",
    itemId: "clarify-m1",
    requestId: "m1",
    renderReceipt: "receipt-1",
    presentationVersion: 1,
    choiceIds: ["c0", "other"],
    text: "Typecheck",
  });
  await publish(page, lane([text("a1", "Checking options"), ask({ askKind: "clarification", itemId: "clarify-m1", requestId: "m1", title: "Which checks should run?", exactAction: "", renderReceipt: "settled", state: "settled", options: [{ id: "answered", label: '["Lint","Typecheck"]' }] })]));
  await expect(page.getByTestId("second-ask-settled")).toContainText("Lint");

  // Multi-question interview: single-select radio (with arrow-key navigation), multi-select checkboxes + Other, and skipped free-text.
  const interview = (over: Record<string, unknown> = {}) =>
    ask({
      askKind: "clarification",
      itemId: "clarify-iv1",
      requestId: "iv1",
      renderReceipt: "receipt-iv1",
      presentationVersion: 1,
      title: "3 questions",
      exactAction: "",
      options: [{ id: "submit", label: "Submit" }],
      questions: [
        { id: "q0", question: "Which target?", multi: false, options: [{ id: "c0", label: "Staging" }, { id: "c1", label: "Production" }, { id: "other", label: "Something else" }] },
        { id: "q1", question: "Which checks?", multi: true, options: [{ id: "c0", label: "Lint" }, { id: "c1", label: "Tests" }, { id: "other", label: "Something else (added to your picks)" }] },
        { id: "q2", question: "Release note?", multi: false, options: [{ id: "other", label: "Your answer (optional)" }] },
      ],
      ...over,
    });
  await publish(page, lane([text("a1", "Interview"), interview()]));
  await expect(page.getByTestId("second-ask-interview")).toBeVisible();
  await expect(page.getByTestId("second-ask-count")).toContainText("0 of 3 answered");
  await page.getByTestId("second-iv-q0-c0").click();
  await page.getByTestId("second-iv-q0-c0").press("ArrowDown");
  await expect(page.getByTestId("second-iv-q0-c1")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("second-iv-q1-c0").check();
  await page.getByTestId("second-iv-q1-words").fill("E2E");
  await expect(page.getByTestId("second-ask-count")).toContainText("2 of 3 answered");
  await page.getByTestId("second-ask-submit").click();
  await expect.poll(async () => (await kinds(page, "clarification-response")).length, { timeout: 10_000 }).toBe(2);
  expect((await kinds(page, "clarification-response"))[1].action).toEqual({
    kind: "clarification-response",
    itemId: "clarify-iv1",
    requestId: "iv1",
    renderReceipt: "receipt-iv1",
    presentationVersion: 1,
    answers: [
      { questionId: "q0", choiceIds: ["c1"], text: "" },
      { questionId: "q1", choiceIds: ["c0", "other"], text: "E2E" },
      { questionId: "q2", choiceIds: [], text: "" },
    ],
  });
  await publish(page, lane([text("a1", "Interview"), ask({ askKind: "clarification", itemId: "clarify-iv1", requestId: "iv1", title: "3 questions", exactAction: "", renderReceipt: "settled", state: "settled", options: [{ id: "answered", label: "2 of 3" }] })]));
  await expect(page.getByTestId("second-ask-settled")).toHaveText("Answered: 2 of 3");
});


test("says the answer was not taken when main refuses it, and leaves the ask to be answered again", async ({ page }) => {
  await open(page, lane([ask()]));
  await outcome(page, "refused");
  await page.getByTestId("second-ask-deny").click();
  await expect(page.getByTestId("second-ask-note")).toContainText("That answer was not taken");
  await expect(page.getByTestId("second-ask-deny")).toBeEnabled();
  expect(await kinds(page, "approval-response")).toHaveLength(1);
});

test("asks main to stop, and says there was nothing to stop when main did nothing", async ({ page }) => {
  await open(page);
  await page.getByTestId("second-stop").click();
  await expect.poll(async () => (await kinds(page, "interrupt")).length).toBe(1);
  await outcome(page, "refused");
  await page.getByTestId("second-stop").click();
  await expect(page.getByTestId("second-note")).toHaveText("Nothing was running when you pressed Stop, so nothing was stopped.");
});

test("stays whole while main does not answer: the lane, the box and what is typed are kept, its buttons wait, and it says so", async ({ page }) => {
  await open(page, lane([text("a1", "hello"), ask()]));
  await input(page).fill("typed while main was away");
  await page.evaluate(() => ((window as any).__shell.down = true));
  await page.clock.runFor(1_100);
  await expect(page.getByTestId("second-waiting")).toBeVisible({ timeout: 5_000 });
  await expect(page.getByTestId("second-waiting")).toContainText("Waiting for the main window");
  await expect(screen(page)).toHaveAttribute("data-screen", "ready");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Fix the cart");
  await expect(input(page)).toHaveValue("typed while main was away");
  for (const id of ["second-send", "second-stop", "second-return", "second-ask-deny", "second-ask-once"]) await expect(page.getByTestId(id)).toBeDisabled();
  // it answers again: the banner goes, the buttons come back and the words are still there, and have reached main
  await page.evaluate(() => ((window as any).__shell.down = false));
  await page.clock.runFor(1_100);
  await expect(page.getByTestId("second-waiting")).toHaveCount(0, { timeout: 5_000 });
  await expect(input(page)).toHaveValue("typed while main was away");
  await expect(page.getByTestId("second-ask-once")).toBeEnabled();
  await expect.poll(async () => (await kinds(page, "draft")).at(-1)?.action.text, { timeout: 10_000 }).toBe("typed while main was away");
});

test("reads in the language the person chose in the main window", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("manut.lang", "ja"));
  await open(page, lane([ask()]));
  await expect(page.getByTestId("second-send")).toHaveText("送信");
  await expect(page.getByTestId("second-stop")).toHaveText("停止");
  await expect(page.getByTestId("second-return")).toHaveText("メインウインドウに戻す");
  await expect(page.getByTestId("second-ask-once")).toHaveText("Approve");
  await expect(input(page)).toHaveAttribute("placeholder", "このレーンにメッセージを送る");
});

test("calls nothing of the shell but the window commands, whatever it is asked to do", async ({ page }) => {
  await open(page, lane([text("a1", "hello"), ask()]));
  await input(page).fill("words");
  await input(page).press("Enter");
  await expect(input(page)).toHaveValue("");
  await page.getByTestId("second-stop").click();
  await page.getByTestId("second-ask-once").click();
  await page.getByTestId("second-return").click();
  await page.clock.runFor(800);
  const used = new Set(await page.evaluate(() => (window as any).__shell.commands as string[]));
  for (const command of used) expect(command === "plugin:event|listen" || command.startsWith("windows_")).toBe(true);
  for (const owner of ["windows_publish", "windows_drain", "windows_complete", "windows_forget", "windows_open_secondary", "windows_close_secondary", "windows_display"]) expect(used.has(owner), owner).toBe(false);
});

// LANE_VIEW_SHOTS=<dir> keeps pictures of the window at the size the shell gives it (1100 by 760), in dark and light and in Japanese.
const SHOTS = process.env.LANE_VIEW_SHOTS;
for (const [theme, lang] of [["dark", "en"], ["light", "en"], ["dark", "ja"]] as const) {
  test(`pictures: ${theme} in ${lang}`, async ({ page }) => {
    test.skip(!SHOTS, "set LANE_VIEW_SHOTS=<dir> to keep pictures");
    await page.setViewportSize({ width: 1100, height: 760 });
    await page.addInitScript(([t, l]) => (localStorage.setItem("manut.theme", t), localStorage.setItem("manut.lang", l)), [theme, lang]);
    const long = "pnpm --filter @manut/desktop exec vitest run src/windows/laneActions.test.ts src/windows/display.test.ts --reporter=verbose";
    await open(
      page,
      lane(
        [
          text("a1", "Add a PromptPay QR to the checkout."),
          text("a2", "I will add the QR component, then wire it to the total.\n\nFirst I need to read the checkout page and its tests."),
          ask({ exactAction: long }),
          text("a3", "Waiting on your answer before I run the tests."),
          ask({ itemId: "approval-r2", requestId: "r2", title: "Edit src/checkout.tsx", exactAction: "", state: "settled", options: [{ id: "once", label: "Approved" }] }),
        ],
        { title: "Add a PromptPay QR", draft: "Use the shop's existing colours for the QR frame.", offset: 12 },
      ),
    );
    await expect(page.getByTestId("second-ask-once")).toBeVisible();
    await page.screenshot({ path: join(SHOTS!, `lane-view-${theme}-${lang}.png`) });
  });
}

for (const theme of ["dark", "light"] as const) {
  test(`pictures: multipick and interview in ${theme}`, async ({ page }) => {
    test.skip(!SHOTS, "set LANE_VIEW_SHOTS=<dir> to keep pictures");
    await page.setViewportSize({ width: 1100, height: 820 });
    await page.addInitScript((t) => (localStorage.setItem("manut.theme", t), localStorage.setItem("manut.lang", "en")), theme);
    await open(
      page,
      lane(
        [
          text("a1", "Before I run the release, please confirm these."),
          ask({
            askKind: "clarification",
            itemId: "clarify-m1",
            requestId: "m1",
            title: "Which checks should run?",
            exactAction: "",
            multi: true,
            options: [
              { id: "c0", label: "Lint and typecheck" },
              { id: "c1", label: "Desktop unit tests" },
              { id: "other", label: "Something else (added to your picks)" },
            ],
          }),
          ask({
            askKind: "clarification",
            itemId: "clarify-iv1",
            requestId: "iv1",
            renderReceipt: "receipt-iv1",
            title: "3 questions",
            exactAction: "",
            options: [{ id: "submit", label: "Submit" }],
            questions: [
              { id: "q0", question: "Which target environment?", multi: false, options: [{ id: "c0", label: "Staging" }, { id: "c1", label: "Production" }, { id: "other", label: "Something else" }] },
              { id: "q1", question: "Which artifacts to keep?", multi: true, options: [{ id: "c0", label: "Screenshots" }, { id: "c1", label: "Trace archive" }, { id: "other", label: "Something else (added to your picks)" }] },
              { id: "q2", question: "Release note?", multi: false, options: [{ id: "other", label: "Your answer (optional)" }] },
            ],
          }),
        ],
        { title: "Release checklist" },
      ),
    );
    await page.getByTestId("second-ask-c0").check();
    await page.getByTestId("second-iv-q0-c0").click();
    await page.getByTestId("second-iv-q1-c0").check();
    await page.screenshot({ path: join(SHOTS!, `lane-multipick-${theme}.png`) });
  });
}
