// A member's power set to Never, and back to Asks first (item 237m), against the mock bridge with its powers on (`mock.powers`): on
// Nam's page in Settings the owner sets Reply to customers to Never; the choice is still there after the app starts again; Nam's ask
// for it makes no card and Nam says why; Asks first brings the card back. Shots: MANUT_SHOTS=<dir> (member-never-*.png).
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chatOpen, settingsFromMenu } from "./start";
import { MOCK_PORT } from "./mockPort";

async function mock(op: string, params: Record<string, unknown> = {}): Promise<any> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK_PORT}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const reply = await new Promise<any>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "x1") res(msg);
    };
    ws.send(JSON.stringify({ id: "x1", op, ...params }));
  });
  ws.close();
  expect(reply.ok, JSON.stringify(reply)).toBe(true);
  return reply.result;
}

const SHOTS = process.env.MANUT_SHOTS || "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const calls = async (op: string) => ((await mock("mock.calls")).calls as { op: string; params: Record<string, unknown> }[]).filter((c) => c.op === op);

async function namPage(page: Page) {
  await settingsFromMenu(page);
  await page.getByTestId("settings-nav-bot-nam").click();
  await expect(page.getByTestId("member-powers")).toBeVisible();
}

async function askNam(page: Page) {
  await page.getByTestId("bot-open-chat").click();
  await expect(page.getByTestId("who").locator(".head-title")).toHaveText("Nam");
  await page.getByTestId("composer").fill("/approve");
  await page.getByTestId("composer").press("Enter");
}

test.beforeEach(async ({ page }) => {
  await mock("mock.reset");
  await mock("mock.team", { on: true });
  await mock("team.add", { member: "nam" });
  await mock("mock.powers", { on: true });
  await page.addInitScript(() => localStorage.setItem("manut.roster", JSON.stringify(["kami", "friren", "default", "omh-tui", "nam"])));
});

test("Never makes no ask, is kept after a restart, and Asks first brings the ask back", async ({ page }) => {
  await page.goto("/");
  await chatOpen(page);
  await namPage(page);
  const reply = page.getByTestId("power-reply_customers-answer");
  await expect(reply).toHaveValue("ask");
  // Allowed is drawn and cannot be chosen for a write
  await expect(reply.locator('option[value="allowed"]')).toBeDisabled();
  await expect(page.getByTestId("power-read_orders-answer")).toHaveText("Allowed");

  await reply.selectOption("never");
  await expect(reply).toHaveValue("never");
  await expect(reply).toBeEnabled();
  expect((await calls("team.setPower")).map((c) => c.params)).toEqual([{ member: "nam", power: "reply_customers", answer: "never" }]);

  // the app starts again, and the runtime still has it
  await page.reload();
  await chatOpen(page);
  await namPage(page);
  await expect(page.getByTestId("power-reply_customers-answer")).toHaveValue("never");
  if (SHOTS) await page.getByTestId("member-powers").screenshot({ path: join(SHOTS, "member-never-page.png") });

  await askNam(page);
  const tl = page.getByTestId("timeline");
  await expect(tl.getByText('"Reply to customers" is set to Never for me', { exact: false })).toBeVisible();
  await expect(tl.getByTestId("card-approval")).toHaveCount(0);
  expect(await calls("approval.respond")).toEqual([]);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "member-never-chat.png") });

  // back to Asks first: the same ask now waits for the owner
  await namPage(page);
  await page.getByTestId("power-reply_customers-answer").selectOption("ask");
  await expect(page.getByTestId("power-reply_customers-answer")).toHaveValue("ask");
  await askNam(page);
  await expect(page.getByTestId("timeline").getByTestId("card-approval")).toBeVisible();
});
