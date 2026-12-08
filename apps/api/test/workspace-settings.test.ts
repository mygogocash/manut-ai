import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testOutbox } from "../src/email-sender";
import { MAX_NAME } from "../src/people-store";
import { MAILED_DELETION_TTL_MS, RENAME_PATH, WORKSPACE_DELETION_PATH } from "../src/workspace-settings";
import {
  admin,
  asSession,
  auditEntries,
  bindings,
  call,
  callWith,
  joinHelper,
  linkedOwner,
  ownerSession,
  setFlags,
  setupShop,
  signIn,
  stubLine,
  type Shop,
} from "./people-fixtures";

// Item 237u, through the real Worker and objects: the owner renames the workspace from Settings (owner only, the workspace
// from the session alone, a named limit); asks for the link that deletes it to be mailed to them, which deletes nothing
// until they confirm on the web's deletion page, once, within the hour, while their account is still the one linked, and
// which never mails twice for one confirmation; and sees and signs out their own other devices, never another account's.

const enc = encodeURIComponent;
let fetchSpy: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  expect((await setFlags({ officeInbound: true, officeCloud: true, officeExternalWrites: true })).status).toBe(200);
  stubLine((impl) => {
    fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(impl);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function shopName(tenant: string): Promise<string | undefined> {
  const exported = await admin<{ pilot: { shop: { name: string } | null } }>("GET",
    `/v1/admin/pilot/export?tenant=${enc(tenant)}`);
  return exported.body.pilot?.shop?.name;
}

describe("renaming the workspace", () => {
  it("renames it for its owner, from the session alone, and logs it without either name", async () => {
    const shop = await setupShop("Baan Mali");
    const other = await setupShop("Other Place");
    const owner = await linkedOwner(shop);
    expect(await asSession(owner.headers, "POST", RENAME_PATH, { name: "  Baan Mali Studio  " }))
      .toEqual({ status: 200, body: { shop: { id: shop.tenant, name: "Baan Mali Studio" } } });
    expect(await shopName(shop.tenant)).toBe("Baan Mali Studio");
    expect(await shopName(other.tenant)).toBe("Other Place");
    // The same name again records nothing more.
    expect((await asSession(owner.headers, "POST", RENAME_PATH, { name: "Baan Mali Studio" })).status).toBe(200);
    const renamed = (await auditEntries(shop.tenant)).filter((entry) => entry.action === "shop.renamed");
    expect(renamed.map((entry) => [entry.actor, entry.subject])).toEqual([[{ kind: "owner", id: owner.accountId }, {}]]);
    const log = JSON.stringify(await auditEntries(shop.tenant));
    expect(log).not.toContain("Studio");
  });

  it("refuses a body that names a workspace, a role or anything else, and leaves both workspaces as they were", async () => {
    const shop = await setupShop("Baan Mali");
    const other = await setupShop("Other Place");
    const owner = await linkedOwner(shop);
    for (const body of [{ name: "X", shop: other.tenant }, { name: "X", tenant: other.tenant }, { name: "X", role: "owner" },
      {}, [], { name: 7 }]) {
      expect(await asSession(owner.headers, "POST", RENAME_PATH, body)).toEqual({ status: 400,
        body: { error: "invalid_request" } });
    }
    expect((await asSession(owner.headers, "POST", `${RENAME_PATH}?shop=${enc(other.tenant)}`, { name: "X" })).status)
      .toBe(400);
    expect(await shopName(shop.tenant)).toBe("Baan Mali");
    expect(await shopName(other.tenant)).toBe("Other Place");
  });

  it("takes exactly MAX_NAME code points and refuses one more, counting a Thai or emoji name in code points", async () => {
    const shop = await setupShop("Baan Mali");
    const owner = await linkedOwner(shop);
    expect(MAX_NAME).toBe(80);
    // An emoji is two UTF-16 units and one code point: 80 of them is 160 units and still a name the record keeps.
    const longest = "\u{1F33F}".repeat(MAX_NAME);
    expect((await asSession(owner.headers, "POST", RENAME_PATH, { name: longest })).status).toBe(200);
    expect(await shopName(shop.tenant)).toBe(longest);
    expect(await asSession(owner.headers, "POST", RENAME_PATH, { name: "\u{1F33F}".repeat(MAX_NAME + 1) }))
      .toEqual({ status: 400, body: { error: "invalid_name" } });
    for (const name of ["", "   ", "Line\nbreak", "Tab\there"]) {
      expect(await asSession(owner.headers, "POST", RENAME_PATH, { name })).toEqual({ status: 400,
        body: { error: "invalid_name" } });
    }
    expect(await shopName(shop.tenant)).toBe(longest);
  });

  it("answers a helper owner_only and a missing session 401, and renames nothing", async () => {
    const shop = await setupShop("Baan Mali");
    await linkedOwner(shop);
    const helper = await joinHelper(shop);
    expect(await asSession(helper.headers, "POST", RENAME_PATH, { name: "Mint's place" })).toEqual({ status: 403,
      body: { error: "owner_only" } });
    expect(await asSession({}, "POST", RENAME_PATH, { name: "Nobody's" })).toEqual({ status: 401,
      body: { error: "unauthorized" } });
    expect(await shopName(shop.tenant)).toBe("Baan Mali");
  });
});

// ---------------------------------------------------------------------------

type Asked = { status: number; body: { status?: string; expiresAt?: string; error?: string } };

async function askDeletion(headers: { authorization?: string }, shop: string): Promise<Asked> {
  return asSession(headers, "POST", WORKSPACE_DELETION_PATH, { shop }) as Promise<Asked>;
}

/// The mails the outbox holds for `to`, newest last.
const mailsTo = (to: string) => testOutbox().filter((one) => one.to === to);

/// The deletion token in a mail, read as the owner reads the link. It is never printed.
function tokenIn(text: string): string {
  const token = /\/delete\/([^\s]+)/.exec(text)?.[1];
  expect(token).toBeTruthy();
  return token!;
}

async function deletionView(token: string) {
  const response = await call(`/v1/pilot/deletions/${token}`);
  return { status: response.status, body: (await response.json()) as { state?: string; expiresAt?: string;
    shopName?: string; error?: string } };
}

async function decideDeletion(token: string, approve: boolean) {
  const response = await call(`/v1/pilot/deletions/${token}/decision`, { method: "POST",
    headers: { "content-type": "application/json" }, body: JSON.stringify({ approve }) });
  return { status: response.status, body: (await response.json()) as { state?: string; error?: string } };
}

async function ownedWithEmail(name = "Baan Mali"): Promise<{ shop: Shop; email: string; owner: Awaited<ReturnType<typeof linkedOwner>> }> {
  const shop = await setupShop(name);
  const email = `owner-${crypto.randomUUID()}@baanmali.example`;
  const owner = await linkedOwner(shop, await signIn(email));
  return { shop, email, owner };
}

describe("asking for the deletion link by mail", () => {
  it("mails one link to the owner's verified address, deletes nothing, and the link deletes once, on the web page", async () => {
    const { shop, email, owner } = await ownedWithEmail();
    const before = mailsTo(email).length;
    const asked = await askDeletion(owner.person.headers, shop.tenant);
    expect(asked.status).toBe(202);
    expect(asked.body.status).toBe("sent");
    // The answer never carries the link.
    expect(JSON.stringify(asked.body)).not.toContain("/delete/");
    const sent = mailsTo(email);
    expect(sent).toHaveLength(before + 1);
    expect(sent.at(-1)!.subject).toBe("Confirm deleting your Manut AI workspace");
    const token = tokenIn(sent.at(-1)!.text);
    // Nothing is deleted yet: the workspace is all there, and the page waits for the owner.
    expect(await shopName(shop.tenant)).toBe("Baan Mali");
    const view = await deletionView(token);
    expect(view.status).toBe(200);
    expect(view.body.state).toBe("awaiting_owner");
    expect(view.body.shopName).toBe("Baan Mali");
    // The link lasts an hour, not the operator's day.
    const lasts = Date.parse(view.body.expiresAt!) - Date.now();
    expect(lasts).toBeGreaterThan(MAILED_DELETION_TTL_MS - 60_000);
    expect(lasts).toBeLessThanOrEqual(MAILED_DELETION_TTL_MS);
    expect(asked.body.expiresAt).toBe(view.body.expiresAt);

    // The owner says yes on the page: the workspace goes, through the deletion record and wipe.
    const decided = await decideDeletion(token, true);
    expect(decided.status).toBe(200);
    expect(decided.body.state).toBe("deleted");
    expect((await admin("GET", `/v1/admin/pilot/export?tenant=${enc(shop.tenant)}`)).status).toBe(404);
    // Single use: the same link cannot decide again.
    expect((await decideDeletion(token, false)).status).toBe(409);
  });

  it("does not mail twice while the confirmation waits, and says it was already sent", async () => {
    const { shop, email, owner } = await ownedWithEmail();
    expect((await askDeletion(owner.person.headers, shop.tenant)).status).toBe(202);
    const after = mailsTo(email).length;
    const again = await askDeletion(owner.person.headers, shop.tenant);
    expect(again.status).toBe(200);
    expect(again.body.status).toBe("already_sent");
    expect(mailsTo(email)).toHaveLength(after);
    // Two at once: one mails, and the other finds its claim.
    const fresh = await ownedWithEmail("Second Place");
    const before = mailsTo(fresh.email).length;
    const both = await Promise.all([askDeletion(fresh.owner.person.headers, fresh.shop.tenant),
      askDeletion(fresh.owner.person.headers, fresh.shop.tenant)]);
    expect(both.map((one) => one.body.status).sort()).toEqual(["already_sent", "sent"]);
    expect(mailsTo(fresh.email)).toHaveLength(before + 1);
  });

  it("refuses a helper, another account and the operator the same way, and mails nothing", async () => {
    const { shop, email, owner } = await ownedWithEmail();
    const helper = await joinHelper(shop);
    const stranger = await signIn(`someone-${crypto.randomUUID()}@elsewhere.example`);
    const before = testOutbox().length;
    expect(await askDeletion(helper.person.headers, shop.tenant)).toEqual({ status: 404, body: { error: "not_found" } });
    expect(await askDeletion(stranger.headers, shop.tenant)).toEqual({ status: 404, body: { error: "not_found" } });
    expect(await askDeletion({ authorization: "Bearer test-key" }, shop.tenant)).toEqual({ status: 401,
      body: { error: "unauthorized" } });
    // The owner's shop session is not the sign-in: the mail goes to the address a sign-in verified.
    expect((await askDeletion(owner.headers, shop.tenant)).status).toBe(401);
    expect(await askDeletion(owner.person.headers, `pilot:${crypto.randomUUID()}`)).toEqual({ status: 404,
      body: { error: "not_found" } });
    for (const body of [{ shop: shop.tenant, email: "attacker@example.org" }, {}, { shop: 7 }]) {
      expect((await asSession(owner.person.headers, "POST", WORKSPACE_DELETION_PATH, body)).status).toBe(400);
    }
    expect(testOutbox().length).toBe(before);
    expect(mailsTo(email)).toHaveLength(0);
  });

  it("answers no_email for a sign-in with no verified address", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop, await signIn());
    expect(await askDeletion(owner.person.headers, shop.tenant)).toEqual({ status: 409, body: { error: "no_email" } });
  });

  it("refuses the yes once the owner's account is no longer the one linked, and deletes nothing", async () => {
    const { shop, email, owner } = await ownedWithEmail();
    expect((await askDeletion(owner.person.headers, shop.tenant)).status).toBe(202);
    const token = tokenIn(mailsTo(email).at(-1)!.text);
    expect((await admin("POST", "/v1/admin/shops/owner/unlink", { tenant: shop.tenant })).status).toBe(200);
    expect(await decideDeletion(token, true)).toEqual({ status: 404, body: { error: "link_invalid" } });
    expect(await shopName(shop.tenant)).toBe("Baan Mali");
  });

  it("lets nobody decide once the hour is over", async () => {
    const { shop, email, owner } = await ownedWithEmail();
    expect((await askDeletion(owner.person.headers, shop.tenant)).status).toBe(202);
    const token = tokenIn(mailsTo(email).at(-1)!.text);
    const auth = bindings.AUTH.get(bindings.AUTH.idFromName("auth"));
    await runInDurableObject(auth, async (_instance, state) => {
      const record = await state.storage.get<{ confirmationId: string }>(`pilot-deletion:${enc(shop.tenant)}`);
      const key = `pilot-deletion-confirmation:${enc(shop.tenant)}:${record!.confirmationId}`;
      const stored = await state.storage.get<{ request: Record<string, unknown> }>(key);
      await state.storage.put(key, { ...stored, request: { ...stored!.request, expiresAt: Date.now() - 1000 } });
    });
    expect((await deletionView(token)).body.state).toBe("expired");
    expect(await decideDeletion(token, true)).toEqual({ status: 410, body: { error: "link_expired" } });
    expect(await shopName(shop.tenant)).toBe("Baan Mali");
    // A new ask opens a new confirmation and mails its link: the old claim was the old confirmation's.
    const before = mailsTo(email).length;
    expect((await askDeletion(owner.person.headers, shop.tenant)).status).toBe(202);
    expect(mailsTo(email)).toHaveLength(before + 1);
    expect(tokenIn(mailsTo(email).at(-1)!.text)).not.toBe(token);
  });

  it("gives the claim back after a refused send, keeps it after a lost one, and logs neither the link nor the address", async () => {
    const { shop, email, owner } = await ownedWithEmail();
    const resend = { ...bindings, TEST_EMAIL_OUTBOX: "off", RESEND_API_KEY: "re_fixture_key" } as unknown as typeof bindings;
    const logged: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(" ")));
    const sentBodies: string[] = [];
    let mode: "refuse" | "lose" | "take" = "refuse";
    const line = fetchSpy.getMockImplementation()!;
    fetchSpy.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url !== "https://api.resend.com/emails") return line(input, init);
      sentBodies.push(String(init?.body));
      if (mode === "refuse") return Response.json({ message: "nope" }, { status: 403 });
      if (mode === "lose") throw new Error("network went away");
      return Response.json({ id: "email-1" });
    });
    // The deletion route counts against an address's limit, so the request names one, as Cloudflare's edge would.
    const headers = { ...owner.person.headers, "cf-connecting-ip": `2001:db8:5:${Math.floor(Math.random() * 65535).toString(16)}::1` };
    const ask = () => callWith(resend, WORKSPACE_DELETION_PATH, { method: "POST", headers, body: { shop: tenantOf(shop) } });
    expect(await ask()).toEqual({ status: 503, body: { error: "send_refused" } });
    // Refused, so nothing went, and asking again sends.
    mode = "lose";
    expect(await ask()).toEqual({ status: 502, body: { error: "send_unconfirmed" } });
    // Lost: the mail may have gone, so asking again sends nothing more.
    mode = "take";
    const third = await ask();
    expect(third.status).toBe(200);
    expect(third.body.status).toBe("already_sent");
    expect(sentBodies).toHaveLength(2);
    expect(JSON.parse(sentBodies[0]!).to).toEqual([email]);
    expect(logged.some((line) => line.includes("E_RESEND_FORBIDDEN"))).toBe(true);
    for (const line of logged) {
      expect(line).not.toContain("/delete/");
      expect(line).not.toContain(email);
    }
  });
});

