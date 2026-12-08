// TERMINALS: a folder group made from the right-click menu ("New folder…").
// 1. the background menu lists New session, then New folder…; arrow keys, Home / End and Escape work on both;
// 2. New folder… opens the folder dialog (the mock host's `__manutPickFolder`) and the folder picked is a group at
//    once, with no session and nothing started: chevron, folder glyph, name, git branch, one quiet line;
// 3. it is kept in `manut.term.folders` (`added`) and is still there after a reload;
// 4. picking a listed folder again adds no second group (a collapsed one opens); Cancel changes nothing;
// 5. the group's header menu: New terminal here starts the Shell there, New folder… is the same action, Remove from
//    list is offered only for an added folder, takes it out of the list, and leaves a folder with a running session
//    listed.
// 6. one group per folder however its path is spelled: `/a/b/` and `/a/b` are the same group, in a record saved
//    before, in a session's own folder and in what the dialog answers.
// 7. a saved folder that is no longer on disk: New terminal here never lists the row under the dead folder's header.
//    The shell runs where the host says (home), the row is listed there, the terminal and the folder's group say the
//    folder no longer exists, and Remove from list still forgets it.
// 8. Remove from list forgets the folder's source-control choices and the worktree choices that make the app do more (item 99d), and
//    when storage refuses the list and then refuses to give the choices back, the folder stays and its header says so, in each
//    language, until removing it again puts them back and removes it.
// Shots: e2e/__shots__/ (git-ignored), or MANUT_SHOTS=<dir>: folder-create-menu-{en,ko}.png, folder-create-group.png,
// folder-create-header-menu.png.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chatOpen, homeOpen, codeTab, openCode as openCodePage } from "./start";
/** The Code page on its Terminals tab (item 351), where the terminals' list and its folder groups are. */
async function openCode(page: Page): Promise<void> {
  await openCodePage(page);
  await codeTab(page, "terminals");
}
import { MOCK_PORT } from "./mockPort";

const MOCK = MOCK_PORT;
const SHOTS = process.env.MANUT_SHOTS || join(dirname(fileURLToPath(import.meta.url)), "__shots__");
const NEW = "/home/you/code/new-app";
const NOTES = "/home/you/notes";
const KEPT = "/home/you/code/kept-app";

async function mock(op: string): Promise<void> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  await new Promise<void>((res) => {
    ws.onmessage = () => res();
    ws.send(JSON.stringify({ id: "fc1", op }));
  });
  ws.close();
}

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(SHOTS, `${name}.png`), animations: "disabled" });
}

/** The app as a returning person sees it, with no terminal session and no folder kept. A reload keeps what the page
 *  saved (the init script clears storage on the first load only). */
async function open(page: Page, lang = "en", folders: { collapsed: string[]; order: string[]; added?: string[] } | null = null) {
  await page.addInitScript(
    ([lang, folder, folders]) => {
      if (!sessionStorage.getItem("__kept")) {
        for (const k of ["manut.sessions.recent", "manut.sessions.open", "manut.resume", "manut.term.folders", "manut.side.split"]) localStorage.removeItem(k);
        localStorage.setItem("manut.lang", lang);
        // a record this computer already holds (`folders`), as an earlier build saved it
        if (folders) localStorage.setItem("manut.term.folders", folders);
        sessionStorage.setItem("__kept", "1");
      }
      const w = window as unknown as Record<string, unknown>;
      w.__manutPickFolder = folder;
      w.__manutBranches = { "/home/you/code/new-app": "feature/checkout-flow" };
    },
    [lang, NEW, folders ? JSON.stringify(folders) : null] as const,
  );
  await page.goto("/");
  // no snapshot: the app starts on Home; TERMINALS is on the Code page
  await homeOpen(page);
  await openCode(page);
}

