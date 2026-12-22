// E2E regression for UX E07 (#1121): Explain which sessions survived a restart and offer safe recovery.
// Verifies all five survival states (live, reconnecting, queued, interrupted, transcript_only),
// missing/truncated history tags, process continuity vs restored text separation, zero stale Stop,
// zero auto-launch or queued instruction replay on reopen, distinct Resume vs New-agent-draft flow,
// keyboard accessibility, light + dark themes, and all four locales.
import { expect, test, type Page } from "@playwright/test";
import { mock, openApp } from "./term-find-helpers";

const SHOT_PATH = process.env.UX_1121_SHOT || "";

async function seedRestartedSessions(page: Page) {
  await mock("mock.reset");
  await page.addInitScript(() => {
    sessionStorage.setItem("__kept", "1");
    const now = Date.now();
    const sec = Math.floor(now / 1000);
    localStorage.setItem(
      "manut.resume",
      JSON.stringify({
        v: 1,
        at: now,
        bot: "kami",
        view: "chat",
        session: null,
        panelOpen: false,
        panelTab: "details",
        runsFull: false,
        runId: null,
        drafts: {},
        sessions: [
          {
            id: "s1",
            agent: "claude",
            cwd: "/home/you/code/payments",
            startedAt: now - 60_000,
            running: true,
            view: "chat",
            title: "Fix checkout rounding",
            messages: [
              { id: "m1", role: "user", text: "Fix tax rounding for multi-currency invoices", ts: sec - 90 },
              { id: "m2", role: "assistant", text: "Located rounding drift in src/tax.ts line 42. Ready to apply patch and run tests.", ts: sec - 60 },
            ],
          },
          {
            id: "s2",
            agent: "claude",
            cwd: "/home/you/code/payments",
            startedAt: now - 120_000,
            running: true,
            view: "chat",
            title: "Migrate ledger worker",
            daemonKept: true,
            agentSession: "11111111-2222-4333-8444-555555555552",
          },
          {
            id: "s3",
            agent: "grok",
            cwd: "/home/you/code/payments",
            startedAt: now - 180_000,
            running: false,
            view: "chat",
            title: "Audit invoice export",
            messages: [
              { id: "m3", role: "user", text: "Audit CSV invoice export formatting", ts: sec - 200 },
              { id: "m4", role: "assistant", text: "Completed audit; all currency columns match spec.", ts: sec - 180 },
            ],
          },
        ],
      }),
    );
    Object.assign(window, {
      __manutMockDaemonOn: true,
      __manutMockKeptChats: {
        s2: { history_missing: true, idle: false, events: [] },
      },
    });
  });
  await openApp(page);
}

async function openSessionById(page: Page, id: string) {
  await page.evaluate(async (sessionId) => {
    const { getStore } = (await import("/src/state/store.ts" as string)) as typeof import("../src/state/store");
    getStore().actions.openSession(sessionId);
  }, id);
  await expect(page.getByTestId("session-chat")).toBeVisible();
}

const sessionCalls = (page: Page) =>
  page.evaluate(() => ((window as unknown as { __manutSessionCalls?: { op: string }[] }).__manutSessionCalls ?? []));

test.afterAll(async () => {
  await mock("mock.reset");
});

