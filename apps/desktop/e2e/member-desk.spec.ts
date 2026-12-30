// Member's desk beside the chat and around-the-desk flows (items 384a and 384d):
// - Auto-opens once when fresh work starts in the active chat WITHOUT stealing chat composer focus; stays closed once dismissed
// - Manual Watch click moves keyboard focus into the desk canvas
// - Page in hand (no raw developer tool strings), distinct colleague headline, finished-step lookback + Back to now,
//   clearing lookback when clicking an active step, and Stop
// - Nothing moves under prefers-reduced-motion: reduce (canvas, given-line, and dk-chat-working)
// - Completed run folds to one summary line in the chat that reopens the desk
// - DESK_MANY_ENABLED stays off (no multi-member DeskMany controls rendered)
// - Around the desk (384d): pressable question card with Other and non-approval boundary, draft result beside chat
// - Captures light, dark, and Thai visual QA screenshots into Playwright's test output directory (outside all repos)
import { expect, test, type Page } from "@playwright/test";
import { inLanguage } from "./home-news";
import { homeOpen, startDone } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const WORKING_JOB = "weekend-replies";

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

/** Opens a fresh Manut chat, focuses its composer, and dispatches a newly started (`fresh: true`) job so the desk opens by itself once. */
async function startFreshDeskJob(page: Page, jobId = WORKING_JOB) {
  await page.goto("/");
  await homeOpen(page);
  await startDone(page);
  await page.evaluate(async (job) => {
    const { getStore } = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
      getStore(): {
        dispatch(a: unknown): void;
        actions: { newThread(bot: string): Promise<string | null> };
      };
    };
    const s = getStore();
    const id = (await s.actions.newThread("buddy"))!;
    const chatKey = `fold:buddy:${id}`;
    const now = Date.now();
    const ts = now / 1000;
    s.dispatch({
      type: "chat.opened",
      bot: chatKey,
      now,
      res: { session_id: id, running: false, model: "", provider: "", reasoning: "", messages: [] },
    });
    // Wait one tick so the chat composer is mounted and focused before fresh work arrives.
    await new Promise((r) => setTimeout(r, 20));
    document.querySelector<HTMLElement>('.pane [data-testid="composer"]')?.focus();
    s.dispatch({ type: "local.user", bot: chatKey, id: "local-ask-1", text: "Reply to the waiting clients about project dates", now });
    s.dispatch({
      type: "send.ok",
      bot: chatKey,
      id: "local-ask-1",
      now,
      given: {
        line: {
          id: `${id}/given-1`,
          role: "assistant",
          text: "",
          ts,
          job: { id: job, draft: false },
          given: { kind: "reply", member: "nam" },
        },
      },
    });
  }, jobId);
}

test("opens by itself once preserving composer focus, stays closed after close, supports lookback and Stop, and leaves one summary line", async ({ page }) => {
  await startFreshDeskJob(page);

  // Rule 1: Desk opens automatically beside the chat once work begins, without stealing focus from the chat composer.
  const canvas = page.getByTestId("canvas");
  const chatComposer = page.locator(".pane").getByTestId("composer");
  await expect(canvas).toBeVisible();
  await expect(chatComposer).toBeFocused();
  await expect(page.getByTestId("desk-page")).toBeVisible();
  await expect(page.getByTestId("desk-page")).not.toContainText("email.send");
  await expect(page.getByTestId("desk-headline")).toBeVisible();
  await expect(page.getByTestId("job-summary")).toHaveCount(0);
  await expect(page.getByTestId("job-goal")).toHaveCount(0);
  await expect(page.getByTestId("job-stop")).toBeVisible();
  await expect(page.getByTestId("desk-typed-notice")).toHaveText("Nam reads new messages next.");
  await expect(page.getByTestId("chat-working-notice")).toBeVisible();
  // DESK_MANY_ENABLED stays strictly false.
  await expect(page.getByTestId("desk-many")).toHaveCount(0);
  await expect(page.getByTestId("desk-many-toggle")).toHaveCount(0);

  // Rule 5: Clicking a finished step opens its page in lookback mode; clicking the active step clears lookback; Back to now also returns to live.
  const steps = page.getByTestId("canvas-step");
  await expect(steps).toHaveCount(3);
  await steps.nth(1).getByRole("button").click();
  await expect(page.getByTestId("desk-back-to-now")).toBeVisible();
  await expect(page.getByTestId("desk-page")).toHaveAttribute("data-mode", "lookback");
  await steps.nth(2).getByRole("button").click();
  await expect(page.getByTestId("desk-back-to-now")).toHaveCount(0);
  await expect(page.getByTestId("desk-page")).toHaveAttribute("data-mode", "live");
  await steps.nth(0).getByRole("button").click();
  await expect(page.getByTestId("desk-back-to-now")).toBeVisible();
  await page.getByTestId("desk-back-to-now").click();
  await expect(page.getByTestId("desk-back-to-now")).toHaveCount(0);
  await expect(page.getByTestId("desk-page")).toHaveAttribute("data-mode", "live");

  // Rule 1: Closing the desk keeps it closed even when the store refreshes bots/jobs.
  await page.getByTestId("canvas-close").click();
  await expect(canvas).toHaveCount(0);
  await page.evaluate(async () => {
    const { getStore } = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
      getStore(): { dispatch(a: unknown): void; getState(): { bots: unknown[] } };
    };
    const s = getStore();
    s.dispatch({ type: "bots", bots: [...s.getState().bots] });
  });
  await page.waitForTimeout(250);
  await expect(canvas).toHaveCount(0);

  // Pressing Watch explicitly reopens the desk AND moves keyboard focus into the canvas; Stop ends the job cleanly without claiming "has read this".
  await page.getByTestId("given-way").click();
  await expect(canvas).toBeVisible();
  await expect.poll(() => canvas.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.getByTestId("job-stop").click();
  await expect(page.getByTestId("canvas-tag")).toHaveText("Stopped");
  await expect(page.getByTestId("desk-top")).toHaveAttribute("data-busy", "false");
  await expect(page.getByTestId("job-stop")).toHaveCount(0);
  await expect(page.getByTestId("desk-typed-notice")).toHaveCount(0);

  // Rule 9: Closing after the job ends leaves one completed summary line in the chat that reopens the desk.
  await page.getByTestId("canvas-close").click();
  await expect(canvas).toHaveCount(0);
  await expect(page.getByTestId("given-line")).toHaveAttribute("data-ended", "true");
  await expect(page.getByTestId("given-done-title")).toBeVisible();
  await expect(page.getByTestId("chat-working-notice")).toHaveCount(0);
  await page.getByTestId("given-way").click();
  await expect(canvas).toBeVisible();
});

