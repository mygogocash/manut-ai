// My team (item 327; docs/design/redesign/flows/team.md, "See the team", "Add a member", "Pause everyone", "Pause or remove one member"),
// against the mock bridge with its team ops on (`mock.team`; with them off the page says it could not read the team, as it does on
// Hermes). What a string render cannot do is here: the arrow keys, Home and End among the tiles, Shift+F10 and the menu's focus, the
// Add dialog's three steps and its toast, Pause everyone's banner over every page with Resume the first thing the keyboard reaches,
// and a removal that settles once with Undo. People is the Practice runtime's (e2e/team-people.spec.ts): the bridge has no people.
// Shots: MANUT_SHOTS=<dir> (team-<what>.png).
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expectMaxed, isMaxed, openPanel } from "./panel-max";
import { chatOpen, homeOpen, openHistory, settingsFromMenu } from "./start";

const MOCK = Number(process.env.MANUT_MOCK_PORT || 5308);
const SHOTS = process.env.MANUT_SHOTS || "";

async function mockAt(port: number, op: string, params: Record<string, unknown> = {}): Promise<any> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const reply = await new Promise<any>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "x1") res(msg);
    };
    ws.send(JSON.stringify({ id: "x1", op, ...params }));
  });
  ws.close();
  expect(reply.ok, JSON.stringify(reply)).toBe(true);
  return reply.result;
}
const mock = (op: string, params: Record<string, unknown> = {}) => mockAt(MOCK, op, params);

/** The bridge goes and comes back on a new port (`mock.move`), as when the runtime restarts: the first port then takes no connection, a
 *  control call included, so the way back is through the new one. `afterEach` brings it back whatever the test did, so one test that failed
 *  offline does not leave the next with a bridge nobody can reach. */
let gone: number | null = null;
async function bridgeGoes(): Promise<void> {
  gone = (await mock("mock.move", { on: true })).port as number;
}
async function bridgeComes(): Promise<void> {
  if (gone === null) return;
  const port = gone;
  gone = null;
  await mockAt(port, "mock.move", { on: false });
}
type Call = { op: string; params: Record<string, unknown> };
const calls = async (op: string): Promise<Call[]> => ((await mock("mock.calls")).calls as Call[]).filter((c) => c.op === op);
/** How many times the app has asked the runtime for the team's state. */
const reads = async () => (await calls("team.state")).length;
/** The same count, asked through the port the bridge moved to: while it is gone the first takes no connection, a control call included. */
const readsWhileGone = async () => (((await mockAt(gone as number, "mock.calls")).calls as Call[]).filter((c) => c.op === "team.state")).length;

/** A picture of the page, when the run keeps them. Hover and the caret are put away first, so a shot shows the state and not the mouse. */
async function shot(page: Page, what: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.mouse.move(1270, 810);
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(SHOTS, `team-${what}.png`), animations: "disabled", caret: "initial" });
}

/** The team page as a person reaches it: the menu's My team, with the tiles drawn. */
async function openTeam(page: Page) {
  await page.goto("/");
  await chatOpen(page);
  await page.getByTestId("menu-team").click();
  await expect(page.getByTestId("page-team")).toBeVisible();
  await expect(page.getByTestId("team-row-friren")).toBeVisible();
}

/** A team of Manut alone (the lead's tile only): the first-time page, whose roles to start with are the templates. */
async function openAlone(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("manut.roster", JSON.stringify(["default"]));
    localStorage.removeItem("manut.resume");
  });
  await page.goto("/");
  await homeOpen(page);
  await page.getByTestId("menu-team").click();
  await expect(page.getByTestId("team-row-default")).toBeVisible();
}

const tiles = (page: Page) => page.locator('[data-testid="page-team"] ul.tgrid > li.tt');
const toasts = (page: Page) => page.getByTestId("toasts").locator(".k-toast");

test.beforeEach(async () => {
  await mock("mock.reset");
  await mock("mock.team", { on: true });
});
test.afterEach(bridgeComes);