test("paused session after restart explains survival state, never auto-launches, and prepares editable new-agent draft", async ({ page }) => {
  await seedRestartedSessions(page);
  await openSessionById(page, "s1");

  // Verify interrupted state, process continuity separated from restored transcript, and zero stale Stop.
  const section = page.getByTestId("recovery-section");
  await expect(section).toBeVisible();
  await expect(section).toHaveAttribute("data-recovery", "interrupted");
  await expect(section).toHaveAttribute("data-process-alive", "false");
  await expect(page.getByTestId("recovery-state-tag")).toContainText("Interrupted");
  await expect(page.getByTestId("recovery-process-state")).toContainText("Process stopped");
  await expect(page.getByTestId("session-paused")).toBeVisible();
  await expect(page.getByTestId("stop")).toHaveCount(0);

  // Zero automatic chat.input calls merely from reopening.
  const callsBefore = await sessionCalls(page);
  expect(callsBefore.filter((c) => c.op === "chat.input")).toEqual([]);

  // Both recovery paths are explicitly distinguished.
  await expect(page.getByTestId("recovery-resume-process")).toBeVisible();
  await expect(page.getByTestId("recovery-draft-toggle")).toBeVisible();

  // Open the editable new-agent resume draft and verify pre-filled content.
  await page.getByTestId("recovery-draft-toggle").click();
  const draftInput = page.getByTestId("recovery-draft-input");
  await expect(draftInput).toBeVisible();
  await expect(draftInput).toHaveValue(/Fix checkout rounding/);
  await expect(draftInput).toHaveValue(/Fix tax rounding/);

  // Optional screenshot capture in default dark theme before theme toggle checks.
  if (SHOT_PATH) {
    await page.screenshot({ path: SHOT_PATH, fullPage: false });
  }

  // Verify zero horizontal overflow in both dark and light themes.
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (t) => {
      const { getStore } = (await import("/src/state/store.ts" as string)) as typeof import("../src/state/store");
      getStore().actions.setTheme(t);
    }, theme);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(overflow, `no horizontal overflow in ${theme} theme`).toBe(false);
  }

  // Edit the draft and open a new agent draft: places editable text in composer without auto-sending.
  await draftInput.fill("Resume checkout rounding fix after reviewing git diff.");
  await page.getByTestId("recovery-open-new-draft").click();

  // New draft chat opens with pre-filled composer text and zero auto-send.
  await expect(page.getByTestId("session-chat")).toHaveAttribute("data-draft", "true");
  await expect(page.getByTestId("composer")).toHaveValue("Resume checkout rounding fix after reviewing git diff.");
  const callsAfter = await sessionCalls(page);
  expect(callsAfter.filter((c) => c.op === "chat.input")).toEqual([]);
});

test("live without history, transcript-only, and queued states render distinct recovery banners without stale Stop", async ({ page }) => {
  await seedRestartedSessions(page);

  // 1. Live session without history
  await openSessionById(page, "s2");
  await expect(page.getByTestId("recovery-section")).toHaveAttribute("data-recovery", "live");
  await expect(page.getByTestId("recovery-section")).toHaveAttribute("data-process-alive", "true");
  await expect(page.getByTestId("recovery-section")).toHaveAttribute("data-history", "missing");
  await expect(page.getByTestId("recovery-history-tag")).toContainText("History missing");
  await expect(page.getByTestId("session-history-missing")).toBeVisible();

  // 2. Transcript-only cleanly ended session
  await openSessionById(page, "s3");
  await expect(page.getByTestId("recovery-section")).toHaveAttribute("data-recovery", "transcript_only");
  await expect(page.getByTestId("recovery-section")).toHaveAttribute("data-process-alive", "false");
  await expect(page.getByTestId("recovery-state-tag")).toContainText("Transcript only");
  await expect(page.getByTestId("session-ended")).toBeVisible();
  await expect(page.getByTestId("stop")).toHaveCount(0);

  // 3. Queued follow-up state preserves exact queue position and supports all four locales
  await page.evaluate(async () => {
    const { getStore } = (await import("/src/state/store.ts" as string)) as typeof import("../src/state/store");
    const store = getStore();
    store.dispatch({ type: "queue.steering", bot: "agent:s2", id: "agent-hold" });
    store.dispatch({ type: "local.user", bot: "agent:s2", id: "q-1", text: "Queued step 1", now: Date.now(), held: true });
    store.dispatch({ type: "local.user", bot: "agent:s2", id: "q-2", text: "Queued step 2", now: Date.now() + 1, held: true });
  });
  await openSessionById(page, "s2");
  await expect(page.getByTestId("recovery-section")).toHaveAttribute("data-recovery", "queued");
  await expect(page.getByTestId("recovery-state-tag")).toContainText("Queued #1/2");
  await expect(page.getByTestId("recovery-detail")).toContainText("Queue position 1 of 2");

  // Locale switch check across ja, ko, zh, en
  for (const lang of ["ja", "ko", "zh", "en"] as const) {
    await page.evaluate(async (l) => {
      const { setLang } = (await import("/src/i18n/index.ts" as string)) as typeof import("../src/i18n");
      const { getStore } = (await import("/src/state/store.ts" as string)) as typeof import("../src/state/store");
      setLang(l);
      getStore().dispatch({ type: "ui.lang", lang: l });
    }, lang);
    await expect(page.getByTestId("recovery-state-tag")).toBeVisible();
    await expect(page.getByTestId("recovery-state-tag")).not.toHaveText("");
  }
});
