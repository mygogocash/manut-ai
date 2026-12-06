// The owner's link code in Settings › People (src/pages/OwnerCodePane.tsx; docs/several-shops.md, "What links an owner's account to a
// pilot shop"): in Practice, where the code is pretend and nothing is sent, and over a stubbed desktop shell, where a person who
// signed in by email and is in no shop is told why they see none and asks the API for a code with their own sign-in. The code is a
// credential until it ends, so what these specs hold above all is where it is not: not in the address, the history, either storage,
// any attribute, the console or a request's address, and not in the page at all once it ended or was put away or the page was left.
// Both run on the app's own runtime, so the page asks for it (`__MANUT_IN_PROCESS__`, src/lib/bridge.ts): the suite's server is built
// for the mock bridge, which offers no People. The clock is the test's, so a code's 15 minutes are a jump and not a wait.
//
// The codes here are made up, in the API's alphabet (Crockford base 32), and name nobody's account.
import { expect, test, type Page } from "@playwright/test";
import { join } from "node:path";
import { settingsFromMenu } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
/** Where the page's clock starts, and from where it runs on: Thursday 3 December 2026, 03:00 UTC. */
const NOW = Date.UTC(2026, 11, 3, 3, 0, 0);
const MIN = 60_000;
/** What the stubbed API gives, and what Practice's pretend code is (src/runtime/mock/shops.ts). */
const CODE = "K7M2-9QXA";
const PRACTICE_CODE = "PRAC-71CE";
const ORIGIN = "https://dev.manut.xyz";
/** Where the screenshots of the section go: they stay out of the repo (OWNER_CODE_SHOTS, else Playwright's ignored test-results). */
const SHOTS = process.env.OWNER_CODE_SHOTS || "test-results";

test.use({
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
  // The clock goes first: the stand-in shell below reads the time when it is made, and it must be the page's own.
  await page.clock.install({ time: NOW });
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

/** Settings › People as a person gets there: the account row, then People under Shop. `ready` is what the page shows once it has read. */
async function openPeople(page: Page, ready: string) {
  await page.goto("/");
  await settingsFromMenu(page);
  await page.getByTestId("settings-nav-people").click();
  await expect(page.getByTestId(ready)).toBeVisible();
  await expect(page.getByTestId("people-code")).toBeVisible();
}

/** Every request this page makes to an API path, which Practice must make none of. */
function apiRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on("request", (r) => {
    if (/\/v1\//.test(r.url())) seen.push(`${r.method()} ${r.url()}`);
  });
  return seen;
}

/** Everything the page says to the console, to hold that the code is not in it. */
function consoleText(page: Page): string[] {
  const said: string[] = [];
  page.on("console", (m) => said.push(m.text()));
  page.on("pageerror", (e) => said.push(String(e)));
  return said;
}

/** A time of day as the app writes it ("10:15"), in the page's own zone. */
const timeOfDay = (page: Page, ms: number) =>
  page.evaluate((at) => {
    const d = new Date(at);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }, ms);

/** Every place on the page that holds `code`, other than the one element that shows it: the address, the title, the window's name, the
 *  history's state, both storages and any attribute of any element. The code is looked for as it is shown and without its dash. */
function heldBesides(page: Page, code: string): Promise<string[]> {
  return page.evaluate((c) => {
    const has = (v: unknown) => typeof v === "string" && (v.includes(c) || v.includes(c.replace("-", "")));
    const where: string[] = [];
    if (has(location.href)) where.push("address");
    if (has(document.title)) where.push("title");
    if (has(window.name)) where.push("window.name");
    if (has(JSON.stringify(history.state))) where.push("history.state");
    for (const store of [localStorage, sessionStorage]) {
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i)!;
        if (has(key) || has(store.getItem(key))) where.push(`storage ${key}`);
      }
    }
    for (const el of Array.from(document.querySelectorAll("*"))) {
      for (const name of el.getAttributeNames()) if (has(el.getAttribute(name))) where.push(`${el.tagName.toLowerCase()}[${name}]`);
    }
    return where;
  }, code);
}

/** How many times the page's own text holds `code`: once while it shows and none otherwise. A hidden copy counts. */
const timesOnPage = (page: Page, code: string) =>
  page.evaluate((c) => (document.documentElement.outerHTML.split(c).length - 1) + (document.documentElement.outerHTML.split(c.replace("-", "")).length - 1), code);

