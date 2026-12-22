// E2E verification for UX E08 (#1122): Explain whether a follow-up will wait, steer, or interrupt a running task.
// Covers: target + timing + active-turn clarity before sending (defaults and swapped keys), plain-language labels beside
// held rows (add now without stopping, edit back, delete without interrupting), steer refusal fallback, all 4 locales
// (en, ja, ko, zh), both light and dark themes, and full-window screenshot capture when MANUT_SHOTS is set.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { MOCK_PORT } from "./mockPort";
import { chatOpen } from "./start";

const SHOTS = process.env.MANUT_SHOTS || "";
const CMD = process.platform === "darwin" ? "Meta+Enter" : "Control+Enter";

async function mock(op: string, params: Record<string, unknown> = {}): Promise<any> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK_PORT}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  // Wait for the matching reply to this request because the mock bridge also broadcasts turn events on the same socket.
  const out = await new Promise<any>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "x1") res(msg);
    };
    ws.send(JSON.stringify({ id: "x1", op, ...params }));
  });
  ws.close();
  return out.result;
}

const calls = async (op: string) =>
  ((await mock("mock.calls")).calls as { op: string; params: Record<string, unknown> }[]).filter((c) => c.op === op);

async function startRunningTurn(page: Page) {
  await page.goto("/");
  await chatOpen(page);
  await expect(page.getByTestId("bubble-user").first()).toBeVisible();
  await page.getByTestId("composer").fill("Refactor the gateway retry code");
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("stop")).toBeVisible();
}

test.beforeEach(async () => {
  await mock("mock.reset");
  await mock("mock.manual", { bot: "kami" });
});

test.afterAll(async () => {
  await mock("mock.reset");
});

test("names target and non-interrupting effect before sending, updates on swapped keys, and labels held rows clearly", async ({ page }) => {
  await startRunningTurn(page);
  const box = page.getByTestId("composer");
  await box.fill("keep the old timeout too");

  // Default for a team member ("Add it now"): target name and non-interrupting effect are explicit above the shortcut hint.
  const targetLine = page.getByTestId("composer-followup-target");
  await expect(targetLine).toBeVisible();
  await expect(targetLine).toContainText("To Kami:");
  await expect(targetLine).toContainText("without stopping it");
  await expect(targetLine).toHaveAttribute("data-enter-mode", "steer");
  await expect(page.getByTestId("composer-keys")).toBeVisible();

  // Hold a follow-up with Cmd+Enter (wait): plain-language label explains the ↵ action beside the held bubble.
  await box.press(CMD);
  const held = page.locator("[data-testid=bubble-user][data-held]", { hasText: "keep the old timeout too" });
  await expect(held).toBeVisible();
  await expect(held.getByTestId("queued-chip")).toBeVisible();
  await expect(held.getByTestId("queue-action-label")).toHaveAttribute("data-mode", "steer");
  await expect(held.getByTestId("queue-action-label")).toContainText("adds now without stopping");

  // Swap Settings follow-up choice to Wait for it ("queue"): target caption updates immediately to match the swapped keys.
  await page.evaluate(async () => {
    const mod = (await import(/* @vite-ignore */ "/src/chat/box/keys.ts" as string)) as {
      setFollowUp(v: "queue" | "steer" | null): void;
    };
    mod.setFollowUp("queue");
  });
  await box.fill("then run the tests");
  await expect(targetLine).toHaveAttribute("data-enter-mode", "queue");
  await expect(targetLine).toContainText("To Kami:");
  await expect(targetLine).toContainText("Enter waits until this answer finishes");

  // Cancel / delete held row works cleanly with zero interrupt and zero silent send.
  await held.hover();
  await held.getByTestId("queue-delete").click();
  await expect(held).toHaveCount(0);
  expect((await calls("chat.interrupt")).length).toBe(0);
});

test("renders held-row explanation on steer refusal, edit-back recovery, all four locales, and both light and dark themes", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("manut.box.followUp", "steer"));
  await mock("mock.steerMode", { bot: "kami", mode: "reject" });
  await startRunningTurn(page);
  const box = page.getByTestId("composer");
  await box.fill("check the promptpay total");
  await box.press("Enter");

  // Steer was refused: message stays held with plain-language explanation and zero interrupt.
  const held = page.locator("[data-testid=bubble-user][data-held]", { hasText: "check the promptpay total" });
  await expect(held).toBeVisible();
  const explain = held.getByTestId("queue-action-label");
  await expect(explain).toHaveAttribute("data-mode", "steer");
  await expect(explain).toContainText("adds now without stopping");
  expect((await calls("chat.interrupt")).length).toBe(0);

  // Type another draft so both the held-row label and the composer target/effect line are visible together.
  await box.fill("update the footer note");
  const targetLine = page.getByTestId("composer-followup-target");
  await expect(targetLine).toBeVisible();

  const expectedPrefix: Record<string, string> = {
    en: "To Kami:",
    ja: "宛先 Kami:",
    ko: "받는 대상 Kami:",
    zh: "发给 Kami：",
  };
  for (const lang of ["en", "ja", "ko", "zh"] as const) {
    await page.evaluate(async (l) => {
      const storeMod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
        getStore(): { actions: { setLanguage(lang: string): Promise<boolean> } };
      };
      await storeMod.getStore().actions.setLanguage(l);
    }, lang);
    await expect(targetLine).toContainText(expectedPrefix[lang]);
    await expect(explain).toBeVisible();
  }

  // Restore English and verify both light and dark themes, capturing full-window screenshots when MANUT_SHOTS is set.
  await page.evaluate(async () => {
    const storeMod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
      getStore(): { actions: { setLanguage(lang: string): Promise<boolean> } };
    };
    await storeMod.getStore().actions.setLanguage("en");
  });
  await expect(targetLine).toContainText("To Kami:");

  for (const theme of ["light", "dark"] as const) {
    await page.evaluate(async (t) => {
      const storeMod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
        getStore(): { actions: { setTheme(theme: string): boolean } };
      };
      storeMod.getStore().actions.setTheme(t);
    }, theme);
    await expect(targetLine).toBeVisible();
    await expect(explain).toBeVisible();
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, `followup-steer-${theme}.png`), animations: "disabled" });
    }
  }

  // Edit-back recovers the held message into the composer without sending or interrupting.
  await box.fill("");
  await held.getByTestId("queue-edit").click();
  await expect(box).toHaveValue("check the promptpay total");
  await expect(held).toHaveCount(0);
  expect((await calls("chat.interrupt")).length).toBe(0);
});
