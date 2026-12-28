// Lists and pages arrive once (item 85c, docs/motion.md "Lists and pages"): the first time Team opens in a session its
// rows rise in order, the page's body fades in under a header that stays still, and a second visit, a re-render or a
// filter animates nothing. Each move is held at its start, middle and end with the Web Animations API (as
// motion-shots.spec.ts does), so a frame is the same on a fast Mac and a loaded runner. With reduced motion the rows are
// already in place. LIST_SHOTS=<dir> keeps the frames as PNGs to look at.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { usePlatform } from "./term-find-helpers";
import { chatOpen, openHistory, settingsFromMenu } from "./start";
import { ARRIVING_MS } from "../src/lib/firstPaint";
import { LEAVE_MS } from "../src/ui/leave";
import { MOCK_PORT } from "./mockPort";

const MOCK = MOCK_PORT;
async function mock(op: string, params: Record<string, unknown> = {}): Promise<any> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const reply = await new Promise<any>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "ml1") res(msg);
    };
    ws.send(JSON.stringify({ id: "ml1", op, ...params }));
  });
  ws.close();
  return reply.result;
}

const DIR = process.env.LIST_SHOTS || "";

type Moment = "start" | "middle" | "end";

/** The finite keyframe moves running under `root` now. Loops such as a working dot are not arrivals, and neither is a
 *  CSSTransition: every arrival here is a keyframe animation (.mo-rise, .mo-fade, .arriving), while a transition is a
 *  control answering a click or a focus (the mode button's 150ms colour, the send button's opacity). Counting those made
 *  this fail on a loaded runner, where a click's transition was still running when the count was taken. */
const arrivals = (root: Locator) =>
  root.evaluate(
    (el) =>
      el.getAnimations({ subtree: true }).filter((a) => a instanceof CSSAnimation && a.playState === "running" && a.effect?.getComputedTiming().iterations !== Infinity).length,
  );

/** Hold every finite move under `root` at `at` of its own length, delay included. */
const hold = (root: Locator, at: Moment) =>
  root.evaluate((el, at) => {
    const anims = el.getAnimations({ subtree: true }).filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
    for (const a of anims) {
      a.pause();
      const end = Number(a.effect?.getComputedTiming().endTime ?? 0);
      a.currentTime = at === "start" ? 0 : at === "middle" ? end / 2 : end;
    }
    return anims.length;
  }, at);

const release = (root: Locator) =>
  root.evaluate((el) => {
    el.getAnimations({ subtree: true }).filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).forEach((a) => a.finish());
    // the driver's kept timers: the classes that ended the arrival
    const w = window as unknown as { __held?: (() => void)[] };
    for (const run of w.__held?.splice(0) ?? []) run();
  });

/** Make a frame the same on a fast Mac and a loaded runner, by taking both clocks that end an arrival out of the
 *  runner's hands until the test lets go:
 *  - the animation clock (Chrome DevTools Animation.setPlaybackRate 0), so an arrival is created at time 0 and waits
 *    there until `hold` sets its time (otherwise a slow runner lets a short Rise finish before `hold` gets to it); and
 *  - the driver's own timer (firstPaint.ts removes `mo-rise`, `mo-fade` and `arriving` ARRIVING_MS after an arrival, in
 *    wall-clock time, whatever the animation clock says), which is kept and run by `release` instead.
 *  `now` is for a page that is already open; `onLoad` is for one about to be opened. */
async function freezeClock(page: Page, when: "now" | "onLoad" = "now", holdMs: number[] = [ARRIVING_MS]) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Animation.enable");
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 0 });
  const keep = (delays: number[]) => {
    const w = window as unknown as { __held: (() => void)[]; setTimeout: typeof setTimeout };
    w.__held = [];
    const real = w.setTimeout.bind(window);
    w.setTimeout = ((fn: TimerHandler, delay?: number, ...args: unknown[]) => {
      if (typeof delay === "number" && delays.includes(delay) && typeof fn === "function") {
        w.__held.push(() => fn(...args));
        return 0;
      }
      return real(fn, delay, ...args);
    }) as typeof setTimeout;
  };
  if (when === "onLoad") await page.addInitScript(keep, holdMs);
  else await page.evaluate(keep, holdMs);
  return cdp;
}

