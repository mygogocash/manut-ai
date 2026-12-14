// Kit's work on the Code page in the owner's view, the Code room's Simple view since item 328 (item 251e; src/code/OwnerWork.tsx,
// ownerCard.ts, KitPanel.tsx, pages/CodePage.tsx; docs/code-editor.md, "The owner's view of Kit's work"; docs/design/redesign/flows/code.md).
// The page is Kit's panel alone in its owner's form: the project's lanes as cards (the title, the lane's one mark in an owner's words and
// in the mark's tone, one sentence, the request's state, one button), the box that asks what Kit should build under them, then Kit's dial
// with "Going live always asks, at every level." The Board, the kept folders, New project, a lane's branch, ports and commits, the
// terminals, Tasks, the phone simulators and the coding plans are not drawn, and a card only opens its lane: its ask's card is there,
// unanswered, as in the developer's view. The view changes what is drawn and never what may be done or who decides: the tests that
// switch the view see each section of the developer's page drawn before they see it missing (so a test id that matched nothing would
// not pass for a missing section), and a lane that asks is a card in one and a row in the other. code-room.spec.ts has the room's
// switch, its states and its pictures.
// playwright.config.ts seeds the developer's view for every other spec (a returning person who used Code keeps it); this spec sets its own
// before the page reads it. MANUT_SHOTS=<dir> also keeps pictures of the owner's page, dark and light (the last test; skipped without it).
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { codeTab, openCode, openSettings } from "./start";

const ROOT = "/home/you/code/northlight-portal";
const REPO = "you/northlight-portal";
const BRANCH = "kit/add-promptpay-qr-checkout";
const SHOTS = process.env.MANUT_SHOTS || "";
type View = "owner" | "developer";

/** What only the developer's page draws of a project that has a lane in it: each is a section or a control with a test id of its own. */
const DEVELOPERS = ["lanes-band", "lanes", "lane-view-board", "side-sessions", "tasks-bar", "sims", "code-plans", "np-open", "running-panel"] as const;

/** The lane's pull request #12 as the Pull requests list reads it (lane-next-step.spec.ts): open, one check of three still running, a review needed. */
const stamp = () => Math.floor(Date.now() / 1000);
const PULL = () => ({
  number: 12,
  title: "Add a PromptPay QR to the checkout",
  state: "open",
  url: `https://github.com/${REPO}/pull/12`,
  labels: [],
  author: "you",
  created: stamp() - 3600,
  updated: stamp() - 600,
  checks: { passed: 2, failed: 0, pending: 1, total: 3 },
  head: BRANCH,
  same: true,
  from: REPO,
  review: "required",
  conflict: false,
  base: "main",
});

/** A Claude Code lane in the project, started with `first`, as kit-lanes.spec.ts starts one. */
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
const close = (page: Page, id: string) => page.evaluate((i) => (window as any).__manutSessions.close(i), id);
type Call = { op: string; input?: { kind?: string } };
const calls = (page: Page) => page.evaluate(() => (window as unknown as { __manutSessionCalls?: Call[] }).__manutSessionCalls ?? []);
/** What the page told a lane's agent in answer to an ask: nothing until a person presses an answer on the card. */
const answers = async (page: Page) => (await calls(page)).filter((c) => c.op === "chat.input" && (c.input?.kind === "approve" || c.input?.kind === "clarify"));

/** The view this Mac keeps, set before the page reads it: the page loads again for it, since the view is read once for a run (src/code/codeView.ts). */
async function inView(page: Page, view: View) {
  await page.evaluate((v) => localStorage.setItem("manut.code.view", v), view);
  await page.reload();
}
/** The view switched while the page is open, as Settings' switch does: every screen that draws either follows at once. */
const switchTo = (page: Page, view: View) =>
  page.evaluate(async (v) => {
    const m = (await import(/* @vite-ignore */ "/src/code/codeView.ts" as string)) as { setCodeView(view: string): void };
    m.setCodeView(v);
  }, view);

