// Item 237t's page logic: the words box and its card, a routine's last run, and Run it again's one run per press. The card's
// confirm, cancel and kept ask run against the Practice runtime, so what the page shows is what the runtime keeps.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLang, t } from "../i18n";
import { MockHost, MockRuntime } from "../runtime/mock";
import type { RoutineLastRun, RoutineProposal } from "../runtime/routines";
import { lastRunLine, partialProgressText, pressNeedsReread, ranNote, RunPresses, Turns, WORDS_START, WordsReads, wordsProblem, wordsReduce, type WordsUi } from "./routineWords";

const BOOT = Date.UTC(2026, 10, 22, 3, 0) / 1000;
/** A press's time, sent unchanged with every retry of that press, as the page sends it. */
const PRESSED = BOOT * 1000;
const ZONE = "Asia/Bangkok";

async function demo() {
  const rt = new MockRuntime(new MockHost({ now: () => BOOT }));
  await rt.connect();
  return rt;
}

/** A promise and its resolve and reject, so a test decides when an answer lands. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((ok, no) => {
    resolve = ok;
    reject = no;
  });
  return { promise, resolve, reject };
}

/** One Enter's request id, as the page makes one. */
const REQUEST = "enter-0000000000000001";

const PROPOSAL: RoutineProposal = { name: "Every Friday at 16:00 post the stall", action: "send", trigger: { kind: "weekly", weekdays: [5], at: "16:00" }, when: "Every Friday at 16:00", timeZone: ZONE, asksFirst: true };

beforeEach(() => setLang("en"));
afterEach(() => setLang("en"));

describe("the words box and its card", () => {
  it("answers the words with a card and keeps nothing until the owner adds it", async () => {
    const rt = await demo();
    const { shop } = await rt.request("routine.list", {});
    const before = (await rt.request("routine.list", {})).routines;
    const { proposal } = await rt.request("routine.propose", { shop, words: "Every Friday at 4pm, post where the stall will be", request: REQUEST });
    expect(proposal).toMatchObject({ action: "send", asksFirst: true, when: "Every Friday at 16:00" });
    expect((await rt.request("routine.list", {})).routines).toEqual(before);

    let ui = wordsReduce(wordsReduce(WORDS_START, { type: "type", text: proposal.name }), { type: "read" });
    ui = wordsReduce(ui, { type: "proposed", proposal });
    expect(ui.proposal).toEqual(proposal);
    ui = wordsReduce(ui, { type: "add" });
    expect(ui.adding).toBe(true);
    // Add this routine is `routine.create` with the card's name, kind and timing, and no `asksFirst`.
    const { routine } = await rt.request("routine.create", { shop, name: proposal.name, action: proposal.action, trigger: proposal.trigger });
    ui = wordsReduce(ui, { type: "added", name: routine.name });
    expect(ui).toEqual({ ...WORDS_START, added: routine.name });
    const after = (await rt.request("routine.list", {})).routines;
    expect(after.map((r) => r.id)).toEqual([...before.map((r) => r.id), routine.id]);
    // Confirming saved the routine and nothing more: it still asks first, and no night-replies allowance came with it.
    expect(after.at(-1)).toMatchObject({ asksFirst: true, nightReplies: null, lastRun: null });
  });

  it("closes the card on Cancel with the words kept and the list exactly as it was", async () => {
    const rt = await demo();
    const { shop } = await rt.request("routine.list", {});
    const before = (await rt.request("routine.list", {})).routines;
    const { proposal } = await rt.request("routine.propose", { shop, words: "Every day at 9 reply to messages", request: REQUEST });
    const open: WordsUi = { ...WORDS_START, text: "Every day at 9 reply to messages", proposal };
    expect(wordsReduce(open, { type: "cancel" })).toEqual({ ...open, proposal: null });
    expect((await rt.request("routine.list", {})).routines).toEqual(before);
    // An add on its way holds the card: Cancel then changes nothing, so the card on screen is what was sent.
    const adding = { ...open, adding: true };
    expect(wordsReduce(adding, { type: "cancel" })).toBe(adding);
  });

  it("keeps the card, with why, when the add is refused, and changes nothing typed while a request is on its way", () => {
    const open: WordsUi = { ...WORDS_START, text: "x", proposal: PROPOSAL, adding: true };
    expect(wordsReduce(open, { type: "addFailed", message: "Refused." })).toEqual({ ...open, adding: false, problem: "Refused." });
    const reading: WordsUi = { ...WORDS_START, text: "x", reading: true };
    expect(wordsReduce(reading, { type: "type", text: "y" })).toBe(reading);
    expect(wordsReduce(reading, { type: "read" })).toBe(reading);
  });

  it("refuses words before anything is sent: none, and more than 80 characters, counted as the package counts a name", () => {
    expect(wordsProblem("  ")).toBe("Write what the routine should do, and when.");
    expect(wordsProblem("x".repeat(80))).toBeNull();
    expect(wordsProblem("x".repeat(81))).toBe("Keep it to 80 characters.");
    expect(wordsProblem("🙂".repeat(80))).toBeNull();
  });

  it("says in Practice what it could not read, in words, never a card", async () => {
    const rt = await demo();
    const { shop } = await rt.request("routine.list", {});
    await expect(rt.request("routine.propose", { shop, words: "Post the new arrivals", request: REQUEST })).rejects.toMatchObject({ code: "unclear_when", message: "I could not tell when it should run. Try: every day at 9." });
    await expect(rt.request("routine.propose", { shop, words: "x".repeat(81), request: REQUEST })).rejects.toMatchObject({ code: "too_long", message: "Keep it to 80 characters." });
  });

  it("drops an answer that lands after a newer turn was taken, as a workspace switch takes one", async () => {
    const turns = new Turns();
    const first = turns.take();
    turns.drop();
    expect(first()).toBe(false);
    const second = turns.take();
    expect(second()).toBe(true);
  });
});

