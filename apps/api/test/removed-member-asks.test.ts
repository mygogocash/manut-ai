import { runInDurableObject } from "cloudflare:test";
import type { ApprovalRecord, ApprovalRequest, Standing } from "@manut/approval-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mintApprovalToken } from "../src/approval-link";
import { ENDING_PAGE, MAX_TIME, STALE_AFTER_MS, type Ending } from "../src/approval-index";
import type { Env } from "../src/index";
import { startAttempt, workerPort, type JobFlags, type WorkerPort } from "../src/job-flow";
import { endRemovedAsks } from "../src/member-asks";
import { OWNER_SESSION } from "../src/owner-session";
import { proposeRoutineReply, readShop } from "../src/pilot";
import { runRoutineOccurrence, type RoutineView } from "../src/routines";
import { routineWrite } from "../src/routine-setup";
import { MAX_ROUTINES } from "../src/routine-store";
import { MAX_NAMED_REQUESTS, MAX_REQUEST_ID } from "../src/task-limits";
import type { ActionProposalJSON } from "../src/task-object";
import { tenantCall, tenantStub } from "../src/tenant-data";
import { adminFetch, tenantSession } from "./authenticated-fixtures";
import { namespaceWith, withObjectBinding } from "./object-bindings";
import {
  admin,
  asSession,
  auditEntries,
  bindings,
  call,
  CUSTOMER,
  linkPost,
  linkView,
  proposeReply,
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
//
// A race is run in one order at a time. The other side of it is done inside the call it races with, on the calling
// object's own binding (object-bindings.ts), before that call reaches the other object or after it has its answer. A
// promise the test resolves cannot let a task's held call go on: workerd would run what follows in the test's context,
// which may not use the task's I/O.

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

/// The removal, with the owner's yes already given (`approvedRemoval`), written straight to the shop's object as if the
/// Worker's sweep after it had been cut off: the outbox is written, and no task has been asked anything yet.
async function writeRemoval(s: Owned, member: string, approval: string) {
  const removed = await routineWrite(bindings, s.shop.tenant, "/routines/team/remove",
    { member, approval, owner: OWNER_SESSION, actor: { kind: "owner" } });
  expect(removed?.status).toBe(200);
}

async function removeWithoutSweep(s: Owned, member: string) {
  await writeRemoval(s, member, await approvedRemoval(s.owner, member));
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

/// An entry in the shop's lookup for a request about to open on `taskId`, asked by `member`, as the task object writes
/// it before it opens one; no request opens behind it.
async function plantAsk(tenant: string, requestId: string, taskId: string, member: string) {
  const asked = await tenantCall(bindings, tenant, "/approvals/asked", { method: "POST",
    headers: { "content-type": "application/json", "x-approvals": "1" },
    body: JSON.stringify({ tenant, requestId, taskId, member }) });
  expect(asked.status).toBe(200);
  await asked.body?.cancel();
}

type Page = { ending: (Ending & { requestId: string })[]; more: boolean; from: string | null };

/// The page of the outbox the sweep's next step reads.
async function outboxPage(tenant: string): Promise<Page> {
  const read = await tenantCall(bindings, tenant, `/approvals/ending?tenant=${encodeURIComponent(tenant)}`);
  expect(read.status).toBe(200);
  return (await read.json()) as Page;
}

/// The outbox's record of one request, or null when it holds none.
async function endingOf(tenant: string, requestId: string): Promise<Ending | null> {
  const read = await tenantCall(bindings, tenant,
    `/approvals/ending?tenant=${encodeURIComponent(tenant)}&request=${encodeURIComponent(requestId)}`);
  expect(read.status).toBe(200);
  return ((await read.json()) as { ending: Ending | null }).ending;
}

/// A gate a sweep's call to the shop's object waits at, for a sweep the test itself runs (so the call is the test's
/// own). `reached` resolves when the call comes to it, and `open` lets it go on to the shop's object.
function gate() {
  let arrive!: () => void;
  let open!: () => void;
  const reached = new Promise<void>((resolve) => { arrive = resolve; });
  const opened = new Promise<void>((resolve) => { open = resolve; });
  return {
    reached,
    open: () => open(),
    before: async (real: () => Promise<Response>) => {
      arrive();
      await opened;
      return real();
    },
  };
}

/// The Worker's own bindings with the shop's object reached through `answer` (object-bindings.ts `namespaceWith`), for a
/// sweep run with them.
const sweepEnv = (answer: Parameters<typeof namespaceWith>[1]) =>
  ({ ...bindings, TENANT: namespaceWith("TENANT", answer) }) as unknown as Env;

/// The task's calls to its shop's object, with every read of the removals' outbox answered 500.
const outboxDown = () => namespaceWith("TENANT", (request) => new URL(request.url).pathname === "/approvals/ending"
  ? Promise.resolve(new Response("down", { status: 500 })) : null);

/// Counts the shop-feed pings a task object starts (task-object.ts `touchFeed`). Each is counted as it starts, inside
/// the request that starts it, so every ping of a request is counted by the time its answer is back.
async function feedPings(taskId: string): Promise<() => number> {
  let spy: { mock: { calls: unknown[] } } | undefined;
  await runInDurableObject(taskStub(taskId), (instance) => {
    spy = vi.spyOn(instance as unknown as { touchFeed: (request: Request) => void }, "touchFeed");
  });
  return () => spy!.mock.calls.length;
}

/// The removal of `member` made at `removedAt`, asked of the task that holds `requestIds`, as the sweep asks it.
async function withdrawAt(tenant: string, taskId: string, member: string, removedAt: number, requestIds: string[]) {
  const answer = await taskStub(taskId).fetch(new Request("https://task/requests/withdraw", { method: "POST",
    headers: { "content-type": "application/json", "x-tenant": tenant, "x-control": "1" },
    body: JSON.stringify({ member, routineIds: [], removedAt, requestIds }) }));
  expect(answer.status).toBe(200);
  return ((await answer.json()) as { outcomes: Record<string, string> }).outcomes;
}

/// The owner's yes on a reply through the task's old action route, as a session's propose-and-decide client sends it.
const oldRoute = (s: Owned, reply: Reply) => taskStub(reply.taskId).fetch(new Request(
  `https://task/actions/${encodeURIComponent(reply.actionId)}/decision`, { method: "POST",
    headers: { "content-type": "application/json", "x-tenant": s.shop.tenant },
    body: JSON.stringify({ approve: true, by: "owner" }) }));

/// Makes a request look as one from before askers were bound holds it: no `askedBy` on its action in the task, and no
/// asker on its entry in the shop's lookup, so every removal's outbox names it and its task decides by the attempt that
/// asked it or the routine that claimed it.
async function fromBeforeAskers(tenant: string, taskId: string, requestId: string) {
  await runInDurableObject(taskStub(taskId), async (_instance, state) => {
    const key = `action:${requestId}`;
    const { askedBy: _askedBy, ...action } = (await state.storage.get<ActionProposalJSON>(key))!;
    await state.storage.put(key, action);
  });
  await runInDurableObject(tenantStub(bindings, tenant), async (_instance, state) => {
    const key = `appr:${tenant}:${requestId}`;
    const { asker: _asker, ...entry } = (await state.storage.get<Record<string, unknown>>(key))!;
    await state.storage.put(key, entry);
  });
}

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
    // The worker's own read of how it settled hits the removal's safe point once the ask is withdrawn, ending the
    // attempt cleanly and starting nothing (item 359b).
    expect(await asked.port.outcome(asked.requestId)).toEqual({ ok: false, error: "member_off", ended: true });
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
      .toEqual({ ok: false, error: "member_off", ended: true });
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
    expect(await outboxPage(s.shop.tenant)).toMatchObject({ ending: [], more: false });
  });

  it("withdraws the ask when a decision's read of the outbox comes after the removal committed", async () => {
    const s = await ownedShop();
    const asked = await memberAsks(s, "nam");
    const approval = await approvedRemoval(s.owner, "nam");
    // The decision's read of the outbox is held until the removal is written, then goes on to the shop's object.
    const held = namespaceWith("TENANT", (request, _id, real) => new URL(request.url).pathname === "/approvals/ending"
      ? writeRemoval(s, "nam", approval).then(real) : null);
    const decided = await withObjectBinding(taskStub(asked.taskId), "TENANT", held,
      () => decide(s.owner, asked.requestId));

    expect(decided.status).toBe(409);
    expect(decided.body).toMatchObject({ result: { refused: "superseded", reason: "withdrawn" },
      withdrawal: { reason: "member_removed", member: "nam" } });
    expect((await storedRequest(s.shop.tenant, asked.taskId, asked.requestId)).record.status).toBe("withdrawn");
    expect(linearSends()).toEqual([]);
    // The sweep finds it withdrawn by this removal already, and the log takes it once.
    expect(await endRemovedAsks(bindings, s.shop.tenant)).toEqual({ withdrawn: 0, more: false });
    expect(await endedLog(s.shop.tenant)).toHaveLength(1);
  });

  it("lets a decision that read the outbox before the removal committed settle once, and the sweep leaves it", async () => {
    const s = await ownedShop();
    const asked = await memberAsks(s, "nam");
    const approval = await approvedRemoval(s.owner, "nam");
    // The decision reads the outbox, which holds no removal yet, and its answer is held until the removal is written.
    const held = namespaceWith("TENANT", (request, _id, real) => new URL(request.url).pathname === "/approvals/ending"
      ? real().then(async (answer) => {
        await writeRemoval(s, "nam", approval);
        return answer;
      })
      : null);
    const declined = await withObjectBinding(taskStub(asked.taskId), "TENANT", held,
      () => decide(s.owner, asked.requestId, "decline"));

    expect(declined.status).toBe(200);
    const stored = await storedRequest(s.shop.tenant, asked.taskId, asked.requestId);
    expect(stored.record.status).toBe("decided");
    expect(stored.action.state).toBe("rejected");
    expect(stored.action.withdrawal).toBeUndefined();
    // The removal named it (no read had moved its entry), and the sweep's report says its task found it decided.
    const reports: unknown[] = [];
    const watched = sweepEnv((request, _id, real) => new URL(request.url).pathname === "/approvals/ended"
      ? request.clone().json().then((body) => {
        reports.push(...(body as { reports: unknown[] }).reports);
        return real();
      })
      : null);
    expect(await endRemovedAsks(watched, s.shop.tenant)).toEqual({ withdrawn: 0, more: false });
    expect(reports).toEqual([{ requestId: asked.requestId, member: "nam", at: expect.any(Number), outcome: "decided" }]);
    expect(await endingOf(s.shop.tenant, asked.requestId)).toBeNull();
    expect(await endedLog(s.shop.tenant)).toEqual([]);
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
    expect(await outboxPage(s.shop.tenant)).toMatchObject({ ending: [], more: false });
  });

  it("ends asks from before askers were bound by the member whose attempt asked each, in a decision and in the sweep", async () => {
    const s = await ownedShop();
    const pressed = await memberAsks(s, "nam", "Pressed parcel");
    const swept = await memberAsks(s, "nam", "Swept parcel");
    const pims = await memberAsks(s, "pim");
    for (const asked of [pressed, swept, pims]) await fromBeforeAskers(s.shop.tenant, asked.taskId, asked.requestId);
    expect((await storedRequest(s.shop.tenant, pressed.taskId, pressed.requestId)).action.askedBy).toBeUndefined();
    await removeWithoutSweep(s, "nam");

    // The decision reads the outbox for an ask an attempt asked, and the task finds that attempt was Nam's.
    const refused = await decide(s.owner, pressed.requestId);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ result: { refused: "superseded", reason: "withdrawn" },
      withdrawal: { reason: "member_removed", member: "nam" } });
    // The sweep ends the other the same way, and leaves Pim's, whose attempt was Pim's.
    expect(await endRemovedAsks(bindings, s.shop.tenant)).toEqual({ withdrawn: 1, more: false });
    expect((await storedRequest(s.shop.tenant, swept.taskId, swept.requestId)).action).toMatchObject({
      withdrawal: { reason: "member_removed", member: "nam" } });
    expect((await storedRequest(s.shop.tenant, pims.taskId, pims.requestId)).record.status).toBe("pending");
    expect(linearSends()).toEqual([]);
  });

  it("leaves an operator's reply open, which no member asked", async () => {
    const s = await ownedShop();
    const plain = await proposeReply(s.shop, "Your parcel ships tomorrow.");
    expect((await storedRequest(s.shop.tenant, plain.taskId, plain.actionId)).action.askedBy).toBeNull();
    await removeWithoutSweep(s, "nam");

    // The removal's outbox never named it, so no decision on it reads a removal and no sweep asks its task.
    expect(await endingOf(s.shop.tenant, plain.actionId)).toBeNull();
    expect(await endRemovedAsks(bindings, s.shop.tenant)).toEqual({ withdrawn: 0, more: false });
    expect((await storedRequest(s.shop.tenant, plain.taskId, plain.actionId)).record.status).toBe("pending");
    expect((await listed(s.owner, "open")).map((one) => one.record.request.id)).toEqual([plain.actionId]);
  });
});

