// The activity log's Download CSV (item 237b), over a stubbed desktop shell: the page calls the shell's one save command
// (`save_csv_file`, src-tauri/src/csv_save.rs) with a suggested name and the text, never a path, and the shell opens its own save dialog.
// The stub stands in for that command and for the shop's API (one owner, one shop, two tasks), as show-older.spec.ts does. The
// customer's message text is left out unless "Include customer message text" is ticked. The clock is fixed at 24 November 2026.
import { expect, test, type Page } from "@playwright/test";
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

type Saved = { name: string; text: string; keys: string[] };
type Stage = { __saves: Saved[]; __saveAnswer: "saved" | "cancelled" | "fail" };

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

async function stubShell(page: Page, summaryZone?: string) {
  await page.addInitScript((zone) => {
    localStorage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: "https://dev.manut.xyz" }));
    const w = window as unknown as Stage;
    w.__saves = [];
    w.__saveAnswer = "saved";
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    const shop = { id: "pilot:shop-a", name: "Northlight Studio", ownerName: "Fon" };
    const reply = (status: number, json: unknown) => ({ status, body: JSON.stringify(json) });
    const cache = new Map<string, string>();
    const listed = (n: number, ago = n * 60_000) => {
      const id = `task-${n}`;
      const at = now - ago;
      return {
        task: { id, title: `Task ${n}`, objective: `Do task ${n}`, state: "completed", location: "cloud", funding: "managedAI", criteria: [], updatedAt: iso(at), tenantId: shop.id, schema: 1, rev: 3 },
        events: [{ seq: 1, kind: "created", at: iso(at - 1_000), rev: 1, via: "put" }],
        actions: [],
        attempts: [],
        attemptsTruncated: false,
        drafts: [{ attemptId: `attempt-${n}`, member: "nam", job: "reply", text: `Draft ${n}`, at: iso(at) }],
      };
    };
    let n = 0;
    (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
      transformCallback: () => ++n,
      invoke: async (cmd: string, args: { url?: string; method?: string; key?: string; text?: string; name?: string }) => {
        if (cmd === "windows_bootstrap") return { label: "main", role: "main", target: null, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 };
        if (cmd === "api_session_read") {
          return JSON.stringify({ v: 1, origin: "https://dev.manut.xyz", tenant: "apple:owner-1", deviceId: "device-1", accessToken: "access-1", refreshToken: "refresh-1", accessExpiresAt: now + 3_600_000, signedInAt: now });
        }
        if (cmd === "shop_cache_write") return void cache.set(String(args.key), String(args.text));
        if (cmd === "shop_cache_read") return cache.get(String(args.key)) ?? null;
        if (cmd === "save_csv_file") {
          w.__saves.push({ name: String(args.name), text: String(args.text), keys: Object.keys(args).sort() });
          if (w.__saveAnswer === "fail") throw "write_failed: PermissionDenied";
          return w.__saveAnswer;
        }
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
            // the third is 8.5 hours back, 18:30 UTC the day before, which is 01:30 on the 24th in Bangkok: a moment whose UTC date
            // is not its local date, for the UTC column's own test
            return reply(200, { tasks: [listed(1), listed(2), listed(3, 8.5 * 3_600_000)], next: null });
          case "GET /v1/schedules":
            return reply(200, { schedules: [] });
          case "GET /v1/inbound/attention":
            return reply(200, { items: [] });
          case "GET /v1/routines":
            return reply(200, { tenant: shop.id, team: { paused: false, since: null, members: ["nam", "pim", "ton"] }, routines: [] });
          case "GET /v1/feed/summary":
            return zone ? reply(200, { on: false, hour: 8, minute: 0, timeZone: zone, updatedAt: "2026-11-21T08:00:00Z", language: "en", maxDailySatang: null }) : reply(404, { error: "not_found" });
          default:
            return reply(404, { error: "not_found" });
        }
      },
    };
  }, summaryZone);
}

async function openExport(page: Page) {
  await page.goto("/");
  await openMore(page, "activity");
  await expect(page.getByTestId("act-row").first()).toBeVisible();
  await page.getByTestId("act-export").click();
  await expect(page.getByTestId("act-export-go")).toBeVisible();
}

const saves = (page: Page) => page.evaluate(() => (window as unknown as Stage).__saves);
const answer = (page: Page, a: Stage["__saveAnswer"]) => page.evaluate((v) => ((window as unknown as Stage).__saveAnswer = v), a);

