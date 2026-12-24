// The live More and Settings controls' data layer (src/app/controls.ts, src/api/practiceControls.ts, `webShop` in src/api/client.ts;
// item 344a): the client sends exactly the documented routes with the shop in the right place and no credential; the practice world
// answers them with approval-core's own rules; and the readers/writers keep their rules: the allowance goes through approval-core,
// Forget is three steps and step 3 is refused without step 2's yes, the budget is whole satang, and a helper is given nothing.
import { describe, expect, it, vi } from "vitest";
import { ApiError, type PilotApi, type WebAnswer, type WebShopCall } from "../src/api";
import { createHttpApi } from "../src/api/client";
import { createFakeApi, PRACTICE_SIGN_IN_CODE } from "../src/api/fake";
import { PRACTICE_SHOPS } from "../src/api/practiceOwner";
import { customizeApi, readBudget, scheduledApi } from "../src/app/controls";
import { appEn as en } from "@manut/mobile-ui";
import { FACT_NOT_USED_REASONS } from "@manut/mobile-ui/shell";
import { NOT_USED_REASONS } from "@manut/shop-memory";

const OWNER = PRACTICE_SHOPS[0]!.id;
const HELPER = PRACTICE_SHOPS[1]!.id;
const WORDS = en.controls;

async function practice(): Promise<PilotApi> {
  const api = createFakeApi({ pagePath: () => "/app/", pageSearch: () => "" });
  await api.requestEmailCode("fon@northlight.example");
  await api.webSignIn({ email: "fon@northlight.example", code: PRACTICE_SIGN_IN_CODE });
  return api;
}

/// A client whose webShop records each call and answers from `answer`, to say what controls.ts sent.
function recording(answer: (call: WebShopCall) => WebAnswer | Promise<WebAnswer>) {
  const calls: WebShopCall[] = [];
  const api = { webShop: vi.fn(async (call: WebShopCall) => (calls.push(call), answer(call))) } as unknown as PilotApi;
  return { api, calls };
}
const ok = (body: unknown): WebAnswer => ({ status: 200, body });

describe("webShop in the real client", () => {
  const ORIGIN = "https://pilot.manut.test";
  function client() {
    const sent: { url: string; init: RequestInit }[] = [];
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ url: String(input), init: init ?? {} });
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
    });
    return { api: createHttpApi({ origin: ORIGIN, operatorKey: () => "operator-key", fetch }), sent };
  }

  it("reads with the shop in the query, and changes with it in the body, never a credential", async () => {
    const { api, sent } = client();
    await api.webShop({ shop: "pilot:a", route: "GET /v1/web/budget" });
    await api.webShop({ shop: "pilot:a", route: "POST /v1/web/routines/pause", fields: { routineId: "r1" } });
    expect(sent[0]!.url).toBe(`${ORIGIN}/v1/web/budget?shop=pilot%3Aa`);
    expect(sent[0]!.init.method).toBe("GET");
    expect(sent[0]!.init.body).toBeUndefined();
    expect(sent[1]!.url).toBe(`${ORIGIN}/v1/web/routines/pause`);
    expect(JSON.parse(String(sent[1]!.init.body))).toEqual({ routineId: "r1", shop: "pilot:a" });
    for (const one of sent) {
      expect(one.init.credentials).toBe("same-origin");
      const headers = one.init.headers as Record<string, string>;
      expect(headers["x-manut-web"]).toBe("1");
      expect(Object.keys(headers).map((h) => h.toLowerCase())).not.toContain("authorization");
    }
  });

  it("lets a field named shop never replace the shop the call names", async () => {
    const { api, sent } = client();
    await api.webShop({ shop: "pilot:a", route: "POST /v1/web/memory/remember", fields: { text: "x", shop: "pilot:other" } });
    expect(JSON.parse(String(sent[0]!.init.body)).shop).toBe("pilot:a");
  });

  it("sends nothing for a route outside the list", async () => {
    const { api, sent } = client();
    expect(() => api.webShop({ shop: "pilot:a", route: "POST /v1/web/team/pause" as never })).toThrow(ApiError);
    expect(sent).toEqual([]);
  });

  it("resolves a refusal with a JSON body as an answer, as the approvals routes do", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ error: "owner_only" }), { status: 403, headers: { "content-type": "application/json" } }));
    const api = createHttpApi({ origin: ORIGIN, operatorKey: () => null, fetch });
    expect(await api.webShop({ shop: "pilot:a", route: "GET /v1/web/memory" })).toEqual({ status: 403, body: { error: "owner_only" } });
  });
});