/** The source-control choices kept for projects (Settings › Source control › For one project), as the page keeps them. */
const sourceChoices = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("manut.source.projects") ?? "{}") as Record<string, unknown>);
/** The worktree choices kept for projects (Settings › Worktrees › For one project), as the page keeps them. */
const laneChoices = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("manut.worktrees.projects") ?? "{}") as Record<string, unknown>);
/** Storage that stops taking a key after the writes `window.__takes[key]` it still has (a key not named takes them all), as a full
 *  disk does: the write throws, as the browser's does. */
const refusingStorage = (page: Page) =>
  page.addInitScript(() => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) {
      const takes = (window as unknown as { __takes?: Record<string, number> }).__takes;
      if (takes && k in takes) {
        if (takes[k] <= 0) throw new DOMException("full", "QuotaExceededError");
        takes[k]--;
      }
      return real.call(this, k, v);
    };
  });
const setTakes = (page: Page, takes: Record<string, number>) => page.evaluate((t) => ((window as unknown as { __takes?: Record<string, number> }).__takes = t), takes);
const pick = (page: Page, folder: string | null) => page.evaluate((f) => ((window as unknown as Record<string, unknown>).__manutPickFolder = f), folder);
/** Right-click TERMINALS where no row, header or control is (its own label's line). */
const background = (page: Page) => page.getByTestId("side-sessions").click({ button: "right", position: { x: 40, y: 8 } });
const groups = (page: Page) => page.getByTestId("term-group").evaluateAll((els) => els.map((e) => e.getAttribute("data-cwd")));
const group = (page: Page, cwd: string) => page.locator(`[data-testid=term-group][data-cwd="${cwd}"]`);
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("manut.term.folders") ?? "{}") as { added?: string[]; order?: string[]; collapsed?: string[] });
const starts = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __manutSessionCalls?: { op: string }[]; __manutShellCalls?: { op: string; cwd?: string }[] };
    return [...(w.__manutSessionCalls ?? []), ...(w.__manutShellCalls ?? [])].filter((c) => c.op === "start" || c.op === "chat.start");
  });

test.beforeEach(async () => {
  await mock("mock.reset");
});

