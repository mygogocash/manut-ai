// Home's ask box is the chat's own box (item 248), on Practice, the app's own runtime, whose Buddy answers through the
// stand-in Claude Code (src/sessions/host.ts), starting on Home as a first open of the day does. What is typed goes to Manut unless
// someone else is picked: Kit, here (item 382b; home-who.spec.ts has the picking itself). Whoever gets it, it opens a chat of its own
// (item 383c4b).
// - The + adds a picture, which goes with the words into the new chat's first message, as a chat's does; a picture put in Home's box
//   from Drafts comes back as a picture, and Cmd+S keeps it.
// - The AI picked for Manut is his in the chat he has and in each one made after; how much he asks is picked for the next chat alone.
//   Kit's box shows neither, as Kit's chat shows none.
// - Up and down in the empty box walk what the person sent in any chat, newest first, and survive a restart.
// - A thread that cannot be made sends nothing: the words and the picture stay, with the reason under the box. So does a send to
//   Manut whose picture cannot be attached: no chat opens before the files are attached.
// - A send that takes a while leaves the box open: words typed meanwhile stay when it goes, in the box and, once Home is left,
//   in its draft, and so do a picture pasted and a note brought in meanwhile.
// - A suggestion fills the box once: sent, then Home left and shown again, the box is empty.
// The rules each of these rests on are pinned in src/pages/home.test.ts, src/state/store.test.ts and src/chat/box/promptLog.test.ts.
import { expect, test, type Page } from "@playwright/test";
import { homeAsk, homeOpen, homeSend, openChat, ownChatOpen, pickWho } from "./start";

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
const pictureUrl = (page: Page) => box(page).getByTestId("attach-chip").locator("img").getAttribute("src");
const canReadPicture = (page: Page, url: string) => page.evaluate((src) => fetch(src).then((r) => r.ok, () => false), url);

/** A picture in Home's box, through the + as a chat's is added. Manut's + opens a menu (files, a folder, a teammate);
 *  Kit's takes files alone and opens the file picker at once (`menu: false`). */
async function addPicture(page: Page, name = "shelf.png", { menu = true } = {}) {
  const chooser = page.waitForEvent("filechooser");
  await box(page).getByTestId("attach").click();
  if (menu) await page.getByTestId("attach-files").click();
  await (await chooser).setFiles([{ name, mimeType: "image/png", buffer: PNG }]);
  await expect(box(page).getByTestId("attach-chip")).toHaveCount(1);
}

/** A picture pasted into Home's box, as a copied picture is. */
async function pastePicture(page: Page, name: string) {
  await homeAsk(page).evaluate((el, n) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], n, { type: "image/png" }));
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, name);
}

/** A note on some words put above Home's box (item 97), through the same module a note on a selection uses. */
async function noteInto(page: Page, quote: string) {
  await page.evaluate(async (q) => {
    const mod = (await import(/* @vite-ignore */ "/src/chat/box/carry.ts" as string)) as {
      carry(key: string, chip: unknown): unknown;
      noteChip(selection: string, note: string, scope: object): unknown;
    };
    mod.carry("home", mod.noteChip(q, "keep this", {}));
  }, quote);
}

/** Holds a store action open until `release` lets it go, as a slow computer or a slow thread would: whatever the send awaits
 *  waits, and Home's box stays open meanwhile. Called through the store's own `actions`, which is how the store calls itself. */
async function hold(page: Page, action: "newThread" | "threadSend", fail?: "refuse" | "reject") {
  await page.evaluate(async ({ name, fail }) => {
    const mod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: Record<string, (...a: unknown[]) => Promise<unknown>> } };
    const actions = mod.getStore().actions;
    const real = actions[name];
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    (window as unknown as Record<string, () => void>)[`__release_${name}`] = open;
    actions[name] = async (...a) => {
      await gate;
      if (fail === "refuse") return null;
      if (fail === "reject") throw new Error("Kit is not connected");
      return real.apply(actions, a);
    };
  }, { name: action, fail });
}
const release = (page: Page, action: "newThread" | "threadSend") =>
  page.evaluate((name) => (window as unknown as Record<string, () => void>)[`__release_${name}`](), action);

