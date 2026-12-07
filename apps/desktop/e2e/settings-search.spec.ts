// Item 167i: search in Settings. One field at the head of Settings' list finds rows on every page, Under the hood's included: the
// list keeps the pages that have a result with a count each, the page shows only the matching rows with the words marked, a banner
// says how many with Clear, and ⌘F in Settings goes to the field and nowhere else. Against the mock bridge, in Practice mode.
// MANUT_SHOTS=<folder> also takes the pictures, dark and light.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { usePlatform } from "./term-find-helpers";
import { chatOpen, settingsFromMenu } from "./start";

const SHOTS = process.env.MANUT_SHOTS || "";

/** The app on Kami's chat, as a returning person who never opened "Under the hood" (its state removed once, before the first
 *  load, so a reload keeps what the page itself writes). */
async function open(page: Page, o: { theme?: "dark" | "light"; hood?: "closed" | "open" } = {}) {
  await usePlatform(page);
  await page.addInitScript(
    ([theme, hood]) => {
      if (sessionStorage.getItem("__search")) return;
      sessionStorage.setItem("__search", "1");
      if (hood === "closed") localStorage.removeItem("manut.settings.hood");
      if (theme) localStorage.setItem("manut.theme", theme);
    },
    [o.theme ?? "", o.hood ?? "closed"],
  );
  await page.goto("/");
  await chatOpen(page);
  return page.evaluate(() => (/Mac/.test(navigator.platform) ? "Meta" : "Control"));
}

async function settings(page: Page) {
  await settingsFromMenu(page);
  await expect(page.getByTestId("settings-view")).toBeVisible();
}

const field = (page: Page) => page.getByTestId("settings-search");
const found = (page: Page) => page.getByTestId("settings-found-text");
const body = (page: Page) => page.locator(".st-body");
/** The rows the page shows: the ones the search kept, drawn and not hidden. */
const rows = (page: Page) => page.locator(".st-body [data-find-row]:visible");
const titles = (page: Page) => page.locator(".st-body [data-find-row]:visible .st-k b").allTextContents();
const marks = (page: Page) => page.locator(".st-body mark.st-mark").allTextContents();
/** The pages in the list with their counts, in order. */
const listed = (page: Page) =>
  page.locator(".st-nav [data-testid^=settings-nav-]").evaluateAll((els) =>
    els.map((el) => [(el as HTMLElement).dataset.testid!.replace("settings-nav-", ""), el.querySelector(".st-count")?.textContent ?? ""] as const),
  );

test("the field heads Settings' list, empty, with no count and no banner, and the list is what it was", async ({ page }) => {
  await open(page);
  await settings(page);
  await expect(field(page)).toBeVisible();
  await expect(field(page)).toHaveAttribute("placeholder", "Search settings");
  await expect(field(page)).toHaveValue("");
  // the person's key for find is named on it, as every button that has a key names it
  await expect(field(page)).toHaveAttribute("title", /^Search settings \((⌘F|Ctrl\+F)\)$/);
  await expect(field(page)).toHaveAttribute("aria-keyshortcuts", /^(Meta|Control)\+F$/);
  await expect(page.getByTestId("settings-search-clear")).toHaveCount(0);
  await expect(page.getByTestId("settings-found")).toHaveCount(0);
  // the field is above General in the list, and no entry of the list is a button more than before
  const [f, g] = await Promise.all([page.getByTestId("settings-search-box").boundingBox(), page.getByTestId("settings-nav-general").boundingBox()]);
  expect(f!.y + f!.height).toBeLessThanOrEqual(g!.y);
  expect(f!.height).toBeGreaterThanOrEqual(40);
  const names = await page.locator(".st-nav button").allTextContents();
  expect(names.slice(0, 5)).toEqual(["General", "Appearance", "Shortcuts", "Manut's AI", "Voice"]);
  expect(names.at(-1)).toBe("Under the hood");
  // no page has a count while nothing is typed, but the team's own
  expect((await listed(page)).filter(([, n]) => n).map(([id]) => id)).toEqual(["bots"]);
});

