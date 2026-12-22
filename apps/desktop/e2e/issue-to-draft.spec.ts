// E2E verification for UX E11 (#1162): Carry an issue through a checked change into draft review.
// Uses fictional oven-web issue 42 with a stub Git provider and two sessions:
// 1) Starts from oven-web issue 42 in one isolated lane, shows source issue, repo, base, branch, head, attributed diff,
//    and strictly separated Local check, CI unknown, and Review facts.
// 2) Runs failing test -> attributed diff -> rerun pass -> gate turns ready -> shows draft preview -> prepares draft ask
//    (never auto-opening a real PR, merge, or deploy).
// 3) Second session edits/reverts the lane -> immediately invalidates the open review ask, preserves edited draft text,
//    and blocks until fresh local check passes on the new head.
// 4) Lost provider response triggers lookup-before-retry; provider lookup prevents duplicates or unlocks retry with kept text.
// 5) Verifies all 4 locales (en, ja, ko, zh), light and dark themes, and full-window screenshots when MANUT_SHOTS is set.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const ROOT = "/home/you/code/oven-web";
const REPO = "you/oven-web";
const HEAD_A = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const HEAD_B = "9876543210fedcba9876543210fedcba98765432";
const SHOTS = process.env.MANUT_SHOTS || "";

async function setupOvenWeb(page: Page, pulls: unknown[] = []) {
  await page.addInitScript(
    ([root, repo, headA, items]) => {
      localStorage.removeItem("manut.kit.projects");
      localStorage.setItem("manut.code.view", "developer");
      const w = window as any;
      w.__manutBranches = { [root as string]: "main" };
      w.__manutMockTaken = [];
      w.__manutLaneFolder = {
        "*": {
          remote: { upstream: null, ahead: 1, behind: 0, head: headA, clean: true },
          diff: {
            files: [{ path: "src/timer.ts", kind: "update", added: 6, removed: 2, diffHash: "h1" }],
            moreFiles: 0,
          },
        },
      };
      w.__manutTasks = {
        remotes: { [root as string]: { source: "github", repo } },
        boards: { [`github:${repo}`]: items },
      };
    },
    [ROOT, REPO, HEAD_A, pulls] as const,
  );
  await page.goto("/");
}

async function startSession(
  page: Page,
  firstPrompt: string,
): Promise<{ id: string; chatKey: string; worktree: string; branch: string }> {
  return page.evaluate(
    async ([root, text]) => {
      const s = (window as any).__manutSessions;
      await s.loadAgents();
      const id = s.draft("claude");
      s.setDraft(id, { cwd: root });
      await s.start(id, text);
      const chatKey = (s.chatKey(id) ?? id) as string;
      const rec = s.byKey(chatKey);
      return {
        id: id as string,
        chatKey,
        worktree: (rec?.lane?.worktree ?? "") as string,
        branch: (rec?.lane?.name ?? "") as string,
      };
    },
    [ROOT, firstPrompt],
  );
}

async function openSession(page: Page, id: string) {
  await page.evaluate(async (i) => {
    const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
      getStore(): { actions: { openSession(id: string): void } };
    };
    store.getStore().actions.openSession(i);
  }, id);
}

async function recordLaneTest(page: Page, chatKey: string, opts: { ok: boolean; command: string; output: string }) {
  await page.evaluate(
    async ([key, o]) => {
      const laneStore = (await import(/* @vite-ignore */ "/src/code/laneStore.ts" as string)) as {
        noteLaneEvent(k: string, ev: Record<string, unknown>, at?: number): void;
      };
      const stepId = `test-${Date.now()}`;
      laneStore.noteLaneEvent(key, { event: "tool.start", tool_id: stepId, name: "terminal", detail: o.command }, Date.now());
      laneStore.noteLaneEvent(
        key,
        { event: "tool.end", tool_id: stepId, name: "terminal", ok: o.ok, detail: o.command, output: o.output },
        Date.now() + 10,
      );
    },
    [chatKey, opts] as const,
  );
}

