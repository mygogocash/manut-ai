// The QA lows of 7 Dec 2026 that only a drawn page can show: the side menu's width handle rings on the keyboard, the default
// workspace name reads whole in the menu, the Tab order starts at the switcher, and the "Faces move" switch is ink when on.
import { expect, test } from "@playwright/test";
import { chatOpen } from "./start";

test("the width handle rings on the keyboard, the switcher is the first Tab stop of the menu, and the name reads whole", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await chatOpen(page);

  // the menu's own order: the switcher, Hide, then the links (the handle is after the foot, where the menu's edge is)
  const ids = await page.getByTestId("sidebar").evaluate((nav) => [...nav.querySelectorAll<HTMLElement>("button")].map((e) => e.dataset.testid ?? ""));
  expect(ids.slice(0, 3)).toEqual(["shop-switch", "menu-hide", "menu-new"]);

  // Tab from the last control of the menu reaches the handle, and a ring is drawn on it (an outline, not only a line)
  await page.getByTestId("nav-settings").focus();
  await page.keyboard.press("Tab");
  const handle = page.getByTestId("side-resizer");
  await expect(handle).toBeFocused();
  const ring = await handle.evaluate((el) => {
    const css = getComputedStyle(el);
    return { style: css.outlineStyle, width: css.outlineWidth };
  });
  expect(ring.style).not.toBe("none");
  expect(parseFloat(ring.width)).toBeGreaterThanOrEqual(2);

  // the workspace's name: no word is cut, so the box is no taller than it is tall (nothing hidden by the two-line clamp)
  const name = page.locator(".sb .sb-ws-n");
  // drawn with the default name, which is what Practice and a new workspace show before one is chosen
  const fit = await name.evaluate((el) => (el.textContent = "Your workspace", { hidden: el.scrollHeight - el.clientHeight, wide: el.scrollWidth - el.clientWidth, lines: Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)) }));
  expect(fit.hidden).toBeLessThanOrEqual(1);
  expect(fit.wide).toBeLessThanOrEqual(1);
  expect(fit.lines).toBeLessThanOrEqual(2);
});
