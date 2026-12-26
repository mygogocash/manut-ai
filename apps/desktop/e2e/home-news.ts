// Home's sentence (item 382a), as home-news.spec.ts walks it in Chromium and home-news-webkit.spec.ts in WebKit, the engine of the macOS
// window. What is checked here needs a browser that lays text out and moves the focus: where the lines end, whether the box under the
// sentence stays where it is, and where the keyboard is after a press. What the sentence says is src/pages/teamNews.test.ts's.
import { expect, type Page } from "@playwright/test";
import { homeAsk, homeOpen, startDone } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);

/** A returning person of Practice, whose sample team has work under way (the mock bridge the rest of the suite uses has none). */
export const PRACTICE = {
  cookies: [],
  origins: [
    {
      origin: `http://127.0.0.1:${PORT}`,
      localStorage: [
        { name: "manut.onboarded", value: "1" },
        { name: "manut.notify.quiet", value: "00:00-00:00" },
        { name: "manut.shop", value: JSON.stringify({ person: "Mali", shop: "Baan Dok Mai", kind: "food" }) },
      ],
    },
  ],
};

/** Opens Home at nine in the morning of the computer's own day, in `lang`, with the team read. */
export async function openHome(page: Page, lang = "en"): Promise<void> {
  await page.clock.setFixedTime(new Date(2026, 11, 26, 9, 0));
  await page.addInitScript((l) => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    localStorage.setItem("manut.lang", l);
  }, lang);
  await page.goto("/");
  await homeOpen(page);
  await startDone(page);
}

/** The app's languages, as `<html lang>` names them once the app is in one. */
export const LANGS = { en: "en", th: "th", ja: "ja", ko: "ko", zh: "zh-CN" } as const;
export type Lang = keyof typeof LANGS;

/** Puts the app in `lang` as Settings does, and waits until it is drawn in it. The words of a language are fetched when it is picked, so
 *  i18n's own `setLang` changes nothing for one that was not picked before, and what is measured after it is English still. */
export async function inLanguage(page: Page, lang: Lang): Promise<void> {
  await page.evaluate(async (l) => {
    const { getStore } = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: { setLanguage(l: string): Promise<boolean> } } };
    await getStore().actions.setLanguage(l);
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  }, lang);
  await expect(page.locator("html")).toHaveAttribute("lang", LANGS[lang]);
}

export const say = (page: Page) => page.locator(".nc-say");

/** An ask of each of `bots`, as the runtime tells of one. */
export async function ask(page: Page, ...bots: string[]): Promise<void> {
  await page.evaluate(async (all) => {
    const { getStore } = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { dispatch(a: unknown): void } };
    for (const bot of all)
      getStore().dispatch({
        type: "event",
        now: Date.now(),
        ev: { event: "approval.request", bot, request_id: `news-${bot}`, title: "Reply to a customer", command: "Send on LINE", how: "Send on LINE", choices: ["once", "deny"] },
      });
  }, bots);
}

/** Goes over every width from a narrow window's column to the widest, in every language, and gives each line that ends where no reader would end
 *  it: between a face and the name after it, before a mark that closes, or after one that opens. */
export async function badBreaks(page: Page): Promise<string[]> {
  const wrong: string[] = [];
  const said = new Set<string>();
  for (const lang of Object.keys(LANGS) as Lang[]) {
    await inLanguage(page, lang);
    said.add((await say(page).textContent())!);
    const here = await page.evaluate(() => {
      const box = document.querySelector<HTMLElement>(".nc-say")!;
      const bad = new Set<string>();
      const chars: { node: Text; at: number; char: string }[] = [];
      const texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      for (let n = texts.nextNode() as Text | null; n; n = texts.nextNode() as Text | null) for (let i = 0; i < n.data.length; i += 1) if (n.data[i].trim()) chars.push({ node: n, at: i, char: n.data[i] });
      const range = document.createRange();
      const middle = (c: (typeof chars)[number]) => {
        range.setStart(c.node, c.at);
        range.setEnd(c.node, c.at + 1);
        const r = range.getBoundingClientRect();
        return (r.top + r.bottom) / 2;
      };
      const line = parseFloat(getComputedStyle(box).lineHeight);
      const parted = (a: number, b: number) => Math.abs(middle(chars[a]) - middle(chars[b])) > line / 2;
      const around = (i: number) => chars.slice(Math.max(0, i - 8), i + 8).map((c) => c.char).join("");
      for (let width = 280; width <= 700; width += 4) {
        box.style.width = `${width}px`;
        for (const held of box.querySelectorAll(".nc-held")) if (held.getClientRects().length > 1) bad.add(`a face is parted from ${held.textContent}`);
        chars.forEach((c, i) => {
          if (i > 0 && ".,”。、，」".includes(c.char) && parted(i, i - 1)) bad.add(`a line starts with ${c.char} in ${around(i)}`);
          if (i + 1 < chars.length && "“「".includes(c.char) && parted(i, i + 1)) bad.add(`a line ends with ${c.char} in ${around(i)}`);
        });
      }
      box.style.width = "";
      return [...bad];
    });
    wrong.push(...here.map((what) => `${lang}: ${what}`));
  }
  await inLanguage(page, "en");
  // the sentence was read in each language, and not in one of them five times
  expect(said.size).toBe(Object.keys(LANGS).length);
  return wrong;
}

/** The names, the titles and the counts of the sentence are its ways in, and coming back to Home puts the keyboard on the one that led away. */
export async function eachPartOpens(page: Page): Promise<void> {
  await expect(say(page)).toHaveText("Morning, Mali. Nam and Pim are working. Ton has “A price list” ready. Nothing needs your yes.");
  // the heading is the greeting alone, however the two are drawn
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Morning, Mali.");

  await page.getByTestId("news-member-nam").click();
  await expect(page.getByTestId("page-team")).toBeVisible();
  await expect(page.getByTestId("member-message")).toBeVisible();
  await page.getByTestId("menu-new").click();
  await homeOpen(page);
  await expect(page.getByTestId("news-member-nam")).toBeFocused();

  // a finished draft opens beside Home, and then is news no more: with its title gone, the keyboard goes to the box, as it does whenever
  // what opened the canvas is no longer there (canvas/CanvasPane.tsx)
  await page.getByTestId("news-job").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("canvas-title")).toHaveText("A price list");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("canvas")).toHaveCount(0);
  await expect(say(page)).toHaveText("Morning, Mali. Nam and Pim are working. Nothing needs your yes.");
  await expect(homeAsk(page)).toBeFocused();

  await ask(page, "nam", "pim");
  await expect(page.getByTestId("news-needs")).toHaveText("Two things need your yes.");
  await page.getByTestId("news-needs").click();
  await expect(page.getByTestId("page-needs")).toBeVisible();
  await page.getByTestId("menu-new").click();
  await homeOpen(page);
  await expect(page.getByTestId("news-needs")).toBeFocused();
}

/** The box stays where it is, and keeps the focus and the words in it, while the news above it comes, grows and goes. */
export async function theBoxStays(page: Page): Promise<void> {
  const field = homeAsk(page);
  const top = async () => Math.round((await field.boundingBox())!.y);
  await field.fill("Reply to the three who asked about delivery");
  const was = await top();
  for (const bots of [["ton"], ["nam", "pim"]]) {
    await ask(page, ...bots);
    await expect(page.getByTestId("news-needs")).toBeVisible();
    expect(await top()).toBe(was);
  }
  await expect(page.getByTestId("news-needs")).toHaveText("Three things need your yes.");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Reply to the three who asked about delivery");
}
