// The status capsule (item 168; the design canvas's Components: status capsule board): a 3 by 5 grid of round dots that light in a pattern of
// their own for each state, and one word with a light passing over it. It stands in Buddy's typing bubble (where the three dots were), in
// the activity line (where the spinner was) and in an open lane's header (where the working dot pulsed), for the step the line already
// names: Thinking, Reading, Editing, Running, Searching. Never for Needs you or a failure, which stay still; under reduced motion it stands
// still on one lit frame.
// STATUS_CAPSULE_SHOTS=<dir> keeps pictures of every state in light and dark. The stand-in coding agent (src/sessions/host.mock.ts) answers
// `/kit slow` (a file patch, then a test run of about three seconds) and `/kit install` (which asks to run `pnpm add qrcode`).
import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chatOpen, startDone, openCode } from "./start";
import { MOCK_PORT } from "./mockPort";

const MOCK = MOCK_PORT;
const SHOTS = process.env.STATUS_CAPSULE_SHOTS;
const ROOT = "/home/you/code/baanmali-preorder";

async function mock(op: string, params: Record<string, unknown> = {}): Promise<any> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const reply = await new Promise<any>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "c1") res(msg);
    };
    ws.send(JSON.stringify({ id: "c1", op, ...params }));
  });
  ws.close();
  expect(reply.ok, JSON.stringify(reply)).toBe(true);
  return reply.result;
}
const ev = (bot: string, event: string, extra: Record<string, unknown> = {}) => ({ event, bot, ...extra });
const emit = (...events: Record<string, unknown>[]) => mock("mock.emit", { events });

async function open(page: Page, theme: "dark" | "light" = "light") {
  await page.emulateMedia({ colorScheme: theme });
  await page.goto("/");
  await chatOpen(page);
  await expect(page.getByTestId("bubble-user").first()).toBeVisible();
  await startDone(page);
}

// the bridge is shared by the spec files a worker runs after this one (e2e/standIns.ts): a test of this file leaves an ask open, so it
// is reset after each as well as before
test.beforeEach(async () => {
  await mock("mock.reset");
});
test.afterEach(async () => {
  await mock("mock.reset");
});

/** The states, each with the event that puts Kami's turn on it, and the word the line says for it (its own verb). */
const STATES = [
  { state: "reading", word: "Reading", event: ev("kami", "tool.start", { tool_id: "s1", name: "read_file", detail: "src/checkout.tsx" }), line: "Reading src/checkout.tsx" },
  { state: "writing", word: "Editing", event: ev("kami", "tool.start", { tool_id: "s2", name: "patch", detail: "src/checkout.tsx +6 -1" }), line: "Editing src/checkout.tsx +6 -1" },
  { state: "running", word: "Running", event: ev("kami", "tool.start", { tool_id: "s3", name: "terminal", detail: "pnpm test" }), line: "Running pnpm test" },
  { state: "searching", word: "Searching", event: ev("kami", "tool.start", { tool_id: "s4", name: "search_files", detail: "PromptPay" }), line: "Searching PromptPay" },
] as const;

const typingCapsule = (page: Page) => page.getByTestId("typing-capsule");
const liveLine = (page: Page) => page.locator('[data-testid="activity"][data-state="live"]');

/** What each of a grid's fifteen dots is doing, as the page computes it: the keyframes it runs and how far into the loop it starts.
 *  `opacity` is only worth reading on a dot that does not move (a moving one is at some point of its loop). */
const dotsOf = (grid: Locator) =>
  grid.locator("i").evaluateAll((els) =>
    els.map((e) => {
      const cs = getComputedStyle(e);
      return { name: cs.animationName, delay: parseFloat(cs.animationDelay), seconds: parseFloat(cs.animationDuration), times: cs.animationIterationCount, opacity: cs.opacity };
    }),
  );
const moves = (dots: Awaited<ReturnType<typeof dotsOf>>) => dots.map(({ name, delay, seconds, times }) => ({ name, delay, seconds, times }));

