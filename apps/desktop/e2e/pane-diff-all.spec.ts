// The pane's Diff for every session, and the ways into it (item 249), walked in a browser on the mock host: a session in the developer's
// own folder has the Diff, read with git by when the session began and never as a lane's folder is; the number of a diff line opens the
// file in the editor at that line, in the folder the Diff's paths are relative to; and Diff, Preview and Tests are one press from a lane's
// row menu and from the command palette. A browser reads no folder, so the shell's answers are staged for the mock host in their own JSON
// (`__manutLaneFolder`: by the folder itself for the developer's own, `*` for a lane's), which the page reads as it reads the shell's, and
// the host records each own-folder read (`__manutFolderReads`) and each open in the editor (`__manutSessionCalls`).
import { expect, test, type Page } from "@playwright/test";
import { openCode } from "./start";

const ROOT = "/home/you/code/northlight-portal";
// where the session works: a folder inside the repository, whose top the shell names as `root`
const SUB = `${ROOT}/apps/web`;
const LANES = "/home/you/.manut/lanes/northlight-portal";

const patch = (path: string, body: string[], head: string[] = []) => [`diff --git a/${path} b/${path}`, ...head, `--- a/${path}`, `+++ b/${path}`, ...body].join("\n") + "\n";
const file = (path: string, diff: string, state = "changed") => ({ path, state, from: null, note: null, diff });
// the canvas's checkout change: three lines of context, one removed and two added, from line 12 on both sides
const CHECKOUT = file(
  "src/checkout.tsx",
  patch("src/checkout.tsx", [
    "@@ -12,4 +12,5 @@",
    "   const total = invoice.items.reduce(sum, 0);",
    "-  return <PayByTransfer amount={total} />;",
    "+  const qr = promptPayQR(PAYEE_ID, total);",
    "+  return <PromptPayQR value={qr} />;",
    " }",
  ]),
);
// a hunk that starts at 10 in the file before and at 30 in the file now: the numbers a person sees on the right are not the old ones
const SHIFTED = file("src/shift.ts", patch("src/shift.ts", ["@@ -10,3 +30,3 @@", " keep();", "-old();", "+fresh();", " end();"]));
const NEW_FILE = file("src/promptpay.ts", patch("src/promptpay.ts", ["@@ -0,0 +1,2 @@", "+export const qr = 1;", "+export const id = 2;"], ["new file mode 100644"]), "new");

const OWN = {
  diff: { start: "abc123abc123", root: ROOT, files: [CHECKOUT, SHIFTED, NEW_FILE], more_files: 0 },
  review: {
    start: "abc123abc123",
    uncommitted: { files: [NEW_FILE], more_files: 0 },
    commits: [{ id: "3f2a1bcd9e01", subject: "Add the PromptPay QR", files: [CHECKOUT], more_files: 0, unread: false }],
    more_commits: 0,
  },
};
const LANE = {
  diff: { start: "abc123abc123", files: [CHECKOUT, SHIFTED], more_files: 0 },
  review: { start: "abc123abc123", uncommitted: { files: [], more_files: 0 }, commits: [], more_commits: 0 },
};

type Edited = { op: string; cwd?: string; editor?: string; file?: string; row?: number };
type Read = { op: string; dir: string; since: number };
const edits = (page: Page) => page.evaluate(() => ((window as unknown as { __manutSessionCalls?: Edited[] }).__manutSessionCalls ?? []).filter((c) => c.op === "editor"));
const reads = (page: Page) => page.evaluate(() => (window as unknown as { __manutFolderReads?: Read[] }).__manutFolderReads ?? []);

/** A Claude Code session started in `cwd`, running as a chat: with a branch for the folder it becomes a lane (its own worktree), with none it
 *  works in the developer's own folder. */
async function startIn(page: Page, cwd: string, first: string): Promise<string> {
  return page.evaluate(
    async ([dir, text]) => {
      const s = (window as any).__manutSessions;
      await s.loadAgents();
      const id = s.draft("claude");
      s.setDraft(id, { cwd: dir });
      await s.start(id, text);
      return id as string;
    },
    [cwd, first],
  );
}
const openSession = (page: Page, id: string) =>
  page.evaluate(async (i) => {
    const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: { openSession(id: string): void } } };
    store.getStore().actions.openSession(i);
  }, id);
const checkout = (page: Page) => page.locator('[data-testid="lane-diff-file"][data-path="src/checkout.tsx"]');
const shifted = (page: Page) => page.locator('[data-testid="lane-diff-file"][data-path="src/shift.ts"]');
const numbered = (scope: ReturnType<Page["locator"]>) => scope.getByTestId("lane-diff-open-line");
const mod = async (page: Page) => ((await page.evaluate(() => /Mac/.test(navigator.platform))) ? "Meta" : "Control");

