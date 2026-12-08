// The Code room (item 328; docs/design/redesign/flows/code.md, "Choose your view" and "The owner's lane: one button"; src/code/
// CodeViewSwitch.tsx, ownerCard.ts, OwnerWork.tsx, roomStates.tsx, NextStep.tsx, pages/CodePage.tsx). The room opens in the Simple view
// for a person new to Code, and Developer is one press away on the switch at the right of the top bar, a two-option radio group with one
// Tab stop whose arrows move and choose; the choice is kept on this Mac for the person at it, and a switch opens the other view at its
// top. A card says how far Kit has got from its
// agent's own list ("Building · 2 of 3") and is read as its title, its state and its progress, and a card that comes to want the person
// is said aloud, a second time too. The empty room's starters fill the box
// and send nothing. While the window is offline a line says so and the cards stay as they are. code-owner-view.spec.ts has the cards'
// words, order and buttons, and what the Simple view leaves out.
// MANUT_SHOTS=<dir> keeps pictures (the last test; skipped without it): the same lanes in both views, each state of the owner's card, the
// empty room, the room offline, and the switch focused, in dark and light.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { codeTab, openCode } from "./start";

const ROOT = "/home/you/code/northlight-portal";
const REPO = "you/northlight-portal";
const SHOTS = process.env.MANUT_SHOTS || "";
type View = "owner" | "developer";

/** A Claude Code lane in the project, started with `first`, as code-owner-view.spec.ts starts one. */
async function startIn(page: Page, first: string): Promise<string> {
  return page.evaluate(
    async ([root, text]) => {
      const s = (window as any).__manutSessions;
      await s.loadAgents();
      const id = s.draft("claude");
      s.setDraft(id, { cwd: root });
      await s.start(id, text);
      return id as string;
    },
    [ROOT, first],
  );
}
const send = (page: Page, id: string, text: string) => page.evaluate(([i, t]) => (window as any).__manutSessions.send(i, t), [id, text]);
/** A lane opened in the main column, as a row's press opens it (kit-bring-back.spec.ts). */
const openSession = (page: Page, id: string) =>
  page.evaluate(async (i) => {
    const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: { openSession(id: string): void } } };
    store.getStore().actions.openSession(i);
  }, id);
type Call = { op: string; input?: { kind?: string } };
const calls = (page: Page) => page.evaluate(() => (window as unknown as { __manutSessionCalls?: Call[] }).__manutSessionCalls ?? []);

/** The view this Mac keeps, set before the page reads it: the page loads again for it. */
async function inView(page: Page, view: View) {
  await page.evaluate((v) => localStorage.setItem("manut.code.view", v), view);
  await page.reload();
}
const stored = (page: Page) => page.evaluate(() => localStorage.getItem("manut.code.view"));

const column = (page: Page) => page.getByTestId("page-code").locator(".col");
const card = (page: Page, id: string) => page.getByTestId(`owner-lane-${id}`);
const simple = (page: Page) => page.getByTestId("code-view-simple");
const developer = (page: Page) => page.getByTestId("code-view-developer");

test.beforeEach(async ({ page }) => {
  await page.addInitScript((root) => {
    localStorage.removeItem("manut.kit.projects");
    const w = window as any;
    w.__manutBranches = { [root]: "main" };
    w.__manutMockTaken = [];
    w.__manutSimulators = { found: async () => ({ ios: false, android: false }), list: async () => ({ ios: "missing", android: "missing", devices: [] }) };
  }, ROOT);
  await page.goto("/");
});

