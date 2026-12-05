// Settings › Workflows (item 77b) in a browser, against the stand-in shell: the workflow files the mock folder holds
// (`window.__manutMockWorkflows`), the switch off at first, Run now starting a lane that takes each step in order from the
// stand-in coding agent (src/sessions/host.ts), the history saying it is done, the lane in the Code page's Lanes band, and the
// command palette's "Run workflow: <name>", which presses the page's own Run now and is offered only while Workflows is on.
// Item 91: a workflow runs only once the person allowed it from the card that shows every step, and a file changed since starts
// nothing and says so.
// Item 235: what was allowed is the shell's (the stand-in keeps it in `__manutMockWorkflows.allowed`); an allowance found in the
// page's web storage allows nothing, is dropped, and the person is told once.
import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { openCode, settingsFromMenu } from "./start";
import { usePlatform } from "./term-find-helpers";

const ROOT = "/home/you/code/baanmali-preorder";
/** The nightly workflow's file, exactly as `beforeEach` puts it in the stand-in folder. */
const NIGHTLY = JSON.stringify({ name: "Nightly tests", project: ROOT, agent: "claude", steps: ["Run the tests.", "Tidy the README."], schedule: { kind: "daily", at: "02:00" } });

test.beforeEach(async ({ page }) => {
  await usePlatform(page);
  await page.addInitScript(
    ({ root, nightly }) => {
      for (const k of ["manut.workflows", "manut.workflows.runs", "manut.workflows.clock", "manut.workflows.seen", "manut.kit.projects", "manut.workflows.hooks"]) localStorage.removeItem(k);
      (window as any).__manutBranches = { [root]: "main" };
      (window as any).__manutMockWorkflows = {
        path: "/home/you/.manut/workflows",
        state: "ok",
        reads: 0,
        files: [
          { name: "nightly.json", text: nightly },
          { name: "broken.json", text: "{" },
        ],
      };
    },
    { root: ROOT, nightly: NIGHTLY },
  );
  await page.goto("/");
});

async function openWorkflows(page: Page) {
  await settingsFromMenu(page);
  await page.getByTestId("settings-nav-workflows").click();
  await expect(page.getByTestId("workflows-page")).toBeVisible();
}

/** What the lane a workflow started was sent, in order, as its chat shows it. */
const laneSaid = (page: Page) =>
  page.evaluate(async () => {
    const s = (window as any).__manutSessions;
    const row = s.getState().list.find((r: { workflow?: string }) => r.workflow);
    if (!row) return null;
    const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { getState(): { chats: Record<string, { items: { kind: string; text?: string }[] }> } } };
    const items = store.getStore().getState().chats[s.chatKey(row.id)]?.items ?? [];
    return { id: row.id as string, title: row.title as string, said: items.filter((i) => i.kind === "user").map((i) => i.text) };
  });

test("off at first; turned on, Run now starts a lane that takes each step in order, and the history says it is done", async ({ page }) => {
  await openWorkflows(page);
  const on = page.getByTestId("workflows-on");
  await expect(on).toHaveAttribute("aria-checked", "false");
  const card = page.getByTestId("workflow").filter({ hasText: "Nightly tests" });
  await expect(card).toContainText("Claude Code · baanmali-preorder · 2 steps");
  await expect(card.getByTestId("workflow-run-now")).toBeDisabled();
  // a file that is not a workflow is listed with why, and left as it is
  await expect(page.getByTestId("workflow-bad")).toContainText("broken.json");
  await expect(page.getByTestId("workflow-bad")).toContainText("It is not valid JSON.");
  await expect(page.getByTestId("workflows-careful")).toContainText("Kit asks before every change in it, whatever the project's dial says");

  await on.click();
  await expect(on).toHaveAttribute("aria-checked", "true");
  await expect(card.getByTestId("workflow-when")).toContainText("Every day at 02:00 · Next:");
  // not allowed yet: its steps are open, every one in full, with the project, and Run now waits for Allow
  await expect(card.getByTestId("workflow-standing")).toHaveText("Not allowed to run yet. Read its steps under Steps and project, then allow it.");
  await expect(card.getByTestId("workflow-run-now")).toBeDisabled();
  await expect(card.getByTestId("workflow-step")).toHaveText(["Run the tests.", "Tidy the README."]);
  await expect(card.getByTestId("workflow-project")).toHaveText(ROOT);
  await card.getByTestId("workflow-allow").click();
  await expect(card.getByTestId("workflow-standing")).toHaveCount(0);
  await expect(card.getByTestId("workflow-run-now")).toBeEnabled();
  await card.getByTestId("workflow-run-now").click();
  // step by step, then done
  await expect(card.getByTestId("workflow-run").first()).toHaveAttribute("data-state", "done", { timeout: 15_000 });
  await expect(card.getByTestId("workflow-run").first()).toContainText("Done · step 2 of 2");
  const lane = await laneSaid(page);
  expect(lane?.title).toBe("Nightly tests");
  expect(lane?.said).toEqual(["Run the tests.", "Tidy the README."]);
  // the person's settings page stayed where it was: the lane did not open in front of them
  await expect(page.getByTestId("workflows-page")).toBeVisible();

  // a step changed in the file since: Run now starts nothing, the card says so and the history keeps the skipped run
  await page.evaluate(() => {
    const f = (window as any).__manutMockWorkflows.files[0];
    f.text = f.text.replace("Tidy the README.", "Push to main.");
  });
  await card.getByTestId("workflow-run-now").click();
  await expect(card.getByTestId("workflow-standing")).toHaveText("This workflow's file changed. Look at it again.");
  await expect(card.getByTestId("workflow-run").first()).toHaveAttribute("data-state", "skipped");
  await expect(card.getByTestId("workflow-run").first()).toContainText("Skipped · This workflow's file changed. Look at it again.");
  await expect(card.getByTestId("workflow-step")).toHaveText(["Run the tests.", "Push to main."]);
  await expect(card.getByTestId("workflow-run-now")).toBeDisabled();
  expect(await page.evaluate(() => (window as any).__manutSessions.getState().list.filter((r: { workflow?: string }) => r.workflow).length)).toBe(1);

  // the lane is listed where every lane is (the side menu is behind the Settings window since item 326: the window is closed first)
  await page.getByTestId("settings-close").click();
  await openCode(page);
  await expect(page.getByTestId(`lane-${lane!.id}`)).toBeVisible();
});

