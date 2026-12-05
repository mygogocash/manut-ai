// The owner's ask of 27 Nov 2026: the side menu slides and can be sized, and a button hides or shows all of it. Dragging the menu's
// edge sets its width and a double click gives the canvas's back; Hide in its top row hides it and the button at the top left (or
// ⌘⇧S) shows it again; both are kept after a reload. Home's mode, once a menu at the top left, is the strip over the box since
// item 324: drawn only while the team can take both modes, and a choice changes what Home's box asks.
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { usePlatform } from "./term-find-helpers";
import { chatOpen, homeOpen } from "./start";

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
  await expect.poll(() => width(page)).toBe(196);

  // drag the edge 84px to the right: the menu follows, and the width is kept
  const edge = page.getByTestId("side-resizer");
  const box = (await edge.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 84, box.y + 200, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => width(page)).toBe(280);
  await page.reload();
  await chatOpen(page);
  await expect.poll(() => width(page)).toBe(280);

  // Hide: the menu goes, the button at the top left brings it back
  await page.getByTestId("menu-hide").click();
  await expect.poll(() => width(page)).toBe(0);
  await expect(page.getByTestId("side-show")).toBeVisible();
  await page.screenshot({ path: join(SHOTS, "sidebar-hidden.png") });
  await page.getByTestId("side-show").click();
  await expect.poll(() => width(page)).toBe(280);
  await expect(page.getByTestId("side-show")).toHaveCount(0);

  // ⌘⇧S hides and shows it, and a hidden menu stays hidden after a reload
  await page.keyboard.press(`${mod}+Shift+S`);
  await expect.poll(() => width(page)).toBe(0);
  await page.reload();
  await expect(page.getByTestId("side-show")).toBeVisible();
  await expect.poll(() => width(page)).toBe(0);
  await page.keyboard.press(`${mod}+Shift+S`);
  await expect.poll(() => width(page)).toBe(280);

  // a double click on the edge gives the canvas's width back
  await page.getByTestId("side-resizer").dblclick();
  await expect.poll(() => width(page)).toBe(196);
});

test("Home with Chat alone while the team has no Kit: no strip over the box, which says who takes the ask", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto("/");
  await chatOpen(page);
  await page.getByTestId("menu-new").click();
  await expect(page.getByTestId("home-box")).toBeVisible();
  // The mock bridge's team has no Kit, so Make, a conversation with Kit, is not offered (home.ts `offeredModes`), and the strip
  // (item 324, in the place of the old mode menu) is drawn only when there are two choices
  await expect(page.getByTestId("nc-strip")).toHaveCount(0);
  await expect(page.getByTestId("home-mode-pick")).toHaveCount(0);
  await expect(page.getByTestId("home-box").getByTestId("composer")).toHaveAttribute("placeholder", /^Ask .+ anything$/);
});

test("a choice on Home's strip changes what the box asks: Make with Kit beside Chat while the team has Kit", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  // The app's own runtime (Practice), whose team has Kit, starting on Home
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    localStorage.removeItem("manut.resume");
  });
  await page.goto("/");
  await homeOpen(page);
  // two modes since the owner's word of 3 Dec 2026: Chat (the canvas's Chat and Team as one) and Make (its Code), as the strip
  // over the box, a radio group the arrow keys move along (item 324)
  const strip = page.getByTestId("nc-strip");
  const chat = strip.getByRole("radio", { name: /^Chat/ });
  const make = strip.getByRole("radio", { name: /^Make with Kit/ });
  const ask = page.getByTestId("home-box").getByTestId("composer");
  await expect(strip).toHaveAttribute("role", "radiogroup");
  await expect(strip.getByRole("radio")).toHaveCount(2);
  await expect(chat).toHaveAttribute("aria-checked", "true");
  // the lead is Manut (item 320), and the box says so in the flow's words
  await expect(ask).toHaveAttribute("placeholder", "Ask Manut anything");
  await page.screenshot({ path: join(SHOTS, "home-strip.png") });
  await make.click();
  await expect(make).toHaveAttribute("aria-checked", "true");
  await expect(ask).toHaveAttribute("placeholder", "What should Kit make?");
  await page.screenshot({ path: join(SHOTS, "home-strip-make.png") });
  await page.keyboard.press("ArrowLeft");
  await expect(chat).toHaveAttribute("aria-checked", "true");
  await expect(chat).toBeFocused();
  await expect(ask).toHaveAttribute("placeholder", "Ask Manut anything");
});
