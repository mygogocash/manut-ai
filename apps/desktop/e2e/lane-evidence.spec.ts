// Review evidence in an expanded lane row and local vs CI separation on compact rows (UX E01, #1116).
// Stages folder reads (`__manutLaneFolder`) and GitHub readiness reads (`__manutTasks`) through the mock hosts.
// MANUT_SHOTS=<dir> captures Verified and Not verified states in both light and dark themes.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { openCode } from "./start";

const ROOT = "/home/you/code/northlight-portal";
const REPO = "you/northlight-portal";
const SHOTS = process.env.MANUT_SHOTS || "";
const LANE_ROW_PX = 40;

const HEAD_A = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const HEAD_B = "9876543210fedcba9876543210fedcba98765432";
const BRANCH_QR = "kit/add-promptpay-qr-checkout";
const BRANCH_XERO = "kit/fix-invoice-sync-xero";

const PULL_QR = {
  number: 42,
  title: "Add a PromptPay QR to the checkout",
  state: "open",
  url: `https://github.com/${REPO}/pull/42`,
  labels: [],
  author: "alice",
  created: 1_700_000_000,
  updated: 1_700_001_000,
  head: BRANCH_QR,
  same: true,
  from: REPO,
  review: "approved",
  conflict: false,
  base: "main",
  checks: { passed: 3, failed: 0, pending: 0, total: 3 },
};

const PULL_XERO = {
  number: 43,
  title: "Fix invoice sync with Xero",
  state: "open",
  url: `https://github.com/${REPO}/pull/43`,
  labels: [],
  author: "alice",
  created: 1_700_000_000,
  updated: 1_700_001_000,
  head: BRANCH_XERO,
  same: true,
  from: REPO,
  review: "required",
  conflict: false,
  base: "main",
  checks: { passed: 2, failed: 0, pending: 0, total: 2 },
};

const READY_VERIFIED = {
  state: "open",
  draft: false,
  head: HEAD_A,
  updated: "2026-12-20T10:00:00Z",
  mergeable: "MERGEABLE",
  status: "CLEAN",
  review: "approved",
  checks: { passed: 3, failed: 0, pending: 0, total: 3 },
};

const READY_PRIOR_HEAD = {
  state: "open",
  draft: false,
  head: HEAD_B,
  updated: "2026-12-20T09:50:00Z",
  mergeable: "MERGEABLE",
  status: "CLEAN",
  review: "required",
  checks: { passed: 2, failed: 0, pending: 0, total: 2 },
};

const GH_ACCOUNTS = {
  installed: true,
  accounts: [{ host: "github.com", login: "alice", active: true, state: "success", scopes: ["repo"] }],
};

async function startIn(page: Page, first: string): Promise<string> {
  return page.evaluate(
    async ([root, text]) => {
      const s = (window as any).__manutSessions;
      await s.loadAgents();
      const id = s.draft("claude");
      s.setDraft(id, { cwd: root });
      await s.start(id, text);
      return id as string;
    },
    [ROOT, first],
  );
}

const send = (page: Page, id: string, text: string) =>
  page.evaluate(([i, t]) => (window as any).__manutSessions.send(i, t), [id, text]);

const row = (page: Page, id: string) => page.getByTestId(`lane-${id}`);

async function setupLanes(page: Page, theme: "dark" | "light" = "dark") {
  await page.emulateMedia({ colorScheme: theme });
  await page.addInitScript(
    ([root, repo, pulls, readyQr, readyXero, gh, headA, t]) => {
      localStorage.removeItem("manut.kit.projects");
      localStorage.setItem("manut.theme", t as string);
      (window as any).__manutBranches = { [root as string]: "main" };
      (window as any).__manutMockTaken = [];
      (window as any).__manutLaneFolder = {
        "*": {
          remote: { upstream: "origin/kit/branch", ahead: 0, behind: 0, head: headA, clean: true },
        },
      };
      (window as any).__manutTasks = {
        remotes: { [root as string]: { source: "github", repo } },
        boards: { [`github:${repo}`]: pulls },
        ready: {
          [`github:${repo}:42`]: readyQr,
          [`github:${repo}:43`]: readyXero,
        },
        gh,
      };
    },
    [ROOT, REPO, [PULL_QR, PULL_XERO], READY_VERIFIED, READY_PRIOR_HEAD, GH_ACCOUNTS, HEAD_A, theme] as const,
  );
  await page.goto("/");

  // Verified lane (local checked + PR #42 green on matching HEAD_A)
  const verified = await startIn(page, "Add a PromptPay QR to the checkout.");
  await send(page, verified, "/kit pass");

  // Mismatched head lane (local checked on HEAD_A, PR #43 green on older HEAD_B)
  const mismatched = await startIn(page, "Fix invoice sync with Xero");
  await send(page, mismatched, "/kit pass");

  // Local-only checked lane (no PR)
  const localOnly = await startIn(page, "Thai date format");
  await send(page, localOnly, "/kit pass");

  await openCode(page);
  await expect(row(page, verified)).toHaveAttribute("data-status", "checked", { timeout: 20_000 });
  await expect(row(page, mismatched)).toHaveAttribute("data-status", "checked", { timeout: 20_000 });
  await expect(row(page, localOnly)).toHaveAttribute("data-status", "checked", { timeout: 20_000 });
  return { verified, mismatched, localOnly };
}

