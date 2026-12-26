// One mark a lane (item 167b; docs/paradev-ux.md, "An agent's state, and needing the person"): the state `laneStatus` decides, drawn the
// same in the side menu, the Lanes band and the open lane's header (the dot beside Working or Needs you, or the tag after the branch
// that says what the lane's work showed once a turn is over: one, never both), only the working mark moving; a lane whose turn ended while its chat
// was off screen is not looked at until the person opens it (its title in weight 600 and its line saying when it finished, with no colour
// of its own); and while a turn waits on its card nothing turns: no working ring beside the face, no spinner or shimmer on the activity
// line, and the face wears its waiting look. The stand-in coding agent (src/sessions/host.mock.ts) answers `/kit slow` (a turn of about
// four seconds), `/kit pass`, `/kit fail` and `/kit install` (which asks to run `pnpm add qrcode`).
// LANE_MARK_SHOTS=<dir> keeps pictures in light and dark.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { join } from "node:path";
import { motionDone } from "./motion";
import { openCode } from "./start";
import { showDetails } from "./lane-rows";

const SHOTS = process.env.LANE_MARK_SHOTS;
const ROOT = "/home/you/code/northlight-portal";

/** A Claude Code lane in `cwd`, started with `first`, as the + menu's Chat with Kit starts one (kit-lanes.spec.ts). */
async function startIn(page: Page, first: string, cwd = ROOT): Promise<string> {
  return page.evaluate(
    async ([root, text]) => {
      const s = (window as any).__manutSessions;
      await s.loadAgents();
      const id = s.draft("claude");
      s.setDraft(id, { cwd: root });
      await s.start(id, text);
      return id as string;
    },
    [cwd, first],
  );
}
const send = (page: Page, id: string, text: string) => page.evaluate(([i, t]) => (window as any).__manutSessions.send(i, t), [id, text]);
const menuRow = (page: Page, id: string) => page.getByTestId(`menu-lane-${id}`);
const bandRow = (page: Page, id: string) => page.getByTestId(`lane-${id}`);
const status = (page: Page) => page.getByTestId("session-status");
/** The tag after the branch in the open lane's header, which says the state once a turn is over (code/LaneStep.tsx). */
const tag = (page: Page) => page.getByTestId("lane-head-state");
const animation = (el: Locator) => el.evaluate((e) => getComputedStyle(e).animationName);
/** The animations that turn for ever on the page, by the keyframes' names. The side menu's team is left out (item 381a): in Practice Pim
 *  is at work there on a sample job, whatever the lane does. */
const loops = (page: Page) =>
  page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => a.playState === "running" && a.effect?.getTiming().iterations === Infinity && !((a.effect as KeyframeEffect).target as Element | null)?.closest(".sb-team"))
      .map((a) => (a as CSSAnimation).animationName),
  );

test.beforeEach(async ({ page }) => {
  await page.addInitScript((root) => {
    localStorage.removeItem("manut.kit.projects");
    (window as any).__manutBranches = { [root]: "main" };
    (window as any).__manutMockTaken = [];
  }, ROOT);
  await page.goto("/");
});