test("the background menu makes a folder group that survives a reload; the header menu starts a terminal in it and removes it", async ({ page }) => {
  test.setTimeout(90_000);
  await open(page);
  await expect(page.getByTestId("session-none")).toBeVisible();
  expect(await groups(page)).toEqual([]);

  // 1. the menu: New session, then New folder…
  await background(page);
  const menu = page.getByTestId("sessions-context-menu");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem")).toHaveText(["New chat or terminal", "New folder…"]);
  await shot(page, "folder-create-menu-en");
  const newSession = menu.getByRole("menuitem", { name: "New chat or terminal", exact: true });
  const newFolder = page.getByTestId("sessions-new-folder");
  await expect(newSession).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(newFolder).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(newSession).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(newFolder).toBeFocused();
  await page.keyboard.press("Home");
  await expect(newSession).toBeFocused();
  await page.keyboard.press("End");
  await expect(newFolder).toBeFocused();
  // the whole menu is inside the window
  const box = (await menu.boundingBox())!;
  const win = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(6);
  expect(box.y).toBeGreaterThanOrEqual(6);
  expect(box.x + box.width).toBeLessThanOrEqual(win.width - 6);
  expect(box.y + box.height).toBeLessThanOrEqual(win.height - 6);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  expect(await groups(page)).toEqual([]);

  // Cancel in the dialog changes nothing
  await pick(page, null);
  await background(page);
  await newFolder.click();
  await expect(menu).toHaveCount(0);
  await expect(page.getByTestId("session-none")).toBeVisible();
  expect((await saved(page)).added ?? []).toEqual([]);

  // 2. the folder picked is a group at once, and nothing started
  await pick(page, NEW);
  await background(page);
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  const made = group(page, NEW);
  await expect(made).toBeVisible();
  await expect(made.locator(".tg-n")).toHaveText("new-app");
  await expect(made.locator(".tg-chev svg")).toBeVisible();
  await expect(made.locator(".tg-ic svg")).toBeVisible();
  await expect(made.getByTestId("term-group-branch")).toHaveText("feature/checkout-flow");
  await expect(made.getByTestId("term-group-toggle")).toHaveAttribute("aria-expanded", "true");
  await expect(made.getByTestId("term-group-empty")).toHaveText("No terminals · right-click to add");
  await expect(made.locator(".ss-row")).toHaveCount(0);
  // the hint is one line and not cut
  const hint = await made.getByTestId("term-group-empty").evaluate((el) => ({ h: el.getBoundingClientRect().height, scroll: el.scrollWidth, client: el.clientWidth }));
  expect(hint.h).toBeLessThanOrEqual(18);
  expect(hint.scroll).toBeLessThanOrEqual(hint.client);
  expect(await starts(page)).toEqual([]);
  expect(await groups(page)).toEqual([NEW]);
  expect(await saved(page)).toMatchObject({ added: [NEW], order: [NEW] });
  await page.mouse.move(700, 500);
  await shot(page, "folder-create-group");

  // 3. still there after a reload (which comes back to the chat: the Code page is a place passed through)
  await page.reload();
  await chatOpen(page);
  await openCode(page);
  await expect(group(page, NEW)).toBeVisible();
  await expect(group(page, NEW).getByTestId("term-group-empty")).toBeVisible();
  expect(await groups(page)).toEqual([NEW]);
  expect(await starts(page)).toEqual([]);

  // 4. picked again: no second group; a collapsed one opens
  await group(page, NEW).getByTestId("term-group-toggle").click();
  await expect(group(page, NEW)).toHaveAttribute("data-collapsed", "true");
  await expect(group(page, NEW).getByTestId("term-group-empty")).toHaveCount(0);
  await background(page);
  await page.getByTestId("sessions-new-folder").click();
  await expect(group(page, NEW)).not.toHaveAttribute("data-collapsed", "true");
  expect(await groups(page)).toEqual([NEW]);
  expect((await saved(page)).added).toEqual([NEW]);

  // 5. the header menu of an added folder: five items, arrow keys and Escape
  const head = group(page, NEW).getByTestId("term-group-head");
  await head.click({ button: "right" });
  const folderMenu = page.getByTestId("term-folder-menu");
  await expect(folderMenu).toBeVisible();
  await expect(folderMenu.getByRole("menuitem")).toHaveText(["New terminal here", "Collapse others", /^Show in /, "New folder…", "Remove from list"]);
  await shot(page, "folder-create-header-menu");
  await expect(page.getByTestId("term-folder-new")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByTestId("term-folder-remove")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByTestId("term-folder-add")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("term-folder-new")).toBeFocused();
  const fbox = (await folderMenu.boundingBox())!;
  expect(fbox.y + fbox.height).toBeLessThanOrEqual(win.height - 6);
  await page.keyboard.press("Escape");
  await expect(folderMenu).toHaveCount(0);
  // the background menu did not open with it (the header owns its right-click, its quiet line included)
  await group(page, NEW).getByTestId("term-group-empty").click({ button: "right" });
  await expect(folderMenu).toBeVisible();
  await expect(page.getByTestId("sessions-context-menu")).toHaveCount(0);
  await page.keyboard.press("Escape");

  // New folder… from a header: the same action; the newest folder lists first
  await pick(page, NOTES);
  await head.click({ button: "right" });
  await page.getByTestId("term-folder-add").click();
  await expect(group(page, NOTES)).toBeVisible();
  expect(await groups(page)).toEqual([NOTES, NEW]);
  expect((await saved(page)).added).toEqual([NOTES, NEW]);

  // Remove from list: the empty folder leaves the list, the other stays. The choices kept for a folder's source control go with it,
  // so whatever is checked out at that path next starts on every project's (99c), but for an own "Automatically pull: off", which
  // a folder that stays on screen must not lose; another folder's stay
  await page.evaluate(([a, b, c]) => localStorage.setItem("manut.source.projects", JSON.stringify({ [a]: { dropCredits: true }, [b]: { mergeMethod: "squash", autoPull: false }, [c]: { autoPull: true } })), [NOTES, NEW, KEPT] as const);
  // and the worktree choices that make the app do more, which go the same way (item 99d): a prefix stays, and so does an own no
  await page.evaluate(([a, b, c]) => localStorage.setItem("manut.worktrees.projects", JSON.stringify({ [a]: { remote: true, cleanMerged: true, prefix: "notes/" }, [b]: { cleanMerged: true, remote: false }, [c]: { cleanMerged: true } })), [NOTES, NEW, KEPT] as const);
  await group(page, NOTES).getByTestId("term-group-head").click({ button: "right" });
  await page.getByTestId("term-folder-remove").click();
  await expect(group(page, NOTES)).toHaveCount(0);
  expect(await groups(page)).toEqual([NEW]);
  expect((await saved(page)).added).toEqual([NEW]);
  expect(await sourceChoices(page)).toEqual({ [NEW]: { mergeMethod: "squash", autoPull: false }, [KEPT]: { autoPull: true } });
  expect(await laneChoices(page)).toEqual({ [NOTES]: { prefix: "notes/" }, [NEW]: { cleanMerged: true, remote: false }, [KEPT]: { cleanMerged: true } });

  // New terminal here: the Shell starts in the added folder and fills the main column; back on the Code page, its
  // row takes the quiet line's place
  await head.click({ button: "right" });
  await page.getByTestId("term-folder-new").click();
  await expect(page.getByTestId("terminal")).toBeVisible();
  await openCode(page);
  await expect(group(page, NEW).locator(".ss-row.tr")).toHaveCount(1);
  await expect(group(page, NEW).getByTestId("term-group-empty")).toHaveCount(0);
  // the row shows before the mock host logs the start (it awaits the shell list first): wait for the log, longer than the
  // default: on a CI shard of four workers the start came after five seconds (26 Nov 2026) and passed on a retry
  await expect.poll(async () => (await starts(page)).length, { timeout: 15_000 }).toBe(1);
  expect(await groups(page)).toEqual([NEW]);

  // removed while its session runs: the list forgets it, the session and its group go on
  await head.click({ button: "right" });
  await page.getByTestId("term-folder-remove").click();
  await expect(group(page, NEW)).toBeVisible();
  await expect(group(page, NEW).locator(".ss-row.tr")).toHaveCount(1);
  // the record is as it was before any folder was added: no `added` field
  expect("added" in (await saved(page))).toBe(false);
  // its choices went with it, though its group stays, but for the off, which keeps its group from pulling; the other folder's stay
  expect(await sourceChoices(page)).toEqual({ [NEW]: { autoPull: false }, [KEPT]: { autoPull: true } });
  // and its merged clean-up, which does more, with them, while its own no stays
  expect(await laneChoices(page)).toEqual({ [NOTES]: { prefix: "notes/" }, [NEW]: { remote: false }, [KEPT]: { cleanMerged: true } });
  // a folder that is listed only by its session offers no Remove
  await head.click({ button: "right" });
  await expect(folderMenu.getByRole("menuitem")).toHaveText(["New terminal here", "Collapse others", /^Show in /, "New folder…"]);
  await expect(page.getByTestId("term-folder-remove")).toHaveCount(0);
  await page.keyboard.press("Escape");
  // picking the folder its session lists adds nothing
  await pick(page, NEW);
  await background(page);
  await page.getByTestId("sessions-new-folder").click();
  expect(await groups(page)).toEqual([NEW]);
  expect("added" in (await saved(page))).toBe(false);
});

