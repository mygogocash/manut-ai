// How a spec reaches the screen it tests, now that the app opens on Home and the design canvas's side menu
// (src/sidebar/Sidebar.tsx) has replaced the list of bots and the TERMINALS section (docs/decisions.md, 23 Nov 2026).
//
// Every spec starts as a returning person who left Kami's chat open. playwright.config.ts seeds `manut.resume`, the
// snapshot src/app/resume.ts writes before the app closes, with Kami's main chat, so the app opens on that chat
// through the same start a restart takes: no click, no page in between, and the same bridge calls the specs were
// written against. A spec that removes `manut.resume` before the page loads starts on Home, as a first run does.
import { readFileSync } from "node:fs";
import { expect, type Locator, type Page } from "@playwright/test";
import { hoodIds } from "./hoodIds";

/** The mock bridge's members and the names their chat headers show (BOT_SEED in e2e/mock-bridge.mjs). */
export const MEMBERS: Readonly<Record<string, string>> = { kami: "Kami", friren: "Friren", default: "Hermes", "omh-tui": "OMH TUI" };

/** A `manut.resume` snapshot (src/app/resume.ts, version 1) that opens `bot`'s main chat at start. */
export function chatResume(bot = "kami"): string {
  return JSON.stringify({ v: 1, at: Date.now(), bot, view: "chat", session: null, panelOpen: false, panelTab: "details", runsFull: false, runId: null, drafts: {}, sessions: [] });
}

/** `bot`'s main chat fills the main column. The menu marks the member's row (Manut's, for the lead's own chat; My team's
 *  heading, for a member the menu does not list; item 381a) only once the member list has answered and a member's main chat
 *  (not a thread) is open, and the chat's header names the member. `name` is the member's name as the header shows it, for a
 *  spec that renamed it. */
export async function chatOpen(page: Page, bot = "kami", name = MEMBERS[bot] ?? bot): Promise<void> {
  await expect(page.locator(`[data-testid="menu-member-${bot}"][aria-current="page"], [data-testid="menu-team"][aria-current="page"], [data-testid="menu-manut"][aria-current="page"]`)).toHaveCount(1);
  await expect(page.getByTestId("who").locator(".head-title")).toHaveText(name);
}

/** A chat of its own fills the main column, as each thing asked of Manut on Home opens one (item 383c4b): its row in Recents is the one
 *  marked as the page, and its header has `title`, when the spec names it. Gives the chat, to look in. */
export async function ownChatOpen(page: Page, title?: string | RegExp): Promise<Locator> {
  const chat = page.getByTestId("thread-chat");
  await expect(chat).toBeVisible();
  await expect(page.locator('[data-testid="menu-recent"][aria-current="page"]')).toHaveCount(1);
  if (title !== undefined) await expect(page.getByTestId("thread-title")).toHaveText(title);
  return chat;
}

/** The whole start is done: every listed member's chat and threads were read too, not only the open one (the store's
 *  `resumed`). A spec saw that before in the bot rows' previews, which left with the sidebar. */
export async function startDone(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { resumed: Promise<void> } };
    await store.getStore().resumed;
  });
}

/** Settings is one window over the app (item 326): while it is open a press on the side menu lands on its scrim, as a person's
 *  would, so a helper that goes somewhere through the menu first closes the window the way a person does, with its ✕. With the window
 *  closed it does nothing. */
export async function leaveSettings(page: Page): Promise<void> {
  if ((await page.getByTestId("settings-window").count()) === 0) return;
  await page.getByTestId("settings-close").click();
  await expect(page.getByTestId("settings-window")).toHaveCount(0);
}

/** Open `bot`'s main chat as a person does now: Team in the menu, then the member's row. */
export async function openChat(page: Page, bot: string, name?: string): Promise<void> {
  await leaveSettings(page);
  await page.getByTestId("menu-team").click();
  await page.getByTestId(`team-${bot}`).click();
  // a tile opens the member's own page (item 237l); Message there opens the chat
  await page.getByTestId("member-message").click();
  await chatOpen(page, bot, name);
}

/** The app started on Home: a first run, or a start without `manut.resume`. Home replaces the chat only once the
 *  member list has answered, so a menu row pressed after this is not undone by the rest of the start. */
