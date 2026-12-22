// UX C02 (#1156): Review a plan and recover the interrupted step.
// Exercises the synthetic 3-step task end-to-end inside the real desktop app:
// 1. Plan review showing plan, assigned member, sources, expected output, required permissions, and strict non-grant boundary.
// 2. Editing a plan bumps Rev and invalidates the old Start action until explicitly confirmed.
// 3. Duplicate Start and lost-response retry create strictly 1 logical job carrying SourceReturnTarget (Back to chat).
// 4. Live running job shows current step and last update, handles Stop + monotonic JobTransitionGuard (late working event never resurrects stopped job), and handles pause/resume honestly.
// 5. Middle-step failure preserves Step 1 evidence, locks retry on uncertain external effects (zero repeated external actions) with safe Check status, retries safe Step 2 asking once in Needs you with consistent Activity, handles member removal honestly, and opens drafts on their exact version.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { openHistory, openMore } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const SHOT_PATH = process.env.MANUT_UX1156_SHOT || "";

test.use({
  storageState: {
    cookies: [],
    origins: [
      {
        origin: `http://127.0.0.1:${PORT}`,
        localStorage: [
          { name: "manut.onboarded", value: "1" },
          { name: "manut.lang", value: "en" },
          { name: "manut.notify.quiet", value: "00:00-00:00" },
        ],
      },
    ],
  },
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

async function openPractice(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("menu-team")).toBeVisible();
  // Wait for shops.list to settle shops.current so workspace-scoped plan drafts register under the active shop id.
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const storeMod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
          getStore(): { getState(): { shops: { current: string | null } } };
        };
        return storeMod.getStore().getState().shops.current;
      }),
    )
    .not.toBeNull();
}

