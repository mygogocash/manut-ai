// Settings › Updates › Channel (items 141c and 111f; the page is item 326's): Stable only in a build without the alpha key; Stable and
// Alpha (early builds) in one that holds it, where Alpha is the person's own opt-in behind one confirm. The page names a
// channel to the shell and never an address or key (src/sidebar/updateChannel.ts), so what is checked here is the choice,
// the confirm, that the choice is kept, the going-back line, and that the Mac App Store edition shows no such row (its own
// spec, app-store.spec.ts, shows the store's line instead).
import { expect, test, type Page } from "@playwright/test";
import { chatOpen } from "./start";

/** The dev stand-ins for a build made with the alpha key, and for an Alpha build itself (updateChannel.ts). */
async function asBuild(page: Page, { alphaKey, alphaBuild = false }: { alphaKey: boolean; alphaBuild?: boolean }) {
  await page.addInitScript(
    ([key, build]) => {
      Object.assign(globalThis, { __manutAlphaKey: key, __manutNightly: build });
    },
    [alphaKey, alphaBuild] as const,
  );
}

async function openSettings(page: Page) {
  await page.goto("/");
  await chatOpen(page);
  await page.getByTestId("nav-settings").click();
  // the channel is a row of the Updates page, in the App group (item 326); it was a row of General › System
  await page.getByTestId("settings-nav-updates").click();
}

const kept = (page: Page) => page.evaluate(() => localStorage.getItem("manut.update.channel"));

test("a build without the alpha key offers Stable only and says where to download an Alpha build", async ({ page }) => {
  await openSettings(page);
  const seg = page.getByTestId("update-channel-seg");
  await expect(seg.getByRole("radio")).toHaveCount(1);
  await expect(seg.getByRole("radio", { name: "Stable" })).toBeChecked();
  await expect(page.getByTestId("updates-page")).toContainText("newest nightly-<date> release at github.com/mygogocash/manut-ai/releases");
});

test("a build without the alpha key reads a previously kept Alpha as Stable after reopening", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("manut.update.channel", "nightly"));
  await openSettings(page);
  await expect(page.getByTestId("update-channel-seg").getByRole("radio", { name: "Stable" })).toBeChecked();
  await expect(page.getByTestId("update-channel-seg").getByRole("radio")).toHaveCount(1);
  await page.reload();
  await chatOpen(page);
  await page.getByTestId("nav-settings").click();
  await page.getByTestId("settings-nav-updates").click();
  await expect(page.getByTestId("update-channel-seg").getByRole("radio", { name: "Stable" })).toBeChecked();
});

test("a stable build holding the alpha key asks once before Alpha, keeps the choice, and goes back to Stable", async ({ page }) => {
  await asBuild(page, { alphaKey: true });
  await openSettings(page);
  const system = page.getByTestId("updates-page");
  const seg = page.getByTestId("update-channel-seg");
  await expect(seg.getByRole("radio", { name: "Stable" })).toBeChecked();
  await expect(seg.getByRole("radio", { name: "Alpha (early builds)" })).toBeVisible();
  await expect(system).toContainText("Alpha gets new features sooner, and they may have rough edges. You can go back to Stable any time.");
  await expect(system).not.toContainText("newest nightly-<date> release");
  expect(await kept(page)).toBeNull();

  // Cancel keeps Stable and keeps nothing
  await seg.getByRole("radio", { name: "Alpha (early builds)" }).click();
  await expect(page.getByTestId("alpha-ask")).toContainText("Get early builds?");
  await page.getByTestId("alpha-ask-no").click();
  await expect(page.getByTestId("alpha-ask")).toHaveCount(0);
  await expect(seg.getByRole("radio", { name: "Stable" })).toBeChecked();
  expect(await kept(page)).toBeNull();
  // the focus comes back to the Alpha option the keyboard user chose, not to the top of the page
  await expect(seg.getByRole("radio", { name: "Alpha (early builds)" })).toBeFocused();

  // Esc is a way out too, and returns the focus the same way
  await seg.getByRole("radio", { name: "Alpha (early builds)" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("alpha-ask")).toHaveCount(0);
  await expect(seg.getByRole("radio", { name: "Alpha (early builds)" })).toBeFocused();

  // Use Alpha turns it on, and choosing Alpha again asks nothing
  await seg.getByRole("radio", { name: "Alpha (early builds)" }).click();
  await page.getByTestId("alpha-ask-yes").click();
  await expect(seg.getByRole("radio", { name: "Alpha (early builds)" })).toBeChecked();
  expect(await kept(page)).toBe("nightly");
  await seg.getByRole("radio", { name: "Alpha (early builds)" }).click();
  await expect(page.getByTestId("alpha-ask")).toHaveCount(0);

  // kept: a reload comes back on Alpha with no confirm
  await page.reload();
  await chatOpen(page);
  await page.getByTestId("nav-settings").click();
  await page.getByTestId("settings-nav-updates").click();
  await expect(page.getByTestId("update-channel-seg").getByRole("radio", { name: "Alpha (early builds)" })).toBeChecked();
  await expect(page.getByTestId("alpha-ask")).toHaveCount(0);

  // back to Stable asks nothing and leaves nothing behind
  await page.getByTestId("update-channel-seg").getByRole("radio", { name: "Stable" }).click();
  await expect(page.getByTestId("alpha-ask")).toHaveCount(0);
  expect(await kept(page)).toBeNull();
});

test("on an Alpha build, going back to Stable says the next Stable release newer than this build will install", async ({ page }) => {
  await asBuild(page, { alphaKey: true, alphaBuild: true });
  await page.addInitScript(() => localStorage.setItem("manut.update.channel", "nightly"));
  await openSettings(page);
  const system = page.getByTestId("updates-page");
  await expect(system).not.toContainText("You will get the next Stable release");
  await page.getByTestId("update-channel-seg").getByRole("radio", { name: "Stable" }).click();
  await expect(system).toContainText("This is an Alpha build. You will get the next Stable release that is newer than this one, and stay on this build until then.");
});

test("the Mac App Store edition has no channel row", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__manutAppStore = true;
  });
  await openSettings(page);
  await expect(page.getByTestId("updates-page")).toContainText("Mac App Store");
  await expect(page.getByTestId("update-channel-seg")).toHaveCount(0);
});
