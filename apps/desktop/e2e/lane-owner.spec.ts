// A lane in the owner's view (item 251b; docs/code-editor.md, "The owner's view of Kit's work"), walked in a browser. The choice of view
// is the person's, kept on this Mac (item 251a), and it changes what a lane draws and nothing else: the owner's lane is the conversation
// and its box with a header that keeps the title, the lane's state and the one button; the developer's lane has the header's folder, agent,
// branch, Fork, Open in a window, pane and terminal toggles, and the pane beside the chat with the board's last line under its chips. A
// switch with a step open and its ask waiting leaves that ask waiting in approval-core. The lane's own window follows the same choice.
// The other specs start as developers (playwright.config.ts seeds the view), so they see the lane they were written for.
// MANUT_SHOTS=<dir> also keeps pictures of both views, dark and light (the last tests; skipped without it).
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { openCode, openSettings, settingsFromMenu } from "./start";

const ROOT = "/home/you/code/northlight-portal";
const REPO = "you/northlight-portal";
const SHOTS = process.env.MANUT_SHOTS || "";
const PORT = Number(process.env.MANUT_PORT || 5307);
type View = "owner" | "developer";

/** The app as a person with the choice `view` starts it: the choice is written and the page read again, so that main decides nothing
 *  else. The second window's switch is on, so the header's Open in a window button exists to be dropped. */
async function setup(page: Page, view: View) {
  await page.addInitScript(
    ([root, repo]) => {
      localStorage.removeItem("manut.kit.projects");
      localStorage.setItem("manut.secondWindow", "on");
      const w = window as any;
      w.__manutBranches = { [root]: "main" };
      w.__manutMockTaken = [];
      w.__manutTasks = { remotes: { [root]: { source: "github", repo } }, boards: { [`github:${repo}`]: [] } };
    },
    [ROOT, REPO] as const,
  );
  await page.goto("/");
  await page.evaluate((v) => localStorage.setItem("manut.code.view", v), view);
  await page.reload();
}

/** A Claude Code session in the project, running as a chat, started with `first`. */
const startIn = async (page: Page, first: string) => {
  await page.waitForFunction(() => Boolean((window as any).__manutSessions));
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
};
const openSession = (page: Page, id: string) =>
  page.evaluate(async (i) => {
    const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: { openSession(id: string): void } } };
    store.getStore().actions.openSession(i);
  }, id);
/** The choice made while the lane stays open, which no screen of the app does: the same call the Settings row makes. */
const switchTo = (page: Page, view: View) =>
  page.evaluate(async (v) => {
    const m = (await import(/* @vite-ignore */ "/src/code/codeView.ts" as string)) as { setCodeView(view: string): void };
    m.setCodeView(v);
  }, view);
const send = (page: Page, id: string, text: string) => page.evaluate(([i, t]) => (window as any).__manutSessions.send(i, t), [id, text]);
type Call = { op: string };
const count = async (page: Page, op: string) => page.evaluate((o) => ((window as unknown as { __manutSessionCalls?: Call[] }).__manutSessionCalls ?? []).filter((c) => c.op === o).length, op);

const head = (page: Page) => page.getByTestId("header");
const button = (page: Page) => head(page).getByTestId("lane-step-button");
const panel = (page: Page) => page.getByTestId("lane-step-panel");
const lane = (page: Page) => page.getByTestId("session-lane");

async function laneOpen(page: Page, first = "Add a PromptPay QR to the checkout.") {
  const id = await startIn(page, first);
  await openSession(page, id);
  await expect(lane(page)).toBeVisible();
  await expect(page.getByTestId("session-status")).toHaveText("Ready");
  return id;
}

/** The header's pieces that are the code's, by test id, which the owner's header leaves out. The request's link (`session-pull`) is the
 *  third piece of the line that holds the folder and the agent, and is drawn only for a request the agent opened itself, which this
 *  spec's stand-in agent does not: it is dropped with that line, and read as absent in the owner's view below. */
const CODES = ["session-cwd", "session-agent", "lane-head-branch", "session-fork", "session-open-window", "lane-pane-toggle", "session-terminal-toggle"] as const;
/** What the pane draws beside the chat, in the developer's view only. */
const PANE = ["lane-pane", "lane-pane-resizer", "lane-pane-hint"] as const;

/** Whether the lane on screen is drawn as the owner's or as the developer's, and nothing of the other is there. */
async function seesOnly(page: Page, view: View) {
  await expect(lane(page)).toHaveAttribute("data-code-view", view);
  await expect(head(page)).toHaveAttribute("data-code-view", view);
  const shown = view === "developer";
  for (const id of PANE) await expect(page.getByTestId(id), id).toHaveCount(shown ? 1 : 0);
  for (const id of CODES) await expect(head(page).getByTestId(id), id).toHaveCount(shown ? 1 : 0);
  if (!shown) await expect(head(page).getByTestId("session-pull")).toHaveCount(0);
  await expect(head(page).locator(".ss-head-mark")).toHaveCount(shown ? 1 : 0);
  // what both views keep: the title, Kit's state, the one button, the conversation and its box
  await expect(head(page).getByTestId("session-title")).toBeVisible();
  await expect(head(page).getByTestId("session-status")).toBeVisible();
  // the same button in each view's words (item 251d)
  await expect(button(page)).toHaveText(shown ? "Put up for review" : "Send for review");
  await expect(lane(page).locator(".ss-chat")).toBeVisible();
}