const tenantOf = (shop: Shop) => shop.tenant;

// ---------------------------------------------------------------------------

type OwnDevice = { id: string; kind: string | null; signedInAt: string; lastSeenAt: string; current: boolean };
type Security = { helpers: unknown[]; owner: { devices: OwnDevice[] } | null };

async function ownDevices(headers: { authorization: string }): Promise<OwnDevice[]> {
  const read = await asSession<Security>(headers, "GET", "/v1/people/security");
  expect(read.status).toBe(200);
  return read.body.owner!.devices;
}

/// Another device of the owner's, opened with `userAgent` as a phone or the desktop would send it.
async function openOwnerDevice(person: { headers: { authorization: string } }, tenant: string, userAgent?: string) {
  const headers: Record<string, string> = { ...person.headers, "content-type": "application/json" };
  if (userAgent !== undefined) headers["user-agent"] = userAgent;
  const response = await call("/v1/shops/session", { method: "POST", headers, body: JSON.stringify({ shop: tenant }) });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { role: string; session: { accessToken: string } };
  expect(body.role).toBe("owner");
  return { authorization: `Bearer ${body.session.accessToken}` };
}

describe("the owner's own devices", () => {
  it("lists the owner's devices of this workspace, this one first and marked, with each kind", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const phone = await openOwnerDevice(owner.person, shop.tenant,
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15");
    const devices = await ownDevices(owner.headers);
    expect(devices).toHaveLength(2);
    expect(devices[0]).toMatchObject({ current: true });
    expect(devices[1]).toMatchObject({ current: false, kind: "iphone" });
    // From the phone, the phone is this device.
    const fromPhone = await ownDevices(phone);
    expect(fromPhone[0]).toMatchObject({ current: true, kind: "iphone" });
    // Never a token or a hash.
    const text = JSON.stringify(devices);
    expect(text).not.toContain(owner.headers.authorization.slice("Bearer ".length));
    expect(text).not.toMatch(/[0-9a-f]{64}/);
  });

  it("signs one other device out and no other, refuses this device, and logs it by the account's id", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const phone = await openOwnerDevice(owner.person, shop.tenant, "Mozilla/5.0 (iPhone)");
    const tablet = await openOwnerDevice(owner.person, shop.tenant, "Mozilla/5.0 (iPad)");
    const devices = await ownDevices(owner.headers);
    const phoneId = devices.find((one) => one.kind === "iphone")!.id;
    const self = devices.find((one) => one.current)!.id;
    expect(await asSession(owner.headers, "POST", "/v1/people/devices/mine/sign-out", { deviceId: self }))
      .toEqual({ status: 409, body: { error: "this_device" } });
    expect(await asSession(owner.headers, "POST", "/v1/people/devices/mine/sign-out", { deviceId: phoneId }))
      .toEqual({ status: 200, body: { signedOut: phoneId } });
    // The phone's session no longer works; the tablet's and this one's do.
    expect((await asSession(phone, "GET", "/v1/people/security")).status).toBe(401);
    expect((await asSession(tablet, "GET", "/v1/people/security")).status).toBe(200);
    expect((await ownDevices(owner.headers)).map((one) => one.id)).not.toContain(phoneId);
    // A second sign-out of the same device is the same refusal as one that never was.
    expect(await asSession(owner.headers, "POST", "/v1/people/devices/mine/sign-out", { deviceId: phoneId }))
      .toEqual({ status: 404, body: { error: "unknown_device" } });
    const log = (await auditEntries(shop.tenant)).filter((entry) => entry.action === "owner.device_signed_out");
    expect(log.map((entry) => [entry.actor, entry.subject])).toEqual([[{ kind: "owner", id: owner.accountId },
      { ownerAccountId: owner.accountId }]]);
  });

  it("refuses another account's session and a helper's device the same way as one that does not exist", async () => {
    const shop = await setupShop();
    const first = await linkedOwner(shop);
    const firstDevices = await ownDevices(first.headers);
    // The operator links someone else: the first account's sessions are another account's now.
    expect((await admin("POST", "/v1/admin/shops/owner/unlink", { tenant: shop.tenant })).status).toBe(200);
    const second = await linkedOwner(shop);
    const helper = await joinHelper(shop);
    const helperDevice = ((await asSession<{ helpers: { devices: { id: string }[] }[] }>(second.headers, "GET",
      "/v1/people/security")).body.helpers[0]!.devices[0]!).id;
    for (const deviceId of [firstDevices[0]!.id, helperDevice, "os-never-was"]) {
      expect(await asSession(second.headers, "POST", "/v1/people/devices/mine/sign-out", { deviceId }))
        .toEqual({ status: 404, body: { error: "unknown_device" } });
    }
    // The helper's device still works.
    expect((await asSession(helper.headers, "GET", "/v1/people/me")).status).toBe(200);
  });

  it("signs every other device out and keeps this one", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const phone = await openOwnerDevice(owner.person, shop.tenant, "Mozilla/5.0 (iPhone)");
    const mac = await openOwnerDevice(owner.person, shop.tenant);
    expect(await asSession(owner.headers, "POST", "/v1/people/devices/mine/sign-out-others", {}))
      .toEqual({ status: 200, body: { signedOut: 2 } });
    expect((await asSession(phone, "GET", "/v1/people/security")).status).toBe(401);
    expect((await asSession(mac, "GET", "/v1/people/security")).status).toBe(401);
    expect((await ownDevices(owner.headers)).map((one) => one.current)).toEqual([true]);
    // With nothing else signed in, it changes and records nothing.
    expect(await asSession(owner.headers, "POST", "/v1/people/devices/mine/sign-out-others", {}))
      .toEqual({ status: 200, body: { signedOut: 0 } });
    const log = (await auditEntries(shop.tenant)).filter((entry) => entry.action === "owner.devices_signed_out");
    expect(log).toHaveLength(1);
  });

  it("is the owner's alone: a helper is owner_only, and a body with anything else is refused", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const helper = await joinHelper(shop);
    for (const path of ["/v1/people/devices/mine/sign-out", "/v1/people/devices/mine/sign-out-others"]) {
      expect(await asSession(helper.headers, "POST", path, path.endsWith("others") ? {} : { deviceId: "x" }))
        .toEqual({ status: 403, body: { error: "owner_only" } });
      expect((await admin("POST", path.replace("/v1/people/", "/v1/admin/people/"), { tenant: shop.tenant, deviceId: "x" }))
        .status).toBe(404);
    }
    for (const body of [{ deviceId: "x", accountId: "someone" }, { deviceId: 7 }, {}]) {
      expect((await asSession(owner.headers, "POST", "/v1/people/devices/mine/sign-out", body)).status).toBe(400);
    }
    expect((await asSession(owner.headers, "POST", "/v1/people/devices/mine/sign-out-others", { all: true })).status)
      .toBe(400);
    expect(await ownerSession(owner.person, shop)).toBeTruthy();
  });
});
