// The pane beside a lane (src/code/LanePane.tsx, the design canvas's Code board, "What to look at"), walked in a browser: Diff, Preview
// and Tests beside the session's chat (the preview's run itself is walked by e2e/preview-run.spec.ts). The stand-in coding agent
// (src/sessions/host.ts) edits a file and runs the tests when told `/kit pass`, `fail`, `unread`, `silent` (a run that printed nothing) or `slow`, and reads the shop ID from
// the environment when told `/kit shop`. The lane runs as a chat, as the canvas's Code board draws it. The spec starts it through the sessions
// store, as the + menu's Chat with Kit does and as kit-lanes.spec.ts does, and opens it as a notification would.
import { expect, test, type Page } from "@playwright/test";

const ROOT = "/home/you/code/northlight-portal";

/** A Claude Code session in the project, running as a chat, started with `first`. */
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

/** The session fills the main column, as a notification would open it, without going through its row in the Lanes band. */
const openSession = (page: Page, id: string) =>
  page.evaluate(async (i) => {
    const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: { openSession(id: string): void } } };
    store.getStore().actions.openSession(i);
  }, id);
const send = (page: Page, id: string, text: string) => page.evaluate(([i, t]) => (window as any).__manutSessions.send(i, t), [id, text]);
const pane = (page: Page) => page.getByTestId("lane-pane");
const chip = (page: Page, view: "diff" | "preview" | "tests") => page.getByTestId(`lane-chip-${view}`);
type Call = { op: string };
/** What the shell was asked for, without `power.busy`: the app tells the computer to stay awake on a clock of its own (lib/power.ts), so on
 *  a slow machine that call can fall between any two of these reads (GitHub's runner, 26 Dec 2026). */
const calls = (page: Page) =>
  page.evaluate(() => ((window as unknown as { __manutSessionCalls?: Call[] }).__manutSessionCalls ?? []).map((c) => c.op).filter((op) => op !== "power.busy"));
/** The turn is over: the header's one mark (item 167b) says what the lane's state is now, and it is not working or asking. A lane that
 *  ran its tests says so in the header, as it does in the band, so Ready is only the lane that has not. */
const ready = (page: Page) => expect(page.getByTestId("session-status")).toHaveText(/^(Ready|Checked|Tests failed|Not confirmed|Reverted)$/);
/** A box's place on the page, which a test of a layout reads. */
async function box(page: Page, id: string) {
  const b = await page.getByTestId(id).boundingBox();
  if (!b) throw new Error(`${id} has no box`);
  return b;
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript((root) => {
    localStorage.removeItem("manut.kit.projects");
    (window as any).__manutBranches = { [root]: "main" };
    (window as any).__manutMockTaken = [];
  }, ROOT);
  await page.goto("/");
});

test("a lane has the pane beside its chat, opened on Diff, and the terminal view of the same session has none", async ({ page }) => {
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await openSession(page, id);
  await expect(pane(page)).toBeVisible();
  await expect(page.getByRole("group", { name: "What to look at" })).toBeVisible();
  await expect(page.getByRole("group", { name: "What to look at" }).getByRole("button")).toHaveText(["Diff", "Preview", "Tests", "Files"]);
  await expect(chip(page, "diff")).toHaveAttribute("aria-pressed", "true");
  await expect(chip(page, "preview")).toHaveAttribute("aria-pressed", "false");
  await expect(chip(page, "tests")).toHaveAttribute("aria-pressed", "false");
  await expect(pane(page)).toHaveAttribute("data-view", "diff");
  await expect(page.getByTestId("lane-pane-toggle")).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("lane-pane-resizer")).toBeVisible();
  // the chat is still the session's chat, and the pane is not part of it
  await expect(page.getByTestId("session-chat")).toBeVisible();
  await expect(page.getByTestId("session-chat").getByTestId("lane-pane")).toHaveCount(0);

  // beside it, at the top, to its right
  const chat = await box(page, "session-chat");
  const side = await box(page, "lane-pane");
  expect(side.x).toBeGreaterThanOrEqual(chat.x + chat.width - 2);
  expect(Math.abs(side.y - chat.y)).toBeLessThan(2);
  expect(side.width).toBeGreaterThan(300);

  // the session's own terminal is no chat: nothing is beside it
  await page.getByTestId("session-terminal-toggle").click();
  await expect(page.getByTestId("terminal")).toBeVisible();
  await expect(pane(page)).toHaveCount(0);
  await page.getByTestId("session-terminal-toggle").click();
  await expect(pane(page)).toBeVisible();
});