test.describe("See the team", () => {
  test("is a grid of tiles, one for each member, with its status as a word and Add a member last", async ({ page }) => {
    await openTeam(page);
    await expect(tiles(page)).toHaveCount(5);
    await expect(page.locator('[data-testid^="team-row-"]')).toHaveCount(4);
    // the order the sidebar had, and the status each member has: Kami is at work, the rest are free
    await expect.poll(() => page.locator('[data-testid^="team-row-"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")))).toEqual(["team-row-kami", "team-row-friren", "team-row-default", "team-row-omh-tui"]);
    await expect(page.getByTestId("team-status-kami")).toHaveText("Working");
    await expect(page.getByTestId("team-status-friren")).toHaveText("Free");
    // each tile reads as one sentence for a screen reader, and the word is never colour alone
    await expect(page.getByTestId("team-friren")).toHaveAttribute("aria-label", "Friren, research and reading, Free");
    await expect(page.getByTestId("team-status-friren").locator(".k-tag i")).toHaveCount(1);
    await expect(tiles(page).last().getByTestId("team-add-tile")).toHaveText("Add a member");
    await expect(page.getByTestId("page-team").getByRole("list", { name: "Your team" })).toBeVisible();
    // the one primary button of the page is Add, and Pause everyone beside it is the quiet one
    await expect(page.getByTestId("team-add-open")).toBeVisible();
    await expect(page.getByTestId("pause-open")).toBeVisible();
    await shot(page, "see-grid");
  });

  test("arrow keys, Home and End move among the tiles, and a tile opens its member's chat", async ({ page }) => {
    await openTeam(page);
    await page.getByTestId("team-kami").focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("team-friren")).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByTestId("team-kami")).toBeFocused();
    await page.keyboard.press("End");
    await expect(page.getByTestId("team-add-tile")).toBeFocused();
    await page.keyboard.press("Home");
    await expect(page.getByTestId("team-kami")).toBeFocused();
    // Down goes to the tile a row below, which is the same column of the next row where there is one (or stays where there is none)
    const top = (id: string) => page.getByTestId(id).evaluate((e) => e.getBoundingClientRect().top);
    const first = await top("team-kami");
    await page.keyboard.press("ArrowDown");
    const at = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? "");
    if ((await top("team-add-tile")) > first) expect(await top(at)).toBeGreaterThan(first);
    else expect(at).toBe("team-kami");
    // Enter on a tile opens that member's chat
    await page.getByTestId("team-friren").focus();
    await page.keyboard.press("Enter");
    await chatOpen(page, "friren");
  });

  test("Shift+F10 opens the focused tile's menu, whose first entry has the focus; Escape closes it and gives the focus back", async ({ page }) => {
    await openTeam(page);
    await page.getByTestId("team-friren").focus();
    await page.keyboard.press("Shift+F10");
    const menu = page.getByTestId("team-menu-friren");
    await expect(menu).toBeVisible();
    await expect(page.getByTestId("team-menu-new-friren")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByTestId("team-menu-look-friren")).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(page.getByTestId("team-menu-new-friren")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(page.getByTestId("team-more-friren")).toBeFocused();
  });

  test("a tile's menu has the flow's order, says why Pause cannot be chosen, and ends with Remove… after a line", async ({ page }) => {
    await openTeam(page);
    await page.getByTestId("team-more-friren").click();
    const menu = page.getByTestId("team-menu-friren");
    await expect(menu.getByRole("menuitem")).toHaveText(["Message", "Edit look", "Pause", "Pin to top", "Restart", "Remove…"]);
    await expect(page.getByTestId("team-menu-remove-friren")).toHaveAttribute("aria-haspopup", "dialog");
    await expect(page.getByTestId("team-menu-remove-friren")).toHaveAccessibleName("Remove Friren, opens a confirmation");
    // Pause for one member is drawn and held: it says why, does nothing, and the menu stays open so the reason is read
    await expect(page.getByTestId("team-menu-pause-friren")).toHaveAttribute("aria-disabled", "true");
    await page.getByTestId("team-menu-pause-friren").click({ force: true }); // forced: aria-disabled reads as not enabled, and it is the press that must do nothing
    await expect(menu).toBeVisible();
    await expect(page.getByTestId("team-menu-why-pause-friren")).toHaveText("Pausing one member is not built yet. Pause everyone stops the whole team.");
    expect((await calls("team.pause")).length).toBe(0);
    // the lead has no Pause and no Remove: it leads, and it cannot be paused alone or taken off
    await page.keyboard.press("Escape");
    await page.getByTestId("team-more-default").click();
    await expect(page.getByTestId("team-menu-default").getByRole("menuitem")).toHaveText(["Message", "Edit look", "Pin to top", "Restart"]);
    // the menu stays inside the window
    const box = (await page.getByTestId("team-menu-default").boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height);
    expect(box.x).toBeGreaterThanOrEqual(0);
    await page.keyboard.press("Escape");
    await page.getByTestId("team-more-friren").click();
    await shot(page, "see-menu");
  });

  test("when the connection goes the tiles stay, with one banner that says as of when; Pause and Add wait with the reason", async ({ page }) => {
    await openTeam(page);
    await bridgeGoes();
    const banner = page.getByTestId("team-offline");
    await expect(banner).toBeVisible({ timeout: 15_000 });
    await expect(banner).toContainText(/^Offline\. Showing the team as of \d{1,2}:\d{2}/);
    await expect(page.getByTestId("team-row-kami")).toBeVisible();
    await expect(page.getByTestId("pause-open")).toBeDisabled();
    await expect(page.getByTestId("team-add-open")).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByTestId("team-add-tile")).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByTestId("team-add-why")).toHaveText("You're offline");
    await shot(page, "see-offline");
    // back online, the page is as it was
    await bridgeComes();
    await expect(banner).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByTestId("team-add-tile")).not.toHaveAttribute("aria-disabled", "true");
  });

  test("a team of Manut alone suggests the three ready roles, and one opens the Add dialog already on it", async ({ page }) => {
    await openAlone(page);
    await expect(tiles(page).filter({ has: page.getByTestId("team-default") })).toHaveCount(1);
    const suggest = page.getByTestId("team-suggest");
    await expect(suggest).toContainText("Most shops start with:");
    for (const m of ["nam", "pim", "ton"]) await expect(page.getByTestId(`team-suggest-${m}`)).toBeVisible();
    // the top bar's Add is there too: where the team is the lead alone is where Add is wanted most
    await expect(page.getByTestId("team-add-open")).toBeVisible();
    await shot(page, "see-first-time");
    await page.getByTestId("team-suggest-ton").click();
    const dialog = page.getByTestId("addm");
    await expect(dialog).toHaveAttribute("data-step", "name");
    await expect(page.getByTestId("addm-step")).toHaveText("Step 2 of 3");
    await expect(page.getByTestId("addm-name")).toHaveValue("Ton");
    await expect(page.getByTestId("addm-name")).toBeFocused();
  });

  test("the pause details sit under the tiles while everyone is paused, the full width of the page, at 900 and at 1280", async ({ page }) => {
    await mock("mock.team", { on: true, paused: true });
    for (const width of [1280, 900]) {
      await page.setViewportSize({ width, height: 820 });
      await openTeam(page);
      const side = page.getByTestId("pause-side");
      await expect(side).toBeVisible();
      const [grid, under] = await Promise.all([page.locator('[data-testid="page-team"] ul.tgrid').boundingBox(), side.boundingBox()]);
      expect(under!.y).toBeGreaterThanOrEqual(grid!.y + grid!.height - 1);
      expect(Math.round(under!.width), `at ${width}`).toBeGreaterThanOrEqual(Math.round(grid!.width) - 2);
      // nothing spills sideways
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    }
  });
});

