import { createExecutionContext, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { testOutbox } from "../src/email-sender";
import worker, { type Env } from "../src/index";
import { MAKES_TODAY_KEY, SELF_SERVE_MAKES_PER_SOURCE_DAY } from "../src/shops-store";
import { admin, asSession, bindings, forgetTodaysMakes, joinHelper, setupShop, type SignedIn } from "./people-fixtures";
import { sourceWorker } from "./source-worker";

// The workspace signing in makes (item 305; docs/pilot-api.md, "Your first workspace"): a person signed in by email who is
// in no workspace asks once and lands in one of their own, with no operator and no link code. Only while they have none,
// one between racing devices, counted per source address and left out of the pilot gate's cohort.

type Made = { shop: { id: string; name: string; ownerName: string; template: string | null }; role: string;
  account: { id: string }; session: { accessToken: string; expiresAt: string }; teamWaits?: string };
type Refusal = { error?: string; retryAfter?: number };

const FIRST = { name: "My workspace", ownerName: "Owner" };

/// A new IPv6 /64 each time, as the edge would give a stranger.
function freshSource(): string {
  const groups = crypto.randomUUID().replaceAll("-", "").slice(0, 24).match(/.{4}/g)!;
  return `2001:db8:${groups.join(":")}`;
}

/// One request to the Worker from `source`, with `target`'s settings.
async function post(path: string, init: { authorization?: string; body?: unknown; source?: string; method?: string },
  target: Env = bindings): Promise<{ status: number; body: Made & Refusal }> {
  const headers = new Headers({ "content-type": "application/json", "cf-connecting-ip": init.source ?? freshSource() });
  if (init.authorization) headers.set("authorization", init.authorization);
  const context = createExecutionContext();
  const response = await worker.fetch(new Request(`https://api.manut.test${path}`, { method: init.method ?? "POST", headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }) }), target, context);
  await waitOnExecutionContext(context);
  return { status: response.status, body: (await response.json()) as Made & Refusal };
}

const first = (person: SignedIn, init: { body?: unknown; source?: string } = {}, target?: Env) =>
  post("/v1/shops/first", { authorization: person.headers.authorization, body: init.body ?? FIRST,
    ...(init.source === undefined ? {} : { source: init.source }) }, target);

/// Signs `email` in through the real email code exchange, as the desktop's sign-in does.
async function emailSignIn(email = `person-${crypto.randomUUID().slice(0, 8)}@example.org`): Promise<SignedIn> {
  const asked = await sourceWorker.fetch("https://api.manut.test/v1/auth/email/code", { method: "POST",
    headers: { "content-type": "application/json" }, body: JSON.stringify({ email }) });
  expect(asked.status).toBe(200);
  const sent = testOutbox().filter((one) => one.to === email);
  const code = /sign-in code is (\d{6})\./.exec(sent[sent.length - 1]?.text ?? "")?.[1];
  expect(code).toBeDefined();
  const deviceId = `device-${crypto.randomUUID()}`;
  const exchanged = await sourceWorker.fetch("https://api.manut.test/v1/auth/exchange", { method: "POST",
    headers: { "content-type": "application/json" }, body: JSON.stringify({ provider: "email", email, code, deviceId }) });
  expect(exchanged.status).toBe(200);
  const body = (await exchanged.json()) as { tenant: string; accessToken: string; refreshToken: string };
  return { ...body, deviceId, headers: { authorization: `Bearer ${body.accessToken}` } };
}

async function listed(person: SignedIn) {
  const shops = await asSession<{ shops: { id: string; name: string; role: string }[] }>(person.headers, "GET", "/v1/shops");
  expect(shops.status).toBe(200);
  return shops.body.shops;
}

/// The Worker with `changes` to its settings, and an AUTH and a TENANT that only count the calls that reach them.
function counting(changes: Record<string, unknown>) {
  let calls = 0;
  const counted = (name: "AUTH" | "TENANT") => ({ idFromName: (id: string) => bindings[name].idFromName(id),
    get: () => ({ fetch: async () => { calls++; return Response.json({ fixture: true }); } }) });
  return { env: { ...bindings, ...changes, AUTH: counted("AUTH"), TENANT: counted("TENANT") } as unknown as Env,
    calls: () => calls };
}

