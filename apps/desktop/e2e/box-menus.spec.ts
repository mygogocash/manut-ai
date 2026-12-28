// The chat box's two menus, the effort card and the approval menu (the owner, 9 Dec 2026: "still ui bug when select and
// approval"). Each opens at its own chip, starting at the chip's left edge (at its right edge from the row's end, where the team's chats
// have the button that says which AI answers: item 382d) and moved only as far as the window needs, and stays whole inside the window at
// every size: the Popover's `fit` flips it to the side with more room, or caps its height and scrolls inside it. On Home (the box is high
// on the page, the menus open downward) and in a coding chat (upward), at three sizes, in light and dark, and in Japanese, the longest
// language. The button of a team's chat keeps its words while its card is open and does not ask the person to "Select effort".
import { expect, test, type Locator, type Page } from "@playwright/test";
import { homeOpen } from "./start";

const ROOT = "/home/you/code/northlight-portal";
/** The window sizes, in CSS px, and the air a fitted menu keeps from the window's edge (Popover's FIT_MARGIN). */
const SIZES = [
  { w: 1440, h: 900 },
  { w: 1000, h: 700 },
  { w: 800, h: 600 },
] as const;
const MARGIN = 8;
const SCHEMES = ["light", "dark"] as const;
const LANGS = ["en", "ja"] as const;

async function practice(page: Page, lang: string) {
  await page.addInitScript((l) => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    localStorage.removeItem("manut.resume");
    localStorage.setItem("manut.lang", l);
  }, lang);
  await page.goto("/");
  await homeOpen(page);
}

async function lane(page: Page, lang: string) {
  await page.addInitScript(
    ([root, l]) => {
      localStorage.removeItem("manut.kit.projects");
      localStorage.setItem("manut.lang", l!);
      (window as any).__manutBranches = { [root!]: "main" };
    },
    [ROOT, lang] as const,
  );
  await page.goto("/");
  const id = await page.evaluate(async (root) => {
    const s = (window as any).__manutSessions;
    await s.loadAgents();
    const id = s.draft("claude");
    s.setDraft(id, { cwd: root });
    await s.start(id, "/status");
    return id as string;
  }, ROOT);
  await page.evaluate(async (i) => {
    const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: { openSession(id: string): void } } };
    store.getStore().actions.openSession(i);
  }, id);
  await expect(page.getByTestId("session-status")).toBeVisible();
}

type Rect = { left: number; right: number; top: number; bottom: number };
const rectOf = (l: Locator): Promise<Rect> => l.evaluate((e) => {
  const r = e.getBoundingClientRect();
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
});

/** The menu is whole inside the window, opens from its chip's `edge` (or is moved only as far as the window needed), and
 *  every option can be pressed: it is reachable (scrolled to inside the menu if need be) and nothing lies over its middle. */
async function checkMenu(page: Page, pop: Locator, chip: Locator, options: Locator, size: { w: number; h: number }, { none = false, edge = "left" as "left" | "right" } = {}) {
  await expect(pop).toBeVisible();
  // the arrival's short rise has ended
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || (a.effect?.getTiming().iterations ?? 1) === Infinity));
  const p = await rectOf(pop);
  const c = await rectOf(chip);
  expect(p.left, "left").toBeGreaterThanOrEqual(MARGIN - 1);
  expect(p.right, "right").toBeLessThanOrEqual(size.w - MARGIN + 1);
  expect(p.top, "top").toBeGreaterThanOrEqual(0);
  expect(p.bottom, "bottom").toBeLessThanOrEqual(size.h);
  const atChip = Math.abs(p[edge] - c[edge]) <= 8;
  const shifted = Math.abs(p.right - (size.w - MARGIN)) <= 1 || Math.abs(p.left - MARGIN) <= 1;
  expect(atChip || shifted, `${edge} ${p[edge]} vs chip ${c[edge]}`).toBe(true);
  const n = await options.count();
  // Home before a chat has started lists no level to press, and says so (the last test)
  if (none) expect(n).toBe(0);
  else expect(n).toBeGreaterThan(0);
  for (let i = 0; i < n; i++) {
    const o = options.nth(i);
    await o.scrollIntoViewIfNeeded();
    await expect(o).toBeEnabled();
    const hit = await o.evaluate((e) => {
      const r = e.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { ok: !!top && (e === top || e.contains(top)), inside: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth };
    });
    expect(hit, `option ${i}`).toEqual({ ok: true, inside: true });
  }
}

