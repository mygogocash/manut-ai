// Chats stay on this computer (item 400): verifies the reopened cut-short state + manual Try again,
// unreadable chat banner with no crash, non-keychain OS notice, and Settings › General › "Delete all chats on this computer".
import { expect, test } from "@playwright/test";
import { chatResume, settingsFromMenu } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);

test.use({
  storageState: {
    cookies: [],
    origins: [
      {
        origin: `http://127.0.0.1:${PORT}`,
        localStorage: [
          { name: "manut.onboarded", value: "1" },
          { name: "manut.lang", value: "en" },
          { name: "manut.notify.quiet", value: "00:00-00:00" },
          { name: "manut.resume", value: chatResume("buddy") },
        ],
      },
    ],
  },
});

test.describe("Chats stay on this computer (item 400)", () => {
  test("shows 'This answer was cut short' and Try again for an unanswered message after restart without resending", async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>;
      w.__MANUT_IN_PROCESS__ = true;
      w.__manutChatLogSeed = {
        "main-buddy": [
          {
            v: 1,
            id: "u-cut-1",
            chat: "main-buddy",
            seq: 1,
            at: 1_735_257_600_000,
            place: "computer",
            by: { kind: "owner" },
            what: { type: "message", text: "Check yesterday's numbers" },
          },
          {
            v: 1,
            id: "x-unknown-2",
            chat: "main-buddy",
            seq: 2,
            at: 1_735_257_601_000,
            place: "computer",
            by: { kind: "member", id: "buddy" },
            what: { type: "future_job_event", taskId: "t-1" },
          },
        ],
      };
    });

    await page.goto("/");
    await expect(page.getByTestId("timeline")).toContainText("Check yesterday's numbers");
    await expect(page.getByTestId("answer-cut-short")).toContainText("This answer was cut short.");
    await expect(page.getByTestId("cut-short-retry")).toHaveText("Try again");
    // Unknown what.type draws nothing, and nothing was resent automatically.
    await expect(page.getByTestId("bubble-bot")).toHaveCount(0);

    // Clicking Try again sends the message manually and clears the cut-short state cleanly.
    await page.getByTestId("cut-short-retry").click();
    await expect(page.getByTestId("answer-cut-short")).toHaveCount(0);
    await expect(page.getByTestId("bubble-bot").first()).toBeVisible();
  });

  test("shows unreadable banner with no crash when the sealed chat file cannot be read", async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>;
      w.__MANUT_IN_PROCESS__ = true;
      w.__manutChatLogUnreadable = ["main-buddy"];
    });

    await page.goto("/");
    await expect(page.getByTestId("chat-unreadable")).toContainText("This chat could not be read.");
  });

  test("shows notice when keychain is unavailable on this computer", async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>;
      w.__MANUT_IN_PROCESS__ = true;
      w.__manutChatLogStatus = "unavailable";
    });

    await page.goto("/");
    await expect(page.getByTestId("chat-not-kept")).toContainText("This chat goes when the app closes.");
  });

  test("deletes all saved chats from Settings and reloads Buddy's chat cleanly without hanging on Loading", async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>;
      w.__MANUT_IN_PROCESS__ = true;
      w.__manutChatLogSeed = {
        "main-buddy": [
          {
            v: 1,
            id: "u-seed-del",
            chat: "main-buddy",
            seq: 1,
            at: 1_735_257_600_000,
            place: "computer",
            by: { kind: "owner" },
            what: { type: "message", text: "Saved prompt to delete" },
          },
          {
            v: 1,
            id: "a-seed-del",
            chat: "main-buddy",
            seq: 2,
            at: 1_735_257_601_000,
            place: "computer",
            by: { kind: "member", id: "buddy" },
            what: { type: "message", text: "Saved reply to delete", ended: "whole" },
          },
        ],
      };
    });

    await page.goto("/");
    await expect(page.getByTestId("timeline")).toContainText("Saved prompt to delete");

    // Open Settings › General and exercise "Delete all chats on this computer".
    await settingsFromMenu(page);
    await expect(page.getByTestId("set-local-chats")).toBeVisible();
    const deleteBtn = page.getByTestId("lchat-delete-btn");
    await deleteBtn.click();
    await expect(page.getByTestId("lchat-delete-dialog")).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(page.getByTestId("lchat-delete-dialog")).toHaveCount(0);
    await expect(deleteBtn).toBeFocused();

    await deleteBtn.click();
    await page.getByTestId("lchat-delete-confirm").click();
    await expect(page.getByTestId("lchat-delete-status")).toHaveText("All chats on this computer were deleted.");
    await expect(page.getByTestId("lchat-delete-dialog")).toHaveCount(0);
    await expect(deleteBtn).toBeFocused();

    // Closing Settings returns to Buddy's chat freshly reloaded (never stuck on Loading, saved lines gone).
    await page.getByTestId("settings-close").click();
    await expect(page.getByTestId("timeline")).not.toContainText("Saved prompt to delete");
    await expect(page.getByTestId("timeline")).not.toContainText("Loading");
    await expect(page.getByTestId("bubble-bot").first()).toBeVisible();
  });
});
