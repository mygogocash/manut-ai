// Pause everyone's rules, apart from the page: how the flow moves between asking, paused and back, and how the page's
// sentences are chosen from what the runtime says. The sentences are the design canvas's (PauseAll.dc.html).
import { afterEach, describe, expect, it } from "vitest";
import { setLang, t } from "../i18n";
import type { PausedJob } from "../runtime/mission";
import { goneOut, jobsLine, jobsOfMember, memberNames, pausedJobLine, PAUSE_START, pauseReduce, pauseWords, REMOVE_JOBS_SHOWN, removeBusyWords, routinesLine, sinceText } from "./pause";

const NOW = new Date(2026, 10, 22, 12, 0).getTime();
const at = (day: number, h: number, m: number) => new Date(2026, 10, day, h, m).getTime() / 1000;
const nameOf = (bot: string) => ({ nam: "Nam", pim: "Pim", ton: "Ton", kit: "Kit" })[bot] ?? bot;
const job = (over: Partial<PausedJob> = {}): PausedJob => ({ id: "weekend-replies", title: "Replies about weekend orders", bot: "nam", out: { sent: 1, total: 3 }, ...over });

afterEach(() => setLang("en"));

describe("the pause flow", () => {
  it("starts with nothing asked and nothing on its way", () => {
    expect(PAUSE_START).toEqual({ ask: false, back: false, busy: false, error: null });
  });

  it("asks first, and Keep working goes back without pausing anyone", () => {
    const asked = pauseReduce(PAUSE_START, { type: "ask" });
    expect(asked).toEqual({ ask: true, back: false, busy: false, error: null });
    expect(pauseReduce(asked, { type: "keep" })).toEqual(PAUSE_START);
  });

  it("is busy while the request is on its way, and a pause that went through closes the question", () => {
    const busy = pauseReduce(pauseReduce(PAUSE_START, { type: "ask" }), { type: "begin" });
    expect(busy).toEqual({ ask: true, back: false, busy: true, error: null });
    expect(pauseReduce(busy, { type: "done", paused: true })).toEqual(PAUSE_START);
  });

  it("says everyone is back after a resume that went through, and forgets it when the next question is asked", () => {
    const back = pauseReduce(pauseReduce(PAUSE_START, { type: "begin" }), { type: "done", paused: false });
    expect(back).toEqual({ ask: false, back: true, busy: false, error: null });
    expect(pauseReduce(back, { type: "ask" }).back).toBe(false);
  });

  it("keeps the question open and shows why when the runtime said no", () => {
    const failed = pauseReduce(pauseReduce(pauseReduce(PAUSE_START, { type: "ask" }), { type: "begin" }), { type: "failed", message: "Not yet: Connected mode only reads for now." });
    expect(failed).toEqual({ ask: true, back: false, busy: false, error: "Not yet: Connected mode only reads for now." });
    // trying again clears the old reason
    expect(pauseReduce(failed, { type: "begin" }).error).toBeNull();
  });
});

