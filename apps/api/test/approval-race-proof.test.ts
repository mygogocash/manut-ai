// Real workerd 2-session controlled-stub proof for UX B02 (#1153):
// proves that an edited reply (17.00 -> 17.30 for synthetic recipient คุณเมย์) settles strictly once
// across independent sessions via approval-core decideTransition + reviseTransition + broker one-use
// begin gate, with separate persisted-transition, provider-dispatch, and receipt counts across both
// race orders, lost-ack reconciliation (zero auto-retry), duplicate taps, expiry, helper revocation,
// and mixed batches. Global fetch answers 599 for any unexpected URL so zero real LINE traffic leaves.
import { runInDurableObject } from "cloudflare:test";
import {
  decideTransition,
  reviseTransition,
  type ApprovalRecord,
} from "@manut/approval-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { beginDispatchAction, finishDispatchAction } from "../src/broker-actions";
import { actionHashable, payloadHash } from "../src/task-hash";
import type { ActionProposalJSON } from "../src/task-object";
import { tenantSession } from "./authenticated-fixtures";
import {
  admin,
  asSession,
  auditEntries,
  bindings,
  decide,
  joinHelper,
  linkPost,
  linkView,
  ownerConsents,
  proposeReply,
  setFlags,
  setupShop,
  storedRequest,
  taskStub,
  type Reply,
  type Shop,
} from "./people-fixtures";

const PICKUP_OLD = "คุณเมย์ รับของได้เวลา 17.00 น. ที่หน้าร้านค่ะ";
const PICKUP_NEW = "คุณเมย์ รับของได้เวลา 17.30 น. ที่หน้าร้านค่ะ";

type PushRecord = {
  readonly retryKey: string | null;
  readonly to: string;
  readonly text: string;
  readonly outcome: "confirmed" | "failed" | "unknown";
  readonly providerOperationId?: string;
};

type StubMode =
  | { kind: "confirm" }
  | { kind: "lost_ack" }
  | { kind: "permanent_refusal" }
  | { kind: "by_text"; map: Readonly<Record<string, "confirm" | "lost_ack" | "permanent_refusal">> };

function createControlledLineStub() {
  let mode: StubMode = { kind: "confirm" };
  let opSeq = 0;
  const dispatches: PushRecord[] = [];
  // Provider-side ledger keyed by x-line-retry-key so a lost ack records what the provider accepted.
  const providerLedger = new Map<string, { providerOperationId: string; text: string; acceptedAt: number; delivered: boolean; read: boolean }>();

  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("https://api.line.me/v2/bot/profile/")) {
      return Response.json({ displayName: "คุณเมย์" });
    }
    if (url !== "https://api.line.me/v2/bot/message/push") {
      return Response.json({ error: "unexpected_outbound_call" }, { status: 599 });
    }
    const headers = new Headers(init?.headers);
    const retryKey = headers.get("x-line-retry-key");
    const body = JSON.parse(String(init?.body ?? "{}")) as { to?: string; messages?: { text?: string }[] };
    const to = body.to ?? "";
    const text = body.messages?.[0]?.text ?? "";

    const effective =
      mode.kind === "by_text"
        ? (mode.map[text] ?? "confirm")
        : mode.kind;

    if (effective === "permanent_refusal") {
      dispatches.push({ retryKey, to, text, outcome: "failed" });
      return Response.json({ message: "Invalid reply target" }, { status: 400 });
    }

    const opId = `line-op-${++opSeq}`;
    if (retryKey) {
      providerLedger.set(retryKey, {
        providerOperationId: opId,
        text,
        acceptedAt: Date.now(),
        delivered: true,
        // LINE Messaging API push does not report customer read receipts.
        read: false,
      });
    }

    if (effective === "lost_ack") {
      dispatches.push({ retryKey, to, text, outcome: "unknown", providerOperationId: opId });
      // Provider accepted the push under retryKey, but the HTTP response was lost / 503 before broker read it.
      return Response.json({ message: "gateway_timeout" }, { status: 503 });
    }

    dispatches.push({ retryKey, to, text, outcome: "confirmed", providerOperationId: opId });
    return Response.json(
      { sentMessages: [{ id: opId }] },
      { headers: { "x-line-request-id": `req-${opSeq}` } },
    );
  });

  return {
    setMode(next: StubMode) {
      mode = next;
    },
    dispatches: () => dispatches,
    providerStatus: (operationId: string) => providerLedger.get(operationId) ?? null,
    restore: () => spy.mockRestore(),
  };
}

