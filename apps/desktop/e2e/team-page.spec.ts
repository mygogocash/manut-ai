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
import { chatOpen, homeOpen, openHistory, settingsFromMenu, startDone } from "./start";
import { MOCK_PORT } from "./mockPort";

const MOCK = MOCK_PORT;
const SHOTS = process.env.MANUT_SHOTS || "";

async function mockAt(port: number, op: string, params: Record<string, unknown> = {}): Promise<any> {
  // Validate and mask the port to an integer in 1..65535 and build the loopback URL structurally (CodeQL #66).
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new RangeError(`invalid mock bridge port: ${String(port)}`);
  }
  const safePort = port & 0xffff;
  const url = new URL("ws://127.0.0.1/?token=e2e");
  url.port = String(safePort);
  const ws = new WebSocket(url.toString());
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
 *  control call included, so the app's way back is the first port again and a control call's is the new one (`readsWhileGone`). `afterEach`
 *  brings it back whatever the test did, so one test that failed offline does not leave the next with a bridge nobody can reach. */
let gone: number | null = null;
async function bridgeGoes(): Promise<void> {
  const moved = Number((await mock("mock.move", { on: true })).port);
  expect(Number.isInteger(moved) && moved >= 1 && moved <= 65535, `invalid moved mock bridge port: ${String(moved)}`).toBe(true);
  gone = moved & 0xffff;
}
async function bridgeComes(): Promise<void> {
  // The way back is a plain GET on the first port, which takes no WebSocket while the bridge is moved but answers HTTP, and the bridge does
  // nothing when it was not moved, so this is asked every time and does not lean on `gone`. When `bridgeComes` fails in `afterEach`, Playwright
  // replaces the worker: the new one starts with `gone` null against the same stand-in bridge, with the same ports, which is still moved, and
  // its `beforeEach` could not put it back before `mock.reset` by the port this file had remembered (CodeRabbit, 5 Dec 2026).
  const reply = await fetch(`http://127.0.0.1:${MOCK}/mock/unmove?token=e2e`);
  await reply.text();
  expect(reply.status, "the bridge's way back on its first port").toBe(200);
  // `gone` is cleared only once the bridge has answered: a restore that could not reach it leaves the moved listener up, and the first port
  // then destroys every WebSocket, so the next test's setup tries this again before it asks that port for anything
  gone = null;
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
  await bridgeComes();
  await mock("mock.reset");
  await mock("mock.team", { on: true });
});
test.afterEach(bridgeComes);

test("mockAt refuses non-integer and out-of-range ports before opening a WebSocket", async () => {
  for (const bad of [0, -1, 65536, 1.5, Number.NaN, "80@evil.test" as unknown as number]) {
    await expect(mockAt(bad, "mock.calls")).rejects.toThrow(RangeError);
  }
});

