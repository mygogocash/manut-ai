// Customize › Memory and routines for a shop's owner (src/pages/CustomizePage.tsx, memory.ts, routines.ts; docs/runtime-adapter.md,
// "Customize › Memory and routines"): in Practice, where the owner remembers, confirms, corrects and forgets a fact and makes and removes a
// routine with no API, and over a stubbed desktop shell against an API that serves the owner's own memory and routines routes (as
// apps/api does, docs/pilot-api.md, "Memory" and "Routines"), where each change goes with the shop's own owner session and exactly the
// fields its route reads, a refusal is said in the owner's words, a change that got no answer is sent once and the list is read again to
// see, a fact the API marks not used is listed apart with its reason and Forget alone (item 378), and a shop the person only helps at has
// nothing to show or change. Both run on the app's own runtime, so the page asks for it
// (`__MANUT_IN_PROCESS__`, src/lib/bridge.ts): the suite's server is built for the mock bridge, which has no memory, routines or shops.
// The clock is fixed at 24 November 2026, so a routine's next run reads the same whatever day the suite runs.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openMore } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const SHOTS = process.env.MANUT_SHOTS;

test.use({
  // a routine's time is the shop's own: Bangkok's
  timezoneId: "Asia/Bangkok",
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

/** 24 November 2026, 10:00 in Bangkok. */
const NOW = new Date("2026-11-24T03:00:00Z");

/** The sessions the stubbed API gives: each shop's own, named for the shop (`mos1.` an owner's, `mhs1.` a helper's). */
const OWNER_MALI = "mos1.pilot-shop-a";
const OWNER_SUK = "mos1.pilot-shop-c";

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

/** Customize › Memory and routines, as a person gets there: the side menu. */
async function openCustomize(page: Page): Promise<void> {
  await page.goto("/");
  await openMore(page, "customize");
  await expect(page.getByTestId("memory-pane")).toBeVisible();
  await expect(page.getByTestId("routines")).toBeVisible();
}

/** Every request this page makes to an API path (Practice must make none), and to any other origin. */
function requests(page: Page) {
  const api: string[] = [];
  const outside: string[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (/\/v1\//.test(r.url())) api.push(`${r.method()} ${r.url()}`);
    if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost" && !r.url().startsWith("data:")) outside.push(r.url());
  });
  return { api, outside };
}

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const known = (page: Page) => page.getByTestId("memory-known").getByTestId("fact");
const waiting = (page: Page) => page.getByTestId("memory-waiting").getByTestId("fact-waiting");
const fact = (page: Page, words: string) => page.locator('[data-testid="fact"], [data-testid="fact-waiting"]').filter({ hasText: words });
const routine = (page: Page, words: string) => page.getByTestId("routine").filter({ hasText: words });

/** The owner makes a routine in the New routine form: what it does, and every day at a time. */
async function makeRoutine(page: Page, name: string, kind: string, at: string): Promise<void> {
  await page.getByTestId("routine-new").click();
  await expect(page.getByTestId("routine-form")).toBeVisible();
  await page.locator("#routine-name").fill(name);
  await page.getByTestId("routine-kind").selectOption(kind);
  await page.getByTestId("routine-when").selectOption("daily");
  await page.locator("#routine-at").fill(at);
  await page.getByTestId("routine-add").click();
}

// ---- in Practice ----------------------------------------------------------------------------------------------------------------

test.describe("in Practice", () => {
  test("the top bar's line about reading and correcting is quiet: muted and smaller than the page's tabs", async ({ page }) => {
    await openCustomize(page);
    const lead = page.getByTestId("page-customize").locator("header.top .acts").getByText("You can read, correct and remove all of it");
    await expect(lead).toBeVisible();
    const tab = page.getByTestId("page-customize").locator("header.top").getByRole("tab").first();
    const look = (l: typeof lead) => l.evaluate((e) => ({ color: getComputedStyle(e).color, size: parseFloat(getComputedStyle(e).fontSize) }));
    const [line, tabs] = [await look(lead), await look(tab)];
    // the muted token (src/theme/tokens.css, --aui-muted), and no larger than the tabs it sits beside
    const muted = await page.evaluate(() => {
      const probe = document.createElement("span");
      probe.style.color = "var(--aui-muted)";
      document.body.append(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    });
    expect(line.color).toBe(muted);
    expect(line.size).toBeLessThanOrEqual(tabs.size);
  });

  test("lists what the team knows, remembers a fact the owner tells it and sends nothing anywhere", async ({ page }) => {
    const seen = requests(page);
    await openCustomize(page);
    await expect(known(page)).toHaveCount(4);
    await expect(waiting(page)).toHaveCount(1);
    await page.getByTestId("remember-input").fill("  We ship on weekdays  ");
    await page.getByTestId("remember-submit").click();
    await expect(known(page)).toHaveCount(5);
    await expect(fact(page, "We ship on weekdays")).toContainText("You told Manut");
    await expect(page.getByTestId("remember-input")).toHaveValue("");
    // the same words again are the team's already, in the owner's words
    await page.getByTestId("remember-input").fill("we ship on WEEKDAYS");
    await page.getByTestId("remember-submit").click();
    await expect(page.getByTestId("memory-error")).toHaveText("Your team already knows this.");
    expect(seen.api).toEqual([]);
    expect(seen.outside).toEqual([]);
  });

  test("confirms a fact that waits, corrects one, and forgets one after asking, and nothing of a forgotten fact stays on the page", async ({ page }) => {
    await openCustomize(page);
    await fact(page, "Closed on Mondays").getByTestId("fact-confirm").click();
    await expect(waiting(page)).toHaveCount(0);
    await expect(known(page)).toHaveCount(5);

    await fact(page, "Rush work").getByTestId("fact-correct").click();
    await page.getByTestId("correct-input").fill("Rush work costs 50% more");
    await page.getByTestId("correct-save").click();
    await expect(fact(page, "Rush work costs 50% more")).toContainText("Corrected by you");

    await fact(page, "Brand identity is the most asked for project").getByTestId("fact-forget").click();
    await expect(page.getByTestId("forget-question")).toContainText("Forget this?");
    // the safe answer holds the focus and nothing is forgotten until the owner says so
    await expect(page.getByTestId("forget-keep")).toBeFocused();
    await page.getByTestId("forget-keep").click();
    await expect(fact(page, "Brand identity is the most asked for project")).toHaveCount(1);
    await fact(page, "Brand identity is the most asked for project").getByTestId("fact-forget").click();
    await page.getByTestId("forget-yes").click();
    await expect(fact(page, "Brand identity is the most asked for project")).toHaveCount(0);
    expect(await page.content()).not.toContain("Brand identity is the most asked for project");
  });

  test("makes a routine, asks before removing it, and removes it with nothing sent", async ({ page }) => {
    const seen = requests(page);
    await openCustomize(page);
    const before = await page.getByTestId("routine").count();
    await makeRoutine(page, "Remind me about parcels", "draft", "15:00");
    await expect(page.getByTestId("routine")).toHaveCount(before + 1);
    await expect(routine(page, "Remind me about parcels")).toContainText("Every day at 15:00");

    await routine(page, "Remind me about parcels").getByTestId("routine-remove").click();
    await expect(page.getByTestId("routine-remove-question")).toContainText("Remove this routine? It stops running and its past runs are deleted. This cannot be undone.");
    await expect(page.getByTestId("routine-remove-keep")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("routine-remove-question")).toHaveCount(0);
    await expect(page.getByTestId("routine")).toHaveCount(before + 1);

    await routine(page, "Remind me about parcels").getByTestId("routine-remove").click();
    await page.getByTestId("routine-remove-yes").click();
    await expect(page.getByTestId("routine")).toHaveCount(before);
    await expect(routine(page, "Remind me about parcels")).toHaveCount(0);
    expect(seen.api).toEqual([]);
  });

  test("says a routine in the owner's own words, confirms its card, sees it listed, then runs it again and sees its last run (item 237t)", async ({ page }) => {
    const seen = requests(page);
    await openCustomize(page);
    const before = await page.getByTestId("routine").count();
    const said = "Every Friday at 4pm, post where the market stall will be";

    // The card is only a proposal: Escape closes it, focus goes back to the words, and the list is exactly as it was.
    await page.getByTestId("routine-words-input").fill(said);
    await page.getByTestId("routine-words-input").press("Enter");
    const card = page.getByTestId("routine-card");
    await expect(card).toBeVisible();
    await expect(page.getByTestId("routine-card-when")).toContainText("Every Friday at 16:00");
    await expect(page.getByTestId("routine-card-asks")).toHaveText("Each time it runs, it asks you before it replies, sends, posts, pays or deletes anything.");
    await expect(page.getByTestId("routine-card-cancel")).toBeFocused();
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.getByTestId("routines").screenshot({ path: join(SHOTS, "237t-routine-card.png") });
    }
    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
    await expect(page.getByTestId("routine-words-input")).toBeFocused();
    await expect(page.getByTestId("routine-words-input")).toHaveValue(said);
    await expect(page.getByTestId("routine")).toHaveCount(before);

    // Read again, and add it: now it is a routine, listed, never run, still asking first.
    await page.getByTestId("routine-words-read").click();
    await page.getByTestId("routine-card-add").click();
    await expect(page.getByTestId("routine")).toHaveCount(before + 1);
    const row = routine(page, said);
    await expect(row).toContainText("Every Friday at 16:00");
    await expect(row).toContainText("Asks first");
    await expect(row.getByTestId("routine-last")).toHaveText("Not run yet");
    await expect(page.getByTestId("routine-words-input")).toHaveValue("");
    // After a successful Add the box is enabled again and holds the focus, so a keyboard-only owner keeps typing.
    await expect(page.getByTestId("routine-words-input")).toBeFocused();

    // Run now: its post waits for the owner in Needs you, and the row says it ran, with See the run.
    await row.getByTestId("routine-run").click();
    await expect(row.getByTestId("routine-last")).toContainText("Ran 24 Nov, 10:00");
    await expect(row.getByTestId("routine-run-note")).toHaveText(`Started: ${said}`);
    await expect(row.getByTestId("routine-run")).toHaveText("Run it again");
    await row.getByTestId("routine-run").click();
    await expect(row.getByTestId("routine-run")).toBeEnabled();
    if (SHOTS) await page.getByTestId("routines").screenshot({ path: join(SHOTS, "237t-routine-row.png") });
    await row.getByTestId("routine-see-run").click();
    await expect(page.getByTestId("canvas")).toBeVisible();
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, "237t-routine-run.png") });
    }
    expect(seen.api).toEqual([]);
    expect(seen.outside).toEqual([]);
  });

  test("says in the form, under the stock number, that no stock levels are connected, so that routine waits and does not run", async ({ page }) => {
    await openCustomize(page);
    await page.getByTestId("routine-new").click();
    await expect(page.getByTestId("routine-stock-note")).toHaveCount(0);
    await page.getByTestId("routine-when").selectOption("stock");
    await expect(page.getByTestId("routine-stock-note")).toHaveText("Stock levels are not connected yet, so this routine waits and does not run.");
    await page.getByTestId("routine-when").selectOption("weekly");
    await expect(page.getByTestId("routine-stock-note")).toHaveCount(0);
  });

  test("at Noi Photography, where the person helps, there is nothing to show or change: only the owner sees what the team knows", async ({ page }) => {
    await openCustomize(page);
    // Choosing a shop shows it on every page, which leaves Customize for the chat; Customize is opened again.
    await page.getByTestId("shop-switch").click();
    await page.getByTestId("shop-menu").getByRole("menuitemradio").nth(1).click();
    await openMore(page, "customize");
    await expect(page.getByTestId("memory-unavailable")).toContainText("Only Noi, the workspace's owner, sees or changes what the team knows at Noi Photography.");
    await expect(page.getByTestId("routines-unavailable")).toContainText("Only Noi, the workspace's owner, sees or changes the team's routines at Noi Photography.");
    for (const id of ["remember-form", "routine-new", "fact-forget", "fact-correct", "routine-remove", "routine-switch"]) await expect(page.getByTestId(id), id).toHaveCount(0);
  });

  test("speaks the owner's language: the Remove question in Korean, Japanese and Chinese", async ({ page }) => {
    for (const [lang, ask, yes] of [
      ["ko", "이 루틴을 삭제할까요?", "삭제하기"],
      ["ja", "このルーティンを削除しますか？", "削除する"],
      ["zh", "要删除这个定时任务吗？", "删除它"],
    ] as const) {
      await page.addInitScript((l) => localStorage.setItem("manut.lang", l), lang);
      await openCustomize(page);
      await page.getByTestId("routine-remove").first().click();
      await expect(page.getByTestId("routine-remove-question"), lang).toContainText(ask);
      await expect(page.getByTestId("routine-remove-yes"), lang).toHaveText(yes);
    }
  });

  for (const [name, scheme, width] of [["light", "light", 1280], ["dark", "dark", 1280], ["narrow", "light", 900]] as const) {
    test(`draws the Remove question and the form's stock note in ${name}, with nothing wider than the window`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: scheme });
      await openCustomize(page);
      const shot = async (label: string) => {
        if (!SHOTS) return;
        mkdirSync(SHOTS, { recursive: true });
        await page.getByTestId("routines").screenshot({ path: join(SHOTS, `routines-${label}-${name}.png`) });
      };
      await page.getByTestId("routine-remove").first().click();
      await expect(page.getByTestId("routine-remove-question")).toBeVisible();
      expect(await fits(page), "remove question").toBe(true);
      await shot("remove");
      await page.getByTestId("routine-remove-keep").click();
      await page.getByTestId("routine-new").click();
      await page.getByTestId("routine-when").selectOption("stock");
      await expect(page.getByTestId("routine-stock-note")).toBeVisible();
      expect(await fits(page), "stock note").toBe(true);
      await shot("stock");
    });
  }

  // Memory's doubts (item 237w): the staged opening hours disagree, and the project plan behind a fact changed.
  test("asks which of two facts is right and uses only the pick, and settles a fact whose source changed with Still true", async ({ page }) => {
    const seen = requests(page);
    await openCustomize(page);
    const pair = page.getByTestId("memory-doubts").getByTestId("memory-pair");
    await expect(pair).toHaveCount(1);
    await expect(pair).toHaveAttribute("role", "group");
    await expect(pair.getByTestId("fact-disputed")).toHaveCount(2);
    await expect(page.getByTestId("memory-doubts")).toContainText("Which is right?");
    // Neither side is with the team's facts until the owner picks.
    await expect(page.getByTestId("memory-known")).not.toContainText("Open until");
    await page.screenshot({ path: test.info().outputPath("doubts-before.png"), fullPage: true });

    // Keyboard only: Tab reaches "Keep this one" on the 8 pm side, and Enter picks it.
    const pick8 = page.getByRole("button", { name: "Keep this one: Open until 8 pm on weekdays" });
    await pick8.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("memory-doubts")).toHaveCount(0);
    await expect(page.getByTestId("memory-known").getByTestId("fact").filter({ hasText: "Open until 8 pm on weekdays" })).toHaveCount(1);
    // The focus follows the picked fact to its new row, never lost with the button.
    await expect(page.getByTestId("memory-known").locator('[data-testid="fact"]').filter({ hasText: "Open until 8 pm on weekdays" })).toBeFocused();
    const overruled = page.getByTestId("memory-overruled");
    await expect(overruled).toContainText("Open until 6 pm on weekdays");
    await expect(overruled).toContainText("You picked the other one");
    await expect(page.getByTestId("memory-known")).not.toContainText("Open until 6 pm");

    // Still true on the fact whose source changed moves it to the team's facts.
    const check = page.getByTestId("memory-check");
    await expect(check).toContainText("A website takes about 3 weeks");
    await check.getByTestId("fact-still-true").click();
    await expect(page.getByTestId("memory-check")).toHaveCount(0);
    await expect(page.getByTestId("memory-known")).toContainText("A website takes about 3 weeks");
    await expect(page.getByTestId("memory-error")).toHaveCount(0);
    expect(await fits(page)).toBe(true);
    await page.screenshot({ path: test.info().outputPath("doubts-after.png"), fullPage: true });
    expect(seen.api).toEqual([]);
    expect(seen.outside).toEqual([]);
  });

  test("opens a routine to show its details and run history, and marks an asks-first run Waiting for you (item 365)", async ({ page }) => {
    const seen = requests(page);
    await openCustomize(page);
    const brief = routine(page, "Morning brief");
    await brief.getByTestId("routine-open").click();
    await expect(brief.getByTestId("routine-runs")).toBeVisible();
    await expect(brief.getByTestId("routine-member")).toHaveText("Member: Ton");
    await expect(brief.getByTestId("routine-runs-empty")).toHaveText("No runs yet.");
    // Running it adds the run to the opened history with timestamp and See the run.
    await brief.getByTestId("routine-run").click();
    await expect(brief.getByTestId("routine-runs-heading")).toHaveText("Last run");
    await expect(brief.getByTestId("routine-run-item")).toHaveCount(1);
    await expect(brief.getByTestId("routine-run-item").first()).toContainText("Ran 24 Nov, 10:00");
    // Keyboard toggle closes the routine details and keeps focus on the toggle button.
    await brief.getByTestId("routine-open").focus();
    await page.keyboard.press("Enter");
    await expect(brief.getByTestId("routine-runs")).toHaveCount(0);
    await expect(brief.getByTestId("routine-open")).toBeFocused();
    // Running an asks-first routine opens an approval in Needs you and marks the row Waiting for you.
    const books = routine(page, "Send the books to FlowAccount");
    await books.getByTestId("routine-run").click();
    await expect(books.getByTestId("routine-waiting")).toHaveText("Waiting for you");
    expect(await fits(page)).toBe(true);
    expect(seen.api).toEqual([]);
    expect(seen.outside).toEqual([]);
  });
});