describe("a routine's last run", () => {
  const run = (over: Partial<RoutineLastRun>): RoutineLastRun => ({ status: "done", at: Date.UTC(2026, 11, 8, 2, 0) / 1000, reason: null, job: "task-1", ...over });

  it("says Ran with when, in the viewer's zone, and See the run's job", () => {
    expect(lastRunLine(run({}), ZONE)).toEqual({ text: "Ran 8 Dec, 09:00", bad: false, job: "task-1" });
    expect(lastRunLine(run({}), "Asia/Tokyo")?.text).toBe("Ran 8 Dec, 11:00");
  });

  it("says Failed and Skipped with the reason in plain words, and a reason it has no words for in general ones", () => {
    expect(lastRunLine(run({ status: "failed", reason: "messages_unavailable", job: null }), ZONE)).toEqual({ text: "Failed 8 Dec, 09:00: the messages could not be read", bad: true, job: null });
    expect(lastRunLine(run({ status: "skipped", reason: "team_paused" }), ZONE)?.text).toBe("Skipped 8 Dec, 09:00: everyone is paused");
    expect(lastRunLine(run({ status: "failed", reason: "model_timeout" }), ZONE)?.text).toBe("Failed 8 Dec, 09:00: something went wrong");
    expect(lastRunLine(run({ status: "missed" }), ZONE)).toMatchObject({ text: "Missed 8 Dec, 09:00", bad: true });
    expect(lastRunLine(run({ status: "running" }), ZONE)).toMatchObject({ text: "Running since 8 Dec, 09:00", bad: false });
  });

  it("tells never ran from could not be read, and draws no line for a row with no runs to report", () => {
    expect(lastRunLine(null, ZONE)).toEqual({ text: "Not run yet", bad: false, job: null });
    expect(lastRunLine("unknown", ZONE)).toEqual({ text: "Could not read the last run", bad: true, job: null });
    expect(lastRunLine(undefined, ZONE)).toBeNull();
  });

  it("shows partial delivery progress like '2 of 3 sent' and ignores complete or invalid progress shapes (item 365)", () => {
    expect(partialProgressText({ sent: 2, total: 3 })).toBe("2 of 3 sent");
    expect(partialProgressText({ sent: 3, total: 3 })).toBeNull();
    expect(partialProgressText({ sent: 0, total: 3 })).toBeNull();
    expect(partialProgressText({ sent: -1, total: 3 })).toBeNull();
    expect(partialProgressText({ sent: 1.5, total: 3 })).toBeNull();
    expect(lastRunLine(run({ status: "done", progress: { sent: 2, total: 3 } }), ZONE))
      .toEqual({ text: "2 of 3 sent, 8 Dec, 09:00", bad: false, job: "task-1" });
    expect(lastRunLine(run({ status: "failed", progress: { sent: 2, total: 3 } }), ZONE))
      .toEqual({ text: "2 of 3 sent, 8 Dec, 09:00", bad: true, job: "task-1" });
    // Complete 3 of 3 is not partial and renders as normal Ran line.
    expect(lastRunLine(run({ status: "done", progress: { sent: 3, total: 3 } }), ZONE))
      .toEqual({ text: "Ran 8 Dec, 09:00", bad: false, job: "task-1" });
  });
});