test("a folder listed under another spelling of its path is that one group: picking it opens it, never a second", async ({ page }) => {
  const WEB = "/home/you/code/web-app";
  // saved by an earlier build with a trailing separator, collapsed and second in the order
  await open(page, "en", { collapsed: [`${WEB}/`], order: [NOTES, `${WEB}/`], added: [`${WEB}/`, NOTES] });
  expect(await groups(page)).toEqual([NOTES, WEB]);
  await expect(group(page, WEB)).toHaveAttribute("data-collapsed", "true");

  // the dialog answers the plain spelling: the same header opens, in its place
  await pick(page, WEB);
  await background(page);
  await page.getByTestId("sessions-new-folder").click();
  await expect(group(page, WEB)).not.toHaveAttribute("data-collapsed", "true");
  expect(await groups(page)).toEqual([NOTES, WEB]);
  await expect(page.getByTestId("term-group-head")).toHaveCount(2);
  expect(await saved(page)).toEqual({ collapsed: [], order: [NOTES, WEB], added: [WEB, NOTES] });

  // ...and the other way round: listed plainly, picked with separators to spare
  await group(page, WEB).getByTestId("term-group-toggle").click();
  await expect(group(page, WEB)).toHaveAttribute("data-collapsed", "true");
  await pick(page, `${WEB}//`);
  await background(page);
  await page.getByTestId("sessions-new-folder").click();
  await expect(group(page, WEB)).not.toHaveAttribute("data-collapsed", "true");
  expect(await groups(page)).toEqual([NOTES, WEB]);
  expect((await saved(page)).added).toEqual([WEB, NOTES]);

  // a terminal whose own folder is spelled with the separator lists under the same header
  await openCode(page);
  await page.getByTestId("session-new").click();
  await page.getByTestId("session-folder").click();
  await pick(page, `${WEB}/`);
  await page.getByTestId("session-choose").click();
  await page.getByTestId("session-agent-shell").click();
  await expect(page.getByTestId("terminal")).toBeVisible();
  await openCode(page);
  await expect(group(page, WEB).locator(".ss-row.tr")).toHaveCount(1);
  await expect(group(page, WEB).getByTestId("term-group-empty")).toHaveCount(0);
  expect(await groups(page)).toEqual([NOTES, WEB]);
  await expect.poll(async () => (await starts(page)).map((c) => (c as { cwd?: string }).cwd)).toEqual([`${WEB}/`]);

  // the list forgets the added folder; its session keeps the one group, and picking the plain path adds none
  await group(page, WEB).getByTestId("term-group-head").click({ button: "right" });
  await page.getByTestId("term-folder-remove").click();
  expect((await saved(page)).added).toEqual([NOTES]);
  await pick(page, WEB);
  await background(page);
  await page.getByTestId("sessions-new-folder").click();
  expect(await groups(page)).toEqual([NOTES, WEB]);
  expect((await saved(page)).added).toEqual([NOTES]);
  // collapsing it from its header hides the row of the session spelled the other way
  await group(page, WEB).getByTestId("term-group-toggle").click();
  await expect(group(page, WEB)).toHaveAttribute("data-collapsed", "true");
  await expect(group(page, WEB).locator(".ss-row.tr")).toHaveCount(0);
});