const link = (page: Page) => page.getByTestId("people-code");
const code = (page: Page) => page.getByTestId("people-code-value");

test.describe("in Practice", () => {
  test("offers a pretend code, shows it with when it ends and how to send it, takes it away when it ends, and sends nothing", async ({ page }) => {
    const requests = apiRequests(page);
    await openPeople(page, "people-who");
    await expect(link(page)).toHaveAttribute("data-state", "idle");
    await expect(link(page)).toContainText("Link a workspace to your account");
    // in Practice the person is in shops already, so the lead is about another one
    await expect(page.getByTestId("people-code-lead")).toContainText("Have another workspace with Manut AI?");
    await expect(page.getByTestId("people-code-lead")).toContainText("who looks after that workspace.");
    await expect(page.getByTestId("people-code-practice")).toHaveText("Practice: this code is pretend. It links nothing, and nothing is sent.");
    await expect(page.getByTestId("people-code-why")).toHaveCount(0);
    await expect(code(page)).toHaveCount(0);

    await page.getByTestId("people-code-ask").click();
    await expect(code(page)).toHaveText(PRACTICE_CODE);
    await expect(link(page)).toHaveAttribute("data-state", "showing");
    await expect(page.getByTestId("people-code-ends")).toHaveText(`It works once, and it ends at ${await timeOfDay(page, NOW + 15 * MIN)}.`);
    await expect(page.getByTestId("people-code-left")).toHaveText("15 minutes left");
    await expect(page.getByTestId("people-code-send")).toHaveText("Send it in your own LINE chat with Manut AI, or read it out on a call with them. Don't send it anywhere else.");
    // the lead and the first button give way to the code; there is no Copy: a code on the clipboard would outlive the screen's
    await expect(page.getByTestId("people-code-lead")).toHaveCount(0);
    await expect(page.getByTestId("people-code-ask")).toHaveCount(0);
    await expect(link(page).getByRole("button", { name: /copy/i })).toHaveCount(0);
    await expect(link(page).getByRole("link")).toHaveCount(0);
    await expect(page.getByTestId("people-code-box")).toBeFocused();

    // the time left counts down as the clock moves
    await page.clock.fastForward("05:00");
    await expect(page.getByTestId("people-code-left")).toHaveText("10 minutes left");
    await page.clock.fastForward("09:00");
    await expect(page.getByTestId("people-code-left")).toHaveText("Less than a minute left");
    await expect(code(page)).toHaveText(PRACTICE_CODE);

    // the code ends: it is gone from the page, not hidden, and the person is told and offered a new one
    await page.clock.fastForward("01:05");
    await expect(link(page)).toHaveAttribute("data-state", "ended");
    await expect(code(page)).toHaveCount(0);
    await expect(page.getByTestId("people-code-ended")).toHaveText("That code has ended. Get a new one if you still need to link your workspace.");
    expect(await timesOnPage(page, PRACTICE_CODE)).toBe(0);
    await expect(page.getByTestId("people-code-ask")).toHaveText("Get a new code");
    expect(requests).toEqual([]);
  });

  test("gives a new code that lasts its own 15 minutes, and puts the code away on Done with the keyboard where the next thing is", async ({ page }) => {
    const requests = apiRequests(page);
    await openPeople(page, "people-who");
    await page.getByTestId("people-code-ask").click();
    await expect(code(page)).toHaveText(PRACTICE_CODE);
    await page.clock.fastForward("10:00");
    await expect(page.getByTestId("people-code-left")).toHaveText("5 minutes left");

    await page.getByTestId("people-code-again").click();
    await expect(code(page)).toHaveText(PRACTICE_CODE);
    await expect(page.getByTestId("people-code-left")).toHaveText("15 minutes left");
    await expect(page.getByTestId("people-code-ends")).toHaveText(`It works once, and it ends at ${await timeOfDay(page, NOW + 25 * MIN)}.`);
    await expect(page.getByTestId("people-code-box")).toBeFocused();
    // the first code's own end passes and the new one stays
    await page.clock.fastForward("06:00");
    await expect(code(page)).toHaveText(PRACTICE_CODE);

    await page.getByTestId("people-code-done").click();
    await expect(link(page)).toHaveAttribute("data-state", "idle");
    await expect(code(page)).toHaveCount(0);
    expect(await timesOnPage(page, PRACTICE_CODE)).toBe(0);
    await expect(page.getByTestId("people-code-ask")).toBeFocused();
    // nothing comes back of a code that was put away, when its time would have come
    await page.clock.fastForward("20:00");
    await expect(link(page)).toHaveAttribute("data-state", "idle");
    await expect(page.getByTestId("people-code-ended")).toHaveCount(0);
    expect(requests).toEqual([]);
  });

  test("ends the code on waking when the computer slept past its end and no timer ran", async ({ page }) => {
    await openPeople(page, "people-who");
    await page.getByTestId("people-code-ask").click();
    await expect(code(page)).toHaveText(PRACTICE_CODE);
    // the system put the window to sleep: the clock moved on, and no timer had the chance to run
    await page.clock.setSystemTime(NOW + 20 * MIN);
    await expect(link(page)).toHaveAttribute("data-state", "ended");
    await expect(code(page)).toHaveCount(0);
    expect(await timesOnPage(page, PRACTICE_CODE)).toBe(0);
  });

  test("keeps the code out of the address, the history, both storages, every attribute and the console, and takes it with it when the page is left", async ({ page }) => {
    const said = consoleText(page);
    await openPeople(page, "people-who");
    await page.getByTestId("people-code-ask").click();
    await expect(code(page)).toHaveText(PRACTICE_CODE);
    expect(await heldBesides(page, PRACTICE_CODE)).toEqual([]);
    // it is on the page once, as the text of its own element
    expect(await timesOnPage(page, PRACTICE_CODE)).toBe(1);
    await expect(page.locator("code", { hasText: PRACTICE_CODE })).toHaveCount(1);
    expect(page.url()).not.toMatch(/PRAC/i);

    // leaving the page takes the code: another page, and back, finds the section as it was first
    await page.getByTestId("settings-nav-general").click();
    await expect(link(page)).toHaveCount(0);
    expect(await timesOnPage(page, PRACTICE_CODE)).toBe(0);
    await page.getByTestId("settings-nav-people").click();
    await expect(link(page)).toHaveAttribute("data-state", "idle");
    await expect(code(page)).toHaveCount(0);
    expect(await timesOnPage(page, PRACTICE_CODE)).toBe(0);
    // and going back in the history does not bring it
    await page.goBack();
    await page.goForward();
    expect(await timesOnPage(page, PRACTICE_CODE)).toBe(0);
    expect(await heldBesides(page, PRACTICE_CODE)).toEqual([]);
    expect(said.join("\n")).not.toMatch(/PRAC-?71CE/i);
  });

  for (const [lang, title, ask, again, send] of [
    ["ja", "ワークスペースをアカウントにつなぐ", "コードを受け取る", "新しいコードを受け取る", "LINE"],
    ["ko", "워크스페이스를 내 계정에 연결하기", "코드 받기", "새 코드 받기", "LINE"],
    ["zh", "把工作区关联到你的账号", "获取代码", "获取新代码", "LINE"],
  ] as const) {
    test(`says all of it in ${lang}, with the code the same in every language`, async ({ page }) => {
      await page.addInitScript((l) => localStorage.setItem("manut.lang", l), lang);
      await openPeople(page, "people-who");
      await expect(link(page)).toContainText(title);
      await expect(page.getByTestId("people-code-ask")).toHaveText(ask);
      await expect(page.getByTestId("people-code-lead")).toContainText("Manut AI");
      await page.getByTestId("people-code-ask").click();
      await expect(code(page)).toHaveText(PRACTICE_CODE);
      await expect(page.getByTestId("people-code-send")).toContainText(send);
      await expect(page.getByTestId("people-code-again")).toHaveText(again);
      // no English word of the section is left in what a person reads beside the code, and no slot is open
      const said = (await link(page).innerText()).replace(PRACTICE_CODE, "");
      expect(said).not.toMatch(/\{\w+\}|undefined|Get a|Done|minutes? left|It works once/);
      await page.clock.fastForward("15:01");
      await expect(link(page)).toHaveAttribute("data-state", "ended");
      await expect(code(page)).toHaveCount(0);
    });
  }

  test("fits the app's narrowest window in every state, light and dark", async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 800 });
    await openPeople(page, "people-who");
    const fits = async (state: string, showing: boolean) => {
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await link(page).scrollIntoViewIfNeeded();
        const fit = await page.evaluate(() => {
          const section = document.querySelector<HTMLElement>('[data-testid="people-code"]')!;
          const shown = document.querySelector<HTMLElement>('[data-testid="people-code-value"]')?.getBoundingClientRect();
          const box = document.querySelector<HTMLElement>('[data-testid="people-code-box"]')?.getBoundingClientRect();
          return {
            sectionOverflows: section.scrollWidth > section.clientWidth + 1,
            pageOverflows: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
            codeInsideBox: !shown || !box || (shown.left >= box.left - 0.5 && shown.right <= box.right + 0.5),
            codeHeight: shown ? Math.round(shown.height) : 0,
          };
        });
        expect(fit, `${state} ${scheme}`).toMatchObject({ sectionOverflows: false, pageOverflows: false, codeInsideBox: true });
        // the code is one line of 28px type: never broken across two lines in the narrowest window
        if (showing) expect(fit.codeHeight, `${state} ${scheme}`).toBeGreaterThan(0);
        if (showing) expect(fit.codeHeight, `${state} ${scheme}`).toBeLessThan(48);
        await link(page).screenshot({ path: join(SHOTS, `owner-code-${state}-${scheme}.png`), animations: "disabled" });
      }
    };
    await fits("idle", false);
    await page.getByTestId("people-code-ask").click();
    await expect(code(page)).toHaveText(PRACTICE_CODE);
    await fits("showing", true);
    await page.clock.fastForward("15:01");
    await expect(link(page)).toHaveAttribute("data-state", "ended");
    await fits("ended", false);
  });
});

