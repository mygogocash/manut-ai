// What panel-max.spec.ts and the panel-max-slide-*.spec.ts files share: the panel's controls, the window's rects, the
// recorded presses, and the restore slide's real-click cases (slideClickCases). Each case takes about 32 to 39 seconds
// on CI's runners, twelve of them over seven minutes, and CI's shards each take whole spec files. Twelve single-case
// files let the eight shards pack them cleanly around long single-worker files like chat-drawing.spec.ts (perf item 12,
// building on item 180's four-file split); every case keeps its original title and checks.
import { expect, test, type Page } from "@playwright/test";
import { motionDone } from "./motion";
import { chatOpen } from "./start";
import { MOCK_PORT } from "./mockPort";

const MOCK = MOCK_PORT;

export async function mock(op: string, params: Record<string, unknown> = {}): Promise<void> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  await new Promise<void>((res) => {
    ws.onmessage = () => res();
    ws.send(JSON.stringify({ id: "m1", op, ...params }));
  });
  ws.close();
}

export async function mod(page: Page) {
  return (await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform))) ? "Meta" : "Control";
}

/** Rects read in one frame: sidebar, chat column, panel. */
export const rects = (page: Page) =>
  page.evaluate(() => {
    const r = (id: string) => {
      const b = document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect();
      return { x: b.x, right: b.right, width: b.width };
    };
    const main = document.querySelector(".main")!.getBoundingClientRect();
    return { side: r("sidebar"), panel: r("details"), main: { x: main.x, width: main.width }, vw: window.innerWidth };
  });
export const panelW = async (page: Page) => Math.round((await rects(page)).panel.width);
/** Every CSS transition running now (or queued for the next paint after a click/state change) has ended. */
export const settled = (page: Page) =>
  page.evaluate(async () => {
    for (let pass = 0; pass < 4; pass += 1) {
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
      const running = document.getAnimations().filter((a) => a instanceof CSSTransition);
      if (!running.length) return;
      await Promise.all(running.map((a) => a.finished.catch(() => null)));
    }
  });

export async function openPanel(page: Page, tab: "details" | "runs" | "terminal" = "runs") {
  await page.goto("/");
  await chatOpen(page);
  if (!/\bpanel-open\b/.test((await page.getByTestId("window").getAttribute("class")) ?? "")) await page.getByTestId("places").click();
  await expect(page.getByTestId("window")).toHaveClass(/\bpanel-open\b/);
  // the tabs slide in with the panel: a press on one still moving can be released off it
  await motionDone(page);
  await page.getByTestId(`panel-tab-${tab}`).click();
  await expect(page.getByTestId("details-panel")).toHaveAttribute("data-tab", tab);
  await settled(page);
}

export async function expectMaxed(page: Page) {
  await expect(page.getByTestId("window")).toHaveClass(/\bpanel-max\b/);
  await expect
    .poll(async () => {
      const r = await rects(page);
      return [Math.abs(r.panel.x - r.side.right) <= 1, Math.abs(r.panel.right - r.vw) <= 1, Math.round(r.main.width)];
    })
    .toEqual([true, true, 0]);
}
/** The free point of the tab row right of its last tab, read now (also mid-slide). `seen` is when the row showed it, on
 *  the page's clock (Event.timeStamp's): a read between two frames sees the last frame's slide position, and
 *  document.timeline.currentTime is that frame's time, so it stays true however late the runner hands this result back.
 *
 *  `watch` also starts watching the point, in the same round trip, for the press the caller sends next (a press at `y`,
 *  the row's middle when left out): every frame it notes whether the point still shows the row's free space, and the
 *  press's `aim` (see recordPresses) is how long after the last frame that did it landed. A press on what slid in there
 *  is the row's only within the row's aim window (PanelTabs.tsx AIM_MS, 200ms) of that frame, so a round whose press
 *  came later is not a press aimed at the row (read with a margin, AIMED_MS). The window counts from `seen`, and the
 *  watch starts with the read: from a second call, the round trips between the two outlasted the window on a loaded
 *  runner, and a press 200ms after the row left read as 90ms aimed (item 245). */
