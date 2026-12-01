// The View preview card of a machine's coding chat (item 108g, src/machines/Preview.tsx) drawn in a real browser over a stand-in
// machine (e2e/machine-preview.html): the machine is the app's own MachineViews with its native window replaced by a recorder,
// so the real chunking, pace and Take control gate meet a real image decoder. What it says: the port form, a picture that
// decodes and lives only in memory (its address let go when it is replaced), a picture about once a second and only when the
// page changed, Take control as a hold that clicks and typing need, the plain word when Work's 15 minutes have passed, and
// Close. MACHINE_PREVIEW_SHOTS=<dir> keeps each look as a PNG.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Probe } from "./machine-preview";

const DIR = process.env.MACHINE_PREVIEW_SHOTS || "";
type Fields = Record<string, unknown>;
const read = (page: Page) => page.evaluate(() => {
  const p = (window as unknown as { __probe: Probe }).__probe;
  return { opened: p.opened, sent: p.sent, native: p.native, pictures: p.pictures };
});
const set = (page: Page, change: Partial<Pick<Probe, "version" | "idle" | "refuseOpen">>) =>
  page.evaluate((c) => { Object.assign((window as unknown as { __probe: Probe }).__probe, c); }, change);
const pollsOf = (sent: [string, Fields][]) => sent.filter(([, f]) => (f.action as Fields | undefined)?.kind === "picture" && (f.action as Fields).frame === null);
const inputsOf = (native: unknown[][]) => native.filter(([name]) => name === "input").map(([, input]) => input as Fields);
const PICTURE = "Preview picture from the machine";

async function opened(page: Page, theme: "dark" | "light" = "dark"): Promise<Locator> {
  await page.goto(`/e2e/machine-preview.html?theme=${theme}`);
  await page.getByLabel("Preview port on the machine").fill("5173");
  await page.getByRole("button", { name: "View preview" }).click();
  const image = page.getByRole("img", { name: PICTURE });
  await expect(image).toBeVisible();
  return image;
}
/** A point inside the picture by its fraction of the width and height, where a person would press. */
async function pointIn(image: Locator, fx: number, fy: number) {
  const box = (await image.boundingBox())!;
  return { x: box.x + box.width * fx, y: box.y + box.height * fy };
}

test("asks for the port only, opens it, and shows a picture that decodes and is held in memory", async ({ page }) => {
  await page.goto("/e2e/machine-preview.html");
  const card = page.getByRole("region", { name: "View preview" });
  await expect(card.getByLabel("Preview port on the machine")).toHaveAttribute("type", "number");
  // No address, host or path is asked for: a number, and the one button.
  await expect(card.locator("input")).toHaveCount(1);
  await expect(card.getByRole("button", { name: "View preview" })).toBeDisabled();
  const stored = () => page.evaluate(async () => JSON.stringify([localStorage.length, sessionStorage.length, document.cookie, await caches.keys(), (await indexedDB.databases()).length]));
  const before = await stored();
  await card.getByLabel("Preview port on the machine").fill("5173");
  await card.getByRole("button", { name: "View preview" }).click();
  const image = page.getByRole("img", { name: PICTURE });
  await expect(image).toBeVisible();
  expect((await read(page)).opened).toEqual([5173]);
  // The browser decoded it as an image, from an address in memory, and nothing but an image is on the card.
  expect(await image.getAttribute("src")).toMatch(/^blob:/);
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight])).toEqual([440, 300]);
  await expect(page.getByTestId("machine-preview").locator("iframe, object, embed, canvas, svg, video, audio")).toHaveCount(0);
  expect(await stored()).toBe(before);
});

test("a refused opening says so and keeps the form", async ({ page }) => {
  await page.goto("/e2e/machine-preview.html");
  await set(page, { refuseOpen: true });
  await page.getByLabel("Preview port on the machine").fill("5173");
  await page.getByRole("button", { name: "View preview" }).click();
  await expect(page.getByRole("alert")).toHaveText("The preview could not open. Check that its preview server is running on this machine.");
  await expect(page.getByLabel("Preview port on the machine")).toBeEnabled();
  await expect(page.getByRole("img")).toHaveCount(0);
});