test.describe("the main window's lane", () => {
  test("is the conversation alone in the owner's view, with a header that keeps the title, the state and the one button", async ({ page }) => {
    await setup(page, "owner");
    await laneOpen(page);
    for (const scheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await seesOnly(page, "owner");
      // the one button is in the header, to the right of the title, and a press opens the same step under it as before
      const b = (await button(page).boundingBox())!;
      const h = (await head(page).boundingBox())!;
      expect(b.y, scheme).toBeGreaterThanOrEqual(h.y);
      expect(b.y + b.height, scheme).toBeLessThanOrEqual(h.y + h.height);
      expect(b.x, scheme).toBeGreaterThan(h.x + h.width / 2);
      // the chat takes the lane's whole width, since nothing stands beside it
      const chat = (await lane(page).locator(".ss-chat").boundingBox())!;
      const column = (await lane(page).boundingBox())!;
      expect(chat.width, scheme).toBeGreaterThan(column.width - 2);
    }
    await button(page).click();
    await expect(panel(page).getByTestId("review-draft")).toBeVisible();
    expect(await count(page, "review.ask")).toBe(0);
  });

  test("is as it was in the developer's view: the folder, agent and branch, the toggles, the pane and the board's last line with its link", async ({ page }) => {
    await setup(page, "developer");
    await laneOpen(page);
    await expect(page.getByTestId("lane-pane-hint")).toContainText("An owner sees only Kit's note. A developer gets the Diff, the Preview and the Tests.");
    await expect(page.getByTestId("lane-pane-hint-link")).toHaveText("Change what you see in Settings");
    for (const scheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await seesOnly(page, "developer");
      // the chips come first, then the line, then what the chip shows
      const box = async (id: string) => (await page.getByTestId(id).boundingBox())!;
      expect((await box("lane-chip-files")).y, scheme).toBeLessThan((await box("lane-pane-hint")).y);
      expect((await box("lane-pane-hint")).y, scheme).toBeLessThan((await box("lane-view-diff")).y);
      // the line is quiet in both schemes: it is not drawn in the colour of the lane's title, which is the page's own ink
      const tone = (id: string) => page.getByTestId(id).evaluate((el) => getComputedStyle(el).color);
      expect(await tone("lane-pane-hint"), scheme).not.toBe(await tone("session-title"));
    }
  });

  // item 358: the line can be closed, and once it is closed it stays closed on this Mac
  test("the pane's line closes from the keyboard, focus goes to the chip the pane shows, and a closed line stays closed after a reload", async ({ page }) => {
    await setup(page, "developer");
    await laneOpen(page);
    const hint = page.getByTestId("lane-pane-hint");
    const link = page.getByTestId("lane-pane-hint-link");
    const close = page.getByRole("button", { name: "Close this tip" });
    await expect(hint).toBeVisible();
    // the link stays for as long as the line shows, and the close is at the line's end, a pointer target of 24px at least, inside the pane
    await expect(link).toBeVisible();
    const target = (await close.boundingBox())!;
    const line = (await hint.boundingBox())!;
    const pane = (await page.getByTestId("lane-pane").boundingBox())!;
    expect(target.width).toBeGreaterThanOrEqual(24);
    expect(target.height).toBeGreaterThanOrEqual(24);
    expect(target.x + target.width).toBeLessThanOrEqual(pane.x + pane.width);
    expect(target.x).toBeGreaterThan((await link.boundingBox())!.x);
    // the close stands in the height of the line's words, so a note that took the room it needs does not grow to hold a button
    const words = (await hint.locator(".lp-hint-t").boundingBox())!;
    expect(line.height).toBeLessThanOrEqual(words.height + 1);
    // from the keyboard: Tab from the link reaches the close, and Enter closes it
    await link.focus();
    await page.keyboard.press("Tab");
    await expect(close).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(hint).toHaveCount(0);
    // the keyboard is not left on a button that is gone: it is on the chip the pane shows, which stays pressed
    await expect(page.getByTestId("lane-pane").locator('.fgroup [aria-pressed="true"]')).toBeFocused();
    expect(await page.evaluate(() => localStorage.getItem("manut.code.paneHint"))).toBe("1");
    // the pane is as it was without its line: the chips, then what the chip shows
    for (const chip of ["diff", "preview", "tests", "files"]) await expect(page.getByTestId(`lane-chip-${chip}`)).toBeVisible();
    await expect(page.getByTestId("lane-view-diff")).toBeVisible();
    // and after a reload, a lane opened again draws its pane with no line
    await page.reload();
    await laneOpen(page);
    await expect(page.getByTestId("lane-pane")).toBeVisible();
    await expect(page.getByTestId("lane-pane-hint")).toHaveCount(0);
    await expect(page.getByTestId("lane-view-diff")).toBeVisible();
  });

  test("closing the line leaves the choice of view alone, and a closed line stays closed when the developer's view comes back", async ({ page }) => {
    await setup(page, "developer");
    const id = await laneOpen(page);
    await page.getByRole("button", { name: "Close this tip" }).click();
    await expect(page.getByTestId("lane-pane-hint")).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("manut.code.view"))).toBe("developer");
    // the owner's view draws no pane, and the developer's view that comes back draws the pane without the line the person closed
    await switchTo(page, "owner");
    await expect(page.getByTestId("lane-pane")).toHaveCount(0);
    await switchTo(page, "developer");
    await openSession(page, id);
    await expect(page.getByTestId("lane-pane")).toBeVisible();
    await expect(page.getByTestId("lane-pane-hint")).toHaveCount(0);
  });

  test("keeps the lane's state tag and drops only the branch beside it, once a turn has shown something", async ({ page }) => {
    await setup(page, "owner");
    const id = await laneOpen(page);
    await send(page, id, "/kit pass");
    // alpha's state tag carries what was checked after the word ("Checked: 14 tests passed"), so the word leads it
    await expect(head(page).getByTestId("lane-head-state")).toHaveText(/^Checked/, { timeout: 20_000 });
    await expect(head(page).getByTestId("lane-head-branch")).toHaveCount(0);
    await switchTo(page, "developer");
    await expect(head(page).getByTestId("lane-head-state")).toHaveText(/^Checked/);
    await expect(head(page).getByTestId("lane-head-branch")).toHaveCount(1);
  });

  test("keeps Add files and drops the agent and the model from the box in the owner's view, and has all of them in the developer's (item 251q)", async ({ page }) => {
    await setup(page, "owner");
    const id = await laneOpen(page);
    const chat = lane(page);
    await expect(chat.getByTestId("attach")).toBeVisible();
    await expect(chat.getByTestId("session-agent-fixed")).toHaveCount(0);
    await expect(chat.getByTestId("model-pill")).toHaveCount(0);
    await switchTo(page, "developer");
    await expect(chat.getByTestId("attach")).toBeVisible();
    await expect(chat.getByTestId("session-agent-fixed").or(chat.getByTestId("session-agent"))).toHaveCount(1);
    await switchTo(page, "owner");
    await expect(chat.getByTestId("session-agent-fixed")).toHaveCount(0);
    expect(id).toBeTruthy();
  });

  test("draws a finished turn as one line that does not open in the owner's view, and opens in the developer's (item 251q)", async ({ page }) => {
    await setup(page, "owner");
    const id = await laneOpen(page);
    await send(page, id, "/kit pass");
    const line = lane(page).getByTestId("activity-toggle").first();
    await expect(line).toBeVisible({ timeout: 20_000 });
    await expect(line).toHaveAttribute("data-owner", "");
    await expect(line).toHaveText(/(Worked|Checked|Edited)/);
    expect(await line.evaluate((el) => el.tagName)).toBe("DIV");
    await switchTo(page, "developer");
    await expect(lane(page).getByTestId("activity-toggle").first()).not.toHaveAttribute("data-owner", "");
  });

  test("the pane's line links to Settings › Code, whose switch changes the lane when the person comes back to it", async ({ page }) => {
    await setup(page, "developer");
    const id = await laneOpen(page);
    await page.getByTestId("lane-pane-hint-link").click();
    await expect(page.getByTestId("settings-page-code")).toBeVisible();
    await expect(page.getByTestId("code-view-toggle")).toHaveAttribute("aria-checked", "true");
    await page.getByTestId("code-view-toggle").click();
    await expect(page.getByTestId("code-view-toggle")).toHaveAttribute("aria-checked", "false");
    await openSession(page, id);
    await seesOnly(page, "owner");
    // and back: Show the code is the one place that brings the pane back
    await openSettings(page, "code");
    await page.getByTestId("code-view-toggle").click();
    await expect(page.getByTestId("code-view-toggle")).toHaveAttribute("aria-checked", "true");
    await openSession(page, id);
    await seesOnly(page, "developer");
  });

  test("a switch with the step open and its ask waiting changes what is drawn and nothing about the ask", async ({ page }) => {
    await setup(page, "owner");
    await laneOpen(page);
    await button(page).click();
    await panel(page).getByTestId("review-ask-button").click();
    const ask = panel(page).getByTestId("review-ask");
    await expect(ask).toHaveAttribute("data-kind", "open");
    expect(await count(page, "review.ask")).toBe(1);
    /** Where the ask stands in approval-core and in the stand-in shell, read from the page's own modules. */
    const standing = () =>
      page.evaluate(async () => {
        const host = ((await import(/* @vite-ignore */ "/src/sessions/host.ts" as string)) as { getHost(): { asks: Map<string, { state: string }> } }).getHost();
        const [id] = [...host.asks.keys()];
        const record = await ((await import(/* @vite-ignore */ "/src/code/reviewAsk.ts" as string)) as { reviewAskRecord(id: string): Promise<{ status: string } | undefined> }).reviewAskRecord(id);
        return { approval: record?.status ?? null, shell: host.asks.get(id)?.state ?? null };
      });
    expect(await standing()).toEqual({ approval: "pending", shell: "waiting" });

    for (const view of ["developer", "owner", "developer", "owner"] as const) {
      await switchTo(page, view);
      await expect(lane(page)).toHaveAttribute("data-code-view", view);
      // the same card, in the same place, still asking, and nothing asked of the shell again or taken back
      await expect(ask).toBeVisible();
      await expect(ask.getByTestId("review-yes")).toBeEnabled();
      expect(await standing(), view).toEqual({ approval: "pending", shell: "waiting" });
      expect(await count(page, "review.ask"), view).toBe(1);
      expect(await count(page, "review.settle"), view).toBe(0);
    }
    // still answerable, once, from either view
    await ask.getByTestId("review-yes").click();
    await expect(panel(page).getByTestId("review-done")).toHaveAttribute("data-outcome", "opened");
    expect(await count(page, "review.settle")).toBe(1);
    expect((await standing()).approval).toBe("decided");
    // the request it opened is the lane's: the owner's view waits for its own read of it before it offers a merge (item 251d), and
    // the developer's names the next step with the request's number
    await expect(head(page).getByTestId("lane-owner-line")).toBeVisible();
    await expect(button(page)).toHaveCount(0);
    await switchTo(page, "developer");
    await expect(button(page)).toHaveText("Merge");
    await expect(head(page).getByTestId("lane-step-pull")).toHaveText(/^#\d+$/);
  });

  test("leaving the lane takes a waiting ask back in either view, as it did before there were two", async ({ page }) => {
    const askState = (page: Page) =>
      page.evaluate(async () => {
        const host = ((await import(/* @vite-ignore */ "/src/sessions/host.ts" as string)) as { getHost(): { asks: Map<string, { state: string }> } }).getHost();
        return [...host.asks.values()].map((e) => e.state).pop();
      });
    for (const view of ["owner", "developer"] as const) {
      await setup(page, view);
      await laneOpen(page);
      await button(page).click();
      await panel(page).getByTestId("review-ask-button").click();
      await expect(panel(page).getByTestId("review-ask")).toBeVisible();
      // Settings is a window over the lane since item 326: it does not leave the lane, which stays drawn behind it, so the ask still waits
      await settingsFromMenu(page);
      await expect(page.getByTestId("settings-window")).toBeVisible();
      expect(await askState(page), view).toBe("waiting");
      // another page of the app does leave it, and takes the ask back (the window is closed first: the side menu is behind it)
      await page.getByTestId("settings-close").click();
      await page.getByTestId("menu-team").click();
      await expect.poll(() => askState(page), view).toBe("withdrawn");
      expect(await count(page, "review.settle"), view).toBe(0);
    }
  });

  test("offers no way into a pane that is not drawn, in the palette, Quick open, the pane's keys or the row's menu, and every one of them in the developer's view", async ({ page }) => {
    for (const view of ["owner", "developer"] as const) {
      await setup(page, view);
      const id = await laneOpen(page);
      const shown = view === "developer";
      const mod = await page.evaluate(() => (/Mac/.test(navigator.platform) ? "Meta" : "Control"));
      const kept = () => page.evaluate(() => localStorage.getItem("manut.lane.pane"));

      // the command palette: the lane's Diff, Preview and Tests rows
      await page.keyboard.press(`${mod}+KeyK`);
      await expect(page.getByTestId("palette"), view).toBeVisible();
      await page.getByTestId("palette-input").fill("Show the");
      await expect(page.getByTestId("palette-row").filter({ hasText: /^Show the (Diff|Preview|Tests)/ }), view).toHaveCount(shown ? 3 : 0);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("palette"), view).toHaveCount(0);

      // Quick open: its key opens the palette on the lane's files, and there are no files to find where no pane would show them: the key
      // opens the command palette there instead (item 358), as it does with no lane open, with no Quick open row in it
      await page.keyboard.press(`${mod}+KeyP`);
      await expect(page.getByTestId("palette"), view).toHaveCount(1);
      await expect(page.getByTestId("palette-input"), view).toHaveAttribute("aria-label", shown ? "Quick open" : "Command palette");
      if (!shown) {
        await page.getByTestId("palette-input").fill("Quick open");
        await expect(page.getByTestId("palette-row").filter({ hasText: /^Quick open/ }), view).toHaveCount(0);
      }
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("palette"), view).toHaveCount(0);

      // the pane's own keys, with the keyboard off the box: with no pane drawn they set nothing, so that the developer's view is as it was
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.press(`${mod}+KeyL`);
      await page.keyboard.press(`${mod}+Alt+KeyT`);
      if (shown) {
        // the same two keys hide the pane and bring it back on the Tests chip
        await expect(page.getByTestId("lane-pane")).toHaveAttribute("data-view", "tests");
      } else {
        expect(await kept(), view).toBeNull();
        await switchTo(page, "developer");
        await expect(page.getByTestId("lane-pane")).toBeVisible();
        await expect(page.getByTestId("lane-pane")).toHaveAttribute("data-view", "diff");
        await switchTo(page, "owner");
        await expect(lane(page)).toHaveAttribute("data-code-view", "owner");
      }

      // the lane's row on the Code page: Show the Diff, Preview and Tests, among the menu's other entries
      await openCode(page);
      if (shown) await page.getByTestId(`lane-${id}`).click({ button: "right" });
      else {
        // the owner's rows have no menu of their own; the side menu lists the same lane with its More button
        const listed = page.getByTestId(`menu-lane-${id}`);
        await listed.hover();
        await listed.getByTestId("row-more").click();
      }
      await expect(page.getByTestId("row-menu"), view).toBeVisible();
      for (const look of ["diff", "preview", "tests"]) await expect(page.getByTestId(`lane-show-${look}`), `${view} ${look}`).toHaveCount(shown ? 1 : 0);
      await page.keyboard.press("Escape");
    }
  });
});

