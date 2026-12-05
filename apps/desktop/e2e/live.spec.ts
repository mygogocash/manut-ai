// Answer in progress: a rotating ring around the bot's face in the sidebar, the row's elapsed time ("waiting" on an
// open ask), the live step sliding through
// the row preview with typing dots, the amber needs-you dot taking over while an ask is open, a typing bubble
// with the ringed face in the chat until the first delta, the same ring on a working away session's mark, and
// a still ring and still dots under reduced motion.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chatOpen, startDone } from "./start";
import { MOCK_PORT } from "./mockPort";

const MOCK = MOCK_PORT;
// Screenshots stay out of the repo (LIVE_SHOTS dir, else Playwright's ignored test-results).
const SHOTS = process.env.LIVE_SHOTS || "test-results/live-shots";

async function mock(op: string, params: Record<string, unknown> = {}): Promise<any> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const reply = await new Promise<any>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "l1") res(msg);
    };
    ws.send(JSON.stringify({ id: "l1", op, ...params }));
  });
  ws.close();
  expect(reply.ok, JSON.stringify(reply)).toBe(true);
  return reply.result;
}

const ev = (bot: string, event: string, extra: Record<string, unknown> = {}) => ({ event, bot, ...extra });
const emit = (...events: Record<string, unknown>[]) => mock("mock.emit", { events });

async function open(page: Page, theme: "dark" | "light" = "dark") {
  await page.emulateMedia({ colorScheme: theme });
  await page.goto("/");
  await chatOpen(page);
  await expect(page.getByTestId("bubble-user").first()).toBeVisible();
  await startDone(page);
}

/** Why the tests of the bot rows' live state are skipped. */
const NO_ROWS = "the bot rows' live ring, typing dots, live-step preview and time slot left with the sidebar; Team says Working with no ring yet";

test.beforeEach(async () => {
  await mock("mock.reset");
});

