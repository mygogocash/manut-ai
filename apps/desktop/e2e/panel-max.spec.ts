// The side panel maximises IN PLACE: the same panel grows to every pixel right of the sidebar, the chat column folds
// to 0 (still mounted: its draft stays), the sidebar never moves. Restore brings back the exact width the tab had.
// Controls: the tab row's button, a double click on the tab row, ⌘⇧G, Esc; closing the panel restores too. No
// dialog, no second header. Set MANUT_SHOTS=<dir> to also write the panelmax-*.png shots.
// The restore slide's real-click cases are in panel-max.ts and run from the twelve panel-max-slide-*.spec.ts files, so
// that CI's shards, which take whole files, can pack them evenly across every worker (item 180, perf item 12).
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  aimedPair,
  escUntil,
  expectMaxed,
  freeRowPoint,
  isMaxed,
  maxForRound,
  mock,
  mod,
  openPanel,
  panelW,
  presses,
  recordPresses,
  rects,
  settled,
  slideStarted,
} from "./panel-max";
import { chatOpen, openChat } from "./start";

const SHOTS = process.env.MANUT_SHOTS || "";

test.beforeEach(async () => {
  await mock("mock.reset");
});

test("Plans: the tab row's button maximises the panel in place; the sidebar stays; restore returns the exact width and the draft", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPanel(page, "details");
  await page.getByTestId("composer").fill("half-written thought");
  await page.getByTestId("panel-tab-runs").click();
  await settled(page);
  const before = await panelW(page);
  const btn = page.getByTestId("panel-max");
  await expect(btn).toHaveAttribute("title", "Expand");
  await btn.click();
  await expectMaxed(page);
  // one header: the panel's own tab row; no dialog over the chat, no resizer
  await expect(page.locator("[role=dialog]")).toHaveCount(0);
  await expect(page.getByTestId("runs-full")).toHaveCount(0);
  await expect(page.getByTestId("panel-resizer")).toHaveCount(0);
  await expect(btn).toHaveAttribute("title", "Restore");
  await expect(btn).toHaveAttribute("aria-pressed", "true");
  // the chat is still mounted, hidden and inert
  await expect(page.locator(".main")).toHaveAttribute("inert", "");
  await expect(page.getByTestId("composer")).toHaveCount(1);
  // the Plans graph renders at the bigger width: the full drawing with its zoom tools
  await expect(page.getByTestId("run-graph-box")).toHaveClass(/\bmax\b/);
  await expect(page.getByTestId("run-zoom")).toBeVisible();
  // the side menu is visible and clickable: Team, then a member, as the sidebar's rows were
  await expect(page.getByTestId("sidebar")).toBeVisible();
  await openChat(page, "friren");
  await openChat(page, "kami");
  // restore: back to the width it had before, and the draft is still in the composer
  await page.getByTestId("panel-max").click();
  await expect(page.getByTestId("window")).not.toHaveClass(/\bpanel-max\b/);
  await settled(page);
  await expect.poll(() => panelW(page)).toBe(before);
  await expect(page.locator(".main")).not.toHaveAttribute("inert", "");
  await expect(page.getByTestId("composer")).toHaveValue("half-written thought");
  await expect(page.getByTestId("panel-resizer")).toHaveCount(1);
});

test("Ctrl+` while Plans is maximised restores the panel to its width and shows the terminal with the keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPanel(page, "runs");
  const before = await panelW(page);
  await page.getByTestId("panel-max").click();
  await expectMaxed(page);
  await page.keyboard.press("Control+Backquote");
  await expect(page.getByTestId("window")).not.toHaveClass(/\bpanel-max\b/);
  await expect(page.getByTestId("window")).toHaveClass(/\bpanel-open\b/);
  await expect(page.getByTestId("termpanel")).toBeVisible();
  await expect(page.locator(".main")).not.toHaveAttribute("inert", "");
  await settled(page);
  await expect.poll(() => panelW(page)).toBe(before);
  const box = (await page.getByTestId("termpanel").boundingBox())!;
  expect(box.width).toBeGreaterThan(200);
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest('[data-testid="termpanel-terminal"]')))
    .toBe(true);
  // hiding it again leaves the panel at its width (not maximised again)
  await page.keyboard.press("Control+Backquote");
  await expect(page.getByTestId("termpanel")).toBeHidden();
  await expect(page.getByTestId("window")).not.toHaveClass(/\bpanel-max\b/);
});

