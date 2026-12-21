import { runInDurableObject } from "cloudflare:test";
import type { ApprovalRecord, ApprovalRequest, Standing } from "@manut/approval-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENDING_PAGE } from "../src/approval-index";
import type { Env } from "../src/index";
import { startAttempt, workerPort, type JobFlags, type WorkerPort } from "../src/job-flow";
import { OWNER_SESSION } from "../src/owner-session";
import { runRoutineOccurrence, type RoutineView } from "../src/routines";
import { routineWrite } from "../src/routine-setup";
import type { ActionProposalJSON } from "../src/task-object";
import { tenantCall, tenantStub } from "../src/tenant-data";
import { adminFetch, tenantSession } from "./authenticated-fixtures";
import {
  admin,
  asSession,
  auditEntries,
  bindings,
  CUSTOMER,
  linkPost,
  linkView,
  setFlags,
  setupShop,
  shopConsents,
  shopTask,
  storedRequest,
  stubLine,
  taskStub,
  type Reply,
  type Shop,
} from "./people-fixtures";

// Item 373: removing a team member ends the member's asks that still wait, in real workerd against the real objects. The
// removal names them in its outbox in its own transaction; the Worker's sweep withdraws each through approval-core in the
// task that holds it and logs it once; a decision that reads after the removal withdraws the ask itself first; and a member
// off the team asks nothing new. Every surface is refused and nothing is sent: the global fetch answers 599 for everything
// but LINE, which is counted, so a send to Linear or LINE would show.

const flowEnv = { ...bindings, MODEL_PROVIDER: "stand-in" } as Env & { MODEL_PROVIDER: string };
const PROJECT = "ws/member-asks";
const on: JobFlags = async () => ({ officeCloud: true, officeExternalWrites: true });
const DAY = 24 * 60 * 60 * 1000;

type Headers = { authorization: string };
type Owned = { shop: Shop; owner: Headers };
type Asked = { taskId: string; requestId: string; port: WorkerPort };
type Listed = { taskId: string; record: ApprovalRecord; standing: Standing; withdrawal?: unknown };

let line: ReturnType<typeof stubLine>;

beforeEach(async () => {
  expect((await setFlags({ officeInbound: true, officeCloud: true, officeExternalWrites: true })).status).toBe(200);
  line = stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
});

afterEach(() => {
  vi.restoreAllMocks();
});

/// An operator's shop, every member on, with consent, a Linear connection whose grant covers the project, and the shop's
/// own owner session.
async function ownedShop(): Promise<Owned> {
  const shop = await setupShop(`Member asks ${crypto.randomUUID().slice(0, 8)}`);
  await shopConsents(shop.tenant);
  const connected = await adminFetch("https://api.manut.test/v1/admin/connections", { method: "POST",
    headers: { authorization: "Bearer test-key", "content-type": "application/json" },
    body: JSON.stringify({ tenantId: shop.tenant, provider: "linear", accountId: "workspace-member-asks", scopes: ["write"],
      refreshToken: "linear-vault-token-member-asks", resourceIds: [PROJECT], allowsActions: true }) });
  expect(connected.status).toBe(200);
  return { shop, owner: await tenantSession(shop.tenant) };
}

/// A job of `member`'s on a task of its own, started and holding the task.
async function memberJob(s: Owned, member: string): Promise<{ taskId: string; port: WorkerPort }> {
  const taskId = await shopTask(s.shop.tenant);
  const started = await startAttempt(flowEnv, { tenant: s.shop.tenant, taskId, executorId: member }, { flags: on });
  if (!started.ok) throw new Error(`attempt_not_started_${started.error}`);
  return { taskId, port: workerPort(flowEnv, started.job, { flags: on }) };
}

/// `member`'s ask, from a job of its own, waiting for the owner.
async function memberAsks(s: Owned, member: string, title = "Late parcel"): Promise<Asked> {
  const { taskId, port } = await memberJob(s, member);
  const asked = await port.ask({ operationType: "linear.issue.create", targetResourceId: PROJECT, payload: { title } });
  if (!asked.ok) throw new Error(`not_asked_${asked.error}`);
  return { taskId, requestId: asked.value.requestId, port };
}

