// The chat-first sidebar (item 323; chat.md "Rename, pin, share or delete a chat", "Search everything" and "Shortcuts, find in
// chat and the sidebar"; more.md "Open More"; account.md "Switch workspace" and "The Settings window" step 1), against the
// mock bridge: its order, what its three menus do from the pointer and the keyboard, a chat row's menu and its delete key, and
// Search's ways forward and the archived chats it leaves out. The unit tests draw each state; this file presses them. `SIDEBAR_SHOTS=<dir>` keeps pictures of the
// sidebar at rest, a row hovered, the row menu, More, the account menu, the switcher and ⌘K, in light and dark.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { usePlatform } from "./term-find-helpers";
import { chatOpen, homeAsk, openHistory, startDone } from "./start";
import { MOCK_PORT } from "./mockPort";

const MOCK = MOCK_PORT;
async function mock(op: string, params: Record<string, unknown> = {}): Promise<any> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const reply = await new Promise<any>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "sb1") res(msg);
    };
    ws.send(JSON.stringify({ id: "sb1", op, ...params }));
  });
  ws.close();
  return reply.result;
}
const calls = async (op: RegExp) => ((await mock("mock.calls")).calls as { op: string }[]).filter((c) => op.test(c.op));

const DIR = process.env.SIDEBAR_SHOTS || "";
const TITLES = ["Late parcels", "The 12.12 teaser", "Check the books"];
/** The moment the page and the bridge agree it is: noon, in the machine's own time zone (the page's too, since the config sets
 *  none). The chats are a few minutes old, so with the real clock the oldest of them belonged to Yesterday for the first three minutes
 *  after midnight and the Today assertions failed at that hour; a fixed noon keeps all of them Today's at any hour the suite runs,
 *  as threads.spec.ts fixes its clock. */
const NOW_MS = new Date(2026, 11, 4, 12, 0, 0).getTime();

/** Kami's chat open, with three of Kami's chats from the last few minutes before NOW_MS in the sidebar, each a conversation the way
 *  the connected runtime marks one (`kind: "chat"`), so its row offers Delete…. A chat's `ago` is seconds before NOW_MS. */
async function begin(page: Page, theme: "light" | "dark" = "light", threads = TITLES.map((title, i) => ({ title, ago: 60 * (i + 1), kind: "chat" }))) {
  await mock("mock.reset");
  // the bridge stamps each chat by `at`, never by its own clock, so what the page reads as Today is the same moment
  await mock("mock.threads", { bot: "kami", threads: threads.map(({ ago, ...chat }) => ({ ...chat, at: NOW_MS / 1000 - ago })) });
  await page.clock.setFixedTime(NOW_MS);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((t) => localStorage.setItem("manut.theme", t), theme);
  await usePlatform(page);
  await page.goto("/");
  await chatOpen(page);
  await expect(row(page, threads[0]!.title)).toBeVisible();
}
/** More chats than one page draws (CHAT_PAGE, 50), all from the last half hour: "Order 01" the newest. */
const LONG = Array.from({ length: 53 }, (_, i) => ({ title: `Order ${String(i + 1).padStart(2, "0")}`, ago: 30 * (i + 1), kind: "chat" }));
const drawnTitles = (page: Page) => page.locator(".sb-recent .rec-li .rec-t").allTextContents();
const isMac = (page: Page) => page.evaluate(() => /Mac/.test(navigator.platform));
const row = (page: Page, title: string) => page.locator(".sb-recent .rec-li").filter({ hasText: title });

test.beforeEach(async () => {
  await mock("mock.reset");
});
test.afterAll(async () => {
  await mock("mock.reset");
});

