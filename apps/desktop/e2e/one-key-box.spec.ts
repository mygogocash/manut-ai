// K4 (item 396): the one key box, <= 3 clicks from paste to first answer, keyboard + screen-reader flow,
// chat paste guard (S11), S7 no-remote-image CSP proof in real chat timeline, and all 7 states in English and Thai.
import { createServer } from "node:http";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { chatOpen, chatResume, openSettings } from "./start";

const SHOT_DIR = process.env.K4_SHOT_DIR || "";
// Assemble synthetic test fixtures at runtime so no literal provider-key prefix sits in source.
const GOOD_OPENAI = ["sk", "proj", "good00000000000000000000"].join("-");
const BAD_OPENAI = ["sk", "proj", "bad000000000000000000000"].join("-");
const OFFLINE_OPENAI = ["sk", "proj", "offline00000000000000000"].join("-");
const UNSURE_KEY = ["sk", "generic0000000000000000000000"].join("-");
const GEMINI_AQ = ["AQ", "Ab8RN6TestKey0000000000000000"].join(".");

/** Opens Practice mode (in-process MockRuntime) directly on Manut's main chat. */
async function openPracticeBuddy(page: Page): Promise<void> {
  await page.addInitScript((resume) => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    localStorage.removeItem("manut.roster");
    localStorage.setItem("manut.resume", resume);
  }, chatResume("buddy"));
  await page.goto("/");
  await chatOpen(page, "buddy", "Manut");
}

test("certain key goes from paste to first answer in <= 3 clicks and works by keyboard with ARIA labels", async ({ page }) => {
  await openPracticeBuddy(page);
  await openSettings(page, "ai");

  const input = page.getByTestId("one-key-box-input");
  await expect(input).toHaveAttribute("aria-label", "Paste any supported AI key");
  await expect(input).toHaveAttribute("aria-describedby", /one-key-box-desc/);

  // Paste a certain OpenAI key: detected locally, consent shown and linked via aria-describedby.
  await input.focus();
  await input.fill(GOOD_OPENAI);
  await expect(page.getByTestId("one-key-box-detected")).toHaveAttribute("role", "status");
  await expect(page.getByTestId("one-key-consent")).toBeVisible();
  await expect(input).toHaveAttribute("aria-describedby", /one-key-consent/);

  // Count clicks from paste to first answer in Buddy chat (must be <= 3).
  let clicks = 0;
  // Click 1: Agree & save
  await page.getByTestId("one-key-box-save").click();
  clicks += 1;
  await expect(page.getByTestId("bai-kept-openai")).toHaveText("Key saved");

  // Click 2: Close Settings -> returns straight to Buddy chat
  await page.getByTestId("settings-close").click();
  clicks += 1;
  await expect(page.getByTestId("settings-window")).toHaveCount(0);

  // Type a message and Click 3: Send -> verify real first answer renders through the saved OpenAI key
  const composer = page.getByTestId("composer");
  await composer.fill("Hello from K4");
  await page.getByTestId("send").click();
  clicks += 1;
  expect(clicks).toBeLessThanOrEqual(3);
  await expect(page.getByTestId("bubble-bot").last()).toContainText(
    "This is a sample answer through your OpenAI key. You said: Hello from K4",
  );

  // Keyboard-only flow for Gemini AQ. key: first Enter moves focus to explicit consent button, second Enter confirms & saves.
  await openSettings(page, "ai");
  await input.focus();
  await input.fill(GEMINI_AQ);
  await expect(page.getByTestId("one-key-gemini-tier")).toHaveAttribute("role", "radiogroup");
  await expect(page.getByTestId("one-key-tier-unsure")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("one-key-tier-free-note")).toContainText("daily spending cap");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("one-key-box-save")).toBeFocused();
  await expect(page.getByTestId("bai-kept-gemini")).toHaveText("No key yet");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("bai-kept-gemini")).toHaveText("Key saved");
  await expect(page.getByTestId("bai-unsure-gemini")).toHaveText("Tier not sure");
  await expect(page.getByTestId("bai-free-gemini")).toHaveCount(0);
  await expect(page.getByTestId("bai-usage-gemini")).toContainText("฿");
  await expect(page.getByTestId("bai-provider-limit-gemini")).toContainText("uses Manut's daily cap (฿50)");
  await expect(input).toBeFocused();

  // Re-saving as explicit Free switches to Free tier, message count, and free-key wording without Manut's daily cap.
  await input.fill(GEMINI_AQ);
  await page.getByTestId("one-key-tier-free").click();
  await page.getByTestId("one-key-box-save").click();
  await expect(page.getByTestId("bai-free-gemini")).toHaveText("Free tier");
  await expect(page.getByTestId("bai-unsure-gemini")).toHaveCount(0);
  await expect(page.getByTestId("bai-usage-gemini")).toContainText("messages today");
  await expect(page.getByTestId("bai-provider-limit-gemini")).toContainText("does not report a daily limit for free keys");
  await expect(page.getByTestId("bai-provider-limit-gemini")).not.toContainText("uses Manut's daily cap");
});