/// The removal as the owner makes it: the shared approval, its yes, and the removal that consumes it.
async function approvedRemoval(owner: Headers, member: string): Promise<string> {
  const asked = await asSession<{ request: ApprovalRequest }>(owner, "POST", "/v1/team/removal", { member });
  expect(asked.status, JSON.stringify(asked.body)).toBe(200);
  const settled = await asSession(owner, "POST", "/v1/team/removal/decision",
    { approval: asked.body.request.id, seenRevision: asked.body.request.revision, approve: true });
  expect(settled.status).toBe(200);
  return asked.body.request.id;
}

async function removeMember(owner: Headers, member: string) {
  const approval = await approvedRemoval(owner, member);
  const removed = await asSession<{ error?: string }>(owner, "POST", "/v1/team/remove", { member, approval });
  expect(removed.status, JSON.stringify(removed.body)).toBe(200);
}

/// The removal written straight to the shop's object, as if the Worker's sweep after it had been cut off: the outbox is
/// written, and no task has been asked anything yet.
async function removeWithoutSweep(s: Owned, member: string) {
  const approval = await approvedRemoval(s.owner, member);
  const removed = await routineWrite(bindings, s.shop.tenant, "/routines/team/remove",
    { member, approval, owner: OWNER_SESSION, actor: { kind: "owner" } });
  expect(removed?.status).toBe(200);
}

const decide = (owner: Headers, requestId: string, optionId = "approve") =>
  asSession<{ error?: string; result?: { ok: boolean; refused?: string; reason?: string }; withdrawal?: unknown }>(
    owner, "POST", `/v1/approvals/${encodeURIComponent(requestId)}/decision`, { optionId, seenRevision: 1 });

async function listed(owner: Headers, state: "open" | "recent"): Promise<Listed[]> {
  const answer = await asSession<{ approvals: Listed[] }>(owner, "GET", `/v1/approvals?state=${state}`);
  expect(answer.status).toBe(200);
  return answer.body.approvals;
}

/// The shop's log entries for asks a removal ended.
async function endedLog(tenant: string) {
  return (await auditEntries(tenant)).filter((entry) => entry.action === "approval.superseded" &&
    entry.reason === "member_removed");
}

/// Every send that left for Linear: the global fetch answers it 599, so a send that went would still be counted here.
const linearSends = () => line.outbound().filter((url) => url.includes("linear"));