describe("the removal's outbox", () => {
  it("is read a page of ENDING_PAGE at a time, and a report removes what it names once", async () => {
    const s = await ownedShop();
    const ids = Array.from({ length: ENDING_PAGE + 1 }, () => crypto.randomUUID());
    for (const requestId of ids) await plantAsk(s.shop.tenant, requestId, "planted-task", "nam");
    // A member's ask is refused once the member is off.
    await removeWithoutSweep(s, "nam");
    const refused = await tenantCall(bindings, s.shop.tenant, "/approvals/asked", { method: "POST",
      headers: { "content-type": "application/json", "x-approvals": "1" },
      body: JSON.stringify({ tenant: s.shop.tenant, requestId: crypto.randomUUID(), taskId: "planted-task", member: "nam" }) });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "member_off" });

    const page = await outboxPage(s.shop.tenant);
    expect(page.ending).toHaveLength(ENDING_PAGE);
    expect(page.more).toBe(true);
    const report = (items: Page["ending"]) => tenantCall(bindings, s.shop.tenant, "/approvals/ended", {
      method: "POST", headers: { "content-type": "application/json", "x-approvals": "1" },
      body: JSON.stringify({ tenant: s.shop.tenant, reports: items.map(({ requestId, removals }) =>
        ({ requestId, member: "nam", at: removals[0]!.at, outcome: "withdrawn" })) }) });
    expect(await (await report(page.ending)).json()).toEqual({ done: ENDING_PAGE });
    // Sent again, it finds nothing left to remove and logs nothing more.
    expect(await (await report(page.ending)).json()).toEqual({ done: 0 });
    const rest = await outboxPage(s.shop.tenant);
    expect(rest.ending).toHaveLength(1);
    expect(rest.more).toBe(false);
    expect(await endedLog(s.shop.tenant)).toHaveLength(ENDING_PAGE);
  });

  it("moves past requests whose task cannot be read, so they never hold up the ones after them", async () => {
    const s = await ownedShop();
    const tenant = s.shop.tenant;
    // A whole page of Nam's asks ahead of the real one in the outbox's key order ("00-" sorts before every UUID), all
    // in a task that answers nothing but errors.
    const stuck = Array.from({ length: ENDING_PAGE }, (_, i) => `00-stuck-${String(i).padStart(2, "0")}`);
    for (const requestId of stuck) await plantAsk(tenant, requestId, "stuck-task", "nam");
    const real = await memberAsks(s, "nam");
    await removeWithoutSweep(s, "nam");
    const stuckTask = bindings.TASK.idFromName("stuck-task");
    const failing = { ...bindings, TASK: namespaceWith("TASK", (_request, id) =>
      id.equals(stuckTask) ? Promise.resolve(new Response("down", { status: 500 })) : null) } as unknown as Env;

    // The first step reads the stuck page: nothing is withdrawn, and it still moves past them.
    expect(await endRemovedAsks(failing, tenant)).toEqual({ withdrawn: 0, more: true });
    expect((await storedRequest(tenant, real.taskId, real.requestId)).record.status).toBe("pending");
    // The next starts after them, so the real ask ends, and the stuck ones come round again behind it.
    expect(await endRemovedAsks(failing, tenant)).toEqual({ withdrawn: 1, more: true });
    expect((await storedRequest(tenant, real.taskId, real.requestId)).record.status).toBe("withdrawn");
    const left = await outboxPage(tenant);
    expect(left.ending.map((item) => item.requestId).sort()).toEqual(stuck);
    expect(left.more).toBe(false);
  });

  it("pings the shop's feed only when a task withdrew an ask", async () => {
    const s = await ownedShop();
    const tenant = s.shop.tenant;
    const waits = await memberAsks(s, "nam");
    const declined = await memberAsks(s, "nam", "Declined parcel");
    expect((await decide(s.owner, declined.requestId, "decline")).status).toBe(200);
    const waitsPings = await feedPings(waits.taskId);
    const declinedPings = await feedPings(declined.taskId);
    await removeWithoutSweep(s, "nam");

    expect(await endRemovedAsks(bindings, tenant)).toEqual({ withdrawn: 1, more: false });
    expect(waitsPings()).toBe(1);
    // The declined ask's task found it decided: nothing there changed, so it told nobody.
    expect(declinedPings()).toBe(0);
    // Asked again about the ask it withdrew, the task answers as before and tells nobody again.
    const removedAt = Date.parse((await storedRequest(tenant, waits.taskId, waits.requestId)).action.withdrawal!.at);
    expect(await withdrawAt(tenant, waits.taskId, "nam", removedAt, [waits.requestId]))
      .toEqual({ [waits.requestId]: "already_withdrawn" });
    expect(waitsPings()).toBe(1);
  });

  it("takes a slow sweep's report only for its own removal, once the member was added and removed again", async () => {
    const s = await ownedShop();
    const tenant = s.shop.tenant;
    const asked = await memberAsks(s, "nam");
    await removeWithoutSweep(s, "nam");
    const first = (await endingOf(tenant, asked.requestId))!.removals[0]!.at;
    // A sweep of the first removal, held after its task withdrew the ask and before its report reaches the lookup.
    const report = gate();
    const slow = endRemovedAsks(sweepEnv((request, _id, real) =>
      new URL(request.url).pathname === "/approvals/ended" ? report.before(real) : null), tenant);
    await report.reached;
    expect((await storedRequest(tenant, asked.taskId, asked.requestId)).record.status).toBe("withdrawn");
    // Another sweep reports the first removal meanwhile, and the log takes the ask once.
    expect(await endRemovedAsks(bindings, tenant)).toEqual({ withdrawn: 0, more: false });
    expect(await endedLog(tenant)).toHaveLength(1);
    // Nam is added and removed again before any read moved the ask's entry, so the second removal names it too, a
    // minute later on the clock.
    expect((await asSession(s.owner, "POST", "/v1/team/add", { member: "nam" })).status).toBe(200);
    const second = first + 60_000;
    vi.spyOn(Date, "now").mockReturnValue(second);
    await removeWithoutSweep(s, "nam");
    vi.spyOn(Date, "now").mockRestore();
    const named = [expect.objectContaining({ member: "nam", at: second })];
    expect((await endingOf(tenant, asked.requestId))?.removals).toEqual(named);

    report.open();
    expect(await slow).toEqual({ withdrawn: 1, more: false });
    // The late report named the first removal: it neither ended the second's record nor logged the ask again.
    expect((await endingOf(tenant, asked.requestId))?.removals).toEqual(named);
    expect(await endedLog(tenant)).toHaveLength(1);
    // The second removal's own sweep finds the ask ended before it: its record goes, and nothing more is logged.
    expect(await endRemovedAsks(bindings, tenant)).toEqual({ withdrawn: 0, more: false });
    expect(await endingOf(tenant, asked.requestId)).toBeNull();
    expect(await endedLog(tenant)).toHaveLength(1);
  });

  it("never reaches another shop's request, whatever its record names", async () => {
    const a = await ownedShop();
    const b = await ownedShop();
    const theirs = await memberAsks(b, "nam");
    // A record in shop A's outbox that names shop B's task and request.
    await plantAsk(a.shop.tenant, theirs.requestId, theirs.taskId, "nam");
    await removeWithoutSweep(a, "nam");
    expect((await endingOf(a.shop.tenant, theirs.requestId))?.taskId).toBe(theirs.taskId);

    // B's task answers A's sweep as if it held nothing: the request stays B's and waits.
    expect(await endRemovedAsks(bindings, a.shop.tenant)).toEqual({ withdrawn: 0, more: false });
    const stored = await storedRequest(b.shop.tenant, theirs.taskId, theirs.requestId);
    expect(stored.record.status).toBe("pending");
    expect(stored.action.withdrawal).toBeUndefined();
    // B's own decision reads B's outbox only, and settles it.
    expect((await decide(b.owner, theirs.requestId, "decline")).status).toBe(200);
    expect((await storedRequest(b.shop.tenant, theirs.taskId, theirs.requestId)).record.status).toBe("decided");
    expect(await endedLog(a.shop.tenant)).toEqual([]);
    expect(await endedLog(b.shop.tenant)).toEqual([]);
  });

  it("keeps a request its task does not hold until ten minutes after its entry, then lets it go", async () => {
    const s = await ownedShop();
    const tenant = s.shop.tenant;
    const requestId = crypto.randomUUID();
    await plantAsk(tenant, requestId, "planted-task", "nam");
    await removeWithoutSweep(s, "nam");
    const { entryAt } = (await endingOf(tenant, requestId))!;

    // Up to STALE_AFTER_MS after its entry the request may still be opening, so its task's "missing" keeps it.
    vi.spyOn(Date, "now").mockReturnValue(entryAt + STALE_AFTER_MS);
    expect(await endRemovedAsks(bindings, tenant)).toEqual({ withdrawn: 0, more: false });
    expect(await endingOf(tenant, requestId)).not.toBeNull();
    // A millisecond later it never will open, so its record goes, and nothing is logged for it.
    vi.spyOn(Date, "now").mockReturnValue(entryAt + STALE_AFTER_MS + 1);
    expect(await endRemovedAsks(bindings, tenant)).toEqual({ withdrawn: 0, more: false });
    vi.spyOn(Date, "now").mockRestore();
    expect(await endingOf(tenant, requestId)).toBeNull();
    expect(await endedLog(tenant)).toEqual([]);
  });

  it("keeps the place a later step moved to when an earlier step's report comes after it", async () => {
    const s = await ownedShop();
    const tenant = s.shop.tenant;
    // Three pages of Nam's asks, in the outbox's key order, all in a task that holds none of them, so each stays named.
    const ids = Array.from({ length: 2 * ENDING_PAGE + 1 }, (_, i) => `00-page-${String(i).padStart(3, "0")}`);
    for (const requestId of ids) await plantAsk(tenant, requestId, "planted-task", "nam");
    await removeWithoutSweep(s, "nam");
    const firstPage = ids[ENDING_PAGE - 1];
    const secondPage = ids[2 * ENDING_PAGE - 1];

    // Step A reads the first page and is held as it reports.
    const report = gate();
    const a = endRemovedAsks(sweepEnv((request, _id, real) =>
      new URL(request.url).pathname === "/approvals/ended" ? report.before(real) : null), tenant);
    await report.reached;
    // Meanwhile step B reads the first page too and moves the place past it, and step C reads the second.
    expect(await endRemovedAsks(bindings, tenant)).toEqual({ withdrawn: 0, more: true });
    expect((await outboxPage(tenant)).from).toBe(firstPage);
    expect(await endRemovedAsks(bindings, tenant)).toEqual({ withdrawn: 0, more: true });
    expect((await outboxPage(tenant)).from).toBe(secondPage);

    // A's report about the first page comes last, and the place stays past the second.
    report.open();
    expect(await a).toEqual({ withdrawn: 0, more: true });
    expect((await outboxPage(tenant)).from).toBe(secondPage);
  });

  it("refuses a withdrawal past its bounds or for someone off the roster, and takes one at its bounds", async () => {
    const s = await ownedShop();
    const tenant = s.shop.tenant;
    const asked = await memberAsks(s, "nam");
    const ask = (fields: Record<string, unknown>) => taskStub(asked.taskId).fetch(new Request(
      "https://task/requests/withdraw", { method: "POST",
        headers: { "content-type": "application/json", "x-tenant": tenant, "x-control": "1" },
        body: JSON.stringify({ member: "nam", routineIds: [], removedAt: Date.now(), requestIds: [asked.requestId],
          ...fields }) }));
    const ids = (count: number) => Array.from({ length: count }, () => crypto.randomUUID());
    const longId = (length: number) => "r".repeat(length);
    // A name off the roster (only a roster member is ever removed), one routine more than a shop keeps, one request
    // more than a call may name, no request at all, an id one character too long, and a time that is not a whole
    // millisecond, comes before 1970, or comes after the last a date can hold (it would make no withdrawal's date).
    for (const fields of [{ member: "zed" }, { member: "Nam" }, { member: 7 }, { routineIds: ids(MAX_ROUTINES + 1) },
      { requestIds: [asked.requestId, ...ids(MAX_NAMED_REQUESTS)] }, { requestIds: [] },
      { requestIds: [longId(MAX_REQUEST_ID + 1)] }, { routineIds: [longId(MAX_REQUEST_ID + 1)] }, { removedAt: 1.5 },
      { removedAt: -1 }, { removedAt: MAX_TIME + 1 }]) {
      const answer = await ask(fields);
      expect(answer.status, Object.keys(fields)[0]).toBe(400);
      expect(await answer.json()).toEqual({ error: "invalid_request" });
    }
    expect((await storedRequest(tenant, asked.taskId, asked.requestId)).record.status).toBe("pending");

    // Every routine a shop keeps, every request a call may name, ids of the longest length, and the last time a date
    // can hold, are taken.
    const answer = await ask({ routineIds: [longId(MAX_REQUEST_ID), ...ids(MAX_ROUTINES - 1)],
      requestIds: [asked.requestId, longId(MAX_REQUEST_ID), ...ids(MAX_NAMED_REQUESTS - 2)], removedAt: MAX_TIME });
    expect(answer.status).toBe(200);
    const { outcomes } = (await answer.json()) as { outcomes: Record<string, string> };
    expect(Object.keys(outcomes)).toHaveLength(MAX_NAMED_REQUESTS);
    expect(outcomes[asked.requestId]).toBe("withdrawn");
  });
});

