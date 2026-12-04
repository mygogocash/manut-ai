// What opens the second window for a person (item 163n, src/windows/openInWindow.ts): Open in its own window in a lane's header and More
// menu, the palette's row, a terminal's own menu and a key the person sets. All of it waits on one switch, Settings › Under the hood ›
// Developer › Lanes and terminals in their own window (src/windows/secondWindowSetting.ts), which is off by default:
//   1. with the switch off, as every computer has it, none of them is there: no header button, no palette row, no terminal menu item and no
//      Keyboard row, and the Developer page shows the switch, off;
//   2. turned on there, the lane's header button and the palette's row open the lane in its own window, through the shell (stood in the page,
//      as e2e/lane-display.spec.ts stands it in) and the display that has carried a lane there since item 163g;
//   3. turned on, a terminal's menu offers it too, and a terminal the page cannot put in a window stays where it was, running, with the
//      reason said in the main window.
// Chromium (Playwright's headless shell); nothing here ran in a Tauri window, and no real window was opened.
import { expect, test, type Page } from "@playwright/test";
import { feed, mock, newTerminal, openApp, pointAt } from "./term-find-helpers";

const ROOT = "/home/you/code/northlight-portal";

/** The shell and its bridge, stood in the page before it loads: a window is "made" for any target, its page is "given" the first view main
 *  publishes a moment later, and every request is answered as having nothing to do. What main asked to open is kept on `__standIn.opened`. */
async function standIn(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, any>;
    const state = { opened: [] as any[], closed: 0, target: null as any, view: "unviewed" as string, listeners: new Set<() => void>() };
    w.__standIn = state;
    w.__MANUT_DISPLAY_STAND_IN__ = {
      shell: {
        open: async (target: any) => {
          state.opened.push(target);
          state.target = target;
          state.view = "unviewed";
          return { label: "secondary", role: "secondary", target, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2 };
        },
        close: async () => {
          state.closed += 1;
          state.view = "revoked";
        },
        read: async () => ({ target: state.target, lifecycle: state.view === "revoked" ? "revoked" : "ready", displayGeneration: 2, viewed: state.view === "viewed", focused: false }),
        focus: async () => true,
        focusMain: async () => {},
      },
      bridge: {
        bootstrap: async () => {
          throw new Error("not main's");
        },
        snapshot: async () => ({ ok: false, reason: "not_available" }),
        enqueue: async () => ({ ok: false, reason: "not_available" }),
        receipt: async () => ({ ok: false, reason: "not_available" }),
        publish: async () => {
          if (state.view === "unviewed") setTimeout(() => (state.view === "unviewed" ? (state.view = "viewed") : 0), 60);
          return { ok: true, value: undefined };
        },
        drain: async () => ({ ok: true, value: null }),
        complete: async (input: any) => ({ ok: true, value: input }),
        forget: async () => ({ ok: true, value: undefined }),
        listen: async (wake: () => void) => {
          state.listeners.add(wake);
          return () => void state.listeners.delete(wake);
        },
        hint: async () => {},
      },
    };
  });
}
const opened = (page: Page) => page.evaluate(() => (window as any).__standIn.opened as unknown[]);

async function startLane(page: Page): Promise<string> {
  return page.evaluate(async (root) => {
    const s = (window as any).__manutSessions;
    await s.loadAgents();
    const id = s.draft("claude");
    s.setDraft(id, { cwd: root });
    await s.start(id, "Add a PromptPay QR to the checkout.");
    return id as string;
  }, ROOT);
}
const store = (page: Page, call: string, ...args: unknown[]) =>
  page.evaluate(
    async ([name, rest]) => {
      const m = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: Record<string, (...a: unknown[]) => void> } };
      m.getStore().actions[name as string](...(rest as unknown[]));
    },
    [call, args] as const,
  );
const palette = async (page: Page, query: string) => {
  await page.evaluate(async () => {
    const m = (await import(/* @vite-ignore */ "/src/palette/state.ts" as string)) as { openPalette(): void };
    m.openPalette();
  });
  await page.getByTestId("palette-input").fill(query);
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript((root) => {
    (window as any).__manutBranches = { [root]: "main" };
    (window as any).__manutMockTaken = [];
  }, ROOT);
  await standIn(page);
});

