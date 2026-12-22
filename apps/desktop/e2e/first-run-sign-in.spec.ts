// Signing in where an owner looks for it (item 231, issue #211): the first run's Welcome offers signing in beside Practice, each
// named in an owner's words, and Settings › General has the same sign-in (src/settings/SignInPanel.tsx; Settings › Developer keeps
// it, email-sign-in.spec.ts). Both run on the app's own runtime, so the page asks for it (`__MANUT_IN_PROCESS__`, src/lib/bridge.ts):
// the suite's server is built for the mock bridge, which has no Practice and no Connected.
//
// A fresh install runs Practice and has no API address (it is typed in Settings › Developer), so there Welcome and General say that
// signing in is not set up, and send no request anywhere. Where the app runs Connected, over a stubbed desktop shell (connectedShell.ts)
// whose API has signing in by email off, as every environment does until it is turned on, they draw the one form.
import { expect, test, type Page } from "@playwright/test";
import { apiRequests, sentToSignIn, stubConnectedShell } from "./connectedShell";
import { openSettings } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const origin = `http://127.0.0.1:${PORT}`;
// quiet hours would hold notifications back by the hour the suite runs at
const QUIET = { name: "manut.notify.quiet", value: "00:00-00:00" };
const FRESH = { cookies: [], origins: [{ origin, localStorage: [{ name: "manut.lang", value: "en" }, QUIET] }] };
const RETURNING = { cookies: [], origins: [{ origin, localStorage: [{ name: "manut.onboarded", value: "1" }, { name: "manut.lang", value: "en" }, QUIET] }] };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