describe("Run it again", () => {
  it("says Started only for a run that started, and a run answered as failed or skipped says so with why", () => {
    const at = Date.UTC(2026, 11, 8, 2, 0) / 1000;
    expect(ranNote({ status: "done", at, reason: null, job: "j" }, "Menu")).toEqual({ text: "Started: Menu", bad: false });
    expect(ranNote({ status: "skipped", at, reason: "nothing_to_answer", job: null }, "Menu", ZONE)).toEqual({ text: "Skipped 8 Dec, 09:00: there was nothing to answer", bad: true });
    expect(ranNote({ status: "failed", at, reason: "job_error", job: null }, "Menu", ZONE)).toEqual({ text: "Failed 8 Dec, 09:00: the job stopped with an error", bad: true });
  });

  it("starts one run for two quick presses: the second is held while the first is on its way", async () => {
    const presses = new RunPresses(() => "press-a");
    const answer = deferred<{ run: RoutineLastRun }>();
    const calls: string[] = [];
    const call = (press: string) => {
      calls.push(press);
      return answer.promise;
    };
    const first = presses.press("shop-1", "rt-1", call);
    expect(await presses.press("shop-1", "rt-1", call)).toBe("busy");
    expect(presses.running("shop-1", "rt-1")).toBe(true);
    const ran: RoutineLastRun = { status: "done", at: BOOT, reason: null, job: "j1" };
    answer.resolve({ run: ran });
    expect(await first).toEqual({ kind: "ran", run: ran });
    expect(calls).toEqual(["press-a"]);
    expect(presses.running("shop-1", "rt-1")).toBe(false);
  });

  it("keys each press by workspace and routine, so the same routine id in another workspace is its own", async () => {
    let n = 0;
    const presses = new RunPresses(() => `p${++n}`);
    const hold = deferred<{ run: RoutineLastRun }>();
    void presses.press("shop-1", "rt-1", () => hold.promise);
    expect(presses.running("shop-2", "rt-1")).toBe(false);
    expect(await presses.press("shop-2", "rt-1", async () => ({ run: { status: "done", at: BOOT, reason: null, job: null } }))).toMatchObject({ kind: "ran" });
  });

  it("drops an answer that lands after a workspace switch", async () => {
    const presses = new RunPresses(() => "press-b");
    const late = deferred<{ run: RoutineLastRun }>();
    const pressed = presses.press("shop-1", "rt-1", () => late.promise);
    presses.reset();
    expect(presses.running("shop-1", "rt-1")).toBe(false);
    late.resolve({ run: { status: "done", at: BOOT, reason: null, job: "j" } });
    expect(await pressed).toBe("dropped");
  });

  it("keeps the press and its time after a lost answer, so pressing again is the same press, and forgets both once answered", async () => {
    let n = 0;
    let clock = 1_000;
    const presses = new RunPresses(() => `p${++n}`, () => (clock += 1_000));
    const sent: [string, number][] = [];
    const lost = Object.assign(new Error("no reply"), { code: "unavailable" });
    const outcome = await presses.press(null, "rt-1", async (press, at) => {
      sent.push([press, at]);
      throw lost;
    });
    expect(outcome).toEqual({ kind: "lost", message: "We could not confirm it started. Press again to check: the same press never runs it twice." });
    await presses.press(null, "rt-1", async (press, at) => {
      sent.push([press, at]);
      return { run: { status: "done", at: BOOT, reason: null, job: null } };
    });
    await presses.press(null, "rt-1", async (press, at) => {
      sent.push([press, at]);
      return { run: { status: "done", at: BOOT, reason: null, job: null } };
    });
    // The retry sends the first press's own time, not the time of the second press: the API refuses an id sent with another time.
    expect(sent).toEqual([["p1", 2_000], ["p1", 2_000], ["p2", 3_000]]);
  });

  it("reads the routines again after a lost answer and after a press refused as taken or too old, and after no other refusal", () => {
    expect(pressNeedsReread({ kind: "lost", message: "m" })).toBe(true);
    expect(pressNeedsReread({ kind: "refused", code: "already_pressed", message: "m" })).toBe(true);
    expect(pressNeedsReread({ kind: "refused", code: "press_expired", message: "m" })).toBe(true);
    expect(pressNeedsReread({ kind: "refused", code: "running", message: "m" })).toBe(false);
    expect(pressNeedsReread({ kind: "refused", code: "not_found", message: "m" })).toBe(false);
  });

  it("drops an expired press after its refusal, sends nothing by itself, and makes the next press a new one", async () => {
    let n = 0;
    let clock = 1_000;
    const presses = new RunPresses(() => `p${++n}`, () => (clock += 1_000));
    const sent: [string, number][] = [];
    const lost = Object.assign(new Error("no reply"), { code: "unavailable" });
    await presses.press(null, "rt-1", async (press, at) => {
      sent.push([press, at]);
      throw lost;
    });
    const expired = Object.assign(new Error("This press is too old to start it."), { code: "press_expired" });
    const outcome = await presses.press(null, "rt-1", async (press, at) => {
      sent.push([press, at]);
      throw expired;
    });
    expect(outcome).toEqual({ kind: "refused", code: "press_expired", message: "This press is too old to start it." });
    expect(sent).toEqual([["p1", 2_000], ["p1", 2_000]]);
    await presses.press(null, "rt-1", async (press, at) => {
      sent.push([press, at]);
      return { run: { status: "done", at: BOOT, reason: null, job: null } };
    });
    expect(sent).toEqual([["p1", 2_000], ["p1", 2_000], ["p2", 3_000]]);
  });

  it("in Practice: the same press is one run, a routine that sends puts its ask in Needs you, and a paused one is refused with nothing run", async () => {
    const rt = await demo();
    const { shop } = await rt.request("routine.list", {});
    const asks: unknown[] = [];
    rt.onAny((ev) => {
      if ((ev as { event?: string }).event === "approval.request") asks.push(ev);
    });
    const { routine } = await rt.request("routine.create", { shop, name: "Every day post the menu", action: "send", trigger: { kind: "daily", at: "09:00" } });
    const jobsBefore = (await rt.request("jobs.list", {})).jobs.length;
    const first = await rt.request("routine.run", { shop, routine: routine.id, press: "press-1", pressedAt: PRESSED });
    const again = await rt.request("routine.run", { shop, routine: routine.id, press: "press-1", pressedAt: PRESSED });
    expect(again).toEqual(first);
    expect((await rt.request("jobs.list", {})).jobs.length).toBe(jobsBefore + 1);
    // The run's send waits for the owner: one ask, and the job stays proposed until it is answered.
    expect(asks).toHaveLength(1);
    expect(asks[0]).toMatchObject({ command: "From a routine: Every day post the menu" });
    expect(await rt.request("jobs.get", { job: first.run.job! })).toMatchObject({ stage: "proposed" });
    expect((await rt.request("routine.list", {})).routines.find((r) => r.id === routine.id)?.lastRun).toEqual(first.run);

    await rt.request("routine.pause", { shop, routine: routine.id });
    await expect(rt.request("routine.run", { shop, routine: routine.id, press: "press-2", pressedAt: PRESSED })).rejects.toMatchObject({ code: "routine_paused", message: "Not started: the routine is off." });
    expect((await rt.request("jobs.list", {})).jobs.length).toBe(jobsBefore + 1);
  });

  it("in Practice: the same press id on another routine starts its own run", async () => {
    const rt = await demo();
    const { shop } = await rt.request("routine.list", {});
    const one = (await rt.request("routine.create", { shop, name: "Morning summary", action: "brief", trigger: { kind: "daily", at: "08:00" } })).routine;
    const two = (await rt.request("routine.create", { shop, name: "Evening summary", action: "brief", trigger: { kind: "daily", at: "18:00" } })).routine;
    const a = await rt.request("routine.run", { shop, routine: one.id, press: "shared", pressedAt: PRESSED });
    const b = await rt.request("routine.run", { shop, routine: two.id, press: "shared", pressedAt: PRESSED });
    expect(b.run.job).not.toBe(a.run.job);
  });

  it("in Practice: a brief only drafts, and asks nothing", async () => {
    const rt = await demo();
    const { shop } = await rt.request("routine.list", {});
    const asks: unknown[] = [];
    rt.onAny((ev) => {
      if ((ev as { event?: string }).event === "approval.request") asks.push(ev);
    });
    const { routine } = await rt.request("routine.create", { shop, name: "Morning summary", action: "brief", trigger: { kind: "daily", at: "08:00" } });
    const { run } = await rt.request("routine.run", { shop, routine: routine.id, press: "press-3", pressedAt: PRESSED });
    expect(run).toMatchObject({ status: "done", reason: null });
    expect(await rt.request("jobs.get", { job: run.job! })).toMatchObject({ stage: "drafted" });
    expect(asks).toEqual([]);
  });
});