test("a lane whose turn ended while its chat was off screen is not looked at until it is opened, and never for the lane on screen", async ({ page }) => {
  const a = await startIn(page, "Add a PromptPay QR to the checkout.");
  // the first answer ends with the chat on screen: nothing to look at
  await expect(status(page)).toHaveText("Ready");
  // the person goes to the Code page, and asks Kit for more from there (the store's own send), so the turn runs and ends off screen
  await openCode(page);
  await send(page, a, "/kit slow");
  await expect(menuRow(page, a)).toHaveAttribute("data-status", "working");
  await expect(menuRow(page, a)).not.toHaveAttribute("data-not-looked", "true");
  await expect(menuRow(page, a).getByTestId("menu-lane-finished")).toHaveCount(0);

  // the turn ends in the background: the same Checked mark, now with the title in weight 600 and a line saying when it finished
  await expect(menuRow(page, a)).toHaveAttribute("data-status", "checked", { timeout: 20_000 });
  await expect(menuRow(page, a)).toHaveAttribute("data-not-looked", "true");
  await expect(menuRow(page, a).getByTestId("menu-lane")).toHaveCSS("font-weight", "600");
  await expect(menuRow(page, a).getByTestId("menu-lane-mark")).toHaveAttribute("data-tone", "ok");
  const finished = (await menuRow(page, a).getByTestId("menu-lane-finished").textContent()) ?? "";
  expect(finished).toMatch(/^Finished at \d\d:\d\d\.$/);
  // and it finished a moment ago, by the clock the page keeps
  const minutes = await page.evaluate((t) => {
    const [h, m] = t.replace(/\D*(\d\d):(\d\d).*/, "$1:$2").split(":").map(Number);
    const now = new Date();
    return Math.abs(now.getHours() * 60 + now.getMinutes() - (h * 60 + m));
  }, finished);
  expect(minutes).toBeLessThanOrEqual(2);
  // the band says the same, in the kit's tag: still Checked, no tone of its own
  await expect(bandRow(page, a)).toHaveAttribute("data-not-looked", "true");
  await expect(bandRow(page, a).getByTestId("lane-title")).toHaveCSS("font-weight", "600");
  // the lines of a row (when it finished, what Kit did) are behind its chevron
  await showDetails(page, a);
  await expect(bandRow(page, a).getByTestId("lane-finished")).toHaveText(finished);
  // the tag says how many tests passed and the line what Kit did to get there (item 250); how many files the chat changed is the stand-in's
  await expect(bandRow(page, a).getByTestId("lane-line")).toContainText(/Edited \d+ files? and ran 14 tests\./);
  await expect(bandRow(page, a).getByTestId("lane-state")).toHaveText("Checked: 14 tests passed");
  await expect(bandRow(page, a).getByTestId("lane-state")).toHaveAttribute("data-mark", "ok");
  await expect(bandRow(page, a).getByTestId("lane-state")).toHaveAttribute("data-tone", "ok");

  // opening it puts the weight and the line behind it, in the menu and in the band
  await menuRow(page, a).getByTestId("menu-lane").click();
  await expect(tag(page)).toHaveText("Checked: 14 tests passed");
  await expect(menuRow(page, a)).not.toHaveAttribute("data-not-looked", "true");
  await expect(menuRow(page, a).getByTestId("menu-lane")).not.toHaveCSS("font-weight", "600");
  await expect(menuRow(page, a).getByTestId("menu-lane-finished")).toHaveCount(0);

  // a turn that ends with the lane on screen is looked at as it ends: leaving afterwards finds nothing new
  await send(page, a, "/kit pass");
  await expect(status(page)).toHaveText("Working");
  await expect(tag(page)).toHaveText("Checked: 14 tests passed", { timeout: 20_000 });
  await openCode(page);
  await expect(menuRow(page, a)).toHaveAttribute("data-status", "checked");
  await expect(menuRow(page, a)).not.toHaveAttribute("data-not-looked", "true");
  await expect(bandRow(page, a)).not.toHaveAttribute("data-not-looked", "true");
  await expect(bandRow(page, a).getByTestId("lane-finished")).toHaveCount(0);
  await expect(bandRow(page, a).getByTestId("lane-title")).not.toHaveCSS("font-weight", "600");
});

