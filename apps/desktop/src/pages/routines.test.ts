// The routines half of Customize, as rules without a page: how a routine's next run is said, which kinds of work the New
// routine form offers and what it builds from what the owner chose, how the form moves, and how a refusal reaches the owner.
// What a routine is, when it runs and that one which replies or sends always asks first are @manut/routine-rules' rules,
// which the runtime applies; the form asks the package itself, so it can never disagree with the runtime.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRoutine, type ActionKind } from "@manut/routine-rules";
import { LANGS, setLang, t } from "../i18n";
import { pinComputerZone } from "../lib/zone";
import { MockHost, MockRuntime } from "../runtime/mock";
import { mergeRecentRuns, type RoutineRow } from "../runtime/routines";
import {
  FORM_ACTIONS,
  FORM_START,
  FORM_WHENS,
  formAsksFirst,
  formParams,
  formProblem,
  formTrigger,
  nameLine,
  nightWindow,
  nextLine,
  offReasonLine,
  previewOf,
  whenLine,
  problemText,
  refusalText,
  ROUTINES_START,
  routineCallsFor,
  routineDo,
  routineStep,
  routinesReduce,
  withRoutine,
  type RoutineCalls,
  type RoutineForm,
  type RoutinesUi,
} from "./routines";

/** Seconds at `h:min` in Bangkok (UTC+7, no daylight saving) on a day of November 2026. */
const bkk = (day: number, h: number, min = 0) => Date.UTC(2026, 10, day, h - 7, min) / 1000;
/** Sunday 22 November 2026, 10:00 in Bangkok. */
const NOW = bkk(22, 10) * 1000;

const row = (over: Partial<RoutineRow> = {}): RoutineRow => ({
  id: "r1",
  name: "Morning brief",
  when: "Every day at 08:00",
  action: "brief",
  asksFirst: false,
  enabled: true,
  next: bkk(23, 8),
  timeZone: "Asia/Bangkok",
  removable: true,
  nightReplies: null,
  nightRepliesAllowable: false,
  nightWindow: null,
  allowanceOffer: false,
  ...over,
});

beforeEach(() => setLang("en"));
afterEach(() => setLang("en"));

describe("whose clock a routine's time is on", () => {
  afterEach(() => pinComputerZone("Asia/Bangkok"));

  it("adds nothing when the computer is in the routine's zone, or on its clock under another name", () => {
    expect(whenLine(row(), NOW)).toBe("Every day at 08:00");
    expect(nextLine(row(), NOW)).toBe("Next: Monday 08:00");
    pinComputerZone("Asia/Ho_Chi_Minh");
    expect(whenLine(row(), NOW)).toBe("Every day at 08:00");
    expect(nextLine(row(), NOW)).toBe("Next: Monday 08:00");
  });

  it("names the zone after the time and after the next run when the computer is elsewhere", () => {
    pinComputerZone("Europe/London");
    expect(whenLine(row(), NOW)).toBe("Every day at 08:00 (Bangkok time)");
    // The next run stays on the routine's own calendar (Monday 08:00 there is Sunday 01:00 in London), and says so.
    expect(nextLine(row(), NOW)).toBe("Next: Monday 08:00 (Bangkok time)");
  });

  it("keeps the routine's own day when that is the other side of midnight from the computer's", () => {
    pinComputerZone("America/Los_Angeles");
    const tomorrowThere = row({ next: bkk(23, 6), timeZone: "Asia/Bangkok" });
    // 06:00 Monday in Bangkok is Sunday 15:00 in Los Angeles: the line says Monday and Bangkok, never Today.
    expect(nextLine(tomorrowThere, NOW)).toBe("Next: Monday 06:00 (Bangkok time)");
  });

  it("says nothing of a zone for words that name no clock time", () => {
    pinComputerZone("Europe/London");
    expect(whenLine(row({ when: "When stock drops under 5", next: null }), NOW)).toBe("When stock drops under 5");
    expect(whenLine(row({ when: t("rt.whenUnknown") }), NOW)).toBe(t("rt.whenUnknown"));
  });

  it("names an offset zone by its offset", () => {
    pinComputerZone("Asia/Bangkok");
    const india = row({ timeZone: "+05:30", next: Date.UTC(2026, 10, 23, 3, 30) / 1000 });
    expect(whenLine(india, NOW)).toBe("Every day at 08:00 (GMT+5:30)");
    expect(nextLine(india, NOW)).toBe("Next: Monday 09:00 (GMT+5:30)");
  });

  it("says the zone in each language", () => {
    pinComputerZone("Europe/London");
    for (const lang of LANGS) {
      setLang(lang);
      expect(whenLine(row({ when: "08:00" }), NOW), lang).toContain("Bangkok");
    }
  });
});