for (const lang of LANGS) {
  for (const scheme of SCHEMES) {
    for (const size of SIZES) {
      const name = `${lang} ${scheme} ${size.w}x${size.h}`;
      test(`Home: the effort card and the approval menu open at their chips and stay inside the window (${name})`, async ({ page }) => {
        await page.setViewportSize({ width: size.w, height: size.h });
        await page.emulateMedia({ colorScheme: scheme });
        await practice(page, lang);
        const box = page.getByTestId("home-box");
        await box.getByTestId("model-pill").click();
        await checkMenu(page, page.getByTestId("model-pop").locator("xpath=ancestor::*[contains(@class,'ui-pop')][1]"), box.getByTestId("model-pill"), page.getByTestId("effort-slider"), size, { none: true, edge: "right" });
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("model-pop")).toHaveCount(0);
        await box.getByTestId("box-approval").click();
        await checkMenu(page, page.getByTestId("box-approval-menu").locator("xpath=ancestor::*[contains(@class,'ui-pop')][1]"), box.getByTestId("box-approval"), page.getByTestId("box-approval-opt"), size);
      });

      test(`A chat: the same, upward from the chips (${name})`, async ({ page }) => {
        await page.setViewportSize({ width: size.w, height: size.h });
        await page.emulateMedia({ colorScheme: scheme });
        await lane(page, lang);
        const box = page.getByTestId("composer-box");
        await box.getByTestId("model-pill").click();
        await checkMenu(page, page.getByTestId("model-pop").locator("xpath=ancestor::*[contains(@class,'ui-pop')][1]"), box.getByTestId("model-pill"), page.getByTestId("effort-slider"), size);
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("model-pop")).toHaveCount(0);
        await box.getByTestId("session-mode").click();
        await checkMenu(page, page.getByTestId("session-mode-menu").locator("xpath=ancestor::*[contains(@class,'ui-pop')][1]"), box.getByTestId("session-mode"), page.getByTestId("session-mode-opt"), size);
      });
    }
  }
}

test("a window resized while the approval menu is open leaves it inside", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await practice(page, "en");
  const box = page.getByTestId("home-box");
  await box.getByTestId("box-approval").click();
  const pop = page.getByTestId("box-approval-menu").locator("xpath=ancestor::*[contains(@class,'ui-pop')][1]");
  await expect(pop).toBeVisible();
  await page.setViewportSize({ width: 800, height: 560 });
  await expect.poll(async () => (await rectOf(pop)).bottom).toBeLessThanOrEqual(560);
  await expect.poll(async () => (await rectOf(pop)).right).toBeLessThanOrEqual(800 - MARGIN + 1);
  await expect.poll(async () => (await rectOf(pop)).top).toBeGreaterThanOrEqual(0);
});

test("Home: the open button keeps its words and the card does not ask to select effort", async ({ page }) => {
  await practice(page, "en");
  const box = page.getByTestId("home-box");
  await expect(box.getByTestId("reasoning-label")).toHaveCount(0);
  await expect(box.getByTestId("model-label")).toHaveText("Any AI");
  await box.getByTestId("model-pill").click();
  await expect(page.getByTestId("model-pop")).toBeVisible();
  await expect(box.getByTestId("model-select")).toHaveCount(0);
  await expect(box.getByTestId("model-label")).toHaveText("Any AI");
  await expect(page.getByTestId("model-pop")).not.toContainText("Select effort");
});