test("reads as the flow draws it: the workspace, three links, the team, the chats by day, then Library, More, Code and the person", async ({ page }) => {
  await begin(page);
  const side = page.getByTestId("sidebar");
  // the controls in the order Tab reaches them: the top, the links, and, after the chats, the foot
  const ids = await side.evaluate((nav) => [...nav.querySelectorAll<HTMLElement>("button")].map((e) => e.dataset.testid ?? ""));
  expect(ids.slice(0, 11)).toEqual(["shop-switch", "menu-hide", "menu-new", "menu-search", "menu-needs", "menu-team", "menu-team-add", "menu-member-kami", "menu-member-friren", "menu-manut", "menu-member-omh-tui"]);
  expect(ids.slice(-4)).toEqual(["menu-artifacts", "menu-more", "menu-code", "nav-settings"]);
  await expect(side.locator(".sb-links .nav-t")).toHaveText(["New chat", "Search", "Needs you"]);
  // History left the sidebar: Search finds it
  await expect(page.getByTestId("menu-history")).toHaveCount(0);
  // the chats of the last few minutes under Today
  await expect(page.locator("#menu-day-today-h")).toHaveText("Today");
  for (const title of TITLES) await expect(page.getByTestId("menu-day-today").or(page.getByTestId("menu-working")).filter({ hasText: title })).toHaveCount(1);
});

test("Manut opens the lead's own chat and is lit for it; a member's row is lit for the member's", async ({ page }) => {
  await begin(page);
  await expect(page.getByTestId("menu-member-kami")).toHaveAttribute("aria-current", "page");
  await page.getByTestId("menu-manut").click();
  await expect(page.getByTestId("who").locator(".head-title")).toHaveText("Hermes");
  await expect(page.getByTestId("menu-manut")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("menu-member-kami")).not.toHaveAttribute("aria-current", /.+/);
});

test("a member's row opens their page on My team and is lit there, and the heading goes back to the team (item 381a)", async ({ page }) => {
  await begin(page);
  const heading = page.getByTestId("menu-team");
  const friren = page.getByTestId("menu-member-friren");
  await friren.click();
  await expect(page.getByTestId("member-page")).toHaveAttribute("data-member", "friren");
  await expect(friren).toHaveAttribute("aria-current", "page");
  await expect(heading).not.toHaveAttribute("aria-current", /.+/);
  // another member's page over it, then the team itself: the keyboard stays on the heading that was pressed
  await page.getByTestId("menu-member-kami").click();
  await expect(page.getByTestId("member-page")).toHaveAttribute("data-member", "kami");
  await expect(friren).not.toHaveAttribute("aria-current", /.+/);
  await heading.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("member-page")).toHaveCount(0);
  await expect(page.getByTestId("team-kami")).toBeVisible();
  await expect(heading).toHaveAttribute("aria-current", "page");
  await expect(heading).toBeFocused();
});

test("a member who asks says so on their row with the amber dot, and the row opens the ask (item 381a)", async ({ page }) => {
  await begin(page);
  await startDone(page); // Friren's chat is read too, so an ask from it counts
  const friren = page.getByTestId("menu-member-friren");
  await expect(friren.locator(".sb-mem-dot")).toHaveCount(0);
  await mock("mock.ask", { bot: "friren", kind: "approval" });
  await expect(friren).toContainText("Waiting for you: ");
  await expect(friren.locator(".sb-mem-dot.wait")).toHaveCount(1);
  await friren.click();
  await expect(page.getByTestId("who").locator(".head-title")).toHaveText("Friren");
  await expect(page.getByTestId("card-approval")).toBeVisible();
  await expect(friren).toHaveAttribute("aria-current", "page");
});