describe("what the page says", () => {
  it("names whom a pause stops, as a list in the language", () => {
    expect(memberNames(["nam", "pim", "ton", "kit"], nameOf)).toBe("Nam, Pim, Ton and Kit");
    expect(memberNames(["nam"], nameOf)).toBe("Nam");
    expect(memberNames(["nam", "stranger"], nameOf)).toBe("Nam and stranger");
    expect(memberNames([], nameOf)).toBe("");
  });

  it("says how many routines wait, and how many jobs are running", () => {
    expect(routinesLine(5)).toBe("5 routines wait.");
    expect(routinesLine(1)).toBe("1 routine waits.");
    expect(routinesLine(0)).toBe("No routines wait.");
    expect(jobsLine(2)).toBe("2 jobs are running.");
    expect(jobsLine(1)).toBe("1 job is running.");
    expect(jobsLine(0)).toBe("No job is running.");
  });

  it("lists, for the jobs that send things, how much has already gone out", () => {
    const state = [job(), job({ id: "teaser-draft", title: "Captions for the pre-order page", bot: "pim", out: null }), job({ id: "x", title: "Done one", out: { sent: 3, total: 3 } })];
    expect(goneOut(state)).toEqual([
      { id: "weekend-replies", title: "Replies about weekend orders", sent: 1, total: 3 },
      { id: "x", title: "Done one", sent: 3, total: 3 },
    ]);
  });

  it("picks one member's own running jobs, by the member's id and by nothing else (item 359)", () => {
    const running = [job({ id: "a", bot: "nam" }), job({ id: "b", bot: "pim" }), job({ id: "c", bot: "nam" })];
    expect(jobsOfMember(running, "nam").map((j) => j.id)).toEqual(["a", "c"]);
    expect(jobsOfMember(running, "kit")).toEqual([]);
    // a display name is not an id: "Nam" is not "nam"
    expect(jobsOfMember(running, "Nam")).toEqual([]);
    expect(jobsOfMember([], "nam")).toEqual([]);
    // the removal's question names this many, and counts the rest
    expect(REMOVE_JOBS_SHOWN).toBe(3);
  });

  it("tells each stopped job's state: what went and what waits, or that its work is kept", () => {
    expect(pausedJobLine(job(), nameOf)).toBe("1 of 3 sent. 2 are waiting.");
    expect(pausedJobLine(job({ out: { sent: 2, total: 3 } }), nameOf)).toBe("2 of 3 sent. 1 is waiting.");
    expect(pausedJobLine(job({ out: { sent: 0, total: 3 } }), nameOf)).toBe("0 of 3 sent. 3 are waiting.");
    expect(pausedJobLine(job({ out: { sent: 3, total: 3 } }), nameOf)).toBe("3 of 3 sent.");
    expect(pausedJobLine(job({ bot: "pim", out: null }), nameOf)).toBe("Pim’s work is kept.");
  });

  it("says only what the runtime's pause holds: where it holds routines alone, a running job is finished, not stopped", () => {
    expect(pausedJobLine(job(), nameOf, "routines")).toBe("Nam is finishing it.");
    const api = pauseWords({ holds: "routines" });
    const canvas = pauseWords({ holds: "team" });
    // a runtime that says nothing about what its pause holds is the canvas's
    expect({ ...pauseWords(null), stops: [pauseWords(null).stops(1), pauseWords(null).stops(3)] }).toEqual({ ...canvas, stops: [canvas.stops(1), canvas.stops(3)] });
    expect(t(api.keeps)).toBe("Requests in Needs you keep waiting until they expire.");
    expect(t(api.keeps)).not.toMatch(/Nothing expires/);
    expect(t(canvas.keeps)).toMatch(/Nothing expires/);
    expect(t(api.stops(3), { names: "Nam, Pim and Ton" })).toBe("Nam, Pim and Ton run no routines until you resume.");
    expect(t(api.stays)).toBe("Jobs already running are not stopped.");
    expect(api.still).toEqual(["pause.still1", "pause.still2", "pause.r.still3", "pause.r.still4"]);
    for (const l of ["en", "ko", "ja", "zh"] as const) for (const key of [api.keeps, api.banner, api.was, api.hint, api.stays, ...api.still]) expect(t(key, { since: "09:15" }, l).trim(), `${l} ${key}`).not.toBe("");
  });

  it("says the canvas's words on stopping where the API stops jobs, and its own on what keeps waiting", () => {
    const jobs = pauseWords({ holds: "jobs" });
    expect(t(jobs.stops(3), { names: "Nam, Pim and Ton" })).toBe("Nam, Pim and Ton stop at the next safe point.");
    expect(t(jobs.stops(1), { names: "Nam" })).toBe("Nam stops at the next safe point.");
    expect(t(jobs.stays)).toBe("What has already gone out stays out.");
    expect(t(jobs.hint)).toMatch(/next safe point/);
    // a request still keeps its own expiry, and a job waiting on one is not stopped: never the canvas's "Nothing expires"
    expect(t(jobs.keeps)).toBe("A job waiting for your answer keeps waiting. Requests in Needs you keep waiting until they expire.");
    expect(t(jobs.keeps)).not.toMatch(/Nothing expires/);
    expect(t(jobs.banner, { since: "09:15" })).toBe("Everyone is paused since 09:15. Nothing new starts, and running jobs stop at the next safe point.");
    expect(jobs.still).toEqual(["pause.still1", "pause.still2", "pause.r.still3", "pause.r.still4"]);
    expect(pausedJobLine(job(), nameOf, "jobs")).toBe("Nam stops at the next safe point.");
    expect(pausedJobLine(job({ waiting: true }), nameOf, "jobs")).toBe("Nam waits for your answer in Needs you.");
    for (const l of ["en", "ko", "ja", "zh"] as const) {
      for (const key of [jobs.keeps, jobs.banner, "pause.j.stopping", "pause.j.waits"] as const) expect(t(key, { since: "09:15", who: "Nam" }, l).trim(), `${l} ${key}`).not.toBe("");
    }
  });

  it("says when everyone was paused: the time today, and the day too when it was another", () => {
    expect(sinceText(at(22, 9, 15), NOW)).toBe("09:15");
    expect(sinceText(at(21, 23, 40), NOW)).toBe("Yesterday 23:40");
  });

  it("picks removal busy-job wording by what the runtime's hold stops (item 359b)", () => {
    const jobs = removeBusyWords("jobs");
    expect(jobs.lead(1)).toBe("team.members.removeBusy1");
    expect(jobs.lead(2)).toBe("team.members.removeBusy");
    expect(jobs.note).toBe("team.members.removeBusySafe");
    expect(removeBusyWords("team")).toMatchObject({ body: "team.members.removeBusyBody", note: "team.members.removeBusySafe" });
    expect(removeBusyWords(undefined)).toMatchObject({ body: "team.members.removeBusyBody", note: "team.members.removeBusySafe" });

    const routines = removeBusyWords("routines");
    expect(routines.lead(1)).toBe("team.members.removeBusyRoutines1");
    expect(routines.lead(2)).toBe("team.members.removeBusyRoutines");
    expect(routines.note).toBe("team.members.removeBusyStop");
  });
});
