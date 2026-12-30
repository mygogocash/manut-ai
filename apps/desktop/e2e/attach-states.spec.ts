// The states of the chips above the box (item 324; the flow's "Attach files or a folder"), against the mock bridge: a small ring on each file
// while the message is on its way and the files are read, ten or more files as one chip, and a file that can no longer be read turning its own
// chip red and holding the message until the chip is removed. What a chip says to a screen reader, the same file twice and Delete on a chip are
// attach-keys.spec.ts's; the limits and what goes to the bridge are attach.spec.ts's. CHAT_ATTACH_SHOTS=<dir> keeps a picture of each state.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chatOpen, openChat } from "./start";

const MOCK = Number(process.env.MANUT_MOCK_PORT || 5308);
const SHOTS = process.env.CHAT_ATTACH_SHOTS;

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`), animations: "disabled" });
}

async function mock(op: string, params: Record<string, unknown> = {}): Promise<any> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const reply = await new Promise<any>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "x1") res(msg);
    };
    ws.send(JSON.stringify({ id: "x1", op, ...params }));
  });
  ws.close();
  return reply;
}
const sendOps = async (): Promise<{ op: string; params: any }[]> => (await mock("mock.calls")).result.calls.filter((c: any) => c.op === "chat.attach" || c.op === "chat.send");

test.beforeEach(async ({ page }) => {
  await mock("mock.reset");
  await page.goto("/");
  await chatOpen(page);
  await openChat(page, "friren");
  await expect(page.getByTestId("composer")).toBeEnabled();
});

const chips = (page: Page) => page.getByTestId("attach-chip");
const names = (page: Page) => chips(page).evaluateAll((els) => els.map((e) => e.getAttribute("data-name")));

/** `n` small files, named f1.txt, f2.txt ... made in the page and dropped on the chat. */
async function dropMany(page: Page, n: number) {
  const dt = await page.evaluateHandle((count) => {
    const d = new DataTransfer();
    for (let i = 1; i <= count; i++) d.items.add(new File([`file ${i}`], `f${i}.txt`, { type: "text/plain", lastModified: 1000 + i }));
    return d;
  }, n);
  const pane = page.locator(".pane");
  await pane.dispatchEvent("dragenter", { dataTransfer: dt });
  await pane.dispatchEvent("dragover", { dataTransfer: dt });
  await pane.dispatchEvent("drop", { dataTransfer: dt });
  await expect(page.getByTestId("attach-drop")).toHaveCount(0);
}

/** One small picture (a 1x1 PNG), dropped on the chat: its chip is a tile with the picture in it. */
async function dropPicture(page: Page) {
  const dt = await page.evaluateHandle(() => {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    const d = new DataTransfer();
    d.items.add(new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], "shop.png", { type: "image/png", lastModified: 5000 }));
    return d;
  });
  const pane = page.locator(".pane");
  await pane.dispatchEvent("dragenter", { dataTransfer: dt });
  await pane.dispatchEvent("dragover", { dataTransfer: dt });
  await pane.dispatchEvent("drop", { dataTransfer: dt });
  await expect(page.getByTestId("attach-drop")).toHaveCount(0);
}

test("ten or more files are one chip that says how many and how big; it opens to the files, and one under ten keeps each its own", async ({ page }) => {
  await dropMany(page, 9);
  await expect(chips(page)).toHaveCount(9);
  await expect(page.getByTestId("attach-many")).toHaveCount(0);

  // the same ten dropped again: the nine already there are left out as the same files, and the tenth makes it one chip
  await dropMany(page, 10);
  const many = page.getByTestId("attach-many");
  // the words say how many and how big, in one line
  await expect(many.locator(".att-name")).toHaveText(/^10 files · \d/);
  await expect(many).toHaveText(/^10 files · \d/);
  await expect(many).toHaveAttribute("aria-expanded", "false");
  await expect(many).toHaveAttribute("aria-label", /^10 files, .+\. Show each file$/);
  await expect(chips(page)).toHaveCount(0);
  await shot(page, "many-closed");
  // it is a button the keyboard reaches, and Enter opens the row
  await many.focus();
  await page.keyboard.press("Enter");
  await expect(many).toHaveAttribute("aria-expanded", "true");
  await expect(many).toHaveAttribute("aria-label", /^10 files, .+\. Hide the list$/);
  await expect(chips(page)).toHaveCount(10);
  await shot(page, "many-open");
  // taking one out leaves nine, with no summary left to open
  await chips(page).first().getByTestId("attach-remove").click();
  await expect(many).toHaveCount(0);
  await expect(chips(page)).toHaveCount(9);
});

test("a file taken off the disk before sending turns its chip red and the message waits until the chip is removed", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "manut-attach-states-"));
  const keep = join(dir, "price-list.txt");
  const gone = join(dir, "old-menu.txt");
  writeFileSync(keep, "ข้าวมันไก่ 60\n");
  writeFileSync(gone, "ก๋วยเตี๋ยว 50\n");
  // a whole second, so that the file put back below is the very same file to the page: its name, size and time
  const STAMP = 1_700_000_000;
  utimesSync(gone, STAMP, STAMP);
  await page.getByTestId("attach-file-input").setInputFiles([keep, gone]);
  await expect(chips(page)).toHaveCount(2);
  const box = page.getByTestId("composer");
  await box.fill("Here is the menu");
  // the file goes away between choosing it and sending
  unlinkSync(gone);
  await box.press("Enter");

  // the red one by its mark, since the same name is back in the box further down
  const red = page.locator('[data-testid=attach-chip][data-name="old-menu.txt"][data-broken="true"]');
  await expect(red).toHaveClass(/\bbad\b/);
  await expect(red.getByTestId("attach-chip-note")).toHaveText("Can't read this file");
  await expect(red.getByTestId("attach-remove")).toHaveAttribute("aria-label", "File, old-menu.txt, Can't read this file, remove");
  // the box says why the message waits, in the one red line, and Send waits too
  await expect(page.getByTestId("attach-error")).toHaveText("old-menu.txt can't be read, so the message waits. Remove it to send.");
  await expect(page.getByTestId("send")).toBeDisabled();
  await shot(page, "cant-read");
  // nothing went to the bridge, and the words are still in the box
  expect(await sendOps()).toEqual([]);
  await expect(box).toHaveValue("Here is the menu");
  // Enter again does nothing more
  await box.press("Enter");
  await page.waitForTimeout(300);
  expect(await sendOps()).toEqual([]);

  // the same file put back as it was is a file again, not "Already attached": the red chip does not stand for it
  writeFileSync(gone, "ก๋วยเตี๋ยว 50\n");
  utimesSync(gone, STAMP, STAMP);
  await page.getByTestId("attach-file-input").setInputFiles(gone);
  await expect(chips(page)).toHaveCount(3);
  await expect(page.getByTestId("composer-toasts").locator(".k-toast")).toHaveCount(0);
  // the red chip still holds the message, whatever else is in the box
  await expect(page.getByTestId("send")).toBeDisabled();

  // removing the red chip clears the line and the message goes with the files that could be read
  await red.getByTestId("attach-remove").click();
  await expect(page.getByTestId("attach-error")).toHaveCount(0);
  await expect(page.getByTestId("send")).toBeEnabled();
  await box.press("Enter");
  await expect.poll(async () => (await sendOps()).map((c) => [c.op, c.params.name ?? c.params.text])).toEqual([
    ["chat.attach", "price-list.txt"],
    ["chat.attach", "old-menu.txt"],
    ["chat.send", expect.stringContaining("Here is the menu")],
  ]);
  await expect(chips(page)).toHaveCount(0);
});

test("a red chip among ten or more is never hidden in the one chip, and the row stays open when it is taken out by the keyboard", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "manut-attach-states-"));
  const paths = Array.from({ length: 11 }, (_, i) => {
    const p = join(dir, `f${i + 1}.txt`);
    writeFileSync(p, `file ${i + 1}`);
    return p;
  });
  await page.getByTestId("attach-file-input").setInputFiles(paths);
  await expect(page.getByTestId("attach-many")).toBeVisible();
  unlinkSync(paths[6]!);
  await page.getByTestId("composer").fill("all of them");
  await page.getByTestId("composer").press("Enter");
  // the row opens by itself to show the one that must be removed
  await expect(page.getByTestId("attach-many")).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator('[data-testid=attach-chip][data-broken="true"]')).toHaveCount(1);
  await expect(page.locator('[data-testid=attach-chip][data-broken="true"]')).toHaveAttribute("data-name", "f7.txt");
  expect(await sendOps()).toEqual([]);
  expect(await names(page)).toHaveLength(11);
  // Delete on the red chip takes it out and puts the focus on a neighbour: the other ten stay shown, with the focus on one of them,
  // and not shut into the one chip with the focus lost to the page
  await page.locator('[data-testid=attach-chip][data-broken="true"]').getByTestId("attach-remove").focus();
  await page.keyboard.press("Delete");
  await expect(chips(page)).toHaveCount(10);
  await expect(page.getByTestId("attach-many")).toHaveAttribute("aria-expanded", "true");
  expect(await page.evaluate(() => !!document.activeElement?.closest("[data-testid=attach-chips]"))).toBe(true);
  await expect(page.getByTestId("attach-error")).toHaveCount(0);
});

test("while the files are read each one shows a small ring, the row is busy and Send waits; then they go", async ({ page }) => {
  // a slow disk: the page's reader holds every read until the spec lets them go, so the ring is there for as long as the checks below take
  // (a timer would let the files go while they run, on a slow machine, and the chips with them)
  await page.evaluate(() => {
    const read = FileReader.prototype.readAsDataURL;
    const held: (() => void)[] = [];
    let open = false;
    (window as unknown as { __letReadsGo: () => void }).__letReadsGo = () => {
      open = true;
      for (const go of held.splice(0)) go();
    };
    FileReader.prototype.readAsDataURL = function (blob: Blob) {
      const go = () => read.call(this, blob);
      if (open) go();
      else held.push(go);
    };
  });
  await dropMany(page, 2);
  await dropPicture(page);
  const box = page.getByTestId("composer");
  await box.fill("two files and a picture");
  await expect(page.getByTestId("attach-reading")).toHaveCount(0);
  await box.press("Enter");
  await expect(page.getByTestId("attach-reading")).toHaveCount(3);
  // on a picture's tile the ring sits over the picture, inside the tile
  const tile = page.locator('[data-testid=attach-chip][data-tile="true"]');
  const [at, ring] = await Promise.all([tile.boundingBox(), tile.getByTestId("attach-reading").boundingBox()]);
  expect(ring!.x).toBeGreaterThanOrEqual(at!.x - 1);
  expect(ring!.y).toBeGreaterThanOrEqual(at!.y - 1);
  expect(ring!.x + ring!.width).toBeLessThanOrEqual(at!.x + at!.width + 1);
  expect(ring!.y + ring!.height).toBeLessThanOrEqual(at!.y + at!.height + 1);
  await expect(page.getByTestId("attach-chips")).toHaveAttribute("aria-busy", "true");
  await expect(chips(page).first()).toHaveAttribute("data-reading", "true");
  await expect(page.getByTestId("send")).toBeDisabled();
  await shot(page, "reading");
  // the disk answers: the files are read and sent, the chips go with the message, and the ring with them
  await page.evaluate(() => (window as unknown as { __letReadsGo: () => void }).__letReadsGo());
  await expect(chips(page)).toHaveCount(0, { timeout: 10_000 });
  await expect.poll(async () => (await sendOps()).map((c) => c.op)).toEqual(["chat.attach", "chat.attach", "chat.attach", "chat.send"]);
});

test("Attach as file with twenty files already in the box makes no file and keeps the words, where it emptied the box into a red chip that Send leaves out", async ({ page }) => {
  await dropMany(page, 20);
  await expect(page.getByTestId("attach-many")).toHaveText(/^20 files · \d/);
  const box = page.getByTestId("composer");
  const words = "a".repeat(20_001);
  await box.fill(words);
  await page.getByTestId("composer-as-file").click();
  // nothing was made: the row is the twenty it was (a red chip would make it twenty-one), the words are in the box, still past the limit
  // so Send waits, and the line over the box says why
  await expect(page.getByTestId("attach-error")).toHaveText("There is no room to attach these words as a file: the box already holds 20 files. Take one out and try again.");
  await expect(page.getByTestId("attach-many")).toHaveText(/^20 files · \d/);
  await expect(box).toHaveValue(words);
  await expect(box).toBeFocused();
  await expect(page.getByTestId("composer-too-long")).toBeVisible();
  await expect(page.getByTestId("send")).toBeDisabled();
  expect(await sendOps()).toEqual([]);
  await shot(page, "as-file-refused");
  // a file taken out makes room, and the same button then makes the file: the words go into it, and the reason goes
  await page.getByTestId("attach-many").click();
  await chips(page).first().getByTestId("attach-remove").click();
  await page.getByTestId("composer-as-file").click();
  await expect(box).toHaveValue("");
  await expect(page.getByTestId("attach-error")).toHaveCount(0);
  await expect(page.getByTestId("attach-many")).toHaveText(/^20 files · \d/);
  await expect(chips(page).filter({ hasText: "message.txt" })).toHaveCount(1);
});

test("a twenty-first file turned away is shown immediately and taken when dropped again once a file is out, in its red chip's place and with no Already attached", async ({ page }) => {
  await dropMany(page, 21);
  // A Send-blocking red chip among ten or more expands the list immediately so the file to remove is never hidden.
  await expect(page.getByTestId("attach-many")).toHaveAttribute("aria-expanded", "true");
  const late = page.locator('[data-testid=attach-chip][data-name="f21.txt"]');
  await expect(late).toBeVisible();
  await expect(late).toHaveClass(/\bbad\b/);
  await expect(chips(page)).toHaveCount(21);
  // a file goes out, which makes room, and the same twenty-first file is dropped again
  await chips(page).filter({ hasText: "f1.txt" }).first().getByTestId("attach-remove").click();
  await expect(chips(page)).toHaveCount(20);
  const dt = await page.evaluateHandle(() => {
    const d = new DataTransfer();
    d.items.add(new File(["file 21"], "f21.txt", { type: "text/plain", lastModified: 1021 }));
    return d;
  });
  const pane = page.locator(".pane");
  for (const type of ["dragenter", "dragover", "drop"]) await pane.dispatchEvent(type, { dataTransfer: dt });
  // it is in the box once, and good: the red chip gave it its place, and nothing said it was already there
  await expect(late).toHaveCount(1);
  await expect(late).not.toHaveClass(/\bbad\b/);
  await expect(chips(page)).toHaveCount(20);
  await expect(page.locator("[data-testid=attach-chip].bad")).toHaveCount(0);
  await expect(page.getByTestId("composer-toasts").locator(".k-toast")).toHaveCount(0);
});

test("Attach as file pressed in the task after a file was added counts that file too, so the box never holds a twenty-first", async ({ page }) => {
  await dropMany(page, 19);
  await expect(page.getByTestId("attach-many")).toHaveText(/^19 files · \d/);
  const box = page.getByTestId("composer");
  const words = "a".repeat(20_001);
  await box.fill(words);
  await expect(page.getByTestId("composer-as-file")).toBeVisible();
  // One task, so the box has not drawn between the two: the twentieth file dropped, and Attach as file pressed on what the box drew before it
  await page.evaluate(() => {
    const d = new DataTransfer();
    d.items.add(new File(["twentieth"], "f20.txt", { type: "text/plain", lastModified: 1020 }));
    const pane = document.querySelector(".pane")!;
    for (const type of ["dragenter", "dragover", "drop"]) pane.dispatchEvent(new DragEvent(type, { dataTransfer: d, bubbles: true, cancelable: true }));
    document.querySelector<HTMLButtonElement>("[data-testid=composer-as-file]")!.click();
  });
  // the twenty are the twenty: no file was made for the words (it would have been the twenty-first), and they are still in the box
  await expect(page.getByTestId("attach-many")).toHaveText(/^20 files · \d/);
  await expect(page.getByTestId("attach-error")).toHaveText("There is no room to attach these words as a file: the box already holds 20 files. Take one out and try again.");
  await expect(box).toHaveValue(words);
  await expect(page.getByTestId("send")).toBeDisabled();
  expect(await sendOps()).toEqual([]);
});