/** The session open and the agent's stand-in done answering, so nothing it does later is mistaken for what a spec's own press did. */
async function ready(page: Page, id: string) {
  await openSession(page, id);
  await expect(page.getByTestId("lane-pane")).toBeVisible();
  await expect(page.getByTestId("session-status")).toHaveText("Ready");
}

test.describe("a session in the developer's own folder", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(
      ([root, sub, own]) => {
        localStorage.removeItem("manut.kit.projects");
        // no branch for the folder: nothing makes a lane of the session, which then works in the folder it was started in
        (window as any).__manutBranches = {};
        (window as any).__manutMockTaken = [];
        (window as any).__manutLaneFolder = { [root]: own, [sub]: own };
      },
      [ROOT, SUB, OWN] as const,
    );
    await page.goto("/");
  });

  test("has the Diff, read with git by when the session began, and the review's scopes", async ({ page }) => {
    const before = await page.evaluate(() => Math.floor(Date.now() / 1000));
    const id = await startIn(page, ROOT, "Add a PromptPay QR to the checkout.");
    const after = await page.evaluate(() => Math.floor(Date.now() / 1000));
    await ready(page, id);
    await expect(page.getByTestId("lane-diff-file")).toHaveCount(3);
    await expect(page.getByTestId("lane-diff-scope").getByRole("radio")).toHaveText(["All changes", "Not committed", "Commits"]);
    const first = (await reads(page))[0];
    expect(first).toMatchObject({ op: "diff", dir: ROOT });
    // when the session began, in seconds, and no other time: the shell takes the commit before it as the start
    expect(first.since).toBeGreaterThanOrEqual(before - 1);
    expect(first.since).toBeLessThanOrEqual(after + 1);
    // the review is read only once its scope is asked for, by the same start
    await page.getByTestId("lane-diff-scope").getByRole("radio", { name: "Not committed" }).click();
    await expect(page.getByTestId("lane-diff-file")).toHaveCount(1);
    await expect.poll(async () => (await reads(page)).filter((r) => r.op === "review").length).toBeGreaterThan(0);
    expect((await reads(page)).find((r) => r.op === "review")).toMatchObject({ dir: ROOT, since: first.since });
  });

  test("a commit's lines are plain numbers, since they are the file as it was when the commit was made", async ({ page }) => {
    const id = await startIn(page, ROOT, "Add a PromptPay QR to the checkout.");
    await ready(page, id);
    // the whole list is the folder as it is now: its numbers press
    await expect(numbered(checkout(page)).first()).toBeVisible();
    await page.getByTestId("lane-diff-scope").getByRole("radio", { name: "Commits" }).click();
    await expect(page.getByTestId("lane-diff-commit")).toHaveCount(1);
    await expect(checkout(page)).toHaveCount(1);
    await expect(checkout(page).locator(".dv-l.add")).toHaveCount(2);
    await expect(page.getByTestId("lane-diff-open-line")).toHaveCount(0);
    // looking opened nothing
    expect(await edits(page)).toEqual([]);
  });

  test("where the folder holds no repository the pane keeps what the chat says, and shows no reading error", async ({ page }) => {
    await page.evaluate(() => ((window as any).__manutLaneFolder = {}));
    const id = await startIn(page, ROOT, "Tidy the notes.");
    await ready(page, id);
    await expect(page.getByTestId("lane-diff-none")).toBeVisible();
    await expect(page.getByTestId("lane-diff-failed")).toHaveCount(0);
    // the folder was asked, and had nothing to read: not a failure
    expect((await reads(page))[0]).toMatchObject({ op: "diff", dir: ROOT });
    // no scopes without a read folder
    await expect(page.getByTestId("lane-diff-scope")).toHaveCount(0);
  });

  test("a review the folder cannot give is said to be unreadable, with Try again, and is not left reading", async ({ page }) => {
    // the list was read, but the folder has nothing to review for it (it stopped being a repository between the two reads)
    await page.evaluate(([root, own]) => ((window as any).__manutLaneFolder = { [root]: { diff: own.diff } }), [ROOT, OWN] as const);
    const id = await startIn(page, ROOT, "Add a PromptPay QR to the checkout.");
    await ready(page, id);
    await expect(page.getByTestId("lane-diff-file")).toHaveCount(3);
    await page.getByTestId("lane-diff-scope").getByRole("radio", { name: "Not committed" }).click();
    await expect(page.getByTestId("lane-diff-failed")).toBeVisible();
    await expect(page.getByTestId("lane-diff-retry")).toBeVisible();
    await expect(page.getByTestId("lane-diff-reading")).toHaveCount(0);
  });

  test("opens a file at the line of the number pressed, in the repository's top folder when the session works inside it", async ({ page }) => {
    const id = await startIn(page, SUB, "Add a PromptPay QR to the checkout.");
    await ready(page, id);
    await expect(page.getByTestId("lane-diff-file")).toHaveCount(3);
    // the second added line is 14 in the file now
    await numbered(checkout(page).locator(".dv-l.add").nth(1)).click();
    await expect.poll(() => edits(page)).toEqual([{ op: "editor", cwd: ROOT, editor: "vscode", file: "src/checkout.tsx", row: 14 }]);
    // the folder is the repository's top the shell named, not the folder the session works in
    expect((await edits(page))[0].cwd).not.toBe(SUB);
    await expect(page.getByTestId("lane-diff-open-failed")).toHaveCount(0);
  });

  test("a removed line opens where its text stood, and a number is the file's now and never the one it had before", async ({ page }) => {
    const id = await startIn(page, ROOT, "Rework the shift.");
    await ready(page, id);
    const sh = shifted(page);
    // the removed line shows the number it had (11) and its button says where it opens: the line written in its place
    const removed = numbered(sh.locator(".dv-l.del"));
    await expect(removed).toHaveText("11");
    await expect(removed).toHaveAttribute("aria-label", "Open src/shift.ts at line 31 in Visual Studio Code");
    await removed.click();
    await numbered(sh.locator(".dv-l.ctx").first()).click();
    await expect.poll(async () => (await edits(page)).map((e) => [e.file, e.row])).toEqual([["src/shift.ts", 31], ["src/shift.ts", 30]]);
  });

  test("side by side opens from the side that has the line now, and from the left cell of a removed line", async ({ page }) => {
    const id = await startIn(page, ROOT, "Rework the shift.");
    await ready(page, id);
    await page.getByTestId("lane-diff-layout").getByRole("radio", { name: "Side by side" }).click();
    const change = shifted(page).locator(".dv-sr", { has: page.locator(".dv-l.del") });
    await numbered(change.locator(".dv-l.del")).click();
    await numbered(change.locator(".dv-l.add")).click();
    await expect.poll(async () => (await edits(page)).map((e) => e.row)).toEqual([31, 31]);
    // one number opens for each line: a line of context has one button, not one on each side
    await expect(numbered(shifted(page).locator(".dv-sr").first())).toHaveCount(1);
  });

  test("says why a press opened nothing in the app's own words, and stops saying it once a press opens the file", async ({ page }) => {
    const id = await startIn(page, ROOT, "Add a PromptPay QR to the checkout.");
    await ready(page, id);
    await page.evaluate(() => ((window as any).__manutEditorFails = "the folder is not there: /home/you/secret"));
    await numbered(checkout(page).locator(".dv-l.add").first()).click();
    await expect(page.getByTestId("lane-diff-open-failed")).toHaveText("The folder is not there any more, so it was not opened.");
    await expect(page.getByText("/home/you/secret")).toHaveCount(0);
    await page.evaluate(() => ((window as any).__manutEditorFails = ""));
    await numbered(checkout(page).locator(".dv-l.add").first()).click();
    await expect(page.getByTestId("lane-diff-open-failed")).toHaveCount(0);
  });

  test("has no preview to start and no file to list, and says so as before", async ({ page }) => {
    const id = await startIn(page, ROOT, "Add a PromptPay QR to the checkout.");
    await ready(page, id);
    await page.getByTestId("lane-chip-preview").click();
    await expect(page.getByTestId("lane-view-preview")).toBeVisible();
    await expect(page.getByTestId("lane-preview-only")).toBeVisible();
    await expect(page.getByTestId("lane-preview-start")).toHaveCount(0);
  });
});

