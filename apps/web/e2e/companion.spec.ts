import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { findProblems, percent, setTextScale, TEXT_SCALES } from "./layout";

// The Manut tab on `/app/` with the mobile shell's switch on (item 342): the workspace's lifelong conversation with Manut,
// read across a rollover with no seam, the requests that wait drawn inline at the time they were asked as settle-once
// cards that only their own buttons answer, a request settled elsewhere saying how, and a helper's Pass on. Against the
// web's own practice API (src/api/practiceCompanion.ts, practiceOwner.ts), on every phone project. Nothing on the page may
// be cut, overlap or scroll sideways, at the normal text size or the larger ones. `MANUT_SHELL_SHOTS=<folder>` saves a
// picture of the tab for a person to look at.

const EMAIL = "noi@khaosoi.example";
const CODE = "123456";
const shots = process.env.MANUT_SHELL_SHOTS;

async function openManut(page: Page): Promise<void> {
  await page.goto("/app/?shell=1");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByRole("button", { name: "Send code", exact: true }).tap();
  await page.getByLabel("6-digit code").fill(CODE);
  await page.getByTestId("shell-tab-home").waitFor();
  // Home reads what waits first (its Needs you card, item 337); the Manut tab then shows the same requests inline.
  await page.getByTestId("phone-home-needs").waitFor();
  await page.getByTestId("shell-tab-manut").tap();
  await page.getByTestId("companion-thread").waitFor();
  await page.locator("[data-message='cht-practice-2/m4']").waitFor();
}

const card = (page: Page, id: string) => page.getByTestId("companion-ask").filter({ has: page.locator(`[data-ask='${id}']`) });
// An answer makes the page read what waits again, and once that read lands the shop's settled record replaces the card. So a
// receipt is the card's own words or, if the refresh got there first, that record saying the same outcome in its own words
// (`settledWords`): never only the card, which may be gone, and never a record of a different outcome.
const receipt = (page: Page, id: string, words: string | RegExp, settledWords: RegExp) =>
  card(page, id).getByText(words).or(page.locator(`[data-testid='companion-settled'][data-ask='${id}']`).filter({ hasText: settledWords }));

test("reads as one conversation across a rollover, with the waiting requests where they were asked", async ({ page }) => {
  await openManut(page);
  const keys = await page.getByTestId("companion-thread").locator("[data-message], [data-ask]").evaluateAll((els) =>
    els.map((el) => el.getAttribute("data-message") ?? `ask:${el.getAttribute("data-ask")}`));
  const messages = keys.filter((key) => key.startsWith("cht-"));
  // Segment 1's last message, then segment 2's first, and nothing drawn between the two segments to mark the rollover.
  // Both ends of the boundary must be there: a missing one would give -1, and -1 + 1 is 0, the first message.
  expect(messages).toContain("cht-practice-1/m8");
  expect(messages).toContain("cht-practice-2/m1");
  expect(messages.indexOf("cht-practice-1/m8") + 1).toBe(messages.indexOf("cht-practice-2/m1"));
  await expect(page.getByTestId("companion-thread").locator("hr, [role=separator]")).toHaveCount(0);
  // Northlight Studio's late-parcel reply was asked 25 minutes ago: after the message of 49 minutes ago, before the one of 15.
  const at = (key: string) => keys.indexOf(key);
  expect(at("cht-practice-2/m2")).toBeLessThan(at("ask:practice-bm-late"));
  expect(at("ask:practice-bm-late")).toBeLessThan(at("cht-practice-2/m3"));
  // The answered-lately request is there with how it was settled, and no buttons.
  const settled = page.getByTestId("companion-settled").filter({ has: page.getByText("Approved by a helper") }).first();
  await expect(settled).toBeVisible();
  await expect(settled.getByRole("button")).toHaveCount(0);
});