const column = (page: Page) => page.getByTestId("page-code").locator(".col");
const row = (page: Page, id: string) => page.getByTestId(`owner-lane-${id}`);
const bandRow = (page: Page, id: string) => page.getByTestId(`lane-${id}`);
/** The Developer view's tab each of its parts is on (item 351): the rest are on Lanes, or beside the tabs. */
const TAB_OF: Readonly<Record<string, "terminals" | "phones" | "plans">> = { "side-sessions": "terminals", sims: "phones", "code-plans": "plans" };
/** Each part is drawn, on its own tab where it has one, and the page is left on Lanes as it was found. */
const shows = async (page: Page, ids: readonly string[]) => {
  for (const id of ids.filter((x) => !TAB_OF[x])) await expect(page.getByTestId(id), id).toBeVisible();
  const tabbed = ids.filter((x) => TAB_OF[x]);
  for (const id of tabbed) {
    await codeTab(page, TAB_OF[id]);
    await expect(page.getByTestId(id), id).toBeVisible();
  }
  if (tabbed.length) await codeTab(page, "lanes");
};
const hides = async (page: Page, ids: readonly string[]) => {
  for (const id of ids) await expect(page.getByTestId(id), id).toHaveCount(0);
};
const titles = (page: Page, list: string, title: string) => page.getByTestId(list).getByTestId(title).allTextContents();

test.beforeEach(async ({ page }) => {
  await page.addInitScript((root) => {
    localStorage.removeItem("manut.kit.projects");
    const w = window as any;
    w.__manutBranches = { [root]: "main" };
    w.__manutMockTaken = [];
    // a Mac with neither phone tool: its band says so, which is enough to see it drawn in the developer's view and not in the owner's
    w.__manutSimulators = { found: async () => ({ ios: false, android: false }), list: async () => ({ ios: "missing", android: "missing", devices: [] }) };
  }, ROOT);
  await page.goto("/");
});

test("with no project yet the page is the empty room: nothing is being built, the box with three starters, and nothing of the developer's page", async ({ page }) => {
  await inView(page, "owner");
  await openCode(page);
  await expect(column(page)).toHaveAttribute("data-view", "owner");
  const empty = page.getByTestId("owner-empty");
  await expect(empty.getByTestId("next-step").getByRole("heading", { name: "Nothing is being built" })).toBeVisible();
  await expect(empty.getByTestId("next-step")).toContainText("Ask Kit for an order form, a page for what you offer or a price list.");
  // the room's drawing, the tile over its centred heading, is for this room alone (item 358)
  await expect(empty.getByTestId("next-step").locator(".empty.next-head .ico")).toHaveCount(1);
  await expect(empty.getByTestId("next-head-compact")).toHaveCount(0);
  await expect(empty.getByTestId("next-step").getByTestId("composer")).toBeVisible();
  await expect(empty.getByRole("list", { name: "Starters" }).getByRole("button")).toHaveText(["An order form", "A page for what you offer", "A price list"]);
  // no project, so no dial and no cards; none of what the developer's empty page draws; and no branch under the box
  await hides(page, [...DEVELOPERS, "kit-panel", "owner-work", "lanes-empty", "next-branch", "room-loading"]);
});

