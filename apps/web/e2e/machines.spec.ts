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

// The two-column layout is CSS, so only a real engine can say it holds (jsdom reads no stylesheet). At a laptop's width the
// machine list is on the left and the opened machine on the right; on a phone they share one column, as the page always has.
test.describe("on a laptop's width", () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });
  test("the machine list is on the left and the opened machine's chats are on the right", async ({ page }) => {
    await page.goto("/app/?demo=machines#mac");
    const list = page.getByRole("complementary", { name: "Paired machines" });
    await list.getByRole("button", { name: /Practice Mac mini/ }).click();
    const chat = page.getByRole("button", { name: /Shop launch plan/ });
    await expect(chat).toBeVisible();
    const [side, main] = [await list.boundingBox(), await chat.boundingBox()];
    expect(side && main).toBeTruthy();
    expect(side!.x + side!.width).toBeLessThanOrEqual(main!.x);
    // Side by side, so the first chat starts near the list's top and not below the whole list.
    expect(main!.y).toBeLessThan(side!.y + side!.height);
  });
});

test("on a phone the machine list and the opened machine share one column", async ({ page }) => {
  await page.goto("/app/?demo=machines#mac");
  const list = page.getByRole("complementary", { name: "Paired machines" });
  await list.getByRole("button", { name: /Practice Mac mini/ }).click();
  const chat = page.getByRole("button", { name: /Shop launch plan/ });
  await expect(chat).toBeVisible();
  const [side, main] = [await list.boundingBox(), await chat.boundingBox()];
  expect(side && main).toBeTruthy();
  expect(main!.y).toBeGreaterThanOrEqual(side!.y + side!.height);
  expect(main!.x).toBeLessThan(side!.x + side!.width);
});

// A picture is bytes the page assembles from the machine's chunks and shows from memory; only a real engine can say they
// decode as an image, and that nothing was written to the page's storage for it.
test("a picture of a chat shows from memory when asked, and is let go when the chat is left", async ({ page }) => {
  await page.goto("/app/?demo=machines#mac");
  await page.getByRole("complementary", { name: "Paired machines" }).getByRole("button", { name: /Practice Mac mini/ }).click();
  await page.getByRole("button", { name: /Tidy the shop's website/ }).click();
  await page.getByRole("button", { name: "Show picture: website.png", exact: true }).click();
  const image = page.getByRole("img", { name: "website.png", exact: true });
  await expect(image).toBeVisible();
  await expect(image).toHaveAttribute("src", /^blob:/);
  expect(await image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  await page.getByRole("button", { name: "All chats", exact: true }).click();
  await expect(page.getByRole("img", { name: "website.png" })).toHaveCount(0);
});