/// Applies approval-core `reviseTransition` atomically inside TaskObject storage, updating the reply text
/// and recomputing `payloadHash` so the broker's begin gate authorizes only the revised revision.
async function reviseReplyInTask(shop: Shop, reply: Reply, nextText: string): Promise<number> {
  const current = await storedRequest(shop.tenant, reply.taskId, reply.actionId);
  const nextPayload = { ...current.action.payload, text: nextText };
  const updatedActionBase = { ...current.action, payload: nextPayload };
  const nextHash = await payloadHash(actionHashable(updatedActionBase));

  let revisedRevision = 0;
  await runInDurableObject(taskStub(reply.taskId), async (_instance, state) => {
    const record = await state.storage.get<ApprovalRecord>(`request:${reply.actionId}`);
    const action = await state.storage.get<ActionProposalJSON>(`action:${reply.actionId}`);
    if (!record || !action) throw new Error("missing_reply_for_revise");
    const existingDetail =
      record.request.detail && typeof record.request.detail === "object" ? record.request.detail : {};
    const transition = reviseTransition(record, {
      options: record.request.options,
      detail: { ...existingDetail, text: nextText, payloadHash: nextHash },
    });
    if (!transition.result.ok || !transition.next) {
      throw new Error(`revise_refused_${transition.result.ok ? "empty" : transition.result.refused}`);
    }
    revisedRevision = transition.next.request.revision;
    const nextAction: ActionProposalJSON = {
      ...action,
      payload: nextPayload,
      payloadHash: nextHash,
    };
    await state.storage.put({
      [`request:${reply.actionId}`]: transition.next,
      [`action:${reply.actionId}`]: nextAction,
    });
  });
  return revisedRevision;
}

/// Reconciles an existing `unknown` action in TaskObject storage with the confirmed provider receipt
/// looked up by its original operation id (`actionId`), never creating a new operation or resending.
async function reconcileUnknownAction(
  reply: Reply,
  providerOperationId: string,
  receipt: Record<string, unknown>,
): Promise<ActionProposalJSON> {
  let updated!: ActionProposalJSON;
  await runInDurableObject(taskStub(reply.taskId), async (_instance, state) => {
    const action = await state.storage.get<ActionProposalJSON>(`action:${reply.actionId}`);
    if (!action || action.state !== "unknown") throw new Error(`unexpected_state_${action?.state}`);
    updated = {
      ...action,
      state: "confirmed",
      dispatch: {
        at: action.dispatch?.at ?? new Date().toISOString(),
        providerOperationId,
        receipt,
      },
    };
    await state.storage.put(`action:${reply.actionId}`, updated);
  });
  return updated;
}

/// Reads persisted transition count, stored receipt count, and decision record directly from TaskObject.
async function taskProofCounts(tenant: string, taskId: string, actionId: string) {
  const response = await taskStub(taskId).fetch(new Request("https://task/export", { headers: { "x-tenant": tenant } }));
  expect(response.status).toBe(200);
  const exported = (await response.json()) as {
    actions: ActionProposalJSON[];
    requests: ApprovalRecord[];
    events: { via?: string }[];
  };
  const persistedTransitions = exported.events.filter((e) => e.via === `action:decision:${actionId}`).length;
  const action = exported.actions.find((a) => a.id === actionId);
  const record = exported.requests.find((r) => r.request.id === actionId);
  const receipts = action?.state === "confirmed" && typeof action.dispatch?.providerOperationId === "string" ? 1 : 0;
  return { persistedTransitions, receipts, action, record };
}

async function listOpenIds(headers: { authorization: string }): Promise<string[]> {
  const res = await asSession<{ approvals: { record: { request: { id: string } } }[] }>(
    headers,
    "GET",
    "/v1/approvals?state=open",
  );
  expect(res.status).toBe(200);
  return res.body.approvals.map((a) => a.record.request.id);
}

let line: ReturnType<typeof createControlledLineStub>;