test("sidebar: turn.start rings the face, the live step slides into the preview, turn.end clears it", async ({ page }) => {
  test.skip(true, NO_ROWS);
  await open(page);
  const row = page.getByTestId("bot-friren");
  const sub = row.getByTestId("bot-sub");
  await expect(row.getByTestId("live-ring")).toHaveCount(0);
  const before = await row.locator(".bot-m").boundingBox();

  await emit(ev("friren", "turn.start"));
  const ring = row.getByTestId("live-ring");
  await expect(ring).toBeVisible();
  await expect(row.getByTestId("live-dot")).toHaveCount(0);
  // no step yet: Thinking…, then the typing dots at the end of the line
  await expect(sub).toHaveText("Thinking…");
  await expect(row.getByTestId("bot-typing")).toBeVisible();
  await expect(row.getByTestId("bot-typing").locator("i")).toHaveCount(3);
  // readable: 3px dots in the --muted text colour, the same colour as the live preview text
  const dotLook = await row.getByTestId("bot-typing").locator("i").first().evaluate((e) => {
    const cs = getComputedStyle(e);
    return { w: cs.width, bg: cs.backgroundColor, text: getComputedStyle(e.closest(".bot-r2")!.querySelector(".bot-p")!).color };
  });
  expect(dotLook.w).toBe("3px");
  expect(dotLook.bg).toBe(dotLook.text);
  // the dots end the preview text, not the row
  const gapPx = await row.evaluate((el) => {
    const t = el.querySelector("[data-testid=bot-sub]")!.getBoundingClientRect();
    const d = el.querySelector("[data-testid=bot-typing]")!.getBoundingClientRect();
    return d.left - t.right;
  });
  expect(gapPx).toBeGreaterThanOrEqual(0);
  expect(gapPx).toBeLessThan(12);

  // the ring hugs the 34px face from outside: a 2.5px, 140 degree arc with a faded tail (a conic gradient from
  // transparent into the brand stops, masked to a band), a brighter round head, a faint pink glow in dark,
  // rotating, absolutely placed, no layout shift
  const geo = await ring.evaluate((el) => {
    const cs = getComputedStyle(el);
    const arc = getComputedStyle(el, "::before");
    const head = getComputedStyle(el, "::after");
    // the rotation turns the box, so measure the unrotated layout box (offset + size), not the client rect
    const h = el as HTMLElement;
    return {
      pos: cs.position,
      anim: cs.animationName,
      dur: cs.animationDuration,
      w: h.offsetWidth,
      dx: -parseFloat(cs.left),
      dy: -parseFloat(cs.top),
      arc: cs.getPropertyValue("--ring-arc").trim(),
      band: cs.getPropertyValue("--ring-w").trim(),
      bg: arc.backgroundImage,
      mask: arc.maskImage || arc.getPropertyValue("-webkit-mask-image"),
      head: [head.width, head.borderRadius],
      headBg: head.backgroundColor,
      tipBg: cs.getPropertyValue("--ring3").trim(),
      filter: cs.filter,
    };
  });
  expect(geo.pos).toBe("absolute");
  expect(geo.anim).toBe("ui-ring-turn");
  expect(geo.dur).toBe("1.2s");
  expect(geo.w).toBeCloseTo(41, 0);
  expect(geo.dx).toBeCloseTo(3.5, 0);
  expect(geo.dy).toBeCloseTo(3.5, 0);
  expect(geo.arc).toBe("140deg");
  expect(geo.band).toBe("2.5px");
  expect(geo.bg).toMatch(/^conic-gradient\(rgba\(0, 0, 0, 0\) 0deg, rgba\(0, 0, 0, 0\) 220deg, /);
  expect(geo.mask).toMatch(/radial-gradient/);
  expect(geo.head).toEqual(["3.5px", "50%"]);
  // the head is lighter than the arc's last stop
  const lum = (c: string) => page.evaluate((c) => {
    const d = document.createElement("i");
    d.style.color = c;
    document.body.append(d);
    const [r, g, b] = getComputedStyle(d).color.match(/[\d.]+/g)!.map(Number);
    d.remove();
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }, c);
  expect(await lum(geo.headBg)).toBeGreaterThan(await lum(geo.tipBg));
  expect(geo.filter).toMatch(/^drop-shadow\(.* 0px 0px 4px\)$/);
  // the same shape for every bot: Kami's ring is the same gradient, band and arc as Friren's
  await emit(ev("kami", "turn.start"));
  const kamiRing = page.getByTestId("bot-kami").getByTestId("live-ring");
  await expect(kamiRing).toBeVisible();
  const look = (el: Element) => {
    const cs = getComputedStyle(el);
    return [getComputedStyle(el, "::before").backgroundImage, cs.getPropertyValue("--ring-w"), cs.getPropertyValue("--ring-arc"), (el as HTMLElement).offsetWidth];
  };
  expect(await kamiRing.evaluate(look)).toEqual(await ring.evaluate(look));
  await emit(ev("kami", "turn.end", { outcome: "done" }));
  expect(await row.locator(".bot-m").boundingBox()).toEqual(before);

  // the live step from the activity line, sliding up like it
  await emit(ev("friren", "tool.start", { tool_id: "f1", name: "read_file", detail: "gateway.log" }));
  await expect(sub.getByTestId("tick-text")).toHaveText("Reading gateway.log");
  await expect(sub.locator(".ui-tick-t.in")).toHaveCSS("animation-name", "ui-tick-in");
  await emit(ev("friren", "tool.end", { tool_id: "f1", name: "read_file", ok: true }));
  await emit(ev("friren", "tool.start", { tool_id: "f2", name: "terminal", detail: "pnpm test" }));
  await expect(sub.getByTestId("tick-text")).toHaveText("Running pnpm test");
  // the command in a mono code span, as the activity line shows it
  const code = sub.getByTestId("tick-text").locator("code");
  await expect(code).toHaveText("pnpm test");
  const [fam, mono] = await Promise.all([
    code.evaluate((e) => getComputedStyle(e).fontFamily),
    page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--mono").trim()),
  ]);
  expect(fam.replace(/\s/g, "")).toBe(mono.replace(/\s/g, ""));

  await emit(ev("friren", "turn.end", { outcome: "done" }));
  await expect(ring).toHaveCount(0);
  await expect(row.getByTestId("bot-typing")).toHaveCount(0);
  await expect(sub).not.toHaveText(/Running|Thinking/);
  expect(await row.locator(".bot-m").boundingBox()).toEqual(before);
});

test("time slot: a busy row counts its elapsed time, an open ask says waiting, an idle row keeps its time", async ({ page }) => {
  test.skip(true, NO_ROWS);
  await page.clock.install();
  await open(page);
  const row = page.getByTestId("bot-friren");
  const time = row.getByTestId("bot-time");
  const idle = await time.textContent();
  expect(idle).not.toMatch(/^(\d+[smh]|waiting)$/);

  await emit(ev("friren", "turn.start"));
  await expect(row.getByTestId("live-ring")).toBeVisible();
  await expect(time).toHaveText(/^\d+s$/);
  await expect(time).not.toHaveText("now");
  const [tc, muted] = await Promise.all([
    time.evaluate((e) => getComputedStyle(e).color),
    row.evaluate((e) => {
      const d = document.createElement("i");
      d.style.color = "var(--muted)";
      e.append(d);
      const c = getComputedStyle(d).color;
      d.remove();
      return c;
    }),
  ]);
  expect(tc).toBe(muted);
  // it ticks: 12s, then 1m
  const s0 = Number((await time.textContent())!.replace("s", ""));
  await page.clock.runFor(12_000);
  await expect(time).toHaveText(`${s0 + 12}s`);
  await page.clock.runFor(60_000);
  await expect(time).toHaveText("1m");

  // an open ask: "waiting" in amber, no ring
  await emit(ev("friren", "approval.request", { request_id: "ap-t", title: "Run shell command", command: "ls", choices: ["once", "deny"] }));
  await expect(time).toHaveText("waiting");
  await expect(row.getByTestId("live-ring")).toHaveCount(0);
  const [wc, amber] = await Promise.all([
    time.evaluate((e) => getComputedStyle(e).color),
    row.evaluate((e) => {
      const d = document.createElement("i");
      d.style.color = "var(--needs-text)";
      e.append(d);
      const c = getComputedStyle(d).color;
      d.remove();
      return c;
    }),
  ]);
  expect(wc).toBe(amber);
  expect(wc).toBe("rgb(233, 162, 59)");

  await emit(ev("friren", "prompt.expired", { request_id: "ap-t", reason: "timeout" }));
  await expect(time).toHaveText(/^\d+m$/);
  await emit(ev("friren", "turn.end", { outcome: "done" }));
  await expect(time).not.toHaveText(/^(\d+[smh]|waiting)$/);
});

test("light: the ring keeps its 2.5px band and deeper stops with no glow; waiting stays a readable amber", async ({ page }) => {
  test.skip(true, NO_ROWS);
  await open(page, "light");
  const row = page.getByTestId("bot-friren");
  await emit(ev("friren", "turn.start"));
  const ring = row.getByTestId("live-ring");
  await expect(ring).toBeVisible();
  const g = await ring.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { band: cs.getPropertyValue("--ring-w").trim(), arc: cs.getPropertyValue("--ring-arc").trim(), filter: cs.filter };
  });
  expect(g).toEqual({ band: "2.5px", arc: "140deg", filter: "none" });
  await emit(ev("friren", "approval.request", { request_id: "ap-l", title: "Run shell command", command: "ls", choices: ["once", "deny"] }));
  await expect(row.getByTestId("bot-time")).toHaveText("waiting");
  await expect(row.getByTestId("bot-time")).toHaveCSS("color", "rgb(168, 100, 10)");
  await emit(ev("friren", "prompt.expired", { request_id: "ap-l", reason: "timeout" }), ev("friren", "turn.end", { outcome: "done" }));
});