test("Diff lists each file Kit changed with its counts, drawn as the timeline draws a change, and keeps the newest change to a file", async ({ page }) => {
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await openSession(page, id);
  await expect(page.getByTestId("lane-diff-none")).toHaveText("Kit has not changed any file yet.");
  await send(page, id, "/kit pass");
  const files = page.getByTestId("lane-diff-file");
  await expect(files).toHaveCount(1);
  await expect(files.first()).toContainText("src/checkout.tsx");
  // the header's counts are the hunk's: one added line and one removed line, as the two lines below (item 358 found "+6" over one)
  await expect(files.first().locator(".dv-add")).toHaveText("+1");
  await expect(files.first().locator(".dv-del")).toHaveText("−1");
  await expect(files.first().locator(".dv-l.add")).toHaveCount(1);
  await expect(files.first().locator(".dv-l.del")).toHaveCount(1);
  // the lines are numbered from the hunk's header (item 146), so a line's own words are in its text, not in the whole row
  await expect(files.first().locator(".dv-l.add .dv-t")).toHaveText("  const qr = promptPayQR(PAYEE_ID, total);");
  await expect(files.first().locator(".dv-l.del .dv-t")).toHaveText("  return <PayByTransfer amount={total} />;");
  await expect(page.getByTestId("lane-diff-none")).toHaveCount(0);
  // the timeline's own diffs are drawn when a step is opened, and are the only ones with its ids
  await expect(page.getByTestId("diff-view")).toHaveCount(0);
  await ready(page);

  // the same file changed again is one file, and its newest change
  await send(page, id, "/kit fail");
  await expect(page.getByTestId("activity")).toHaveCount(3);
  await ready(page);
  await expect(files).toHaveCount(1);
  await expect(files.first()).toContainText("src/checkout.tsx");
});

test("Preview names the command with Start, shows a Sample for the secret the code reads, and starts nothing by itself", async ({ page }) => {
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await openSession(page, id);
  await chip(page, "preview").click();
  await expect(chip(page, "preview")).toHaveAttribute("aria-pressed", "true");
  await expect(chip(page, "diff")).toHaveAttribute("aria-pressed", "false");
  // the lane's own folder holds the canvas's project: its command, and Start (e2e/preview-run.spec.ts walks the run)
  await expect(page.getByTestId("lane-preview-command")).toHaveText("$ pnpm run dev");
  await expect(page.getByTestId("lane-preview-start")).toHaveText("Start");
  // the code reads no secret yet: no Sample
  await expect(page.getByTestId("kit-sample")).toHaveCount(0);

  // a change whose code reads the shop ID from the environment: a Sample row, as the Code page has it
  await send(page, id, "/kit shop");
  const sample = page.getByTestId("kit-sample");
  await expect(sample).toHaveCount(1);
  await expect(sample).toContainText("Sample");
  await expect(sample).toContainText("The preview has no merchant ID yet, so the QR code is a sample.");
  await expect(page.getByTestId("lane-preview")).toBeVisible();
  const before = await calls(page);
  await page.getByTestId("kit-sample-add").click();
  // item 293: where a real value lives (the field's note where the lane has a folder, the plain note where it has none)
  await expect(page.getByTestId("kit-sample-vault")).toContainText("this Mac's keychain");
  // pressing Add changed nothing and started nothing: the shell was asked for no more than before, and no preview runs
  expect(await calls(page)).toEqual(before);
  const preview = await page.evaluate(() => ((window as unknown as { __manutPreviewCalls?: Call[] }).__manutPreviewCalls ?? []).map((c) => c.op));
  expect(preview).not.toContain("start");
  // no value of the secret is on the page, nor the sample the preview would run with
  expect(await page.evaluate(() => document.body.innerText.includes("0000000000"))).toBe(false);
  await ready(page);
});

