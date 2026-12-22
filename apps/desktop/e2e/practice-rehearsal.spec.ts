// UX G02 (#1111): offline sample customer reply rehearsal from Welcome.
// Verifies that a curious user with no account, key, provider or network can reach an editable sample draft,
// edit, shorten, review, revise, simulate approval, cancel, reset and exit with Practice clearly labelled,
// recipient visible, real drafts/history/storage untouched, across keyboard, error recovery, 4 locales and both themes.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const PORT = Number(process.env.MANUT_PORT || 5307);
const origin = `http://127.0.0.1:${PORT}`;
const QUIET = { name: "manut.notify.quiet", value: "00:00-00:00" };
const FRESH = { cookies: [], origins: [{ origin, localStorage: [{ name: "manut.lang", value: "en" }, QUIET] }] };
const SHOTS = process.env.MANUT_SHOTS || "";

test.use({ storageState: FRESH });

async function openRehearsal(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("first-run")).toHaveAttribute("data-screen", "welcome");
  await page.getByTestId("frun-practice-rehearsal").click();
  await expect(page.getByTestId("first-run")).toHaveAttribute("data-screen", "rehearsal");
  await expect(page.getByTestId("practice-rehearsal")).toHaveAttribute("data-phase", "edit");
}

test("offline rehearsal works with no network or account: shorten, edit, review, revise, approve with honest Practice outcome, and zero external calls", async ({ page, context }) => {
  const requests: string[] = [];
  page.on("request", (req) => {
    const url = req.url();
    if (!url.startsWith(origin) && !url.startsWith("data:") && !url.startsWith("blob:")) requests.push(url);
  });

  await page.goto("/");
  await expect(page.getByTestId("first-run")).toHaveAttribute("data-screen", "welcome");
  // Pre-seed a real user draft so we can prove Practice Rehearsal never touches real drafts or history.
  await page.evaluate(() => localStorage.setItem("manut.draft.nam", "Keep my real draft"));
  const sessionCallsBefore = await page.evaluate(() => ((window as unknown as { __manutSessionCalls?: unknown[] }).__manutSessionCalls ?? []).length);

  // Go completely offline before entering the rehearsal.
  await context.setOffline(true);
  await page.getByTestId("frun-practice-rehearsal").click();
  const root = page.getByTestId("practice-rehearsal");
  await expect(root).toHaveAttribute("data-phase", "edit");
  await expect(page.getByRole("heading", { name: "Rehearse a customer reply", exact: true })).toBeFocused();
  await expect(root.getByTestId("practice-badge")).toHaveText("Practice");
  await expect(root.getByTestId("practice-recipient")).toContainText("Mali");
  await expect(root.getByTestId("practice-customer-msg")).toContainText("delivery");

  const input = root.getByTestId("practice-draft-input");
  const initialValue = await input.inputValue();
  expect(initialValue.length).toBeGreaterThan(20);

  // Shorten reduces length deterministically offline.
  await root.getByTestId("practice-shorten").click();
  const shortened = await input.inputValue();
  expect(shortened.length).toBeLessThan(initialValue.length);
  await expect(root.getByTestId("practice-live")).toHaveText("Draft shortened.");

  // Edit and move to Review, then test Escape returning to Edit with the edited text intact.
  const edited = "Hi Mali, your studio sample kit arrives Thursday afternoon, ahead of Friday.";
  await input.fill(edited);
  await root.getByTestId("practice-review").click();
  await expect(root).toHaveAttribute("data-phase", "review");
  await expect(root.getByTestId("practice-badge")).toHaveText("Practice");
  await expect(root.getByTestId("practice-recipient")).toContainText("Mali");
  await expect(root.getByTestId("practice-review-words")).toHaveText(edited);
  await expect(root.getByTestId("practice-revision")).toHaveText("Revision 2");

  // Escape in review phase goes back to edit without losing the draft and focuses the textarea.
  await page.keyboard.press("Escape");
  await expect(root).toHaveAttribute("data-phase", "edit");
  await expect(input).toHaveValue(edited);
  await expect(input).toBeFocused();

  // Review again and approve -> simulated completion states Practice and Nothing was sent.
  await root.getByTestId("practice-review").click();
  await root.getByTestId("practice-approve").click();
  await expect(root).toHaveAttribute("data-phase", "approved");
  await expect(root.getByTestId("practice-badge")).toHaveText("Practice");
  await expect(root.getByTestId("practice-recipient")).toContainText("Mali");
  await expect(root.getByTestId("practice-outcome-banner")).toContainText("Nothing was sent");
  await expect(root).not.toContainText(/sent the reply|delivered/i);
  await expect(root.getByTestId("practice-settled-words")).toHaveText(edited);

  // Exit returns cleanly to Welcome with focus restored to the trigger button, leaving storage and external calls untouched.
  await root.getByTestId("practice-exit-outcome").click();
  await expect(page.getByTestId("first-run")).toHaveAttribute("data-screen", "welcome");
  await expect(page.getByTestId("frun-practice-rehearsal")).toBeFocused();

  const storageAfter = await page.evaluate(() => ({ ...localStorage }));
  expect(storageAfter["manut.draft.nam"]).toBe("Keep my real draft");
  expect(storageAfter["manut.onboarded"]).toBeUndefined();
  expect(storageAfter["manut.firstRun.resume"]).toBeUndefined();
  expect(storageAfter["manut.shop"]).toBeUndefined();
  expect(storageAfter["__manutMockHistory"] ?? "{}").toBe("{}");
  expect(JSON.stringify(storageAfter)).not.toContain("Mali");
  expect(JSON.stringify(storageAfter)).not.toContain(edited);
  expect(requests).toEqual([]);
  const sessionCalls = await page.evaluate(
    (n) => ((window as unknown as { __manutSessionCalls?: unknown[] }).__manutSessionCalls ?? []).slice(n),
    sessionCallsBefore,
  );
  expect(sessionCalls).toEqual([]);
  await context.setOffline(false);
});

