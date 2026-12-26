// The quiet parts of the message box (item 382d), as quiet-box.spec.ts walks them in Chromium and quiet-box-webkit.spec.ts in WebKit, the
// engine of the macOS window. What is checked here needs a browser that lays the box out, paints it and moves the focus. What the button
// beside Send and its menu say is src/chat/box/aiButton.test.tsx's, and when the line over the box speaks src/chat/RouteStatusBar.test.tsx's.
import { expect, type Locator, type Page } from "@playwright/test";

/** Chooses who answers as Settings › Manut's AI does, from outside the box. */
export async function chooseAi(page: Page, runtime: "auto" | "own" | "sample"): Promise<void> {
  await page.evaluate(async (r) => {
    const ai = (await import(/* @vite-ignore */ "/src/runtime/ownKey.ts" as string)) as { setAiChoice(c: unknown): void };
    ai.setAiChoice({ runtime: r, provider: "openai" });
  }, runtime);
}

/** No line stands over the box, and the place it would stand in takes no room. */
export async function noLine(page: Page): Promise<void> {
  // the place says who answers once the check that starts as a chat opens is over, so nothing is still to come
  await expect(page.getByTestId("route-live")).toContainText("Ready");
  await expect(page.getByTestId("route-status")).toHaveCount(0);
  const place = await page.locator(".rs-wrap").evaluate((el) => {
    const s = getComputedStyle(el);
    return [el.getBoundingClientRect().height, s.marginTop, s.marginBottom];
  });
  expect(place).toEqual([0, "0px", "0px"]);
}

/** The buttons of the box's row, from left to right as they are drawn. */
export async function rowOf(page: Page): Promise<string[]> {
  return page.getByTestId("composer-box").evaluate((box) =>
    [...box.querySelectorAll<HTMLElement>(".composer-row button[data-testid]")]
      .filter((b) => !b.closest(".ui-pop") && b.getBoundingClientRect().width > 0)
      .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
      .map((b) => b.dataset.testid!),
  );
}

/** Whether `chip` is painted with these tokens now ("" for no ground at all). */
export async function painted(chip: Locator, ground: string, ink: string): Promise<{ ground: boolean; ink: boolean }> {
  return chip.evaluate(
    (el, [g, i]) => {
      const probe = document.createElement("i");
      el.parentElement!.append(probe);
      const of = (value: string) => {
        probe.style.color = value;
        return getComputedStyle(probe).color;
      };
      const s = getComputedStyle(el);
      const said = { ground: s.backgroundColor === of(g ? `var(${g})` : "transparent"), ink: s.color === of(`var(${i})`) };
      probe.remove();
      return said;
    },
    [ground, ink] as const,
  );
}

/** What of the open AI menu runs out of the window, and how far its right edge is from its button's. */
export async function menuPlace(page: Page): Promise<{ out: boolean; fromButton: number }> {
  const pop = page.getByTestId("model-pop").locator("xpath=ancestor::*[contains(@class,'ui-pop')][1]");
  await expect(pop).toBeVisible();
  await pop.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => undefined))));
  const button = (await page.getByTestId("model-pill").boundingBox())!;
  return pop.evaluate((el, right) => {
    const r = el.getBoundingClientRect();
    return { out: r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight, fromButton: Math.round(Math.abs(r.right - right)) };
  }, button.x + button.width);
}

/** The menu of the button beside Send: whole inside the window, at the button's own edge, saying who answers and on whose account, and leading
 *  to the setting. */
export async function menuLeadsToSettings(page: Page): Promise<void> {
  const button = page.getByTestId("model-pill");
  await expect(button).toHaveText("Any AI");
  await button.click();
  expect(await menuPlace(page)).toEqual({ out: false, fromButton: 0 });
  await expect(page.getByTestId("model-answers")).toHaveText("Answers via Claude Code");
  await expect(page.getByTestId("model-usage")).toHaveText("Your Claude Code account · cost unknown before sending");
  await page.getByTestId("model-settings").click();
  await expect(page.getByTestId("settings-page-ai")).toBeVisible();
  await expect(page.getByTestId("model-pop")).toHaveCount(0);
  await page.getByTestId("settings-close").click();
  await expect(page.getByTestId("settings-window")).toHaveCount(0);
}

/** The line comes when nothing can answer and goes when something can, also from outside the box: the keyboard goes on from the words when it was
 *  on one of the line's buttons, and stays where it is anywhere else. */
export async function keyboardStays(page: Page): Promise<void> {
  const line = page.getByTestId("route-status");
  const words = page.getByTestId("composer");
  await chooseAi(page, "own");
  await expect(line).toBeVisible();
  await page.getByTestId("route-act-setup-ai").focus();
  await chooseAi(page, "sample");
  await expect(line).toHaveCount(0);
  await expect(words).toBeFocused();

  const ai = page.getByTestId("model-pill");
  await ai.focus();
  await chooseAi(page, "own");
  await expect(line).toBeVisible();
  await chooseAi(page, "sample");
  await expect(line).toHaveCount(0);
  await expect(ai).toBeFocused();
}