describe("an outbox that cannot be read", () => {
  it("refuses a person's decision 503 and leaves the ask waiting, sending nothing", async () => {
    const s = await ownedShop();
    const asked = await memberAsks(s, "nam");
    await removeWithoutSweep(s, "nam");

    const refused = await withObjectBinding(taskStub(asked.taskId), "TENANT", outboxDown(),
      () => decide(s.owner, asked.requestId));

    expect(refused.status).toBe(503);
    expect(refused.body).toMatchObject({ error: "approvals_unavailable" });
    expect((await storedRequest(s.shop.tenant, asked.taskId, asked.requestId)).record.status).toBe("pending");
    expect(linearSends()).toEqual([]);
  });

  it("refuses the owner's link and the old action route 503, pushing nothing to LINE", async () => {
    const { s, reply } = await nightReply();
    await removeWithoutSweep(s, "nam");

    await withObjectBinding(taskStub(reply.taskId), "TENANT", outboxDown(), async () => {
      const pressed = await linkPost(reply, "decision", { approve: true });
      expect(pressed.status).toBe(503);
      expect(pressed.body).toMatchObject({ error: "decision_unavailable" });
      const old = await oldRoute(s, reply);
      expect(old.status).toBe(503);
      expect(await old.json()).toEqual({ error: "approvals_unavailable" });
    });

    expect(line.pushes()).toBe(0);
    expect((await storedRequest(s.shop.tenant, reply.taskId, reply.actionId)).record.status).toBe("pending");
  });

  it("refuses a settle under the allowance 503 while the member is still on the team", async () => {
    const { s, routine, reply } = await nightReply();
    const allowance = await allowanceOn(s, routine);

    // The allowance holds, so only the outbox, read before it, stands between the runner and the settle.
    const refused = await withObjectBinding(taskStub(reply.taskId), "TENANT", outboxDown(), () =>
      settleUnder(s, reply, allowance!.id));

    expect(refused.status).toBe(503);
    expect(await refused.json()).toEqual({ error: "approvals_unavailable" });
    expect((await storedRequest(s.shop.tenant, reply.taskId, reply.actionId)).record.status).toBe("pending");
    expect(line.pushes()).toBe(0);
  });
});