const connectedCard = (page: Page) => page.getByTestId("frun-way-connected");
const practiceCard = (page: Page) => page.getByTestId("frun-way-practice");
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test.describe("on a fresh install, which runs Practice", () => {
  test.use({ storageState: FRESH });

  test("Welcome names Connected and Practice in an owner's words, says signing in is not set up, and Practice goes on", async ({ page }) => {
    const requests = apiRequests(page);
    await page.goto("/");
    const first = page.getByTestId("first-run");
    await expect(first).toHaveAttribute("data-screen", "welcome");
    await expect(connectedCard(page).getByRole("heading", { name: "Connected" })).toBeVisible();
    await expect(connectedCard(page)).toContainText("Your real account, or your business's. What your team does shows here, and nothing is sent, posted or paid until you approve it.");
    await expect(practiceCard(page).getByRole("heading", { name: "Practice" })).toBeVisible();
    await expect(practiceCard(page)).toContainText("A sample workspace to try the app on this computer. Nothing in it reaches anyone real.");
    // no API address is saved, so there is nothing to sign in to: the line says so, and offers no form, not even the pretend one
    await expect(connectedCard(page)).toContainText("Signing in isn't set up on this computer yet. For now, try Practice.");
    await expect(page.getByTestId("dev-email")).toHaveCount(0);
    await expect(first).not.toContainText("Signing in comes later");

    // Practice's button goes on to the name, and stays where it was: the one button, inside Practice's card
    await expect(practiceCard(page).getByTestId("frun-continue")).toHaveText("Continue on this computer");
    await expect(page.getByTestId("frun-continue")).toHaveCount(1);
    await expect(practiceCard(page)).toContainText("Everything you set up here stays on this computer.");
    await practiceCard(page).getByTestId("frun-continue").click();
    await expect(first).toHaveAttribute("data-screen", "name");
    expect(requests).toEqual([]);
  });

  for (const [name, scheme, width] of [["light", "light", 1280], ["dark", "dark", 1280], ["narrow", "light", 900]] as const) {
    test(`draws Welcome's two ways in ${name}, whole and inside the window`, async ({ page }) => {
      await page.setViewportSize({ width, height: 820 });
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/");
      for (const id of ["frun-way-connected", "frun-way-practice", "frun-continue"]) await expect(page.getByTestId(id), id).toBeVisible();
      expect(await fits(page), "nothing pushes the page wider than the window").toBe(true);
      // the cards sit one under the other and each takes the column's width, not less than the words need
      const [a, b] = await Promise.all([connectedCard(page).boundingBox(), practiceCard(page).boundingBox()]);
      expect(a && b && a.y + a.height <= b.y + 1, "Connected first, then Practice").toBe(true);
      expect(a && b && Math.abs(a.width - b.width) < 1, "the two cards are as wide as each other").toBe(true);
    });
  }

  test("speaks the app's other languages: the same two lines, in each one's own words", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("manut.lang", "ko"));
    await page.goto("/");
    await expect(connectedCard(page)).toContainText("나 또는 내 비즈니스의 실제 계정이에요.");
    await expect(practiceCard(page)).toContainText("이 컴퓨터에서 앱을 써 볼 수 있는 샘플 워크스페이스예요.");
    await expect(connectedCard(page)).toContainText("이 컴퓨터에는 아직 로그인이 설정되어 있지 않아요.");
  });

  test("resumes on the same question after a mid-way reload instead of returning to Welcome", async ({ page }) => {
    await page.goto("/");
    const first = page.getByTestId("first-run");
    await expect(first).toHaveAttribute("data-screen", "welcome");
    await practiceCard(page).getByTestId("frun-continue").click();
    await expect(first).toHaveAttribute("data-screen", "name");
    await page.getByTestId("frun-name").fill("Northlight Studio");

    await page.reload();
    await expect(first).toHaveAttribute("data-screen", "name");
    await expect(page.getByTestId("frun-name")).toHaveValue("Northlight Studio");

    await page.getByTestId("frun-next").click();
    await expect(first).toHaveAttribute("data-screen", "about");
    await page.getByTestId("frun-does-food").click();
    await page.getByTestId("frun-place-line").click();

    await page.reload();
    await expect(first).toHaveAttribute("data-screen", "about");
    await expect(page.getByTestId("frun-does-food")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("frun-place-line")).toHaveAttribute("aria-checked", "true");
  });

  test("suppresses repeated setup prompts after Skip across reload and workspace switch, while keeping Settings setup reachable", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/");
    await practiceCard(page).getByTestId("frun-continue").click();
    await page.getByTestId("frun-name").fill("Northlight Studio");
    await page.getByTestId("frun-next").click();
    await page.getByTestId("frun-skip").click();

    // Home lands directly on the focused composer with no repeated setup prompt and no blocking modal.
    await expect(page.getByTestId("nc-hello-asks")).toHaveCount(0);
    await expect(page.getByTestId("first-run-ask")).toHaveCount(0);
    await expect(page.getByTestId("gpt-offer")).toHaveCount(0);
    await expect(page.getByTestId("composer")).toBeFocused();
    expect(await fits(page), "Home fits within window after Skip").toBe(true);

    // Reloading and opening Manut's chat never re-shows the skipped prompt.
    await page.reload();
    await expect(page.getByTestId("first-run")).toHaveCount(0);
    await expect(page.getByTestId("first-run-ask")).toHaveCount(0);
    await page.getByTestId("menu-manut").click();
    await expect(page.getByTestId("first-run-ask")).toHaveCount(0);

    // Switching workspaces and back never resurrects skipped or completed prompts.
    const switcher = page.getByTestId("shop-switch");
    await switcher.click();
    const radios = page.getByTestId("shop-menu").getByRole("menuitemradio");
    expect(await radios.count()).toBeGreaterThan(1);
    await radios.nth(1).click();
    await expect(page.getByTestId("first-run")).toHaveCount(0);
    await expect(page.getByTestId("first-run-ask")).toHaveCount(0);
    await switcher.click();
    await page.getByTestId("shop-menu").getByRole("menuitemradio").nth(0).click();
    await expect(page.getByTestId("first-run")).toHaveCount(0);
    await expect(page.getByTestId("first-run-ask")).toHaveCount(0);

    // Optional setup stays reachable from Settings › General › Set up again and saves picks.
    await openSettings(page, "general");
    await page.getByTestId("set-shop-setup").click();
    await page.getByTestId("frun-next").click();
    await page.getByTestId("frun-does-products").click();
    await page.getByTestId("frun-place-line").click();
    await page.getByTestId("frun-next").click();
    await expect(page.getByTestId("first-run")).toHaveCount(0);
    await expect(page.getByTestId("composer")).toBeFocused();

    await openSettings(page, "general");
    await page.getByTestId("set-shop-setup").click();
    await page.getByTestId("frun-next").click();
    await expect(page.getByTestId("frun-does-products")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("frun-place-line")).toHaveAttribute("aria-checked", "true");
  });
});