test("the switch sits at the right of the top bar: Simple for this person, Developer one press away, and the choice is kept", async ({ page }) => {
  await inView(page, "owner");
  await openCode(page);
  const sw = page.getByRole("radiogroup", { name: "View" });
  await expect(sw).toBeVisible();
  await expect(sw.getByRole("radio")).toHaveText(["Simple", "Developer"]);
  await expect(simple(page)).toHaveAttribute("aria-checked", "true");
  await expect(column(page)).toHaveAttribute("data-view", "owner");
  // at the right of the bar, beside the page's name
  const bar = (await page.getByTestId("page-code").locator("header.top").boundingBox())!;
  const at = (await sw.boundingBox())!;
  expect(at.x + at.width).toBeGreaterThan(bar.x + bar.width - 40);
  // drawn by the kit's segmented control (packages/ui-kit/controls.css): the chosen one lifted with the kit's hairline, a 28px pill
  const look = (o: ReturnType<typeof simple>) => o.evaluate((e) => ({ shadow: getComputedStyle(e).boxShadow, height: e.getBoundingClientRect().height }));
  expect((await look(simple(page))).shadow).toContain("0px 0px 0px 1px");
  expect((await look(developer(page))).shadow).toBe("none");
  expect((await look(simple(page))).height).toBeGreaterThanOrEqual(28);

  await developer(page).click();
  await expect(developer(page)).toHaveAttribute("aria-checked", "true");
  await expect(column(page)).toHaveAttribute("data-view", "developer");
  await codeTab(page, "terminals");
  await expect(page.getByTestId("side-sessions")).toBeVisible();
  expect(await stored(page)).toBe("developer");
  // kept on this Mac: a reload opens the room in the view chosen
  await page.reload();
  await openCode(page);
  await expect(column(page)).toHaveAttribute("data-view", "developer");
  await expect(developer(page)).toHaveAttribute("aria-checked", "true");
  // and back to Simple
  await simple(page).click();
  await expect(column(page)).toHaveAttribute("data-view", "owner");
  expect(await stored(page)).toBe("owner");
});

test("the switch is one Tab stop, and the arrows move between Simple and Developer and choose", async ({ page }) => {
  await inView(page, "owner");
  await openCode(page);
  await expect(simple(page)).toHaveAttribute("tabindex", "0");
  await expect(developer(page)).toHaveAttribute("tabindex", "-1");
  await simple(page).focus();
  await page.keyboard.press("ArrowRight");
  await expect(developer(page)).toBeFocused();
  await expect(developer(page)).toHaveAttribute("aria-checked", "true");
  await expect(column(page)).toHaveAttribute("data-view", "developer");
  await page.keyboard.press("ArrowLeft");
  await expect(simple(page)).toBeFocused();
  await expect(column(page)).toHaveAttribute("data-view", "owner");
  // End and Home go to the ends, as the kit's segmented control's keys do
  await page.keyboard.press("End");
  await expect(developer(page)).toBeFocused();
  await expect(column(page)).toHaveAttribute("data-view", "developer");
  await page.keyboard.press("Home");
  await expect(simple(page)).toBeFocused();
  await expect(column(page)).toHaveAttribute("data-view", "owner");
  // Tab leaves the group: the other option is never a stop of its own
  await page.keyboard.press("Tab");
  await expect(developer(page)).not.toBeFocused();
  await expect(simple(page)).not.toBeFocused();
});

test("a switch of the view starts the room at its top, not where the other view had been scrolled to", async ({ page }) => {
  // a short window, so the developer's page scrolls
  await page.setViewportSize({ width: 1280, height: 480 });
  await inView(page, "developer");
  const id = await startIn(page, "Order form for pre-orders");
  await send(page, id, "/kit pass");
  await openCode(page);
  // the Developer view's tab body scrolls on its own (item 351), the Simple view's page body as other pages do
  const dev = page.getByTestId("dev-ws-body");
  const body = page.getByTestId("page-code").locator(".mpage-body");
  const top = (el: typeof body) => el.evaluate((b) => b.scrollTop);
  await dev.evaluate((b) => b.scrollTo({ top: b.scrollHeight }));
  expect(await top(dev)).toBeGreaterThan(0);
  await simple(page).click();
  await expect(column(page)).toHaveAttribute("data-view", "owner");
  expect(await top(body)).toBe(0);
  await expect(card(page, id)).toBeInViewport();
  // and back: the developer's page from its top too, with the switch still where the press left it
  await body.evaluate((b) => b.scrollTo({ top: b.scrollHeight }));
  await developer(page).click();
  await expect(column(page)).toHaveAttribute("data-view", "developer");
  expect(await top(dev)).toBe(0);
  await expect(developer(page)).toBeFocused();
});

