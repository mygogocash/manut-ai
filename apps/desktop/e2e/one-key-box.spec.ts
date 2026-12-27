// K4 (item 396): the one key box, <= 3 clicks from paste to first answer, keyboard + screen-reader flow,
// chat paste guard (S11), S7 no-remote-image CSP proof, and screenshots of all 7 states in English and Thai.
import { createServer } from "node:http";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openSettings } from "./start";

const SHOT_DIR = process.env.K4_SHOT_DIR || "";
const GOOD_OPENAI = "sk-proj-good00000000000000000000";
const BAD_OPENAI = "sk-proj-bad000000000000000000000";
const OFFLINE_OPENAI = "sk-proj-offline00000000000000000";
const UNSURE_KEY = "sk-generic0000000000000000000000";
const GEMINI_AQ = "AQ.Ab8RN6TestKey0000000000000000";

test("certain key goes from paste to saved and works by keyboard with ARIA labels (<= 3 clicks)", async ({ page }) => {
  await page.goto("/");
  await openSettings(page, "ai");

  const input = page.getByTestId("one-key-box-input");
  await expect(input).toHaveAttribute("aria-label", "Paste any supported AI key");
  await expect(input).toHaveAttribute("aria-describedby", "one-key-box-desc");

  // Paste a certain OpenAI key: detected locally, consent shown, 1 click saves + tests + selects own OpenAI.
  await input.focus();
  await input.fill(GOOD_OPENAI);
  await expect(page.getByTestId("one-key-box-detected")).toHaveAttribute("role", "status");
  await expect(page.getByTestId("one-key-consent")).toBeVisible();

  // Click 1: Agree & save (then at most 2 more clicks to return to chat and send -> <= 3 clicks total).
  await page.getByTestId("one-key-box-save").click();
  await expect(page.getByTestId("bai-kept-openai")).toHaveText("Key saved");

  // Keyboard-only flow for Gemini AQ. key: fill, verify radiogroup, press Enter to save with default Free ("Not sure").
  await input.focus();
  await input.fill(GEMINI_AQ);
  await expect(page.getByTestId("one-key-gemini-tier")).toHaveAttribute("role", "radiogroup");
  await expect(page.getByTestId("one-key-tier-unsure")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("bai-kept-gemini")).toHaveText("Key saved");
  await expect(page.getByTestId("bai-free-gemini")).toHaveText("Free tier");
});

test("chat paste guard catches pasted API keys before entering draft or localStorage (S11)", async ({ page }) => {
  await page.goto("/");
  const box = page.locator("textarea").first();
  await expect(box).toBeVisible();
  await box.focus();

  await box.evaluate((el, secret) => {
    const dt = new DataTransfer();
    dt.setData("text/plain", `please use ${secret}`);
    const ev = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
    el.dispatchEvent(ev);
  }, GEMINI_AQ);

  const guard = page.getByTestId("chat-paste-key-guard");
  await expect(guard).toBeVisible();
  await expect(guard).toHaveAttribute("role", "alert");

  expect(await box.inputValue()).not.toContain(GEMINI_AQ);
  const storageBefore = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  expect(storageBefore).not.toContain(GEMINI_AQ);

  await page.getByTestId("paste-guard-send-hidden").click();
  await expect(guard).toBeHidden();
  expect(await box.inputValue()).toContain("••••");
  expect(await box.inputValue()).not.toContain(GEMINI_AQ);

  await box.fill("");
  await box.evaluate((el, secret) => {
    const dt = new DataTransfer();
    dt.setData("text/plain", secret);
    const ev = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
    el.dispatchEvent(ev);
  }, GOOD_OPENAI);
  await expect(guard).toBeVisible();
  await page.getByTestId("paste-guard-open-box").click();
  await expect(page.getByTestId("one-key-box-input")).toBeVisible();
  await expect(page.getByTestId("one-key-box-input")).toBeFocused();
});