// The day's makes are capped for everyone together, and these tests make many: each starts from a clear day.
beforeEach(forgetTodaysMakes);

describe("the first workspace, made by signing in", () => {
  it("makes a person signed in by email a workspace of their own, which they land in", async () => {
    const person = await emailSignIn();
    expect(await listed(person)).toEqual([]);
    const made = await first(person);
    expect(made.status).toBe(201);
    expect(made.body.shop).toEqual({ id: expect.stringMatching(/^pilot:[0-9a-f-]{36}$/), name: "My workspace",
      ownerName: "Owner", template: null });
    expect(made.body.role).toBe("owner");
    expect(made.body.session.accessToken).toMatch(/^mos1\./);
    // The same team-waits rule as any self-serve make: no model is spent on it until someone counts it in.
    expect(made.body.teamWaits).toBe("not_counted_in");
    expect(await listed(person)).toEqual([expect.objectContaining({ id: made.body.shop.id, role: "owner" })]);
  });

  it("is left out of the pilot gate's cohort, so a sign-up never silently counts as a pilot customer", async () => {
    const made = await first(await emailSignIn());
    const gate = await admin<{ shops: { tenant: string; selfServe?: boolean; inCohort: boolean }[] }>("GET",
      "/v1/admin/pilot/gate");
    expect(gate.body.shops.find((shop) => shop.tenant === made.body.shop.id)).toMatchObject({ selfServe: true,
      inCohort: false });
  });

  it("makes nothing more for a person who already has a workspace", async () => {
    const person = await emailSignIn();
    expect((await first(person)).status).toBe(201);
    const again = await first(person, { body: { name: "Another", ownerName: "Owner" } });
    expect(again).toEqual({ status: 409, body: { error: "has_workspace" } });
    expect(await listed(person)).toHaveLength(1);
  });

  it("makes nothing for an owner an operator linked, or a helper who joined someone else's", async () => {
    const owner = await emailSignIn();
    const shop = await setupShop("Linked Workspace");
    const code = await asSession<{ code: string }>(owner.headers, "POST", "/v1/shops/owner-code");
    expect((await admin("POST", "/v1/admin/shops/owner", { tenant: shop.tenant, code: code.body.code })).status).toBe(200);
    expect(await first(owner)).toEqual({ status: 409, body: { error: "has_workspace" } });

    const helper = await joinHelper(await setupShop("Helped Workspace"));
    expect(await first(helper.person)).toEqual({ status: 409, body: { error: "has_workspace" } });
    expect(await listed(helper.person)).toHaveLength(1);
  });

  it("makes nothing for a person who already made a workspace of their own", async () => {
    // Shops made with /new count as somewhere to land too: a person who made one is not given a second.
    const person = await emailSignIn();
    const own = await post("/v1/shops/new", { authorization: person.headers.authorization,
      body: { name: "Made First", ownerName: "Dao", template: null } });
    expect(own.status).toBe(201);
    expect(await first(person)).toEqual({ status: 409, body: { error: "has_workspace" } });
  });

  it("makes one workspace between two devices signing in at once", async () => {
    const person = await emailSignIn();
    const answers = await Promise.all([first(person), first(person), first(person)]);
    const made = answers.filter((one) => one.status === 201);
    expect(made.length).toBeGreaterThan(0);
    for (const one of answers) expect([201, 409]).toContain(one.status);
    expect(new Set(made.map((one) => one.body.shop.id)).size).toBe(1);
    expect(await listed(person)).toHaveLength(1);
  });

  it("makes one workspace when racing devices ask with different names, too", async () => {
    const person = await emailSignIn();
    const answers = await Promise.all([first(person, { body: { name: "Mine", ownerName: "A" } }),
      first(person, { body: { name: "Ours", ownerName: "B" } })]);
    expect(answers.map((one) => one.status).sort()).toEqual([201, 409]);
    expect(await listed(person)).toHaveLength(1);
  });
});

