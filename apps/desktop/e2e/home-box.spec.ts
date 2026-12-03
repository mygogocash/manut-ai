// Home's ask box is the chat's own box (item 248), on Practice, the app's own runtime, whose Buddy answers through the
// stand-in Claude Code (src/sessions/host.ts), starting on Home as a first open of the day does.
// - The + adds a picture, which goes with the words to Buddy's main chat or into a new thread's first message, as a chat's does;
//   a picture put in Home's box from Drafts comes back as a picture, and Cmd+S keeps it.
// - The model and the approval level are Buddy's box: in team mode they are the main chat's own; in chat mode they are picked for
//   a thread that does not exist yet, go with its first message, and never touch the main chat.
// - Up and down in the empty box walk what the person sent in any chat, newest first, and survive a restart.
// - A thread that cannot be made sends nothing: the words and the picture stay, with the reason under the box. So does a Team send
//   whose picture cannot be attached: no chat opens before the files are attached.
// - A send that takes a while leaves the box open: words typed meanwhile stay when it goes, in the box and, once Home is left, in its draft.
// - A suggestion fills the box once: sent, then Home left and shown again, the box is empty.
// The rules each of these rests on are pinned in src/pages/home.test.ts, src/state/store.test.ts and src/chat/box/promptLog.test.ts.
import { expect, test, type Page } from "@playwright/test";
import { chatOpen, homeAsk, homeOpen, homeSend, openChat } from "./start";

const CMD = "ControlOrMeta+Enter";
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
type Call = { op: string; input?: { kind: string; text?: string; model?: string; mode?: string }; path?: string };
const calls = (page: Page) => page.evaluate(() => ((window as unknown as { __manutSessionCalls?: Call[] }).__manutSessionCalls ?? []));
const sentToBuddy = async (page: Page) => (await calls(page)).filter((c) => c.op === "buddy.input").map((c) => c.input);

/** The app's own runtime, starting on Home. */
async function practice(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    localStorage.removeItem("manut.resume");
  });
  await page.goto("/");
  await homeOpen(page);
}

const box = (page: Page) => page.getByTestId("home-box");

async function pickMode(page: Page, mode: "chat" | "team" | "code") {
  await page.getByTestId("home-mode-pick").click();
  await page.getByTestId(`home-mode-${mode}`).click();
}

/** A picture in Home's box, through the + menu as a chat's is added. */
async function addPicture(page: Page, name = "shelf.png") {
  const chooser = page.waitForEvent("filechooser");
  await box(page).getByTestId("attach").click();
  await page.getByTestId("attach-files").click();
  await (await chooser).setFiles([{ name, mimeType: "image/png", buffer: PNG }]);
  await expect(box(page).getByTestId("attach-chip")).toHaveCount(1);
}

/** Holds a store action open until `release` lets it go, as a slow computer or a slow thread would: whatever the send awaits
 *  waits, and Home's box stays open meanwhile. Called through the store's own `actions`, which is how the store calls itself. */
async function hold(page: Page, action: "newThread" | "threadSend") {
  await page.evaluate(async (name) => {
    const mod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: Record<string, (...a: unknown[]) => Promise<unknown>> } };
    const actions = mod.getStore().actions;
    const real = actions[name];
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    (window as unknown as Record<string, () => void>)[`__release_${name}`] = open;
    actions[name] = async (...a) => {
      await gate;
      return real.apply(actions, a);
    };
  }, action);
}
const release = (page: Page, action: "newThread" | "threadSend") =>
  page.evaluate((name) => (window as unknown as Record<string, () => void>)[`__release_${name}`](), action);

