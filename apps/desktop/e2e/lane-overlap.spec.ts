// Browser E2E regression for UX E06 (#1120):
// - Surfaces shared changed paths across parallel lanes within one authorized repository,
//   ignoring identical relative paths in a different repository.
// - Explicitly marks missing/unobserved path data as unknown.
// - Shows advisory-only suggested inspection order in List and Board views without blocking or reordering work.
// - Verifies keyboard interaction, light + dark themes, zero overflow, and all 4 locales (en, ja, ko, zh).
// Set LANE_OVERLAP_SHOT=<abs_path> to save a full-window screenshot.
import { expect, test, type Page } from "@playwright/test";
import { openCode } from "./start";

const REPO_A = "/home/you/code/northlight-portal";
const REPO_B = "/home/you/code/other-portal";
const SHOT = process.env.LANE_OVERLAP_SHOT || "";

async function startIn(page: Page, root: string, first: string): Promise<string> {
  return page.evaluate(
    async ([r, text]) => {
      const s = (window as any).__manutSessions;
      await s.loadAgents();
      const id = s.draft("claude");
      s.setDraft(id, { cwd: r });
      await s.start(id, text);
      return id as string;
    },
    [root, first],
  );
}

const send = (page: Page, id: string, text: string) =>
  page.evaluate(([i, t]) => (window as any).__manutSessions.send(i, t), [id, text]);

const row = (page: Page, id: string) => page.getByTestId(`lane-${id}`);

async function seedOverlappingLanes(page: Page, theme: "dark" | "light" = "dark") {
  await page.emulateMedia({ colorScheme: theme });
  await page.addInitScript(
    ([repoA, repoB, t]) => {
      localStorage.removeItem("manut.kit.projects");
      localStorage.setItem("manut.theme", t as string);
      localStorage.setItem("manut.lang", "en");
      (window as any).__manutBranches = { [repoA as string]: "main", [repoB as string]: "main" };
      (window as any).__manutMockTaken = [];
    },
    [REPO_A, REPO_B, theme] as const,
  );
  await page.goto("/");

  // Two parallel lanes in REPO_A editing the same checkout file (`/kit pass` emits the same mock diff path)
  const laneA1 = await startIn(page, REPO_A, "Add PromptPay QR checkout");
  await send(page, laneA1, "/kit pass");
  const laneA2 = await startIn(page, REPO_A, "Adjust checkout rounding");
  await send(page, laneA2, "/kit fail");

  // Third lane in REPO_A with no observed file diff yet (marked unknown)
  const laneUnknown = await startIn(page, REPO_A, "Draft shipping notes");

  // Fourth lane in a DIFFERENT repo touching the exact same relative path (must be excluded)
  const laneOtherRepo = await startIn(page, REPO_B, "Other repo checkout");
  await send(page, laneOtherRepo, "/kit pass");

  await openCode(page);
  // Make sure REPO_A is the selected project on Code page
  const projPicker = page.getByTestId("kit-project");
  if (await projPicker.isVisible()) {
    await projPicker.selectOption(REPO_A);
  }
  await expect(row(page, laneA1)).toHaveAttribute("data-status", "checked", { timeout: 20_000 });
  await expect(row(page, laneA2)).toHaveAttribute("data-status", "tests_failed", { timeout: 20_000 });
  await expect(row(page, laneUnknown)).toBeVisible({ timeout: 20_000 });

  return { laneA1, laneA2, laneUnknown, laneOtherRepo };
}

test("flags shared paths in one repo, ignores another repo, marks missing paths unknown, and suggests inspection order in List and Board", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 860 });
  const { laneA1, laneA2, laneUnknown, laneOtherRepo } = await seedOverlappingLanes(page, "dark");

  const panel = page.getByTestId("lane-overlap-panel");
  await expect(panel).toBeVisible();
  await expect(panel).toHaveAttribute("data-advisory", "true");
  await expect(panel).toHaveAttribute("data-proven-conflict", "false");
  await expect(page.getByTestId("lane-overlap-advisory")).toContainText("Not a confirmed conflict");

  // Expand via keyboard Enter
  const toggle = page.getByTestId("lane-overlap-toggle");
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("lane-overlap-body")).toBeVisible();

  // Participating lanes and shared files from REPO_A appear; REPO_B's lane is strictly excluded
  await expect(page.getByTestId("lane-overlap-files")).toBeVisible();
  await expect(page.getByTestId(`lane-overlap-open-${laneA1}`)).toBeVisible();
  await expect(page.getByTestId(`lane-overlap-open-${laneA2}`)).toBeVisible();
  await expect(page.getByTestId(`lane-overlap-open-${laneOtherRepo}`)).toHaveCount(0);

  // Suggested inspection order is advisory-only (checked lane listed before failed lane)
  await expect(page.getByTestId("lane-overlap-order")).toBeVisible();
  await expect(page.getByTestId("lane-overlap-order-note")).toContainText("Advisory only");
  const steps = await page.getByTestId("lane-overlap-order").locator("li").evaluateAll((els) =>
    els.map((el) => el.getAttribute("data-testid")),
  );
  expect(steps).toEqual([`lane-overlap-step-${laneA1}`, `lane-overlap-step-${laneA2}`]);

  // Missing path data is explicitly labeled unknown
  await expect(page.getByTestId(`lane-overlap-unknown-${laneUnknown}`)).toBeVisible();

  if (SHOT) {
    await page.screenshot({ path: SHOT, fullPage: false });
  }

  // Board view also renders the advisory panel beside the existing columns without mutating work
  await page.getByTestId("lane-view-board").click();
  await expect(page.getByTestId("lane-board")).toBeVisible();
  await expect(panel).toBeVisible();

  // Clicking a participating lane opens it cleanly
  await page.getByTestId(`lane-overlap-open-${laneA1}`).click();
  await expect(page.getByTestId("composer")).toBeVisible({ timeout: 10_000 });

  const darkOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(darkOverflow).toBe(false);
});

test("renders localized advisory overlap panel cleanly in light theme and en, ja, ko, and zh", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 860 });
  await seedOverlappingLanes(page, "light");

  await page.getByTestId("lane-overlap-toggle").click();
  await expect(page.getByTestId("lane-overlap-body")).toBeVisible();

  const lightOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(lightOverflow).toBe(false);

  for (const lang of ["en", "ja", "ko", "zh"] as const) {
    await page.evaluate(async (l) => {
      const { setLang } = await import(/* @vite-ignore */ "/src/i18n/index.ts" as string);
      setLang(l);
    }, lang);
    const advisory = await page.getByTestId("lane-overlap-advisory").innerText();
    expect(advisory.trim().length, `advisory badge in ${lang}`).toBeGreaterThan(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(overflow, `overflow in ${lang}`).toBe(false);
  }
});