// ---- the lane's own window ------------------------------------------------------------------------------------------------------------

/** The desktop shell stood in the page as a secondary window sees it, as lane-pane-window.spec.ts stands it in: a window named secondary,
 *  holding the lane view that `__shellPublish` hands it. Nothing here answers a request, for none is made. */
async function shell(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, any>;
    w.__MANUT_IN_PROCESS__ = true;
    let n = 0;
    const secondary = { label: "secondary", role: "secondary", target: { kind: "lane", laneId: "lane-1" }, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2 };
    const state = { sequence: 0, snapshot: null as unknown, handlers: [] as number[] };
    const identity = (sequence: number) => ({ version: 1, ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2, target: secondary.target, sequence });
    w.__shellPublish = (view: unknown) => {
      state.sequence += 1;
      state.snapshot = { kind: "snapshot", identity: identity(state.sequence), view };
      state.handlers.forEach((h) => w[`_${h}`]?.({ event: "windows-changed", id: 0, payload: null }));
    };
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "secondary" }, currentWebview: { label: "secondary", windowLabel: "secondary" } },
      transformCallback: (callback: unknown) => {
        const id = ++n;
        w[`_${id}`] = callback;
        return id;
      },
      invoke: async (cmd: string, args: any) => {
        switch (cmd) {
          case "windows_bootstrap":
            return secondary;
          case "windows_snapshot":
            if (!state.snapshot) throw "snapshot_required";
            return state.snapshot;
          case "plugin:event|listen":
            state.handlers.push(args.handler);
            return args.handler;
          default:
            return null;
        }
      },
    };
  });
}
const WINDOW_LANE = {
  kind: "lane",
  title: "Fix the cart",
  draft: "",
  offset: 0,
  hasMore: false,
  items: [
    { kind: "text", itemId: "a1", text: "Kit is working on the cart" },
    { kind: "ask", askKind: "approval", itemId: "approval-r1", requestId: "r1", renderReceipt: "receipt-1", presentationVersion: 1, title: "Run the tests", exactAction: "pnpm test", options: [{ id: "deny", label: "Not now" }, { id: "once", label: "Approve" }], state: "open" },
  ],
  side: { kind: "pane", pane: "diff", resourceId: "diff:aaaa0001", offset: 0, hasMore: false, text: "src/a.ts (+1 -1)\n@@ -1 +1 @@\n-old\n+new", frame: null, entries: [] },
};