describe("what the first workspace refuses", () => {
  it("answers sign_ups_closed while sign-ups are not open, and reads nothing", async () => {
    const person = await emailSignIn();
    for (const closed of [undefined, "", "off", "ON"]) {
      const target = counting({ SELF_SERVE_SHOPS: closed });
      expect(await first(person, {}, target.env)).toEqual({ status: 403, body: { error: "sign_ups_closed" } });
      expect(target.calls()).toBe(0);
    }
    expect(await listed(person)).toEqual([]);
  });

  it("takes exactly a name and the person's own name: a template, an owner or a tenant is refused", async () => {
    const person = await emailSignIn();
    for (const body of [{ ...FIRST, template: null }, { ...FIRST, tenant: "pilot:x" }, { name: "Only" }, [], "x"]) {
      expect(await first(person, { body })).toEqual({ status: 400, body: { error: "invalid_request" } });
    }
    expect((await first(person, { body: { name: " ", ownerName: "A" } })).body.error).toBe("invalid_name");
    expect((await first(person, { body: { name: "A", ownerName: "x".repeat(81) } })).body.error).toBe("invalid_owner_name");
    expect(await listed(person)).toEqual([]);
  });

  it("takes the person's own sign-in, and only a POST", async () => {
    expect((await post("/v1/shops/first", { body: FIRST })).status).toBe(401);
    expect((await post("/v1/shops/first", { authorization: "Bearer test-key", body: FIRST })).status).toBe(401);
    const person = await emailSignIn();
    expect((await post("/v1/shops/first", { authorization: person.headers.authorization, method: "GET" })).status)
      .toBe(405);
  });

  it("makes nothing without a usable secret to count its source under", async () => {
    const person = await emailSignIn();
    const answer = await first(person, {}, { ...bindings, APPROVAL_LINK_SECRET: "short" } as unknown as Env);
    expect(answer).toEqual({ status: 503, body: { error: "shop_unavailable" } });
    expect(await listed(person)).toEqual([]);
  });
});

describe("the day's makes from one source", () => {
  it(`stops a ${SELF_SERVE_MAKES_PER_SOURCE_DAY + 1}th workspace from one network in a day, and no other`, async () => {
    const here = freshSource();
    for (let n = 0; n < SELF_SERVE_MAKES_PER_SOURCE_DAY; n++) {
      expect((await first(await emailSignIn(), { source: here })).status).toBe(201);
    }
    const refused = await first(await emailSignIn(), { source: here });
    expect(refused.status).toBe(429);
    expect(refused.body.error).toBe("too_many_from_here");
    expect(refused.body.retryAfter).toBeGreaterThan(0);
    // /new counts against the same source's day, and another network still signs up.
    const own = await post("/v1/shops/new", { authorization: (await emailSignIn()).headers.authorization, source: here,
      body: { name: "From here too", ownerName: "Dao", template: null } });
    expect(own.body.error).toBe("too_many_from_here");
    expect((await first(await emailSignIn())).status).toBe(201);
  });

  it("starts a source's count again on a new Bangkok day, with the total", async () => {
    const here = freshSource();
    const stored = () => runInDurableObject(bindings.AUTH.get(bindings.AUTH.idFromName("auth")), (_instance, state) =>
      state.storage.get(MAKES_TODAY_KEY)) as Promise<{ day: number; count: number; from: Record<string, number> }>;
    expect((await first(await emailSignIn(), { source: here })).status).toBe(201);
    const { day, from } = await stored();
    const [tag] = Object.keys(from);
    // Yesterday this source was at its cap and the day was nearly full: a make today must find neither.
    await runInDurableObject(bindings.AUTH.get(bindings.AUTH.idFromName("auth")), (_instance, state) =>
      state.storage.put(MAKES_TODAY_KEY, { day: day - 1, count: 5, from: { [tag!]: SELF_SERVE_MAKES_PER_SOURCE_DAY } }));
    expect((await first(await emailSignIn(), { source: here })).status).toBe(201);
    expect(await stored()).toEqual({ day, count: 1, from: { [tag!]: 1 } });
  });

  it("counts the source as a tag, never its address", async () => {
    const here = "198.51.100.23";
    expect((await first(await emailSignIn(), { source: here })).status).toBe(201);
    const kept = await runInDurableObject(bindings.AUTH.get(bindings.AUTH.idFromName("auth")), (_instance, state) =>
      state.storage.get(MAKES_TODAY_KEY));
    const text = JSON.stringify(kept);
    expect(text).not.toContain(here);
    expect(Object.keys((kept as { from: Record<string, number> }).from)).toEqual([expect.stringMatching(/^[A-Za-z0-9_-]{43}$/)]);
  });
});