test("the palette offers Run workflow only while Workflows is on and for a workflow the person allowed, and presses the page's Run now", async ({ page }) => {
  // it turns Workflows on, allows one, and runs it to the end: on a loaded CI runner that has taken over 30 seconds (26 Nov)
  test.setTimeout(60_000);
  const key = (await page.evaluate(() => /Mac/.test(navigator.platform))) ? "Meta" : "Control";
  await page.keyboard.press(`${key}+k`);
  await page.getByTestId("palette-input").fill("run workflow");
  await expect(page.locator('[data-row^="do:workflow:"]')).toHaveCount(0);
  await page.keyboard.press("Escape");

  await openWorkflows(page);
  await page.getByTestId("workflows-on").click();
  // on, but not allowed yet: still not offered
  await page.keyboard.press(`${key}+k`);
  await page.getByTestId("palette-input").fill("run workflow");
  await expect(page.locator('[data-row^="do:workflow:"]')).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByTestId("workflow").filter({ hasText: "Nightly tests" }).getByTestId("workflow-allow").click();
  await page.keyboard.press(`${key}+k`);
  await page.getByTestId("palette-input").fill("run workflow");
  const row = page.locator('[data-row="do:workflow:nightly.json"]');
  await expect(row).toHaveText("Run workflow: Nightly tests");
  await row.click();
  await expect(page.getByTestId("palette")).toHaveCount(0);
  // the page with the button it pressed, and the run it started
  await expect(page.getByTestId("workflows-page")).toBeVisible();
  await expect(page.getByTestId("workflow-run").first()).toHaveAttribute("data-state", "done", { timeout: 15_000 });
  expect((await laneSaid(page))?.said).toEqual(["Run the tests.", "Tidy the README."]);
});

test("an allowance found in the page's web storage allows nothing: it is dropped, and the person is told once to allow again (item 235)", async ({ page }) => {
  // exactly what the page kept before item 235 for this file as it is, written once into web storage before the app starts, as
  // an app from before this item, or any script in the page, could have
  const digest = createHash("sha256").update(NIGHTLY).digest("hex");
  await page.addInitScript(
    ({ root, digest }) => {
      if (sessionStorage.getItem("planted")) return;
      sessionStorage.setItem("planted", "1");
      localStorage.setItem("manut.workflows.allowed", JSON.stringify({ "nightly.json": { digest, project: root, at: 1 } }));
    },
    { root: ROOT, digest },
  );
  await page.reload();
  await openWorkflows(page);
  await page.getByTestId("workflows-on").click();
  const card = page.getByTestId("workflow").filter({ hasText: "Nightly tests" });
  const notice = page.getByTestId("workflows-ask-again");
  await expect(notice).toContainText(
    "Manut AI now keeps what you allow where only the app itself can write it. The workflows you allowed before are not allowed yet: read each one's steps under Steps and project, then allow it again.",
  );
  await expect(notice.getByTestId("workflows-ask-again-ok")).toHaveText("OK");
  await expect(card.getByTestId("workflow-standing")).toHaveText("Not allowed to run yet. Read its steps under Steps and project, then allow it.");
  await expect(card.getByTestId("workflow-run-now")).toBeDisabled();
  expect(await page.evaluate(() => localStorage.getItem("manut.workflows.allowed"))).toBeNull();
  await page.getByTestId("workflows-page").screenshot({ path: test.info().outputPath("ask-again.png") });

  // told once: OK, and after the app starts again it is not said again, and still nothing is allowed
  await notice.getByTestId("workflows-ask-again-ok").click();
  await expect(notice).toHaveCount(0);
  await page.reload();
  await openWorkflows(page);
  await expect(page.getByTestId("workflow").filter({ hasText: "Nightly tests" })).toHaveAttribute("data-standing", "not_allowed");
  await expect(page.getByTestId("workflows-ask-again")).toHaveCount(0);

  // allowed again from the card, the shell keeps it, and the page's web storage holds nothing
  await page.getByTestId("workflows-on").click();
  await card.getByTestId("workflow-allow").click();
  await expect(card).toHaveAttribute("data-standing", "allowed");
  await expect(card.getByTestId("workflow-run-now")).toBeEnabled();
  expect(await page.evaluate(() => (window as any).__manutMockWorkflows.allowed["nightly.json"].digest)).toBe(digest);
  expect(await page.evaluate(() => localStorage.getItem("manut.workflows.allowed"))).toBeNull();
});

