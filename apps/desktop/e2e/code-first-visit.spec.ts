// Item 167j: the first Code visit stays on that page, and Skip all is kept on this Mac across a reload.
// Other specs start as returning people (playwright.config.ts); only this spec clears the Code visit's record.
import { expect, test } from "@playwright/test";
import { openCode, openSettings } from "./start";

test("the project card comes first; Skip all ends the visit for good, also after reload", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.removeItem("manut.code.visit"));
  await page.reload();
  await openCode(page);
  const visit = page.getByTestId("code-first-visit");
  await expect(visit).toHaveAttribute("data-step", "project");
  await expect(visit.getByRole("heading", { name: "A project", exact: true })).toBeVisible();
  await expect(visit.getByTestId("code-visit-folder")).toBeVisible();
  await expect(visit.getByTestId("code-visit-new")).toBeVisible();
  await expect(visit).toContainText("You can change this later in Settings");
  await expect(page.getByTestId("next-step")).toHaveCount(0);

  await visit.getByTestId("code-visit-skip-all").click();
  await expect(visit).toHaveCount(0);
  await expect(page.getByTestId("next-step")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("manut.code.visit"))).toBe("done");
  await page.reload();
  await openCode(page);
  await expect(page.getByTestId("code-first-visit")).toHaveCount(0);
  await expect(page.getByTestId("next-step")).toBeVisible();

  await openSettings(page, "code");
  for (const step of ["project", "agent", "dial"]) await expect(page.getByTestId(`code-choice-${step}`)).toBeVisible();
});

test("Skip advances through agent and dial in place, without starting a coding session", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.removeItem("manut.code.visit"));
  await page.reload();
  await openCode(page);
  const visit = page.getByTestId("code-first-visit");
  await visit.getByTestId("code-visit-skip").click();
  await expect(visit).toHaveAttribute("data-step", "agent");
  await expect(visit.getByRole("heading", { name: "The agent", exact: true })).toBeFocused();
  await expect(visit.getByTestId("code-visit-agent-pi")).toHaveCount(0);
  await expect(visit.getByTestId("code-visit-agent-omo")).toHaveCount(0);
  await visit.getByTestId("code-visit-skip").click();
  await expect(visit).toHaveAttribute("data-step", "dial");
  await expect(visit.getByTestId("code-visit-level-asks_every_time")).toHaveAttribute("aria-pressed", "true");
  await expect(visit).toContainText("Going live always asks, at every level.");
  await visit.getByTestId("code-visit-next").click();
  await expect(visit).toHaveCount(0);
  const calls = await page.evaluate(() => (window as unknown as { __manutSessionCalls?: { op: string }[] }).__manutSessionCalls ?? []);
  expect(calls.filter((c) => ["chat.start", "start", "project.new"].includes(c.op))).toEqual([]);
});