test("reads a picture in chunks, about once a second, and replaces it only when the page changed, letting the old one go", async ({ page }) => {
  const image = await opened(page);
  const first = (await image.getAttribute("src"))!;
  // One picture arrived in several 32 KiB parts, each named by its offset in the same frame.
  const parts = (await read(page)).sent.map(([, f]) => (f.action as Fields).offset as number).filter((offset) => offset > 0);
  expect(parts.length).toBeGreaterThanOrEqual(2);
  expect(parts.every((offset) => offset % 32768 === 0)).toBe(true);
  // The page does not change: pictures are asked for about once a second, the machine looks each time, and nothing new is shown.
  const start = await read(page);
  await page.waitForTimeout(3300);
  const still = await read(page);
  const polls = pollsOf(still.sent).length - pollsOf(start.sent).length;
  expect(polls).toBeGreaterThanOrEqual(2);
  expect(polls).toBeLessThanOrEqual(4);
  expect(still.pictures - start.pictures).toBeLessThanOrEqual(4);
  expect(await image.getAttribute("src")).toBe(first);
  // The page changes: a new picture replaces it, and the old address is let go.
  await set(page, { version: 2 });
  await expect.poll(() => image.getAttribute("src"), { timeout: 8000 }).not.toBe(first);
  expect(await page.evaluate((url) => fetch(url).then(() => "alive", () => "gone"), first)).toBe("gone");
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(440);
});

test("Take control is a hold: clicks and typing reach the window only during it, and release stops them at once", async ({ page }) => {
  const image = await opened(page);
  // The line under the buttons: both of its wordings (hold it, you are holding it) say "control", and no other status does.
  const hint = page.getByRole("status").filter({ hasText: /control/ });
  const take = page.getByRole("button", { name: "Take control" });
  await expect(hint).toHaveText("Hold Take control while clicking or sending typing. Release to stop.");
  // Without the hold nothing is sent, and the typing button is off.
  const idle = await pointIn(image, 0.25, 0.75);
  await page.mouse.click(idle.x, idle.y);
  await page.getByLabel("Typing for the preview").fill("hello");
  await expect(page.getByRole("button", { name: "Send typing" })).toBeDisabled();
  expect(inputsOf((await read(page)).native)).toEqual([]);
  expect((await read(page)).sent.filter(([, f]) => ["click", "text"].includes(String((f.action as Fields).kind)))).toEqual([]);
  // The hold is a held key (a second finger on a phone): the click lands where it was pressed, as a fraction of the picture.
  await take.focus();
  await page.keyboard.down("Space");
  await expect(hint).toHaveText("You are holding control. Click the picture or send typing.");
  await expect(take).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await read(page)).native).toContainEqual(["control", true]);
  const at = await pointIn(image, 0.25, 0.75);
  await page.mouse.click(at.x, at.y);
  await expect.poll(async () => inputsOf((await read(page)).native).length).toBe(1);
  const click = inputsOf((await read(page)).native)[0]!;
  expect(click.kind).toBe("click");
  expect(Math.abs((click.x as number) - 0.25)).toBeLessThan(0.02);
  expect(Math.abs((click.y as number) - 0.75)).toBeLessThan(0.02);
  await page.getByRole("button", { name: "Send typing" }).click();
  await expect.poll(async () => inputsOf((await read(page)).native).length).toBe(2);
  expect(inputsOf((await read(page)).native)[1]).toEqual({ kind: "text", text: "hello" });
  await expect(page.getByLabel("Typing for the preview")).toHaveValue("");
  await page.keyboard.up("Space");
  await expect(hint).toHaveText("Hold Take control while clicking or sending typing. Release to stop.");
  await expect(take).toHaveAttribute("aria-pressed", "false");
  await expect.poll(async () => (await read(page)).native).toContainEqual(["control", false]);
  // After the release the same press does nothing, and neither does typing, however it is sent.
  const sent = (await read(page)).sent.length;
  await page.mouse.click(at.x, at.y);
  await page.getByLabel("Typing for the preview").fill("late");
  await expect(page.getByRole("button", { name: "Send typing" })).toBeDisabled();
  expect(await page.evaluate(() => (window as unknown as { __probe: Probe }).__probe.preview!.text("late"))).toBe(false);
  expect(inputsOf((await read(page)).native)).toHaveLength(2);
  expect((await read(page)).sent.filter(([, f]) => ["click", "text"].includes(String((f.action as Fields).kind)))).toHaveLength(2);
  expect((await read(page)).sent.length).toBeGreaterThanOrEqual(sent);
  // A press of the mouse on the button holds too, and lets go with the button.
  const box = (await take.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(take).toHaveAttribute("aria-pressed", "true");
  await page.mouse.up();
  await expect(take).toHaveAttribute("aria-pressed", "false");
});