describe("removing a member ends its asks", () => {
  it("withdraws the removed member's waiting asks, and leaves other members' asks and decided ones as they are", async () => {
    const s = await ownedShop();
    const namWaits = await memberAsks(s, "nam");
    const pimWaits = await memberAsks(s, "pim");
    const namDeclined = await memberAsks(s, "nam", "Declined parcel");
    expect((await decide(s.owner, namDeclined.requestId, "decline")).status).toBe(200);

    await removeMember(s.owner, "nam");

    const ended = await storedRequest(s.shop.tenant, namWaits.taskId, namWaits.requestId);
    expect(ended.record).toMatchObject({ status: "withdrawn", withdrawnAt: expect.any(Number) });
    expect(ended.action).toMatchObject({ state: "proposed",
      withdrawal: { reason: "member_removed", member: "nam", at: expect.any(String) } });
    expect((await storedRequest(s.shop.tenant, pimWaits.taskId, pimWaits.requestId)).record.status).toBe("pending");
    const declined = await storedRequest(s.shop.tenant, namDeclined.taskId, namDeclined.requestId);
    expect(declined.record.status).toBe("decided");
    expect(declined.action.state).toBe("rejected");
    expect(declined.action.withdrawal).toBeUndefined();

    // Needs you keeps only Pim's ask; the ended one is listed as ended, saying why.
    expect((await listed(s.owner, "open")).map((one) => one.record.request.id)).toEqual([pimWaits.requestId]);
    const recent = await listed(s.owner, "recent");
    expect(recent.find((one) => one.record.request.id === namWaits.requestId)).toMatchObject({
      standing: { state: "superseded", reason: "withdrawn" },
      withdrawal: { reason: "member_removed", member: "nam" },
    });
    expect(recent.find((one) => one.record.request.id === namDeclined.requestId)?.withdrawal).toBeUndefined();
    expect(await endedLog(s.shop.tenant)).toEqual([expect.objectContaining({ actor: { kind: "system" },
      subject: { taskId: namWaits.taskId, requestId: namWaits.requestId, actionId: namWaits.requestId, memberId: "nam" },
      outcome: "superseded", reason: "member_removed" })]);
  });

  it("refuses every decision on an ended ask, says the member was removed, and sends nothing", async () => {
    const s = await ownedShop();
    const asked = await memberAsks(s, "nam");
    await removeMember(s.owner, "nam");

    for (const optionId of ["approve", "decline"]) {
      const refused = await decide(s.owner, asked.requestId, optionId);
      expect(refused.status).toBe(409);
      expect(refused.body).toMatchObject({ error: "superseded",
        result: { ok: false, refused: "superseded", reason: "withdrawn" },
        withdrawal: { reason: "member_removed", member: "nam" } });
    }
    // The worker's own read of how it settled starts nothing either.
    expect(await asked.port.outcome(asked.requestId)).toMatchObject({ ok: true });
    expect((await storedRequest(s.shop.tenant, asked.taskId, asked.requestId)).action.state).toBe("proposed");
    expect(linearSends()).toEqual([]);
  });

  it("withdraws the ask in the decision itself when the removal's sweep never reached it, and logs it once", async () => {
    const s = await ownedShop();
    const asked = await memberAsks(s, "nam");
    await removeWithoutSweep(s, "nam");
    // Nothing has asked the task yet: the request still waits there.
    expect((await storedRequest(s.shop.tenant, asked.taskId, asked.requestId)).record.status).toBe("pending");

    const refused = await decide(s.owner, asked.requestId);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ result: { refused: "superseded", reason: "withdrawn" },
      withdrawal: { member: "nam" } });
    expect((await storedRequest(s.shop.tenant, asked.taskId, asked.requestId)).record.status).toBe("withdrawn");
    expect(linearSends()).toEqual([]);

    // The next reads sweep the outbox: the task says it was withdrawn already, and the log takes it once.
    await listed(s.owner, "open");
    await listed(s.owner, "open");
    expect(await endedLog(s.shop.tenant)).toHaveLength(1);
  });

  it("asks nothing new for a removed member, whose running job can no longer ask", async () => {
    const s = await ownedShop();
    const { taskId, port } = await memberJob(s, "nam");
    await removeMember(s.owner, "nam");

    expect(await port.ask({ operationType: "linear.issue.create", targetResourceId: PROJECT, payload: { title: "t" } }))
      .toEqual({ ok: false, error: "member_off" });
    const requests = await taskStub(taskId).fetch(new Request("https://task/requests", { headers: { "x-tenant": s.shop.tenant } }));
    expect(((await requests.json()) as { requests: unknown[] }).requests).toEqual([]);
    expect(await listed(s.owner, "open")).toEqual([]);
  });

  it("reopens nothing when the member is added again, and a later removal ends only what was asked since", async () => {
    const s = await ownedShop();
    const first = await memberAsks(s, "nam", "First parcel");
    await removeMember(s.owner, "nam");
    expect((await asSession(s.owner, "POST", "/v1/team/add", { member: "nam" })).status).toBe(200);

    const second = await memberAsks(s, "nam", "Second parcel");
    // The reads after the re-add sweep nothing of the new ask, and the first stays ended.
    expect((await listed(s.owner, "open")).map((one) => one.record.request.id)).toEqual([second.requestId]);
    expect((await decide(s.owner, first.requestId)).status).toBe(409);
    expect((await storedRequest(s.shop.tenant, second.taskId, second.requestId)).record.status).toBe("pending");

    await removeMember(s.owner, "nam");
    expect((await storedRequest(s.shop.tenant, second.taskId, second.requestId)).record.status).toBe("withdrawn");
    expect((await storedRequest(s.shop.tenant, first.taskId, first.requestId)).record.status).toBe("withdrawn");
    expect((await endedLog(s.shop.tenant)).map((entry) => entry.subject.requestId).sort())
      .toEqual([first.requestId, second.requestId].sort());
  });

  it("logs an ended ask once when the member is added and removed again before anything read it", async () => {
    const s = await ownedShop();
    const asked = await memberAsks(s, "nam");
    await removeMember(s.owner, "nam");
    // No approvals read in between: the lookup still holds the ended ask among the open ones, so the second removal
    // names it again, and its task says it ended before that removal.
    expect((await asSession(s.owner, "POST", "/v1/team/add", { member: "nam" })).status).toBe(200);
    await removeMember(s.owner, "nam");

    expect((await storedRequest(s.shop.tenant, asked.taskId, asked.requestId)).record.status).toBe("withdrawn");
    expect((await endedLog(s.shop.tenant)).map((entry) => entry.subject.requestId)).toEqual([asked.requestId]);
    const ending = await tenantCall(bindings, s.shop.tenant, `/approvals/ending?tenant=${encodeURIComponent(s.shop.tenant)}`);
    expect(await ending.json()).toEqual({ ending: [], more: false });
  });

  it("leaves an ask the owner approved before the removal, and settles a race once", async () => {
    const s = await ownedShop();
    const approvedFirst = await memberAsks(s, "nam", "Approved first");
    expect((await decide(s.owner, approvedFirst.requestId)).status).toBe(200);
    const racing = await memberAsks(s, "nam", "Racing parcel");

    const [decided] = await Promise.all([decide(s.owner, racing.requestId), removeMember(s.owner, "nam")]);

    expect((await storedRequest(s.shop.tenant, approvedFirst.taskId, approvedFirst.requestId)).record.status)
      .toBe("decided");
    const raced = await storedRequest(s.shop.tenant, racing.taskId, racing.requestId);
    const log = await endedLog(s.shop.tenant);
    expect(log.some((entry) => entry.subject.requestId === approvedFirst.requestId)).toBe(false);
    // Whichever came first, the ask settled once: the yes stood and the removal left it, or the removal ended it and the
    // yes was refused.
    if (raced.record.status === "decided") {
      expect(decided.status).toBe(200);
      expect(raced.action.withdrawal).toBeUndefined();
      expect(log.some((entry) => entry.subject.requestId === racing.requestId)).toBe(false);
    } else {
      expect(raced.record.status).toBe("withdrawn");
      expect(decided.status).toBe(409);
      expect(log.filter((entry) => entry.subject.requestId === racing.requestId)).toHaveLength(1);
    }
  });

  it("looks at an entry written before askers were kept, and the task says whose it is", async () => {
    const s = await ownedShop();
    const nam = await memberAsks(s, "nam");
    const pim = await memberAsks(s, "pim");
    // Entries as a lookup written before this change holds them: no asker.
    await runInDurableObject(tenantStub(bindings, s.shop.tenant), async (_instance, state) => {
      for (const id of [nam.requestId, pim.requestId]) {
        const key = `appr:${s.shop.tenant}:${id}`;
        const { asker: _asker, ...entry } = (await state.storage.get<Record<string, unknown>>(key))!;
        await state.storage.put(key, entry);
      }
    });

    await removeMember(s.owner, "nam");

    expect((await storedRequest(s.shop.tenant, nam.taskId, nam.requestId)).record.status).toBe("withdrawn");
    expect((await storedRequest(s.shop.tenant, pim.taskId, pim.requestId)).record.status).toBe("pending");
    // Pim's left the outbox, since its task said it was not Nam's, so no read is held up by it.
    const ending = await tenantCall(bindings, s.shop.tenant, `/approvals/ending?tenant=${encodeURIComponent(s.shop.tenant)}`);
    expect(await ending.json()).toEqual({ ending: [], more: false });
  });
});