/// "HH:MM" on Bangkok's wall clock at `ms`.
function bangkok(ms: number): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit",
    hourCycle: "h23" }).format(new Date(ms));
}

const QUESTION = "Where is my order ORD-1042?";

/// A night shop's reply routine, its member Nam's, with the owner's allowance on it, and a customer's order question for
/// it, as night-replies.test.ts makes them.
async function nightShop(): Promise<{ s: Owned; routine: RoutineView; messageId: string }> {
  const s = await ownedShop();
  expect((await admin("POST", "/v1/admin/pilot/payments", { tenant: s.shop.tenant, orderRef: "ORD-1042",
    amountSatang: 45_000, promptPayId: "0812345678" })).status).toBe(200);
  const made = await asSession<{ routine: RoutineView }>(s.owner, "POST", "/v1/routines",
    { name: "Answer order questions", action: "reply", trigger: { kind: "window", from: "21:00", to: "08:00" } });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  const routine = made.body.routine;
  expect((await asSession(s.owner, "POST", "/v1/routines/allowance",
    { routineId: routine.id, scope: "order_status_reply" })).status).toBe(200);
  const written = await tenantCall(bindings, s.shop.tenant, "/pilot/messages", { method: "POST",
    headers: { "content-type": "application/json", "x-pilot": "1" },
    body: JSON.stringify({ tenant: s.shop.tenant, connectionId: s.shop.connectionId,
      events: [{ webhookEventId: crypto.randomUUID(), lineUserId: CUSTOMER, text: QUESTION }] }) });
  expect(written.status).toBe(200);
  const messagesRes = await tenantCall(bindings, s.shop.tenant,
    `/pilot/messages?tenant=${encodeURIComponent(s.shop.tenant)}`);
  expect(messagesRes.status).toBe(200);
  const messages = (await messagesRes.json()) as { messages: { id: string; text: string }[] };
  return { s, routine, messageId: messages.messages.find((message) => message.text === QUESTION)!.id };
}

