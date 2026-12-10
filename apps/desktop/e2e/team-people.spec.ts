// People on My team (item 327; docs/design/redesign/flows/team.md, "Invite a person to help", "A helper's powers and hours") in Practice,
// where the sample shop has Fon the owner, Mint a helper and Beam invited (the mock bridge the rest of the suite uses has no people, so
// the page draws none there). What a string render cannot do is here: the switches that save at once with "Saved" beside them, the invite
// as a dialog with its focus, the removal's question, and the places running out. The rules are Settings › People's (e2e/people.spec.ts).
// Shots: MANUT_SHOTS=<dir> (team-people-<what>.png).
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const PORT = Number(process.env.MANUT_PORT || 5307);
const SHOTS = process.env.MANUT_SHOTS || "";

test.use({
  permissions: ["clipboard-read", "clipboard-write"],
  storageState: {
    cookies: [],
    origins: [
      {
        origin: `http://127.0.0.1:${PORT}`,
        localStorage: [
          { name: "manut.onboarded", value: "1" },
          { name: "manut.lang", value: "en" },
          // quiet hours would hold notifications back by the hour the suite runs at
          { name: "manut.notify.quiet", value: "00:00-00:00" },
        ],
      },
    ],
  },
});

test.beforeEach(async ({ page }) => {
  // Practice is the app's own runtime, so the page asks for it (`__MANUT_IN_PROCESS__`, src/lib/bridge.ts)
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

async function shot(page: Page, what: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.mouse.move(1270, 810);
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(SHOTS, `team-people-${what}.png`), animations: "disabled", caret: "initial" });
}

async function openTeam(page: Page) {
  await page.goto("/");
  await page.getByTestId("menu-team").click();
  await expect(page.getByTestId("team-people-owner")).toBeVisible();
}

const mint = (page: Page) => page.locator('[data-testid="team-people-helper"][data-helper="practice-helper-mint"]');
const sales = (page: Page) => page.getByRole("switch", { name: "Let Mint see sales, the AI budget and the plan" });
const chats = (page: Page) => page.getByRole("switch", { name: "Let Mint see customer chats and orders" });

test("lists the owner, Mint and Beam under the members' tiles", async ({ page }) => {
  await openTeam(page);
  const [grid, people] = await Promise.all([page.locator('[data-testid="page-team"] ul.tgrid').boundingBox(), page.getByTestId("team-people").boundingBox()]);
  expect(people!.y).toBeGreaterThanOrEqual(grid!.y + grid!.height - 1);
  await expect(page.getByRole("heading", { name: "People" })).toBeVisible();
  await expect(page.getByTestId("team-people-owner")).toContainText("Fon (you)");
  await expect(page.getByTestId("team-people-owner")).toContainText("Owner");
  await expect(mint(page)).toContainText("Mint");
  await expect(mint(page).getByTestId("team-people-since")).toHaveText(/^Helper since \d{1,2} \w+/);
  await expect(mint(page)).toContainText("mint@example.com. Signed in on 2 devices.");
  await expect(mint(page).getByTestId("team-people-last-here")).toContainText("Last here ");
  const beam = page.locator('[data-testid="team-people-invite"]');
  await expect(beam).toHaveCount(1);
  await expect(beam).toContainText("Beam");
  await expect(beam.getByTestId("team-people-invite-tag")).toHaveText("Invited");
  await expect(beam.getByRole("button", { name: "Copy link: Beam" })).toBeVisible();
  await expect(beam.getByRole("button", { name: "Cancel invite: Beam" })).toBeVisible();
  await expect(page.getByTestId("team-people-invite-open")).toBeVisible();
  await shot(page, "list");
});

test("Mint's two switches save at once with a ring and Saved beside them, by the mouse and by the keyboard", async ({ page }) => {
  await openTeam(page);
  await expect(sales(page)).toHaveAttribute("aria-checked", "false");
  await sales(page).click();
  await expect(sales(page)).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("team-people-saved-sales")).toHaveText("Saved");
  await shot(page, "saved");
  await expect(page.getByTestId("team-people-saved-sales")).toHaveCount(0, { timeout: 6000 });
  // the keyboard: Space on a focused switch turns it, and the other switch is as it was
  await chats(page).focus();
  await page.keyboard.press("Space");
  await expect(chats(page)).toHaveAttribute("aria-checked", "true");
  await expect(sales(page)).toHaveAttribute("aria-checked", "true");
  // a switch is held while its change is saving, so a second press waits for the Saved of the first
  await expect(page.getByTestId("team-people-saved-chats")).toHaveText("Saved");
  await page.keyboard.press("Space");
  await expect(chats(page)).toHaveAttribute("aria-checked", "false");
});