describe("the retry messages of a refused press (CodeRabbit on #1014, #1020)", () => {
  afterEach(() => setLang("en"));
  // The exact words of each: the press's outcome is unknown, the card's last run cannot confirm it, and a second press is conditional.
  const said = {
    en: {
      alreadyPressed: "This run request was already used, but we could not confirm what happened. The latest run shown here may be from a later request. Check it before running again.",
      expired: "This run request is too old to start the routine. An earlier request may already have started it, and the latest run shown here may be from a later request. Check before running it again.",
      tooMany: "This routine could not start because it was started too many times in the last hour. Try again later.",
    },
    ja: {
      alreadyPressed: "この実行リクエストはすでに使われていますが、結果を確認できません。ここに表示されている最新の実行は、後から送られたリクエストのものかもしれません。もう一度実行する前に確認してください。",
      expired: "この実行リクエストは古すぎて、ルーティンを開始できません。前のリクエストですでに開始されている可能性があり、ここに表示されている最新の実行は、後から送られたリクエストのものかもしれません。もう一度実行する前に確認してください。",
      tooMany: "直近1時間に開始された回数が多すぎるため、ルーティンを開始できませんでした。しばらくしてからお試しください。",
    },
    ko: {
      alreadyPressed: "이 실행 요청은 이미 처리됐지만 결과를 확인할 수 없어요. 여기에 보이는 최신 실행은 나중에 보낸 요청의 결과일 수 있어요. 다시 실행하기 전에 확인해 주세요.",
      expired: "이 실행 요청은 너무 오래되어 루틴을 시작할 수 없어요. 이전 요청이 이미 시작했을 수 있고, 여기에 보이는 최신 실행은 나중 요청의 결과일 수 있어요. 다시 실행하기 전에 확인해 주세요.",
      tooMany: "지난 1시간 동안 너무 많이 시작되어 루틴을 시작하지 못했어요. 나중에 다시 시도해 주세요.",
    },
    zh: {
      alreadyPressed: "这次运行请求已被使用，但我们无法确认结果。这里显示的最近一次运行可能来自之后的请求。再次运行前请先查看。",
      expired: "这次运行请求已过期，无法启动定时任务。之前的请求可能已经启动了它，这里显示的最近一次运行也可能来自之后的请求。再次运行前请先查看。",
      tooMany: "此定时任务在过去一小时内启动次数过多，这次没有启动。请稍后再试。",
    },
  } as const;
  it.each(["en", "ja", "ko", "zh"] as const)("say what is unknown and when to press again, and do not send a person to a run history the card does not show (%s)", (lang) => {
    setLang(lang);
    expect(t("routines.run.alreadyPressed")).toBe(said[lang].alreadyPressed);
    expect(t("routines.run.expired")).toBe(said[lang].expired);
    expect(t("routines.run.tooMany")).toBe(said[lang].tooMany);
    // The card shows only the newest run, so words that name "run history" or "the routine's runs" lead nowhere.
    const banned = /run history|routine's runs|実行履歴|실행 기록|运行记录/;
    for (const key of ["routines.run.alreadyPressed", "routines.run.expired"] as const) expect(t(key)).not.toMatch(banned);
  });
});