test("Tests shows the last result with its command and when it finished, and says when a file changed since", async ({ page }) => {
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await openSession(page, id);
  await chip(page, "tests").click();
  await expect(page.getByTestId("lane-tests-none")).toHaveText("No tests have run in this lane yet.");

  await send(page, id, "/kit pass");
  const last = page.getByTestId("lane-tests-last");
  await expect(last).toBeVisible();
  await expect(page.getByTestId("lane-tests-command")).toHaveText("$ pnpm test");
  await expect(page.getByTestId("lane-tests-result")).toHaveText("14 tests passed.");
  await expect(page.getByTestId("lane-tests-result")).toHaveAttribute("data-tone", "ok");
  await expect(page.getByTestId("lane-tests-at")).toHaveText(/^Finished at \d{1,2}:\d{2}\.$/);
  await expect(page.getByTestId("lane-tests-stale")).toHaveCount(0);
  await ready(page);

  // an edit after the run: the result is of older code, and is still shown
  await send(page, id, "/kit shop");
  await expect(page.getByTestId("lane-tests-stale")).toHaveText("A file changed after this run, so the result is of older code.");
  await expect(page.getByTestId("lane-tests-result")).toHaveText("14 tests passed.");
  await ready(page);

  // a run that fails, with the test the run named and, under it, the lines the runner said were wrong, as it printed them (item 250)
  await send(page, id, "/kit fail");
  await expect(page.getByTestId("lane-tests-result")).toHaveText("1 of 14 tests failed. Nothing is live.");
  await expect(page.getByTestId("lane-tests-result")).toHaveAttribute("data-tone", "err");
  await expect(page.getByTestId("lane-tests-names")).toContainText("promptpay > locks the amount into the QR");
  await expect(page.getByTestId("lane-tests-wrong")).toHaveText("AssertionError: expected '59.00' to be '590.00' // Object.is equality");
  await expect(page.getByTestId("lane-tests-stale")).toHaveCount(0);
  // the end of what the run printed is behind a fold that is shut until the person opens it, and holds the runner's own totals
  const output = page.getByTestId("lane-tests-output");
  await expect(output).toHaveJSProperty("open", false);
  await expect(page.getByTestId("lane-tests-output-text")).toBeHidden();
  await output.locator("summary").click();
  await expect(page.getByTestId("lane-tests-output-text")).toContainText("Tests  1 failed | 13 passed (14)");
  await ready(page);

  // a run that printed nothing has no fold, and the choice the person made is not lost with it
  await send(page, id, "/kit silent");
  await expect(page.getByTestId("lane-tests-result")).toHaveText("Kit ran the tests, but the result could not be read. Nothing is marked as passed.");
  await expect(page.getByTestId("lane-tests-why")).toHaveText("The agent did not hand on what the run printed.");
  await expect(page.getByTestId("lane-tests-output")).toHaveCount(0);
  await ready(page);

  // output that no runner printed: not confirmed, with why in words, and nothing is marked as passed; what it printed is still there to read
  await send(page, id, "/kit unread");
  await expect(page.getByTestId("lane-tests-result")).toHaveText("Kit ran the tests, but the result could not be read. Nothing is marked as passed.");
  await expect(page.getByTestId("lane-tests-why")).toHaveText("What it printed has no test summary that the app can read.");
  await expect(page.getByTestId("lane-tests-result")).toHaveAttribute("data-tone", "");
  await expect(page.getByTestId("lane-tests-wrong")).toHaveCount(0);
  await expect(page.getByTestId("lane-view-tests")).not.toContainText(/tests? passed/);
  // the fold the person opened for the failing run is open still, after a run that had none to keep it, and holds this run's output
  await expect(page.getByTestId("lane-tests-output")).toHaveJSProperty("open", true);
  await expect(page.getByTestId("lane-tests-output-text")).toBeVisible();
  await expect(page.getByTestId("lane-tests-output-text")).toHaveText("Done in 2.1s");
  // the Tests view is not drawn while the Diff is up, and the fold is as it was left when the person comes back to it
  await chip(page, "diff").click();
  await expect(page.getByTestId("lane-tests-output")).toHaveCount(0);
  await chip(page, "tests").click();
  await expect(page.getByTestId("lane-tests-output")).toHaveJSProperty("open", true);
  // and shut again where the person shuts it: the next run that has output draws it shut
  await page.getByTestId("lane-tests-output").locator("summary").click();
  await expect(page.getByTestId("lane-tests-output")).toHaveJSProperty("open", false);
  await send(page, id, "/kit pass");
  await expect(page.getByTestId("lane-tests-result")).toHaveText("14 tests passed.");
  await expect(page.getByTestId("lane-tests-output")).toHaveJSProperty("open", false);
  await ready(page);
});