test("Pause everyone as a helper's power is drawn off and cannot be turned on, with its reason; payments and deletes are never given", async ({ page }) => {
  await openTeam(page);
  const pause = mint(page).getByRole("switch", { name: "Pause everyone" });
  await expect(pause).toHaveAttribute("aria-checked", "false");
  await expect(pause).toHaveAttribute("aria-disabled", "true");
  // a held switch is aria-disabled, which Playwright reads as not enabled, so the press is forced: it is a person's press that must do nothing
  await pause.click({ force: true });
  await expect(pause).toHaveAttribute("aria-checked", "false");
  await expect(pause).toHaveAccessibleDescription("A helper can't be given Pause everyone yet. Only you can pause the team.");
  await expect(mint(page).getByTestId("team-people-never")).toHaveText("Payments and deletes can never be given to a helper.");
  // nothing here names a payment or a delete as a power
  await expect(mint(page).getByTestId("team-people-powers")).not.toContainText(/pay|delete|refund/i);
});

test("the hours are drawn, held and said: nothing limits when a helper can help yet", async ({ page }) => {
  await openTeam(page);
  const hours = mint(page).getByTestId("team-people-hours");
  await expect(hours).toContainText("Hours");
  const days = hours.getByRole("group", { name: "Days" }).getByRole("button");
  await expect(days).toHaveCount(7);
  await expect(days.first()).toHaveAccessibleName("Monday");
  for (let i = 0; i < 7; i++) await expect(days.nth(i)).toBeDisabled();
  await expect(hours.getByLabel("From")).toBeDisabled();
  await expect(hours.getByLabel("To")).toBeDisabled();
  await expect(mint(page).getByTestId("team-people-hours-why")).toHaveText("Hours for Mint are not available yet, so nothing limits when Mint can help.");
  await shot(page, "hours");
});

test("Remove asks naming the helper with the focus on Keep, and Keep or Escape leaves them", async ({ page }) => {
  await openTeam(page);
  await mint(page).getByTestId("team-people-remove").click();
  const question = page.getByTestId("team-people-remove-question");
  await expect(question).toBeVisible();
  await expect(question).toContainText("Remove Mint?");
  await expect(page.getByTestId("team-people-remove-keep")).toBeFocused();
  // while the question is open the switches are not there to change under it
  await expect(page.getByTestId("team-people-powers")).toHaveCount(0);
  await shot(page, "remove-ask");
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(mint(page)).toBeVisible();
  // the keyboard is back on the button that asked, not on the page (QA of 5 Dec 2026), for Keep as for Escape
  await expect(mint(page).getByTestId("team-people-remove")).toBeFocused();
  await mint(page).getByTestId("team-people-remove").click();
  await page.getByTestId("team-people-remove-keep").click();
  await expect(question).toHaveCount(0);
  await expect(mint(page).getByTestId("team-people-remove")).toBeFocused();
  await mint(page).getByTestId("team-people-remove").click();
  await page.getByTestId("team-people-remove-yes").click();
  await expect(mint(page)).toHaveCount(0);
  await expect(page.getByTestId("people-who-notice")).toContainText("Mint");
  await expect(page.getByTestId("team-people-owner")).toBeVisible();
});