test.describe("Add a member", () => {
  test("walks the three steps, checks the name as it is typed, adds from the template and offers the first job", async ({ page }) => {
    await openTeam(page);
    await page.getByTestId("team-add-tile").click();
    const dialog = page.getByTestId("addm");
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("data-step", "role");
    await expect(page.getByTestId("addm-step")).toHaveText("Step 1 of 3");
    // the three ready roles, the first with the focus, and Start from scratch last, drawn and held with its reason
    await expect(page.getByRole("radiogroup", { name: "Ready roles" }).getByRole("radio")).toHaveCount(3);
    await expect(page.getByTestId("addm-role-nam")).toBeFocused();
    await expect(page.getByTestId("addm-scratch")).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByTestId("addm-scratch-why")).toHaveText("Starting from scratch is not available yet. Pick a ready role.");
    await shot(page, "add-1-role");
    // Escape asks nothing and keeps nothing, and the focus goes back to what opened the dialog
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("team-add-tile")).toBeFocused();
    expect(await calls("team.add")).toHaveLength(0);

    await page.getByTestId("team-add-tile").click();
    await page.getByTestId("addm-role-pim").click();
    await expect(dialog).toHaveAttribute("data-step", "name");
    await expect(page.getByTestId("addm-step")).toHaveText("Step 2 of 3");
    const name = page.getByTestId("addm-name");
    await expect(name).toHaveValue("Pim");
    await expect(name).toBeFocused();
    // what the member may do: each power with what it does today, and the reason the answers cannot be changed
    await expect(page.getByTestId("addm-powers").getByRole("listitem")).toHaveCount(2);
    await expect(page.getByTestId("addm-power-draft_posts")).toContainText("Draft posts");
    await expect(page.getByTestId("addm-power-draft_posts")).toContainText("Allowed");
    await expect(page.getByTestId("addm-power-publish_posts")).toContainText("Publish posts");
    await expect(page.getByTestId("addm-power-publish_posts")).toContainText("Asks first");
    await expect(page.getByTestId("addm-powers-why")).toContainText("Money and posting can never be set to Allowed.");
    await shot(page, "add-2-name");
    // the name is checked as it is typed: nothing, a name the team has, over twenty characters, and what is left out
    await name.fill("");
    await expect(page.getByTestId("addm-add")).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByTestId("addm-add")).toHaveAccessibleDescription("Give the member a name.");
    await name.fill("Kami");
    await expect(page.getByTestId("addm-name")).toHaveAccessibleDescription("You already have a Kami. Try another name.");
    await expect(page.getByTestId("addm-add")).toHaveAttribute("aria-disabled", "true");
    await name.fill("a".repeat(21));
    await expect(page.getByTestId("addm-name")).toHaveAccessibleDescription("Up to 20 characters.");
    await expect(page.getByTestId("addm-add")).toHaveAccessibleDescription("Up to 20 characters.");
    await shot(page, "add-2-name-error");
    await name.fill("Nok 🌸");
    await expect(name).toHaveValue("Nok ");
    await name.fill("Nok");
    await expect(page.getByTestId("addm-add")).not.toHaveAttribute("aria-disabled", "true");
    // Back keeps the role; Next goes to the sign-in step, which asks nothing until a button is pressed
    await page.getByTestId("addm-back").click();
    await expect(dialog).toHaveAttribute("data-step", "role");
    await expect(page.getByTestId("addm-role-pim")).toHaveAttribute("aria-checked", "true");
    // the same role again keeps the name typed for it; another role starts from its own, and a name typed for one is not carried to another
    await page.getByTestId("addm-role-pim").click();
    await expect(name).toHaveValue("Nok");
    await page.getByTestId("addm-back").click();
    await page.getByTestId("addm-role-nam").click();
    await expect(name).toHaveValue("Nam");
    await page.getByTestId("addm-back").click();
    await page.getByTestId("addm-role-pim").click();
    await expect(name).toHaveValue("Pim");
    await name.fill("Nok");
    await page.getByTestId("addm-add").click();
    await expect(dialog).toHaveAttribute("data-step", "connect");
    await expect(page.getByTestId("addm-step")).toHaveText("Step 3 of 3");
    await expect(dialog).toContainText("Connect what Nok needs");
    expect(await calls("team.add")).toHaveLength(0);
    await shot(page, "add-3-connect");
    // Later adds the member without a sign-in
    await page.getByTestId("addm-later").click();
    await expect(dialog).toHaveCount(0);
    const added = await calls("team.add");
    expect(added).toHaveLength(1);
    expect(added[0]!.params).toEqual({ member: "pim" });
    // the template adds it, and the name is then the member's own where the runtime renames
    await expect.poll(async () => (await calls("bots.rename")).map((c) => c.params)).toEqual([{ bot: "pim", name: "Nok" }]);
    await expect(page.getByTestId("team-row-pim")).toBeVisible();
    await expect(page.getByTestId("team-pim")).toContainText("Nok");
    await expect(tiles(page)).toHaveCount(6);
    // the toast says so with the next thing to do, and the sign-in left for later in a second one
    await expect(toasts(page).first()).toContainText("Nok is here");
    await expect(toasts(page).first().getByRole("button", { name: "Give a first job" })).toBeVisible();
    await expect(toasts(page).nth(1)).toContainText("Nok still needs a sign-in for part of its work. You can connect one in Customize.");
    await shot(page, "add-4-toast");
    await toasts(page).first().getByRole("button", { name: "Give a first job" }).click();
    await chatOpen(page, "pim", "Nok");
  });

  test("a member that is added and its Add dialog never go twice: Enter in the name adds once, and the member appears once", async ({ page }) => {
    await openTeam(page);
    await page.getByTestId("team-add-open").click();
    await page.getByTestId("addm-role-ton").click();
    await page.getByTestId("addm-add").click(); // Next: Ton works through a sign-in, so the last step is the third
    await expect(page.getByTestId("addm")).toHaveAttribute("data-step", "connect");
    await page.getByTestId("addm-later").dblclick();
    await expect(page.getByTestId("team-row-ton")).toBeVisible();
    expect(await calls("team.add")).toHaveLength(1);
    await expect(page.locator('[data-testid="team-row-ton"]')).toHaveCount(1);
  });

  test("a refused add says so in the dialog, keeps what was chosen and adds on Try again", async ({ page }) => {
    await openTeam(page);
    await mock("mock.teamRefuse", { which: "team.add", code: "internal", message: "The team could not take another member." });
    await page.getByTestId("team-add-open").click();
    await page.getByTestId("addm-role-nam").click();
    await page.getByTestId("addm-name").fill("Mali");
    await page.getByTestId("addm-add").click();
    await page.getByTestId("addm-connect").click();
    const error = page.getByTestId("addm-error");
    await expect(error).toBeVisible();
    await expect(error).toContainText("Couldn't add Mali. Nothing was created.");
    await expect(error).toContainText("The team could not take another member.");
    await expect(page.getByTestId("addm")).toBeVisible();
    // the kit's Button holds its idle and busy faces in one cell and reads only the shown one, so the name is what says it
    await expect(page.getByTestId("addm-connect")).toHaveAccessibleName("Try again");
    await expect(page.getByTestId("team-row-nam")).toHaveCount(0);
    await shot(page, "add-error");
    // the refusal was for one call; the same press now adds the same member
    await page.getByTestId("addm-connect").click();
    await expect.poll(async () => (await calls("team.add")).length).toBe(2);
    // Connect adds the member and then opens Customize, where a sign-in is made; My team has the member when the person comes back
    await expect(page.getByTestId("page-customize")).toBeVisible();
    await page.getByTestId("menu-team").click();
    await expect(page.getByTestId("team-row-nam")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("team-nam").locator(".tt-name")).toHaveText("Mali");
  });

  test("offline, Add says why and opens nothing", async ({ page }) => {
    await openTeam(page);
    await bridgeGoes();
    await expect(page.getByTestId("team-offline")).toBeVisible({ timeout: 15_000 });
    // a control that waits is drawn aria-disabled, which Playwright reads as not enabled, so the press is forced: it is a person's press that must do nothing
    await page.getByTestId("team-add-tile").click({ force: true });
    await expect(page.getByTestId("addm")).toHaveCount(0);
    await page.getByTestId("team-add-open").click({ force: true });
    await expect(page.getByTestId("addm")).toHaveCount(0);
  });
});