test("a dragged width comes back exactly after maximise and restore, for Details", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPanel(page, "details");
  const h = (await page.getByTestId("panel-resizer").boundingBox())!;
  await page.mouse.move(h.x + 3, h.y + 200);
  await page.mouse.down();
  await page.mouse.move(h.x + 3 - 77, h.y + 200, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => panelW(page)).toBe(377);
  await page.getByTestId("panel-max").click();
  await expectMaxed(page);
  // maximising saves nothing
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("manut.panelWidth") || "null"))).toEqual({ details: 377 });
  await page.getByTestId("panel-max").click();
  await settled(page);
  await expect.poll(() => panelW(page)).toBe(377);
});

test("⌘⇧G toggles (opening Plans when the panel is closed), Esc restores, double-click on the tab row toggles, closing restores", async ({ page }) => {
  await page.goto("/");
  await chatOpen(page);
  await expect(page.getByTestId("window")).not.toHaveClass(/\bpanel-open\b/);
  const m = await mod(page);
  await page.keyboard.press(`${m}+Shift+G`);
  await expect(page.getByTestId("details-panel")).toHaveAttribute("data-tab", "runs");
  await expectMaxed(page);
  await page.keyboard.press(`${m}+Shift+G`);
  await expect(page.getByTestId("window")).not.toHaveClass(/\bpanel-max\b/);
  await expect(page.getByTestId("window")).toHaveClass(/\bpanel-open\b/);
  // the panel open on another tab: ⌘⇧G maximises that tab
  await page.getByTestId("panel-tab-terminal").click();
  await page.keyboard.press(`${m}+Shift+G`);
  await expect(page.getByTestId("details-panel")).toHaveAttribute("data-tab", "terminal");
  await expectMaxed(page);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("window")).not.toHaveClass(/\bpanel-max\b/);
  await expect(page.getByTestId("window")).toHaveClass(/\bpanel-open\b/);
  // double-click on the free part of the tab row. The class flips at once but the restore slides the row for ~0.2s:
  // the free space is measured once the row has stopped moving, never under a row still in motion (F7)
  await settled(page);
  const row = page.getByTestId("panel-tabs");
  const b = (await row.boundingBox())!;
  const tabsRight = await row.evaluate((e) => Math.max(...[...e.querySelectorAll(".pn-tab")].map((t) => t.getBoundingClientRect().right)));
  await page.mouse.dblclick(tabsRight + 12, b.y + b.height / 2);
  await expectMaxed(page);
  await settled(page);
  await page.mouse.dblclick(tabsRight + 12, b.y + b.height / 2);
  await expect(page.getByTestId("window")).not.toHaveClass(/\bpanel-max\b/);
  // a double click on a tab only picks the tab
  await page.getByTestId("panel-tab-details").dblclick();
  await expect(page.getByTestId("window")).not.toHaveClass(/\bpanel-max\b/);
  // closing the panel restores: it opens again at its own width
  await page.getByTestId("panel-max").click();
  await expectMaxed(page);
  await page.getByRole("button", { name: "Close details" }).click();
  await expect(page.getByTestId("window")).not.toHaveClass(/\bpanel-open\b/);
  await expect(page.getByTestId("window")).not.toHaveClass(/\bpanel-max\b/);
  await page.getByTestId("places").click();
  await expect(page.getByTestId("window")).toHaveClass(/\bpanel-open\b/);
  await expect(page.getByTestId("window")).not.toHaveClass(/\bpanel-max\b/);
});

