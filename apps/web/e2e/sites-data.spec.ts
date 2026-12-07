import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { findProblems, percent, setTextScale, TEXT_SCALES } from "./layout";

// Sites and Data controls of the owner's web app in the mobile shell (item 344b), with its switch on (`?shell=1`), against the web's
// own fake API (practice mode: no backend). The practice person owns Northlight Studio and helps at Noi Photography. On every phone project,
// in light and dark: Sites and Data controls hold at every text size within 360 or 375 points; a sign-in's password is typed into a
// password field for a new password and is gone from it once sent, and nowhere on the page after; removing asks first; Google sends a
// month as a draft in practice; the export downloads a file; a chat is deleted in three steps, and Back from its question deletes
// nothing; the account's Delete waits for the exact name and then signs out; and a helper's workspace has none of it.
// `MANUT_CONTROLS_SHOTS=<folder>` saves a picture of each place, for a person to look at.

const EMAIL = "noi@khaosoi.example";
const CODE = "123456";
const SECRET = "practice-only-Passw0rd";
const shots = process.env.MANUT_CONTROLS_SHOTS;

async function scaleText(page: Page, factor: number): Promise<void> {
  await page.evaluate((f) => document.documentElement.style.setProperty("--ui-scale", String(f)), factor);
  await setTextScale(page, factor);
}

async function unroll(page: Page): Promise<void> {
  await page.addStyleTag({
    content: ".pf.pf-shell, .pf-shell .pf-main, .pf-shell .ps-body, .pf-shell .pf-scroll { height: auto !important; max-height: none !important; overflow: visible !important; }",
  });
}

/// As e2e/controls.spec.ts: the kit's switch and checkbox are drawn smaller than 44 and given their press area by the kit itself.
async function problems(page: Page, screen: number): Promise<string[]> {
  return (await findProblems(page, screen)).filter((line) => !/^<button\.k-switch> ".*" is 28px tall/.test(line) && !/^<input\.k-check>/.test(line));
}

async function signIn(page: Page): Promise<void> {
  await page.goto("/app/?shell=1");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByRole("button", { name: "Send code", exact: true }).tap();
  await page.getByLabel("6-digit code").fill(CODE);
  await page.getByRole("heading", { name: /^Good (morning|afternoon|evening), Fon$/ }).waitFor();
  await page.getByTestId("shell-tab-more").tap();
  await page.getByTestId("more-grid").waitFor();
}

const slug = (info: { project: { name: string } }, ...parts: string[]) => `${shots}/${[info.project.name, ...parts].join("-").replace(/[^\w%-]+/g, "_")}.png`;

