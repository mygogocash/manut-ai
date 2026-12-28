// U3 Chat & Desk browser checks (ChatNew, ChatOne, ChatResult, ChatStop, ChatCut, DeskOne, DeskBack, DarkDesk)
// in light + dark, English + Thai, at desktop (1440x900) and narrow (390x844), plus data-text="largest" safety.
// When PLAYWRIGHT_OUT_DIR or MANUT_SHOTS is set, writes visual review PNGs there.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openHistory } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const SHOT_DIR = process.env.MANUT_SHOTS || process.env.PLAYWRIGHT_OUT_DIR || "";

test.use({
  storageState: {
    cookies: [],
    origins: [
      {
        origin: `http://127.0.0.1:${PORT}`,
        localStorage: [
          { name: "manut.onboarded", value: "1" },
          { name: "manut.notify.quiet", value: "00:00-00:00" },
        ],
      },
    ],
  },
});

async function openPractice(page: Page, opts: { theme: "light" | "dark"; lang: "en" | "th"; text?: "medium" | "largest" }) {
  await page.addInitScript(
    ({ theme, lang, text }) => {
      (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
      localStorage.setItem("manut.theme", theme);
      localStorage.setItem("manut.lang", lang);
      localStorage.removeItem("manut.side.hidden");
      localStorage.setItem("manut.look", JSON.stringify({ font: "manut", text: text ?? "medium" }));
    },
    opts,
  );
  await page.goto("/");
}

async function capture(page: Page, name: string) {
  if (!SHOT_DIR) return;
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(SHOT_DIR, `u3-${name}.png`), animations: "disabled", caret: "hide" });
}

async function openMemberChat(page: Page, member: "pim" | "nam" | "ton") {
  await page.getByTestId("menu-team").click();
  await page.getByTestId(`team-${member}`).click();
  await page.getByTestId("member-message").click();
  await expect(page.getByTestId("timeline")).toBeVisible();
}

test("ChatResult and DeskOne render cleanly in English light and dark at 1440x900 with member portrait and no DeskMany", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPractice(page, { theme: "light", lang: "en" });
  await openMemberChat(page, "pim");

  // ChatResult: draft card under Pim's answer has clean surface styling and opens the desk beside the chat.
  const card = page.getByTestId("draft-card");
  await expect(card).toBeVisible();
  await capture(page, "chat-result-en-light-1440");

  await card.click();
  await expect(page.getByTestId("canvas")).toBeVisible();
  await expect(page.getByTestId("canvas-face")).toBeVisible();
  await expect(page.getByTestId("canvas-draft")).toBeVisible();
  // DeskMany must remain strictly off by default until item 385d.
  await expect(page.getByTestId("desk-many")).toHaveCount(0);
  await expect(page.getByTestId("desk-many-toggle")).toHaveCount(0);
  await capture(page, "desk-draft-en-light-1440");

  // Switch to steps view (DeskOne) and dark mode (DarkDesk).
  await page.getByTestId("canvas-see-steps").click();
  await expect(page.getByTestId("canvas-steps")).toBeVisible();
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await capture(page, "dark-desk-en-1440");

  // No horizontal overflow at 1440x900.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("DeskOne and DeskBack lookback render cleanly in Thai light and dark at 1440x900", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPractice(page, { theme: "light", lang: "th" });
  await openHistory(page);
  await page.getByTestId("history-row").filter({ hasText: "Replies about overdue invoices" }).first().click();

  await expect(page.getByTestId("canvas")).toBeVisible();
  await expect(page.getByTestId("canvas-face")).toBeVisible();
  await expect(page.getByTestId("canvas-steps")).toBeVisible();
  await capture(page, "desk-one-th-light-1440");

  // Open Replay scrubber (DeskBack) and check lookback state.
  await page.getByTestId("canvas-replay").click();
  await expect(page.getByTestId("canvas-scrubber")).toBeVisible();
  await expect(page.getByTestId("page-job")).toHaveAttribute("data-scrubbing", "true");
  await capture(page, "desk-back-th-light-1440");

  // DarkDesk in Thai.
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await capture(page, "dark-desk-th-1440");

  // Close scrubber with Escape first (keeping focus inside scrubber), then canvas with second Escape.
  await page.getByTestId("canvas-scrubber-slider").focus();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("canvas-scrubber")).toHaveCount(0);
  await expect(page.getByTestId("canvas")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("canvas")).toHaveCount(0);
});

test("narrow 390x844 view in English and Thai keeps chat and overlay desk readable without clipping", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPractice(page, { theme: "light", lang: "th" });
  await openMemberChat(page, "pim");
  // Collapse the desktop sidebar so the narrow 390px chat and overlay desk occupy the full viewport width.
  await page.getByTestId("menu-hide").click();
  await expect(page.getByTestId("draft-card")).toBeVisible();
  await capture(page, "chat-th-light-390");

  await page.getByTestId("draft-card").click();
  await expect(page.getByTestId("canvas")).toHaveAttribute("data-over", "true");
  await expect(page.getByTestId("canvas-face")).toBeVisible();
  await capture(page, "desk-th-light-390");

  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await capture(page, "desk-th-dark-390");

  // Confirm close button is reachable inside the 390px viewport and returns cleanly to chat.
  await page.getByTestId("canvas-close").click();
  await expect(page.getByTestId("canvas")).toHaveCount(0);

  // Switch to English + Largest text (125%) at 390px and confirm chat & composer remain reachable without clipping.
  await openPractice(page, { theme: "dark", lang: "en", text: "largest" });
  await openMemberChat(page, "pim");
  await page.getByTestId("menu-hide").click();
  await expect(page.getByTestId("composer").first()).toBeVisible();
  await capture(page, "chat-en-dark-largest-390");
});