// Stop moved off Esc (item 99, the lead's review, 99c): a bare Esc is still the key that takes a maximised panel back, and the key
// Stop moved to only stops, so it leaves the panel as it is. The key is seeded the way Settings keeps it (keys.ts, KEYS_KEY).
test("with Stop on another key, Esc still restores a maximised panel and the key Stop moved to does not", async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("__stopkey")) {
      sessionStorage.setItem("__stopkey", "1");
      localStorage.setItem("manut.keys", JSON.stringify({ stop: [/Mac|iPhone|iPad/.test(navigator.platform) ? "Meta+Backslash" : "Ctrl+Backslash"] }));
    }
  });
  await page.goto("/");
  await chatOpen(page);
  const m = await mod(page);
  await page.keyboard.press(`${m}+Shift+G`);
  await expectMaxed(page);
  await page.keyboard.press(`${m}+Backslash`);
  await expectMaxed(page);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("window")).not.toHaveClass(/\bpanel-max\b/);
  await expect(page.getByTestId("window")).toHaveClass(/\bpanel-open\b/);
});

// The restore-slide double-click attack (first press on the row's free space as the slide starts, the row slides
// away before the second) aimed below the header's controls, so the second press lands on the chat header's bare
// background, never a control: still maximises, 10 of 10. Only a round whose first press landed while the slide ran,
// within the row's aim window of the spot last showing the row (freeRowPoint's watch), counts: a loaded runner can deliver
// it later, and a press on the bare header the row left long before is not aimed at the row (sampled again). The window
// counts from the frame the point was read at (freeRowPoint's `seen`), and the read starts the watch in the same round
// trip: with a second call in between, a loaded runner's round trips outlasted the window itself, and a press 200ms after
// the row left read as 90ms aimed (item 245). Fewer round trips between the read and the press also keep more rounds
// inside the window, so the 40 rounds last. The chosen trade-off, next test: a press that lands on a header control (the
// panel button) after the row left is the control's, and that double-click does not toggle.
// The panel's own drag handle is a control too: a 6px strip on its left edge that rides the sliding column and comes to
// rest at the panel's edge. A loaded runner reads the row's free space late, so the spot it aims at is where the handle
// comes to rest, and a press can land on it (CI run 46929000141, rounds 9 and 1: both presses on panel-resizer). That
// press is the handle's, as the header controls' are: the pair must not have toggled, and the round is sampled again.
// The case is about presses during the slide, so it does not wait for the slide to end (item 245).
test("restore-slide double-click whose second press lands on bare header background maximises 10 of 10", async ({ page }) => {
  test.setTimeout(300_000); // up to 40 slide rounds on a slow runner
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPanel(page, "runs");
  await recordPresses(page);
  const y = (await page.getByTestId("panel-tabs").evaluate((e) => e.getBoundingClientRect().bottom)) - 5;
  let maxed = 0;
  for (let i = 0; maxed < 10 && i < 40; i++) {
    await maxForRound(page);
    // what the round's setup pressed is not this round's
    await presses(page);
    await page.keyboard.press("Escape");
    await slideStarted(page);
    const p = await freeRowPoint(page, { watch: true, y });
    expect(p.inRow, `round ${i}: first press on the tab row`).toBe(true);
    await page.mouse.dblclick(p.x, y, { delay: 45 });
    const hits = await presses(page);
    await page.waitForTimeout(400);
    if (hits.some((h) => h.id === "panel-resizer")) {
      expect(await isMaxed(page), `round ${i}: a press on the panel's handle ${JSON.stringify(hits)} is the handle's, no toggle`).toBe(false);
      continue;
    }
    // the first press may already find the row gone, the second the row still there: never a control
    expect(hits.map((h) => h.control), `round ${i}: ${JSON.stringify(hits)}`).toEqual([false, false]);
    if (!aimedPair(hits)) continue;
    expect(await isMaxed(page), `round ${i}: double-click during the slide maximised ${JSON.stringify(hits)}`).toBe(true);
    maxed++;
  }
  expect(maxed).toBe(10);
});