for (const scheme of ["light", "dark"] as const) {
  test.describe(`Sites and Data controls, ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    test("Sites holds at every text size; a password goes once and is gone; removing asks first; Google sends a draft", async ({ page }, info) => {
      await signIn(page);
      await page.getByTestId("more-tile-sites").tap();
      await expect(page.getByTestId("phone-title")).toHaveText("Sites");
      await expect(page.getByTestId("sign-in")).toHaveCount(2);
      await expect(page.getByTestId("outpost")).toHaveCount(2);
      await expect(page.getByTestId("google-state")).toHaveAttribute("data-connected", "yes");
      const screen = page.viewportSize()?.width ?? 0;
      expect(screen).toBeGreaterThan(0);
      if (shots) await page.screenshot({ path: slug(info, "sites", scheme, "100%"), fullPage: true });

      // A new password for the broken sign-in: the browser's password field for a new one, empty once sent.
      const lazada = page.locator('[data-sign-in="si-lazada"]');
      await expect(lazada.getByTestId("sign-in-password")).toContainText("The site refused the password");
      await lazada.getByTestId("sign-in-password-open").tap();
      const field = page.getByTestId("password-field");
      await expect(field).toHaveAttribute("type", "password");
      await expect(field).toHaveAttribute("autocomplete", "new-password");
      await field.fill(SECRET);
      if (shots) await page.screenshot({ path: slug(info, "sites-password", scheme, "100%") });
      await page.getByTestId("password-save").tap();
      await expect(page.getByTestId("sign-ins-said")).toHaveText("Saved.");
      await expect(lazada.getByTestId("sign-in-password")).not.toContainText("refused");
      expect(await page.content()).not.toContain(SECRET);
      expect(await page.evaluate(() => [...document.querySelectorAll("input")].map((i) => i.value))).not.toContain(SECRET);

      // Removing a sign-in asks once, naming it; Keep it leaves it.
      const shopee = page.locator('[data-sign-in="si-shopee"]');
      await shopee.getByTestId("sign-in-remove").tap();
      await expect(shopee.getByTestId("sign-in-remove-ask")).toContainText("Shopee Seller Centre (baanmali.official)");
      await shopee.getByTestId("remove-keep").tap();
      await expect(page.getByTestId("sign-in")).toHaveCount(2);
      await shopee.getByTestId("sign-in-remove").tap();
      await shopee.getByTestId("remove-yes").tap();
      await expect(page.getByTestId("sign-in")).toHaveCount(1);

      // A machine is renamed.
      const cloud = page.locator('[data-outpost="op-cloud"]');
      await cloud.getByTestId("outpost-rename-open").tap();
      await page.getByTestId("outpost-name").fill("Office cloud");
      await page.getByTestId("outpost-rename-save").tap();
      await expect(cloud).toContainText("Office cloud");

      // Ton's books for last month: a draft in practice, nothing sent to Google.
      await page.getByTestId("books-send").tap();
      await expect(page.getByTestId("google-said")).toContainText("Ton kept a draft.");

      await unroll(page);
      for (const scale of TEXT_SCALES) {
        await scaleText(page, scale);
        expect.soft(await problems(page, screen), `Sites at ${percent(scale)} text on a ${screen}px screen`).toEqual([]);
        if (shots && scale === 1.5) await page.screenshot({ path: slug(info, "sites", scheme, "150%"), fullPage: true });
      }
    });

    test("Data controls holds at every text size; export saves a file; a chat goes in three steps; the account goes on its exact name", async ({ page }, info) => {
      await signIn(page);
      await page.getByTestId("more-settings").tap();
      await page.getByTestId("settings-data").tap();
      await expect(page.getByTestId("phone-title")).toHaveText("Data controls");
      await expect(page.getByTestId("chat")).toHaveCount(2);
      const screen = page.viewportSize()?.width ?? 0;
      if (shots) await page.screenshot({ path: slug(info, "data", scheme, "100%"), fullPage: true });

      const download = page.waitForEvent("download");
      await page.getByTestId("export").tap();
      expect((await download).suggestedFilename()).toMatch(/^manut-ai-export-shop-baanmali-\d{4}-\d{2}-\d{2}\.json$/);
      await expect(page.getByTestId("export-said")).toContainText("Saved as manut-ai-export-shop-baanmali-");

      // Back from the question deletes nothing: the chat is there when Data controls is opened again.
      const post = page.locator('[data-chat="cht-practice-1"]');
      await post.getByTestId("chat-delete").tap();
      await expect(post.getByTestId("chat-delete-ask")).toContainText("“What should I post this week?”");
      if (shots) await page.screenshot({ path: slug(info, "data-chat", scheme, "100%") });
      await page.getByTestId("shell-back").tap();
      await expect(page.getByTestId("phone-title")).toHaveText("More");
      await page.evaluate(() => {
        window.location.hash = "data";
      });
      await expect(page.getByTestId("chat")).toHaveCount(2);

      // Keep it, then Delete it.
      await post.getByTestId("chat-delete").tap();
      await post.getByTestId("chat-delete-keep").tap();
      await expect(page.getByTestId("chat")).toHaveCount(2);
      await post.getByTestId("chat-delete").tap();
      await post.getByTestId("chat-delete-yes").tap();
      await expect(page.getByTestId("chat")).toHaveCount(1);
      await expect(page.getByTestId("chats-said")).toHaveText("The chat is deleted.");

      await unroll(page);
      for (const scale of TEXT_SCALES) {
        await scaleText(page, scale);
        expect.soft(await problems(page, screen), `Data controls at ${percent(scale)} text on a ${screen}px screen`).toEqual([]);
      }
      await scaleText(page, 1);

      // Delete my account waits for the exact name, then signs the app out.
      const button = page.getByTestId("account-delete");
      await expect(button).toBeDisabled();
      await page.getByLabel("Type Northlight Studio").fill("northlight studio");
      await expect(button).toBeDisabled();
      await page.getByLabel("Type Northlight Studio").fill("Northlight Studio");
      await expect(button).toBeEnabled();
      if (shots) await page.screenshot({ path: slug(info, "data-account", scheme, "100%") });
      await button.tap();
      await expect(page.getByLabel("Email")).toBeVisible();
    });

    test("a helper's workspace has no Sites tile and no Data controls row, and their addresses go to More", async ({ page }) => {
      await signIn(page);
      await expect(page.getByTestId("more-tile-sites")).toBeVisible();
      await page.getByTestId("more-settings").tap();
      await expect(page.getByTestId("settings-data")).toBeVisible();
      await page.getByTestId("settings-workspaces").getByText("Noi Photography").tap();
      await expect(page.getByTestId("settings-data")).toHaveCount(0);
      await page.getByTestId("settings-close").tap();
      await expect(page.getByTestId("more-tile-sites")).toHaveCount(0);
      for (const name of ["sites", "data"]) {
        await page.evaluate((n) => {
          window.location.hash = n;
        }, name);
        await expect(page.getByTestId("phone-title")).toHaveText("More");
      }
    });
  });
}
