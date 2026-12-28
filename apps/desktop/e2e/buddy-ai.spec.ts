// Settings › Manut's AI (items 304, 395, 396; docs/buddy-ai.md) in a browser, over the stand-in shell:
// the hosted allowance shows as coming soon, the one box detects prefixes locally, refuses bad keys without keeping
// them, keeps valid keys in the shell, empties the field immediately, and never leaves a key on the page.
import { expect, test } from "@playwright/test";
import { openSettings } from "./start";

const SHOT = process.env.BUDDY_AI_SHOT;
// Made-up keys of OpenAI's shape; no real key is ever in a test.
const KEY = "sk-proj-madeup-000000000000000000";
const BAD_KEY = "sk-proj-bad-000000000000000000000";

test("a pasted key is detected locally, consented, kept by the shell, tested, and never left on the page", async ({ page }) => {
  await page.goto("/");
  await openSettings(page, "ai");
  const view = page.getByTestId("buddy-ai-page");
  await expect(view).toBeVisible();
  await expect(page.getByTestId("bai-hosted-soon")).toHaveText("Coming soon");
  await expect(page.getByTestId("bai-kept-openai")).toHaveText("No key yet");
  await expect(page.getByTestId("one-key-box-note")).toHaveText("Use a key from your own account.");

  const field = page.getByTestId("one-key-box-input");
  await expect(field).toHaveAttribute("type", "password");

  // Refused key is not kept and field is emptied immediately.
  await field.fill(BAD_KEY);
  await expect(page.getByTestId("one-key-box-detected")).toContainText("OpenAI");
  await expect(page.getByTestId("one-key-consent")).toBeVisible();
  await page.getByTestId("one-key-box-save").click();
  await expect(page.getByTestId("one-key-box-status")).toContainText("refused this key");
  await expect(page.getByTestId("bai-kept-openai")).toHaveText("No key yet");
  await expect(field).toHaveValue("");

  // Valid key is kept and tested; consent was already recorded so button says Save key.
  await field.fill(KEY);
  await page.getByTestId("one-key-box-save").click();
  await expect(page.getByTestId("one-key-box-status")).toHaveText("The key works. Manut can answer through OpenAI.");
  await expect(page.getByTestId("bai-kept-openai")).toHaveText("Key saved");
  await expect(field).toHaveValue("");
  await page.getByTestId("bai-test-openai").click();
  await expect(page.getByTestId("bai-note-openai")).toHaveText("The key works. Manut can answer through OpenAI.");

  // The choice is kept, the key is not.
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(stored).toContain('{\\"runtime\\":\\"own\\",\\"provider\\":\\"openai\\"}');
  expect(stored).not.toContain(KEY);
  expect(await page.content()).not.toContain(KEY);
  if (SHOT) await view.screenshot({ path: SHOT });
});

test("per-key usage limits show the honest label, provider limit link, and save custom caps (item 395)", async ({ page }) => {
  await page.goto("/");
  await openSettings(page, "ai");
  await page.getByTestId("one-key-box-input").fill(KEY);
  await page.getByTestId("one-key-box-save").click();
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