test("trade-off: where the panel button slid over the row's old free space, the button wins and the double-click does not toggle", async ({ page }) => {
  test.setTimeout(90_000); // 10 slide rounds on a slow runner
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPanel(page, "runs");
  await recordPresses(page);
  // the button's place once restored: free tab-row space while maximised
  const p = await page.getByTestId("panel-button").evaluate((e) => {
    const b = e.getBoundingClientRect();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  });
  for (let i = 0; i < 5; i++) {
    await maxForRound(page);
    expect(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('[data-testid="panel-tabs"]'), [p.x, p.y] as const)).toBe(true);
    await escUntil(page, p.x, p.y, "control");
    await presses(page);
    await page.mouse.dblclick(p.x, p.y, { delay: 45 });
    const [first] = await presses(page);
    await page.waitForTimeout(400);
    expect(first.button, `round ${i}: ${JSON.stringify(first)}`).toBe(true);
    expect(await isMaxed(page), `round ${i}: the button won, no toggle`).toBe(false);
    await settled(page);
  }
});

// Where the second press lands on a header control the slide brought under the pointer (the panel button), the control
// wins and the pair does not toggle (the chosen trade-off, above); every other round whose first press landed while
// the slide ran, within the row's aim window (freeRowPoint's watch), maximises, 10 of 10. A loaded runner can deliver the first
// press after the slide ended, or long after the row left the spot, on a tab or the bare header: that is a settled
// press, the tab's or nobody's, not a double click aimed at the row during the slide, and is sampled again. Some rounds land on the button at this point, so the 10 qualifying rounds take up
// to 60.
test("a person's double-click on the tab row during the restore slide still maximises, 10 of 10 (real mouse)", async ({ page }) => {
  test.setTimeout(300_000); // up to 60 slide rounds on a slow runner
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPanel(page, "runs");
  await recordPresses(page);
  let maxed = 0;
  for (let i = 0; maxed < 10 && i < 60; i++) {
    await maxForRound(page);
    // what the round's setup pressed is not this round's
    await presses(page);
    await page.keyboard.press("Escape");
    await slideStarted(page);
    // the free row space under the pointer at the first press; the row slides away before the second
    const p = await freeRowPoint(page, { watch: true });
    expect(p.inRow, `round ${i}: first press on the tab row`).toBe(true);
    await page.mouse.dblclick(p.x, p.y, { delay: 45 });
    const hits = await presses(page);
    await page.waitForTimeout(400);
    if (hits.some((h) => h.control)) {
      expect(await isMaxed(page), `round ${i}: a press on a control ${JSON.stringify(hits)} is the control's`).toBe(false);
      continue;
    }
    if (!aimedPair(hits)) continue;
    expect(await isMaxed(page), `round ${i}: double-click during the slide maximised ${JSON.stringify(hits)}`).toBe(true);
    maxed++;
  }
  expect(maxed).toBe(10);
});

// Restores the maximised panel and holds the slide where `at` ms of it have run: the slide is made 100 s long and paused
// there, so a press on the handle needs no luck with timing. Returns the handle's middle (at a height clear of the tab
// row) and the width the panel is held at.
async function holdRestoreSlide(page: Page, at: number) {
  await maxForRound(page);
  await recordPresses(page);
  await page.evaluate(() => document.documentElement.style.setProperty("--move-press", "100s"));
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.getAnimations().some((a) => a instanceof CSSTransition && a.transitionProperty === "grid-template-columns"), undefined, {
    polling: "raf",
  });
  return page.evaluate((at) => {
    const slide = document.getAnimations().find((a) => a instanceof CSSTransition && a.transitionProperty === "grid-template-columns")!;
    slide.pause();
    slide.currentTime = at;
    // the slide keeps the time it began with; what the release starts afterwards runs at the usual speed
    document.documentElement.style.removeProperty("--move-press");
    const r = document.querySelector('[data-testid="panel-resizer"]')!.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + 300, panel: Math.round(document.querySelector('[data-testid="details"]')!.getBoundingClientRect().width) };
  }, at);
}

