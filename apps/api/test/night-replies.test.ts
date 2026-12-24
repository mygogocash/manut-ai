import { allowanceIdOf } from "@manut/approval-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/index";
import { orderStatusClaim } from "../src/night-replies";
import { runRoutineOccurrence, type RoutineView } from "../src/routines";
import { tenantCall } from "../src/tenant-data";
import { tenantSession } from "./authenticated-fixtures";
import {
  admin,
  asSession,
  auditEntries,
  bindings,
  CUSTOMER,
  joinHelper,
  setFlags,
  setupShop,
  shopConsents,
  storedRequest,
  stubLine,
  taskStub,
  type Shop,
} from "./people-fixtures";

// Item 237j: the owner's standing allowance for night order-status replies, end to end in workerd. The owner turns it on
// and off from their own session with exact bodies (a helper and an operator cannot), each change in the audit log; a night
// routine's reply opens the ordinary reply request and only then asks approval-core's `settleByAllowance`, which settles
// and sends a covered reply and leaves anything else waiting for the owner. LINE is a stub on the global fetch, so the
// tests count every push: none may happen without the owner's press or the allowance settling the reply.

const flowEnv = { ...bindings, MODEL_PROVIDER: "stand-in" } as Env & { MODEL_PROVIDER: string };
const DAY = 24 * 60 * 60 * 1000;
const ON = async () => ({ officeCloud: true, officeRoutines: true, officeExternalWrites: true });

let line: ReturnType<typeof stubLine>;

beforeEach(async () => {
  expect((await setFlags({ officeInbound: true, officeCloud: true, officeExternalWrites: true })).status).toBe(200);
  line = stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
});

afterEach(() => {
  vi.restoreAllMocks();
});

/// A deterministic Asia/Bangkok wall-clock instant `daysAhead` days from today (Bangkok is UTC+7 with no DST).
function bangkokTime(daysAhead: number, hour: number, minute = 0): number {
  const utcMidnight = Math.ceil((Date.now() + daysAhead * DAY) / DAY) * DAY;
  return utcMidnight + (hour - 7) * 3_600_000 + minute * 60_000;
}

const NIGHT_WINDOW = { kind: "window", from: "21:00", to: "08:00" } as const;

async function nightShop(): Promise<{ shop: Shop; owner: { authorization: string } }> {
  const shop = await setupShop(`Night shop ${crypto.randomUUID().slice(0, 8)}`);
  await shopConsents(shop.tenant);
  return { shop, owner: await tenantSession(shop.tenant) };
}

async function replyRoutine(owner: { authorization: string }, trigger: Record<string, unknown>): Promise<RoutineView> {
  const made = await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines",
    { name: "Answer order questions", action: "reply", trigger });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  return made.body.routine;
}

const grant = (headers: { authorization: string }, routineId: string, body?: Record<string, unknown>) =>
  asSession<{ routine: RoutineView; error?: string }>(headers, "POST", "/v1/routines/allowance",
    body ?? { routineId, scope: "order_status_reply" });
const revoke = (headers: { authorization: string }, routineId: string) =>
  asSession<{ routine: RoutineView; error?: string }>(headers, "POST", "/v1/routines/allowance/revoke", { routineId });

/// A customer's message, stored as the LINE webhook stores one; answers its id.
async function customerWrites(shop: Shop, text: string): Promise<string> {
  const written = await tenantCall(bindings, shop.tenant, "/pilot/messages", { method: "POST",
    headers: { "content-type": "application/json", "x-pilot": "1" },
    body: JSON.stringify({ tenant: shop.tenant, connectionId: shop.connectionId,
      events: [{ webhookEventId: crypto.randomUUID(), lineUserId: CUSTOMER, text }] }) });
  expect(written.status).toBe(200);
  const listedRes = await tenantCall(bindings, shop.tenant,
    `/pilot/messages?tenant=${encodeURIComponent(shop.tenant)}`);
  expect(listedRes.status).toBe(200);
  const listed = (await listedRes.json()) as { messages: { id: string; text: string }[] };
  return listed.messages.find((message) => message.text === text)!.id;
}

