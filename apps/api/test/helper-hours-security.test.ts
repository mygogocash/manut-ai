import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deviceKindOf } from "../src/people";
import { keptHours, SEEN_STEP_MS, type PeopleRecord } from "../src/people-store";
import {
  admin,
  asSession,
  auditEntries,
  bindings,
  call,
  joinHelper,
  linkedOwner,
  setFlags,
  setupShop,
  stubLine,
} from "./people-fixtures";

// Item 237k, through the real Worker and objects: a helper's usual hours, which they write themselves only once the owner
// turned the `hours` grant on for them, shown as words and read by nothing else; and the owner's Security page, which lists
// each helper's devices and signs one out through the same session ending a device's own sign-out uses. Every grant, turn
// and sign-out is in the shop's audit log by id; a helper's session still gets 403 owner_only for everything the owner did
// not grant; approvals are untouched.

const enc = encodeURIComponent;

beforeEach(async () => {
  expect((await setFlags({ officeInbound: true, officeCloud: true, officeExternalWrites: true })).status).toBe(200);
  stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
});

afterEach(() => {
  vi.restoreAllMocks();
});

type HelperRow = { id: string; name: string; devices: number; hours: { from: string; to: string } | null;
  grants: { hours: boolean } };
type Security = { helpers: { id: string; name: string; devices: { id: string; kind: string | null; signedInAt: string;
  lastSeenAt: string }[] }[] };

async function helpersOf(headers: { authorization: string }): Promise<HelperRow[]> {
  const read = await asSession<{ helpers: HelperRow[] }>(headers, "GET", "/v1/people");
  expect(read.status).toBe(200);
  return read.body.helpers;
}

/// A helper's second device, opened with `userAgent` as the desktop or a phone would send it (none for the desktop's shell).
async function openDevice(helper: { person: { headers: { authorization?: string } } }, tenant: string,
  userAgent?: string): Promise<{ authorization: string }> {
  const headers: Record<string, string> = { ...helper.person.headers as Record<string, string>,
    "content-type": "application/json" };
  if (userAgent !== undefined) headers["user-agent"] = userAgent;
  const response = await call("/v1/shops/session", { method: "POST", headers, body: JSON.stringify({ shop: tenant }) });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { role: string; session: { accessToken: string } };
  expect(body.role).toBe("helper");
  return { authorization: `Bearer ${body.session.accessToken}` };
}

/// The shop's people record as its object keeps it, to read what no route shows or to move a time back.
async function withRecord(tenant: string, change?: (record: PeopleRecord) => PeopleRecord): Promise<PeopleRecord> {
  return runInDurableObject(bindings.TENANT.get(bindings.TENANT.idFromName(`t:${tenant}`)), (_instance, state) => {
    const key = `people:${enc(tenant)}`;
    const record = state.storage.kv.get<PeopleRecord>(key) as PeopleRecord;
    if (change) state.storage.kv.put(key, change(record));
    return change ? change(record) : record;
  });
}

