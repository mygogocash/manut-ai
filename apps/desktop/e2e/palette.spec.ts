// The command palette (item 77a): ⌘K and the menu's Search open one box that lists where to go, what to do and the chats
// History finds, against the mock bridge. It adds no power of its own: it goes somewhere or presses what a button presses.
import { expect, test, type Page } from "@playwright/test";
import { usePlatform } from "./term-find-helpers";
import { chatOpen, shortcutsPage } from "./start";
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
      if (msg.id === "p1") res(msg);
    };
    ws.send(JSON.stringify({ id: "p1", op, ...params }));
  });
  ws.close();
  return reply.result;
}
const calls = async (op: string) => ((await mock("mock.calls")).calls as { op: string }[]).filter((c) => c.op === op);

async function open(page: Page) {
  await usePlatform(page);
  await page.goto("/");
  await chatOpen(page);
}
const mod = (page: Page) => page.evaluate(() => (/Mac/.test(navigator.platform) ? "Meta" : "Control"));
/** The caps a key is drawn with in a row or in the foot, one text for each cap: ⌘ and N, or Ctrl and N. */
const capsOf = (where: ReturnType<Page["getByTestId"]>) => where.getByTestId("keycaps").first().locator("kbd").allTextContents();
const caps = (page: Page, ...k: string[]) => page.evaluate((keys) => (/Mac/.test(navigator.platform) ? ["⌘", ...keys] : ["Ctrl", ...keys]), k);
/** The same with Shift held, as keys.ts draws a chord: ⇧ ⌘ N on a Mac, Ctrl Shift N elsewhere (New session's, since item 301). */
const capsShift = (page: Page, ...k: string[]) => page.evaluate((keys) => (/Mac/.test(navigator.platform) ? ["⇧", "⌘", ...keys] : ["Ctrl", "Shift", ...keys]), k);

test.beforeEach(async () => {
  await mock("mock.reset");
});

test("⌘K opens the palette over the page, Esc closes it and the focus goes back to the chat box", async ({ page }) => {
  await open(page);
  const key = await mod(page);
  await page.getByTestId("composer").focus();
  await page.keyboard.press(`${key}+k`);
  await expect(page.getByTestId("palette")).toBeVisible();
  await expect(page.getByTestId("palette-input")).toBeFocused();
  // the page behind did not move: the chat is still the view
  await expect(page.getByTestId("who").locator(".head-title")).toHaveText("Kami");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("palette")).toHaveCount(0);
  await expect(page.getByTestId("composer")).toBeFocused();
  // the same key closes it too
  await page.keyboard.press(`${key}+k`);
  await expect(page.getByTestId("palette")).toBeVisible();
  await page.keyboard.press(`${key}+k`);
  await expect(page.getByTestId("palette")).toHaveCount(0);
});

test("the menu's Search opens the palette; Go to lists the pages and the arrows and Enter pick", async ({ page }) => {
  await open(page);
  await page.getByTestId("menu-search").click();
  await expect(page.getByTestId("palette")).toBeVisible();
  await expect(page.getByTestId("palette-group-go")).toBeVisible();
  await page.getByTestId("palette-input").fill("team");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("palette")).toHaveCount(0);
  await expect(page.getByTestId("menu-team")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("page-team")).toBeVisible();
});

test("typing goes to a Settings page and starts a new chat, and an ask is never settled from it", async ({ page }) => {
  await open(page);
  const key = await mod(page);
  await page.keyboard.press(`${key}+k`);
  await page.getByTestId("palette-input").fill("settings voice");
  await expect(page.getByTestId("palette-row")).toHaveCount(2); // the Voice page and the History row
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("settings-page-voice")).toBeVisible();

  await page.keyboard.press(`${key}+k`);
  await page.getByTestId("palette-input").fill("new chat with");
  await page.getByTestId("palette-row").first().click();
  await expect.poll(async () => (await calls("thread.create")).length).toBe(1);
  await expect(page.getByTestId("thread-chat")).toBeVisible();
  // nothing was approved, sent or removed on the way
  expect((await calls("chat.send")).length).toBe(0);
  expect((await calls("approval.respond")).length).toBe(0);
});