test.describe("the lane's own window", () => {
  test.use({
    storageState: {
      cookies: [],
      origins: [{ origin: `http://127.0.0.1:${PORT}`, localStorage: [{ name: "manut.onboarded", value: "1" }, { name: "manut.lang", value: "en" }, { name: "manut.notify.quiet", value: "00:00-00:00" }, { name: "manut.code.view", value: "developer" }] }],
    },
  });

  async function open(page: Page) {
    await shell(page);
    await page.goto("/");
    await expect(page.getByTestId("second-window")).toHaveAttribute("data-screen", "loading");
    await page.evaluate((v) => (window as any).__shellPublish(v), WINDOW_LANE);
    await expect(page.getByTestId("second-window")).toHaveAttribute("data-screen", "ready");
  }
  const conversation = async (page: Page) => {
    await expect(page.getByTestId("second-transcript")).toContainText("Kit is working on the cart");
    await expect(page.getByTestId("second-ask")).toBeVisible();
    await expect(page.getByTestId("second-ask-once")).toBeEnabled();
    await expect(page.getByTestId("second-box")).toBeVisible();
  };

  test("follows the choice main keeps: the pane and its line in the developer's view, the conversation alone in the owner's, the same ask in both", async ({ page }) => {
    await open(page);
    await expect(page.getByTestId("second-pane")).toBeVisible();
    await expect(page.getByTestId("second-code-view")).toHaveText("Developer");
    await expect(page.getByTestId("second-code-view")).toHaveAttribute("title", "Follows the view chosen in the main window for this Mac user account.");
    // Detached windows are read-only followers and never render an interactive view switch.
    await expect(page.getByTestId("code-view-switch")).toHaveCount(0);
    await expect(page.getByTestId("lane-view-overflow")).toHaveCount(0);
    await expect(page.getByRole("radiogroup")).toHaveCount(0);
    await expect(page.getByTestId("second-pane-hint")).toContainText("An owner sees only Kit's note. A developer gets the Diff, the Preview and the Tests.");
    await expect(page.locator(".lane-body")).toHaveAttribute("data-code-view", "developer");
    // the line is in this window as text; the main window holds the setting, so the window offers no link to it, and its one button is the
    // close the line has since item 358
    await expect(page.getByTestId("second-pane-hint").getByRole("button")).toHaveCount(1);
    await expect(page.getByTestId("second-pane-hint").getByRole("button")).toHaveAccessibleName("Close this tip");
    await expect(page.getByTestId("second-pane-hint").getByText("Change what you see in Settings")).toHaveCount(0);
    await conversation(page);

    // another window of the app (main) writes the choice: the storage event reaches this one
    const main = await page.context().newPage();
    await main.goto("/");
    await main.evaluate(() => localStorage.setItem("manut.code.view", "owner"));
    await expect(page.locator(".lane-body")).toHaveAttribute("data-code-view", "owner");
    await expect(page.getByTestId("second-code-view")).toHaveText("Simple");
    await expect(page.getByTestId("second-pane")).toHaveCount(0);
    await expect(page.getByTestId("second-pane-hint")).toHaveCount(0);
    await expect(page.locator(".lane-body")).not.toHaveClass(/with-pane/);
    await conversation(page);
    // the window kept what main published, so the developer's view is back at once, from the same page
    await main.evaluate(() => localStorage.setItem("manut.code.view", "developer"));
    await expect(page.getByTestId("second-code-view")).toHaveText("Developer");
    await expect(page.getByTestId("second-pane")).toBeVisible();
    await expect(page.getByTestId("second-view-diff")).toContainText("src/a.ts (+1 -1)");
    await conversation(page);
    await main.close();
  });

  // item 358: one flag in this Mac's storage, so a close in this window is a close in the main window, and the other way round
  test("closes its line as the main window's does: the main window's goes with it, one opened later has none, and focus stays in the pane", async ({ page }) => {
    await open(page);
    const hint = page.getByTestId("second-pane-hint");
    await expect(hint).toBeVisible();
    // a lane open in the main window beside this one, which draws the same line with its link
    const main = await page.context().newPage();
    await setup(main, "developer");
    await laneOpen(main);
    await expect(main.getByTestId("lane-pane-hint")).toBeVisible();
    // with the mouse this time: the close is the line's one button here, since this window cannot open Settings
    const close = hint.getByRole("button", { name: "Close this tip" });
    const target = (await close.boundingBox())!;
    expect(target.width).toBeGreaterThanOrEqual(24);
    expect(target.height).toBeGreaterThanOrEqual(24);
    await close.click();
    await expect(hint).toHaveCount(0);
    await expect(page.getByTestId("second-chip-diff")).toBeFocused();
    await expect(page.getByTestId("second-view-diff")).toContainText("src/a.ts (+1 -1)");
    // the main window hears it as a changed key, and its pane stays
    await expect(main.getByTestId("lane-pane-hint")).toHaveCount(0);
    await expect(main.getByTestId("lane-pane")).toBeVisible();
    expect(await main.evaluate(() => localStorage.getItem("manut.code.paneHint"))).toBe("1");
    // a window opened later reads the same flag
    const later = await page.context().newPage();
    await setup(later, "developer");
    await laneOpen(later);
    await expect(later.getByTestId("lane-pane")).toBeVisible();
    await expect(later.getByTestId("lane-pane-hint")).toHaveCount(0);
    await main.close();
    await later.close();
  });

  test("hears a close made in the main window as a changed key, or by coming back to the front when no event reached it", async ({ page }) => {
    await open(page);
    await expect(page.getByTestId("second-pane-hint")).toBeVisible();
    const main = await page.context().newPage();
    await main.goto("/");
    await main.evaluate(() => localStorage.setItem("manut.code.paneHint", "1"));
    await expect(page.getByTestId("second-pane-hint")).toHaveCount(0);
    await expect(page.getByTestId("second-pane")).toBeVisible();
    // a flag taken away is a line that was never closed, and the window comes back to the front: it reads the key again
    await page.evaluate(() => {
      localStorage.removeItem("manut.code.paneHint");
      window.dispatchEvent(new Event("focus"));
    });
    await expect(page.getByTestId("second-pane-hint")).toBeVisible();
    await main.close();
  });

  test("draws an ended turn's line as words in each view, with the answer under it and no way to open it (item 251q)", async ({ page }) => {
    await open(page);
    const turned = { ...WINDOW_LANE, items: [{ kind: "text", itemId: "t1", text: "Worked for 2m 41s \u00b7 6 steps\nAll checks passed." }, ...WINDOW_LANE.items] };
    await page.evaluate((v) => (window as any).__shellPublish(v), turned);
    const first = page.getByTestId("second-row").first();
    await expect(first).toContainText("Worked for 2m 41s \u00b7 6 steps");
    await expect(first).toContainText("All checks passed.");
    await expect(first.getByRole("button")).toHaveCount(0);
    const main = await page.context().newPage();
    await main.goto("/");
    await main.evaluate(() => localStorage.setItem("manut.code.view", "owner"));
    await expect(page.locator(".lane-body")).toHaveAttribute("data-code-view", "owner");
    await expect(first).toContainText("Worked for 2m 41s \u00b7 6 steps");
    await expect(page.getByTestId("second-box")).toBeVisible();
    await expect(page.getByTestId("second-box").getByTestId("model-pill")).toHaveCount(0);
  });

  test("reads the choice again when it comes back to the front, in case no storage event reached it, and draws no code for a choice it cannot read", async ({ page }) => {
    await open(page);
    await expect(page.getByTestId("second-pane")).toBeVisible();
    await page.evaluate(() => {
      localStorage.setItem("manut.code.view", "owner");
      window.dispatchEvent(new Event("focus"));
    });
    await expect(page.getByTestId("second-pane")).toHaveCount(0);
    await page.evaluate(() => {
      localStorage.setItem("manut.code.view", "developer");
      window.dispatchEvent(new Event("focus"));
    });
    await expect(page.getByTestId("second-pane")).toBeVisible();
    // a value that is neither view is no choice, and the window draws the view that draws less
    await page.evaluate(() => {
      localStorage.setItem("manut.code.view", "everything");
      window.dispatchEvent(new Event("focus"));
    });
    await expect(page.getByTestId("second-pane")).toHaveCount(0);
    await conversation(page);
  });
});