// ---- over a stubbed desktop shell -----------------------------------------------------------------------------------------------

type Call = { cmd: string; method?: string; path?: string; bearer?: string | null; body?: unknown };
type Stage = {
  __calls: Call[];
  /** make the next request to `METHOD /path` end as the shell says it ended (`failed` or `offline`); `kept` makes the API keep the change first */
  __lose: (key: string, how: "failed" | "offline", kept: boolean) => void;
  /** another window removed this routine: the API no longer has it, though the page still lists it */
  __drop: (routineId: string) => void;
  /** another window forgot this fact of Northlight Studio's: the API no longer has it, though the page still lists it */
  __dropFact: (factId: string) => void;
  /** another window corrected this fact of Northlight Studio's: the API keeps its new words, though the page still shows the old */
  __correctFact: (factId: string, text: string) => void;
  /** hold the next request to `METHOD /path` until `__release`, then answer it as the API stands by then */
  __hold: (key: string) => void;
  __release: (key: string) => void;
  /** the held requests answered so far, in order */
  __answered: string[];
};

/** The desktop shell is stood in the page, as the connected runtime reaches the API only through its commands: a person who owns Northlight Studio
 *  (and, with `shops: "several"`, Baan Suk too) and helps at Noi Photography, and an API that serves each owned shop's own memory and routines
 *  as apps/api's owner routes do, by the shop session the request carries. Every request is recorded on `window.__calls`. With `keptBefore`,
 *  Northlight Studio's memory also holds a fact kept before item 364 whose words look like they hold a door code (made up), which the API
 *  marks `notUsed` on the way out, as apps/api's `shown` does (item 378). */