test("the typing bubble says Thinking, then the activity line comes under it and both follow the step the line names", async ({ page }) => {
  await open(page);
  const table = await page.evaluate(async () => ((await import(/* @vite-ignore */ "/src/ui/capsule.ts" as string)) as typeof import("../src/ui/capsule")).CAPSULE_DOTS);
  await emit(ev("kami", "turn.start"), ev("kami", "thinking"));
  await expect(page.getByTestId("typing")).toBeVisible();
  // where the three dots were: the capsule, in the bubble, on Thinking, with no activity line yet
  const cap = typingCapsule(page);
  await expect(cap).toHaveAttribute("data-state", "thinking");
  await expect(cap.locator(".capsule-w")).toHaveText("Thinking…");
  await expect(page.locator(".ui-typing")).toHaveCount(0);
  await expect(liveLine(page)).toHaveCount(0);
  // a pill, one line tall like the answer that replaces it, centred in the bubble's row
  const [row, pill] = await Promise.all([page.getByTestId("typing-bubble").boundingBox(), cap.boundingBox()]);
  expect(Math.abs(pill!.height - 28)).toBeLessThan(0.5);
  expect(Math.abs(pill!.y + pill!.height / 2 - (row!.y + row!.height / 2))).toBeLessThan(1.5);

  for (const s of STATES) {
    await emit(s.event);
    await expect(cap).toHaveAttribute("data-state", s.state);
    await expect(cap.locator(".capsule-w")).toHaveText(s.word);
    // the line under it: the grid in the spinner's place, for the same step, and its own words (the verb is the capsule's word)
    const line = liveLine(page);
    await expect(line.getByTestId("activity-capsule")).toHaveAttribute("data-s", s.state);
    await expect(line.getByTestId("activity-text")).toHaveText(s.line);
    await expect(line.locator(".ui-spin")).toHaveCount(0);
    await expect(line.locator(".act-tick")).toHaveClass(/mo-shimmer/);
    // each dot does what the table says: the lit ones run the Pulse a twelfth of its loop after the one before, the others do not move
    const dots = await dotsOf(cap.locator(".capsule-g"));
    expect(dots).toHaveLength(15);
    dots.forEach((d, i) => {
      const step = (table as Record<string, Record<number, number>>)[s.state][i + 1];
      if (step === undefined) {
        expect(d.name, `${s.state} dot ${i + 1}`).toBe("none");
        expect(d.opacity, `${s.state} dot ${i + 1}`).toBe("0.3");
      } else {
        expect(d.name, `${s.state} dot ${i + 1}`).toBe("pulse");
        expect(d.seconds).toBeCloseTo(1.6, 3);
        expect(d.delay, `${s.state} dot ${i + 1}`).toBeCloseTo(-(step * 1.6) / 12, 3);
      }
    });
  }
  // the line's grid is the bubble's: the same state, drawn again, with its dots in the same places
  expect(moves(await dotsOf(liveLine(page).getByTestId("activity-capsule")))).toEqual(moves(await dotsOf(cap.locator(".capsule-g"))));

  // the answer replaces the bubble, and nothing of the capsule is left
  await emit(ev("kami", "delta", { text: "Found it.\n" }));
  await expect(page.getByTestId("typing")).toHaveCount(0);
  await emit(ev("kami", "message", { id: "k-a1", text: "Found it." }), ev("kami", "turn.end", { outcome: "done" }));
  await expect(page.locator(".capsule-g")).toHaveCount(0);
});

test("a screen reader hears the capsule once: one status region in the bubble, with its word changing in place", async ({ page }) => {
  await open(page);
  await emit(ev("kami", "turn.start"), ev("kami", "thinking"));
  const region = page.getByTestId("typing").getByRole("status");
  await expect(region).toHaveCount(1);
  await expect(region).toHaveText("Kami is writing. Thinking…");
  expect(await region.getAttribute("aria-atomic")).toBe("false");
  // the first step brings the activity line, which moves the bubble above it (a new element, so the new word is read out once, with the
  // name); from then on a change of step is the same element with its word replaced, so only the word is read out
  await emit(STATES[0].event);
  await expect(typingCapsule(page).locator(".capsule-w")).toHaveText("Reading");
  await expect(region).toHaveText("Kami is writing. Reading");
  const handle = await region.elementHandle();
  await emit(STATES[2].event);
  await expect(typingCapsule(page).locator(".capsule-w")).toHaveText("Running");
  expect(await handle!.evaluate((e) => e.isConnected && (e as HTMLElement).getAttribute("data-state"))).toBe("running");
  // the pill changed at once; the region is told a changed step at most every 5 seconds (the flow's "updated at most every 5s", ui/paced.ts),
  // so it follows within that, and the word on the pill is hidden from it
  await expect(region).toHaveText("Kami is writing. Running", { timeout: 9_000 });
  expect(await typingCapsule(page).locator(".capsule-w").getAttribute("aria-hidden")).toBe("true");
  await expect(region).toHaveCount(1);
  // the grid and the light are drawn by the stylesheet alone: nothing in the page is rewritten while they move
  const mutations = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let n = 0;
        const obs = new MutationObserver(
          (rs) =>
            (n += rs.filter((r) => {
              const el = r.target instanceof Element ? r.target : r.target.parentElement;
              return !!el?.closest(".capsule");
            }).length),
        );
        obs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
        setTimeout(() => (obs.disconnect(), resolve(n)), 1800);
      }),
  );
  expect(mutations).toBe(0);
  // the grid is decoration
  expect(await typingCapsule(page).locator(".capsule-g").getAttribute("aria-hidden")).toBe("true");
});