// ---- the owner's preview in the Simple view (item 372) --------------------------------------------------------------------------------

test.describe("the owner's preview in the Simple view", () => {
  const PREVIEW_URL = "http://localhost:5173/";
  type PreviewCall = { op: string; dir?: string; url?: string };
  const previewCalls = (page: Page) => page.evaluate(() => ((window as any).__manutPreviewCalls ?? []) as PreviewCall[]);
  const previewOps = async (page: Page) => (await previewCalls(page)).map((c) => c.op);

  async function setupPreview(page: Page, mode: string = "serve") {
    await page.route("http://localhost:5173/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: "<!doctype html><html><body><main><h1>Order form preview</h1><p>Click through the page Kit made.</p></main></body></html>",
      }),
    );
    await page.addInitScript(
      ([root, repo, m]) => {
        localStorage.removeItem("manut.kit.projects");
        localStorage.removeItem("manut.lane.ownerPreview");
        localStorage.setItem("manut.secondWindow", "on");
        const w = window as any;
        w.__manutBranches = { [root]: "main" };
        w.__manutMockTaken = [];
        w.__manutTasks = { remotes: { [root]: { source: "github", repo } }, boards: { [`github:${repo}`]: [] } };
        w.__manutMockPreview = { projects: {}, mode: m, delay: 300, readError: null, startWait: 60_000 };
      },
      [ROOT, REPO, mode] as const,
    );
    await page.goto("/");
    await page.evaluate(() => localStorage.setItem("manut.code.view", "owner"));
    await page.reload();
  }

  test("lets an owner open, start, view, reload, open in browser, hide, and stop the preview without auto-starting or developer clutter", async ({ page }) => {
    await setupPreview(page);
    await laneOpen(page);

    const toggle = head(page).getByTestId("owner-preview-toggle");
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByTestId("owner-preview-pane")).toHaveCount(0);
    // Nothing starts until the owner clicks Start preview.
    expect(await previewOps(page)).not.toContain("start");

    await toggle.click();
    const previewPane = page.getByTestId("owner-preview-pane");
    await expect(previewPane).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(previewPane.getByTestId("owner-preview-start")).toHaveAccessibleName("Start preview");
    expect(await previewOps(page)).not.toContain("start");

    // Zero developer clutter inside the Simple view preview pane.
    const paneText = await previewPane.innerText();
    for (const clutter of ["pnpm", "vite", "PROMPTPAY_ID", "STRIPE_SECRET_KEY", "kit/"]) {
      expect(paneText, clutter).not.toContain(clutter);
    }
    await expect(page.getByTestId("lane-pane")).toHaveCount(0);
    await expect(page.getByTestId("lane-design-toggle")).toHaveCount(0);

    // Clicking Start preview runs the lane preview and shows the titled sandboxed iframe.
    await previewPane.getByTestId("owner-preview-start").click();
    await expect(previewPane.getByTestId("owner-preview-state")).toHaveText("Preview is ready.");
    const frame = previewPane.getByTestId("owner-preview-frame");
    await expect(frame).toBeVisible();
    await expect(frame).toHaveAttribute("src", PREVIEW_URL);
    await expect(frame).toHaveAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
    await expect(frame).toHaveAttribute("referrerpolicy", "no-referrer");
    await expect(frame).toHaveAttribute("title", /Preview of Add a PromptPay QR to the checkout/);
    await expect(frame.contentFrame().getByRole("heading", { name: "Order form preview" })).toBeVisible();

    // Open in browser hands the loopback address to the host opener.
    await previewPane.getByTestId("owner-preview-open").click();
    await expect.poll(async () => (await previewCalls(page)).filter((c) => c.op === "open")).toEqual([{ op: "open", url: PREVIEW_URL }]);

    // Hiding the preview pane while running returns focus to the header toggle and surfaces header Stop so nothing runs unseen.
    await previewPane.getByTestId("owner-preview-close").click();
    await expect(previewPane).toHaveCount(0);
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(head(page).getByTestId("owner-preview")).toHaveAttribute("data-state", "running");
    await expect(head(page).getByTestId("owner-preview-stop")).toBeVisible();

    // Reopening restores the live preview; Escape closes it and restores focus to the toggle.
    await toggle.click();
    await expect(previewPane).toBeVisible();
    await previewPane.getByTestId("owner-preview-stop").focus();
    await page.keyboard.press("Escape");
    await expect(previewPane).toHaveCount(0);
    await expect(toggle).toBeFocused();

    // Stopping from the header stops the preview; reopening shows Stopped with Start preview and no iframe.
    await head(page).getByTestId("owner-preview-stop").click();
    await expect(head(page).getByTestId("owner-preview")).toHaveCount(0);
    await toggle.click();
    await expect(previewPane.getByTestId("owner-preview-state")).toHaveText("Preview stopped.");
    await expect(previewPane.getByTestId("owner-preview-frame")).toHaveCount(0);
    await expect(previewPane.getByTestId("owner-preview-start")).toHaveAccessibleName("Start preview");
  });

  test("shows plain owner messages on start failure, crash, and unsafe scripts without exposing exit codes or logs", async ({ page }) => {
    await setupPreview(page, "refuse:missing:pnpm");
    await laneOpen(page);
    await head(page).getByTestId("owner-preview-toggle").click();
    const previewPane = page.getByTestId("owner-preview-pane");

    // Refused start shows plain message and allows retry.
    await previewPane.getByTestId("owner-preview-start").click();
    await expect(previewPane.getByTestId("owner-preview-state")).toHaveText("A tool needed for this preview is not installed on this computer.");
    await expect(previewPane.getByTestId("owner-preview-start")).toHaveAccessibleName("Try again");

    // Crash shows plain message with no exit code, stack trace, or secret values.
    await page.evaluate(() => {
      (window as any).__manutMockPreview.mode = "crash";
    });
    await previewPane.getByTestId("owner-preview-start").click();
    await expect(previewPane.getByTestId("owner-preview-state")).toHaveText(
      "The preview stopped on its own. The preview stopped unexpectedly. Press Try again to restart it, or ask Kit to check it.",
    );
    const crashText = await previewPane.innerText();
    expect(crashText).not.toContain("exit 1");
    expect(crashText).not.toContain("Cannot find module");
    expect(crashText).not.toContain("sk-FAKE");

    // A project whose scripts look like they deploy or publish offers no Start button.
    await page.evaluate(() => {
      (window as any).__manutMockPreview.projects = new Proxy(
        {},
        { get: () => ({ packageJson: JSON.stringify({ scripts: { dev: "vite", predev: "vercel deploy --prod" } }), files: ["package.json"], envExample: null }) },
      );
      (window as any).__manutMockPreview.mode = "serve";
    });
    // Closing and reopening triggers a fresh read of the lane folder.
    await previewPane.getByTestId("owner-preview-close").click();
    await head(page).getByTestId("owner-preview-toggle").click();
    await expect(previewPane.getByTestId("owner-preview-none")).toHaveText("This preview cannot be started safely.");
    await expect(previewPane.getByTestId("owner-preview-start")).toHaveCount(0);
  });

  test("keeps a running preview alive across Simple and Developer view switches and stacks cleanly in a narrow window", async ({ page }) => {
    await setupPreview(page);
    await laneOpen(page);
    await head(page).getByTestId("owner-preview-toggle").click();
    const previewPane = page.getByTestId("owner-preview-pane");
    await previewPane.getByTestId("owner-preview-start").click();
    await expect(previewPane.getByTestId("owner-preview-frame")).toBeVisible();

    // Switching to Developer view shows the same running preview on the Preview chip without restarting it.
    await switchTo(page, "developer");
    await expect(page.getByTestId("owner-preview-pane")).toHaveCount(0);
    await page.getByTestId("lane-chip-preview").click();
    await expect(page.getByTestId("lane-preview-state")).toHaveText(`Running at ${PREVIEW_URL}`);
    expect((await previewOps(page)).filter((op) => op === "start")).toHaveLength(1);

    // Switching back to Simple view keeps the preview pane open and running.
    await switchTo(page, "owner");
    await expect(previewPane.getByTestId("owner-preview-frame")).toBeVisible();

    // Narrow viewport stacks the preview under the chat with no horizontal overflow.
    await page.setViewportSize({ width: 760, height: 820 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const chatBox = (await lane(page).locator(".ss-chat").boundingBox())!;
    const paneBox = (await previewPane.boundingBox())!;
    expect(paneBox.y).toBeGreaterThanOrEqual(chatBox.y + chatBox.height - 2);
  });
});