describe("the removal's outbox", () => {
  it("is read a page of ENDING_PAGE at a time, and a report removes what it names once", async () => {
    const s = await ownedShop();
    const ids = Array.from({ length: ENDING_PAGE + 1 }, () => crypto.randomUUID());
    for (const requestId of ids) {
      const asked = await tenantCall(bindings, s.shop.tenant, "/approvals/asked", { method: "POST",
        headers: { "content-type": "application/json", "x-approvals": "1" },
        body: JSON.stringify({ tenant: s.shop.tenant, requestId, taskId: "planted-task", member: "nam" }) });
      expect(asked.status).toBe(200);
    }
    // A member's ask is refused once the member is off.
    await removeWithoutSweep(s, "nam");
    const refused = await tenantCall(bindings, s.shop.tenant, "/approvals/asked", { method: "POST",
      headers: { "content-type": "application/json", "x-approvals": "1" },
      body: JSON.stringify({ tenant: s.shop.tenant, requestId: crypto.randomUUID(), taskId: "planted-task", member: "nam" }) });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "member_off" });

    const read = async () => (await (await tenantCall(bindings, s.shop.tenant,
      `/approvals/ending?tenant=${encodeURIComponent(s.shop.tenant)}`)).json()) as
      { ending: { requestId: string }[]; more: boolean };
    const page = await read();
    expect(page.ending).toHaveLength(ENDING_PAGE);
    expect(page.more).toBe(true);
    const report = (reports: { requestId: string }[]) => tenantCall(bindings, s.shop.tenant, "/approvals/ended", {
      method: "POST", headers: { "content-type": "application/json", "x-approvals": "1" },
      body: JSON.stringify({ tenant: s.shop.tenant,
        reports: reports.map(({ requestId }) => ({ requestId, member: "nam", outcome: "withdrawn" })) }) });
    expect(await (await report(page.ending)).json()).toEqual({ done: ENDING_PAGE });
    // Sent again, it finds nothing left to remove and logs nothing more.
    expect(await (await report(page.ending)).json()).toEqual({ done: 0 });
    const rest = await read();
    expect(rest.ending).toHaveLength(1);
    expect(rest.more).toBe(false);
    expect(await endedLog(s.shop.tenant)).toHaveLength(ENDING_PAGE);
  });
});

