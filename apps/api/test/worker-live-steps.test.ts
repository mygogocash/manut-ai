import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { foldLiveSteps, type FoldLiveStepsEntry } from "../../../packages/agent-events/src/liveSteps";
import worker, { type Env } from "../src/index";
import type { JobFlags } from "../src/job-flow";
import { standInProvider, type ModelProvider } from "../src/model-provider";
import { listingOf, type ListedTask } from "../src/task-listing";
import type { TaskDocJSON, TaskEventJSON } from "../src/task-object";
import { tenantCall } from "../src/tenant-data";
import { runWorker } from "../src/workers";

// Item 384b end-to-end tests in real workerd: workers emit per-step start and end events,
// `/listing` (`GET /v1/tasks`) carries them cleanly, duplicates collapse to one step, no step
// shows done before the service says so, and customer words / PII stay masked identically to the job.

const bindings = env as unknown as Env;
const flowEnv = { ...bindings, MODEL_PROVIDER: "stand-in" } as Env & { MODEL_PROVIDER: string };
const on: JobFlags = async () => ({ officeCloud: true, officeExternalWrites: true });
const OPS = { kind: "operator", email: "ops@manut.test" } as const;
const OPERATOR = { authorization: "Bearer test-key", "content-type": "application/json" };
const CHANNEL_SECRET = "fixture-line-channel-secret-live-steps-01";
const CHANNEL_TOKEN = "fixture-line-channel-access-token-live-steps-01";
const BOT = `U${"b".repeat(32)}`;
const CUSTOMER = `U${"c".repeat(32)}`;

beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ error: "unexpected_outbound_call" }, { status: 599 }));
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function admin<T>(method: string, path: string, body?: unknown) {
  const context = createExecutionContext();
  Object.defineProperty(context, "access", {
    value: { aud: bindings.ADMIN_ACCESS_AUD, getIdentity: async () => ({ email: OPS.email }) },
    configurable: true,
  });
  const response = await worker.fetch(
    new Request(`https://api.manut.test${path}`, {
      method,
      headers: OPERATOR,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }),
    flowEnv,
    context,
  );
  await waitOnExecutionContext(context);
  return { status: response.status, body: (await response.json()) as T };
}

async function setupShop() {
  const created = await admin<{ tenant: string }>("POST", "/v1/admin/pilot/shops", {
    name: "Baan Somtam",
    ownerName: "Khun Ploy",
  });
  expect(created.status).toBe(200);
  const tenant = created.body.tenant;
  const connected = await admin<{ connectionId: string }>("POST", "/v1/admin/pilot/line-connections", {
    tenant,
    channelId: "2000000099",
    botUserId: BOT,
    channelSecret: CHANNEL_SECRET,
    channelAccessToken: CHANNEL_TOKEN,
  });
  expect(connected.status).toBe(200);
  const consent = await tenantCall(bindings, tenant, "/consent", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tenant, cloudWork: true }),
  });
  expect(consent.status).toBe(200);
  return { tenant, connectionId: connected.body.connectionId };
}

async function customerWrites(shop: { tenant: string; connectionId: string }, text: string): Promise<string> {
  const response = await tenantCall(bindings, shop.tenant, "/pilot/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-pilot": "1" },
    body: JSON.stringify({
      tenant: shop.tenant,
      connectionId: shop.connectionId,
      events: [{ webhookEventId: crypto.randomUUID(), lineUserId: CUSTOMER, text }],
    }),
  });
  expect(response.status).toBe(200);
  const { created } = (await response.json()) as { created: { id: string }[] };
  return created[0]!.id;
}

async function readTaskListing(tenant: string, taskId: string): Promise<ListedTask> {
  const response = await bindings.TASK.get(bindings.TASK.idFromName(taskId)).fetch(
    new Request("https://task/listing", { headers: { "x-tenant": tenant } }),
  );
  expect(response.status).toBe(200);
  return (await response.json()) as ListedTask;
}

