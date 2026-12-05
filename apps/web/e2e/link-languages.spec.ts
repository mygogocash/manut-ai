import { expect, test } from "./fixtures";
import { findProblems, percent, setTextScale, TEXT_SCALES } from "./layout";
import { STATES } from "./states";

// The link pages in Thai, Japanese, Korean and Chinese (item 331), on every phone, at the normal text size and at larger
// ones, by the same checks the English states get (layout.ts). A page that holds in English can still break in another
// language: Thai has no spaces between its words, and a label that is longer in Korean wraps inside a 44px button. The page
// takes its language from the browser's language list, which each test sets before the page loads, and a test fails if
// the page did not take it, so a run that quietly measured English again cannot pass.
//
// The pages are the ones a link opens as a finished card. A state with a step has the step written with English button
// names (states.ts), so those are measured in English only; the join page's first screen needs no step to be a card. Its
// endings, and every other page's words, are rendered in each language by test/linkLanguages.test.tsx. One colour scheme is
// measured: colour moves no box, and the screenshots in the item's report cover dark.

const LANGUAGES = [
  { name: "Thai", tag: "th-TH", lang: "th" },
  { name: "Japanese", tag: "ja-JP", lang: "ja" },
  { name: "Korean", tag: "ko-KR", lang: "ko" },
  { name: "Chinese", tag: "zh-CN", lang: "zh-CN" },
] as const;

type Opened = { page: string; name: string; path: string };

// A card that is still loading has a skeleton and no heading, which is what these tests wait for, so it is left out.
const PAGES: Opened[] = [
  ...STATES.filter((state) => state.page !== "app" && !state.reach && !/loading/.test(state.name)),
  { page: "join", name: "an invite asks the person to sign in", path: "/join/demo-join" },
];

for (const language of LANGUAGES) {
  test.describe(language.name, () => {
    test.use({ locale: language.tag });

    for (const state of PAGES) {
      test(`${state.page} page: ${state.name}`, async ({ page }) => {
        // `locale` gives the browser its language list in both engines; this says it the same way for the page's own read
        // of it, as a phone set to this one language would.
        await page.addInitScript((tag) => {
          Object.defineProperty(Navigator.prototype, "languages", { get: () => [tag], configurable: true });
        }, language.tag);
        await page.goto(state.path);
        await expect(page.locator("main h1")).toBeVisible();
        await expect(page.locator("html"), "the page took the browser's language").toHaveAttribute("lang", language.lang);
        // The phone's screen width, from the project: a page that is too wide widens the width it reports (layout.ts).
        const screen = page.viewportSize()?.width ?? 0;
        expect(screen).toBeGreaterThan(0);
        for (const scale of TEXT_SCALES) {
          await setTextScale(page, scale);
          expect.soft(await findProblems(page, screen), `${language.name} at ${percent(scale)} text on a ${screen}px screen`).toEqual([]);
        }
      });
    }
  });
}