test("compact rows separate CI list-read checks (tone seen, no checkmark) from local checks (tone ok)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { verified, localOnly } = await setupLanes(page);

  // Compact rows keep their 40px height and do not mount LaneEvidence until expanded
  for (const id of [verified, localOnly]) {
    const box = (await row(page, id).getByTestId("lane-row").boundingBox())!;
    expect(box.height).toBeLessThanOrEqual(LANE_ROW_PX);
    await expect(row(page, id).getByTestId("lane-evidence")).toHaveCount(0);
  }

  // PR lane: list-read green CI never gets tone "ok", uses muted "seen" with no checkmark glyph
  const ciCheck = row(page, verified).getByTestId("lane-checks");
  await expect(ciCheck).toHaveAttribute("data-tone", "seen");
  await expect(ciCheck).toHaveAttribute("data-source", "ci");
  await expect(ciCheck).toHaveText("CI");
  await expect(ciCheck).toHaveAttribute("title", /CI checks from list read/);

  // Local-only checked lane: live run with zero unsaved buffers gets tone "ok" and source "local"
  const localCheck = row(page, localOnly).getByTestId("lane-checks");
  await expect(localCheck).toHaveAttribute("data-tone", "ok");
  await expect(localCheck).toHaveAttribute("data-source", "local");
  await expect(localCheck).toHaveText("✓");
  await expect(localCheck).toHaveAttribute("title", /Local checks:/);
});

test("expanding details shows Verified when all proofs match and Not verified with reasons when CI is on a prior revision, plus Check again recovery", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { verified, mismatched } = await setupLanes(page);

  // Expand Verified lane
  await row(page, verified).getByTestId("lane-expand").click();
  const evOk = row(page, verified).getByTestId("lane-evidence");
  await expect(evOk).toHaveAttribute("data-verified", "true");
  await expect(evOk.getByTestId("lane-evidence-verdict")).toHaveText("Verified");
  await expect(evOk.getByTestId("lane-evidence-branch")).toContainText(BRANCH_QR);
  await expect(evOk.getByTestId("lane-evidence-head")).toContainText(HEAD_A.slice(0, 7));
  await expect(evOk.getByTestId("lane-evidence-clean")).toHaveText("Clean");
  await expect(evOk.getByTestId("lane-evidence-local-rev")).toHaveCount(0);
  await expect(evOk.getByTestId("lane-evidence-local")).toContainText("Checked");
  await expect(evOk.getByTestId("lane-evidence-remote")).toContainText(HEAD_A.slice(0, 7));
  await expect(evOk.getByTestId("lane-evidence-remote")).toContainText("3 of 3 passed");
  await expect(evOk.getByTestId("lane-evidence-remote")).toContainText("Approved");
  await expect(evOk.getByTestId("lane-evidence-remote")).toContainText("No conflicts");
  await expect(evOk.getByTestId("lane-evidence-deployment").locator("dt")).toHaveText("Deployment");
  await expect(evOk.getByTestId("lane-evidence-deployment").locator("dd")).toHaveText("No proof here");
  await expect(evOk).not.toContainText(/\bLive\b/i);
  await expect(evOk).not.toContainText(/\bDeployed\b/i);
  await expect(evOk.getByTestId("lane-evidence-gaps")).toHaveCount(0);

  // Expand Mismatched lane: CI green on previous head HEAD_B while folder is on HEAD_A
  await row(page, mismatched).getByTestId("lane-expand").click();
  const evBad = row(page, mismatched).getByTestId("lane-evidence");
  await expect(evBad).toHaveAttribute("data-verified", "false");
  await expect(evBad.getByTestId("lane-evidence-verdict")).toHaveText("Not verified");
  await expect(evBad.getByTestId("lane-evidence-head")).toContainText(HEAD_A.slice(0, 7));
  await expect(evBad.getByTestId("lane-evidence-remote-rev")).toHaveText(HEAD_B.slice(0, 7));
  await expect(evBad.locator('[data-gap="head_mismatch"]')).toBeVisible();
  await expect(evBad.getByTestId("lane-evidence-deployment").locator("dd")).toHaveText("No proof here");

  // Stage updated remote checks matching HEAD_A and click Check again -> becomes Verified
  await page.evaluate(
    ([repo, headA]) => {
      (window as any).__manutTasks.ready[`github:${repo}:43`] = {
        state: "open",
        draft: false,
        head: headA,
        updated: "2026-12-20T10:05:00Z",
        mergeable: "MERGEABLE",
        status: "CLEAN",
        review: "approved",
        checks: { passed: 2, failed: 0, pending: 0, total: 2 },
      };
    },
    [REPO, HEAD_A] as const,
  );
  await evBad.getByTestId("lane-evidence-check").click();
  await expect(evBad).toHaveAttribute("data-verified", "true");
  await expect(evBad.getByTestId("lane-evidence-verdict")).toHaveText("Verified");
  await expect(evBad.getByTestId("lane-evidence-gaps")).toHaveCount(0);
});