async function orderPaid(shop: Shop, orderRef: string): Promise<void> {
  expect((await admin("POST", "/v1/admin/pilot/payments", { tenant: shop.tenant, orderRef, amountSatang: 45_000,
    promptPayId: "0812345678" })).status).toBe(200);
}

type ReplyRow = { taskId: string; actionId: string; state: string; expiresAt: string };

async function replies(shop: Shop): Promise<ReplyRow[]> {
  const listed = await admin<{ actions: ReplyRow[] }>("GET", `/v1/admin/pilot/actions?tenant=${encodeURIComponent(shop.tenant)}`);
  expect(listed.status).toBe(200);
  return listed.body.actions;
}

/// Runs the routine as its clock would, at 23:00 Bangkok four days on, when the shop's LINE connection is past its three days of practice.
async function runLater(shop: Shop, routineId: string, at?: number, expectedStatus: "done" | "skipped" = "done"): Promise<void> {
  const later = at ?? bangkokTime(4, 23, 0);
  vi.spyOn(Date, "now").mockReturnValue(later);
  const outcome = await runRoutineOccurrence(flowEnv, { tenant: shop.tenant, routineId, instant: later, late: false },
    { flags: ON });
  expect(outcome).toMatchObject({ status: expectedStatus });
}

describe("the owner turns night replies on and off", () => {
  it("is off for every routine until the owner turns it on, and the switch is offered only on a night reply routine up to 12 hours", async () => {
    const { owner } = await nightShop();
    const night = await replyRoutine(owner, { kind: "window", from: "21:00", to: "08:00" });
    const exact12 = await replyRoutine(owner, { kind: "window", from: "20:00", to: "08:00" });
    const tooWide = await replyRoutine(owner, { kind: "window", from: "19:59", to: "08:00" });
    const nearlyAllDay = await replyRoutine(owner, { kind: "window", from: "00:01", to: "00:00" });
    const day = await replyRoutine(owner, { kind: "window", from: "09:00", to: "17:00" });
    expect(night).toMatchObject({ allowance: null, allowable: true, asksFirst: true });
    expect(exact12).toMatchObject({ allowance: null, allowable: true });
    expect(tooWide).toMatchObject({ allowance: null, allowable: false });
    expect(nearlyAllDay).toMatchObject({ allowance: null, allowable: false });
    expect(day).toMatchObject({ allowance: null, allowable: false });
    expect((await grant(owner, exact12.id)).status).toBe(200);
    expect((await grant(owner, tooWide.id)).body).toEqual({ error: "not_a_night_window" });
    expect((await grant(owner, nearlyAllDay.id)).body).toEqual({ error: "not_a_night_window" });
    expect((await grant(owner, day.id)).body).toEqual({ error: "not_a_night_window" });
    const brief = await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines",
      { name: "Morning brief", action: "brief", trigger: { kind: "daily", at: "08:00" } });
    expect(brief.body.routine.allowable).toBe(false);
    const refused = await grant(owner, brief.body.routine.id);
    expect(refused.status).toBe(409);
    expect(refused.body).toEqual({ error: "not_a_reply_routine" });
  });

  it("takes exactly the body that names the scope, logs each change, and turns off at once", async () => {
    const { shop, owner } = await nightShop();
    const routine = await replyRoutine(owner, { kind: "window", from: "21:00", to: "08:00" });
    for (const body of [{ routineId: routine.id }, { routineId: routine.id, scope: "anything" },
      { routineId: routine.id, scope: "order_status_reply", from: "00:00" }]) {
      expect((await grant(owner, routine.id, body)).body, JSON.stringify(body)).toEqual({ error: "invalid_request" });
    }
    const on = await grant(owner, routine.id);
    expect(on.status).toBe(200);
    expect(on.body.routine.allowance).toMatchObject({ scope: "order_status_reply", from: "21:00", to: "08:00",
      timeZone: "Asia/Bangkok" });
    const id = on.body.routine.allowance!.id;
    // A second press changes nothing and logs nothing.
    expect((await grant(owner, routine.id)).body.routine.allowance?.id).toBe(id);
    const listed = await asSession<{ routines: RoutineView[] }>(owner, "GET", "/v1/routines");
    expect(listed.body.routines[0]!.allowance?.id).toBe(id);
    expect((await asSession(owner, "POST", "/v1/routines/allowance/revoke", { routineId: routine.id, extra: 1 })).body)
      .toEqual({ error: "invalid_request" });
    const off = await revoke(owner, routine.id);
    expect(off.status).toBe(200);
    expect(off.body.routine.allowance).toBeNull();
    expect((await revoke(owner, routine.id)).body.routine.allowance).toBeNull();
    const log = (await auditEntries(shop.tenant)).filter((entry) => entry.action.startsWith("allowance."));
    expect(log.map((entry) => [entry.action, entry.subject])).toEqual([
      ["allowance.revoked", { routineId: routine.id, allowanceId: id }],
      ["allowance.granted", { routineId: routine.id, allowanceId: id }],
    ]);
    expect(log[1]!.actor).toMatchObject({ kind: "owner" });
  });

  it("refuses a helper, and no operator route turns it on", async () => {
    const { shop, owner } = await nightShop();
    const routine = await replyRoutine(owner, { kind: "window", from: "21:00", to: "08:00" });
    const helper = await joinHelper(shop);
    const refused = await grant(helper.headers, routine.id);
    expect(refused.status).toBe(403);
    expect(refused.body).toEqual({ error: "owner_only" });
    expect((await revoke(helper.headers, routine.id)).status).toBe(403);
    const operator = await admin("POST", "/v1/admin/routines/allowance",
      { tenant: shop.tenant, routineId: routine.id, scope: "order_status_reply" });
    expect(operator.status).not.toBe(200);
    const listed = await asSession<{ routines: RoutineView[] }>(owner, "GET", "/v1/routines");
    expect(listed.body.routines[0]!.allowance).toBeNull();
    expect((await auditEntries(shop.tenant)).some((entry) => entry.action === "allowance.granted")).toBe(false);
  });
});