// ---- switching between Simple and Developer inside an open lane (UX G05 #1113) --------------------------------------------------------

test.describe("switching between Simple and Developer in an open lane (UX G05 #1113)", () => {
  const STAGED_FILES = {
    files: { paths: ["src/checkout.ts", "README.md"], cut: false },
    contents: {
      "src/checkout.ts": { path: "src/checkout.ts", kind: "text", content: "export const qr = true;\n", cut: false, tracked: true },
      "README.md": { path: "README.md", kind: "markdown", content: "# Portal\n", cut: false, tracked: true },
    },
  };

  async function setupSwitchLane(page: Page, view: View) {
    await page.route("http://localhost:5173/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: "<!doctype html><html><body><h1>Live preview</h1></body></html>",
      }),
    );
    await page.addInitScript(
      ([root, repo, folder]) => {
        localStorage.removeItem("manut.kit.projects");
        localStorage.removeItem("manut.lane.ownerPreview");
        localStorage.setItem("manut.secondWindow", "on");
        const w = window as any;
        w.__manutBranches = { [root]: "main" };
        w.__manutMockTaken = [];
        w.__manutTasks = { remotes: { [root]: { source: "github", repo } }, boards: { [`github:${repo}`]: [] } };
        w.__manutLaneFolder = { "*": folder };
        w.__manutMockPreview = { projects: {}, mode: "serve", delay: 150, readError: null, startWait: 60_000 };
      },
      [ROOT, REPO, STAGED_FILES] as const,
    );
    await page.goto("/");
    await page.evaluate((v) => localStorage.setItem("manut.code.view", v), view);
    await page.reload();
  }

  for (const width of [1024, 1440] as const) {
    test(`round-trips Simple <-> Developer at ${width}px with pointer and keyboard in one action across both themes, preserving lane, draft, ask, file, panel width, preview, focus, and terminal shortcuts`, async ({ page }) => {
      await page.setViewportSize({ width, height: 820 });
      await setupSwitchLane(page, "developer");
      const id = await laneOpen(page);

      // Seed an open approval card, unsent composer draft, custom pane width, running preview, and open file on Files tab.
      await send(page, id, "/kit install");
      const approval = page.getByTestId("card-approval");
      await expect(approval).toBeVisible();
      await expect(approval.locator(".card-cmd")).toHaveText("pnpm add qrcode");

      const composer = lane(page).getByTestId("composer");
      await composer.fill("Keep this unsent draft intact");

      // Set a custom lane pane width via the workspace size store and start a preview, then switch to Files and open src/checkout.ts.
      await page.evaluate(async (root) => {
        const ws = (await import(/* @vite-ignore */ "/src/code/workspaceSizes.ts" as string)) as { setPaneWidthIn(scope: { workspace: string; project: string }, width: number): void };
        ws.setPaneWidthIn({ workspace: "", project: root }, 460);
      }, ROOT);
      await expect(page.getByTestId("lane-pane")).toHaveAttribute("style", /--lane-pane-w:\s*460px/);

      await page.getByTestId("lane-chip-preview").click();
      await page.getByTestId("lane-preview-start").click();
      await expect(page.getByTestId("lane-preview-state")).toContainText("Running at http://localhost:5173/");

      await page.getByTestId("lane-chip-files").click();
      // Narrow panes fold the file tree behind the Show files toggle; open it when folded.
      const fold = page.getByTestId("lane-files-fold");
      if (await fold.isVisible()) await fold.click();
      await expect(page.getByTestId("lane-files-tree")).toBeVisible();
      const srcDir = page.getByTestId("lane-files-tree").getByRole("treeitem", { name: "src" });
      if ((await srcDir.count()) > 0 && (await srcDir.getAttribute("aria-expanded")) !== "true") await srcDir.click();
      await page.getByTestId("lane-files-tree").getByRole("treeitem", { name: "checkout.ts" }).click();
      await expect(page.getByTestId("lane-files-main")).toContainText("export const qr = true;");

      const callsBefore = await page.evaluate(() => ({
        starts: ((window as any).__manutSessionCalls ?? []).filter((c: { op: string }) => c.op === "chat.start").length,
        inputs: ((window as any).__manutSessionCalls ?? []).filter((c: { op: string }) => c.op === "chat.input").length,
        previewStarts: ((window as any).__manutPreviewCalls ?? []).filter((c: { op: string }) => c.op === "start").length,
      }));
      expect(callsBefore.previewStarts).toBe(1);

      const simpleBtn = head(page).getByTestId("code-view-simple");
      const devBtn = head(page).getByTestId("code-view-developer");

      // Full-width switch is visible and narrow overflow is hidden at both 1024px and 1440px.
      await expect(simpleBtn).toBeVisible();
      await expect(devBtn).toBeVisible();
      await expect(head(page).getByTestId("lane-view-overflow")).toBeHidden();
      await expect(simpleBtn).toHaveAttribute("title", /this Mac user account/);
      await expect(devBtn).toHaveAttribute("title", /this Mac user account/);

      for (const scheme of ["dark", "light"] as const) {
        await page.emulateMedia({ colorScheme: scheme });

        // Pointer switch Developer -> Simple in one click.
        await simpleBtn.click();
        await expect(lane(page)).toHaveAttribute("data-code-view", "owner");
        await expect(simpleBtn).toHaveAttribute("aria-checked", "true");
        await expect(composer).toHaveValue("Keep this unsent draft intact");
        await expect(approval).toBeVisible();
        await expect(page.getByTestId("owner-preview-frame")).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width} ${scheme} owner`).toBe(true);

        // Keyboard switch Simple -> Developer in one action (ArrowRight), preserving focus on the chosen option.
        await simpleBtn.focus();
        await page.keyboard.press("ArrowRight");
        await expect(lane(page)).toHaveAttribute("data-code-view", "developer");
        await expect(devBtn).toBeFocused();
        await expect(devBtn).toHaveAttribute("aria-checked", "true");
        await expect(composer).toHaveValue("Keep this unsent draft intact");
        await expect(approval).toBeVisible();
        await expect(page.getByTestId("lane-pane")).toHaveAttribute("data-view", "files");
        await expect(page.getByTestId("lane-pane")).toHaveAttribute("style", /--lane-pane-w:\s*460px/);
        await expect(page.getByTestId("lane-files-main")).toContainText("export const qr = true;");
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width} ${scheme} developer`).toBe(true);
      }

      // Keyboard switch Developer -> Simple -> Developer via ArrowLeft / End.
      await devBtn.focus();
      await page.keyboard.press("ArrowLeft");
      await expect(simpleBtn).toBeFocused();
      await expect(lane(page)).toHaveAttribute("data-code-view", "owner");
      await page.keyboard.press("End");
      await expect(devBtn).toBeFocused();
      await expect(lane(page)).toHaveAttribute("data-code-view", "developer");

      // Terminal shortcut (Ctrl+`) still toggles the bottom terminal panel, and Cmd/Ctrl+Shift+D never hijacks view switching.
      await composer.blur();
      await page.keyboard.press("Control+Backquote");
      await expect(page.getByTestId("termpanel")).toBeVisible();
      await page.keyboard.press("Control+Backquote");
      await expect(page.getByTestId("termpanel")).toBeHidden();
      await page.keyboard.press("Meta+Shift+KeyD");
      await expect(lane(page)).toHaveAttribute("data-code-view", "developer");

      // Zero duplicated tasks, approvals, or preview starts across all switches.
      const callsAfter = await page.evaluate(() => ({
        starts: ((window as any).__manutSessionCalls ?? []).filter((c: { op: string }) => c.op === "chat.start").length,
        inputs: ((window as any).__manutSessionCalls ?? []).filter((c: { op: string }) => c.op === "chat.input").length,
        previewStarts: ((window as any).__manutPreviewCalls ?? []).filter((c: { op: string }) => c.op === "start").length,
      }));
      expect(callsAfter).toEqual(callsBefore);
    });
  }

  test("blocks unsafe transitions with a plain-language reason while a file action is open, and unblocks once cancelled", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 820 });
    await setupSwitchLane(page, "developer");
    await laneOpen(page);

    await page.getByTestId("lane-chip-files").click();
    const fold = page.getByTestId("lane-files-fold");
    if (await fold.isVisible()) await fold.click();
    await page.getByTestId("lane-file-new").click();
    await expect(page.getByTestId("lane-file-action")).toBeVisible();

    const simpleBtn = head(page).getByTestId("code-view-simple");
    const devBtn = head(page).getByTestId("code-view-developer");
    await expect(simpleBtn).toHaveAttribute("aria-disabled", "true");
    await expect(simpleBtn).toHaveAttribute("title", "Finish or cancel the current file change before switching to Simple view.");

    // Clicking and arrowing while held do not change the view and announce the reason.
    await simpleBtn.click({ force: true });
    await expect(lane(page)).toHaveAttribute("data-code-view", "developer");
    await expect(head(page).getByTestId("lane-view-live")).toHaveText("Finish or cancel the current file change before switching to Simple view.");

    await devBtn.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(lane(page)).toHaveAttribute("data-code-view", "developer");

    // Cancelling the file action releases the hold and allows switching immediately.
    await page.getByTestId("lane-file-action").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByTestId("lane-file-action")).toHaveCount(0);
    await expect(simpleBtn).not.toHaveAttribute("aria-disabled", "true");
    await simpleBtn.click();
    await expect(lane(page)).toHaveAttribute("data-code-view", "owner");
  });

  test("collapses to an accessible overflow menu on narrow screens with keyboard navigation and Mac-account scope note", async ({ page }) => {
    await page.setViewportSize({ width: 760, height: 820 });
    await setupSwitchLane(page, "owner");
    await laneOpen(page);

    const overflow = head(page).getByTestId("lane-view-overflow");
    await expect(head(page).getByTestId("code-view-switch")).toBeHidden();
    await expect(overflow).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // Keyboard open, check scope note, arrow to Developer, press Enter, and confirm focus returns to overflow trigger.
    await overflow.focus();
    await page.keyboard.press("Enter");
    const menu = page.getByTestId("lane-view-overflow-menu");
    await expect(menu).toBeVisible();
    await expect(menu.getByTestId("lane-view-overflow-scope")).toHaveText("Applies to this Mac user account only. Detached windows follow this view.");
    await expect(menu.getByTestId("lane-view-overflow-simple")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByTestId("lane-view-overflow-developer")).toBeFocused();
    await page.keyboard.press("Enter");

    await expect(lane(page)).toHaveAttribute("data-code-view", "developer");
    await expect(overflow).toBeFocused();
    await expect(page.getByTestId("lane-pane")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // Switch back to Simple via overflow menu and confirm focus returns cleanly.
    await overflow.click();
    await page.getByTestId("lane-view-overflow-simple").click();
    await expect(lane(page)).toHaveAttribute("data-code-view", "owner");
    await expect(overflow).toBeFocused();
  });

  test("recovers cleanly when localStorage refuses to save the view preference", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 820 });
    await setupSwitchLane(page, "owner");
    await laneOpen(page);

    // Make writes to manut.code.view throw QuotaExceededError.
    await page.evaluate(() => {
      const orig = Storage.prototype.setItem;
      (window as any).__origSetItem = orig;
      Storage.prototype.setItem = function (key: string, value: string) {
        if (key === "manut.code.view") throw new DOMException("QuotaExceededError", "QuotaExceededError");
        return orig.call(this, key, value);
      };
    });

    await head(page).getByTestId("code-view-developer").click();
    await expect(lane(page)).toHaveAttribute("data-code-view", "developer");
    await expect(head(page).getByTestId("lane-view-unkept")).toBeVisible();
    await expect(head(page).getByTestId("lane-view-live")).toHaveText("View changed for this session, but could not be saved for this Mac user account.");

    // Restore storage and click Try again to recover persistence.
    await page.evaluate(() => {
      Storage.prototype.setItem = (window as any).__origSetItem;
    });
    await head(page).getByTestId("lane-view-retry").click();
    await expect(head(page).getByTestId("lane-view-unkept")).toHaveCount(0);
    await expect(head(page).getByTestId("lane-view-live")).toHaveText("View preference saved for this Mac user account.");
    expect(await page.evaluate(() => localStorage.getItem("manut.code.view"))).toBe("developer");
  });

  test("renders localized view-switch labels and scope text in Japanese, Korean, and Chinese", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 820 });
    await setupSwitchLane(page, "owner");

    const cases = [
      { lang: "ja", simple: "シンプル", developer: "開発者", scope: /Mac ユーザーアカウント/ },
      { lang: "ko", simple: "간단히", developer: "개발자", scope: /Mac 사용자 계정/ },
      { lang: "zh", simple: "简洁", developer: "开发者", scope: /Mac 用户账号/ },
    ] as const;

    for (const c of cases) {
      await page.evaluate((l) => localStorage.setItem("manut.lang", l), c.lang);
      await page.reload();
      const id = await startIn(page, "Add a PromptPay QR to the checkout.");
      await openSession(page, id);
      await expect(lane(page)).toBeVisible();
      await expect(head(page).getByTestId("code-view-simple"), c.lang).toHaveText(c.simple);
      await expect(head(page).getByTestId("code-view-developer"), c.lang).toHaveText(c.developer);
      await expect(head(page).getByTestId("code-view-simple"), c.lang).toHaveAttribute("title", c.scope);
    }
  });
});

