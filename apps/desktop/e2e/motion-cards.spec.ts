// Motion M2 (docs/decisions/motion-m2-ask-move.md): answered approval cards fold to their settled line in 360 ms Move,
// waiting cards below slide up with Move and no bounce, buttons stay visibly fainter (>= 3:1 contrast) from data-moved
// throughout the slide and for 700 ms after the slide ends (never dimming what is being asked), double clicks and held
// number keys never reach the next card, Enter/Space on focused buttons still work, words revised mid-slide re-arm the
// hold, grouped replies fold only once zero replies remain open, reduced motion skips slides while keeping the 700 ms
// hold, and missing/failing animations still enforce the timer-backed hold.
//
// MOTION_CARDS_SHOTS=<dir> saves mid-fold / held / settled PNGs for visual inspection.
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { askOf, cardOf, mock, openApp, openWith, over, settled, waiting } from "./needs-answer";
import { resetMock } from "./resetMock";
import { needsStill } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const SHOTS = process.env.MOTION_CARDS_SHOTS || process.env.MANUT_SHOTS || "";

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const path = SHOTS ? (mkdirSync(SHOTS, { recursive: true }), join(SHOTS, `motion-cards-${name}.png`)) : testInfo.outputPath(`motion-cards-${name}.png`);
  await page.screenshot({ path });
}

/** Computes WCAG 2.1 contrast ratio between a button's rendered text and its effective background (accounting for
 *  element opacity composited over the card surface). */
async function effectiveButtonContrast(btn: Locator): Promise<{ opacity: number; ratio: number }> {
  return btn.evaluate((el) => {
    const parseRgb = (s: string): [number, number, number, number] => {
      const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/.exec(s);
      if (!m) return [0, 0, 0, 1];
      return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
    };
    const composite = (fg: [number, number, number], bg: [number, number, number], a: number): [number, number, number] => [
      fg[0] * a + bg[0] * (1 - a),
      fg[1] * a + bg[1] * (1 - a),
      fg[2] * a + bg[2] * (1 - a),
    ];
    const lum = ([r, g, b]: [number, number, number]): number => {
      const ch = [r, g, b].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    };
    const cr = (a: [number, number, number], b: [number, number, number]): number => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };

    const cs = getComputedStyle(el);
    const opacity = Number(cs.opacity);
    const card = el.closest<HTMLElement>(".card, .need");
    const surfRaw = parseRgb(card ? getComputedStyle(card).backgroundColor : "rgb(255, 255, 255)");
    const surf: [number, number, number] = [surfRaw[0], surfRaw[1], surfRaw[2]];
    const bgRaw = parseRgb(cs.backgroundColor);
    const fgRaw = parseRgb(cs.color);
    const opaqueBg = bgRaw[3] < 0.01 ? surf : composite([bgRaw[0], bgRaw[1], bgRaw[2]], surf, bgRaw[3]);
    const effBg = composite(opaqueBg, surf, opacity);
    const opaqueFg = composite([fgRaw[0], fgRaw[1], fgRaw[2]], opaqueBg, fgRaw[3]);
    const effFg = composite(opaqueFg, surf, opacity);
    return { opacity, ratio: cr(effFg, effBg) };
  });
}

