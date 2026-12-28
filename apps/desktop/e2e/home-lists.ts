// Home's two lists (item 382c), as home-lists.spec.ts walks them in Chromium and home-lists-webkit.spec.ts in WebKit, the engine of the macOS
// window. What is checked here needs a browser that lays the rows out and moves the focus: a press anywhere on a row, where the keyboard is
// after coming back, and where it goes when its row leaves. What a row says, and which rows there are, is src/pages/HomeLists.test.tsx's.
import { expect, type Locator, type Page } from "@playwright/test";
import { openHome, say } from "./home-news";
import { mock, openApp, settled } from "./needs-answer";
import { chatOpen, homeOpen } from "./start";

/** A reply that no list could show whole. */
const LONG = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of what we agreed about the logo files, the invoice and the date.`).join("\n");

/** Hands the page's own store each of `events`, as the runtime would tell of them. */
export async function tell(page: Page, ...events: Record<string, unknown>[]): Promise<void> {
  await page.evaluate(async (all) => {
    const { getStore } = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { dispatch(a: unknown): void } };
    for (const ev of all) getStore().dispatch({ type: "event", now: Date.now(), ev });
  }, events);
}

export const asks = (bot: string, title: string, more: Record<string, unknown> = {}) => ({ event: "approval.request", bot, request_id: `list-${bot}`, title, command: "email.send", kind: "reply", choices: ["once", "deny"], ...more });
export const works = (bot: string, on: string) => [
  { event: "turn.start", bot },
  { event: "status", bot, text: on },
];

/** Presses a row where its words begin, as far from its button as the row goes, and holds it for a moment as a hand does: what is under the
 *  pointer as it is let go decides whether the press counts, and a button that shrinks while it is held could be there no more. */
async function pressTheWords(page: Page, row: Locator): Promise<void> {
  const [words, button] = [(await row.locator(".hsay").boundingBox())!, (await row.getByRole("button").boundingBox())!];
  expect(words.x + 4).toBeLessThan(button.x);
  await page.mouse.move(words.x + 4, words.y + words.height / 2);
  await page.mouse.down();
  await expect(row.locator(".btn")).toHaveCSS("scale", "0.97");
  await page.mouse.up();
}

/** A long reply waits. Home says of it what it is and how it goes out, and a press on the row opens its card, which has all of it to be read
 *  before the yes. Nothing on the way there answers it. */
export async function aYesIsGivenOnTheCard(page: Page): Promise<void> {
  await openApp(page);
  await page.getByTestId("menu-new").click();
  await homeOpen(page);
  await mock("mock.ask", { bot: "friren", kind: "reply", words: LONG });
  const row = page.getByTestId("home-need");
  await expect(row.locator(".hsay")).toHaveText("Send a reply to a client");
  await expect(row.locator(".l2")).toHaveText(/^Friren · Reply to Mali by email · /);
  await expect(row).not.toContainText("Line 1 of");
  await expect(row.getByRole("button")).toHaveText(["Look"]);
  await expect(page.getByRole("button", { name: "Look Send a reply to a client" })).toHaveCount(1);

  await pressTheWords(page, row);
  await chatOpen(page, "friren");
  const card = page.getByTestId("timeline").getByTestId("card-approval");
  await expect(card).toBeFocused();
  await expect(card.locator('[data-choice="once"]')).toHaveText("Read it all");
  expect(await settled()).toEqual([]);

  await page.getByTestId("menu-new").click();
  await homeOpen(page);
  await expect(row.getByRole("button")).toBeFocused();
}

/** A job opens beside Home, and closing it gives the keyboard back to the row. A turn opens the chat it runs in, and so does coming back. */
export async function watchOpensTheWork(page: Page): Promise<void> {
  await openHome(page);
  const row = (who: string) => page.getByTestId("home-worker").filter({ has: page.getByTestId(`home-watch-${who}`) });
  await expect(page.getByTestId("home-worker")).toHaveCount(2);
  await expect(row("nam").locator(".hsay")).toHaveText("Replies about project dates");
  // the job stands once on the page: what runs is no recent work yet
  await expect(page.getByTestId("home-recent")).toBeVisible();
  await expect(page.getByTestId("home-recent")).not.toContainText("Replies about project dates");

  await page.getByTestId("home-watch-nam").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("canvas-title")).toHaveText("Replies about project dates");
  await expect(page.getByTestId("page-home")).toBeVisible();
  // Escape on a job that runs asks about stopping it (canvas/JobCanvas.tsx), so it is closed by its own button
  await page.getByTestId("canvas-close").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("canvas")).toHaveCount(0);
  await expect(page.getByTestId("home-watch-nam")).toBeFocused();

  await tell(page, ...works("ton", "Checking the invoices for November"));
  await expect(row("ton").locator(".hsay")).toHaveText("Checking the invoices for November");
  await pressTheWords(page, row("ton"));
  await chatOpen(page, "ton", "Ton");
  await page.getByTestId("menu-new").click();
  await homeOpen(page);
  await expect(page.getByTestId("home-watch-ton")).toBeFocused();
}

/** The person's place in the lists is kept while they change by themselves: a row that is over hands the keyboard on to the next, and the last
 *  one to the sentence, which says how things stand now. */
export async function theKeyboardGoesOn(page: Page): Promise<void> {
  await openHome(page);
  await tell(page, asks("nam", "Reply to Mali"), asks("ton", "Reply to Kla"), asks("kit", "Reply to Fon"));
  const look = (n: number) => page.getByTestId("home-need").nth(n).getByRole("button");
  const over = (bot: string) => tell(page, { event: "prompt.expired", bot, request_id: `list-${bot}`, reason: "resolved", via: "phone" });
  await expect(page.getByTestId("home-need")).toHaveCount(3);
  await look(1).focus();
  await over("ton");
  await expect(page.getByTestId("home-need")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Look Reply to Fon" })).toBeFocused();
  await over("kit");
  await expect(page.getByRole("button", { name: "Look Reply to Mali" })).toBeFocused();
  await over("nam");
  await expect(page.getByTestId("home-needs")).toHaveCount(0);
  await expect(page.getByTestId("home-news")).toBeFocused();
  await expect(say(page)).toContainText("Nothing needs your yes.");
}
