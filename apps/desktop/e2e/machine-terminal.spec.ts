// The Terminal card of a machine's row in Settings, Machines (item 108f, src/machines/Terminal.tsx), drawn in a real browser
// over a stand-in connection (e2e/machine-terminal.html): the folder choice, the screen replaying what the machine already
// printed, typing going out as the requests the machine would get, a program's clipboard and link sequences doing nothing,
// the screen ending when the machine closes the terminal, and Close. MACHINE_TERMINAL_SHOTS=<dir> keeps each look as a PNG.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Probe } from "./machine-terminal";

const DIR = process.env.MACHINE_TERMINAL_SHOTS || "";
const probe = (page: Page) => page.evaluate(() => {
  const p = (window as unknown as { __probe: Probe }).__probe;
  return { sent: p.sent, opened: p.opened, clipboard: p.clipboard, popups: p.popups };
});
const print = (page: Page, text: string) => page.evaluate((t) => (window as unknown as { __probe: Probe }).__probe.terminal!.receive(new TextEncoder().encode(t)), text);
const inputs = async (page: Page) => (await probe(page)).sent.filter(([name]) => name === "term_input").map(([, fields]) => String(fields.data)).join("");
async function opened(page: Page, theme: "dark" | "light" = "dark") {
  await page.goto(`/e2e/machine-terminal.html?theme=${theme}`);
  await page.getByTestId("machine-terminal-open").click();
  await expect(page.getByTestId("machine-terminal-screen")).toBeVisible();
  await expect(page.locator(".xterm-rows")).toContainText("earlier output");
}

test("offers home and the machine's own projects, and opens in the one chosen", async ({ page }) => {
  await page.goto("/e2e/machine-terminal.html");
  const card = page.getByRole("region", { name: "Terminal on Mac mini" });
  await expect(card).toContainText("What you type here runs on Mac mini");
  await expect(card).toContainText("15 minutes");
  await expect(card.getByRole("combobox").locator("option")).toHaveText(["Home folder", "Shop", "Till"]);
  await card.getByRole("combobox").selectOption("till");
  await page.getByTestId("machine-terminal-open").click();
  await expect(page.getByTestId("machine-terminal-screen")).toBeVisible();
  expect((await probe(page)).opened).toEqual(["till"]);
});

for (const theme of ["dark", "light"] as const) {
  test(`replays what the machine printed, follows new output and sends typing and the size (${theme})`, async ({ page }) => {
    await opened(page, theme);
    await print(page, "hello from the machine\r\n$ ");
    await expect(page.locator(".xterm-rows")).toContainText("hello from the machine");
    await page.locator(".xterm-screen").click();
    await page.keyboard.type("ls");
    await page.keyboard.press("Enter");
    await expect.poll(() => inputs(page)).toBe("ls\r");
    const sent = (await probe(page)).sent;
    const size = sent.find(([name]) => name === "term_resize")?.[1] as { cols: number; rows: number } | undefined;
    expect(size && Number.isInteger(size.cols) && size.cols >= 2 && Number.isInteger(size.rows) && size.rows >= 1).toBe(true);
    // Every request names the terminal's own words and nothing else: no command, folder or shell.
    for (const [name, fields] of sent) expect(Object.keys(fields).sort(), name).toEqual(name === "term_input" ? ["data"] : ["cols", "rows"]);
    if (DIR) {
      mkdirSync(DIR, { recursive: true });
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(DIR, `terminal-${theme}.png`), fullPage: true });
    }
  });
}

test("a program's clipboard and link sequences do nothing, and the text around them is shown", async ({ page }) => {
  await opened(page);
  // A write of "Hello", a read, and a link: none may reach the clipboard, a popup or a dialog, and nothing is typed back.
  page.on("dialog", (dialog) => { void dialog.dismiss(); throw new Error(`a dialog opened: ${dialog.message()}`); });
  page.on("popup", () => { throw new Error("a window opened"); });
  const before = (await probe(page)).sent.length;
  await print(page, "\u001b]52;c;SGVsbG8=\u0007\u001b]52;c;?\u0007after the clipboard\r\n");
  await print(page, "\u001b]8;;https://example.test/private\u0007click this link\u001b]8;;\u0007\r\n");
  await expect(page.locator(".xterm-rows")).toContainText("after the clipboard");
  await expect(page.locator(".xterm-rows")).toContainText("click this link");
  // Move over the link and press on it as a person would. xterm draws over its rows, so this goes by position.
  const box = await page.locator(".xterm-rows").getByText("click this link").boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + 8, box!.y + box!.height / 2);
  await page.waitForTimeout(150);
  await page.mouse.click(box!.x + 8, box!.y + box!.height / 2);
  await page.waitForTimeout(300);
  const after = await probe(page);
  expect(after.clipboard).toEqual([]);
  expect(after.popups).toEqual([]);
  expect(after.sent.length).toBe(before);
});

test("a large paste goes out in order in slices, and one past the limit is dropped whole", async ({ page }) => {
  await opened(page);
  await page.locator(".xterm-screen").click();
  const paste = (text: string) => page.evaluate((t) => {
    const area = document.querySelector<HTMLTextAreaElement>(".xterm-helper-textarea")!;
    const data = new DataTransfer();
    data.setData("text/plain", t);
    area.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
  const text = "a".repeat(30_000) + "b".repeat(30_000) + "end";
  await paste(text);
  await expect.poll(() => inputs(page)).toBe(text);
  const slices = (await probe(page)).sent.filter(([name]) => name === "term_input").map(([, fields]) => String(fields.data));
  // Each request is a slice the machine accepts (at most 16 KiB; these are at most 4,096 characters), and they are many.
  expect(slices.length).toBeGreaterThan(14);
  expect(slices.every((slice) => slice.length > 0 && slice.length <= 4096)).toBe(true);
  // More than 64 KiB waiting is refused as a whole, not cut: nothing of it is sent.
  await paste("z".repeat(70_000));
  await page.waitForTimeout(500);
  expect(await inputs(page)).toBe(text);
});

test("ends when the machine closes it: the screen is cleared, typing goes nowhere, and Open is offered again", async ({ page }) => {
  await opened(page);
  await print(page, "private output\r\n");
  await expect(page.locator(".xterm-rows")).toContainText("private output");
  await page.evaluate(() => (window as unknown as { __probe: Probe }).__probe.terminal!.ended());
  await expect(page.getByRole("status")).toHaveText("Terminal closed. Open again with your passkey.");
  await expect(page.locator(".xterm-rows")).not.toContainText("private output");
  const before = (await probe(page)).sent.length;
  await page.locator(".xterm-screen").click({ force: true });
  await page.keyboard.type("x");
  await page.waitForTimeout(200);
  expect((await probe(page)).sent.length).toBe(before);
});

test("Close tells the machine, ends the screen and offers Open again", async ({ page }) => {
  await opened(page);
  await page.getByTestId("machine-terminal-close").click();
  await expect(page.getByTestId("machine-terminal-open")).toBeVisible();
  await expect(page.getByTestId("machine-terminal-screen")).toHaveCount(0);
  expect((await probe(page)).sent.filter(([name]) => name === "term_close")).toHaveLength(1);
  // No text under 12px on what this card adds.
  const small = await page.evaluate(() => [...document.querySelectorAll(".rm-card *")].filter((el) => parseFloat(getComputedStyle(el).fontSize) < 12).map((el) => el.textContent));
  expect(small).toEqual([]);
});
