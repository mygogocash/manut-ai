import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { findProblems, percent, setTextScale, TEXT_SCALES } from "./layout";

// The operator console at phone width (docs/design/redesign/flows/weblinks.md, "The operator console": "desktop first; at
// phone width the table becomes a list of cards with the same four facts"). It is staff's, used at a desk, so it is not
// held to the owner's pages' 44px buttons: its buttons are the desktop kit's. What these specs hold it to is what the
// design says (cards, never a table, with the same four facts) and what any page owes a phone: no sideways scroll, no text
// cut off or drawn over other text, at the text sizes a phone offers.
//
// Practice mode, as every spec here: no backend, the fake's two sample shops, and any operator key works. The states that
// need the API to fail (the not-staff page, an error, a slow read) are covered in the unit tests, where a read can be made
// to fail; here, only what a browser adds is checked: where the boxes land, and the clock and the network's own states.

const KEY = "manut.pilot.operatorKey";

/// Opens the console signed in to practice. The operator key is kept in the tab's session storage and read when the page
/// loads, so it is put there before the page does.
async function openConsole(page: Page): Promise<void> {
  await page.addInitScript((name) => sessionStorage.setItem(name, "practice"), KEY);
  await page.goto("/ops");
  await page.getByRole("navigation", { name: "Console" }).waitFor();
}

/// The Shops page, from the side menu, as an operator would open it, with its shops on it. While the list is still being read
/// there is no row to say Checking…, so a wait for the shops to be read in full (below) would pass on nothing, and a spec that
/// went offline then would find a skeleton on the page and no shops "as they were".
async function openShops(page: Page): Promise<void> {
  await openConsole(page);
  await page.getByRole("navigation", { name: "Console" }).getByRole("button", { name: "Workspaces", exact: true }).tap();
  await page.getByRole("heading", { name: "Workspaces", exact: true }).waitFor();
  await expect(page.getByRole("list", { name: "Every workspace" }).getByRole("listitem")).not.toHaveCount(0);
}

/// Waits until every shop has been read in full: no state still Checking and no figure still a bar.
async function settled(page: Page): Promise<void> {
  await expect(page.getByText("Checking…")).toHaveCount(0);
  await expect(page.getByText("Loading", { exact: true })).toHaveCount(0);
}

/// What `findProblems` reports, less two things that do not apply to the console:
///  - the lines about how big a thumb's button is: the console is for staff at a desk, and its buttons are the kit's 34px;
///  - a disabled button "covered" by the box under it: the kit gives a disabled button `pointer-events: none` on purpose, so
///    nothing is pressed there and a point on it lands on what is beneath. Only a button that is disabled at this moment is
///    let off, so an enabled button that something covers is still reported.
async function layoutProblems(page: Page): Promise<string[]> {
  const width = page.viewportSize()?.width ?? 0;
  const disabled = await page.evaluate(() =>
    Array.from(document.querySelectorAll("button:disabled, [aria-disabled='true']")).map((element) =>
      (element.textContent ?? "").replace(/\s+/g, " ").trim(),
    ),
  );
  return (await findProblems(page, width)).filter((line) => {
    if (line.includes("a button a thumb presses needs 44px")) return false;
    return !disabled.some((name) => line.includes(`"${name}" is covered by`));
  });
}

/// The names the practice world's customers go by. The console never shows a customer's name or the words of a message
/// (the owner, 5 Dec 2026: match the spec), so none of them may be on any page of it.
const CUSTOMERS = /(Ploy|Arthit|Nok|Mai|Fah|Joy)/;

