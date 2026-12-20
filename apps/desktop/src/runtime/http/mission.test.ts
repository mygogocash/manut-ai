// What the connected runtime says to Mission Control's ops for the signed-in tenant, the read of a person in no shop. Its
// jobs and activity log are its tasks, as a shop's are (owned.test.ts has a shop the person owns). It has no team the API
// knows: the team's state is refused in words that fit a read, Pause everyone as every write is, and nothing is sent.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../../i18n";
import type { BridgeError } from "../../lib/protocol";
import type { ActivityEvent } from "../mission";
import { HttpHost } from "./host";
import { HttpRuntime } from "./index";
import { ApiSession } from "./session";
import { actionJson, fakeApi, iso, memoryVault, ORIGIN, serveShop, storedSession, T0, taskJson } from "./testkit";

const NOW = T0 + 600_000;

async function connected(over: Parameters<typeof serveShop>[1] = {}) {
  const api = fakeApi();
  serveShop(api, over);
  const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault: memoryVault(storedSession(NOW)), deviceId: () => "device-2" });
  const rt = new HttpRuntime(new HttpHost({ session }));
  await rt.connect();
  return { api, rt, req: rt.request.bind(rt) as unknown as (op: string, params: unknown) => Promise<any> };
}

const refusal = (p: Promise<unknown>) => p.then(() => null, (e: BridgeError) => e);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  setLang("en");
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Mission Control for the signed-in tenant", () => {
  it("lists its tasks as Manut's jobs: one waiting for the owner is proposed, one whose reply went out is sent", async () => {
    const sent = taskJson({
      task: { id: "task-2", title: "Reply to Khun Nok", state: "completed", updatedAt: iso(T0 + 400_000) },
      actions: [actionJson({ id: "action-2", state: "confirmed", approval: { by: "owner-session", at: iso(T0 + 300_000) }, dispatch: { at: iso(T0 + 301_000) } })],
    });
    const { req } = await connected({ tasks: [taskJson(), sent] });
    const { jobs } = await req("jobs.list", {});
    expect(jobs.map((j: { id: string; bot: string; stage: string }) => [j.id, j.bot, j.stage])).toEqual([
      ["task-2", "buddy", "sent"],
      ["task-1", "buddy", "proposed"],
    ]);
    const job = await req("jobs.get", { job: "task-2" });
    expect(job.steps.map((s: { stage: string; at: number }) => [s.stage, s.at])).toEqual([
      ["proposed", (T0 + 90_000) / 1000],
      ["approved", (T0 + 300_000) / 1000],
      ["sent", (T0 + 301_000) / 1000],
    ]);
    // no run reported a cost, so the job costs nothing it can say, and its trace is empty
    expect(job).toMatchObject({ costSatang: 0, tookSeconds: null, trace: [], recipients: [] });
  });

  it("logs a reply waiting for the owner and one that went out, the customer's words private", async () => {
    const sent = taskJson({
      task: { id: "task-2", title: "Reply to Khun Nok", state: "completed" },
      actions: [actionJson({ id: "action-2", state: "confirmed", payload: { text: "It left today." }, approval: { by: "owner-session", at: iso(T0 + 300_000) }, dispatch: { at: iso(T0 + 301_000) } })],
    });
    const { req } = await connected({ tasks: [taskJson(), sent] });
    const { events, keptMonths } = await req("activity.list", {});
    expect(keptMonths).toBeNull();
    expect(events.map((e: { id: string; status: string; title: string; approval: string }) => [e.id, e.status, e.title, e.approval])).toEqual([
      ["task-2:action-2", "sent", t("rt.ev.sentReply", { who: "Manut" }), t("rt.ev.youApproved")],
      ["task-1:action-1", "needs_you", t("rt.ev.askReply", { who: "Manut" }), t("rt.ev.waiting")],
    ]);
    expect(events[0]).toMatchObject({ kind: "msg", where: t("rt.ev.line"), undo: t("rt.ev.undoLine"), text: { body: "It left today.", private: true } });
    // the title never holds the customer's words: a hidden message cannot be found by them
    for (const e of events) expect(e.title).not.toMatch(/It left today|ships tomorrow/);
  });

  it("cannot show the team's state, which the API keeps for a shop and not for a person, and says so in words that fit a read", async () => {
    const { req } = await connected();
    expect(await refusal(req("team.state", {}))).toEqual({ code: "not_yet", message: t("rt.notYetShow") });
    // a read's refusal is not the write's: it must not say that Connected only reads
    expect(t("rt.notYetShow")).not.toMatch(/only reads/);
  });

  it("cannot replay a job as a test until the API runs a task as a draft, and says so as every other write does", async () => {
    const { req } = await connected({ tasks: [taskJson()] });
    expect(await refusal(req("jobs.replay", { job: "task-1" }))).toEqual({ code: "not_yet", message: t("rt.notYet") });
  });

  it("cannot pause or resume a team it is not told of, or change a schedule, and says so as every other write does", async () => {
    const { req } = await connected();
    for (const op of ["team.pause", "team.resume"]) expect(await refusal(req(op, {})), op).toEqual({ code: "not_yet", message: t("rt.notYet") });
    expect(await refusal(req("routine.pause", { routine: "sched-1" })), "routine.pause").toEqual({ code: "not_yet", message: t("rt.notYet") });
    expect(await refusal(req("automations.pause", { bot: "buddy", job: "sched-1" }))).toEqual({ code: "not_yet", message: t("rt.notRoutine") });
  });

  it("sends nothing to the API for any of them, and lists no member, paused or not", async () => {
    const { api, rt, req } = await connected();
    const sent = api.calls.length;
    for (const op of ["jobs.list", "jobs.get", "activity.list", "team.state", "team.pause", "team.resume", "routine.pause"]) await refusal(req(op, { job: "task-1", routine: "sched-1" }));
    expect(api.calls.slice(sent).every((c) => c.method === "GET")).toBe(true);
    const { bots } = await rt.request("bots.list", {});
    expect(bots.map((b) => b.name)).toEqual(["buddy"]);
    expect(bots.some((b) => b.paused)).toBe(false);
  });

  it("says the same in every language it is shown in, and says what Connected now changes", () => {
    for (const l of ["en", "ko", "ja", "zh"] as const) {
      expect(t("rt.notYetShow", undefined, l).trim()).not.toBe("");
      expect(t("rt.notYet", undefined, l).trim()).not.toBe("");
    }
    expect(t("rt.notYet", undefined, "en")).toMatch(/looks after what your team knows and its routines, and manages Connections and People/);
  });
});