describe("a helper's usual hours", () => {
  it("are off until the owner turns them on for that one helper, and each turn is in the log", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const mint = await joinHelper(shop, "Mint");
    const beam = await joinHelper(shop, "Beam");
    // Off by default: Mint can read that she may not, and writing is refused as every owner's route refuses a helper.
    expect(await asSession(mint.headers, "GET", "/v1/people/me")).toEqual({ status: 200, body: {
      helper: { id: mint.id, name: "Mint" }, hours: null, grants: { hours: false } } });
    expect(await asSession(mint.headers, "POST", "/v1/people/me/hours", { hours: { from: "18:00", to: "22:00" } }))
      .toEqual({ status: 403, body: { error: "owner_only" } });

    // The owner turns it on for Mint alone.
    expect(await asSession(owner.headers, "POST", "/v1/people/grants", { helperId: mint.id, grant: "hours", allowed: true }))
      .toEqual({ status: 200, body: { helperId: mint.id, grants: { hours: true } } });
    expect(await asSession(mint.headers, "POST", "/v1/people/me/hours", { hours: { from: "18:00", to: "22:00" } }))
      .toEqual({ status: 200, body: { hours: { from: "18:00", to: "22:00" } } });
    expect(await asSession(beam.headers, "POST", "/v1/people/me/hours", { hours: { from: "09:00", to: "12:00" } }))
      .toEqual({ status: 403, body: { error: "owner_only" } });
    // Past midnight is a usual evening too; the owner sees them as written.
    expect((await asSession(mint.headers, "POST", "/v1/people/me/hours", { hours: { from: "22:00", to: "02:00" } })).status)
      .toBe(200);
    expect((await helpersOf(owner.headers)).map((one) => [one.name, one.hours, one.grants])).toEqual([
      ["Mint", { from: "22:00", to: "02:00" }, { hours: true }], ["Beam", null, { hours: false }]]);
    // Writing the same hours again records nothing; clearing them does.
    expect((await asSession(mint.headers, "POST", "/v1/people/me/hours", { hours: { from: "22:00", to: "02:00" } })).status)
      .toBe(200);
    expect(await asSession(mint.headers, "POST", "/v1/people/me/hours", { hours: null })).toEqual({ status: 200,
      body: { hours: null } });
    expect((await asSession(mint.headers, "POST", "/v1/people/me/hours", { hours: { from: "18:00", to: "22:00" } })).status)
      .toBe(200);

    // Turning it off takes the hours away with it, and Mint is refused again.
    expect(await asSession(owner.headers, "POST", "/v1/people/grants", { helperId: mint.id, grant: "hours",
      allowed: false })).toEqual({ status: 200, body: { helperId: mint.id, grants: { hours: false } } });
    expect((await helpersOf(owner.headers))[0]).toMatchObject({ hours: null, grants: { hours: false } });
    expect(await asSession(mint.headers, "POST", "/v1/people/me/hours", { hours: null })).toEqual({ status: 403,
      body: { error: "owner_only" } });
    // A turn that changes nothing records nothing.
    expect((await asSession(owner.headers, "POST", "/v1/people/grants", { helperId: mint.id, grant: "hours",
      allowed: false })).status).toBe(200);

    const log = await auditEntries(shop.tenant);
    const ours = log.filter((entry) => entry.action.startsWith("helper.hours"));
    expect(ours.map((entry) => [entry.action, entry.actor])).toEqual([
      ["helper.hours_disallowed", { kind: "owner", id: owner.accountId }],
      ["helper.hours_set", { kind: "helper", id: mint.id }],
      ["helper.hours_cleared", { kind: "helper", id: mint.id }],
      ["helper.hours_set", { kind: "helper", id: mint.id }],
      ["helper.hours_set", { kind: "helper", id: mint.id }],
      ["helper.hours_allowed", { kind: "owner", id: owner.accountId }],
    ]);
    for (const entry of ours) expect(entry.subject).toEqual({ helperId: mint.id });
    // The log never holds the hours or a name (omit `at` timestamps so UTC wall-clock minutes like :18:00 never collide).
    const text = JSON.stringify(log, (key, value: unknown) => (key === "at" ? undefined : value));
    for (const kept of ["18:00", "22:00", "02:00", "Mint"]) expect(text).not.toContain(kept);
  });

  it("take exactly two different times of day, and the helper from the session alone", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const mint = await joinHelper(shop, "Mint");
    const beam = await joinHelper(shop, "Beam");
    expect((await asSession(owner.headers, "POST", "/v1/people/grants", { helperId: mint.id, grant: "hours",
      allowed: true })).status).toBe(200);
    for (const hours of [{ from: "18:00", to: "18:00" }, { from: "24:00", to: "02:00" }, { from: "6:00", to: "09:00" },
      { from: "18:00" }, { from: "18:00", to: "22:00", timeZone: "UTC" }, "18:00-22:00", 18]) {
      expect(await asSession(mint.headers, "POST", "/v1/people/me/hours", { hours })).toEqual({ status: 400,
        body: { error: "bad_hours" } });
    }
    for (const body of [{ hours: null, helperId: beam.id }, { hours: null, tenant: shop.tenant }, {}, []]) {
      expect(await asSession(mint.headers, "POST", "/v1/people/me/hours", body)).toEqual({ status: 400,
        body: { error: "invalid_request" } });
    }
    expect(await asSession(mint.headers, "GET", `/v1/people/me?shop=${enc(shop.tenant)}`)).toEqual({ status: 400,
      body: { error: "invalid_request" } });
    expect(await asSession(mint.headers, "POST", "/v1/people/me", {})).toEqual({ status: 405,
      body: { error: "method_not_allowed" } });
    // Only a helper has usual hours: the owner's session is refused, and no session at all is 401.
    expect(await asSession(owner.headers, "GET", "/v1/people/me")).toEqual({ status: 403, body: { error: "helper_only" } });
    expect(await asSession({}, "GET", "/v1/people/me")).toEqual({ status: 401, body: { error: "unauthorized" } });
    expect((await helpersOf(owner.headers)).map((one) => one.hours)).toEqual([null, null]);
    expect(keptHours({ from: "00:00", to: "23:59" })).toEqual({ from: "00:00", to: "23:59" });
  });
});