test.describe("the console's first page", () => {
  test("is Shops, as the spec says, before anything is pressed, and holds no customer's name", async ({ page }) => {
    await openConsole(page);
    // No press of Shops here: this is the page the console opens on, not one shop's page.
    await page.getByRole("heading", { name: "Workspaces", exact: true }).waitFor();
    await expect(page.getByRole("navigation", { name: "Console" }).getByRole("button", { name: "Workspaces", exact: true }))
      .toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("list", { name: "Every workspace" }).getByRole("listitem")).toHaveCount(2);
    // A shop's own page has tabs and this one has none, and there is no page of customers' messages.
    await expect(page.getByRole("tab")).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Customer messages" })).toHaveCount(0);
    await expect(page.getByText(CUSTOMERS)).toHaveCount(0);
    expect(await layoutProblems(page)).toEqual([]);
  });

  test("shows one shop's counts, states and reasons and no customer's name or words, and the shop's page has no Messages tab", async ({ page }) => {
    await openConsole(page);
    await page.getByRole("list", { name: "Every workspace" }).getByRole("button", { name: "Northlight Studio", exact: true }).tap();
    await page.getByRole("heading", { name: "Northlight Studio", exact: true }).waitFor();
    await settled(page);
    // The approvals waiting are a count and an age, not what they would send.
    await expect(page.locator("dt", { hasText: "Approvals waiting" }).locator("xpath=following-sibling::dd[1]"))
      .toHaveText(/^\d+ · oldest /);
    await expect(page.getByText(CUSTOMERS)).toHaveCount(0);

    // The shop's own page, from the side menu, opens on its LINE account and has no tab of messages.
    await page.getByRole("navigation", { name: "Console" }).getByRole("button", { name: "Northlight Studio", exact: true }).tap();
    await expect(page.getByRole("tab", { name: "LINE account", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tab", { name: "Messages" })).toHaveCount(0);
    await expect(page.getByText(CUSTOMERS)).toHaveCount(0);
  });
});

test.describe("the Shops page at phone width", () => {
  test("is a list of cards, never a table, each with the same four facts", async ({ page }) => {
    await openShops(page);
    const cards = page.getByRole("list", { name: "Every workspace" });
    await expect(cards.getByRole("listitem")).toHaveCount(2);
    await expect(page.getByRole("table")).toHaveCount(0);
    await settled(page);
    for (const card of await cards.getByRole("listitem").all()) {
      // The shop's name, then plan, this month and state: the table's four columns as a card's four lines.
      await expect(card.locator("dt")).toHaveText(["Plan", "This month", "State"]);
      await expect(card.getByRole("button")).toHaveCount(1);
      await expect(card).toContainText(/฿\d/);
    }
  });

  for (const scale of TEXT_SCALES) {
    test(`has nothing sideways, cut off or drawn over other text at text size ${percent(scale)}`, async ({ page }) => {
      await openShops(page);
      await settled(page);
      await setTextScale(page, scale);
      expect(await layoutProblems(page)).toEqual([]);
    });
  }

  test("opens a shop from its card, and the pause ask fits the screen and starts on Cancel", async ({ page }) => {
    await openShops(page);
    await page.getByRole("list", { name: "Every workspace" }).getByRole("button", { name: "Northlight Studio", exact: true }).tap();
    await page.getByRole("heading", { name: "Northlight Studio", exact: true }).waitFor();
    await settled(page);

    await page.getByRole("button", { name: "Pause this workspace's team…", exact: true }).tap();
    const ask = page.getByRole("dialog", { name: "Pause Northlight Studio's team?" });
    await ask.waitFor();
    await expect(ask.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
    // Pause waits for a reason; with one typed it can be pressed, and that is the state whose boxes are measured.
    await expect(ask.getByRole("button", { name: "Pause", exact: true })).toBeDisabled();
    await ask.getByLabel("Reason").fill("Owner asked us to stop");
    await expect(ask.getByRole("button", { name: "Pause", exact: true })).toBeEnabled();
    for (const scale of TEXT_SCALES) {
      await setTextScale(page, scale);
      expect(await layoutProblems(page), `at text size ${percent(scale)}`).toEqual([]);
    }

    await ask.getByRole("button", { name: "Cancel", exact: true }).tap();
    await expect(ask).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Pause this workspace's team…", exact: true })).toBeFocused();
  });

  test("lists one shop's approvals waiting a row each, with no customer's name, fitting the screen, and sends the owner's card again", async ({ page }) => {
    await openShops(page);
    await page.getByRole("list", { name: "Every workspace" }).getByRole("button", { name: "Northlight Studio", exact: true }).tap();
    await page.getByRole("heading", { name: "Northlight Studio", exact: true }).waitFor();
    await settled(page);
    // The practice world's three replies waiting for Fon, the oldest first: two cards that may not have arrived, each offered again,
    // and one that did. Each row is times and the card's state, never what the reply says or who it is to.
    const rows = page.getByRole("list", { name: "Approvals waiting, oldest first" }).getByRole("listitem");
    await expect(rows).toHaveCount(3);
    await expect(rows.first()).toContainText(/^Waiting since .+ · link works until .+/);
    await expect(page.getByText(CUSTOMERS)).toHaveCount(0);
    const sends = page.getByRole("button", { name: "Send the card again", exact: true });
    await expect(sends).toHaveCount(2);
    for (const scale of TEXT_SCALES) {
      await setTextScale(page, scale);
      expect(await layoutProblems(page), `at text size ${percent(scale)}`).toEqual([]);
    }

    await sends.first().tap();
    // The card went this time: its row says so and offers no send, and the other row still does.
    await expect(rows.first()).toContainText(/Card sent to Fon on LINE at \d\d:\d\d\./);
    await expect(sends).toHaveCount(1);
    await expect(page.getByText(CUSTOMERS)).toHaveCount(0);
  });

  test("opens a shop from the keyboard on its card's name, and comes back with focus on that card", async ({ page }) => {
    // The unit tests cannot press a key (jsdom turns no Enter or Space into a click); a browser does, so the keys are pressed here.
    await openShops(page);
    const name = page.getByRole("list", { name: "Every workspace" }).getByRole("button", { name: "Willow Tutoring", exact: true });
    await name.focus();
    await expect(name).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Willow Tutoring", exact: true })).toBeFocused();
    await page.getByRole("button", { name: "All workspaces", exact: true }).press("Enter");
    await expect(name).toBeFocused();
    await page.keyboard.press("Space");
    await expect(page.getByRole("heading", { name: "Willow Tutoring", exact: true })).toBeFocused();
  });

  test("says what a pause did in four lines that start at one edge, at every text size", async ({ page }) => {
    await openShops(page);
    await page.getByRole("list", { name: "Every workspace" }).getByRole("button", { name: "Northlight Studio", exact: true }).tap();
    await page.getByRole("heading", { name: "Northlight Studio", exact: true }).waitFor();
    await settled(page);

    await page.getByRole("button", { name: "Pause this workspace's team…", exact: true }).tap();
    const ask = page.getByRole("dialog", { name: "Pause Northlight Studio's team?" });
    await ask.getByLabel("Reason").fill("Owner asked us to stop");
    await ask.getByRole("button", { name: "Pause", exact: true }).tap();

    const done = page.getByRole("status").filter({ hasText: "Paused Northlight Studio's team." });
    await expect(done).toBeVisible();
    // The kit's banner centres what it holds; four sentences read down a column belong on one left edge.
    const lines = done.locator("p");
    await expect(lines).toHaveCount(4);
    const edges = await lines.evaluateAll((paragraphs) => paragraphs.map((line) => Math.round(line.getBoundingClientRect().left)));
    expect(new Set(edges).size, `left edges ${edges.join(", ")}`).toBe(1);
    for (const scale of TEXT_SCALES) {
      await setTextScale(page, scale);
      expect(await layoutProblems(page), `at text size ${percent(scale)}`).toEqual([]);
    }
  });

  test("says it is offline in one line, with the shops as they were and Refresh off", async ({ page }) => {
    await openShops(page);
    await settled(page);
    // What a phone says when it loses its connection; every engine takes this the same way.
    await page.evaluate(() => {
      Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
      window.dispatchEvent(new Event("offline"));
    });
    await expect(page.getByRole("status")).toContainText(/Offline\. Showing workspaces as of \d\d:\d\d\. Actions are off\./);
    await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeDisabled();
    await expect(page.getByRole("list", { name: "Every workspace" }).getByRole("listitem")).toHaveCount(2);
    // A shop's page reads three things when it opens and each would only fail offline, so the table is frozen: its names do not open.
    await expect(page.getByRole("list", { name: "Every workspace" }).getByRole("button", { name: "Northlight Studio", exact: true })).toBeDisabled();
    expect(await layoutProblems(page)).toEqual([]);
  });
});

test.describe("a session left alone", () => {
  test("ends after 30 minutes with nothing on the page but the way back in", async ({ page }) => {
    // Playwright's own clock, so thirty minutes pass in an instant: the page's timers and Date.now() move together.
    await page.clock.install();
    await openConsole(page);
    await page.clock.fastForward(30 * 60 * 1000);

    await expect(page.getByRole("heading", { name: "Signed out after 30 minutes" })).toBeVisible();
    await expect(page.getByRole("navigation")).toHaveCount(0);
    await expect(page.getByText("Northlight Studio")).toHaveCount(0);
    expect(await page.evaluate((name) => sessionStorage.getItem(name), KEY)).toBeNull();
    expect(await layoutProblems(page)).toEqual([]);

    await page.getByRole("button", { name: "Sign in again", exact: true }).tap();
    await expect(page.getByLabel("Operator key")).toBeVisible();
  });
});
