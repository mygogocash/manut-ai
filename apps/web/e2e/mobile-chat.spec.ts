import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { findProblems, percent, setTextScale, TEXT_SCALES } from "./layout";

// The mobile chat screen (item 338) in each phone project's engine and size, light and dark, over the stand-in Mac of
// e2e/mobile-chat.tsx: the companion with bubbled answers and the task chat with full-width ones, each measured at the
// normal text size and the larger ones, and the Thai thread at the large size, with nothing cut, overlapping or scrolling
// sideways. It also checks the floating top's one blur, the composer's 48-point send button, the honest receipts, and that
// the page writes nothing to the browser's storage. `MANUT_CHAT_SHOTS=<folder>` saves a picture of each, for a person.

const shots = process.env.MANUT_CHAT_SHOTS;

async function scaleText(page: Page, factor: number): Promise<void> {
  await page.evaluate((f) => document.documentElement.style.setProperty("--ui-scale", String(f)), factor);
  await setTextScale(page, factor);
  // Larger text makes a wrapped title taller, and the shell measures the floating top with a ResizeObserver, which
  // reports in the next frame (MobileShell.tsx `useTopHeight`, `--ps-top-h`). The page is measured once the height it was
  // handed is the top's own, as a person sees it, never in the frame between (CI found that frame on 5 Dec 2026, item 342b).
  await expect
    .poll(() =>
      page.evaluate(() => {
        const top = document.querySelector(".ps-top");
        const holder = document.querySelector<HTMLElement>("[style*='--ps-top-h']");
        if (!top || !holder) return true;
        return holder.style.getPropertyValue("--ps-top-h") === `${Math.ceil(top.getBoundingClientRect().height)}px`;
      }),
    )
    .toBe(true);
}

/// As e2e/shell.spec.ts does: the shell is as tall as the screen and its thread scrolls inside it, so for the measuring only
/// it is laid out at its full height, every message where it lands. The floating top stays where it floats, over the
/// thread's own top padding, which is what it covers on the phone too.
async function unroll(page: Page): Promise<void> {
  await page.addStyleTag({
    content: ".pf.pf-shell, .pf-shell .pf-main, .pf-shell .ps-body, .pf-shell .pf-scroll { height: auto !important; max-height: none !important; overflow: visible !important; }",
  });
}

async function open(page: Page, query: string): Promise<void> {
  await page.goto(`/e2e/mobile-chat.html?${query}`);
  await page.getByTestId("phone-thread").waitFor();
}

