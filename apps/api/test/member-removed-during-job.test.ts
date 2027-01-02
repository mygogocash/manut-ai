import type { ApprovalRequest } from "@manut/approval-core";
import { draftFromPreset, type CharacterProfile } from "@manut/character-agents";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { foldLiveSteps } from "../../../packages/agent-events/src/liveSteps";
import type { Env } from "../src/index";
import { startAttempt, workerPort, type JobFlags } from "../src/job-flow";
import { standInProvider, type ModelProvider } from "../src/model-provider";
import { runRoutineOccurrence, type RoutineView } from "../src/routines";
import type { AttemptJSON, DraftJSON } from "../src/task-object";
import type { ListedTask } from "../src/task-listing";
import { tenantCall } from "../src/tenant-data";
import {
  askColleague,
  readMemberExchanges,
  runCustomMemberWorker,
  runMultiMemberJob,
  runWorker,
} from "../src/workers";
import { namespaceWith } from "./object-bindings";
import {
  admin,
  asSession,
  bindings,
  forgetTodaysMakes,
  linkedOwner,
  setFlags,
  setupShop,
  shopConsents,
  shopTask,
  stubLine,
  taskStub,
} from "./people-fixtures";

// Removing or downgrading a team member while a job is in flight:
// - Custom working member deleted or downgraded to talk-only mid-job cancels cleanly as member_off with 0 drafts.
// - Built-in member removed during a Library-making job (page) cancels as member_off with 0 Library items kept.
// - Built-in target member removed during a pass-on handoff cancels as member_off before any model call.
// - Built-in member removed during a multi-member job cancels that part and blocks downstream dependents.
// - Built-in member removed during a routine occurrence skips the run as member_off and auto-pauses the routine.
// - Built-in member removed during a colleague ask closes the asking live step failed and leaves mail un-wedged.

const flowEnv = { ...bindings, MODEL_PROVIDER: "stand-in" } as Env;
const flagsOn: JobFlags = async () => ({ officeCloud: true, officeExternalWrites: true });
const OPS = { kind: "operator" as const, email: "ops@manut.test" };
const DAY_MS = 24 * 60 * 60 * 1000;