async function stubShell(page: Page, shops: "one" | "several" = "one", keptBefore = false) {
  await page.addInitScript(({ several, keptBefore }) => {
    localStorage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: "https://dev.manut.xyz" }));
    const w = window as unknown as Stage;
    w.__calls = [];
    const lose = new Map<string, { how: "failed" | "offline"; kept: boolean }>();
    w.__lose = (key, how, kept) => void lose.set(key, { how, kept });
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    const reply = (status: number, json: unknown) => ({ status, body: JSON.stringify(json) });
    const mali = { id: "pilot:shop-a", name: "Northlight Studio", ownerName: "Fon" };
    const suk = { id: "pilot:shop-c", name: "Baan Suk", ownerName: "Fon" };
    const noi = { id: "pilot:shop-b", name: "Noi Photography", ownerName: "Noi" };
    const list = [
      { ...mali, role: "owner" },
      ...(several ? [{ ...suk, role: "owner" }] : []),
      { ...noi, role: "helper" },
    ];
    type Fact = { id: string; text: string; status: "confirmed" | "waiting"; createdAt: number; updatedAt: number; correctedAt?: number; source: unknown; notUsed?: string };
    type Rt = Record<string, unknown>;
    const world: Record<string, { facts: Fact[]; next: number; routines: Rt[]; made: number }> = {
      [mali.id]: {
        facts: [
          { id: "f1", text: "Rush work costs 25% more", status: "confirmed", createdAt: now - 5e6, updatedAt: now - 5e6, source: { kind: "document", name: "rate card", date: now - 20 * 86_400_000 } },
          { id: "f2", text: "Reply warmly and end with ค่ะ", status: "confirmed", createdAt: now - 4e6, updatedAt: now - 4e6, source: { kind: "edits", count: 12 } },
          { id: "f3", text: "Closed on Mondays", status: "waiting", createdAt: now - 3e6, updatedAt: now - 3e6, source: { kind: "customer", chat: "chat-17" } },
          ...(keptBefore ? [{ id: "f9", text: "The back door code is 4821", status: "confirmed" as const, createdAt: now - 9e6, updatedAt: now - 9e6, source: { kind: "owner" }, notUsed: "looks_like_password" }] : []),
        ],
        next: keptBefore ? 10 : 4,
        routines: [
          { id: "rt-0001-brief", name: "Morning brief", action: "brief", trigger: { kind: "daily", at: "08:00" }, timeZone: "Asia/Bangkok", asksFirst: false, member: "ton", when: "Every day at 08:00", paused: false, next: iso(now + 86_400_000), createdAt: iso(now - 86_400_000), lastRun: null },
        ],
        made: 0,
      },
      [suk.id]: {
        facts: [{ id: "f1", text: "Baan Suk opens at ten", status: "confirmed", createdAt: now - 2e6, updatedAt: now - 2e6, source: { kind: "owner" } }],
        next: 2,
        routines: [],
        made: 0,
      },
    };
    const norm = (s: string) => s.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
    const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const words = (t: { kind: string; at?: string; weekdays?: number[]; threshold?: number }) =>
      t.kind === "daily" ? `Every day at ${t.at}` : t.kind === "weekly" ? `Every ${(t.weekdays ?? []).map((d) => DAYS[d]).join(" and ")} at ${t.at}` : t.kind === "stockBelow" ? `When stock drops under ${t.threshold}` : t.kind;
    const nextDaily = (at: string) => {
      const [h, m] = at.split(":").map(Number);
      const bkk = new Date(now + 7 * 3_600_000);
      let at0 = Date.UTC(bkk.getUTCFullYear(), bkk.getUTCMonth(), bkk.getUTCDate(), h - 7, m);
      if (at0 <= now) at0 += 86_400_000;
      return at0;
    };
    const sessions = new Map<string, { shop: string; role: "owner" | "helper" }>();
    w.__drop = (routineId: string) => { for (const one of Object.values(world)) one.routines = one.routines.filter((r) => r.id !== routineId); };
    w.__dropFact = (factId: string) => { world[mali.id].facts = world[mali.id].facts.filter((f) => f.id !== factId); };
    w.__correctFact = (factId: string, text: string) => {
      const one = world[mali.id].facts.find((f) => f.id === factId);
      if (one) {
        one.text = text;
        one.updatedAt = one.correctedAt = Date.now();
      }
    };
    const holds = new Map<string, { gate: Promise<void>; open: () => void; taken: boolean }>();
    w.__hold = (key: string) => {
      let open = () => {};
      const gate = new Promise<void>((resolve) => { open = resolve; });
      holds.set(key, { gate, open, taken: false });
    };
    w.__release = (key: string) => {
      holds.get(key)?.open();
      holds.delete(key);
    };
    w.__answered = [];
    const removals = new Map<string, { shop: string; factId: string; text?: string; expiresAt: number; answer?: boolean; consumed: boolean }>();
    let removalSeq = 0;
    const routineRemovals = new Map<string, { shop: string; routineId: string; name: string; expiresAt: number; answer?: boolean; consumed: boolean }>();
    let routineRemovalSeq = 0;
    let n = 0;
    (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
      transformCallback: () => ++n,
      invoke: async (cmd: string, args: { url?: string; method?: string; bearer?: string | null; body?: string | null; key?: string; text?: string }) => {
        if (cmd === "windows_bootstrap") return { label: "main", role: "main", target: null, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 };
        if (cmd === "api_session_read") {
          return JSON.stringify({ v: 1, origin: "https://dev.manut.xyz", tenant: "apple:owner-1", deviceId: "device-1", accessToken: "access-1", refreshToken: "refresh-1", accessExpiresAt: now + 3_600_000, signedInAt: now });
        }
        if (cmd === "shop_cache_write" || cmd === "shop_cache_read" || cmd === "shop_cache_clear") return null;
        if (cmd !== "api_request") return null;
        const url = new URL(String(args.url));
        const body = args.body ? JSON.parse(args.body) : null;
        w.__calls.push({ cmd, method: args.method, path: url.pathname, bearer: args.bearer ?? null, body });
        const key = `${args.method} ${url.pathname}`;
        // a held request has reached the API, which answers it only once it is let go, as it stands by then
        const hold = holds.get(key);
        const held = hold !== undefined && !hold.taken;
        if (hold && held) {
          hold.taken = true;
          await hold.gate;
        }
        const lost = lose.get(key);
        if (lost) lose.delete(key);
        // a request that never arrived changed nothing; one the API answered and the answer was lost may have changed it
        if (lost && !lost.kept) throw lost.how;
        const answer = (() => {
          if (key === "GET /v1/shops") return reply(200, { shops: list });
          if (key === "POST /v1/shops/session") {
            const shop = list.find((s) => s.id === body?.shop);
            if (!shop) return reply(404, { error: "not_found" });
            const token = `${shop.role === "owner" ? "mos1" : "mhs1"}.${shop.id.replace(/[^a-z0-9]/g, "-")}`;
            sessions.set(token, { shop: shop.id, role: shop.role as "owner" | "helper" });
            return reply(200, { shop: { id: shop.id, name: shop.name, ownerName: shop.ownerName }, role: shop.role, session: { accessToken: token, expiresAt: iso(now + 30 * 86_400_000) }, ...(shop.role === "owner" ? { account: { id: "owner-account-1" } } : { helper: { id: "helper-1", name: "Mint" } }) });
          }
          const at = args.bearer ? sessions.get(args.bearer) : undefined;
          if (!at) return reply(404, { error: "not_found" });
          if (key === "GET /v1/approvals") return reply(200, { state: "open", approvals: [] });
          // everything below is the owner's: a helper's session is told so
          if (at.role !== "owner") return reply(403, { error: "owner_only" });
          const shop = world[at.shop];
          // an owner's session reads the task list, its schedules and its attention items (src/runtime/http/shops.ts), not the export
          if (key === "GET /v1/tasks") return reply(200, { tasks: [] });
          if (key === "GET /v1/schedules") return reply(200, { schedules: [] });
          if (key === "GET /v1/inbound/attention") return reply(200, { items: [] });
          if (key === "GET /v1/routines") return reply(200, { tenant: at.shop, team: { paused: false, since: null, members: ["nam", "pim", "ton"] }, routines: shop.routines });
          if (key === "GET /v1/memory") return reply(200, { tenant: at.shop, facts: shop.facts, forgottenCount: 0 });
          if (key === "POST /v1/memory/remember") {
            const text = String(body?.text ?? "").trim();
            if ([...text].length < 1 || [...text].length > 280) return reply(400, { error: "invalid_text" });
            const same = shop.facts.find((f) => norm(f.text) === norm(text));
            if (same && same.status === "confirmed") return reply(409, { error: "already_known" });
            if (same) {
              same.status = "confirmed";
              same.updatedAt = Date.now();
              return reply(200, same);
            }
            const made: Fact = { id: `f${shop.next++}`, text, status: "confirmed", createdAt: Date.now(), updatedAt: Date.now(), source: { kind: "owner" } };
            shop.facts.push(made);
            return reply(200, made);
          }
          if (key === "POST /v1/memory/confirm") {
            const f = shop.facts.find((x) => x.id === body?.id);
            if (!f) return reply(404, { error: "not_found" });
            f.status = "confirmed";
            f.updatedAt = Date.now();
            return reply(200, f);
          }
          if (key === "POST /v1/memory/correct") {
            const f = shop.facts.find((x) => x.id === body?.id);
            if (!f) return reply(404, { error: "not_found" });
            f.text = String(body?.text).trim();
            f.status = "confirmed";
            f.updatedAt = f.correctedAt = Date.now();
            return reply(200, f);
          }
          if (key === "POST /v1/memory/removal") {
            const fact = shop.facts.find(x => x.id === body?.id);
            if (!fact) return reply(404, { error: "not_found" });
            if (fact.text !== body?.text) return reply(409, { error: "fact_changed" });
            const id = `memory-removal-${++removalSeq}`;
            const expiresAt = Date.now() + 600_000;
            removals.set(id, { shop: at.shop, factId: fact.id, text: fact.text, expiresAt, consumed: false });
            return reply(200, { request: { id, kind: "command", revision: 1, createdAt: Date.now(), expiresAt,
              detail: { action: "memory.forget", tenant: at.shop, shopName: at.shop, factId: fact.id, text: fact.text },
              options: [{ id: "remove", label: "Forget", effect: "approve" }, { id: "keep", label: "Cancel", effect: "decline" }],
            } });
          }
          if (key === "POST /v1/memory/removal/decision") {
            const held = removals.get(body?.approval);
            if (!held || held.shop !== at.shop) return reply(404, { error: "approval_not_found" });
            if (held.answer !== undefined) return reply(409, { error: "already_decided" });
            if (held.expiresAt <= Date.now()) return reply(410, { error: "approval_expired" });
            if (body?.seenRevision !== 1 || typeof body?.approve !== "boolean") return reply(409, { error: "approval_mismatch" });
            held.answer = body.approve;
            return reply(200, { decision: { requestId: body.approval, seenRevision: 1, optionId: body.approve ? "remove" : "keep",
              decidedBy: "owner-account-1", role: "owner", decidedAt: Date.now(),
            } });
          }
          if (key === "POST /v1/memory/forget") {
            const held = removals.get(body?.approval);
            if (!held || held.shop !== at.shop || held.factId !== body?.id) return reply(409, { error: "approval_required" });
            if (held.consumed) return reply(409, { error: "approval_consumed" });
            if (held.expiresAt <= Date.now()) return reply(410, { error: "approval_expired" });
            if (held.answer !== true) return reply(409, { error: "approval_required" });
            const i = shop.facts.findIndex((x) => x.id === body?.id);
            if (i < 0) return reply(404, { error: "not_found" });
            if (shop.facts[i].text !== held.text) return reply(409, { error: "fact_changed" });
            held.consumed = true;
            for (const request of removals.values()) if (request.shop === at.shop && request.factId === body.id) delete request.text;
            shop.facts.splice(i, 1);
            return reply(200, { id: body?.id });
          }
          if (key === "POST /v1/routines") {
            const t = body?.trigger as { kind: string; at?: string; weekdays?: number[]; threshold?: number };
            const asks = body?.action === "reply" || body?.action === "send";
            const routineMade: Rt = {
              id: `rt-made-${++shop.made}`,
              name: String(body?.name).trim(),
              action: body?.action,
              trigger: t,
              timeZone: "Asia/Bangkok",
              asksFirst: asks,
              member: body?.action === "reply" ? "nam" : "ton",
              when: words(t),
              paused: false,
              next: t.kind === "daily" && t.at ? iso(nextDaily(t.at)) : null,
              ...(t.kind === "stockBelow" ? { waitsFor: "stock_feed" } : {}),
              createdAt: iso(Date.now()),
              lastRun: null,
            };
            shop.routines.push(routineMade);
            return reply(200, { routine: routineMade });
          }
          // Removing a routine takes the shared removal approval, as apps/api's does (item 238b).
          if (key === "POST /v1/routines/removal") {
            const found = shop.routines.find((r) => r.id === body?.routineId);
            if (!found) return reply(404, { error: "not_found" });
            if (found.name !== body?.name) return reply(409, { error: "routine_changed" });
            const id = `routine-removal-${++routineRemovalSeq}`;
            const expiresAt = Date.now() + 600_000;
            routineRemovals.set(id, { shop: at.shop, routineId: found.id, name: found.name, expiresAt, consumed: false });
            return reply(200, { request: { id, kind: "command", revision: 1, createdAt: Date.now(), expiresAt,
              detail: { action: "routine.remove", tenant: at.shop, shopName: at.shop, routineId: found.id, name: found.name },
              options: [{ id: "remove", label: "Remove routine", effect: "approve" }, { id: "keep", label: "Cancel", effect: "decline" }],
            } });
          }
          if (key === "POST /v1/routines/removal/decision") {
            const held = routineRemovals.get(body?.approval);
            if (!held || held.shop !== at.shop) return reply(404, { error: "approval_not_found" });
            if (held.answer !== undefined) return reply(409, { error: "already_decided" });
            if (held.expiresAt <= Date.now()) return reply(410, { error: "approval_expired" });
            if (body?.seenRevision !== 1 || typeof body?.approve !== "boolean") return reply(409, { error: "approval_mismatch" });
            held.answer = body.approve;
            return reply(200, { decision: { requestId: body.approval, seenRevision: 1, optionId: body.approve ? "remove" : "keep",
              decidedBy: "owner-account-1", role: "owner", decidedAt: Date.now(),
            } });
          }
          if (key === "POST /v1/routines/remove") {
            const held = routineRemovals.get(body?.approval);
            if (!held || held.shop !== at.shop || held.routineId !== body?.routineId) return reply(409, { error: "approval_required" });
            if (held.consumed) return reply(409, { error: "approval_consumed" });
            if (held.answer !== true) return reply(409, { error: "approval_required" });
            const i = shop.routines.findIndex((r) => r.id === body?.routineId);
            if (i < 0) return reply(404, { error: "not_found" });
            held.consumed = true;
            shop.routines.splice(i, 1);
            return reply(200, { removed: body?.routineId });
          }
          return reply(404, { error: "not_found" });
        })();
        if (lost) throw lost.how;
        if (held) w.__answered.push(key);
        return answer;
      },
    };
  }, { several: shops === "several", keptBefore });
}