const opacity = (row: Locator) => row.evaluate((el) => Number(getComputedStyle(el).opacity));

const still = (page: Page) =>
  page.waitForFunction(() => !document.getAnimations().some((a) => a.playState === "running" && a.effect?.getComputedTiming().iterations !== Infinity), undefined, { polling: "raf" });

async function begin(page: Page, theme: "dark" | "light", reduced: boolean, seed?: () => Promise<void>, frozen = false) {
  await mock("mock.reset");
  await seed?.();
  if (DIR) mkdirSync(DIR, { recursive: true });
  await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
  await page.addInitScript((t) => localStorage.setItem("manut.theme", t), theme);
  await usePlatform(page);
  await page.goto("/");
  await chatOpen(page);
  await still(page);
  if (frozen) await freezeClock(page);
}

test.describe("lists arrive once", () => {
  test.use({ viewport: { width: 1280, height: 820 } });

  for (const theme of ["light", "dark"] as const) {
    test(`Team's rows rise in order the first time, and the header stays still (${theme})`, async ({ page }) => {
      await begin(page, theme, false, undefined, true);
      await page.getByTestId("menu-team").click();
      const body = page.locator('[data-testid="page-team"] .mpage-body');
      const rows = page.locator('[data-testid="page-team"] ul.tgrid > li.tt');
      await expect(rows.first()).toBeVisible();
      const last = rows.last();
      expect(await rows.count(), "there is a list to arrive").toBeGreaterThan(1);
      const header = page.locator('[data-testid="page-team"] header.top');
      expect(await header.evaluate((el) => el.getAnimations({ subtree: true }).length), "the header does not move").toBe(0);
      const page_ = page.getByTestId("page-team");
      expect(await hold(page_, "start")).toBeGreaterThan(0);
      expect(await opacity(rows.first()), "the first row starts out of sight").toBeLessThan(0.1);
      if (DIR) await page.screenshot({ path: join(DIR, `team-${theme}-start.png`) });
      await hold(page_, "middle");
      const mid = await opacity(rows.first());
      expect(mid).toBeGreaterThan(0);
      expect(mid).toBeLessThanOrEqual(1);
      if (DIR) await page.screenshot({ path: join(DIR, `team-${theme}-middle.png`) });
      await hold(page_, "end");
      expect(await opacity(rows.first())).toBe(1);
      expect(await opacity(last)).toBe(1);
      if (DIR) await page.screenshot({ path: join(DIR, `team-${theme}-end.png`) });
      await release(page_);
      await expect(body).not.toHaveClass(/arriving/);
    });
  }

  test("a second visit and a re-render animate nothing", async ({ page }) => {
    await begin(page, "light", false);
    await page.getByTestId("menu-team").click();
    await expect(page.locator('[data-testid="page-team"] ul.tgrid > li.tt').first()).toBeVisible();
    await still(page);
    await openHistory(page);
    await expect(page.getByTestId("page-history")).toBeVisible();
    await still(page);
    await page.getByTestId("menu-team").click();
    const team = page.getByTestId("page-team");
    await expect(team.locator("ul.tgrid > li.tt").first()).toBeVisible();
    // the list itself: the pause side's own hint has a Rise of its own, which is not this item's
    expect(await arrivals(team.locator("ul.tgrid")), "the tiles do not move on the way back").toBe(0);
    expect(await team.locator(".mo-rise").count()).toBe(0);
    await expect(team.locator(".mpage-body")).not.toHaveClass(/arriving/);
    // a re-render: the page's clock ticks and the members are read again
    await page.waitForTimeout(300);
    expect(await arrivals(team.locator("ul.tgrid"))).toBe(0);
  });

  test("Home does not rise again when it is drawn again by typing and picking a suggestion", async ({ page }) => {
    await begin(page, "light", false);
    await page.getByTestId("menu-new").click();
    await expect(page.getByTestId("page-home")).toBeVisible();
    await still(page);
    const home = page.getByTestId("page-home");
    await page.getByTestId("home-box").getByTestId("composer").fill("hello");
    // a starter under the box (item 324, Home's suggestions) fills the box again, which draws Home again; what is measured is that
    // Home does not rise again
    await page.getByTestId("nc-starter").first().click();
    await expect(page.getByTestId("home-box").getByTestId("composer")).not.toHaveValue("hello");
    await expect(home.locator(".mo-rise")).toHaveCount(0);
    expect(await arrivals(home)).toBe(0);
  });

  test("with reduced motion the rows are already in place", async ({ page }) => {
    await begin(page, "light", true);
    await page.getByTestId("menu-team").click();
    const rows = page.locator('[data-testid="page-team"] ul.tgrid > li.tt');
    await expect(rows.first()).toBeVisible();
    await expect.poll(() => arrivals(page.getByTestId("page-team")), { timeout: 300, intervals: [16, 16, 32, 50] }).toBe(0);
    expect(await opacity(rows.first())).toBe(1);
  });

  /** Start, middle and end frames of `root` held still, each saved when LIST_SHOTS is set; returns each row's vertical
   *  translation at each moment, so a test can say whether a row moved. */
  async function frames(page: Page, rootId: string, rows: string, name: string): Promise<Record<Moment, { opacity: number; y: number }[]>> {
    const root = page.getByTestId(rootId);
    const out = {} as Record<Moment, { opacity: number; y: number }[]>;
    for (const at of ["start", "middle", "end"] as const) {
      await hold(root, at);
      out[at] = await root.locator(rows).evaluateAll((els) =>
        els.map((el) => {
          const cs = getComputedStyle(el);
          return { opacity: Number(cs.opacity), y: new DOMMatrix(cs.transform === "none" ? undefined : cs.transform).m42 };
        }),
      );
      if (DIR) await page.screenshot({ path: join(DIR, `${name}-${at}.png`) });
    }
    await release(root);
    return out;
  }

  test("an ask fades where it stands: Home's and Needs you's rows never move", async ({ page }) => {
    await begin(page, "light", false, async () => {
      await mock("mock.ask", { bot: "friren", kind: "approval" });
    }, true);
    await page.getByTestId("menu-new").click();
    await expect(page.getByTestId("home-need").first()).toBeVisible();
    const home = await frames(page, "page-home", '[data-testid="home-need"]', "home-asks-light");
    expect(home.start.length).toBeGreaterThan(0);
    for (const at of ["start", "middle", "end"] as const) for (const r of home[at]) expect(r.y, `a Home ask never moves (${at})`).toBe(0);
    expect(home.start[0]!.opacity, "it starts out of sight").toBeLessThan(0.1);
    expect(home.end[0]!.opacity).toBe(1);
    // New chat, pressed, takes its lit ground in the controls' short transition (item 323), which the frozen clock holds too
    await release(page.getByTestId("sidebar"));
    await still(page);
    await page.getByTestId("menu-needs").click();
    await expect(page.getByTestId("needs-row").first()).toBeVisible();
    const needs = await frames(page, "page-needs", "li[data-ask]", "needs-light");
    for (const at of ["start", "middle", "end"] as const) for (const r of needs[at]) expect(r.y, `a Needs you row never moves (${at})`).toBe(0);
    expect(needs.end[0]!.opacity).toBe(1);
  });

  test("Home with nothing waiting, and History, rise in order", async ({ page }) => {
    await begin(page, "light", false, async () => {
      await mock("mock.threads", { bot: "kami", threads: [{ title: "Late parcels" }, { title: "The 12.12 teaser" }, { title: "Check the books" }] });
    }, true);
    await page.getByTestId("menu-new").click();
    await expect(page.getByTestId("page-home")).toBeVisible();
    const home = await frames(page, "page-home", ".rows > li", "home-none-light");
    if (home.start.length) for (const r of home.start) expect(r.opacity).toBeLessThan(0.1);
    // New chat's lit ground, held by the frozen clock as in the test above
    await release(page.getByTestId("sidebar"));
    await still(page);
    await openHistory(page);
    await expect(page.getByTestId("page-history")).toBeVisible();
    await expect(page.getByTestId("history-row").first()).toBeVisible();
    const hist = await frames(page, "page-history", ".hist-li", "history-light");
    expect(hist.start.length).toBeGreaterThan(0);
    for (const r of hist.start) expect(r.opacity).toBeLessThan(0.1);
    expect(hist.end[0]!.opacity).toBe(1);
  });

  test("the menu's Recent chats rise at start", async ({ page }) => {
    await mock("mock.reset");
    await mock("mock.threads", { bot: "kami", threads: [{ title: "Late parcels" }, { title: "The 12.12 teaser" }, { title: "Check the books" }] });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await usePlatform(page);
    await freezeClock(page, "onLoad");
    await page.goto("/");
    await page.locator(".sb-recent .rec-li.mo-rise").first().waitFor({ state: "attached" });
    const f = await frames(page, "sidebar", ".sb-recent .rec-li", "recent-light");
    expect(f.start.length).toBeGreaterThan(0);
    expect(f.start[0]!.opacity).toBeLessThan(0.1);
    expect(f.end[0]!.opacity).toBe(1);
  });

  test("Needs you in dark", async ({ page }) => {
    await begin(page, "dark", false, async () => {
      await mock("mock.ask", { bot: "friren", kind: "approval" });
    }, true);
    await page.getByTestId("menu-needs").click();
    await expect(page.getByTestId("needs-row").first()).toBeVisible();
    await frames(page, "page-needs", "li[data-ask]", "needs-dark");
  });

  test("History remove fades the row inert in place while neighbours slide up with Move, and Undo restores it", async ({ page }) => {
    const titles = ["Late parcels", "The 12.12 teaser", "Check the books"];
    await begin(page, "light", false, async () => {
      await mock("mock.threads", {
        bot: "kami",
        threads: titles.map((title, i) => ({ title, ago: 60 * (i + 1) })),
      });
    });
    await openHistory(page);
    const hist = page.getByTestId("page-history");
    await expect(hist.getByTestId("history-row")).toHaveCount(3);
    await still(page);

    // Freeze animation clock and LEAVE_MS so the leaving ghost and Move slide stay deterministic.
    const cdp = await freezeClock(page, "now", [ARRIVING_MS, LEAVE_MS]);
    const firstLi = hist.locator(".hist-li").first();
    await firstLi.hover();
    await firstLi.getByTestId("row-more").click();
    await page.getByTestId("row-archive").click();

    // Live rows drop to 2 immediately while the removed row fades inert out of layout.
    await expect(hist.getByTestId("history-row")).toHaveCount(2);
    const ghost = hist.getByTestId("history-row-leaving");
    await expect(ghost).toHaveCount(1);
    await expect(ghost).toHaveAttribute("data-leaving", "");
    await expect(ghost).toHaveAttribute("aria-hidden", "true");
    await expect(ghost).toHaveAttribute("inert", "");
    expect(await ghost.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");

    // Neighbours slide up with Move (360ms).
    const slideDur = await hist.locator(".hist-li").first().evaluate((el) => {
      const a = el.getAnimations().find((x) => !(x instanceof CSSAnimation));
      return Number(a?.effect?.getComputedTiming().duration ?? 0);
    });
    expect(slideDur).toBe(360);

    // Hold ghost at start and end to confirm fade in place (opacity 1 -> 0, no vertical travel).
    await hold(hist, "start");
    expect(await opacity(ghost)).toBeGreaterThan(0.9);
    if (DIR) await page.screenshot({ path: join(DIR, "history-leave-start.png") });
    await hold(hist, "end");
    expect(await opacity(ghost)).toBeLessThan(0.05);
    if (DIR) await page.screenshot({ path: join(DIR, "history-leave-end.png") });

    await release(hist);
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await expect(ghost).toHaveCount(0);
    await still(page);

    // Undo puts the removed row back in its exact original place.
    await page.getByTestId("row-undo").click();
    await expect(hist.getByTestId("history-row")).toHaveCount(3);
    await expect(hist.getByTestId("history-row").nth(0)).toContainText("Late parcels");
    await expect(hist.getByTestId("history-row").nth(1)).toContainText("The 12.12 teaser");
    await expect(hist.getByTestId("history-row").nth(2)).toContainText("Check the books");
    await expect(ghost).toHaveCount(0);
  });

  test("two quick removes in History take two different rows cleanly", async ({ page }) => {
    const titles = ["Late parcels", "The 12.12 teaser", "Check the books"];
    await begin(page, "light", false, async () => {
      await mock("mock.threads", {
        bot: "kami",
        threads: titles.map((title, i) => ({ title, ago: 60 * (i + 1) })),
      });
    });
    await openHistory(page);
    const hist = page.getByTestId("page-history");
    await expect(hist.getByTestId("history-row")).toHaveCount(3);
    await still(page);

    // First remove, then immediately archive the new first row while the first slide is still in flight.
    const li0 = hist.locator(".hist-li").first();
    await li0.hover();
    await li0.getByTestId("row-more").click();
    await page.getByTestId("row-archive").click();
    await expect(hist.getByTestId("history-row")).toHaveCount(2);

    const next0 = hist.locator(".hist-li").first();
    await next0.hover();
    await next0.getByTestId("row-more").click();
    await page.getByTestId("row-archive").click();

    await expect(hist.getByTestId("history-row")).toHaveCount(1);
    await expect(hist.getByTestId("history-row").first()).toContainText("Check the books");
    await still(page);
    await expect(hist.getByTestId("history-row-leaving")).toHaveCount(0);
    expect(await hist.locator(".hist-li").first().evaluate((el) => getComputedStyle(el).transform)).toBe("none");
  });

  test("History remove and Undo go at once under reduced motion", async ({ page }) => {
    const titles = ["Late parcels", "The 12.12 teaser", "Check the books"];
    await begin(page, "light", true, async () => {
      await mock("mock.threads", {
        bot: "kami",
        threads: titles.map((title, i) => ({ title, ago: 60 * (i + 1) })),
      });
    });
    await openHistory(page);
    const hist = page.getByTestId("page-history");
    await expect(hist.getByTestId("history-row")).toHaveCount(3);

    const firstLi = hist.locator(".hist-li").first();
    await firstLi.hover();
    await firstLi.getByTestId("row-more").click();
    await page.getByTestId("row-archive").click();

    await expect(hist.getByTestId("history-row")).toHaveCount(2);
    await expect(hist.getByTestId("history-row-leaving")).toHaveCount(0);
    expect(await arrivals(hist)).toBe(0);

    await page.getByTestId("row-undo").click();
    await expect(hist.getByTestId("history-row")).toHaveCount(3);
    await expect(hist.getByTestId("history-row-leaving")).toHaveCount(0);
  });

  test("ConfirmDialog fades inert on close while releasing focus at once, and skips fade under reduced motion", async ({ page }) => {
    await page.addInitScript(() => {
      Object.assign(globalThis, { __manutAlphaKey: true });
    });
    await begin(page, "light", false);
    await settingsFromMenu(page);
    await page.getByTestId("settings-nav-updates").click();
    await still(page);

    const cdp = await freezeClock(page, "now", [ARRIVING_MS, LEAVE_MS]);
    const alphaRadio = page.getByTestId("update-channel-seg").getByRole("radio", { name: "Alpha (early builds)" });
    await alphaRadio.click();
    await expect(page.getByTestId("alpha-ask")).toBeVisible();
    await expect(page.getByTestId("alpha-ask-no")).toBeFocused();

    // Closing via Escape releases focus back to Alpha immediately while the veil fades inert.
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("alpha-ask")).toHaveCount(0);
    await expect(alphaRadio).toBeFocused();
    const leavingVeil = page.getByTestId("alpha-ask-veil-leaving");
    await expect(leavingVeil).toHaveCount(1);
    await expect(leavingVeil).toHaveAttribute("data-leaving", "");
    await expect(leavingVeil).toHaveAttribute("inert", "");
    await expect(leavingVeil).toHaveAttribute("aria-hidden", "true");
    expect(await leavingVeil.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");

    await release(page.locator("body"));
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await expect(leavingVeil).toHaveCount(0);

    // Under reduced motion, closing removes the dialog immediately with no leaving veil.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await alphaRadio.click();
    await expect(page.getByTestId("alpha-ask")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("alpha-ask")).toHaveCount(0);
    await expect(leavingVeil).toHaveCount(0);
    await expect(alphaRadio).toBeFocused();
  });
});