/// A night shop's reply routine (`nightShop`) and the claimed reply it proposed for the customer's order question,
/// waiting for the owner, with the owner's link for it. As night-replies.test.ts makes one: the allowance is on, but the
/// run is at Bangkok's noon, outside the window it covers, so the reply waits for the owner instead of being sent.
async function nightReply(): Promise<{ s: Owned; routine: RoutineView; reply: Reply }> {
  const { s, routine } = await nightShop();
  // A fixed noon at least four days on, when the shop's LINE connection is past its days of practice.
  let noon = Date.now() + 4 * DAY;
  while (bangkok(noon) !== "12:00") noon += 60_000;
  vi.spyOn(Date, "now").mockReturnValue(noon);
  expect(await runRoutineOccurrence(flowEnv, { tenant: s.shop.tenant, routineId: routine.id, instant: noon, late: false },
    { flags: async () => ({ officeCloud: true, officeRoutines: true, officeExternalWrites: true }) }))
    .toMatchObject({ status: "done" });
  const replies = await admin<{ actions: { taskId: string; actionId: string; state: string; expiresAt: string }[] }>(
    "GET", `/v1/admin/pilot/actions?tenant=${encodeURIComponent(s.shop.tenant)}`);
  // Back on today's clock, where the owner's session still works.
  vi.spyOn(Date, "now").mockRestore();
  const [proposed] = replies.body.actions;
  expect(proposed).toMatchObject({ state: "proposed" });
  expect(proposed).not.toHaveProperty("approvalUrl");
  expect(proposed).not.toHaveProperty("replyText");
  const token = await mintApprovalToken(bindings.APPROVAL_LINK_SECRET, {
    tenant: s.shop.tenant,
    taskId: proposed!.taskId,
    actionId: proposed!.actionId,
    expiresAtMs: Date.parse(proposed!.expiresAt),
  });
  return { s, routine, reply: { taskId: proposed!.taskId, actionId: proposed!.actionId, token } };
}

