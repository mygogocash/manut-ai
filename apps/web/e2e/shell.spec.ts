import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { findProblems, percent, setTextScale, TEXT_SCALES } from "./layout";

// The owner's web app in the mobile shell (item 336), with its switch on: `?shell=1`, which only the dev server these specs
// run reads (src/app/shellSwitch.ts). On every phone project, in light and dark, each place of the shell is measured at the
// normal text size and the larger ones, as e2e/owner-pages.spec.ts measures the app without it. The requests on Home are
// practice's, whose replies are in Thai, so Thai at the large text size is measured too: nothing may be cut, overlap or
// scroll sideways. `MANUT_SHELL_SHOTS=<folder>` also saves a picture of each place, for a person to look at.

/// Text `factor` times its normal size, in both the ways this page sizes it: the shell and the kit's controls on the shared
/// scale (`--fs-*`, which is px times `--ui-scale`, as the app's text size setting moves it), and the app's own views in px,
/// which layout.ts's `setTextScale` multiplies. The scale is set first, so the helper's own check, made on the shell's
/// `main`, sees the size it asked for.
async function scaleText(page: Page, factor: number): Promise<void> {
  await page.evaluate((f) => document.documentElement.style.setProperty("--ui-scale", String(f)), factor);
  await setTextScale(page, factor);
}

/// The shell is as tall as the screen and scrolls inside its page, so layout.ts's checks, written for a page that scrolls
/// as a whole and read at its top, would take every card below the fold for text cut off or running under the tab bar.
/// For the measuring only, the shell is laid out at its full height, as one long page: every card, the chrome and the tab
/// bar are still measured, for text cut off, overlapping or scrolling sideways, where each lands.
async function unroll(page: Page): Promise<void> {
  await page.addStyleTag({
    content: ".pf.pf-shell, .pf-shell .pf-main, .pf-shell .ps-body, .pf-shell .pf-scroll { height: auto !important; max-height: none !important; overflow: visible !important; }",
  });
}

const EMAIL = "noi@khaosoi.example";
const CODE = "123456";
const shots = process.env.MANUT_SHELL_SHOTS;

type Place = { name: string; open: (page: Page) => Promise<void>; shows: string | RegExp };

const PLACES: Place[] = [
  { name: "home, with what waits", open: async () => undefined, shows: "Needs you, 6 waiting" },
  {
    name: "needs you, opened from home, with Back",
    open: async (page) => {
      await page.getByTestId("phone-home-needs").tap();
      await page.getByTestId("shell-back").waitFor();
    },
    shows: "Only the owner can approve changes to the workspace's own records. It waits for Lek.",
  },
  { name: "manut", open: (page) => page.getByTestId("shell-tab-manut").tap(), shows: "Any time." },
  { name: "more", open: (page) => page.getByTestId("shell-tab-more").tap(), shows: "Workspaces" },
  {
    name: "workspaces, opened from more",
    open: async (page) => {
      await page.getByTestId("shell-tab-more").tap();
      await page.getByTestId("more-tile-shops").tap();
    },
    shows: "Your workspaces",
  },
];