// ---- pictures -------------------------------------------------------------------------------------------------------------------------

test.describe("pictures", () => {
  test.skip(!SHOTS, "MANUT_SHOTS=<dir> keeps the pictures");

  test("the owner's preview in Simple view, dark, light, and narrow", async ({ page }) => {
    mkdirSync(SHOTS, { recursive: true });
    await page.route("http://localhost:5173/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: "<!doctype html><html><body style='font-family:system-ui;padding:24px;color:#111'><h2>Order form</h2><p>PromptPay QR checkout ready to try.</p><button style='padding:8px 14px;border-radius:8px;border:1px solid #ccc'>Place order</button></body></html>",
      }),
    );
    await page.addInitScript(
      ([root, repo]) => {
        localStorage.removeItem("manut.kit.projects");
        localStorage.removeItem("manut.lane.ownerPreview");
        const w = window as any;
        w.__manutBranches = { [root]: "main" };
        w.__manutMockTaken = [];
        w.__manutTasks = { remotes: { [root]: { source: "github", repo } }, boards: { [`github:${repo}`]: [] } };
        w.__manutMockPreview = { projects: {}, mode: "serve", delay: 200, readError: null, startWait: 60_000 };
      },
      [ROOT, REPO] as const,
    );
    await page.goto("/");
    await page.evaluate(() => localStorage.setItem("manut.code.view", "owner"));
    await page.reload();
    await laneOpen(page);
    await head(page).getByTestId("owner-preview-toggle").click();
    await page.getByTestId("owner-preview-start").click();
    await expect(page.getByTestId("owner-preview-frame")).toBeVisible();
    for (const scheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width: 1280, height: 820 });
      await page.waitForTimeout(200);
      await page.screenshot({ path: join(SHOTS, `owner-preview-running-${scheme}.png`), animations: "disabled" });
      await page.setViewportSize({ width: 760, height: 820 });
      await page.waitForTimeout(200);
      await page.screenshot({ path: join(SHOTS, `owner-preview-narrow-${scheme}.png`), animations: "disabled" });
    }
  });

  test("the main window's lane in both views, dark and light, with the step's ask open in the owner's", async ({ page }) => {
    mkdirSync(SHOTS, { recursive: true });
    await setup(page, "developer");
    await laneOpen(page);
    for (const scheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const shot = (name: string) => page.screenshot({ path: join(SHOTS, `owner-${name}-${scheme}.png`), animations: "disabled" });
      for (const view of ["developer", "owner"] as const) {
        await switchTo(page, view);
        await seesOnly(page, view);
        await page.waitForTimeout(250);
        await shot(`lane-${view}`);
      }
      await button(page).click();
      await panel(page).getByTestId("review-ask-button").click();
      await expect(panel(page).getByTestId("review-ask")).toBeVisible();
      await page.waitForTimeout(250);
      await shot("lane-owner-ask");
      await switchTo(page, "developer");
      await page.waitForTimeout(250);
      await shot("lane-developer-ask");
      await panel(page).getByTestId("review-no").click();
      await expect(panel(page)).toHaveCount(0);
      // a narrow window, where the pane goes under the chat in the developer's view and the header gives way
      await page.setViewportSize({ width: 760, height: 820 });
      await page.waitForTimeout(250);
      await shot("lane-developer-narrow");
      await switchTo(page, "owner");
      await page.waitForTimeout(250);
      await shot("lane-owner-narrow");
      await page.setViewportSize({ width: 1280, height: 820 });
    }
  });

  test("the lane's own window in both views, dark and light", async ({ page }) => {
    mkdirSync(SHOTS, { recursive: true });
    await shell(page);
    for (const scheme of ["dark", "light"] as const) {
      // the window reads the theme the person chose in the main window once, as it starts (windows/secondaryPage.tsx), so each scheme is
      // a start of its own: emulating the system's scheme after the start would draw the same picture twice
      await page.goto("/");
      await page.evaluate((s) => localStorage.setItem("manut.theme", s), scheme);
      await page.reload();
      await expect(page.getByTestId("second-window")).toHaveAttribute("data-screen", "loading");
      await page.evaluate((v) => (window as any).__shellPublish(v), WINDOW_LANE);
      await expect(page.getByTestId("second-window")).toHaveAttribute("data-screen", "ready");
      await expect(page.locator("html")).toHaveAttribute("data-theme", scheme);
      for (const view of ["developer", "owner"] as const) {
        await page.evaluate((v) => {
          localStorage.setItem("manut.code.view", v);
          window.dispatchEvent(new Event("focus"));
        }, view);
        await expect(page.locator(".lane-body")).toHaveAttribute("data-code-view", view);
        await page.waitForTimeout(250);
        await page.screenshot({ path: join(SHOTS, `owner-window-${view}-${scheme}.png`), animations: "disabled" });
      }
    }
  });
});