test.describe("Home's box is the chat's own", () => {
  test.beforeEach(async ({ page }) => practice(page));

  test("the + adds a picture, and it goes with the words to Buddy's main chat, which keeps it in the message", async ({ page }) => {
    await addPicture(page);
    await homeAsk(page).fill("Which shelf is the jasmine candle on?");
    await homeAsk(page).press("Enter");
    await chatOpen(page, "buddy", "Buddy");
    const mine = page.getByTestId("bubble-user").last();
    await expect(mine).toContainText("Which shelf is the jasmine candle on?");
    // Home's box went before the send ended: the picture is still there to see in the bubble
    await expect(mine.getByTestId("sent-files")).toBeVisible();
    await expect(page.getByTestId("bubble-bot").last()).toContainText("You said:");
    // the shell kept a copy outside Buddy's folder and the message names it, as in the chat
    const c = await calls(page);
    expect(c.filter((x) => x.op === "buddy.file").map((x) => x.path)).toEqual(["/home/you/.manut/buddy/files/1-shelf.png"]);
    const text = c.filter((x) => x.op === "buddy.input" && x.input?.kind === "send").pop()?.input?.text;
    expect(text).toBe("Attached file (a copy Manut AI saved; open it with your tools): /home/you/.manut/buddy/files/1-shelf.png\n\nWhich shelf is the jasmine candle on?");
  });

  test("with a new thread the picture is its first message's, and Cmd+Enter leaves the person on Home with the line that opens it", async ({ page }) => {
    await pickMode(page, "chat");
    await addPicture(page);
    await homeAsk(page).fill("Price this shelf for me");
    await homeAsk(page).press(CMD);
    await expect(page.getByTestId("home-started")).toContainText("Sent to Buddy: Price this shelf for me");
    await expect(page.getByTestId("page-home")).toBeVisible();
    // the box is ready for the next one: no words, no picture
    await expect(homeAsk(page)).toHaveValue("");
    await expect(box(page).getByTestId("attach-chip")).toHaveCount(0);
    await page.getByTestId("home-started-open").click();
    const first = page.getByTestId("thread-chat").getByTestId("bubble-user").first();
    await expect(first).toContainText("Price this shelf for me");
    await expect(first.getByTestId("sent-files")).toBeVisible();
  });

  test("Cmd+S keeps the words and the picture in Drafts, and the row puts both back into Home's box; nothing is sent", async ({ page }) => {
    await addPicture(page);
    await homeAsk(page).fill("Which shelf is the jasmine candle on?");
    await homeAsk(page).press("ControlOrMeta+s");
    await expect(homeAsk(page)).toHaveValue("");
    await expect(box(page).getByTestId("attach-chip")).toHaveCount(0);
    const row = page.getByTestId("home-draft");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("1 file · From Home");
    await row.getByTestId("home-draft-back").click();
    await expect(homeAsk(page)).toHaveValue("Which shelf is the jasmine candle on?");
    await expect(box(page).getByTestId("attach-chip")).toContainText("shelf.png");
    await expect(page.getByTestId("home-drafts")).toHaveCount(0);
    expect((await sentToBuddy(page)).filter((i) => i?.kind === "send")).toEqual([]);
  });

  test("a suggestion fills the box once: sent, and Home left and shown again, the box is empty", async ({ page }) => {
    const chip = page.getByTestId("home-chip").first();
    const words = (await chip.textContent())!.trim();
    await chip.click();
    await expect(homeAsk(page)).toHaveValue(words);
    await expect(homeAsk(page)).toBeFocused();
    await homeAsk(page).press("Enter");
    await chatOpen(page, "buddy", "Buddy");
    await page.getByTestId("menu-new").click();
    await homeOpen(page);
    await expect(homeAsk(page)).toHaveValue("");
    // and Drafts holds nothing: those words were sent, not left
    await expect(page.getByTestId("home-drafts")).toHaveCount(0);
  });

  test("words typed while a send is on its way stay in the box when it goes: only the words that were sent leave", async ({ page }) => {
    await pickMode(page, "chat");
    await hold(page, "newThread");
    await homeAsk(page).fill("Translate a message");
    await homeAsk(page).press(CMD);
    // the thread is being made: Send waits for it, but the box is not shut, so the next message can be started
    await expect(homeSend(page)).toBeDisabled();
    await homeAsk(page).press("End");
    await homeAsk(page).pressSequentially(" and the price list");
    await release(page, "newThread");
    await expect(page.getByTestId("home-started")).toContainText("Sent to Buddy: Translate a message");
    await expect(homeAsk(page)).toHaveValue("and the price list");
    // only the first words went
    await page.getByTestId("home-started-open").click();
    const first = page.getByTestId("thread-chat").getByTestId("bubble-user").first();
    await expect(first).toContainText("Translate a message");
    await expect(first).not.toContainText("price list");
  });

  test("words typed while Enter's send is on its way are in Home's box when the person comes back, not lost with the ones that went", async ({ page }) => {
    await pickMode(page, "chat");
    await hold(page, "newThread");
    // the send goes on after the chat has opened and Home has gone: its first message waits on the second hold
    await hold(page, "threadSend");
    await homeAsk(page).fill("Translate a message");
    await homeAsk(page).press("Enter");
    await homeAsk(page).press("End");
    await homeAsk(page).pressSequentially(" and the price list");
    await release(page, "newThread");
    const thread = page.getByTestId("thread-chat");
    await expect(thread).toBeVisible();
    await release(page, "threadSend");
    await expect(thread.getByTestId("bubble-bot").last()).toContainText("You said: Translate a message");
    await page.getByTestId("menu-new").click();
    await homeOpen(page);
    await expect(homeAsk(page)).toHaveValue("and the price list");
    // those words were not left unsent by the person: nothing was put in Drafts for them
    await expect(page.getByTestId("home-drafts")).toHaveCount(0);
  });

  test("a Team send whose picture cannot be attached opens no chat: Home keeps the words and the picture with the reason, until the same Send goes", async ({ page }) => {
    await addPicture(page);
    await page.evaluate(() => ((window as unknown as { __manutFileSaveError?: string }).__manutFileSaveError = "the disk is full"));
    await homeAsk(page).fill("Which shelf is the jasmine candle on?");
    await homeAsk(page).press("Enter");
    // the person is still on Home, with the reason where a chat shows it and with nothing of the message sent
    await expect(box(page).getByTestId("attach-error")).toContainText("Couldn't attach shelf.png");
    await expect(box(page).getByTestId("attach-error")).toContainText("the disk is full");
    await expect(page.getByTestId("page-home")).toBeVisible();
    await expect(homeAsk(page)).toHaveValue("Which shelf is the jasmine candle on?");
    await expect(box(page).getByTestId("attach-chip")).toHaveCount(1);
    expect((await sentToBuddy(page)).filter((i) => i?.kind === "send")).toEqual([]);
    // the reason is gone: the same box sends, and the chat opens with the picture in the message
    await page.evaluate(() => ((window as unknown as { __manutFileSaveError?: string }).__manutFileSaveError = undefined));
    await homeAsk(page).press("Enter");
    await chatOpen(page, "buddy", "Buddy");
    await expect(page.getByTestId("bubble-user").last()).toContainText("Which shelf is the jasmine candle on?");
    await expect(page.getByTestId("bubble-user").last().getByTestId("sent-files")).toBeVisible();
  });

  test("a thread that cannot be made sends nothing: the words and the picture stay, with the reason under the box, until the same Send goes", async ({ page }) => {
    await pickMode(page, "chat");
    await page.evaluate(async () => {
      const mod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: { newThread: unknown }; dispatch(a: unknown): void } };
      const s = mod.getStore();
      (window as unknown as { __realNewThread: unknown }).__realNewThread = s.actions.newThread;
      s.actions.newThread = async () => {
        s.dispatch({ type: "error", message: "Buddy is not connected" });
        return null;
      };
    });
    await addPicture(page);
    await homeAsk(page).fill("Translate a message");
    await homeAsk(page).press("Enter");
    await expect(page.getByTestId("home-send-error")).toHaveText("Not sent · Buddy is not connected");
    await expect(page.getByTestId("page-home")).toBeVisible();
    await expect(homeAsk(page)).toHaveValue("Translate a message");
    await expect(box(page).getByTestId("attach-chip")).toHaveCount(1);
    // typing again takes the line away
    await homeAsk(page).press("End");
    await homeAsk(page).pressSequentially("!");
    await expect(page.getByTestId("home-send-error")).toHaveCount(0);
    // the reason is gone: the same box sends
    await page.evaluate(async () => {
      const mod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: { newThread: unknown } } };
      mod.getStore().actions.newThread = (window as unknown as { __realNewThread: unknown }).__realNewThread;
    });
    await homeAsk(page).press("Enter");
    const first = page.getByTestId("thread-chat").getByTestId("bubble-user").first();
    await expect(first).toContainText("Translate a message!");
    await expect(first.getByTestId("sent-files")).toBeVisible();
  });
});