test("needs you overrides the ring: an open ask shows the amber dot, answering it brings the ring back", async ({ page }) => {
  test.skip(true, NO_ROWS);
  await open(page);
  const row = page.getByTestId("bot-friren");
  await emit(ev("friren", "turn.start"), ev("friren", "tool.start", { tool_id: "f1", name: "terminal", detail: "ls" }));
  await expect(row.getByTestId("live-ring")).toBeVisible();

  await emit(
    ev("friren", "approval.request", { request_id: "ap-live", title: "Run shell command", command: "rm -rf build/", choices: ["once", "deny"] }),
  );
  await expect(row.getByTestId("needs")).toBeVisible();
  await expect(row.getByTestId("live-ring")).toHaveCount(0);
  await expect(row.getByTestId("bot-typing")).toHaveCount(0);
  await expect(row.getByTestId("bot-sub")).toHaveText("Allow rm -rf build/?");

  await emit(ev("friren", "prompt.expired", { request_id: "ap-live", reason: "timeout" }));
  await expect(row.getByTestId("needs")).toHaveCount(0);
  await expect(row.getByTestId("live-ring")).toBeVisible();

  await emit(ev("friren", "turn.end", { outcome: "done" }));
  await expect(row.getByTestId("live-ring")).toHaveCount(0);
});

