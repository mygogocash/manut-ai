// Home opens with the team's news (item 382a): the greeting runs on into what the team is doing and what needs the person, and each name,
// title and count in it opens its own place. home-news-webkit.spec.ts walks the same in the engine of the macOS window.
// Shots: MANUT_SHOTS=<dir> (home-news-<lang>-<theme>.png).
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { ask, badBreaks, eachPartOpens, openHome, PRACTICE, say, theBoxStays } from "./home-news";
import { homeAsk } from "./start";

const SHOTS = process.env.MANUT_SHOTS || "";

test.use({ storageState: PRACTICE });

test("the greeting runs on into the team's news, and each part of it opens its own place and gives the keyboard back", async ({ page }) => {
  await openHome(page);
  await eachPartOpens(page);
});

test("no line of it parts a face from its name or starts with a stop, whatever the width and the language", async ({ page }) => {
  await openHome(page);
  await ask(page, "kit");
  await expect(page.getByTestId("news-needs")).toBeVisible();
  expect(await badBreaks(page)).toEqual([]);
});

test("the box keeps its place, its words and the focus while the news changes", async ({ page }) => {
  await openHome(page);
  await theBoxStays(page);
});

test("it stands at the box's left edge in both themes, and in Thai", async ({ page }) => {
  for (const [lang, theme] of [
    ["en", "light"],
    ["th", "dark"],
  ] as const) {
    await page.addInitScript((t) => localStorage.setItem("manut.theme", t), theme);
    await openHome(page, lang);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(page.getByTestId("news-member-nam")).toBeVisible();
    const left = async (where: ReturnType<typeof say>) => Math.round((await where.boundingBox())!.x);
    const sentence = await left(say(page));
    expect(await left(page.getByTestId("home-box"))).toBe(sentence);
    expect(await left(page.getByTestId("nc-starter").first())).toBe(sentence);
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, `home-news-${lang}-${theme}.png`), animations: "disabled" });
    }
  }
});

test("the keyboard walks the sentence in reading order, then the box", async ({ page }) => {
  await openHome(page);
  await page.getByTestId("news-member-nam").focus();
  const stops: (string | null)[] = [];
  for (let i = 0; i < 5; i += 1) {
    await page.keyboard.press("Tab");
    stops.push(await page.evaluate(() => document.activeElement?.closest("[data-testid]")?.getAttribute("data-testid") ?? null));
  }
  // between the sentence and the box stands the connection line's one button
  expect(stops).toEqual(["news-member-pim", "news-member-ton", "news-job", "route-act-setup-ai", "composer"]);
  // Space opens as Enter does, and does not scroll the page under it
  await page.getByTestId("news-member-pim").focus();
  await page.keyboard.press("Space");
  await expect(page.getByTestId("page-team")).toBeVisible();
  await expect(homeAsk(page)).toHaveCount(0);
});