test("S7: an answer carrying a remote image makes zero network requests under app CSP", async ({ page }) => {
  const conf = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8")) as {
    app: { security: { csp: Record<string, string> } };
  };
  expect(conf.app.security.csp["img-src"]).toBe("'self' data: blob:");
  const appCsp = Object.entries(conf.app.security.csp)
    .map(([k, v]) => `${k} ${v}`)
    .join("; ");

  let remoteHits = 0;
  const server = createServer((_req, res) => {
    remoteHits += 1;
    res.writeHead(200, { "content-type": "image/png" });
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;

  try {
    await page.route("**/s7-csp-check", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        headers: { "content-security-policy": appCsp },
        body: `<!doctype html><body><div class="answer"><img src="http://127.0.0.1:${port}/smuggle.png" alt="smuggle"></div></body>`,
      }),
    );
    await page.goto("/s7-csp-check");
    await page.waitForTimeout(300);
    expect(remoteHits).toBe(0);
  } finally {
    server.close();
  }
});

for (const lang of ["en", "th"] as const) {
  test(`all seven one-box states render cleanly in ${lang}`, async ({ page }) => {
    await page.addInitScript((l) => {
      localStorage.setItem("manut.lang", l);
    }, lang);
    if (SHOT_DIR) mkdirSync(SHOT_DIR, { recursive: true });
    const snap = async (state: string) => {
      if (!SHOT_DIR) return;
      await page.screenshot({ path: join(SHOT_DIR, `k4-${lang}-${state}.png`) });
    };

    await page.goto("/");
    await openSettings(page, "ai");
    const input = page.getByTestId("one-key-box-input");

    // 1. empty
    await expect(page.getByTestId("one-key-box")).toHaveAttribute("data-box-state", "empty");
    await snap("empty");

    // 2. unsure
    await input.fill(UNSURE_KEY);
    await expect(page.getByTestId("one-key-box-unsure")).toBeVisible();
    await snap("unsure");

    // 3. testing (with deterministic stand-in delay so testing state is visible)
    await page.evaluate(() => {
      (window as unknown as { __manutOwnKeyTestDelayMs?: number }).__manutOwnKeyTestDelayMs = 600;
    });
    await input.fill(BAD_OPENAI);
    await page.getByTestId("one-key-box-save").click();
    await expect(page.getByTestId("one-key-box-status")).toHaveAttribute("data-state", "testing");
    await snap("testing");

    // 4. refused (waits for delayed test to settle as refused, key not kept)
    await expect(page.getByTestId("one-key-box-status")).toHaveAttribute("data-state", "refused");
    await snap("refused");

    // 5. no-network (offline save keeps key marked "not tested yet")
    await page.evaluate(() => {
      (window as unknown as { __manutOwnKeyTestDelayMs?: number }).__manutOwnKeyTestDelayMs = 0;
    });
    await input.fill(OFFLINE_OPENAI);
    await page.getByTestId("one-key-box-save").click();
    await expect(page.getByTestId("one-key-box-status")).toHaveAttribute("data-state", "offline");
    await expect(page.getByTestId("bai-untested-openai")).toBeVisible();
    await snap("no-network");

    // 6. full (good key replaces untested key and shows full saved state + limits)
    await input.fill(GOOD_OPENAI);
    await page.getByTestId("one-key-box-save").click();
    await expect(page.getByTestId("one-key-box-status")).toHaveAttribute("data-state", "saved");
    await expect(page.getByTestId("bai-limits-openai")).toBeVisible();
    await snap("full");

    // 7. locked-keychain (reload with locked keychain flag)
    await page.addInitScript(() => {
      (window as unknown as { __manutOwnKeyLocked?: boolean }).__manutOwnKeyLocked = true;
    });
    await page.goto("/");
    await openSettings(page, "ai");
    await expect(page.getByTestId("bai-unavailable")).toBeVisible();
    await snap("locked-keychain");
  });
}