test("with the switch off, as it is by default, nothing offers to open a lane or a terminal in its own window", async ({ page }) => {
  await page.goto("/");
  const id = await startLane(page);
  await store(page, "openSession", id);
  await expect(page.getByTestId("session-chat")).toBeVisible();
  // the lane's header is as it was
  await expect(page.getByTestId("head-right")).toBeVisible();
  await expect(page.getByTestId("session-open-window")).toHaveCount(0);
  // the palette offers no row for it, whatever is typed
  await palette(page, "own window");
  await expect(page.getByTestId("palette-input")).toBeVisible();
  await expect(page.getByText("Open in its own window")).toHaveCount(0);
  await page.keyboard.press("Escape");
  // Settings › Under the hood › Developer has the switch, and it is off
  await store(page, "openSettings", "developer");
  await expect(page.getByTestId("dev-second-window")).toHaveAttribute("aria-checked", "false");
  // Settings › Shortcuts (item 99, where General's Keyboard list went) has no row for the key (the row of the search key,
  // `keys-search`, is there)
  await store(page, "openSettings", "shortcuts");
  await expect(page.getByTestId("keys-search")).toBeVisible();
  await expect(page.getByTestId("keys-open-window")).toHaveCount(0);
  expect(await opened(page)).toEqual([]);
});

test("turned on in Settings, the lane's header button opens it in its own window, and so does the palette's row", async ({ page }) => {
  await page.goto("/");
  await store(page, "openSettings", "developer");
  await page.getByTestId("dev-second-window").click();
  await expect(page.getByTestId("dev-second-window")).toHaveAttribute("aria-checked", "true");
  // kept on this computer
  expect(await page.evaluate(() => localStorage.getItem("manut.secondWindow"))).toBe("on");
  const id = await startLane(page);
  await store(page, "openSession", id);
  await expect(page.getByTestId("session-chat")).toBeVisible();
  const button = page.getByTestId("session-open-window");
  await expect(button).toHaveAccessibleName("Open in its own window");
  await button.click();
  await expect.poll(() => opened(page)).toEqual([{ kind: "lane", laneId: id }]);
  // the lane gave way in main once its window had its view; the header's button is gone while the lane is away
  await expect(page.getByTestId("session-moved")).toBeVisible();
  await expect(page.getByTestId("session-open-window")).toHaveCount(0);
  await page.getByTestId("session-moved-return").click();
  await expect(page.getByTestId("session-chat")).toBeVisible();
  // the palette's row opens the lane in view the same way
  await palette(page, "own window");
  await page.getByText("Open in its own window").first().click();
  await expect.poll(async () => (await opened(page)).length).toBe(2);
  await expect(page.getByTestId("session-moved")).toBeVisible();
});

test("turned on, a terminal's menu offers it, and a terminal with no window to go to stays where it was and says why", async ({ page }) => {
  await mock("mock.reset");
  await page.addInitScript(() => localStorage.setItem("manut.secondWindow", "on"));
  await openApp(page);
  await newTerminal(page);
  await feed(page, "\r\nstays-here-5150\r\n");
  const p = await pointAt(page, "stays-here-5150");
  await page.mouse.click(p.x, p.y, { button: "right" });
  const item = page.getByTestId("term-menu-openWindow");
  await expect(item).toBeVisible();
  await expect(item).toHaveText("Open in its own window");
  await item.click();
  // a browser page has no shell to make the window: the terminal is where it was, its screen whole, and the main window says why
  await expect(page.getByTestId("window-note")).toContainText("This terminal stays here and keeps running.");
  await expect(page.getByTestId("window-note")).toHaveAttribute("role", "status");
  await expect(page.locator('[data-testid="terminal"] .xterm-rows')).toContainText("stays-here-5150");
  await page.getByTestId("window-note-dismiss").click();
  await expect(page.getByTestId("window-note")).toHaveCount(0);
});

test("with the switch off, a terminal's menu is as it was", async ({ page }) => {
  await mock("mock.reset");
  await openApp(page);
  await newTerminal(page);
  await feed(page, "\r\nmenu-as-it-was\r\n");
  const p = await pointAt(page, "menu-as-it-was");
  await page.mouse.click(p.x, p.y, { button: "right" });
  await expect(page.getByTestId("term-menu")).toBeVisible();
  await expect(page.getByTestId("term-menu-splitDown")).toBeVisible();
  await expect(page.getByTestId("term-menu-openWindow")).toHaveCount(0);
});