test("carries oven-web issue 42 through failing test, attributed diff, retry pass, draft gate, two-session invalidation, and lost-response lookup", async ({ page }) => {
  await setupOvenWeb(page, []);

  // Session 1 starts on oven-web issue 42 in its own isolated lane.
  const s1 = await startSession(page, "oven-web issue 42: fix preheat timer drift");
  await openSession(page, s1.id);
  await expect(page.getByTestId("lane-pane")).toBeVisible();
  await expect(page.getByTestId("session-status")).toHaveText("Ready");

  // Issue-to-draft gate bar renders source issue, repo, base, branch, head, and separated Local/CI/Review facts.
  const bar = page.getByTestId("issue-to-draft-bar");
  await expect(bar).toBeVisible();
  await expect(bar.getByTestId("draft-gate-issue")).toContainText("#42");
  await expect(bar.getByTestId("draft-gate-repo")).toHaveText(REPO);
  await expect(bar.getByTestId("draft-gate-base")).toHaveText("main");
  await expect(bar.getByTestId("draft-gate-branch")).toHaveText(s1.branch);
  await expect(bar.getByTestId("draft-gate-head")).toHaveText(HEAD_A.slice(0, 7));
  await expect(bar.getByTestId("draft-gate-ci")).toHaveAttribute("data-status", "unknown");
  await expect(bar.getByTestId("draft-gate-review")).toHaveAttribute("data-status", "not_prepared");

  // Before any passing test, the gate is blocked and Prepare draft review is disabled.
  await expect(bar).toHaveAttribute("data-ready", "false");
  await expect(bar.getByTestId("draft-gate-prepare")).toBeDisabled();

  // Failing local test keeps the gate blocked while recording initial failure.
  await recordLaneTest(page, s1.chatKey, {
    ok: false,
    command: "pnpm test src/timer.test.ts",
    output: "FAIL src/timer.test.ts\n  x preheat timer drift (src/timer.test.ts:18:5)\nTests  1 failed (1)",
  });
  await expect(bar.getByTestId("draft-gate-local")).toHaveAttribute("data-status", "failed");
  await expect(bar.getByTestId("draft-gate-ci")).toHaveAttribute("data-status", "unknown");
  await expect(bar.getByTestId("draft-gate-prepare")).toBeDisabled();

  // Attach reply attribution for the fix at HEAD_A and rerun the selected check to pass.
  await page.evaluate(
    async ([key, head]) => {
      const attr = (await import(/* @vite-ignore */ "/src/code/replyAttribution.ts" as string)) as {
        selectReplyAttribution(a: Record<string, unknown>, scope: string): void;
      };
      attr.selectReplyAttribution(
        {
          replyId: "reply-fix-42",
          turnId: "turn-2",
          label: "Fix preheat timer drift",
          revision: head,
          shortRevision: head.slice(0, 7),
          files: [{ path: "src/timer.ts", kind: "update", added: 6, removed: 2 }],
          gaps: [],
          coverage: "complete",
        },
        key,
      );
    },
    [s1.chatKey, HEAD_A] as const,
  );

  await recordLaneTest(page, s1.chatKey, {
    ok: true,
    command: "pnpm test src/timer.test.ts",
    output: "PASS src/timer.test.ts\nTests  4 passed (4)",
  });

  // Local pass, CI unknown, and Review Not prepared remain visibly separate, and the draft gate turns ready.
  await expect(bar.getByTestId("draft-gate-local")).toHaveAttribute("data-status", /passed|retry_passed/);
  await expect(bar.getByTestId("draft-gate-ci")).toHaveAttribute("data-status", "unknown");
  await expect(bar.getByTestId("draft-gate-ci")).toContainText("CI unknown");
  await expect(bar.getByTestId("draft-gate-review")).toHaveAttribute("data-status", "not_prepared");
  await expect(bar.getByTestId("draft-gate-diff")).toContainText(HEAD_A.slice(0, 7));
  await expect(bar).toHaveAttribute("data-ready", "true");
  await expect(bar.getByTestId("draft-gate-prepare")).toBeEnabled();

  // Open draft preview and verify exact draft payload plus non-automation note.
  await bar.getByTestId("draft-gate-preview-toggle").click();
  const preview = bar.getByTestId("draft-gate-preview");
  await expect(preview).toBeVisible();
  await expect(preview.getByTestId("draft-gate-preview-files")).toContainText("src/timer.ts");
  await expect(preview.getByTestId("draft-gate-preview-cmd")).toContainText("pnpm test src/timer.test.ts");
  await expect(preview.getByTestId("draft-gate-no-auto")).toContainText("never opens a real pull request");

  // Capture full-window light and dark screenshots while the gate + preview are ready.
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate(async (t) => {
      const storeMod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
        getStore(): { actions: { setTheme(theme: string): boolean } };
      };
      storeMod.getStore().actions.setTheme(t);
    }, theme);
    await expect(preview).toBeVisible();
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, `ux-1162-issue-to-draft-${theme}.png`), animations: "disabled" });
    }
  }
  await page.evaluate(async () => {
    const storeMod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
      getStore(): { actions: { setTheme(theme: string): boolean } };
    };
    storeMod.getStore().actions.setTheme("light");
  });

  // Verify all 4 locales render translated headings and CI unknown cleanly.
  const expectedTitle: Record<string, string> = {
    en: "Draft review readiness",
    ja: "下書きレビューの準備状況",
    ko: "초안 리뷰 준비 상태",
    zh: "草稿评审就绪状态",
  };
  for (const lang of ["en", "ja", "ko", "zh"] as const) {
    await page.evaluate(async (l) => {
      const storeMod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
        getStore(): { actions: { setLanguage(lang: string): Promise<boolean> } };
      };
      await storeMod.getStore().actions.setLanguage(l);
    }, lang);
    await expect(bar).toContainText(expectedTitle[lang]);
  }
  await page.evaluate(async () => {
    const storeMod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
      getStore(): { actions: { setLanguage(lang: string): Promise<boolean> } };
    };
    await storeMod.getStore().actions.setLanguage("en");
  });

  // Prepare draft review opens ReviewFlow's settle-once draft step (zero review.settle calls yet).
  await bar.getByTestId("draft-gate-prepare").click();
  const panel = page.getByTestId("lane-step-panel");
  await expect(panel.getByTestId("review-draft")).toBeVisible();
  await panel.getByTestId("review-title").fill("Fix oven-web preheat timer drift (#42)");
  await panel.getByTestId("review-body").fill("Closes #42\n\nVerified locally on oven-web timer suite.");
  await panel.getByTestId("review-ask-button").click();
  await expect(panel.getByTestId("review-ask")).toBeVisible();
  await expect(bar.getByTestId("draft-gate-review")).toHaveAttribute("data-status", "ask_ready");

  // Session 2 starts in oven-web and externally reverts/moves HEAD to HEAD_B, then we return to Session 1.
  const s2 = await startSession(page, "External session checking oven-web");
  expect(s2.id).not.toBe(s1.id);
  await openSession(page, s1.id);
  await page.evaluate(
    async ([key, headB]) => {
      const w = window as any;
      w.__manutLaneFolder["*"].remote.head = headB;
      const gateMod = (await import(/* @vite-ignore */ "/src/code/draftReviewGate.ts" as string)) as {
        observeLaneWorkspace(k: string, obs: Record<string, unknown>): void;
      };
      gateMod.observeLaneWorkspace(key, { head: headB, clean: true, reverted: true, reviewActive: true });
    },
    [s1.chatKey, HEAD_B] as const,
  );

  // Old waiting ask is invalidated and withdrawn immediately; Prepare stays blocked until fresh check on HEAD_B.
  await expect(panel.getByTestId("review-ask")).toHaveCount(0);
  await expect(bar.getByTestId("draft-gate-invalidated")).toBeVisible();
  await expect(bar.getByTestId("draft-gate-review")).toHaveAttribute("data-status", "invalidated");
  await expect(bar.getByTestId("draft-gate-prepare")).toBeDisabled();

  // Fresh check passes on HEAD_B and attribution updates to HEAD_B -> gate unlocks with preserved draft text intact.
  await page.evaluate(
    async ([key, headB]) => {
      const attr = (await import(/* @vite-ignore */ "/src/code/replyAttribution.ts" as string)) as {
        selectReplyAttribution(a: Record<string, unknown>, scope: string): void;
      };
      attr.selectReplyAttribution(
        {
          replyId: "reply-fix-42-v2",
          turnId: "turn-3",
          label: "Reapply preheat timer fix",
          revision: headB,
          shortRevision: headB.slice(0, 7),
          files: [{ path: "src/timer.ts", kind: "update", added: 6, removed: 2 }],
          gaps: [],
          coverage: "complete",
        },
        key,
      );
    },
    [s1.chatKey, HEAD_B] as const,
  );
  await recordLaneTest(page, s1.chatKey, {
    ok: true,
    command: "pnpm test src/timer.test.ts",
    output: "PASS src/timer.test.ts\nTests  4 passed (4)",
  });
  await expect(bar.getByTestId("draft-gate-head")).toHaveText(HEAD_B.slice(0, 7));
  await expect(bar).toHaveAttribute("data-ready", "true");
  await bar.getByTestId("draft-gate-prepare").click();
  await expect(panel.getByTestId("review-title")).toHaveValue("Fix oven-web preheat timer drift (#42)");
  await expect(panel.getByTestId("review-body")).toHaveValue("Closes #42\n\nVerified locally on oven-web timer suite.");

  // Stage a lost provider response on submit -> lookup_required blocks direct retry and preserves draft text.
  await page.evaluate(
    ([wt, repo]) => {
      const w = window as any;
      w.__manutReview = {
        [wt]: { source: "github", repo, commits: ["Fix timer drift"], fail: { step: "create", error: "lost_response: timeout" } },
      };
    },
    [s1.worktree, REPO] as const,
  );
  await panel.getByTestId("review-ask-button").click();
  await panel.getByTestId("review-yes").click();
  await expect(bar.getByTestId("draft-gate-lookup-banner")).toBeVisible();
  await expect(bar.getByTestId("draft-gate-review")).toHaveAttribute("data-status", "lookup_required");
  await expect(bar.getByTestId("draft-gate-lookup")).toBeVisible();
  await expect(bar.getByTestId("draft-gate-prepare")).toHaveCount(0);

  // Provider lookup confirms no duplicate draft exists -> unlocks retry while preserving edited draft text.
  await bar.getByTestId("draft-gate-lookup").click();
  await expect(bar.getByTestId("draft-gate-lookup-result")).toHaveAttribute("data-outcome", "none");
  await expect(bar.getByTestId("draft-gate-prepare")).toBeEnabled();
});