export async function homeOpen(page: Page): Promise<void> {
  await expect(page.getByTestId("page-home")).toBeVisible();
}

/** Home's ask box and its Send: the chat's own box (src/pages/HomeBox.tsx, item 248), so its field and button are a chat's
 *  `composer` and `send`, found inside Home's box. */
export const homeAsk = (page: Page) => page.getByTestId("home-box").getByTestId("composer");
export const homeSend = (page: Page) => page.getByTestId("home-box").getByTestId("send");

/** Picks who gets what is typed in Home's box, as a person does: the first chip in its bar ("To Manut") and its menu (item 382b,
 *  src/pages/WhoGets.tsx). `name` is the member's, as the menu lists it. */
export async function pickWho(page: Page, name: string): Promise<void> {
  await page.getByTestId("nc-to").click();
  await page.getByTestId("nc-to-menu").getByRole("menuitemradio", { name, exact: true }).click();
  await expect(page.getByTestId("nc-to")).toHaveText(`To ${name}`);
}

/** The Code page, where the terminal sessions of the old TERMINALS section and the Tasks row now live. */
export async function openCode(page: Page): Promise<void> {
  await leaveSettings(page);
  await page.getByTestId("menu-code").click();
  await expect(page.getByTestId("page-code")).toBeVisible();
}

/** A tab of the Code page's Developer view (item 351, src/code/DevTabs.tsx): Lanes, Terminals (the coding sessions with their + menu),
 *  Phone simulators or Plans. What was stacked down the page is one tab at a time since then; the Tasks row stays at the strip's end. */
export async function codeTab(page: Page, tab: "lanes" | "terminals" | "phones" | "plans"): Promise<void> {
  await page.getByTestId(`dev-tab-${tab}`).click();
  await expect(page.getByTestId(`dev-tab-${tab}`)).toHaveAttribute("aria-selected", "true");
}

/** A page of the sidebar's More (item 323): Customize was a row of its own before, and Activity and Automations were reached through
 *  History and Customize. More's button opens its menu, and the entry its page. Library, which was in it as Artifacts, has a row of
 *  its own since item 381b (`openMenuPage`). */
export async function openMore(page: Page, entry: "customize" | "activity" | "automations" | "machines"): Promise<void> {
  // the Settings window stands over the sidebar, which a press cannot reach through its scrim (item 326)
  await leaveSettings(page);
  await page.getByTestId("menu-more").click();
  await page.getByTestId(`menu-${entry}`).click();
}

/** A page the old side menu had a row for (`new`, `needs`, `team`, `code`, `artifacts`, which is Library, `customize`, `history`),
 *  reached as the sidebar reaches it since item 323: its own row, More's entry, or Search's Go to for History. */
export async function openMenuPage(page: Page, row: string): Promise<void> {
  if (row === "customize") await openMore(page, row);
  else if (row === "history") await openHistory(page);
  else {
    await leaveSettings(page);
    await page.getByTestId(`menu-${row}`).click();
  }
}

/** Automations or Plugins: entries of the Customize page now, where the sidebar's foot buttons went. They keep the
 *  buttons' test ids (`nav-automations`, `nav-plugins`). Customize is in More since item 323. */
export async function openCustomize(page: Page, entry: "automations" | "plugins"): Promise<void> {
  await openMore(page, "customize");
  await page.getByTestId(`nav-${entry}`).click();
}

/** The History page, which left the sidebar in item 323: Search (⌘K, or the sidebar's Search row) lists it under Go to. */
export async function openHistory(page: Page): Promise<void> {
  await leaveSettings(page);
  await page.getByTestId("menu-search").click();
  await page.locator('[data-testid="palette-row"][data-row="go:history"]').click();
  await expect(page.getByTestId("palette")).toHaveCount(0);
}

/** Settings as a person opens it from the sidebar since item 323: their name at its foot opens the account menu, whose
 *  first item is Settings. The name keeps the test id of the row that opened Settings in one press before. */
export async function settingsFromMenu(page: Page): Promise<void> {
  await page.getByTestId("nav-settings").click();
  await page.getByTestId("acct-settings").click();
  await settingsArrived(page);
}