test.describe("Home's box carries Buddy's model and approval level", () => {
  test.beforeEach(async ({ page }) => {
    await practice(page);
    // the first message starts the person's agent, which lists its models; then Home again
    await homeAsk(page).fill("hi");
    await homeAsk(page).press("Enter");
    await chatOpen(page, "buddy", "Buddy");
    await expect(page.getByTestId("bubble-bot").last()).toContainText("You said: hi");
    await page.getByTestId("menu-new").click();
    await homeOpen(page);
  });

  /** The model list of the box's card, a pick of `label`, and the card closed. */
  async function pickModel(page: Page, where: ReturnType<typeof box>, label: string) {
    await where.getByTestId("model-pill").click();
    await page.getByTestId("effort-title").click();
    await page.getByTestId("model-opt").filter({ hasText: label }).click();
    await expect(page.getByTestId("effort-model")).toHaveText(label);
    await page.keyboard.press("Escape");
    await expect(where.getByTestId("model-label")).toHaveText(label);
  }

  test("in chat mode the picks are for a thread that does not exist yet: they go with its first message, and Buddy's main chat is left as it was", async ({ page }) => {
    await pickMode(page, "chat");
    // a new thread starts at the agent's own model and its first approval level, whatever the main chat has
    await expect(box(page).getByTestId("model-label")).toHaveText("Claude Code");
    await expect(box(page).getByTestId("box-approval")).toHaveText("Ask");
    await pickModel(page, box(page), "Haiku 5.5");
    await box(page).getByTestId("box-approval").click();
    await page.getByTestId("box-approval-opt").filter({ hasText: "Plan" }).click();
    await expect(box(page).getByTestId("box-approval")).toHaveText("Plan");
    // nothing reached the agent: there is no thread, and the main chat is not the one picked for
    const before = await sentToBuddy(page);
    expect(before).not.toContainEqual({ kind: "model", model: "haiku" });
    expect(before).not.toContainEqual({ kind: "mode", mode: "plan" });
    await homeAsk(page).fill("Translate a message");
    await homeAsk(page).press(CMD);
    await expect(page.getByTestId("home-started")).toContainText("Sent to Buddy: Translate a message");
    // the picks went with that message, once: the box starts the next chat from the agent's own again
    await expect(box(page).getByTestId("model-label")).toHaveText("Claude Code");
    await expect(box(page).getByTestId("box-approval")).toHaveText("Ask");
    await page.getByTestId("home-started-open").click();
    const thread = page.getByTestId("thread-chat");
    await expect(thread.getByTestId("bubble-bot").last()).toContainText("You said: Translate a message");
    await expect(thread.getByTestId("model-label")).toHaveText("Haiku 5.5");
    await expect(thread.getByTestId("box-approval")).toHaveText("Plan");
    // both picks reached the agent before the first message did, so that message is answered as picked
    const after = await sentToBuddy(page);
    const firstSend = after.findIndex((i) => i?.kind === "send" && i.text?.includes("Translate a message"));
    expect(firstSend).toBeGreaterThan(-1);
    expect(after.slice(0, firstSend)).toEqual(expect.arrayContaining([{ kind: "model", model: "haiku" }, { kind: "mode", mode: "plan" }]));
    // Buddy's main chat keeps its own
    await openChat(page, "buddy", "Buddy");
    await expect(page.getByTestId("composer-box").getByTestId("model-label")).toHaveText("Opus 5.5");
    await expect(page.getByTestId("box-approval")).toHaveText("Ask");
  });

  test("in team mode a pick is Buddy's main chat's own, as in the chat", async ({ page }) => {
    await expect(box(page).getByTestId("model-label")).toHaveText("Opus 5.5");
    await pickModel(page, box(page), "Haiku 5.5");
    expect(await sentToBuddy(page)).toContainEqual({ kind: "model", model: "haiku" });
    await openChat(page, "buddy", "Buddy");
    await expect(page.getByTestId("composer-box").getByTestId("model-label")).toHaveText("Haiku 5.5");
  });

  test("Kit's mode, whose chat answers through no agent of the person's, shows no model controls, as Kit's chat shows none", async ({ page }) => {
    await pickMode(page, "code");
    await expect(box(page).getByTestId("composer")).toHaveAttribute("placeholder", "What should Kit build?");
    await expect(box(page).getByTestId("model-pill")).toHaveCount(0);
    await expect(box(page).getByTestId("box-approval")).toHaveCount(0);
  });
});