test("the team's rows fit the narrowest menu: nothing scrolls sideways, and the name, the line and the dot stay inside (item 381a)", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("manut.side.width", "176"));
  await begin(page);
  await startDone(page);
  await mock("mock.emit", { events: [{ event: "approval.request", bot: "friren", request_id: "ap-fit", title: "Delete files", command: "rm a-file-with-a-name-far-longer-than-a-narrow-menu-has-room-for", choices: ["once", "deny"] }] });
  await expect(page.getByTestId("menu-member-friren").locator(".sb-mem-dot.wait")).toBeVisible();
  const out = await page.getByTestId("sidebar").evaluate((nav) => {
    const chats = nav.querySelector<HTMLElement>(".sb-chats")!;
    const spill = [...nav.querySelectorAll<HTMLElement>(".sb-mem")].flatMap((r) => {
      const box = r.getBoundingClientRect();
      return [...r.querySelectorAll<HTMLElement>(".ui-av, .sb-mem-n, .sb-mem-at, .sb-mem-t, .sb-mem-dot")].filter((e) => e.getBoundingClientRect().right > box.right + 0.5 || e.getBoundingClientRect().left < box.left - 0.5).map((e) => e.className);
    });
    return { width: Math.round(nav.getBoundingClientRect().width), sideways: chats.scrollWidth - chats.clientWidth, spill };
  });
  expect(out).toEqual({ width: 176, sideways: 0, spill: [] });
});

test("a chat row's menu: Rename, Pin and Share…, then Delete… after a divider; Rename works in place, and Share… says where to turn sharing on", async ({ page }) => {
  await begin(page);
  const r = row(page, "Late parcels");
  await r.hover();
  await expect(r.getByTestId("row-more")).toBeVisible();
  await r.getByTestId("row-more").click();
  const menu = page.getByTestId("row-menu");
  await expect(menu).toBeVisible();
  const ids = await menu.evaluate((m) => [...m.querySelectorAll<HTMLElement>('[role="menuitem"], [role="separator"]')].map((e) => (e.getAttribute("role") === "separator" ? "|" : e.dataset.testid)));
  expect(ids.slice(0, 3)).toEqual(["row-rename", "row-pin", "row-share"]);
  expect(ids.slice(-2)).toEqual(["|", "row-remove"]);
  await expect(menu.getByTestId("row-remove")).toHaveText("Delete…");
  await expect(menu.getByTestId("row-rename")).not.toHaveAttribute("aria-disabled", "true");
  // sharing chats by link is off until the person turns it on (gap-share-chat), so Share… offers nothing and says where
  await expect(menu.getByTestId("row-share")).toHaveAttribute("aria-disabled", "true");
  await expect(menu.getByTestId("row-share")).toHaveAttribute("title", "Turn on sharing chats in Settings › Library");
  // Delete… asks through the one removal question, naming the chat
  await menu.getByTestId("row-remove").click();
  const ask = page.getByTestId("remove-conversation");
  await expect(ask).toBeVisible();
  await expect(ask.getByTestId("remove-name")).toContainText("Late parcels");
  await ask.getByTestId("remove-cancel").click();
  await expect(ask).toHaveCount(0);
  expect(await calls(/^thread\.(remove|archive)$/)).toEqual([]);
});

test("Rename in place from the menu (Enter saves) and F2 on a focused row (Escape cancels)", async ({ page }) => {
  await begin(page);
  const r = row(page, "Late parcels");
  await r.hover();
  await r.getByTestId("row-more").click();
  await page.getByTestId("row-menu").getByTestId("row-rename").click();
  const input = page.getByTestId("row-rename-input");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("Late parcels");
  // Empty shows validation error and keeps the old title.
  await input.fill("   ");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("row-rename-error")).toBeVisible();
  await input.fill("Holiday parcel tracker");
  await page.keyboard.press("Enter");
  await expect(input).toHaveCount(0);
  const renamed = row(page, "Holiday parcel tracker");
  await expect(renamed).toHaveCount(1);
  await expect(renamed.getByTestId("menu-recent")).toBeFocused();
  // F2 on the focused row opens rename again; Escape cancels and leaves the saved name intact.
  await page.keyboard.press("F2");
  await expect(page.getByTestId("row-rename-input")).toBeFocused();
  await page.getByTestId("row-rename-input").fill("Discarded name");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("row-rename-input")).toHaveCount(0);
  await expect(row(page, "Holiday parcel tracker")).toHaveCount(1);
  await expect(row(page, "Holiday parcel tracker").getByTestId("menu-recent")).toBeFocused();
});

