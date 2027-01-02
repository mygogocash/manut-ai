// Settings › Shop › Permission in Practice (src/pages/ConsentPane.tsx, item 232): the shop's consent to cloud work in the approval
// link's own words, given with the switch alone, and taken back only after the one question that says what stops and what still
// arrives; Not now and Escape keep it. A shop the person only helps at has no Permission at all, as the API shows a helper nothing
// of it. Practice is the app's own runtime, so the page asks for it (`__MANUT_IN_PROCESS__`, src/lib/bridge.ts): the suite's server
// is built for the mock bridge, which has no shop's consent.
import { expect, test, type Page } from "@playwright/test";
import { settingsFromMenu } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);

test.use({
  storageState: {
    cookies: [],
    origins: [
      {
        origin: `http://127.0.0.1:${PORT}`,
        localStorage: [
          { name: "manut.onboarded", value: "1" },
          { name: "manut.lang", value: "en" },
          // quiet hours would hold notifications back by the hour the suite runs at
          { name: "manut.notify.quiet", value: "00:00-00:00" },
          // the first-run setup's record, which names Practice's own shop (it is listed unnamed)
          { name: "manut.shop", value: JSON.stringify({ person: "Fon", shop: "Northlight Studio", sells: "", places: [], main: null }) },
        ],
      },
    ],
  },
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

/** Opens Settings › Permission as a person does: Settings, then Permission under Workspace. */
async function openConsent(page: Page): Promise<void> {
  await page.goto("/");
  await settingsFromMenu(page);
  await page.getByTestId("settings-nav-consent").click();
  await expect(page.getByTestId("consent-switch")).toBeVisible();
}

/** Today as the page writes a day: "3 December", as en-GB has it. */
const today = (page: Page) => page.evaluate(() => new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long" }));

const TAKE_BACK =
  "If you take it back, Manut AI stops working for Northlight Studio in the cloud: nothing new starts, work already under way stops at its next step, replies waiting for you cannot be sent until you allow it again, and a reply already being sent still arrives.";

test("shows the shop's permission in the approval link's words, given, under Workspace after People", async ({ page }) => {
  await openConsent(page);
  const order = await page.locator(".st-nav").evaluate((nav) => [...nav.querySelectorAll("[data-testid]")].map((e) => e.getAttribute("data-testid")));
  expect(order.indexOf("settings-nav-consent")).toBe(order.indexOf("settings-nav-people") + 1);
  await expect(page.getByTestId("settings-nav-consent")).toHaveText("Permission");
  await expect(page.getByTestId("settings-nav-consent")).toHaveAttribute("aria-current", "page");
  const sw = page.getByTestId("consent-switch");
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await expect(sw).toHaveAttribute("aria-label", "Allow Manut AI to send messages for Northlight Studio on LINE");
  await expect(page.getByTestId("consent-row")).toContainText("Allow Manut AI to send messages for Northlight Studio on LINE");
  await expect(page.getByTestId("consent-row")).toContainText("Only replies you approve are sent, from Northlight Studio's LINE account.");
  await expect(page.getByTestId("consent-row")).toContainText("You give this permission once.");
  await expect(page.getByTestId("consent-intro")).toHaveText(
    "Nam writes replies to Northlight Studio's customers. Before the first one goes out, Manut AI needs your permission to send messages from your LINE account.",
  );
  // Practice seeds consent nine days ago, so during the first nine days of a year `dayText` includes the prior year.
  await expect(page.getByTestId("consent-state")).toHaveText(/^Allowed on \d{1,2} \w+( \d{4})?\.$/);
  // what is true only of a link is not on the page
  await expect(page.getByTestId("consent")).not.toContainText(/24 hours|tell the Manut AI team|send this reply/);
});

test("taking it back asks first in the one sentence; Not now and Escape keep it; Take it back takes it back", async ({ page }) => {
  const outside: string[] = [];
  page.on("request", (r) => {
    const host = new URL(r.url()).hostname;
    if (host !== "127.0.0.1" && host !== "localhost") outside.push(r.url());
  });
  await openConsent(page);
  const sw = page.getByTestId("consent-switch");
  const question = page.getByTestId("consent-question");
  await sw.click();
  await expect(question).toHaveText(`${TAKE_BACK}Take it backNot now`);
  // nothing changed yet: the switch is still on and held while the question is open, and the safe answer holds the focus
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await expect(sw).toBeDisabled();
  await expect(page.getByTestId("consent-keep")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await sw.click();
  await page.getByTestId("consent-keep").click();
  await expect(question).toHaveCount(0);
  await expect(sw).toHaveAttribute("aria-checked", "true");
  // Take it back does it
  await sw.click();
  await page.getByTestId("consent-take-back").click();
  await expect(question).toHaveCount(0);
  await expect(sw).toHaveAttribute("aria-checked", "false");
  await expect(page.getByTestId("consent-state")).toHaveText(`Taken back on ${await today(page)}.`);
  // it stays taken back when the page is opened again
  await page.getByTestId("settings-nav-general").click();
  await page.getByTestId("settings-nav-consent").click();
  await expect(page.getByTestId("consent-switch")).toHaveAttribute("aria-checked", "false");
  // nothing was sent anywhere outside this computer
  expect(outside).toEqual([]);
});

test("giving it is the switch alone, with no question, as the link's Allow is", async ({ page }) => {
  await openConsent(page);
  const sw = page.getByTestId("consent-switch");
  await sw.click();
  await page.getByTestId("consent-take-back").click();
  await expect(sw).toHaveAttribute("aria-checked", "false");
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("consent-question")).toHaveCount(0);
  await expect(page.getByTestId("consent-state")).toHaveText(`Allowed on ${await today(page)}.`);
});

test("a workspace listed with no name reads as your workspace in the link's words, in the words' own language", async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem("manut.shop"));
  await openConsent(page);
  await expect(page.getByTestId("consent-switch")).toHaveAttribute("aria-label", "Allow Manut AI to send messages for your workspace on LINE");
  await expect(page.getByTestId("consent-intro")).toContainText("Nam writes replies to your workspace's customers.");
  await page.getByTestId("consent-switch").click();
  await expect(page.getByTestId("consent-question")).toContainText("Manut AI stops working for your workspace in the cloud");
});

test("a shop the person only helps at has no Permission: no entry, and nothing of it on the page", async ({ page }) => {
  await openConsent(page);
  // the shop switch is in the side menu, behind the Settings window (item 326): the window is closed first, as a press on the dimmed
  // app would; choosing a shop shows it on every page, which leaves Settings for the chat as it does for any page
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("settings-window")).toHaveCount(0);
  await page.getByTestId("shop-switch").click();
  await page.getByTestId("shop-menu").getByRole("menuitemradio").nth(1).click();
  await settingsFromMenu(page);
  await expect(page.getByTestId("settings-nav-people")).toBeVisible();
  await expect(page.getByTestId("settings-nav-consent")).toHaveCount(0);
  await expect(page.getByTestId("consent")).toHaveCount(0);
  await expect(page.getByTestId("consent-switch")).toHaveCount(0);
  // switching back lists it again, as it was
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("settings-window")).toHaveCount(0);
  await page.getByTestId("shop-switch").click();
  await page.getByTestId("shop-menu").getByRole("menuitemradio").nth(0).click();
  await settingsFromMenu(page);
  await page.getByTestId("settings-nav-consent").click();
  await expect(page.getByTestId("consent-switch")).toHaveAttribute("aria-checked", "true");
});
