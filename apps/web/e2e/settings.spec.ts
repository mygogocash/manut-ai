import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { percent, setTextScale, TEXT_SCALES } from "./layout";

// Settings and Search in the owner's web app's mobile shell (item 340), with its switch on (`?shell=1`, read only by the dev
// server these specs run: src/app/shellSwitch.ts). On every phone project, in light and dark, at the normal text size and the
// larger ones, and at 360 and 375 pixels wide: nothing may be cut, run past the screen's edge, or scroll sideways, and every
// control is at least 44 points. The sheet and the overlay are drawn outside the page's `main`, which e2e/layout.ts measures,
// so they are measured here, element by element. Search's practice requests hold Thai, so Thai at the large text size is
// measured too. `MANUT_SETTINGS_SHOTS=<folder>` saves a picture of each place, for a person to look at.

async function scaleText(page: Page, factor: number): Promise<void> {
  await page.evaluate((f) => document.documentElement.style.setProperty("--ui-scale", String(f)), factor);
  await setTextScale(page, factor);
}

/// What is wrong inside the dialog `root` on a `screen`-wide screen: a box past either edge, text cut off by its box, the page
/// scrolling sideways, a press smaller than 44 points. Read in the page, in CSS pixels.
async function dialogProblems(page: Page, root: string, screen: number): Promise<string[]> {
  return page.evaluate(
    ({ root, screen }) => {
      const SLACK = 1;
      const problems: string[] = [];
      const dialog = document.querySelector(root);
      if (!dialog) return [`no ${root}`];
      const drawn = (el: Element) => {
        const style = getComputedStyle(el);
        const box = el.getBoundingClientRect();
        return style.display !== "none" && style.visibility !== "hidden" && box.width > 0 && box.height > 0;
      };
      const unread = (el: Element) => el.closest(".vh, .k-vh, [aria-hidden='true']") != null;
      const name = (el: Element) => `<${el.tagName.toLowerCase()}.${String(el.className).split(/\s+/).join(".")}> "${(el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40)}"`;
      if (document.documentElement.scrollWidth > screen + SLACK) problems.push(`The page scrolls sideways: ${document.documentElement.scrollWidth}px on a ${screen}px screen.`);
      for (const el of [dialog, ...Array.from(dialog.querySelectorAll("*"))]) {
        if (unread(el) || !drawn(el)) continue;
        const box = el.getBoundingClientRect();
        if (box.right > screen + SLACK) problems.push(`${name(el)} ends at ${Math.round(box.right)}px`);
        if (box.left < -SLACK) problems.push(`${name(el)} starts at ${Math.round(box.left)}px`);
        const style = getComputedStyle(el);
        const clips = style.overflowX !== "visible" || style.overflowY !== "visible";
        // The sheet's and the results' own scrollers are meant to scroll up and down; sideways they never may.
        if (clips && el.scrollWidth > el.clientWidth + SLACK) problems.push(`${name(el)} is cut sideways (${el.scrollWidth} in ${el.clientWidth})`);
        const scrolls = el.matches(".pm-scroll, .pm-results");
        if (clips && !scrolls && el.scrollHeight > el.clientHeight + SLACK) problems.push(`${name(el)} is cut at the foot (${el.scrollHeight} in ${el.clientHeight})`);
        // The kit's switch is drawn 28 tall; its press area is made 44 by a pseudo-element (settings.css), which has no box here.
        if (el.matches("button:not([role=switch]), input, [role=radio]") && box.height < 43.5) problems.push(`${name(el)} is ${Math.round(box.height)}px tall`);
      }
      return problems;
    },
    { root, screen },
  );
}

const EMAIL = "noi@khaosoi.example";
const CODE = "123456";
const shots = process.env.MANUT_SETTINGS_SHOTS;

async function signIn(page: Page): Promise<void> {
  await page.goto("/app/?shell=1");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByRole("button", { name: "Send code", exact: true }).tap();
  await page.getByLabel("6-digit code").fill(CODE);
  await page.getByRole("heading", { name: /^Good (morning|afternoon|evening), Fon$/ }).waitFor();
  await page.getByTestId("shell-tab-more").tap();
  await page.getByTestId("more-settings").waitFor();
}

const slug = (info: { project: { name: string } }, ...parts: (string | number)[]) => `${shots}/${[info.project.name, ...parts].join("-").replace(/[^\w%-]+/g, "_")}.png`;

