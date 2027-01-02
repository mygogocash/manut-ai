// Item 383n: Practice shows work given out in a chat (`/give`) so visitors can explore the given-work line,
// live progress, Watch, Stop, and Draft ready flow without connecting a cloud workspace.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../i18n";
import type { BridgeEvent } from "../../lib/protocol";
import { createStore } from "../../state/store";
import { MockHost, MockRuntime } from "./index";
import { PLANNED_STEP_MS } from "./host";
import { HELPED_SHOP, OWN_SHOP } from "./shops";

const T0 = 1_800_000_000;

function memoryStore(): Pick<Storage, "getItem" | "setItem"> {
  const items = new Map<string, string>();
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
  };
}

async function open(host = new MockHost({ now: () => T0, powersStore: memoryStore() })) {
  const rt = new MockRuntime(host);
  const events: BridgeEvent[] = [];
  rt.onAny((e) => events.push(e));
  await rt.connect();
  return { rt, host, events };
}

beforeEach(() => {
  vi.useFakeTimers();
  setLang("en");
});

afterEach(() => {
  vi.useRealTimers();
  setLang("en");
});

describe("Practice demo given-work flow (item 383n)", () => {
  it("lists /give only on Manut and emits a given-work line with a live working job that advances to drafted", async () => {
    let clock = T0;
    const { rt, events } = await open(new MockHost({ now: () => clock, powersStore: memoryStore() }));

    const buddyCmds = (await rt.request("commands.list", { bot: "buddy" })).commands.map((c) => c.name);
    const namCmds = (await rt.request("commands.list", { bot: "nam" })).commands.map((c) => c.name);
    expect(buddyCmds).toContain("give");
    expect(namCmds).not.toContain("give");

    const res = await rt.request("chat.send", { bot: "buddy", text: "/give" });
    expect(res.given).toBeDefined();
    const line = res.given!.line;
    expect(line).toMatchObject({
      role: "assistant",
      text: "",
      job: { id: expect.any(String), draft: false },
      given: { kind: "reply", member: "nam" },
    });
    // No Buddy turn events are emitted: the given-work line is the answer.
    expect(events.filter((e) => e.event === "turn.start" || e.event === "turn.end")).toEqual([]);
    expect(events).toContainEqual({ event: "bots.update", bot: "nam" });

    const jobId = line.job!.id;
    const listed = (await rt.request("jobs.list", {})).jobs.find((j) => j.id === jobId);
    expect(listed).toMatchObject({ id: jobId, bot: "nam", stage: "working" });
    expect(listed?.unsent).toBeUndefined();

    const detail = await rt.request("jobs.get", { job: jobId });
    expect(detail.stage).toBe("working");
    expect(detail.plannedSteps?.length).toBeGreaterThan(0);
    expect(detail.draft).toBeTruthy();

    // Reopening the chat preserves both the user message and the given-work line.
    const opened = await rt.request("chat.open", { bot: "buddy" });
    expect(opened.messages.slice(-2)).toEqual([
      expect.objectContaining({ role: "user", text: "/give" }),
      expect.objectContaining({ id: line.id, role: "assistant", job: { id: jobId, draft: false }, given: { kind: "reply", member: "nam" } }),
    ]);

    // Pausing holds planned steps and completion; resuming lets the job finish in `drafted` (nothing sent).
    await rt.request("team.pause", { shop: OWN_SHOP });
    await vi.advanceTimersByTimeAsync(PLANNED_STEP_MS * 4);
    expect((await rt.request("jobs.get", { job: jobId })).stage).toBe("paused");
    await rt.request("team.resume", { shop: OWN_SHOP });

    clock += 15;
    await vi.advanceTimersByTimeAsync(PLANNED_STEP_MS * 4);
    const done = await rt.request("jobs.get", { job: jobId });
    expect(done.stage).toBe("drafted");
    expect(done.plannedSteps).toBeUndefined();
    expect(done.unsent).toBeUndefined();
    expect(done.tookSeconds).toBeGreaterThan(0);
    expect(done.recipients).toEqual([]);
    expect(done.trace.every((s) => s.result === "pass")).toBe(true);
    rt.close();
  });

  it("supports member/keyword routing, secret-masked prompts and folder titles, Stop, reset invalidation, and the real store", async () => {
    const { rt, host, events } = await open();
    const store = createStore(rt, { now: () => T0 * 1000, firstRoster: "all", watchSeen: { get: () => null, set: () => {} } });
    await store.actions.init();

    // Send /give post in an own chat via the real store.
    const secret = "sk-ant-api03-1234567890abcdefghijklmnop";
    const made = await store.actions.newThreadWith("buddy", `/give post Launch spring menu ${secret}`);
    expect(made?.refused).toBeNull();
    await vi.advanceTimersByTimeAsync(0);
    const chatKey = `fold:buddy:${made!.thread}`;
    const givenItem = store.getState().chats[chatKey]?.items.find((i) => i.kind === "given");
    expect(givenItem).toMatchObject({ kind: "given", member: "pim", work: "post" });

    const titleEvent = events.find((e) => e.event === "session.title" && e.session === made!.thread);
    expect(titleEvent).toBeDefined();
    if (titleEvent?.event === "session.title") expect(titleEvent.title).not.toContain(secret);

    const job = await rt.request("jobs.get", { job: givenItem!.job.id });
    expect(job.bot).toBe("pim");
    expect(job.goal).not.toContain(secret);
    expect(job.title).not.toContain(secret);

    // Stopping the running demo job cancels cleanly with unsent: true and stays cancelled after timer ticks.
    const stopped = await rt.request("jobs.stop", { job: job.id });
    expect(stopped).toEqual({ job: job.id, already: false });
    await vi.advanceTimersByTimeAsync(PLANNED_STEP_MS * 4);
    const row = (await rt.request("jobs.list", {})).jobs.find((j) => j.id === job.id);
    expect(row).toMatchObject({ id: job.id, stage: "cancelled", unsent: true });

    // Member names and keywords route cleanly.
    const booksRes = await rt.request("chat.send", { bot: "buddy", text: "/give books" });
    expect(booksRes.given?.line.given).toEqual({ kind: "books", member: "ton" });
    const kwPost = await rt.request("chat.send", { bot: "buddy", text: "/give Write an Instagram caption" });
    expect(kwPost.given?.line.given).toEqual({ kind: "post", member: "pim" });
    const kwBooks = await rt.request("chat.send", { bot: "buddy", text: "/give Check this week's invoice" });
    expect(kwBooks.given?.line.given).toEqual({ kind: "books", member: "ton" });

    // Resetting the host clears demo jobs and invalidates pending timers.
    host.reset();
    await vi.advanceTimersByTimeAsync(PLANNED_STEP_MS * 4);
    await expect(rt.request("jobs.get", { job: booksRes.given!.line.job!.id })).rejects.toMatchObject({ code: "not_found" });
    rt.close();
  });

  it("enforces helped-workspace, pause, and Never-power gates fail-closed and bounds demo jobs including restarts", async () => {
    const { rt } = await open();
    const initialJobs = (await rt.request("jobs.list", {})).jobs.length;

    // 1. Pause everyone refuses /give with zero jobs added.
    await rt.request("team.pause", { shop: OWN_SHOP });
    await expect(rt.request("chat.send", { bot: "buddy", text: "/give" })).rejects.toMatchObject({ code: "paused" });
    expect((await rt.request("jobs.list", {})).jobs).toHaveLength(initialJobs);
    await rt.request("team.resume", { shop: OWN_SHOP });

    // 2. Pausing Nam refuses /give for Nam while /give post for Pim still works.
    await rt.request("team.pauseMember", { shop: OWN_SHOP, member: "nam" });
    await expect(rt.request("chat.send", { bot: "buddy", text: "/give" })).rejects.toMatchObject({ code: "paused" });
    const pimRes = await rt.request("chat.send", { bot: "buddy", text: "/give post" });
    expect(pimRes.given?.line.given).toEqual({ kind: "post", member: "pim" });
    await rt.request("team.resumeMember", { shop: OWN_SHOP, member: "nam" });

    // 3. Setting Nam's reply power to Never refuses /give for Nam fail-closed.
    await rt.request("team.setPower", { shop: OWN_SHOP, member: "nam", power: "reply_customers", answer: "never" });
    await expect(rt.request("chat.send", { bot: "buddy", text: "/give" })).rejects.toMatchObject({ code: "power_never" });
    await rt.request("team.setPower", { shop: OWN_SHOP, member: "nam", power: "reply_customers", answer: "ask" });

    // 4. Helped workspace refuses /give.
    await rt.request("shops.switch", { shop: HELPED_SHOP });
    await expect(rt.request("chat.send", { bot: "buddy", text: "/give" })).rejects.toMatchObject({ code: "not_yet" });
    await rt.request("shops.switch", { shop: OWN_SHOP });

    // 5. Stop the first Pim job so it becomes non-working, then fill beyond 40 to verify exact cap and non-working-first eviction.
    const firstPimId = pimRes.given!.line.job!.id;
    await rt.request("jobs.stop", { job: firstPimId });
    for (let i = 0; i < 40; i += 1) {
      await rt.request("chat.send", { bot: "buddy", text: `/give Demo item ${i}` });
    }
    const jobsAfterCap = (await rt.request("jobs.list", {})).jobs;
    expect(jobsAfterCap).toHaveLength(initialJobs + 40);
    expect(jobsAfterCap.some((j) => j.id === firstPimId)).toBe(false);

    // 6. Restarting a stopped demo job also obeys the 40-job cap and completes to drafted.
    const target = jobsAfterCap.find((j) => j.id.startsWith("demo-job-"))!;
    await rt.request("jobs.stop", { job: target.id });
    const stoppedView = await rt.request("jobs.get", { job: target.id });
    const restarted = await rt.request("jobs.next", { job: target.id, act: "restart", id: "restart-1", at: stoppedView.at });
    expect(restarted.already).toBe(false);
    expect((await rt.request("jobs.list", {})).jobs).toHaveLength(initialJobs + 40);
    await vi.advanceTimersByTimeAsync(PLANNED_STEP_MS * 2);
    expect((await rt.request("jobs.get", { job: restarted.job })).stage).toBe("drafted");
    rt.close();
  });
});