/// The allowance that holds on `routine` now, as the task object reads it (routine-store.ts `GET /routines/allowance`).
async function allowanceOn(s: Owned, routine: RoutineView): Promise<{ id: string } | null> {
  const read = await tenantCall(bindings, s.shop.tenant,
    `/routines/allowance?tenant=${encodeURIComponent(s.shop.tenant)}&routineId=${encodeURIComponent(routine.id)}`);
  expect(read.status).toBe(200);
  return ((await read.json()) as { allowance: { id: string } | null }).allowance;
}

/// The owner's deletion of `routine`: the shared approval, its yes, and the removal that consumes it.
async function deleteRoutine(s: Owned, routine: RoutineView) {
  const ask = await asSession<{ request: ApprovalRequest }>(s.owner, "POST", "/v1/routines/removal",
    { routineId: routine.id, name: routine.name });
  expect(ask.status, JSON.stringify(ask.body)).toBe(200);
  expect((await asSession(s.owner, "POST", "/v1/routines/removal/decision",
    { approval: ask.body.request.id, seenRevision: ask.body.request.revision, approve: true })).status).toBe(200);
  expect((await asSession(s.owner, "POST", "/v1/routines/remove",
    { routineId: routine.id, approval: ask.body.request.id })).status).toBe(200);
}

/// The routine runner's settle of `reply` under the allowance it saw (task-object.ts `POST /requests/:id/allowance`).
const settleUnder = (s: Owned, reply: Reply, allowanceId: string) => taskStub(reply.taskId).fetch(new Request(
  `https://task/requests/${encodeURIComponent(reply.actionId)}/allowance`, { method: "POST",
    headers: { "content-type": "application/json", "x-tenant": s.shop.tenant, "x-routines": "1" },
    body: JSON.stringify({ allowanceId }) }));