export const freeRowPoint = (page: Page, opts: { watch?: boolean; y?: number } = {}) =>
  page.getByTestId("panel-tabs").evaluate((e, opts) => {
    const b = e.getBoundingClientRect();
    const right = Math.max(...[...e.querySelectorAll(".pn-tab")].map((t) => t.getBoundingClientRect().right));
    const x = right + 12;
    const y = b.y + b.height / 2;
    const hit = document.elementFromPoint(x, y);
    const seen = Number(document.timeline.currentTime);
    if (opts.watch) {
      const pressY = opts.y ?? y;
      const w = window as unknown as { __spot?: { free: number } };
      const spot = { free: seen };
      w.__spot = spot;
      const free = () => {
        const there = document.elementFromPoint(x, pressY);
        return !!there?.closest('[data-testid="panel-tabs"]') && !there.closest("button");
      };
      const tick = () => {
        if (w.__spot !== spot) return;
        if (free()) spot.free = performance.now();
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      window.addEventListener("pointerdown", () => w.__spot === spot && setTimeout(() => (w.__spot = undefined)), { capture: true, once: true });
    }
    return {
      x,
      y,
      inRow: !!hit?.closest('[data-testid="panel-tabs"]'),
      moving: document.getAnimations().some((a) => a instanceof CSSTransition),
      seen,
    };
  }, opts);
export const isMaxed = async (page: Page) => /\bpanel-max\b/.test((await page.getByTestId("window").getAttribute("class")) ?? "");

/** Each slide round starts the same way, whatever the last one's press hit (a control is the person's: the model
 *  picker may be open, the places chip or the panel button may have closed the panel): picker closed, panel open on
 *  Plans, maximised. */
export async function maxForRound(page: Page) {
  if (await page.getByTestId("model-pop").isVisible()) await page.keyboard.press("Escape");
  await expect(page.getByTestId("model-pop")).toBeHidden();
  if (!/\bpanel-open\b/.test((await page.getByTestId("window").getAttribute("class")) ?? "")) await page.getByTestId("places").click();
  await expect(page.getByTestId("window")).toHaveClass(/\bpanel-open\b/);
  await motionDone(page);
  await page.getByTestId("panel-tab-runs").click();
  if (!(await isMaxed(page))) await page.getByTestId("panel-max").click();
  await expectMaxed(page);
  await settled(page);
}

/** Every pointerdown from now on: where it landed, whether on an interactive control outside the tab row, whether
 *  the slide was still running, and where its release (pointerup) landed. */
export const recordPresses = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __presses: Record<string, unknown>[]; __spot?: { free: number } };
    w.__presses = [];
    const ctl = 'button, a[href], input, textarea, select, [role="button"], [role="menuitem"], [role="tab"], [role="combobox"], [role="link"], [contenteditable], [tabindex]:not([tabindex="-1"])';
    const where = (t: Element) => ({
      model: !!t.closest('[data-testid="model-pill"]'),
      places: !!t.closest('[data-testid="places"]'),
      button: !!t.closest('[data-testid="panel-button"]'),
    });
    window.addEventListener(
      "pointerdown",
      (e) => {
        const t = e.target as Element;
        w.__presses.push({
          id: t.closest("[data-testid]")?.getAttribute("data-testid") ?? null,
          row: !!t.closest('[data-testid="panel-tabs"]'),
          control: !t.closest('[data-testid="panel-tabs"]') && !!t.closest(ctl),
          ...where(t),
          // the maximise / restore slide (app.css .panel-maxing) is the window grid's columns easing
          sliding: document.getAnimations().some((a) => a instanceof CSSTransition && a.transitionProperty === "grid-template-columns"),
          // how long before this press the watched spot last showed the tab row's free space (freeRowPoint's watch)
          aim: w.__spot ? e.timeStamp - w.__spot.free : null,
          // the press's own time, the clock the app's pairing reads (a busy page runs its handler later than that)
          ts: e.timeStamp,
          at: performance.now(),
        });
      },
      true,
    );
    window.addEventListener(
      "pointerup",
      (e) => {
        const last = w.__presses[w.__presses.length - 1];
        if (last && !last.up) last.up = where(e.target as Element);
      },
      true,
    );
  });
export type Spot = { model: boolean; places: boolean; button: boolean };
export type Press = Spot & { id: string | null; row: boolean; control: boolean; sliding: boolean; aim: number | null; ts: number; at: number; up?: Spot };
export const presses = (page: Page) => page.evaluate(() => (window as unknown as { __presses: Press[] }).__presses.splice(0));
/** Within the row's 200ms aim window, less a margin for frame timing. */
export const AIMED_MS = 150;
/** Within the 500ms in which the app reads two presses as one double click (PanelTabs.tsx PAIR_MS, on the presses' own
 *  time stamps), less a margin. A stalled runner can deliver the two presses of one dblclick seconds apart (8s, twice in
 *  90 runs on a heavily loaded Mac): two single presses, which the app rightly does not toggle on, and not the double
 *  click these cases are about. */
export const PAIRED_MS = 400;
/** A round the app must have toggled on: two presses, the first during the slide and within the row's aim window of the
 *  spot last showing the row, the second within the pair window of the first. Any other round is a press the app rightly
 *  leaves alone, and the case samples it again. */
export const aimedPair = (hits: Press[]) =>
  hits.length === 2 && hits[0].sliding && hits[0].aim !== null && hits[0].aim <= AIMED_MS && hits[1].ts - hits[0].ts <= PAIRED_MS;
/** After Esc: the restore slide has started moving the tab row (a loaded runner starts it late, never before the
 *  first frame after the class flips), so a press sent now is a press during the slide. */