const GONE_WORDS: Record<string, { group: string; term: string }> = {
  en: { group: "This folder no longer exists", term: "/home/you/gone no longer exists, opened /home/you instead" },
  ko: { group: "이 폴더가 더 이상 없어요", term: "/home/you/gone 폴더가 더 이상 없어서 /home/you에서 열었어요" },
  ja: { group: "このフォルダはもうありません", term: "/home/you/gone はもうないため、/home/you で開きました" },
  zh: { group: "此文件夹已不存在", term: "/home/you/gone 已不存在，已在 /home/you 中打开" },
};

for (const [lang, words] of Object.entries(GONE_WORDS)) {
  test(`New terminal here on a saved folder that is gone runs in home, lists the row there and says so (${lang})`, async ({ page }) => {
    const HOME = "/home/you";
    const GONE = "/home/you/gone";
    // this computer has home and new-app only: `gone` was deleted after it was added to the list
    await page.addInitScript(([folders]) => ((window as unknown as Record<string, unknown>).__manutShellFolders = folders), [[HOME, NEW]] as const);
    await open(page, lang, { collapsed: [], order: [GONE, NEW], added: [GONE, NEW] });
    expect(await groups(page)).toEqual([GONE, NEW]);
    // nothing is looked up before the person asks: the group is listed as any empty added folder
    await expect(group(page, GONE).getByTestId("term-group-empty")).toBeVisible();
    await expect(page.getByTestId("term-group-gone")).toHaveCount(0);

    await group(page, GONE).getByTestId("term-group-head").click({ button: "right" });
    await page.getByTestId("term-folder-new").click();
    // the shell was asked for the folder and ran in home (the host's own answer)
    await expect
      .poll(() => page.evaluate(() => ((window as unknown as { __manutShellCalls?: { op: string; cwd?: string | null; at?: string }[] }).__manutShellCalls ?? []).filter((c) => c.op === "start").map(({ cwd, at }) => ({ cwd, at }))))
      .toEqual([{ cwd: GONE, at: HOME }]);
    // both places say why: the terminal once (it fills the main column now), the folder's group on the Code page for as
    // long as it is listed
    await expect(page.getByTestId("terminal").locator(".xterm-rows")).toContainText(words.term);
    await openCode(page);
    // the row is listed under the folder it runs in, never under the dead folder's header
    await expect(group(page, HOME).locator(".ss-row.tr")).toHaveCount(1);
    await expect(group(page, GONE).locator(".ss-row.tr")).toHaveCount(0);
    // (home is not in the saved order, so its group follows the two that are)
    expect(await groups(page)).toEqual([GONE, NEW, HOME]);
    const note = group(page, GONE).getByTestId("term-group-gone");
    await expect(note).toHaveText(words.group);
    await expect(group(page, GONE).getByTestId("term-group-empty")).toHaveCount(0);
    const fit = await note.evaluate((el) => ({ h: el.getBoundingClientRect().height, scroll: el.scrollWidth, client: el.clientWidth }));
    expect(fit.h).toBeLessThanOrEqual(18);
    expect(fit.scroll).toBeLessThanOrEqual(fit.client);
    await expect(group(page, HOME).getByTestId("term-group-gone")).toHaveCount(0);
    if (lang === "en") await shot(page, "folder-gone-group");

    if (lang !== "en") return;
    // a folder that is there starts its shell in it, with no notice
    await group(page, NEW).getByTestId("term-group-head").click({ button: "right" });
    await page.getByTestId("term-folder-new").click();
    await expect(page.getByTestId("terminal").locator(".xterm-rows")).toContainText(`login shell in ${NEW}`);
    await expect(page.getByTestId("terminal").locator(".xterm-rows")).not.toContainText("no longer exists");
    await openCode(page);
    await expect(group(page, NEW).locator(".ss-row.tr")).toHaveCount(1);
    await expect(page.getByTestId("term-group-gone")).toHaveCount(1);

    // collapsed, the dead folder opens when it is found gone again, so its notice shows
    await group(page, GONE).getByTestId("term-group-toggle").click();
    await expect(group(page, GONE)).toHaveAttribute("data-collapsed", "true");
    await group(page, GONE).getByTestId("term-group-head").click({ button: "right" });
    await page.getByTestId("term-folder-new").click();
    await expect(page.getByTestId("terminal")).toBeVisible();
    await openCode(page);
    await expect(group(page, HOME).locator(".ss-row.tr")).toHaveCount(2);
    await expect(group(page, GONE)).not.toHaveAttribute("data-collapsed", "true");
    await expect(note).toBeVisible();

    // the folder is made again on disk: the next terminal starts in it and the notice goes
    await page.evaluate((f) => (window as unknown as { __manutShellFolders: string[] }).__manutShellFolders.push(f), GONE);
    await group(page, GONE).getByTestId("term-group-head").click({ button: "right" });
    await page.getByTestId("term-folder-new").click();
    await expect(page.getByTestId("terminal")).toBeVisible();
    await openCode(page);
    await expect(group(page, GONE).locator(".ss-row.tr")).toHaveCount(1);
    await expect(page.getByTestId("term-group-gone")).toHaveCount(0);
    await page.evaluate((f) => {
      const w = window as unknown as { __manutShellFolders: string[] };
      w.__manutShellFolders = w.__manutShellFolders.filter((x) => x !== f);
    }, GONE);
    await group(page, GONE).getByTestId("term-group-head").click({ button: "right" });
    await page.getByTestId("term-folder-new").click();
    await expect(page.getByTestId("terminal")).toBeVisible();
    await openCode(page);
    await expect(group(page, HOME).locator(".ss-row.tr")).toHaveCount(3);
    await expect(note).toBeVisible();

    // Remove from list still forgets the dead folder; the terminals that ran elsewhere go on. Its own earlier
    // session keeps the group (sessions make their own), now without Remove
    await group(page, GONE).getByTestId("term-group-head").click({ button: "right" });
    await expect(page.getByTestId("term-folder-menu").getByRole("menuitem")).toHaveText(["New terminal here", "Collapse others", /^Show in /, "New folder…", "Remove from list"]);
    await page.getByTestId("term-folder-remove").click();
    expect((await saved(page)).added).toEqual([NEW]);
    expect(await groups(page)).toEqual([GONE, NEW, HOME]);
    await expect(group(page, GONE).locator(".ss-row.tr")).toHaveCount(1);
    await expect(page.getByTestId("term-group-gone")).toHaveCount(0);
    await expect(group(page, HOME).locator(".ss-row.tr")).toHaveCount(3);
  });
}