test("nothing moves under prefers-reduced-motion: reduce", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await startFreshDeskJob(page);
  await expect(page.getByTestId("canvas")).toBeVisible();
  await expect(page.getByTestId("desk-page")).toBeVisible();
  await expect(page.getByTestId("chat-working-notice")).toBeVisible();

  const moving = await page.evaluate(() => {
    const bad: string[] = [];
    const roots = [
      document.querySelector<HTMLElement>('[data-testid="canvas"]'),
      document.querySelector<HTMLElement>('[data-testid="given-line"]'),
      document.querySelector<HTMLElement>(".dk-chat-working"),
    ].filter((el): el is HTMLElement => el !== null);
    for (const root of roots) {
      for (const el of [root, ...root.querySelectorAll<HTMLElement>("*")]) {
        const cs = getComputedStyle(el);
        const animDur = parseFloat(cs.animationDuration || "0");
        const animInf = cs.animationIterationCount === "infinite";
        if (cs.animationName !== "none" && (animInf || animDur > 0.01)) {
          bad.push(`${el.tagName}.${el.className}: anim=${cs.animationName} dur=${cs.animationDuration} iter=${cs.animationIterationCount}`);
        }
        const trDur = parseFloat(cs.transitionDuration || "0");
        if (trDur > 0) {
          bad.push(`${el.tagName}.${el.className}: transition=${cs.transitionDuration}`);
        }
      }
    }
    return bad;
  });
  expect(moving).toEqual([]);
});

test("around the desk: pressable questions with own words and non-approval boundary, and draft result beside chat", async ({ page }) => {
  await page.goto("/");
  await homeOpen(page);
  await startDone(page);

  // Open Pim's chat and verify draft result opens beside the chat in CanvasPane.
  await page.getByTestId("menu-team").click();
  await page.getByTestId("team-pim").click();
  await page.getByTestId("member-message").click();
  await expect(page.getByTestId("draft-card")).toBeVisible();
  await page.getByTestId("draft-card").click();
  await expect(page.getByTestId("canvas")).toBeVisible();
  await expect(page.getByTestId("canvas-draft")).toBeVisible();
  await page.getByTestId("canvas-close").click();

  // Dispatch a clarifying question into Pim's chat and verify pressable choices, Other free text, and non-approval boundary.
  await page.evaluate(async () => {
    const { getStore } = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
      getStore(): { dispatch(a: unknown): void };
    };
    getStore().dispatch({
      type: "event",
      now: Date.now(),
      ev: {
        event: "clarify.request",
        bot: "pim",
        request_id: "desk-q-1",
        question: "Which photo set should Pim lead with?",
        choices: ["Spring ceramics", "Studio behind-the-scenes"],
      },
    });
  });

  const card = page.getByTestId("card-clarify");
  await expect(card).toBeVisible();
  await expect(card.getByTestId("card-question-boundary")).toContainText("Anything sent, posted, paid, or deleted still asks on a card first.");
  await card.getByRole("button", { name: /Other/ }).click();
  await expect(card.locator(".iv-other")).toBeVisible();
});

test("visual QA screenshots for owner review: light, dark, and Thai", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await startFreshDeskJob(page);
  await expect(page.getByTestId("canvas")).toBeVisible();
  await expect(page.getByTestId("desk-page")).toBeVisible();
  await expect(page.getByTestId("desk-headline")).toBeVisible();
  // Blur composer before neutral screenshot so the frame shows the desk cleanly at rest without a blinking cursor.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  // Light theme (English)
  await page.emulateMedia({ colorScheme: "light" });
  await page.mouse.move(2, 810);
  await page.waitForTimeout(250);
  await page.screenshot({ path: testInfo.outputPath("desk-light.png"), animations: "disabled", caret: "initial" });

  // Dark theme (English)
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForTimeout(250);
  await page.screenshot({ path: testInfo.outputPath("desk-dark.png"), animations: "disabled", caret: "initial" });

  // Thai locale (light theme)
  await page.emulateMedia({ colorScheme: "light" });
  await inLanguage(page, "th");
  await expect(page.getByTestId("desk-page")).toBeVisible();
  await page.waitForTimeout(250);
  await page.screenshot({ path: testInfo.outputPath("desk-thai.png"), animations: "disabled", caret: "initial" });
});