test.describe("motion M2 on Needs you", () => {
  test.use({ viewport: { width: 1280, height: 820 } });
  test.beforeEach(resetMock);
  test.afterAll(resetMock);

  for (const theme of ["light", "dark"] as const) {
    test(`answered card folds, waiting card slides with no overshoot, and held buttons keep >= 3:1 contrast (${theme})`, async ({ page }, testInfo) => {
      await page.clock.install();
      await page.addInitScript((t) => localStorage.setItem("manut.theme", t), theme);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await openApp(page);
      await openWith(page, [
        { bot: "kami", kind: "reply", words: "Your order left this morning.\nIt reaches you on Tuesday.\nThank you for waiting." },
        { bot: "friren", kind: "reply", words: "We open at nine tomorrow." },
      ]);

      // Freeze WAAPI playback and timers right before clicking so the ghost's fallback cleanup timer cannot expire
      // while we inspect start, middle, and end frames deterministically.
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Animation.enable");
      await cdp.send("Animation.setPlaybackRate", { playbackRate: 0 });
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);

      const firstCardWidth = (await askOf(page, "Kami").locator(".card").boundingBox())!.width;
      const firstBtn = askOf(page, "Kami").locator('[data-choice="once"]');
      await firstBtn.click();

      // Settled line is in the DOM immediately on frame 0 for screen readers.
      await expect(over(page)).toHaveCount(1);
      const settledLine = over(page).getByTestId("card-line");
      await expect(settledLine).toBeAttached();

      // Inert fold ghost runs clip-path animation with Move duration (360 ms) at the card's full column width.
      const ghost = page.locator('[data-card-fold-ghost="true"]');
      await expect(ghost).toHaveCount(1);
      await expect(ghost).toHaveAttribute("aria-hidden", "true");
      expect(await ghost.locator("button").count()).toBe(0);
      const ghostWidth = (await ghost.boundingBox())!.width;
      expect(Math.abs(ghostWidth - firstCardWidth)).toBeLessThan(2);

      // Waiting card below is sliding up with Move (translateY -> none) and marked data-moved.
      const nextRow = page.locator("li[data-ask]").filter({ has: askOf(page, "Friren") });
      await expect(nextRow).toHaveAttribute("data-moved", "");

      // Sample translateY across start -> middle -> end: monotonically decreases to 0 with zero negative overshoot.
      const samples = await nextRow.evaluate((el) => {
        const anim = el.getAnimations().find((a) => a.id === "needs-card-slide");
        if (!anim) return null;
        const dur = Number(anim.effect?.getComputedTiming().duration ?? 0);
        const pts: number[] = [];
        for (const frac of [0, 0.25, 0.5, 0.75, 0.9, 1]) {
          anim.currentTime = dur * frac;
          const t = getComputedStyle(el).transform;
          pts.push(new DOMMatrix(t === "none" ? undefined : t).m42);
        }
        // Leave paused at middle for screenshot.
        anim.currentTime = dur * 0.5;
        return { dur, pts };
      });
      expect(samples).not.toBeNull();
      expect(samples!.dur).toBe(360);
      expect(samples!.pts[0]).toBeGreaterThan(20);
      for (const y of samples!.pts) expect(y, "no upward overshoot past resting spot").toBeGreaterThanOrEqual(-0.5);
      for (let i = 1; i < samples!.pts.length; i += 1) {
        expect(samples!.pts[i]).toBeLessThanOrEqual(samples!.pts[i - 1] + 0.5);
      }
      expect(Math.abs(samples!.pts[samples!.pts.length - 1])).toBeLessThan(0.5);

      // Also hold the fold ghost's finite animations at 50% for visual screenshot capture.
      await ghost.evaluate((el) => {
        for (const a of el.getAnimations({ subtree: true })) {
          const end = Number(a.effect?.getComputedTiming().endTime ?? 0);
          if (Number.isFinite(end) && end > 0) a.currentTime = end * 0.5;
        }
      });

      // Buttons on the held waiting card are fainter (>= 3:1 contrast) while what is being asked stays full opacity 1.
      const sendBtn = askOf(page, "Friren").locator('[data-choice="once"]');
      const denyBtn = askOf(page, "Friren").locator('[data-choice="deny"]');
      const sendVisual = await effectiveButtonContrast(sendBtn);
      const denyVisual = await effectiveButtonContrast(denyBtn);
      expect(sendVisual.opacity).toBeLessThan(1);
      expect(sendVisual.ratio).toBeGreaterThanOrEqual(3);
      expect(denyVisual.opacity).toBeLessThan(1);
      expect(denyVisual.ratio).toBeGreaterThanOrEqual(3);
      const askTitleOpacity = await askOf(page, "Friren").locator(".card-title").evaluate((el) => Number(getComputedStyle(el).opacity));
      const askWordsOpacity = await askOf(page, "Friren").getByTestId("card-message-words").evaluate((el) => Number(getComputedStyle(el).opacity));
      expect(askTitleOpacity).toBe(1);
      expect(askWordsOpacity).toBe(1);

      await shot(page, testInfo, `mid-${theme}`);

      // Resume playback and timers; slide finishes, ghost removes itself, hold lifts after 700 ms, buttons return to opacity 1.
      await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
      await page.clock.resume();
      await expect(ghost).toHaveCount(0);
      await needsStill(page);
      // Move pointer away from where Friren's Send it slid under it so :hover's 0.88 does not mask resting opacity 1.
      await page.mouse.move(4, 4);
      await expect.poll(async () => Number(await sendBtn.evaluate((el) => getComputedStyle(el).opacity))).toBe(1);
      await shot(page, testInfo, `settled-${theme}`);
    });
  }

  test("double click answers one card; press during slide and 699 ms after it ended do nothing; 701 ms works", async ({ page }) => {
    await page.clock.install();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openApp(page);
    await openWith(page, [
      { bot: "kami", kind: "reply", words: "Your order left us this morning.\nIt should reach you on Tuesday.\nThank you for waiting." },
      { bot: "friren", kind: "reply", words: "We open at nine tomorrow." },
    ]);

    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Animation.enable");
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 0 });
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);

    const sendBox = (await askOf(page, "Kami").locator('[data-choice="once"]').boundingBox())!;
    await page.mouse.dblclick(sendBox.x + sendBox.width / 2, sendBox.y + sendBox.height / 2);
    await expect(over(page)).toHaveCount(1);
    await expect(waiting(page)).toHaveCount(1);
    expect(await settled()).toEqual([["kami", "once"]]);

    // Press on Friren during the slide (paused mid-slide) does nothing.
    const frirenRow = page.locator("li[data-ask]").filter({ has: askOf(page, "Friren") });
    await frirenRow.evaluate((el) => {
      const a = el.getAnimations().find((x) => x.id === "needs-card-slide");
      if (a) a.currentTime = 180;
    });
    const frirenBtn = askOf(page, "Friren").locator('[data-choice="once"]');
    await frirenBtn.click({ force: true });
    expect(await settled()).toEqual([["kami", "once"]]);

    // End the slide cleanly so the 700 ms post-slide hold starts right now on the paused clock.
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await frirenRow.evaluate((el) => {
      for (const a of el.getAnimations()) a.finish();
    });
    await page.clock.runFor(699);
    await expect(frirenRow).toHaveAttribute("data-moved", "");
    await frirenBtn.click();
    expect(await settled()).toEqual([["kami", "once"]]);

    // 701 ms after slide ended (+2 ms): hold lifts and the click settles Friren.
    await page.clock.runFor(2);
    await expect(frirenRow).not.toHaveAttribute("data-moved", "");
    await frirenBtn.click();
    await expect(waiting(page)).toHaveCount(0);
    expect(await settled()).toEqual([
      ["kami", "once"],
      ["friren", "once"],
    ]);
  });

  test("a held number key never reaches the next card, while Enter and Space on focused buttons still work", async ({ page }) => {
    await openApp(page);
    await openWith(page, [
      { bot: "kami", kind: "reply" },
      { bot: "friren", kind: "approval" },
      { bot: "default", kind: "reply" },
    ]);

    await page.keyboard.press("j");
    await expect(cardOf(askOf(page, "Kami"))).toBeFocused();
    await page.keyboard.down("2");
    await expect(cardOf(askOf(page, "Friren"))).toBeFocused();
    for (let i = 0; i < 4; i += 1) await page.keyboard.down("2");
    await needsStill(page);
    for (let i = 0; i < 4; i += 1) await page.keyboard.down("2");
    await page.keyboard.up("2");
    await expect(waiting(page)).toHaveCount(2);
    expect(await settled()).toEqual([["kami", "once"]]);

    // Enter on Friren's focused Not now button works, and Space on Hermes's focused Send it button works even while sliding/held.
    await askOf(page, "Friren").locator('[data-choice="deny"]').focus();
    await page.keyboard.press("Enter");
    await expect(over(page)).toHaveCount(2);
    const hermesRow = page.locator("li[data-ask]").filter({ has: askOf(page, "Hermes") });
    await expect(hermesRow).toHaveAttribute("data-moved", "");
    await askOf(page, "Hermes").locator('[data-choice="once"]').focus();
    await page.keyboard.press("Space");
    await expect(waiting(page)).toHaveCount(0);
    expect(await settled()).toEqual([
      ["kami", "once"],
      ["friren", "deny"],
      ["default", "once"],
    ]);
  });

  test("three asks answered as fast as the hold allows deliver three answers to the right three asks", async ({ page }) => {
    await openApp(page);
    await openWith(page, [
      { bot: "kami", kind: "reply" },
      { bot: "friren", kind: "reply" },
      { bot: "default", kind: "reply" },
    ]);

    const plan = [
      ["Kami", "once"],
      ["Friren", "deny"],
      ["Hermes", "once"],
    ] as const;
    for (let i = 0; i < plan.length; i += 1) {
      const [who, choice] = plan[i];
      await needsStill(page);
      await askOf(page, who).locator(`[data-choice="${choice}"]`).click();
      await expect(over(page)).toHaveCount(i + 1);
    }
    await expect(waiting(page)).toHaveCount(0);
    expect(await settled()).toEqual([
      ["kami", "once"],
      ["friren", "deny"],
      ["default", "once"],
    ]);
  });

  test("an ask whose words change while it is sliding is held again", async ({ page }) => {
    await page.clock.install();
    await openApp(page);
    const [, secondId] = await openWith(page, [
      { bot: "kami", kind: "reply", words: "First ask line one.\nFirst ask line two.\nFirst ask line three." },
      { bot: "friren", kind: "reply", words: "Original second words." },
    ]);

    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Animation.enable");
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 0 });
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);

    await askOf(page, "Kami").locator('[data-choice="once"]').click();
    await expect(over(page)).toHaveCount(1);

    const frirenRow = page.locator("li[data-ask]").filter({ has: askOf(page, "Friren") });
    await expect(frirenRow).toHaveAttribute("data-moved", "");

    // Revise Friren's reply through the mock bridge while Friren is paused mid-slide.
    await mock("approval.revise", {
      bot: "friren",
      request_id: secondId,
      revision: 1,
      words: "Updated words arrived mid-slide.",
    });
    await expect(askOf(page, "Friren").getByTestId("card-message-words")).toHaveText("Updated words arrived mid-slide.");

    // Finish the slide, then verify the full 700 ms hold still protects the revised words.
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await frirenRow.evaluate((el) => {
      for (const a of el.getAnimations()) a.finish();
    });
    await page.clock.runFor(699);
    await expect(frirenRow).toHaveAttribute("data-moved", "");
    await askOf(page, "Friren").locator('[data-choice="once"]').click();
    expect(await settled()).toEqual([["kami", "once"]]);

    await page.clock.runFor(2);
    await expect(frirenRow).not.toHaveAttribute("data-moved", "");
    await askOf(page, "Friren").locator('[data-choice="once"]').click();
    await expect(waiting(page)).toHaveCount(0);
    expect(await settled()).toEqual([
      ["kami", "once"],
      ["friren", "once"],
    ]);
  });

  test("with reduced motion nothing slides or folds, and the 700 ms hold stays", async ({ page }) => {
    await page.clock.install();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openApp(page);
    await openWith(page, [
      { bot: "kami", kind: "reply", words: "Line 1.\nLine 2.\nLine 3." },
      { bot: "friren", kind: "reply", words: "Second reply." },
    ]);
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);

    await askOf(page, "Kami").locator('[data-choice="once"]').click();
    await expect(over(page)).toHaveCount(1);
    await expect(page.locator('[data-card-fold-ghost="true"]')).toHaveCount(0);

    const frirenRow = page.locator("li[data-ask]").filter({ has: askOf(page, "Friren") });
    const slideAnims = await frirenRow.evaluate((el) => el.getAnimations().filter((a) => a.id === "needs-card-slide").length);
    expect(slideAnims).toBe(0);
    await expect(frirenRow).toHaveAttribute("data-moved", "");

    await page.clock.runFor(699);
    await askOf(page, "Friren").locator('[data-choice="once"]').click();
    expect(await settled()).toEqual([["kami", "once"]]);

    await page.clock.runFor(2);
    await expect(frirenRow).not.toHaveAttribute("data-moved", "");
    await askOf(page, "Friren").locator('[data-choice="once"]').click();
    await expect(waiting(page)).toHaveCount(0);
    expect(await settled()).toEqual([
      ["kami", "once"],
      ["friren", "once"],
    ]);
  });

  test("if Element.animate fails, the card is still held for 700 ms by timer", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    await page.clock.install();
    await openApp(page);
    await openWith(page, [
      { bot: "kami", kind: "reply", words: "Line 1.\nLine 2.\nLine 3." },
      { bot: "friren", kind: "reply", words: "Second reply." },
    ]);
    await page.evaluate(() => {
      Element.prototype.animate = () => {
        throw new Error("animation failed");
      };
    });
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
    await expect(page.locator("li[data-moved]"), `pageErrors=${JSON.stringify(pageErrors)}`).toHaveCount(0);

    await askOf(page, "Kami").locator('[data-choice="once"]').click();
    await expect(over(page)).toHaveCount(1);
    await expect(page.locator('[data-card-fold-ghost="true"]')).toHaveCount(0);
    const frirenRow = page.locator("li[data-ask]").filter({ has: askOf(page, "Friren") });
    await expect(frirenRow).toHaveAttribute("data-moved", "");

    await page.clock.runFor(699);
    await askOf(page, "Friren").locator('[data-choice="once"]').click();
    expect(await settled()).toEqual([["kami", "once"]]);

    await page.clock.runFor(2);
    await expect(frirenRow).not.toHaveAttribute("data-moved", "");
    await askOf(page, "Friren").locator('[data-choice="once"]').click();
    await expect(waiting(page)).toHaveCount(0);
    expect(await settled()).toEqual([
      ["kami", "once"],
      ["friren", "once"],
    ]);
    expect(pageErrors).toEqual([]);
  });
});

