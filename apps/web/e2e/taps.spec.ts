import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

// The buttons an owner presses, pressed the way a thumb does: with touch events, on each phone. owner-pages.spec.ts
// already taps Approve, Allow and No on its way to each state it measures (the permission step, a send under way, a
// send that fails); this goes through what each button does, step by step, and presses the ones that spec does not:
// Not now, the deletion page's two buttons, and Try again. A tap fails here when something covers the button or when
// a press does not do what its words say. Colour changes nothing a button does, so these run in light only.
//
// Practice mode sends nothing and deletes nothing real; the fake settles a send about five seconds after the press.

const tap = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).tap();
const shows = (page: Page, text: string | RegExp) => expect(page.getByText(text).first()).toBeVisible();

test("Approve asks for the one-time permission, Not now goes back, and Allow sends the reply", async ({ page }) => {
  await page.goto("/approve/demo");
  await tap(page, "Approve");
  await shows(page, "Allow Manut AI to send messages for Northlight Studio on LINE");

  // Not now: back to the request, nothing sent, and the question is still there to answer.
  await tap(page, "Not now");
  await shows(page, "Sends a reply to Ploy on LINE.");
  await expect(page.getByRole("button", { name: "Approve", exact: true })).toBeEnabled();

  // Approve again, give the permission, and the reply goes: under way first, then sent.
  await tap(page, "Approve");
  await tap(page, "Allow and send this reply");
  await shows(page, "Approved. Sending the reply to Ploy.");
  await shows(page, "Approved. Nam sent the reply to Ploy.");
  await expect(page.getByRole("button")).toHaveCount(0);

  // The permission is given once: another reply of the same shop goes without asking again.
  await page.goto("/approve/demo-unknown");
  await tap(page, "Approve");
  await shows(page, "Approved. Sending the reply to");
});

test("No declines the reply, and nothing is sent", async ({ page }) => {
  await page.goto("/approve/demo");
  await tap(page, "Not now");
  await shows(page, "You said no. Nothing was sent to Ploy.");
  await expect(page.getByRole("button")).toHaveCount(0);
});

test("Keep it keeps the workspace's data, with nothing typed", async ({ page }) => {
  await page.goto("/delete/demo-delete");
  await tap(page, "Keep it");
  await shows(page, "You kept your data. Nothing was deleted.");
  await expect(page.getByRole("button")).toHaveCount(0);
});

test("Delete forever waits for the workspace's name, then deletes the workspace's data (a practice workspace's)", async ({ page }) => {
  await page.goto("/delete/demo-delete");
  // The focus starts in the name field, and the button that is off says why.
  const field = page.getByLabel("Type the workspace's name to confirm");
  await expect(field).toBeFocused();
  const remove = page.getByRole("button", { name: "Delete forever", exact: true });
  await expect(remove).toBeDisabled();
  await shows(page, "Type the workspace's name to enable");
  // Almost the name is not the name, and nothing is sent by pressing a button that is off.
  await field.fill("Khao Soi Nimma");
  await expect(remove).toBeDisabled();
  await field.fill("  Noi Photography ");
  await expect(remove).toBeEnabled();
  await remove.tap();
  await shows(page, "Done. Noi Photography's data is deleted.");
  await expect(page.getByRole("button")).toHaveCount(0);
});

