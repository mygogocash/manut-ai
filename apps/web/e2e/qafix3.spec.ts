import { expect, test } from "./fixtures";

// QA round 3 (qa-ios.md, qa-webshell.md): the layout findings only a real engine can measure. Practice mode, the shell switch on.
test("Your machines: the status card is padded, and Update all sits in a chips row like Pair a machine", async ({ page }) => {
  await page.goto("/app/?demo=machines&shell=1#mac");
  const card = page.getByTestId("machine-telemetry").first();
  await expect(card).toBeVisible();
  const pad = await card.evaluate((el) => { const c = getComputedStyle(el); return [c.paddingLeft, c.paddingTop].map(parseFloat); });
  expect(pad[0]).toBeGreaterThanOrEqual(12);
  expect(pad[1]).toBeGreaterThanOrEqual(12);
  const update = page.getByTestId("machines-update-open");
  // Its own row is a wrapping chips row, and the button is no wider than its words (not a bordered full-width row).
  expect(await update.evaluate((el) => el.parentElement?.classList.contains("chips"))).toBe(true);
  const [box, row] = [await update.boundingBox(), await page.getByTestId("machines-update-all").boundingBox()];
  expect(box!.width).toBeLessThan(row!.width * 0.6);
  expect(await page.getByTestId("machines-update-all").evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("0px");
});

test("the Manut face is clear of the name pill, and the free-text ask's action is full width", async ({ page }) => {
  await page.goto("/app/?demo=machines&shell=1#chat");
  const [face, pill] = [await page.getByTestId("chat-face").boundingBox(), await page.locator(".pc-head-pill").boundingBox()];
  expect(face && pill).toBeTruthy();
  expect(pill!.y).toBeGreaterThanOrEqual(face!.y + face!.height);
});

test("a question's Send answer spans its card", async ({ page }) => {
  await page.goto("/app/?demo=machines&shell=1#mac");
  await page.getByRole("button", { name: /Practice Mac(?! mini)/ }).first().click();
  await page.getByRole("button", { name: /December client update/ }).click();
  const send = page.getByRole("button", { name: "Send answer", exact: true });
  const card = page.locator("[data-ask=day]");
  await expect(send).toBeVisible();
  const [b, c] = [await send.boundingBox(), await card.boundingBox()];
  expect(b!.width).toBeGreaterThan(c!.width * 0.8);
});
