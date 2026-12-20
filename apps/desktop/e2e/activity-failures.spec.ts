// The activity log lists a failed action in red words and one nobody can confirm in amber, and says how each was allowed (item 360;
// flows/more.md, Activity: "Failures are listed too, in red words", "how it was allowed (You approved, Allowance, Automatic)"). The
// shop's API is stood in as activity-csv.spec.ts stands it: one owner, one shop, here four tasks that each asked for one action. A LINE
// reply failed (LINE refused it, so nothing went out), another went out under the owner's night allowance, and a third was sent and
// its answer was lost, so nobody can say whether it went out. The fourth is an issue that failed, with a long title. The clock is fixed
// at 24 November 2026, in Bangkok.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { openMore } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);

test.use({
  timezoneId: "Asia/Bangkok",
  storageState: {
    cookies: [],
    origins: [
      {
        origin: `http://127.0.0.1:${PORT}`,
        localStorage: [
          { name: "manut.onboarded", value: "1" },
          { name: "manut.lang", value: "en" },
          { name: "manut.notify.quiet", value: "00:00-00:00" },
        ],
      },
    ],
  },
});

const NOW = new Date("2026-11-24T03:00:00Z");

/** The events' ids: a task's id, a colon, and its action's id (`activityOf`). */
const FAILED = "task-failed:action-failed";
const ALLOWED = "task-allowed:action-allowed";
const UNSURE = "task-unsure:action-unsure";
const LONG = "task-long:action-long";

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

async function stubShop(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: "https://dev.manut.xyz" }));
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    const shop = { id: "pilot:shop-a", name: "Northlight Studio", ownerName: "Fon" };
    const reply = (status: number, json: unknown) => ({ status, body: JSON.stringify(json) });
    const cache = new Map<string, string>();
    // One action the owner approved `by` (`owner-session`, or an allowance's `allowance:<id>`), handed to its provider `agoMin` minutes
    // ago and settled in `state`: a LINE reply, or `op` when the task asks for another operation.
    const task = (name: string, title: string, state: string, by: string, agoMin: number, op?: { operationType: string; payload: Record<string, unknown> }) => {
      const at = now - agoMin * 60_000;
      return {
        task: { id: `task-${name}`, title, objective: title, state: "completed", location: "cloud", funding: "managedAI", criteria: [], updatedAt: iso(at), tenantId: shop.id, schema: 1, rev: 3 },
        events: [{ seq: 1, kind: "created", at: iso(at - 200_000), rev: 1, via: "put" }],
        actions: [
          {
            id: `action-${name}`,
            tenant: "apple:owner-1",
            connectionId: "conn-1",
            providerAccountId: "channel-1",
            operationType: op?.operationType ?? "line.message.push",
            targetResourceId: "bot-user-1",
            resourceScope: ["bot-user-1"],
            payload: op?.payload ?? { text: "Your order ships tomorrow morning." },
            payloadHash: "hash",
            recipients: ["U-customer"],
            grantRevision: 0,
            proposedAt: iso(at - 120_000),
            expiresAt: iso(at + 86_400_000),
            state,
            approval: { by, at: iso(at - 60_000) },
            dispatch: { at: iso(at) },
          },
        ],
        attempts: [],
        attemptsTruncated: false,
        drafts: [],
      };
    };
    // newest first: the unconfirmed one (10 minutes ago, so it is the line the details open on), then the allowed one, then the failed
    // one, then a failed issue with a title long enough to need several lines, for the layout test
    const tasks = [
      task("unsure", "Reply to Khun Mali", "unknown", "owner-session", 10),
      task("allowed", "Where is my order? (night)", "confirmed", "allowance:alw-night-1", 20),
      task("failed", "Reply to Khun Nok", "failed", "owner-session", 30),
      task("long", "Checkout page", "failed", "owner-session", 40, {
        operationType: "linear.issue.create",
        payload: { title: "Fix the checkout page so the PromptPay QR code shows at the right size on small phones and on the shop's tablet" },
      }),
    ];
    let n = 0;
    (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
      transformCallback: () => ++n,
      invoke: async (cmd: string, args: { url?: string; method?: string; key?: string; text?: string }) => {
        if (cmd === "windows_bootstrap") return { label: "main", role: "main", target: null, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 };
        if (cmd === "api_session_read") {
          return JSON.stringify({ v: 1, origin: "https://dev.manut.xyz", tenant: "apple:owner-1", deviceId: "device-1", accessToken: "access-1", refreshToken: "refresh-1", accessExpiresAt: now + 3_600_000, signedInAt: now });
        }
        if (cmd === "shop_cache_write") return void cache.set(String(args.key), String(args.text));
        if (cmd === "shop_cache_read") return cache.get(String(args.key)) ?? null;
        if (cmd !== "api_request") return null;
        const url = new URL(String(args.url));
        switch (`${args.method} ${url.pathname}`) {
          case "GET /v1/shops":
            return reply(200, { shops: [{ ...shop, role: "owner" }] });
          case "POST /v1/shops/session":
            return reply(200, { shop, role: "owner", account: { id: "owner-account-1" }, session: { accessToken: "mos1.shop-a", expiresAt: iso(now + 30 * 86_400_000) } });
          case "GET /v1/approvals":
            return reply(200, { state: "open", approvals: [] });
          case "GET /v1/tasks":
            return reply(200, { tasks, next: null });
          case "GET /v1/schedules":
            return reply(200, { schedules: [] });
          case "GET /v1/inbound/attention":
            return reply(200, { items: [] });
          case "GET /v1/routines":
            return reply(200, { tenant: shop.id, team: { paused: false, since: null, members: ["nam", "pim", "ton"] }, routines: [] });
          default:
            return reply(404, { error: "not_found" });
        }
      },
    };
  });
}