const WORDS: Record<string, { menu: string[]; remove: string; empty: string }> = {
  ko: { menu: ["새 채팅 또는 터미널", "새 폴더…"], remove: "목록에서 빼기", empty: "터미널이 없어요 · 우클릭해서 열어요" },
  ja: { menu: ["新しいチャットかターミナル", "新しいフォルダ…"], remove: "リストから外す", empty: "ターミナルなし · 右クリックで追加" },
  zh: { menu: ["新建聊天或终端", "新建文件夹…"], remove: "从列表中移除", empty: "暂无终端 · 右键新建" },
};

for (const [lang, words] of Object.entries(WORDS)) {
  test(`the menu, the quiet line and Remove from list in ${lang}`, async ({ page }) => {
    await open(page, lang);
    await background(page);
    const menu = page.getByTestId("sessions-context-menu");
    await expect(menu.getByRole("menuitem")).toHaveText(words.menu);
    // neither label is cut in the 168px menu
    const cut = await menu.getByRole("menuitem").evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent));
    expect(cut).toEqual([]);
    if (lang === "ko") await shot(page, "folder-create-menu-ko");
    await page.getByTestId("sessions-new-folder").click();
    const made = group(page, NEW);
    await expect(made.getByTestId("term-group-empty")).toHaveText(words.empty);
    const hint = await made.getByTestId("term-group-empty").evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(hint.scroll).toBeLessThanOrEqual(hint.client);
    await made.getByTestId("term-group-head").click({ button: "right" });
    await expect(page.getByTestId("term-folder-add")).toHaveText(words.menu[1]);
    await expect(page.getByTestId("term-folder-remove")).toHaveText(words.remove);
    const cut2 = await page.getByTestId("term-folder-menu").getByRole("menuitem").evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent));
    expect(cut2).toEqual([]);
    await page.getByTestId("term-folder-remove").click();
    await expect(made).toHaveCount(0);
    await expect(page.getByTestId("session-none")).toBeVisible();
  });
}