export const slideStarted = (page: Page) =>
  page.waitForFunction(
    () =>
      document.querySelector('[data-testid="window"]')!.classList.contains("panel-maxing") ||
      document.getAnimations().some((a) => a instanceof CSSTransition && a.transitionProperty === "grid-template-columns"),
    undefined,
    { polling: "raf", timeout: 2000 },
  );

/** What (x, y) shows now: the tab row, a control in the chat header, or its bare background. */
const CONTROL = 'button, a[href], input, textarea, select, [role="button"], [role="menuitem"], [role="tab"], [role="combobox"], [role="link"], [contenteditable], [tabindex]:not([tabindex="-1"])';
/** Esc restores; returns once (x, y), free tab-row space while maximised, shows `want` (checked every frame). */
export async function escUntil(page: Page, x: number, y: number, want: "bare" | "control") {
  await page.keyboard.press("Escape");
  await page.waitForFunction(
    ([x, y, want, ctl]) => {
      const hit = document.elementFromPoint(x as number, y as number);
      const kind = !hit || hit.closest('[data-testid="panel-tabs"]') ? "row" : hit.closest(ctl as string) ? "control" : "bare";
      return kind === want;
    },
    [x, y, want, CONTROL] as const,
    { polling: "raf", timeout: 2000 },
  );
}

// A control in the chat header the person actually hits during the restore slide is theirs (the panel button and the
// places chip close the panel; the model pill that was here moved into the chat box in item 85f), at every delay; only the header's bare background can be claimed by
// a double-click aimed at the tab row. The delay counts from the Esc keydown; the point is hit-tested right before a
// real mouse click, and only a round whose real pointerdown AND pointerup both landed inside the control counts: a
// press on a control still sliding can be released over whatever slid in under the pointer, and the browser clicks
// nothing then, with or without the row (a loaded runner runs frames between the two). Still under the panel at the
// delay (a loaded runner starts the slide late), the round clicks at the first moment after the delay the control
// shows: the earliest press the slide could steal. A press that landed or was released elsewhere is sampled again:
// 20 actual hits, 0 lost.
// Each file that calls this resets the mock bridge before each case, as panel-max.spec.ts does.
export function slideClickCases(control: "panel-button" | "places", delays: readonly number[]): void {
  test.beforeEach(async () => {
    await mock("mock.reset");
  });
  for (const delay of delays)
    test(`a real click on the header's ${control} ${delay}ms after Esc is never stolen by the slide, 20 actual hits`, async ({ page }) => {
      // 20 actual hits; a round only misses when the press lands elsewhere, so 60 rounds is plenty
      test.setTimeout(300_000);
      await page.setViewportSize({ width: 1440, height: 900 });
      await openPanel(page, "runs");
      await recordPresses(page);
      const own = (h: Spot) => (control === "panel-button" ? h.button : h.places);
      const hits: { round: number; after: number; worked: boolean }[] = [];
      const left: { round: number; why: string }[] = [];
      for (let round = 0; hits.length < 20 && round < 60; round++) {
        await maxForRound(page);
        await page.evaluate(() => {
          const w = window as unknown as { __esc: number };
          w.__esc = 0;
          window.addEventListener("keydown", (e) => e.key === "Escape" && (w.__esc = performance.now()), { capture: true, once: true });
        });
        await presses(page);
        await page.keyboard.press("Escape");
        const p = await page.getByTestId(control).evaluate(async (e, delay) => {
          const esc = (window as unknown as { __esc: number }).__esc;
          while (performance.now() - esc < delay) await new Promise((r) => setTimeout(r, 1));
          // from the delay on, the first moment the control shows (the slide is over well within 2 s)
          while (performance.now() - esc < delay + 2000) {
            const b = e.getBoundingClientRect();
            for (const y of [b.y + b.height / 2, b.y + 2, b.bottom - 2])
              for (let x = b.x + 2; x < b.right - 1; x += 2) if (e.contains(document.elementFromPoint(x, y))) return { x, y };
            await new Promise((r) => setTimeout(r, 1));
          }
          return null;
        }, delay);
        if (!p) {
          left.push({ round, why: "occluded" });
          continue;
        }
        await page.mouse.click(p.x, p.y);
        const [hit] = await presses(page);
        if (!hit || !own(hit)) {
          left.push({ round, why: `pressed ${hit?.id ?? "nothing"}` });
          continue;
        }
        if (!hit.up || !own(hit.up)) {
          left.push({ round, why: "released off the control (it slid away under the pointer)" });
          continue;
        }
        const after = Math.round(hit.at - (await page.evaluate(() => (window as unknown as { __esc: number }).__esc)));
        await page.waitForTimeout(450);
        const worked = !/\bpanel-open\b/.test((await page.getByTestId("window").getAttribute("class")) ?? "");
        hits.push({ round, after, worked });
      }
      const summary = JSON.stringify({ control, delay, hits, left });
      expect(hits.filter((h) => !h.worked), summary).toEqual([]);
      expect(hits.length, summary).toBe(20);
    });
}