describe("one request per Enter (item 237t2)", () => {
  it("makes one id per Enter, sends nothing for a second Enter while the first is on its way, and a new one after", async () => {
    let n = 0;
    const reads = new WordsReads(() => `enter-${String(++n).padStart(16, "0")}`);
    const sent: string[] = [];
    const first = deferred<string>();
    const pending = reads.read("shop-a", (request) => (sent.push(request), first.promise));
    expect(await reads.read("shop-a", (request) => (sent.push(request), Promise.resolve("again")))).toBe("busy");
    first.resolve("card");
    expect(await pending).toEqual({ ok: true, value: "card" });
    expect(sent).toEqual(["enter-0000000000000001"]);
    // The owner's next Enter is a new request, a lost answer before it included: nothing is asked again by itself.
    await reads.read("shop-a", (request) => (sent.push(request), Promise.reject(new Error("lost"))));
    await reads.read("shop-a", (request) => (sent.push(request), Promise.resolve("card")));
    expect(sent).toEqual(["enter-0000000000000001", "enter-0000000000000002", "enter-0000000000000003"]);
  });

  it("keys the read by workspace: one on its way in one leaves the other free", async () => {
    const reads = new WordsReads(() => crypto.randomUUID());
    const held = deferred<string>();
    void reads.read("shop-a", () => held.promise);
    expect(await reads.read("shop-b", () => Promise.resolve("b"))).toEqual({ ok: true, value: "b" });
    held.resolve("a");
  });

  it("drops an answer that lands after a reset, as a workspace switch, sign-out or leaving the page makes one", async () => {
    const reads = new WordsReads(() => crypto.randomUUID());
    const late = deferred<string>();
    const pending = reads.read("shop-a", () => late.promise);
    reads.reset();
    // A read after the reset goes at once, and the old one's late answer is dropped, never applied.
    const fresh = deferred<string>();
    const next = reads.read("shop-a", () => fresh.promise);
    late.resolve("old card");
    expect(await pending).toBe("dropped");
    fresh.resolve("new card");
    expect(await next).toEqual({ ok: true, value: "new card" });
  });
});