test("the open lane's header says the lane's one mark once: the dot for Working and Needs you, the tag after the branch for the rest, and only work moves", async ({ page }) => {
  const a = await startIn(page, "Add a PromptPay QR to the checkout.");
  const dot = page.getByTestId("session-lane-mark");
  // nothing to report: the plain word Ready, and the tag Not run yet is the mark, in the plain tone, with no dot beside Ready (the
  // green dot that said Ready said Checked, which only passed tests do)
  await expect(status(page)).toHaveText("Ready");
  await expect(tag(page)).toHaveText("Not run yet");
  await expect(tag(page)).toHaveAttribute("data-mark", "plain");
  await expect(tag(page)).toHaveAttribute("data-tone", "idle");
  await expect(dot).toHaveCount(0);
  expect(await page.getByTestId("session-status").evaluate((e) => getComputedStyle(e, "::before").content)).toBe("none");
  await expect(menuRow(page, a).getByTestId("menu-lane-mark")).toHaveAttribute("data-tone", "plain");

  // work in progress is the one mark that pulses, here and in the menu; the tag gives way to the dot, which in the header is the status
  // capsule's grid once the step is one of its five (item 168): the grid's own dots pulse in turn, and the menu's row keeps the dot
  await send(page, a, "/kit slow");
  await expect(status(page)).toHaveText("Working");
  await expect(tag(page)).toHaveCount(0);
  await expect(dot).toHaveCount(1);
  await expect(dot).toHaveAttribute("data-tone", "run");
  await expect(dot).toHaveAttribute("data-capsule", /^(writing|running)$/);
  expect(await dot.locator(".capsule-g i").evaluateAll((els) => els.map((e) => getComputedStyle(e).animationName))).toContain("pulse");
  expect(await animation(menuRow(page, a).getByTestId("menu-lane-mark"))).toBe("pulse");
  // the header's own old dot is not drawn besides: one mark
  expect(await page.getByTestId("session-status").evaluate((e) => getComputedStyle(e, "::before").content)).toBe("none");

  // tests passed: green, in the tag, and still
  await expect(tag(page)).toHaveText("Checked: 14 tests passed", { timeout: 20_000 });
  await expect(tag(page)).toHaveAttribute("data-mark", "ok");
  await expect(tag(page)).toHaveAttribute("data-tone", "ok");
  await expect(status(page)).toHaveText("Ready");
  await expect(dot).toHaveCount(0);
  expect(await animation(tag(page))).toBe("none");
  expect(await animation(menuRow(page, a).getByTestId("menu-lane-mark"))).toBe("none");
  await expect(menuRow(page, a).getByTestId("menu-lane-mark")).toHaveAttribute("data-tone", "ok");

  // tests failed: red, in the tag, still (a failure appears and stays still)
  await send(page, a, "/kit fail");
  await expect(tag(page)).toHaveText("Tests failed", { timeout: 20_000 });
  await expect(tag(page)).toHaveAttribute("data-mark", "err");
  await expect(tag(page)).toHaveAttribute("data-tone", "bad");
  expect(await animation(tag(page))).toBe("none");
  expect(await animation(menuRow(page, a).getByTestId("menu-lane-mark"))).toBe("none");

  // a lane that asks: amber, still, the ask's words and the same dot in the menu; no tag besides
  const b = await startIn(page, "Thai date format");
  await send(page, b, "/kit install");
  await expect(page.getByTestId("card-approval")).toBeVisible();
  await expect(status(page)).toHaveText("Needs you");
  await expect(tag(page)).toHaveCount(0);
  await expect(dot).toHaveAttribute("data-tone", "warn");
  expect(await animation(dot)).toBe("none");
  await expect(menuRow(page, b).getByTestId("menu-lane-mark")).toHaveAttribute("data-tone", "warn");
  expect(await animation(menuRow(page, b).getByTestId("menu-lane-mark"))).toBe("none");
});