test("the delete key on a focused chat row opens the same question, and Escape leaves the chat where it was", async ({ page }) => {
  await begin(page);
  const button = row(page, "The 12.12 teaser").getByTestId("menu-recent");
  await button.focus();
  await page.keyboard.press((await isMac(page)) ? "Meta+Backspace" : "Delete");
  const ask = page.getByTestId("remove-conversation");
  await expect(ask).toBeVisible();
  await expect(ask.getByTestId("remove-name")).toContainText("The 12.12 teaser");
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(row(page, "The 12.12 teaser")).toHaveCount(1);
  expect(await calls(/^thread\.(remove|archive)$/)).toEqual([]);
});

test("Pin from the keyboard moves the chat out of Today into Pinned, and the focus goes with it", async ({ page }) => {
  await begin(page);
  const r = row(page, "Check the books");
  await r.getByTestId("menu-recent").focus();
  await page.keyboard.press("Tab");
  await expect(r.getByTestId("row-more")).toBeFocused();
  await page.keyboard.press("Enter");
  const menu = page.getByTestId("row-menu");
  await expect(menu).toBeVisible();
  // Rename is first and enabled (item 366), so focus starts on Rename and ArrowDown moves to Pin.
  await expect(menu.getByTestId("row-rename")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByTestId("row-pin")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  // the row is drawn anew in another group; the focus is on its "···" there, not left on the page
  const pinned = page.getByTestId("menu-pinned").locator(".rec-li").filter({ hasText: "Check the books" });
  await expect(pinned).toHaveCount(1);
  await expect(page.getByTestId("menu-day-today").locator(".rec-li").filter({ hasText: "Check the books" })).toHaveCount(0);
  await expect(pinned.getByTestId("row-more")).toBeFocused();
});

test("pinned chats are put in order with Alt+Down and Alt+Up on the focused row, or by dragging one onto another, and an unpinned chat cannot be dropped in (item 258)", async ({ page }) => {
  const LOOSE = "A chat left unpinned";
  await begin(page, "light", [...TITLES, LOOSE].map((title, i) => ({ title, ago: 60 * (i + 1), kind: "chat" })));
  // pin the three from their menus; with the page's clock fixed they are pinned at one moment, so they sit as the chats do
  for (const title of TITLES) {
    const r = row(page, title);
    await r.hover();
    await r.getByTestId("row-more").click();
    await page.getByTestId("row-menu").getByTestId("row-pin").click();
    await expect(page.getByTestId("menu-pinned").locator(".rec-li").filter({ hasText: title })).toHaveCount(1);
  }
  const pinned = () => page.getByTestId("menu-pinned").locator(".rec-li .rec-t").allTextContents();
  await expect.poll(pinned).toEqual(TITLES);

  // Alt+Down twice on the same row, with no press in between to take the focus back: it moves down one place each time and keeps it
  const first = row(page, TITLES[0]!).getByTestId("menu-recent");
  await first.focus();
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(pinned).toEqual([TITLES[1], TITLES[0], TITLES[2]]);
  await expect(first).toBeFocused();
  // the move is said aloud: the chat, its new place and how many are pinned
  await expect(page.getByTestId("pin-move-live")).toHaveText(`${TITLES[0]} moved to place 2 of 3 among the pinned chats`);
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(pinned).toEqual([TITLES[1], TITLES[2], TITLES[0]]);
  await expect(first).toBeFocused();
  // Alt+Up on the one at the top changes nothing
  await row(page, TITLES[1]!).getByTestId("menu-recent").focus();
  await page.keyboard.press("Alt+ArrowUp");
  expect(await pinned()).toEqual([TITLES[1], TITLES[2], TITLES[0]]);

  // a drag of the last pinned chat onto the first takes its place
  await row(page, TITLES[0]!).getByTestId("menu-recent").dragTo(row(page, TITLES[1]!).getByTestId("menu-recent"));
  await expect.poll(pinned).toEqual([TITLES[0], TITLES[1], TITLES[2]]);

  // an unpinned chat dragged onto a pinned row changes nothing: only a pinned row carries the move, so it cannot enter the group
  await row(page, LOOSE).getByTestId("menu-recent").dragTo(row(page, TITLES[2]!).getByTestId("menu-recent"));
  // two frames for the page to draw what a drop would have changed, since nothing is to be waited for
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  expect(await pinned()).toEqual([TITLES[0], TITLES[1], TITLES[2]]);
  await expect(page.getByTestId("menu-day-today").locator(".rec-li").filter({ hasText: LOOSE })).toHaveCount(1);
});

test("a long list: Done for now and Archive take a chat where it is not drawn, and the focus goes to the chat below it", async ({ page }) => {
  await begin(page, "light", LONG);
  // more chats than one page: Done for now's group comes after the last, so it is not drawn yet
  await expect(page.getByTestId("menu-more-chats")).toHaveCount(1);
  await expect(page.getByTestId("menu-settled")).toHaveCount(0);
  for (const [title, choice, below] of [["Order 03", "row-settle", "Order 04"], ["Order 04", "row-archive", "Order 05"]] as const) {
    const r = row(page, title);
    await r.getByTestId("menu-recent").focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await page.getByTestId("row-menu").getByTestId(choice).press("Enter");
    await expect(page.getByTestId("row-menu")).toHaveCount(0);
    await expect(row(page, title)).toHaveCount(0);
    // not left on the page: on the chat that took its place, so the arrows and ⌘Z go on from there
    await expect(row(page, below).getByTestId("menu-recent")).toBeFocused();
  }
});

test("a long list: Show more, reached from the keyboard, hands the focus to the first chat it draws", async ({ page }) => {
  await begin(page, "light", LONG);
  const before = await drawnTitles(page);
  // Tab reaching the button scrolls the list's end into view, which draws the next page too; this one is the last, so the
  // button goes
  await page.getByTestId("menu-more-chats").focus();
  await expect(page.getByTestId("menu-more-chats")).toHaveCount(0);
  const fresh = (await drawnTitles(page)).filter((title) => !before.includes(title));
  expect(fresh.length).toBeGreaterThan(0);
  await expect(row(page, fresh[0]!).getByTestId("menu-recent")).toBeFocused();
});

/** A shop used for a while: two chats from the last minutes and sixty from four days back, which settle by themselves once the app
 *  knows they last moved that long ago (the inbox's three quiet days, RowsWatcher). */
const WORN = [
  ...TITLES.slice(0, 2).map((title, i) => ({ title, ago: 60 * (i + 1), kind: "chat" })),
  ...Array.from({ length: 60 }, (_, i) => ({ title: `Old ${String(i + 1).padStart(2, "0")}`, ago: 4 * 86_400 + 30 * (i + 1), kind: "chat" })),
];

test("a long Done for now group is drawn with the days a page at a time: Show more draws the rest below it and hands the focus to the first", async ({ page }) => {
  await begin(page, "light", WORN);
  // the runtime says the old chats last moved four days ago, as the mock's list says nothing of it: each settles by itself
  await page.evaluate(async () => {
    const m = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { getState(): { threads: Record<string, { title: string }[]> }; dispatch(a: unknown): void } };
    const st = m.getStore();
    for (const row of st.getState().threads.kami!.filter((r) => r.title.startsWith("Old "))) {
      st.dispatch({ type: "thread.upsert", bot: "kami", row: { ...row, last: Date.now() / 1000 - 4 * 86_400 } });
    }
  });
  const settled = page.getByTestId("menu-settled").locator(".rec-li");
  // the two chats of the days and what they leave of a page of fifty, not all sixty at once
  await expect(settled).toHaveCount(48);
  await expect(page.locator(".sb-recent .rec-li")).toHaveCount(50);
  await expect(page.getByTestId("menu-more-chats")).toHaveText("Show 12 more");
  // Show more is the last thing in the list, below the rows it adds to
  await expect(page.getByTestId("sidebar").locator(".sb-recent").last().getByTestId("menu-more-chats")).toHaveCount(1);
  const before = await drawnTitles(page);
  // Tab reaching the button scrolls the list's end into view, which draws the next page too; this one is the last, so the button goes
  await page.getByTestId("menu-more-chats").focus();
  await expect(page.getByTestId("menu-more-chats")).toHaveCount(0);
  await expect(settled).toHaveCount(60);
  const fresh = (await drawnTitles(page)).filter((title) => !before.includes(title));
  expect(fresh).toHaveLength(12);
  await expect(row(page, fresh[0]!).getByTestId("menu-recent")).toBeFocused();
});

