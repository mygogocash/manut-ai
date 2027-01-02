import type { ApprovalRequest } from "@manut/approval-core";
import { draftFromPreset, MAX_MEMBER_SENTENCE_CHARS, type CharacterProfile } from "@manut/character-agents";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { foldLiveSteps } from "../../../packages/agent-events/src/liveSteps";
import worker, { type Env } from "../src/index";
import { startAttempt, workerPort, type JobFlags } from "../src/job-flow";
import { standInProvider, type ModelProvider } from "../src/model-provider";
import { runRoutineOccurrence, type RoutineView } from "../src/routines";
import type { ListedTask } from "../src/task-listing";
import { tenantCall } from "../src/tenant-data";
import { askColleague, readMemberExchanges, runWorker } from "../src/workers";
import { tenantSession } from "./authenticated-fixtures";
import {
  admin,
  asSession,
  auditEntries,
  bindings,
  call,
  CUSTOMER,
  forgetTodaysMakes,
  joinHelper,
  linkedOwner,
  ownerSession,
  setFlags,
  setupShop,
  shopConsents,
  shopTask,
  signIn,
  signInAgain,
  storedRequest,
  stubLine,
  taskStub,
} from "./people-fixtures";

// Server-side refusal boundaries and two-window concurrency around team members and their powers:
// - Auth, role, method, non-shop, body-shape, and internal DO header refusals on /v1/team/powers and /v1/team/members/propose.
// - Strict rejection of "allowed" / unknown choices, read toggles, cross-member capabilities, unknown/talk-only members,
//   and cross-tenant access.
// - Member removal approval refusals (missing, unknown, pending, declined, wrong member, consumed replay) and preservation of
//   "never" powers across member removal and re-add.
// - Mid-flight night-reply allowance refusal when reply_customers switches to "never", and colleague ask refusal under "never".
// - Two owner windows / sessions racing on independent powers, stale character patches, custom member deletion, and removals.

const flowEnv = { ...bindings, MODEL_PROVIDER: "stand-in" } as Env;
const flagsOn: JobFlags = async () => ({ officeCloud: true, officeExternalWrites: true });
const OPS = { kind: "operator" as const, email: "ops@manut.test" };
const DAY_MS = 24 * 60 * 60 * 1000;

let line: ReturnType<typeof stubLine>;

beforeEach(async () => {
  await forgetTodaysMakes();
  expect((await setFlags({ officeInbound: true, officeCloud: true, officeExternalWrites: true, officeRoutines: true })).status)
    .toBe(200);
  line = stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function customerWrites(tenant: string, connectionId: string, text: string): Promise<string> {
  const response = await tenantCall(bindings, tenant, "/pilot/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-pilot": "1" },
    body: JSON.stringify({
      tenant,
      connectionId,
      events: [{ webhookEventId: crypto.randomUUID(), lineUserId: CUSTOMER, text }],
    }),
  });
  expect(response.status).toBe(200);
  const { created } = await response.json<{ created: { id: string }[] }>();
  return created[0]!.id;
}

function bangkokHHMM(ms: number): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Bangkok",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(ms));
}

