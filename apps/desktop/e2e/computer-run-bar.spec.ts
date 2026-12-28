// Small running bar, Stop button, take-over notice, and new-message redirect hook (item 407).
// Runs headless against the browser mock (`__manutComputerRunMock`); touches no real app or window.
import { expect, test } from "@playwright/test";
import { chatOpen } from "./start";
import { MOCK_PORT } from "./mockPort";

const MOCK = MOCK_PORT;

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