test("answers a request only by its own buttons: scrolling and swiping answer nothing", async ({ page }) => {
  await openManut(page);
  const decisions: string[] = [];
  // Practice answers in the page, so a decision is seen as the card's own outcome; nothing is fetched either way.
  page.on("request", (request) => {
    if (/\/decision$/.test(new URL(request.url()).pathname)) decisions.push(request.url());
  });
  const scroller = page.getByTestId("companion-scroll");
  await scroller.evaluate((el) => el.scrollTo({ top: 0 }));
  await scroller.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  const box = (await scroller.boundingBox())!;
  // A swipe across the thread, as a person swiping back or dismissing would.
  await page.touchscreen.tap(box.x + box.width / 2, box.y + 40);
  await page.mouse.move(box.x + box.width - 10, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 10, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  const late = card(page, "practice-bm-late");
  await expect(late.getByRole("button", { name: "Approve" })).toBeVisible();
  await expect(late.getByRole("status")).toHaveCount(0);
  expect(decisions).toEqual([]);

  await late.getByRole("button", { name: "Approve" }).tap();
  await expect(receipt(page, "practice-bm-late", "Approved. Practice sends nothing.", /Approved by/)).toBeVisible();
  await expect(page.locator("[data-ask='practice-bm-late']").getByRole("button", { name: "Approve" })).toHaveCount(0);
});

test("a request someone else answered first says so, and sends nothing twice", async ({ page }) => {
  await openManut(page);
  const taken = card(page, "practice-ksn-taken");
  await taken.getByRole("button", { name: "Approve" }).tap();
  await expect(receipt(page, "practice-ksn-taken", /Lek already approved this from the LINE link/, /Approved by Lek from the LINE link/)).toBeVisible();
  await expect(page.locator("[data-ask='practice-ksn-taken']").getByRole("button", { name: "Approve" })).toHaveCount(0);
});

test("a helper passes a request they may not decide on to the owner, with a note", async ({ page }) => {
  await openManut(page);
  const books = card(page, "practice-ksn-books");
  await books.getByLabel("A note for Lek").fill("Please check the October books.");
  await books.getByRole("button", { name: "Pass on to Lek" }).tap();
  // The card says so: first in the form's own words, then, once what waits is read again, in the shop's record's.
  await expect(books.getByTestId("companion-passed").or(books.getByText("Noi passed this on: “Please check the October books.”"))).toBeVisible();
  await expect(books.getByText("Noi passed this on: “Please check the October books.”")).toBeVisible();
  // Passing on decides nothing: the card still waits for Lek, and offers this helper no Approve.
  await expect(books.getByRole("button", { name: "Approve" })).toHaveCount(0);
});

test("sends to Manut and goes on across a rollover with nothing to mark it", async ({ page }) => {
  await openManut(page);
  const box = page.getByRole("textbox", { name: "Message Manut" });
  for (const words of ["ส่งฟรีเมื่อซื้อครบ 500", "ทำโพสต์ให้หน่อย", "ขอบคุณ"]) {
    await box.fill(words);
    await page.getByRole("button", { name: "Send" }).tap();
    await expect(page.getByTestId("companion-outgoing")).toHaveCount(0);
  }
  // The third message went to a new segment (practice's hold eight messages); it reads on from the second's last.
  await page.locator("[data-message='cht-practice-3/m2']").waitFor();
  const messages = await page.getByTestId("companion-thread").locator("[data-message]").evaluateAll((els) => els.map((el) => el.getAttribute("data-message")));
  expect(messages).toContain("cht-practice-2/m8");
  expect(messages).toContain("cht-practice-3/m1");
  expect(messages.indexOf("cht-practice-2/m8") + 1).toBe(messages.indexOf("cht-practice-3/m1"));
  await expect(page.locator("[data-message='cht-practice-3/m1']")).toContainText("ขอบคุณ");
});

for (const scheme of ["light", "dark"] as const) {
  test(`lays out whole at every text size, ${scheme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openManut(page);
    const screen = page.viewportSize()?.width ?? 0;
    const name = (scale: number) => `${shots}/${`${info.project.name}-${scheme}-manut-thread-${percent(scale)}`.replace(/[^\w%-]+/g, "_")}.png`;
    if (shots) await page.screenshot({ path: name(1) });
    // As shell.spec.ts measures: the shell laid out at its full height, so every card is measured where it lands.
    await page.addStyleTag({
      content: ".pf.pf-shell, .pf-shell .pf-main, .pf-shell .ps-body, .pf-shell .pf-scroll { height: auto !important; max-height: none !important; overflow: visible !important; }",
    });
    for (const scale of TEXT_SCALES) {
      await page.evaluate((f) => document.documentElement.style.setProperty("--ui-scale", String(f)), scale);
      await setTextScale(page, scale);
      expect.soft(await findProblems(page, screen), `at ${percent(scale)} text on a ${screen}px screen`).toEqual([]);
      if (shots && scale === 1.5) await page.screenshot({ path: name(scale), fullPage: true });
    }
  });
}

// Item 343: the + sheet open above the box, a text file attached and sent, and Seen under the message the server let through.
test("attaches pasted text from the + sheet, sends it, and shows Seen only under the message sent", async ({ page }, info) => {
  await openManut(page);
  await expect(page.getByTestId("companion-seen")).toHaveCount(0);
  await page.getByRole("button", { name: "Attach a text file" }).tap();
  const sheet = page.getByTestId("chat-attach-sheet");
  await expect(sheet).toContainText("pictures and other files can't be sent yet");
  await page.getByTestId("chat-attach-text").fill("ข้าว,48\nไข่,5");
  await page.getByTestId("chat-attach-name").fill("ราคา.csv");
  const screen = page.viewportSize()?.width ?? 0;
  const shot = async (what: string) => {
    if (shots) await page.screenshot({ path: `${shots}/${`${info.project.name}-manut-${what}`.replace(/[^\w%-]+/g, "_")}.png` });
  };
  // The composer keeps the foot's width beside the open sheet: the sheet is a row above it, never a column beside it.
  const box = await page.getByTestId("chat-composer").boundingBox();
  expect(box!.width).toBeGreaterThan(screen * 0.75);
  await shot("attach-sheet");
  await page.getByTestId("chat-attach-add").tap();
  await expect(page.getByTestId("chat-attached")).toContainText("ราคา.csv");
  await shot("attached");
  await page.getByRole("textbox", { name: "Message Manut" }).fill("ราคาเปลี่ยนไหม");
  await page.getByRole("button", { name: "Send" }).tap();
  await expect(page.getByTestId("companion-seen")).toHaveCount(1);
  await expect(page.getByTestId("companion-file")).toContainText("ราคา.csv");
  await expect(page.getByTestId("chat-attached")).toHaveCount(0);
  await shot("seen");
  // Open the sheet again and measure the whole page laid out at its full height, as the layout test above measures it.
  await page.getByRole("button", { name: "Attach a text file" }).tap();
  await page.addStyleTag({
    content: ".pf.pf-shell, .pf-shell .pf-main, .pf-shell .ps-body, .pf-shell .pf-scroll { height: auto !important; max-height: none !important; overflow: visible !important; }",
  });
  for (const scale of TEXT_SCALES) {
    await page.evaluate((f) => document.documentElement.style.setProperty("--ui-scale", String(f)), scale);
    await setTextScale(page, scale);
    expect.soft(await findProblems(page, screen), `with Seen and the sheet open, at ${percent(scale)} text`).toEqual([]);
  }
});