describe("the practice world's shop routes", () => {
  it("refuses everything signed out, as the API does", async () => {
    const api = createFakeApi({ pagePath: () => "/app/", pageSearch: () => "" });
    expect(await api.webShop({ shop: OWNER, route: "GET /v1/web/routines" })).toEqual({ status: 401, body: { error: "session_ended", shop: OWNER } });
  });

  it("gives the helper's workspace nothing: owner_only on every route, the budget too", async () => {
    const api = await practice();
    for (const route of ["GET /v1/web/routines", "GET /v1/web/memory", "GET /v1/web/budget"] as const) {
      expect(await api.webShop({ shop: HELPER, route })).toEqual({ status: 403, body: { error: "owner_only" } });
    }
  });

  it("answers the budget in whole satang", async () => {
    const api = await practice();
    const { body } = await api.webShop({ shop: OWNER, route: "GET /v1/web/budget" });
    for (const key of ["capSatang", "spentSatang", "heldSatang", "remainingSatang"]) expect(Number.isInteger((body as Record<string, unknown>)[key])).toBe(true);
  });
});

describe("Scheduled's reader and writer", () => {
  it("reads the practice routines field by field, with the night routine allowable and none allowed yet", async () => {
    const list = await scheduledApi(await practice(), OWNER).list();
    expect(list.ok && list.value.map((r) => [r.id, r.paused, r.window !== null, r.night])).toEqual([
      ["practice-rt-brief", false, false, null],
      ["practice-rt-night", false, true, null],
      ["practice-rt-books", true, false, null],
    ]);
  });

  it("pauses and resumes, and the answer is the routine as it now stands", async () => {
    const scheduled = scheduledApi(await practice(), OWNER);
    const paused = await scheduled.pause("practice-rt-brief");
    expect(paused).toMatchObject({ ok: true, value: { paused: true, next: null } });
    const resumed = await scheduled.resume("practice-rt-brief");
    expect(resumed).toMatchObject({ ok: true, value: { paused: false } });
  });

  it("turns the night allowance on through approval-core and takes it back", async () => {
    const scheduled = scheduledApi(await practice(), OWNER);
    await scheduled.list();
    const on = await scheduled.allow("practice-rt-night");
    expect(on).toMatchObject({ ok: true, value: { night: { from: "21:00", to: "08:00" } } });
    const off = await scheduled.stop("practice-rt-night");
    expect(off).toMatchObject({ ok: true, value: { night: null, window: { from: "21:00", to: "08:00" } } });
  });

  it("sends exactly the routine and the one scope there is, and nothing for a routine approval-core would refuse", async () => {
    const night = { id: "r", name: "Night", when: "w", action: "reply", timeZone: "Asia/Bangkok", paused: false, next: null, trigger: { kind: "window", from: "21:00", to: "08:00" }, allowable: true, allowance: null };
    const brief = { ...night, id: "b", action: "brief" };
    const day = { ...night, id: "d", trigger: { kind: "window", from: "09:00", to: "17:00" } };
    const { api, calls } = recording((call) => (call.route === "GET /v1/web/routines" ? ok({ routines: [night, brief, day] }) : ok({ routine: night })));
    const scheduled = scheduledApi(api, "pilot:a");
    await scheduled.list();
    expect(await scheduled.allow("b")).toEqual({ ok: false, code: "not_a_reply_routine" });
    expect(await scheduled.allow("d")).toEqual({ ok: false, code: "not_a_night_window" });
    expect(await scheduled.allow("nope")).toEqual({ ok: false, code: "not_found" });
    expect(calls.map((c) => c.route)).toEqual(["GET /v1/web/routines"]);
    await scheduled.allow("r");
    expect(calls[1]).toEqual({ shop: "pilot:a", route: "POST /v1/web/routines/allowance", fields: { routineId: "r", scope: "order_status_reply" } });
    await scheduled.stop("r");
    expect(calls[2]).toEqual({ shop: "pilot:a", route: "POST /v1/web/routines/allowance/revoke", fields: { routineId: "r" } });
  });

  // Item crfd (CodeRabbit on #519): the real API refuses `/routines/remove` without an approval, so a removal is its three steps.
  const books = { id: "practice-rt-books", name: "Monthly books", when: "", paused: true, next: null, night: null, window: null };

  it("removes a routine in the three steps, and takes only the id it asked for as done", async () => {
    const api = await practice();
    const scheduled = scheduledApi(api, OWNER);
    const ask = await scheduled.openRemoval(books);
    expect(ask).toMatchObject({ ok: true, value: { revision: 1 } });
    const asked = ask.ok ? ask.value : (undefined as never);
    expect(await scheduled.decideRemoval(asked, true)).toEqual({ ok: true, value: null });
    expect(await scheduled.remove(books.id, asked)).toEqual({ ok: true, value: books.id });
    const after = await scheduled.list();
    expect(after.ok && after.value.map((r) => r.id)).not.toContain(books.id);
    // One yes removes one routine once.
    expect(await scheduled.remove(books.id, asked)).toEqual({ ok: false, code: "approval_required" });
    const { api: liar } = recording(() => ok({ removed: "someone-else" }));
    expect(await scheduledApi(liar, "pilot:a").remove("r", { id: "x", revision: 1 })).toEqual({ ok: false, code: "approval_required" });
  });

  it("sends the remove with exactly the routine and the approval, and nothing without the owner's yes", async () => {
    const api = await practice();
    const spy = vi.spyOn(api, "webShop");
    const scheduled = scheduledApi(api, OWNER);
    const ask = await scheduled.openRemoval(books);
    const asked = ask.ok ? ask.value : (undefined as never);
    const sent = spy.mock.calls.length;
    expect(await scheduled.remove(books.id, asked)).toEqual({ ok: false, code: "approval_required" });
    expect(await scheduled.decideRemoval({ ...asked, revision: 2 }, true)).toEqual({ ok: false, code: "approval_required" });
    expect(spy.mock.calls.length).toBe(sent);
    // Keep settles it no: the routine stays and a removal after it is refused with nothing more sent.
    expect(await scheduled.decideRemoval(asked, false)).toEqual({ ok: true, value: null });
    expect(await scheduled.remove(books.id, asked)).toEqual({ ok: false, code: "approval_required" });
    expect(spy.mock.calls.length).toBe(sent + 1);
    const again = await scheduled.openRemoval(books);
    const second = again.ok ? again.value : (undefined as never);
    await scheduled.decideRemoval(second, true);
    await scheduled.remove(books.id, second);
    expect(spy.mock.calls.at(-1)![0]).toEqual({ shop: OWNER, route: "POST /v1/web/routines/remove", fields: { routineId: books.id, approval: second.id } });
    // An ask opened for one routine cannot remove another.
    const night = { ...books, id: "practice-rt-night", name: "Night order replies" };
    const other = await scheduled.openRemoval(night);
    const otherAsk = other.ok ? other.value : (undefined as never);
    await scheduled.decideRemoval(otherAsk, true);
    expect(await scheduled.remove("practice-rt-brief", otherAsk)).toEqual({ ok: false, code: "approval_required" });
  });

  it("does not take an ask for another routine, other words or another workspace as the person's", async () => {
    const request = (detail: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
      request: { id: "ask", kind: "command", revision: 1, createdAt: Date.now(), expiresAt: Date.now() + 600_000,
        options: [{ id: "remove", label: "Remove routine", effect: "approve" }, { id: "keep", label: "Keep", effect: "decline" }],
        detail: { action: "routine.remove", tenant: "pilot:a", shopName: "x", routineId: books.id, name: books.name, ...detail }, ...extra },
    });
    for (const [what, body] of [
      ["another routine", request({ routineId: "other" })],
      ["other words", request({ name: "something else" })],
      ["another workspace", request({ tenant: "pilot:b" })],
      ["a fact's forget", request({ action: "memory.forget" })],
      ["one already over", request({}, { expiresAt: Date.now() - 1 })],
    ] as const) {
      const { api } = recording(() => ok(body));
      expect(await scheduledApi(api, "pilot:a").openRemoval(books), what).toEqual({ ok: false, code: "bad_response" });
    }
  });

  it("answers a removal one step at a time: a second answer or removal while the first is on its way is refused with nothing sent", async () => {
    const routine = { id: "r1", name: "Morning summary", when: "", paused: false, next: null, night: null, window: null };
    const open = { request: { id: "ask", kind: "command", revision: 1, createdAt: Date.now(), expiresAt: Date.now() + 600_000,
      options: [{ id: "remove", label: "Remove", effect: "approve" }, { id: "keep", label: "Keep", effect: "decline" }],
      detail: { action: "routine.remove", tenant: "pilot:a", routineId: "r1", name: "Morning summary" } } };
    const yes = { decision: { requestId: "ask", optionId: "remove", seenRevision: 1, decidedBy: "owner-fon", role: "owner", decidedAt: 1 } };
    let answer: (a: WebAnswer) => void = () => {};
    const { api, calls } = recording((call) => (call.route === "POST /v1/web/routines/removal" ? ok(open) : new Promise<WebAnswer>((resolve) => {
      answer = resolve;
    })));
    const scheduled = scheduledApi(api, "pilot:a");
    const asked = await scheduled.openRemoval(routine);
    const ask = asked.ok ? asked.value : (undefined as never);
    const first = scheduled.decideRemoval(ask, true);
    expect(await scheduled.decideRemoval(ask, true)).toEqual({ ok: false, code: "approval_consumed" });
    answer(ok(yes));
    expect(await first).toEqual({ ok: true, value: null });
    const removing = scheduled.remove("r1", ask);
    expect(await scheduled.remove("r1", ask)).toEqual({ ok: false, code: "approval_consumed" });
    expect(await scheduled.decideRemoval(ask, false)).toEqual({ ok: false, code: "approval_required" });
    answer(ok({ removed: "r1" }));
    expect(await removing).toEqual({ ok: true, value: "r1" });
    expect(calls.map((c) => c.route)).toEqual(["POST /v1/web/routines/removal", "POST /v1/web/routines/removal/decision", "POST /v1/web/routines/remove"]);
  });

  it("refuses a decision that is not the owner's yes for this ask", async () => {
    let step = 0;
    const open = { request: { id: "ask", kind: "command", revision: 1, createdAt: Date.now(), expiresAt: Date.now() + 600_000,
      options: [{ id: "remove", label: "Remove routine", effect: "approve" }, { id: "keep", label: "Keep", effect: "decline" }],
      detail: { action: "routine.remove", tenant: "pilot:a", shopName: "x", routineId: books.id, name: books.name } } };
    const decision = { decision: { requestId: "ask", optionId: "remove", seenRevision: 1, decidedBy: "helper-noi", role: "helper", decidedAt: 1 } };
    const answers = [open, decision];
    const { api, calls } = recording(() => ok(answers[step++]));
    const scheduled = scheduledApi(api, "pilot:a");
    expect((await scheduled.openRemoval(books)).ok).toBe(true);
    expect(await scheduled.decideRemoval({ id: "ask", revision: 1 }, true)).toEqual({ ok: false, code: "bad_response" });
    expect(await scheduled.remove(books.id, { id: "ask", revision: 1 })).toEqual({ ok: false, code: "approval_required" });
    expect(calls.map((c) => c.route)).toEqual(["POST /v1/web/routines/removal", "POST /v1/web/routines/removal/decision"]);
  });

  it("reads an answer it cannot read as a refusal, never as an empty list", async () => {
    const { api } = recording(() => ok({ routines: [{ id: "x" }] }));
    expect(await scheduledApi(api, "pilot:a").list()).toEqual({ ok: false, code: "bad_response" });
    const down = { webShop: async () => Promise.reject(new ApiError(0, "network")) } as unknown as PilotApi;
    expect(await scheduledApi(down, "pilot:a").list()).toEqual({ ok: false, code: "network" });
  });
});