describe("a night reply under the allowance", () => {
  it("opens the ordinary request, which the allowance settles, and sends the exact reply once", async () => {
    const { shop, owner } = await nightShop();
    await orderPaid(shop, "ORD-1042");
    const routine = await replyRoutine(owner, NIGHT_WINDOW);
    const allowanceId = (await grant(owner, routine.id)).body.routine.allowance!.id;
    const messageId = await customerWrites(shop, "Where is my order ORD-1042?");
    await runLater(shop, routine.id);

    const [reply] = await replies(shop);
    expect(reply).toMatchObject({ state: "confirmed" });
    expect(reply).not.toHaveProperty("replyText");
    expect(reply).not.toHaveProperty("approvalUrl");
    expect(line.pushes()).toBe(1);
    const { record, action } = await storedRequest(shop.tenant, reply!.taskId, reply!.actionId);
    const sentText = (action.payload as { text: string }).text;
    // Settled once, by the allowance, as the owner who granted it, with the exact text in the record.
    expect(record.status).toBe("decided");
    if (record.status !== "decided") return;
    expect(allowanceIdOf(record.decision.decidedBy)).toBe(allowanceId);
    expect(record.decision.role).toBe("owner");
    expect(record.request.detail).toMatchObject({ text: sentText, routineId: routine.id, topic: "order_status",
      orderId: "ORD-1042", orderFound: true });
    expect(action.claim).toEqual({ routineId: routine.id, topic: "order_status", orderId: "ORD-1042", orderFound: true });
    const log = await auditEntries(shop.tenant);
    expect(log.find((entry) => entry.action === "reply.allowed")).toMatchObject({ actor: { kind: "system" },
      subject: { routineId: routine.id, allowanceId, actionId: reply!.actionId, messageId }, outcome: "approved" });
    // Manut's feed (item 333a) counts the night's reply on one line from Nam, and the routine's run on its own; neither
    // carries the customer's words, the order or the reply. Read on today's clock, where the owner's session still works.
    vi.spyOn(Date, "now").mockRestore();
    const posts = await asSession<{ posts: { kind: string; member: string; params: Record<string, unknown> }[] }>(owner,
      "GET", "/v1/feed");
    expect(posts.body.posts.map((one) => [one.kind, one.member, one.params])).toEqual([
      ["routine.done", "nam", { routineId: routine.id, taskId: expect.stringMatching(/^worker-task-/) }],
      ["night.replied", "nam", { routineId: routine.id, count: 1 }],
    ]);
    const said = JSON.stringify(posts.body);
    for (const words of ["ORD-1042", "Where is my order", sentText]) expect(said).not.toContain(words);
  });

  it("surfaces a failed reply in the morning note without counting it as answered when LINE refuses the push", async () => {
    const { shop, owner } = await nightShop();
    await orderPaid(shop, "ORD-1042");
    const routine = await replyRoutine(owner, NIGHT_WINDOW);
    await grant(owner, routine.id);
    await customerWrites(shop, "Where is my order ORD-1042?");
    // LINE refuses the push, so the settled reply is not confirmed as sent.
    const real = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "https://api.line.me/v2/bot/message/push") return Response.json({ message: "refused" }, { status: 400 });
      return real(input, init);
    });
    await runLater(shop, routine.id);
    const [reply] = await replies(shop);
    expect(reply?.state).not.toBe("confirmed");
    vi.spyOn(Date, "now").mockRestore();
    const posts = await asSession<{ posts: { kind: string; params: Record<string, unknown> }[] }>(owner, "GET", "/v1/feed");
    expect(posts.body.posts.find((one) => one.kind === "night.replied")?.params).toEqual({
      routineId: routine.id,
      count: 0,
      failed: 1,
    });
  });

  // CodeRabbit on #525: the feed's count was stamped after the audit write, so an audit that ended after Bangkok's noon moved
  // a reply confirmed just before it into the next night. The audit's binding here moves the clock past noon as it answers.
  it("counts a reply on the night it was confirmed in, even when the audit write ends after noon", async () => {
    const { shop, owner } = await nightShop();
    await orderPaid(shop, "ORD-3001");
    // Exact 12-hour window (23:59 to 11:59): 11:58:59.900 Bangkok is inside the window and before noon.
    const routine = await replyRoutine(owner, { kind: "window", from: "23:59", to: "11:59" });
    await grant(owner, routine.id);
    await customerWrites(shop, "Where is my order ORD-3001?");
    const noon = bangkokTime(5, 12, 0);
    const before = noon - 60_100;
    let now = before;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    const tenant = flowEnv.TENANT;
    const slowAudit = { ...flowEnv, TENANT: {
      idFromName: (name: string) => tenant.idFromName(name),
      get: (id: DurableObjectId) => {
        const stub = tenant.get(id);
        return { fetch: async (request: Request) => {
          // Only the allowance's own entry is slow; the audit writes of the send itself, earlier, answer at once.
          const slow = new URL(request.url).pathname.endsWith("/audit") && (await request.clone().text()).includes("reply.allowed");
          const answer = await stub.fetch(request);
          if (slow) now = noon + 1_000;
          return answer;
        } };
      },
    } } as unknown as typeof flowEnv;
    expect(await runRoutineOccurrence(slowAudit, { tenant: shop.tenant, routineId: routine.id, instant: before,
      late: false }, { flags: ON })).toMatchObject({ status: "done" });
    expect(now).toBe(noon + 1_000);
    clock.mockRestore();
    const posts = await asSession<{ posts: { kind: string; at: string }[] }>(owner, "GET", "/v1/feed");
    expect(Date.parse(posts.body.posts.find((one) => one.kind === "night.replied")!.at)).toBeLessThan(noon);
  });

  it("posts a quiet-night note when nobody wrote inside the window, and upgrades it if a reply comes later", async () => {
    const { shop, owner } = await nightShop();
    await orderPaid(shop, "ORD-7007");
    const routine = await replyRoutine(owner, NIGHT_WINDOW);
    await grant(owner, routine.id);
    const at = bangkokTime(4, 22, 0);
    await runLater(shop, routine.id, at, "skipped");
    vi.spyOn(Date, "now").mockRestore();
    const quietFeed = await asSession<{ posts: { kind: string; params: Record<string, unknown> }[] }>(owner, "GET", "/v1/feed");
    expect(quietFeed.body.posts.filter((one) => one.kind === "night.replied").map((one) => one.params)).toEqual([
      { routineId: routine.id, count: 0 },
    ]);
    // Later in the same night, one order question is answered and one refund question is left waiting for the owner.
    vi.spyOn(Date, "now").mockReturnValue(at + 15 * 60_000);
    await customerWrites(shop, "Where is my order ORD-7007?");
    await runLater(shop, routine.id, at + 30 * 60_000);
    vi.spyOn(Date, "now").mockReturnValue(at + 45 * 60_000);
    await customerWrites(shop, "Can I get a refund for ORD-7007? Where is it?");
    await runLater(shop, routine.id, at + 60 * 60_000);
    vi.spyOn(Date, "now").mockRestore();
    const morningFeed = await asSession<{ posts: { kind: string; params: Record<string, unknown> }[] }>(owner, "GET", "/v1/feed");
    expect(morningFeed.body.posts.filter((one) => one.kind === "night.replied").map((one) => one.params)).toEqual([
      { routineId: routine.id, count: 1, waiting: 1 },
    ]);
  });

  it("posts no quiet-night note when the allowance is off or the run is outside the night window", async () => {
    const { shop, owner } = await nightShop();
    const routine = await replyRoutine(owner, NIGHT_WINDOW);
    // Allowance is still off: running inside the window posts nothing.
    await runLater(shop, routine.id, bangkokTime(4, 22, 0), "skipped");
    vi.spyOn(Date, "now").mockRestore();
    // Turn allowance on, then run at noon (outside the 21:00 to 08:00 window): still posts nothing.
    await grant(owner, routine.id);
    await runLater(shop, routine.id, bangkokTime(4, 12, 0), "skipped");
    vi.spyOn(Date, "now").mockRestore();
    const feed = await asSession<{ posts: { kind: string }[] }>(owner, "GET", "/v1/feed");
    expect(feed.body.posts.map((one) => one.kind)).not.toContain("night.replied");
  });

  it("sends nothing once the owner turned it off: the reply stays a draft, as before", async () => {
    const { shop, owner } = await nightShop();
    await orderPaid(shop, "ORD-2001");
    const routine = await replyRoutine(owner, NIGHT_WINDOW);
    await grant(owner, routine.id);
    await revoke(owner, routine.id);
    await customerWrites(shop, "Where is my order ORD-2001?");
    await runLater(shop, routine.id);
    expect(await replies(shop)).toEqual([]);
    expect(line.pushes()).toBe(0);
  });

  // The lead's review of #421: a Turn off that lands after the runner has read the allowance, and before the task
  // object settles, must still stop that one reply. The task's binding is wrapped so the owner's revoke runs at exactly
  // that point, as the runner's settle call leaves for the task object.
  for (const regrant of [false, true]) {
    it(`sends nothing when the owner turns it off ${regrant ? "and on again " : ""}between the runner's read and the settle`, async () => {
      const { shop, owner } = await nightShop();
      await orderPaid(shop, "ORD-2101");
      const routine = await replyRoutine(owner, NIGHT_WINDOW);
      const first = (await grant(owner, routine.id)).body.routine.allowance!.id;
      await customerWrites(shop, "Where is my order ORD-2101?");
      let raced = 0;
      const later = bangkokTime(4, 23, 0);
      const task = flowEnv.TASK;
      const racedEnv = { ...flowEnv, TASK: {
        idFromName: (name: string) => task.idFromName(name),
        get: (id: DurableObjectId) => {
          const stub = task.get(id);
          return { fetch: async (request: Request) => {
            if (new URL(request.url).pathname.endsWith("/allowance")) {
              // The owner presses on the real clock, where their session still holds; the run's clock comes back after.
              clock.mockRestore();
              const off = await revoke(owner, routine.id);
              const on = regrant ? await grant(owner, routine.id) : null;
              clock = vi.spyOn(Date, "now").mockReturnValue(later);
              // Counted only once the presses took, so a press that failed (and the runner swallowed) fails the test.
              if (off.body.routine?.allowance === null &&
                  (!regrant || (on?.body.routine?.allowance && on.body.routine.allowance.id !== first))) raced += 1;
            }
            return stub.fetch(request);
          } };
        },
      } } as unknown as typeof flowEnv;
      let clock = vi.spyOn(Date, "now").mockReturnValue(later);
      expect(await runRoutineOccurrence(racedEnv, { tenant: shop.tenant, routineId: routine.id, instant: later,
        late: false }, { flags: ON })).toMatchObject({ status: "done" });
      expect(raced).toBe(1);
      const [reply] = await replies(shop);
      expect(reply).toMatchObject({ state: "proposed" });
      const { record } = await storedRequest(shop.tenant, reply!.taskId, reply!.actionId);
      expect(record.status).toBe("pending");
      expect(line.pushes()).toBe(0);
      expect((await auditEntries(shop.tenant)).some((entry) => entry.action === "reply.allowed")).toBe(false);
    });
  }

  it("asks the owner for a reply over the rules: the request stays open and nothing is sent", async () => {
    const { shop, owner } = await nightShop();
    await orderPaid(shop, "ORD-3003");
    const routine = await replyRoutine(owner, NIGHT_WINDOW);
    await grant(owner, routine.id);
    // A reply longer than an order status is ever written.
    await customerWrites(shop, `Where is my order ORD-3003? ${"It was for my mother's birthday party next week. ".repeat(9)}`);
    await runLater(shop, routine.id);
    const [reply] = await replies(shop);
    expect(reply).toMatchObject({ state: "proposed" });
    const { record } = await storedRequest(shop.tenant, reply!.taskId, reply!.actionId);
    expect(record.status).toBe("pending");
    expect(line.pushes()).toBe(0);
    vi.spyOn(Date, "now").mockRestore();
    const posts = await asSession<{ posts: { kind: string; params: Record<string, unknown> }[] }>(owner, "GET", "/v1/feed");
    expect(posts.body.posts.find((one) => one.kind === "night.replied")?.params).toEqual({
      routineId: routine.id,
      count: 0,
      waiting: 1,
    });
  });

  it("asks the owner outside the night window the owner agreed to", async () => {
    const { shop, owner } = await nightShop();
    await orderPaid(shop, "ORD-4004");
    const noon = bangkokTime(4, 12, 0);
    const routine = await replyRoutine(owner, NIGHT_WINDOW);
    await grant(owner, routine.id);
    await customerWrites(shop, "Where is my order ORD-4004?");
    await runLater(shop, routine.id, noon);
    const [reply] = await replies(shop);
    expect(reply).toMatchObject({ state: "proposed" });
    expect(line.pushes()).toBe(0);
    vi.spyOn(Date, "now").mockRestore();
    const posts = await asSession<{ posts: { kind: string }[] }>(owner, "GET", "/v1/feed");
    expect(posts.body.posts.map((one) => one.kind)).not.toContain("night.replied");
  });

  it("opens nothing for a message that is not plainly an order status, nor in practice mode", async () => {
    const { shop, owner } = await nightShop();
    await orderPaid(shop, "ORD-5005");
    const routine = await replyRoutine(owner, NIGHT_WINDOW);
    await grant(owner, routine.id);
    await customerWrites(shop, "Can I get a refund for ORD-5005? Where is it?");
    await runLater(shop, routine.id);
    expect(await replies(shop)).toEqual([]);
    vi.restoreAllMocks();
    line = stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
    // Today, inside the connection's three days of practice: a draft only, whatever the message.
    await customerWrites(shop, "Where is my order ORD-5005?");
    expect(await runRoutineOccurrence(flowEnv, { tenant: shop.tenant, routineId: routine.id, instant: Date.now(),
      late: false }, { flags: ON })).toMatchObject({ status: "done" });
    expect(await replies(shop)).toEqual([]);
    expect(line.pushes()).toBe(0);
  });

  it("takes a claim and an allowance settle only from the routine runner", async () => {
    const { shop } = await nightShop();
    const task = taskStub(`night-task-${crypto.randomUUID()}`);
    const claimed = await task.fetch(new Request("https://task/actions", { method: "POST",
      headers: { "content-type": "application/json", "x-tenant": shop.tenant },
      body: JSON.stringify({ claim: { routineId: "rt-x", topic: "order_status", orderId: "ORD-1", orderFound: true } }) }));
    expect([400, 404]).toContain(claimed.status);
    const settle = await task.fetch(new Request("https://task/requests/anything/allowance", { method: "POST",
      headers: { "content-type": "application/json", "x-tenant": shop.tenant }, body: "{}" }));
    expect(settle.status).toBe(403);
  });
});