async function openActivity(page: Page) {
  await page.goto("/");
  await openMore(page, "activity");
  await expect(page.getByTestId("act-row")).toHaveCount(4);
}

/** The log's line for an event, found by the button that opens it. */
const row = (page: Page, id: string) => page.getByTestId("act-row").filter({ has: page.getByTestId(`act-pick-${id}`) });

/** A tag's text colour as red, green and blue. */
async function colourOf(tag: Locator): Promise<[number, number, number]> {
  const css = await tag.evaluate((el) => getComputedStyle(el).color);
  const [r, g, b] = (css.match(/\d+(\.\d+)?/g) ?? []).map(Number);
  return [r, g, b];
}
/** Red when its red channel stands well above the other two, as the design's red does in both themes (#c62f35, #ff8a8e). */
const isRed = ([r, g, b]: [number, number, number]) => r > g + 60 && r > b + 60;

/** Whether a person sees this element at its centre: it is what the page shows there, not clipped away and not under another panel. A
 *  bounding box says only where an element is laid out, which can be out of sight. */
const seen = (el: Locator) =>
  el.evaluate((node) => {
    const r = node.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit !== null && (hit === node || node.contains(hit));
  });

test.describe("failures in the activity log (item 360)", () => {
  test("lists a failed reply in red words, one nobody can confirm in amber, and what went out in green", async ({ page }) => {
    await stubShop(page);
    await openActivity(page);

    const failed = row(page, FAILED);
    await expect(failed.getByTestId(`act-pick-${FAILED}`)).toHaveText("Manut’s reply on LINE did not go out");
    await expect(failed.locator(".tag")).toHaveText("Failed");
    expect(isRed(await colourOf(failed.locator(".tag")))).toBe(true);

    // an outcome nobody can state is told in its own words, and is neither red like a failure nor green like what went out
    const unsure = row(page, UNSURE);
    await expect(unsure.getByTestId(`act-pick-${UNSURE}`)).toHaveText("We could not confirm that Manut’s reply on LINE went out");
    await expect(unsure.locator(".tag")).toHaveText("Not confirmed");
    expect(isRed(await colourOf(unsure.locator(".tag")))).toBe(false);
    await expect(unsure.locator(".tag")).not.toHaveClass(/\bok\b/);

    const allowed = row(page, ALLOWED);
    await expect(allowed.locator(".tag")).toHaveText("Sent");
    await expect(allowed.locator(".tag")).toHaveClass(/\bok\b/);
    expect(isRed(await colourOf(allowed.locator(".tag")))).toBe(false);
  });

  test("says on each line how it was allowed: you approved, or the allowance did", async ({ page }) => {
    await stubShop(page);
    await openActivity(page);
    await expect(row(page, FAILED)).toContainText("You approved it");
    await expect(row(page, UNSURE)).toContainText("You approved it");
    // the night reply says it was allowed beforehand by the owner's allowance, not that the owner pressed approve
    await expect(row(page, ALLOWED)).toContainText("Allowance: you said this may go out without asking");
    await expect(row(page, ALLOWED)).not.toContainText("You approved it");
    // no line falls back to the nameless "Approved before it went out" when it can say more
    await expect(page.getByTestId("act-row").filter({ hasText: "Approved before it went out" })).toHaveCount(0);
  });

  test("opens a failed line from the keyboard, and its details say it failed, how it was allowed and that nothing went out", async ({ page }) => {
    await stubShop(page);
    await openActivity(page);
    const details = page.getByTestId("act-details");
    // the newest line is the one the details open on
    await expect(details.locator(".tag")).toHaveText("Not confirmed");
    await expect(details).toContainText("Check it before you try again, so it does not go out twice.");

    const pick = page.getByTestId(`act-pick-${FAILED}`);
    await pick.focus();
    await page.keyboard.press("Enter");
    await expect(pick).toHaveAttribute("aria-pressed", "true");
    await expect(details.locator(".tag")).toHaveText("Failed");
    await expect(details).toContainText("Nothing to undo. It did not go out.");
    await expect(details).toContainText("You approved it");
    // the customer's words stay hidden until shown, and a message that did not go out is never labelled "as sent"
    await expect(details).toContainText("Customer message text is hidden");
    await page.getByTestId("act-show").click();
    await expect(details).toContainText("Your order ships tomorrow morning.");
    await expect(details).toContainText("The message");
    await expect(details).not.toContainText("as sent");
  });

  // A failure says what did not happen, so its title is longer than a line of the log has been. It must wrap inside its row and leave
  // the tag where a person can see it across desktop widths down to the window's smallest, 900px (src-tauri/tauri.conf.json),
  // both with the right panel closed and while it slides over the page at <=1099px (item 360b).
  for (const width of [1280, 1024, 900]) {
    test(`keeps every line's words and its tag where a person can see them at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await stubShop(page);
      await openActivity(page);
      const list = page.locator('[data-arrive="activity"]');
      expect(await list.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      for (const id of [UNSURE, ALLOWED, FAILED, LONG]) {
        const line = row(page, id);
        expect(await seen(line.locator(".tag")), `${id}: the tag`).toBe(true);
        expect(await seen(line.getByTestId(`act-pick-${id}`)), `${id}: the title`).toBe(true);
      }
      // the long title wrapped onto more lines than a short one has, rather than running on past the tag
      const tall = (await row(page, LONG).boundingBox())!.height;
      const short = (await row(page, FAILED).boundingBox())!.height;
      expect(tall).toBeGreaterThan(short);
    });
  }

  test("keeps every line's words and its tag where a person can see them at 900px with the right panel open", async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 800 });
    await stubShop(page);
    await openActivity(page);
    // Simulate the overlay right panel being open at <=1099px (app.css slides .details over the page under .window.panel-open,
    // and while open `.details` is not inert).
    await page.evaluate(() => {
      document.querySelector('[data-testid="window"]')?.classList.add("panel-open");
      const details = document.querySelector<HTMLElement>('[data-testid="details"]');
      if (details) {
        details.inert = false;
        details.setAttribute("aria-hidden", "false");
      }
    });
    // Wait for .details's slide transition to settle so elementFromPoint reflects its final resting position.
    await expect
      .poll(async () => {
        const box = await page.getByTestId("details").boundingBox();
        return box !== null && Math.abs(box.x + box.width - 900) < 1;
      })
      .toBe(true);
    const list = page.locator('[data-arrive="activity"]');
    expect(await list.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    for (const id of [UNSURE, ALLOWED, FAILED, LONG]) {
      const line = row(page, id);
      await line.scrollIntoViewIfNeeded();
      expect(await seen(line.locator(".tag")), `${id}: the tag`).toBe(true);
      expect(await seen(line.getByTestId(`act-pick-${id}`)), `${id}: the title`).toBe(true);
    }
    const tall = (await row(page, LONG).boundingBox())!.height;
    const short = (await row(page, FAILED).boundingBox())!.height;
    expect(tall).toBeGreaterThan(short);
  });
});