test("chat: a typing bubble (the status capsule) with the ringed face waits for the first delta, which replaces it", async ({ page }) => {
  await open(page);
  const tl = page.getByTestId("timeline");
  // the mock starts Kami as busy elsewhere; give it a clean turn of its own
  await emit(ev("kami", "turn.start"), ev("kami", "thinking"));
  const typing = tl.getByTestId("typing");
  await expect(typing).toBeVisible();
  // one live indicator: before any tool.start there is no live activity line, only the typing bubble
  await expect(tl.locator("[data-testid=activity][data-state=live]")).toHaveCount(0);
  await expect(typing.getByTestId("typing-ring")).toBeVisible();
  await expect(typing.locator(".msg-face")).toHaveCount(1);
  // where the three dots were is the status capsule (item 168): a grid of fifteen dots and one word, on Thinking until a step says otherwise
  await expect(typing.locator(".ui-typing")).toHaveCount(0);
  await expect(typing.getByTestId("typing-bubble").getByTestId("typing-capsule")).toHaveAttribute("data-state", "thinking");
  await expect(typing.getByTestId("typing-capsule").locator(".capsule-g i")).toHaveCount(15);
  const dot = typing.locator(".capsule-g i").nth(7);
  await expect(dot).toHaveCSS("animation-name", "pulse");
  await expect(dot).toHaveCSS("animation-duration", "1.6s");
  // same bubble fill as a bot answer
  const [bg, botBg] = await Promise.all([
    typing.getByTestId("typing-bubble").evaluate((e) => getComputedStyle(e).backgroundColor),
    tl.getByTestId("bubble-bot").first().locator(".b").evaluate((e) => getComputedStyle(e).backgroundColor),
  ]);
  expect(bg).toBe(botBg);
  // as tall as one line of the answer that replaces it (item 85f: the answer stands on the page, one serif line)
  const [th, bh] = await Promise.all([
    typing.getByTestId("typing-bubble").evaluate((e) => e.getBoundingClientRect().height),
    tl.getByTestId("bubble-bot").first().locator(".b").evaluate((e) => {
      const cs = getComputedStyle(e);
      return parseFloat(cs.lineHeight) + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    }),
  ]);
  expect(Math.abs(th - bh)).toBeLessThan(1.5);
  // the face is centred on the bubble
  const [fb, bb] = await Promise.all([typing.locator(".msg-face").boundingBox(), typing.getByTestId("typing-bubble").boundingBox()]);
  expect(Math.abs(fb!.y + fb!.height / 2 - (bb!.y + bb!.height / 2))).toBeLessThan(1.5);
  // last in the thread
  const last = await tl.locator(":scope > .row").last().getAttribute("data-kind");
  expect(last).toBe("typing");

  // the first tool.start brings the activity line; the dots stay where they are with the ringed face, and the line
  // comes under them in the text column, until the answer starts (owner 2026-11-19: the lines come under the dots)
  await emit(ev("kami", "tool.start", { tool_id: "k1", name: "terminal", detail: "pnpm test" }));
  const line = tl.locator("[data-testid=activity][data-state=live]");
  await expect(line.getByTestId("activity-text")).toContainText("pnpm test");
  await expect(tl.getByTestId("typing")).toBeVisible();
  await expect(tl.getByTestId("typing-ring")).toHaveCount(1);
  await expect(tl.getByTestId("face-ring")).toHaveCount(0);
  const under = async () => {
    const [lb, tb] = await Promise.all([line.boundingBox(), tl.getByTestId("typing-bubble").boundingBox()]);
    expect(lb!.y).toBeGreaterThanOrEqual(tb!.y + tb!.height - 1);
    expect(Math.abs(tb!.x - lb!.x)).toBeLessThan(4); // the bubble's text column
    expect(await tl.locator(":scope > .row").last().getAttribute("data-kind")).toBe("activity");
  };
  await under();
  // and stays under it through the tool's end and the next one
  await emit(ev("kami", "tool.end", { tool_id: "k1", name: "terminal", ok: true }), ev("kami", "thinking"));
  await expect(line).toHaveCount(1);
  await expect(tl.getByTestId("typing")).toBeVisible();
  await under();

  await emit(ev("kami", "delta", { text: "Found it: the" }));
  // a line still being typed does not show; a whole one does
  await expect(tl.locator("[data-testid=activity][data-state=live]")).toHaveCount(1);
  await expect(tl.getByTestId("bubble-streaming")).toHaveCount(0);
  await emit(ev("kami", "delta", { text: " retry cap.\n" }));
  await expect(tl.getByTestId("bubble-streaming")).toContainText("Found it");
  await expect(tl.getByTestId("typing")).toHaveCount(0);

  await emit(ev("kami", "message", { id: "k-a1", text: "Found it: the retry cap." }), ev("kami", "turn.end", { outcome: "done" }));
  // the answer's own words: its row (Copy, Regenerate, the cost) sits under them (item 324)
  await expect(tl.getByTestId("bubble-bot").last().locator(".b")).toHaveText("Found it: the retry cap.");
  await expect(tl.getByTestId("typing")).toHaveCount(0);
});