test("with no editor installed a number in the Diff is plain text", async ({ page }) => {
  await page.addInitScript(
    ([root, own]) => {
      localStorage.removeItem("manut.kit.projects");
      (window as any).__manutBranches = {};
      (window as any).__manutEditors = [];
      (window as any).__manutLaneFolder = { [root]: own };
    },
    [ROOT, OWN] as const,
  );
  await page.goto("/");
  const id = await startIn(page, ROOT, "Add a PromptPay QR to the checkout.");
  await ready(page, id);
  await expect(page.getByTestId("lane-diff-file")).toHaveCount(3);
  await expect(page.getByTestId("lane-diff-open-line")).toHaveCount(0);
  // the second added line is numbered 14 on its new side, and the number is plain text
  await expect(checkout(page).locator(".dv-l.add").nth(1).locator(".dv-n").last()).toHaveText("14");
});

test.describe("a lane", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(
      ([root, lane]) => {
        localStorage.removeItem("manut.kit.projects");
        (window as any).__manutBranches = { [root]: "main" };
        (window as any).__manutMockTaken = [];
        // `*` stands for lanes only: the developer's own folder is staged by itself
        (window as any).__manutLaneFolder = { "*": lane };
      },
      [ROOT, LANE] as const,
    );
    await page.goto("/");
  });

  test("opens a file at a line in the lane's own folder and never the developer's", async ({ page }) => {
    const id = await startIn(page, ROOT, "Add a PromptPay QR to the checkout.");
    await ready(page, id);
    await expect(page.getByTestId("lane-diff-file")).toHaveCount(2);
    await numbered(checkout(page).locator(".dv-l.add").first()).click();
    await expect.poll(() => edits(page)).toHaveLength(1);
    const [call] = await edits(page);
    expect(call).toMatchObject({ editor: "vscode", file: "src/checkout.tsx", row: 13 });
    expect(call.cwd!.startsWith(LANES)).toBe(true);
    expect(call.cwd).not.toBe(ROOT);
    // the lane's folder is read by the lane's own call, not the developer's
    expect(await reads(page)).toEqual([]);
  });

  test("offers Diff, Preview and Tests in its row's menu, which open the lane on the one pressed, even with the pane hidden", async ({ page }) => {
    const id = await startIn(page, ROOT, "Add a PromptPay QR to the checkout.");
    await openCode(page);
    const row = page.getByTestId(`lane-${id}`);
    await expect(row).toBeVisible();
    // the pane was hidden by the person's own button, and the lane is not the one in view
    await page.evaluate(() => localStorage.setItem("manut.lane.pane", JSON.stringify({ width: null, hidden: true, views: {} })));
    await row.click({ button: "right" });
    await expect(page.getByTestId("lane-show-diff")).toHaveText("Show the Diff");
    await expect(page.getByTestId("lane-show-preview")).toHaveText("Show the Preview");
    await expect(page.getByTestId("lane-show-tests")).toHaveText("Show the Tests");
    await page.getByTestId("lane-show-tests").click();
    await expect(page.getByTestId("lane-pane")).toBeVisible();
    await expect(page.getByTestId("lane-view-tests")).toBeVisible();
    await expect(page.getByTestId("lane-chip-tests")).toHaveAttribute("aria-pressed", "true");
    // another look from the same menu, now that the lane is in view
    await openCode(page);
    await row.click({ button: "right" });
    await page.getByTestId("lane-show-diff").click();
    await expect(page.getByTestId("lane-view-diff")).toBeVisible();
    await expect(page.getByTestId("lane-chip-diff")).toHaveAttribute("aria-pressed", "true");
  });

  test("offers them in the command palette with the open lane's actions, and only while a lane is open", async ({ page }) => {
    const id = await startIn(page, ROOT, "Add a PromptPay QR to the checkout.");
    await openCode(page);
    const key = await mod(page);
    // on the Code page, with no lane open in the main column, there is no pane to show them on
    await page.keyboard.press(`${key}+k`);
    await page.getByTestId("palette-input").fill("Show the");
    await expect(page.getByTestId("palette-row").filter({ hasText: /^Show the (Diff|Preview|Tests)/ })).toHaveCount(0);
    await page.keyboard.press("Escape");

    await page.evaluate(() => localStorage.setItem("manut.lane.pane", JSON.stringify({ width: null, hidden: true, views: {} })));
    await openSession(page, id);
    await expect(page.getByTestId("session-status")).toHaveText("Ready");
    await page.keyboard.press(`${key}+k`);
    await page.getByTestId("palette-input").fill("Show the");
    const rows = page.getByTestId("palette-row").filter({ hasText: /^Show the (Diff|Preview|Tests)/ });
    await expect(rows).toHaveCount(3);
    await page.getByTestId("palette-input").fill("Show the Preview");
    const preview = page.locator('[data-testid="palette-row"][data-row="do:lane-pane:preview"]');
    // the row names the key the person has for the pane's Preview chip, which does what the row does (ARIA writes Control, Alt, Shift and
    // Meta in that order, so the same chord reads Alt+Meta+P on a Mac and Control+Alt+P elsewhere)
    await expect(preview).toHaveAttribute("aria-keyshortcuts", key === "Meta" ? "Alt+Meta+P" : "Control+Alt+P");
    await preview.click();
    await expect(page.getByTestId("lane-pane")).toBeVisible();
    await expect(page.getByTestId("lane-chip-preview")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("lane-view-preview")).toBeVisible();
  });
});
