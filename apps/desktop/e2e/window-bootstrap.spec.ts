// How the page starts in a desktop window (item 163d, src/windows/bootstrap.ts), with the real module graph over a stood-in shell:
// the shell names the window, and only a window named main runs the start-up, whose first act is to stop everything an earlier
// load of the page left running. A shell that fails, or names a role the page does not know, gets no start-up at all, and a page
// with no shell is the ordinary single window whatever its address says.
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

/** The desktop shell stood in the page. `windows_bootstrap` answers as `answer` says, every other command answers null, and each
 *  command is kept, in order, on `window.__commands`. */
async function shell(page: Page, answer: Answer) {
  await page.addInitScript((how) => {
    const w = window as unknown as { __MANUT_IN_PROCESS__: boolean; __commands: string[]; __TAURI_INTERNALS__: unknown };
    w.__MANUT_IN_PROCESS__ = true;
    w.__commands = [];
    let n = 0;
    const main = { label: "main", role: "main", target: null, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 };
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
      transformCallback: () => ++n,
      invoke: async (cmd: string) => {
        w.__commands.push(cmd);
        if (cmd !== "windows_bootstrap") return null;
        if (how === "refused") throw "not_available";
        if (how === "nothing") return null;
        if (how === "owner") return { ...main, label: "owner", role: "owner" };
        if (how === "secondary") return { label: "secondary", role: "secondary", target: { kind: "lane", laneId: "lane-1" }, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2 };
        return main;
      },
    };
  }, answer);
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

test("a window the shell names secondary runs no start-up: no reset, no store, only the commands that read its own view", async ({ page }) => {
  await shell(page, "secondary");
  await page.goto("/");
  await expect.poll(() => commands(page).then((c) => c.includes("windows_snapshot"))).toBe(true);
  await settled(page);
  const seen = await commands(page);
  expect(seen[0]).toBe("windows_bootstrap");
  // the event module's own listener registration is the only other call, and it is the shell's, not the app's
  expect(new Set(seen)).toEqual(new Set(["windows_bootstrap", "windows_snapshot", "plugin:event|listen"]));
  await expect(page.locator("#root")).toBeEmpty();
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBeUndefined();
});

test("a page with no shell is the one window whatever its address says", async ({ page }) => {
  await page.goto("/?role=secondary&window=secondary#secondary");
  await expect(page.getByTestId("page-home")).toBeVisible();
});
