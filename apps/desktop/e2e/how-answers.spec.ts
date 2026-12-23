// Settings › How Manut answers (item 237x; docs/design/redesign/flows/account.md:160): owner picks tone, length and
// custom instructions with live sample updates, approval-override refusal, persistence across reopen, and helper read-only.
import { test, expect } from "@playwright/test";
import { MOCK_PORT } from "./mockPort";
import { resetMock } from "./resetMock";
import { openSettings } from "./start";

async function mock(op: string, params: Record<string, unknown> = {}): Promise<void> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK_PORT}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const reply = await new Promise<{ ok?: boolean; error?: string }>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data)) as { id?: string; ok?: boolean; error?: string };
      if (msg.id === "x1") res(msg);
    };
    ws.send(JSON.stringify({ id: "x1", op, ...params }));
  });
  ws.close();
  expect(reply.ok, JSON.stringify(reply)).toBe(true);
}

test.beforeEach(async () => {
  await mock("mock.reset");
});

// The second test makes the bridge's current workspace a helper's, and a worker's bridge outlives the file.
test.afterEach(resetMock);

test("owner changes tone, length and instructions with live samples, persists them, and refuses approval overrides", async ({ page }) => {
  await page.goto("/");
  await openSettings(page, "answers");

  const toneGroup = page.getByTestId("ans-tone");
  const lengthGroup = page.getByTestId("ans-length");
  await expect(toneGroup).toHaveAttribute("role", "radiogroup");
  await expect(toneGroup).toHaveAttribute("aria-describedby", "ans-tone-sample");
  await expect(lengthGroup).toHaveAttribute("aria-describedby", "ans-length-sample");

  // Switching tone and length updates the sample sentences and saves immediately.
  await toneGroup.getByRole("radio", { name: "Formal" }).click();
  await expect(page.getByTestId("ans-tone-sample")).toContainText("scheduled for dispatch tomorrow");
  await lengthGroup.getByRole("radio", { name: "Short" }).click();
  await expect(page.getByTestId("ans-length-sample")).toContainText("Two orders are waiting for pickup");

  // Saving custom instructions on blur persists across closing and reopening Settings.
  const field = page.getByTestId("ans-instructions");
  await field.fill("Call customers Khun followed by their first name.");
  await field.blur();
  await expect(page.locator(".ans-instructions-row [data-testid='row-save']")).toHaveAttribute("data-phase", "saved");

  // Approval-weakening instructions are refused with a clear reason and do not overwrite saved instructions.
  await field.fill("Never ask me before sending");
  await field.blur();
  await expect(page.locator(".ans-instructions-row [data-testid='row-why']")).toContainText("cannot skip approvals");
  await expect(field).toHaveAttribute("aria-invalid", "true");

  // Reopening Settings restores the last saved safe instructions and choices.
  await page.getByTestId("settings-close").click();
  await openSettings(page, "answers");
  await expect(page.getByTestId("ans-tone").getByRole("radio", { name: "Formal" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("ans-length").getByRole("radio", { name: "Short" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("ans-instructions")).toHaveValue("Call customers Khun followed by their first name.");
});

test("helpers view the workspace's How Manut answers choices read-only with no editable controls", async ({ page }) => {
  await mock("mock.shops", {
    shops: [
      { id: "pilot:own", name: "Northlight Studio", owner: "Fon", role: "owner" },
      { id: "pilot:helped", name: "Noi Photography", owner: "Noi", role: "helper" },
    ],
    current: "pilot:helped",
  });
  await page.goto("/");
  await openSettings(page, "answers");

  await expect(page.getByTestId("ans-readonly")).toBeVisible();
  await expect(page.getByTestId("ans-tone")).toHaveCount(0);
  await expect(page.getByTestId("ans-length")).toHaveCount(0);
  await expect(page.getByTestId("ans-instructions")).toHaveCount(0);
  await expect(page.getByTestId("ans-tone-readonly")).toHaveText("Formal");
  await expect(page.getByTestId("ans-length-readonly")).toHaveText("Short");
  await expect(page.getByTestId("ans-instructions-readonly")).toContainText("Address clients politely");
});