test.describe("Pause everyone", () => {
  test("asks first with the focus on Keep working, pauses every member but the lead, and the banner follows to every page with Resume first", async ({ page }) => {
    await openTeam(page);
    await page.getByTestId("pause-open").click();
    const question = page.getByTestId("pause-dialog");
    await expect(question).toBeVisible();
    await expect(question).toContainText("Pause everyone now?");
    // the safe answer holds the focus, so a stray Enter keeps the team working
    await expect(page.getByTestId("pause-keep")).toBeFocused();
    await expect(question).toContainText("What has already gone out stays out.");
    await shot(page, "pause-ask");
    await page.getByTestId("pause-keep").click();
    await expect(question).toHaveCount(0);
    expect((await calls("team.pause")).length).toBe(0);

    await page.getByTestId("pause-open").click();
    await page.getByTestId("pause-confirm").click();
    const banner = page.getByTestId("pause-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(/^Everyone is paused since /);
    expect((await calls("team.pause")).length).toBe(1);
    // each member of the team says Paused; the lead keeps answering, and so does a standalone profile, which is not on the team
    for (const m of ["kami", "friren"]) await expect(page.getByTestId(`team-status-${m}`)).toHaveText("Paused");
    for (const m of ["default", "omh-tui"]) await expect(page.getByTestId(`team-status-${m}`)).not.toHaveText("Paused");
    await expect(page.getByTestId("pause-side")).toBeVisible();
    await expect(page.getByTestId("pause-resume")).toBeVisible();
    await expect(page.getByTestId("pause-open")).toHaveCount(0);
    await shot(page, "pause-paused");

    // on every page, first in the page, where the keyboard reaches Resume before anything else
    const firstInMain = () =>
      page.locator("main.main").evaluate((m) => {
        const el = m.querySelector<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])');
        return el?.dataset.testid ?? el?.textContent ?? null;
      });
    expect(await firstInMain()).toBe("pause-banner-resume");
    await page.getByTestId("menu-new").click();
    await expect(page.getByTestId("page-home")).toBeVisible();
    await expect(banner).toBeVisible();
    expect(await firstInMain()).toBe("pause-banner-resume");
    await openHistory(page);
    await expect(banner).toBeVisible();
    expect(await firstInMain()).toBe("pause-banner-resume");
    await settingsFromMenu(page);
    await expect(banner).toBeVisible();
    await page.getByTestId("menu-team").click();
    await shot(page, "pause-banner-page");

    // it cannot be dismissed, and Resume ends it everywhere
    await expect(banner.getByRole("button")).toHaveCount(1);
    await expect(banner.getByRole("button", { name: "Resume", exact: true })).toBeVisible();
    await page.getByTestId("pause-banner-resume").click();
    await expect(banner).toHaveCount(0);
    expect((await calls("team.resume")).length).toBe(1);
    await expect(page.getByTestId("team-status-friren")).toHaveText("Free");
    // the banner went, so a toast says why, and it is not said a second time under the page's title
    await expect(toasts(page).first()).toContainText("Everyone is back at work.");
    await expect(toasts(page)).toHaveCount(1);
    await expect(page.getByTestId("pause-back")).toHaveCount(0);
  });

  test("Resume from My team's own button says it under the page's title, once, and every tile is Free again", async ({ page }) => {
    await mock("mock.team", { on: true, paused: true });
    await openTeam(page);
    await expect(page.getByTestId("pause-side")).toBeVisible();
    await page.getByTestId("pause-resume").click();
    await expect(page.getByTestId("pause-back")).toContainText("Everyone is back at work.");
    await expect(page.getByTestId("pause-banner")).toHaveCount(0);
    await expect(page.getByTestId("pause-side")).toHaveCount(0);
    await expect(page.getByTestId("team-status-friren")).toHaveText("Free");
    await expect(toasts(page)).toHaveCount(0);
    expect((await calls("team.resume")).length).toBe(1);
  });

  test("a team that is already paused opens paused: the banner is there from the first page, whichever it is", async ({ page }) => {
    await mock("mock.team", { on: true, paused: true });
    await page.goto("/");
    await chatOpen(page);
    await expect(page.getByTestId("pause-banner")).toBeVisible();
    await expect(page.getByTestId("pause-banner-resume")).toBeVisible();
  });

  test("a pause that arrives while a panel is maximised gives the chat column back, so the banner and its Resume are there (CodeRabbit, 5 Dec 2026)", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPanel(page, "details");
    await page.getByTestId("panel-max").click();
    await expectMaxed(page);
    await expect(page.getByTestId("pause-banner")).toHaveCount(0);
    // paused from elsewhere: the column that holds the banner is folded away and inert while the panel is maximised
    await mock("team.pause");
    await expect(page.getByTestId("window")).not.toHaveClass(/\bpanel-max\b/);
    await expect(page.getByTestId("pause-banner")).toBeVisible();
    await expect(page.getByTestId("pause-banner-resume")).toBeVisible();
    await expect(page.locator("main.main")).not.toHaveAttribute("inert", "");
    // the panel stays open, only no longer maximised
    await expect(page.getByTestId("window")).toHaveClass(/\bpanel-open\b/);
    // only the arrival does it: maximising again, while paused, is the person's own choice and stays
    await page.getByTestId("panel-max").click();
    await expectMaxed(page);
    await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    expect(await isMaxed(page)).toBe(true);
  });

  test("a read of the team that failed leaves the page and the banner unaware of a pause until the connection comes back, and then both read it again (CodeRabbit, 5 Dec 2026)", async ({ page }) => {
    await openTeam(page);
    await expect(page.getByTestId("pause-banner")).toHaveCount(0);
    const before = await reads();
    // Someone pauses the team from elsewhere, and the two reads that follow, the page's and the banner's, are refused.
    await mock("mock.teamRefuse", { which: "team.state", code: "unavailable", message: "Try again in a moment.", times: 2 });
    await mock("team.pause");
    await expect.poll(reads).toBeGreaterThanOrEqual(before + 2);
    // each member says Paused, which is the member's own flag, but the team's state was never read: no banner and no Resume
    await expect(page.getByTestId("team-status-friren")).toHaveText("Paused");
    await expect(page.getByTestId("pause-banner")).toHaveCount(0);
    await expect(page.getByTestId("pause-resume")).toHaveCount(0);
    // the connection goes and comes back: the team is read again, and now the page and the banner both know
    await bridgeGoes();
    await expect(page.getByTestId("team-offline")).toBeVisible({ timeout: 15_000 });
    await bridgeComes();
    await expect(page.getByTestId("pause-banner")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("pause-resume")).toBeVisible();
    await expect(page.getByTestId("pause-side")).toBeVisible();
  });

  test("when the connection comes back the team is read again, by the page and by the banner, and the page is as it was (CodeRabbit, 5 Dec 2026)", async ({ page }) => {
    await openTeam(page);
    await expect(page.getByTestId("pause-open")).toBeEnabled();
    await bridgeGoes();
    await expect(page.getByTestId("team-offline")).toBeVisible({ timeout: 15_000 });
    // the tiles stay as they were, and Add says only that it is offline
    await expect(page.getByTestId("team-row-kami")).toBeVisible();
    await expect(page.getByTestId("team-add-why")).toHaveText("You're offline");
    const before = await readsWhileGone();
    await bridgeComes();
    await expect(page.getByTestId("team-offline")).toHaveCount(0, { timeout: 30_000 });
    // two reads once it is open, which nothing else asked for: the members and their flags are the same as before it went
    await expect.poll(reads).toBeGreaterThanOrEqual(before + 2);
    await expect(page.getByTestId("pause-open")).toBeEnabled();
    await expect(page.getByTestId("team-add-why")).toHaveCount(0);
  });

  test("a pause that is refused says so in the runtime's words and pauses nobody", async ({ page }) => {
    await openTeam(page);
    await mock("mock.teamRefuse", { which: "team.pause", code: "not_yet", message: "Not yet." });
    await page.getByTestId("pause-open").click();
    await page.getByTestId("pause-confirm").click();
    await expect(page.getByTestId("pause-error")).toBeVisible();
    await expect(page.getByTestId("pause-banner")).toHaveCount(0);
    await expect(page.getByTestId("team-status-friren")).toHaveText("Free");
  });
});