/** Stands the desktop shell in the page, as the connected runtime reaches the API only through its commands: `tenant` is signed in and
 *  is in no shop, and the code route answers as `route` says. Every request the page sends is kept in `__sent`. */
async function connected(page: Page, tenant: string, route: "code" | "unavailable") {
  await page.addInitScript(
    ({ tenant, route, origin, code }) => {
      localStorage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin }));
      const w = window as unknown as { __sent: { method: string; url: string; path: string; bearer: string | null; body: unknown }[]; __TAURI_INTERNALS__: unknown };
      w.__sent = [];
      let n = 0;
      const kept = new Map<string, string>();
      const answer = (status: number, json: unknown) => ({ status, body: JSON.stringify(json) });
      const now = Date.now();
      w.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
        transformCallback: () => ++n,
        invoke: async (cmd: string, args: { url: string; method: string; bearer: string | null; body: string | null; key?: string; text?: string }) => {
          if (cmd === "windows_bootstrap") return { label: "main", role: "main", target: null, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 };
          if (cmd === "api_session_read") {
            return JSON.stringify({ v: 1, origin, tenant, deviceId: "device-1", accessToken: "access-1", refreshToken: "refresh-1", accessExpiresAt: now + 3_600_000, signedInAt: now - 60_000 });
          }
          if (cmd === "shop_cache_read") return kept.get(String(args.key)) ?? null;
          if (cmd === "shop_cache_write") return void kept.set(String(args.key), String(args.text));
          if (cmd !== "api_request") return null;
          const url = new URL(args.url);
          w.__sent.push({ method: args.method, url: args.url, path: url.pathname, bearer: args.bearer, body: args.body ? JSON.parse(args.body) : null });
          switch (url.pathname) {
            case "/v1/shops/owner-code":
              return route === "code" ? answer(200, { code, expiresAt: new Date(Date.now() + 15 * 60_000).toISOString() }) : answer(503, { error: "shops_unavailable" });
            case "/v1/shops":
              return answer(200, { shops: [] });
            case "/v1/approvals":
              return answer(200, { state: "open", approvals: [] });
            // the signed-in tenant's tasks are read from the task list (src/runtime/http/shop.ts), not the export
            case "/v1/tasks":
              return answer(200, { tasks: [] });
            case "/v1/schedules":
              return answer(200, { schedules: [] });
            case "/v1/inbound/attention":
              return answer(200, { items: [] });
            default:
              return answer(404, { error: "not_found" });
          }
        },
      };
    },
    { tenant, route, origin: ORIGIN, code: CODE },
  );
}