test("Tests says a run is in progress, with its command, until it ends", async ({ page }) => {
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await openSession(page, id);
  await chip(page, "tests").click();
  await send(page, id, "/kit slow");
  const running = page.getByTestId("lane-tests-running");
  await expect(running).toContainText("A test run is in progress.");
  await expect(running).toContainText("$ pnpm test");
  await expect(page.getByTestId("lane-tests-none")).toHaveCount(0);
  // it ends with its result, and the line about it goes
  await expect(page.getByTestId("lane-tests-result")).toHaveText("14 tests passed.", { timeout: 10_000 });
  await expect(running).toHaveCount(0);
});

test("a Rewind to before a turn takes that turn's files and its result out of the pane", async ({ page }) => {
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await send(page, id, "/kit pass");
  await openSession(page, id);
  await expect(page.getByTestId("lane-diff-file")).toHaveCount(1);
  await chip(page, "tests").click();
  await expect(page.getByTestId("lane-tests-result")).toHaveText("14 tests passed.");
  await ready(page);

  await page.getByTestId("rewind-open").click();
  await expect(page.getByTestId("rewind-count")).toBeVisible();
  await page.getByTestId("rewind-go").click();
  await expect(page.getByTestId("rewind-panel")).toHaveCount(0);
  // the lane forgot the run and the chat forgot the turn: nothing of either is shown as if it were still there
  await expect(page.getByTestId("lane-tests-none")).toBeVisible();
  await chip(page, "diff").click();
  await expect(page.getByTestId("lane-diff-none")).toBeVisible();
  await expect(page.getByTestId("lane-diff-file")).toHaveCount(0);
});

test("at a narrow width the pane goes under the chat, which keeps its box for typing", async ({ page }) => {
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await openSession(page, id);
  await send(page, id, "/kit pass");
  await expect(page.getByTestId("lane-diff-file")).toHaveCount(1);
  await ready(page);

  await page.setViewportSize({ width: 900, height: 760 });
  await expect(page.getByTestId("lane-pane-resizer")).toBeHidden();
  const chat = await box(page, "session-chat");
  const side = await box(page, "lane-pane");
  // under the chat, across the same column, and no taller than the share it is given
  expect(side.y).toBeGreaterThanOrEqual(chat.y + chat.height - 2);
  expect(Math.abs(side.x - chat.x)).toBeLessThan(2);
  expect(Math.abs(side.width - chat.width)).toBeLessThan(2);
  expect(side.height).toBeLessThanOrEqual(760 * 0.45 + 2);
  // the chat keeps room: its box for typing is on the screen, above the pane
  const composer = await box(page, "composer");
  expect(composer.y + composer.height).toBeLessThanOrEqual(side.y + 2);
  expect(chat.height).toBeGreaterThan(250);
  // nothing makes the page wider than the window
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // each chip still works under the chat
  await chip(page, "tests").click();
  await expect(page.getByTestId("lane-tests-result")).toHaveText("14 tests passed.");

  // wide again: beside it, as before
  await page.setViewportSize({ width: 1280, height: 820 });
  const wideChat = await box(page, "session-chat");
  const wideSide = await box(page, "lane-pane");
  expect(wideSide.x).toBeGreaterThanOrEqual(wideChat.x + wideChat.width - 2);
});