describe("a removed member's night reply", () => {
  it("ends a reply its member asked when the routine that claimed it was deleted before the removal", async () => {
    const { s, routine, reply } = await nightReply();
    expect((await storedRequest(s.shop.tenant, reply.taskId, reply.actionId)).action.askedBy).toBe("nam");
    await deleteRoutine(s, routine);
    // Deleting the routine left its reply waiting for the owner.
    expect((await storedRequest(s.shop.tenant, reply.taskId, reply.actionId)).record.status).toBe("pending");

    await removeMember(s.owner, "nam");

    expect((await storedRequest(s.shop.tenant, reply.taskId, reply.actionId)).action).toMatchObject({ state: "proposed",
      withdrawal: { reason: "member_removed", member: "nam" } });
    expect(await linkView(reply)).toMatchObject({ state: "withdrawn" });
    const pressed = await linkPost(reply, "decision", { approve: true });
    expect(pressed.status).toBe(409);
    expect(pressed.body).toMatchObject({ error: "withdrawn" });
    expect(line.pushes()).toBe(0);
    expect(await endedLog(s.shop.tenant)).toHaveLength(1);
  });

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
    // The allowance the reply's routine was given still holds while Nam is on the team.
    expect(await allowanceOn(s, routine)).not.toBeNull();
    await removeMember(s.owner, "nam");
    expect(await allowanceOn(s, routine)).toBeNull();
  });

  for (const by of ["the sweep", "the owner's press"] as const) {
    it(`ends a reply from before askers were bound by its member's routine, in ${by}`, async () => {
      const { s, routine, reply } = await nightReply();
      await fromBeforeAskers(s.shop.tenant, reply.taskId, reply.actionId);
      const before = (await storedRequest(s.shop.tenant, reply.taskId, reply.actionId)).action;
      expect(before.askedBy).toBeUndefined();
      expect(before.claim).toMatchObject({ routineId: routine.id });

      if (by === "the sweep") {
        await removeMember(s.owner, "nam");
      } else {
        // The press reads the outbox for a reply a routine claimed, and the task finds that routine was Nam's.
        await removeWithoutSweep(s, "nam");
        const pressed = await linkPost(reply, "decision", { approve: true });
        expect(pressed.status).toBe(409);
        expect(pressed.body).toMatchObject({ error: "withdrawn" });
      }
      expect((await storedRequest(s.shop.tenant, reply.taskId, reply.actionId)).action).toMatchObject({ state: "proposed",
        withdrawal: { reason: "member_removed", member: "nam" } });
      expect(line.pushes()).toBe(0);
    });
  }
});

describe("a night reply whose routine is gone", () => {
  // Nam drafts the reply before the runner proposes it (routines.ts `replyUnderAllowance`), and the owner may delete the
  // routine meanwhile, and remove Nam too. The runner then proposes it as it would have (pilot.ts `proposeRoutineReply`),
  // with its claim naming the routine. Its member can no longer be known, so no removal could end it: it opens nothing.
  for (const removes of [false, true]) {
    it(`opens nothing once the owner deleted its routine${removes ? " and removed its member" : ""}`, async () => {
      const { s, routine, messageId } = await nightShop();
      await deleteRoutine(s, routine);
      if (removes) await removeMember(s.owner, "nam");
      const shop = await readShop(flowEnv, s.shop.tenant);

      const proposed = await proposeRoutineReply(flowEnv, shop!, messageId, "Your order ORD-1042 is on its way.",
        { routineId: routine.id, topic: "order_status", orderId: "ORD-1042", orderFound: true }, on);

      expect(proposed).toEqual({ ok: false, error: "routine_gone" });
      // No reply in the shop's records, nothing waiting for the owner, and nothing pushed on LINE.
      const replies = await admin<{ actions: unknown[] }>("GET",
        `/v1/admin/pilot/actions?tenant=${encodeURIComponent(s.shop.tenant)}`);
      expect(replies.body.actions).toEqual([]);
      expect(await listed(s.owner, "open")).toEqual([]);
      expect(line.pushes()).toBe(0);
    });
  }
});

/// Manut AI's own LINE account, which pushes the owner's cards, with made-up keys.
const MANUT_LINE = { channelId: "2000000373", botUserId: `U${"7".repeat(32)}`,
  channelSecret: "fixture-manut-line-channel-secret-asks", channelAccessToken: "fixture-manut-line-access-token-asks",
  basicId: "@manutai" };

async function signedBy(secret: string, raw: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" },
    false, ["sign"]);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  let binary = "";
  for (const byte of digest) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/// Turns owner messages on and links an owner on LINE to the shop through a real code sent to Manut AI's account. The
/// link's answer to the owner and the cards of the replies still waiting for them are pushed by the time this returns
/// (people-fixtures.ts `call`).
async function linkOwnerOnLine(tenant: string) {
  expect((await setFlags({ officeInbound: true, officeCloud: true, officeExternalWrites: true, ownerLine: true })).status)
    .toBe(200);
  expect((await admin("POST", "/v1/admin/pilot/owner-line/account", MANUT_LINE)).status).toBe(200);
  const minted = await admin<{ code: string }>("POST", "/v1/admin/pilot/owner-line/link-codes", { tenant });
  expect(minted.status).toBe(200);
  const raw = JSON.stringify({ destination: MANUT_LINE.botUserId, events: [{ type: "message", mode: "active",
    timestamp: Date.now(), source: { type: "user", userId: `U${"8".repeat(32)}` },
    webhookEventId: `01K${Date.now().toString(36).toUpperCase()}000373`, deliveryContext: { isRedelivery: false },
    replyToken: "fixture-owner-reply-token", message: { type: "text", id: `${Date.now()}`, text: minted.body.code } }] });
  const delivered = await call("/v1/inbound/owner-line", { method: "POST", body: raw,
    headers: { "content-type": "application/json", "x-line-signature": await signedBy(MANUT_LINE.channelSecret, raw) } });
  expect(delivered.status).toBe(200);
}