test("a card says how far Kit has got from its agent's own list, and is read as its title, its state and its progress", async ({ page }) => {
  await inView(page, "owner");
  const id = await startIn(page, "Order form for pre-orders");
  // the agent's list: two of its three steps done, the third under way, and the turn held there
  await send(page, id, "/work hold");
  await openCode(page);
  const c = card(page, id);
  await expect(c.getByTestId("owner-lane-state")).toHaveText("Building · 2 of 3");
  const bar = c.getByRole("progressbar", { name: "2 of 3 steps done" });
  await expect(bar).toHaveAttribute("aria-valuenow", "2");
  await expect(bar).toHaveAttribute("aria-valuemax", "3");
  await expect(c.getByRole("group", { name: "Order form for pre-orders, Building, 2 of 3" })).toBeVisible();
  await expect(c.getByTestId("owner-lane-line")).toHaveText("Kit is working on it. You can leave this page; it carries on.");
  // nothing on the card is a file path, a branch or a log
  await expect(c).not.toContainText("calc.py");
  await expect(c).not.toContainText("kit/");
});

test("a screen reader hears a card that came to rest wanting the person, once, and again when it wants them a second time", async ({ page }) => {
  await inView(page, "owner");
  const id = await startIn(page, "Shop page with the cake menu");
  // a turn that ends by itself, after which Kit runs the tests: the card is Ready for some milliseconds, Building again, then Ready
  await send(page, id, "/kit slow");
  await openCode(page);
  const c = card(page, id);
  const news = page.getByTestId("owner-news");
  await expect(c.getByTestId("owner-lane-state")).toHaveText("Building");
  // opening the room reads nothing out
  expect(await news.textContent()).toBe("");
  const words = "Shop page with the cake menu is ready for you";
  await expect(c).toHaveAttribute("data-status", "checked", { timeout: 15_000 });
  await expect.poll(() => news.textContent()).toBe(words);
  // said once: the moment the card was Ready before the tests ran said nothing, or these words would carry a second time's space
  await page.waitForTimeout(1500);
  expect(await news.textContent()).toBe(words);
  // the person asks for more: Kit builds again, and the card comes to rest Ready again
  await send(page, id, "/kit slow");
  await expect(c).toHaveAttribute("data-status", "working");
  await expect(c).toHaveAttribute("data-status", "checked", { timeout: 15_000 });
  // the same words in a text that changed, so the region speaks again: the space added is one a screen reader does not read
  await expect.poll(() => news.textContent()).toBe(`${words} `);
  await expect(c.getByTestId("owner-lane-state")).toHaveText("Ready for you");
});

test("the empty room's starters fill the box and send nothing, and come back when the box is empty again", async ({ page }) => {
  await inView(page, "owner");
  await openCode(page);
  const box = page.getByTestId("next-step");
  await box.getByRole("button", { name: "An order form" }).click();
  await expect(box.getByTestId("composer")).toHaveValue(/order form/i);
  await expect(box.getByRole("list", { name: "Starters" })).toHaveCount(0);
  expect((await calls(page)).filter((c) => c.op === "chat.start" || c.op === "chat.input")).toEqual([]);
  await box.getByTestId("composer").fill("");
  await expect(box.getByRole("list", { name: "Starters" }).getByRole("button")).toHaveCount(3);
});