test("Search History for ... opens History with the words in its box", async ({ page }) => {
  await open(page);
  const key = await mod(page);
  await page.keyboard.press(`${key}+k`);
  await page.getByTestId("palette-input").fill("502");
  await page.getByTestId("palette-row").last().click();
  await expect(page.getByTestId("palette")).toHaveCount(0);
  const box = page.getByRole("searchbox", { name: "Search history" });
  await expect(box).toBeFocused();
  await expect(box).toHaveValue("502");
});

test("an action whose place is not open is not listed: the microphone only with a chat box, Pause everyone only on Team", async ({ page }) => {
  await open(page);
  const key = await mod(page);
  await page.getByTestId("menu-code").click();
  await page.keyboard.press(`${key}+k`);
  await page.getByTestId("palette-input").fill("pause");
  // nothing matches, so only the ways forward: Ask Manut instead (item 323), then the History row
  await expect(page.getByTestId("palette-row")).toHaveCount(2);
  await expect(page.locator('[data-testid="palette-row"][data-row="ask:manut"]')).toBeVisible();
  await expect(page.locator('[data-testid="palette-row"][data-row="history:search"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTestId("menu-team").click();
  await page.keyboard.press(`${key}+k`);
  await page.getByTestId("palette-input").fill("pause everyone");
  await expect(page.getByTestId("palette-row").first()).toContainText("Pause everyone");
  await page.keyboard.press("Enter");
  // only the page's own question opened (or, on a bridge that cannot pause, its own "not yet"); nothing was paused
  await expect(page.getByTestId("pause-dialog").or(page.getByTestId("pause-error"))).toBeVisible();
  expect((await calls("team.pause")).length).toBe(0);
});

test("a row shows the key of its action as the person set it, and the foot says what Return and Esc do and which key opens the palette (item 167d)", async ({ page }) => {
  await open(page);
  const key = await mod(page);
  await page.keyboard.press(`${key}+k`);
  const foot = page.getByTestId("palette-foot");
  await expect(foot).toBeVisible();
  await expect(foot).toContainText("opens the marked row");
  await expect(foot).toContainText("closes");
  await expect(foot.getByTestId("palette-foot-key")).toContainText("opens this menu from any screen");
  expect(await capsOf(page.getByTestId("palette-foot-key"))).toEqual(await caps(page, "K"));
  await expect(foot.locator("kbd").first()).toHaveText(await page.evaluate(() => (/Mac/.test(navigator.platform) ? "Return" : "Enter")));
  const row = (id: string) => page.locator(`[data-testid=palette-row][data-row="${id}"]`);
  // New chat or terminal: its key opens the same + menu; the side menu's and the key sheet's own rows carry theirs
  expect(await capsOf(row("do:new-session"))).toEqual(await capsShift(page, "N"));
  await expect(row("do:new-session")).toHaveAttribute("aria-keyshortcuts", /^(Shift\+Meta|Control\+Shift)\+N$/);
  expect(await capsOf(row("do:key-sheet"))).toEqual(await caps(page, "/"));
  await expect(row("do:key-sheet")).toContainText("Show every shortcut");
  await expect(row("do:side-menu")).toContainText("Show or hide the side menu");
  // Settings › General is found by typing, and ⌘, opens Settings
  await page.getByTestId("palette-input").fill("settings general");
  expect(await capsOf(row("go:settings:general"))).toEqual(await caps(page, ","));
  // a row whose action has no key shows none
  await page.getByTestId("palette-input").fill("report");
  await expect(row("do:report-problem")).toBeVisible();
  await expect(row("do:report-problem").getByTestId("keycaps")).toHaveCount(0);
  // picking the key sheet's row opens it, with the palette gone and nothing else changed
  await page.getByTestId("palette-input").fill("every shortcut");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("palette")).toHaveCount(0);
  await expect(page.getByTestId("keysheet")).toBeVisible();
  await expect(page.getByTestId("who").locator(".head-title")).toHaveText("Kami");
});

test("the palette follows the key set on the key page: its foot and its rows name the new key, and a key the person gave none is not shown", async ({ page }) => {
  await open(page);
  const key = await mod(page);
  await page.keyboard.press(`${key}+,`);
  await shortcutsPage(page);
  await page.getByTestId("keys-new-session").getByTestId("keys-change").click();
  await page.keyboard.press(`${key}+u`);
  await page.getByTestId("keys-search").getByTestId("keys-change").click();
  await page.keyboard.press(`${key}+b`);
  await page.keyboard.press(`${key}+,`);
  await expect(page.getByTestId("settings-view")).toHaveCount(0);
  await page.keyboard.press(`${key}+b`);
  await expect(page.getByTestId("palette")).toBeVisible();
  expect(await capsOf(page.getByTestId("palette-foot-key"))).toEqual(await caps(page, "B"));
  expect(await capsOf(page.locator('[data-testid=palette-row][data-row="do:new-session"]'))).toEqual(await caps(page, "U"));
  // the old key opens nothing now
  await page.keyboard.press("Escape");
  await page.keyboard.press(`${key}+k`);
  await expect(page.getByTestId("palette")).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`UX U02 (${theme}): groups typed results with workspace indicator and restores focus on backdrop dismissal`, async ({ page }) => {
    await mock("mock.shops", {
      shops: [{ id: "shop-a", name: "Northlight Studio", role: "owner", owner: "Fon" }],
      current: "shop-a",
    });
    await page.addInitScript((mode) => {
      localStorage.setItem("manut.theme", mode);
    }, theme);
    await page.emulateMedia({ colorScheme: theme });
    await open(page);
    const key = await mod(page);

    // Put a local draft in Kami's composer so Files and drafts has a real workspace-scoped entry.
    const composer = page.getByTestId("composer");
    await composer.fill("Kami draft note");
    await composer.focus();

    await page.keyboard.press(`${key}+k`);
    await expect(page.getByTestId("palette")).toBeVisible();
    await expect(page.getByTestId("palette-workspace")).toContainText("Workspace: Northlight Studio");

    // Typing "kami" produces visible grouped results (Files and drafts, Members, Settings) in spec order.
    await page.getByTestId("palette-input").fill("kami");
    await expect(page.getByTestId("palette-group-files-drafts")).toBeVisible();
    await expect(page.getByTestId("palette-group-files-drafts").locator(".pal-h-label")).toHaveText("Files and drafts");
    await expect(page.getByTestId("palette-group-members")).toBeVisible();
    await expect(page.getByTestId("palette-group-members").locator(".pal-h-label")).toHaveText("Members");
    await expect(page.getByTestId("palette-group-settings")).toBeVisible();
    await expect(page.getByTestId("palette-group-settings").locator(".pal-h-label")).toHaveText("Settings");

    // Keyboard navigation steps across groups without leaving the input.
    const firstActive = await page.getByTestId("palette-input").getAttribute("aria-activedescendant");
    await page.keyboard.press("ArrowDown");
    const secondActive = await page.getByTestId("palette-input").getAttribute("aria-activedescendant");
    expect(secondActive).not.toBe(firstActive);

    // Clicking the backdrop closes the palette and restores focus to the composer instead of dropping to body.
    await page.getByTestId("palette-backdrop").click({ position: { x: 8, y: 8 } });
    await expect(page.getByTestId("palette")).toHaveCount(0);
    await expect(composer).toBeFocused();
  });
}

test("UX U02: shows loading, failed with scoped Try again recovery, and offline states while keeping other groups navigable", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    localStorage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: "https://dev.manut.xyz" }));
    localStorage.setItem("manut.onboarded", "1");
    localStorage.setItem("manut.lang", "en");
    const w = window as unknown as { __madeMode: "hang" | "fail" | "offline" | "ok"; __releaseMade?: () => void };
    w.__madeMode = "hang";
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    const reply = (status: number, json: unknown) => ({ status, body: JSON.stringify(json) });
    const studio = { id: "pilot:shop-a", name: "Northlight Studio", ownerName: "Fon", role: "owner" };
    let n = 0;
    (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
      transformCallback: () => ++n,
      invoke: async (cmd: string, args: { url?: string; method?: string }) => {
        if (cmd === "windows_bootstrap") return { label: "main", role: "main", target: null, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 };
        if (cmd === "api_session_read") {
          return JSON.stringify({ v: 1, origin: "https://dev.manut.xyz", tenant: "apple:owner-1", deviceId: "device-1", accessToken: "access-1", refreshToken: "refresh-1", accessExpiresAt: now + 3_600_000, signedInAt: now });
        }
        if (cmd === "shop_cache_write" || cmd === "shop_cache_read" || cmd === "shop_cache_clear") return null;
        if (cmd !== "api_request") return null;
        const url = new URL(String(args.url));
        const key = `${args.method} ${url.pathname}`;
        if (key === "GET /v1/shops") return reply(200, { shops: [studio] });
        if (key === "POST /v1/shops/session") {
          return reply(200, {
            shop: { id: studio.id, name: studio.name, ownerName: studio.ownerName },
            role: "owner",
            session: { accessToken: "mos1.shop-a", expiresAt: iso(now + 30 * 86_400_000) },
            account: { id: "owner-account-1" },
          });
        }
        if (key === "POST /v1/feed/ticket") return reply(404, { error: "not_found" });
        if (key === "GET /v1/approvals") return reply(200, { state: url.searchParams.get("state") ?? "open", approvals: [] });
        if (key === "GET /v1/tasks") return reply(200, { tasks: [] });
        if (key === "GET /v1/schedules") return reply(200, { schedules: [] });
        if (key === "GET /v1/inbound/attention") return reply(200, { items: [] });
        if (key === "GET /v1/routines") return reply(200, { tenant: studio.id, team: { paused: false, since: null, members: ["nam"] }, routines: [] });
        if (key === "GET /v1/made") {
          if (w.__madeMode === "hang") {
            await new Promise<void>((res) => {
              w.__releaseMade = res;
            });
            return reply(503, { error: "unavailable" });
          }
          if (w.__madeMode === "fail") return reply(503, { error: "unavailable" });
          if (w.__madeMode === "offline") return Promise.reject("offline");
          return reply(200, {
            items: [
              {
                id: "made-winter",
                kind: "page",
                name: "Winter voice menu",
                member: "nam",
                taskId: "task-winter",
                createdAt: now,
                body: { format: "markdown", text: "# Winter voice menu" },
              },
            ],
            next: null,
          });
        }
        return reply(404, { error: "not_found" });
      },
    };
  });

  await page.goto("/");
  await expect(page.getByTestId("shop-switch")).toContainText("Northlight Studio");
  const key = await mod(page);

  // 1. Loading state: Files and drafts shows skeleton/loading while Settings stays navigable.
  await page.keyboard.press(`${key}+k`);
  await expect(page.getByTestId("palette")).toBeVisible();
  await expect(page.getByTestId("palette-workspace")).toContainText("Workspace: Northlight Studio");
  await page.getByTestId("palette-input").fill("voice");
  await expect(page.getByTestId("palette-source-loading-files-drafts")).toBeVisible();
  await expect(page.locator('[data-testid="palette-row"][data-row="go:settings:voice"]')).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean((window as unknown as { __releaseMade?: () => void }).__releaseMade))).toBe(true);

  // 2. Failed state: releasing the hung request with 503 renders recovery outside role="listbox" with scoped Try again.
  await page.evaluate(() => {
    (window as unknown as { __madeMode: string }).__madeMode = "fail";
    (window as unknown as { __releaseMade?: () => void }).__releaseMade?.();
  });
  const recovery = page.getByTestId("palette-recovery");
  await expect(recovery.getByTestId("palette-source-failed-files-drafts")).toBeVisible();
  await expect(page.locator('[role="listbox"] button')).toHaveCount(0);
  await expect(page.locator('[data-testid="palette-row"][data-row="go:settings:voice"]')).toBeVisible();

  // 3. Offline state: retrying while offline renders the offline notice with scoped Try again while Settings stays navigable.
  await page.evaluate(() => {
    (window as unknown as { __madeMode: string }).__madeMode = "offline";
  });
  await recovery.getByTestId("palette-retry-files-drafts").click();
  await expect(recovery.getByTestId("palette-source-offline-files-drafts")).toBeVisible();
  await expect(page.locator('[data-testid="palette-row"][data-row="go:settings:voice"]')).toBeVisible();

  // 4. Scoped recovery: retrying once online populates Files and drafts and clears the failure banner.
  await page.evaluate(() => {
    (window as unknown as { __madeMode: string }).__madeMode = "ok";
  });
  await recovery.getByTestId("palette-retry-files-drafts").click();
  await expect(page.getByTestId("palette-group-files-drafts")).toContainText("Winter voice menu");
  await expect(page.getByTestId("palette-recovery")).toHaveCount(0);
});