for (const scheme of ["light", "dark"] as const) {
  test.describe(`the shell, ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    for (const place of PLACES) {
      test(place.name, async ({ page }, info) => {
        await page.goto("/app/?shell=1");
        await page.getByLabel("Email").fill(EMAIL);
        await page.getByRole("button", { name: "Send code", exact: true }).tap();
        await page.getByLabel("6-digit code").fill(CODE);
        await page.getByRole("heading", { name: /^Good (morning|afternoon|evening), Fon$/ }).waitFor();
        await place.open(page);
        // Only the visible match: the Manut tab keeps its thread mounted, hidden, and it holds the same requests (item 342).
        await page.getByText(place.shows).filter({ visible: true }).first().waitFor({ state: "visible", timeout: 15_000 });
        // The shell is on screen: the three tabs, with the one the page belongs to marked.
        const tabs = page.getByRole("navigation", { name: "Sections" });
        await expect(tabs.getByRole("button")).toHaveCount(3);
        // Needs you is not one of the tabs, so it marks none (qafix3); every other place marks one.
        await expect(tabs.locator("[aria-current=page]")).toHaveCount(place.name.startsWith("needs you") ? 0 : 1);
        const screen = page.viewportSize()?.width ?? 0;
        expect(screen).toBeGreaterThan(0);
        const name = (scale: number) => `${shots}/${`${info.project.name}-${scheme}-${place.name}-${percent(scale)}`.replace(/[^\w%-]+/g, "_")}.png`;
        // the picture a person sees first, before the measuring unrolls the shell
        if (shots) await page.screenshot({ path: name(1) });
        await unroll(page);
        for (const scale of TEXT_SCALES) {
          await scaleText(page, scale);
          expect.soft(await findProblems(page, screen), `at ${percent(scale)} text on a ${screen}px screen`).toEqual([]);
          if (shots && scale === 1.5) await page.screenshot({ path: name(scale), fullPage: true });
        }
      });
    }

    test("the page with Thai at the large text size keeps every request's words whole", async ({ page }) => {
      await page.goto("/app/?shell=1");
      await page.getByLabel("Email").fill(EMAIL);
      await page.getByRole("button", { name: "Send code", exact: true }).tap();
      await page.getByLabel("6-digit code").fill(CODE);
      await page.getByTestId("shell-tab-home").waitFor();
      await page.getByTestId("phone-home-needs").tap();
      // The visible one: the hidden Manut thread holds the same request (item 342).
      const thai = page.getByText(/ขออภัยที่ส่งงานล่าช้านะคะ/).filter({ visible: true }).first();
      await thai.waitFor();
      // the normal size first, which the helper measures every later size against
      await scaleText(page, 1);
      await scaleText(page, 1.5);
      // The Thai reply is drawn whole: its box is as tall as its text, so no line, and no mark above or below one, is cut.
      const cut = await thai.evaluate((el) => el.scrollHeight - el.clientHeight > 1 || el.scrollWidth - el.clientWidth > 1);
      expect(cut).toBe(false);
    });
  });
}

// Home (item 337) carries the person's own words in three places: the greeting's name, the Needs you card's line and the
// deck's cards. The app's words are English today (the Thai dictionary is item 334), so a Thai name and Thai lines are put in
// the page, as a person's own would be, and measured as the shell is: at 360 and 375 wide and at the large text size, with the
// tall vowels and tone marks of Thai, nothing may be cut, overlap or scroll sideways.
const THAI_LINE = "ขออภัยที่พัสดุล่าช้า ร้านจะส่งคืนเงินให้ลูกค้าทุกคนที่สั่งซื้อสินค้าในสัปดาห์ที่ผ่านมาโดยไม่มีค่าใช้จ่ายเพิ่มเติมใด ๆ ทั้งสิ้น";
for (const scheme of ["light", "dark"] as const) {
  test(`Home with Thai words at the large text size, ${scheme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/app/?shell=1");
    await page.getByLabel("Email").fill(EMAIL);
    await page.getByRole("button", { name: "Send code", exact: true }).tap();
    await page.getByLabel("6-digit code").fill(CODE);
    await page.getByTestId("phone-home-needs").waitFor();
    await page.evaluate((thai) => {
      document.querySelector("[data-testid=home-greeting]")!.textContent = "สวัสดีตอนเช้า, สมหญิง";
      document.querySelector("[data-testid=phone-home-needs] .pf-card-title")!.textContent = thai;
      for (const title of document.querySelectorAll("[data-testid=home-deck] .pf-card-title")) title.textContent = thai;
      for (const line of document.querySelectorAll("[data-testid=home-deck] .pf-card-when")) line.textContent = thai;
    }, THAI_LINE);
    const screen = page.viewportSize()?.width ?? 0;
    const name = (scale: number) => `${shots}/home-thai-${`${info.project.name}-${scheme}-${percent(scale)}`.replace(/[^\w%-]+/g, "_")}.png`;
    await unroll(page);
    for (const scale of TEXT_SCALES) {
      await scaleText(page, scale);
      expect.soft(await findProblems(page, screen), `Thai at ${percent(scale)} text on a ${screen}px screen`).toEqual([]);
      if (shots && scale === 1.25) await page.screenshot({ path: name(scale), fullPage: true });
    }
    // the card is whole: its box is as tall as its text
    const cut = await page.getByTestId("phone-home-needs").evaluate((el) => el.scrollHeight - el.clientHeight > 1 || el.scrollWidth - el.clientWidth > 1);
    expect(cut).toBe(false);
  });
}

test("without the switch, /app/ is as it was: its own five tabs and no shell", async ({ page }) => {
  await page.goto("/app/");
  await page.getByLabel("Email").waitFor();
  await expect(page.getByTestId("shell-tabs")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("link")).toHaveCount(2);
});

