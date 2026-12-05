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
  { name: "home, with what waits", open: async () => undefined, shows: "6 requests wait for you." },
  {
    name: "needs you, opened from home, with Back",
    open: async (page) => {
      await page.getByRole("link", { name: "Open Needs you" }).or(page.getByRole("button", { name: "Open Needs you" })).first().tap();
      await page.getByTestId("shell-back").waitFor();
    },
    shows: "Only the owner can approve changes to the shop's own records. It waits for Lek.",
  },
  { name: "manut", open: (page) => page.getByTestId("shell-tab-manut").tap(), shows: "Chat with Manut" },
  { name: "more", open: (page) => page.getByTestId("shell-tab-more").tap(), shows: "Workspaces" },
  {
    name: "workspaces, opened from more",
    open: async (page) => {
      await page.getByTestId("shell-tab-more").tap();
      await page.getByTestId("shell-more-shops").tap();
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
        await page.getByText(place.shows).first().waitFor({ state: "visible", timeout: 15_000 });
        // The shell is on screen: the three tabs, with the one the page belongs to marked.
        const tabs = page.getByRole("navigation", { name: "Sections" });
        await expect(tabs.getByRole("button")).toHaveCount(3);
        await expect(tabs.locator("[aria-current=page]")).toHaveCount(1);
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
      await page.getByRole("link", { name: "Open Needs you" }).or(page.getByRole("button", { name: "Open Needs you" })).first().tap();
      const thai = page.getByText(/ขออภัยที่พัสดุล่าช้า/).first();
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

test("without the switch, /app/ is as it was: its own five tabs and no shell", async ({ page }) => {
  await page.goto("/app/");
  await page.getByLabel("Email").waitFor();
  await expect(page.getByTestId("shell-tabs")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("link")).toHaveCount(2);
});
