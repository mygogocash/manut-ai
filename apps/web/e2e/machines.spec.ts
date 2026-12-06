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
    const chat = page.getByRole("button", { name: /December client update/ });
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
  const chat = page.getByRole("button", { name: /December client update/ });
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
  await page.getByRole("button", { name: /Tidy the studio's website/ }).click();
  await page.getByRole("button", { name: "Show picture: website.png", exact: true }).click();
  const image = page.getByRole("img", { name: "website.png", exact: true });
  await expect(image).toBeVisible();
  await expect(image).toHaveAttribute("src", /^blob:/);
  expect(await image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  await page.getByRole("button", { name: "All chats", exact: true }).click();
  await expect(page.getByRole("img", { name: "website.png" })).toHaveCount(0);
});

// The preview of a machine is pictures (item 108g). What only a real engine can say: each one decodes as an image, nothing was
// written to the page's storage for it, Take control is a hold that the words follow, and Close lets the picture go.
test("a machine's preview shows from memory, Take control is a hold, and Close lets the picture go", async ({ page }) => {
  await page.goto("/app/?demo=machines#mac");
  await page.getByRole("button", { name: "New thread", exact: true }).click();
  await page.getByLabel("Agent", { exact: true }).selectOption("claude");
  await page.getByLabel("Machine", { exact: true }).selectOption({ label: "Practice Mac mini" });
  await page.getByLabel("Thread title", { exact: true }).fill("Check receipts");
  await page.getByLabel("First message", { exact: true }).fill("Read the tests");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Check receipts", exact: true })).toBeVisible();
  await page.getByLabel("Preview port on the machine").fill("5173");
  await page.getByRole("button", { name: "View preview", exact: true }).click();
  const image = page.getByRole("img", { name: "Preview picture from the machine" });
  await expect(image).toBeVisible();
  expect(await image.getAttribute("src")).toMatch(/^blob:/);
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(192);
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  // Take control is a held key here (a second finger on a phone): the words say so while it is held, and not after.
  const take = page.getByRole("button", { name: "Take control", exact: true });
  await expect(page.getByText("Hold Take control while clicking or sending typing. Release to stop.")).toBeVisible();
  await take.focus();
  await page.keyboard.down("Space");
  await expect(take).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("You are holding control. Click the picture or send typing.")).toBeVisible();
  await page.keyboard.up("Space");
  await expect(take).toHaveAttribute("aria-pressed", "false");
  // Nothing sideways on a small screen, and the buttons are as tall as a thumb needs.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  for (const name of ["Take control", "Close preview"]) expect((await page.getByRole("button", { name, exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const url = (await image.getAttribute("src"))!;
  await page.getByRole("button", { name: "Close preview", exact: true }).click();
  await expect(page.getByRole("img", { name: "Preview picture from the machine" })).toHaveCount(0);
  expect(await page.evaluate((u) => fetch(u).then(() => "alive", () => "gone"), url)).toBe("gone");
});

// A machine's phone simulators (item 110, docs/phone-simulators.md). What only a real engine can say: the card fits a phone,
// Start goes through the pretend machine's passkey, an iPhone simulator's screen decodes as an image from memory and offers
// no Take control, and nothing is written to the page's storage.
test("a machine's phone simulators list, start with a passkey, and show an iPhone simulator's screen with no control", async ({ page }, info) => {
  await page.goto("/app/?demo=machines#mac");
  await page.getByRole("complementary", { name: "Paired machines" }).getByRole("button", { name: /Practice Mac mini/ }).click();
  const card = page.getByTestId("machine-simulators");
  await card.getByRole("button", { name: "Show phone simulators", exact: true }).click();
  await expect(card.getByTestId("machine-simulator")).toHaveCount(2);
  await expect(card.getByText(/erase/i)).toHaveCount(0);
  await card.screenshot({ path: info.outputPath("simulators-list.png") });
  await card.getByRole("button", { name: "Start", exact: true }).click();
  await expect(card.getByTestId("machine-simulator").nth(1).getByRole("button", { name: "Shut down", exact: true })).toBeVisible();
  await card.getByTestId("machine-simulator").first().getByRole("button", { name: "Show screen", exact: true }).click();
  const image = card.getByRole("img");
  await expect(image).toHaveAttribute("src", /^blob:/);
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  await expect(card.getByRole("button", { name: "Take control" })).toHaveCount(0);
  await expect(card.getByText("An iPhone simulator shows its screen only.", { exact: false })).toBeVisible();
  await card.screenshot({ path: info.outputPath("simulators-screen.png") });
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
});

// Switching between chats (item 278c, docs/multi-machine.md part 13). What only a real engine can say: the chat left comes back at
// once from the page's memory, as of a time, its asks without buttons while the machine is asked, then up to date; the line fits a
// phone's width; and nothing of either chat was written to the page's storage. The pretend machine answers after 200 ms, so the
// page's clock is held while the first look is taken and moved on after it.
test("switching between two chats brings the first back at once as of a time, its asks waiting for the machine, then up to date", async ({ page }, info) => {
  await page.clock.install();
  await page.goto("/app/?demo=machines#mac");
  await page.getByRole("complementary", { name: "Paired machines" }).getByRole("button", { name: /Practice Mac mini/ }).click();
  const allow = page.getByRole("button", { name: "Approve", exact: true });
  const allChats = page.getByRole("button", { name: "All chats", exact: true });
  await page.getByRole("button", { name: /December client update/ }).click();
  await expect(allow).toBeVisible();
  await allChats.click();
  await page.getByRole("button", { name: /Tidy the studio's website/ }).click();
  await expect(page.getByRole("heading", { name: "Tidy the studio's website", exact: true })).toBeVisible();
  await allChats.click();
  // The page's clock stops here, so the pretend machine's answer waits for it.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  await page.getByRole("button", { name: /December client update/ }).click();
  const line = page.getByTestId("mac-catching-up");
  await expect(line).toHaveText(/^As of .+\. Bringing it up to date\.$/);
  await expect(page.getByText("Send an email to all clients", { exact: true })).toBeVisible();
  await expect(allow).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Not now", exact: true })).toHaveCount(0);
  await expect(page.getByText("Waiting for your Mac", { exact: true })).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("kept-chat-catching-up.png") });
  await page.clock.runFor(1000);
  await expect(allow).toBeVisible();
  await expect(line).toHaveCount(0);
  await expect(page.getByText("Waiting for your Mac", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
});