test.describe("one prompt history on Home", () => {
  test("up and down in the empty box walk what was sent in any chat, newest first, and the walk survives a restart", async ({ page }) => {
    await practice(page);
    await homeAsk(page).fill("first, from Home");
    await homeAsk(page).press("Enter");
    await chatOpen(page, "buddy", "Buddy");
    await openChat(page, "nam", "Nam");
    await page.getByTestId("composer").fill("second, in Nam's chat");
    await page.getByTestId("composer").press("Enter");
    await expect(page.getByTestId("bubble-user").last()).toContainText("second, in Nam's chat");
    await page.getByTestId("menu-new").click();
    await homeOpen(page);
    const ask = homeAsk(page);
    await ask.focus();
    await ask.press("ArrowUp");
    await expect(ask).toHaveValue("second, in Nam's chat");
    await ask.press("ArrowUp");
    await expect(ask).toHaveValue("first, from Home");
    await ask.press("ArrowDown");
    await expect(ask).toHaveValue("second, in Nam's chat");
    await ask.press("ArrowDown");
    await expect(ask).toHaveValue("");
    // kept on this computer: a restart finds the same two
    await page.reload();
    await homeOpen(page);
    await homeAsk(page).focus();
    await homeAsk(page).press("ArrowUp");
    await expect(homeAsk(page)).toHaveValue("second, in Nam's chat");
    await homeAsk(page).press("ArrowUp");
    await expect(homeAsk(page)).toHaveValue("first, from Home");
  });
});