/** The calls to the API that are not the shop's own read, in order: what the owner's changes sent, and with which session.
 *  The live feed's ticket is left out too: the app asks for one for each shop it follows (src/runtime/http/feed.ts), and
 *  this fake answers it 404, as an API from before the feed does. */
const changes = async (page: Page) =>
  (await page.evaluate(() => (window as unknown as Stage).__calls))
    .filter((c) => c.method === "POST" && c.path !== "/v1/shops/session" && c.path !== "/v1/feed/ticket")
    .map((c) => [c.path, c.bearer, c.body]);
const calls = (page: Page) => page.evaluate(() => (window as unknown as Stage).__calls);

test.describe("connected to an API", () => {
  test("reads what the team knows with the shop's own owner session, and remembers, confirms, corrects and forgets with exactly the fields each route reads", async ({ page }) => {
    await stubShell(page);
    await openCustomize(page);
    await expect(known(page)).toHaveCount(2);
    // read with the shop's own owner session and nothing else (a page opened before the shop list is in reads once more when it is)
    const reads = (await calls(page)).filter((c) => c.path === "/v1/memory");
    expect(reads.length).toBeGreaterThan(0);
    expect(new Set(reads.map((c) => `${c.method} ${c.bearer}`))).toEqual(new Set([`GET ${OWNER_MALI}`]));
    await expect(waiting(page)).toHaveCount(1);
    await expect(fact(page, "Rush work")).toContainText("From your rate card, ");

    await page.getByTestId("remember-input").fill("  We ship on weekdays  ");
    await page.getByTestId("remember-submit").click();
    await expect(fact(page, "We ship on weekdays")).toContainText("You told Manut");
    await fact(page, "Closed on Mondays").getByTestId("fact-confirm").click();
    await expect(waiting(page)).toHaveCount(0);
    await fact(page, "Reply warmly").getByTestId("fact-correct").click();
    await page.getByTestId("correct-input").fill("Reply warmly and end with ค่ะ or ครับ");
    await page.getByTestId("correct-save").click();
    await expect(fact(page, "ค่ะ or ครับ")).toContainText("Corrected by you");
    await fact(page, "Rush work").getByTestId("fact-forget").click();
    await expect.poll(async () => (await changes(page)).filter(([path]) => path === "/v1/memory/removal").length).toBe(1);
    expect((await changes(page)).filter(([path]) => path === "/v1/memory/removal/decision" || path === "/v1/memory/forget")).toEqual([]);
    await page.getByTestId("forget-yes").click();
    await expect(fact(page, "Rush work")).toHaveCount(0);

    expect(await changes(page)).toEqual([
      ["/v1/memory/remember", OWNER_MALI, { text: "We ship on weekdays" }],
      ["/v1/memory/confirm", OWNER_MALI, { id: "f3" }],
      ["/v1/memory/correct", OWNER_MALI, { id: "f2", text: "Reply warmly and end with ค่ะ or ครับ" }],
      ["/v1/memory/removal", OWNER_MALI, { id: "f1", text: "Rush work costs 25% more" }],
      ["/v1/memory/removal/decision", OWNER_MALI, { approval: "memory-removal-1", seenRevision: 1, approve: true }],
      ["/v1/memory/forget", OWNER_MALI, { id: "f1", approval: "memory-removal-1" }],
    ]);
    // nothing of a forgotten fact stays on the page, and what the team knows is in no saved read or storage
    expect(await page.content()).not.toContain("Rush work costs 25% more");
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain("We ship on weekdays");
  });

  test("Cancel settles the exact memory request with a no and deletes nothing", async ({ page }) => {
    await stubShell(page);
    await openCustomize(page);
    await fact(page, "Rush work").getByTestId("fact-forget").click();
    await page.getByTestId("forget-keep").click();
    await expect(page.getByTestId("forget-question")).toHaveCount(0);
    await expect(fact(page, "Rush work")).toBeVisible();
    expect(await changes(page)).toEqual([
      ["/v1/memory/removal", OWNER_MALI, { id: "f1", text: "Rush work costs 25% more" }],
      ["/v1/memory/removal/decision", OWNER_MALI, { approval: "memory-removal-1", seenRevision: 1, approve: false }],
    ]);
  });

  // CodeRabbit on #1168: the button that answers the question goes with it, so the focus is put somewhere on each close.
  test("gives the focus back to Forget after Escape and after Keep, and to the row beside it once the fact is forgotten", async ({ page }) => {
    await stubShell(page);
    await openCustomize(page);
    const forget = fact(page, "Rush work").getByTestId("fact-forget");
    await forget.click();
    await expect(page.getByTestId("forget-keep")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("forget-question")).toHaveCount(0);
    await expect(forget).toBeFocused();
    await forget.click();
    await page.getByTestId("forget-keep").click();
    await expect(page.getByTestId("forget-question")).toHaveCount(0);
    await expect(forget).toBeFocused();
    // The row drawn after it in the same list, read before it goes.
    const beside = await page.getByTestId("memory-known").locator("[data-fact]").evaluateAll((rows) => {
      const at = rows.findIndex((row) => row.textContent?.includes("Rush work"));
      return (rows[at + 1] ?? rows[at - 1])?.getAttribute("data-fact") ?? null;
    });
    expect(beside).not.toBeNull();
    await forget.click();
    await page.getByTestId("forget-yes").click();
    await expect(fact(page, "Rush work")).toHaveCount(0);
    await expect(page.locator(`[data-testid="memory-pane"] [data-fact="${beside}"]`)).toBeFocused();
  });

  // CodeRabbit on #1168: an answer that the fact is gone already takes its row away with the question's Keep, so the focus goes
  // beside the row, as once a fact is forgotten.
  test("gives the focus to the row beside a fact that Forget finds gone already", async ({ page }) => {
    await stubShell(page);
    await openCustomize(page);
    const beside = await page.getByTestId("memory-known").locator("[data-fact]").evaluateAll((rows) => {
      const at = rows.findIndex((row) => row.textContent?.includes("Rush work"));
      return (rows[at + 1] ?? rows[at - 1])?.getAttribute("data-fact") ?? null;
    });
    expect(beside).not.toBeNull();
    await fact(page, "Rush work").getByTestId("fact-forget").click();
    await expect(page.getByTestId("forget-question")).toBeVisible();
    // The question's request is opened while the fact is still there, and the fact goes before the yes is pressed.
    await expect.poll(async () => (await changes(page)).filter(([path]) => path === "/v1/memory/removal").length).toBe(1);
    await page.evaluate(() => (window as unknown as Stage).__dropFact("f1"));
    await page.getByTestId("forget-yes").click();
    await expect(page.getByTestId("memory-error")).toHaveText("That fact is gone already.");
    await expect(fact(page, "Rush work")).toHaveCount(0);
    await expect(page.locator(`[data-testid="memory-pane"] [data-fact="${beside}"]`)).toBeFocused();
  });

  // Item 364b: the fact goes before its question's own request is made, so that request is refused as gone. The row goes with the
  // question, as when the forget itself finds the fact gone, nothing is decided or forgotten, and the list is read again.
  test("takes away the row and the question of a fact that was gone before its Forget question opened, and sends no yes", async ({ page }) => {
    await stubShell(page);
    await openCustomize(page);
    const beside = await page.getByTestId("memory-known").locator("[data-fact]").evaluateAll((rows) => {
      const at = rows.findIndex((row) => row.textContent?.includes("Rush work"));
      return (rows[at + 1] ?? rows[at - 1])?.getAttribute("data-fact") ?? null;
    });
    expect(beside).not.toBeNull();
    await page.evaluate(() => (window as unknown as Stage).__dropFact("f1"));
    await fact(page, "Rush work").getByTestId("fact-forget").click();
    await expect(page.getByTestId("forget-question")).toBeVisible();
    await expect.poll(async () => (await changes(page)).filter(([path]) => path === "/v1/memory/removal").length).toBe(1);
    const reads = (await calls(page)).filter((c) => c.path === "/v1/memory").length;
    await page.getByTestId("forget-yes").click();
    await expect(page.getByTestId("memory-error")).toHaveText("That fact is gone already.");
    await expect(fact(page, "Rush work")).toHaveCount(0);
    await expect(page.getByTestId("forget-question")).toHaveCount(0);
    await expect(page.locator(`[data-testid="memory-pane"] [data-fact="${beside}"]`)).toBeFocused();
    await expect.poll(async () => (await calls(page)).filter((c) => c.path === "/v1/memory").length).toBeGreaterThan(reads);
    expect(await changes(page)).toEqual([["/v1/memory/removal", OWNER_MALI, { id: "f1", text: "Rush work costs 25% more" }]]);
  });

  // Item 364b: a question's request that never reached the API is kept as failed by its intent, so the question stays open on a
  // new request and the next press asks again, as Remove on a routine does, rather than saying the same failure each time.
  test("opens a new request for a Forget question whose own request never arrived, and forgets the fact on the next press", async ({ page }) => {
    const RUSH = { id: "f1", text: "Rush work costs 25% more" };
    await stubShell(page);
    await openCustomize(page);
    await page.evaluate(() => (window as unknown as Stage).__lose("POST /v1/memory/removal", "offline", false));
    await fact(page, "Rush work").getByTestId("fact-forget").click();
    await expect(page.getByTestId("forget-question")).toBeVisible();
    await expect.poll(async () => (await changes(page)).filter(([path]) => path === "/v1/memory/removal").length).toBe(1);
    await page.getByTestId("forget-yes").click();
    await expect(page.getByTestId("memory-error")).toHaveText("Offline: the Manut AI API cannot be reached.");
    await expect(page.getByTestId("forget-question")).toBeVisible();
    await expect(page.getByTestId("forget-keep")).toBeFocused();
    await expect.poll(async () => (await changes(page)).filter(([path]) => path === "/v1/memory/removal").length).toBe(2);
    await page.getByTestId("forget-yes").click();
    await expect(fact(page, "Rush work")).toHaveCount(0);
    expect(await changes(page)).toEqual([
      ["/v1/memory/removal", OWNER_MALI, RUSH],
      ["/v1/memory/removal", OWNER_MALI, RUSH],
      ["/v1/memory/removal/decision", OWNER_MALI, { approval: "memory-removal-1", seenRevision: 1, approve: true }],
      ["/v1/memory/forget", OWNER_MALI, { id: "f1", approval: "memory-removal-1" }],
    ]);
  });

  // Item 364b's review: a question's own request refused because the fact's words changed since they were shown would be refused
  // again for the same words, so the question closes rather than open a new request for them. The focus goes back to the row's
  // Forget, and the list is read again, so the next question asks about the words as they are now.
  test("closes a Forget question whose own request was refused for words that changed, and reads the list again rather than ask about them again", async ({ page }) => {
    await stubShell(page);
    await openCustomize(page);
    await page.evaluate(() => (window as unknown as Stage).__correctFact("f1", "Rush work costs 30% more"));
    await fact(page, "Rush work").getByTestId("fact-forget").click();
    await expect(page.getByTestId("forget-question")).toBeVisible();
    await expect.poll(async () => (await changes(page)).filter(([path]) => path === "/v1/memory/removal").length).toBe(1);
    await page.getByTestId("forget-yes").click();
    await expect(page.getByTestId("memory-error")).toHaveText("The API did not make this change, so nothing changed.");
    await expect(page.getByTestId("forget-question")).toHaveCount(0);
    await expect(fact(page, "Rush work costs 30% more")).toBeVisible();
    await expect(fact(page, "Rush work").getByTestId("fact-forget")).toBeFocused();
    expect(await changes(page)).toEqual([["/v1/memory/removal", OWNER_MALI, { id: "f1", text: "Rush work costs 25% more" }]]);
  });

  // Item 364b's review: the switcher leaves Customize for the chat, so the page that asked is gone when a late answer to its
  // question comes, and the page opened again for the other shop reads that shop's own list. Baan Suk has a fact with the same id
  // as the one found gone at Northlight Studio: the late refusal takes nothing from it, opens no question and says nothing there,
  // and the focus stays where the owner put it.
  test("takes nothing from another shop's list when a Forget question's late refusal comes after the switch, though its fact has the same id", async ({ page }) => {
    await stubShell(page, "several");
    await openCustomize(page);
    await page.evaluate(() => {
      const w = window as unknown as Stage;
      w.__dropFact("f1");
      w.__hold("POST /v1/memory/removal");
    });
    await fact(page, "Rush work").getByTestId("fact-forget").click();
    await expect(page.getByTestId("forget-question")).toBeVisible();
    await expect.poll(async () => (await changes(page)).filter(([path]) => path === "/v1/memory/removal").length).toBe(1);
    await page.getByTestId("forget-yes").click();
    await page.getByTestId("shop-switch").click();
    await page.getByTestId("shop-menu").getByRole("menuitemradio").filter({ hasText: "Baan Suk" }).click();
    await openMore(page, "customize");
    const suk = fact(page, "Baan Suk opens at ten");
    await expect(suk).toHaveAttribute("data-fact", "f1");
    await suk.getByTestId("fact-forget").focus();
    await page.evaluate(() => (window as unknown as Stage).__release("POST /v1/memory/removal"));
    await expect.poll(() => page.evaluate(() => (window as unknown as Stage).__answered)).toEqual(["POST /v1/memory/removal"]);
    // The page that asked would move the focus a frame after its answer, so two frames are drawn before looking.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await expect(suk.getByTestId("fact-forget")).toBeFocused();
    await expect(suk).toBeVisible();
    await expect(page.getByTestId("forget-question")).toHaveCount(0);
    await expect(page.getByTestId("memory-error")).toHaveCount(0);
    expect(await changes(page)).toEqual([["/v1/memory/removal", OWNER_MALI, { id: "f1", text: "Rush work costs 25% more" }]]);
  });

  // Item 364b's review: the same switch while the question's own request is still on its way, which then opens. The page that
  // asked was left, so its yes is never sent: the request is settled no with Northlight Studio's session, nothing is forgotten at
  // either shop, and Baan Suk's fact with the same id stays.
  test("settles no and forgets nothing when the owner switches shops after Forget it while the question's own request is on its way", async ({ page }) => {
    await stubShell(page, "several");
    await openCustomize(page);
    await page.evaluate(() => (window as unknown as Stage).__hold("POST /v1/memory/removal"));
    await fact(page, "Rush work").getByTestId("fact-forget").click();
    await expect.poll(async () => (await changes(page)).filter(([path]) => path === "/v1/memory/removal").length).toBe(1);
    await page.getByTestId("forget-yes").click();
    await page.getByTestId("shop-switch").click();
    await page.getByTestId("shop-menu").getByRole("menuitemradio").filter({ hasText: "Baan Suk" }).click();
    await openMore(page, "customize");
    const suk = fact(page, "Baan Suk opens at ten");
    await expect(suk).toHaveAttribute("data-fact", "f1");
    await page.evaluate(() => (window as unknown as Stage).__release("POST /v1/memory/removal"));
    await expect.poll(async () => (await changes(page)).length).toBe(2);
    expect(await changes(page)).toEqual([
      ["/v1/memory/removal", OWNER_MALI, { id: "f1", text: "Rush work costs 25% more" }],
      ["/v1/memory/removal/decision", OWNER_MALI, { approval: "memory-removal-1", seenRevision: 1, approve: false }],
    ]);
    await expect(suk).toBeVisible();
    await expect(page.getByTestId("forget-question")).toHaveCount(0);
    await expect(page.getByTestId("memory-error")).toHaveCount(0);
  });

  // Item 378 (the owner, 15 Dec 2026): a fact kept before item 364 whose words look like they hold a password, a card number or an ID number
  // stays on the owner's list, apart from what the team uses, marked not used with its reason beside it and Forget alone. Nothing deletes it
  // but the owner's Forget, which goes through the same approval as any other fact's.
  test("lists a fact the API marks not used apart, with its reason and Forget alone, and forgets it only through the approval (item 378)", async ({ page }) => {
    const DOOR = "The back door code is 4821";
    await stubShell(page, "one", true);
    await openCustomize(page);
    const group = page.getByTestId("memory-not-used");
    await expect(group).toContainText("Kept, not used");
    const row = group.getByTestId("fact-not-used");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(DOOR);
    await expect(row).toContainText("Not used");
    const why = row.getByTestId("fact-not-used-why");
    await expect(why).toHaveText(
      "That fact looks like it holds a password or a PIN. Your team still keeps it but can't use it, because what it uses can end up in its answers to anyone. Forget it, then tell your team again without the password or PIN if you need to.");
    // Forget alone: the fact cannot be confirmed or corrected from its row, and it is not with what the team uses.
    await expect(row.getByTestId("fact-confirm")).toHaveCount(0);
    await expect(row.getByTestId("fact-correct")).toHaveCount(0);
    await expect(known(page)).toHaveCount(2);
    await expect(page.getByTestId("memory-known")).not.toContainText(DOOR);
    // Forget names the reason, so a screen reader says why the fact is not used where the owner decides.
    await expect(why).toHaveAttribute("id", "not-used-f9");
    const forget = row.getByTestId("fact-forget");
    await expect(forget).toHaveAttribute("aria-describedby", "not-used-f9");
    expect(await fits(page)).toBe(true);
    // Reading the list changed nothing: the API keeps the fact until the owner says otherwise.
    expect(await changes(page)).toEqual([]);

    // The row before it on the pane, read before it goes, is where the focus lands once it is forgotten.
    const before = await page.getByTestId("memory-pane").locator("[data-fact]").evaluateAll((rows, words) => {
      const at = rows.findIndex((r) => r.textContent?.includes(words));
      return at > 0 ? rows[at - 1]?.getAttribute("data-fact") ?? null : null;
    }, DOOR);
    expect(before).not.toBeNull();
    await forget.click();
    await expect(page.getByTestId("forget-question")).toHaveText(
      "Forget this? Your team already doesn't use it, and forgetting removes it for good. If your team still needs the rest, tell it again without the password or number.");
    await expect.poll(async () => (await changes(page)).filter(([path]) => path === "/v1/memory/removal").length).toBe(1);
    await page.getByTestId("forget-yes").click();
    await expect(page.getByTestId("memory-not-used")).toHaveCount(0);
    await expect(page.locator(`[data-testid="memory-pane"] [data-fact="${before}"]`)).toBeFocused();
    expect(await changes(page)).toEqual([
      ["/v1/memory/removal", OWNER_MALI, { id: "f9", text: DOOR }],
      ["/v1/memory/removal/decision", OWNER_MALI, { approval: "memory-removal-1", seenRevision: 1, approve: true }],
      ["/v1/memory/forget", OWNER_MALI, { id: "f9", approval: "memory-removal-1" }],
    ]);
    // Nothing of the forgotten fact stays on the page or in storage.
    expect(await page.content()).not.toContain(DOOR);
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain("door code");
  });

  test("says what the API refused in the owner's words: the team already knows it, and the fact is gone", async ({ page }) => {
    await stubShell(page);
    await openCustomize(page);
    await page.getByTestId("remember-input").fill("RUSH work costs 25% MORE");
    await page.getByTestId("remember-submit").click();
    await expect(page.getByTestId("memory-error")).toHaveText("Your team already knows this.");
    // words the package would refuse are said before anything is sent
    const before = (await changes(page)).length;
    await page.getByTestId("remember-input").fill("x".repeat(281));
    await page.getByTestId("remember-submit").click();
    await expect(page.getByTestId("memory-error")).toHaveText("Say it in 1 to 280 characters.");
    expect((await changes(page)).length).toBe(before);
    // Item 364: words that look like they hold a card number are refused there too, saying why, and stay in the box to
    // change (the number is made up)
    await page.getByTestId("remember-input").fill("Pay to card 4111 1111 1111 1111");
    await page.getByTestId("remember-submit").click();
    await expect(page.getByTestId("memory-error")).toHaveText(
      "That looks like it holds a card number, so your team won't keep these words. What it knows can end up in its answers to anyone. Change them to leave the card number out.");
    await expect(page.getByTestId("remember-input")).toHaveValue("Pay to card 4111 1111 1111 1111");
    expect((await changes(page)).length).toBe(before);
  });

  test("sends a change that got no answer once, says so, and reads the list again to see whether it happened", async ({ page }) => {
    await stubShell(page);
    await openCustomize(page);
    await expect(known(page)).toHaveCount(2);
    // the API made the change, and its answer never came
    await page.evaluate(() => (window as unknown as Stage).__lose("POST /v1/memory/remember", "failed", true));
    await page.getByTestId("remember-input").fill("We ship on weekdays");
    await page.getByTestId("remember-submit").click();
    await expect(page.getByTestId("memory-error")).toHaveText("No reply from the API. Checking whether it changed.");
    // the list is read again after it, and shows what the API holds: the fact is there, and was sent once
    await expect(fact(page, "We ship on weekdays")).toHaveCount(1);
    const all = await calls(page);
    const sentAt = all.findIndex((c) => c.path === "/v1/memory/remember");
    expect(all.slice(sentAt + 1).some((c) => c.method === "GET" && c.path === "/v1/memory")).toBe(true);
    expect((await changes(page)).filter(([path]) => path === "/v1/memory/remember")).toHaveLength(1);
    await page.waitForTimeout(500);
    expect((await changes(page)).filter(([path]) => path === "/v1/memory/remember")).toHaveLength(1);
  });

  test("makes a routine with exactly { name, action, trigger } and removes one through its exact ask, each with the shop's own session", async ({ page }) => {
    await stubShell(page);
    await openCustomize(page);
    await expect(page.getByTestId("routine")).toHaveCount(1);
    await expect(routine(page, "Morning brief")).toContainText("Every day at 08:00");
    await makeRoutine(page, "Remind me about parcels", "draft", "15:00");
    await expect(routine(page, "Remind me about parcels")).toContainText("Every day at 15:00");
    await expect(routine(page, "Remind me about parcels")).toContainText("Next: Today 15:00");
    // a reply asks first, as the form says before it is added, and the API says so too
    await makeRoutine(page, "Answer parcel questions", "reply", "09:30");
    await expect(routine(page, "Answer parcel questions")).toContainText("Asks first.");

    // opening the question opens the exact ask and nothing more; only Remove settles it, then consumes it
    await routine(page, "Remind me about parcels").getByTestId("routine-remove").click();
    await expect.poll(async () => (await changes(page)).filter(([path]) => path === "/v1/routines/removal").length).toBe(1);
    expect((await changes(page)).filter(([path]) => path === "/v1/routines/removal/decision" || path === "/v1/routines/remove")).toEqual([]);
    await page.getByTestId("routine-remove-yes").click();
    await expect(routine(page, "Remind me about parcels")).toHaveCount(0);

    expect(await changes(page)).toEqual([
      ["/v1/routines", OWNER_MALI, { name: "Remind me about parcels", action: "draft", trigger: { kind: "daily", at: "15:00" } }],
      ["/v1/routines", OWNER_MALI, { name: "Answer parcel questions", action: "reply", trigger: { kind: "daily", at: "09:30" } }],
      ["/v1/routines/removal", OWNER_MALI, { routineId: "rt-made-1", name: "Remind me about parcels" }],
      ["/v1/routines/removal/decision", OWNER_MALI, { approval: "routine-removal-1", seenRevision: 1, approve: true }],
      ["/v1/routines/remove", OWNER_MALI, { routineId: "rt-made-1", approval: "routine-removal-1" }],
    ]);
  });

  test("Keep settles the exact routine request with a no and removes nothing", async ({ page }) => {
    await stubShell(page);
    await openCustomize(page);
    await routine(page, "Morning brief").getByTestId("routine-remove").click();
    await page.getByTestId("routine-remove-keep").click();
    await expect(page.getByTestId("routine-remove-question")).toHaveCount(0);
    await expect(routine(page, "Morning brief")).toBeVisible();
    const id = (await changes(page))[0]?.[2] as { routineId?: string } | undefined;
    expect(await changes(page)).toEqual([
      ["/v1/routines/removal", OWNER_MALI, { routineId: id?.routineId, name: "Morning brief" }],
      ["/v1/routines/removal/decision", OWNER_MALI, { approval: "routine-removal-1", seenRevision: 1, approve: false }],
    ]);
  });

  test("a routine another window removed before its question opened is taken off the list and its question closes (CodeRabbit, 6 Dec 2026)", async ({ page }) => {
    await stubShell(page);
    await openCustomize(page);
    await makeRoutine(page, "Remind me about parcels", "draft", "15:00");
    await expect(routine(page, "Remind me about parcels")).toBeVisible();
    await page.evaluate(() => (window as unknown as Stage).__drop("rt-made-1"));
    await routine(page, "Remind me about parcels").getByTestId("routine-remove").click();
    await expect(page.getByTestId("routine-remove-question")).toBeVisible();
    await page.getByTestId("routine-remove-yes").click();
    await expect(routine(page, "Remind me about parcels")).toHaveCount(0);
    await expect(page.getByTestId("routine-remove-question")).toHaveCount(0);
    expect((await changes(page)).filter(([path]) => path === "/v1/routines/remove" || path === "/v1/routines/removal/decision")).toEqual([]);
  });

  test("says a stock routine waits for a feed that is not connected, and the API still holds it with no next run", async ({ page }) => {
    await stubShell(page);
    await openCustomize(page);
    await page.getByTestId("routine-new").click();
    await page.locator("#routine-name").fill("Tell me when candles run low");
    await page.getByTestId("routine-when").selectOption("stock");
    await expect(page.getByTestId("routine-stock-note")).toHaveText("Stock levels are not connected yet, so this routine waits and does not run.");
    await page.getByTestId("routine-add").click();
    const row = routine(page, "Tell me when candles run low");
    await expect(row).toContainText("When stock drops under 5");
    await expect(row).not.toContainText("Next:");
    expect(await changes(page)).toEqual([["/v1/routines", OWNER_MALI, { name: "Tell me when candles run low", action: "brief", trigger: { kind: "stockBelow", threshold: 5 } }]]);
  });

  test("shows a shop the person only helps at its owner's words in place of both lists, and sends it nothing of memory or routines", async ({ page }) => {
    await stubShell(page);
    await openCustomize(page);
    await page.getByTestId("shop-switch").click();
    await page.getByTestId("shop-menu").getByRole("menuitemradio").filter({ hasText: "Noi Photography" }).click();
    await openMore(page, "customize");
    await expect(page.getByTestId("memory-unavailable")).toHaveText("Only the workspace's owner sees and changes what the team knows.");
    await expect(page.getByTestId("routines-unavailable")).toContainText("Only Noi can see and change the team at Noi Photography.");
    for (const id of ["remember-form", "routine-new", "fact-forget", "routine-remove"]) await expect(page.getByTestId(id), id).toHaveCount(0);
    // the helper's session was never sent a memory or routines request
    const helper = (await calls(page)).filter((c) => (c.bearer ?? "").startsWith("mhs1.") && /^\/v1\/(memory|routines)/.test(c.path ?? ""));
    expect(helper).toEqual([]);
  });

  test("reads the other shop's lists when the switcher shows it, and a change then goes with that shop's session", async ({ page }) => {
    await stubShell(page, "several");
    await openCustomize(page);
    await expect(fact(page, "Rush work")).toHaveCount(1);
    await page.getByTestId("shop-switch").click();
    await page.getByTestId("shop-menu").getByRole("menuitemradio").filter({ hasText: "Baan Suk" }).click();
    await openMore(page, "customize");
    await expect(fact(page, "Baan Suk opens at ten")).toHaveCount(1);
    await expect(fact(page, "Rush work")).toHaveCount(0);
    await page.getByTestId("remember-input").fill("Baan Suk ships on Fridays");
    await page.getByTestId("remember-submit").click();
    await expect(fact(page, "Baan Suk ships on Fridays")).toHaveCount(1);
    expect(await changes(page)).toEqual([["/v1/memory/remember", OWNER_SUK, { text: "Baan Suk ships on Fridays" }]]);
  });
});