/// Unfolds every long message, so the measuring reads all of its words where they are drawn: a folded message's later
/// lines are hidden on purpose (Show all), and the helper would take them for text cut off.
async function unfold(page: Page): Promise<void> {
  for (const more of await page.getByRole("button", { name: "Show all" }).all()) await more.tap();
  // The kit's press feedback settles after the tap; the buttons are measured where they rest.
  for (const less of await page.getByRole("button", { name: "Show less" }).all()) {
    await expect.poll(() => less.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  }
}

/// The thread opens at its newest end; its oldest message is measured from the top.
const toTop = (page: Page) => page.locator(".pf-scroll").evaluate((el) => el.scrollTo(0, 0));

const storage = (page: Page) => page.evaluate(() => localStorage.length + sessionStorage.length);

for (const scheme of ["light", "dark"] as const) {
  test.describe(`the chat screen, ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    for (const chat of ["companion", "task"] as const) {
      test(`the ${chat} chat fits the screen at every text size`, async ({ page }, info) => {
        await open(page, `chat=${chat}`);
        const screen = page.viewportSize()?.width ?? 0;
        // no bar: the title floats over one blur, and the thread starts below it
        await expect(page.getByTestId("shell-blur")).toHaveCount(1);
        await toTop(page);
        const top = await page.locator(".ps-top").boundingBox();
        const first = await page.locator("[data-message]").first().boundingBox();
        expect(first!.y).toBeGreaterThanOrEqual(top!.y + top!.height - 1);
        await expect(page.getByTestId("chat-face")).toHaveCount(chat === "companion" ? 1 : 0);
        await expect(page.locator(`article.pf-reply[data-style=${chat === "companion" ? "bubble" : "flat"}]`)).toHaveCount(2);
        // the long answer is folded at twelve lines, with a way to read it all
        await expect(page.getByRole("button", { name: "Show all" })).toHaveCount(1);
        const name = (scale: number) => `${shots}/${`${info.project.name}-${scheme}-${chat}-${percent(scale)}`.replace(/[^\w%-]+/g, "_")}.png`;
        if (shots) await page.screenshot({ path: name(1) });
        await unfold(page);
        await unroll(page);
        for (const scale of TEXT_SCALES) {
          await scaleText(page, scale);
          expect.soft(await findProblems(page, screen), `at ${percent(scale)} text on a ${screen}px screen`).toEqual([]);
        }
        expect(await storage(page)).toBe(0);
      });
    }

    test("the Thai thread at the large text size keeps every message whole", async ({ page }, info) => {
      await open(page, "chat=companion&lang=th");
      const screen = page.viewportSize()?.width ?? 0;
      await scaleText(page, 1);
      await scaleText(page, 1.5);
      if (shots) await page.screenshot({ path: `${shots}/${`${info.project.name}-${scheme}-thai-150%`.replace(/[^\w%-]+/g, "_")}.png` });
      // Each message that is not folded is drawn whole: its box is as tall as its text, so no line, and no mark above or
      // below one, is cut, and none reaches past the screen.
      const cut = await page.locator("p.pf-text:not(.pf-fold)").evaluateAll((all) =>
        all.filter((el) => el.scrollHeight - el.clientHeight > 1 || el.scrollWidth - el.clientWidth > 1 || el.getBoundingClientRect().right > innerWidth + 1).length,
      );
      expect(cut).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(screen + 1);
      await unfold(page);
      await unroll(page);
      expect.soft(await findProblems(page, screen), `Thai at 150% on a ${screen}px screen`).toEqual([]);
    });
  });
}

test("the composer is the 48-point pill, and a message sent shows Sending then Queued, never Seen", async ({ page }) => {
  await open(page, "chat=task");
  const send = page.getByRole("button", { name: "Send message" });
  const box = await send.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(48);
  expect(box!.width).toBeGreaterThanOrEqual(48);
  expect((await page.getByTestId("chat-composer").boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await page.getByRole("textbox", { name: "Message this coding chat" }).fill("Add the green curry to the menu");
  await send.tap();
  await expect(page.getByTestId("chat-receipt")).toHaveText("Queued");
  await expect(page.locator("body")).not.toContainText(/\bSeen\b/);
  expect(await storage(page)).toBe(0);
});

test("a message the Mac did not take says Didn't send, with Try again", async ({ page }) => {
  await open(page, "chat=task&send=fail");
  await page.getByRole("textbox", { name: "Message this coding chat" }).fill("Add the green curry to the menu");
  await page.getByRole("button", { name: "Send message" }).tap();
  await expect(page.getByTestId("chat-receipt")).toContainText("Didn't send");
  const again = page.getByRole("button", { name: "Try again" });
  expect((await again.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test("with the Mac away, the banner says so under the floating top and the ask has no buttons", async ({ page }) => {
  await open(page, "chat=companion&link=down");
  await expect(page.getByTestId("phone-down")).toBeVisible();
  const top = await page.locator(".ps-top").boundingBox();
  const banner = await page.getByTestId("phone-down").boundingBox();
  expect(banner!.y).toBeGreaterThanOrEqual(top!.y + top!.height - 1);
  await expect(page.getByRole("button", { name: "Allow once" })).toHaveCount(0);
});

test("on a Mac that acknowledges a read, a message with a text file goes Queued then Seen, and the file shows by name (item 343b)", async ({ page }, info) => {
  await open(page, "chat=task&reads=1");
  const plus = page.getByRole("button", { name: "Attach a text file" });
  expect((await plus.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await plus.tap();
  await expect(page.getByTestId("chat-attach-sheet")).toBeVisible();
  await page.getByTestId("chat-attach-text").fill("Green curry 120\nPad thai 90");
  await page.getByTestId("chat-attach-name").fill("prices.txt");
  if (shots) await page.screenshot({ path: info.outputPath("343b-sheet.png") });
  await page.getByTestId("chat-attach-add").tap();
  await expect(page.getByTestId("chat-attached")).toContainText("prices.txt");
  await page.getByRole("textbox", { name: "Message this coding chat" }).fill("Use these prices");
  await page.getByRole("button", { name: "Send message" }).tap();
  await expect(page.getByTestId("chat-thread-receipt")).toHaveText("Queued");
  await expect(page.getByTestId("chat-file")).toHaveText("prices.txt");
  await expect(page.getByTestId("chat-thread-receipt")).toHaveText("Seen");
  await expect(page.locator("body")).not.toContainText("Pad thai 90");
  if (shots) await page.screenshot({ path: info.outputPath("343b-seen.png") });
  expect(await storage(page)).toBe(0);
});

test("on a Mac that does not list send_file, the composer has no +", async ({ page }) => {
  await open(page, "chat=task");
  await expect(page.getByTestId("chat-composer")).toBeVisible();
  await expect(page.getByRole("button", { name: "Attach a text file" })).toHaveCount(0);
});

// qaios2 (7 Dec 2026): in Practice the pill sits in the title's row, so the header is one row of round buttons and the title,
// not two stacked (about 150 px on a phone before), and nothing in the row overlaps or runs off the screen.
for (const chat of ["companion", "task"] as const) test(`Practice shares the ${chat} title's row at this width, and the header is one row tall`, async ({ page }) => {
  await open(page, `chat=${chat}&practice=1`);
  const screen = page.viewportSize()?.width ?? 0;
  const pill = (await page.getByTestId("phone-practice-note").boundingBox())!;
  const title = (await page.getByTestId("phone-title").boundingBox())!;
  const menu = (await page.getByTestId("phone-practice-tag").boundingBox())!;
  const top = (await page.locator(".ps-top").boundingBox())!;
  expect(menu.width).toBeGreaterThan(0);
  // the same row: the pill's middle is inside the title's vertical span, and it is beside the title, not under it
  expect(pill.y + pill.height / 2).toBeGreaterThan(title.y);
  expect(pill.y + pill.height / 2).toBeLessThan(title.y + title.height);
  expect(pill.x).toBeGreaterThanOrEqual(title.x + title.width - 1);
  expect(pill.x + pill.width).toBeLessThanOrEqual(screen);
  expect(top.height).toBeLessThan(80);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  // Exit is still a 44-point press
  expect((await page.getByTestId("phone-leave-practice").boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test("Stop is drawn for a running chat only, not for one that waits for the person", async ({ page }) => {
  await open(page, "chat=task");
  await expect(page.getByTestId("phone-stop")).toBeVisible();
  await open(page, "chat=companion");
  await expect(page.getByTestId("phone-stop")).toHaveCount(0);
});

test("live working line opens the member desk bottom sheet above its scrim and responds to pointer taps (item 387a Part 2)", async ({ page }) => {
  await open(page, "chat=task");
  const liveLine = page.getByTestId("phone-live-desk-line");
  await expect(liveLine).toBeVisible();
  await liveLine.tap();
  const sheet = page.getByTestId("phone-desk-sheet");
  const scrim = page.getByTestId("phone-desk-scrim");
  await expect(sheet).toBeVisible();
  const [sheetZ, scrimZ] = await Promise.all([
    sheet.evaluate((el) => Number(getComputedStyle(el).zIndex)),
    scrim.evaluate((el) => Number(getComputedStyle(el).zIndex)),
  ]);
  expect(sheetZ).toBeGreaterThan(scrimZ);
  // Real pointer tap on Close (fails if scrim intercepts events over the sheet).
  await page.getByTestId("phone-desk-close").tap();
  await expect(sheet).toHaveCount(0);
});