async function rawSession(
  headers: { authorization?: string },
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; cacheControl: string | null; body: Record<string, unknown> }> {
  const response = await call(path, {
    method,
    headers: { ...headers, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return {
    status: response.status,
    cacheControl: response.headers.get("cache-control"),
    body: await response.json<Record<string, unknown>>(),
  };
}

describe("what the server refuses around members and their powers", () => {
  it("refuses unauthenticated, helper, wrong-method, personal-account, bad-body, and unauthenticated-DO power requests", async () => {
    const shop = await setupShop("Refusal Gate Shop");
    const owner = (await linkedOwner(shop)).headers;
    const helper = await joinHelper(shop);
    const personal = await signIn();

    // Missing or bogus bearer tokens are rejected 401.
    for (const headers of [{}, { authorization: "Bearer not-a-real-session" }]) {
      expect((await asSession(headers, "GET", "/v1/team/powers?member=nam")).status).toBe(401);
      expect(
        (await asSession(headers, "POST", "/v1/team/powers", { member: "nam", power: "reply_customers", answer: "never" }))
          .status,
      ).toBe(401);
      expect((await asSession(headers, "POST", "/v1/team/members/propose", { sentence: "Draft replies" })).status).toBe(401);
    }

    // Helper sessions are refused 403 owner_only on every team management and power route.
    const helperCalls: [string, string, unknown?][] = [
      ["GET", "/v1/team/powers?member=nam"],
      ["POST", "/v1/team/powers", { member: "nam", power: "reply_customers", answer: "never" }],
      ["POST", "/v1/team/members/propose", { sentence: "Draft replies" }],
      ["POST", "/v1/team/add", { member: "nam" }],
      ["POST", "/v1/team/member/pause", { member: "nam" }],
      ["POST", "/v1/team/removal", { member: "nam" }],
      ["POST", "/v1/team/removal/decision", { approval: "appr-1", seenRevision: 1, approve: true }],
      ["POST", "/v1/team/remove", { member: "nam", approval: "appr-1" }],
    ];
    for (const [method, path, body] of helperCalls) {
      const res = await asSession<{ error: string }>(helper.headers, method, path, body);
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(res.body.error, `${method} ${path}`).toBe("owner_only");
    }

    // Unsupported HTTP methods return 404 not_found.
    for (const [method, path] of [
      ["PUT", "/v1/team/powers"],
      ["PATCH", "/v1/team/powers"],
      ["DELETE", "/v1/team/powers?member=nam"],
      ["GET", "/v1/team/members/propose"],
      ["PUT", "/v1/team/members/propose"],
      ["DELETE", "/v1/team/members/propose"],
    ] as const) {
      const res = await asSession<{ error: string }>(owner, method, path, method === "GET" || method === "DELETE" ? undefined : {});
      expect(res.status, `${method} ${path}`).toBe(404);
      expect(res.body.error).toBe("not_found");
    }

    // A personal sign-in whose tenant is not a pilot shop receives 404 not_found and writes nothing.
    expect((await asSession(personal.headers, "GET", "/v1/team/powers?member=nam")).status).toBe(404);
    expect(
      (await asSession(personal.headers, "POST", "/v1/team/powers", { member: "nam", power: "reply_customers", answer: "never" }))
        .status,
    ).toBe(404);
    expect((await asSession(personal.headers, "POST", "/v1/team/members/propose", { sentence: "Draft replies" })).status)
      .toBe(404);

    // Body naming `tenant`, bad `expectedShop`, mismatched `expectedShop`, extra/missing keys, or overlong fields fail closed.
    const badPowerBodies: [Record<string, unknown>, number, string][] = [
      [{ member: "nam", power: "reply_customers", answer: "never", tenant: shop.tenant }, 400, "invalid_request"],
      [{ member: "nam", power: "reply_customers", answer: "never", expectedShop: "" }, 400, "invalid_request"],
      [{ member: "nam", power: "reply_customers", answer: "never", expectedShop: "a".repeat(257) }, 400, "invalid_request"],
      [{ member: "nam", power: "reply_customers", answer: "never", expectedShop: 123 }, 400, "invalid_request"],
      [{ member: "nam", power: "reply_customers", answer: "never", expectedShop: "other-shop-999" }, 409, "shop_mismatch"],
      [{ member: "nam", power: "reply_customers", answer: "never", allowed: true }, 400, "invalid_request"],
      [{ member: "nam", answer: "never" }, 400, "invalid_request"],
      [{ member: "nam", power: "", answer: "never" }, 400, "invalid_request"],
      [{ member: "nam", power: "a".repeat(65), answer: "never" }, 400, "invalid_request"],
      [{ member: 123, power: "reply_customers", answer: "never" }, 400, "invalid_request"],
    ];
    for (const [body, status, error] of badPowerBodies) {
      const res = await rawSession(owner, "POST", "/v1/team/powers", body);
      expect(res.status, JSON.stringify(body)).toBe(status);
      expect(res.body.error, JSON.stringify(body)).toBe(error);
      if (status !== 409 && !("tenant" in body) && !("expectedShop" in body)) {
        expect(res.cacheControl).toBe("no-store");
      }
    }

    const badProposeBodies: [Record<string, unknown>, number, string][] = [
      [{ sentence: "Draft replies", tenant: shop.tenant }, 400, "invalid_request"],
      [{ sentence: "Draft replies", expectedShop: "other-shop-999" }, 409, "shop_mismatch"],
      [{ sentence: "Draft replies", jobKind: "reply" }, 400, "invalid_request"],
      [{}, 400, "invalid_request"],
      [{ sentence: 42 }, 400, "invalid_request"],
      [{ sentence: "   " }, 400, "empty"],
      [{ sentence: "a".repeat(MAX_MEMBER_SENTENCE_CHARS + 1) }, 400, "too_long"],
    ];
    for (const [body, status, error] of badProposeBodies) {
      const res = await rawSession(owner, "POST", "/v1/team/members/propose", body);
      expect(res.status, JSON.stringify(body)).toBe(status);
      expect(res.body.error, JSON.stringify(body)).toBe(error);
    }

    // Internal TenantObject power writes without x-routines: 1 fail closed 403 forbidden.
    const directDo = await tenantCall(bindings, shop.tenant, "/routines/team/powers", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tenant: shop.tenant, member: "nam", power: "reply_customers", answer: "never" }),
    });
    expect(directDo.status).toBe(403);
    expect(await directDo.json()).toEqual({ error: "forbidden" });

    // Confirm nothing was mutated by any refused request above, and GET returns Cache-Control: no-store.
    const after = await rawSession(owner, "GET", "/v1/team/powers?member=nam");
    expect(after.status).toBe(200);
    expect(after.cacheControl).toBe("no-store");
    expect(after.body).toEqual({ member: "nam", never: [] });
  });

  it("refuses unknown/talk-only members, choice smuggling, read toggles, cross-member powers, and cross-tenant writes", async () => {
    const shopA = await setupShop("Shop A Powers");
    const ownerA = (await linkedOwner(shopA)).headers;
    const shopB = await setupShop("Shop B Powers");
    const ownerB = (await linkedOwner(shopB)).headers;

    // Create one talk-only custom member and three custom working members (reply, page, daily_summary) on Shop A.
    const saveChar = async (profile: Record<string, unknown>) => {
      const res = await asSession<{ character: CharacterProfile }>(ownerA, "POST", "/v1/team/characters", {
        character: profile,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return res.body.character;
    };
    await saveChar({ ...draftFromPreset("research_analyst"), id: "ch-talk-ref", name: "Talk Ref" });
    await saveChar({
      ...draftFromPreset("sales_closer"),
      id: "ch-reply-ref",
      name: "Reply Ref",
      jobKind: "reply",
      sentence: "Draft LINE replies",
    });
    await saveChar({
      ...draftFromPreset("content_creator"),
      id: "ch-page-ref",
      name: "Page Ref",
      jobKind: "page",
      sentence: "Write product pages",
    });
    await saveChar({
      ...draftFromPreset("bookkeeper"),
      id: "ch-sum-ref",
      name: "Summary Ref",
      jobKind: "daily_summary",
      sentence: "Summarize daily sales",
    });

    // Unknown, non-editable, prototype-named, and talk-only members fail closed on GET and POST.
    for (const badMember of ["nobody", "buddy", "kit", "manut", "constructor", "__proto__", "ch-missing-1", "ch-talk-ref"]) {
      const g = await asSession<{ error: string }>(ownerA, "GET", `/v1/team/powers?member=${encodeURIComponent(badMember)}`);
      expect(g.status, `GET ${badMember}`).toBe(404);
      expect(g.body.error).toBe("not_found");

      const p = await asSession<{ error: string }>(ownerA, "POST", "/v1/team/powers", {
        member: badMember,
        power: "reply_customers",
        answer: "never",
      });
      const expectedStatus = badMember.startsWith("ch-") ? 404 : 400;
      const expectedError = badMember.startsWith("ch-") ? "unknown_member" : "invalid_request";
      expect(p.status, `POST ${badMember}`).toBe(expectedStatus);
      expect(p.body.error, `POST ${badMember}`).toBe(expectedError);
    }

    // Write-choice smuggling on POST /v1/team/powers is refused 400 not_offered.
    for (const badAnswer of ["allowed", "auto", "ASK", "NEVER", "", true, null, 1]) {
      const res = await asSession<{ error: string }>(ownerA, "POST", "/v1/team/powers", {
        member: "nam",
        power: "reply_customers",
        answer: badAnswer,
      });
      expect(res.status, String(badAnswer)).toBe(400);
      expect(res.body.error, String(badAnswer)).toBe("not_offered");
    }

    // Every read capability across built-in and custom working members is refused 400 not_offered.
    const readPairs: [string, string][] = [
      ["nam", "read_orders"],
      ["nam", "order_status"],
      ["pim", "draft_posts"],
      ["ton", "read_payments"],
      ["ton", "check_slips"],
      ["ton", "draft_books"],
      ["ch-reply-ref", "read_orders"],
      ["ch-reply-ref", "order_status"],
      ["ch-page-ref", "draft_posts"],
      ["ch-sum-ref", "draft_books"],
    ];
    for (const [member, power] of readPairs) {
      for (const answer of ["never", "ask"] as const) {
        const res = await asSession<{ error: string }>(ownerA, "POST", "/v1/team/powers", { member, power, answer });
        expect(res.status, `${member}.${power}=${answer}`).toBe(400);
        expect(res.body.error, `${member}.${power}=${answer}`).toBe("not_offered");
      }
    }

    // Cross-member capabilities and unowned custom capabilities are refused 400 unknown_capability.
    const crossPairs: [string, string][] = [
      ["nam", "publish_posts"],
      ["nam", "run_command"],
      ["pim", "append_books"],
      ["ton", "reply_customers"],
      ["ch-reply-ref", "place_orders"],
      ["ch-sum-ref", "append_books"],
      ["ch-page-ref", "publish_posts"],
    ];
    for (const [member, power] of crossPairs) {
      const res = await asSession<{ error: string }>(ownerA, "POST", "/v1/team/powers", {
        member,
        power,
        answer: "never",
      });
      expect(res.status, `${member}.${power}`).toBe(400);
      expect(res.body.error, `${member}.${power}`).toBe("unknown_capability");
    }

    // Cross-tenant isolation: Shop B cannot view or mutate Shop A's custom member, and mutating Shop B's Nam leaves Shop A untouched.
    expect((await asSession(ownerB, "GET", "/v1/team/powers?member=ch-reply-ref")).status).toBe(404);
    expect(
      (await asSession(ownerB, "POST", "/v1/team/powers", { member: "ch-reply-ref", power: "reply_customers", answer: "never" }))
        .status,
    ).toBe(404);
    expect(
      (await asSession(ownerB, "POST", "/v1/team/powers", { member: "nam", power: "reply_customers", answer: "never" })).status,
    ).toBe(200);
    expect((await asSession(ownerA, "GET", "/v1/team/powers?member=nam")).body).toEqual({ member: "nam", never: [] });
  });

  it("refuses unauthorized or mismatched member removals and keeps prior never powers when a removed member is re-added", async () => {
    const shop = await setupShop("Removal Approval Shop");
    const owner = (await linkedOwner(shop)).headers;

    // Set reply_customers to never before testing removal approvals and re-add persistence.
    expect(
      (await asSession(owner, "POST", "/v1/team/powers", { member: "nam", power: "reply_customers", answer: "never" })).status,
    ).toBe(200);

    // 1) Missing approval field -> 400 invalid_request.
    expect(await asSession<{ error: string }>(owner, "POST", "/v1/team/remove", { member: "nam" })).toEqual({
      status: 400,
      body: { error: "invalid_request" },
    });

    // 2) Unknown approval id -> 404 approval_not_found.
    const missing = await asSession<{ error: string }>(owner, "POST", "/v1/team/remove", {
      member: "nam",
      approval: "00000000-0000-0000-0000-000000000000",
    });
    expect(missing).toEqual({ status: 404, body: { error: "approval_not_found" } });

    // 3) Pending (undecided) approval -> 409 approval_required.
    const pendingAsk = await asSession<{ request: ApprovalRequest }>(owner, "POST", "/v1/team/removal", { member: "nam" });
    expect(pendingAsk.status).toBe(200);
    const pendingUse = await asSession<{ error: string }>(owner, "POST", "/v1/team/remove", {
      member: "nam",
      approval: pendingAsk.body.request.id,
    });
    expect(pendingUse).toEqual({ status: 409, body: { error: "approval_required" } });

    // 4) Declined approval -> 409 approval_declined.
    expect(
      (
        await asSession(owner, "POST", "/v1/team/removal/decision", {
          approval: pendingAsk.body.request.id,
          seenRevision: pendingAsk.body.request.revision,
          approve: false,
        })
      ).status,
    ).toBe(200);
    const declinedUse = await asSession<{ error: string }>(owner, "POST", "/v1/team/remove", {
      member: "nam",
      approval: pendingAsk.body.request.id,
    });
    expect(declinedUse).toEqual({ status: 409, body: { error: "approval_declined" } });

    // 5) Approved removal for Pim cannot remove Nam -> 409 approval_mismatch.
    const pimAsk = await asSession<{ request: ApprovalRequest }>(owner, "POST", "/v1/team/removal", { member: "pim" });
    expect(pimAsk.status).toBe(200);
    expect(
      (
        await asSession(owner, "POST", "/v1/team/removal/decision", {
          approval: pimAsk.body.request.id,
          seenRevision: pimAsk.body.request.revision,
          approve: true,
        })
      ).status,
    ).toBe(200);
    const mismatch = await asSession<{ error: string }>(owner, "POST", "/v1/team/remove", {
      member: "nam",
      approval: pimAsk.body.request.id,
    });
    expect(mismatch).toEqual({ status: 409, body: { error: "approval_mismatch" } });

    // Confirm neither Nam nor Pim was removed by any of the refused attempts above.
    const teamBefore = await asSession<{ team: { members: string[] } }>(owner, "GET", "/v1/routines");
    expect(teamBefore.status).toBe(200);
    expect(teamBefore.body.team.members).toEqual(expect.arrayContaining(["nam", "pim"]));

    // 6) Valid approval removes Nam once; re-adding Nam preserves prior "never" powers and replaying the consumed approval fails.
    const namAsk = await asSession<{ request: ApprovalRequest }>(owner, "POST", "/v1/team/removal", { member: "nam" });
    expect(namAsk.status).toBe(200);
    expect(
      (
        await asSession(owner, "POST", "/v1/team/removal/decision", {
          approval: namAsk.body.request.id,
          seenRevision: namAsk.body.request.revision,
          approve: true,
        })
      ).status,
    ).toBe(200);
    expect(
      (await asSession(owner, "POST", "/v1/team/remove", { member: "nam", approval: namAsk.body.request.id })).status,
    ).toBe(200);

    expect((await asSession(owner, "POST", "/v1/team/add", { member: "nam" })).status).toBe(200);
    expect((await asSession(owner, "GET", "/v1/team/powers?member=nam")).body).toEqual({
      member: "nam",
      never: ["reply_customers"],
    });
    const replay = await asSession<{ error: string }>(owner, "POST", "/v1/team/remove", {
      member: "nam",
      approval: namAsk.body.request.id,
    });
    expect(replay).toEqual({ status: 409, body: { error: "approval_consumed" } });
  });

  it("blocks an already-granted night-reply allowance if reply_customers is switched to never mid-run, and refuses colleague asks under never", async () => {
    const shop = await setupShop("Night Power Fence Shop");
    await shopConsents(shop.tenant);
    expect(
      (
        await admin("POST", "/v1/admin/pilot/payments", {
          tenant: shop.tenant,
          orderRef: "ORD-3860",
          amountSatang: 45_000,
          promptPayId: "0812345678",
        })
      ).status,
    ).toBe(200);
    const msgId = await customerWrites(shop.tenant, shop.connectionId, "Where is my order ORD-3860?");

    // Advance past 3-day practice mode into a Bangkok night window (22:30) and mint the shop's owner session at that clock.
    let nightMs = Date.now() + 4 * DAY_MS;
    while (bangkokHHMM(nightMs) !== "22:30") nightMs += 60_000;
    vi.spyOn(Date, "now").mockReturnValue(nightMs);
    const owner = await tenantSession(shop.tenant);

    const made = await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines", {
      name: "Night order replies",
      action: "reply",
      trigger: { kind: "window", from: "21:00", to: "08:00" },
    });
    expect(made.status).toBe(200);
    const routineId = made.body.routine.id;
    expect(
      (await asSession(owner, "POST", "/v1/routines/allowance", { routineId, scope: "order_status_reply" })).status,
    ).toBe(200);

    // Flip Nam's reply_customers to "never" DURING Nam's model call (after worker decide passed, before replyUnderAllowance).
    const base = standInProvider();
    let flipped = false;
    const flipMidDraft: ModelProvider = {
      ...base,
      async complete(req) {
        if (!flipped) {
          flipped = true;
          const res = await asSession(owner, "POST", "/v1/team/powers", {
            member: "nam",
            power: "reply_customers",
            answer: "never",
          });
          expect(res.status).toBe(200);
        }
        return base.complete(req);
      },
    };

    const run = await runRoutineOccurrence(
      flowEnv,
      { tenant: shop.tenant, routineId, instant: nightMs, late: false },
      {
        flags: async () => ({ officeCloud: true, officeRoutines: true, officeExternalWrites: true }),
        provider: flipMidDraft,
      },
    );
    expect(flipped).toBe(true);
    expect(run.status).toBe("done");
    // Despite the pre-existing night allowance, replyUnderAllowance failed closed on "never" and sent ZERO LINE pushes.
    expect(line.pushes()).toBe(0);
    expect((await auditEntries(shop.tenant)).some((entry) => entry.action === "reply.allowed")).toBe(false);

    // Confirm replyUnderAllowance actually proposed the reply and kept it pending for the owner (not skipped/thrown early).
    const listedActions = await admin<{ actions: { taskId: string; actionId: string; state: string }[] }>(
      "GET",
      `/v1/admin/pilot/actions?tenant=${encodeURIComponent(shop.tenant)}`,
    );
    expect(listedActions.status).toBe(200);
    expect(listedActions.body.actions).toHaveLength(1);
    const pendingReply = listedActions.body.actions[0]!;
    expect(pendingReply.state).toBe("proposed");
    const stored = await storedRequest(shop.tenant, pendingReply.taskId, pendingReply.actionId);
    expect(stored.action.state).toBe("proposed");
    expect(stored.record.status).toBe("pending");

    const updatesRes = await tenantCall(bindings, shop.tenant, `/updates/export?tenant=${encodeURIComponent(shop.tenant)}`);
    expect(updatesRes.status).toBe(200);
    const { posts } = await updatesRes.json<{
      posts: { kind: string; member?: string; params?: Record<string, unknown> }[];
    }>();
    expect(posts).toContainEqual(
      expect.objectContaining({
        kind: "night.replied",
        member: "nam",
        params: expect.objectContaining({ routineId, count: 0, waiting: 1 }),
      }),
    );

    // With Nam's reply_customers now "never", a colleague ask from Ton to Nam also fails closed with 0 model calls and no wedged mail queue.
    const tonTaskId = await shopTask(shop.tenant);
    const tonAttempt = await startAttempt(flowEnv, { tenant: shop.tenant, taskId: tonTaskId, executorId: "ton", startedBy: OPS }, { flags: flagsOn });
    if (!tonAttempt.ok) throw new Error(tonAttempt.error);
    const tonPort = workerPort(flowEnv, tonAttempt.job, { flags: flagsOn });

    let colleagueModelCalls = 0;
    const countingProvider: ModelProvider = {
      ...base,
      async complete(req) {
        colleagueModelCalls += 1;
        return base.complete(req);
      },
    };
    const colleague = await askColleague(
      flowEnv,
      {
        tenant: shop.tenant,
        key: "ask-nam-while-never",
        fromMember: "ton",
        fromTurnId: tonAttempt.job.attemptId,
        toMember: "nam",
        question: "Please reply to this order question.",
        job: { kind: "reply", messageId: msgId },
        startedBy: OPS,
        fromPort: tonPort,
      },
      { flags: flagsOn, provider: countingProvider },
    );
    expect(colleague).toEqual({ ok: false, status: 500, error: "never" });
    expect(colleagueModelCalls).toBe(0);

    const listed = await (
      await taskStub(tonTaskId).fetch(new Request("https://task/listing", { headers: { "x-tenant": shop.tenant } }))
    ).json<ListedTask>();
    const steps = foldLiveSteps(
      listed.events.map((ev) => ({ ...(ev.attemptId ? { attemptId: ev.attemptId } : {}), at: ev.at, event: ev.event })),
    );
    expect(steps.some((s) => s.kind === "ask_member" && s.askedMember === "nam" && s.status === "failed" && s.reason === "never"))
      .toBe(true);
    const namMail = await readMemberExchanges(flowEnv, shop.tenant, "nam");
    expect(namMail).not.toBeNull();
    expect(namMail!.queue.total).toBe(0);
    expect(namMail!.queue.deliveries.some((d) => d.status === "running" || d.status === "starting")).toBe(false);
  });
});