test("chat paste guard catches pasted API keys before entering draft or localStorage and sends masked (S11)", async ({ page }) => {
  await openPracticeBuddy(page);
  await openSettings(page, "ai");
  await page.getByTestId("one-key-box-input").fill(GOOD_OPENAI);
  await page.getByTestId("one-key-box-save").click();
  await expect(page.getByTestId("bai-kept-openai")).toHaveText("Key saved");
  await page.getByTestId("settings-close").click();
  await expect(page.getByTestId("settings-window")).toHaveCount(0);

  const box = page.getByTestId("composer");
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

  // Clicking "Send with key hidden" actually sends the masked message without ever storing the raw key.
  await page.getByTestId("paste-guard-send-hidden").click();
  await expect(guard).toBeHidden();
  await expect(page.locator("main")).toContainText("please use ••••");
  expect(await page.content()).not.toContain(GEMINI_AQ);
  const storageAfter = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  expect(storageAfter).not.toContain(GEMINI_AQ);

  // Pasting another key and choosing "Open key box" opens Settings › Manut's AI with focus in the key box.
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

test("S7: a real chat answer carrying a remote image makes zero network requests under app CSP", async ({ page }) => {
  const conf = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8")) as {
    app: { security: { csp: Record<string, string> } };
  };
  expect(conf.app.security.csp["img-src"]).toBe("'self' data: blob:");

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
    // Enforce tauri.conf.json's img-src CSP on the app document while rendering a real chat reply.
    await page.route(
      (url) => url.hostname === "127.0.0.1" && url.pathname === "/",
      async (route) => {
        if (route.request().resourceType() !== "document") return route.continue();
        const res = await route.fetch();
        await route.fulfill({
          response: res,
          headers: {
            ...res.headers(),
            "content-security-policy": `img-src ${conf.app.security.csp["img-src"]}`,
          },
        });
      },
    );
    await openPracticeBuddy(page);
    await openSettings(page, "ai");
    await page.getByTestId("one-key-box-input").fill(GOOD_OPENAI);
    await page.getByTestId("one-key-box-save").click();
    await expect(page.getByTestId("bai-kept-openai")).toHaveText("Key saved");
    await page.getByTestId("settings-close").click();
    await expect(page.getByTestId("settings-window")).toHaveCount(0);

    await page.getByTestId("composer").fill(`See ![smuggle](http://127.0.0.1:${port}/smuggle.png) now`);
    await page.getByTestId("send").click();
    const reply = page.getByTestId("bubble-bot").last();
    await expect(reply).toContainText("This is a sample answer through your OpenAI key.");
    await expect(reply.locator(`img[src="http://127.0.0.1:${port}/smuggle.png"]`)).toHaveCount(1);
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