test("More opens from the keyboard, its arrows move, Escape gives the focus back, and each entry opens its page with More lit", async ({ page }) => {
  await begin(page);
  const more = page.getByTestId("menu-more");
  await more.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByTestId("more-menu");
  await expect(menu).toBeVisible();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("menu-customize")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("menu-activity")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByTestId("menu-customize")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(more).toBeFocused();
  // its words, in order
  await more.click();
  await expect(menu.getByRole("menuitem")).toHaveText(["Customize", "Activity", "Automations", "Machines"]);
  await page.keyboard.press("Escape");
  for (const [entry, shown] of [["customize", "page-customize"], ["activity", "page-activity"], ["automations", "automations"]] as const) {
    await more.click();
    await page.getByTestId(`menu-${entry}`).click();
    await expect(menu).toHaveCount(0);
    await expect(page.getByTestId(shown)).toBeVisible();
    await expect(more, entry).toHaveAttribute("aria-current", "page");
  }
  // Library, which was More's first entry until item 381b, is a row of its own above it, and lights itself
  await page.getByTestId("menu-artifacts").click();
  await expect(page.getByTestId("page-artifacts")).toBeVisible();
  await expect(page.getByTestId("menu-artifacts")).toHaveText("Library");
  await expect(page.getByTestId("menu-artifacts")).toHaveAttribute("aria-current", "page");
  await expect(more).not.toHaveAttribute("aria-current", "page");
  // Machines is Settings' page of them
  await more.click();
  await page.getByTestId("menu-machines").click();
  await expect(page.getByTestId("settings-page-machines")).toBeVisible();
});