for (const [name, path] of [["approval", "/approve/demo-offline"], ["deletion", "/delete/demo-delete-offline"]] as const) {
  test(`Try again asks for the ${name} page's request again`, async ({ page }) => {
    await page.goto(path);
    await shows(page, "Could not load this request");
    // The page swaps the notice for its loading skeleton while it asks again; a watcher records that it did, because
    // the skeleton is on screen for only as long as the practice fake takes to answer.
    await page.evaluate(() => {
      const seen = window as unknown as { __askedAgain?: boolean };
      new MutationObserver(() => {
        if (document.querySelector("[aria-busy='true']")) seen.__askedAgain = true;
      }).observe(document.body, { subtree: true, childList: true, attributes: true });
    });
    await tap(page, "Try again");
    await page.waitForFunction(() => (window as unknown as { __askedAgain?: boolean }).__askedAgain === true);
    // The sample connection stays down, so the notice is back, with its button.
    await shows(page, "Could not load this request");
    await expect(page.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
  });
}

/// Signs in on the join page or the owner's app with practice's one code, as a thumb does.
async function signIn(page: Page): Promise<void> {
  await page.getByLabel("Email").fill("noi@khaosoi.example");
  await tap(page, "Send code");
  await page.getByLabel("6-digit code").fill("123456");
}

test("the owner's app: Approve sends a reply, Decline says no, and a helper's books wait for the owner", async ({ page }) => {
  await page.goto("/app/");
  await signIn(page);
  await page.getByRole("link", { name: "Needs you", exact: true }).tap();
  const card = (request: string) => page.locator(`[data-ask="${request}"]`);
  await card("practice-bm-late").getByRole("button", { name: "Approve", exact: true }).tap();
  await expect(card("practice-bm-late").getByText("Approved. Practice sends nothing.")).toBeVisible();
  await card("practice-ksn-hours").getByRole("button", { name: "Decline", exact: true }).tap();
  await expect(card("practice-ksn-hours").getByText("You said no. Nothing was sent.")).toBeVisible();
  // Ton's books at the shop Noi helps at: approval-core's rule leaves them to the owner, so there is nothing to press.
  await shows(page, "Only the owner can approve changes to the workspace's own records. It waits for Lek.");
  await expect(card("practice-ksn-books").getByRole("button")).toHaveCount(0);
});

test("the owner's app: Sign out goes back to signing in", async ({ page }) => {
  await page.goto("/app/");
  await signIn(page);
  await page.getByRole("link", { name: "Workspaces", exact: true }).tap();
  await tap(page, "Sign out");
  await shows(page, "Sign in to Manut AI");
});

test("the join page: Switch account goes back to signing in", async ({ page }) => {
  await page.goto("/join/demo-join-wrong");
  await signIn(page);
  await shows(page, "This invite to Noi Photography is for another email address");
  // The one thing to do has the focus, so a keyboard or a screen reader starts on it (the flow's last block).
  await expect(page.getByRole("button", { name: "Switch account", exact: true })).toBeFocused();
  await tap(page, "Switch account");
  await shows(page, "You've been invited to help with a workspace on Manut AI");
});

test("the join page: Continue in the browser opens the owner's app, which asks to sign in as it does for anyone", async ({ page }) => {
  await page.goto("/join/demo-join");
  await signIn(page);
  await shows(page, "You've joined Noi Photography.");
  const next = page.getByRole("link", { name: "Continue in the browser", exact: true });
  await expect(next).toBeFocused();
  await next.tap();
  await expect(page).toHaveURL(/\/app\/$/);
  await shows(page, "Sign in to Manut AI");
});

test("the join page: Try again asks the link again, and says so when it still cannot be reached", async ({ page }) => {
  await page.goto("/join/demo-join-offline");
  await signIn(page);
  await shows(page, "We could not confirm whether you joined. Check your connection and try again.");
  await expect(page.getByRole("button", { name: "Try again", exact: true })).toBeFocused();
  // The card swaps for its checking card while it asks again; a watcher records that it did, because the practice
  // fake answers at once.
  await page.evaluate(() => {
    const seen = window as unknown as { __checked?: boolean };
    new MutationObserver(() => {
      if (document.body.textContent?.includes("Checking your link…")) seen.__checked = true;
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await tap(page, "Try again");
  await page.waitForFunction(() => (window as unknown as { __checked?: boolean }).__checked === true);
  await shows(page, "We could not confirm whether you joined. Check your connection and try again.");
  await expect(page.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
});