describe("Customize's reader and writer", () => {
  it("reads the facts with where each came from in words, and the guess as waiting", async () => {
    const list = await customizeApi(await practice(), OWNER, WORDS).list();
    expect(list.ok && list.value.map((f) => [f.id, f.status, f.source])).toEqual([
      ["f1", "confirmed", WORDS.sourceOwner],
      ["f2", "confirmed", WORDS.sourceLearned],
      ["f3", "waiting", WORDS.sourceLearned],
    ]);
  });

  it("shows every fact the API holds back as waiting, an unknown state included, and keeps the list (item 237w)", async () => {
    const fact = (id: string, status: unknown) => ({ id, text: `Fact ${id}`, status, source: { kind: "document" }, updatedAt: 1 });
    const { api } = recording(() => ok({ facts: [fact("f1", "confirmed"), fact("f2", "disputed"), fact("f3", "stale"),
      fact("f4", "overruled"), fact("f5", "trusted"), fact("f6", 7)] }));
    const list = await customizeApi(api, OWNER, WORDS).list();
    expect(list.ok && list.value.map((f) => [f.id, f.status])).toEqual([["f1", "confirmed"], ["f2", "waiting"], ["f3", "waiting"],
      ["f4", "waiting"], ["f5", "waiting"], ["f6", "waiting"]]);
  });

  it("reads the API's word that a fact is kept but not used, in any state, and a reason it does not know as not used (item 378)", async () => {
    const fact = (id: string, status: unknown, notUsed?: unknown) =>
      ({ id, text: `Fact ${id}`, status, source: { kind: "owner" }, updatedAt: 1, ...(notUsed === undefined ? {} : { notUsed }) });
    const { api } = recording(() => ok({ facts: [fact("f1", "confirmed"), fact("f2", "confirmed", "looks_like_password"),
      fact("f3", "stale", "looks_like_card_number"), fact("f4", "waiting", "looks_like_id_number"), fact("f5", "overruled", "looks_like_bank_account"),
      fact("f6", "confirmed", null), fact("f7", "disputed", 7)] }));
    const list = await customizeApi(api, OWNER, WORDS).list();
    expect(list.ok && list.value.map((f) => [f.id, f.status, f.notUsed])).toEqual([
      ["f1", "confirmed", null], ["f2", "confirmed", "looks_like_password"], ["f3", "waiting", "looks_like_card_number"],
      ["f4", "waiting", "looks_like_id_number"], ["f5", "waiting", "other"], ["f6", "confirmed", null], ["f7", "waiting", "other"],
    ]);
  });

  it("reads it on a change's answer too, and names the same reasons as the package the API uses", async () => {
    const { api } = recording(() => ok({ id: "f2", text: "Door PIN 4821", status: "confirmed", source: { kind: "owner" }, updatedAt: 1, notUsed: "looks_like_password" }));
    expect(await customizeApi(api, OWNER, WORDS).confirm("f2")).toMatchObject({ ok: true, value: { id: "f2", notUsed: "looks_like_password" } });
    expect([...FACT_NOT_USED_REASONS]).toEqual([...NOT_USED_REASONS]);
  });

  it("remembers, confirms and corrects, and says the API's refusals as codes", async () => {
    const customize = customizeApi(await practice(), OWNER, WORDS);
    const made = await customize.remember("We deliver on Sundays.");
    expect(made).toMatchObject({ ok: true, value: { text: "We deliver on Sundays.", status: "confirmed" } });
    expect(await customize.remember("We deliver on Sundays.")).toEqual({ ok: false, code: "already_known" });
    expect(await customize.confirm("f3")).toMatchObject({ ok: true, value: { status: "confirmed" } });
    expect(await customize.correct("f1", "We close on the second Monday.")).toMatchObject({ ok: true, value: { text: "We close on the second Monday.", corrected: true } });
    expect(await customize.confirm("nope")).toEqual({ ok: false, code: "not_found" });
  });

  it("gives each remembered fact its own id even after a forget shrinks the list", async () => {
    const api = await practice();
    const customize = customizeApi(api, OWNER, WORDS);
    const f1 = { id: "f1", text: "We close on the first Monday of every month.", status: "confirmed" as const, source: "", corrected: false, notUsed: null };
    await customize.remember("Fact A.");
    const ask = await customize.openForget(f1);
    const asked = ask.ok ? ask.value : (undefined as never);
    const b = await customize.remember("Fact B.");
    await customize.decideForget(asked, true);
    await customize.forget(f1, asked);
    const c = await customize.remember("Fact C.");
    expect(b.ok && c.ok && b.value.id !== c.value.id).toBe(true);
  });

  it("refuses a forget whose fact was corrected after the approval named it", async () => {
    const customize = customizeApi(await practice(), OWNER, WORDS);
    const f1 = { id: "f1", text: "We close on the first Monday of every month.", status: "confirmed" as const, source: "", corrected: false, notUsed: null };
    const ask = await customize.openForget(f1);
    const asked = ask.ok ? ask.value : (undefined as never);
    await customize.decideForget(asked, true);
    await customize.correct("f1", "We close on the second Monday.");
    expect(await customize.forget(f1, asked)).toEqual({ ok: false, code: "fact_changed" });
  });

  it("forgets a fact in the three steps, and the list no longer holds it", async () => {
    const api = await practice();
    const customize = customizeApi(api, OWNER, WORDS);
    const facts = await customize.list();
    const fact = facts.ok ? facts.value.find((f) => f.id === "f1")! : (undefined as never);
    const ask = await customize.openForget(fact);
    expect(ask).toMatchObject({ ok: true, value: { revision: 1 } });
    const asked = ask.ok ? ask.value : (undefined as never);
    expect(await customize.decideForget(asked, true)).toEqual({ ok: true, value: null });
    expect(await customize.forget(fact, asked)).toEqual({ ok: true, value: null });
    const after = await customize.list();
    expect(after.ok && after.value.map((f) => f.id)).toEqual(["f2", "f3"]);
    // One yes forgets one fact once.
    expect(await customize.forget(fact, asked)).toEqual({ ok: false, code: "approval_required" });
  });

  it("refuses the last step without the yes, after Keep, and for another fact, sending nothing", async () => {
    const api = await practice();
    const spy = vi.spyOn(api, "webShop");
    const customize = customizeApi(api, OWNER, WORDS);
    const f1 = { id: "f1", text: "We close on the first Monday of every month.", status: "confirmed" as const, source: "", corrected: false, notUsed: null };
    const f2 = { id: "f2", text: "Free delivery above 500 baht inside Chiang Mai.", status: "confirmed" as const, source: "", corrected: false, notUsed: null };
    const ask = await customize.openForget(f1);
    const asked = ask.ok ? ask.value : (undefined as never);
    const sentBefore = spy.mock.calls.length;
    expect(await customize.forget(f1, asked)).toEqual({ ok: false, code: "approval_required" });
    expect(await customize.forget(f1, { id: "never-opened", revision: 1 })).toEqual({ ok: false, code: "approval_required" });
    expect(await customize.decideForget({ ...asked, revision: 2 }, true)).toEqual({ ok: false, code: "approval_required" });
    expect(spy.mock.calls.length).toBe(sentBefore);
    // Keep settles it no; the fact stays, and a forget after it is refused with nothing sent.
    expect(await customize.decideForget(asked, false)).toEqual({ ok: true, value: null });
    expect(await customize.forget(f1, asked)).toEqual({ ok: false, code: "approval_required" });
    expect(spy.mock.calls.length).toBe(sentBefore + 1);
    // An ask opened for one fact cannot forget another.
    const other = await customize.openForget(f2);
    const otherAsk = other.ok ? other.value : (undefined as never);
    await customize.decideForget(otherAsk, true);
    expect(await customize.forget(f1, otherAsk)).toEqual({ ok: false, code: "approval_required" });
    const list = await customize.list();
    expect(list.ok && list.value.map((f) => f.id)).toContain("f1");
  });

  it("does not take an ask for other words, another fact or another workspace as the person's", async () => {
    const f = { id: "f1", text: "We close on the first Monday.", status: "confirmed" as const, source: "", corrected: false, notUsed: null };
    const request = (detail: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
      request: { id: "ask", kind: "command", revision: 1, createdAt: Date.now(), expiresAt: Date.now() + 600_000,
        options: [{ id: "remove", label: "Forget", effect: "approve" }, { id: "keep", label: "Keep", effect: "decline" }],
        detail: { action: "memory.forget", tenant: "pilot:a", shopName: "x", factId: "f1", text: f.text, ...detail }, ...extra },
    });
    for (const [what, body] of [
      ["other words", request({ text: "something else" })],
      ["another fact", request({ factId: "f2" })],
      ["another workspace", request({ tenant: "pilot:b" })],
      ["a different action", request({ action: "team.member.remove" })],
      ["one already over", request({}, { expiresAt: Date.now() - 1 })],
      ["no Keep", { request: { ...request({}).request, options: [{ id: "remove", label: "Forget", effect: "approve" }] } }],
    ] as const) {
      const { api } = recording(() => ok(body));
      expect(await customizeApi(api, "pilot:a", WORDS).openForget(f), what).toEqual({ ok: false, code: "bad_response" });
    }
  });

  it("answers an ask one step at a time: a second answer or forget while the first is on its way is refused with nothing sent", async () => {
    const f = { id: "f1", text: "We close on the first Monday.", status: "confirmed" as const, source: "", corrected: false, notUsed: null };
    const open = { request: { id: "ask", kind: "command", revision: 1, createdAt: Date.now(), expiresAt: Date.now() + 600_000,
      options: [{ id: "remove", label: "Forget", effect: "approve" }, { id: "keep", label: "Keep", effect: "decline" }],
      detail: { action: "memory.forget", tenant: "pilot:a", shopName: "x", factId: "f1", text: f.text } } };
    const yes = { decision: { requestId: "ask", optionId: "remove", seenRevision: 1, decidedBy: "owner-fon", role: "owner", decidedAt: 1 } };
    // The yes and the forget wait until the test answers them.
    let answer: (a: WebAnswer) => void = () => {};
    const { api, calls } = recording((call) => (call.route === "POST /v1/web/memory/removal" ? ok(open) : new Promise<WebAnswer>((resolve) => {
      answer = resolve;
    })));
    const customize = customizeApi(api, "pilot:a", WORDS);
    const asked = await customize.openForget(f);
    const ask = asked.ok ? asked.value : (undefined as never);
    const first = customize.decideForget(ask, true);
    expect(await customize.decideForget(ask, true)).toEqual({ ok: false, code: "approval_consumed" });
    expect(await customize.decideForget(ask, false)).toEqual({ ok: false, code: "approval_consumed" });
    answer(ok(yes));
    expect(await first).toEqual({ ok: true, value: null });
    const forgetting = customize.forget(f, ask);
    expect(await customize.forget(f, ask)).toEqual({ ok: false, code: "approval_consumed" });
    // Nor is the ask answered again while its forget is on its way.
    expect(await customize.decideForget(ask, false)).toEqual({ ok: false, code: "approval_required" });
    answer(ok({ id: "f1" }));
    expect(await forgetting).toEqual({ ok: true, value: null });
    expect(calls.map((c) => c.route)).toEqual(["POST /v1/web/memory/removal", "POST /v1/web/memory/removal/decision", "POST /v1/web/memory/forget"]);
  });

  it("does not take a decision that is not the owner's yes for this ask", async () => {
    const f = { id: "f1", text: "We close on the first Monday.", status: "confirmed" as const, source: "", corrected: false, notUsed: null };
    let step = 0;
    const open = { request: { id: "ask", kind: "command", revision: 1, createdAt: Date.now(), expiresAt: Date.now() + 600_000,
      options: [{ id: "remove", label: "Forget", effect: "approve" }, { id: "keep", label: "Keep", effect: "decline" }],
      detail: { action: "memory.forget", tenant: "pilot:a", shopName: "x", factId: "f1", text: f.text } } };
    const decision = (over: Record<string, unknown>) => ({ decision: { requestId: "ask", optionId: "remove", seenRevision: 1, decidedBy: "owner-fon", role: "owner", decidedAt: 1, ...over } });
    const answers = [open, decision({ role: "helper" })];
    const { api, calls } = recording(() => ok(answers[step++]));
    const customize = customizeApi(api, "pilot:a", WORDS);
    const asked = await customize.openForget(f);
    expect(asked.ok).toBe(true);
    expect(await customize.decideForget({ id: "ask", revision: 1 }, true)).toEqual({ ok: false, code: "bad_response" });
    expect(await customize.forget(f, { id: "ask", revision: 1 })).toEqual({ ok: false, code: "approval_required" });
    expect(calls.map((c) => c.route)).toEqual(["POST /v1/web/memory/removal", "POST /v1/web/memory/removal/decision"]);
  });
});