test.describe("motion M2 grouped reply card on Needs you", () => {
  test.use({
    viewport: { width: 1280, height: 880 },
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

  test("three replies where one is refused: two settle, grouped card does not fold, third fades in place held and answers alone", async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
      localStorage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: "https://dev.manut.xyz" }));
      const w = window as unknown as { __calls: { method?: string; path?: string; body?: unknown }[] };
      w.__calls = [];
      const now = Date.now();
      const iso = (ms: number) => new Date(ms).toISOString();
      const reply = (status: number, json: unknown) => ({ status, body: JSON.stringify(json) });
      const shop = { id: "pilot:shop-m2", name: "Ban Khanom", ownerName: "Fon" };
      const options = [
        { id: "approve", label: "Approve", effect: "approve" },
        { id: "decline", label: "Decline", effect: "decline" },
      ];
      const task = {
        task: {
          id: "task-m2-1",
          title: "Reply to waiting customers",
          objective: "Draft replies to waiting LINE customers",
          state: "waitingForAuthorization",
          location: "cloud",
          funding: "cloudBYOK",
          criteria: [],
          createdAt: iso(now - 600_000),
          updatedAt: iso(now - 60_000),
          tenantId: shop.id,
        },
        events: [{ seq: 1, kind: "created", at: iso(now - 600_000), rev: 1, via: "put" }],
        actions: [],
        attempts: [
          {
            id: "att-m2-1",
            executorId: "nam",
            status: "done",
            outcome: "awaiting_owner",
            reason: "",
            claimedAt: iso(now - 300_000),
            finishedAt: iso(now - 60_000),
            deadline: null,
            leaseUntil: null,
            handedTo: null,
            costSatang: null,
            tokens: null,
            model: "",
            skippedAt: null,
          },
        ],
        attemptsTruncated: false,
        drafts: [],
      };
      const asks = [
        { id: "rep-1", recipient: "Khun Anong", text: "Reply one for Anong.", batchId: "batch-m2-1" },
        { id: "rep-2", recipient: "Khun Beam", text: "Reply two for Beam.", batchId: "batch-m2-1" },
        { id: "rep-3", recipient: "Khun Mali", text: "Reply three for Mali.", batchId: "batch-m2-1" },
        { id: "rep-4", recipient: "Khun Ploy", text: "Separate reply below." },
      ];
      const decided = new Set<string>();
      const attempts = new Map<string, number>();
      const approvalEntries = asks.map((a, idx) => ({
        taskId: "task-m2-1",
        record: {
          status: "pending",
          request: {
            id: a.id,
            kind: "reply",
            attemptId: "att-m2-1",
            options,
            revision: 1,
            createdAt: now - (asks.length - idx) * 60_000,
            expiresAt: now + 86_400_000,
            detail: {
              actionId: a.id,
              operationType: "line.message.push",
              targetResourceId: "bot-user-1",
              recipient: a.recipient,
              text: a.text,
              ...(a.batchId ? { batchId: a.batchId } : {}),
            },
          },
        },
        standing: { state: "open", reason: "waiting" },
      }));

      let n = 0;
      (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
        transformCallback: () => ++n,
        invoke: async (cmd: string, args: { url?: string; method?: string; body?: string | null }) => {
          if (cmd === "windows_bootstrap") {
            return { label: "main", role: "main", target: null, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 };
          }
          if (cmd === "api_session_read") {
            return JSON.stringify({
              v: 1,
              origin: "https://dev.manut.xyz",
              tenant: "apple:owner-1",
              deviceId: "device-1",
              accessToken: "access-1",
              refreshToken: "refresh-1",
              accessExpiresAt: now + 3_600_000,
              signedInAt: now,
            });
          }
          if (cmd === "shop_cache_write" || cmd === "shop_cache_read" || cmd === "shop_cache_clear") return null;
          if (cmd !== "api_request") return null;
          const url = new URL(String(args.url));
          const body = args.body ? JSON.parse(args.body) : null;
          w.__calls.push({ method: args.method, path: url.pathname, body });
          const key = `${args.method} ${url.pathname}`;
          if (key === "GET /v1/shops") return reply(200, { shops: [{ ...shop, role: "owner" }] });
          if (key === "POST /v1/shops/session") {
            return reply(200, {
              shop,
              role: "owner",
              session: { accessToken: "mos1.shop-m2", expiresAt: iso(now + 30 * 86_400_000) },
              account: { id: "owner-1" },
            });
          }
          if (key === "POST /v1/feed/ticket") return reply(404, { error: "not_found" });
          if (key === "GET /v1/tasks") return reply(200, { tasks: [task] });
          if (key === "GET /v1/schedules") return reply(200, { schedules: [] });
          if (key === "GET /v1/inbound/attention") return reply(200, { items: [] });
          if (key === "GET /v1/routines") {
            return reply(200, { tenant: shop.id, team: { paused: false, since: null, members: ["nam", "pim", "ton"] }, routines: [] });
          }
          if (key === "GET /v1/chat/threads") return reply(200, { threads: [] });
          if (key === "GET /v1/chat/models") return reply(200, { models: [], current: "" });
          if (key === "GET /v1/approvals") {
            const state = url.searchParams.get("state");
            if (state === "recent") return reply(200, { state, approvals: [] });
            return reply(200, { state, approvals: approvalEntries.filter((e) => !decided.has(e.record.request.id)) });
          }
          const dec = /^\/v1\/approvals\/([^/]+)\/decision$/.exec(url.pathname);
          if (args.method === "POST" && dec) {
            const id = decodeURIComponent(dec[1]);
            const seen = (attempts.get(id) ?? 0) + 1;
            attempts.set(id, seen);
            // Refuse rep-3 on its first attempt so it splits out as its own held card while rep-1 and rep-2 settle.
            if (id === "rep-3" && seen === 1) {
              return reply(403, { error: "consent_required" });
            }
            decided.add(id);
            return reply(200, {
              result: {
                ok: true,
                decision: { requestId: id, optionId: body?.optionId, seenRevision: body?.seenRevision, decidedBy: "owner-1", role: "owner", decidedAt: Date.now() },
              },
              action: "confirmed",
            });
          }
          return reply(404, { error: "not_found" });
        },
      };
    });

    await page.goto("/");
    await expect(page.getByTestId("page-home")).toBeVisible();
    await page.getByTestId("menu-needs").click();
    const grouped = page.getByTestId("card-grouped-reply");
    await expect(grouped).toBeVisible();
    await needsStill(page);

    await grouped.getByTestId("card-batch-send").click();

    // Two settled, third refused: summary shows 2 of 3 sent, grouped card did not fold, third renders as held standalone card.
    await expect(page.getByTestId("card-batch-summary")).toContainText("2 of 3 sent");
    await expect(page.locator('[data-card-fold-ghost="true"]')).toHaveCount(0);
    const followup = page.getByTestId("card-batch-revised-followup");
    await expect(followup).toBeVisible();
    await expect(followup).toContainText("Reply three for Mali.");

    // Followup fades in where it stands (--rise-by: 0px) and is held via data-moved on its row.
    expect(await followup.evaluate((el) => getComputedStyle(el).getPropertyValue("--rise-by").trim())).toBe("0px");
    const batchRow = page.locator("li[data-ask]").filter({ has: followup });
    await expect(batchRow).toHaveAttribute("data-moved", "");

    // Immediate press on the third reply during hold sends nothing.
    const callsBefore = await page.evaluate(() =>
      (window as unknown as { __calls: { path?: string }[] }).__calls.filter((c) => c.path?.endsWith("/decision")).length,
    );
    await followup.locator('[data-choice="once"]').click();
    const callsDuring = await page.evaluate(() =>
      (window as unknown as { __calls: { path?: string }[] }).__calls.filter((c) => c.path?.endsWith("/decision")).length,
    );
    expect(callsDuring).toBe(callsBefore);

    // Once hold clears, answering rep-3 settles only rep-3 and leaves rep-4 waiting.
    await needsStill(page);
    await followup.locator('[data-choice="once"]').click();
    await expect(followup.getByTestId("card-line")).toBeVisible();
    await expect(page.getByTestId("card-approval")).toHaveCount(1);
    await expect(page.getByTestId("card-approval")).toContainText("Separate reply below.");
    await shot(page, testInfo, "grouped-refused-settled");
  });
});
