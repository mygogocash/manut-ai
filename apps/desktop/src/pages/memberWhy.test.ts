// Why a member needs a look (memberWhy.ts; item 359): which job says it, what its steps say, and how the read is kept from drawing on
// another page. Where the page draws it is MemberPage.test.tsx; where it reads it is MemberPage.why.test.tsx.
import { describe, expect, it } from "vitest";
import { t } from "../i18n";
import type { JobRow, TraceStep } from "../runtime/mission";
import { failedJobOf, readMemberWhy, stepReason } from "./memberWhy";

const row = (id: string, stage: JobRow["stage"], at: number): JobRow => ({ id, title: `Job ${id}`, bot: "nam", stage, at });
const step = (found: string, result: TraceStep["result"]) => ({ found, result });

describe("the job that says why a member needs a look", () => {
  it("is the newest job, when that one failed", () => {
    expect(failedJobOf([row("old", "checked", 5), row("new", "failed", 9)])?.id).toBe("new");
  });

  it("keeps the reason when the newest job could not be confirmed", () => {
    expect(failedJobOf([row("new", "unconfirmed", 9)])?.id).toBe("new");
  });

  it("takes the jobs in any order", () => {
    expect(failedJobOf([row("new", "failed", 9), row("old", "checked", 5)])?.id).toBe("new");
    expect(failedJobOf([row("old", "failed", 5), row("new", "failed", 9)])?.id).toBe("new");
  });

  it("is none when a newer job followed the failure: that failure is not why the member needs a look now", () => {
    expect(failedJobOf([row("old", "failed", 5), row("new", "checked", 9)])).toBeNull();
    expect(failedJobOf([row("old", "failed", 5), row("new", "working", 9)])).toBeNull();
  });

  it("is none that Show older read, which the member's status does not go by either (CodeRabbit on #1308)", () => {
    expect(failedJobOf([{ ...row("then", "failed", 9), older: true }])).toBeNull();
    expect(failedJobOf([{ ...row("then", "checked", 9), older: true }, row("new", "failed", 5)])?.id).toBe("new");
  });

  it("is none for a job that stopped another way, and for no jobs at all", () => {
    for (const stage of ["cancelled", "partly", "paused", "drafted", "sent", "proposed", "approved"] as const) expect(failedJobOf([row("a", stage, 1)]), stage).toBeNull();
    expect(failedJobOf([])).toBeNull();
  });
});

describe("what a failed job's steps say", () => {
  it("is the words of the newest step that failed", () => {
    const trace = [step("Opened the order", "pass"), step("Not sent: no number", "fail"), step("Looked again", "pass"), step("Tried again: still no number", "fail"), step("Closed", null)];
    expect(stepReason(trace)).toBe("Tried again: still no number");
  });

  it("is none when no step failed: a step that was stopped or skipped did not fail", () => {
    expect(stepReason([])).toBeNull();
    expect(stepReason([step("Opened the order", "pass"), step("Cut short", "stopped"), step("Left undone", "skipped"), step("Working", "running"), step("Waiting", null)])).toBeNull();
  });

  it("is none when the step that failed says nothing", () => {
    expect(stepReason([step("", "fail")])).toBeNull();
    expect(stepReason([step("  \n  ", "fail")])).toBeNull();
  });

  it("keeps the first line only, as a tile does", () => {
    expect(stepReason([step("\n  Not sent: no number  \nstack frame 1\nstack frame 2", "fail")])).toBe("Not sent: no number");
  });

  it("keeps a reason of the limit's length whole, and cuts one a character over it with an ellipsis", () => {
    const limit = 140;
    expect(stepReason([step("x".repeat(limit), "fail")])).toBe("x".repeat(limit));
    const cut = stepReason([step("x".repeat(limit + 1), "fail")])!;
    expect(cut).toBe(`${"x".repeat(limit - 1)}…`);
    expect(cut).toHaveLength(limit);
  });

  it("turns raw API failure codes into plain words without altering human-readable prose (item 359b)", () => {
    expect(stepReason([step("failed: budget", "fail")])).toBe(t("job.reason.budget"));
    expect(stepReason([step("not_connected", "fail")])).toBe(t("job.reason.notConnected"));
    expect(stepReason([step("task_unavailable", "fail")])).toBe(t("job.reason.unavailable"));
    expect(stepReason([step("unknown_future_code", "fail")])).toBe(t("job.reason.unknown"));
    expect(stepReason([step("Not sent: no number", "fail")])).toBe("Not sent: no number");
  });
});

describe("reading it", () => {
  const base = { shop: "s", shown: () => "s", latest: () => true };

  it("answers the reason, or that no step gave one", async () => {
    expect(await readMemberWhy({ ...base, ask: async () => ({ trace: [step("Not sent: no number", "fail")] as TraceStep[] }) })).toEqual({ kind: "ready", value: "Not sent: no number" });
    expect(await readMemberWhy({ ...base, ask: async () => ({ trace: [] }) })).toEqual({ kind: "ready", value: null });
  });

  it("returns a refusal as a refusal, never as a job with no reason", async () => {
    const read = await readMemberWhy({ ...base, ask: () => Promise.reject(new Error("offline")) });
    expect(read?.kind).toBe("unavailable");
  });

  it("drops an answer that lands after another workspace is shown", async () => {
    let shown: string | null = "s";
    let release!: (v: { trace: TraceStep[] }) => void;
    const slow = new Promise<{ trace: TraceStep[] }>((r) => (release = r));
    const read = readMemberWhy({ ...base, ask: () => slow, shown: () => shown });
    shown = "other";
    release({ trace: [] });
    expect(await read).toBeNull();
  });

  it("drops an answer from a read that a later one replaced", async () => {
    expect(await readMemberWhy({ ...base, latest: () => false, ask: async () => ({ trace: [] }) })).toBeNull();
  });

  it("asks nothing while a switch of workspace is unresolved, and drops an answer that lands during one", async () => {
    let asked = 0;
    expect(await readMemberWhy({ ...base, switching: () => true, ask: async () => (asked++, { trace: [] }) })).toBeNull();
    expect(asked).toBe(0);
    let switching = false;
    const read = readMemberWhy({ ...base, switching: () => switching, ask: async () => ({ trace: [] }) });
    switching = true;
    expect(await read).toBeNull();
  });
});