test("two folders of one name are told apart by the folder each is in, and a folder chosen stays with the box's words when the view changes", async ({ page }) => {
  const [code, work] = ["/home/you/code/shop", "/home/you/work/shop"];
  await page.addInitScript(
    ([a, b]) => {
      const now = Date.now();
      localStorage.setItem("manut.sessions.recent", JSON.stringify([{ agent: "claude", cwd: a, at: now }, { agent: "claude", cwd: b, at: now - 1000 }]));
    },
    [code, work] as const,
  );
  await inView(page, "owner");
  await openCode(page);
  const box = page.getByTestId("next-step");
  const chip = box.getByTestId("next-folder");
  await expect(chip).toHaveText("shop (in code)");
  await chip.click();
  const menu = page.getByTestId("next-folder-menu");
  await expect(menu.getByTestId("next-recent")).toHaveText(["shop (in code)", "shop (in work)"]);
  await expect(menu).not.toContainText("/home/you");
  await menu.getByTestId("next-recent").filter({ hasText: "shop (in work)" }).click();
  await expect(chip).toHaveText("shop (in work)");
  await box.getByTestId("composer").fill("Add a PromptPay QR to the checkout.");

  // the box is drawn anew under the other view: the words come with the folder they were written for, not the newest one
  await developer(page).click();
  await expect(column(page)).toHaveAttribute("data-view", "developer");
  await expect(box.getByTestId("composer")).toHaveValue("Add a PromptPay QR to the checkout.");
  await expect(chip).toHaveAttribute("title", work);
  await simple(page).click();
  await expect(column(page)).toHaveAttribute("data-view", "owner");
  await expect(box.getByTestId("composer")).toHaveValue("Add a PromptPay QR to the checkout.");
  await expect(chip).toHaveText("shop (in work)");
  // nothing was sent by any of it
  expect((await calls(page)).filter((c) => c.op === "chat.start" || c.op === "chat.input")).toEqual([]);
});

test("offline, the room says so at the top and the cards stay as they are; online again, the line goes", async ({ page, context }) => {
  await inView(page, "owner");
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await send(page, id, "/kit install");
  await openCode(page);
  await expect(card(page, id).getByTestId("owner-lane-state")).toHaveText("Needs you");
  await context.setOffline(true);
  // the kit's warn banner, which says the board's short "Offline." once in a polite region of its own
  const line = page.getByTestId("room-offline");
  await expect(line.locator(".k-banner-text")).toHaveText("You are offline. Kit needs a connection to keep building.");
  await expect(line).toHaveAttribute("data-tone", "warn");
  await expect(line.getByRole("status")).toHaveText("Offline.");
  // first in the column, over the cards, which are as they were and still open their lane
  expect((await line.boundingBox())!.y).toBeLessThan((await page.getByTestId("owner-work").boundingBox())!.y);
  await expect(card(page, id).getByTestId("owner-lane-state")).toHaveText("Needs you");
  await expect(card(page, id).getByTestId("owner-lane-open")).toBeEnabled();
  await context.setOffline(false);
  await expect(line).toHaveCount(0);
});