describe("live worker steps (item 384b)", () => {
  it("reports each step through /listing, masks all customer words and PII, and deduplicates redeliveries", async () => {
    const s = await setupShop();
    const customerWords = "Deliver 2 somtam to 99 Sukhumvit Soi 11, phone 081-234-5678, email ploy@customer.example";
    const messageId = await customerWrites(s, customerWords);
    const result = await runWorker(
      flowEnv,
      { tenant: s.tenant, member: "nam", job: { kind: "reply", messageId }, startedBy: OPS },
      { flags: on },
    );
    expect(result).toMatchObject({ ok: true, outcome: "done", member: "nam" });
    if (!result.ok) return;

    const listed = await readTaskListing(s.tenant, result.taskId);
    const liveEvents = listed.events.filter(
      (ev: TaskEventJSON) => ev.kind === "agent" && typeof ev.event === "object" && ev.event !== null && "liveStep" in ev.event,
    );
    expect(liveEvents.length).toBeGreaterThanOrEqual(10);

    // Zero customer words, phone numbers, addresses, emails, or secrets leak into any live step event.
    const serialized = JSON.stringify(liveEvents);
    for (const sensitive of [customerWords, "Sukhumvit", "081-234-5678", "ploy@customer.example", CHANNEL_SECRET, CHANNEL_TOKEN]) {
      expect(serialized).not.toContain(sensitive);
    }

    const entries: FoldLiveStepsEntry[] = liveEvents.map((ev) => ({
      ...(ev.attemptId ? { attemptId: ev.attemptId } : {}),
      at: ev.at,
      event: ev.event,
    }));
    const folded = foldLiveSteps(entries);
    expect(folded.map((step) => [step.kind, step.status, step.serviceConfirmedDone])).toEqual([
      ["check_permissions", "done", true],
      ["read_message", "done", true],
      ["read_facts", "done", true],
      ["call_model", "done", true],
      ["save_draft", "done", true],
    ]);
    expect(folded.find((step) => step.kind === "read_message")).toMatchObject({
      page: "message",
      refId: messageId,
      customerMasked: true,
    });

    // Redelivering every live step event twice still yields the exact same 5 deduplicated steps.
    const duplicated = foldLiveSteps([...entries, ...entries]);
    expect(duplicated).toHaveLength(folded.length);
    expect(duplicated.map((step) => [step.stepId, step.status, step.serviceConfirmedDone])).toEqual(
      folded.map((step) => [step.stepId, step.status, step.serviceConfirmedDone]),
    );
  });

  it("shows call_model as running (never done) while the model call is still in flight", async () => {
    const s = await setupShop();
    const inner = standInProvider();
    let seenMidFlight: ReturnType<typeof foldLiveSteps> = [];
    let activeTaskId = "";

    const inspectingProvider: ModelProvider = {
      id: inner.id,
      missing: inner.missing,
      async complete(request) {
        // Read the task listing while the model is running, BEFORE the worker reports call_model ended.
        const indexRes = await tenantCall(bindings, s.tenant, `/index?tenant=${encodeURIComponent(s.tenant)}`);
        const { taskIds } = (await indexRes.json()) as { taskIds: string[] };
        activeTaskId = taskIds.at(-1) ?? "";
        const listed = await readTaskListing(s.tenant, activeTaskId);
        seenMidFlight = foldLiveSteps(
          listed.events.map((ev) => ({
            ...(ev.attemptId ? { attemptId: ev.attemptId } : {}),
            at: ev.at,
            event: ev.event,
          })),
        );
        return inner.complete(request);
      },
    };

    const result = await runWorker(
      flowEnv,
      { tenant: s.tenant, member: "pim", job: { kind: "post", topic: "mango sticky rice" }, startedBy: OPS },
      { flags: on, provider: inspectingProvider },
    );
    expect(result).toMatchObject({ ok: true, outcome: "done" });

    const modelStepMidFlight = seenMidFlight.find((step) => step.kind === "call_model");
    expect(modelStepMidFlight).toMatchObject({
      status: "running",
      serviceConfirmedDone: false,
    });
    expect(seenMidFlight.find((step) => step.kind === "save_draft")).toBeUndefined();
  });

  it("never marks call_model done when the budget cap cuts the attempt off mid-step", async () => {
    const s = await setupShop();
    const capRes = await tenantCall(bindings, s.tenant, "/model/cap", {
      method: "POST",
      headers: { "content-type": "application/json", "x-model": "1" },
      body: JSON.stringify({ tenant: s.tenant, capSatang: 0, setBy: null }),
    });
    expect(capRes.status).toBe(200);

    const result = await runWorker(
      flowEnv,
      { tenant: s.tenant, member: "pim", job: { kind: "post", topic: "rainy day special" }, startedBy: OPS },
      { flags: on },
    );
    expect(result).toMatchObject({ ok: true, outcome: "failed", reason: "budget" });
    if (!result.ok) return;

    const listed = await readTaskListing(s.tenant, result.taskId);
    const attempt = listed.attempts[0]!;
    const folded = foldLiveSteps(
      listed.events.map((ev) => ({
        ...(ev.attemptId ? { attemptId: ev.attemptId } : {}),
        at: ev.at,
        event: ev.event,
      })),
      { fallbackAttempt: { status: attempt.status, outcome: attempt.outcome ?? "", live: false } },
    );
    const modelStep = folded.find((step) => step.kind === "call_model");
    expect(modelStep).toBeDefined();
    expect(modelStep?.status).not.toBe("done");
    expect(modelStep?.serviceConfirmedDone).toBe(false);
  });

  it("rejects outpost-spoofed or non-v1 liveStep events and strips raw call.output/edits/update.output in listingOf (M1 / L2)", () => {
    const baseTask: TaskDocJSON = {
      schema: 1,
      id: "task-sanitize",
      title: "Draft a post",
      objective: "Write a post",
      state: "draft",
      location: "cloud",
      funding: "cloudBYOK",
      criteria: [],
      updatedAt: "2026-12-30T05:00:00.000Z",
      rev: 1,
      tenantId: "t-1",
    };
    const rawEvents: TaskEventJSON[] = [
      // Spoofed outpost event with a liveStep object MUST be dropped!
      {
        seq: 1,
        rev: 1,
        kind: "agent",
        at: "2026-12-30T05:00:00.000Z",
        attemptId: "att-1",
        via: "attempt:outpost:out-1",
        event: {
          type: "toolStarted",
          id: "step:spoof",
          call: { title: "Spoofed", output: "secret-browser-dom" },
          liveStep: { v: 1, stepId: "step:spoof", kind: "call_model" },
        },
      },
      // Wrong version liveStep MUST be dropped!
      {
        seq: 2,
        rev: 1,
        kind: "agent",
        at: "2026-12-30T05:00:01.000Z",
        attemptId: "att-1",
        via: "attempt:events:att-1",
        event: {
          type: "toolStarted",
          id: "step:v2",
          call: { title: "Future" },
          liveStep: { v: 2, stepId: "step:v2", kind: "call_model" },
        },
      },
      // Legitimate v1 liveStep from attempt:events MUST pass through with raw output/edits/extra fields stripped!
      {
        seq: 3,
        rev: 1,
        kind: "agent",
        at: "2026-12-30T05:00:02.000Z",
        attemptId: "att-1",
        via: "attempt:events:att-1",
        event: {
          type: "toolStarted",
          id: "step:ok",
          call: {
            id: "step:ok",
            tool: "nam · read_facts",
            kind: "read",
            title: "Reading facts",
            status: "running",
            output: "RAW_INTERNAL_DUMP",
            edits: [{ path: "/secret" }],
          },
          liveStep: {
            v: 1,
            stepId: "step:ok",
            kind: "read_facts",
            member: "nam",
            extraUnsafeField: "LEAKED_INTERNAL_DATA",
          },
        },
      },
      {
        seq: 4,
        rev: 1,
        kind: "agent",
        at: "2026-12-30T05:00:03.000Z",
        attemptId: "att-1",
        via: "attempt:events:att-1",
        event: {
          type: "toolUpdated",
          id: "step:ok",
          update: {
            title: "Read facts",
            status: "completed",
            output: "RAW_UPDATE_OUTPUT",
          },
            liveStep: {
              v: 1,
              stepId: "step:ok",
              kind: "read_facts",
              status: "done",
              sources: [
                {
                  kind: "facts",
                  refId: "doc-1",
                  lineIds: ["fact-1", "bad id!"],
                  masked: false,
                  rawCustomerQuote: "SECRET_SOURCE_FIELD",
                },
                {
                  kind: "unknown_page",
                  rawCustomerQuote: "DROP_ME",
                },
              ],
              secretExtra: "SHOULD_BE_STRIPPED",
            },
          },
        },
        // Invalid stepId (fails SAFE_STEP_ID) MUST be dropped!
        {
          seq: 5,
          rev: 1,
          kind: "agent",
          at: "2026-12-30T05:00:04.000Z",
          attemptId: "att-1",
          via: "attempt:events:att-1",
          event: {
            type: "toolStarted",
            id: "bad step id!",
            call: { title: "Bad id" },
            liveStep: { v: 1, stepId: "bad step id!", kind: "read_facts" },
          },
        },
      ];

    const listed = listingOf({ task: baseTask, events: rawEvents, actions: [], attempts: [], drafts: [] });
    expect(listed.events).toHaveLength(2);
    const serialized = JSON.stringify(listed.events);
    expect(serialized).not.toContain("secret-browser-dom");
    expect(serialized).not.toContain("step:spoof");
    expect(serialized).not.toContain("step:v2");
    expect(serialized).not.toContain("RAW_INTERNAL_DUMP");
    expect(serialized).not.toContain("RAW_UPDATE_OUTPUT");
    expect(serialized).not.toContain("LEAKED_INTERNAL_DATA");
    expect(serialized).not.toContain("SHOULD_BE_STRIPPED");
    expect(serialized).not.toContain("SECRET_SOURCE_FIELD");
    expect(serialized).not.toContain("DROP_ME");
    expect(serialized).not.toContain("bad id!");
    expect(serialized).not.toContain("bad step id!");
    expect(serialized).not.toContain("/secret");
    const endMeta = (listed.events[1]?.event as { liveStep?: { sources?: unknown } })?.liveStep;
    expect(endMeta?.sources).toEqual([{ kind: "facts", refId: "doc-1", lineIds: ["fact-1"], masked: true }]);
  });
});
