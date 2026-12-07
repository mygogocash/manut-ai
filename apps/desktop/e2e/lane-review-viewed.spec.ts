// Item 167h: Viewed follows a file's diff, including a read triggered by the stand-in agent continuing its work.
import { expect, test, type Page } from "@playwright/test";

const ROOT = "/home/you/code/northlight-portal";
const file = (path: string, value: string) => ({ path, state: "changed", from: null, note: null, diff: `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old\n+${value}\n` });
const STAGED = { diff: { start: "abc123abc123", files: [file("src/checkout.tsx", "first"), file("src/promptpay.ts", "same")], more_files: 0 } };

/** These are the pane specs' own helpers: a chat lane in the mock host, opened through the app's session store. */
async function startIn(page: Page, first: string): Promise<string> {
  return page.evaluate(async ([root, text]) => {
    const s = (window as any).__manutSessions;
    await s.loadAgents();
    const id = s.draft("claude");
    s.setDraft(id, { cwd: root });
    await s.start(id, text);
    return id as string;
  }, [ROOT, first]);
}
const openSession = (page: Page, id: string) => page.evaluate(async (i) => {
  const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: { openSession(id: string): void } } };
  store.getStore().actions.openSession(i);
}, id);
const send = (page: Page, id: string, text: string) => page.evaluate(([i, t]) => (window as any).__manutSessions.send(i, t), [id, text]);
const changed = (page: Page, path: string) => page.locator(`[data-testid="lane-diff-file"][data-path="${path}"]`);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(([root, staged]) => {
    localStorage.removeItem("manut.kit.projects");
    localStorage.removeItem("manut.pane.diff");
    (window as any).__manutBranches = { [root]: "main" };
    (window as any).__manutMockTaken = [];
    (window as any).__manutLaneFolder = { "*": staged };
  }, [ROOT, STAGED] as const);
  await page.goto("/");
});

test("a changed diff clears only its Viewed box and drops the count", async ({ page }) => {
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await openSession(page, id);
  await expect(page.getByTestId("lane-pane")).toBeVisible();
  await expect(page.getByTestId("lane-diff-file")).toHaveCount(2);
  await expect(page.getByTestId("session-status")).toHaveText("Ready");
  await changed(page, "src/checkout.tsx").getByRole("checkbox", { name: "Viewed" }).check();
  await changed(page, "src/promptpay.ts").getByRole("checkbox", { name: "Viewed" }).check();
  await expect(page.getByTestId("lane-diff-viewed-count")).toHaveText("2 of 2 viewed");
  // The next mock turn is only the hint to read again. The stand-in folder supplies the changed diff itself.
  await page.evaluate((replacement) => {
    (window as any).__manutLaneFolder["*"].diff.files[0] = replacement;
  }, file("src/checkout.tsx", "changed again"));
  await send(page, id, "/kit pass");
  await expect(changed(page, "src/checkout.tsx")).toContainText("changed again");
  await expect(changed(page, "src/checkout.tsx").getByRole("checkbox", { name: "Viewed" })).not.toBeChecked();
  await expect(changed(page, "src/promptpay.ts").getByRole("checkbox", { name: "Viewed" })).toBeChecked();
  await expect(page.getByTestId("lane-diff-viewed-count")).toHaveText("1 of 2 viewed");
  await expect(page.getByTestId("lane-diff-file")).toHaveCount(2);
  // A later read of the same diff leaves the mark alone.
  await expect(page.getByTestId("session-status")).toHaveAttribute("data-lane-status", "checked");
  await send(page, id, "/kit pass");
  await expect(page.getByTestId("session-status")).toHaveAttribute("data-lane-status", "checked");
  await expect(changed(page, "src/promptpay.ts").getByRole("checkbox", { name: "Viewed" })).toBeChecked();
  await expect(page.getByTestId("lane-diff-viewed-count")).toHaveText("1 of 2 viewed");
});