test("a run whose project folder was swapped for a link as its lane was made starts nothing, and says so (item 235)", async ({ page }) => {
  await openWorkflows(page);
  await page.getByTestId("workflows-on").click();
  const card = page.getByTestId("workflow").filter({ hasText: "Nightly tests" });
  await card.getByTestId("workflow-allow").click();
  // the stand-in shell finds the project's folder is a link now, once git has made the lane's folder
  await page.evaluate((root) => ((window as any).__manutSwapped = [root]), ROOT);
  await card.getByTestId("workflow-run-now").click();
  const why = "Its project folder was replaced by a link while its lane was being made, so nothing ran. Check that the folder is the one you allowed.";
  await expect(card.getByTestId("workflow-refused")).toHaveText(why);
  await expect(card.getByTestId("workflow-run").first()).toHaveAttribute("data-state", "skipped");
  await expect(card.getByTestId("workflow-run").first()).toContainText(`Skipped · ${why}`);
  expect(await laneSaid(page)).toBeNull();
  await card.screenshot({ path: test.info().outputPath("swapped.png") });
});

test("a workflow whose file names a webhook says what starts it, its address needs the relay link, and an address whose workflow is gone can still be stopped (item 109)", async ({ page }) => {
  await page.evaluate((root) => {
    (window as any).__manutMockWorkflows.files.push({
      name: "pr.json",
      text: JSON.stringify({ name: "Review new pull requests", project: root, agent: "claude", steps: ["Review the newest pull request."], webhook: "github.pull_request.opened" }),
    });
    // an address left from a workflow file that is no longer in the folder
    localStorage.setItem("manut.workflows.hooks", JSON.stringify({ ["G".repeat(42) + "w"]: { file: "gone.json", event: "github.pull_request.opened", at: 1, kept: true } }));
  }, ROOT);
  await openWorkflows(page);
  const card = page.getByTestId("workflow").filter({ hasText: "Review new pull requests" });
  // the trigger is part of what is read before Allow
  await expect(card.getByTestId("workflow-trigger")).toHaveText("Starts when a pull request opens on GitHub.");
  const hook = card.getByTestId("workflow-hook");
  await expect(hook).toBeVisible();
  // in the browser no relay link is up, so the card says where to turn it on, and no address can be made yet
  await expect(hook.getByTestId("workflow-hook-status")).toContainText("turn on Reach this Mac from your phone in Sharing and access.");
  await expect(hook.getByTestId("workflow-hook-make")).toBeDisabled();
  // item 274: the link for webhooks only is offered too, and opens its sheet before anything is turned on
  await hook.getByTestId("workflow-hook-only").click();
  await expect(hook.getByTestId("workflow-hook-only-sheet")).toContainText("No phone can reach this Mac over it");
  await hook.getByTestId("workflow-hook-only-cancel").click();
  await expect(hook.getByTestId("workflow-hook-only-sheet")).toHaveCount(0);
  await card.getByTestId("workflow-allow").click();
  await expect(card).toHaveAttribute("data-standing", "allowed");
  await expect(hook.getByTestId("workflow-hook-make")).toBeDisabled();
  await card.screenshot({ path: test.info().outputPath("webhook-card.png") });
  // a workflow with no webhook has no address at all
  await expect(page.getByTestId("workflow").filter({ hasText: "Nightly tests" }).getByTestId("workflow-hook")).toHaveCount(0);
  // the address whose workflow is gone is listed, and Stop forgets it
  const orphan = page.getByTestId("workflow-hook-orphan");
  await expect(orphan).toContainText("gone.json");
  await orphan.getByTestId("workflow-hook-orphan-stop").click();
  await expect(orphan).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("manut.workflows.hooks"))).toBe("{}");
});
