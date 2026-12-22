// Synthetic fixture E2E proof for UX I01 (#1161: Grant one photo read for one job and folder):
// 1. Unsupported platform (plain browser without Rust one-read enforcement) explains limitation and keeps Allow disabled.
// 2. Controlled fixture adapter: defer -> reopen -> decline reads 0 files / 0 previews; later ask requires a fresh decision.
// 3. Supported single-use grant executes strictly 1 photo read, ends access immediately, and logs minimal metadata to Activity
//    with zero raw images or full filesystem paths.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chatOpen, startDone } from "./start";
import { MOCK_PORT } from "./mockPort";

const SHOTS = process.env.PHOTO_READ_SHOTS || "test-results";
const SYNTH_FOLDER = "/synthetic/shop/menu-photos";

async function mock(op: string, params: Record<string, unknown> = {}): Promise<any> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK_PORT}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const reply = await new Promise<any>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "pr1") res(msg);
    };
    ws.send(JSON.stringify({ id: "pr1", op, ...params }));
  });
  ws.close();
  expect(reply.ok, JSON.stringify(reply)).toBe(true);
  return reply.result;
}

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  await page.mouse.move(10, 10);
  await page.screenshot({ path: join(SHOTS, name), animations: "disabled", caret: "initial" });
}

async function installSyntheticAdapter(page: Page, supported: boolean) {
  await page.addInitScript(
    ({ isSupported, folder }) => {
      let seq = 1;
      const grants = new Map<string, { jobId: string; folderPath: string; revision: number; consumed: boolean }>();
      const stats = { readCount: 0, previewCount: 0, issueCount: 0 };
      (window as any).__manutPhotoStats = stats;
      (window as any).__manutPhotoReadAdapter = {
        async capability() {
          return isSupported
            ? { supported: true, reason: "synthetic_atomic_single_use", maxDurationMs: 900_000 }
            : { supported: false, reason: "unsupported_platform", maxDurationMs: 900_000 };
        },
        async issueGrant(req: any) {
          if (!isSupported) throw new Error("unsupported_platform");
          stats.issueCount += 1;
          const grantId = `e2e-prg-${seq++}`;
          grants.set(grantId, { jobId: req.jobId, folderPath: req.folderPath, revision: req.revision, consumed: false });
          return {
            grantId,
            jobId: req.jobId,
            requestId: req.requestId,
            revision: req.revision,
            folderLabel: "menu-photos",
            operation: "photo_read",
            expiresAtMs: req.expiresAtMs,
          };
        },
        async consumeGrant(req: any) {
          if (!isSupported) throw new Error("unsupported_platform");
          const g = grants.get(req.grantId);
          if (!g) throw new Error("unknown_grant");
          if (g.consumed) throw new Error("already_consumed");
          if (g.jobId !== req.jobId) throw new Error("wrong_job");
          if (g.folderPath !== folder || req.folderPath !== folder) throw new Error("target_changed");
          g.consumed = true;
          stats.readCount += 1;
          return {
            grantId: req.grantId,
            jobId: req.jobId,
            folderLabel: "menu-photos",
            operation: "photo_read",
            filesInspected: 2,
            photoNames: ["mango-rice.png", "pad-thai.jpg"],
            totalBytes: 2048,
            skippedSymlinks: 0,
            readAtMs: Date.now(),
            singleUseConsumed: true,
          };
        },
        async revoke() {
          return { revokedCount: 0, jobClosed: false };
        },
      };
    },
    { isSupported: supported, folder: SYNTH_FOLDER },
  );
}

async function emitPhotoAsk(requestId: string, jobId: string, expiresInMs = 300_000) {
  const now = Date.now();
  await mock("mock.emit", {
    events: [
      { event: "turn.start", bot: "kami" },
      {
        event: "approval.request",
        bot: "kami",
        request_id: requestId,
        title: "Inspect one photo folder for today's menu post",
        command: `photo_read:${JSON.stringify({
          jobId,
          folderPath: SYNTH_FOLDER,
          member: "Pim",
          purpose: "Pick one dish photo for today's menu post",
          durationMs: expiresInMs,
          createdAt: now,
          expiresAt: now + expiresInMs,
        })}`,
        choices: ["once", "deny"],
      },
    ],
  });
}