test("chat: an answer with no tool: the typing bubble alone, then the first token", async ({ page }) => {
  await open(page);
  const tl = page.getByTestId("timeline");
  await emit(ev("kami", "turn.start"), ev("kami", "thinking"));
  await expect(tl.getByTestId("typing")).toBeVisible();
  await expect(tl.locator("[data-testid=activity][data-state=live]")).toHaveCount(0);
  await emit(ev("kami", "delta", { text: "Short answer" }));
  // the typing bubble stays until a whole line can show
  await expect(tl.getByTestId("typing")).toBeVisible();
  await expect(tl.getByTestId("bubble-streaming")).toHaveCount(0);
  await emit(ev("kami", "delta", { text: ".\n" }));
  await expect(tl.getByTestId("bubble-streaming")).toContainText("Short answer");
  await expect(tl.getByTestId("typing")).toHaveCount(0);
  await emit(ev("kami", "message", { id: "k-a2", text: "Short answer." }), ev("kami", "turn.end", { outcome: "done" }));
  // the finished turn still collapses to its summary line
  await expect(tl.getByTestId("activity").last()).toHaveAttribute("data-state", "done");
});

test("chat: an approval card replaces the typing bubble while the bot waits on you", async ({ page }) => {
  await open(page);
  await emit(ev("kami", "turn.start"));
  const tl = page.getByTestId("timeline");
  await expect(tl.getByTestId("typing")).toBeVisible();
  await emit(ev("kami", "approval.request", { request_id: "ap-k", title: "Run shell command", command: "rm -rf build/", choices: ["once", "deny"] }));
  await expect(tl.locator('[data-kind="approval"]')).toBeVisible();
  await expect(tl.getByTestId("typing")).toHaveCount(0);
  await emit(ev("kami", "turn.end", { outcome: "interrupted" }));
});

test("reduced motion: the arc and the dots stand still", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  // The chat's typing bubble keeps its part; the bot row's ring, dots and live step it also checked left with the
  // sidebar.
  await emit(ev("kami", "turn.start"));
  const typing = page.getByTestId("typing");
  await expect(typing.getByTestId("typing-ring")).toBeVisible();
  // Reduced motion ends a move at once rather than removing it (docs/motion.md): still means none, or over within a
  // millisecond and never repeating.
  const still = async (l: import("@playwright/test").Locator) => {
    const m = await l.evaluate((e) => {
      const cs = getComputedStyle(e);
      return { name: cs.animationName, seconds: parseFloat(cs.animationDuration), times: cs.animationIterationCount };
    });
    if (m.name !== "none") {
      expect(m.seconds).toBeLessThan(0.001);
      expect(m.times).toBe("1");
    }
  };
  await still(typing.getByTestId("typing-ring"));
  for (const dot of await typing.locator(".capsule-g i").all()) await still(dot);
  await emit(ev("kami", "turn.end", { outcome: "done" }));
});