describe("the runner's order-status claim", () => {
  const refs = ["ORD-1042", "A12", "77"];
  it("claims one recorded order a customer asks the whereabouts of", () => {
    expect(orderStatusClaim("Where is my order ORD-1042?", refs, "rt-1")).toEqual({ routineId: "rt-1",
      topic: "order_status", orderId: "ORD-1042", orderFound: true });
    expect(orderStatusClaim("ord-1042 ส่งยังคะ", refs, "rt-1")?.orderId).toBe("ORD-1042");
    expect(orderStatusClaim("A12ถึงไหนแล้ว", refs, "rt-1")?.orderId).toBe("A12");
  });
  it("claims nothing for money, two orders, an order the shop does not know, or no question of where", () => {
    expect(orderStatusClaim("Refund ORD-1042 please, where is it", refs, "rt-1")).toBeNull();
    expect(orderStatusClaim("Where are ORD-1042 and A12?", refs, "rt-1")).toBeNull();
    expect(orderStatusClaim("Where is ORD-9999?", refs, "rt-1")).toBeNull();
    expect(orderStatusClaim("Where is A123?", refs, "rt-1")).toBeNull();
    expect(orderStatusClaim("Where is order 77?", refs, "rt-1")).toBeNull();
    expect(orderStatusClaim("Thanks for ORD-1042!", refs, "rt-1")).toBeNull();
  });
  it("claims nothing for a request to deliver, and a claim for a question whether it was delivered", () => {
    expect(orderStatusClaim("Please deliver ORD-1042 tomorrow.", refs, "rt-1")).toBeNull();
    expect(orderStatusClaim("Was ORD-1042 delivered yet?", refs, "rt-1")?.orderId).toBe("ORD-1042");
  });
  it("claims nothing when the message names an amount in another currency", () => {
    expect(orderStatusClaim("Where is ORD-1042? I paid $250", refs, "rt-1")).toBeNull();
  });
});