test("beside the pane in a narrow window the box's chips never paint over one another, and the approval level reads whole", async ({ page }) => {
  // 1024 wide keeps the pane beside the chat, which leaves the chat's box narrower than its chips at their full width: the agent's
  // name, the model, the approval level and Helpers. Before, each chip kept its width while the wrapper it sits in shrank, and they
  // were drawn over one another.
  await page.setViewportSize({ width: 1024, height: 720 });
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await send(page, id, "/kit pass");
  await openSession(page, id);
  await expect(pane(page)).toBeVisible();
  await ready(page);
  const row = page.getByTestId("session-chat").locator(".composer-row.bx-row");
  await expect(row).toBeVisible();
  // each of the row's own boxes as it is drawn: a wrapper's chip can reach past the wrapper, so the right edge is the wider of the two
  const drawn = await row.evaluate((el) =>
    [...el.children]
      .map((c) => {
        const r = c.getBoundingClientRect();
        const chip = c.matches(".bx-w, .ss-pick-w") ? c.firstElementChild?.getBoundingClientRect() : undefined;
        return { name: String(c.className), left: r.left, right: Math.max(r.right, chip?.right ?? r.right), width: r.width };
      })
      .filter((b) => b.width > 0),
  );
  // the agent, the model, the approval level and Helpers are all there to be checked
  expect(drawn.length).toBeGreaterThanOrEqual(6);
  for (let i = 1; i < drawn.length; i++) {
    expect(drawn[i].left, `${drawn[i - 1].name} is drawn over ${drawn[i].name}`).toBeGreaterThanOrEqual(drawn[i - 1].right - 0.5);
  }
  // the one chip that says what Kit may do without asking is never cut
  const level = row.getByRole("button", { name: /^Approval level:/ });
  await expect(level).toBeVisible();
  expect(await level.evaluate((b) => [...b.querySelectorAll<HTMLElement>(".ss-pick-n")].every((n) => n.scrollWidth <= n.clientWidth))).toBe(true);
});

for (const lang of ["en", "ja", "ko", "zh"]) {
  test(`beside the pane in a narrow window, ${lang}: every approval level (Ask, Plan, Auto, Bypass) reads whole and no chip is drawn over another`, async ({ page }) => {
    await page.addInitScript((l) => localStorage.setItem("manut.lang", l), lang);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", lang === "zh" ? "zh-CN" : lang);
    await page.setViewportSize({ width: 1024, height: 720 });
    const id = await startIn(page, "Add a PromptPay QR to the checkout.");
    await send(page, id, "/kit pass");
    await openSession(page, id);
    await expect(pane(page)).toBeVisible();
    // the header's words are the language's, so wait on the lane's state and not on an English word
    await expect(page.getByTestId("session-status")).toHaveAttribute("data-lane-status", "checked");
    const row = page.getByTestId("session-chat").locator(".composer-row.bx-row");
    const mode = row.getByTestId("session-mode");
    await expect(mode).toBeVisible();
    for (const value of ["plan", "auto", "bypassPermissions", "default"]) {
      // a menu still closing from the last pick would take this click as its own close, so wait for it
      await expect(mode).toHaveAttribute("aria-expanded", "false");
      await mode.click();
      // the menu opens inside the window: its first level is not above the top of the page
      expect((await page.locator("[data-testid=session-mode-menu]").evaluate((m) => m.parentElement!.getBoundingClientRect().top)), `${lang}: the menu starts above the window`).toBeGreaterThanOrEqual(0);
      await page.locator(`[data-testid=session-mode-opt][data-mode="${value}"]`).click();
      // Bypass opens its card once per lane: Turn on is the second button
      const card = page.getByTestId("skip-card");
      if (value === "bypassPermissions") await card.getByTestId("skip-card-on").click();
      await expect(mode).toHaveAttribute("data-mode", value);
      const drawn = await row.evaluate((el) =>
        [...el.children]
          .map((c) => {
            const r = c.getBoundingClientRect();
            const chip = c.matches(".bx-w, .ss-pick-w") ? c.firstElementChild?.getBoundingClientRect() : undefined;
            return { name: String(c.className), left: r.left, right: Math.max(r.right, chip?.right ?? r.right), width: r.width };
          })
          .filter((b) => b.width > 0),
      );
      expect(drawn.length, `${lang} ${value}`).toBeGreaterThanOrEqual(6);
      for (let i = 1; i < drawn.length; i++) {
        expect(drawn[i].left, `${lang} ${value}: ${drawn[i - 1].name} is drawn over ${drawn[i].name}`).toBeGreaterThanOrEqual(drawn[i - 1].right - 0.5);
      }
      expect(await mode.evaluate((b) => [...b.querySelectorAll<HTMLElement>(".ss-pick-n")].every((n) => n.scrollWidth <= n.clientWidth))).toBe(true);
    }
  });
}