/// "HH:MM" on Bangkok's wall clock at `ms`.
function bangkok(ms: number): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit",
    hourCycle: "h23" }).format(new Date(ms));
}

/// A night shop's reply routine, its member Nam's, and the claimed reply it proposed for a customer's order question,
/// waiting for the owner, with the owner's link for it. As night-replies.test.ts makes one: the allowance is on, but the
/// run is at Bangkok's noon, outside the window it covers, so the reply waits for the owner instead of being sent.
async function nightReply(): Promise<{ s: Owned; routine: RoutineView; reply: Reply }> {
  const s = await ownedShop();
  expect((await admin("POST", "/v1/admin/pilot/payments", { tenant: s.shop.tenant, orderRef: "ORD-1042",
    amountSatang: 45_000, promptPayId: "0812345678" })).status).toBe(200);
  const made = await asSession<{ routine: RoutineView }>(s.owner, "POST", "/v1/routines",
    { name: "Answer order questions", action: "reply", trigger: { kind: "window", from: "12:02", to: "11:58" } });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  const routine = made.body.routine;
  expect((await asSession(s.owner, "POST", "/v1/routines/allowance",
    { routineId: routine.id, scope: "order_status_reply" })).status).toBe(200);
  const written = await tenantCall(bindings, s.shop.tenant, "/pilot/messages", { method: "POST",
    headers: { "content-type": "application/json", "x-pilot": "1" },
    body: JSON.stringify({ tenant: s.shop.tenant, connectionId: s.shop.connectionId,
      events: [{ webhookEventId: crypto.randomUUID(), lineUserId: CUSTOMER, text: "Where is my order ORD-1042?" }] }) });
  expect(written.status).toBe(200);
  // A fixed noon at least four days on, when the shop's LINE connection is past its days of practice.
  let noon = Date.now() + 4 * DAY;
  while (bangkok(noon) !== "12:00") noon += 60_000;
  vi.spyOn(Date, "now").mockReturnValue(noon);
  expect(await runRoutineOccurrence(flowEnv, { tenant: s.shop.tenant, routineId: routine.id, instant: noon, late: false },
    { flags: async () => ({ officeCloud: true, officeRoutines: true, officeExternalWrites: true }) }))
    .toMatchObject({ status: "done" });
  const replies = await admin<{ actions: { taskId: string; actionId: string; state: string; approvalUrl: string }[] }>(
    "GET", `/v1/admin/pilot/actions?tenant=${encodeURIComponent(s.shop.tenant)}`);
  // Back on today's clock, where the owner's session still works.
  vi.spyOn(Date, "now").mockRestore();
  const [proposed] = replies.body.actions;
  expect(proposed).toMatchObject({ state: "proposed" });
  return { s, routine, reply: { taskId: proposed!.taskId, actionId: proposed!.actionId,
    token: proposed!.approvalUrl.slice(proposed!.approvalUrl.indexOf("/approve/") + "/approve/".length) } };
}

