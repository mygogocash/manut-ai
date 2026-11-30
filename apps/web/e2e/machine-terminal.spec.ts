import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import type { Probe } from "./machine-terminal";

const probe = (page: Page) => page.evaluate(() => {
  const p = (window as unknown as { __terminal: Probe }).__terminal;
  return { sent: p.sent, signed: p.signed, clipboard: p.clipboard, popups: p.popups, closed: p.terminal?.closed,
    bytes: p.terminal?.buffer.bytes().length, storage: localStorage.length + sessionStorage.length };
});
const print = (page: Page, text: string) => page.evaluate((text) => (window as unknown as { __terminal: Probe }).__terminal.print(text), text);
const input = async (page: Page) => (await probe(page)).sent.filter((r) => r.t === "term_input").map((r) => String(r.data)).join("");
const paste = (page: Page, text: string) => page.evaluate((text) => {
  const data = new DataTransfer(); data.setData("text/plain", text);
  document.querySelector(".xterm-helper-textarea")!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
}, text);
async function targets(page: Page) {
  for (const button of await page.getByRole("button").all()) {
    const box = await button.boundingBox(); expect(box?.height).toBeGreaterThanOrEqual(44); expect(box?.width).toBeGreaterThanOrEqual(44);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
async function open(page: Page) {
  await page.goto("/e2e/machine-terminal.html"); await targets(page);
  await page.getByRole("button", { name: "Open a terminal", exact: true }).click();
  await expect(page.locator(".xterm-rows")).toContainText("earlier output");
  await targets(page);
}

test("terminal states on a phone: permission absent, passkey unanswered, confirmation, failure, open and closed", async ({ page }) => {
  for (const state of ["denied", "watch"]) {
    await page.goto(`/e2e/machine-terminal.html?state=${state}`);
    await expect.poll(async () => (await probe(page)).sent.length).toBeGreaterThan(0);
    await expect(page.getByRole("button", { name: "Open a terminal" })).toHaveCount(0);
    expect((await probe(page)).signed).toBe(0);
  }
  await page.goto("/e2e/machine-terminal.html?state=failed");
  await page.getByRole("button", { name: "Open a terminal" }).click();
  await expect(page.getByText("The terminal could not open. Try again.")).toBeVisible(); await targets(page);
  await page.goto("/e2e/machine-terminal.html?state=confirm");
  await page.getByRole("button", { name: "Open a terminal" }).click();
  await expect(page.getByRole("button", { name: "Confirm", exact: true })).toBeVisible(); await targets(page);
  await expect(page.locator(".xterm")).toHaveCount(0);
  expect((await probe(page)).sent.filter((r) => r.t === "term_open" && r.passkey)).toEqual([]);
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.locator(".xterm-rows")).toContainText("earlier output"); await targets(page);
  await page.evaluate(() => (window as unknown as { __terminal: Probe }).__terminal.end());
  await expect(page.getByText("Terminal closed. Open again with your passkey.")).toBeVisible();
  await expect(page.locator(".xterm")).toHaveCount(0); await targets(page);
  expect((await probe(page)).bytes).toBe(0);
});

test("fits the phone, sends typing and bounded pastes, and discards scrollback at Close and at page leave", async ({ page }) => {
  await open(page);
  const screen = page.locator(".xterm-screen");
  expect((await screen.boundingBox())!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.getByLabel("Start in", { exact: true }).waitFor({ state: "detached" });
  await page.getByLabel("Type in terminal", { exact: true }).focus();
  await page.keyboard.type("ls"); await page.keyboard.press("Enter");
  await expect.poll(() => input(page)).toBe("ls\r");
  const text = "a".repeat(4095) + "\u{1F600}" + "b".repeat(60_000);
  await paste(page, text); await expect.poll(() => input(page)).toBe("ls\r" + text);
  expect((await probe(page)).sent.filter((r) => r.t === "term_input").every((r) => String(r.data).length <= 4096 && !String(r.data).endsWith("\ud83d"))).toBe(true);
  await paste(page, "z".repeat(65537));
  // A FIFO marker proves the oversized paste was processed before asserting that no part of it escaped.
  await paste(page, "end"); await expect.poll(() => input(page)).toBe("ls\r" + text + "end");
  expect((await probe(page)).sent.some((r) => r.t === "term_resize" && Number(r.cols) >= 2 && Number(r.rows) >= 1)).toBe(true);
  await page.getByRole("button", { name: "Close terminal" }).click();
  await expect(page.locator(".xterm")).toHaveCount(0);
  expect(await probe(page)).toMatchObject({ closed: true, bytes: 0, signed: 1, storage: 0 });
  await page.getByRole("button", { name: "Open a terminal" }).click();
  await expect(page.locator(".xterm-rows")).toContainText("earlier output");
  expect((await probe(page)).signed).toBe(2);
  await page.evaluate(() => (window as unknown as { __terminal: Probe }).__terminal.leave());
  expect(await probe(page)).toMatchObject({ closed: true, bytes: 0, storage: 0 });
});

test("refuses a program's clipboard sequences and link clicks, then closes when permission is withdrawn", async ({ page }) => {
  await open(page);
  page.on("popup", () => { throw new Error("a terminal opened a window"); });
  await print(page, "\x1b]52;c;SGVsbG8=\x07\x1b]52;c;?\x1b\\after clipboard\r\n\x1b]8;;https://example.test/private\x07printed link\x1b]8;;\x07\r\n");
  await expect(page.locator(".xterm-rows")).toContainText("after clipboard");
  const link = page.locator(".xterm-rows").getByText("printed link"); await expect(link).toBeVisible();
  const box = (await link.boundingBox())!;
  await page.mouse.move(box.x + 8, box.y + box.height / 2);
  // xterm's link layer listens on, and marks, the screen element inside .xterm (xterm.css pairs the pointer cursor with
  // `.xterm .xterm-cursor-pointer`), so the printed link is seen as a link here and still never followed below.
  await expect(page.locator(".xterm-screen")).toHaveClass(/xterm-cursor-pointer/);
  await page.mouse.click(box.x + 8, box.y + box.height / 2);
  expect(await probe(page)).toMatchObject({ clipboard: [], popups: [], storage: 0 });
  await page.evaluate(() => (window as unknown as { __terminal: Probe }).__terminal.narrow());
  await expect(page.getByRole("region", { name: "Terminal on Practice Mini" })).toHaveCount(0);
  expect(await probe(page)).toMatchObject({ closed: true, bytes: 0 });
});