beforeEach(async () => {
  await forgetTodaysMakes();
  expect((await setFlags({ officeInbound: true, officeCloud: true, officeExternalWrites: true, officeRoutines: true })).status)
    .toBe(200);
  stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function removeBuiltInMember(owner: { authorization: string }, member: "nam" | "pim" | "ton"): Promise<void> {
  const asked = await asSession<{ request: ApprovalRequest }>(owner, "POST", "/v1/team/removal", { member });
  expect(asked.status, JSON.stringify(asked.body)).toBe(200);
  const settled = await asSession(owner, "POST", "/v1/team/removal/decision", {
    approval: asked.body.request.id,
    seenRevision: asked.body.request.revision,
    approve: true,
  });
  expect(settled.status).toBe(200);
  const removed = await asSession(owner, "POST", "/v1/team/remove", {
    member,
    approval: asked.body.request.id,
  });
  expect(removed.status).toBe(200);
}

async function taskExport(tenant: string, taskId: string): Promise<{ attempts: AttemptJSON[]; drafts: DraftJSON[] }> {
  const res = await taskStub(taskId).fetch(new Request("https://task/export", { headers: { "x-tenant": tenant } }));
  expect(res.status).toBe(200);
  return res.json<{ attempts: AttemptJSON[]; drafts: DraftJSON[] }>();
}

describe("a member removed during a job", () => {
  it("cancels a running custom member job as member_off when the custom member is deleted mid-flight, with zero drafts", async () => {
    const shop = await setupShop("Custom Delete Mid-Job Shop");
    const owner = (await linkedOwner(shop)).headers;
    await shopConsents(shop.tenant);

    const created = await asSession<{ character: CharacterProfile }>(owner, "POST", "/v1/team/characters", {
      character: {
        ...draftFromPreset("content_creator"),
        id: "ch-rem-mid-1",
        name: "Ploy MidJob",
        role: "Drafts social posts",
        jobKind: "post",
        sentence: "Write weekend posts",
        powers: { externalWrites: "ask", shellCommands: "never", spendMoney: "never" },
      },
    });
    expect(created.status).toBe(200);

    const inner = standInProvider();
    let deletedMidRun = false;
    const deleteMidCall: ModelProvider = {
      ...inner,
      async complete(request) {
        if (!deletedMidRun) {
          deletedMidRun = true;
          const del = await asSession(owner, "DELETE", "/v1/team/characters?id=ch-rem-mid-1");
          expect(del.status).toBe(200);
        }
        return inner.complete(request);
      },
    };

    const result = await runCustomMemberWorker(
      flowEnv,
      {
        tenant: shop.tenant,
        characterId: "ch-rem-mid-1",
        job: { kind: "post", topic: "Mango season" },
        startedBy: OPS,
      },
      { flags: flagsOn, provider: deleteMidCall },
    );

    expect(deletedMidRun).toBe(true);
    expect(result).toMatchObject({
      ok: true,
      member: "pim",
      characterId: "ch-rem-mid-1",
      outcome: "cancelled",
      reason: "member_off",
    });
    if (!result.ok) throw new Error("expected ok");

    const exported = await taskExport(shop.tenant, result.taskId);
    expect(exported.attempts).toEqual([
      expect.objectContaining({ characterId: "ch-rem-mid-1", outcome: "cancelled", reason: "member_off" }),
    ]);
    expect(exported.drafts).toEqual([]);

    const updatesRes = await tenantCall(bindings, shop.tenant, `/updates/export?tenant=${encodeURIComponent(shop.tenant)}`);
    expect(updatesRes.status).toBe(200);
    const { posts } = await updatesRes.json<{ posts: { kind: string }[] }>();
    expect(posts.some((u) => u.kind === "job.failed" || u.kind === "job.done")).toBe(false);

    // Starting another attempt for the deleted custom member is refused 409 member_off.
    const secondTask = await shopTask(shop.tenant);
    expect(
      await startAttempt(
        flowEnv,
        { tenant: shop.tenant, taskId: secondTask, executorId: "pim", characterId: "ch-rem-mid-1", startedBy: OPS },
        { flags: flagsOn },
      ),
    ).toEqual({ ok: false, status: 409, error: "member_off" });
  });

  it("cancels a running custom member job as member_off if the owner downgrades it to talk-only mid-flight", async () => {
    const shop = await setupShop("Custom Downgrade Mid-Job Shop");
    const owner = (await linkedOwner(shop)).headers;
    await shopConsents(shop.tenant);

    const created = await asSession<{ character: CharacterProfile }>(owner, "POST", "/v1/team/characters", {
      character: {
        ...draftFromPreset("content_creator"),
        id: "ch-down-mid-1",
        name: "Bua Downgrade",
        role: "Drafts social posts",
        jobKind: "post",
        sentence: "Write weekend posts",
        powers: { externalWrites: "ask", shellCommands: "never", spendMoney: "never" },
      },
    });
    expect(created.status).toBe(200);
    const saved = created.body.character;

    const inner = standInProvider();
    let downgraded = false;
    const downgradeMidCall: ModelProvider = {
      ...inner,
      async complete(request) {
        if (!downgraded) {
          downgraded = true;
          const { jobKind: _dropJob, neverPowers: _dropNever, ...talkOnly } = saved;
          const patched = await asSession(owner, "PATCH", "/v1/team/characters", {
            character: { ...talkOnly, powers: { externalWrites: "never", shellCommands: "never", spendMoney: "never" } },
            expectedUpdatedAt: saved.updatedAt,
          });
          expect(patched.status).toBe(200);
        }
        return inner.complete(request);
      },
    };

    const result = await runCustomMemberWorker(
      flowEnv,
      {
        tenant: shop.tenant,
        characterId: "ch-down-mid-1",
        job: { kind: "post", topic: "New tea blend" },
        startedBy: OPS,
      },
      { flags: flagsOn, provider: downgradeMidCall },
    );

    expect(downgraded).toBe(true);
    expect(result).toMatchObject({ ok: true, characterId: "ch-down-mid-1", outcome: "cancelled", reason: "member_off" });
    if (!result.ok) throw new Error("expected ok");
    expect((await taskExport(shop.tenant, result.taskId)).drafts).toEqual([]);
  });

  it("cancels a Library-making page job as member_off when Pim is removed mid-flight, keeping zero Library items or drafts", async () => {
    const shop = await setupShop("Page Mid-Remove Shop");
    const owner = (await linkedOwner(shop)).headers;
    await shopConsents(shop.tenant);

    const inner = standInProvider();
    let removed = false;
    const removeDuringPage: ModelProvider = {
      ...inner,
      async complete(request) {
        if (!removed) {
          removed = true;
          await removeBuiltInMember(owner, "pim");
        }
        return {
          ...(await inner.complete(request)),
          text: "# Care Guide\n\nKeep cold and drink within three days.",
        };
      },
    };

    const result = await runWorker(
      flowEnv,
      { tenant: shop.tenant, member: "pim", job: { kind: "page", topic: "Care guide" }, startedBy: OPS },
      { flags: flagsOn, provider: removeDuringPage },
    );
    expect(removed).toBe(true);
    expect(result).toMatchObject({ ok: true, member: "pim", outcome: "cancelled", reason: "member_off" });
    if (!result.ok) throw new Error("expected ok");

    expect((await taskExport(shop.tenant, result.taskId)).drafts).toEqual([]);
    const madeList = await asSession<{ items: unknown[] }>(owner, "GET", "/v1/made");
    expect(madeList.status).toBe(200);
    expect(madeList.body.items).toEqual([]);
  });

  it("cancels as member_off without calling the model when the target member is removed during a pass-on handoff", async () => {
    const shop = await setupShop("Handoff Mid-Remove Shop");
    const owner = (await linkedOwner(shop)).headers;
    await shopConsents(shop.tenant);

    let removedPim = false;
    let modelCalls = 0;
    const inner = standInProvider();
    const spyProvider: ModelProvider = {
      ...inner,
      async complete(request) {
        modelCalls += 1;
        return inner.complete(request);
      },
    };

    // Intercept Nam's handoff finish right before Pim's attempt starts, removing Pim from the team.
    const handoffEnv = {
      ...flowEnv,
      TASK: namespaceWith("TASK", (request, _id, real) => {
        const pathname = new URL(request.url).pathname;
        if (!removedPim && request.method === "POST" && pathname.endsWith("/end")) {
          removedPim = true;
          return real().then(async (response) => {
            await removeBuiltInMember(owner, "pim");
            return response;
          });
        }
        return null;
      }),
    } as unknown as Env;

    // Ask Nam to run Pim's post job: Nam passes it on to Pim, who has just been removed.
    const result = await runWorker(
      handoffEnv,
      { tenant: shop.tenant, member: "nam", job: { kind: "post", topic: "Weekend market" }, startedBy: OPS },
      { flags: flagsOn, provider: spyProvider },
    );

    expect(removedPim).toBe(true);
    expect(result).toMatchObject({
      ok: true,
      member: "pim",
      passedFrom: "nam",
      outcome: "cancelled",
      reason: "member_off",
    });
    expect(modelCalls).toBe(0);
    if (!result.ok) throw new Error("expected ok");
    expect((await taskExport(shop.tenant, result.taskId)).drafts).toEqual([]);
  });

  it("propagates blocked to waiting dependents when a Wave 1 member is removed mid-multi-member job, and refuses Wave 2 if its member left during Wave 1", async () => {
    // Part A: Wave 1 member (Pim) removed during Wave 1 model call -> Wave 1 cancelled, Wave 2 (Ton) blocked and never started.
    const shopA = await setupShop("MultiJob Wave1 Remove");
    const ownerA = (await linkedOwner(shopA)).headers;
    await shopConsents(shopA.tenant);

    const inner = standInProvider();
    let removedPim = false;
    const removePimMidWave1: ModelProvider = {
      ...inner,
      async complete(request) {
        if (!removedPim) {
          removedPim = true;
          await removeBuiltInMember(ownerA, "pim");
        }
        return inner.complete(request);
      },
    };

    const resA = await runMultiMemberJob(
      flowEnv,
      {
        tenant: shopA.tenant,
        groupId: "grp-remove-wave1",
        startedBy: OPS,
        parts: [
          { partId: "pim-post", member: "pim", title: "Draft post", job: { kind: "post", topic: "Promo" } },
          {
            partId: "ton-summary",
            member: "ton",
            title: "Daily recap",
            job: { kind: "daily_summary" },
            dependsOn: ["pim-post"],
          },
        ],
      },
      { flags: flagsOn, provider: removePimMidWave1 },
    );
    expect(removedPim).toBe(true);
    expect(resA.ok).toBe(true);
    if (!resA.ok) return;
    expect(resA.plan.parts.find((p) => p.partId === "pim-post")).toMatchObject({ status: "cancelled", reason: "member_off" });
    expect(resA.plan.parts.find((p) => p.partId === "ton-summary")).toMatchObject({
      status: "blocked",
      blockedBy: "pim-post",
      reason: "dependency_cancelled",
    });
    expect(resA.runs["ton-summary"]).toBeUndefined();
    expect(resA.plan.parts.find((p) => p.partId === "ton-summary")?.taskId).toBeUndefined();

    // Part B: Wave 2 member (Ton) removed while Wave 1 (Pim) runs -> Wave 1 succeeds, Wave 2 refuses member_off with 0 model calls for Ton, Wave 3 blocked.
    const shopB = await setupShop("MultiJob Wave2 Remove");
    const ownerB = (await linkedOwner(shopB)).headers;
    await shopConsents(shopB.tenant);

    let removedTon = false;
    let modelCallsB = 0;
    const removeTonDuringWave1: ModelProvider = {
      ...inner,
      async complete(request) {
        modelCallsB += 1;
        if (!removedTon) {
          removedTon = true;
          await removeBuiltInMember(ownerB, "ton");
        }
        return inner.complete(request);
      },
    };

    const resB = await runMultiMemberJob(
      flowEnv,
      {
        tenant: shopB.tenant,
        groupId: "grp-remove-wave2",
        startedBy: OPS,
        parts: [
          { partId: "pim-post", member: "pim", title: "Draft post", job: { kind: "post", topic: "Promo" } },
          {
            partId: "ton-sheet",
            member: "ton",
            title: "Price list",
            job: { kind: "price_sheet", topic: "Drinks" },
            dependsOn: ["pim-post"],
          },
          {
            partId: "pim-followup",
            member: "pim",
            title: "Follow-up page",
            job: { kind: "page", topic: "Menu FAQ" },
            dependsOn: ["ton-sheet"],
          },
        ],
      },
      { flags: flagsOn, provider: removeTonDuringWave1 },
    );
    expect(removedTon).toBe(true);
    expect(resB.ok).toBe(true);
    if (!resB.ok) return;
    expect(modelCallsB).toBe(1); // Only Wave 1 (Pim) called the model; Ton never ran.
    expect(resB.plan.parts.find((p) => p.partId === "pim-post")).toMatchObject({ status: "done" });
    expect(resB.plan.parts.find((p) => p.partId === "ton-sheet")).toMatchObject({ status: "failed", reason: "member_off" });
    expect(resB.runs["ton-sheet"]).toEqual({ ok: false, status: 409, error: "member_off" });
    expect(resB.plan.parts.find((p) => p.partId === "pim-followup")).toMatchObject({
      status: "blocked",
      blockedBy: "ton-sheet",
      reason: "dependency_failed",
    });
    expect(resB.runs["pim-followup"]).toBeUndefined();
    expect(resB.plan.parts.find((p) => p.partId === "pim-followup")?.taskId).toBeUndefined();
  });

  it("skips a routine occurrence as member_off and auto-pauses the routine when its member is removed mid-run", async () => {
    const shop = await setupShop("Routine Mid-Remove Shop");
    const owner = (await linkedOwner(shop)).headers;
    await shopConsents(shop.tenant);

    const made = await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines", {
      name: "Friday promo post",
      action: "draft",
      member: "pim",
      trigger: { kind: "daily", at: "09:00" },
    });
    expect(made.status).toBe(200);
    const routineId = made.body.routine.id;

    const inner = standInProvider();
    let removed = false;
    const removeDuringRoutine: ModelProvider = {
      ...inner,
      async complete(request) {
        if (!removed) {
          removed = true;
          await removeBuiltInMember(owner, "pim");
        }
        return inner.complete(request);
      },
    };

    const outcome = await runRoutineOccurrence(
      flowEnv,
      { tenant: shop.tenant, routineId, instant: Date.now(), late: false },
      {
        flags: async () => ({ officeCloud: true, officeRoutines: true, officeExternalWrites: true }),
        provider: removeDuringRoutine,
      },
    );

    expect(removed).toBe(true);
    expect(outcome).toMatchObject({ status: "skipped", reason: "member_off", taskId: expect.any(String) });
    if ("taskId" in outcome && outcome.taskId) {
      expect((await taskExport(shop.tenant, outcome.taskId)).drafts).toEqual([]);
    }
    const list = await asSession<{ routines: (RoutineView & { pausedReason?: string })[] }>(owner, "GET", "/v1/routines");
    expect(list.status).toBe(200);
    const stored = list.body.routines.find((r) => r.id === routineId);
    expect(stored).toMatchObject({ paused: true, pausedReason: "member_removed" });
  });

  it("cancels a colleague ask as member_off, closes the asking live step failed, and leaves mail un-wedged when the asked member is removed mid-run", async () => {
    const shop = await setupShop("Colleague Mid-Remove Shop");
    await shopConsents(shop.tenant);

    // Pin the payment timestamp before recording it so advancing +DAY_MS cannot straddle Asia/Bangkok midnight.
    const paymentDayMs = Date.now();
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(paymentDayMs);

    // Record one payment on paymentDayMs so Ton calls the model during daily_summary the next day.
    expect(
      (
        await admin("POST", "/v1/admin/pilot/payments", {
          tenant: shop.tenant,
          orderRef: "SP-REM-386",
          amountSatang: 32_000,
          promptPayId: "0812345678",
        })
      ).status,
    ).toBe(200);

    // Advance the clock to tomorrow BEFORE creating the owner session and Nam's attempt so both leases stay live.
    nowSpy.mockReturnValue(paymentDayMs + DAY_MS);
    const owner = await linkedOwner(shop);

    const namTaskId = await shopTask(shop.tenant);
    const namAttempt = await startAttempt(flowEnv, { tenant: shop.tenant, taskId: namTaskId, executorId: "nam", startedBy: OPS }, { flags: flagsOn });
    if (!namAttempt.ok) throw new Error(namAttempt.error);
    const namPort = workerPort(flowEnv, namAttempt.job, { flags: flagsOn });

    const inner = standInProvider();
    let removedTon = false;
    const removeTonMidAsk: ModelProvider = {
      ...inner,
      async complete(request) {
        if (!removedTon) {
          removedTon = true;
          await removeBuiltInMember(owner.headers, "ton");
        }
        return inner.complete(request);
      },
    };

    const asked = await askColleague(
      flowEnv,
      {
        tenant: shop.tenant,
        key: "ask-ton-mid-remove",
        fromMember: "nam",
        fromTurnId: namAttempt.job.attemptId,
        toMember: "ton",
        question: "Summarize yesterday's sales.",
        job: { kind: "daily_summary" },
        startedBy: OPS,
        fromPort: namPort,
      },
      { flags: flagsOn, provider: removeTonMidAsk },
    );

    expect(removedTon).toBe(true);
    expect(asked).toEqual({ ok: false, status: 409, error: "member_off" });

    const listed = await (
      await taskStub(namTaskId).fetch(new Request("https://task/listing", { headers: { "x-tenant": shop.tenant } }))
    ).json<ListedTask>();
    const steps = foldLiveSteps(
      listed.events.map((ev) => ({ ...(ev.attemptId ? { attemptId: ev.attemptId } : {}), at: ev.at, event: ev.event })),
    );
    expect(steps.some((s) => s.kind === "ask_member" && s.askedMember === "ton" && s.status === "failed" && s.reason === "member_off"))
      .toBe(true);

    // Ton's team-mail queue must be settled (never stuck in running or starting).
    const mail = await readMemberExchanges(flowEnv, shop.tenant, "ton");
    expect(mail).not.toBeNull();
    expect(mail!.queue.total).toBe(0);
    expect(mail!.queue.deliveries.some((d) => d.status === "running" || d.status === "starting")).toBe(false);
  });
});
