// Item 237v ("Four small states") end-to-end checks in a real browser:
// (a) Server trouble (503 from the API) shows Manut AI's server-trouble banner on Chat and Home instead of offline, with no
//     invented status link and a distinct draft chip in the composer.
// (b) Settings › General › Notifications shows Manut AI's own pre-prompt before asking the OS/browser, and clear status lines
//     when notifications are off in Manut AI or blocked by the system.
// (c) Sidebar's Needs you pill caps at 99+ when 100+ asks wait, keeping the exact count in its accessible name.
// (d) Activity CSV "Downloaded" confirmation is verified in `e2e/activity-csv.spec.ts`.
import { expect, test, type Page } from "@playwright/test";
import { MOCK_PORT } from "./mockPort";
import { settingsFromMenu } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);

test.use({
  timezoneId: "Asia/Bangkok",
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

async function mockBridge(op: string, params: Record<string, unknown> = {}): Promise<unknown> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK_PORT}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const reply = await new Promise<{ result: unknown }>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "fs1") res(msg);
    };
    ws.send(JSON.stringify({ id: "fs1", op, ...params }));
  });
  ws.close();
  return reply.result;
}

async function stubServerTroubleShell(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    localStorage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: "https://dev.manut.xyz" }));
    const now = Date.now();
    const reply = (status: number, json: unknown) => ({ status, body: JSON.stringify(json) });
    const cache = new Map<string, string>();
    let n = 0;
    (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
      transformCallback: () => ++n,
      invoke: async (cmd: string, args: { key?: string; text?: string }) => {
        if (cmd === "windows_bootstrap") return { label: "main", role: "main", target: null, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 };
        if (cmd === "api_session_read") {
          return JSON.stringify({ v: 1, origin: "https://dev.manut.xyz", tenant: "apple:owner-1", deviceId: "device-1", accessToken: "access-1", refreshToken: "refresh-1", accessExpiresAt: now + 3_600_000, signedInAt: now });
        }
        if (cmd === "shop_cache_write") return void cache.set(String(args.key), String(args.text));
        if (cmd === "shop_cache_read") return cache.get(String(args.key)) ?? null;
        if (cmd === "api_request") return reply(503, { error: "service_unavailable" });
        return null;
      },
    };
  });
}

test.describe("Four small states (item 237v)", () => {
  test("server trouble shows Manut AI's server-trouble banner on Chat and Home instead of offline, with no invented status link", async ({ page }) => {
    await stubServerTroubleShell(page);
    await page.goto("/");

    // On initial Chat view while the API answers 503: server-trouble banner appears with no invented status link.
    const chatBanner = page.getByTestId("chat-trouble");
    await expect(chatBanner).toBeVisible({ timeout: 10_000 });
    await expect(chatBanner).toContainText("Manut AI is having trouble. Your team's work is safe.");
    await expect(chatBanner.locator("a")).toHaveCount(0);

    // Navigating to Home shows the Home server-trouble banner instead of offline, and the composer chip names trouble.
    await page.getByTestId("menu-new").click();
    const homeBanner = page.getByTestId("nc-trouble");
    await expect(homeBanner).toBeVisible();
    await expect(homeBanner).toContainText("Manut AI is having trouble. Your team's work is safe.");
    await expect(page.getByTestId("nc-offline")).toHaveCount(0);
    await expect(homeBanner.locator("a")).toHaveCount(0);

    await page.getByTestId("composer").fill("Check today's orders");
    await expect(page.getByTestId("composer-away")).toHaveText("Manut AI is having trouble · kept as a draft");
    await expect(page.getByTestId("send")).toBeDisabled();
  });

  test("Sidebar caps the Needs you pill at 99+ while keeping the exact count in the row's accessible name", async ({ page }) => {
    await mockBridge("mock.reset");
    await page.addInitScript(() => {
      localStorage.setItem("manut.roster", JSON.stringify(["kami", "friren"]));
    });
    await page.goto("/");
    await expect(page.getByTestId("sidebar")).toBeVisible();

    const events = Array.from({ length: 105 }, (_, i) => ({
      event: "approval.request",
      bot: "friren",
      request_id: `cap-${i + 1}`,
      title: `Send reply ${i + 1}`,
      command: `Send reply ${i + 1}`,
      choices: ["once", "deny"],
    }));
    await mockBridge("mock.emit", { events });

    await expect(page.getByTestId("menu-needs-count")).toHaveText("99+", { timeout: 10_000 });
    await expect(page.getByTestId("menu-needs")).toHaveAttribute("aria-label", "Needs you, 105 waiting");
  });

  test("Settings shows Manut AI's own notification pre-prompt before calling requestPermission, and clear off lines", async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __permRequests: number; Notification: unknown };
      w.__permRequests = 0;
      w.Notification = class {
        static permission = "default";
        static requestPermission = async () => {
          w.__permRequests += 1;
          (w.Notification as { permission: string }).permission = "denied";
          return "denied";
        };
        close() {}
      };
    });
    await page.goto("/");
    await settingsFromMenu(page);

    // Opening Settings never calls OS/browser requestPermission() automatically.
    await expect(page.getByTestId("notify-preprompt")).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __permRequests: number }).__permRequests)).toBe(0);

    // Turning Notify me off immediately shows a clear off line and hides the pre-prompt.
    await page.getByTestId("notify-seg").click();
    await expect(page.getByTestId("notify-status-off")).toContainText("Notifications are off in Manut AI. Requests still wait in Needs you.");
    await expect(page.getByTestId("notify-preprompt")).toHaveCount(0);

    // Turning Notify me back on restores Manut AI's pre-prompt, still without calling requestPermission().
    await page.getByTestId("notify-seg").click();
    await expect(page.getByTestId("notify-preprompt")).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __permRequests: number }).__permRequests)).toBe(0);

    // Only clicking Allow notifications invokes requestPermission(); a denied answer shows the system-off line.
    await page.getByTestId("notify-allow").click();
    await expect(page.getByTestId("notify-status-denied")).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __permRequests: number }).__permRequests)).toBe(1);
  });
});