// Item 237p: the allowance offered to the owner after a routine's asks were approved unchanged five times in a row. The
// count is the task object's report of a person's decision on a claimed reply; the offer is the routine read's
// `allowanceOffer`; Not now is the owner's alone and grants nothing.
describe("the allowance offered for a routine", () => {
  const storedOffer = async (tenant: string, routineId: string) => {
    const read = await tenantCall(bindings, tenant, `/routines?tenant=${encodeURIComponent(tenant)}`);
    const state = (await read.json()) as { routines: { id: string; offer?: { approved: string[]; seen: string[]; declinedAt?: number } }[] };
    return state.routines.find((r) => r.id === routineId)?.offer;
  };
  const tally = (tenant: string, routineId: string, requestId: string, outcome: string) =>
    tenantCall(bindings, tenant, "/routines/offer/tally", { method: "POST",
      headers: { "content-type": "application/json", "x-routines": "1" },
      body: JSON.stringify({ tenant, routineId, requestId, outcome }) });
  const offered = async (owner: { authorization: string }, routineId: string) => {
    const listed = await asSession<{ routines: (RoutineView & { allowanceOffer: boolean })[] }>(owner, "GET", "/v1/routines");
    return listed.body.routines.find((r) => r.id === routineId)?.allowanceOffer;
  };
  const decline = (headers: { authorization: string }, body: unknown) =>
    asSession<{ routine: RoutineView & { allowanceOffer: boolean }; error?: string }>(headers, "POST",
      "/v1/routines/allowance/decline", body);

  it("counts a person's unchanged approval of a claimed reply once, and never the allowance's own settle", async () => {
    const { shop, owner } = await nightShop();
    await orderPaid(shop, "ORD-6006");
    const noon = bangkokTime(4, 12, 0);
    // The allowance is on but this run is outside its window, so the claimed reply waits for the owner.
    const routine = await replyRoutine(owner, NIGHT_WINDOW);
    await grant(owner, routine.id);
    await customerWrites(shop, "Where is my order ORD-6006?");
    await runLater(shop, routine.id, noon);
    vi.spyOn(Date, "now").mockRestore();
    const [reply] = await replies(shop);
    expect(reply).toMatchObject({ state: "proposed" });
    expect(await storedOffer(shop.tenant, routine.id)).toBeUndefined();
    const task = taskStub(reply!.taskId);
    const press = () => task.fetch(new Request(`https://task/requests/${reply!.actionId}/decision`, { method: "POST",
      headers: { "content-type": "application/json", "x-tenant": shop.tenant },
      body: JSON.stringify({ optionId: "approve", seenRevision: 1, decidedBy: "owner", role: "owner" }) }));
    expect((await press()).status).toBe(200);
    expect(await storedOffer(shop.tenant, routine.id)).toEqual({ approved: [reply!.actionId], seen: [reply!.actionId] });
    // A second press is refused by approval-core and counts nothing more.
    await press();
    expect((await tally(shop.tenant, routine.id, reply!.actionId, "unchanged")).status).toBe(200);
    expect(await storedOffer(shop.tenant, routine.id)).toEqual({ approved: [reply!.actionId], seen: [reply!.actionId] });
  });

  it("is offered after five unchanged approvals in a row, not after four, and not once one was changed", async () => {
    const { shop, owner } = await nightShop();
    const routine = await replyRoutine(owner, { kind: "window", from: "21:00", to: "08:00" });
    expect(routine).toMatchObject({ allowanceOffer: false });
    for (const id of ["a1", "a2", "a3", "a4"]) await tally(shop.tenant, routine.id, id, "unchanged");
    expect(await offered(owner, routine.id)).toBe(false);
    await tally(shop.tenant, routine.id, "a5", "changed");
    await tally(shop.tenant, routine.id, "a6", "unchanged");
    expect(await offered(owner, routine.id)).toBe(false);
    for (const id of ["a7", "a8", "a9", "a10"]) await tally(shop.tenant, routine.id, id, "unchanged");
    expect(await offered(owner, routine.id)).toBe(true);
    // A daytime reply routine and a brief are never offered, whatever their count.
    const day = await replyRoutine(owner, { kind: "window", from: "09:00", to: "17:00" });
    for (const id of ["b1", "b2", "b3", "b4", "b5"]) await tally(shop.tenant, day.id, id, "unchanged");
    expect(await offered(owner, day.id)).toBe(false);
  });

  it("Not now is the owner's exact body alone, records the decline, and rests the offer; turning it on spends it", async () => {
    const { shop, owner } = await nightShop();
    const routine = await replyRoutine(owner, { kind: "window", from: "21:00", to: "08:00" });
    for (const id of ["c1", "c2", "c3", "c4", "c5"]) await tally(shop.tenant, routine.id, id, "unchanged");
    const helper = await joinHelper(shop);
    expect((await decline(helper.headers, { routineId: routine.id })).status).toBe(403);
    expect((await decline(owner, { routineId: routine.id, extra: 1 })).body).toEqual({ error: "invalid_request" });
    expect(await offered(owner, routine.id)).toBe(true);
    const said = await decline(owner, { routineId: routine.id });
    expect(said.status).toBe(200);
    expect(said.body.routine).toMatchObject({ allowanceOffer: false, allowance: null });
    expect((await storedOffer(shop.tenant, routine.id))?.approved).toEqual([]);
    const log = await auditEntries(shop.tenant);
    expect(log.find((entry) => entry.action === "allowance.declined")).toMatchObject({ subject: { routineId: routine.id },
      actor: { kind: "owner" } });
    expect(log.some((entry) => entry.action === "allowance.granted")).toBe(false);
    // Five more unchanged approvals do not bring it back while the decline rests.
    for (const id of ["c6", "c7", "c8", "c9", "c10"]) await tally(shop.tenant, routine.id, id, "unchanged");
    expect(await offered(owner, routine.id)).toBe(false);
    // Turning it on from the grant spends what was counted.
    await grant(owner, routine.id);
    expect((await storedOffer(shop.tenant, routine.id))?.approved).toEqual([]);
  });
});
