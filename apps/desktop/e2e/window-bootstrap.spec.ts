// How the page starts in a desktop window (item 163d, src/windows/bootstrap.ts), with the real module graph over a stood-in shell:
// the shell names the window, and only a window named main runs the start-up, whose first act is to stop everything an earlier
// load of the page left running. A shell that fails, or names a role the page does not know, gets no start-up at all, and a page
// with no shell is the ordinary single window whatever its address says. A window named secondary draws the minimal screens of
// item 163f (loading, disconnected, failed) and, once main has answered, the lane view of item 163g (e2e/lane-view.spec.ts); it calls nothing but the window commands.
import { expect, test, type Page } from "@playwright/test";

const PORT = Number(process.env.MANUT_PORT || 5307);

test.use({
  storageState: {
    cookies: [],
    origins: [
      {
        origin: `http://127.0.0.1:${PORT}`,
        localStorage: [
          { name: "manut.onboarded", value: "1" },
          { name: "manut.lang", value: "en" },
          { name: "manut.notify.quiet", value: "00:00-00:00" },
        ],
      },
    ],
  },
});

type Answer = "main" | "secondary" | "refused" | "nothing" | "owner";
/** What a secondary's read of its view is answered with: the words the shell uses (`snapshot_required` until main has published,
 *  `not_available` when it cannot answer, `stale_display` when the window's assignment is no longer the current one), or a snapshot. */
type Reading = "required" | "unavailable" | "stale" | "ready";

/** The desktop shell stood in the page. `windows_bootstrap` answers as `answer` says, `windows_snapshot` as `reading` says, every
 *  other command answers null, and each command is kept, in order, on `window.__commands`. */
async function shell(page: Page, answer: Answer, reading: Reading = "required") {
  await page.addInitScript(([how, read]) => {
    const w = window as unknown as { __MANUT_IN_PROCESS__: boolean; __commands: string[]; __TAURI_INTERNALS__: unknown };
    w.__MANUT_IN_PROCESS__ = true;
    w.__commands = [];
    let n = 0;
    const main = { label: "main", role: "main", target: null, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 };
    const secondary = { label: "secondary", role: "secondary", target: { kind: "lane", laneId: "lane-1" }, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2 };
    const snapshot = {
      kind: "snapshot",
      identity: { version: 1, ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2, target: secondary.target, sequence: 1 },
      view: { kind: "lane", title: "Fix the cart", draft: "", offset: 0, hasMore: false, items: [] },
    };
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
      transformCallback: () => ++n,
      invoke: async (cmd: string) => {
        w.__commands.push(cmd);
        if (cmd === "windows_snapshot") {
          if (read === "ready") return snapshot;
          throw read === "unavailable" ? "not_available" : read === "stale" ? "stale_display" : "snapshot_required";
        }
        if (cmd !== "windows_bootstrap") return null;
        if (how === "refused") throw "not_available";
        if (how === "nothing") return null;
        if (how === "owner") return { ...main, label: "owner", role: "owner" };
        if (how === "secondary") return secondary;
        return main;
      },
    };
  }, [answer, reading] as const);
}
/** The page has loaded everything it is going to and a moment has passed since. */
async function settled(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1200);
}
const commands = (page: Page) => page.evaluate(() => (window as unknown as { __commands: string[] }).__commands);

test("a window the shell names main starts the app, and resets what an earlier load left running", async ({ page }) => {
  await shell(page, "main");
  await page.goto("/");
  await expect(page.getByTestId("page-home")).toBeVisible();
  const seen = await commands(page);
  // the shell was asked first, and the reset that main alone runs followed it
  expect(seen[0]).toBe("windows_bootstrap");
  expect(seen.filter((c) => c === "windows_bootstrap")).toHaveLength(1);
  expect(seen.filter((c) => c === "session_close_all")).toHaveLength(1);
  expect(seen.filter((c) => c === "chat_close_all")).toHaveLength(1);
  expect(seen.indexOf("session_close_all")).toBeGreaterThan(0);
});

for (const answer of ["refused", "nothing", "owner"] as const) {
  test(`a shell that answers ${answer} gets no start-up: no reset, no interface, one console line`, async ({ page }) => {
    const said: string[] = [];
    page.on("console", (m) => m.type() === "error" && said.push(m.text()));
    await shell(page, answer);
    await page.goto("/");
    await expect.poll(() => said).toContain("Window bootstrap failed");
    // A start-up that wrongly began would be fetching the app's modules by now: wait until the page has gone quiet, so that what is
    // asserted below is what a finished page holds and not the moment before one started.
    await settled(page);
    // nothing but the question was asked, so nothing was stopped and nothing was started
    expect(await commands(page)).toEqual(["windows_bootstrap"]);
    await expect(page.locator("#root")).toBeEmpty();
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBeUndefined();
    expect(said.filter((s) => s.includes("Window bootstrap failed"))).toHaveLength(1);
  });
}