test("error recovery on empty and over-limit drafts, cancel, reset and Escape exit", async ({ page }) => {
  await openRehearsal(page);
  const root = page.getByTestId("practice-rehearsal");
  const input = root.getByTestId("practice-draft-input");

  // Empty draft refuses review with an inline error and keeps focus on the textarea.
  await input.fill("   ");
  await root.getByTestId("practice-review").click();
  await expect(root).toHaveAttribute("data-phase", "edit");
  await expect(root.getByTestId("practice-error")).toContainText("Write a short reply");
  await expect(input).toBeFocused();

  // Over-limit draft (501 chars) refuses review until trimmed back inside 500 chars.
  await input.fill("x".repeat(501));
  await expect(root.getByTestId("practice-error")).toContainText("500");
  await root.getByTestId("practice-review").click();
  await expect(root).toHaveAttribute("data-phase", "edit");

  // Recover, review, then cancel.
  await input.fill("Hi Mali, arriving Thursday afternoon.");
  await expect(root.getByTestId("practice-error")).toHaveCount(0);
  await root.getByTestId("practice-review").click();
  await expect(root).toHaveAttribute("data-phase", "review");
  await root.getByTestId("practice-cancel").click();
  await expect(root).toHaveAttribute("data-phase", "cancelled");
  await expect(root.getByTestId("practice-outcome-banner")).toContainText("Nothing was sent");

  // Reset returns to edit with the original sample draft at revision 1.
  await root.getByTestId("practice-reset").click();
  await expect(root).toHaveAttribute("data-phase", "edit");
  await expect(root.getByTestId("practice-revision")).toHaveText("Revision 1");
  await expect(input).toHaveValue(/Thursday afternoon/);
  await expect(input).toBeFocused();

  // Pressing Escape from edit exits back to Welcome and restores focus.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("first-run")).toHaveAttribute("data-screen", "welcome");
  await expect(page.getByTestId("frun-practice-rehearsal")).toBeFocused();
});

test("renders cleanly in all four supported locales (en, ja, ko, zh) with no em-dashes", async ({ page }) => {
  const cases = [
    ["en", "Try a sample reply", "Rehearse a customer reply", "Practice"],
    ["ja", "返信サンプルを試す", "お客様への返信を練習する", "練習"],
    ["ko", "샘플 답장 연습해 보기", "고객 답장 연습하기", "연습"],
    ["zh", "试练一条示例回复", "演练客户回复", "练习"],
  ] as const;
  for (const [lang, entry, title, badge] of cases) {
    await page.addInitScript((l) => localStorage.setItem("manut.lang", l), lang);
    await page.goto("/");
    const btn = page.getByTestId("frun-practice-rehearsal");
    await expect(btn).toHaveText(entry);
    await btn.click();
    const root = page.getByTestId("practice-rehearsal");
    await expect(root.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await expect(root.getByTestId("practice-badge")).toHaveText(badge);
    await expect(root.getByTestId("practice-recipient")).toContainText("Mali");
    await expect(root).not.toContainText("\u2014");
  }
});

test.describe("shots", () => {
  test.skip(!SHOTS, "MANUT_SHOTS unset");
  test.beforeAll(() => mkdirSync(SHOTS, { recursive: true }));
  for (const theme of ["light", "dark"] as const) {
    test(`practice-rehearsal-${theme}`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 820 });
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript((t) => localStorage.setItem("manut.theme", t), theme);
      await openRehearsal(page);
      const root = page.getByTestId("practice-rehearsal");
      await page.waitForTimeout(250);
      await page.screenshot({ path: join(SHOTS, `practice-rehearsal-edit-${theme}.png`), animations: "disabled" });
      await root.getByTestId("practice-shorten").click();
      await root.getByTestId("practice-review").click();
      await expect(root).toHaveAttribute("data-phase", "review");
      await page.waitForTimeout(250);
      await page.screenshot({ path: join(SHOTS, `practice-rehearsal-review-${theme}.png`), animations: "disabled" });
      await root.getByTestId("practice-approve").click();
      await expect(root).toHaveAttribute("data-phase", "approved");
      await page.waitForTimeout(250);
      await page.screenshot({ path: join(SHOTS, `practice-rehearsal-approved-${theme}.png`), animations: "disabled" });
    });
  }
});