describe("granting", () => {
  it("is the owner's alone, per helper, with exactly a known grant and true or false", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const mint = await joinHelper(shop, "Mint");
    // A helper may not grant, not even to themselves, and may not read who has what.
    for (const [method, path, body] of [
      ["POST", "/v1/people/grants", { helperId: mint.id, grant: "hours", allowed: true }],
      ["GET", "/v1/people/security"],
      ["POST", "/v1/people/devices/sign-out", { helperId: mint.id, deviceId: "hs-1" }],
    ] as const) {
      expect(await asSession(mint.headers, method, path, body)).toEqual({ status: 403, body: { error: "owner_only" } });
    }
    for (const body of [{ helperId: mint.id, grant: "hours", allowed: "yes" }, { helperId: mint.id, grant: "hours" },
      { helperId: mint.id, grant: "sales", allowed: true }, { helperId: mint.id, grant: "hours", allowed: true, role: "x" }]) {
      expect(await asSession(owner.headers, "POST", "/v1/people/grants", body)).toEqual({ status: 400,
        body: { error: "invalid_request" } });
    }
    expect(await asSession(owner.headers, "POST", "/v1/people/grants", { helperId: "helper-nobody", grant: "hours",
      allowed: true })).toEqual({ status: 404, body: { error: "not_a_helper" } });
    expect((await helpersOf(owner.headers))[0]?.grants).toEqual({ hours: false });
    expect((await auditEntries(shop.tenant)).some((entry) => entry.action.startsWith("helper.hours"))).toBe(false);
  });

  // The lead's ruling on #425: what a helper may have is the owner's to grant (item 237i's rule), so the operator has no route
  // for the grant, even on the owner's word, and nothing changes or is logged.
  it("has no operator route: the operator's grant answers 404 and changes nothing", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const mint = await joinHelper(shop, "Mint");
    expect(await admin("POST", "/v1/admin/people/grants", { tenant: shop.tenant, helperId: mint.id, grant: "hours",
      allowed: true })).toEqual({ status: 404, body: { error: "not_found" } });
    expect((await helpersOf(owner.headers))[0]?.grants).toEqual({ hours: false });
    expect((await auditEntries(shop.tenant)).some((entry) => entry.action.startsWith("helper.hours"))).toBe(false);
  });

  it("adds no power: a helper with the grant still gets 403 owner_only for everything else", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const mint = await joinHelper(shop, "Mint");
    expect((await asSession(owner.headers, "POST", "/v1/people/grants", { helperId: mint.id, grant: "hours",
      allowed: true })).status).toBe(200);
    for (const [method, path] of [["GET", "/v1/people"], ["GET", "/v1/people/devices"], ["GET", "/v1/people/security"],
      ["GET", "/v1/memory"], ["GET", "/v1/routines"]] as const) {
      expect(await asSession(mint.headers, method, path)).toEqual({ status: 403, body: { error: "owner_only" } });
    }
  });

  it("goes with a removed helper, so one invited again starts with none", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const mint = await joinHelper(shop, "Mint");
    expect((await asSession(owner.headers, "POST", "/v1/people/grants", { helperId: mint.id, grant: "hours",
      allowed: true })).status).toBe(200);
    expect((await asSession(mint.headers, "POST", "/v1/people/me/hours", { hours: { from: "18:00", to: "22:00" } })).status)
      .toBe(200);
    expect((await asSession(owner.headers, "POST", "/v1/people/remove", { helperId: mint.id })).status).toBe(200);
    const record = await withRecord(shop.tenant);
    expect(record.grants).toBeUndefined();
    expect(record.hours).toBeUndefined();
  });
});