test("keyboard navigation expands details, flips verdict on Check again while keeping focus, and collapses back cleanly", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { mismatched } = await setupLanes(page);

  const expand = row(page, mismatched).getByTestId("lane-expand");
  await expand.focus();
  await page.keyboard.press("Enter");
  const ev = row(page, mismatched).getByTestId("lane-evidence");
  await expect(ev).toHaveAttribute("data-verified", "false");
  await expect(ev.locator('[data-gap="head_mismatch"]')).toBeVisible();

  // Stage an updated remote answer matching HEAD_A before activating Check again via keyboard
  await page.evaluate(
    ([repo, headA]) => {
      (window as any).__manutTasks.ready[`github:${repo}:43`] = {
        state: "open",
        draft: false,
        head: headA,
        updated: "2026-12-20T10:10:00Z",
        mergeable: "MERGEABLE",
        status: "CLEAN",
        review: "approved",
        checks: { passed: 2, failed: 0, pending: 0, total: 2 },
      };
    },
    [REPO, HEAD_A] as const,
  );

  // Focus Check again via keyboard, activate with Enter, assert verdict flips AND button keeps focus
  const checkBtn = ev.getByTestId("lane-evidence-check");
  await checkBtn.focus();
  await expect(checkBtn).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(ev).toHaveAttribute("data-verified", "true");
  await expect(ev.getByTestId("lane-evidence-verdict")).toHaveText("Verified");
  await expect(ev.getByTestId("lane-evidence-gaps")).toHaveCount(0);
  await expect(checkBtn).toBeFocused();

  // Collapse details via keyboard
  await expand.focus();
  await page.keyboard.press("Enter");
  await expect(row(page, mismatched).getByTestId("lane-details")).toHaveCount(0);
  await expect(expand).toBeFocused();
});

for (const theme of ["light", "dark"] as const) {
  test(`captures verified and not-verified evidence panels in ${theme} theme`, async ({ page }) => {
    test.skip(!SHOTS, "set MANUT_SHOTS=<dir> to keep pictures");
    mkdirSync(SHOTS, { recursive: true });
    await page.setViewportSize({ width: 1280, height: 860 });
    const { verified, mismatched } = await setupLanes(page, theme);
    await row(page, verified).getByTestId("lane-expand").click();
    await row(page, mismatched).getByTestId("lane-expand").click();
    await expect(row(page, verified).getByTestId("lane-evidence")).toHaveAttribute("data-verified", "true");
    await expect(row(page, mismatched).getByTestId("lane-evidence")).toHaveAttribute("data-verified", "false");
    await page.screenshot({ path: join(SHOTS, `lane-evidence-${theme}.png`) });
  });
}