// The panel's left edge is its drag handle, and it rides the sliding column while the panel restores, so a press can land
// on it mid-slide (item 245: on a loaded runner the first double-click case above aimed where the handle comes to rest).
// The slide is held half way (the progress 100ms of its 200 has, the handle 26px short of its place). Letting go without a
// move used to save the width the slide had reached (586px for Plans' 560) and keep it for good; it keeps nothing now,
// and the slide finishes at the panel's own width.
test("a press on the panel's edge during the restore slide, let go without a move, saves no width: the panel ends at its own", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPanel(page, "runs");
  const own = await panelW(page);
  const held = await holdRestoreSlide(page, 50_000);
  expect(held.panel, "held mid-slide, wider than the panel's own").toBeGreaterThan(own + 20);
  await page.mouse.move(held.x, held.y);
  await page.mouse.down();
  const [hit] = await presses(page);
  expect(hit, "the press landed on the handle while the slide ran").toMatchObject({ id: "panel-resizer", sliding: true });
  await page.mouse.up();
  await expect.poll(() => panelW(page)).toBe(own);
  expect(await page.evaluate(() => localStorage.getItem("manut.panelWidth")), "no width saved").toBeNull();
});

// A drag holds the panel to the limits (a 1440px window with a 260px side menu allows 260 to 820px), and a restore slide
// just begun is still about 1180px wide. A press on the handle then and a move straight down asks for no width at all,
// and only the limit turns the panel's 900-odd pixels into 820: nobody chose that width, so letting go keeps nothing
// (CodeRabbit on #289). The slide is held 5 s into its 100 s, where the panel is about 1080px wide.
test("a press on the panel's edge while the slide has it wider than a drag allows, moved straight down and let go, saves no width", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPanel(page, "runs");
  const own = await panelW(page);
  const held = await holdRestoreSlide(page, 5_000);
  expect(held.panel, "held wider than the 820px a drag may make the panel").toBeGreaterThan(840);
  await page.mouse.move(held.x, held.y);
  await page.mouse.down();
  const [hit] = await presses(page);
  expect(hit, "the press landed on the handle while the slide ran").toMatchObject({ id: "panel-resizer", sliding: true });
  await page.mouse.move(held.x, held.y + 20);
  await expect.poll(() => panelW(page), { message: "the move held the drag to the limit" }).toBe(820);
  await page.mouse.up();
  await expect.poll(() => panelW(page), { message: "the slide finishes at the panel's own width" }).toBe(own);
  expect(await page.evaluate(() => localStorage.getItem("manut.panelWidth")), "no width saved").toBeNull();
});

// While the handle is dragged the columns follow the pointer at once (app.css .panel-dragging). A maximise or restore
// leaves .panel-maxing, with its 0.2s easing, on the window for 260ms, and it came later at the same weight, so a drag
// that began in that time kept the easing: the held slide crept on instead of stopping where it was pressed (item 245).
test("a drag that starts on the panel's edge while the slide's class is still on has no easing", async ({ page }) => {
  await openPanel(page, "runs");
  const win = page.getByTestId("window");
  const easing = () => win.evaluate((e) => getComputedStyle(e).transitionProperty);
  // what a maximise or restore leaves on the window for 260ms
  await win.evaluate((e) => e.classList.add("panel-maxing"));
  expect(await easing(), "the slide's own easing is on").toBe("grid-template-columns");
  const h = (await page.getByTestId("panel-resizer").boundingBox())!;
  await page.mouse.move(h.x + h.width / 2, h.y + 300);
  await page.mouse.down();
  await expect(win).toHaveClass(/\bpanel-dragging\b/);
  expect(await easing(), "a drag has none").toBe("none");
  await page.mouse.up();
  await expect(win).not.toHaveClass(/\bpanel-dragging\b/);
});

test("tab row: a settled double-click toggles once; one click, or two clicks 800ms apart, never toggles", async ({ page }) => {
  await openPanel(page, "runs");
  const p = await freeRowPoint(page);
  expect(p.moving).toBe(false);
  await page.mouse.dblclick(p.x, p.y);
  await expectMaxed(page);
  await settled(page);
  const q = await freeRowPoint(page);
  await page.mouse.dblclick(q.x, q.y);
  await expect(page.getByTestId("window")).not.toHaveClass(/\bpanel-max\b/);
  await settled(page);
  const r = await freeRowPoint(page);
  await page.mouse.click(r.x, r.y);
  await page.waitForTimeout(600);
  expect(await isMaxed(page)).toBe(false);
  await page.mouse.click(r.x, r.y);
  await page.waitForTimeout(800);
  await page.mouse.click(r.x, r.y);
  await page.waitForTimeout(600);
  expect(await isMaxed(page)).toBe(false);
  // a double-click on a tab only picks the tab
  await page.getByTestId("panel-tab-details").dblclick();
  await page.waitForTimeout(300);
  expect(await isMaxed(page)).toBe(false);
  await expect(page.getByTestId("details-panel")).toHaveAttribute("data-tab", "details");
});