test("a project's page is its lanes as cards, the box, then Kit's dial: the title, the one mark in an owner's words and nothing of the developer's", async ({ page }) => {
  await inView(page, "owner");
  const asking = await startIn(page, "Add a PromptPay QR to the checkout.");
  await send(page, asking, "/kit install");
  const checked = await startIn(page, "Thai date format");
  await send(page, checked, "/kit pass");
  const failed = await startIn(page, "Fix invoice sync with Xero");
  await send(page, failed, "/kit fail");
  const working = await startIn(page, "Rename the client portal page");
  await send(page, working, "/kit slow");
  await openCode(page);

  // the working lane is read first: its turn is the one thing here that ends by itself, after about four seconds
  const state = (id: string) => row(page, id).getByTestId("owner-lane-state");
  await expect(state(working)).toHaveText("Building");
  // the state is the kit's tag: the mark's own tone beside the tag's that draws it, and work is the tag whose dot moves
  await expect(state(working)).toHaveClass("k-tag");
  await expect(state(working)).toHaveAttribute("data-mark", "run");
  await expect(state(working)).toHaveAttribute("data-tone", "work");
  // Kit's own work in progress wants nothing of the person yet: its one button is the plain one
  await expect(row(page, working).getByTestId("owner-lane-open")).not.toHaveAttribute("data-primary", "true");
  await expect(column(page)).toHaveAttribute("data-view", "owner");
  await expect(page.getByTestId("kit-panel")).toHaveAttribute("data-view", "owner");
  await expect(page.getByTestId("owner-work-band")).toHaveText("Kit's work");
  await expect(page.getByTestId("owner-lanes").locator("li")).toHaveCount(4);

  // each card says the lane's title and its one mark in an owner's words, in the tone the Lanes band draws it in
  await expect(row(page, asking).getByTestId("owner-lane-title")).toHaveText(/^Add a PromptPay QR to the checkout\.?$/);
  await expect(state(asking)).toHaveText("Needs you");
  await expect(state(asking)).toHaveAttribute("data-mark", "warn");
  await expect(state(asking)).toHaveAttribute("data-tone", "wait");
  await expect(row(page, asking)).toHaveAttribute("data-status", "needs_you");
  await expect(state(checked)).toHaveText("Ready for you");
  await expect(state(checked)).toHaveAttribute("data-mark", "ok");
  await expect(state(checked)).toHaveAttribute("data-tone", "ok");
  await expect(state(failed)).toHaveText("A check failed");
  await expect(state(failed)).toHaveAttribute("data-mark", "err");
  await expect(state(failed)).toHaveAttribute("data-tone", "bad");
  // each card has one button, Look at it, which opens its lane; it is the primary one on the three that want the person
  for (const id of [asking, checked, failed]) {
    await expect(row(page, id).getByRole("button")).toHaveCount(1);
    // a lane whose turn ended while the person was elsewhere adds "Not opened yet" for a screen reader, inside the same button
    await expect(row(page, id).getByTestId("owner-lane-open")).toHaveText(/^Look at it(, Not opened yet)?$/);
    await expect(row(page, id).getByTestId("owner-lane-open")).toHaveAttribute("data-primary", "true");
  }
  await expect(row(page, asking).getByTestId("owner-lane-open")).toHaveAttribute("title", "Open this lane");
  await expect(row(page, asking).getByTestId("owner-lane-line")).toHaveText("Kit is asking you something before it goes on.");
  // no lane has a request here yet
  await expect(page.getByTestId("owner-lane-request")).toHaveCount(0);
  // it follows the lane live: the turn that was working ends, and its card says Kit finished
  await expect(state(working)).toHaveText("Ready for you", { timeout: 15_000 });

  // the branch, the ports, the commits and the line under a row are the developer's, and so is the Board
  await expect(page.getByTestId("lane-branch")).toHaveCount(0);
  await expect(page.getByTestId("lane-line")).toHaveCount(0);
  await expect(page.getByTestId("owner-work")).not.toContainText("kit/");
  await hides(page, DEVELOPERS);

  // the room opens on the cards: the box under them does not take the focus, which would scroll the cards out of sight
  await expect(page.getByTestId("next-step").getByTestId("composer")).not.toBeFocused();
  expect(await page.getByTestId("page-code").locator(".mpage-body").evaluate((e) => e.scrollTop)).toBe(0);
  // the cards first, the box under them with no starters (they are the empty room's), then Kit's dial, with the sentence about going live
  const top = async (id: string) => (await page.getByTestId(id).boundingBox())!.y;
  await expect(page.getByTestId("next-step").getByRole("heading", { name: "What should Kit build?" })).toBeVisible();
  // the empty room's drawing is the empty room's alone (item 358): under the cards the head is a compact heading and a line, with no tile,
  // left-aligned as the cards are and well under the room's 44px tile and centred heading
  const head = page.getByTestId("next-head-compact");
  await expect(head).toBeVisible();
  await expect(page.getByTestId("next-step").locator(".ico")).toHaveCount(0);
  await expect(page.getByTestId("next-step").locator(".empty")).toHaveCount(0);
  expect(await head.evaluate((e) => getComputedStyle(e).textAlign)).not.toBe("center");
  expect((await head.boundingBox())!.height).toBeLessThan(80);
  await expect(page.getByTestId("next-suggestions")).toHaveCount(0);
  expect(await top("owner-work")).toBeLessThan(await top("next-step"));
  expect(await top("next-step")).toBeLessThan(await top("kit-dial"));
  // the project over the dial by its name alone
  await expect(page.getByTestId("kit-project-name")).toHaveText("northlight-portal");
  expect(await page.getByTestId("kit-project-name").getAttribute("title")).toBeNull();
  await expect(page.getByTestId("kit-level-asks_every_time")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("kit-panel")).toContainText("Going live always asks, at every level.");
});