// Item 360: the log answers "did that actually send?", so a send that did not, or that nobody can say about, is a line in it too,
// and every line says how it was allowed (flows/more.md, Activity). The states are the API's own (task-object.ts `settle`): the
// connectors keep `failed` for "nothing happened" and `unknown` for a call whose answer was lost or doubtful.
describe("the activity log lists how each action ended and how it was allowed (item 360)", () => {
  /** One task holding one settled action, as the shop's records hold it: asked at T0 + 90 s, approved by `owner-session` at
   *  T0 + 300 s, handed to its provider at T0 + 301 s, and settled in `state`. */
  const settled = (id: string, state: string, over: Record<string, unknown> = {}) =>
    taskJson({
      task: { id: `task-${id}`, title: `Reply ${id}`, state: "completed" },
      actions: [
        actionJson({ id: `action-${id}`, state, payload: { text: "It left today." }, approval: { by: "owner-session", at: iso(T0 + 300_000) }, dispatch: { at: iso(T0 + 301_000) }, ...over }),
      ],
    });
  const listed = async (...tasks: unknown[]): Promise<ActivityEvent[]> => {
    const { req } = await connected({ tasks });
    return (await req("activity.list", {})).events;
  };
  const LINEAR = { operationType: "linear.issue.create", payload: { title: "Fix the checkout" } };

  it("lists an action the provider refused as failed, at its time and with who approved it, and says it did not go out", async () => {
    const [failed, ...rest] = await listed(settled("f", "failed"));
    expect(rest).toEqual([]);
    expect(failed).toMatchObject({
      id: "task-f:action-f",
      at: (T0 + 301_000) / 1000,
      kind: "msg",
      status: "failed",
      title: t("rt.ev.failedReply", { who: "Manut" }),
      approval: t("rt.ev.youApproved"),
      undo: t("rt.ev.undoFailed"),
      where: t("rt.ev.line"),
    });
    // the customer's words stay private, as on a reply that went out, and never reach the title
    expect(failed.text).toEqual({ body: "It left today.", private: true });
    expect(failed.title).not.toMatch(/It left today/);
  });

  it("lists an action whose outcome is not known as not confirmed: never failed, never done, and told to check before trying again", async () => {
    const [unsure] = await listed(settled("u", "unknown"));
    expect(unsure).toMatchObject({
      at: (T0 + 301_000) / 1000,
      status: "unconfirmed",
      title: t("rt.ev.unsureReply", { who: "Manut" }),
      note: t("rt.ev.checkFirst"),
      // a LINE message that did go out cannot be unsent, which is all that can be said of one nobody can confirm
      undo: t("rt.ev.undoLine"),
    });
    // rule 7 of the CodeRabbit standard: a lost answer is "we could not confirm", never "failed" and never "done"
    expect(unsure.title).toMatch(/^We could not confirm/);
    expect(`${unsure.title} ${unsure.note} ${unsure.undo}`).not.toMatch(/did not go out|failed|could not do|nothing to undo/i);
    expect(unsure.title).not.toMatch(/It left today/);
  });

  it("words an action that is not a LINE reply by what it was, lists it under its kind, and has no LINE undo for it", async () => {
    const [failed] = await listed(settled("l", "failed", LINEAR));
    expect(failed).toMatchObject({
      kind: "code",
      status: "failed",
      title: t("rt.ev.failed", { who: "Manut", action: t("rt.op.linearIssue", { title: "Fix the checkout" }) }),
      where: "linear.issue.create",
      text: null,
    });
    // LINE's own refusals are documented as "not sent" (connectors/line.ts), but a browser write is also settled failed when the
    // site kept the form after the press, and a Linear create answered "success" without an issue is too (the broker's
    // `ProviderFault`, CodeRabbit's review of #1093). So of an action that is not a LINE reply the line says only that nothing is
    // known to have gone out, and never that it did not go out or that there is nothing to undo.
    expect(failed.undo).toBe(t("rt.ev.undoFailedOther"));
    expect(`${failed.title} ${failed.undo}`).not.toMatch(/did not go out|nothing to undo/i);
    const [unsure] = await listed(settled("m", "unknown", LINEAR));
    expect(unsure).toMatchObject({
      kind: "code",
      status: "unconfirmed",
      title: t("rt.ev.unsure", { who: "Manut", action: t("rt.op.linearIssue", { title: "Fix the checkout" }) }),
      note: t("rt.ev.checkFirst"),
      undo: "",
    });
  });

  it("still lists a failure whose dispatch time was not kept, at the last time the action has, so a failure never drops out of the log", async () => {
    expect((await listed(settled("t", "failed", { dispatch: undefined })))[0].at).toBe((T0 + 300_000) / 1000);
    expect((await listed(settled("t", "unknown", { dispatch: undefined })))[0].at).toBe((T0 + 300_000) / 1000);
    // asked, and no later time kept: the time it was asked
    expect((await listed(settled("t", "failed", { dispatch: undefined, approval: undefined })))[0].at).toBe((T0 + 90_000) / 1000);
  });

  it("lists failures in the same newest-first list as what went out", async () => {
    const events = await listed(
      settled("a", "confirmed"),
      settled("b", "failed", { dispatch: { at: iso(T0 + 400_000) } }),
      settled("c", "unknown", { dispatch: { at: iso(T0 + 500_000) } }),
    );
    expect(events.map((e) => [e.id, e.status])).toEqual([
      ["task-c:action-c", "unconfirmed"],
      ["task-b:action-b", "failed"],
      ["task-a:action-a", "sent"],
    ]);
  });

  it("lists nothing for an action still on its way or one that was declined or ran out: only what went out, failed, or is not known", async () => {
    for (const state of ["approved", "dispatching", "rejected", "expired"]) expect(await listed(settled("s", state)), state).toEqual([]);
  });

  it("reads how an action was allowed from who decided it: the owner, an allowance, or someone it cannot name", async () => {
    const how = async (by: string, state = "confirmed") => (await listed(settled("h", state, { approval: { by, at: iso(T0 + 300_000) } })))[0].approval;
    for (const owner of ["owner-session", "owner-link", "owner-account-1"]) expect(await how(owner), owner).toBe(t("rt.ev.youApproved"));
    // approval-core names an allowance's decision `allowance:<id>` (allowance.ts `deciderOf`)
    expect(await how("allowance:alw-night-1")).toBe(t("rt.ev.allowance"));
    // a helper's id, a bare prefix that names no allowance, and no recorded decider are each an approval with no name given:
    // none is read as the owner's, and none is read as an allowance's
    for (const other of ["helper-7", "allowance:", "Allowance:alw-1", ""]) expect(await how(other), other).toBe(t("rt.ev.approved"));
    // a failure or an unknown outcome says how it was allowed too: the owner and the allowance said yes, and what came of it is the status
    for (const state of ["failed", "unknown"]) {
      expect(await how("allowance:alw-night-1", state), state).toBe(t("rt.ev.allowance"));
      expect(await how("owner-session", state), state).toBe(t("rt.ev.youApproved"));
    }
  });

  it("does not say it went out on a line that did not: an approval with no name given reads 'before we tried it' there", async () => {
    const how = async (by: string, state: string) => (await listed(settled("t", state, { approval: { by, at: iso(T0 + 300_000) } })))[0].approval;
    for (const state of ["failed", "unknown"]) {
      for (const other of ["helper-7", "allowance:", ""]) expect(await how(other, state), `${state} by "${other}"`).toBe(t("rt.ev.approvedTried"));
    }
    // and the line that did go out keeps the words that say so
    expect(await how("helper-7", "confirmed")).toBe(t("rt.ev.approved"));
    for (const l of ["en", "ko", "ja", "zh"] as const) expect(t("rt.ev.approvedTried", undefined, l).trim(), l).not.toBe("");
    expect(t("rt.ev.approvedTried", undefined, "en")).not.toMatch(/went out|sent/i);
  });

  it("says in every language that nothing is known to have gone out, without saying that it did not or that there is nothing to undo", () => {
    for (const l of ["en", "ko", "ja", "zh"] as const) expect(t("rt.ev.undoFailedOther", undefined, l).trim(), l).not.toBe("");
    expect(t("rt.ev.undoFailedOther", undefined, "en")).toMatch(/^Nothing is known to have gone out/);
    expect(t("rt.ev.undoFailedOther", undefined, "en")).not.toMatch(/did not go out|nothing to undo/i);
  });

  it("says Allowance in every language, and states only that it was allowed, not that it went out", () => {
    for (const l of ["en", "ko", "ja", "zh"] as const) expect(t("rt.ev.allowance", undefined, l).trim(), l).not.toBe("");
    expect(t("rt.ev.allowance", undefined, "en")).toMatch(/^Allowance/);
    expect(t("rt.ev.allowance", undefined, "en")).not.toMatch(/went out|sent/i);
  });
});