test.describe("Remove a member", () => {
  test("asks naming the member with the focus on Keep, and Keep leaves them and settles the question no", async ({ page }) => {
    await openTeam(page);
    await page.getByTestId("team-more-friren").click();
    await page.getByTestId("team-menu-remove-friren").click();
    const question = page.getByTestId("team-remove-dialog");
    await expect(question).toBeVisible();
    await expect(question).toContainText("Remove Friren from the team?");
    await expect(question).toContainText("Nothing they did is deleted.");
    await expect(page.getByTestId("team-remove-keep")).toBeFocused();
    await shot(page, "remove-ask");
    await page.getByTestId("team-remove-keep").click();
    await expect(question).toHaveCount(0);
    await expect(page.getByTestId("team-row-friren")).toBeVisible();
    // the approval it opened was settled no, once, and nothing was removed
    await expect.poll(async () => (await calls("team.removalDecision")).map((c) => (c.params as { approve: boolean }).approve)).toEqual([false]);
    expect(await calls("team.remove")).toHaveLength(0);
  });

  test("removes through one approval that settles once, says so with Undo, and Undo puts the member back from its template", async ({ page }) => {
    await openTeam(page);
    await page.getByTestId("team-more-friren").click();
    await page.getByTestId("team-menu-remove-friren").click();
    await page.getByTestId("team-remove-confirm").click();
    await expect(page.getByTestId("team-row-friren")).toHaveCount(0);
    await expect(page.getByTestId("team-remove-dialog")).toHaveCount(0);
    await expect(toasts(page).first()).toContainText("Friren was removed from the team.");
    await shot(page, "remove-toast");
    // one question, one yes, one removal: the same approval, consumed in the same write
    const opened = await calls("team.removal");
    const decided = await calls("team.removalDecision");
    const removed = await calls("team.remove");
    expect([opened.length, decided.length, removed.length]).toEqual([1, 1, 1]);
    expect((decided[0]!.params as { approve: boolean }).approve).toBe(true);
    expect((removed[0]!.params as { approval: string }).approval).toBe(((decided[0]!.params as { approval: { id: string } }).approval).id);
    // Undo adds the member again from its template; nothing of theirs was ever deleted
    await toasts(page).first().getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("team-row-friren")).toBeVisible();
    await expect(toasts(page).last()).toContainText("Friren is back on the team.");
    expect((await calls("team.add")).map((c) => c.params)).toEqual([{ member: "friren" }]);
  });

  test("a removal the runtime refuses says why under the page and leaves the member where they were", async ({ page }) => {
    await openTeam(page);
    await mock("mock.teamRefuse", { which: "team.remove", code: "approval_required", message: "That removal was not approved." });
    await page.getByTestId("team-more-friren").click();
    await page.getByTestId("team-menu-remove-friren").click();
    await page.getByTestId("team-remove-confirm").click();
    await expect(page.getByTestId("team-action-error")).toBeVisible();
    await expect(page.getByTestId("team-row-friren")).toBeVisible();
  });
});

test.describe("when the team cannot be read", () => {
  test("with the team ops off the page still shows the tiles, says Pause everyone is not ready in the runtime's words, and Add says the roles did not load", async ({ page }) => {
    await mock("mock.team", { on: false });
    await openTeam(page);
    await expect(tiles(page)).toHaveCount(5);
    await page.getByTestId("pause-open").click();
    await expect(page.getByTestId("pause-error")).toBeVisible();
    await page.getByTestId("team-add-open").click();
    await expect(page.getByTestId("addm-none")).toHaveText("Couldn't load the ready roles. Close this and try again.");
    await page.keyboard.press("Escape");
    // and a member's menu has no Remove: the runtime does not let the owner choose the team
    await page.getByTestId("team-more-friren").click();
    await expect(page.getByTestId("team-menu-remove-friren")).toHaveCount(0);
  });
});