describe("a removed member's night reply", () => {
  it("ends on the owner's link too, which shows it ended and sends nothing", async () => {
    const { s, routine, reply } = await nightReply();
    expect((await storedRequest(s.shop.tenant, reply.taskId, reply.actionId)).action.claim)
      .toMatchObject({ routineId: routine.id });
    expect(routine).toMatchObject({ member: "nam" });

    await removeMember(s.owner, "nam");

    expect((await storedRequest(s.shop.tenant, reply.taskId, reply.actionId)).record.status).toBe("withdrawn");
    expect(await linkView(reply)).toMatchObject({ state: "withdrawn" });
    const pressed = await linkPost(reply, "decision", { approve: true });
    expect(pressed.status).toBe(409);
    expect(pressed.body).toMatchObject({ error: "withdrawn", view: { state: "withdrawn" } });
    expect(line.pushes()).toBe(0);
    expect((await storedRequest(s.shop.tenant, reply.taskId, reply.actionId)).action.state).toBe("proposed");
  });

  it("is withdrawn by the link's own decision when the sweep never reached it", async () => {
    const { s, reply } = await nightReply();
    await removeWithoutSweep(s, "nam");
    // The link was loaded before the removal: its press is the first thing to learn of it.
    const pressed = await linkPost(reply, "decision", { approve: true });
    expect(pressed.status).toBe(409);
    expect(pressed.body).toMatchObject({ error: "withdrawn", view: { state: "withdrawn" } });
    expect((await storedRequest(s.shop.tenant, reply.taskId, reply.actionId)).record.status).toBe("withdrawn");
    expect(line.pushes()).toBe(0);
  });

  it("is covered by no allowance once its member is removed", async () => {
    const { s, routine } = await nightReply();
    const allowance = () => tenantCall(bindings, s.shop.tenant,
      `/routines/allowance?tenant=${encodeURIComponent(s.shop.tenant)}&routineId=${encodeURIComponent(routine.id)}`);
    // The allowance the reply's routine was given still holds while Nam is on the team.
    expect(((await (await allowance()).json()) as { allowance: unknown }).allowance).not.toBeNull();
    await removeMember(s.owner, "nam");
    expect(await (await allowance()).json()).toEqual({ allowance: null });
  });
});

describe("the old action route", () => {
  it("refuses a removed member's reply as withdrawn", async () => {
    const { s, reply } = await nightReply();
    await removeWithoutSweep(s, "nam");
    const refused = await taskStub(reply.taskId).fetch(new Request(
      `https://task/actions/${encodeURIComponent(reply.actionId)}/decision`, { method: "POST",
        headers: { "content-type": "application/json", "x-tenant": s.shop.tenant },
        body: JSON.stringify({ approve: true, by: "owner" }) }));
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "withdrawn" });
    expect((await storedRequest(s.shop.tenant, reply.taskId, reply.actionId)).action).toMatchObject({ state: "proposed",
      withdrawal: { reason: "member_removed", member: "nam" } });
    expect(line.pushes()).toBe(0);
  });
});
