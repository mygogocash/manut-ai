// The owner's ask of 27 Nov 2026: the side menu slides and can be sized, and a button hides or shows all of it. Dragging the menu's
// edge sets its width and a double click gives the canvas's back; Hide in its top row hides it and the button at the top left (or
// ⌘⇧S) shows it again; both are kept after a reload.
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { usePlatform } from "./term-find-helpers";
import { chatOpen } from "./start";

const SHOTS = process.env.SIDEBAR_SHOTS || "test-results";
const width = (page: Page) => page.getByTestId("sidebar").evaluate((el) => Math.round(el.getBoundingClientRect().width));

test("the side menu is sized by its edge, hidden and shown again by its buttons and ⌘⇧S, kept after a reload", async ({ page }) => {
  await usePlatform(page);
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("__side")) {
      sessionStorage.setItem("__side", "1");
      localStorage.removeItem("manut.side.width");
      localStorage.removeItem("manut.side.hidden");
    }
  });
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto("/");
  await chatOpen(page);
  const mac = await page.evaluate(() => /Mac/.test(navigator.platform));
  const mod = mac ? "Meta" : "Control";
  await expect.poll(() => width(page)).toBe(260);

  // drag the edge 40px to the right: the menu follows, and the width is kept
  const edge = page.getByTestId("side-resizer");
  const box = (await edge.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + 200, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => width(page)).toBe(300);
  await page.reload();
  await chatOpen(page);
  await expect.poll(() => width(page)).toBe(300);

  // Hide: the menu goes, the button at the top left brings it back
  await page.getByTestId("menu-hide").click();
  await expect.poll(() => width(page)).toBe(0);
  await expect(page.getByTestId("side-show")).toBeVisible();
  await page.screenshot({ path: join(SHOTS, "sidebar-hidden.png") });
  await page.getByTestId("side-show").click();
  await expect.poll(() => width(page)).toBe(300);
  await expect(page.getByTestId("side-show")).toHaveCount(0);

  // ⌘⇧S hides and shows it, and a hidden menu stays hidden after a reload
  await page.keyboard.press(`${mod}+Shift+S`);
  await expect.poll(() => width(page)).toBe(0);
  await page.reload();
  await expect(page.getByTestId("side-show")).toBeVisible();
  await expect.poll(() => width(page)).toBe(0);
  await page.keyboard.press(`${mod}+Shift+S`);
  await expect.poll(() => width(page)).toBe(300);

  // a double click on the edge gives the canvas's width back
  await page.getByTestId("side-resizer").dblclick();
  await expect.poll(() => width(page)).toBe(260);
});