test.describe("in Settings › General, in Practice", () => {
  test.use({ storageState: RETURNING });

  test("names Practice as the one running and Connected, says signing in is not set up, and keeps the pretend sign-in to Developer", async ({ page }) => {
    const requests = apiRequests(page);
    await page.goto("/");
    await openSettings(page, "general");
    const group = page.getByTestId("set-signin");
    await expect(group).toBeVisible();
    await expect(group.getByTestId("signin-practice")).toContainText("A sample workspace to try the app on this computer. Nothing in it reaches anyone real.");
    await expect(group.getByTestId("signin-practice").getByTestId("signin-on")).toHaveText("On now");
    await expect(group.getByTestId("signin-connected")).toContainText("Your real account, or your business's. What your team does shows here");
    await expect(group.getByTestId("signin-connected").getByTestId("signin-on")).toHaveCount(0);
    await expect(group.getByTestId("signin-noapi")).toContainText("To work on your real account, open Settings, go to the Developer page and choose Connected.");
    // not Developer's pretend sign-in, which would sign an owner in to nothing
    await expect(page.getByTestId("dev-email")).toHaveCount(0);
    // the group is under Your workspace and above the account
    const at = async (id: string) => (await page.getByTestId(id).boundingBox())!.y;
    expect(await at("set-shop")).toBeLessThan(await at("set-signin"));
    expect(await at("set-signin")).toBeLessThan(await at("account-group"));

    // Settings › Developer keeps it, as a pretend flow in Practice to try the screens
    await openSettings(page, "developer");
    await expect(page.getByTestId("dev-email")).toBeVisible();
    expect(requests).toEqual([]);
  });

  test("is found by the search over Settings by what it says", async ({ page }) => {
    await page.goto("/");
    await openSettings(page, "general");
    await page.getByTestId("settings-search").fill("sample workspace");
    await expect(page.getByTestId("signin-practice")).toBeVisible();
    // a row that does not say it is held back while a search is on: Connected says "your real account", not a sample one
    await expect(page.getByTestId("signin-connected")).toHaveCount(0);
    await expect(page.getByTestId("set-shop-setup")).toHaveCount(0);
    // a search finds a row that holds every word typed, wherever they stand in it, so "real account" would not, and "sample" finds Practice alone
    // ("a sample workspace ... anyone real"); "your team" is in Connected's line alone
    await page.getByTestId("settings-search").fill("your team");
    await expect(page.getByTestId("signin-connected")).toBeVisible();
    await expect(page.getByTestId("signin-practice")).toHaveCount(0);
  });

  test("draws in light, dark and the narrowest window, and nothing is wider than it", async ({ page }) => {
    for (const [scheme, width] of [["light", 1280], ["dark", 1280], ["light", 900]] as const) {
      await page.setViewportSize({ width, height: 820 });
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/");
      await openSettings(page, "general");
      await expect(page.getByTestId("set-signin")).toBeVisible();
      expect(await fits(page), `${scheme} ${width}`).toBe(true);
    }
  });
});