// Pictures of Home's box in each state, light and dark, at 1280x820: HOME_BOX_SHOTS=<dir>.
test.describe("shots", () => {
  const DIR = process.env.HOME_BOX_SHOTS || "";
  for (const theme of ["light", "dark"] as const) {
    test(`shots ${theme}`, async ({ page }) => {
      test.skip(!DIR, "HOME_BOX_SHOTS not set");
      const shot = (name: string) => page.screenshot({ path: `${DIR}/${name}-${theme}.png`, animations: "disabled" });
      await page.addInitScript((t) => localStorage.setItem("manut.theme", t), theme);
      await practice(page);
      await shot("home-empty");
      await homeAsk(page).fill("Reply to waiting customers");
      await addPicture(page);
      await shot("home-picture");
      await box(page).getByTestId("attach-remove").click();
      await homeAsk(page).fill("hi");
      await homeAsk(page).press("Enter");
      await chatOpen(page, "buddy", "Buddy");
      await expect(page.getByTestId("bubble-bot").last()).toContainText("You said: hi");
      await page.getByTestId("menu-new").click();
      await homeOpen(page);
      await shot("home-team-model");
      await pickMode(page, "chat");
      await box(page).getByTestId("model-pill").click();
      await shot("home-chat-model-card");
      await page.keyboard.press("Escape");
      await homeAsk(page).focus();
      await shot("home-chat-focus");
    });
  }
});
