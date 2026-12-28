// Small running bar, Stop button, take-over notice, and new-message redirect hook (item 407).
// Runs headless against the browser mock (`__manutComputerRunMock`); touches no real app or window.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chatOpen } from "./start";
import { MOCK_PORT } from "./mockPort";

const MOCK = MOCK_PORT;
const SHOT_DIR = process.env.MANUT_SHOTS || process.env.PLAYWRIGHT_OUT_DIR || "";

async function capture(page: Page, name: string) {
  if (!SHOT_DIR) return;
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(SHOT_DIR, `computer-run-bar-${name}.png`), animations: "disabled", caret: "hide" });
}

async function mock(op: string, params: Record<string, unknown> = {}): Promise<unknown> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const reply = await new Promise<{ ok: boolean; result: unknown }>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "c4") res(msg);
    };
    ws.send(JSON.stringify({ id: "c4", op, ...params }));
  });
  ws.close();
  expect(reply.ok).toBe(true);
  return reply.result;
}

test.beforeEach(async ({ page }) => {
  await mock("mock.reset");
  await page.addInitScript(() => {
    (window as unknown as { __manutComputerRunMock?: boolean }).__manutComputerRunMock = true;
  });
});

test("shows what computer use is doing with Stop, pauses on take over, and redirects on a new chat message", async ({ page }) => {
  await page.goto("/");
  await chatOpen(page);

  await expect(page.getByTestId("computer-run-bar")).toHaveCount(0);

  // Shell reports a running computer use action: the small bar appears with what it is doing and Stop.
  await page.evaluate(() => {
    (window as unknown as { __manutComputerJob(p: unknown): void }).__manutComputerJob({
      state: "running",
      doing: "Clicking button “Save” in TextEdit",
      app: "TextEdit",
      run: 1,
      seq: 1,
    });
  });

  const bar = page.getByTestId("computer-run-bar");
  await expect(bar).toBeVisible();
  await expect(bar).toHaveAttribute("data-state", "running");
  await expect(page.getByTestId("computer-run-doing")).toHaveText("Clicking button “Save” in TextEdit");

  // Sending a new message in the chat while the job runs fires redirect without losing the message.
  const box = page.getByTestId("composer");
  await box.fill("Actually save it as a draft instead");
  await page.getByTestId("send").click();
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { __manutComputerRun?: { redirects: number } }).__manutComputerRun?.redirects ?? 0),
    )
    .toBe(1);

  // Pressing Stop clears the bar, calls stop once, and restores focus to the composer.
  const stopBtn = page.getByTestId("computer-run-stop");
  await stopBtn.focus();
  await stopBtn.click();
  await expect(bar).toHaveCount(0);
  await expect(box).toBeFocused();
  expect(
    await page.evaluate(() => (window as unknown as { __manutComputerRun?: { stops: number } }).__manutComputerRun?.stops ?? 0),
  ).toBe(1);

  // Take over shows the paused notice and can be dismissed (even if a new room starts at run 1 with higher seq).
  await page.evaluate(() => {
    (window as unknown as { __manutComputerJob(p: unknown): void }).__manutComputerJob({
      state: "paused",
      doing: "",
      app: "TextEdit",
      run: 1,
      seq: 3,
    });
  });
  await expect(page.getByTestId("computer-run-paused")).toContainText("TextEdit");
  await page.getByTestId("computer-run-dismiss").click();
  await expect(bar).toHaveCount(0);
});