test("⌘F in Settings goes to the field with its words selected; in a chat it opens the chat's bar instead", async ({ page }) => {
  const mod = await open(page);
  await settings(page);
  await page.keyboard.press(`${mod}+f`);
  await expect(field(page)).toBeFocused();
  await field(page).fill("font");
  // a press on the page's name leaves the field (a press outside the window would close it: item 326)
  await page.getByTestId("settings-title").click();
  await expect(field(page)).not.toBeFocused();
  await page.keyboard.press(`${mod}+f`);
  await expect(field(page)).toBeFocused();
  expect(await field(page).evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([0, 4]);
  // from another field of Settings the key comes to it too
  await page.getByTestId("settings-nav-terminal").click();
  await page.locator(".tm-font").first().focus();
  await page.keyboard.press(`${mod}+f`);
  await expect(field(page)).toBeFocused();
  // back in a chat, the same key opens the chat's bar, and no field of Settings is there to take it
  await page.getByRole("button", { name: "Close settings" }).click();
  await expect(page.getByTestId("settings-view")).toHaveCount(0);
  await page.keyboard.press(`${mod}+f`);
  await expect(page.locator(".cfind")).toBeVisible();
  await expect(field(page)).toHaveCount(0);
});

test("typing finds rows on a page of Under the hood that was closed, opens it, and shows only the matching rows with their words marked", async ({ page }) => {
  await open(page);
  await settings(page);
  await expect(page.getByTestId("settings-hood")).toHaveAttribute("aria-expanded", "false");
  await field(page).fill("font");
  // the hood opens for the page that has a result, and the first page that has one opens by itself: General has none. Appearance's
  // Font row (item 99e) is the first, so the Terminal's two are one click on.
  await expect(page.getByTestId("settings-hood")).toHaveAttribute("aria-expanded", "true");
  expect(await listed(page)).toEqual([["appearance", "1"], ["terminal", "2"]]);
  await expect(page.getByTestId("settings-page-appearance")).toBeVisible();
  expect(await titles(page)).toEqual(["Font"]);
  await page.getByTestId("settings-nav-terminal").click();
  await expect(page.getByTestId("settings-page-terminal")).toBeVisible();
  await expect(page.getByTestId("settings-nav-terminal")).toHaveAttribute("aria-current", "page");
  expect(await titles(page)).toEqual(["Font", "Font size"]);
  expect(await marks(page)).toEqual(["Font", "font", "Font"]);
  await expect(found(page)).toHaveText("3 results for “font”");
  // everything else the page draws is out of sight: the other groups' rows, their headings, the notes and the theme list
  expect(await page.locator(".st-body .st-gh:visible").allTextContents()).toEqual(["Text"]);
  await expect(page.locator(".st-body .st-note:visible")).toHaveCount(0);
  await expect(page.getByTestId("term-cursor")).toHaveCount(0);
  await expect(page.getByTestId("term-themes")).toBeHidden();
  await expect(page.locator(".st-body [data-st-hide]").first()).toBeHidden();
  // the match is a mark, as the page's text, not a change to it
  await expect(page.locator(".st-body mark.st-mark").first()).toHaveCSS("color", /rgb/);
});

test("a count on each page is the number of rows the page then shows", async ({ page }) => {
  await open(page, { hood: "open" });
  await settings(page);
  // Voice, Computer, and MCP and Skills draw a note, not their rows, in a browser (the Mac's shell is what offers or reads them);
  // the other pages are drawn.
  // (Developer's Make your shop rows come only where the app runs in-process, which this spec's websocket runtime does not: no query
  // here is one of their words.)
  const NOT_HERE = new Set(["voice", "computer", "mcp", "bots", "people"]);
  let checked = 0;
  for (const q of ["quiet", "sound", "show", "off", "key", "branch", "list", "folder", "mode", "pull", "switch", "agent"]) {
    await field(page).fill(q);
    await expect(found(page)).toHaveText(/result|No setting/);
    const pages = (await listed(page)).filter(([id]) => !NOT_HERE.has(id));
    for (const [id, n] of pages) {
      await page.getByTestId(`settings-nav-${id}`).click();
      await expect(page.getByTestId(`settings-page-${id}`)).toBeVisible();
      if ((await body(page).getAttribute("data-find")) === "whole") continue;
      // a page that draws some of its rows only with a state (a read that finished, a switch on) is not held to the count
      await page.waitForTimeout(120);
      expect(await rows(page).count(), `${q} on ${id}`).toBe(Number(n));
      checked += 1;
    }
  }
  expect(checked).toBeGreaterThan(8);
});

test("a page found by its name, or by what only its notes say, is shown whole", async ({ page }) => {
  await open(page, { hood: "open" });
  await settings(page);
  await field(page).fill("terminal");
  // General has rows that say terminal, so the person stays on it; the Terminal page is a click away, found whole
  await expect(body(page)).toHaveAttribute("data-find", "rows");
  await page.getByTestId("settings-nav-terminal").click();
  await expect(page.getByTestId("settings-page-terminal")).toBeVisible();
  await expect(body(page)).toHaveAttribute("data-find", "whole");
  // every row of the page, and its theme picker, are there
  await expect(page.getByTestId("term-themes")).toBeVisible();
  expect(await rows(page).count()).toBeGreaterThan(15);
  await expect(page.locator(".st-body .st-gh:visible").first()).toBeVisible();
  // Providers draws lists, not rows: its name finds it, once, with all it has
  await field(page).fill("providers");
  await expect(page.getByTestId("settings-page-providers")).toBeVisible();
  expect((await listed(page)).find(([id]) => id === "providers")).toEqual(["providers", "1"]);
  await expect(page.getByTestId("providers-page")).toBeVisible();
  await expect(page.getByTestId("providers-list")).toBeVisible();
});

test("the Shortcuts page is found by its name, with every key the person can set, and Change still works", async ({ page }) => {
  await open(page);
  await settings(page);
  await field(page).fill("shortcuts");
  await expect(page.getByTestId("settings-page-shortcuts")).toBeVisible();
  // the page's name is the window's title, so the band that only said it again is not drawn (item 326)
  expect(await page.locator(".st-body .st-gh:visible").allTextContents()).toEqual(["Go to", "Chat", "Panels", "Terminals", "Help"]);
  expect(await rows(page).count()).toBeGreaterThan(30);
  await expect(page.getByTestId("keys-find")).toBeVisible();
  // a search shows rows; it changes no setting: the key is as it was and Change waits for keys
  await page.getByTestId("keys-find").getByTestId("keys-change").click();
  await expect(page.getByTestId("keys-wait")).toBeVisible();
  await page.keyboard.press("Escape");
});

test("a search that matches nothing says so, shows no page, and Clear brings everything back where the person was", async ({ page }) => {
  await open(page);
  await settings(page);
  await page.getByTestId("settings-nav-voice").click();
  await field(page).fill("zzzqqq");
  await expect(found(page)).toHaveText("No setting matches “zzzqqq”");
  await expect(page.getByTestId("settings-found")).toHaveAttribute("data-total", "0");
  await expect(page.locator(".st-body .st-page")).toHaveCount(0);
  // no page, no team and no hood in the list: only the field
  await expect(page.locator(".st-nav button:not([data-testid=settings-search-clear])")).toHaveCount(0);
  await page.getByTestId("settings-found-clear").click();
  await expect(field(page)).toHaveValue("");
  await expect(page.getByTestId("settings-found")).toHaveCount(0);
  await expect(page.getByTestId("settings-page-voice")).toBeVisible();
  await expect(page.getByTestId("settings-nav-voice")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("settings-nav-bots")).toBeVisible();
  await expect(page.locator(".st-body [data-st-hide]")).toHaveCount(0);
  expect(await page.locator(".st-body mark").count()).toBe(0);
});

test("Thai text is searched as any other, and shown as typed", async ({ page }) => {
  await open(page);
  await settings(page);
  await field(page).fill("ฟอนต์ ขนาด");
  await expect(found(page)).toHaveText("No setting matches “ฟอนต์ ขนาด”");
  await expect(field(page)).toHaveValue("ฟอนต์ ขนาด");
  // a Thai word inside the name of a team member is not searched (the team is not a page of rows); the field still holds it
  await page.getByTestId("settings-found-clear").click();
  await expect(field(page)).toHaveValue("");
});

test("Esc clears what is typed and keeps the field; Esc on an empty field gives the keyboard back; leaving Settings forgets the search", async ({ page }) => {
  await open(page);
  await settings(page);
  await field(page).focus();
  await field(page).fill("font");
  await expect(page.getByTestId("settings-found")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(field(page)).toHaveValue("");
  await expect(field(page)).toBeFocused();
  await expect(page.getByTestId("settings-found")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(field(page)).not.toBeFocused();
  // the clear button in the field, with its own name
  await field(page).fill("font");
  await expect(page.getByTestId("settings-search-clear")).toHaveAttribute("aria-label", "Clear search");
  await page.getByTestId("settings-search-clear").click();
  await expect(field(page)).toHaveValue("");
  await expect(field(page)).toBeFocused();
  // leaving Settings with a search typed forgets it
  await field(page).fill("font");
  await page.getByRole("button", { name: "Close settings" }).click();
  await expect(page.getByTestId("settings-view")).toHaveCount(0);
  await settings(page);
  await expect(field(page)).toHaveValue("");
  await expect(page.getByTestId("settings-found")).toHaveCount(0);
});

test("searching changes no setting and no kept state: the hood stays as it was left, and nothing is written", async ({ page }) => {
  await open(page);
  await settings(page);
  // what the app keeps about the page it was on (its resume snapshot, its watch marks) moves with time, whatever Settings does
  const kept = () =>
    page.evaluate(() =>
      JSON.stringify(
        Object.entries(localStorage)
          .filter(([k]) => !/^(manut\.resume|manut\.watchSeen|__manut)/.test(k))
          .sort(),
      ),
    );
  const before = await kept();
  await field(page).fill("font");
  await expect(page.getByTestId("settings-hood")).toHaveAttribute("aria-expanded", "true");
  // pressing the hood's entry while a search is on (it says it is not to be pressed) opens and shuts nothing, and keeps nothing for
  // the next visit
  await expect(page.getByTestId("settings-hood")).toHaveAttribute("aria-disabled", "true");
  await page.getByTestId("settings-hood").click({ force: true });
  await expect(page.getByTestId("settings-hood")).toHaveAttribute("aria-expanded", "true");
  expect(await page.evaluate(() => localStorage.getItem("manut.settings.hood"))).toBeNull();
  await field(page).fill("keyboard");
  await field(page).fill("zzz");
  await page.getByTestId("settings-found-clear").click();
  expect(await kept()).toBe(before);
  // the hood is open now only because the search took the person to one of its pages, as a link to one does; what it keeps for
  // the next visit is as it was, which is closed
  await expect(page.getByTestId("settings-page-terminal")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("manut.settings.hood"))).toBeNull();
  await page.getByTestId("settings-nav-general").click();
  await expect(page.getByTestId("settings-hood")).toHaveAttribute("aria-expanded", "true");
});

test("a search shows the page from its top, however far the person had scrolled", async ({ page }) => {
  await open(page);
  await settings(page);
  await body(page).evaluate((el) => (el.scrollTop = 900));
  expect(await body(page).evaluate((el) => el.scrollTop)).toBeGreaterThan(300);
  await field(page).fill("keyboard");
  await expect(found(page)).toBeVisible();
  await expect.poll(() => body(page).evaluate((el) => el.scrollTop)).toBe(0);
});

test("a page opened from the palette while a search is typed is where the person goes: the search gives way", async ({ page }) => {
  const mod = await open(page, { hood: "open" });
  await settings(page);
  await field(page).fill("font size");
  await expect(page.getByTestId("settings-page-terminal")).toBeVisible();
  // (Esc would clear the field, so the key goes to the palette from the field itself)
  await page.keyboard.press(`${mod}+k`);
  await expect(page.getByTestId("palette")).toBeVisible();
  await page.getByTestId("palette-input").fill("Computer");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("palette")).toHaveCount(0);
  await expect(page.getByTestId("settings-page-computer")).toBeVisible();
  await expect(field(page)).toHaveValue("");
  await expect(page.getByTestId("settings-found")).toHaveCount(0);
});

test("at 900 wide the field takes a row of its own above the list that wraps", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 820 });
  await open(page);
  await settings(page);
  const [box, general, nav] = await Promise.all([page.getByTestId("settings-search-box").boundingBox(), page.getByTestId("settings-nav-general").boundingBox(), page.locator(".st-nav").boundingBox()]);
  expect(box!.y + box!.height).toBeLessThanOrEqual(general!.y);
  expect(box!.width).toBeGreaterThan(nav!.width - 60);
  await field(page).fill("font size");
  await expect(page.getByTestId("settings-page-terminal")).toBeVisible();
  const over = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(over).toBe(false);
});

test.describe("shots", () => {
  test.skip(!SHOTS, "MANUT_SHOTS unset");
  test.beforeAll(() => mkdirSync(SHOTS, { recursive: true }));
  for (const theme of ["dark", "light"] as const) {
    test(`settings-search-${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await open(page, { theme });
      await settings(page);
      await page.waitForTimeout(500);
      await page.screenshot({ path: join(SHOTS, `rest-${theme}.png`) });
      for (const [name, q] of [["font", "font"], ["keyboard", "keyboard"], ["terminal", "terminal"], ["none", "zzzqqq"]] as const) {
        await field(page).fill(q);
        await page.waitForTimeout(500);
        await page.screenshot({ path: join(SHOTS, `${name}-${theme}.png`) });
      }
    });
  }
});
