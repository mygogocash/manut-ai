// Browser E2E regression for UX E03 (#1117):
// - Isolates saved test scripts across two repositories with identical script names and commands.
// - Opens a failing test at its validated source path via the shell editor boundary.
// - Drafts an editable bounded repair prompt and places it in the composer without auto-sending.
// - Rejects blocked commands cleanly.
// - Manual rerun shows waiting state (sending a terminal command alone is no pass), retains initial failure,
//   distinguishes verified retry pass on current revision, and labels superseded runs.
// - Checks keyboard use, dark + light themes, zero overflow, and all 4 locales (en, ja, ko, zh).
// Set TEST_REPAIR_SHOT=<abs_path> to save a full-window screenshot.
import { expect, test, type Page } from "@playwright/test";

const REPO_A = "/home/you/code/northlight-portal";
const REPO_B = "/home/you/code/other-portal";
const SHOT = process.env.TEST_REPAIR_SHOT || "";

async function openLaneWithFailure(page: Page, theme: "dark" | "light" = "dark"): Promise<string> {
  await page.emulateMedia({ colorScheme: theme });
  await page.addInitScript(
    ([repoA, repoB, t]) => {
      localStorage.removeItem("manut.kit.projects");
      localStorage.setItem("manut.theme", t as string);
      localStorage.setItem("manut.lang", "en");
      // Two repositories with identical script name and command text.
      localStorage.setItem(
        "manut.terminal.scripts",
        JSON.stringify([
          { id: "script-a", name: "Run tests", mode: "sequence", commands: ["pnpm test"], folder: { kind: "folder", path: repoA } },
          { id: "script-b", name: "Run tests", mode: "sequence", commands: ["pnpm test"], folder: { kind: "folder", path: repoB } },
        ]),
      );
      (window as any).__manutBranches = { [repoA as string]: "main" };
      (window as any).__manutMockTaken = [];
    },
    [REPO_A, REPO_B, theme] as const,
  );

  await page.goto("/");
  const laneId = await page.evaluate(async (root) => {
    const s = (window as any).__manutSessions;
    await s.loadAgents();
    const id = s.draft("claude");
    s.setDraft(id, { cwd: root });
    await s.start(id, "Add a PromptPay QR to the checkout.");
    await s.send(id, "/kit fail");
    const { getStore } = await import(/* @vite-ignore */ "/src/state/store.ts" as string);
    getStore().actions.openSession(id);
    return id as string;
  }, REPO_A);

  await page.getByTestId("lane-chip-tests").click();
  await expect(page.getByTestId("lane-tests-result")).toHaveAttribute("data-tone", "err", { timeout: 15_000 });
  return laneId;
}

test("isolates identical repo scripts, opens source, drafts editable prompt, and verifies manual rerun pass while retaining initial failure", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 860 });
  const laneId = await openLaneWithFailure(page, "dark");

  // Saved command bar shows lane name, initial failure verdict, and ONLY Repo A's script (never Repo B's identical script).
  await expect(page.getByTestId("test-repair-bar")).toBeVisible();
  await expect(page.getByTestId("test-repair-verdict")).toHaveAttribute("data-verdict", "initial_failure");
  await expect(page.getByTestId("test-repair-lane")).toContainText("kit/");
  const options = await page.getByTestId("test-repair-select").locator("option").evaluateAll((els) =>
    els.map((el) => (el as HTMLOptionElement).value),
  );
  expect(options).toEqual(["", "script-a"]);

  // Select Repo A's saved command and verify exact command text is shown.
  await page.getByTestId("test-repair-select").selectOption("script-a");
  await expect(page.getByTestId("test-repair-selected-cmd")).toContainText("pnpm test");

  // Open failing test at validated source path via shell editor boundary.
  const openBtn = page.getByTestId("test-repair-open-source").first();
  await expect(openBtn).toContainText("tests/promptpay.test.ts");
  await openBtn.click();
  await expect
    .poll(() =>
      page.evaluate(() => ((window as any).__manutSessionCalls ?? []).filter((c: any) => c.op === "editor").at(-1)),
    )
    .toMatchObject({ op: "editor", file: "tests/promptpay.test.ts" });

  // Draft bounded editable repair prompt, edit it, and put in composer without auto-sending.
  await page.getByTestId("test-repair-draft-trigger").first().click();
  const draftInput = page.getByTestId("test-repair-draft-input");
  await expect(draftInput).toBeVisible();
  const initialDraft = await draftInput.inputValue();
  expect(initialDraft).toContain("tests/promptpay.test.ts");
  await draftInput.fill(`${initialDraft}\nCheck currency formatting too.`);

  if (SHOT) {
    await page.screenshot({ path: SHOT, fullPage: false });
  }

  await page.getByTestId("test-repair-draft-apply").click();
  await expect(page.getByTestId("test-repair-draft-applied")).toBeVisible();
  await expect(page.getByTestId("composer")).toHaveValue(/Check currency formatting too\./);

  // Manual rerun dispatches trusted command to terminal -> shows waiting notice, NOT a pass!
  await page.getByTestId("test-repair-rerun").click();
  await expect(page.getByTestId("test-repair-waiting")).toBeVisible();
  await expect(page.getByTestId("test-repair-verdict")).toHaveAttribute("data-verdict", "waiting_rerun");

  // Verified live rerun pass on current revision -> distinguishes retry_passed, retains initial failure, labels superseded run.
  await page.evaluate((id) => (window as any).__manutSessions.send(id, "/kit pass"), laneId);
  await expect(page.getByTestId("lane-tests-result")).toHaveAttribute("data-tone", "ok", { timeout: 15_000 });
  await expect(page.getByTestId("test-repair-verdict")).toHaveAttribute("data-verdict", "retry_passed");
  await expect(page.getByTestId("test-repair-initial")).toBeVisible();
  await expect(page.getByTestId("test-repair-retry-pass")).toBeVisible();
  await expect(page.getByTestId("test-repair-superseded")).toBeVisible();

  // Zero horizontal overflow in dark theme.
  const darkOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(darkOverflow).toBe(false);
});

test("blocks refused commands, supports keyboard controls, and renders cleanly in light theme and all 4 locales", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 860 });
  await openLaneWithFailure(page, "light");

  // Trigger a shell-policy refusal when attempting to rerun the saved script.
  await page.evaluate(() => {
    (window as any).__manutScriptRefusal = "Codex";
  });
  const select = page.getByTestId("test-repair-select");
  await select.focus();
  await select.selectOption("script-a");
  await page.getByTestId("test-repair-rerun").focus();
  await page.keyboard.press("Enter");

  await expect(page.getByTestId("test-repair-error")).toBeVisible();
  await expect(page.getByTestId("test-repair-error")).toContainText("Codex");
  await expect(page.getByTestId("test-repair-waiting")).toHaveCount(0);

  // Zero horizontal overflow in light theme.
  const lightOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(lightOverflow).toBe(false);

  // Verify all 4 locales render non-empty localized controls with zero overflow.
  for (const lang of ["en", "ja", "ko", "zh"] as const) {
    await page.evaluate(async (l) => {
      const { setLang } = await import(/* @vite-ignore */ "/src/i18n/index.ts" as string);
      setLang(l);
    }, lang);
    await expect(page.getByTestId("test-repair-bar")).toBeVisible();
    const btnText = await page.getByTestId("test-repair-rerun").innerText();
    expect(btnText.trim().length, `rerun button text in ${lang}`).toBeGreaterThan(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(overflow, `overflow in ${lang}`).toBe(false);
  }
});