test.beforeEach(async () => {
  await mock("mock.reset");
});

test.afterAll(async () => {
  await mock("mock.reset");
});

test("unsupported platform explains limitation and keeps Allow disabled with zero reads", async ({ page }) => {
  await installSyntheticAdapter(page, false);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await chatOpen(page);
  await startDone(page);

  await emitPhotoAsk("photo-unsup-1", "job-menu-unsup");
  const card = page.getByTestId("photo-read-card");
  await expect(card).toBeVisible();
  await expect(card.getByTestId("photo-read-member")).toHaveText("Pim");
  await expect(card.getByTestId("photo-read-folder")).toHaveText("menu-photos");
  await expect(card.getByTestId("photo-read-unsupported")).toContainText("One-read enforcement is unavailable");
  await expect(card.getByTestId("photo-read-allow-disabled")).toBeDisabled();
  await expect(card.getByTestId("photo-read-confirm-step1")).toHaveCount(0);
  await shot(page, "photo-read-unsupported-dark.png");

  const stats = await page.evaluate(() => (window as any).__manutPhotoStats);
  expect(stats).toEqual({ readCount: 0, previewCount: 0, issueCount: 0 });
});

test("defer -> reopen -> decline reads 0 files, then fresh ask allows strictly 1 read and logs minimal metadata", async ({ page }) => {
  await installSyntheticAdapter(page, true);
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await chatOpen(page);
  await startDone(page);

  // 1. Defer -> reopen -> decline -> 0 reads, 0 previews.
  await emitPhotoAsk("photo-decline-1", "job-menu-1");
  const firstCard = page.getByTestId("photo-read-card").first();
  await expect(firstCard).toBeVisible();
  await expect(firstCard.getByTestId("photo-read-purpose")).toContainText("Pick one dish photo");
  await shot(page, "photo-read-ask-light.png");

  await firstCard.getByTestId("photo-read-defer").click();
  await expect(firstCard.getByTestId("photo-read-deferred-note")).toContainText("No files read");
  expect(await page.evaluate(() => (window as any).__manutPhotoStats.readCount)).toBe(0);

  await firstCard.getByTestId("photo-read-reopen").click();
  await firstCard.getByTestId("photo-read-decline").click();
  await expect(firstCard.getByTestId("photo-read-settled-declined")).toContainText("0 files read");
  expect(await page.evaluate(() => (window as any).__manutPhotoStats)).toEqual({ readCount: 0, previewCount: 0, issueCount: 0 });

  // 2. Fresh ask -> two-step confirm executes 1 scoped read and ends access immediately.
  await emitPhotoAsk("photo-allow-2", "job-menu-2");
  const secondCard = page.getByTestId("photo-read-card").last();
  await expect(secondCard.getByTestId("photo-read-confirm-step1")).toBeVisible();
  await secondCard.getByTestId("photo-read-confirm-step1").click();
  await secondCard.getByTestId("photo-read-confirm-step2").click();
  await expect(secondCard.getByTestId("photo-read-settled-ok")).toContainText("1 photo read completed");
  await expect(secondCard.getByTestId("photo-read-settled-ok")).toContainText("Access ended");
  // Closed card line must show only safe folder basename, never raw JSON or full filesystem path.
  const timelineText = await page.getByTestId("timeline").innerText();
  expect(timelineText).not.toContain("/synthetic/shop/");
  expect(timelineText).not.toContain("photo_read:{");
  await shot(page, "photo-read-settled-light.png");

  const stats = await page.evaluate(() => (window as any).__manutPhotoStats);
  expect(stats).toEqual({ readCount: 1, previewCount: 0, issueCount: 1 });
});