// Retina, like the Macs manut runs on: a 1.5px arc at 1x is a blur of two half-lit pixels.
test.describe("screenshots", () => {
test.use({ deviceScaleFactor: 2 });
for (const theme of ["dark", "light"] as const) {
  test(`screenshot T12b-live-${theme}: sidebar rings, needs-you, typing bubble`, async ({ page }) => {
    test.skip(true, "a shot of the sidebar's rings, needs-you dot and time slots, which left with the bot rows");
    mkdirSync(SHOTS, { recursive: true });
    await page.setViewportSize({ width: 1280, height: 820 });
    // a fake clock, so the still shows real elapsed times (Friren a minute in, Kami 12s) rather than two "0s"
    await page.clock.install();
    await open(page, theme);
    await emit(ev("friren", "turn.start"), ev("friren", "tool.start", { tool_id: "s2", name: "read_file", detail: "gateway.log" }));
    await page.clock.runFor(53_000);
    await emit(ev("kami", "turn.start"), ev("kami", "tool.start", { tool_id: "s1", name: "terminal", detail: "pnpm test" }));
    await page.clock.runFor(12_000);
    await mock("mock.ask", { bot: "default", kind: "approval" });
    await expect(page.getByTestId("bot-default").getByTestId("needs")).toBeVisible();
    await expect(page.getByTestId("bot-kami").getByTestId("tick-text")).toHaveText("Running pnpm test");
    await expect(page.getByTestId("bot-friren").getByTestId("tick-text")).toHaveText("Reading gateway.log");
    // busy rows count their time, the row waiting on you says so
    await expect(page.getByTestId("bot-kami").getByTestId("bot-time")).toHaveText(/^1[23]s$/);
    await expect(page.getByTestId("bot-friren").getByTestId("bot-time")).toHaveText("1m");
    await expect(page.getByTestId("bot-default").getByTestId("bot-time")).toHaveText("waiting");
    // the typing dots keep the ringed face; the activity line sits under them
    await expect(page.locator("[data-testid=activity][data-state=live]")).toBeVisible();
    await expect(page.getByTestId("typing")).toBeVisible();
    await expect(page.getByTestId("typing-ring")).toHaveCount(1);
    await page.mouse.move(700, 400);
    await page.waitForTimeout(400);
    // hold every animation at a mid frame (ring part-way round, dots mid-hop) instead of turning them off
    await page.evaluate(() => {
      for (const a of document.getAnimations()) {
        const name = (a as CSSAnimation).animationName ?? "";
        a.pause();
        // every ring at the same angle (cancel its own phase delay): the arc on the right, head at ~4:30, so the
        // still frame shows one spinner shape for every bot
        if (name === "ui-ring-turn") a.currentTime = 2850 + Number(a.effect?.getTiming().delay ?? 0);
        else if (name === "ui-typing-hop") a.currentTime = 300;
        else if (name === "pulse") a.currentTime = 500;
      }
    });
    await page.screenshot({ path: join(SHOTS, `T12b-live-${theme}.png`) });
    await page.evaluate(() => document.getAnimations().forEach((a) => a.play()));
    await emit(ev("kami", "turn.end", { outcome: "done" }), ev("friren", "turn.end", { outcome: "done" }));
  });
}
});

test("chat: a message sent while the answer is written joins that turn: it stays last in send order, the answer comes under it", async ({ page }) => {
  await open(page);
  const tl = page.getByTestId("timeline");
  await mock("mock.manual", { bot: "kami" });
  await page.getByTestId("composer").fill("first question");
  await page.keyboard.press("Enter");
  await emit(ev("kami", "turn.start"), ev("kami", "delta", { text: "Line one.\nline tw" }));
  const writing = tl.getByTestId("bubble-streaming");
  await expect(writing).toContainText("Line one.");
  const before = (await writing.boundingBox())!.y;
  await page.getByTestId("composer").fill("sent mid-answer");
  await page.keyboard.press("Enter");
  const sent = tl.getByTestId("bubble-user").filter({ hasText: "sent mid-answer" });
  await expect(sent).toBeVisible();
  // steered into the running turn (messenger style): the bot's live answer now reads under it
  const kinds = () => tl.locator(":scope > .row").evaluateAll((rs) => rs.slice(-2).map((r) => r.getAttribute("data-kind")));
  await expect.poll(kinds).toEqual(["user", "streaming"]);
  expect((await sent.boundingBox())!.y).toBeLessThan((await writing.boundingBox())!.y);
  await emit(ev("kami", "message", { id: "mid-a1", text: "Line one.\nline two." }), ev("kami", "turn.end", { outcome: "done" }));
  await expect(tl.getByTestId("bubble-streaming")).toHaveCount(0);
  // the message, then the turn's work line, then its answer
  const last3 = () => tl.locator(":scope > .row").evaluateAll((rs) => rs.slice(-3).map((r) => r.getAttribute("data-kind")));
  await expect.poll(last3).toEqual(["user", "activity", "assistant"]);
  await expect(tl.getByTestId("bubble-bot").last()).toContainText("line two.");
  void before;
});

