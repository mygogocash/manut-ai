// The browser page's Open on that machine for a listed project (item 278p) in the phone engines: permission and empty-list
// hiding, tap targets and zero overflow at phone sizes, passkey confirmation, focus return after busy, switching cleanly
// between machine overview and coding chat lane card, refusal display, and focus recovery on permission withdrawal.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import type { Probe } from "./machine-editor";

const probe = (page: Page) => page.evaluate(() => {
  const p = (window as unknown as { __editor: Probe }).__editor;
  return { sent: p.sent, signed: p.signed, storage: localStorage.length + sessionStorage.length };
});

async function fitAndTargets(page: Page) {
  const card = page.getByTestId("machine-editor");
  for (const control of await card.locator("select, button").all()) {
    const box = await control.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
    expect(box?.width).toBeGreaterThanOrEqual(44);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test("project picker on phone sizes: hidden without Terminal or projects, fits every screen, confirms passkey, returns focus, and writes no storage", async ({ page }) => {
  for (const state of ["denied", "watch", "empty"]) {
    await page.goto(`/e2e/machine-editor.html?state=${state}`);
    await expect.poll(async () => (await probe(page)).sent.some((r) => r.t === (state === "empty" ? "projects" : "status"))).toBe(true);
    await expect(page.getByTestId("machine-editor")).toHaveCount(0);
    expect((await probe(page)).signed).toBe(0);
  }

  await page.goto("/e2e/machine-editor.html?state=confirm");
  const projectSelect = page.getByLabel("Project", { exact: true });
  await expect(projectSelect).toBeVisible();
  await expect(page.getByTestId("machine-editor")).toHaveCount(1);
  await fitAndTargets(page);

  await projectSelect.selectOption("p-till");
  await page.getByLabel("Editor", { exact: true }).selectOption("zed");
  const openButton = page.getByTestId("machine-editor-open");
  await openButton.focus();
  await openButton.click();

  // First passkey prompt was closed, so Confirm appears and nothing signed has gone out yet.
  const content = page.locator(".machine-content");
  const confirmButton = content.getByRole("button", { name: "Confirm", exact: true });
  await expect(confirmButton).toBeVisible();
  await expect(openButton).toBeDisabled();
  await expect(page.getByTestId("machine-editor-opened")).toHaveCount(0);
  expect((await probe(page)).sent.filter((r) => r.t === "editor_open" && "passkey" in r)).toEqual([]);

  await confirmButton.click();
  await expect(page.getByTestId("machine-editor-opened")).toHaveText("Opened in Zed on Practice Mini's screen.");
  await expect(content.getByRole("status")).toHaveText("Done on this machine.");
  await expect(openButton).toBeEnabled();
  await expect(openButton).toBeFocused();
  await fitAndTargets(page);

  const after = await probe(page);
  expect(after.signed).toBe(2);
  expect(after.storage).toBe(0);
  const signed = after.sent.find((r) => r.t === "editor_open" && "passkey" in r);
  expect(signed).toMatchObject({ t: "editor_open", project: "p-till", editor: "zed" });
  expect("chat" in (signed ?? {})).toBe(false);
});

test("switches between overview project picker and open coding chat lane card, surfaces refusals, and recovers focus on permission withdrawal", async ({ page }) => {
  await page.goto("/e2e/machine-editor.html?state=refused");
  await expect(page.getByTestId("machine-editor-project")).toBeVisible();
  await page.getByTestId("machine-editor-open").click();
  await expect(page.locator(".machine-content").getByRole("status")).toHaveText("That project is not on your Mac's list now.");
  await expect(page.getByTestId("machine-editor-opened")).toHaveCount(0);
  expect((await probe(page)).signed).toBe(0);

  await page.goto("/e2e/machine-editor.html");
  await expect(page.getByTestId("machine-editor-project")).toBeVisible();
  await expect(page.getByTestId("machine-editor")).toHaveCount(1);

  // Opening a coding chat shows only the lane card, with no project picker and no duplicate editor card.
  await page.getByRole("button", { name: /Fix cart total/ }).click();
  await expect(page.getByTestId("machine-editor-project")).toHaveCount(0);
  await expect(page.getByTestId("machine-editor")).toHaveCount(1);
  await expect(page.getByTestId("machine-editor")).toContainText("Opens this lane's folder on Practice Mini's own screen");

  // Returning to All chats restores the project picker, and withdrawing Terminal moves focus off the removed select.
  await page.getByRole("button", { name: "All chats", exact: true }).click();
  const projectSelect = page.getByTestId("machine-editor-project");
  await expect(projectSelect).toBeVisible();
  await projectSelect.focus();
  await page.evaluate(() => (window as unknown as { __editor: Probe }).__editor.narrow());
  await expect(page.getByTestId("machine-editor")).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement !== document.body && document.activeElement !== null)).toBe(true);
});