test("pictures: the same lanes in both views, each state of the owner's card, the empty room, offline, and the switch", async ({ page, context }) => {
  test.skip(!SHOTS, "MANUT_SHOTS=<dir> keeps the pictures");
  test.setTimeout(120_000);
  mkdirSync(SHOTS, { recursive: true });
  // the Done card's request: merged, from the branch its lane works on
  await page.addInitScript(
    ([root, repo]) => {
      const now = Math.floor(Date.now() / 1000);
      const merged = { number: 9, title: "Rename the pre-order page", state: "merged", url: `https://github.com/${repo}/pull/9`, labels: [], author: "you", created: now - 7200, updated: now - 600, checks: { passed: 3, failed: 0, pending: 0, total: 3 }, head: "kit/rename-pre-order-page", same: true, from: repo, review: "approved", conflict: false, base: "main" };
      (window as any).__manutTasks = { remotes: { [root as string]: { source: "github", repo } }, boards: { [`github:${repo}`]: [merged] } };
    },
    [ROOT, REPO] as const,
  );
  const both = async (name: string) => {
    for (const scheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(SHOTS, `room-${name}-${scheme}.png`), animations: "disabled" });
    }
  };

  // the empty room, as a person new to Code opens it
  await inView(page, "owner");
  await openCode(page);
  await expect(page.getByTestId("next-step").getByRole("heading", { name: "Nothing is being built" })).toBeVisible();
  await both("empty");

  // a lane in each state the card has. Kit stopped: an agent that never speaks its chat protocol, which the shell ends
  await page.evaluate(() => ((window as any).__manutMockNoChat = ["claude"]));
  const stopped = await startIn(page, "Price list for December");
  await page.evaluate(() => ((window as any).__manutMockNoChat = []));
  const back = await startIn(page, "Thai date format");
  await send(page, back, "/kit pass");
  const building = await startIn(page, "Order form for pre-orders");
  await send(page, building, "/work hold");
  const asking = await startIn(page, "Add a PromptPay QR to the checkout.");
  await send(page, asking, "/kit install");
  const ready = await startIn(page, "Shop page with the cake menu");
  await send(page, ready, "/kit pass");
  const check = await startIn(page, "Fix stock sync with Shopee");
  await send(page, check, "/kit fail");
  const done = await startIn(page, "Rename the pre-order page");
  await send(page, done, "/kit pass");
  // Taken back: the last turn rewound, as kit-bring-back.spec.ts does it, in the developer's lane where Rewind is
  await openCode(page);
  await expect(card(page, back).getByTestId("owner-lane-state")).toHaveText("Ready for you");
  await developer(page).click();
  await openSession(page, back);
  await page.getByTestId("rewind-open").click();
  await expect(page.getByTestId("rewind-count")).toBeVisible();
  await page.getByTestId("rewind-go").click();
  await expect(page.getByTestId("rewind-panel")).toHaveCount(0);

  // the developer's view of the lanes
  await openCode(page);
  await expect(column(page)).toHaveAttribute("data-view", "developer");
  await expect(page.getByTestId(`lane-${back}`)).toHaveAttribute("data-status", "reverted");
  await expect(page.getByTestId(`lane-${stopped}`)).toHaveAttribute("data-status", "failed");
  await both("developer");
  // one lane as the developer's row: its card in the Simple view is room-card-building below
  await expect(page.getByTestId(`lane-${building}`)).toHaveAttribute("data-status", "working");
  for (const scheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(150);
    await page.getByTestId(`lane-${building}`).screenshot({ path: join(SHOTS, `room-lane-developer-building-${scheme}.png`), animations: "disabled" });
  }

  // the same lanes in the Simple view
  await simple(page).click();
  await expect(column(page)).toHaveAttribute("data-view", "owner");
  const states: [string, string][] = [
    [building, "Building · 2 of 3"],
    [asking, "Needs you"],
    [ready, "Ready for you"],
    [check, "A check failed"],
    [stopped, "Kit stopped"],
    [back, "Taken back"],
    [done, "Done"],
  ];
  for (const [id, words] of states) await expect(card(page, id).getByTestId("owner-lane-state"), words).toHaveText(words);
  await both("simple");
  for (const [id, words] of states) {
    const kind = (await card(page, id).getAttribute("data-kind"))!;
    for (const scheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(150);
      await card(page, id).screenshot({ path: join(SHOTS, `room-card-${kind}-${scheme}.png`), animations: "disabled" });
    }
    expect(kind, words).toBeTruthy();
  }

  // the switch focused from the keyboard, and the room offline
  await simple(page).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await expect(simple(page)).toBeFocused();
  await context.setOffline(true);
  await expect(page.getByTestId("room-offline")).toBeVisible();
  await both("offline");
  await context.setOffline(false);
  await page.setViewportSize({ width: 900, height: 820 });
  await both("narrow");
});
