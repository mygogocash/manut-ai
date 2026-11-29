import { expect, test } from "./fixtures";

// Practice machines and passkeys only. CI runs this in the phone engines; no real relay or device is contacted.
test("Your machines starts on the machine named in its chip and messages that coding chat", async ({ page }) => {
  await page.goto("/app/?demo=machines#mac");
  const list = page.getByRole("complementary", { name: "Paired machines" });
  await expect(list.getByRole("button", { name: /Online/ })).toHaveCount(2);
  await page.getByRole("button", { name: "New thread", exact: true }).click();
  await page.getByLabel("Agent", { exact: true }).selectOption("claude");
  await expect(page.getByTestId("machine-chip")).toHaveText("Freest: Practice Mac");
  await page.getByLabel("Machine", { exact: true }).selectOption({ label: "Practice Mac mini" });
  await expect(page.getByTestId("machine-chip")).toHaveText("Practice Mac mini");
  await page.getByLabel("Thread title", { exact: true }).fill("Check receipts");
  await page.getByLabel("First message", { exact: true }).fill("Read the tests");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Check receipts", exact: true })).toBeVisible();
  await expect(list.getByRole("button", { name: /Practice Mac mini.*Online/ })).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("Message this coding chat").fill("Read the result");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.getByText("Read the result", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Forget this machine", exact: true })).toHaveCount(2);
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
});