describe("two owner windows open at once against the server", () => {
  it("preserves both concurrent power toggles on different powers without a lost update", async () => {
    const shop = await setupShop("Two Windows Server Shop");
    const ownerA = await linkedOwner(shop);
    const deviceB = await signInAgain(ownerA.person);
    const ownerBHeaders = await ownerSession(deviceB, shop);

    const [resA, resB] = await Promise.all([
      asSession<{ member: string; never: string[] }>(ownerA.headers, "POST", "/v1/team/powers", {
        member: "nam",
        power: "reply_customers",
        answer: "never",
        expectedShop: shop.tenant,
      }),
      asSession<{ member: string; never: string[] }>(ownerBHeaders, "POST", "/v1/team/powers", {
        member: "nam",
        power: "place_orders",
        answer: "never",
        expectedShop: shop.tenant,
      }),
    ]);
    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);

    const readA = await asSession<{ member: string; never: string[] }>(ownerA.headers, "GET", "/v1/team/powers?member=nam");
    const readB = await asSession<{ member: string; never: string[] }>(ownerBHeaders, "GET", "/v1/team/powers?member=nam");
    expect(readA.body).toEqual({ member: "nam", never: ["reply_customers", "place_orders"] });
    expect(readB.body).toEqual({ member: "nam", never: ["reply_customers", "place_orders"] });
  });

  it("refuses Window B's stale character PATCH after Window A changed a power or deleted the custom member", async () => {
    const shop = await setupShop("Two Windows Custom Shop");
    const ownerA = await linkedOwner(shop);
    const deviceB = await signInAgain(ownerA.person);
    const ownerBHeaders = await ownerSession(deviceB, shop);

    const created = await asSession<{ character: CharacterProfile }>(ownerA.headers, "POST", "/v1/team/characters", {
      character: {
        ...draftFromPreset("sales_closer"),
        id: "ch-two-win-1",
        name: "Mali TwoWin",
        role: "Drafts customer replies",
        jobKind: "reply",
        sentence: "Draft LINE replies",
        powers: { externalWrites: "ask", shellCommands: "never", spendMoney: "never" },
      },
    });
    expect(created.status).toBe(200);
    const initial = created.body.character;

    // Window A sets reply_customers to "never", advancing updatedAt monotonically on the character profile.
    const setNever = await asSession<{ member: string; never: string[] }>(ownerA.headers, "POST", "/v1/team/powers", {
      member: initial.id,
      power: "reply_customers",
      answer: "never",
    });
    expect(setNever.status).toBe(200);
    expect(setNever.body.never).toEqual(["reply_customers"]);

    // Window B sends a stale PATCH carrying the pre-change expectedUpdatedAt and externalWrites: "ask": refused 409 changed!
    const stalePatch = await asSession<{ error: string }>(ownerBHeaders, "PATCH", "/v1/team/characters", {
      character: { ...initial, role: "Stale window edit", neverPowers: [] },
      expectedUpdatedAt: initial.updatedAt,
    });
    expect(stalePatch).toEqual({ status: 409, body: { error: "changed" } });
    expect((await asSession(ownerBHeaders, "GET", `/v1/team/powers?member=${initial.id}`)).body).toEqual({
      member: initial.id,
      never: ["reply_customers"],
    });

    // Window A deletes the custom member; Window B's stale reads, power writes, and PATCH all fail closed 404.
    expect((await asSession(ownerA.headers, "DELETE", `/v1/team/characters?id=${initial.id}`)).status).toBe(200);
    expect((await asSession(ownerBHeaders, "GET", `/v1/team/powers?member=${initial.id}`)).status).toBe(404);
    expect(
      (await asSession(ownerBHeaders, "POST", "/v1/team/powers", { member: initial.id, power: "reply_customers", answer: "ask" }))
        .status,
    ).toBe(404);
    expect(
      (await asSession(ownerBHeaders, "PATCH", "/v1/team/characters", { character: { ...initial, role: "Late edit" } })).status,
    ).toBe(404);
  });

  it("handles two owner windows racing to remove the same member without double-removing", async () => {
    const shop = await setupShop("Two Windows Removal Shop");
    const ownerA = await linkedOwner(shop);
    const deviceB = await signInAgain(ownerA.person);
    const ownerBHeaders = await ownerSession(deviceB, shop);

    const askA = await asSession<{ request: ApprovalRequest }>(ownerA.headers, "POST", "/v1/team/removal", { member: "nam" });
    const askB = await asSession<{ request: ApprovalRequest }>(ownerBHeaders, "POST", "/v1/team/removal", { member: "nam" });
    expect(askA.status).toBe(200);
    expect(askB.status).toBe(200);

    expect(
      (
        await asSession(ownerA.headers, "POST", "/v1/team/removal/decision", {
          approval: askA.body.request.id,
          seenRevision: askA.body.request.revision,
          approve: true,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await asSession(ownerBHeaders, "POST", "/v1/team/removal/decision", {
          approval: askB.body.request.id,
          seenRevision: askB.body.request.revision,
          approve: true,
        })
      ).status,
    ).toBe(200);

    const [remA, remB] = await Promise.all([
      asSession<{ team?: { members: string[] }; error?: string }>(ownerA.headers, "POST", "/v1/team/remove", {
        member: "nam",
        approval: askA.body.request.id,
      }),
      asSession<{ team?: { members: string[] }; error?: string }>(ownerBHeaders, "POST", "/v1/team/remove", {
        member: "nam",
        approval: askB.body.request.id,
      }),
    ]);
    const statuses = [remA.status, remB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 404]);
    const loser = remA.status === 404 ? remA : remB;
    expect(loser.body.error).toBe("not_on_team");

    // Attempting a worker job for removed Nam fails closed with member_off.
    await shopConsents(shop.tenant);
    const msgId = await customerWrites(shop.tenant, shop.connectionId, "Still there?");
    const blocked = await runWorker(
      flowEnv,
      { tenant: shop.tenant, member: "nam", job: { kind: "reply", messageId: msgId }, startedBy: OPS },
      { flags: flagsOn },
    );
    expect(blocked).toEqual({ ok: false, status: 409, error: "member_off" });
  });

  it("returns Cache-Control: no-store on POST /v1/team/members/propose (200 and 400) without persisting any member", async () => {
    const shop = await setupShop("Propose Header Shop");
    const owner = (await linkedOwner(shop)).headers;

    const okCtx = createExecutionContext();
    const okRes = await worker.fetch(
      new Request("https://api.manut.test/v1/team/members/propose", {
        method: "POST",
        headers: { ...owner, "content-type": "application/json" },
        body: JSON.stringify({ sentence: "Draft warm LINE replies for customer questions" }),
      }),
      flowEnv,
      okCtx,
    );
    await waitOnExecutionContext(okCtx);
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("cache-control")).toBe("no-store");

    const badCtx = createExecutionContext();
    const badRes = await worker.fetch(
      new Request("https://api.manut.test/v1/team/members/propose", {
        method: "POST",
        headers: { ...owner, "content-type": "application/json" },
        body: JSON.stringify({ sentence: "Reply to customers without asking me" }),
      }),
      flowEnv,
      badCtx,
    );
    await waitOnExecutionContext(badCtx);
    expect(badRes.status).toBe(400);
    expect(badRes.headers.get("cache-control")).toBe("no-store");
    expect(await badRes.json()).toEqual({ error: "weakens_approvals" });

    // Confirm proposing persisted zero custom members on the server.
    const saved = await asSession<{ characters: unknown[] }>(owner, "GET", "/v1/team/characters");
    expect(saved.status).toBe(200);
    expect(saved.body.characters).toEqual([]);
  });
});