for (const scheme of ["light", "dark"] as const) {
  test.describe(`Settings and Search, ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    test("Settings holds at every text size and shows the rows that work on the web", async ({ page }, info) => {
      await signIn(page);
      await page.getByTestId("more-settings").tap();
      await page.getByTestId("settings-sheet").waitFor();
      // the sheet has come up before it is measured (reduced motion in these runs, so it is there at once)
      await expect(page.getByTestId("settings-sheet")).toHaveAttribute("data-open", "true");
      await expect(page.getByTestId("settings-person")).toContainText("Fon");
      await expect(page.getByTestId("settings-storage")).toContainText("kept in memory only");
      await expect(page.getByTestId("settings-out")).toBeVisible();
      const screen = page.viewportSize()?.width ?? 0;
      expect(screen).toBeGreaterThan(0);
      if (shots) await page.screenshot({ path: slug(info, "settings", scheme, "100%") });
      for (const scale of TEXT_SCALES) {
        await scaleText(page, scale);
        expect.soft(await dialogProblems(page, "[data-testid=settings-sheet]", screen), `Settings at ${percent(scale)} text on a ${screen}px screen`).toEqual([]);
        if (shots && scale === 1.5) await page.screenshot({ path: slug(info, "settings", scheme, "150%") });
      }
    });

    test("the version shows under the info button, and Settings closes from its close button", async ({ page }) => {
      await signIn(page);
      await page.getByTestId("more-settings").tap();
      await page.getByTestId("settings-about").tap();
      await expect(page.getByTestId("settings-version")).toHaveText("Version 0.1.0");
      await page.getByTestId("settings-close").tap();
      await expect(page.getByTestId("settings-sheet")).toHaveCount(0);
    });

    test("Search holds at every text size, with the keyboard's field focused and the pill beside its close button", async ({ page }, info) => {
      await signIn(page);
      await page.getByTestId("more-search").tap();
      await page.getByTestId("search-overlay").waitFor();
      await expect(page.getByTestId("search-input")).toBeFocused();
      await expect(page.getByTestId("search-empty")).toBeVisible();
      const screen = page.viewportSize()?.width ?? 0;
      // the pill sits above the screen's foot with its close button on the same line
      const field = await page.locator(".pm-field").boundingBox();
      const close = await page.getByTestId("search-close").boundingBox();
      expect(field && close && Math.abs(field.y + field.height / 2 - (close.y + close.height / 2)) < 6).toBe(true);
      if (shots) await page.screenshot({ path: slug(info, "search-empty", scheme) });
      for (const scale of TEXT_SCALES) {
        await scaleText(page, scale);
        expect.soft(await dialogProblems(page, "[data-testid=search-overlay]", screen), `Search at ${percent(scale)} text on a ${screen}px screen`).toEqual([]);
      }
    });

    test("Search finds what waits, masks nothing it should show, and opens Needs you", async ({ page }, info) => {
      await signIn(page);
      await page.getByTestId("more-search").tap();
      await page.getByTestId("search-input").fill("ขออภัย");
      const waiting = page.getByTestId("search-waiting");
      await expect(waiting).toBeVisible();
      await expect(waiting).toContainText("ขออภัยที่ส่งงานล่าช้านะคะ");
      const screen = page.viewportSize()?.width ?? 0;
      await scaleText(page, 1);
      await scaleText(page, 1.5);
      // Thai at the large text size: the words are drawn whole, and nothing runs past the screen
      expect.soft(await dialogProblems(page, "[data-testid=search-overlay]", screen), `Thai results at 150% text on a ${screen}px screen`).toEqual([]);
      const cut = await waiting.locator(".pm-hint").first().evaluate((el) => el.scrollHeight - el.clientHeight > 1 || el.scrollWidth - el.clientWidth > 1);
      expect(cut).toBe(false);
      if (shots) await page.screenshot({ path: slug(info, "search-thai", scheme, "150%") });
      await waiting.getByRole("button").first().tap();
      await expect(page.getByTestId("search-overlay")).toHaveCount(0);
      expect(new URL(page.url()).hash).toBe("#needs");
    });
  });
}

for (const width of [360, 375]) {
  test(`Settings and Search fit a ${width}px screen at the largest text size`, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 });
    await signIn(page);
    await page.getByTestId("more-settings").tap();
    await page.getByTestId("settings-sheet").waitFor();
    await scaleText(page, 1);
    await scaleText(page, 1.5);
    expect(await dialogProblems(page, "[data-testid=settings-sheet]", width)).toEqual([]);
    await page.getByTestId("settings-close").tap();
    await page.getByTestId("more-search").tap();
    await page.getByTestId("search-input").fill("ขออภัย");
    await page.getByTestId("search-waiting").waitFor();
    expect(await dialogProblems(page, "[data-testid=search-overlay]", width)).toEqual([]);
  });
}

test("without the shell's switch, /app/ has no Settings or Search", async ({ page }) => {
  await page.goto("/app/");
  await page.getByLabel("Email").waitFor();
  await expect(page.getByTestId("more-settings")).toHaveCount(0);
  await expect(page.getByTestId("more-search")).toHaveCount(0);
});

test("Practice and a default session write nothing to localStorage or sessionStorage while Settings and Search are used", async ({ page }) => {
  await signIn(page);
  await page.getByTestId("more-settings").tap();
  await page.getByTestId("settings-about").tap();
  await page.getByTestId("settings-close").tap();
  await page.getByTestId("more-search").tap();
  await page.getByTestId("search-input").fill("ขออภัย");
  const stored = await page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage) }));
  expect(stored).toEqual({ local: [], session: [] });
});