test.describe("Download CSV in the desktop app", () => {
  test("hands the shell a name and the text, no path, and closes the export once it is saved with a polite Downloaded notice", async ({ page }) => {
    await stubShell(page);
    await openExport(page);
    await page.getByTestId("act-export-go").click();
    await expect(page.getByTestId("act-export-go")).toHaveCount(0);
    const savedLine = page.getByTestId("act-export-saved");
    await expect(savedLine).toBeVisible();
    await expect(savedLine).toHaveAttribute("role", "status");
    await expect(savedLine).toHaveAttribute("aria-live", "polite");
    await expect(savedLine).toHaveText("Downloaded");
    // Focus returns to Export CSV rather than falling to document.body when the dialog closes.
    await expect(page.getByTestId("act-export")).toBeFocused();
    const [saved] = await saves(page);
    expect(saved.name).toBe("activity-2026-11.csv");
    expect(saved.keys).toEqual(["name", "text"]);
    expect(saved.text.startsWith("Date,Time (Asia/Bangkok),Time (UTC),Who,Kind,Event,Item,Approved,Status,Where,Can it be undone,Note,Text\r\n")).toBe(true);
  });

  // Item 360 + 360b (flows/more.md, Activity: "Times are in the shop's time zone; the CSV adds the UTC time in a second column").
  // The clock is fixed at 03:00 UTC on 24 November and the computer's zone is pinned to Asia/Bangkok (UTC+7).
  test("holds each moment's UTC time, with its own date, beside the local time", async ({ page }) => {
    await stubShell(page);
    await openExport(page);
    await page.getByTestId("act-export-go").click();
    await expect(page.getByTestId("act-export-saved")).toHaveText("Downloaded");
    const [saved] = await saves(page);
    const [header, ...rows] = saved.text.split("\r\n");
    expect(header.split(",").slice(0, 4)).toEqual(["Date", "Time (Asia/Bangkok)", "Time (UTC)", "Who"]);
    // 09:59 here is 02:59 UTC the same day. 01:30 here on the 24th is 18:30 UTC on the 23rd: a UTC time with no date of its own
    // would read as the 24th, so the column holds the whole moment
    expect(rows.map((row) => row.split(",").slice(0, 3).join(","))).toEqual([
      "2026-11-24,09:59,2026-11-24T02:59:00Z",
      "2026-11-24,09:58,2026-11-24T02:58:00Z",
      "2026-11-24,01:30,2026-11-23T18:30:00Z",
    ]);
  });

  test("uses the workspace's time zone from the summary endpoint when it differs from this computer's zone (item 360b)", async ({ page }) => {
    await stubShell(page, "Asia/Tokyo");
    await openExport(page);
    await page.getByTestId("act-export-go").click();
    await expect(page.getByTestId("act-export-saved")).toHaveText("Downloaded");
    const [saved] = await saves(page);
    expect(saved.name).toBe("activity-2026-11.csv");
    const [header, ...rows] = saved.text.split("\r\n");
    expect(header.split(",").slice(0, 4)).toEqual(["Date", "Time (Asia/Tokyo)", "Time (UTC)", "Who"]);
    // Asia/Tokyo is UTC+9: 02:59 UTC is 11:59 JST, and 18:30 UTC on the 23rd is 03:30 JST on the 24th.
    expect(rows.map((row) => row.split(",").slice(0, 3).join(","))).toEqual([
      "2026-11-24,11:59,2026-11-24T02:59:00Z",
      "2026-11-24,11:58,2026-11-24T02:58:00Z",
      "2026-11-24,03:30,2026-11-23T18:30:00Z",
    ]);
  });

  test("a cancelled save leaves the export open and says nothing", async ({ page }) => {
    await stubShell(page);
    await openExport(page);
    await answer(page, "cancelled");
    await page.getByTestId("act-export-go").click();
    await expect.poll(async () => (await saves(page)).length).toBe(1);
    await expect(page.getByTestId("act-export-go")).toBeVisible();
    await expect(page.getByTestId("act-export-failed")).toHaveCount(0);
    await expect(page.getByTestId("act-export-notyet")).toHaveCount(0);
    await expect(page.getByTestId("act-export-saved")).toHaveText("");
  });

  test("a failed save says nothing was exported", async ({ page }) => {
    await stubShell(page);
    await openExport(page);
    await answer(page, "fail");
    await page.getByTestId("act-export-go").click();
    await expect(page.getByTestId("act-export-failed")).toHaveText("The file could not be saved, so nothing was exported. Try another folder.");
    await expect(page.getByTestId("act-export-saved")).toHaveText("");
  });
});