test.describe("where the app runs Connected, over an API that has signing in by email off", () => {
  test.beforeEach(async ({ page }) => {
    await stubConnectedShell(page);
  });

  test.describe("on a first run", () => {
    test.use({ storageState: FRESH });

    test("Welcome draws the one form in the Connected card, offers no Practice, and the button to go on is in that card", async ({ page }) => {
      await page.goto("/");
      await expect(page.getByTestId("first-run")).toHaveAttribute("data-screen", "welcome");
      await expect(connectedCard(page).getByTestId("dev-email")).toBeVisible();
      await expect(practiceCard(page)).toHaveCount(0);
      // a real flow: no pretend code is said aloud
      await expect(connectedCard(page)).not.toContainText("Practice: nothing is sent");
      await expect(connectedCard(page).getByTestId("frun-continue")).toBeVisible();
      await expect(page.getByTestId("frun-continue")).toHaveCount(1);

      // the API answers that signing in by email is not on, and the words say where Practice is chosen, since this screen, run
      // on Connected, offers no Practice card to press
      await page.getByTestId("dev-email-address").fill("fon@example.com");
      await page.getByTestId("dev-email-send").click();
      await expect(page.getByTestId("dev-email-notice")).toHaveText("Signing in by email isn't on yet. For now, choose Practice in Settings › Developer.");
      expect(await sentToSignIn(page)).toEqual([{ path: "/v1/auth/email/code", body: { email: "fon@example.com" } }]);
      expect(await fits(page)).toBe(true);

      // not signed in, the person can still name the workspace and sign in later, in Settings › General
      await connectedCard(page).getByTestId("frun-continue").click();
      await expect(page.getByTestId("first-run")).toHaveAttribute("data-screen", "name");
    });

    for (const [name, scheme, width] of [["light", "light", 1280], ["dark", "dark", 1280], ["narrow", "light", 900]] as const) {
      test(`draws every step of the form in Welcome in ${name}, inside the window`, async ({ page }) => {
        await page.setViewportSize({ width, height: 820 });
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto("/");
        await expect(page.getByTestId("dev-email-address")).toBeVisible();
        expect(await fits(page), "first step").toBe(true);
        // the address box and Send code are both inside the card, whole
        const card = await connectedCard(page).boundingBox();
        for (const id of ["dev-email-address", "dev-email-send"]) {
          const box = (await page.getByTestId(id).boundingBox())!;
          expect(box.x >= card!.x && box.x + box.width <= card!.x + card!.width + 1, `${id} is inside the card`).toBe(true);
        }
        await page.getByTestId("dev-email-address").fill("a-rather-long-address-for-a-shop-owner@a-long-domain-name.example.com");
        await page.getByTestId("dev-email-send").click();
        await expect(page.getByTestId("dev-email-notice")).toBeVisible();
        expect(await fits(page), "after a notice").toBe(true);
      });
    }
  });

  test.describe("after the first run", () => {
    test.use({ storageState: RETURNING });

    test("Settings › General draws the same form, marks Connected as the one running, and asks the API the same way Developer does", async ({ page }) => {
      await page.goto("/");
      await openSettings(page, "general");
      const group = page.getByTestId("set-signin");
      await expect(group.getByTestId("signin-connected").getByTestId("signin-on")).toHaveText("On now");
      await expect(group.getByTestId("signin-practice").getByTestId("signin-on")).toHaveCount(0);
      await expect(group.getByTestId("signin-noapi")).toHaveCount(0);
      await expect(group.getByTestId("dev-email")).toBeVisible();
      // no Apple rows: they are Developer's
      await expect(page.getByTestId("dev-token")).toHaveCount(0);

      await group.getByTestId("dev-email-address").fill("noi@example.com");
      await group.getByTestId("dev-email-send").click();
      await expect(group.getByTestId("dev-email-notice")).toHaveText("Signing in by email isn't on yet. For now, choose Practice in Settings › Developer.");
      expect(await sentToSignIn(page)).toEqual([{ path: "/v1/auth/email/code", body: { email: "noi@example.com" } }]);
      expect(await fits(page)).toBe(true);

      // Settings › Developer has it too, with Apple's way beside it
      await openSettings(page, "developer");
      await expect(page.getByTestId("dev-email")).toBeVisible();
      await expect(page.getByTestId("dev-token")).toBeVisible();
    });
  });
});