test("the invite is a dialog: its focus, what makes it ready, the link to send, and the places running out", async ({ page }) => {
  await openTeam(page);
  const open = page.getByTestId("team-people-invite-open");
  await open.click();
  const form = page.getByTestId("team-people-invite-form");
  await expect(form).toBeVisible();
  await expect(form).toHaveAttribute("aria-modal", "true");
  await expect(page.getByTestId("team-people-name")).toBeFocused();
  // nothing is made until both are valid, and the button says why
  const make = page.getByTestId("team-people-make");
  await expect(make).toHaveAttribute("aria-disabled", "true");
  await shot(page, "invite-empty");
  // Escape asks nothing and puts the focus back on the button that opened it
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  await expect(open).toBeFocused();

  await open.click();
  await page.getByTestId("team-people-name").fill("Tum");
  await page.getByTestId("team-people-contact").fill("tum@example.com");
  await expect(page.getByTestId("team-people-contact-note")).toHaveText("This invite opens only for someone who signs in with an Apple ID that uses this address.");
  await expect(form).toContainText("Manut AI does not send the invite.");
  await expect(make).not.toHaveAttribute("aria-disabled", "true");
  await shot(page, "invite-ready");
  await make.click();
  // Opening the approval card puts focus on the safe Cancel button; Escape declines cleanly without creating an invite.
  const approval = page.getByTestId("team-people-invite-approval");
  await expect(approval).toBeVisible();
  await expect(approval).toContainText("Approve this invite?");
  await expect(approval).toContainText("Tum");
  await expect(approval).toContainText("tum@example.com");
  await expect(page.getByTestId("team-people-approve-cancel")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(approval).toHaveCount(0);
  await expect(page.locator('[data-testid="team-people-invite"]')).toHaveCount(1);

  // Re-open, review, and approve to create the one-time link.
  await open.click();
  await page.getByTestId("team-people-name").fill("Tum");
  await page.getByTestId("team-people-contact").fill("tum@example.com");
  await make.click();
  await expect(approval).toBeVisible();
  await expect(page.getByTestId("team-people-approve-cancel")).toBeFocused();
  await page.getByTestId("team-people-approve-send").click();
  await expect(approval).toHaveCount(0);
  await expect(form).toHaveCount(0);
  await expect(page.getByTestId("people-who-notice")).toHaveText("The invite for Tum is ready.");
  const tum = page.locator('[data-testid="team-people-invite"]').first();
  await expect(tum).toContainText("Tum");
  const link = await page.getByTestId("people-link").inputValue();
  expect(new URL(link).hostname.endsWith(".invalid")).toBe(true);
  await page.getByTestId("people-copy-big").click();
  await expect(page.getByTestId("people-copy-big")).toHaveText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
  await page.getByTestId("people-link-done").click();
  await shot(page, "invite-made");

  // Mint, Beam and Tum take the shop's three places: the button waits and says why, and cancelling an invite frees one
  await expect(open).toHaveAttribute("aria-disabled", "true");
  await expect(open).toHaveAccessibleDescription("This workspace has its 3 helpers. Remove a helper or cancel an invite to invite someone else.");
  await page.getByRole("button", { name: "Cancel invite: Beam" }).click();
  await expect(page.locator('[data-testid="team-people-invite"]')).toHaveCount(1);
  await expect(open).not.toHaveAttribute("aria-disabled", "true");
});

test("the invite's field says you can't invite yourself, at once and in its own line, and Enter makes nothing (item 359)", async ({ page }) => {
  await openTeam(page);
  await page.getByTestId("team-people-invite-open").click();
  const contact = page.getByTestId("team-people-contact");
  const make = page.getByTestId("team-people-make");
  await page.getByTestId("team-people-name").fill("Me");
  // The sample owner's own address, in other letters, as one typing their usual address would write it. The field has not been left.
  await contact.fill("FON@Example.com");
  await expect(contact).toBeFocused();
  // The sentence replaces the help under the field, so it is the field's description and is said once, as a polite line.
  await expect(contact).toHaveAttribute("aria-invalid", "true");
  await expect(contact).toHaveAccessibleDescription("That is your own account. You can't invite yourself. Write your helper's LINE ID or email address.");
  await expect(make).toHaveAttribute("aria-disabled", "true");
  await shot(page, "invite-yourself");
  // Enter in the field submits the form: nothing is made and no approval opens, so nobody is asked to approve inviting themselves.
  await contact.press("Enter");
  await expect(page.getByTestId("team-people-invite-approval")).toHaveCount(0);
  await expect(page.getByTestId("team-people-invite-form")).toBeVisible();
  await expect(page.locator('[data-testid="team-people-invite"]')).toHaveCount(1);
  // Another address takes the sentence away, and the invite can be made.
  await contact.fill("tum@example.com");
  await expect(contact).not.toHaveAttribute("aria-invalid", "true");
  await expect(make).not.toHaveAttribute("aria-disabled", "true");
  await contact.fill("FON@Example.com");
  await expect(make).toHaveAttribute("aria-disabled", "true");
  // Escape still closes the card and gives the focus back to the button that opened it.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("team-people-invite-form")).toHaveCount(0);
  await expect(page.getByTestId("team-people-invite-open")).toBeFocused();
});

test("Practice has a fixed team: Add says so and opens nothing, and nothing suggests roles", async ({ page }) => {
  await openTeam(page);
  await expect(page.getByTestId("team-add-open")).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByTestId("team-add-tile")).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByTestId("team-add-why")).toHaveText("Practice has a fixed team. Adding a member works on your real team.");
  await page.getByTestId("team-add-tile").click({ force: true });
  await expect(page.getByTestId("addm")).toHaveCount(0);
  await expect(page.getByTestId("team-suggest")).toHaveCount(0);
});

test("a tile opens the member's page in Practice: its role, its powers read only and the jobs Practice lists for it (item 237l)", async ({ page }) => {
  await openTeam(page);
  await page.getByTestId("team-nam").click();
  const member = page.getByTestId("member-page");
  await expect(member).toHaveAttribute("data-member", "nam");
  await expect(page.getByTestId("member-role")).not.toBeEmpty();
  await expect(page.getByTestId("member-power-read_orders")).toContainText("Allowed");
  await expect(page.getByTestId("member-power-reply_customers")).toContainText("Asks first");
  await expect(member.locator("select, input[type=checkbox], [role=switch]")).toHaveCount(0);
  // Practice lists Nam's overdue-invoices job, and only Nam's
  await expect(page.getByTestId("member-job").filter({ hasText: "Replies about overdue invoices" })).toHaveCount(1);
  await expect(page.getByTestId("member-jobs-failed")).toHaveCount(0);
  await shot(page, "member");
  await page.getByTestId("member-back").click();
  await expect(page.getByTestId("team-nam")).toBeFocused();
});

test("Command menu, Add a member, opens the Team page's own dialog or its reason, and adds nothing in Practice (item 237l)", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("menu-team")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByTestId("palette")).toBeVisible();
  await page.getByTestId("palette-input").fill("add a member");
  await page.getByTestId("palette-row").filter({ hasText: "Add a member" }).first().click();
  // the Team page is what opened; Practice has a fixed team, so the page says why and no dialog adds anyone
  await expect(page.getByTestId("page-team")).toBeVisible();
  await expect(page.getByTestId("addm")).toHaveCount(0);
});