test.describe("See the team", () => {
  test("the column is the reading width and sits in the middle of a wide window (QA round 2)", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await openTeam(page);
    const box = await page.locator('[data-testid="page-team"] .pane').boundingBox();
    const page_ = await page.getByTestId("page-team").boundingBox();
    expect(box && page_).toBeTruthy();
    expect(box!.width).toBeLessThanOrEqual(736);
    // the same room on both sides, to a pixel or two
    const left = box!.x - page_!.x;
    const right = page_!.x + page_!.width - (box!.x + box!.width);
    expect(Math.abs(left - right)).toBeLessThanOrEqual(2);
    expect(left).toBeGreaterThan(40);
  });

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

  test("arrow keys, Home and End move among the tiles, and a tile opens its member's page, then the chat", async ({ page }) => {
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
    // Enter on a tile opens that member's own page (item 237l), and Message there opens the chat
    await page.getByTestId("team-friren").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("member-page")).toHaveAttribute("data-member", "friren");
    // the tile that held the focus is gone: Back takes it, so the keyboard is not left on the page body (CodeRabbit on #849)
    await expect(page.getByTestId("member-back")).toBeFocused();
    await page.getByTestId("member-message").click();
    await chatOpen(page, "friren");
  });

  test("ArrowDown goes to the tile under the focused one, to the last tile from a column with nothing under it, and stays on the bottom row (CodeRabbit, 5 Dec 2026)", async ({ page }) => {
    // A fixed window and a team of five members, so the grid is a shape the assertions can name: the page's grid stops at 800px, which is four
    // tiles to a row, so the second row is Pim's tile under Kami's and the Add tile under Friren's, with nothing under the other two columns.
    await page.setViewportSize({ width: 1280, height: 820 });
    // Pim is on the team in the runtime and on this computer's roster, which is the list the page draws its tiles from
    await mock("team.add", { member: "pim" });
    await page.addInitScript(() => localStorage.setItem("manut.roster", JSON.stringify(["kami", "friren", "default", "omh-tui", "pim"])));
    await openTeam(page);
    const order =["team-kami", "team-friren", "team-default", "team-omh-tui", "team-pim", "team-add-tile"];
    await expect.poll(() => tiles(page).evaluateAll((els) => els.map((e) => e.querySelector("[data-tile]")?.getAttribute("data-testid")))).toEqual(order);
    // the layout is read from the page, so a grid that changed its shape fails here and not as a focus that went somewhere else
    const at = await Promise.all(order.map((id) => page.getByTestId(id).evaluate((e) => ({ left: Math.round(e.getBoundingClientRect().left), top: Math.round(e.getBoundingClientRect().top) }))));
    expect(new Set(at.slice(0, 4).map((p) => p.top)).size, "four tiles in the first row").toBe(1);
    expect(at[4]!.top, "Pim under the first row").toBeGreaterThan(at[0]!.top);
    expect(at[5]!.top, "the Add tile beside Pim").toBe(at[4]!.top);
    expect(at[4]!.left, "Pim under Kami").toBe(at[0]!.left);
    expect(at[5]!.left, "the Add tile under Friren").toBe(at[1]!.left);

    const down = async (from: string, to: string) => {
      await page.getByTestId(from).focus();
      await page.keyboard.press("ArrowDown");
      await expect(page.getByTestId(to), `Down from ${from}`).toBeFocused();
    };
    // the tile in the same column of the next row
    await down("team-kami", "team-pim");
    await down("team-friren", "team-add-tile");
    // a column with no tile under it: the last tile, which is the short row's end, and not nowhere
    await down("team-default", "team-add-tile");
    await down("team-omh-tui", "team-add-tile");
    // the bottom row has no row under it: the focus stays where it is
    await down("team-pim", "team-pim");
    await down("team-add-tile", "team-add-tile");
    // and Up is the way back: the same column of the row above
    await page.keyboard.press("ArrowUp");
    await expect(page.getByTestId("team-friren")).toBeFocused();
    await page.getByTestId("team-pim").focus();
    await page.keyboard.press("ArrowUp");
    await expect(page.getByTestId("team-kami")).toBeFocused();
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

  test("a tile's menu has the flow's order, pauses one member and resumes it, and ends with Remove… after a line", async ({ page }) => {
    await openTeam(page);
    await page.getByTestId("team-more-friren").click();
    const menu = page.getByTestId("team-menu-friren");
    await expect(menu.getByRole("menuitem")).toHaveText(["Message", "Edit look", "Pause", "Pin to top", "Restart", "Remove…"]);
    await expect(page.getByTestId("team-menu-remove-friren")).toHaveAttribute("aria-haspopup", "dialog");
    await expect(page.getByTestId("team-menu-remove-friren")).toHaveAccessibleName("Remove Friren, opens a confirmation");
    // Pause for one member (the redesign's "Pause or remove one member"): Friren alone is held, and says who paused it
    await expect(page.getByTestId("team-menu-pause-friren")).not.toHaveAttribute("aria-disabled", "true");
    await page.getByTestId("team-menu-pause-friren").click();
    await expect(menu).toHaveCount(0);
    expect((await calls("team.pauseMember")).map((c) => c.params)).toEqual([{ member: "friren" }]);
    expect((await calls("team.pause")).length).toBe(0);
    await expect(toasts(page).first()).toContainText("Friren is paused.");
    await expect(page.getByTestId("team-status-friren")).toHaveText("Paused");
    await expect(page.getByTestId("team-line-friren")).toContainText("Paused by you");
    await expect(page.getByTestId("team-status-kami")).not.toHaveText("Paused");
    await expect(page.getByTestId("pause-banner")).toHaveCount(0);
    await shot(page, "pause-one");
    // the menu now offers Resume in its place, which puts Friren back to work
    await page.getByTestId("team-more-friren").click();
    await expect(menu.getByRole("menuitem")).toHaveText(["Message", "Edit look", "Resume", "Pin to top", "Restart", "Remove…"]);
    await page.getByTestId("team-menu-resume-friren").click();
    expect((await calls("team.resumeMember")).map((c) => c.params)).toEqual([{ member: "friren" }]);
    await expect(page.getByTestId("team-status-friren")).not.toHaveText("Paused");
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

  test("a question that was open when the connection went holds its confirm, says why, and sends nothing; Keep still answers it (CodeRabbit, 5 Dec 2026)", async ({ page }) => {
    await openTeam(page);
    // the two questions are open before the connection goes: Pause everyone's, and a removal's
    await page.getByTestId("pause-open").click();
    await expect(page.getByTestId("pause-dialog")).toBeVisible();
    await bridgeGoes();
    await expect(page.getByTestId("team-offline")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("pause-confirm")).toBeDisabled();
    await expect(page.getByTestId("pause-confirm-offline")).toHaveText("You're offline");
    await expect(page.getByTestId("pause-keep")).toBeEnabled();
    await shot(page, "pause-ask-offline");
    // the safe answer settles the question as it did, and the held confirm sent nothing to the runtime
    await page.getByTestId("pause-keep").click();
    await expect(page.getByTestId("pause-dialog")).toHaveCount(0);
    await bridgeComes();
    await expect(page.getByTestId("team-offline")).toHaveCount(0, { timeout: 30_000 });
    expect(await calls("team.pause")).toHaveLength(0);
  });

  test("a removal's question that was open when the connection went holds its Remove and says why, and Keep answers it (CodeRabbit, 5 Dec 2026)", async ({ page }) => {
    await openTeam(page);
    await page.getByTestId("team-more-friren").click();
    await page.getByTestId("team-menu-remove-friren").click();
    await expect(page.getByTestId("team-remove-dialog")).toBeVisible();
    await bridgeGoes();
    await expect(page.getByTestId("team-offline")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("team-remove-confirm")).toBeDisabled();
    await expect(page.getByTestId("team-remove-offline")).toHaveText("You're offline");
    await expect(page.getByTestId("team-remove-keep")).toBeEnabled();
    await page.getByTestId("team-remove-keep").click();
    await expect(page.getByTestId("team-remove-dialog")).toHaveCount(0);
    // the keyboard is back on the member's More button, where it was when the menu opened (QA of 5 Dec 2026)
    await expect(page.getByTestId("team-more-friren")).toBeFocused();
    await bridgeComes();
    await expect(page.getByTestId("team-offline")).toHaveCount(0, { timeout: 30_000 });
    // the held Remove sent nothing: no removal reached the runtime, offline or when the connection came back
    expect(await calls("team.remove")).toHaveLength(0);
    await expect(page.getByTestId("team-row-friren")).toBeVisible();
  });

  test("a team of Manut alone suggests the three ready roles, and one opens the Add dialog already on it", async ({ page }) => {
    await openAlone(page);
    await expect(tiles(page).filter({ has: page.getByTestId("team-default") })).toHaveCount(1);
    const suggest = page.getByTestId("team-suggest");
    await expect(suggest).toContainText("Most teams start with:");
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
    // the three ready roles, the first with the focus, and Start from scratch last, enabled to open Character Studio
    await expect(page.getByRole("group", { name: "Ready roles" }).getByRole("button")).toHaveCount(3);
    await expect(page.getByTestId("addm-role-nam")).toBeFocused();
    await expect(page.getByTestId("addm-scratch")).not.toHaveAttribute("aria-disabled", "true");
    await shot(page, "add-1-role");
    // Clicking Start from scratch opens Character Studio, and Escape closes it without adding a member
    await page.getByTestId("addm-scratch").click();
    const studio = page.getByTestId("char-studio");
    await expect(studio).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(studio).toHaveCount(0);
    // Reopen Add a member: Escape asks nothing and keeps nothing, and focus returns to what opened the dialog
    await page.getByTestId("team-add-tile").click();
    await expect(dialog).toBeVisible();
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
    await expect(page.getByTestId("addm-role-pim")).toHaveAttribute("aria-current", "true");
    await expect(page.getByTestId("addm-role-nam")).not.toHaveAttribute("aria-current", "true");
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
    expect(added[0]!.params).toEqual({ member: "pim", addId: expect.any(String) });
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

  test("Enter in the name goes on to the sign-in step and adds nobody, and Later pressed twice adds the member once, which appears once (CodeRabbit, 5 Dec 2026)", async ({ page }) => {
    await openTeam(page);
    await page.getByTestId("team-add-open").click();
    await page.getByTestId("addm-role-ton").click();
    // Enter in the name field is Next, as in a form: Ton works through a sign-in, so the last step is the third, and nothing is added yet
    await expect(page.getByTestId("addm-name")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("addm")).toHaveAttribute("data-step", "connect");
    expect(await calls("team.add")).toHaveLength(0);
    // the last step is pressed twice at once: the second press finds the add under way and does nothing
    await page.getByTestId("addm-later").dblclick();
    await expect(page.getByTestId("team-row-ton")).toBeVisible();
    expect(await calls("team.add")).toHaveLength(1);
    await expect(page.locator('[data-testid="team-row-ton"]')).toHaveCount(1);
  });

  test("a Later that is refused keeps both choices, and Later again adds the member without opening Customize (CodeRabbit, 5 Dec 2026)", async ({ page }) => {
    await openTeam(page);
    await mock("mock.teamRefuse", { which: "team.add", code: "internal", message: "The team could not take another member." });
    await page.getByTestId("team-add-open").click();
    await page.getByTestId("addm-role-nam").click();
    await page.getByTestId("addm-add").click();
    await page.getByTestId("addm-later").click();
    await expect(page.getByTestId("addm-error")).toContainText("Couldn't add Nam. Nothing was created.");
    // neither button turns into a Try again that would choose for the owner
    await expect(page.getByTestId("addm-later")).toHaveAccessibleName("Later");
    await expect(page.getByTestId("addm-connect")).toHaveAccessibleName("Connect a sign-in");
    await page.getByTestId("addm-later").click();
    await expect(page.getByTestId("addm")).toHaveCount(0);
    await expect(page.getByTestId("team-row-nam")).toBeVisible();
    await expect(page.getByTestId("page-customize")).toHaveCount(0);
    expect(await calls("team.add")).toHaveLength(2);
  });

  test("a refused add says so in the dialog, keeps what was chosen and adds on the same choice again", async ({ page }) => {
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
    // the kit's Button holds its idle and busy faces in one cell and reads only the shown one, so the name is what says it: each choice keeps
    // its own words, and the alert says what went wrong
    await expect(page.getByTestId("addm-connect")).toHaveAccessibleName("Connect a sign-in");
    await expect(page.getByTestId("addm-later")).toHaveAccessibleName("Later");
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

  test("an add whose reply is lost is found on the team, so the dialog goes on and the owner is not left to check the roster (CodeRabbit, 5 Dec 2026)", async ({ page }) => {
    await openTeam(page);
    // the bridge makes the member and then refuses, as the connected runtime's `unavailable` does for a reply that never came back
    await mock("mock.teamRefuse", { which: "team.add", code: "unavailable", message: "No reply from the API. Checking whether it changed.", after: true });
    await page.getByTestId("team-add-open").click();
    await page.getByTestId("addm-role-nam").click();
    await page.getByTestId("addm-name").fill("Mali");
    await page.getByTestId("addm-add").click();
    await page.getByTestId("addm-connect").click();
    // the team, read again, lists Nam: the add is not called refused ("Nothing was created" would be false), and Connect goes on to Customize
    await expect(page.getByTestId("page-customize")).toBeVisible();
    await expect(page.getByTestId("addm-error")).toHaveCount(0);
    // With idempotent addId (item 327b), the lost-reply retry sends the exact same addId, the server recognises our own add and
    // confirms it, so renaming to Mali is safe and Connect goes on to Customize.
    const addCalls = await calls("team.add");
    expect(addCalls).toHaveLength(2);
    expect(addCalls[0]!.params.addId).toBeTruthy();
    expect(addCalls[1]!.params.addId).toBe(addCalls[0]!.params.addId);
    await page.getByTestId("menu-team").click();
    await expect(page.getByTestId("team-row-nam")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("team-nam").locator(".tt-name")).toHaveText("Mali");
  });

  test("a role another device adds while the dialog is open stays drawn, says it can't be added and holds Connect and Later, and Back goes to the roles (CodeRabbit, 5 Dec 2026)", async ({ page }) => {
    await openTeam(page);
    await page.getByTestId("team-add-open").click();
    await page.getByTestId("addm-role-nam").click();
    await page.getByTestId("addm-add").click();
    await expect(page.getByTestId("addm")).toHaveAttribute("data-step", "connect");
    // another device adds Nam: the bridge tells the app the team changed, and the app reads it again without Nam on offer
    await mock("team.add", { member: "nam" });
    const gone = page.getByTestId("addm-gone");
    await expect(gone).toContainText("Nam can't be added any more. It may already be on your team.");
    // the step keeps its body, and its buttons say why they cannot be pressed instead of doing nothing
    await expect(page.getByTestId("addm").locator(".am-h")).toContainText("Nam");
    await expect(page.getByTestId("addm-connect")).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByTestId("addm-later")).toHaveAttribute("aria-disabled", "true");
    await page.getByTestId("addm-connect").click({ force: true });
    await page.getByTestId("addm-later").click({ force: true });
    expect(await calls("team.add")).toHaveLength(1);
    await page.getByTestId("addm-back").click();
    await expect(page.getByTestId("addm")).toHaveAttribute("data-step", "role");
    await expect(page.getByTestId("addm-role-nam")).toHaveCount(0);
  });

  test("an add that got no reply, with the team not readable to say whether it went through, says it is not known, keeps what was chosen and adds on the same choice again (CodeRabbit, 5 Dec 2026)", async ({ page }) => {
    await openTeam(page);
    await page.getByTestId("team-add-open").click();
    await page.getByTestId("addm-role-nam").click();
    await page.getByTestId("addm-name").fill("Mali");
    await page.getByTestId("addm-add").click();
    // Both the initial add and its one idempotent retry get no reply, and the team cannot be read either: the dialog says it is not known.
    await mock("mock.teamRefuse", { which: "team.add", code: "unavailable", message: "No reply from the API. Checking whether it changed.", times: 2 });
    await mock("mock.teamRefuse", { which: "team.state", code: "unavailable", message: "No reply from the API." });
    await page.getByTestId("addm-connect").click();
    const error = page.getByTestId("addm-error");
    await expect(error).toContainText("Couldn't tell whether Mali was added. Check your team, then try again.");
    // the dialog may not say what it does not know
    await expect(error).not.toContainText("Nothing was created");
    await expect(error).toContainText("No reply from the API. Checking whether it changed.");
    await expect(page.getByTestId("addm-connect")).toHaveAccessibleName("Connect a sign-in");
    await shot(page, "add-unsure");
    const firstTry = await calls("team.add");
    expect(firstTry).toHaveLength(2);
    // Pressing Connect again reuses the exact same addId and succeeds once the refusals are spent.
    await page.getByTestId("addm-connect").click();
    await expect(page.getByTestId("page-customize")).toBeVisible();
    const afterRetry = await calls("team.add");
    expect(afterRetry).toHaveLength(3);
    expect(afterRetry[2]!.params.addId).toBe(firstTry[0]!.params.addId);
  });

  test("the focus follows the dialog's steps: to Connect after Next, and to the name again after Back, never to the page behind", async ({ page }) => {
    // The bridge's runtime renames members, so this is the walk with a name field. Where the name is the runtime's (Connected) the two steps
    // would start on one target if the rule were not kept, and a browser here cannot be that runtime: addMemberRules.test.ts `focusStart`
    // holds the rule for both.
    await openTeam(page);
    await page.getByTestId("team-add-open").click();
    await page.getByTestId("addm-role-ton").click();
    await expect(page.getByTestId("addm-name")).toBeFocused();
    // Next is pressed and goes with its step, and the focus is not left on the page body: the keyboard goes on from the new step's first answer
    await page.getByTestId("addm-add").click();
    await expect(page.getByTestId("addm")).toHaveAttribute("data-step", "connect");
    await expect(page.getByTestId("addm-connect")).toBeFocused();
    // Tab stays inside the dialog from there
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid="addm"]'))).toBe(true);
    // Back goes to the name, which has the focus again
    await page.getByTestId("addm-back").click();
    await expect(page.getByTestId("addm")).toHaveAttribute("data-step", "name");
    await expect(page.getByTestId("addm-name")).toBeFocused();
  });

  test("a name that another member takes while the dialog waits on its last step is said there, holds Connect and Later, and adds nobody (CodeRabbit, 5 Dec 2026)", async ({ page }) => {
    await openTeam(page);
    await page.getByTestId("team-add-open").click();
    await page.getByTestId("addm-role-ton").click();
    await page.getByTestId("addm-name").fill("Mali");
    await page.getByTestId("addm-add").click();
    await expect(page.getByTestId("addm")).toHaveAttribute("data-step", "connect");
    await expect(page.getByTestId("addm-name-problem")).toHaveCount(0);
    await expect(page.getByTestId("addm-connect")).not.toHaveAttribute("aria-disabled", "true");
    // Friren is given that name from somewhere else, and the team here hears of it while the dialog is open
    await mock("bots.rename", { bot: "friren", name: "Mali" });
    const taken = "You already have a Mali. Try another name.";
    await expect(page.getByTestId("addm-name-problem")).toHaveText(taken);
    await shot(page, "add-3-name-taken");
    for (const id of ["addm-connect", "addm-later"]) {
      await expect(page.getByTestId(id)).toHaveAttribute("aria-disabled", "true");
      await expect(page.getByTestId(id)).toHaveAccessibleDescription(taken);
    }
    // a press on either does nothing: nobody is added, with the name or without it
    await page.getByTestId("addm-later").click({ force: true });
    await page.getByTestId("addm-connect").click({ force: true });
    await expect(page.getByTestId("addm")).toBeVisible();
    expect(await calls("team.add")).toHaveLength(0);
    // Back goes to the field, which says the same, and another name frees the buttons
    await page.getByTestId("addm-back").click();
    await expect(page.getByTestId("addm-name")).toHaveAccessibleDescription(taken);
    await page.getByTestId("addm-name").fill("Mint");
    await page.getByTestId("addm-add").click();
    await expect(page.getByTestId("addm")).toHaveAttribute("data-step", "connect");
    await expect(page.getByTestId("addm-name-problem")).toHaveCount(0);
    await expect(page.getByTestId("addm-later")).not.toHaveAttribute("aria-disabled", "true");
    await page.getByTestId("addm-later").click();
    await expect(page.getByTestId("team-row-ton")).toBeVisible();
    expect((await calls("team.add")).map((c) => c.params)).toEqual([expect.objectContaining({ member: "ton", addId: expect.any(String) })]);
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
    // Keep working, like Escape, gives the keyboard back to Pause everyone, the button that asked (QA of 5 Dec 2026)
    await expect(page.getByTestId("pause-open")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(question).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(question).toHaveCount(0);
    await expect(page.getByTestId("pause-open")).toBeFocused();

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

    // on every page, first in the page, where the keyboard reaches Resume before anything else of the page's; the side menu, the same on
    // every page, comes before the page (docs/design/redesign/flows/team.md, "Keyboard and screen reader")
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
    // Settings is a window over the page (item 326): the side menu is behind it, so the window is closed before the menu is used
    await page.getByTestId("settings-close").click();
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

  test("in Practice, where every answer comes in the same turn, Pause and Resume settle and the page and the banner do not hand the team back and forth (CodeRabbit, 5 Dec 2026)", async ({ page }) => {
    // The page takes the team another place settled and publishes the team it reads itself. When both change in one commit, each must go by
    // the shared place as it is then: going by the one the render saw, the two swapped their teams for ever, until the page said it did not load.
    await page.addInitScript(() => {
      (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    });
    await page.goto("/");
    await expect(page.getByTestId("page-home")).toBeVisible();
    await page.getByTestId("menu-team").click();
    await expect(page.getByTestId("page-team")).toBeVisible();
    await page.getByTestId("pause-open").click();
    await page.getByTestId("pause-confirm").click();
    await expect(page.getByTestId("pause-banner")).toBeVisible();
    await expect(page.getByTestId("pause-side")).toBeVisible();
    await expect(page.getByText("This page did not load.")).toHaveCount(0);
    // the banner's Resume ends it for the page too
    await page.getByTestId("pause-banner-resume").click();
    await expect(page.getByTestId("pause-banner")).toHaveCount(0);
    await expect(page.getByTestId("pause-side")).toHaveCount(0);
    await expect(page.getByTestId("pause-open")).toBeVisible();
    await expect(page.getByText("This page did not load.")).toHaveCount(0);
  });

  test("each announcement of a change of status is a new element of the live region, so words that repeat are heard again (CodeRabbit, 5 Dec 2026)", async ({ page }) => {
    await openTeam(page);
    const say = page.getByTestId("team-say");
    await expect(say.locator("span")).toHaveCount(0);
    await page.getByTestId("pause-open").click();
    await page.getByTestId("pause-confirm").click();
    await expect(say).toContainText("Friren: Paused");
    const first = await say.locator("span").elementHandle();
    expect(first).not.toBeNull();
    await page.getByTestId("pause-resume").click();
    await expect(say).toContainText("Friren: Free");
    // the region holds the one announcement now, in a new element: the first was taken out and not written over
    expect(await first!.evaluate((el) => el.isConnected)).toBe(false);
    await expect(say.locator("span")).toHaveCount(1);
  });

  test("the banner's Resume on My team is followed by the page: a pause that flags no member does not leave its details and Resume there (CodeRabbit, 5 Dec 2026)", async ({ page }) => {
    // the pause holds routines alone, so no member's status changes when it ends and nothing makes the page read the team again
    await mock("mock.team", { on: true, paused: true, holds: "routines" });
    await openTeam(page);
    await expect(page.getByTestId("pause-banner")).toBeVisible();
    await expect(page.getByTestId("pause-side")).toBeVisible();
    await expect(page.getByTestId("pause-open")).toHaveCount(0);
    await page.getByTestId("pause-banner-resume").click();
    await expect(page.getByTestId("pause-banner")).toHaveCount(0);
    // the page took the team the banner settled: the details and their Resume are gone, and Pause everyone is offered again
    await expect(page.getByTestId("pause-side")).toHaveCount(0);
    await expect(page.getByTestId("pause-open")).toBeVisible();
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
    // and the page does not pretend it read it: it says so above the tiles
    await expect(page.getByTestId("team-load-error")).toBeVisible();
    // the connection goes and comes back: the team is read again, and now the page and the banner both know
    await bridgeGoes();
    await expect(page.getByTestId("team-offline")).toBeVisible({ timeout: 15_000 });
    await bridgeComes();
    await expect(page.getByTestId("pause-banner")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("pause-resume")).toBeVisible();
    await expect(page.getByTestId("pause-side")).toBeVisible();
    await expect(page.getByTestId("team-load-error")).toHaveCount(0);
  });

  test("a read of the team that the runtime refuses on an open connection is said above the tiles, with Try again, which reads it (CodeRabbit, 5 Dec 2026)", async ({ page }) => {
    await openTeam(page);
    await expect(page.getByTestId("team-load-error")).toHaveCount(0);
    const before = await reads();
    await mock("mock.teamRefuse", { which: "team.state", code: "unavailable", message: "Try again in a moment.", times: 2 });
    await mock("team.pause");
    await expect.poll(reads).toBeGreaterThanOrEqual(before + 2);
    const note = page.getByTestId("team-load-error");
    await expect(note).toBeVisible();
    await expect(note).toContainText("Couldn't load the team.");
    await expect(note).toContainText("Only this page failed to read the team. Nothing about your team was changed.");
    await shot(page, "read-refused");
    // the members are the app's own and are still on the page, which is not the empty state of a team that could not be reached at all
    await expect(tiles(page)).toHaveCount(5);
    await expect(page.getByTestId("pause-resume")).toHaveCount(0);
    // Try again asks the runtime once more; the refusal was for two calls, so this one answers, and the page then knows the team is paused
    const asked = await reads();
    await page.getByTestId("team-retry").click();
    await expect.poll(reads).toBeGreaterThan(asked);
    await expect(note).toHaveCount(0);
    await expect(page.getByTestId("pause-side")).toBeVisible();
    // what the page reads is what the banner shows, so Resume is there too
    await expect(page.getByTestId("pause-banner")).toBeVisible();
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

  test("names a member that shares its name with another as its tile does, with its role, and still removes it by its id (CodeRabbit, 5 Dec 2026)", async ({ page }) => {
    await openTeam(page);
    // Friren takes Kami's name: the two tiles now say which is which by the role after the name
    await mock("bots.rename", { bot: "friren", name: "Kami" });
    const named = page.getByTestId("team-friren").locator(".tt-name");
    await expect(named).toContainText("Kami · ");
    const tile = (await named.textContent())!.trim();
    await page.getByTestId("team-more-friren").click();
    await page.getByTestId("team-menu-remove-friren").click();
    const question = page.getByTestId("team-remove-dialog");
    await expect(question).toContainText(`Remove ${tile} from the team?`);
    await page.getByTestId("team-remove-confirm").click();
    await expect(page.getByTestId("team-row-friren")).toHaveCount(0);
    await expect(toasts(page).first()).toContainText(`${tile} was removed from the team.`);
    expect((await calls("team.remove")).map((c) => (c.params as { member: string }).member)).toEqual(["friren"]);
    await expect(page.getByTestId("team-row-kami")).toBeVisible();
  });

  test("removes through one approval that settles once, says so with Undo, and Undo puts the member back from its template", async ({ page }) => {
    const modelOf = async (bot: string) => (((await mock("bots.list")).bots as { name: string; model: string }[]).find((b) => b.name === bot) ?? { model: "" }).model;
    expect(await modelOf("friren")).toBe("Sonnet 5.5");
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
    expect((await calls("team.add")).map((c) => c.params)).toEqual([expect.objectContaining({ member: "friren", addId: expect.any(String) })]);
    // the member is the one it was: its own model, and not the lead's that a member made from a template starts on (CodeRabbit, 5 Dec 2026)
    expect(await modelOf("friren")).toBe("Sonnet 5.5");
  });

  test("a removal's Undo leaves the shelf when the member is added again, so no older Undo stands over a later removal (CodeRabbit, 5 Dec 2026)", async ({ page }) => {
    await openTeam(page);
    const addNam = async () => {
      await page.getByTestId("team-add-open").click();
      await page.getByTestId("addm-role-nam").click();
      await page.getByTestId("addm-add").click();
      await page.getByTestId("addm-later").click();
      await expect(page.getByTestId("addm")).toHaveCount(0);
      await expect(page.getByTestId("team-row-nam")).toBeVisible();
    };
    const removeNam = async () => {
      await page.getByTestId("team-more-nam").click();
      await page.getByTestId("team-menu-remove-nam").click();
      await page.getByTestId("team-remove-confirm").click();
      await expect(page.getByTestId("team-row-nam")).toHaveCount(0);
    };
    const undos = toasts(page).filter({ hasText: "Nam was removed from the team." });
    await addNam();
    await removeNam();
    await expect(undos).toHaveCount(1);
    // the owner adds Nam again from the dialog, not with Undo: that Undo has nothing left to offer, and is taken off the shelf
    await addNam();
    await expect(undos).toHaveCount(0);
    // and the next removal brings its own Undo, the only one
    await removeNam();
    await expect(undos).toHaveCount(1);
    await expect(undos.getByRole("button", { name: "Undo" })).toHaveCount(1);
    expect(await calls("team.add")).toHaveLength(2);
  });

  test("a standalone profile is on the page but not on the team, so its menu has no Remove…, and a member's has (CodeRabbit, 5 Dec 2026)", async ({ page }) => {
    await openTeam(page);
    await page.getByTestId("team-more-omh-tui").click();
    await expect(page.getByTestId("team-menu-omh-tui")).toBeVisible();
    await expect(page.getByTestId("team-menu-remove-omh-tui")).toHaveCount(0);
    await expect(page.getByTestId("team-menu-omh-tui").getByRole("menuitem").filter({ hasText: "Remove" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.getByTestId("team-more-friren").click();
    await expect(page.getByTestId("team-menu-remove-friren")).toBeVisible();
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
    // a runtime with no team ops says the same on every try, so the page offers no Try again that could not mend it (CodeRabbit, 5 Dec 2026)
    await expect(page.getByTestId("team-load-error")).toHaveCount(0);
    await expect(page.getByTestId("team-retry")).toHaveCount(0);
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

// A person with two shops of their own. The team ops name no shop: the runtime acts on the one it shows, so every team the app holds (the
// banner's, the page's, the one an Undo adds a member back to) is one shop's, and is never carried to the other (CodeRabbit, 5 Dec 2026).
test.describe("two shops of one owner", () => {
  const MALI = { id: "pilot:a", name: "Northlight Studio", owner: "Fon", role: "owner" };
  const DOK = { id: "pilot:b", name: "Ran Dok", owner: "Fon", role: "owner" };
  /** The switcher as a person uses it: the workspace's name, then the other shop. */
  async function switchTo(page: Page, name: string) {
    await page.getByTestId("shop-switch").click();
    await page.getByTestId("shop-menu").getByRole("menuitemradio").filter({ hasText: name }).click();
    await expect(page.getByTestId("shop-switch")).toContainText(name);
  }
  /** Waits until the app knows the shown shop's team as `state`, without opening My team: the window says what the shared place holds for the
   *  shop shown (`data-team`, App.tsx), and with no page of the team open only the banner reads it. The banner draws nothing both for a team
   *  that works and for one it has not read, so its absence says the shop is not paused only from here. A `team.state` in the bridge's record
   *  does not say the app applied the answer, and My team would read the team itself, which could stand in for a banner that never read it
   *  (CodeRabbit, 5 Dec 2026). */
  async function teamKnownAs(page: Page, state: "paused" | "working") {
    await expect(page.getByTestId("window")).toHaveAttribute("data-team", state);
  }
  /** The app, started in Northlight Studio with its whole start done, so a switch is not racing it. */
  async function openApp(page: Page) {
    await page.goto("/");
    await chatOpen(page);
    await startDone(page);
  }
  test.beforeEach(async () => {
    await mock("mock.shops", { shops: [MALI, DOK], current: MALI.id });
  });
  // A worker's bridge outlives this file: a spec that starts with no shops would find the person at these two.
  test.afterAll(async () => {
    await mock("mock.reset");
  });

  test("the banner is the shop shown's: one shop's pause is not drawn over the other, and comes back with its shop", async ({ page }) => {
    // Northlight Studio is paused and Ran Dok is not, and the pause holds routines alone, which flags no member: nothing the app already knew changes
    // with the switch, so only a read of the shop that is shown can say which banner is true
    await mock("mock.team", { on: true, holds: "routines", shops: { [MALI.id]: { paused: true }, [DOK.id]: { paused: false } } });
    await openApp(page);
    const banner = page.getByTestId("pause-banner");
    await expect(banner).toBeVisible();
    await switchTo(page, DOK.name);
    // the banner has read Ran Dok's own team, which nobody had read before, and it is not paused: only now does the banner's absence say so
    await teamKnownAs(page, "working");
    await expect(banner).toHaveCount(0);
    await switchTo(page, MALI.name);
    await expect(banner).toBeVisible();
    await expect(page.getByTestId("pause-banner-resume")).toBeVisible();
  });

  test("a Resume in one shop does not resume the other: its banner is there when the switcher shows it, and the shop that was resumed stays resumed", async ({ page }) => {
    await mock("mock.team", { on: true, holds: "routines", shops: { [MALI.id]: { paused: true }, [DOK.id]: { paused: true } } });
    await openApp(page);
    const banner = page.getByTestId("pause-banner");
    await expect(banner).toBeVisible();
    await page.getByTestId("pause-banner-resume").click();
    await expect(banner).toHaveCount(0);
    await switchTo(page, DOK.name);
    await expect(banner).toBeVisible();
    await switchTo(page, MALI.name);
    // The app knows Northlight Studio as working from the Resume's own answer, so the window says so at once; the runtime is asked directly that it
    // still is (the stand-in answers for the shop it shows, Northlight Studio again), and only then does the banner's absence say it stayed resumed.
    await teamKnownAs(page, "working");
    expect((await mock("team.state")).paused).toBe(false);
    await expect(banner).toHaveCount(0);
    // the one Resume went to the runtime while it showed Northlight Studio
    expect(await calls("team.resume")).toHaveLength(1);
  });

  test("My team draws the pause of the shop shown, and reads the other's when the switcher shows it", async ({ page }) => {
    await mock("mock.team", { on: true, holds: "routines", shops: { [MALI.id]: { paused: true }, [DOK.id]: { paused: false } } });
    await openTeam(page);
    await expect(page.getByTestId("pause-side")).toBeVisible();
    await expect(page.getByTestId("pause-open")).toHaveCount(0);
    await switchTo(page, DOK.name);
    await page.getByTestId("menu-team").click();
    await expect(page.getByTestId("page-team")).toBeVisible();
    await expect(page.getByTestId("team-row-friren")).toBeVisible();
    // enabled, not only drawn: the button is there, disabled, while the team is read, so this is the page that has read Ran Dok's team, and
    // only then is the absence of the paused details the answer for that shop and not the page still loading
    await expect(page.getByTestId("pause-open")).toBeVisible();
    await expect(page.getByTestId("pause-open")).toBeEnabled();
    // and not a read that failed, which leaves Pause everyone enabled too: that draws its error in the same render as the button, and there is none
    await expect(page.getByTestId("team-load-error")).toHaveCount(0);
    // A refusal no retry mends (`unknown_op`) draws no error either, so the read is proven by what only a read that worked gives: Remove in
    // Friren's menu, which needs the members the team's state lists and its templates. This is My team's own read, so unlike the banner
    // specs it is the right sign here (CodeRabbit, 5 Dec 2026).
    await page.getByTestId("team-more-friren").click();
    await expect(page.getByTestId("team-menu-remove-friren")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("pause-side")).toHaveCount(0);
  });

  test("Undo for a removal made in one shop is not carried out in the other: a toast says so and nobody is added", async ({ page }) => {
    await openTeam(page);
    await startDone(page);
    await page.getByTestId("team-more-friren").click();
    await page.getByTestId("team-menu-remove-friren").click();
    await page.getByTestId("team-remove-confirm").click();
    const removed = toasts(page).filter({ hasText: "Friren was removed from the team." });
    await expect(removed).toHaveCount(1);
    // the person moves to their other shop before the 8 seconds are up, and the toast is still there, as a toast outlives its page
    await switchTo(page, DOK.name);
    await removed.getByRole("button", { name: "Undo" }).click();
    const elsewhere = toasts(page).filter({ hasText: "Friren was removed from another workspace. Switch back to that workspace to bring Friren back." });
    await expect(elsewhere).toHaveCount(1);
    expect(await calls("team.add")).toHaveLength(0);
    expect(await calls("team.remove")).toHaveLength(1);
    // The words promise the way back, so they carry an Undo of their own, for the same removal: pressed in the shop that made it, it brings
    // Friren back, and in the runtime's own record the add came after the switch back, while it showed Northlight Studio (CodeRabbit, 5 Dec 2026)
    await switchTo(page, MALI.name);
    await elsewhere.getByRole("button", { name: "Undo" }).click();
    await expect(toasts(page).filter({ hasText: "Friren is back on the team." })).toHaveCount(1);
    await page.getByTestId("menu-team").click();
    await expect(page.getByTestId("team-row-friren")).toBeVisible();
    const record = (await mock("mock.calls")).calls as Call[];
    const lastSwitch = record.map((c) => c.op).lastIndexOf("shops.switch");
    expect(record[lastSwitch]!.params).toEqual({ shop: MALI.id });
    expect(record.slice(lastSwitch + 1).filter((c) => c.op === "team.add").map((c) => c.params)).toEqual([
      expect.objectContaining({ member: "friren", shop: MALI.id, addId: expect.any(String) }),
    ]);
    expect(await calls("team.add")).toHaveLength(1);
    // the one Undo is for the one removal: the elsewhere toast is gone from the shelf once it has been used
    await expect(elsewhere).toHaveCount(0);
  });

  test("a first job is offered in the shop that added the member: pressed from another, the toast says where to go and nobody is opened (CodeRabbit, 5 Dec 2026)", async ({ page }) => {
    await openTeam(page);
    await startDone(page);
    await page.getByTestId("team-add-open").click();
    await page.getByTestId("addm-role-pim").click();
    await page.getByTestId("addm-add").click();
    await page.getByTestId("addm-later").click();
    await expect(page.getByTestId("team-row-pim")).toBeVisible();
    const joined = toasts(page).filter({ hasText: "Pim is here" });
    await expect(joined).toHaveCount(1);
    // the person moves to their other shop before the 8 seconds are up: a bot is named by its id alone, so the same id there is another member
    await switchTo(page, DOK.name);
    await joined.getByRole("button", { name: "Give a first job" }).click();
    await expect(toasts(page).filter({ hasText: "Pim joined your team in another workspace. Switch back to that workspace to give Pim a first job." })).toHaveCount(1);
    // and no member was opened: the one chosen in the store is still the one that was
    const chosen = await page.evaluate(async () => {
      const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { getState(): { selectedBot: string | null } } };
      return store.getStore().getState().selectedBot;
    });
    expect(chosen).not.toBe("pim");
  });
});

test.describe("Item 327b: phone layout, plan limit, Needs LINE, chat pre-fill, per-member offline time, and addId race", () => {
  test("phone width (<= 520px) shows 2 tiles per row, top-bar overflow menu with Escape focus recovery, and full-height Add sheet", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openTeam(page);
    await expect(page.getByTestId("team-add-open")).toBeHidden();
    await expect(page.getByTestId("pause-open")).toBeHidden();
    const trigger = page.getByTestId("team-top-menu-open");
    await expect(trigger).toBeVisible();
    const trigBox = await trigger.boundingBox();
    expect(trigBox!.width).toBeGreaterThanOrEqual(44);
    expect(trigBox!.height).toBeGreaterThanOrEqual(44);
    // Two tiles on row 1, third tile wraps onto row 2.
    const t0 = await tiles(page).nth(0).boundingBox();
    const t1 = await tiles(page).nth(1).boundingBox();
    const t2 = await tiles(page).nth(2).boundingBox();
    expect(Math.abs(t0!.y - t1!.y)).toBeLessThanOrEqual(2);
    expect(t2!.y).toBeGreaterThan(t0!.y + 20);
    // Overflow menu opens, Escape restores focus to trigger, and Add opens a full-width sheet.
    await trigger.click();
    const menu = page.getByTestId("team-top-menu");
    await expect(menu).toBeVisible();
    await expect(page.getByTestId("team-top-menu-pause")).toBeVisible();
    await expect(page.getByTestId("team-top-menu-add")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await trigger.click();
    await page.getByTestId("team-top-menu-add").click();
    const dlg = page.getByTestId("addm");
    await expect(dlg).toBeVisible();
    const dlgBox = await dlg.boundingBox();
    expect(dlgBox!.width).toBeGreaterThanOrEqual(388);
    expect(dlgBox!.height).toBeGreaterThanOrEqual(840);
  });

  test("plan member limit holds Add proactively and explains the workspace limit", async ({ page }) => {
    await mock("mock.team", { on: true, memberLimit: 2 });
    await openTeam(page);
    await expect(page.getByTestId("team-add-open")).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByTestId("team-add-tile")).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByTestId("team-add-why")).toHaveText("This workspace has reached its limit of 2 team members.");
  });

  test("adding Nam with Later shows a persistent Needs LINE line with Connect opening Customize on Connections", async ({ page }) => {
    await openTeam(page);
    await page.getByTestId("team-add-open").click();
    await page.getByTestId("addm-role-nam").click();
    await page.getByTestId("addm-add").click();
    await page.getByTestId("addm-later").click();
    await expect(page.getByTestId("team-needs-signin-nam")).toContainText("Needs LINE");
    await page.getByTestId("team-connect-nam").click();
    await expect(page.getByTestId("page-customize")).toBeVisible();
    await expect(page.getByTestId("customize-tab-connections")).toHaveAttribute("aria-selected", "true");
  });

  test("asking in chat to add a member for LINE customer replies offers an inline shortcut pre-filled on Nam without silent adding", async ({ page }) => {
    await page.goto("/");
    await chatOpen(page);
    const input = page.locator("textarea").first();
    await input.fill("Add a team member for customer replies on LINE");
    await input.press("Enter");
    const suggest = page.getByTestId("chat-add-member-suggest");
    await expect(suggest).toBeVisible();
    await expect(suggest).toContainText("Nam");
    expect(await calls("team.add")).toHaveLength(0);
    await page.getByTestId("chat-add-member-open").click();
    await expect(page.getByTestId("page-team")).toBeVisible();
    await expect(page.getByTestId("addm")).toBeVisible();
    await expect(page.getByTestId("addm")).toHaveAttribute("data-step", "name");
    await expect(page.getByTestId("addm-name")).toHaveValue("Nam");
    expect(await calls("team.add")).toHaveLength(0);
  });

  test("asking in a thread to add a member for LINE customer replies offers an inline shortcut pre-filled on Nam", async ({ page }) => {
    await page.goto("/");
    await chatOpen(page);
    await page.getByTestId("composer").click();
    await page.keyboard.type("./chat Team check");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("thread-chat")).toBeVisible();
    const threadInput = page.getByTestId("composer");
    await threadInput.fill("Add a team member for customer replies on LINE");
    await threadInput.press("Enter");
    const suggest = page.getByTestId("chat-add-member-suggest");
    await expect(suggest).toBeVisible();
    await expect(suggest).toContainText("Nam");
    expect(await calls("team.add")).toHaveLength(0);
    await page.getByTestId("chat-add-member-open").click();
    await expect(page.getByTestId("page-team")).toBeVisible();
    await expect(page.getByTestId("addm")).toBeVisible();
    await expect(page.getByTestId("addm")).toHaveAttribute("data-step", "name");
    await expect(page.getByTestId("addm-name")).toHaveValue("Nam");
    expect(await calls("team.add")).toHaveLength(0);
  });

  test("offline tiles show per-member As of HH:MM alongside the page offline banner", async ({ page }) => {
    await openTeam(page);
    await bridgeGoes();
    await expect(page.getByTestId("team-offline")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("team-asof-friren")).toHaveText(/^As of \d{2}:\d{2}$/);
  });

  test("another device winning the add race (already_on with distinct addId) never overwrites its custom name", async ({ page }) => {
    await openTeam(page);
    await page.getByTestId("team-add-open").click();
    await page.getByTestId("addm-role-nam").click();
    await page.getByTestId("addm-name").fill("Mali");
    await page.getByTestId("addm-add").click();
    // Simulate another device adding Nam right before our distinct addId lands: Nam is on the team when reread and the call gets already_on.
    await mock("mock.teamRefuse", { which: "team.add", code: "already_on", message: "This member is already on the team.", after: true });
    await page.getByTestId("addm-later").click();
    await expect(page.getByTestId("addm-error")).toContainText("Nam was just added on another device.");
    // The dialog never called bots.rename over the member that another device added.
    expect(await calls("bots.rename")).toHaveLength(0);
  });
});

test.describe("A member's own page and Add a member from the command menu (item 237l)", () => {
  /** Pim, who has powers in the roster the rules read, on the team and on this computer's roster, as the tile order test sets it up. */
  async function withPim(page: Page) {
    await mock("team.add", { member: "pim" });
    await page.addInitScript(() => localStorage.setItem("manut.roster", JSON.stringify(["kami", "friren", "default", "omh-tui", "pim"])));
    await openTeam(page);
  }
  test("a tile opens the member's page with its role, powers and jobs, and Back returns to that tile", async ({ page }) => {
    await withPim(page);
    await page.getByTestId("team-pim").click();
    const member = page.getByTestId("member-page");
    await expect(member).toBeVisible();
    await expect(member).toHaveAttribute("data-member", "pim");
    await expect(page.getByTestId("member-role")).not.toBeEmpty();
    await expect(page.getByTestId("member-status")).toBeVisible();
    // the powers are words and a standing answer, never a control that changes one
    await expect(page.getByTestId("member-power-draft_posts")).toContainText("Allowed");
    await expect(page.getByTestId("member-power-publish_posts")).toContainText("Asks first");
    await expect(member.locator("select, input[type=checkbox]")).toHaveCount(0);
    // this bridge has no job list, so the read is refused: the page says it could not read them and offers Try again, and never says there
    // are none (Practice's own list is in e2e/team-people.spec.ts)
    await expect(page.getByTestId("member-jobs-failed")).toContainText("Couldn't read");
    await expect(page.getByTestId("member-jobs-retry")).toBeVisible();
    await expect(page.getByTestId("member-jobs-none")).toHaveCount(0);
    await page.getByTestId("member-back").click();
    await expect(page.getByTestId("team-row-pim")).toBeVisible();
    await expect(page.getByTestId("team-pim")).toBeFocused();
  });

  /** What the browser laid out for the member's page, not what the markup says: its box, whether its content fits in it, and where each of
   *  its direct children is. A string render cannot tell the page from a 26px pill (item 359). */
  async function laidOut(page: Page) {
    return page.getByTestId("member-page").evaluate((el) => {
      const box = el.getBoundingClientRect();
      const kids = [...el.children].map((c) => c.getBoundingClientRect());
      return {
        height: box.height,
        clippedY: el.scrollHeight > el.clientHeight + 1,
        clippedX: el.scrollWidth > el.clientWidth + 1,
        // a child that is drawn outside the page's own box
        outside: kids.filter((k) => k.bottom > box.bottom + 1 || k.right > box.right + 1).length,
        // the sections one under another, as a page reads: each starts where the one before it ends, not beside it
        stacked: kids.every((k, i) => i === 0 || k.top >= kids[i - 1].bottom - 1),
        children: kids.length,
      };
    });
  }
  const topOf = async (page: Page, id: string) => (await page.getByTestId(id).boundingBox())!.y;

  test("the member's page is laid out as a page: its box holds its sections one under another, under the member's name (item 359)", async ({ page }) => {
    await withPim(page);
    await page.getByTestId("team-pim").click();
    await expect(page.getByTestId("member-page")).toBeVisible();
    // the jobs read has answered, so the page has the height it keeps
    await expect(page.getByTestId("member-jobs-failed")).toBeVisible();
    await shot(page, "member-page");
    await expect(page.getByTestId("page-team").getByRole("heading", { level: 1 })).toHaveText(/Pim/);
    const laid = await laidOut(page);
    // the model picker's pill, whose class the page used to borrow, is 26px high and draws what it holds in one row
    expect(laid.height).toBeGreaterThan(200);
    expect(laid.clippedY, "the page's content fits in the page's box").toBe(false);
    expect(laid.outside, "no section is drawn outside the page").toBe(0);
    expect(laid.stacked, "the head, the powers and the jobs follow one another down the page").toBe(true);
    expect(laid.children).toBeGreaterThanOrEqual(4);
    // in reading order down the page: the role (in the head), what the member may do, then the last jobs
    const member = page.getByTestId("member-page");
    await expect(member.getByRole("heading", { level: 2 })).toHaveText([/What Pim may do/, /Last jobs/]);
    const role = await topOf(page, "member-role");
    const powers = await topOf(page, "member-powers");
    const jobs = await topOf(page, "member-jobs-h");
    expect(role).toBeLessThan(powers);
    expect(powers).toBeLessThan(jobs);
    // the role is written out in full: it wraps where it must and is not cut to one line by the page
    const roleBox = await page.getByTestId("member-role").evaluate((el) => ({ clipped: el.scrollWidth > el.clientWidth + 1, right: el.getBoundingClientRect().right }));
    expect(roleBox.clipped).toBe(false);
    expect(roleBox.right).toBeLessThanOrEqual((await member.boundingBox())!.x + (await member.boundingBox())!.width + 1);
  });

  test("the member's page says what the tile says of what the member is doing, in one polite region (item 359)", async ({ page }) => {
    await openTeam(page);
    // The words of a tile's line, or "" when the tile has none (a member at work with nothing to say of it, or one that is free).
    const tileWords = async (name: string) => (await page.locator(`[data-testid="team-line-${name}"] .words`).count()) ? ((await page.locator(`[data-testid="team-line-${name}"] .words`).textContent()) ?? "").trim() : "";
    // Friren paused alone says who paused it, on its tile and on its page
    await page.getByTestId("team-more-friren").click();
    await page.getByTestId("team-menu-pause-friren").click();
    await expect(page.getByTestId("team-line-friren")).toContainText("Paused by you");
    const friren = await tileWords("friren");
    const kami = await tileWords("kami");
    await page.getByTestId("team-friren").click();
    await expect(page.getByTestId("member-page")).toHaveAttribute("data-member", "friren");
    await expect(page.getByTestId("member-line-words")).toContainText("Paused by you");
    await expect(page.getByTestId("member-line-words")).toHaveText(friren);
    // the words are in a polite status region that is on the page before anything is said; the clock beside it is not in it
    const region = page.locator('[data-testid="member-page"] .mem-said');
    await expect(region).toHaveAttribute("role", "status");
    await expect(region).toHaveAttribute("aria-live", "polite");
    await expect(region.locator('[data-testid="member-line-meta"]')).toHaveCount(0);
    await shot(page, "member-line-paused");
    // Kami is at work: its page says the same as its tile, which may be only how long it has run
    await page.getByTestId("member-back").click();
    await page.getByTestId("team-kami").click();
    await expect(page.getByTestId("member-page")).toHaveAttribute("data-member", "kami");
    await expect(page.getByTestId("member-status")).toHaveText("Working");
    expect(((await page.getByTestId("member-line-words").count()) ? ((await page.getByTestId("member-line-words").textContent()) ?? "").trim() : "")).toBe(kami);
    await shot(page, "member-line-working");
  });

  test("the member's page fits a phone's width: nothing runs past its edge, and Message stays inside it (item 359)", async ({ page }) => {
    // The page is measured, not the side menu: a menu of 196px leaves the page the 194px it was first checked at (item 381b).
    await page.addInitScript(() => localStorage.setItem("manut.side.width", "196"));
    await page.setViewportSize({ width: 390, height: 844 });
    await withPim(page);
    await page.getByTestId("team-pim").click();
    await expect(page.getByTestId("member-page")).toBeVisible();
    await expect(page.getByTestId("member-jobs-failed")).toBeVisible();
    await shot(page, "member-page-phone");
    const laid = await laidOut(page);
    expect(laid.height).toBeGreaterThan(200);
    expect(laid.clippedX, "no section is wider than the page").toBe(false);
    expect(laid.outside).toBe(0);
    const member = (await page.getByTestId("member-page").boundingBox())!;
    const message = (await page.getByTestId("member-message").boundingBox())!;
    expect(message.x).toBeGreaterThanOrEqual(member.x - 1);
    expect(message.x + message.width).toBeLessThanOrEqual(member.x + member.width + 1);
    // the page itself is no wider than the window: the page does not scroll sideways
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  });

  test("Command menu, Pause everyone from a member's page goes back to the grid, where the question is (CodeRabbit on #849)", async ({ page }) => {
    await withPim(page);
    await page.getByTestId("team-pim").click();
    await expect(page.getByTestId("member-page")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("palette-input").fill("pause");
    await page.getByTestId("palette-row").filter({ hasText: "Pause everyone" }).first().click();
    await expect(page.getByTestId("member-page")).toHaveCount(0);
    await expect(page.getByTestId("pause-dialog")).toBeVisible();
  });

  test("Message opens the member's chat", async ({ page }) => {
    await withPim(page);
    await page.getByTestId("team-pim").click();
    await page.getByTestId("member-message").click();
    await expect(page.getByTestId("who")).toBeVisible();
  });

  test("Command menu, Add a member: the Team page's own dialog opens and nothing is added", async ({ page }) => {
    await openTeam(page);
    const before = (await calls("team.add")).length;
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("palette-input").fill("add a member");
    await page.getByTestId("palette-row").filter({ hasText: "Add a member" }).first().click();
    await expect(page.getByTestId("addm")).toBeVisible();
    expect((await calls("team.add")).length).toBe(before);
  });
});
