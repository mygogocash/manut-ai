// What a job offers after it ended badly, on the in-process runtime (item 237o): Practice's job that failed on a send, its job
// that sent part of its notes, and a job the owner stopped. The rule under test is the one flows/approvals.md keeps: nothing is
// ever retried by itself, a step that sends asks again with a new request and never reuses an earlier answer, and a press
// delivered twice is done once.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../i18n";
import type { BridgeEvent, EventOf } from "../../lib/protocol";
import { MockHost, MockRuntime } from "./index";
import { NEXT_DONE_MAX } from "./host";

const T0 = 1_800_000_000;

async function open() {
  let now = T0;
  const rt = new MockRuntime(new MockHost({ now: () => now }));
  const events: BridgeEvent[] = [];
  rt.onAny((e) => events.push(e));
  await rt.connect();
  const asks = () => events.filter((e): e is EventOf<"approval.request"> => e.event === "approval.request");
  /** the members the app was told had changed, each once, since the last time this was asked */
  const told = () => {
    const members = new Set(events.flatMap((e) => (e.event === "bots.update" ? [e.bot] : [])));
    events.length = 0;
    return [...members];
  };
  const job = (id: string) => rt.request("jobs.get", { job: id });
  const tick = (s = 60) => (now += s);
  return { rt, asks, told, job, tick };
}

beforeEach(() => {
  vi.useFakeTimers();
  setLang("en");
});
afterEach(() => {
  vi.useRealTimers();
});

describe("what each ended job offers", () => {
  it("offers Try this step again and Skip on a failed job, Try this step again when partly done, Start it again once stopped", async () => {
    const { rt, job } = await open();
    expect((await job("deposit-reminder")).next).toEqual(["retry", "skip"]);
    expect((await job("thank-you-notes")).next).toEqual(["retry"]);
    // a job that is going or done offers none of these
    expect((await job("weekend-replies")).next).toBeUndefined();
    expect((await job("late-parcels")).next).toBeUndefined();
    await rt.request("jobs.stop", { job: "weekend-replies" });
    expect((await job("weekend-replies")).next).toEqual(["restart"]);
  });

  it("starts nothing by itself: a failed job stays failed, with no request, until the owner presses", async () => {
    const { asks, job } = await open();
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await job("deposit-reminder")).stage).toBe("failed");
    expect(asks()).toHaveLength(0);
  });
});

