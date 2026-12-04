// Pictures of the Settings window (item 326), taken only with SETTINGS_SHOTS=<dir>: each page of it in light and dark, the developer
// pages' entry opened, the window in a narrow app, and the shorter list a person gets at a shop they only help at. What the window
// does is held by settings-window.spec.ts and by each page's own spec; this file only looks, so a page that draws wrong is seen by a
// person opening the picture. Without SETTINGS_SHOTS every test here is skipped (a picture that is not kept is not a check).
//
// Two runtimes are drawn: the suite's stand-in bridge has the team (Kami), the app's updates, its phone and its machines; Practice,
// the app's own runtime (`__MANUT_IN_PROCESS__`, as people.spec.ts starts it), has the shop's people, its permission and the second
// shop the person only helps at.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { chatOpen, openHood } from "./start";

const SHOTS = process.env.SETTINGS_SHOTS;
const PORT = Number(process.env.MANUT_PORT || 5307);
const THEMES = ["light", "dark"] as const;
type Theme = (typeof THEMES)[number];

/** The pages of the owner's window the stand-in bridge has, as the list names them: the test id of an entry and of its page carries the
 *  id with a `:` made a `-`. */
const BRIDGE_PAGES = ["general", "appearance", "shortcuts", "voice", "bots", "bot-kami", "updates", "remote", "machines"] as const;
/** The Shop group's pages only Practice has. */
const PRACTICE_PAGES = ["people", "consent"] as const;

/** A picture of the whole screen with the window on it, after the window's and the page's short Rise has ended. */
async function shot(page: Page, name: string) {
  mkdirSync(SHOTS!, { recursive: true });
  await page.mouse.move(2, 2);
  await page.waitForTimeout(900);
  await page.screenshot({ path: join(SHOTS!, `${name}.png`) });
}

const keepTheme = (page: Page, theme: Theme) => page.addInitScript((t) => localStorage.setItem("manut.theme", t), theme);

async function openPages(page: Page, ids: readonly string[], theme: Theme) {
  for (const id of ids) {
    await page.getByTestId(`settings-nav-${id}`).click();
    await expect(page.getByTestId(`settings-page-${id}`)).toBeVisible();
    await shot(page, `${id}-${theme}`);
  }
}

for (const theme of THEMES) {
  test(`every page of the owner's window the stand-in bridge has, and a developer page (${theme})`, async ({ page }) => {
    test.skip(!SHOTS, "SETTINGS_SHOTS=<dir> keeps the pictures");
    test.setTimeout(120_000);
    await keepTheme(page, theme);
    await page.goto("/");
    await chatOpen(page);
    await page.getByTestId("nav-settings").click();
    await expect(page.getByTestId("settings-window")).toBeVisible();
    await openPages(page, BRIDGE_PAGES, theme);
    // the developer pages wait under one entry; a page of them is drawn in the same window
    await openHood(page);
    await page.getByTestId("settings-nav-terminal").click();
    await expect(page.getByTestId("settings-page-terminal")).toBeVisible();
    await shot(page, `hood-terminal-${theme}`);
  });
}

for (const theme of THEMES) {
  test(`a row that was just changed says Saved by itself (${theme})`, async ({ page }) => {
    test.skip(!SHOTS, "SETTINGS_SHOTS=<dir> keeps the pictures");
    await keepTheme(page, theme);
    await page.goto("/");
    await chatOpen(page);
    await page.getByTestId("nav-settings").click();
    await page.getByTestId("settings-nav-appearance").click();
    await page.getByTestId("bubbles-seg").getByRole("radio", { name: "Solid" }).click();
    // the mark stays for two seconds, longer than the picture takes
    await shot(page, `saved-${theme}`);
  });
}

for (const theme of THEMES) {
  test(`Voice, with the Mac's listening stood in for (${theme})`, async ({ page }) => {
    test.skip(!SHOTS, "SETTINGS_SHOTS=<dir> keeps the pictures");
    await keepTheme(page, theme);
    await page.addInitScript(() => {
      (window as unknown as { __manutVoiceMock: boolean }).__manutVoiceMock = true;
    });
    await page.goto("/");
    await chatOpen(page);
    await page.getByTestId("nav-settings").click();
    await page.getByTestId("settings-nav-voice").click();
    await expect(page.getByTestId("voice-page")).toBeVisible();
    await page.getByTestId("voice-where").getByRole("radio", { name: "Apple when needed" }).click();
    await shot(page, `voice-offered-${theme}`);
  });
}

type StandIn = { version?: string; check?: "hold" | "none"; hold?: boolean; fails?: string };

/** The app's updater stood in for, as update.spec.ts does (no Tauri here): a check that answers as the plan says, and an install that
 *  waits or fails, so the Updates page can be drawn in each state the flow names. */