test("while a turn waits on its card no working ring turns anywhere, and the face wears its waiting look", async ({ page }) => {
  const a = await startIn(page, "Thai date format");
  await expect(status(page)).toHaveText("Ready");
  await send(page, a, "/kit slow");
  await expect(status(page)).toHaveText("Working");
  // while it works the one live face of the run (beside the typing dots) wears the working ring, and the line spins and shimmers
  await expect(page.locator(".ui-ring")).toHaveCount(1);
  const live = page.locator('[data-testid="activity"][data-state="live"]');
  // (the status capsule's grid is where the spinner was while the step is one of its five: item 168)
  await expect(live.locator(".ui-spin")).toHaveCount(0);
  await expect(live.getByTestId("activity-capsule")).toHaveCount(1);
  await expect(live.locator(".mo-shimmer")).toHaveCount(1);
  expect(await loops(page)).toContain("ui-ring-turn");
  await expect(tag(page)).toHaveText("Checked: 14 tests passed", { timeout: 20_000 });

  await send(page, a, "/kit install");
  await expect(page.getByTestId("card-approval")).toBeVisible();
  await expect(status(page)).toHaveText("Needs you");
  // the turn still runs, and waits: no ring turns, no spinner spins, no line shimmers
  await expect(live).toHaveAttribute("data-waiting", "true");
  await expect(page.getByTestId("face-ring")).toHaveCount(0);
  await expect(page.getByTestId("typing-ring")).toHaveCount(0);
  await expect(page.locator(".ui-ring")).toHaveCount(0);
  await expect(live.locator(".ui-spin")).toHaveCount(0);
  await expect(live.getByTestId("activity-capsule")).toHaveCount(0);
  await expect(page.locator(".capsule-g, .capsule")).toHaveCount(0);
  await expect(live.locator(".mo-shimmer")).toHaveCount(0);
  await expect(page.getByTestId("activity-wait")).toBeVisible();
  // the face wears its waiting look (item 322): the still amber dot of something that waits for the person, over the agent's
  // mark, which has no hand to raise
  const face = page.getByTestId("face-waiting");
  await expect(face).toHaveCount(1);
  await expect(face).toHaveAttribute("data-s", "ask");
  await expect(face).toHaveClass(/(^|\s)dot(\s|$)/);
  const dot = await face.evaluate((e) => {
    // the theme's amber, read as the browser resolves it, so the check holds in either theme
    const probe = document.createElement("i");
    probe.style.background = "var(--aui-amber)";
    e.append(probe);
    const amber = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const after = getComputedStyle(e, "::after");
    return { colour: after.backgroundColor, amber, moves: after.animationName };
  });
  expect(dot.colour).toBe(dot.amber);
  expect(dot.moves).toBe("none");
  // nothing on the page turns while the turn waits, the face included: a loop says work, and nothing is being worked on
  await motionDone(page);
  expect(await loops(page)).toEqual([]);

  // answered, the turn goes on: the ring is back while it works
  await page.getByTestId("card-approval").getByRole("button", { name: "Approve" }).click();
  await expect(page.getByTestId("face-waiting")).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const)
  test(`pictures: a lane not looked at, the header's mark and the waiting look (${theme})`, async ({ page }) => {
    test.skip(!SHOTS, "pictures only, with LANE_MARK_SHOTS");
    await page.addInitScript((th) => localStorage.setItem("manut.theme", th), theme);
    await page.reload();
    // four lanes: Checked and not looked at, Tests failed, Working, and one that asks
    const a = await startIn(page, "Add a PromptPay QR to the checkout.");
    await expect(status(page)).toHaveText("Ready");
    await send(page, a, "/kit pass");
    await expect(status(page)).toHaveText("Working");
    const b = await startIn(page, "Thai date format");
    await send(page, b, "/kit fail");
    await expect(status(page)).toHaveText("Working");
    const c = await startIn(page, "Fix invoice sync with Xero");
    await send(page, c, "/kit install");
    await expect(page.getByTestId("card-approval")).toBeVisible();
    const d = await startIn(page, "Gift wrap option");
    await send(page, d, "/kit slow");
    await expect(status(page)).toHaveText("Working");
    await openCode(page);
    await expect(menuRow(page, a)).toHaveAttribute("data-not-looked", "true", { timeout: 20_000 });
    await expect(menuRow(page, b)).toHaveAttribute("data-not-looked", "true", { timeout: 20_000 });
    await motionDone(page);
    await page.screenshot({ path: join(SHOTS!, `lane-mark-code-${theme}.png`), animations: "disabled" });
    await page.screenshot({ path: join(SHOTS!, `lane-mark-menu-${theme}.png`), clip: { x: 0, y: 0, width: 260, height: 520 }, animations: "disabled" });
    // the lane that asks, open: the header's mark and the face's waiting look
    await menuRow(page, c).getByTestId("menu-lane").click();
    await expect(page.getByTestId("card-approval")).toBeVisible();
    await motionDone(page);
    await page.screenshot({ path: join(SHOTS!, `lane-mark-waiting-${theme}.png`), animations: "disabled" });
    await page.screenshot({ path: join(SHOTS!, `lane-mark-header-${theme}.png`), clip: { x: 220, y: 0, width: 1060, height: 120 }, animations: "disabled" });
    // a lane whose tests passed, open: the tag after its branch is the mark, beside the plain word Ready
    await menuRow(page, a).getByTestId("menu-lane").click();
    await expect(page.getByTestId("lane-head-state")).toHaveText("Checked: 14 tests passed");
    await motionDone(page);
    await page.screenshot({ path: join(SHOTS!, `lane-mark-header-checked-${theme}.png`), clip: { x: 220, y: 0, width: 1060, height: 120 }, animations: "disabled" });
  });