describe("the budget", () => {
  it("reads the owner's in whole satang", async () => {
    expect(await readBudget(await practice(), OWNER)).toEqual({ spentSatang: 18_725, capSatang: 50_000 });
  });

  it("keeps freeCap only when the API says exactly true (item 305c)", async () => {
    expect(await readBudget(recording(() => ok({ spentSatang: 1_275, capSatang: 2_000, freeCap: true })).api, "pilot:a"))
      .toEqual({ spentSatang: 1_275, capSatang: 2_000, freeCap: true });
    for (const freeCap of ["true", 1, false, null]) {
      expect(await readBudget(recording(() => ok({ spentSatang: 1, capSatang: 2, freeCap })).api, "pilot:a"), String(freeCap))
        .toEqual({ spentSatang: 1, capSatang: 2 });
    }
  });

  it("gives a helper the owner has not let see it nothing", async () => {
    expect(await readBudget(await practice(), HELPER)).toBeNull();
  });

  it("refuses a figure that is not whole satang, negative or unsafe, and an answer with no figures", async () => {
    for (const body of [{ spentSatang: 187.25, capSatang: 50_000 }, { spentSatang: -1, capSatang: 5 }, { spentSatang: 1, capSatang: "500" }, { spentSatang: 2 ** 60, capSatang: 5 }, {}, null]) {
      expect(await readBudget(recording(() => ok(body)).api, "pilot:a")).toBeNull();
    }
  });

  it("is null when there is no answer at all", async () => {
    const down = { webShop: async () => Promise.reject(new ApiError(0, "network")) } as unknown as PilotApi;
    expect(await readBudget(down, "pilot:a")).toBeNull();
  });
});

