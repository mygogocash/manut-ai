// The first run end to end (item 329; docs/design/redesign/flows/account.md, "Name your workspace"): Welcome, the one question,
// the two optional chip rows, then Home's hello with two starter cards. The app starts on Practice with no API, as a fresh
// install does, so Practice's button is the way in. Screenshots of each page and state are taken to look at, not compared.
import { expect, test, type Page } from "@playwright/test";

const PORT = Number(process.env.MANUT_PORT || 5307);
const origin = `http://127.0.0.1:${PORT}`;
const QUIET = { name: "manut.notify.quiet", value: "00:00-00:00" };
// The ChatGPT offer after the setup (item 311d) is made already here, so it does not open over the specs below that go on to use
// Home; its own specs are at the end of this file and start without it.
const OFFERED = { name: "manut.chatgptOffer", value: "1" };
const FRESH = { cookies: [], origins: [{ origin, localStorage: [{ name: "manut.lang", value: "en" }, QUIET, OFFERED] }] };
const FRESH_UNOFFERED = { cookies: [], origins: [{ origin, localStorage: [{ name: "manut.lang", value: "en" }, QUIET] }] };

test.use({ storageState: FRESH });

const shot = (page: Page, name: string) => (process.env.FIRST_RUN_SHOTS ? page.screenshot({ path: `${process.env.FIRST_RUN_SHOTS}/${name}.png` }) : Promise.resolve(undefined));
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

async function toName(page: Page) {
  await page.goto("/");
  await page.getByTestId("frun-continue").click();
  await expect(page.getByTestId("first-run")).toHaveAttribute("data-screen", "name");
}

test("asks one question, then the chips, then says hello with two cards drawn from the picks", async ({ page }) => {
  await toName(page);
  const next = page.getByTestId("frun-next");
  // the heading has the keyboard on a new page, and Continue waits for one character
  await expect(page.getByRole("heading", { name: "What's your workspace called?" })).toBeFocused();
  await expect(next).toBeDisabled();
  await page.getByTestId("frun-name").fill("Northlight Studio");
  await expect(next).toBeEnabled();
  await expect(page.getByTestId("frun-preview")).toContainText("Northlight Studio");
  await shot(page, "name");
  // Enter continues, as in any form
  await page.getByTestId("frun-name").press("Enter");
  await expect(page.getByTestId("first-run")).toHaveAttribute("data-screen", "about");
  // the chips are checkboxes
  const food = page.getByRole("checkbox", { name: "Food and drink" });
  await food.click();
  await expect(food).toHaveAttribute("aria-checked", "true");
  await page.getByRole("checkbox", { name: "Facebook" }).click();
  await page.getByRole("checkbox", { name: "LINE" }).click();
  await shot(page, "about");
  await page.getByTestId("frun-next").click();
  // Home, the first chat: Manut's hello and two cards
  await expect(page.getByTestId("nc-greeting")).toHaveText("Hi, I'm Manut. Where shall we start with Northlight Studio?");
  await expect(page.getByTestId("nc-starter")).toHaveCount(2);
  await expect(page.getByTestId("nc-starter").first()).toHaveText("Help me answer customers who write to me on LINE");
  await expect(page.getByTestId("nc-starter").nth(1)).toHaveText("Plan this week's menu post");
  await expect(page.getByTestId("nc-hello-asks")).toHaveCount(0);
  await shot(page, "hello");
  // a card puts its words in the box, unsent
  await page.getByTestId("nc-starter").nth(1).click();
  await expect(page.getByTestId("composer")).toHaveValue("Plan this week's menu post");
  // the setup does not come back, and the usual greeting does after a restart
  await page.reload();
  await expect(page.getByTestId("first-run")).toHaveCount(0);
  await expect(page.getByTestId("nc-greeting")).not.toContainText("I'm Manut");
});

test("Skip leaves the chips unanswered: general cards, and Manut says it will ask", async ({ page }) => {
  await toName(page);
  await page.getByTestId("frun-name").fill("Northlight Studio");
  await page.getByTestId("frun-next").click();
  await page.getByRole("checkbox", { name: "Sell things" }).click();
  await page.getByTestId("frun-skip").click();
  await expect(page.getByTestId("nc-greeting")).toContainText("Where shall we start with Northlight Studio?");
  await expect(page.getByTestId("nc-hello-asks")).toContainText("Tell me what you do and where people write to you");
  await expect(page.getByTestId("nc-starter").first()).toHaveText("Set up my team to help with the daily work");
  await shot(page, "hello-skipped");
});