test("the person's name opens the account menu: Settings with its key, Language and Help as steps of their own, Escape back to the name", async ({ page }) => {
  await begin(page);
  const mac = await isMac(page);
  const acct = page.getByTestId("nav-settings");
  await acct.click();
  const menu = page.getByTestId("acct-menu");
  await expect(menu).toBeVisible();
  await expect(page.getByTestId("acct-settings")).toBeFocused();
  await expect(page.getByTestId("acct-settings")).toHaveAttribute("aria-keyshortcuts", mac ? "Meta+," : "Control+,");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(acct).toBeFocused();

  // Language: the languages, the one in use ticked and focused; another changes the app at once
  await acct.click();
  await page.getByTestId("acct-lang").click();
  await expect(page.getByTestId("acct-lang-en")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("acct-lang-en")).toBeFocused();
  await page.getByTestId("acct-lang-ja").click();
  await expect(menu).toHaveCount(0);
  await expect(page.getByTestId("menu-new")).toContainText("新しいチャット");
  await acct.click();
  await page.getByTestId("acct-lang").click();
  await page.getByTestId("acct-lang-en").click();
  await expect(page.getByTestId("menu-new")).toContainText("New chat");

  // Help: the key sheet and Report a problem…; Back returns to the first step
  await acct.click();
  await page.getByTestId("acct-help").click();
  await expect(page.getByTestId("acct-report")).toHaveText("Report a problem…");
  await page.getByTestId("acct-back").click();
  await expect(page.getByTestId("acct-settings")).toBeFocused();
  await page.getByTestId("acct-help").click();
  await page.getByTestId("acct-keys").click();
  await expect(page.getByTestId("keysheet")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("keysheet")).toHaveCount(0);

  // Settings, with the name lit while it is open
  await acct.click();
  await page.getByTestId("acct-settings").click();
  await expect(page.getByTestId("settings-view")).toBeVisible();
  await expect(acct).toHaveAttribute("aria-current", "page");
});