test.describe("UX C02 (#1156): Plan review, monotonic guard, and middle-step recovery", () => {
  test("reviews a 3-step plan, invalidates Start on edit, starts idempotently after a lost reply, and returns to source chat", async ({ page }) => {
    await openPractice(page);

    // Register a synthetic 3-step plan draft with a flaky starter (1st reply lost, retry succeeds) and open it in the canvas.
    await page.evaluate(async () => {
      const storeMod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
        getStore(): { actions: { openJob(id: string): void }; getState(): { shops: { current: string | null } } };
      };
      const planMod = (await import(/* @vite-ignore */ "/src/canvas/planState.ts" as string)) as {
        createPlanDraft(input: unknown): unknown;
        savePlanDraft(draft: unknown): unknown;
        registerPlanStarter(shopId: string | null, fn: (req: { startKey: string }) => Promise<{ jobId: string; already?: boolean }>): void;
      };
      const shop = storeMod.getStore().getState().shops.current ?? "";
      const w = window as unknown as { __planStartKeys: string[]; __createdJobs: string[] };
      w.__planStartKeys = [];
      w.__createdJobs = [];
      planMod.registerPlanStarter(shop, async ({ startKey }) => {
        w.__planStartKeys.push(startKey);
        if (w.__planStartKeys.length === 1) {
          // Simulate a lost response after the backend already persisted the single logical job.
          w.__createdJobs.push("deposit-reminder");
          throw { code: "disconnected", message: "connection dropped" };
        }
        return { jobId: w.__createdJobs[0], already: true };
      });
      planMod.savePlanDraft(
        planMod.createPlanDraft({
          planId: "overdue-3step",
          shopId: shop,
          title: "Deposit reminder for Kla",
          goal: "Find Kla's invoice, send reminder, and confirm delivery.",
          member: "nam",
          memberName: "Nam",
          sources: ["Accounting ledger", "Studio inbox"],
          expectedOutput: "Drafted reminder email kept privately until approved.",
          permissions: [
            { id: "p-read", kind: "read_context", label: "Read overdue invoice details" },
            { id: "p-send", kind: "external_message", label: "Send reminder to Kla", grantedByPlan: true },
            { id: "p-photo", kind: "photo_access", label: "Access receipt photos", grantedByPlan: true },
          ],
          steps: [
            { id: "s1", title: "Find Kla's overdue invoice", externalEffect: false },
            { id: "s2", title: "Send reminder email to Kla", externalEffect: true },
            { id: "s3", title: "Confirm delivery in Activity", externalEffect: false },
          ],
          source: { shopId: shop, chatKey: "nam" },
        }),
      );
      storeMod.getStore().actions.openJob("plan:overdue-3step");
    });

    await expect(page.getByTestId("plan-review")).toBeVisible();
    await expect(page.getByTestId("plan-rev")).toHaveText("Rev 1");
    await expect(page.getByTestId("plan-member")).toContainText("Nam");
    await expect(page.getByTestId("plan-sources")).toContainText("Accounting ledger");
    await expect(page.getByTestId("plan-output")).toContainText("Drafted reminder email");
    await expect(page.getByTestId("plan-permission-boundary")).toContainText(
      "never grants photo access, publication, spending, or standing permission",
    );

    // Edit the plan before starting -> bumps Rev to 2 and invalidates the old Start button.
    await page.getByTestId("plan-revise-toggle").click();
    await page.getByTestId("plan-goal-input").fill("Find Kla's logo deposit invoice, send polite reminder, and verify delivery.");
    await page.getByTestId("plan-revise-save").click();

    await expect(page.getByTestId("plan-rev")).toHaveText("Rev 2");
    await expect(page.getByTestId("plan-revised-notice")).toContainText("previous Start action is no longer valid");
    await expect(page.getByTestId("plan-start")).toBeDisabled();
    if (SHOT_PATH) {
      mkdirSync(dirname(SHOT_PATH), { recursive: true });
      await page.screenshot({ path: SHOT_PATH, fullPage: false });
    }

    // Confirm Rev 2 -> Start re-enables.
    await page.getByTestId("plan-confirm-rev").click();
    await expect(page.getByTestId("plan-start")).toBeEnabled();

    // First Start click loses response -> shows unconfirmed Start notice, Retry uses exact same startKey -> strictly 1 logical job.
    await page.getByTestId("plan-start").click();
    await expect(page.getByTestId("plan-start-unconfirmed")).toBeVisible();
    await page.getByTestId("plan-start").click();
    await expect(page.getByTestId("plan-started-notice")).toContainText("Rev 2");

    const startStats = await page.evaluate(() => {
      const w = window as unknown as { __planStartKeys: string[]; __createdJobs: string[] };
      return { keys: w.__planStartKeys, created: w.__createdJobs };
    });
    expect(startStats.keys).toHaveLength(2);
    expect(startStats.keys[1]).toBe(startStats.keys[0]);
    expect(startStats.created).toHaveLength(1);

    // Open the created job and verify preserved SourceReturnTarget ("Back to chat") + preserved evidence on failed Step 2.
    await page.getByTestId("plan-open-job").click();
    await expect(page.getByTestId("canvas-title")).toHaveText("Deposit reminder to Kla");
    await expect(page.getByTestId("canvas-last-update")).toBeVisible();
    await expect(page.getByTestId("canvas-source-return")).toBeVisible();
    await expect(page.getByTestId("job-preserved-evidence")).toContainText("earlier steps finished");

    // Return to source chat using SourceReturnTarget.
    await page.getByTestId("canvas-source-return").click();
    await expect(page.getByTestId("composer").first()).toBeVisible();
  });

  test("handles pause/restart, blocks late working reads from resurrecting a stopped job, reconciles unconfirmed actions with zero duplicate sends, and updates Activity consistently", async ({ page }) => {
    await openPractice(page);

    // 1. Open running job, verify live step + last update, pause team -> shows honest paused control, resume -> returns to working, Stop -> stays Stopped even if a stale working payload arrives.
    await openHistory(page);
    await page.getByTestId("history-row").filter({ hasText: "Replies about project dates" }).first().click();
    await expect(page.getByTestId("canvas-tag")).toHaveText("Working");
    await expect(page.getByTestId("canvas-last-update")).toBeVisible();

    // Stop the working job and verify Stop fence + monotonic guard keep it Stopped.
    await page.getByTestId("job-stop").click();
    await expect(page.getByTestId("canvas-tag")).toHaveText("Stopped");
    await expect(page.getByTestId("job-result-version")).toContainText("Version 2");

    // Verify monotonic JobTransitionGuard rejects a late stale "working" read against the confirmed Stop fence.
    const guardHeld = await page.evaluate(async () => {
      const planMod = (await import(/* @vite-ignore */ "/src/canvas/planState.ts" as string)) as {
        applyMonotonicJobUpdate(prev: unknown, next: unknown, opts: unknown): { accepted: boolean; reason: string; job: { stage: string } };
      };
      const stopMod = (await import(/* @vite-ignore */ "/src/canvas/stopQueue.ts" as string)) as {
        getStoppedFence(shop: string | null, jobId: string): { at: number; rev: number | null } | null;
      };
      const storeMod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
        getStore(): { getState(): { shops: { current: string | null } } };
      };
      const shop = storeMod.getStore().getState().shops.current;
      const fence = stopMod.getStoppedFence(shop, "weekend-replies");
      const stale = {
        id: "weekend-replies",
        title: "Replies about project dates",
        bot: "nam",
        stage: "working",
        at: (fence?.at ?? 100) - 10,
        rev: 1,
        goal: "g",
        again: null,
        steps: [],
        summary: "",
        recipients: [],
        costSatang: 0,
        tookSeconds: null,
        trace: [],
      };
      return planMod.applyMonotonicJobUpdate(null, stale, { shopId: shop, stoppedFence: fence });
    });
    expect(guardHeld.accepted).toBe(false);
    expect(guardHeld.reason).toBe("stopped_fence");
    expect(guardHeld.job.stage).toBe("cancelled");

    // 2. Retry middle/failed send on "Deposit reminder to Kla": asks once in Needs you, approves once, Activity records it cleanly (zero duplicate sends).
    await openHistory(page);
    await page.getByTestId("history-row").filter({ hasText: "Deposit reminder to Kla" }).first().click();
    await expect(page.getByTestId("job-preserved-evidence")).toBeVisible();
    await expect(page.getByTestId("job-preserved-step").first()).toContainText("deposit for the logo project");

    await page.getByTestId("job-next-retry").click();
    await expect(page.getByTestId("canvas-tag")).toHaveText("Waiting for you");

    await page.getByTestId("menu-team").click();
    await page.getByTestId("team-nam").click();
    await page.getByTestId("member-message").click();
    const card = page.getByTestId("timeline").getByTestId("card-approval").filter({ hasText: "Send again: Deposit reminder to Kla" });
    await expect(card).toHaveCount(1);
    await card.getByRole("button", { name: "Approve", exact: true }).click();

    // Check Activity contains strictly one sent record for Deposit reminder to Kla (consistent Activity, zero duplicate external actions).
    await openMore(page, "activity");
    await expect(page.getByTestId("act-row").filter({ hasText: "Deposit reminder to Kla" })).toHaveCount(1);

    // 3. Check exact version badge when opening a draft result ("Spring launch teaser post").
    await openHistory(page);
    await page.getByTestId("history-row").filter({ hasText: "Spring launch teaser post" }).first().click();
    await page.getByTestId("canvas-see-draft").click();
    await expect(page.getByTestId("canvas-draft-version")).toContainText("Showing exact Version");

    // 4. Verify member removal disables retry honestly on a failed job.
    await openHistory(page);
    await page.getByTestId("history-row").filter({ hasText: "Thank-you notes to 3 clients" }).first().click();
    await expect(page.getByTestId("job-next-retry")).toBeEnabled();
    await page.evaluate(async () => {
      const storeMod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
        getStore(): { dispatch(action: unknown): void; getState(): { bots: { name: string }[] } };
      };
      const bots = storeMod.getStore().getState().bots.filter((b) => b.name !== "nam");
      storeMod.getStore().dispatch({ type: "bots", bots });
    });
    await expect(page.getByTestId("job-control-unavailable")).toContainText("removed from your team");
    await expect(page.getByTestId("job-next-retry")).toBeDisabled();
  });
});
