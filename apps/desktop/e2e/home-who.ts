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

/** Nam's chat is made, and Nam is paused before the words come, which were sent with the key that stays on Home. Home says that they did not go,
 *  with a reason that is not cut in the smallest window, and Open leads to them, from where they can go again. */
export async function notTaken(page: Page): Promise<void> {
  const words = "Tell Ploy her order is on its way and will be with her by Tuesday";
  await page.setViewportSize({ width: 900, height: 600 });
  await page.evaluate(async () => {
    const { getStore } = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
      getStore(): { actions: { newThread(...a: unknown[]): Promise<string | null>; teamPause(): Promise<unknown> } };
    };
    const { actions } = getStore();
    const make = actions.newThread;
    actions.newThread = async (...a) => {
      const made = await make(...a);
      await actions.teamPause();
      return made;
    };
  });
  await homeAsk(page).fill(words);
  await chip(page).click();
  await row(page, "Nam").click();
  await homeAsk(page).press("ControlOrMeta+Enter");
  const line = page.getByTestId("home-started");
  await expect(line).toHaveAttribute("role", "alert");
  await expect(line).toContainText("Didn't send · The team is paused. Resume everyone first. · Tell Ploy her order is on its way");
  const drawn = await line.evaluate((el) => {
    const says = el.querySelector(".grow")!;
    const danger = document.createElement("i");
    danger.style.color = "var(--aui-danger)";
    el.append(danger);
    const red = getComputedStyle(danger).color;
    danger.remove();
    const wraps = says.getBoundingClientRect().height > 1.5 * parseFloat(getComputedStyle(says).lineHeight);
    return { cut: says.scrollWidth > says.clientWidth, wraps, red: getComputedStyle(el).color === red };
  });
  expect(drawn).toEqual({ cut: false, wraps: true, red: true });
  await expect(homeAsk(page)).toHaveValue("");
  await page.getByTestId("home-started-open").click();
  const chat = page.getByTestId("thread-chat");
  await expect(chat.getByTestId("bubble-user")).toHaveCount(1);
  await expect(chat.getByTestId("bubble-error")).toContainText("The team is paused");
  await chat.getByTestId("bubble-retry").click();
  await expect(chat.getByTestId("composer")).toHaveValue(words);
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