describe("Try this step again on a step that sends", () => {
  it("asks again with a new request, and only the owner's yes sends it", async () => {
    const { rt, asks, job, tick } = await open();
    const failed = await job("deposit-reminder");
    tick();
    const r = await rt.request("jobs.next", { job: failed.id, act: "retry", id: "press-1", at: failed.at });
    expect(r).toEqual({ job: failed.id, already: false });
    const asking = await job(failed.id);
    expect(asking.stage).toBe("proposed");
    expect(asking.recipients).toEqual([{ name: "Kla", status: "failed" }]);
    expect(asks()).toHaveLength(1);
    const ask = asks()[0];
    expect(ask).toMatchObject({ bot: "nam", command: "Send again: Deposit reminder to Kla", choices: ["once", "deny"] });

    await rt.request("approval.respond", { bot: "nam", request_id: ask.request_id, choice: "once" });
    const sent = await job(failed.id);
    expect(sent.stage).toBe("sent");
    expect(sent.recipients).toEqual([{ name: "Kla", status: "delivered" }]);
    expect(sent.trace.at(-1)).toMatchObject({ tool: "email.send", result: "pass" });
    // the answer settled once
    await expect(rt.request("approval.respond", { bot: "nam", request_id: ask.request_id, choice: "once" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("makes a new request for every retry and never reuses an earlier answer: Not now sends nothing, and the next try asks again", async () => {
    const { rt, asks, job, tick } = await open();
    let j = await job("deposit-reminder");
    tick();
    await rt.request("jobs.next", { job: j.id, act: "retry", id: "press-1", at: j.at });
    const first = asks()[0].request_id;
    await rt.request("approval.respond", { bot: "nam", request_id: first, choice: "deny" });
    j = await job(j.id);
    expect(j.stage).toBe("failed");
    expect(j.recipients).toEqual([{ name: "Kla", status: "failed" }]);
    expect(j.trace.at(-1)).toMatchObject({ result: "fail", found: "not sent: you said not now" });

    tick();
    await rt.request("jobs.next", { job: j.id, act: "retry", id: "press-2", at: j.at });
    expect(asks()).toHaveLength(2);
    expect(asks()[1].request_id).not.toBe(first);
    expect((await job(j.id)).stage).toBe("proposed");
    // the first, already settled request cannot answer the new one
    await expect(rt.request("approval.respond", { bot: "nam", request_id: first, choice: "once" })).rejects.toMatchObject({ code: "not_found" });
    expect((await job(j.id)).stage).toBe("proposed");
  });

  it("does a press delivered twice once: one request, and the second delivery answers already", async () => {
    const { rt, asks, job, tick } = await open();
    const j = await job("deposit-reminder");
    tick();
    const press = { job: j.id, act: "retry" as const, id: "press-1", at: j.at };
    expect(await rt.request("jobs.next", press)).toEqual({ job: j.id, already: false });
    expect(await rt.request("jobs.next", press)).toEqual({ job: j.id, already: true });
    expect(asks()).toHaveLength(1);
  });

  it("refuses a press made on a view of the job that has moved since, and an act the job does not offer", async () => {
    const { rt, asks, job, tick } = await open();
    const j = await job("deposit-reminder");
    tick();
    await expect(rt.request("jobs.next", { job: j.id, act: "retry", id: "p", at: j.at - 1 })).rejects.toMatchObject({ code: "moved" });
    await expect(rt.request("jobs.next", { job: j.id, act: "restart", id: "q", at: j.at })).rejects.toMatchObject({ code: "not_offered" });
    expect(asks()).toHaveLength(0);
    expect((await job(j.id)).stage).toBe("failed");
  });

  it("refuses while Pause everyone holds the team, and starts nothing", async () => {
    const { rt, asks, job } = await open();
    await rt.request("team.pause", {});
    const j = await job("deposit-reminder");
    await expect(rt.request("jobs.next", { job: j.id, act: "retry", id: "p", at: j.at })).rejects.toMatchObject({ code: "paused" });
    expect(asks()).toHaveLength(0);
  });

  it("tries the part of a partly done job that did not go, asking first, and leaves what went as it was", async () => {
    const { rt, asks, job, tick } = await open();
    const j = await job("thank-you-notes");
    tick();
    await rt.request("jobs.next", { job: j.id, act: "retry", id: "p", at: j.at });
    expect(asks()).toHaveLength(1);
    expect((await job(j.id)).recipients).toEqual([
      { name: "Fon", status: "delivered" },
      { name: "Gift", status: "read" },
      { name: "June", status: "failed" },
    ]);
  });
});

describe("Skip", () => {
  it("leaves the failed step undone and the job Partly done, sends nothing, and has nothing left to try", async () => {
    const { rt, asks, job, tick } = await open();
    const j = await job("deposit-reminder");
    tick();
    await rt.request("jobs.next", { job: j.id, act: "skip", id: "p", at: j.at });
    const skipped = await job(j.id);
    expect(skipped.stage).toBe("partly");
    expect(skipped.steps.at(-1)?.stage).toBe("partly");
    expect(skipped.trace.at(-1)).toMatchObject({ tool: "email.send", result: "skipped" });
    expect(skipped.recipients).toEqual([{ name: "Kla", status: "failed" }]);
    expect(skipped.next).toEqual([]);
    expect(asks()).toHaveLength(0);
  });
});

describe("Start it again", () => {
  it("starts a stopped job as a new run that asks before it sends, and keeps the stopped one as it was", async () => {
    const { rt, asks, job, tick } = await open();
    await rt.request("jobs.stop", { job: "weekend-replies" });
    const stopped = await job("weekend-replies");
    tick();
    const r = await rt.request("jobs.next", { job: stopped.id, act: "restart", id: "p", at: stopped.at });
    expect(r.already).toBe(false);
    expect(r.job).not.toBe(stopped.id);
    const run = await job(r.job);
    expect(run).toMatchObject({ title: stopped.title, stage: "proposed", costSatang: 0 });
    expect(run.recipients.every((x) => x.status === "waiting")).toBe(true);
    expect(asks()).toHaveLength(1);
    expect(await job(stopped.id)).toEqual(stopped);
    // the new run works only after the owner's yes
    await rt.request("approval.respond", { bot: "nam", request_id: asks()[0].request_id, choice: "once" });
    expect((await job(r.job)).stage).toBe("working");
    // a second delivery of the press makes no second run
    expect(await rt.request("jobs.next", { job: stopped.id, act: "restart", id: "p", at: stopped.at })).toEqual({ job: r.job, already: true });
    expect((await rt.request("jobs.list", {})).jobs.filter((x) => x.title === stopped.title)).toHaveLength(2);
  });
});

describe("a job that moves after a press", () => {
  it("tells the app of its member at each move: the retry that asks, and the yes that sends it (item 381a)", async () => {
    const { rt, asks, told, job } = await open();
    const failed = await job("deposit-reminder");
    told();
    await rt.request("jobs.next", { job: failed.id, act: "retry", id: "p", at: failed.at });
    const request = asks()[0].request_id;
    expect(told()).toEqual([failed.bot]);
    await rt.request("approval.respond", { bot: failed.bot, request_id: request, choice: "once" });
    expect((await job(failed.id)).stage).toBe("sent");
    expect(told()).toEqual([failed.bot]);
  });
});

describe("the presses Practice remembers", () => {
  it("forgets the oldest past its limit, and still remembers the newest", async () => {
    const { rt, job, tick } = await open();
    // presses that are refused are not remembered, so each of these is a Start it again on a job stopped afresh
    await rt.request("jobs.stop", { job: "weekend-replies" });
    let j = await job("weekend-replies");
    for (let i = 0; i <= NEXT_DONE_MAX; i++) {
      tick(1);
      await rt.request("jobs.next", { job: j.id, act: "restart", id: `p${i}`, at: j.at });
    }
    j = await job(j.id);
    expect(await rt.request("jobs.next", { job: j.id, act: "restart", id: `p${NEXT_DONE_MAX}`, at: j.at })).toMatchObject({ already: true });
    // the first press is forgotten: delivered again now, it is a new press
    expect(await rt.request("jobs.next", { job: j.id, act: "restart", id: "p0", at: j.at })).toMatchObject({ already: false });
  });
});