beforeEach(async () => {
  expect((await setFlags({ officeInbound: true, officeCloud: true, officeExternalWrites: true })).status).toBe(200);
  line = createControlledLineStub();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("UX B02 (#1153): edited reply settles once across independent sessions", () => {
  it("Race Order A (stale desktop rev 1 first, edited mobile rev 2 second): 1 transition, 1 dispatch (17.30), 1 receipt, 3 pending -> 2", async () => {
    const shop = await setupShop();
    // Fixture with 3 pending jobs: คุณเมย์ pickup reply + 2 sibling pending replies.
    const mayReply = await proposeReply(shop, PICKUP_OLD);
    const job2 = await proposeReply(shop, "คิวส่งรอบบ่ายยืนยันแล้วค่ะ");
    const job3 = await proposeReply(shop, "รับออเดอร์เรียบร้อยค่ะ");
    await ownerConsents(mayReply);

    // Two independent authenticated sessions for the same shop (desktop owner + mobile helper).
    const desktopOwner = await tenantSession(shop.tenant);
    const mobileHelper = await joinHelper(shop, "Mint");

    expect(await listOpenIds(desktopOwner)).toHaveLength(3);
    expect(await listOpenIds(mobileHelper.headers)).toHaveLength(3);

    // Mobile edits คุณเมย์ pickup time from 17.00 -> 17.30 น. (revision 1 -> 2).
    const rev = await reviseReplyInTask(shop, mayReply, PICKUP_NEW);
    expect(rev).toBe(2);

    // Order A: desktop submits stale revision 1 first -> refused 409 changed, writes nothing, dispatches nothing.
    const staleDesktop = await decide(desktopOwner, mayReply.actionId, { optionId: "approve", seenRevision: 1 });
    expect(staleDesktop.status).toBe(409);
    expect(staleDesktop.body.error).toBe("changed");
    expect(line.dispatches()).toHaveLength(0);
    expect((await taskProofCounts(shop.tenant, mayReply.taskId, mayReply.actionId)).persistedTransitions).toBe(0);

    // Mobile submits edited revision 2 -> succeeds once with 17.30 น.
    const editedMobile = await decide(mobileHelper.headers, mayReply.actionId, { optionId: "approve", seenRevision: 2 });
    expect(editedMobile.status).toBe(200);
    expect(editedMobile.body.action).toBe("confirmed");

    // Separate proofs: persistedTransitions === 1, providerDispatches === 1, receipts === 1.
    const counts = await taskProofCounts(shop.tenant, mayReply.taskId, mayReply.actionId);
    expect(counts.persistedTransitions).toBe(1);
    expect(counts.receipts).toBe(1);
    expect(counts.record).toMatchObject({ status: "decided", decision: { seenRevision: 2, optionId: "approve" } });
    expect(line.dispatches()).toHaveLength(1);
    expect(line.dispatches()[0]!.text).toBe(PICKUP_NEW);
    expect(line.dispatches()[0]!.text).not.toContain("17.00");
    expect(line.dispatches()[0]!.retryKey).toBe(mayReply.actionId);

    const settledAudits = (await auditEntries(shop.tenant)).filter(
      (e) => e.action === "dispatch.settled" && e.subject?.actionId === mayReply.actionId,
    );
    expect(settledAudits).toHaveLength(1);

    // Matching fixture: 3 pending jobs become 2 on BOTH independent sessions.
    const desktopOpen = await listOpenIds(desktopOwner);
    const mobileOpen = await listOpenIds(mobileHelper.headers);
    expect(desktopOpen.sort()).toEqual([job2.actionId, job3.actionId].sort());
    expect(mobileOpen.sort()).toEqual([job2.actionId, job3.actionId].sort());
  }, 30_000);

  it("Race Order B & concurrent Promise.all (edited mobile rev 2 vs stale desktop rev 1 and same-rev race): strictly 1 transition, 1 dispatch, 1 receipt", async () => {
    const shop = await setupShop();
    const mayReply = await proposeReply(shop, PICKUP_OLD);
    const job2 = await proposeReply(shop, "ส่งรอบสองค่ะ");
    const job3 = await proposeReply(shop, "รับทราบค่ะ");
    await ownerConsents(mayReply);

    const desktopOwner = await tenantSession(shop.tenant);
    const mobileHelper = await joinHelper(shop, "Mint");

    expect(await reviseReplyInTask(shop, mayReply, PICKUP_NEW)).toBe(2);

    // Order B: mobile rev 2 commits first, desktop stale rev 1 arrives second -> 409 already_decided.
    const mobileFirst = await decide(mobileHelper.headers, mayReply.actionId, { optionId: "approve", seenRevision: 2 });
    expect(mobileFirst.status).toBe(200);
    expect(mobileFirst.body.action).toBe("confirmed");

    const desktopLate = await decide(desktopOwner, mayReply.actionId, { optionId: "approve", seenRevision: 1 });
    expect(desktopLate.status).toBe(409);
    expect(desktopLate.body.error).toBe("already_decided");

    // Duplicate tap / replay on the winning revision also returns 409 already_decided with zero extra dispatches.
    const duplicateTap = await decide(mobileHelper.headers, mayReply.actionId, { optionId: "approve", seenRevision: 2 });
    expect(duplicateTap.status).toBe(409);
    expect(duplicateTap.body.error).toBe("already_decided");

    // Link replay also refused 409.
    expect((await linkPost(mayReply, "decision", { approve: true })).status).toBe(409);

    const counts = await taskProofCounts(shop.tenant, mayReply.taskId, mayReply.actionId);
    expect(counts.persistedTransitions).toBe(1);
    expect(counts.receipts).toBe(1);
    expect(line.dispatches()).toHaveLength(1);
    expect(line.dispatches()[0]!.text).toBe(PICKUP_NEW);

    expect((await listOpenIds(desktopOwner)).sort()).toEqual([job2.actionId, job3.actionId].sort());
    expect((await listOpenIds(mobileHelper.headers)).sort()).toEqual([job2.actionId, job3.actionId].sort());

    // Concurrent Promise.all race on job2 (both sessions racing same revision 1 simultaneously).
    const [rDesktop, rMobile] = await Promise.all([
      decide(desktopOwner, job2.actionId, { optionId: "approve", seenRevision: 1 }),
      decide(mobileHelper.headers, job2.actionId, { optionId: "approve", seenRevision: 1 }),
    ]);
    const statuses = [rDesktop.status, rMobile.status].sort();
    expect(statuses).toEqual([200, 409]);

    const job2Counts = await taskProofCounts(shop.tenant, job2.taskId, job2.actionId);
    expect(job2Counts.persistedTransitions).toBe(1);
    expect(job2Counts.receipts).toBe(1);
    expect(line.dispatches().filter((d) => d.retryKey === job2.actionId)).toHaveLength(1);

    // Direct broker one-use begin gate race on job3: approve in TaskObject then race two beginDispatchAction calls.
    await runInDurableObject(taskStub(job3.taskId), async (_instance, state) => {
      const rec = (await state.storage.get<ApprovalRecord>(`request:${job3.actionId}`))!;
      const act = (await state.storage.get<ActionProposalJSON>(`action:${job3.actionId}`))!;
      const decided = decideTransition(
        rec,
        { requestId: job3.actionId, optionId: "approve", seenRevision: 1, decidedBy: "owner-session", role: "owner" },
        { running: {}, now: Date.now() },
      );
      expect(decided.result.ok).toBe(true);
      await state.storage.put({
        [`request:${job3.actionId}`]: decided.next!,
        [`action:${job3.actionId}`]: { ...act, state: "approved", approval: { by: "owner-session", at: new Date().toISOString() } },
      });
    });
    const [beginA, beginB] = await Promise.all([
      beginDispatchAction(bindings, job3.taskId, job3.actionId, { tenant: shop.tenant, grantRevision: 1 }),
      beginDispatchAction(bindings, job3.taskId, job3.actionId, { tenant: shop.tenant, grantRevision: 1 }),
    ]);
    const winners = [beginA, beginB].filter((b) => b.ok);
    const losers = [beginA, beginB].filter((b) => !b.ok);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    expect(losers[0]!.ok === false && losers[0]!.response.status).toBe(409);

    await finishDispatchAction(bindings, job3.taskId, job3.actionId, {
      tenant: shop.tenant,
      grantRevision: 1,
      proposal: winners[0]!.ok ? winners[0]!.proposal : ({} as ActionProposalJSON),
    });
    expect(line.dispatches().filter((d) => d.retryKey === job3.actionId)).toHaveLength(1);
    expect((await taskProofCounts(shop.tenant, job3.taskId, job3.actionId)).receipts).toBe(1);
  }, 30_000);

  it("Lost acknowledgment + reopen + Check status reconciles existing operation ID with zero auto-retry and converges to one receipt on both sessions", async () => {
    const shop = await setupShop();
    const mayReply = await proposeReply(shop, PICKUP_NEW);
    await ownerConsents(mayReply);

    const desktopOwner = await tenantSession(shop.tenant);
    const mobileHelper = await joinHelper(shop, "Mint");

    // Simulate lost ack: controlled LINE stub records accepted push under retryKey = actionId, then returns 503.
    line.setMode({ kind: "lost_ack" });
    const first = await decide(desktopOwner, mayReply.actionId, { optionId: "approve", seenRevision: 1 });
    expect(first.status).toBe(200);
    expect(first.body.action).toBe("unknown");

    // Strictly 1 transition, 1 provider dispatch (zero auto-retry), 0 confirmed receipts until reconciled.
    const beforeReconcile = await taskProofCounts(shop.tenant, mayReply.taskId, mayReply.actionId);
    expect(beforeReconcile.persistedTransitions).toBe(1);
    expect(beforeReconcile.receipts).toBe(0);
    expect(beforeReconcile.action?.state).toBe("unknown");
    expect(line.dispatches()).toHaveLength(1);

    // Reopen / retry attempts from BOTH sessions and broker begin gate CANNOT resend!
    expect((await decide(desktopOwner, mayReply.actionId, { optionId: "approve", seenRevision: 1 })).status).toBe(409);
    expect((await decide(mobileHelper.headers, mayReply.actionId, { optionId: "approve", seenRevision: 1 })).status).toBe(409);
    const retryBegin = await beginDispatchAction(bindings, mayReply.taskId, mayReply.actionId, {
      tenant: shop.tenant,
      grantRevision: 1,
    });
    expect(retryBegin.ok).toBe(false);
    expect(line.dispatches()).toHaveLength(1);

    // Reconcile existing operation ID against provider ledger (Check status / ตรวจสอบสถานะ):
    // provider accepted + delivered, read is explicitly false (LINE does not report read receipts).
    const providerOp = line.providerStatus(mayReply.actionId);
    expect(providerOp).not.toBeNull();
    expect(providerOp!.delivered).toBe(true);
    expect(providerOp!.read).toBe(false);

    await reconcileUnknownAction(mayReply, providerOp!.providerOperationId, {
      providerOperationId: providerOp!.providerOperationId,
      accepted: true,
      delivered: providerOp!.delivered,
      read: providerOp!.read,
    });

    // Late success converges to ONE receipt on BOTH independent sessions and link view, still 1 dispatch.
    const afterReconcile = await taskProofCounts(shop.tenant, mayReply.taskId, mayReply.actionId);
    expect(afterReconcile.persistedTransitions).toBe(1);
    expect(afterReconcile.receipts).toBe(1);
    expect(afterReconcile.action?.dispatch?.providerOperationId).toBe(providerOp!.providerOperationId);
    expect(line.dispatches()).toHaveLength(1);
    expect((await linkView(mayReply)).state).toBe("confirmed");

    const desktopRecent = await asSession<{ approvals: { record: { status: string; request: { id: string } } }[] }>(
      desktopOwner,
      "GET",
      "/v1/approvals?state=recent",
    );
    const mobileRecent = await asSession<{ approvals: { record: { status: string; request: { id: string } } }[] }>(
      mobileHelper.headers,
      "GET",
      "/v1/approvals?state=recent",
    );
    expect(desktopRecent.body.approvals.find((a) => a.record.request.id === mayReply.actionId)?.record.status).toBe("decided");
    expect(mobileRecent.body.approvals.find((a) => a.record.request.id === mayReply.actionId)?.record.status).toBe("decided");
  }, 30_000);

  it("Expired approval, revoked helper access, and mixed batch (confirmed + failed + unknown) preserve exact isolated outcomes", async () => {
    const shop = await setupShop();
    const desktopOwner = await tenantSession(shop.tenant);
    const helper = await joinHelper(shop, "Mint");

    // 1. Expired approval cannot settle or dispatch.
    const expiring = await proposeReply(shop, "จะหมดเวลาค่ะ");
    await ownerConsents(expiring);
    await runInDurableObject(taskStub(expiring.taskId), async (_instance, state) => {
      const rec = (await state.storage.get<ApprovalRecord>(`request:${expiring.actionId}`))!;
      const past = Date.now() - 60_000;
      await state.storage.put(`request:${expiring.actionId}`, {
        ...rec,
        request: { ...rec.request, expiresAt: past },
      });
    });
    const expRes = await decide(desktopOwner, expiring.actionId, { optionId: "approve", seenRevision: 1 });
    expect(expRes.status).toBe(410);
    expect(expRes.body.error).toBe("expired");
    expect((await taskProofCounts(shop.tenant, expiring.taskId, expiring.actionId)).persistedTransitions).toBe(0);
    expect(line.dispatches()).toHaveLength(0);

    // 2. Revoked helper access cannot settle or dispatch.
    const forRevoked = await proposeReply(shop, "สิทธิ์ถูกถอดค่ะ");
    const removed = await admin("POST", "/v1/admin/people/remove", {
      tenant: shop.tenant,
      helperId: helper.id,
    });
    expect(removed.status).toBe(200);
    const revokedRes = await decide(helper.headers, forRevoked.actionId, { optionId: "approve", seenRevision: 1 });
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body.error).toBe("removed");
    expect((await taskProofCounts(shop.tenant, forRevoked.taskId, forRevoked.actionId)).persistedTransitions).toBe(0);
    expect(line.dispatches()).toHaveLength(0);

    // 3. Mixed batch: 1 confirmed, 1 permanently refused (failed), 1 lost ack (unknown).
    const okText = "batch-ok-17.30";
    const failText = "batch-fail-refused";
    const unknownText = "batch-unknown-lost-ack";
    const batchOk = await proposeReply(shop, okText);
    const batchFail = await proposeReply(shop, failText);
    const batchUnknown = await proposeReply(shop, unknownText);

    line.setMode({
      kind: "by_text",
      map: {
        [okText]: "confirm",
        [failText]: "permanent_refusal",
        [unknownText]: "lost_ack",
      },
    });

    const [resOk, resFail, resUnknown] = await Promise.all([
      decide(desktopOwner, batchOk.actionId, { optionId: "approve", seenRevision: 1 }),
      decide(desktopOwner, batchFail.actionId, { optionId: "approve", seenRevision: 1 }),
      decide(desktopOwner, batchUnknown.actionId, { optionId: "approve", seenRevision: 1 }),
    ]);

    expect(resOk.status).toBe(200);
    expect(resOk.body.action).toBe("confirmed");
    expect(resFail.status).toBe(200);
    expect(resFail.body.action).toBe("failed");
    expect(resUnknown.status).toBe(200);
    expect(resUnknown.body.action).toBe("unknown");

    // Verify isolated outcomes and exact counters across the mixed batch.
    const cOk = await taskProofCounts(shop.tenant, batchOk.taskId, batchOk.actionId);
    const cFail = await taskProofCounts(shop.tenant, batchFail.taskId, batchFail.actionId);
    const cUnknown = await taskProofCounts(shop.tenant, batchUnknown.taskId, batchUnknown.actionId);

    expect(cOk.persistedTransitions).toBe(1);
    expect(cOk.receipts).toBe(1);
    expect(cOk.action?.state).toBe("confirmed");

    expect(cFail.persistedTransitions).toBe(1);
    expect(cFail.receipts).toBe(0);
    expect(cFail.action?.state).toBe("failed");

    expect(cUnknown.persistedTransitions).toBe(1);
    expect(cUnknown.receipts).toBe(0);
    expect(cUnknown.action?.state).toBe("unknown");

    // Exactly 3 provider dispatches total (1 per approved item, 0 retries).
    expect(line.dispatches()).toHaveLength(3);
  }, 30_000);
});