test("when Work's 15 minutes without an act have passed it says so in plain words and closes the window", async ({ page }) => {
  const image = await opened(page);
  await set(page, { idle: true });
  await expect(page.getByRole("alert")).toHaveText("The preview closed after 15 minutes without use. Open it again to keep looking.", { timeout: 6000 });
  await expect(image).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Take control" })).toBeDisabled();
  await expect.poll(async () => (await read(page)).native).toContainEqual(["close"]);
});

test("Close tells the machine, lets the picture go and offers the port again", async ({ page }) => {
  const image = await opened(page);
  const url = (await image.getAttribute("src"))!;
  await page.getByRole("button", { name: "Close preview" }).click();
  await expect(page.getByLabel("Preview port on the machine")).toBeVisible();
  await expect(page.getByRole("img")).toHaveCount(0);
  expect((await read(page)).sent.filter(([name]) => name === "view_close")).toHaveLength(1);
  await expect.poll(async () => (await read(page)).native).toContainEqual(["close"]);
  expect(await page.evaluate((u) => fetch(u).then(() => "alive", () => "gone"), url)).toBe("gone");
  // Nothing more is asked for once it is closed.
  const polls = pollsOf((await read(page)).sent).length;
  await page.waitForTimeout(1500);
  expect(pollsOf((await read(page)).sent)).toHaveLength(polls);
});

for (const theme of ["dark", "light"] as const) {
  test(`reads well and keeps its words above 12px (${theme})`, async ({ page }) => {
    const image = await opened(page, theme);
    const take = page.getByRole("button", { name: "Take control" });
    await take.focus();
    await page.keyboard.down("Space");
    await expect(take).toHaveAttribute("aria-pressed", "true");
    await page.getByLabel("Typing for the preview").fill("Open the menu");
    const small = await page.evaluate(() => [...document.querySelectorAll('[data-testid="machine-preview"] *')].filter((el) => el.childNodes.length && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim()))
      .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 12).map((el) => el.textContent));
    expect(small).toEqual([]);
    // The picture fits the card, and the card keeps its controls inside the page.
    const [card, picture] = [(await page.getByTestId("machine-preview").boundingBox())!, (await image.boundingBox())!];
    expect(picture.x).toBeGreaterThanOrEqual(card.x);
    expect(picture.x + picture.width).toBeLessThanOrEqual(card.x + card.width + 1);
    if (DIR) {
      mkdirSync(DIR, { recursive: true });
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(DIR, `preview-held-${theme}.png`), fullPage: true });
    }
    await page.keyboard.up("Space");
  });
}

test("the port form looks right before a preview is open", async ({ page }) => {
  await page.goto("/e2e/machine-preview.html");
  await page.getByLabel("Preview port on the machine").fill("5173");
  if (DIR) {
    mkdirSync(DIR, { recursive: true });
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(DIR, "preview-form-dark.png"), fullPage: true });
  }
  await expect(page.getByRole("button", { name: "View preview" })).toBeEnabled();
});