test("renders emergency Stop button with high contrast and defined tokens in both light and dark themes", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await chatOpen(page);

  await page.evaluate(() => {
    (window as unknown as { __manutComputerJob(p: unknown): void }).__manutComputerJob({
      state: "running",
      doing: "Clicking button “Save” in TextEdit",
      app: "TextEdit",
      run: 1,
      seq: 1,
    });
  });

  const bar = page.getByTestId("computer-run-bar");
  await expect(bar).toBeVisible();

  for (const theme of ["light", "dark"] as const) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await expect(bar).toHaveAttribute("data-state", "running");

    const metrics = await page.evaluate(() => {
      const barEl = document.querySelector<HTMLElement>('[data-testid="computer-run-bar"]')!;
      const stopEl = document.querySelector<HTMLElement>('[data-testid="computer-run-stop"]')!;
      const barStyle = getComputedStyle(barEl);
      const stopStyle = getComputedStyle(stopEl);

      // Normalize any CSS Color 4 syntax (rgb, color(srgb ...), etc.) to 8-bit sRGB + alpha via 2D canvas.
      const toRgba = (cssColor: string): [number, number, number, number] => {
        const c = document.createElement("canvas");
        c.width = 1;
        c.height = 1;
        const ctx = c.getContext("2d")!;
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = cssColor;
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
        return [r, g, b, a];
      };
      const lum = ([r, g, b]: [number, number, number, number]) => {
        const ch = [r, g, b].map((v) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
      };
      const contrast = (a: [number, number, number, number], b: [number, number, number, number]) => {
        const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
        return (hi + 0.05) / (lo + 0.05);
      };

      const barBg = toRgba(barStyle.backgroundColor);
      const stopBg = toRgba(stopStyle.backgroundColor);
      const stopFg = toRgba(stopStyle.color);
      const stopBorder = toRgba(stopStyle.borderTopColor);
      const runningBorder = toRgba(barStyle.borderTopColor);
      return {
        barBg,
        stopBg,
        stopFg,
        stopBorder,
        runningBorder,
        stopRadiusPx: Number.parseFloat(stopStyle.borderTopLeftRadius),
        textContrast: contrast(stopFg, stopBg),
        surfaceContrast: contrast(stopBg, barBg),
      };
    });

    // Stop button must have an opaque, non-matching fill, a defined semantic radius, and WCAG AA contrast.
    expect(metrics.stopBg[3], `${theme} stop bg alpha`).toBe(255);
    expect(metrics.stopBorder[3], `${theme} stop border alpha`).toBe(255);
    expect(metrics.stopBg.slice(0, 3), `${theme} stop bg distinct from bar`).not.toEqual(metrics.barBg.slice(0, 3));
    expect(metrics.stopRadiusPx, `${theme} stop radius`).toBeGreaterThan(0);
    expect(metrics.textContrast, `${theme} stop text contrast`).toBeGreaterThanOrEqual(4.5);
    expect(metrics.surfaceContrast, `${theme} stop vs bar contrast`).toBeGreaterThanOrEqual(3.0);

    await capture(page, theme);

    // Paused notice must render a visibly distinct warning border in both themes.
    await page.evaluate((seq) => {
      (window as unknown as { __manutComputerJob(p: unknown): void }).__manutComputerJob({
        state: "paused",
        doing: "",
        app: "TextEdit",
        run: 1,
        seq,
      });
    }, theme === "light" ? 2 : 4);
    await expect(bar).toHaveAttribute("data-state", "paused");
    const pausedBorder = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-testid="computer-run-bar"]')!;
      const c = document.createElement("canvas");
      c.width = 1;
      c.height = 1;
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = getComputedStyle(el).borderTopColor;
      ctx.fillRect(0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    });
    expect(pausedBorder[3], `${theme} paused border alpha`).toBe(255);
    expect(pausedBorder.slice(0, 3), `${theme} paused border distinct from running border`).not.toEqual(
      metrics.runningBorder.slice(0, 3),
    );
    await capture(page, `paused-${theme}`);

    // Restore running state for the dark theme pass.
    if (theme === "light") {
      await page.evaluate(() => {
        (window as unknown as { __manutComputerJob(p: unknown): void }).__manutComputerJob({
          state: "running",
          doing: "Clicking button “Save” in TextEdit",
          app: "TextEdit",
          run: 1,
          seq: 3,
        });
      });
    }
  }
});
