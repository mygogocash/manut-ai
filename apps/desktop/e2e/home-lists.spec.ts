// Home's Needs you and At work now (item 382c; docs/design/team-first, step 3): one line on what each is, one button that opens it, and no
// answer given there. home-lists-webkit.spec.ts walks the same in the engine of the macOS window.
import { expect, test } from "@playwright/test";
import { aYesIsGivenOnTheCard, asks, tell, theKeyboardGoesOn, watchOpensTheWork, works } from "./home-lists";
import { inLanguage, LANGS, openHome, PRACTICE, type Lang } from "./home-news";
import { resetMock } from "./resetMock";

test.describe("over the person's own connection", () => {
  test.beforeEach(resetMock);
  test.afterAll(resetMock);

  test("a long reply that waits is read on its card before the yes, and nothing on Home answers it", async ({ page }) => {
    await aYesIsGivenOnTheCard(page);
  });
});

test.describe("in Practice", () => {
  test.use({ storageState: PRACTICE });

  test("Watch opens the job beside Home, or the chat the turn runs in, and the keyboard comes back to the row", async ({ page }) => {
    await watchOpensTheWork(page);
  });

  test("the keyboard goes on to the next row when its own is over, and to the sentence after the last", async ({ page }) => {
    await theKeyboardGoesOn(page);
  });

  test("in the smallest window, in each language, a long line keeps to two and clear of its button", async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 600 });
    await openHome(page);
    const long = "Checking every invoice of November against the bank statement, one line at a time, and marking the ones that do not match so that they can be asked about";
    await tell(page, asks("nam", long), { ...asks("kit", ""), kind: undefined, command: `node scripts/check.mjs ${"--only=a-very-long-name-with-no-space-in-it ".repeat(12)}` }, ...works("ton", long));
    await expect(page.getByTestId("home-need")).toHaveCount(2);
    await expect(page.getByTestId("home-worker").filter({ hasText: "Checking every invoice" })).toHaveCount(1);
    const looks = new Set<string>();
    for (const lang of Object.keys(LANGS) as Lang[]) {
      await inLanguage(page, lang);
      looks.add(await page.getByTestId("home-need").first().locator(".btn").innerText());
      const wrong = await page.evaluate(() => {
        const out: string[] = [];
        const page = document.querySelector<HTMLElement>('[data-testid="page-home"]')!;
        if (page.querySelector<HTMLElement>(".mpage-body")!.scrollWidth > page.clientWidth) out.push("the page is wider than the window");
        for (const row of page.querySelectorAll<HTMLElement>(".hrow")) {
          const [words, says, button] = [".grow", ".hsay", ".btn"].map((s) => row.querySelector<HTMLElement>(s)!);
          const name = says.textContent!.slice(0, 24);
          const line = parseFloat(getComputedStyle(says).lineHeight) || parseFloat(getComputedStyle(says).fontSize) * 1.5;
          if (says.getBoundingClientRect().height > line * 2 + 2) out.push(`${name}: ${says.getBoundingClientRect().height} tall, a line is ${line}`);
          if (words.getBoundingClientRect().right > button.getBoundingClientRect().left) out.push(`${name}: the words run under the button`);
          if (button.getBoundingClientRect().right > row.getBoundingClientRect().right) out.push(`${name}: the button sticks out`);
          if (button.scrollWidth > button.clientWidth) out.push(`${name}: the button's own word is cut`);
        }
        return out;
      });
      expect(wrong, lang).toEqual([]);
    }
    // each language was measured in its own words
    expect(looks.size).toBe(Object.keys(LANGS).length);
  });
});