async function standInUpdater(page: Page, plan: StandIn) {
  await page.addInitScript((plan: StandIn) => {
    const w = window as unknown as Record<string, unknown>;
    let go: () => void = () => {};
    const gate = new Promise<void>((r) => (go = r));
    w.__updGo = () => go();
    w.__manutUpdateHost = {
      check: async () => {
        if (plan.check === "hold") await new Promise<void>(() => {});
        if (plan.check === "none" || !plan.version) return null;
        return {
          version: plan.version,
          install: async (onProgress: (p: { done: number; total: number | null }) => void) => {
            onProgress({ done: 0, total: 1000 });
            onProgress({ done: 600, total: 1000 });
            if (plan.hold) await gate;
            if (plan.fails) throw new Error(plan.fails);
            onProgress({ done: 1000, total: 1000 });
          },
        };
      },
      relaunch: async () => {},
      version: async () => "1.7.2",
    };
  }, plan);
}

/** Press Restart to update and answer its question with yes, as a person does. */
const restartNow = async (page: Page) => {
  await page.getByTestId("update-restart").click();
  await page.getByTestId("update-go").click();
};

/** Each state of the Updates page: what the stand-in does, what the page shows before a person acts (`first`), what they do (`then`) and
 *  the page's own name for the state it ends in (`shows`, its `data-state`). */
const UPDATE_STATES: { name: string; plan: StandIn; first?: string; then?: (page: Page) => Promise<void>; shows: string }[] = [
  { name: "checking", plan: { check: "hold" }, shows: "checking" },
  { name: "current", plan: { check: "none" }, shows: "current" },
  { name: "ready", plan: { version: "1.8.0" }, shows: "ready" },
  { name: "downloading", plan: { version: "1.8.0", hold: true }, first: "ready", then: restartNow, shows: "installing" },
  { name: "failed", plan: { version: "1.8.0", fails: "The signature did not match" }, first: "ready", then: restartNow, shows: "failed" },
  { name: "offline", plan: { check: "none" }, first: "current", then: (page) => page.context().setOffline(true), shows: "offline" },
];

for (const theme of THEMES) {
  for (const state of UPDATE_STATES) {
    test(`Updates, ${state.name} (${theme})`, async ({ page }) => {
      test.skip(!SHOTS, "SETTINGS_SHOTS=<dir> keeps the pictures");
      await keepTheme(page, theme);
      await standInUpdater(page, state.plan);
      await page.goto("/");
      await chatOpen(page);
      await page.getByTestId("nav-settings").click();
      await page.getByTestId("settings-nav-updates").click();
      await expect(page.getByTestId("updates-page")).toBeVisible();
      const status = page.getByTestId("update-status");
      if (state.first) await expect(status).toHaveAttribute("data-state", state.first);
      await state.then?.(page);
      await expect(status).toHaveAttribute("data-state", state.shows);
      await shot(page, `updates-${state.name}-${theme}`);
    });
  }
}

test("a narrow app: the list stacks above the page (light and dark)", async ({ page }) => {
  test.skip(!SHOTS, "SETTINGS_SHOTS=<dir> keeps the pictures");
  for (const theme of THEMES) {
    await page.setViewportSize({ width: 760, height: 800 });
    await keepTheme(page, theme);
    await page.goto("/");
    await chatOpen(page);
    await page.getByTestId("nav-settings").click();
    await expect(page.getByTestId("settings-window")).toBeVisible();
    await shot(page, `narrow-${theme}`);
  }
});

test.describe("in Practice", () => {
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

  for (const theme of THEMES) {
    test(`the shop's own pages, which the owner has (${theme})`, async ({ page }) => {
      test.skip(!SHOTS, "SETTINGS_SHOTS=<dir> keeps the pictures");
      await keepTheme(page, theme);
      await page.goto("/");
      await page.getByTestId("nav-settings").click();
      await expect(page.getByTestId("settings-window")).toBeVisible();
      await openPages(page, PRACTICE_PAGES, theme);
    });

    test(`the shorter window of a person who only helps at a shop (${theme})`, async ({ page }) => {
      test.skip(!SHOTS, "SETTINGS_SHOTS=<dir> keeps the pictures");
      await keepTheme(page, theme);
      await page.goto("/");
      // the shop switch is in the side menu, behind the window: choose the shop the person only helps at, then open Settings
      await page.getByTestId("shop-switch").click();
      await page.getByTestId("shop-menu").getByRole("menuitemradio").nth(1).click();
      await page.getByTestId("nav-settings").click();
      await expect(page.getByTestId("settings-window")).toBeVisible();
      // Permission is the owner's: it is not in this list, greyed or otherwise
      await expect(page.getByTestId("settings-nav-consent")).toHaveCount(0);
      await shot(page, `helper-${theme}`);
      await page.getByTestId("settings-nav-people").click();
      await expect(page.getByTestId("people-only")).toBeVisible();
      await shot(page, `helper-people-${theme}`);
    });
  }
});