test("chat: an answer to several messages quotes each one's first line; a click shows that message; one message gets none", async ({ page }) => {
  await open(page);
  const tl = page.getByTestId("timeline");
  // the seeded history ends on a message of the person's that this answer is not about: answer it first
  await emit(ev("kami", "message", { id: "q-a0", text: "Will do." }));
  await expect(tl.getByTestId("bubble-bot").last()).toContainText("Will do.");
  await mock("mock.manual", { bot: "kami" });
  // the first message starts a turn; the second, typed while it runs, is steered into that same turn at once, so one
  // answer replies to both
  await page.getByTestId("composer").fill("the spinner looks stuck\nalso count seconds");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("stop")).toBeVisible();
  await page.getByTestId("composer").fill("and too many bubbles per answer");
  await page.keyboard.press("Enter");
  const steered = tl.getByTestId("bubble-user").filter({ hasText: "and too many bubbles per answer" });
  await expect(steered.getByTestId("bubble-read")).toBeVisible();
  await emit(ev("kami", "message", { id: "q-a1", text: "Fixed both." }), ev("kami", "turn.end", { outcome: "done" }));
  const quote = tl.getByTestId("bubble-quote");
  await expect(quote).toHaveCount(1);
  await expect(quote.getByTestId("bubble-quote-line")).toHaveText(["the spinner looks stuck also count seconds", "and too many bubbles per answer"]);
  await expect(quote.getByTestId("bubble-quote-head")).toHaveText("Replied to 2 of your messages");
  // above the answer, in its column: the quote's left edge is the bubble's
  const q = (await quote.boundingBox())!;
  const b = (await tl.getByTestId("bubble-bot").last().locator(".b").boundingBox())!;
  expect(Math.abs(q.x - b.x)).toBeLessThan(1);
  // the last quoted message tucks under the answer, Instagram-style: the answer overlaps its bottom, never its text
  expect(q.y).toBeLessThan(b.y);
  expect(q.y + q.height - b.y).toBeLessThanOrEqual(20);
  await quote.getByTestId("bubble-quote-line").first().click();
  await expect(tl.locator(".row-user.lit")).toContainText("the spinner looks stuck");

  // one message, one answer right under it: plain, no quote
  await page.getByTestId("composer").fill("thanks");
  await page.keyboard.press("Enter");
  await emit(ev("kami", "turn.start"), ev("kami", "message", { id: "q-a2", text: "Sure." }), ev("kami", "turn.end", { outcome: "done" }));
  await expect(tl.getByTestId("bubble-bot").last().locator(".b")).toHaveText("Sure.");
  await expect(tl.getByTestId("bubble-quote")).toHaveCount(1);
});

test("chat: one message, then a card, then the answer: no quote header", async ({ page }) => {
  await open(page);
  const tl = page.getByTestId("timeline");
  await emit(ev("kami", "message", { id: "qc-a0", text: "Will do." }));
  await expect(tl.getByTestId("bubble-bot").last()).toContainText("Will do.");
  await mock("mock.manual", { bot: "kami" });
  await page.getByTestId("composer").fill("di");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("stop")).toBeVisible();
  await emit(ev("kami", "clarify.request", { request_id: "qc-ask", question: "Which environment?", choices: ["staging", "production"] }));
  await expect(tl.getByTestId("card-clarify")).toBeVisible();
  await emit(ev("kami", "message", { id: "qc-a1", text: "Which one?" }), ev("kami", "turn.end", { outcome: "done" }));
  await expect(tl.getByTestId("bubble-bot").last()).toContainText("Which one?");
  await expect(tl.getByTestId("bubble-quote")).toHaveCount(0);
});