test("a card says its request's state in the words the lane's top bar says it in, and a lane with no request says nothing", async ({ page }) => {
  await page.addInitScript(
    ([root, repo, items]) => {
      (window as any).__manutTasks = { remotes: { [root as string]: { source: "github", repo } }, boards: { [`github:${repo}`]: items } };
    },
    [ROOT, REPO, [PULL()]] as const,
  );
  await inView(page, "owner");
  const withRequest = await startIn(page, "Add a PromptPay QR to the checkout.");
  const without = await startIn(page, "Thai date format");
  await openCode(page);
  // the request's number is the developer's chip, and so is its button: the row says Open, its checks and its review
  await expect(row(page, withRequest).getByTestId("owner-lane-request")).toHaveText("Open · 1 running · Review needed");
  await expect(row(page, withRequest)).not.toContainText("#12");
  await expect(row(page, without).getByTestId("owner-lane-request")).toHaveCount(0);
  // the card is still one button that opens the lane: the line under it is words, not a second control
  await expect(row(page, withRequest).getByRole("button")).toHaveCount(1);
});

for (const view of ["owner", "developer"] as const) {
  test(`a lane that asks opens from its ${view === "owner" ? "card" : "row"} in the ${view}'s view with its ask unanswered, and still says Needs you`, async ({ page }) => {
    await inView(page, view);
    const id = await startIn(page, "Add a PromptPay QR to the checkout.");
    await send(page, id, "/kit install");
    await openCode(page);
    const open = view === "owner" ? row(page, id).getByTestId("owner-lane-open") : bandRow(page, id).locator(".rowl");
    await expect(view === "owner" ? row(page, id).getByTestId("owner-lane-state") : bandRow(page, id).getByTestId("lane-state")).toHaveText("Needs you");
    expect(await answers(page)).toEqual([]);

    await open.click();
    // the lane itself shows it opened: the owner's view draws no pane beside it (item 251b)
    await expect(page.getByTestId("session-lane")).toBeVisible();
    // the card names the exact action and waits: opening a lane answers nothing, and no row has a button that answers
    const card = page.getByTestId("card-approval");
    await expect(card.locator(".card-cmd")).toHaveText("pnpm add qrcode");
    await expect(card.locator("button")).toHaveText(["Not now", "Approve", "Always allow in this project"]);
    expect(await answers(page)).toEqual([]);

    // back on the Code page the lane still asks
    await openCode(page);
    await expect(view === "owner" ? row(page, id).getByTestId("owner-lane-state") : bandRow(page, id).getByTestId("lane-state")).toHaveText("Needs you");
    expect(await answers(page)).toEqual([]);
  });
}

test("a lane whose turn ended while the person was elsewhere has its title in weight 600 until they open it, as everywhere it is listed", async ({ page }) => {
  await inView(page, "owner");
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await openCode(page);
  // the turn runs and ends with the Code page on screen, so the lane's chat was not looked at
  await send(page, id, "/kit pass");
  const r = row(page, id);
  await expect(r.getByTestId("owner-lane-state")).toHaveText("Ready for you");
  await expect(r).toHaveAttribute("data-not-looked", "true");
  await expect(r.getByTestId("owner-lane-title")).toHaveCSS("font-weight", "600");
  await expect(r.getByTestId("owner-lane-open")).toContainText("Not opened yet");
  // not looked at has no colour of its own: the mark keeps the state's
  await expect(r.getByTestId("owner-lane-state")).toHaveAttribute("data-mark", "ok");
  await expect(r.getByTestId("owner-lane-state")).toHaveAttribute("data-tone", "ok");

  await r.getByTestId("owner-lane-open").click();
  await expect(page.getByTestId("session-lane")).toBeVisible();
  await openCode(page);
  await expect(row(page, id)).not.toHaveAttribute("data-not-looked", "true");
  await expect(row(page, id).getByTestId("owner-lane-title")).not.toHaveCSS("font-weight", "600");
  await expect(row(page, id).getByTestId("owner-lane-open")).not.toContainText("Not opened yet");
});