test("never for Needs you or a failure: a turn that waits on its card, a step that failed and a turn that ended in error show no capsule", async ({ page }) => {
  await open(page);
  await emit(ev("kami", "turn.start"), STATES[2].event);
  await expect(typingCapsule(page)).toHaveAttribute("data-state", "running");

  // a step that failed while the turn goes on: the failure stays still, so the line keeps its spinner and the bubble says Thinking
  await emit(ev("kami", "tool.end", { tool_id: "s3", name: "terminal", ok: false }));
  await expect(typingCapsule(page)).toHaveAttribute("data-state", "thinking");
  await expect(liveLine(page).getByTestId("activity-capsule")).toHaveCount(0);
  await expect(liveLine(page).locator(".ui-spin")).toHaveCount(1);
  await emit(STATES[0].event);
  await expect(liveLine(page).getByTestId("activity-capsule")).toHaveAttribute("data-s", "reading");

  // an ask: the amber dot stays still, the bubble goes, and no grid is drawn anywhere on the page
  await emit(ev("kami", "approval.request", { request_id: "ap-1", title: "Run shell command", command: "rm -rf build/", choices: ["once", "deny"] }));
  await expect(page.locator('[data-kind="approval"]')).toBeVisible();
  await expect(liveLine(page)).toHaveAttribute("data-waiting", "true");
  await expect(page.getByTestId("activity-wait")).toBeVisible();
  await expect(page.getByTestId("typing")).toHaveCount(0);
  await expect(page.locator(".capsule-g, .capsule")).toHaveCount(0);
  await expect(liveLine(page).locator(".mo-shimmer")).toHaveCount(0);

  // the turn ends in error: a still mark, no capsule
  await emit(ev("kami", "turn.end", { outcome: "error", error: "The model stopped answering." }));
  await expect(page.locator('[data-testid="activity"][data-state="error"]')).toBeVisible();
  await expect(page.locator(".capsule-g, .capsule")).toHaveCount(0);
});

test("under reduced motion the capsule stands still on one lit frame, with the word in plain grey", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  await page.goto("/");
  await chatOpen(page);
  await startDone(page);
  await emit(ev("kami", "turn.start"), STATES[2].event);
  const cap = typingCapsule(page);
  await expect(cap).toHaveAttribute("data-state", "running");
  const table = await page.evaluate(async () => ((await import(/* @vite-ignore */ "/src/ui/capsule.ts" as string)) as typeof import("../src/ui/capsule")).CAPSULE_DOTS);
  // every move ends at once: one iteration, in under a millisecond, with no delay
  const dots = await dotsOf(cap.locator(".capsule-g"));
  dots.forEach((d, i) => {
    if (d.name !== "none") {
      expect(d.seconds, `dot ${i + 1}`).toBeLessThan(0.001);
      expect(d.times).toBe("1");
      expect(d.delay).toBe(0);
    }
  });
  // nothing of the capsule is turning for ever
  await expect
    .poll(() =>
      page.evaluate(() =>
        document
          .getAnimations()
          .filter((a) => a.playState === "running" && a.effect?.getTiming().iterations === Infinity && ((a.effect as KeyframeEffect).target as Element | null)?.closest?.(".capsule, .capsule-g, .act"))
          .map((a) => (a as CSSAnimation).animationName),
      ),
    )
    .toEqual([]);
  // one lit frame: the dots the table lights are at full strength, the others dim, in two different colours, and the shape is the state's
  const look = await cap.locator(".capsule-g i").evaluateAll((els) => els.map((e) => ({ opacity: getComputedStyle(e).opacity, bg: getComputedStyle(e).backgroundColor })));
  const lit = look.map((l, i) => ((table as Record<string, Record<number, number>>).running[i + 1] !== undefined ? l : null));
  look.forEach((l, i) => {
    const on = lit[i] !== null;
    expect(l.opacity, `dot ${i + 1}`).toBe(on ? "1" : "0.3");
  });
  const onBg = new Set(look.filter((_, i) => lit[i]).map((l) => l.bg));
  const offBg = new Set(look.filter((_, i) => !lit[i]).map((l) => l.bg));
  expect(onBg.size).toBe(1);
  expect(offBg.size).toBe(1);
  expect([...onBg][0]).not.toBe([...offBg][0]);
  // the word has no light passing over it: plain grey text, not a gradient
  const word = await cap.locator(".capsule-w").evaluate((e) => ({ image: getComputedStyle(e).backgroundImage, color: getComputedStyle(e).color }));
  expect(word.image).toBe("none");
  expect(word.color).not.toBe("rgba(0, 0, 0, 0)");
  await expect(cap.locator(".capsule-w")).toHaveText("Running");
});