describe("the owner's card", () => {
  it("is never pushed for a reply whose member was removed before the sweep reached it, and an operator's reply still gets one", async () => {
    const { s, reply } = await nightReply();
    const plain = await proposeReply(s.shop, "Your parcel ships tomorrow.");
    await removeWithoutSweep(s, "nam");
    // The removal is written, and nothing has withdrawn Nam's reply in its task yet.
    expect((await storedRequest(s.shop.tenant, reply.taskId, reply.actionId)).record.status).toBe("pending");

    // An owner links now, and each reply still waiting gets its card (owner-line.ts `cardsForNewOwner`): only the
    // operator's, since the outbox names Nam's.
    await linkOwnerOnLine(s.shop.tenant);
    expect(line.pushes()).toBe(1);
    const cards = await admin<{ actions: { actionId: string; ownerCard?: { state: string } }[] }>("GET",
      `/v1/admin/pilot/actions?tenant=${encodeURIComponent(s.shop.tenant)}`);
    expect(cards.body.actions.find((one) => one.actionId === plain.actionId)?.ownerCard).toMatchObject({ state: "sent" });
    expect(cards.body.actions.find((one) => one.actionId === reply.actionId)?.ownerCard).toBeUndefined();
    // The operator's send of Nam's card is refused as a reply that no longer waits, and pushes nothing.
    expect(await admin("POST", "/v1/admin/pilot/owner-line/cards", { tenant: s.shop.tenant, actionId: reply.actionId }))
      .toEqual({ status: 409, body: { error: "reply_not_waiting" } });
    expect(line.pushes()).toBe(1);
  });
});

describe("a settle under the allowance", () => {
  // The task reads the removals' outbox first and the allowance last, so the allowance's read stays the last before the
  // settle (#421): what the owner does while the outbox is read is seen by it. Each owner's act is done inside the task's
  // own call for the outbox (object-bindings.ts). The clock is in the routine's window (all day but 11:58 to 12:02 in
  // Bangkok) on today's date, where the owner's session holds, so the allowance would cover the reply but for that act.
  for (const act of ["turns the allowance off", "removes its member"] as const) {
    it(`settles nothing when the owner ${act} while the task reads the outbox`, async () => {
      const { s, routine, reply } = await nightReply();
      const seen = await allowanceOn(s, routine);
      const approval = act === "removes its member" ? await approvedRemoval(s.owner, "nam") : null;
      let at = Date.now();
      while (bangkok(at) >= "11:50" && bangkok(at) <= "12:10") at += 60_000;
      vi.spyOn(Date, "now").mockReturnValue(at);
      let acted = 0;
      const answer = await withObjectBinding(taskStub(reply.taskId), "TENANT", namespaceWith("TENANT",
        (request, _id, real) => {
          if (new URL(request.url).pathname !== "/approvals/ending") return null;
          // The Turn off lands before the outbox answers, and the removal just after, so the outbox names nothing.
          if (approval === null) {
            return asSession<{ routine?: { allowance: unknown } }>(s.owner, "POST", "/v1/routines/allowance/revoke",
              { routineId: routine.id }).then((off) => {
              if (off.status === 200 && off.body.routine?.allowance === null) acted += 1;
              return real();
            });
          }
          return real().then(async (outbox) => {
            await writeRemoval(s, "nam", approval);
            acted += 1;
            return outbox;
          });
        }), () => settleUnder(s, reply, seen!.id));
      vi.spyOn(Date, "now").mockRestore();

      expect(acted).toBe(1);
      expect(answer.status).toBe(200);
      expect(await answer.json()).toEqual({ settled: false, reason: "revoked" });
      const stored = await storedRequest(s.shop.tenant, reply.taskId, reply.actionId);
      expect(stored.record.status).toBe("pending");
      expect(stored.action.withdrawal).toBeUndefined();
      expect(line.pushes()).toBe(0);
      expect((await auditEntries(s.shop.tenant)).some((entry) => entry.action === "reply.allowed")).toBe(false);
    });
  }

  it("withdraws a removed member's reply before the allowance's read, and tells the shop's screens when that read fails", async () => {
    const { s, routine, reply } = await nightReply();
    const seen = await allowanceOn(s, routine);
    await removeWithoutSweep(s, "nam");
    const pings = await feedPings(reply.taskId);

    const refused = await withObjectBinding(taskStub(reply.taskId), "TENANT", namespaceWith("TENANT", (request) =>
      new URL(request.url).pathname === "/routines/allowance" ? Promise.resolve(new Response("down", { status: 500 }))
        : null), () => settleUnder(s, reply, seen!.id));

    expect(refused.status).toBe(503);
    expect(await refused.json()).toEqual({ error: "routines_unavailable" });
    expect((await storedRequest(s.shop.tenant, reply.taskId, reply.actionId)).action).toMatchObject({ state: "proposed",
      withdrawal: { reason: "member_removed", member: "nam" } });
    // Its 503 pings no feed by itself, so the withdrawal before it is told once.
    expect(pings()).toBe(1);
    expect(line.pushes()).toBe(0);
  });
});

describe("the old action route", () => {
  it("refuses a removed member's reply as withdrawn", async () => {
    const { s, reply } = await nightReply();
    await removeWithoutSweep(s, "nam");
    const pings = await feedPings(reply.taskId);
    const refused = await oldRoute(s, reply);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "withdrawn" });
    expect((await storedRequest(s.shop.tenant, reply.taskId, reply.actionId)).action).toMatchObject({ state: "proposed",
      withdrawal: { reason: "member_removed", member: "nam" } });
    // The route's own transaction withdrew it, and its 409 pings no feed by itself, so the shop's screens are told once.
    expect(pings()).toBe(1);
    // Pressed again, it finds the reply already withdrawn: nothing changed, so nothing more is told.
    const again = await oldRoute(s, reply);
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "withdrawn" });
    expect(pings()).toBe(1);
    expect(line.pushes()).toBe(0);
  });

  it("answers a withdrawn reply as withdrawn past its expiry too, and never marks it expired", async () => {
    const { s, reply } = await nightReply();
    await removeMember(s.owner, "nam");
    const { action } = await storedRequest(s.shop.tenant, reply.taskId, reply.actionId);
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(action.expiresAt) + 60_000);
    const refused = await oldRoute(s, reply);
    vi.spyOn(Date, "now").mockRestore();
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "withdrawn" });
    expect((await storedRequest(s.shop.tenant, reply.taskId, reply.actionId)).action).toMatchObject({ state: "proposed",
      withdrawal: { reason: "member_removed", member: "nam" } });
  });
});