test("the box starts a lane in the owner's view, whether or not the project has one, and the new lane is a card", async ({ page }) => {
  await inView(page, "owner");
  const first = await startIn(page, "Thai date format");
  await openCode(page);
  // the developer's page offers the box only while a project has no lane; the owner's offers it under the cards
  await expect(row(page, first)).toBeVisible();
  const box = page.getByTestId("next-step");
  // the project by its name alone: the Simple view never shows a path or a branch (item 328)
  await expect(box.getByTestId("next-folder")).toContainText("northlight-portal");
  expect(await box.getByTestId("next-folder").getAttribute("title")).toBeNull();
  await expect(box.getByTestId("next-branch")).toHaveCount(0);
  await box.getByTestId("next-folder").click();
  await expect(page.getByTestId("next-folder-menu")).toBeVisible();
  await expect(page.getByTestId("next-folder-menu").locator(".ss-path")).toHaveCount(0);
  await expect(page.getByTestId("next-folder-menu")).not.toContainText("/home/you");
  await page.keyboard.press("Escape");
  await box.getByTestId("composer").fill("Add a PromptPay QR to the checkout.");
  await box.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("session-lane")).toBeVisible();
  await expect(page.getByTestId("session-branch")).toContainText(BRANCH);
  await openCode(page);
  await expect(page.getByTestId("owner-lanes").locator("li")).toHaveCount(2);
  await expect(page.getByTestId("owner-work")).toContainText("Add a PromptPay QR to the checkout");
  await expect(page.getByTestId("owner-work")).toContainText("Thai date format");
});

test("the same project in each view: the developer's page draws the lanes, terminals, Tasks, simulators, plans, New project and what runs; a switch redraws it as the owner's, in one order of lanes", async ({ page }) => {
  // the developer's view is the one the config seeds
  const a = await startIn(page, "Add a PromptPay QR to the checkout.");
  await send(page, a, "/kit install");
  const b = await startIn(page, "Thai date format");
  await send(page, b, "/kit pass");
  await openCode(page);
  await expect(column(page)).toHaveAttribute("data-view", "developer");
  await shows(page, DEVELOPERS);
  await hides(page, ["owner-work", "owner-empty"]);
  await expect(bandRow(page, a).getByTestId("lane-state")).toHaveText("Needs you");
  const order = await titles(page, "lanes", "lane-title");
  expect(order).toHaveLength(2);
  // the Board is a choice of the developer's page: it is open when the view changes, and not drawn in the owner's
  await page.getByTestId("lane-view-board").click();
  await expect(page.getByTestId("lane-board")).toBeVisible();

  await switchTo(page, "owner");
  await expect(column(page)).toHaveAttribute("data-view", "owner");
  await expect(page.getByTestId("owner-work")).toBeVisible();
  await hides(page, [...DEVELOPERS, "lane-board"]);
  expect(await titles(page, "owner-lanes", "owner-lane-title")).toEqual(order);
  // an ask is never hidden by a view: the lane is a card or a row with its mark in each
  await expect(row(page, a).getByTestId("owner-lane-state")).toHaveText("Needs you");
  await expect(page.getByTestId("next-step")).toBeVisible();
  await expect(page.getByTestId("kit-panel")).toContainText("Going live always asks, at every level.");

  // and back: the developer's page is as it was, the Board still the one chosen
  await switchTo(page, "developer");
  await expect(column(page)).toHaveAttribute("data-view", "developer");
  await expect(page.getByTestId("lane-board")).toBeVisible();
  await hides(page, ["owner-work", "owner-empty"]);
  await expect(page.getByTestId("kit-panel")).toContainText("Going live always asks, at every level.");
  await expect(bandRow(page, a).getByTestId("lane-state")).toHaveText("Needs you");
  // nothing was answered by the switch
  expect(await answers(page)).toEqual([]);
});