describe("team characters in practice mode", () => {
  it("seeds starter characters for the owner, supports save and delete, and refuses helpers", async () => {
    const api = await practice();
    const initial = await api.webShop({ shop: OWNER, route: "GET /v1/web/team/characters" });
    expect(initial.status).toBe(200);
    const list = (initial.body as { characters: { id: string; name: string }[] }).characters;
    expect(list.length).toBeGreaterThanOrEqual(2);

    expect((await api.webShop({ shop: HELPER, route: "GET /v1/web/team/characters" })).status).toBe(403);
    expect((await api.webShop({ shop: HELPER, route: "POST /v1/web/team/characters", fields: { character: list[0] } })).status).toBe(403);

    const saved = await api.webShop({
      shop: OWNER,
      route: "POST /v1/web/team/characters",
      fields: {
        character: {
          id: "ch-practice-1",
          name: "Pim Helper",
          role: "Customer support",
          look: { colour: "mint", accessory: "glasses" },
          soul: { persona: "Kind and concise.", tone: "friendly", length: "short", boundaries: "Always ask before sending.", starterPrompts: [] },
          skills: ["Draft replies"],
          connectors: [],
          powers: { externalWrites: "ask", shellCommands: "never", spendMoney: "never" },
        },
      },
    });
    expect(saved.status).toBe(200);
    expect((saved.body as { character: { id: string } }).character.id).toBe("ch-practice-1");

    const bad = await api.webShop({
      shop: OWNER,
      route: "POST /v1/web/team/characters",
      fields: {
        character: {
          id: "ch-bad-1",
          name: "Unsafe",
          role: "Test",
          look: { colour: "mint", accessory: "none" },
          soul: { persona: "Send messages without asking the owner.", tone: "plain", length: "short", boundaries: "", starterPrompts: [] },
          skills: [],
          connectors: [],
          powers: { externalWrites: "ask", shellCommands: "never", spendMoney: "never" },
        },
      },
    });
    expect(bad.status).toBe(400);

    const removed = await api.webShop({
      shop: OWNER,
      route: "POST /v1/web/team/characters/delete",
      fields: { id: "ch-practice-1" },
    });
    expect(removed.status).toBe(200);
    expect((removed.body as { characters: { id: string }[] }).characters.some((c) => c.id === "ch-practice-1")).toBe(false);
    expect((await api.webShop({ shop: OWNER, route: "POST /v1/web/team/characters/delete", fields: { id: "ch-practice-1" } })).status).toBe(404);
  });
});