test.describe("Home's box is the chat's own", () => {
  test.beforeEach(async ({ page }) => practice(page));

  test("the + adds a picture, and it goes with the words into the chat they open, which keeps it in the message", async ({ page }) => {
    await addPicture(page);
    await homeAsk(page).fill("Which shelf is the jasmine candle on?");
    await homeAsk(page).press("Enter");
    const mine = (await ownChatOpen(page)).getByTestId("bubble-user");
    await expect(mine).toContainText("Which shelf is the jasmine candle on?");
    // Home's box went before the send ended: the picture is still there to see in the bubble
    const picture = mine.getByTestId("sent-files");
    await expect(picture).toBeVisible();
    expect(await canReadPicture(page, (await picture.locator("img").getAttribute("src"))!)).toBe(true);
    await expect(page.getByTestId("bubble-bot").last()).toContainText("You said:");
    // the shell kept a copy outside Buddy's folder and the message names it, as in the chat
    const c = await calls(page);
    expect(c.filter((x) => x.op === "buddy.file").map((x) => x.path)).toEqual(["/home/you/.manut/buddy/files/1-shelf.png"]);
    const text = c.filter((x) => x.op === "buddy.input" && x.input?.kind === "send").pop()?.input?.text;
    expect(text).toBe("Attached file (a copy Manut AI saved; open it with your tools): /home/you/.manut/buddy/files/1-shelf.png\n\nWhich shelf is the jasmine candle on?");
  });

  test("with Kit picked the picture is the new chat's first message's, and Cmd+Enter leaves the person on Home with the line that opens it", async ({ page }) => {
    await pickWho(page, "Kit");
    await addPicture(page, "shelf.png", { menu: false });
    await homeAsk(page).fill("Price this shelf for me");
    await homeAsk(page).press(CMD);
    await expect(page.getByTestId("home-started")).toContainText("Sent to Kit: Price this shelf for me");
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

  // item 324: Drafts holds what a chat's draft holds, 20,000 characters as the box counts them, and a box keeps a paste past that whole
  test("Cmd+S does not take words past what a draft holds: they stay in the box with the reason, and nothing goes to Drafts", async ({ page }) => {
    const words = "a".repeat(20_001);
    await homeAsk(page).fill(words);
    await homeAsk(page).press("ControlOrMeta+s");
    await expect(box(page).getByTestId("attach-error")).toHaveText("Not put aside · Too long for Drafts to keep. Shorten it first.");
    // the box was not emptied, so the end of the words was not lost with it
    await expect(homeAsk(page)).toHaveValue(words);
    await expect(page.getByTestId("home-drafts")).toHaveCount(0);
    // as many as a draft holds are put aside, whole, by the same press
    await homeAsk(page).fill("a".repeat(20_000));
    await homeAsk(page).press("ControlOrMeta+s");
    await expect(homeAsk(page)).toHaveValue("");
    await expect(box(page).getByTestId("attach-error")).toHaveCount(0);
    await expect(page.getByTestId("home-draft")).toHaveCount(1);
    await page.getByTestId("home-draft").getByTestId("home-draft-back").click();
    await expect(homeAsk(page)).toHaveValue("a".repeat(20_000));
  });

  test("Cmd+S keeps whole the words the box takes whole: 12,000 emoji are 12,000 characters to the box, though 24,000 UTF-16 units", async ({ page }) => {
    const emoji = "\u{1F600}".repeat(12_000);
    await homeAsk(page).fill(emoji);
    await homeAsk(page).press("ControlOrMeta+s");
    await expect(homeAsk(page)).toHaveValue("");
    await expect(box(page).getByTestId("attach-error")).toHaveCount(0);
    await page.getByTestId("home-draft").getByTestId("home-draft-back").click();
    await expect(homeAsk(page)).toHaveValue(emoji);
  });

  test("a suggestion fills the box once: sent, and Home left and shown again, the box is empty", async ({ page }) => {
    // the starters under the box (item 324) are Home's suggestions
    const chip = page.getByTestId("nc-starter").first();
    const words = (await chip.textContent())!.trim();
    await chip.click();
    await expect(homeAsk(page)).toHaveValue(words);
    await expect(homeAsk(page)).toBeFocused();
    await homeAsk(page).press("Enter");
    await ownChatOpen(page);
    await page.getByTestId("menu-new").click();
    await homeOpen(page);
    await expect(homeAsk(page)).toHaveValue("");
    // and Drafts holds nothing: those words were sent, not left
    await expect(page.getByTestId("home-drafts")).toHaveCount(0);
  });

  test("words typed while a send is on its way stay in the box when it goes: only the words that were sent leave", async ({ page }) => {
    await pickWho(page, "Kit");
    await hold(page, "newThread");
    await homeAsk(page).fill("Translate a message");
    await homeAsk(page).press(CMD);
    // the thread is being made: Send waits for it, but the box is not shut, so the next message can be started
    await expect(homeSend(page)).toBeDisabled();
    await homeAsk(page).press("End");
    await homeAsk(page).pressSequentially(" and the rate card");
    await release(page, "newThread");
    await expect(page.getByTestId("home-started")).toContainText("Sent to Kit: Translate a message");
    await expect(homeAsk(page)).toHaveValue("and the rate card");
    // only the first words went
    await page.getByTestId("home-started-open").click();
    const first = page.getByTestId("thread-chat").getByTestId("bubble-user").first();
    await expect(first).toContainText("Translate a message");
    await expect(first).not.toContainText("rate card");
  });

  test("a picture pasted and a note brought in while a send is on its way stay in the box when it goes: only what was sent leaves", async ({ page }) => {
    await pickWho(page, "Kit");
    await addPicture(page, "shelf.png", { menu: false });
    await noteInto(page, "the jasmine candle shelf");
    await homeAsk(page).fill("Price this shelf for me");
    await hold(page, "newThread");
    await homeAsk(page).press(CMD);
    // the thread is being made: the + waits for it, but a picture can still be pasted into the box and a note brought in
    await expect(homeSend(page)).toBeDisabled();
    await pastePicture(page, "label.png");
    await noteInto(page, "the price label");
    await expect(box(page).getByTestId("attach-chip")).toHaveCount(2);
    await expect(box(page).getByTestId("carry-chip")).toHaveCount(2);
    await release(page, "newThread");
    await expect(page.getByTestId("home-started")).toContainText("Sent to Kit: Price this shelf for me");
    // what was put in meanwhile is the next message's: it stays, and what the send took is gone
    await expect(box(page).getByTestId("attach-chip")).toHaveCount(1);
    await expect(box(page).getByTestId("attach-chip")).toContainText("label.png");
    await expect(box(page).getByTestId("carry-chip")).toHaveCount(1);
    await expect(box(page).getByTestId("carry-chip")).toContainText("the price label");
    // and the first message has its own picture only
    await page.getByTestId("home-started-open").click();
    const first = page.getByTestId("thread-chat").getByTestId("bubble-user").first();
    await expect(first).toContainText("Price this shelf for me");
    await expect(first.getByTestId("media-image")).toHaveCount(1);
    await expect(first.locator('img[alt="shelf.png"]')).toHaveCount(1);
  });

  test("a Home box opened again while the send was on its way lets go of the words that went, and keeps what was typed after them", async ({ page }) => {
    await pickWho(page, "Kit");
    await hold(page, "newThread");
    await homeAsk(page).fill("Translate a message");
    await homeAsk(page).press(CMD);
    await expect(homeSend(page)).toBeDisabled();
    // away and back while the send is on its way: the box that opens reads its draft, which still holds the words being sent
    await openChat(page, "nam", "Nam");
    await page.getByTestId("menu-new").click();
    await homeOpen(page);
    await expect(homeAsk(page)).toHaveValue("Translate a message");
    await homeAsk(page).press("End");
    await homeAsk(page).pressSequentially(" Next");
    await release(page, "newThread");
    // the send went: the open box no longer holds its words, only what was typed after them, and so does the draft
    await expect(homeAsk(page)).toHaveValue("Next");
    await expect.poll(() => homeDraft(page)).toBe("Next");
    // the next edit does not write the sent words back, and Enter sends only what is left
    await homeAsk(page).pressSequentially("!");
    await expect.poll(() => homeDraft(page)).toBe("Next!");
    await homeAsk(page).press(CMD);
    await expect(page.getByTestId("home-started")).toContainText(/Sent to .+: Next!/);
    await expect(page.getByTestId("home-started")).not.toContainText("Translate");
    await expect(homeAsk(page)).toHaveValue("");
  });

  test("words typed while Enter's send is on its way are in Home's box when the person comes back, not lost with the ones that went", async ({ page }) => {
    await pickWho(page, "Kit");
    await hold(page, "newThread");
    // the send goes on after the chat has opened and Home has gone: its first message waits on the second hold
    await hold(page, "threadSend");
    await homeAsk(page).fill("Translate a message");
    await homeAsk(page).press("Enter");
    await homeAsk(page).press("End");
    await homeAsk(page).pressSequentially(" and the rate card");
    await release(page, "newThread");
    const thread = page.getByTestId("thread-chat");
    await expect(thread).toBeVisible();
    await release(page, "threadSend");
    await expect(thread.getByTestId("bubble-bot").last()).toContainText("You said: Translate a message");
    await page.getByTestId("menu-new").click();
    await homeOpen(page);
    await expect(homeAsk(page)).toHaveValue("and the rate card");
    // those words were not left unsent by the person: nothing was put in Drafts for them
    await expect(page.getByTestId("home-drafts")).toHaveCount(0);
  });

  for (const failure of ["refuse", "reject"] as const) {
    test(`leaving Home releases the attachment after a delayed send can ${failure}`, async ({ page }) => {
      await pickWho(page, "Kit");
      await addPicture(page, "shelf.png", { menu: false });
      const url = (await pictureUrl(page))!;
      await hold(page, "newThread", failure);
      await homeAsk(page).fill("Translate a message");
      await homeAsk(page).press(CMD);
      await expect(homeSend(page)).toBeDisabled();

      await openChat(page, "nam", "Nam");
      await expect(box(page)).toHaveCount(0);
      expect(await canReadPicture(page, url)).toBe(true);

      await release(page, "newThread");
      await expect.poll(() => canReadPicture(page, url)).toBe(false);
    });
  }

  // The words of a long file, made a file by Attach as file (item 324), are put back as the box's draft when the box is left with the
  // file unsent. A file a send has taken is the send's, so leaving Home as it goes, or while it is on its way, must put none of it back
  // as a draft, and a send that then fails gives the words back, since nothing went.
  /** Words past the limit made a file in Home's box: the file is a chip and the box is empty. */
  async function pasteAsFile(page: Page) {
    await homeAsk(page).fill("a".repeat(20_001));
    await box(page).getByTestId("composer-as-file").click();
    await expect(homeAsk(page)).toHaveValue("");
    await expect(box(page).getByTestId("attach-chip")).toContainText("message.txt");
  }
  /** What Home's draft holds now, read from the module the box writes it with. */
  const homeDraft = (page: Page) =>
    page.evaluate(async () => ((await import(/* @vite-ignore */ "/src/app/drafts.ts" as string)) as { getDraft(key: string): string }).getDraft("home"));

  test("a reload with a file made by Attach as file unsent in Home's box keeps its words in Drafts, in front of what was typed (item 324)", async ({ page }) => {
    await pasteAsFile(page);
    await homeAsk(page).fill("Summarise it");
    await page.reload();
    await homeOpen(page);
    // the file went with the page; Home keeps what its box held in Drafts, and that is the file's words as well as what was typed
    await expect(homeAsk(page)).toHaveValue("");
    await page.getByTestId("home-draft").getByTestId("home-draft-back").click();
    await expect(homeAsk(page)).toHaveValue(/^a{19986}\n\nSummarise it$/);
  });

  test("leaving Home while Send is still checking the file keeps nothing of that send in Drafts, and it then goes", async ({ page }) => {
    await pasteAsFile(page);
    await homeAsk(page).fill("Summarise it");
    // a slow disk: the file's first byte is held until the spec lets it go
    await page.evaluate(() => {
      const read = Blob.prototype.arrayBuffer;
      let open!: () => void;
      const gate = new Promise<void>((r) => (open = r));
      (window as unknown as { __letBytesGo: () => void }).__letBytesGo = open;
      Blob.prototype.arrayBuffer = async function (this: Blob) {
        await gate;
        return read.call(this);
      };
    });
    await homeAsk(page).press("Enter");
    await expect(homeSend(page)).toBeDisabled();
    await openChat(page, "nam", "Nam");
    await expect(box(page)).toHaveCount(0);
    await page.evaluate(() => (window as unknown as { __letBytesGo: () => void }).__letBytesGo());
    const sentMsg = page.getByTestId("bubble-user").last();
    await expect(sentMsg).toContainText("Summarise it");
    await expect(sentMsg.getByTestId("sent-files")).toContainText("message.txt");
    // the words went, so neither they nor the file's are a draft or a Drafts row
    await expect.poll(() => homeDraft(page)).toBe("");
    await page.getByTestId("menu-new").click();
    await homeOpen(page);
    await expect(homeAsk(page)).toHaveValue("");
    await expect(page.getByTestId("home-drafts")).toHaveCount(0);
  });

  test("a reload while Send is still checking the file keeps the typed words and the file's words in Drafts (item 324)", async ({ page }) => {
    await pasteAsFile(page);
    await homeAsk(page).fill("Summarise it");
    // a slow disk: the file's first byte is held and never let go, so the page closes with the send still checking
    await page.evaluate(() => {
      Blob.prototype.arrayBuffer = () => new Promise<ArrayBuffer>(() => undefined);
    });
    await homeAsk(page).press("Enter");
    await expect(homeSend(page)).toBeDisabled();
    await page.reload();
    await homeOpen(page);
    // the send went with the page, so what it held is a Drafts row: the file's words in front of what was typed
    await expect(homeAsk(page)).toHaveValue("");
    await page.getByTestId("home-draft").getByTestId("home-draft-back").click();
    await expect(homeAsk(page)).toHaveValue(/^a{19986}\n\nSummarise it$/);
  });

  test("leaving Home mid-check and then reloading keeps the typed words and the file's words in Drafts (item 324)", async ({ page }) => {
    await pasteAsFile(page);
    await homeAsk(page).fill("Summarise it");
    // the file's first byte is held and never let go, so the send is still checking when the page closes
    await page.evaluate(() => {
      Blob.prototype.arrayBuffer = () => new Promise<ArrayBuffer>(() => undefined);
    });
    await homeAsk(page).press("Enter");
    await expect(homeSend(page)).toBeDisabled();
    await openChat(page, "nam", "Nam");
    await expect(box(page)).toHaveCount(0);
    // Home is gone, so no Home listener of its own is left: the words still have an owner when the app closes
    await page.reload();
    await homeOpen(page);
    await expect(homeAsk(page)).toHaveValue("");
    await page.getByTestId("home-draft").getByTestId("home-draft-back").click();
    await expect(homeAsk(page)).toHaveValue(/^a{19986}\n\nSummarise it$/);
  });

  test("a file made by Attach as file that went with a send leaves none of its words behind as Home's draft, or in Drafts (item 324)", async ({ page }) => {
    await pasteAsFile(page);
    await homeAsk(page).fill("Summarise it");
    await homeAsk(page).press("Enter");
    // the words went, and the file with them, in the same message
    const sentMsg = (await ownChatOpen(page)).getByTestId("bubble-user");
    await expect(sentMsg).toContainText("Summarise it");
    await expect(sentMsg.getByTestId("sent-files")).toContainText("message.txt");
    // Home shown again: the file and the words went, so the box is empty and Drafts holds nothing
    await page.getByTestId("menu-new").click();
    await homeOpen(page);
    await expect(homeAsk(page)).toHaveValue("");
    await expect(page.getByTestId("home-drafts")).toHaveCount(0);
    expect(await homeDraft(page)).toBe("");
  });

  test("the same when the person left Home while the send was on its way and it then went", async ({ page }) => {
    await pickWho(page, "Kit");
    await pasteAsFile(page);
    await homeAsk(page).fill("Summarise it");
    await hold(page, "newThread");
    await homeAsk(page).press("Enter");
    await expect(homeSend(page)).toBeDisabled();
    await openChat(page, "nam", "Nam");
    await expect(box(page)).toHaveCount(0);
    await release(page, "newThread");
    // the send went, and with the file: the thread it made opens with the words as its first message and message.txt in it. Waiting for
    // that is what makes the draft below the draft of a send that went, and not of one that never did
    const first = page.getByTestId("thread-chat").getByTestId("bubble-user").first();
    await expect(first).toContainText("Summarise it");
    await expect(first.getByTestId("sent-files")).toContainText("message.txt");
    // so neither the words typed nor the file's are left as the draft
    await expect.poll(() => homeDraft(page)).toBe("");
    await page.getByTestId("menu-new").click();
    await homeOpen(page);
    await expect(homeAsk(page)).toHaveValue("");
    await expect(page.getByTestId("home-drafts")).toHaveCount(0);
  });

  for (const failure of ["refuse", "reject"] as const) {
    test(`the file's words come back as Home's draft, in front of what was typed, when the person left Home and the send then ${failure === "refuse" ? "was refused" : "failed"}`, async ({ page }) => {
      await pickWho(page, "Kit");
      await pasteAsFile(page);
      await homeAsk(page).fill("Summarise it");
      await hold(page, "newThread", failure);
      await homeAsk(page).press("Enter");
      await expect(homeSend(page)).toBeDisabled();
      await openChat(page, "nam", "Nam");
      await expect(box(page)).toHaveCount(0);
      await release(page, "newThread");
      // nothing went, and the box with its file is gone: the file's words are the draft, as when a box is left with a file unsent. A
      // draft holds 20,000 characters, and what was typed takes its room first
      await expect.poll(async () => (await homeDraft(page)).length).toBe(20_000);
      await page.getByTestId("menu-new").click();
      await homeOpen(page);
      await expect(homeAsk(page)).toHaveValue(/^a{19986}\n\nSummarise it$/);
      // the file was a character past a draft, so the box says that the end of it was left out
      await expect(box(page).getByTestId("composer-left-out")).toHaveText("Your text was too long to keep as a draft, so the end of it was left out.");
    });
  }

  test("a Home box opened again before the send failed is handed the file's words, whole, in front of what it holds, and its next edit keeps them", async ({ page }) => {
    await pickWho(page, "Kit");
    await pasteAsFile(page);
    await homeAsk(page).fill("Summarise it");
    await hold(page, "newThread", "refuse");
    await homeAsk(page).press("Enter");
    await expect(homeSend(page)).toBeDisabled();
    // away and back while the send is still on its way: the box that opens reads its draft, which is what was typed
    await openChat(page, "nam", "Nam");
    await page.getByTestId("menu-new").click();
    await homeOpen(page);
    await expect(homeAsk(page)).toHaveValue("Summarise it");
    await release(page, "newThread");
    // the send was refused: that box is handed the file's words, none cut, in front of what it holds. They are past the limit by
    // themselves, as they were when they were made a file, so the box is over it and offers the file again; no line says words were left out
    await expect(homeAsk(page)).toHaveValue(/^a{20001}\n\nSummarise it$/);
    await expect(box(page).getByTestId("composer-too-long")).toBeVisible();
    await expect(box(page).getByTestId("composer-as-file")).toBeVisible();
    await expect(box(page).getByTestId("composer-left-out")).toHaveCount(0);
    // its draft holds 20,000 characters, and what was typed has its room first: the words give way, not the person's
    await expect.poll(() => homeDraft(page)).toMatch(/^a{19986}\n\nSummarise it$/);
    // the next edit keeps them: the box writes what it holds as its draft, and does not write what it read when it opened over them
    await homeAsk(page).press("Backspace");
    await expect(homeAsk(page)).toHaveValue(/^a{20001}\n\nSummarise i$/);
    await expect.poll(() => homeDraft(page)).toMatch(/^a{19987}\n\nSummarise i$/);
    // left: Home keeps what its box held in Drafts, and what it keeps is that draft, what was typed first and the words that fit
    await openChat(page, "nam", "Nam");
    await expect(box(page)).toHaveCount(0);
    await page.getByTestId("menu-new").click();
    await homeOpen(page);
    await expect(homeAsk(page)).toHaveValue("");
    await page.getByTestId("home-draft").getByTestId("home-draft-back").click();
    await expect(homeAsk(page)).toHaveValue(/^a{19987}\n\nSummarise i$/);
  });

  test("a paste past the limit that a Home box opened again took while the send was on its way is kept whole when the file's words come to it", async ({ page }) => {
    await pickWho(page, "Kit");
    await pasteAsFile(page);
    await homeAsk(page).fill("Summarise it");
    await hold(page, "newThread", "refuse");
    await homeAsk(page).press("Enter");
    await expect(homeSend(page)).toBeDisabled();
    await openChat(page, "nam", "Nam");
    await page.getByTestId("menu-new").click();
    await homeOpen(page);
    // a paste past the limit is kept whole in a box, though a draft holds 20,000 characters
    await homeAsk(page).fill("b".repeat(30_000));
    await expect(box(page).getByTestId("composer-too-long")).toBeVisible();
    await release(page, "newThread");
    // the words are put in front of it, and none of its 30,000 is cut to a draft's size
    await expect(homeAsk(page)).toHaveValue(/^a{20001}\n\nb{30000}$/);
    // the draft is a box's first 20,000 characters of what was typed, which the 30,000 fill alone: the words give way to all of them
    await expect.poll(() => homeDraft(page)).toBe("b".repeat(20_000));
  });

  test("a box handed the file's words that holds a file of its own as well keeps what was typed first when it is left", async ({ page }) => {
    await pickWho(page, "Kit");
    await pasteAsFile(page);
    await homeAsk(page).fill("Summarise it");
    await hold(page, "newThread", "refuse");
    await homeAsk(page).press("Enter");
    await expect(homeSend(page)).toBeDisabled();
    await openChat(page, "nam", "Nam");
    await page.getByTestId("menu-new").click();
    await homeOpen(page);
    // a file of its own, made of words past the limit, and a few words typed after it
    await homeAsk(page).fill("b".repeat(20_001));
    await box(page).getByTestId("composer-as-file").click();
    await expect(homeAsk(page)).toHaveValue("");
    await homeAsk(page).fill("Hi");
    await release(page, "newThread");
    await expect(homeAsk(page)).toHaveValue(/^a{20001}\n\nHi$/);
    // left with that file in it: the words that came back, then the file's, give way together to what was typed, and Home keeps the
    // draft that makes in Drafts
    await openChat(page, "nam", "Nam");
    await expect(box(page)).toHaveCount(0);
    await page.getByTestId("menu-new").click();
    await homeOpen(page);
    await expect(homeAsk(page)).toHaveValue("");
    await page.getByTestId("home-draft").getByTestId("home-draft-back").click();
    await expect(homeAsk(page)).toHaveValue(/^a{19996}\n\nHi$/);
  });

  test("two failed sends that give their words back in one task both reach the box, the later in front of the earlier, and neither is dropped", async ({ page }) => {
    await homeAsk(page).fill("Summarise it");
    // Both hand-offs in one task, as two sends that failed together make them, so the box does not draw between the two. The second must
    // build on what the first made of the box's text, not on the text the box last drew, or it writes over the first's words.
    const took = await page.evaluate(async () => {
      const mod = (await import(/* @vite-ignore */ "/src/chat/parts/boxWords.ts" as string)) as { handWords(key: string, words: readonly string[]): boolean };
      return [mod.handWords("home", ["a".repeat(15_000)]), mod.handWords("home", ["b".repeat(15_000)])];
    });
    expect(took).toEqual([true, true]);
    await expect(homeAsk(page)).toHaveValue(/^b{15000}\n\na{15000}\n\nSummarise it$/);
    await expect(box(page).getByTestId("composer-too-long")).toBeVisible();
    // The box remembers both as the words in front of what was typed, so its draft keeps what was typed first and whole and cuts the
    // words at their end: all of the later ones and what fits of the earlier. With only the later ones remembered it would end at them.
    await expect.poll(() => homeDraft(page)).toMatch(/^b{15000}\n\na{4984}\n\nSummarise it$/);
  });

  test("words handed to a Home box in the task it is left in come back as Home's draft, in front of what was typed", async ({ page }) => {
    await homeAsk(page).fill("Summarise it");
    // The hand-off and the click that leaves Home share a task, so the box never draws the words it was handed. Its draft is written from
    // what it holds when it goes, which is the text it accepted last and not the text it last drew.
    const took = await page.evaluate(async () => {
      const mod = (await import(/* @vite-ignore */ "/src/chat/parts/boxWords.ts" as string)) as { handWords(key: string, words: readonly string[]): boolean };
      const handed = mod.handWords("home", ["Words that came back"]);
      document.querySelector<HTMLElement>('[data-testid="menu-team"]')!.click();
      return handed;
    });
    expect(took).toBe(true);
    await expect(box(page)).toHaveCount(0);
    // Home keeps what its box held in Drafts when it is left, and the row puts it back
    await page.getByTestId("menu-new").click();
    await homeOpen(page);
    await expect(homeAsk(page)).toHaveValue("");
    await page.getByTestId("home-draft").getByTestId("home-draft-back").click();
    await expect(homeAsk(page)).toHaveValue("Words that came back\n\nSummarise it");
  });

  test("a Chat send whose picture cannot be attached opens no chat: Home keeps the words and the picture with the reason, until the same Send goes", async ({ page }) => {
    await addPicture(page);
    const chats = page.getByTestId("sidebar").getByTestId("menu-recent");
    const before = await chats.count();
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
    expect(await canReadPicture(page, (await pictureUrl(page))!)).toBe(true);
    await expect(chats).toHaveCount(before);
    // the reason is gone: the same box sends, and the one chat it makes opens with the picture in the message
    await page.evaluate(() => ((window as unknown as { __manutFileSaveError?: string }).__manutFileSaveError = undefined));
    await homeAsk(page).press("Enter");
    const mine = (await ownChatOpen(page)).getByTestId("bubble-user");
    await expect(mine).toContainText("Which shelf is the jasmine candle on?");
    await expect(mine.getByTestId("sent-files")).toBeVisible();
    await expect(chats).toHaveCount(before + 1);
  });

  test("a thread that cannot be made sends nothing: the words and the picture stay, with the reason under the box, until the same Send goes", async ({ page }) => {
    await pickWho(page, "Kit");
    await page.evaluate(async () => {
      const mod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: { newThread: unknown }; dispatch(a: unknown): void } };
      const s = mod.getStore();
      (window as unknown as { __realNewThread: unknown }).__realNewThread = s.actions.newThread;
      s.actions.newThread = async () => {
        s.dispatch({ type: "error", message: "Kit is not connected" });
        return null;
      };
    });
    await addPicture(page, "shelf.png", { menu: false });
    await homeAsk(page).fill("Translate a message");
    await homeAsk(page).press("Enter");
    // the chat's own words for a send that did not go (item 324)
    await expect(page.getByTestId("home-send-error")).toHaveText("Didn't send · Kit is not connected");
    await expect(page.getByTestId("page-home")).toBeVisible();
    await expect(homeAsk(page)).toHaveValue("Translate a message");
    await expect(box(page).getByTestId("attach-chip")).toHaveCount(1);
    expect(await canReadPicture(page, (await pictureUrl(page))!)).toBe(true);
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

// item 301: not run on the Mac it was written on (no browser is installed there); CI runs it.
test.describe("A new chat is one keystroke", () => {
  test.beforeEach(async ({ page }) => practice(page));

  test("Cmd+N from another page opens Home with the cursor in its box; Cmd+Shift+N does nothing off the Code page", async ({ page }) => {
    await page.getByTestId("menu-team").click();
    await page.keyboard.press("ControlOrMeta+n");
    await expect(page.getByTestId("page-home")).toBeVisible();
    await expect(homeAsk(page)).toBeFocused();
    await page.keyboard.press("ControlOrMeta+Shift+n");
    await expect(page.getByTestId("page-home")).toBeVisible();
    await page.getByTestId("menu-team").click();
    await page.keyboard.press("ControlOrMeta+Shift+o");
    await expect(page.getByTestId("page-home")).toBeVisible();
    await expect(homeAsk(page)).toBeFocused();
  });

  test("a pasted paragraph keeps its lines in Home's box", async ({ page }) => {
    await homeAsk(page).fill("Dear Nam,\n\nPlease reply.");
    await expect(homeAsk(page)).toHaveValue("Dear Nam,\n\nPlease reply.");
  });
});

test.describe("Home's box carries Manut's model and approval level", () => {
  test.beforeEach(async ({ page }) => {
    await practice(page);
    // the first message starts the person's agent, which lists its models; then Home again
    await homeAsk(page).fill("hi");
    await homeAsk(page).press("Enter");
    await ownChatOpen(page);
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

  test("an AI picked for Manut goes on into the chat Home opens and is in his main chat too, and the chat that was there keeps its own (item 383c4b)", async ({ page }) => {
    // nobody has picked one yet, whatever the agent runs of its own accord (item 382d)
    await expect(box(page).getByTestId("model-label")).toHaveText("Any AI");
    await pickModel(page, box(page), "Haiku 5.5");
    await homeAsk(page).fill("Which candle sells best?");
    await homeAsk(page).press("Enter");
    const ai = page.getByTestId("composer-box").getByTestId("model-label");
    await expect((await ownChatOpen(page)).getByTestId("bubble-bot")).toContainText("You said: Which candle sells best?");
    await expect(ai).toHaveText("Haiku 5.5");
    // the agent was told before it was asked
    const told = await sentToBuddy(page);
    const asked = told.findIndex((i) => i?.kind === "send" && i.text === "Which candle sells best?");
    expect(told.slice(0, asked)).toContainEqual({ kind: "model", model: "haiku" });

    await openChat(page, "buddy", "Manut");
    await expect(ai).toHaveText("Haiku 5.5");
    await page.getByTestId("sidebar").getByTestId("menu-recent").and(page.getByTitle("hi", { exact: true })).click();
    await ownChatOpen(page);
    await expect(ai).toHaveText("Any AI");
  });

  test("how much Manut asks is picked on Home for the next chat alone: that chat has it, his main chat and the next ask from Home ask first (item 383c4b)", async ({ page }) => {
    const asks = page.getByTestId("composer-box").getByTestId("box-approval");
    const levelsTold = async () => (await sentToBuddy(page)).filter((i) => i?.kind === "mode").map((i) => i?.mode);
    await expect(asks).toHaveText("Ask");
    await asks.click();
    // Bypass is confirmed in the chat it is for, so a chat not made yet cannot have it
    await expect(page.getByTestId("box-approval-opt")).toHaveText([/^Ask/, /^Plan/, /^Auto/]);
    await page.locator('[data-testid="box-approval-opt"][data-mode="auto"]').click();
    await expect(asks).toHaveText("Auto");
    // it is for the chat to come: the agent of a chat there is has been told nothing
    expect(await levelsTold()).toEqual([]);
    await homeAsk(page).fill("Tidy the price list");
    await homeAsk(page).press(CMD);
    // it went with that chat, so the box asks first again, with the person still on Home
    await expect(page.getByTestId("home-started")).toContainText("Tidy the price list");
    await expect(asks).toHaveText("Ask");
    await page.getByTestId("home-started-open").click();
    await expect((await ownChatOpen(page)).getByTestId("bubble-bot")).toContainText("You said: Tidy the price list");
    await expect(asks).toHaveText("Auto");
    expect(await levelsTold()).toEqual(["auto"]);

    await page.getByTestId("menu-new").click();
    await homeOpen(page);
    await expect(asks).toHaveText("Ask");
    await homeAsk(page).fill("Tidy the shelf plan");
    await homeAsk(page).press("Enter");
    await expect((await ownChatOpen(page)).getByTestId("bubble-user")).toContainText("Tidy the shelf plan");
    await expect(asks).toHaveText("Ask");
    await openChat(page, "buddy", "Manut");
    await expect(asks).toHaveText("Ask");
  });

  test("Kit, who answers through no agent of the person's, shows no model controls, as Kit's chat shows none", async ({ page }) => {
    await pickWho(page, "Kit");
    // the box asks the same question whoever gets it, and its field's own name says who that is (item 382b)
    await expect(box(page).getByTestId("composer")).toHaveAttribute("placeholder", "What needs doing?");
    await expect(box(page).getByRole("textbox", { name: "Message Kit" })).toBeVisible();
    await expect(box(page).getByTestId("model-pill")).toHaveCount(0);
    await expect(box(page).getByTestId("box-approval")).toHaveCount(0);
  });
});

test.describe("one prompt history on Home", () => {
  test("up and down in the empty box walk what was sent in any chat, newest first, and the walk survives a restart", async ({ page }) => {
    await practice(page);
    await homeAsk(page).fill("first, from Home");
    await homeAsk(page).press("Enter");
    await ownChatOpen(page);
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
      await ownChatOpen(page);
      await expect(page.getByTestId("bubble-bot").last()).toContainText("You said: hi");
      await page.getByTestId("menu-new").click();
      await homeOpen(page);
      await shot("home-chat-model");
      await box(page).getByTestId("model-pill").click();
      await shot("home-chat-model-card");
      await page.keyboard.press("Escape");
      await homeAsk(page).focus();
      await shot("home-chat-focus");
    });
  }
});