test("the workspace's name opens the switcher below it, the workspace ticked, then New workspace…", async ({ page }) => {
  await begin(page);
  const button = page.getByTestId("shop-switch");
  await button.click();
  const menu = page.getByTestId("shop-menu");
  await expect(menu).toBeVisible();
  const [b, m] = await Promise.all([button.boundingBox(), menu.boundingBox()]);
  expect(m!.y).toBeGreaterThanOrEqual(b!.y + b!.height);
  await expect(menu.getByRole("menuitemradio").first()).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("ws-new")).toHaveText("New workspace…");
  // it spans the top row, Hide's place too, so its words are drawn whole (only as wide as the name, they were cut)
  const [top, words] = [page.getByTestId("sidebar").locator(".sb-top"), page.getByTestId("ws-new").locator(".sb-mi-n")];
  expect(Math.round((await menu.boundingBox())!.width)).toBe(Math.round((await top.boundingBox())!.width));
  expect(await words.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(button).toBeFocused();
});

test("Search: the newest chats before typing, a member by name with the count said, and Ask Manut instead when nothing matches", async ({ page }) => {
  await begin(page);
  await page.getByTestId("menu-search").click();
  await expect(page.getByTestId("palette")).toBeVisible();
  await expect(page.getByTestId("palette-group-recent")).toContainText("Late parcels");
  await expect(page.getByTestId("palette-count")).toHaveText("");

  // a member, by name: their page on My team (item 359, team.md "⌘K, then type a member's name"), where Message opens their main chat
  await page.getByTestId("palette-input").fill("friren");
  const member = page.locator('[data-testid="palette-row"][data-row="member:friren"]');
  await expect(member).toContainText("Team member");
  await expect(page.getByTestId("palette-count")).toHaveText(/^\d+ results?$/);
  await member.click();
  await expect(page.getByTestId("member-page")).toHaveAttribute("data-member", "friren");
  await expect(page.getByTestId("menu-member-friren")).toHaveAttribute("aria-current", "page");
  await page.getByTestId("member-message").click();
  await expect(page.getByTestId("who").locator(".head-title")).toHaveText("Friren");

  // nothing matches: what was searched, then the ways forward; the ask only puts the words in Home's box
  await page.getByTestId("menu-search").click();
  await page.getByTestId("palette-input").fill("zzzz");
  await expect(page.getByTestId("palette-status")).toHaveText(/^Nothing matches "zzzz" in \d+ chats?$/);
  await expect(page.getByTestId("palette-row")).toHaveCount(2);
  await page.locator('[data-testid="palette-row"][data-row="ask:manut"]').click();
  await expect(page.getByTestId("page-home")).toBeVisible();
  await expect(homeAsk(page)).toHaveValue("zzzz");
  expect(await calls(/^chat\.send$|^thread\.create$/)).toEqual([]);
});

test("Search: a member found by name opens their page by the keyboard alone, and Back returns to their tile on My team (item 359)", async ({ page }) => {
  await begin(page);
  await page.getByTestId("menu-search").click();
  await page.getByTestId("palette-input").fill("friren");
  await expect(page.locator('[data-testid="palette-row"][data-row="member:friren"]')).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("palette")).toHaveCount(0);
  await expect(page.getByTestId("member-page")).toHaveAttribute("data-member", "friren");
  // as for every row that opens a page, the palette gave the keyboard back to the sidebar's Search first; Back is a stop in the page
  await page.getByTestId("member-back").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("member-page")).toHaveCount(0);
  await expect(page.getByTestId("team-friren")).toBeFocused();
  // nothing opens the page again by itself: it was asked for once
  await page.waitForTimeout(400);
  await expect(page.getByTestId("member-page")).toHaveCount(0);
});

