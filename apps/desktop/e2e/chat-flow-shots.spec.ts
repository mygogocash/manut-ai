// Pictures of item 324's two flows, step by step, for a person to look at against the drawings
// (docs/design/redesign/flows/chat.md: "Start a new chat" and "Write and send a message"), with the states the column and the
// box draw on their way. On Practice, the app's own runtime, whose team has Manut and Kit. Skipped unless CHAT_FLOW_SHOTS names
// a folder; each picture is <flow>-<step>-<theme>.png there. They check nothing the other specs do not: they are for eyes.
import { expect, test, type Page } from "@playwright/test";
import { homeAsk, homeOpen, openChat } from "./start";

const DIR = process.env.CHAT_FLOW_SHOTS;

/** Practice, starting on Home as a first open of the day does, in `theme`. */
async function practice(page: Page, theme: "light" | "dark") {
  await page.addInitScript((t) => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    localStorage.removeItem("manut.resume");
    localStorage.setItem("manut.theme", t);
  }, theme);
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto("/");
  await homeOpen(page);
}

/** The connection goes, as the bridge's reconnect says it (`conn` closed), and stays gone past the box's 1.5s wait. */
async function goOffline(page: Page) {
  await page.evaluate(async () => {
    const mod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { dispatch(a: unknown): void } };
    mod.getStore().dispatch({ type: "conn", status: "closed" });
  });
  await page.waitForTimeout(1_700);
}

for (const theme of ["light", "dark"] as const) {
  test.describe(theme, () => {
    test.skip(!DIR, "CHAT_FLOW_SHOTS not set");
    const shot = (page: Page, name: string) => page.screenshot({ path: `${DIR}/${name}-${theme}.png`, animations: "disabled" });

    test("start a new chat", async ({ page }) => {
      await practice(page, theme);
      const strip = page.getByTestId("nc-strip");
      // 1. the new-chat screen: the greeting, the strip, the box with the cursor in it, three starter cards
      await expect(page.getByTestId("nc-starter")).toHaveCount(3);
      await shot(page, "new-1-open");
      // 2. New chat in the side menu, hovered, with its shortcut once the tooltip shows
      await page.getByTestId("menu-new").hover();
      await page.waitForTimeout(700);
      await shot(page, "new-2-hover-new-chat");
      // 3. the strip: the other segment hovered, then Make with Kit chosen (the box asks what Kit should make)
      await strip.getByRole("radio", { name: /^Make with / }).hover();
      await shot(page, "new-3a-hover-make");
      await strip.getByRole("radio", { name: /^Make with / }).click();
      await expect(homeAsk(page)).toHaveAttribute("placeholder", /make\?$/);
      await page.mouse.move(640, 840);
      await shot(page, "new-3b-make");
      await strip.getByRole("radio", { name: /^Chat/ }).click();
      // 4. a starter card hovered, then picked: its words in the box, unsent, Send lit
      const card = page.getByTestId("nc-starter").first();
      await card.hover();
      await shot(page, "new-4a-hover-card");
      await card.click();
      await expect(homeAsk(page)).not.toHaveValue("");
      await shot(page, "new-4b-card-filled");
      // 5. sent: the chat opens with the message, the member working, then the answer with its row
      await homeAsk(page).press("Enter");
      await expect(page.getByTestId("bubble-user").last()).toBeVisible();
      await shot(page, "new-5a-sent");
      await expect(page.getByTestId("bubble-bot").last()).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId("stop")).toHaveCount(0, { timeout: 15_000 });
      await page.mouse.move(640, 840);
      await shot(page, "new-5b-answered");
      // the offline state: the banner over the greeting, Make with Kit off with its reason, the chip once the box holds words
      await page.getByTestId("menu-new").click();
      await homeOpen(page);
      await goOffline(page);
      await homeAsk(page).fill("Plan the 12.12 sale");
      await shot(page, "new-6-offline");
    });

    test("write and send a message", async ({ page }) => {
      await practice(page, theme);
      await openChat(page, "buddy", "Manut");
      const box = page.getByTestId("composer");
      // 1. the empty box: the placeholder, Send dimmed, + and the chips ready
      await box.focus();
      await shot(page, "send-1-empty");
      // 2. typing: Send is solid
      await box.fill("Write a post for the 12.12 sale: 20% off every candle");
      await shot(page, "send-2-typing");
      // 3. the + menu, each row with its key
      await page.getByTestId("attach").click();
      await expect(page.getByTestId("attach-files")).toBeVisible();
      await shot(page, "send-3-plus");
      await page.keyboard.press("Escape");
      // 4. @ opens the teammates
      await box.focus();
      await page.keyboard.type(" @");
      await expect(page.getByTestId("mention-option").first()).toBeVisible();
      await shot(page, "send-4-mention");
      await page.keyboard.press("Escape");
      await box.fill("Write a post for the 12.12 sale: 20% off every candle");
      // 5. a chip's menu: the approval level, the present choice ticked
      await page.getByTestId("box-approval").click();
      await shot(page, "send-5-chip");
      await page.keyboard.press("Escape");
      // 6. Send hovered, then sent: the message in the chat at once, the box clear, Send is Stop
      await page.getByTestId("send").hover();
      await shot(page, "send-6a-hover-send");
      await box.press("Enter");
      await expect(page.getByTestId("bubble-user").last()).toContainText("12.12");
      await shot(page, "send-6b-sent");
      // the answer, with its row of Copy, Regenerate and the cost; then a second, and the first's row on hover
      await expect(page.getByTestId("stop")).toHaveCount(0, { timeout: 15_000 });
      await page.mouse.move(640, 840);
      await shot(page, "send-7-answer");
      await box.fill("And one for LINE, shorter");
      await box.press("Enter");
      // the opening greeting, the first answer and this one
      await expect(page.getByTestId("bubble-bot")).toHaveCount(3, { timeout: 15_000 });
      await expect(page.getByTestId("stop")).toHaveCount(0, { timeout: 15_000 });
      // the first answer of the person's own (the opening greeting is the first bubble): its row, Copy alone, shows on hover
      await page.getByTestId("bubble-bot").nth(1).hover();
      await shot(page, "send-8-earlier-answer-hover");
      // Copy on the last answer: the button reads Copied for 2s and a toast rises over the box for 4, then goes of itself
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.getByTestId("copy-answer").last().click();
      const toast = page.getByTestId("composer-toasts").locator(".k-toast");
      await expect(toast).toHaveText("Copied");
      await shot(page, "send-8b-copied");
      await expect(toast).toHaveCount(0, { timeout: 8_000 });
      // too long: past the limit the counter turns red, Send waits, and a line offers Attach as file
      // (filled as a paste fills it, past the limit at once, as chat-box.spec.ts does)
      await box.fill("ก".repeat(20_001));
      await expect(page.getByTestId("composer-too-long")).toBeVisible();
      await shot(page, "send-9-too-long");
      await box.fill("Is the parcel for Khun Mali out yet?");
      // offline: the box waits with Connecting…, and says the words are kept
      await goOffline(page);
      await shot(page, "send-10-offline");
    });
  });
}
