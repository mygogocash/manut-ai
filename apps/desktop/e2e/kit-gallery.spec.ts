// The kit's controls as a person sees them (item 321; e2e/kit.html, kit-gallery.tsx): every cell of the board's matrix
// (docs/design/redesign/flows/states.html, "Every control, every state") drawn by the real stylesheet in its state, in
// light and dark, and what only a browser can show: the ring for the keyboard alone, the press, the busy width, the
// toast's time and its pause, the skeleton's 0.2s and 10s, and reduced motion. KIT_SHOTS=<dir> keeps the pictures.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { join } from "node:path";

const SHOTS = process.env.KIT_SHOTS;

/** Forces each matrix cell's state on its control through Chromium's DevTools protocol, so :hover, :focus-visible and
 *  :active come from the stylesheet itself and every cell shows its state at once. */
async function forceStates(page: Page) {
  const wanted = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("[data-force]")].map((cell, i) => {
      const el = cell.querySelectorAll<HTMLElement>("button, input, textarea, a")[Number(cell.dataset.pick ?? 1) - 1];
      if (el) el.dataset.forced = String(i);
      return el ? cell.dataset.force! : "";
    }),
  );
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument", { depth: -1 });
  for (const [i, force] of wanted.entries()) {
    if (!force) continue;
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: `[data-forced="${i}"]` });
    await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: force.split(" ") });
  }
  return wanted.filter(Boolean).length;
}

/** Stops the page's clock just after it has loaded, so a test moves time itself. The installed clock keeps running
 *  until the pause, so the pause is set a second past the time the page reads: a busy machine can take more than a few
 *  milliseconds between the read and the pause, and a pause in the page's past throws. The jump fires only the
 *  page-load skeleton's timers, and the tests that time it start a fresh round first. */
async function pauseClock(page: Page) {
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
}

const cell = (page: Page, row: string, state: string) => page.getByTestId("kit-matrix").locator(`tr[data-row="${row}"] td[data-state="${state}"]`);
const style = (l: Locator, prop: string) => l.evaluate((e, p) => getComputedStyle(e).getPropertyValue(p), prop);

for (const theme of ["light", "dark"] as const) {
  test(`draws every control in every state from the stylesheet, in ${theme}`, async ({ page }) => {
    await page.clock.install();
    await page.setViewportSize({ width: 1240, height: 900 });
    await page.goto(`/e2e/kit.html?theme=${theme}`);
    const matrix = page.getByTestId("kit-matrix");
    // the board's seventeen controls (the two sidebar rows in one, item 323's) and the icon button
    await expect(matrix.locator("tr[data-row]")).toHaveCount(17);
    // hover, focus and pressed on the six buttons, the switch, the checkbox, both chips, the segmented control and the
    // menu item (36); hover and focus on the field, the tab and the link (6); focus on a field with an error (1)
    expect(await forceStates(page)).toBe(43);

    // hover fills a step darker, without moving the control
    const secondary = (s: string) => cell(page, "Secondary button", s).locator("button");
    await expect.poll(() => style(secondary("hover"), "background-color")).not.toBe(await style(secondary("default"), "background-color"));
    // focus: a 2px ring, on the focused cell only
    expect(await style(secondary("focus"), "outline-style")).toBe("solid");
    expect(await style(secondary("focus"), "outline-width")).toBe("2px");
    expect(await style(secondary("default"), "outline-style")).toBe("none");
    // pressed: 97%, the round send 94%; a chip and a tab answer with Hover only (docs/motion.md)
    await expect.poll(() => style(secondary("pressed"), "scale")).toBe("0.97");
    await expect.poll(() => style(cell(page, "Send button", "pressed").locator("button"), "scale")).toBe("0.94");
    expect(await style(cell(page, "Chip", "pressed").locator("button"), "scale")).toBe("none");
    // disabled: 45%, except the primary, which keeps full strength in the band's fill and the second-line words so it reads
    // (QA of 7 Dec); busy: full colour, and as wide as at rest
    expect(await style(cell(page, "Secondary button", "disabled").locator("button"), "opacity")).toBe("0.45");
    const heldPrimary = cell(page, "Primary button", "disabled").locator("button");
    expect(await style(heldPrimary, "opacity")).toBe("1");
    expect(await style(heldPrimary, "background-color")).not.toBe(await style(cell(page, "Primary button", "default").locator("button"), "background-color"));
    expect(await style(heldPrimary, "color")).not.toBe(await style(cell(page, "Primary button", "default").locator("button"), "color"));
    for (const row of ["Primary button", "Secondary button", "Quiet button", "Danger button"]) {
      const width = (s: string) => cell(page, row, s).locator("button").evaluate((e) => e.getBoundingClientRect().width);
      expect(await style(cell(page, row, "loading").locator("button"), "opacity"), row).toBe("1");
      expect(await width("loading"), row).toBe(await width("default"));
    }

    // the loading line, the toasts and the open menu, for the picture
    await pauseClock(page);
    await page.clock.runFor(11_000);
    await expect(page.getByTestId("kit-skeleton").locator(".k-slow")).toBeVisible();
    await page.getByTestId("kit-show-toasts").click();
    await expect(page.getByTestId("kit-toasts").locator(".k-toast")).toHaveCount(3);
    await page.getByTestId("kit-menu").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu", { name: "Chat actions" })).toBeVisible();
    if (SHOTS) {
      // the hover fade, the press and the arrivals take under half a second, and the picture waits for them
      await page.waitForTimeout(600);
      await page.screenshot({ path: join(SHOTS, `kit-${theme}.png`), fullPage: true });
    }
  });
}