test("Search leaves out a chat the person archived: not among the newest before typing, not found by its title, and still in History's Archive", async ({ page }) => {
  await begin(page);
  // put "Late parcels" away from its row's menu: it leaves the sidebar
  const r = row(page, "Late parcels");
  await r.hover();
  await expect(r.getByTestId("row-more")).toBeVisible();
  await r.getByTestId("row-more").click();
  await page.getByTestId("row-menu").getByTestId("row-archive").click();
  await expect(row(page, "Late parcels")).toHaveCount(0);

  // before typing, the newest chats are the ones still in the list
  await page.getByTestId("menu-search").click();
  await expect(page.getByTestId("palette")).toBeVisible();
  await expect(page.getByTestId("palette-group-recent")).toContainText("The 12.12 teaser");
  await expect(page.getByTestId("palette-group-recent")).not.toContainText("Late parcels");

  // typed, its own title finds no chat: the way on to History's search is there, and it is the only row that carries the words
  await page.getByTestId("palette-input").fill("Late parcels");
  await expect(page.locator('[data-testid="palette-row"][data-row="history:search"]')).toBeVisible();
  await expect(page.locator('[data-testid="palette-row"][data-row^="chat:"]').filter({ hasText: "Late parcels" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("palette")).toHaveCount(0);

  // the Archive under History's days is where it is found, and it is the only one there
  await openHistory(page);
  await expect(page.getByTestId("history-archive-toggle")).toHaveText("Archive (1)");
  await page.getByTestId("history-archive-toggle").click();
  await expect(page.getByTestId("history-archive-row")).toContainText("Late parcels");
});

test("pictures: the sidebar at rest, a row hovered, the row menu, More, the account menu, the switcher and ⌘K, light and dark", async ({ page }) => {
  test.skip(!DIR, "SIDEBAR_SHOTS=<dir> keeps the pictures");
  test.setTimeout(120_000);
  mkdirSync(DIR, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 820 });
  for (const theme of ["light", "dark"] as const) {
    await begin(page, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const shoot = (name: string) => page.screenshot({ path: join(DIR, `${name}-${theme}.png`), animations: "disabled", clip: { x: 0, y: 0, width: 520, height: 820 } });
    await page.mouse.move(900, 400);
    await shoot("rest");
    const r = row(page, "Late parcels");
    await r.hover();
    await shoot("row-hover");
    await r.getByTestId("row-more").click();
    await expect(page.getByTestId("row-menu")).toBeVisible();
    await shoot("row-menu");
    await page.keyboard.press("Escape");
    await page.getByTestId("menu-more").click();
    await expect(page.getByTestId("more-menu")).toBeVisible();
    await shoot("more");
    await page.keyboard.press("Escape");
    await page.getByTestId("nav-settings").click();
    await expect(page.getByTestId("acct-menu")).toBeVisible();
    await shoot("account");
    await page.getByTestId("acct-lang").click();
    await shoot("account-language");
    await page.keyboard.press("Escape");
    await page.getByTestId("shop-switch").click();
    await expect(page.getByTestId("shop-menu")).toBeVisible();
    await shoot("workspace");
    await page.keyboard.press("Escape");
    await page.getByTestId("menu-search").click();
    await expect(page.getByTestId("palette")).toBeVisible();
    await page.screenshot({ path: join(DIR, `search-${theme}.png`), animations: "disabled" });
    await page.getByTestId("palette-input").fill("zzzz");
    await expect(page.getByTestId("palette-status")).toBeVisible();
    await page.screenshot({ path: join(DIR, `search-none-${theme}.png`), animations: "disabled" });
    await page.keyboard.press("Escape");
  }
});