test("Esc in a field inside the panel does not restore it", async ({ page }) => {
  await openPanel(page, "details");
  await page.getByTestId("panel-max").click();
  await expectMaxed(page);
  await page.evaluate(() => {
    const i = document.createElement("input");
    i.id = "probe";
    document.querySelector("[data-testid=details-panel]")!.appendChild(i);
  });
  await page.locator("#probe").focus();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("window")).toHaveClass(/\bpanel-max\b/);
});

test("the graph's expand button maximises the panel on Plans, and restores it", async ({ page }) => {
  await openPanel(page, "runs");
  const expand = page.getByTestId("graph-expand");
  await expect(expand).toHaveAttribute("title", /^Full view \((⇧⌘G|Ctrl\+Shift\+G)\)$/);
  await expand.click();
  await expectMaxed(page);
  await expect(page.getByTestId("details-panel")).toHaveAttribute("data-tab", "runs");
  await expect(expand).toHaveAttribute("title", /^Restore \((⇧⌘G|Ctrl\+Shift\+G)\)$/);
  await expand.click();
  await expect(page.getByTestId("window")).not.toHaveClass(/\bpanel-max\b/);
});

test("slides in the Press's 0.2 s on the plain ease (docs/motion.md); reduced motion: no transition", async ({ browser }) => {
  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    const ctx = await browser.newContext({ reducedMotion, viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await openPanel(page, "details");
    await page.getByTestId("panel-max").click();
    const t = await page.getByTestId("window").evaluate((e) => [getComputedStyle(e).transitionDuration, getComputedStyle(e).transitionProperty]);
    // reduced motion: motion.css turns every transition off, i.e. none a person can see
    if (reducedMotion === "reduce") expect(parseFloat(t[0]) * (t[0].endsWith("ms") ? 1 : 1000)).toBeLessThan(1);
    else expect(t).toEqual(["0.2s", "grid-template-columns"]);
    await expectMaxed(page);
    await ctx.close();
  }
});

test("under 1100px the overlay panel maximises to the window less the sidebar", async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 760 });
  await openPanel(page, "details");
  await page.getByTestId("panel-max").click();
  await expect(page.getByTestId("window")).toHaveClass(/\bpanel-max\b/);
  await expect
    .poll(async () => {
      const r = await rects(page);
      return [Math.abs(r.panel.x - r.side.right) <= 1, Math.abs(r.panel.right - r.vw) <= 1];
    })
    .toEqual([true, true]);
  await expect(page.getByTestId("sidebar")).toBeVisible();
});

test("shots: normal, maximised Plans, maximised Details (dark) and maximised Plans (light)", async ({ browser }) => {
  test.skip(!SHOTS, "MANUT_SHOTS unset");
  mkdirSync(SHOTS, { recursive: true });
  const shot = async (scheme: "dark" | "light", name: string, tab: "details" | "runs", max: boolean) => {
    const ctx = await browser.newContext({ colorScheme: scheme, viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await openPanel(page, tab);
    if (max) {
      await page.getByTestId("panel-max").click();
      await expectMaxed(page);
    }
    await page.waitForTimeout(1600);
    await page.screenshot({ path: join(SHOTS, `panelmax-${name}.png`), animations: "disabled" });
    await ctx.close();
  };
  await shot("dark", "normal-dark", "runs", false);
  await shot("dark", "max-plans-dark", "runs", true);
  await shot("dark", "max-details-dark", "details", true);
  await shot("light", "max-plans-light", "runs", true);
});