test("rings a control for the keyboard only", async ({ page }) => {
  await page.goto("/e2e/kit.html");
  const b = cell(page, "Secondary button", "default").locator("button");
  await b.click();
  expect(await b.evaluate((e) => [document.activeElement === e, getComputedStyle(e).outlineStyle])).toEqual([true, "none"]);
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  expect(await b.evaluate((e) => [document.activeElement === e, getComputedStyle(e).outlineStyle])).toEqual([true, "solid"]);
});

// A held button answers no pointer: under it, it keeps the fill, ink and opacity it has at rest, so its words never sit
// on the page's colour (a held danger button showed white on white in light, CodeRabbit on #470).
test("keeps a held button's look under the pointer, disabled or busy, in every kind", async ({ page }) => {
  await page.goto("/e2e/kit.html?theme=light");
  for (const row of ["Primary button", "Secondary button", "Quiet button", "Danger button"]) {
    for (const state of ["disabled", "loading"]) {
      const b = cell(page, row, state).locator("button");
      const look = () => b.evaluate((e) => [getComputedStyle(e).backgroundColor, getComputedStyle(e).color, getComputedStyle(e).opacity]);
      const rest = await look();
      await b.hover({ force: true });
      // two frames for the pointer to land, then every move on the button (the Hover fade) runs to its end; one cut short
      // rejects its `finished` with an AbortError, and the look read next is what the test checks, so that is not a failure
      await b.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      await b.evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished.catch(() => undefined))));
      expect(await look(), `${row}, ${state}`).toEqual(rest);
    }
  }
});

test("keeps a toast 4 seconds and one with Undo 8, and stops a toast's time while the pointer is on it", async ({ page }) => {
  await page.clock.install();
  await page.goto("/e2e/kit.html");
  await pauseClock(page);
  const toasts = page.getByTestId("kit-toasts").locator(".k-toast");
  // each step lets the page draw what the last one changed before time moves on
  const run = async (...steps: number[]) => {
    for (const ms of steps) await page.clock.runFor(ms);
  };

  await page.getByTestId("kit-show-toasts").click();
  await expect(toasts).toHaveCount(3);
  await run(3_900);
  await expect(toasts).toHaveCount(3);
  await run(200, 200, 200);
  await expect(toasts).toHaveCount(1);
  await expect(toasts.first()).toContainText("Removed");
  await run(4_000, 200, 200);
  await expect(toasts).toHaveCount(0);

  // the first, held under the pointer, outlasts the two after it, then goes on from where it stopped
  await page.getByTestId("kit-show-toasts").click();
  await expect(toasts).toHaveCount(3);
  await run(1_000);
  await toasts.first().hover();
  await run(10_000, 200, 200);
  await expect(toasts).toHaveCount(1);
  await page.mouse.move(0, 0);
  await run(2_900);
  await expect(toasts).toHaveCount(1);
  await run(200, 200, 200);
  await expect(toasts).toHaveCount(0);
});

test("shows no skeleton for a fast load, the Loading move after 0.2s, and a slow line after ten seconds", async ({ page }) => {
  await page.clock.install();
  await page.goto("/e2e/kit.html");
  await pauseClock(page);
  await page.getByTestId("kit-load-again").click();
  const sk = page.getByTestId("kit-skeleton");
  await page.clock.runFor(150);
  await expect(sk.locator(".k-skel")).toHaveCount(0);
  await page.clock.runFor(100);
  await expect(sk.locator(".k-skel")).toHaveCount(3);
  expect(await style(sk.locator(".k-skel").first(), "animation-name")).toBe("shim");
  await expect(sk.getByRole("status")).toHaveText("");
  await page.clock.runFor(1_000);
  await expect(sk.getByRole("status")).toHaveText("Loading the team.");
  await page.clock.runFor(10_000);
  await expect(sk.locator(".k-slow")).toHaveText("Still loading. You can leave this page.");
});

test("with reduced motion, stands the skeleton still as plain blocks", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/e2e/kit.html");
  const block = page.getByTestId("kit-skeleton").locator(".k-skel").first();
  await expect(block).toBeVisible();
  expect(await style(block, "background-image")).toBe("none");
});

test("opens the menu from the keyboard on its first item, and Escape gives the trigger its focus back", async ({ page }) => {
  await page.goto("/e2e/kit.html");
  const trigger = page.getByTestId("kit-menu");
  await trigger.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu", { name: "Chat actions" });
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  expect(await menu.getByRole("menuitem").allTextContents()).toEqual(["Rename⌘R", "Move to…", "Share", "Delete…"]);
  await page.keyboard.press("ArrowUp");
  await expect(menu.getByRole("menuitem", { name: "Delete…" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
});