async function startIn(page: Page, first: string, cwd = ROOT): Promise<string> {
  return page.evaluate(
    async ([root, text]) => {
      const s = (window as any).__manutSessions;
      await s.loadAgents();
      const id = s.draft("claude");
      s.setDraft(id, { cwd: root });
      await s.start(id, text);
      return id as string;
    },
    [cwd, first],
  );
}
const send = (page: Page, id: string, text: string) => page.evaluate(([i, t]) => (window as any).__manutSessions.send(i, t), [id, text]);

test.describe("a lane", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript((root) => {
      localStorage.removeItem("manut.kit.projects");
      (window as any).__manutBranches = { [root]: "main" };
      (window as any).__manutMockTaken = [];
    }, ROOT);
    await page.goto("/");
  });

  test("an open lane's header draws the grid for its step beside Working, its menu row keeps the pulsing dot, and a lane that asks has none", async ({ page }) => {
    const a = await startIn(page, "Add a PromptPay QR to the checkout.");
    const status = page.getByTestId("session-status");
    const mark = page.getByTestId("session-lane-mark");
    await expect(status).toHaveText("Ready");
    await send(page, a, "/kit slow");
    await expect(status).toHaveText("Working");
    // the stand-in patches a file, then runs the tests for a few seconds: the header's grid follows the step
    await expect(mark).toHaveAttribute("data-capsule", "running", { timeout: 10_000 });
    await expect(mark).toHaveAttribute("data-tone", "run");
    await expect(mark.locator(".capsule-g")).toHaveAttribute("data-s", "running");
    // the word has the light over it, and the words stay Working
    await expect(status.locator(".mo-shimmer")).toHaveText("Working");
    // the menu's row has no room for the grid: it keeps the pulsing dot of item 167b
    await openCode(page);
    const row = page.getByTestId(`menu-lane-${a}`).getByTestId("menu-lane-mark");
    await expect(row).toHaveAttribute("data-tone", "run");
    await expect(row.locator(".capsule-g")).toHaveCount(0);
    expect(await row.evaluate((e) => getComputedStyle(e).animationName)).toBe("pulse");
    await page.getByTestId(`menu-lane-${a}`).getByTestId("menu-lane").click();

    // done: the tag after the branch is the mark, and no grid or light is left
    await expect(page.getByTestId("lane-head-state")).toHaveText("Checked: 14 tests passed", { timeout: 20_000 });
    await expect(mark).toHaveCount(0);
    await expect(status.locator(".capsule-g, .mo-shimmer")).toHaveCount(0);

    // a lane that asks: the amber dot, still, and no grid
    const b = await startIn(page, "Thai date format");
    await send(page, b, "/kit install");
    await expect(page.getByTestId("card-approval")).toBeVisible();
    await expect(status).toHaveText("Needs you");
    await expect(mark).toHaveAttribute("data-tone", "warn");
    await expect(page.locator(".capsule-g")).toHaveCount(0);
    expect(await mark.evaluate((e) => getComputedStyle(e).animationName)).toBe("none");
  });
});