test("counts down the last ten characters and holds the name to forty, on one line", async ({ page }) => {
  await toName(page);
  const name = page.getByTestId("frun-name");
  await name.fill("a".repeat(32));
  await expect(page.getByTestId("frun-name-help")).toHaveText("8 characters left");
  await name.fill("b".repeat(40) + "\nmore");
  await expect(name).toHaveValue("b".repeat(40));
  await expect(page.getByTestId("frun-name-help")).toHaveText("40 characters at most.");
  await shot(page, "name-long");
  // a name cleared after typing says what is missing, and Enter does not go on
  await name.fill("");
  await expect(page.getByTestId("frun-name-help")).toHaveText("Type a name for your workspace.");
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await name.press("Enter");
  await expect(page.getByTestId("first-run")).toHaveAttribute("data-screen", "name");
  await shot(page, "name-error");
});

test("says it could not create the workspace when this computer cannot keep it, keeps what was typed, and Back returns to the name", async ({ page }) => {
  await toName(page);
  await page.getByTestId("frun-name").fill("Northlight Studio");
  await page.getByTestId("frun-next").click();
  await page.getByRole("checkbox", { name: "Make content" }).click();
  // a computer that drops every write, as a full one does
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {};
  });
  await page.getByTestId("frun-next").click();
  await expect(page.getByTestId("frun-make-err")).toHaveText("Couldn't create the workspace. Nothing was made.");
  await expect(page.getByRole("checkbox", { name: "Make content" })).toHaveAttribute("aria-checked", "true");
  await shot(page, "make-error");
  await page.getByTestId("frun-back").click();
  await expect(page.getByTestId("frun-name")).toHaveValue("Northlight Studio");
});

for (const [name, scheme, width] of [["light", "light", 1280], ["dark", "dark", 1280], ["narrow", "light", 390]] as const) {
  test(`draws the name and the chips ${name}, whole and inside the window`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    await page.emulateMedia({ colorScheme: scheme });
    await toName(page);
    await page.getByTestId("frun-name").fill("Northlight Studio");
    expect(await fits(page)).toBe(true);
    await page.getByTestId("frun-next").click();
    for (const id of ["frun-does-products", "frun-place-line", "frun-skip", "frun-next"]) await expect(page.getByTestId(id), id).toBeVisible();
    expect(await fits(page)).toBe(true);
    await shot(page, `about-${name}`);
  });
}

test("speaks Korean: the question and the chips' page", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("manut.lang", "ko"));
  await toName(page);
  await expect(page.getByRole("heading", { name: "워크스페이스 이름이 뭐예요?" })).toBeVisible();
  await page.getByTestId("frun-name").fill("Northlight Studio");
  await page.getByTestId("frun-next").click();
  await expect(page.getByRole("checkbox", { name: "물건 팔기" })).toBeVisible();
});

// Item 311d: the launch that finishes the setup offers the ChatGPT import once, and reads nothing until the person says yes.
test.describe("the ChatGPT offer after the setup", () => {
  test.use({ storageState: FRESH_UNOFFERED });

  async function finishSetup(page: Page) {
    await toName(page);
    await page.getByTestId("frun-name").fill("Baan Mali");
    await page.getByTestId("frun-name").press("Enter");
    await page.getByTestId("frun-next").click();
  }
  const offer = (page: Page) => page.getByTestId("gpt-offer");

  test("is asked once, Not now closes it for good, and nothing was opened before the answer", async ({ page }) => {
    await finishSetup(page);
    await expect(offer(page)).toBeVisible();
    await expect(page.getByTestId("gpt-import")).toHaveCount(0);
    // the veil fades in; a shot is taken once it has
    if (process.env.FIRST_RUN_SHOTS) await page.waitForTimeout(500);
    await shot(page, "chatgpt-offer");
    await expect(page.getByTestId("gpt-offer-promise")).toContainText("Nothing is read or uploaded until you choose your export file");
    // the dialog holds the keyboard: Tab stays inside it, and Esc is a no
    await page.keyboard.press("Tab");
    await expect(offer(page).locator(":focus")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(offer(page)).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("manut.chatgptOffer"))).toBe("1");
    await page.reload();
    await expect(offer(page)).toHaveCount(0);
    await expect(page.getByTestId("first-run")).toHaveCount(0);
  });

  test("Yes opens the import, which then asks for the file itself", async ({ page }) => {
    await finishSetup(page);
    await page.getByTestId("gpt-offer-yes").click();
    await expect(page.getByTestId("gpt-import")).toHaveAttribute("data-step", "start");
    await expect(offer(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.reload();
    await expect(offer(page)).toHaveCount(0);
  });
});
