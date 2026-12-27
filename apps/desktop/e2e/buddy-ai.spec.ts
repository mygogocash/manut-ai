// Settings › Manut's AI (item 304, docs/buddy-ai.md) in a browser, over the stand-in shell: the hosted allowance shows as
// coming soon, a made-up key of the wrong shape is refused, one of the right shape is kept and tested, the field is emptied
// once the shell has it, and nothing the page keeps holds the key. BUDDY_AI_SHOT=<file> keeps a picture of the page.
import { expect, test } from "@playwright/test";
import { openSettings } from "./start";

const SHOT = process.env.BUDDY_AI_SHOT;
// made up, and of OpenAI's shape; no real key is ever in a test
const KEY = "sk-made-up-0000000000000000000000";

test("a pasted key is kept by the shell, tested, and never left on the page", async ({ page }) => {
  await page.goto("/");
  // Settings is in the account menu under the person's name since item 323, not one press on the sidebar
  await openSettings(page, "ai");
  const view = page.getByTestId("buddy-ai-page");
  await expect(view).toBeVisible();
  await expect(page.getByTestId("bai-hosted-soon")).toHaveText("Coming soon");
  await expect(page.getByTestId("bai-kept-openai")).toHaveText("No key yet");

  const field = page.getByTestId("bai-draft-openai");
  await expect(field).toHaveAttribute("type", "password");
  await field.fill("hello");
  await page.getByTestId("bai-save-openai").click();
  await expect(page.getByTestId("bai-note-openai")).toContainText("OpenAI did not accept this key");
  await expect(field).toHaveValue("");

  await field.fill(KEY);
  await page.getByTestId("bai-save-openai").click();
  // a save tests the key at once: a good one says it is kept
  await expect(page.getByTestId("bai-note-openai")).toHaveText("Saved in this computer's keychain.");
  await expect(page.getByTestId("bai-kept-openai")).toHaveText("Key saved");
  await expect(field).toHaveValue("");
  await page.getByTestId("bai-test-openai").click();
  await expect(page.getByTestId("bai-note-openai")).toHaveText("The key works. Manut can answer through OpenAI.");

  // the choice is kept, the key is not
  await page.getByTestId("bai-road").getByText("Your own AI key").click();
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(stored).toContain('{\\"runtime\\":\\"own\\",\\"provider\\":\\"openai\\"}');
  expect(stored).not.toContain(KEY);
  expect(await page.content()).not.toContain(KEY);
  if (SHOT) await view.screenshot({ path: SHOT });
});

test("per-key usage limits show the honest label, provider limit link, and save custom caps (item 395)", async ({ page }) => {
  await page.goto("/");
  await openSettings(page, "ai");
  await page.getByTestId("bai-draft-openai").fill(KEY);
  await page.getByTestId("bai-save-openai").click();
  await expect(page.getByTestId("bai-kept-openai")).toHaveText("Key saved");

  const limits = page.getByTestId("bai-limits-openai");
  await expect(limits).toBeVisible();
  await expect(page.getByTestId("bai-limit-honest-openai")).toContainText("Counts only what Manut used");
  await expect(page.getByTestId("bai-limit-page-openai")).toBeVisible();

  await page.getByTestId("bai-limit-mode-openai").getByText("Custom cap").click();
  await page.getByTestId("bai-limit-day-openai").fill("1500");
  await page.getByTestId("bai-limit-save-openai").click();
  await expect(page.getByTestId("bai-note-openai")).toHaveText("Usage limit saved.");

  // Reopen Settings to verify the custom cap persisted rather than reading a stale save note.
  await page.keyboard.press("Escape");
  await openSettings(page, "ai");
  await expect(page.getByTestId("bai-limit-day-openai")).toHaveValue("1500");
});