describe("the owner's Security page", () => {
  it("lists each helper's devices with their kind and when they were last seen, and nothing that signs in", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const mint = await joinHelper(shop, "Mint");
    const beam = await joinHelper(shop, "Beam");
    await openDevice(mint, shop.tenant);
    await openDevice(mint, shop.tenant, "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15");
    const read = await asSession<Security>(owner.headers, "GET", "/v1/people/security");
    expect(read.status).toBe(200);
    const [mintRow, beamRow] = read.body.helpers;
    expect(mintRow).toMatchObject({ id: mint.id, name: "Mint" });
    expect(beamRow).toMatchObject({ id: beam.id, name: "Beam" });
    expect(mintRow?.devices.map((one) => one.kind).sort()).toEqual(["app", "iphone", "app"].sort());
    expect(beamRow?.devices).toHaveLength(1);
    for (const one of mintRow?.devices ?? []) {
      expect(Object.keys(one).sort()).toEqual(["id", "kind", "lastSeenAt", "signedInAt"]);
      expect(Date.parse(one.lastSeenAt)).toBeGreaterThanOrEqual(Date.parse(one.signedInAt));
    }
    // Nothing a device signs in with, or the helper's address, is in the answer.
    const text = JSON.stringify(read.body);
    expect(text).not.toContain(mint.headers.authorization.slice("Bearer ".length));
    expect(text).not.toContain(mint.email);
  });

  it("signs one device out through the session's own ending, asked once, and the helper's other devices work on", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const mint = await joinHelper(shop, "Mint");
    const laptop = await openDevice(mint, shop.tenant);
    const before = await asSession<Security>(owner.headers, "GET", "/v1/people/security");
    // The phone is the session the join opened: the one signed in first.
    const phone = before.body.helpers[0]?.devices.reduce((a, b) => (a.signedInAt <= b.signedInAt ? a : b));
    expect(phone).toBeDefined();
    expect(await asSession(owner.headers, "POST", "/v1/people/devices/sign-out", { helperId: mint.id,
      deviceId: phone!.id })).toEqual({ status: 200, body: { helperId: mint.id, signedOut: phone!.id } });
    // That device is signed out as its own sign-out would leave it: unknown from now on, not "removed".
    expect(await asSession(mint.headers, "GET", "/v1/approvals?state=open")).toEqual({ status: 401,
      body: { error: "unauthorized" } });
    expect((await asSession(laptop, "GET", "/v1/approvals?state=open")).status).toBe(200);
    expect((await helpersOf(owner.headers))[0]?.devices).toBe(1);
    // Again, or a device of another helper, or one never opened: refused, and nothing changes.
    expect(await asSession(owner.headers, "POST", "/v1/people/devices/sign-out", { helperId: mint.id,
      deviceId: phone!.id })).toEqual({ status: 404, body: { error: "unknown_device" } });
    const beam = await joinHelper(shop, "Beam");
    const beamDevice = (await asSession<Security>(owner.headers, "GET", "/v1/people/security")).body.helpers[1]?.devices[0];
    expect(await asSession(owner.headers, "POST", "/v1/people/devices/sign-out", { helperId: mint.id,
      deviceId: beamDevice!.id })).toEqual({ status: 404, body: { error: "unknown_device" } });
    expect((await asSession(beam.headers, "GET", "/v1/approvals?state=open")).status).toBe(200);
    for (const body of [{ helperId: mint.id }, { helperId: mint.id, deviceId: 7 }, { helperId: mint.id, deviceId: "x",
      tenant: shop.tenant }]) {
      expect(await asSession(owner.headers, "POST", "/v1/people/devices/sign-out", body)).toEqual({ status: 400,
        body: { error: "invalid_request" } });
    }
    // One entry, by the linked account, naming Mint by her id.
    const signedOut = (await auditEntries(shop.tenant)).filter((entry) => entry.action === "helper.device_signed_out");
    expect(signedOut).toHaveLength(1);
    expect(signedOut[0]).toMatchObject({ actor: { kind: "owner", id: owner.accountId }, subject: { helperId: mint.id } });
  });

  // The Security page's action is the owner's alone (the lead's ruling on #425): the operator's sign-out answers 404, and the
  // device stays signed in.
  it("has no operator route for signing a device out: 404, and the device works on", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const mint = await joinHelper(shop, "Mint");
    const device = (await asSession<Security>(owner.headers, "GET", "/v1/people/security")).body.helpers[0]?.devices[0];
    expect(device).toBeDefined();
    expect(await admin("POST", "/v1/admin/people/devices/sign-out", { tenant: shop.tenant, helperId: mint.id,
      deviceId: device!.id })).toEqual({ status: 404, body: { error: "not_found" } });
    expect((await asSession(mint.headers, "GET", "/v1/approvals?state=open")).status).toBe(200);
    expect((await auditEntries(shop.tenant)).some((entry) => entry.action === "helper.device_signed_out")).toBe(false);
  });

  it("marks a device seen when it is used after a while, quietly, and not on every request", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const mint = await joinHelper(shop, "Mint");
    const long = Date.now() - 2 * SEEN_STEP_MS;
    await withRecord(shop.tenant, (record) => ({ ...record, sessions: Object.fromEntries(Object.entries(record.sessions)
      .map(([hash, session]) => [hash, { ...session, seenAt: long }])) }));
    const stale = (await asSession<Security>(owner.headers, "GET", "/v1/people/security")).body.helpers[0]?.devices[0];
    expect(Date.parse(stale!.lastSeenAt)).toBe(long);
    expect((await asSession(mint.headers, "GET", "/v1/approvals?state=open")).status).toBe(200);
    const seen = (await asSession<Security>(owner.headers, "GET", "/v1/people/security")).body.helpers[0]?.devices[0];
    expect(Date.parse(seen!.lastSeenAt)).toBeGreaterThan(long);
    // A second request at once writes nothing new.
    expect((await asSession(mint.headers, "GET", "/v1/approvals?state=open")).status).toBe(200);
    const again = (await asSession<Security>(owner.headers, "GET", "/v1/people/security")).body.helpers[0]?.devices[0];
    expect(again!.lastSeenAt).toBe(seen!.lastSeenAt);
    // Being seen is not a change to the shop's people: nothing is logged for it.
    expect((await auditEntries(shop.tenant)).filter((entry) => entry.actor.kind === "helper").map((entry) => entry.action))
      .toEqual(["helper.joined"]);
  });

  it("names a device by the kind its User-Agent says, and the desktop's shell, which sends none, as the app", () => {
    const at = (agent?: string) => deviceKindOf(new Request("https://api.manut.test/",
      agent === undefined ? {} : { headers: { "user-agent": agent } }));
    expect(at()).toBe("app");
    expect(at("ManutAI-App")).toBe("app");
    expect(at("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15")).toBe("mac");
    expect(at("Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)")).toBe("ipad");
    expect(at("Mozilla/5.0 (Linux; Android 15; Pixel 9)")).toBe("android");
    expect(at("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("windows");
    expect(at("Mozilla/5.0 (X11; Linux x86_64)")).toBe("linux");
    expect(at("curl/8.7.1")).toBe("other");
  });
});