/** What the folder's header says when its removal could not be put right, in each language (src/i18n/<lang>/term.ts). */
const STUCK: Record<string, string> = {
  en: "Could not remove this folder, and its own settings were reset. Right-click it and choose Remove from list to try again.",
  ko: "이 폴더를 목록에서 빼지 못했고, 프로젝트별 설정도 처음 상태로 돌아갔어요. 우클릭해서 '목록에서 빼기'를 눌러 다시 해 보세요.",
  ja: "このフォルダを外せず、プロジェクトごとの設定も初期状態に戻りました。右クリックして「リストから外す」でもう一度お試しください。",
  zh: "未能移除此文件夹，它自己的设置也已恢复为默认值。请右键点击它并选择“从列表中移除”重试。",
};

for (const [lang, words] of Object.entries(STUCK)) {
  test(`a removal whose choices could not be put back says so in the folder's header, and removing again finishes it (${lang}, item 99d)`, async ({ page }) => {
    await refusingStorage(page);
    await open(page, lang);
    await background(page);
    await page.getByTestId("sessions-new-folder").click();
    const made = group(page, NEW);
    await expect(made).toBeVisible();
    await page.evaluate(
      ([f]) => {
        localStorage.setItem("manut.source.projects", JSON.stringify({ [f]: { dropCredits: true } }));
        localStorage.setItem("manut.worktrees.projects", JSON.stringify({ [f]: { remote: true, prefix: "n/" } }));
      },
      [NEW] as const,
    );
    // storage takes the two writes that forget the choices and then no more: the list is refused, and so is the putting back
    await setTakes(page, { "manut.term.folders": 0, "manut.source.projects": 1, "manut.worktrees.projects": 1 });
    await made.getByTestId("term-group-head").click({ button: "right" });
    await page.getByTestId("term-folder-remove").click();
    // the folder stays, and its header says why, in place of the line that says it has no terminals
    await expect(made).toBeVisible();
    const line = made.getByTestId("term-group-stuck");
    await expect(line).toHaveText(words);
    await expect(made.getByTestId("term-group-empty")).toHaveCount(0);
    const fit = await line.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(fit.scroll).toBeLessThanOrEqual(fit.client);
    // nothing is hidden: the choices read as forgotten, which is what the line says
    expect(await sourceChoices(page)).toEqual({});
    expect(await laneChoices(page)).toEqual({ [NEW]: { prefix: "n/" } });
    if (lang === "en") await shot(page, "folder-removal-stuck");
    // storage keeps what it is given again: removing it again puts them back, then removes the folder as asked
    await setTakes(page, {});
    await made.getByTestId("term-group-head").click({ button: "right" });
    await page.getByTestId("term-folder-remove").click();
    await expect(made).toHaveCount(0);
    expect((await saved(page)).added ?? []).toEqual([]);
    expect(await sourceChoices(page)).toEqual({});
    expect(await laneChoices(page)).toEqual({ [NEW]: { prefix: "n/" } });
  });
}

// Item 258: a scratch folder (a chat with no project) is named by when it was made, so the person can find it, and is offered as a
// project to keep; its row menu removes it from the list as any project's does, which leaves the files where they are.
const SCRATCH = "/home/you/manut-scratch/chat-2026-12-05-0930";

test("a scratch folder's header says when it was made, and a kept one is listed as a project that Remove from list takes off again", async ({ page }) => {
  await open(page, "en", { collapsed: [], order: [SCRATCH], added: [SCRATCH] });
  const head = group(page, SCRATCH).getByTestId("term-group-head");
  await expect(head.locator(".tg-n")).toHaveText("No project, 2026-12-05 09:30");
  // a folder already listed as a project has nothing left to keep, and can be removed from the list
  await head.click({ button: "right" });
  await expect(page.getByTestId("term-folder-keep")).toHaveCount(0);
  await page.getByTestId("term-folder-remove").click();
  await expect(group(page, SCRATCH)).toHaveCount(0);
  expect((await saved(page)).added ?? []).not.toContain(SCRATCH);
  await shot(page, "scratch-header");
});