test.describe("pictures", () => {
  test.use({ deviceScaleFactor: 3 });
  for (const theme of ["light", "dark"] as const) {
    test(`every state in the typing bubble and the line (${theme})`, async ({ page }) => {
      test.skip(!SHOTS, "pictures only, with STATUS_CAPSULE_SHOTS");
      mkdirSync(SHOTS!, { recursive: true });
      await page.setViewportSize({ width: 1000, height: 640 });
      await open(page, theme);
      await emit(ev("kami", "turn.start"), ev("kami", "thinking"));
      await expect(page.getByTestId("typing")).toBeVisible();
      const clip = async () => {
        const b = await page.getByTestId("typing").boundingBox();
        return { x: Math.max(0, b!.x - 20), y: b!.y - 10, width: 400, height: 92 };
      };
      const shots = [{ state: "thinking", event: null }, ...STATES.map((s) => ({ state: s.state, event: s.event }))];
      for (const s of shots) {
        if (s.event) await emit(s.event);
        await expect(typingCapsule(page)).toHaveAttribute("data-state", s.state);
        await page.waitForTimeout(150);
        // standing on its one lit frame (what reduced motion leaves), then held 600 ms into the loop so the light is seen on the shape
        await page.screenshot({ path: join(SHOTS!, `capsule-${s.state}-${theme}-still.png`), clip: await clip(), animations: "disabled" });
        await page.evaluate(() => {
          for (const a of document.getAnimations()) {
            a.pause();
            a.currentTime = 600;
          }
        });
        await page.screenshot({ path: join(SHOTS!, `capsule-${s.state}-${theme}-moving.png`), clip: await clip() });
        await page.evaluate(() => document.getAnimations().forEach((a) => a.play()));
      }
      // an ask in its place: the still amber dot, and nothing lit
      await emit(ev("kami", "approval.request", { request_id: "ap-1", title: "Run shell command", command: "rm -rf build/", choices: ["once", "deny"] }));
      await expect(page.getByTestId("activity-wait")).toBeVisible();
      await page.waitForTimeout(150);
      const b = await page.getByTestId("activity-wait").boundingBox();
      await page.screenshot({ path: join(SHOTS!, `capsule-needs-you-${theme}.png`), clip: { x: Math.max(0, b!.x - 40), y: b!.y - 24, width: 420, height: 70 }, animations: "disabled" });
    });

    test(`with reduced motion: one lit frame and a plain grey word (${theme})`, async ({ page }) => {
      test.skip(!SHOTS, "pictures only, with STATUS_CAPSULE_SHOTS");
      mkdirSync(SHOTS!, { recursive: true });
      await page.setViewportSize({ width: 1000, height: 640 });
      await page.emulateMedia({ reducedMotion: "reduce", colorScheme: theme });
      await page.goto("/");
      await chatOpen(page);
      await startDone(page);
      await emit(ev("kami", "turn.start"), STATES[2].event);
      await expect(typingCapsule(page)).toHaveAttribute("data-state", "running");
      await page.waitForTimeout(250);
      const b = await page.getByTestId("typing").boundingBox();
      await page.screenshot({ path: join(SHOTS!, `capsule-running-${theme}-reduced.png`), clip: { x: Math.max(0, b!.x - 20), y: b!.y - 10, width: 400, height: 92 } });
    });

    test(`an open lane's header (${theme})`, async ({ page }) => {
      test.skip(!SHOTS, "pictures only, with STATUS_CAPSULE_SHOTS");
      mkdirSync(SHOTS!, { recursive: true });
      await page.addInitScript(
        ([root, th]) => {
          localStorage.removeItem("manut.kit.projects");
          localStorage.setItem("manut.theme", th);
          (window as any).__manutBranches = { [root]: "main" };
          (window as any).__manutMockTaken = [];
        },
        [ROOT, theme],
      );
      await page.emulateMedia({ colorScheme: theme });
      await page.goto("/");
      const a = await startIn(page, "Add a PromptPay QR to the checkout.");
      await expect(page.getByTestId("session-status")).toHaveText("Ready");
      await send(page, a, "/kit slow");
      await expect(page.getByTestId("session-lane-mark")).toHaveAttribute("data-capsule", "running", { timeout: 10_000 });
      await page.waitForTimeout(150);
      const head = page.getByTestId("session-status");
      const clip = async () => {
        const b = await head.boundingBox();
        return { x: Math.max(0, b!.x - 220), y: Math.max(0, b!.y - 22), width: 520, height: 64 };
      };
      await page.screenshot({ path: join(SHOTS!, `capsule-header-${theme}-still.png`), clip: await clip(), animations: "disabled" });
      await page.evaluate(() => {
        for (const x of document.getAnimations()) {
          x.pause();
          x.currentTime = 600;
        }
      });
      await page.screenshot({ path: join(SHOTS!, `capsule-header-${theme}-moving.png`), clip: await clip() });
    });
  }
});