/** The requests the stubbed shell was sent for an API path. */
const sent = (page: Page, path: string) =>
  page.evaluate(
    (p) => (window as unknown as { __sent: { method: string; url: string; path: string; bearer: string | null; body: unknown }[] }).__sent.filter((s) => s.path === p),
    path,
  );

test.describe("connected, in no shop", () => {
  const EMAIL = "email:5b1e0c9a7d3f4a62";

  test("tells a person who signed in by email why they see no shop, and gets the code with their own sign-in: one request, nothing in its body", async ({ page }) => {
    const said = consoleText(page);
    await connected(page, EMAIL, "code");
    await openPeople(page, "people-unavailable");
    await expect(page.getByTestId("people-unavailable")).toContainText("No workspace is linked to your account yet");
    await expect(page.getByTestId("people-code-why")).toHaveText(
      "You signed in with your email, and no workspace is linked to this email sign-in yet. Each way of signing in is its own account, so a workspace linked to another one, such as Apple, does not show here.",
    );
    await expect(page.getByTestId("people-code-lead")).toContainText("Ask for a code here, then send it to the person at Manut AI who looks after your workspace.");
    await expect(page.getByTestId("people-code-practice")).toHaveCount(0);
    // nothing is asked for until the person asks
    expect(await sent(page, "/v1/shops/owner-code")).toEqual([]);
    await link(page).screenshot({ path: join(SHOTS, "owner-code-email-no-shop.png"), animations: "disabled" });

    await page.getByTestId("people-code-ask").click();
    await expect(code(page)).toHaveText(CODE);
    const asked = await sent(page, "/v1/shops/owner-code");
    expect(asked).toEqual([{ method: "POST", url: `${ORIGIN}/v1/shops/owner-code`, path: "/v1/shops/owner-code", bearer: "access-1", body: {} }]);
    await expect(page.getByTestId("people-code-ends")).toHaveText(`It works once, and it ends at ${await timeOfDay(page, NOW + 15 * MIN)}.`);
    await expect(page.getByTestId("people-code-left")).toHaveText("15 minutes left");
    await expect(link(page).getByRole("button", { name: /copy/i })).toHaveCount(0);

    // the code is nowhere but its own element: not the address, either storage, an attribute, the console, or any request's address
    expect(await heldBesides(page, CODE)).toEqual([]);
    expect(await timesOnPage(page, CODE)).toBe(1);
    const urls = await page.evaluate(() => (window as unknown as { __sent: { url: string }[] }).__sent.map((s) => s.url));
    expect(urls.join("\n")).not.toMatch(/K7M|9QXA/i);
    expect(said.join("\n")).not.toMatch(/K7M2-?9QXA/i);

    // it ends when its 15 minutes have passed: gone from the page, with the person told and offered a new one
    await page.clock.fastForward("14:00");
    await expect(code(page)).toHaveText(CODE);
    await expect(page.getByTestId("people-code-left")).toHaveText("Less than a minute left");
    await page.clock.fastForward("01:05");
    await expect(link(page)).toHaveAttribute("data-state", "ended");
    await expect(code(page)).toHaveCount(0);
    expect(await timesOnPage(page, CODE)).toBe(0);
    await expect(page.getByTestId("people-code-ended")).toBeVisible();
    expect(said.join("\n")).not.toMatch(/K7M2-?9QXA/i);

    // a new one is one more request, and the first button said so
    await page.getByTestId("people-code-ask").click();
    await expect(code(page)).toHaveText(CODE);
    expect(await sent(page, "/v1/shops/owner-code")).toHaveLength(2);
  });

  test("offers the code to a person who signed in with Apple and is in no shop, without the explanation that is for email", async ({ page }) => {
    await connected(page, "apple:dao", "code");
    await openPeople(page, "people-unavailable");
    await expect(page.getByTestId("people-code-why")).toHaveCount(0);
    await expect(page.getByTestId("people-code-lead")).toBeVisible();
    await page.getByTestId("people-code-ask").click();
    await expect(code(page)).toHaveText(CODE);
    expect((await sent(page, "/v1/shops/owner-code"))[0]).toMatchObject({ bearer: "access-1", body: {} });
  });

  test("says in plain words when the code could not be made, shows none, and lets the person ask again", async ({ page }) => {
    await connected(page, EMAIL, "unavailable");
    await openPeople(page, "people-unavailable");
    await page.getByTestId("people-code-ask").click();
    const alert = page.getByTestId("people-code-error");
    await expect(alert).toHaveText("Your code wasn't made just now. Try again in a minute.");
    await expect(alert).toHaveAttribute("data-code", "unavailable");
    await expect(alert).toHaveAttribute("role", "alert");
    await expect(code(page)).toHaveCount(0);
    await expect(page.getByTestId("people-code-ask")).toBeEnabled();
    await page.getByTestId("people-code-ask").click();
    await expect(alert).toBeVisible();
    expect(await sent(page, "/v1/shops/owner-code")).toHaveLength(2);
  });
});
