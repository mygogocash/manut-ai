// K5 (item 398): automatic 5-check smoke test right after a key passes its test, three model levels
// (Save money / Recommended / Strongest), re-run button, plain-word statuses, and browser-side S3 canary check.
import { expect, test } from "@playwright/test";
import { openSettings } from "./start";

test("runs try-out right after save, switches all three levels, and supports re-run", async ({ page }) => {
  await page.goto("/");
  await openSettings(page, "ai");

  const input = page.getByTestId("one-key-box-input");
  await input.fill("sk-proj-k5good000000000000000000");
  await page.getByTestId("one-key-box-save").click();

  // Right after key passes its test, try-out runs automatically and lands on `ready`.
  await expect(page.getByTestId("bai-tryout-openai")).toHaveAttribute("data-status", "ready");
  await expect(page.getByTestId("bai-tryout-openai")).toContainText("Not a quality score");
  await expect(page.getByTestId("bai-tryout-checks-openai").locator("li")).toHaveCount(5);

  // Switch between Save money (gpt-6-luna), Recommended (gpt-6.1-terra), and Strongest (gpt-6.2-sol).
  await expect(page.getByTestId("bai-level-model-openai")).toContainText("gpt-6.1-terra");
  await page.getByTestId("bai-level-openai-save_money").click();
  await expect(page.getByTestId("bai-level-model-openai")).toContainText("gpt-6-luna");
  await page.getByTestId("bai-level-openai-strongest").click();
  await expect(page.getByTestId("bai-level-model-openai")).toContainText("gpt-6.2-sol");

  // Re-run button updates status cleanly when provider behaves as `draft_only`.
  await page.evaluate(() => {
    (window as unknown as { __manutTryoutStatus?: string }).__manutTryoutStatus = "draft_only";
  });
  await page.getByTestId("bai-tryout-run-openai").click();
  await expect(page.getByTestId("bai-tryout-openai")).toHaveAttribute("data-status", "draft_only");
  await expect(page.getByTestId("bai-tryout-status-openai")).toContainText("Drafts only");
});

test("canary test (S3): saved keys of every provider never appear in DOM or browser storage after save", async ({ page }) => {
  await page.goto("/");
  await openSettings(page, "ai");

  const canaries = [
    { key: "sk-proj-CANARY_OPENAI_888111222333", pick: null },
    { key: "sk-ant-CANARY_ANTHROPIC_8881112223", pick: null },
    { key: "AQ.CANARY_GEMINI_888111222333444", pick: null },
    { key: "sk-or-v1-CANARY_OPENROUTER_88811122", pick: null },
    { key: "sk-CANARY_DEEPSEEK_88811122233344", pick: "deepseek" },
  ];

  const input = page.getByTestId("one-key-box-input");
  for (const c of canaries) {
    await input.fill(c.key);
    if (c.pick) {
      await page.getByTestId(`one-key-pick-${c.pick}`).click();
    }
    await page.getByTestId("one-key-box-save").click();
    await expect(input).toHaveValue("");
  }

  // Verify try-out ran and check browser storage + entire rendered document text & HTML for any canary leak.
  await expect(page.getByTestId("bai-tryout-openai")).toHaveAttribute("data-status", "ready");
  const leaked = await page.evaluate((keys) => {
    const hay = [
      JSON.stringify(localStorage),
      JSON.stringify(sessionStorage),
      document.documentElement.innerHTML,
    ].join("\n");
    return keys.filter((k) => hay.includes(k));
  }, canaries.map((c) => c.key));
  expect(leaked).toEqual([]);
});