// The iPad keeps one way to move between tabs (fix/ipad-tab-bar): where the sidebar is drawn permanently (600px and wider,
// frame/hooks.ts TABLET) the floating tab bar is not drawn, and where the sidebar goes the bar comes back. The config has no
// iPad project, so each phone project is resized to an iPad Air 11-inch's portrait width, then to a Split View's.
test("the tab bar is drawn exactly where the sidebar is not", async ({ page }) => {
  await page.goto("/app/?shell=1");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByRole("button", { name: "Send code", exact: true }).tap();
  await page.getByLabel("6-digit code").fill(CODE);
  await page.getByTestId("shell-tab-home").waitFor();
  const shotTo = async (name: string) => {
    if (shots) await page.screenshot({ path: `${shots}/ipadbar-${name}.png` });
  };
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(page.getByTestId("shell-drawer")).toBeVisible();
  await expect(page.getByTestId("shell-tabs")).toHaveCount(0);
  await expect(page.getByTestId("phone-menu")).toHaveCount(0);
  await shotTo("ipad-820");
  // a Split View narrow enough to drop the sidebar
  await page.setViewportSize({ width: 420, height: 1180 });
  await expect(page.getByTestId("shell-tabs")).toBeVisible();
  // the drawer is back over the page, closed (off screen and inert), not a sidebar beside it
  await expect(page.getByTestId("shell-drawer")).toHaveAttribute("data-open", "false");
  await expect(page.getByTestId("phone-menu")).toBeVisible();
  await shotTo("narrow-420");
  await page.setViewportSize({ width: 599, height: 900 });
  await expect(page.getByTestId("shell-tabs")).toBeVisible();
  await page.setViewportSize({ width: 600, height: 900 });
  await expect(page.getByTestId("shell-tabs")).toHaveCount(0);
});

async function signIn(page: Page, withKeyboard = false): Promise<void> {
  await page.goto("/app/?shell=1");
  await page.getByLabel("Email").fill(EMAIL);
  if (withKeyboard) await page.keyboard.press("Enter");
  else await page.getByRole("button", { name: "Send code", exact: true }).tap();
  await page.getByLabel("6-digit code").fill(CODE);
  await page.getByTestId("shell-tab-home").waitFor();
}

// A screen reader hears a card's name and a button's name, not the page around them (qa webshell 1): each approval card is
// named by where and when it was asked, what approving does and who it goes to, and its buttons are described by it, so two
// requests that do the same thing are still told apart.
test("each approval card has its own name and its buttons name the card they answer", async ({ page }) => {
  await signIn(page);
  await page.getByTestId("shell-tab-manut").tap();
  const cards = page.locator("article[data-ask]");
  await expect(cards.first()).toBeAttached();
  const names = await cards.evaluateAll((els) =>
    els.map((el) => {
      const text = (id: string) => id.split(" ").map((one) => document.getElementById(one)?.textContent?.trim() ?? "").join(" ");
      return { card: text(el.getAttribute("aria-labelledby") ?? ""), buttons: [...el.querySelectorAll("button[aria-describedby]")].map((b) => text(b.getAttribute("aria-describedby") ?? "")) };
    }),
  );
  expect(names.length).toBeGreaterThan(2);
  expect(names.flatMap((one) => one.buttons).length).toBeGreaterThan(2);
  expect(new Set(names.map((one) => one.card)).size).toBe(names.length);
  for (const one of names) {
    for (const button of one.buttons) expect(button).toContain(one.card);
  }
  // the buttons keep their own names, and each is described by its card
  const approve = await page.getByRole("button", { name: "Approve", exact: true }).evaluateAll((els) => els.map((el) => el.getAttribute("aria-describedby")));
  expect(approve.length).toBeGreaterThan(2);
  expect(new Set(approve).size).toBe(approve.length);
});

// Signing in with the keyboard removes the form that held the focus, so it fell to the body and the first Tab skipped Menu and
// the Needs you card (qa webshell 2). Home's heading takes it, once, and the first Tab goes on to the menu.
test("after signing in with the keyboard the focus is on Home's heading, with Menu before it and Needs you after", async ({ page, browserName }) => {
  await signIn(page, true);
  await expect(page.getByTestId("phone-title")).toBeFocused();
  // Safari's own Tab skips buttons unless asked to, so the order is checked by the engine that follows the page's own.
  if (browserName === "webkit") return;
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByTestId("phone-menu")).toBeFocused();
  // forward from Menu, the Needs you card is reached before the morning brief (it was skipped from the body)
  for (let i = 0; i < 4 && !(await page.getByTestId("phone-home-needs").evaluate((el) => el.contains(document.activeElement))); i++) await page.keyboard.press("Tab");
  expect(await page.getByTestId("phone-home-needs").evaluate((el) => el.contains(document.activeElement))).toBe(true);
});

// One level-one heading a page (qa webshell 4): the bar's title and the page's own heading said the same words twice.
test("pages opened from More have one h1", async ({ page }) => {
  await signIn(page);
  for (const id of ["shops", "machines", "needs"]) {
    await page.getByTestId("shell-tab-more").tap();
    await page.getByTestId(`more-tile-${id}`).tap();
    // the page's own heading is the one, and the bar's title, still drawn, is no heading
    await expect(page.locator("main h1")).toHaveCount(1);
    await expect(page.getByTestId("phone-title")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  }
});