describe("when a routine next runs, said quietly", () => {
  const next = (over: Partial<RoutineRow>, now = NOW) => nextLine(row(over), now);

  it("says a run later today, Today, and the time on the 24-hour clock", () => {
    expect(next({ next: bkk(22, 21) })).toBe("Next: Today 21:00");
  });

  it("says a run in the coming days by the day's name: Next: Monday 08:00", () => {
    expect(next({ next: bkk(23, 8) })).toBe("Next: Monday 08:00");
    expect(next({ next: bkk(28, 8) })).toBe("Next: Saturday 08:00");
  });

  it("says a run a week or more away by its date, so that a weekday never means two different days", () => {
    expect(next({ next: bkk(29, 10) })).toBe("Next: 29 November 10:00");
    expect(next({ next: bkk(30, 18) })).toBe("Next: 30 November 18:00");
  });

  it("adds the year when the run is in another year", () => {
    expect(next({ next: Date.UTC(2027, 0, 15, 2, 0) / 1000 })).toBe("Next: 15 January 2027 09:00");
  });

  it("counts the day in the routine's own zone, not the computer's", () => {
    // 03:00 on Monday in Bangkok is still Sunday evening in UTC.
    const now = Date.UTC(2026, 10, 22, 20, 0);
    expect(next({ next: bkk(23, 8) }, now)).toBe("Next: Today 08:00");
    expect(next({ next: Date.UTC(2026, 10, 23, 1, 0) / 1000, timeZone: "UTC" }, now)).toBe("Next: Monday 01:00 (UTC)");
  });

  it("says nothing for a routine that is off, for an event that has no next run, or for one the runtime cannot time", () => {
    expect(next({ enabled: false })).toBeNull();
    expect(next({ next: null })).toBeNull();
    expect(next({ enabled: false, next: null })).toBeNull();
  });

  it("says nothing for a run that has already gone by, as a read kept from earlier can hold, and still says one that is now", () => {
    // A kept read of the shop can be days old, and the run it named has passed: "Next: Friday 08:30" would name a day that is over.
    expect(next({ next: bkk(22, 9) })).toBeNull();
    expect(next({ next: bkk(20, 8) })).toBeNull();
    expect(next({ next: bkk(22, 10) })).toBe("Next: Today 10:00");
  });

  it("does not stop at a time zone it cannot read, and still says the time", () => {
    for (const timeZone of ["", "Not/AZone"]) expect(next({ timeZone }), timeZone).toMatch(/^Next: .*\d\d:\d\d$/);
  });

  it("says it in each language: its own label, the day in that language's words, and the same clock", () => {
    const days: Record<string, string> = { en: "Monday", th: "วันจันทร์", ko: "월요일", ja: "月曜日", zh: "星期一" };
    for (const l of LANGS) {
      setLang(l);
      const tag = l === "en" ? "en-GB" : l === "zh" ? "zh-CN" : l;
      const clock = new Intl.DateTimeFormat(tag, { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(bkk(23, 8) * 1000));
      const said = next({ next: bkk(23, 8) });
      expect(said, l).toBe(t("routines.next", { when: `${days[l]} ${clock}` }));
      expect(said, l).toContain("08:00");
    }
  });
});

describe("a routine's name, and that it asks first", () => {
  it("adds Asks first. to a routine that always asks: Send the books to FlowAccount. Asks first.", () => {
    expect(nameLine(row({ name: "Send the books to FlowAccount", asksFirst: true }))).toBe("Send the books to FlowAccount. Asks first.");
  });

  it("says only the name for a routine that does not ask first", () => {
    expect(nameLine(row({ name: "Morning brief", asksFirst: false }))).toBe("Morning brief");
  });

  it("says nothing either way when the runtime cannot say whether it asks, rather than a claim that it does not", () => {
    expect(nameLine(row({ name: "Morning brief", asksFirst: null }))).toBe("Morning brief");
    expect(nameLine(row({ name: "Morning brief", asksFirst: null }))).not.toMatch(/ask/i);
  });

  it("does not double a full stop the name already ends with", () => {
    expect(nameLine(row({ name: "Answer order-status questions.", asksFirst: true }))).toBe("Answer order-status questions. Asks first.");
    expect(nameLine(row({ name: "Answer questions...", asksFirst: true }))).toBe("Answer questions. Asks first.");
  });

  it("says it in every language", () => {
    for (const l of LANGS) {
      setLang(l);
      const said = nameLine(row({ name: "Send the books", asksFirst: true }));
      expect(said, l).toContain("Send the books");
      expect(said, l).not.toBe("Send the books");
    }
  });
});

describe("the routines after one changes", () => {
  it("puts a routine where it stood, or last when the list did not have it, and leaves the list it was given alone", () => {
    const list = [row({ id: "a" }), row({ id: "b" })];
    expect(withRoutine(list, row({ id: "b", enabled: false })).map((r) => [r.id, r.enabled])).toEqual([["a", true], ["b", false]]);
    expect(withRoutine(list, row({ id: "c" })).map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(list.map((r) => r.id)).toEqual(["a", "b"]);
  });
});

describe("what the New routine form offers", () => {
  it("offers four kinds of work: a brief, a draft, a reply and a send", () => {
    expect([...FORM_ACTIONS]).toEqual(["brief", "draft", "reply", "send"]);
  });

  it("offers no payment, refund or deletion, since payment work is parked and nothing is deleted on a schedule", () => {
    for (const parked of ["pay", "delete", "refund"]) expect(FORM_ACTIONS as readonly string[]).not.toContain(parked);
  });

  it("offers the five times of the canvas: daily, chosen days, monthly, a window and a stock number", () => {
    expect([...FORM_WHENS]).toEqual(["daily", "weekly", "monthly", "window", "stock"]);
  });

  it("starts as a brief every day at 08:00, with no name, so that it cannot be added by accident", () => {
    expect(FORM_START).toMatchObject({ name: "", action: "brief", when: "daily", at: "08:00" });
    expect(formProblem(FORM_START)).toBe("invalid_name");
  });

  it("says in all four languages what each kind and each time is called", () => {
    for (const l of LANGS) {
      setLang(l);
      for (const a of FORM_ACTIONS) expect(t(`routines.kind.${a}` as never).trim(), `${l} ${a}`).not.toBe("");
      for (const w of FORM_WHENS) expect(t(`routines.when.${w}` as never).trim(), `${l} ${w}`).not.toBe("");
    }
  });
});

describe("what the form builds from what the owner chose", () => {
  const form = (over: Partial<RoutineForm>): RoutineForm => ({ ...FORM_START, name: "Remind me", ...over });

  it("builds every day at a time", () => {
    expect(formTrigger(form({ when: "daily", at: "09:30" }))).toEqual({ kind: "daily", at: "09:30" });
  });

  it("builds the chosen days of the week, in order, at a time", () => {
    expect(formTrigger(form({ when: "weekly", weekdays: [4, 1], at: "09:30" }))).toEqual({ kind: "weekly", weekdays: [1, 4], at: "09:30" });
  });

  it("builds a day of the month as a number, or the last day, at a time", () => {
    expect(formTrigger(form({ when: "monthly", day: "15", at: "09:00" }))).toEqual({ kind: "monthly", day: 15, at: "09:00" });
    expect(formTrigger(form({ when: "monthly", day: "last", at: "18:00" }))).toEqual({ kind: "monthly", day: "last", at: "18:00" });
  });

  it("builds a window from one time to another, which may run past midnight", () => {
    expect(formTrigger(form({ when: "window", from: "21:00", to: "08:00" }))).toEqual({ kind: "window", from: "21:00", to: "08:00" });
  });

  it("builds a stock number as a number", () => {
    expect(formTrigger(form({ when: "stock", threshold: "5" }))).toEqual({ kind: "stockBelow", threshold: 5 });
  });

  it("does not keep a field that its kind of time does not use", () => {
    expect(Object.keys(formTrigger(form({ when: "daily", weekdays: [1, 2], day: "3", from: "01:00", threshold: "9" }))).sort()).toEqual(["at", "kind"]);
  });

  it("sends the name, the kind of work and the time, and never says whether to ask first, so the package decides", () => {
    const params = formParams(form({ name: "  Remind me  ", action: "reply" }));
    expect(Object.keys(params).sort()).toEqual(["action", "name", "trigger"]);
    expect(params).toMatchObject({ name: "  Remind me  ", action: "reply" });
  });
});

describe("what is wrong with the form, as the package says it", () => {
  const form = (over: Partial<RoutineForm>): RoutineForm => ({ ...FORM_START, name: "Remind me", ...over });

  it("finds nothing wrong with a form that says what, when and at what time", () => {
    expect(formProblem(form({}))).toBeNull();
    for (const when of FORM_WHENS) expect(formProblem(form({ when })), when).toBeNull();
  });

  it("asks for a name of 1 to 80 characters", () => {
    expect(formProblem(form({ name: "   " }))).toBe("invalid_name");
    expect(formProblem(form({ name: "x".repeat(81) }))).toBe("invalid_name");
    expect(formProblem(form({ name: "x".repeat(80) }))).toBeNull();
  });

  it("asks for at least one day of the week", () => {
    expect(formProblem(form({ when: "weekly", weekdays: [] }))).toBe("invalid_weekdays");
  });

  it("asks for a time written HH:MM, such as an empty time field would not give", () => {
    expect(formProblem(form({ when: "daily", at: "" }))).toBe("invalid_time");
    expect(formProblem(form({ when: "window", from: "", to: "08:00" }))).toBe("invalid_time");
  });

  it("asks for a window that starts and ends at different times", () => {
    expect(formProblem(form({ when: "window", from: "09:00", to: "09:00" }))).toBe("invalid_window");
  });

  it("asks for a stock number that is a whole number from 1", () => {
    for (const threshold of ["", "0", "2.5", "abc", "-3"]) expect(formProblem(form({ when: "stock", threshold })), JSON.stringify(threshold)).toBe("invalid_threshold");
    expect(formProblem(form({ when: "stock", threshold: "1" }))).toBeNull();
  });

  it("ignores what a kind of time that was not chosen holds, so an old entry cannot block the form", () => {
    expect(formProblem(form({ when: "daily", weekdays: [], threshold: "abc", from: "", to: "" }))).toBeNull();
  });

  it("says each thing that can be wrong in every language, and anything else in general words", () => {
    for (const l of LANGS) {
      setLang(l);
      for (const reason of ["invalid_name", "invalid_weekdays", "invalid_time", "invalid_window", "invalid_threshold", "invalid_day"] as const) {
        expect(problemText(reason).trim(), `${l} ${reason}`).not.toBe("");
      }
      expect(problemText("invalid_trigger").trim(), l).not.toBe("");
      expect(problemText("invalid_name"), l).not.toBe(problemText("invalid_weekdays"));
    }
  });
});

describe("the asks-first rule in the form", () => {
  const form = (action: ActionKind): RoutineForm => ({ ...FORM_START, name: "Remind me", action: action as RoutineForm["action"] });

  it("shows Asks first for a routine that replies or sends, and not for a brief or a draft", () => {
    expect(formAsksFirst(form("reply"))).toBe(true);
    expect(formAsksFirst(form("send"))).toBe(true);
    expect(formAsksFirst(form("brief"))).toBe(false);
    expect(formAsksFirst(form("draft"))).toBe(false);
  });

  it("agrees, for every kind the form offers, with what the package makes of the same routine", () => {
    for (const action of FORM_ACTIONS) {
      const f = form(action);
      const made = createRoutine({ id: "preview", ...formParams(f) });
      expect(made.ok, action).toBe(true);
      if (made.ok) expect(formAsksFirst(f), action).toBe(made.routine.asksFirst);
    }
  });

  it("says so in every language", () => {
    for (const l of LANGS) {
      setLang(l);
      expect(t("routines.form.asks").trim(), l).not.toBe("");
      expect(t("routines.asksFirst").trim(), l).not.toBe("");
    }
  });
});

describe("how the form and the switches move", () => {
  const start = ROUTINES_START;
  const act = (s: RoutinesUi, ...as: Parameters<typeof routinesReduce>[1][]) => as.reduce(routinesReduce, s);

  it("starts with the form closed and nothing on its way", () => {
    expect(start).toEqual({ form: null, problem: null, saving: false, switching: null, ask: null, removing: null, night: null, open: null, error: null });
  });

  it("opens the form as a fresh one each time, and closes it", () => {
    const open = act(start, { type: "open" });
    expect(open.form).toEqual(FORM_START);
    const edited = act(open, { type: "set", patch: { name: "Remind me" } }, { type: "close" }, { type: "open" });
    expect(edited.form).toEqual(FORM_START);
    expect(act(open, { type: "close" }).form).toBeNull();
  });

  it("never lets one form change the next one's starting point", () => {
    const open = act(start, { type: "open" }, { type: "weekday", day: 3 });
    expect(FORM_START.weekdays).toEqual([1]);
    expect(open.form?.weekdays).toEqual([1, 3]);
  });

  it("follows what the owner chooses and types, and forgets an old complaint as it does", () => {
    const s = act(start, { type: "open" }, { type: "problem", reason: "invalid_name" }, { type: "set", patch: { name: "R" } });
    expect(s.form?.name).toBe("R");
    expect(s.problem).toBeNull();
  });

  it("switches a day of the week on and off, keeping the days in order", () => {
    const s = act(start, { type: "open" }, { type: "set", patch: { when: "weekly", weekdays: [] } }, { type: "weekday", day: 4 }, { type: "weekday", day: 1 }, { type: "weekday", day: 0 });
    expect(s.form?.weekdays).toEqual([0, 1, 4]);
    expect(act(s, { type: "weekday", day: 1 }).form?.weekdays).toEqual([0, 4]);
  });

  it("keeps the form's complaint until the owner changes something", () => {
    const s = act(start, { type: "open" }, { type: "problem", reason: "invalid_name" });
    expect(s.problem).toBe("invalid_name");
  });

  it("closes the form once the routine is added, and keeps it, with the reason, when the runtime would not", () => {
    const saving = act(start, { type: "open" }, { type: "set", patch: { name: "R" } }, { type: "begin", what: "save" });
    expect(saving.saving).toBe(true);
    expect(act(saving, { type: "done", what: "save" })).toEqual(start);
    const refused = act(saving, { type: "failed", message: "Not yet: Connected mode only reads for now." });
    expect(refused.saving).toBe(false);
    expect(refused.form?.name).toBe("R");
    expect(refused.error).toBe("Not yet: Connected mode only reads for now.");
  });

  it("holds the form while it is being saved, so a routine is not added twice", () => {
    const saving = act(start, { type: "open" }, { type: "begin", what: "save" });
    expect(act(saving, { type: "close" })).toBe(saving);
    expect(act(saving, { type: "open" })).toBe(saving);
    expect(act(saving, { type: "set", patch: { name: "late" } })).toBe(saving);
    expect(act(saving, { type: "begin", what: "save" })).toBe(saving);
  });

  it("marks one switch as on its way, ends it, and says why a switch did not go", () => {
    const busy = act(start, { type: "begin", what: "switch", routine: "r1" });
    expect(busy.switching).toBe("r1");
    expect(act(busy, { type: "begin", what: "switch", routine: "r2" })).toBe(busy);
    expect(act(busy, { type: "done", what: "switch" })).toEqual(start);
    expect(act(busy, { type: "failed", message: "no" })).toEqual({ ...start, error: "no" });
  });

  it("forgets the last complaint when the owner tries again", () => {
    const failed = act(start, { type: "begin", what: "switch", routine: "r1" }, { type: "failed", message: "no" });
    expect(act(failed, { type: "begin", what: "switch", routine: "r1" }).error).toBeNull();
    expect(act(failed, { type: "open" }).error).toBeNull();
  });
});

describe("turning a call into words the page can show", () => {
  it("passes an answer through, and shows a refusal in the runtime's own words", async () => {
    expect(await routineStep(async () => 7)).toEqual({ ok: true, value: 7 });
    expect(
      await routineStep(async () => {
        throw { code: "not_yet", message: "Not yet: Connected mode only reads for now." };
      }),
    ).toEqual({ ok: false, code: "not_yet", message: "Not yet: Connected mode only reads for now." });
    expect(
      await routineStep(async () => {
        throw new Error("the socket closed");
      }),
    ).toEqual({ ok: false, code: "internal", message: "the socket closed" });
  });
});

describe("an action the owner takes, applied to the routines the page shows", () => {
  /** The demo runtime, as the store's own actions reach it, with its clock pinned to Sunday 22 November, 10:00 in Bangkok. */
  async function demo(): Promise<{ calls: RoutineCalls; rows: RoutineRow[] }> {
    const rt = new MockRuntime(new MockHost({ now: () => NOW / 1000 }));
    await rt.connect();
    const listed = await rt.request("routine.list", {});
    // the page's calls are the store's actions bound to the shop the list was read for (`routineCallsFor`)
    const calls = routineCallsFor(
      {
        routineCreate: (shop, params) => rt.request("routine.create", { shop, ...params }),
        routinePause: (shop, routine) => rt.request("routine.pause", { shop, routine }),
        routineResume: (shop, routine) => rt.request("routine.resume", { shop, routine }),
        routineRemove: (shop, routine) => rt.request("routine.remove", { shop, routine }),
        routineAllowNightReplies: (shop, routine) => rt.request("routine.allowNightReplies", { shop, routine }),
        routineStopNightReplies: (shop, routine) => rt.request("routine.stopNightReplies", { shop, routine }),
      },
      listed.shop,
    );
    return { calls, rows: listed.routines };
  }
  const refuses = (code: string, message: string): RoutineCalls => {
    const no = async (): Promise<never> => {
      throw { code, message };
    };
    return { routineCreate: no, routinePause: no, routineResume: no, routineRemove: no, routineAllowNightReplies: no, routineStopNightReplies: no };
  };
  const filled = (over: Partial<RoutineForm> = {}): RoutineForm => ({ ...FORM_START, name: "Remind me about parcels", ...over });

  it("adds the routine the form describes at the end of the list, and ends the form", async () => {
    const { calls, rows } = await demo();
    const step = await routineDo(calls, rows, { what: "save", form: filled({ when: "weekly", weekdays: [1, 4], at: "09:30" }) });
    expect(step.rows.map((r) => r.name)).toEqual([...rows.map((r) => r.name), "Remind me about parcels"]);
    expect(step.rows.at(-1)).toMatchObject({ when: "Every Monday and Thursday at 09:30", enabled: true, asksFirst: false });
    expect(step.action).toEqual({ type: "done", what: "save" });
  });

  it("adds a routine that replies or sends with Asks first, which the runtime and the package decide, not the form", async () => {
    const { calls, rows } = await demo();
    for (const action of ["reply", "send"] as const) {
      const step = await routineDo(calls, rows, { what: "save", form: filled({ action }) });
      expect(step.rows.at(-1), action).toMatchObject({ action, asksFirst: true });
    }
  });

  it("keeps the list, and says the runtime's own words, when the runtime says not yet", async () => {
    const { rows } = await demo();
    const calls = refuses("not_yet", "Not yet: Connected mode only reads for now.");
    for (const todo of [
      { what: "save", form: filled() },
      { what: "switch", row: rows[0] },
    ] as const) {
      const step = await routineDo(calls, rows, todo);
      expect(step.rows, todo.what).toEqual(rows);
      expect(step.action, todo.what).toEqual({ type: "failed", message: "Not yet: Connected mode only reads for now." });
    }
  });

  it("pauses a routine that is on, where it stands, and resumes one that is off", async () => {
    const { calls, rows } = await demo();
    const paused = await routineDo(calls, rows, { what: "switch", row: rows[0] });
    expect(paused.rows.map((r) => r.id)).toEqual(rows.map((r) => r.id));
    expect(paused.rows[0]).toMatchObject({ id: rows[0].id, enabled: false, next: null });
    expect(paused.rows.slice(1)).toEqual(rows.slice(1));
    expect(paused.action).toEqual({ type: "done", what: "switch" });
    const resumed = await routineDo(calls, paused.rows, { what: "switch", row: paused.rows[0] });
    expect(resumed.rows).toEqual(rows);
  });

  it("drops a routine the runtime says is gone, and says so", async () => {
    const { calls, rows } = await demo();
    const ghost: RoutineRow = { ...rows[0], id: "no-such-routine", name: "A routine that is already gone" };
    const step = await routineDo(calls, [...rows, ghost], { what: "switch", row: ghost });
    expect(step.rows).toEqual(rows);
    expect(step.action).toMatchObject({ type: "failed" });
  });

  it("does not change the list it was given", async () => {
    const { calls, rows } = await demo();
    const before = JSON.stringify(rows);
    await routineDo(calls, rows, { what: "switch", row: rows[0] });
    await routineDo(calls, rows, { what: "save", form: filled() });
    expect(JSON.stringify(rows)).toBe(before);
  });
});

describe("removing a routine, as the page asks it", () => {
  const start = ROUTINES_START;
  const act = (s: RoutinesUi, ...as: Parameters<typeof routinesReduce>[1][]) => as.reduce(routinesReduce, s);
  const refuses = (code: string, message: string): RoutineCalls => {
    const no = async (): Promise<never> => {
      throw { code, message };
    };
    return { routineCreate: no, routinePause: no, routineResume: no, routineRemove: no, routineAllowNightReplies: no, routineStopNightReplies: no };
  };

  it("asks in the routine's row first, closes the form for it, and keeps the routine until the owner says yes", () => {
    const form = act(start, { type: "open" });
    const asked = act(form, { type: "remove", routine: "r2" });
    expect(asked).toMatchObject({ ask: "r2", form: null, removing: null, error: null });
    // the safe answer closes the question and nothing else moves
    expect(act(asked, { type: "keep" })).toMatchObject({ ask: null, removing: null });
    // opening the form is another thing to decide: the question goes
    expect(act(asked, { type: "open" })).toMatchObject({ ask: null, form: FORM_START });
  });

  it("puts a removal on its way, ends the question when it is done, and keeps it, with the words, when it was refused", () => {
    const asked = act(start, { type: "remove", routine: "r2" });
    const going = act(asked, { type: "begin", what: "remove", routine: "r2" });
    expect(going).toMatchObject({ ask: "r2", removing: "r2" });
    expect(act(going, { type: "done", what: "remove" })).toEqual(start);
    expect(act(going, { type: "failed", message: "No reply" })).toMatchObject({ ask: "r2", removing: null, error: "No reply" });
  });

  it("holds still while a request is on its way, so a routine is not removed twice and nothing else is asked", () => {
    const going = act(start, { type: "begin", what: "remove", routine: "r2" });
    expect(act(going, { type: "remove", routine: "r3" })).toBe(going);
    expect(act(going, { type: "keep" })).toBe(going);
    expect(act(going, { type: "open" })).toBe(going);
    expect(act(going, { type: "begin", what: "switch", routine: "r3" })).toBe(going);
    const switching = act(start, { type: "begin", what: "switch", routine: "r1" });
    expect(act(switching, { type: "remove", routine: "r2" })).toBe(switching);
    expect(act(switching, { type: "begin", what: "remove", routine: "r2" })).toBe(switching);
  });

  it("forgets everything asked or typed when another shop is shown", () => {
    const busy = act(start, { type: "open" }, { type: "set", patch: { name: "Remind me" } });
    expect(act(busy, { type: "reset" })).toEqual(start);
    expect(act(act(start, { type: "remove", routine: "r2" }), { type: "reset" })).toEqual(start);
  });

  it("removes the routine from the list when the runtime says it went, and reads nothing again", async () => {
    const rows = [row({ id: "r1" }), row({ id: "r2", name: "Weekly" })];
    const removed: string[] = [];
    const calls: RoutineCalls = { ...refuses("x", "x"), routineRemove: async (id, approval) => (removed.push(`${id}:${approval}`), { routine: id }) };
    const step = await routineDo(calls, rows, { what: "remove", row: rows[1], approval: "ask-1" });
    expect(removed).toEqual(["r2:ask-1"]);
    expect(step.rows.map((r) => r.id)).toEqual(["r1"]);
    expect(step.action).toEqual({ type: "done", what: "remove" });
    expect(step.reread).toBe(false);
  });

  it("drops a routine the runtime says is gone, and keeps the list for any other refusal", async () => {
    const rows = [row({ id: "r1" }), row({ id: "r2", name: "Weekly" })];
    const gone = await routineDo(refuses("not_found", "No such routine."), rows, { what: "remove", row: rows[1], approval: "ask-1" });
    expect(gone.rows.map((r) => r.id)).toEqual(["r1"]);
    expect(gone.action).toEqual({ type: "failed", message: t("rt.notFound") });
    const other = await routineDo(refuses("owner_only", "Only Noi can change the team."), rows, { what: "remove", row: rows[1], approval: "ask-1" });
    expect(other.rows).toEqual(rows);
    expect(other.action).toEqual({ type: "failed", message: "Only Noi can change the team." });
    expect(other.reread).toBe(false);
  });

  it("reads the list again after a change whose end it cannot tell, and never says it was done", async () => {
    const rows = [row({ id: "r1" })];
    for (const todo of [{ what: "remove", row: rows[0], approval: "ask-1" }, { what: "switch", row: rows[0] }, { what: "save", form: { ...FORM_START, name: "Remind me" } }] as const) {
      const step = await routineDo(refuses("unavailable", "No reply from the API. Checking whether it changed."), rows, todo);
      expect(step.rows, todo.what).toEqual(rows);
      expect(step.action, todo.what).toEqual({ type: "failed", message: "No reply from the API. Checking whether it changed." });
      expect(step.reread, todo.what).toBe(true);
    }
  });
});

describe("the calls the page makes name the shop its list was read for", () => {
  it("binds every change to that shop, and none to the shop the switcher shows by the time it is sent", async () => {
    const sent: unknown[][] = [];
    const record = (name: string) => async (...args: unknown[]) => {
      sent.push([name, ...args]);
      return { routine: row(), } as never;
    };
    const calls = routineCallsFor(
      { routineCreate: record("create"), routinePause: record("pause"), routineResume: record("resume"), routineRemove: record("remove"), routineAllowNightReplies: record("allow"), routineStopNightReplies: record("stop") },
      "pilot:shop-a",
    );
    const make = { name: "Remind me", action: "draft", trigger: { kind: "daily", at: "15:00" } } as const;
    await calls.routineCreate(make);
    await calls.routinePause("r1");
    await calls.routineResume("r1");
    await calls.routineRemove("r1", "ask-1");
    expect(sent).toEqual([["create", "pilot:shop-a", make], ["pause", "pilot:shop-a", "r1"], ["resume", "pilot:shop-a", "r1"], ["remove", "pilot:shop-a", "r1", "ask-1"]]);
  });

  it("names no shop for a person who is in none", async () => {
    const sent: unknown[][] = [];
    const calls = routineCallsFor(
      {
        routineCreate: async (...a) => (sent.push(a), { routine: row() }),
        routinePause: async (...a) => (sent.push(a), { routine: row() }),
        routineResume: async (...a) => (sent.push(a), { routine: row() }),
        routineRemove: async (...a) => (sent.push(a), { routine: "r1" }),
        routineAllowNightReplies: async (...a) => (sent.push(a), { routine: row() }),
        routineStopNightReplies: async (...a) => (sent.push(a), { routine: row() }),
      },
      null,
    );
    await calls.routineRemove("r1", "ask-1");
    expect(sent).toEqual([[null, "r1", "ask-1"]]);
  });
});

describe("what the page says when the runtime refuses a routine", () => {
  beforeEach(() => setLang("en"));

  it("says how many routines the team keeps, and that a routine is gone, in the page's words", () => {
    expect(refusalText("full", "The team already has 50 routines.")).toBe("Your team already has 50 routines, the most it keeps. Remove one first.");
    expect(refusalText("not_found", "No such routine.")).toBe(t("rt.notFound"));
  });

  it("says each refusal a new routine can get, from the package and from the API, in words of its own", () => {
    const codes = ["invalid_name", "invalid_action", "invalid_trigger", "invalid_time_zone", "invalid_weekdays", "invalid_time", "invalid_day", "invalid_window", "invalid_threshold", "must_ask_first", "unknown_member", "wrong_member"];
    for (const code of codes) {
      expect(refusalText(code, "fallback"), code).not.toBe("fallback");
      for (const l of LANGS) {
        setLang(l);
        expect(refusalText(code, "fallback").trim(), `${l} ${code}`).not.toBe("");
      }
    }
    setLang("en");
    // a call that went wrong, not a form, is general words; any other refusal is the runtime's own
    expect(refusalText("invalid_request", "The call went wrong.")).toBe("The call went wrong.");
    expect(refusalText("owner_only", "Only Noi can change the team.")).toBe("Only Noi can change the team.");
  });

  it("says the words it adds in every language, none empty and none the same as English's untranslated", () => {
    for (const l of LANGS)
      for (const k of ["routines.remove", "routines.removeAsk", "routines.removeYes", "routines.keep", "routines.err.noShop", "routines.err.full", "routines.problem.action", "routines.problem.trigger", "routines.problem.zone", "routines.problem.mustAsk", "routines.problem.member", "routines.form.stockNote"] as const) {
        expect(t(k, { max: 50 }, l).trim(), `${l} ${k}`).not.toBe("");
        if (l !== "en") expect(t(k, { max: 50 }, l), `${l} ${k}`).not.toBe(t(k, { max: 50 }, "en"));
      }
  });
});

describe("night replies, as the page asks them and as the runtime answers", () => {
  const act = (s: RoutinesUi, ...as: Parameters<typeof routinesReduce>[1][]) => as.reduce(routinesReduce, s);
  async function demo(): Promise<{ calls: RoutineCalls; rows: RoutineRow[] }> {
    const rt = new MockRuntime(new MockHost({ now: () => NOW / 1000 }));
    await rt.connect();
    const listed = await rt.request("routine.list", {});
    const calls = routineCallsFor(
      {
        routineCreate: (shop, params) => rt.request("routine.create", { shop, ...params }),
        routinePause: (shop, routine) => rt.request("routine.pause", { shop, routine }),
        routineResume: (shop, routine) => rt.request("routine.resume", { shop, routine }),
        routineRemove: (shop, routine) => rt.request("routine.remove", { shop, routine }),
        routineAllowNightReplies: (shop, routine) => rt.request("routine.allowNightReplies", { shop, routine }),
        routineStopNightReplies: (shop, routine) => rt.request("routine.stopNightReplies", { shop, routine }),
      },
      listed.shop,
    );
    return { calls, rows: listed.routines };
  }
  const nightRow = (rows: RoutineRow[]) => rows.find((r) => r.id === "night-replies") as RoutineRow;

  it("asks in the card first, closes the form and the Remove question for it, and leaves it off until the owner says Turn on", () => {
    const open = act(ROUTINES_START, { type: "open" });
    const asked = act(open, { type: "nightAsk", routine: "night-replies" });
    expect(asked).toMatchObject({ night: "night-replies", form: null, ask: null });
    expect(act(asked, { type: "remove", routine: "r1" })).toMatchObject({ night: null, ask: "r1" });
    expect(act(asked, { type: "nightKeep" })).toMatchObject({ night: null });
    expect(act(ROUTINES_START, { type: "nightAsk", routine: "night-replies" }, { type: "reset" })).toEqual(ROUTINES_START);
  });

  it("a late handoff offer opens the confirm on a quiet page but never discards a draft, a Remove question or another confirm", () => {
    expect(act(ROUTINES_START, { type: "nightOffer", routine: "night-replies" })).toMatchObject({ night: "night-replies" });
    const drafting = act(ROUTINES_START, { type: "open" }, { type: "set", patch: { name: "Weekly stock" } });
    expect(act(drafting, { type: "nightOffer", routine: "night-replies" })).toEqual(drafting);
    const removing = act(ROUTINES_START, { type: "remove", routine: "r1" });
    expect(act(removing, { type: "nightOffer", routine: "night-replies" })).toEqual(removing);
    const asked = act(ROUTINES_START, { type: "nightAsk", routine: "other" });
    expect(act(asked, { type: "nightOffer", routine: "night-replies" })).toEqual(asked);
  });

  it("holds still while a request is on its way, and a refusal keeps the confirm open with its words", () => {
    const going = act(ROUTINES_START, { type: "nightAsk", routine: "night-replies" }, { type: "begin", what: "night", routine: "night-replies" });
    expect(going).toMatchObject({ switching: "night-replies", night: "night-replies" });
    expect(act(going, { type: "nightKeep" })).toEqual(going);
    expect(act(going, { type: "nightAsk", routine: "other" })).toEqual(going);
    const refused = act(going, { type: "failed", message: "Not now." });
    expect(refused).toMatchObject({ switching: null, night: "night-replies", error: "Not now." });
    expect(act(going, { type: "done", what: "night" })).toMatchObject({ switching: null, night: null, error: null });
  });

  it("turns it on and off through the runtime, putting the answer in the routine's place", async () => {
    const { calls, rows } = await demo();
    const on = await routineDo(calls, rows, { what: "night", row: nightRow(rows), on: true });
    expect(on.action).toEqual({ type: "done", what: "night" });
    expect(on.reread).toBe(false);
    expect(nightRow(on.rows).nightReplies).toMatchObject({ from: "21:00", to: "08:00" });
    expect(on.rows.map((r) => r.id)).toEqual(rows.map((r) => r.id));
    const off = await routineDo(calls, on.rows, { what: "night", row: nightRow(on.rows), on: false });
    expect(nightRow(off.rows).nightReplies).toBeNull();
  });

  it("keeps the routine as it was and says the runtime's words when it refuses, and drops one the runtime says is gone", async () => {
    const { calls, rows } = await demo();
    const brief = rows[0];
    const refused = await routineDo(calls, rows, { what: "night", row: brief, on: true });
    expect(refused.rows).toEqual(rows);
    expect(refused.action).toMatchObject({ type: "failed" });
    const gone = await routineDo(calls, rows, { what: "night", row: { ...brief, id: "no-such" }, on: true });
    expect(gone.rows).toEqual(rows);
    const goneUi = await routineDo(refuses("not_found", "x"), rows, { what: "night", row: brief, on: false });
    expect(goneUi.rows.map((r) => r.id)).not.toContain(brief.id);
  });

  const refuses = (code: string, message: string): RoutineCalls => {
    const no = async (): Promise<never> => {
      throw { code, message };
    };
    return { routineCreate: no, routinePause: no, routineResume: no, routineRemove: no, routineAllowNightReplies: no, routineStopNightReplies: no };
  };

  it("says the night from the agreed window when it is on, and from the routine's own when it is off, and none when it has neither", () => {
    const base = row();
    expect(nightWindow({ nightReplies: null, nightWindow: { from: "21:00", to: "08:00" } })).toEqual({ from: "21:00", to: "08:00" });
    expect(nightWindow({ nightReplies: { from: "22:00", to: "07:00", timeZone: "Asia/Bangkok", since: 1 }, nightWindow: { from: "21:00", to: "08:00" } })).toEqual({ from: "22:00", to: "07:00" });
    expect(nightWindow(base)).toBeNull();
  });
});

describe("item 365: opening a routine, paused with everyone, and off reason", () => {
  it("toggles an opened routine, clears it on workspace reset, and clears it when removed", () => {
    const opened = routinesReduce(ROUTINES_START, { type: "toggleOpen", routine: "r1" });
    expect(opened.open).toBe("r1");
    expect(routinesReduce(opened, { type: "toggleOpen", routine: "r1" }).open).toBeNull();
    expect(routinesReduce(opened, { type: "toggleOpen", routine: "r2" }).open).toBe("r2");
    expect(routinesReduce(opened, { type: "reset" }).open).toBeNull();
    const removing = routinesReduce(opened, { type: "begin", what: "remove", routine: "r1" });
    expect(routinesReduce(removing, { type: "done", what: "remove" }).open).toBeNull();
  });

  it("hides Next when a routine is paused with everyone", () => {
    expect(nextLine({ next: NOW / 1000 + 3600, enabled: true, pausedWithEveryone: true, timeZone: "Asia/Bangkok" }, NOW)).toBeNull();
    expect(nextLine({ next: NOW / 1000 + 3600, enabled: true, pausedWithEveryone: false, timeZone: "Asia/Bangkok" }, NOW)).toContain("Next:");
  });

  it("names the removed member in offReasonLine, honours custom names, and falls back when unknown", () => {
    expect(offReasonLine({ enabled: false, pausedReason: "member_removed", member: "ton" })).toBe("Off: Ton was removed from the team");
    expect(offReasonLine({ enabled: false, pausedReason: "member_removed", member: "ton" }, { ton: "P'Ton" })).toBe("Off: P'Ton was removed from the team");
    expect(offReasonLine({ enabled: false, pausedReason: "member_removed", member: null })).toBe("Off: its team member was removed");
    expect(offReasonLine({ enabled: false, pausedReason: null, member: "ton" })).toBeNull();
    expect(offReasonLine({ enabled: true, pausedReason: "member_removed", member: "ton" })).toBeNull();
  });

  it("maps member_off refusal to the localized member-off explanation", () => {
    expect(refusalText("member_off", "raw")).toBe(t("routines.err.memberOff"));
  });

  it("preserves distinct jobs in mergeRecentRuns when they land in the same second", () => {
    const first = { status: "done" as const, at: 1_000, reason: null, job: "job-a" };
    const second = { status: "done" as const, at: 1_000, reason: null, job: "job-b" };
    expect(mergeRecentRuns([first], second).map((r) => r.job)).toEqual(["job-b", "job-a"]);
    // Same job still dedupes, and a null-job run at the same instant still dedupes.
    expect(mergeRecentRuns([first], { ...first, status: "failed" })).toHaveLength(1);
    expect(mergeRecentRuns([{ status: "running", at: 1_000, reason: null, job: null }], first)).toHaveLength(1);
  });
});

describe("safe draft preview across timezones and honest states (#1126)", () => {
  it("computes the next 3 runs in Asia/Bangkok when the host is America/Los_Angeles at 23:59:30 Bangkok, plus a 22:00-08:00 window", () => {
    try {
      pinComputerZone("America/Los_Angeles");
      // 2026-11-22 23:59:30 Asia/Bangkok == 2026-11-22T16:59:30Z (still 08:59:30 in Los Angeles on 22 Nov).
      const bkk235930 = Date.UTC(2026, 10, 22, 16, 59, 30);
      const daily = previewOf({
        form: { ...FORM_START, name: "Midnight check", action: "brief", when: "daily", at: "00:00" },
        member: "ton",
        timeZone: "Asia/Bangkok",
        nowMs: bkk235930,
        teamPaused: false,
        teamMembers: ["nam", "pim", "ton"],
      });
      expect(daily.state.kind).toBe("ready");
      expect(daily.nextRunMs).toHaveLength(3);
      // First run is 30 seconds away on Bangkok's date (2026-11-23 00:00 Bangkok == 2026-11-22T17:00:00Z).
      expect(daily.nextRunMs[0] - bkk235930).toBe(30_000);
      expect(daily.nextRuns[0]).toContain("23 Nov");
      expect(daily.nextRuns[0]).toContain("00:00");
      expect(daily.nextRuns[0]).toContain("Bangkok time");
      expect(daily.nextRuns[1]).toContain("24 Nov");
      expect(daily.nextRuns[2]).toContain("25 Nov");

      // Night window 22:00-08:00 in Asia/Bangkok at 23:59:30 Bangkok: next 3 window starts are 23, 24, 25 Nov at 22:00 Bangkok.
      const windowPreview = previewOf({
        form: { ...FORM_START, name: "Night replies", action: "reply", when: "window", from: "22:00", to: "08:00" },
        member: "nam",
        timeZone: "Asia/Bangkok",
        nowMs: bkk235930,
        teamPaused: false,
        teamMembers: ["nam", "pim", "ton"],
      });
      expect(windowPreview.state.kind).toBe("ready");
      expect(windowPreview.when).toContain("22:00");
      expect(windowPreview.when).toContain("08:00");
      expect(windowPreview.when).toContain("Bangkok time");
      expect(windowPreview.asksFirst).toBe(true);
      expect(windowPreview.nextRunMs).toHaveLength(3);
      expect(windowPreview.nextRuns[0]).toContain("23 Nov");
      expect(windowPreview.nextRuns[0]).toContain("22:00");
      expect(windowPreview.nextRuns[1]).toContain("24 Nov");
      expect(windowPreview.nextRuns[2]).toContain("25 Nov");
    } finally {
      pinComputerZone("Asia/Bangkok");
    }
  });

  it("returns no run times for paused team, removed member, and stock triggers", () => {
    const base = {
      form: { ...FORM_START, name: "Check", action: "draft" as const, when: "daily" as const, at: "09:00" },
      member: "pim",
      timeZone: "Asia/Bangkok",
      nowMs: NOW,
      teamPaused: false,
      teamMembers: ["nam", "pim", "ton"],
    };
    const paused = previewOf({ ...base, teamPaused: true });
    expect(paused.state).toEqual({ kind: "paused_team" });
    expect(paused.nextRuns).toEqual([]);

    const removed = previewOf({ ...base, teamMembers: ["nam", "ton"] });
    expect(removed.state.kind).toBe("member_off");
    expect(removed.nextRuns).toEqual([]);

    const stock = previewOf({ ...base, form: { ...base.form, when: "stock", threshold: "5" } });
    expect(stock.state).toEqual({ kind: "stock_wait" });
    expect(stock.nextRuns).toEqual([]);
  });
});
