// Who gets what is typed on Home (item 382b, src/pages/WhoGets.tsx), as home-who.spec.ts walks it in Chromium and home-who-webkit.spec.ts in
// WebKit, the engine of the macOS window. What is checked here needs a browser that lays the bar out and moves the focus. Who is listed, and
// where the words go for each, are src/pages/home.test.ts's and WhoGets.test.tsx's.
import { expect, type Page } from "@playwright/test";
import { homeAsk } from "./start";

export const chip = (page: Page) => page.getByTestId("nc-to");
export const menu = (page: Page) => page.getByTestId("nc-to-menu");
export const row = (page: Page, name: string) => menu(page).getByRole("menuitemradio", { name, exact: true });

/** The words first and then whom they are for, from the keyboard alone: they wait in the box, go to the one picked, and open their chat. */
export async function wordsThenWho(page: Page): Promise<void> {
  await homeAsk(page).fill("Tell Ploy her order is on its way");
  await chip(page).focus();
  await page.keyboard.press("ArrowDown");
  // it opens on the one it is
  await expect(row(page, "Manut")).toBeFocused();
  await expect(row(page, "Manut")).toHaveAttribute("aria-checked", "true");
  // Escape changes nothing, and the keyboard is where it was
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(chip(page)).toBeFocused();
  await expect(chip(page)).toHaveText("To Manut");
  await page.keyboard.press("Enter");
  await page.keyboard.press("n");
  await expect(row(page, "Nam")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(chip(page)).toHaveText("To Nam");
  await sendTheWords(page);
}

/** The same with the mouse, which in WebKit leaves what it pressed without the focus. */
export async function whoByMouse(page: Page): Promise<void> {
  await homeAsk(page).fill("Tell Ploy her order is on its way");
  await chip(page).click();
  await row(page, "Nam").click();
  await expect(chip(page)).toHaveText("To Nam");
  await sendTheWords(page);
}

/** The cursor is back in the words, so Enter is the next key. */
async function sendTheWords(page: Page): Promise<void> {
  await expect(homeAsk(page)).toBeFocused();
  await expect(homeAsk(page)).toHaveValue("Tell Ploy her order is on its way");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("thread-chat")).toBeVisible();
  await expect(page.getByTestId("bubble-user").first()).toContainText("Tell Ploy her order is on its way");
}

/** What of the box's bar stands over something else or runs out of the box, and what of the open menu runs out of the window. */
export async function outOfPlace(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const wrong: string[] = [];
    const at = (el: Element) => el.getBoundingClientRect();
    const name = (el: Element) => el.getAttribute("data-testid") ?? el.className;
    const box = at(document.querySelector('[data-testid="composer-box"]')!);
    const parts = [...document.querySelectorAll('[data-testid="home-box"] .composer-row :is(button, .bx-to)')].filter((el) => !el.closest('[role="menu"]') && at(el).width > 0);
    for (const [i, a] of parts.entries()) {
      const r = at(a);
      if (r.left < box.left || r.right > box.right || r.bottom > box.bottom) wrong.push(`${name(a)} runs out of the box`);
      for (const b of parts.slice(i + 1)) {
        const o = at(b);
        if (r.left < o.right - 0.5 && o.left < r.right - 0.5 && r.top < o.bottom - 0.5 && o.top < r.bottom - 0.5) wrong.push(`${name(a)} stands over ${name(b)}`);
      }
    }
    const open = document.querySelector('[data-testid="nc-to-menu"]');
    if (open) {
      const r = at(open);
      if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) wrong.push("the menu runs out of the window");
    }
    return wrong;
  });
}