const screen = (page: Page) => page.getByTestId("second-window");

test("a window the shell names secondary runs no start-up: no reset, no store, only the commands that read its own view", async ({ page }) => {
  await shell(page, "secondary");
  await page.goto("/");
  await expect.poll(() => commands(page).then((c) => c.includes("windows_snapshot"))).toBe(true);
  await settled(page);
  const seen = await commands(page);
  expect(seen[0]).toBe("windows_bootstrap");
  // the event module's own listener registration is the only other call, and it is the shell's, not the app's
  expect(new Set(seen)).toEqual(new Set(["windows_bootstrap", "windows_snapshot", "plugin:event|listen"]));
  // it drew its own screen and not the app: no page, no theme palette from the owner's start-up (the theme attribute is its own)
  await expect(page.getByTestId("page-home")).toHaveCount(0);
  await expect(page.locator("#root > *")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.dataset.palette)).toBeUndefined();
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toMatch(/^(dark|light)$/);
});

test("a secondary says it is loading while main has published nothing, then that main is not answering once ten seconds have passed", async ({ page }) => {
  // The page's clock is held from the start, so only what the test runs for passes: the ten seconds are `runFor`'s, not the time the
  // browser took to draw.
  await page.clock.install({ time: new Date("2026-11-30T09:00:00Z") });
  await page.clock.pauseAt(new Date("2026-11-30T09:00:01Z"));
  await shell(page, "secondary", "required");
  await page.goto("/");
  await expect(screen(page)).toHaveAttribute("data-screen", "loading");
  await expect(screen(page)).toContainText("Getting this view ready");
  await expect(screen(page).getByRole("status")).toContainText("The main window is sending it");
  await page.clock.runFor(9_000);
  await expect(screen(page)).toHaveAttribute("data-screen", "loading");
  await page.clock.runFor(2_000);
  await expect(screen(page)).toHaveAttribute("data-screen", "disconnected");
  await expect(screen(page)).toContainText("Waiting for the main window");
  // it kept reading the whole time, and it called nothing else
  const seen = await commands(page);
  expect(seen.filter((c) => c === "windows_snapshot").length).toBeGreaterThan(5);
  expect(new Set(seen)).toEqual(new Set(["windows_bootstrap", "windows_snapshot", "plugin:event|listen"]));
});

test("a secondary says at once that it cannot reach main when the shell cannot answer", async ({ page }) => {
  await shell(page, "secondary", "unavailable");
  await page.goto("/");
  await expect(screen(page)).toHaveAttribute("data-screen", "disconnected");
  await expect(screen(page).getByRole("status")).toContainText("cannot reach the main window right now");
});

test("a secondary says its view cannot be shown when the shell says its assignment is no longer the current one", async ({ page }) => {
  await shell(page, "secondary", "stale");
  await page.goto("/");
  await expect(screen(page)).toHaveAttribute("data-screen", "failed");
  await expect(screen(page).getByRole("alert")).toContainText("Close this window and try again from the main window.");
  // nothing to press: the window's own close button is the way out
  await expect(page.locator("button, a, input")).toHaveCount(0);
});

test("a secondary shows the lane once main has answered: its title as text, and the lane view's own controls and no link", async ({ page }) => {
  await shell(page, "secondary", "ready");
  await page.goto("/");
  await expect(screen(page)).toHaveAttribute("data-screen", "ready");
  await expect(screen(page).getByRole("heading", { level: 1 })).toHaveText("Fix the cart");
  // item 163g: Return, Stop and Send are the lane view's, drawn from the view and nothing else; there is no link and nothing that leaves the page
  await expect(page.locator("button")).toHaveText(["Return to the main window", "Stop", "Send"]);
  await expect(page.locator("a, iframe, img")).toHaveCount(0);
  // it asked the shell for nothing by being shown
  expect(new Set(await commands(page))).toEqual(new Set(["windows_bootstrap", "windows_snapshot", "plugin:event|listen"]));
});

test("a secondary speaks the language the person chose in the main window", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("manut.lang", "ja"));
  await shell(page, "secondary", "required");
  await page.goto("/");
  await expect(screen(page)).toContainText("表示を準備しています");
  expect(await page.evaluate(() => document.documentElement.lang)).toBe("ja");
});

test("a page with no shell is the one window whatever its address says", async ({ page }) => {
  await page.goto("/?role=secondary&window=secondary#secondary");
  await expect(page.getByTestId("page-home")).toBeVisible();
});