test("a lane's folder that Kit kept is the developer's to see: the owner's page lists no kept folder, and removes nothing", async ({ page }) => {
  const id = await startIn(page, "Thai date format");
  const dir = "/home/you/.manut/lanes/northlight-portal/thai-date-format";
  await page.evaluate((d) => {
    (window as any).__manutLaneChanged = { [d]: 2 };
    (window as any).__manutLaneAhead = { [d]: 1 };
  }, dir);
  await close(page, id);
  await openCode(page);
  // as kit-lanes.spec.ts holds: the developer's page keeps the folder, with its project, though no session is left in it
  await expect(page.getByTestId("kept-lane")).toHaveCount(1);
  await switchTo(page, "owner");
  await expect(column(page)).toHaveAttribute("data-view", "owner");
  await expect(page.getByTestId("kit-panel")).toBeVisible();
  await expect(page.getByTestId("kept-lane")).toHaveCount(0);
  await expect(page.getByTestId("owner-work")).toHaveCount(0);
  await switchTo(page, "developer");
  await expect(page.getByTestId("kept-lane")).toHaveCount(1);
  expect((await calls(page)).filter((c) => c.op === "lane.remove")).toEqual([]);
});

test("Settings' Show the code is the switch: on draws the developer's page of the same project, off the owner's, and the ask waits unanswered", async ({ page }) => {
  await inView(page, "owner");
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await send(page, id, "/kit install");
  await openCode(page);
  await expect(row(page, id).getByTestId("owner-lane-state")).toHaveText("Needs you");
  await hides(page, DEVELOPERS);

  await openSettings(page, "code");
  const show = page.getByTestId("code-view-toggle");
  await expect(show).toHaveAttribute("aria-checked", "false");
  await show.click();
  await expect(show).toHaveAttribute("aria-checked", "true");
  await openCode(page);
  await expect(column(page)).toHaveAttribute("data-view", "developer");
  await shows(page, DEVELOPERS);
  await expect(page.getByTestId("owner-work")).toHaveCount(0);
  await expect(bandRow(page, id).getByTestId("lane-state")).toHaveText("Needs you");

  await openSettings(page, "code");
  await show.click();
  await expect(show).toHaveAttribute("aria-checked", "false");
  await openCode(page);
  await expect(column(page)).toHaveAttribute("data-view", "owner");
  await hides(page, DEVELOPERS);
  await expect(row(page, id).getByTestId("owner-lane-state")).toHaveText("Needs you");
  // neither press answered anything
  expect(await answers(page)).toEqual([]);
});

test("pictures of the owner's page in dark and light: the cards for each mark, a request's words, the box, Kit's dial, and a narrow window", async ({ page }) => {
  test.skip(!SHOTS, "MANUT_SHOTS=<dir> keeps the pictures");
  mkdirSync(SHOTS, { recursive: true });
  await page.addInitScript(
    ([root, repo, items]) => {
      (window as any).__manutTasks = { remotes: { [root as string]: { source: "github", repo } }, boards: { [`github:${repo}`]: items } };
    },
    [ROOT, REPO, [PULL()]] as const,
  );
  await inView(page, "owner");
  // the page with no project yet first, then a project whose lanes are in four states
  await openCode(page);
  for (const scheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(SHOTS, `owner-code-empty-${scheme}.png`), animations: "disabled" });
  }
  const asking = await startIn(page, "Add a PromptPay QR to the checkout.");
  await send(page, asking, "/kit install");
  const checked = await startIn(page, "Thai date format");
  await send(page, checked, "/kit pass");
  const failed = await startIn(page, "Fix invoice sync with Xero");
  await send(page, failed, "/kit fail");
  await startIn(page, "Rename the client portal page");
  await openCode(page);
  await expect(page.getByTestId("owner-lanes").locator("li")).toHaveCount(4);
  await expect(row(page, failed).getByTestId("owner-lane-state")).toHaveText("A check failed");
  await expect(row(page, asking).getByTestId("owner-lane-request")).toHaveText("Open · 1 running · Review needed");
  for (const scheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(SHOTS, `owner-code-${scheme}.png`), animations: "disabled" });
    await page.setViewportSize({ width: 900, height: 820 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(SHOTS, `owner-code-narrow-${scheme}.png`), animations: "disabled" });
  }
});