/** The Settings window has arrived. It and its veil rise into place over a quarter of a second (motion.css), and a box measured while
 *  it rises is a few float32 steps off its size: a 40px field reads 39.99999 and 40.0000076 by turns as its top settles (a probe of
 *  every frame showed it), so a spec that measured right after opening failed now and then, under load. This waits for the animations
 *  that end; one that never ends (a spinner) is not waited for, and one that was cancelled meanwhile counts as ended. */
export async function settingsArrived(page: Page): Promise<void> {
  const win = page.getByTestId("settings-window");
  await expect(win).toBeVisible();
  // Settings.slot loads lazily inside SettingsWindow (Perf Plan #9), so wait for its navigation rail before specs read
  // nav items or measure boxes, avoiding races while PageFallback is still mounted.
  await expect(win.locator(".st-nav")).toBeVisible();
  await win.evaluate(async (el) => {
    const arriving = (el.parentElement ?? el).getAnimations({ subtree: true }).filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
    await Promise.all(arriving.map((a) => a.finished.catch(() => undefined)));
  });
}

/** Settings' developer pages, which live under its "Under the hood" entry: read from src/settings/pages.ts's text
 *  (hoodIds.ts says why it is not imported). */
export const HOOD_IDS: readonly string[] = hoodIds(readFileSync(new URL("../src/settings/pages.ts", import.meta.url), "utf8"));

/** Settings is open: its "Under the hood" entry is opened when it is closed, so the developer pages are in its list. A
 *  spec that starts without `manut.settings.hood` (the config seeds it) reaches a developer page this way. */
export async function openHood(page: Page): Promise<void> {
  const hood = page.getByTestId("settings-hood");
  if ((await hood.getAttribute("aria-expanded")) !== "true") await hood.click();
  await expect(page.getByTestId("settings-hood-list")).toBeVisible();
}

/** Open a page of Settings (`accounts`, `terminal`, `bot-kami`...): the account menu opens Settings, and Settings' own
 *  list picks the page, under "Under the hood" for a developer page. The old sidebar's "You" row opened Accounts in one
 *  press. */
export async function openSettings(page: Page, id: string): Promise<void> {
  // already open (a spec that goes from one page of it to another): its list is there, and the name behind its scrim cannot be pressed
  if ((await page.getByTestId("settings-window").count()) === 0) await settingsFromMenu(page);
  if (HOOD_IDS.includes(id)) await openHood(page);
  await page.getByTestId(`settings-nav-${id}`).click();
  await expect(page.getByTestId(`settings-page-${id}`)).toBeVisible();
}

/** Settings is open (⌘, or the menu's row): its Shortcuts page is picked from the list, where every key is set (item 99). It is the page
 *  that holds the key rows, so a spec that sets or reads a key opens it after it opens Settings, and again each time Settings is opened. */
export async function shortcutsPage(page: Page): Promise<void> {
  await page.getByTestId("settings-nav-shortcuts").click();
  await expect(page.getByTestId("settings-page-shortcuts")).toBeVisible();
}

/** Open a thread from the History page, which lists every thread of the team: the thread trees under the bot rows
 *  left with the sidebar. History's rows carry no thread id, so the thread is found by its title. */
export async function openThread(page: Page, title: string | RegExp): Promise<void> {
  await openHistory(page);
  await page.getByTestId("history-row").filter({ hasText: title }).click();
}

/** Needs you takes no press on a card in the moment after it came or moved (pages/needsHooks.ts `useStillCards`), so a test presses there as
 *  a person does, once the cards have stopped. */
export async function needsStill(page: Page): Promise<void> {
  const needs = page.getByTestId("page-needs");
  await expect(needs.locator("li[data-ask]").first()).toBeVisible();
  await expect(needs.locator("li[data-moved]")).toHaveCount(0);
}

/** Open an ask's chat from the Needs you page, which replaced the sidebar's Needs strip: its card's Open the chat (item 380d), like the
 *  strip's item, opens the chat with the card scrolled into view and focused. The page lists the oldest ask first, as the strip did, so
 *  `nth` counts from the oldest. */
export async function openNeed(page: Page, nth = 0): Promise<void> {
  await leaveSettings(page);
  await page.getByTestId("menu-needs").click();
  await needsStill(page);
  await page.getByTestId("needs-open").nth(nth).click();
}
