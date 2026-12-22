import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mintDeletionToken } from "../src/approval-link";
import { testOutbox } from "../src/email-sender";
import { sha256Hex } from "../src/auth";
import { MAX_END_SIGN_INS } from "../src/auth-object";
import { ENDED_SIGN_IN_KEEP_MS, endedSignInsWith, MAX_ENDED_SIGN_INS, MAX_NAME, MAX_SIGN_INS_SENT,
  SIGN_OUT_CLAIM_MS } from "../src/people-store";
import { END_CHAINS_LOOKAHEAD, END_CHAINS_SCAN_ROWS, endTenantChains } from "../src/session-index";
import { tenantStub } from "../src/tenant-data";
import { deletionEmail, MAILED_DELETION_TTL_MS, RENAME_PATH, WORKSPACE_DELETION_PATH } from "../src/workspace-settings";
import {
  admin,
  asSession,
  auditEntries,
  bindings,
  call,
  callWith,
  failingWhere,
  joinHelper,
  linkedOwner,
  ownerSession,
  refreshSignIn,
  setFlags,
  setupShop,
  signIn,
  signInAgain,
  stubLine,
  type Owner,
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
    const shop = await setupShop("Northlight Studio");
    const other = await setupShop("Other Place");
    const owner = await linkedOwner(shop);
    expect(await asSession(owner.headers, "POST", RENAME_PATH, { name: "  Northlight Studio Studio  " }))
      .toEqual({ status: 200, body: { shop: { id: shop.tenant, name: "Northlight Studio Studio" } } });
    expect(await shopName(shop.tenant)).toBe("Northlight Studio Studio");
    expect(await shopName(other.tenant)).toBe("Other Place");
    // The same name again records nothing more.
    expect((await asSession(owner.headers, "POST", RENAME_PATH, { name: "Northlight Studio Studio" })).status).toBe(200);
    const renamed = (await auditEntries(shop.tenant)).filter((entry) => entry.action === "shop.renamed");
    expect(renamed.map((entry) => [entry.actor, entry.subject])).toEqual([[{ kind: "owner", id: owner.accountId }, {}]]);
    const log = JSON.stringify(await auditEntries(shop.tenant));
    expect(log).not.toContain("Studio");
  });

  it("refuses a body that names a workspace, a role or anything else, and leaves both workspaces as they were", async () => {
    const shop = await setupShop("Northlight Studio");
    const other = await setupShop("Other Place");
    const owner = await linkedOwner(shop);
    for (const body of [{ name: "X", shop: other.tenant }, { name: "X", tenant: other.tenant }, { name: "X", role: "owner" },
      {}, [], { name: 7 }]) {
      expect(await asSession(owner.headers, "POST", RENAME_PATH, body)).toEqual({ status: 400,
        body: { error: "invalid_request" } });
    }
    expect((await asSession(owner.headers, "POST", `${RENAME_PATH}?shop=${enc(other.tenant)}`, { name: "X" })).status)
      .toBe(400);
    expect(await shopName(shop.tenant)).toBe("Northlight Studio");
    expect(await shopName(other.tenant)).toBe("Other Place");
  });

  it("takes exactly MAX_NAME code points and refuses one more, counting a Thai or emoji name in code points", async () => {
    const shop = await setupShop("Northlight Studio");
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
    const shop = await setupShop("Northlight Studio");
    await linkedOwner(shop);
    const helper = await joinHelper(shop);
    expect(await asSession(helper.headers, "POST", RENAME_PATH, { name: "Mint's place" })).toEqual({ status: 403,
      body: { error: "owner_only" } });
    expect(await asSession({}, "POST", RENAME_PATH, { name: "Nobody's" })).toEqual({ status: 401,
      body: { error: "unauthorized" } });
    expect(await shopName(shop.tenant)).toBe("Northlight Studio");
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
    shopName?: string; requestedBy?: string; lifetimeHours?: number; error?: string } };
}

async function decideDeletion(token: string, approve: boolean) {
  const response = await call(`/v1/pilot/deletions/${token}/decision`, { method: "POST",
    headers: { "content-type": "application/json" }, body: JSON.stringify({ approve }) });
  return { status: response.status, body: (await response.json()) as { state?: string; requestedBy?: string;
    lifetimeHours?: number; error?: string } };
}

async function ownedWithEmail(name = "Northlight Studio"): Promise<{ shop: Shop; email: string; owner: Awaited<ReturnType<typeof linkedOwner>> }> {
  const shop = await setupShop(name);
  const email = `owner-${crypto.randomUUID()}@northlight.example`;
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
    expect(sent.at(-1)!.text).toContain('You asked to delete the workspace "Northlight Studio" in Manut AI.');
    expect(sent.at(-1)!.text).toContain("for one hour");
    const token = tokenIn(sent.at(-1)!.text);
    // Nothing is deleted yet: the workspace is all there, and the page waits for the owner.
    expect(await shopName(shop.tenant)).toBe("Northlight Studio");
    const view = await deletionView(token);
    expect(view.status).toBe(200);
    expect(view.body.state).toBe("awaiting_owner");
    expect(view.body.shopName).toBe("Northlight Studio");
    expect(view.body.requestedBy).toBe("owner");
    expect(view.body.lifetimeHours).toBe(1);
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
    expect(await shopName(shop.tenant)).toBe("Northlight Studio");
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
    const expiredView = await deletionView(token);
    expect(expiredView.body.state).toBe("expired");
    expect(expiredView.body.requestedBy).toBe("owner");
    expect(expiredView.body.lifetimeHours).toBe(1);
    expect(await decideDeletion(token, true)).toEqual({ status: 410,
      body: { error: "link_expired", requestedBy: "owner", lifetimeHours: 1 } });
    // An expired token whose own expiresAtMs is in the past also reports requestedBy: "owner" and lifetimeHours: 1 on 410.
    const expiredToken = await mintDeletionToken(bindings.APPROVAL_LINK_SECRET, {
      tenant: shop.tenant,
      confirmationId: await runInDurableObject(auth, async (_instance, state) =>
        (await state.storage.get<{ confirmationId: string }>(`pilot-deletion:${enc(shop.tenant)}`))!.confirmationId),
      expiresAtMs: Date.now() - 1000,
    });
    expect(await deletionView(expiredToken)).toEqual({ status: 410,
      body: { error: "link_expired", requestedBy: "owner", lifetimeHours: 1 } });
    expect(await shopName(shop.tenant)).toBe("Northlight Studio");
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

  it("keeps requestedBy truthful on each link even after an operator request is declined and replaced by an owner request", async () => {
    const { shop, email, owner } = await ownedWithEmail("Keep Truth");
    // Make the workspace live so an operator deletion opens an owner confirmation instead of wiping immediately.
    expect((await asSession(owner.headers, "PUT", "/v1/consent/cloud", { enabled: true })).status).toBe(200);
    const opAsked = await admin<{ confirmUrl: string }>("POST", "/v1/admin/pilot/deletions",
      { tenant: shop.tenant, confirmName: "Keep Truth" });
    expect(opAsked.status).toBe(202);
    const opToken = tokenIn(opAsked.body.confirmUrl);
    expect((await deletionView(opToken)).body.requestedBy).toBe("operator");
    expect((await decideDeletion(opToken, false)).body.state).toBe("declined");

    // Now the owner asks from Settings: the new link is owner-requested, and the older declined operator link still says operator.
    expect((await askDeletion(owner.person.headers, shop.tenant)).status).toBe(202);
    const ownerToken = tokenIn(mailsTo(email).at(-1)!.text);
    expect((await deletionView(ownerToken)).body).toMatchObject({ state: "awaiting_owner", requestedBy: "owner",
      lifetimeHours: 1 });
    expect((await deletionView(opToken)).body).toMatchObject({ state: "declined", requestedBy: "operator",
      lifetimeHours: 24 });
  });

  it("reports the true 24-hour lifetime in mail, view, and 410 when Settings reuses a pending 24-hour owner confirmation", async () => {
    const { shop, email, owner } = await ownedWithEmail("Account Delete Reuse");
    // Open a 24-hour owner confirmation directly in AuthObject (same shape as ownerDeletesShop when /decide stalls).
    const auth = bindings.AUTH.get(bindings.AUTH.idFromName("auth"));
    const opened = await auth.fetch("https://auth/pilot-deletions/open", {
      method: "POST",
      headers: { "content-type": "application/json", "x-admin": "1" },
      body: JSON.stringify({
        tenant: shop.tenant,
        name: "Account Delete Reuse",
        deletedBy: null,
        askedBy: owner.accountId,
        detail: {
          tenant: shop.tenant,
          shopName: "Account Delete Reuse",
          goes: { messages: 0, replies: 0, payments: 0, lineConnected: false },
          requestedBy: "owner",
          lifetimeHours: 24,
        },
      }),
    });
    expect(opened.status).toBe(200);
    const confirmationId = ((await opened.json()) as { confirmation: { request: { id: string } } }).confirmation.request.id;

    // Settings reuses that open 24-hour confirmation: mail, view, and 410 expiry must all say 24 hours, never 1 hour.
    expect((await askDeletion(owner.person.headers, shop.tenant)).status).toBe(202);
    const mail = mailsTo(email).at(-1)!;
    expect(mail.text).toContain("for 24 hours");
    expect(mail.text).not.toContain("for one hour");
    const token = tokenIn(mail.text);
    expect((await deletionView(token)).body).toMatchObject({ state: "awaiting_owner", requestedBy: "owner",
      lifetimeHours: 24 });

    const expiredToken = await mintDeletionToken(bindings.APPROVAL_LINK_SECRET,
      { tenant: shop.tenant, confirmationId, expiresAtMs: Date.now() - 1000 });
    expect(await deletionView(expiredToken)).toEqual({ status: 410,
      body: { error: "link_expired", requestedBy: "owner", lifetimeHours: 24 } });
  });

  it("keeps an unknown deletion email lifetime duration-free while preserving 1-hour and 24-hour wording", () => {
    const expiresAt = "2026-12-21T12:00:00.000Z";
    const link = "https://web.example/delete/token";
    const oneHour = deletionEmail("owner@example.com", "Northlight Studio", link, expiresAt, "key-1", 1);
    expect(oneHour.text).toContain(`The link works once, for one hour (until ${expiresAt}).`);
    expect(oneHour.text).not.toContain("24 hours");

    const oneDay = deletionEmail("owner@example.com", "Northlight Studio", link, expiresAt, "key-24", 24);
    expect(oneDay.text).toContain(`The link works once, for 24 hours (until ${expiresAt}).`);
    expect(oneDay.text).not.toContain("one hour");

    for (const email of [
      deletionEmail("owner@example.com", "Northlight Studio", link, expiresAt, "key-omitted"),
      deletionEmail("owner@example.com", "Northlight Studio", link, expiresAt, "key-undefined", undefined),
    ]) {
      expect(email.text).toContain(`The link works once, until ${expiresAt}.`);
      expect(email.text).not.toContain("one hour");
      expect(email.text).not.toContain("24 hours");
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
      .toEqual({ status: 200, body: { signedOut: phoneId, ended: [phoneId] } });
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
    await checkOwnerOnly();
  });
});

/// Whether `person`'s account sign-in still works: its access token is checked by a route that reads the person alone.
async function signInWorks(person: { headers: { authorization: string } }): Promise<boolean> {
  const read = await asSession(person.headers, "GET", "/v1/shops");
  return read.status === 200;
}

/// The owner on another device: a sign-in of its own for the same account, and the owner session it opens here.
async function anotherDevice(owner: Owner, tenant: string, userAgent?: string) {
  const person = await signInAgain(owner.person);
  return { person, shop: await openOwnerDevice({ headers: person.headers }, tenant, userAgent) };
}

/// Takes the sign-in id off `person`'s records in AuthObject, as a sign-in minted before ids existed was kept.
async function forgetChain(person: { accessToken: string; refreshToken: string; tenant: string }) {
  const [accessHash, refreshHash] = await Promise.all([sha256Hex(person.accessToken), sha256Hex(person.refreshToken)]);
  await runInDurableObject(bindings.AUTH.get(bindings.AUTH.idFromName("auth")), async (_instance, state) => {
    for (const key of [`sat:${accessHash}`, `srt:${refreshHash}`, `tenant-session:${enc(person.tenant)}:${refreshHash}`]) {
      const record = await state.storage.get<Record<string, unknown>>(key);
      expect(record?.chain).toMatch(/^[0-9a-f]{64}$/);
      const { chain: _gone, ...rest } = record!;
      await state.storage.put(key, rest);
    }
  });
}

const deviceIdOf = async (owner: Owner, shopHeaders: { authorization: string }) =>
  (await ownDevices(shopHeaders)).find((one) => one.current)!.id;

describe("signing a device out ends its account sign-in too (item 237u2)", () => {
  it("ends that device's owner session, account session and refresh token, and nothing of this device's", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const phone = await anotherDevice(owner, shop.tenant, "Mozilla/5.0 (iPhone)");
    const tablet = await anotherDevice(owner, shop.tenant, "Mozilla/5.0 (iPad)");
    const phoneId = await deviceIdOf(owner, phone.shop);
    expect(await asSession(owner.headers, "POST", "/v1/people/devices/mine/sign-out", { deviceId: phoneId }))
      .toEqual({ status: 200, body: { signedOut: phoneId, ended: [phoneId] } });
    // The phone is out three ways: its owner session, its access token and its refresh token.
    expect((await asSession(phone.shop, "GET", "/v1/people/security")).status).toBe(401);
    expect(await signInWorks(phone.person)).toBe(false);
    expect((await refreshSignIn(phone.person)).status).toBe(401);
    // So it cannot open the workspace again.
    expect((await asSession(phone.person.headers, "POST", "/v1/shops/session", { shop: shop.tenant })).status).toBe(401);
    // This device and the tablet keep everything.
    expect((await asSession(owner.headers, "GET", "/v1/people/security")).status).toBe(200);
    expect(await signInWorks(owner.person)).toBe(true);
    expect((await refreshSignIn(owner.person)).status).toBe(200);
    expect((await asSession(tablet.shop, "GET", "/v1/people/security")).status).toBe(200);
    expect(await signInWorks(tablet.person)).toBe(true);
    expect((await refreshSignIn(tablet.person)).status).toBe(200);
  });

  it("signs every other device out of the account and keeps this one, and touches no other account", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const phone = await anotherDevice(owner, shop.tenant, "Mozilla/5.0 (iPhone)");
    const mac = await anotherDevice(owner, shop.tenant);
    // Someone else, signed in on their own, and a helper here with a sign-in of their own.
    const stranger = await signIn();
    const helper = await joinHelper(shop);
    expect(await asSession(owner.headers, "POST", "/v1/people/devices/mine/sign-out-others", {}))
      .toEqual({ status: 200, body: { signedOut: 2 } });
    for (const device of [phone, mac]) {
      expect((await asSession(device.shop, "GET", "/v1/people/security")).status).toBe(401);
      expect(await signInWorks(device.person)).toBe(false);
      expect((await refreshSignIn(device.person)).status).toBe(401);
    }
    expect(await signInWorks(owner.person)).toBe(true);
    expect((await asSession(owner.headers, "GET", "/v1/people/security")).status).toBe(200);
    expect(await signInWorks(stranger)).toBe(true);
    expect((await asSession(helper.headers, "GET", "/v1/people/me")).status).toBe(200);
  });

  it("ends an older session of this same device here alone, and never this device's sign-in", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    // This device opens the workspace again: a second owner session, with the same sign-in.
    const again = await openOwnerDevice(owner.person, shop.tenant);
    const againId = await deviceIdOf(owner, again);
    expect((await asSession(owner.headers, "POST", "/v1/people/devices/mine/sign-out", { deviceId: againId })).status)
      .toBe(200);
    expect((await asSession(again, "GET", "/v1/people/security")).status).toBe(401);
    expect(await signInWorks(owner.person)).toBe(true);
    // Sign out everywhere else keeps it too.
    await openOwnerDevice(owner.person, shop.tenant);
    expect(await asSession(owner.headers, "POST", "/v1/people/devices/mine/sign-out-others", {}))
      .toEqual({ status: 200, body: { signedOut: 1 } });
    expect(await signInWorks(owner.person)).toBe(true);
    // Its refresh token works too (a refresh spends the old access token, so it comes last).
    expect((await refreshSignIn(owner.person)).status).toBe(200);
  });

  it("ends every session of that device here, all opened with its one sign-in", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const phone = await anotherDevice(owner, shop.tenant, "Mozilla/5.0 (iPhone)");
    const second = await openOwnerDevice({ headers: phone.person.headers }, shop.tenant, "Mozilla/5.0 (iPhone)");
    const phoneId = await deviceIdOf(owner, phone.shop);
    const secondId = await deviceIdOf(owner, second);
    const done = await asSession<{ signedOut: string; ended: string[] }>(owner.headers, "POST",
      "/v1/people/devices/mine/sign-out", { deviceId: phoneId });
    expect(done.status).toBe(200);
    expect(done.body.ended.toSorted()).toEqual([phoneId, secondId].toSorted());
    expect((await asSession(second, "GET", "/v1/people/security")).status).toBe(401);
  });

  it("a refresh that races the sign-out leaves the device with no live session", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const phone = await anotherDevice(owner, shop.tenant, "Mozilla/5.0 (iPhone)");
    const phoneId = await deviceIdOf(owner, phone.shop);
    // The refresh is sent first and its answer read last: whichever commits first, the tokens it got do not work.
    const refreshing = refreshSignIn(phone.person);
    const signedOut = await asSession(owner.headers, "POST", "/v1/people/devices/mine/sign-out", { deviceId: phoneId });
    const refreshed = await refreshing;
    expect(signedOut.status).toBe(200);
    if (refreshed.status === 200) {
      expect(await signInWorks({ headers: { authorization: `Bearer ${refreshed.accessToken}` } })).toBe(false);
      expect((await refreshSignIn({ refreshToken: refreshed.refreshToken!, deviceId: phone.person.deviceId })).status)
        .toBe(401);
    }
    expect((await refreshSignIn(phone.person)).status).toBe(401);
  });

  it("a refresh that commits just before the sign-out ends its new tokens with it", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const phone = await anotherDevice(owner, shop.tenant, "Mozilla/5.0 (iPhone)");
    const phoneId = await deviceIdOf(owner, phone.shop);
    // The refresh lands between the plan and the ending: the plan is read, then the phone refreshes, then the rest runs.
    let refreshed: Awaited<ReturnType<typeof refreshSignIn>> | null = null;
    const target = interceptAuth({ before: async (path) => {
      if (path === "/end-sign-ins" && refreshed === null) refreshed = await refreshSignIn(phone.person);
    } });
    const done = await callWith(target, "/v1/people/devices/mine/sign-out", { method: "POST", headers: owner.headers,
      body: { deviceId: phoneId } });
    expect(done.status).toBe(200);
    expect(refreshed!.status).toBe(200);
    expect(await signInWorks({ headers: { authorization: `Bearer ${refreshed!.accessToken}` } })).toBe(false);
    expect((await refreshSignIn({ refreshToken: refreshed!.refreshToken!, deviceId: phone.person.deviceId })).status)
      .toBe(401);
  });

  it("a device that opens a session between the plan and the write is signed out of its account too", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    await anotherDevice(owner, shop.tenant, "Mozilla/5.0 (iPhone)");
    let late: Awaited<ReturnType<typeof anotherDevice>> | null = null;
    const target = interceptAuth({ before: async (path) => {
      if (path === "/end-sign-ins" && late === null) late = await anotherDevice(owner, shop.tenant, "Mozilla/5.0 (iPad)");
    } });
    expect(await callWith(target, "/v1/people/devices/mine/sign-out-others", { method: "POST", headers: owner.headers,
      body: {} })).toEqual({ status: 200, body: { signedOut: 2 } });
    expect((await asSession(late!.shop, "GET", "/v1/people/security")).status).toBe(401);
    expect(await signInWorks(late!.person)).toBe(false);
    expect((await refreshSignIn(late!.person)).status).toBe(401);
    expect(await signInWorks(owner.person)).toBe(true);
  });

  it("a request that checked the sign-in just before it ended opens no session after", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const phone = await anotherDevice(owner, shop.tenant, "Mozilla/5.0 (iPhone)");
    const phoneId = await deviceIdOf(owner, phone.shop);
    // The phone's open is let through its check of the sign-in, then held while the sign-out runs whole.
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let checked!: () => void;
    const wasChecked = new Promise<void>((resolve) => { checked = resolve; });
    const target = interceptAuth({ after: async (path, request) => {
      if (path !== "/verify") return;
      const { token } = (await request.json()) as { token?: string };
      if (token !== phone.person.accessToken) return;
      checked();
      await held;
    } });
    const opened = callWith(target, "/v1/shops/session", { method: "POST", headers: phone.person.headers,
      body: { shop: shop.tenant } });
    await wasChecked;
    expect((await asSession(owner.headers, "POST", "/v1/people/devices/mine/sign-out", { deviceId: phoneId })).status)
      .toBe(200);
    release();
    const late = await opened;
    expect(late.status).not.toBe(200);
    expect((await ownDevices(owner.headers)).map((one) => one.id)).toEqual([await deviceIdOf(owner, owner.headers)]);
  });

  it("refuses whole when the sign-in cannot be ended: the device stays signed in here and in its account", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const phone = await anotherDevice(owner, shop.tenant, "Mozilla/5.0 (iPhone)");
    const phoneId = await deviceIdOf(owner, phone.shop);
    for (const throws of [false, true]) {
      const target = failingWhere("AUTH", (request) => new URL(request.url).pathname === "/end-sign-ins", throws);
      for (const [path, body] of [["/v1/people/devices/mine/sign-out", { deviceId: phoneId }],
        ["/v1/people/devices/mine/sign-out-others", {}]] as const) {
        expect(await callWith(target, path, { method: "POST", headers: owner.headers, body }))
          .toEqual({ status: 503, body: { error: "sign_out_unavailable" } });
      }
    }
    expect((await asSession(phone.shop, "GET", "/v1/people/security")).status).toBe(200);
    expect(await signInWorks(phone.person)).toBe(true);
    expect((await ownDevices(owner.headers)).map((one) => one.id)).toContain(phoneId);
    expect((await auditEntries(shop.tenant)).filter((entry) => entry.action.startsWith("owner.device"))).toEqual([]);
  });

  it("says it could not confirm when the shop's write fails after the sign-in ended, and asking again finishes it", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const phone = await anotherDevice(owner, shop.tenant, "Mozilla/5.0 (iPhone)");
    const phoneId = await deviceIdOf(owner, phone.shop);
    const target = failingWhere("TENANT", (request) => new URL(request.url).pathname === "/people/end-owner-device");
    const lost = await callWith(target, "/v1/people/devices/mine/sign-out", { method: "POST", headers: owner.headers,
      body: { deviceId: phoneId } });
    expect(lost).toEqual({ status: 503, body: { error: "sign_out_unconfirmed" } });
    expect(await signInWorks(phone.person)).toBe(false);
    expect(await asSession(owner.headers, "POST", "/v1/people/devices/mine/sign-out", { deviceId: phoneId }))
      .toEqual({ status: 200, body: { signedOut: phoneId, ended: [phoneId] } });
    expect((await asSession(phone.shop, "GET", "/v1/people/security")).status).toBe(401);
  });

  it("gives a sign-in from before ids one at its next refresh, and the sessions it opens then keep it", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const old = await signInAgain(owner.person);
    await forgetChain(old);
    const refreshed = await refreshSignIn(old);
    expect(refreshed.status).toBe(200);
    const phone = { ...old, accessToken: refreshed.accessToken!, refreshToken: refreshed.refreshToken!,
      headers: { authorization: `Bearer ${refreshed.accessToken}` } };
    const phoneShop = await openOwnerDevice({ headers: phone.headers }, shop.tenant, "Mozilla/5.0 (iPhone)");
    expect((await asSession(owner.headers, "POST", "/v1/people/devices/mine/sign-out",
      { deviceId: await deviceIdOf(owner, phoneShop) })).status).toBe(200);
    expect(await signInWorks(phone)).toBe(false);
    expect((await refreshSignIn(phone)).status).toBe(401);
  });

  it("ends an owner session opened before sign-ins were kept on its own, and leaves that sign-in as it was", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const old = await signInAgain(owner.person);
    await forgetChain(old);
    const oldShop = await openOwnerDevice({ headers: old.headers }, shop.tenant, "Mozilla/5.0 (iPhone)");
    const oldId = await deviceIdOf(owner, oldShop);
    expect(await asSession(owner.headers, "POST", "/v1/people/devices/mine/sign-out", { deviceId: oldId }))
      .toEqual({ status: 200, body: { signedOut: oldId, ended: [oldId] } });
    expect((await asSession(oldShop, "GET", "/v1/people/security")).status).toBe(401);
    // Nothing names that sign-in, so it is left: the decision's row says so, and the page's words promise no more.
    expect(await signInWorks(old)).toBe(true);
  });

  it("keeps at most MAX_ENDED_SIGN_INS ended sign-ins, the oldest going first, and none past its day", () => {
    const id = (n: number) => n.toString(16).padStart(64, "0");
    const start = 1_000_000;
    let kept = {};
    for (let n = 0; n < MAX_ENDED_SIGN_INS; n++) kept = endedSignInsWith({ endedSignIns: kept }, [id(n)], start + n);
    expect(Object.keys(kept)).toHaveLength(MAX_ENDED_SIGN_INS);
    // One more drops the oldest.
    const more = endedSignInsWith({ endedSignIns: kept }, [id(MAX_ENDED_SIGN_INS)], start + MAX_ENDED_SIGN_INS);
    expect(Object.keys(more)).toHaveLength(MAX_ENDED_SIGN_INS);
    expect(more).not.toHaveProperty(id(0));
    expect(more).toHaveProperty(id(1));
    expect(more[id(MAX_ENDED_SIGN_INS)]).toBe(start + MAX_ENDED_SIGN_INS + ENDED_SIGN_IN_KEEP_MS);
    // A day on, the old ones are gone and only the new one stays.
    expect(Object.keys(endedSignInsWith({ endedSignIns: more }, [id(999)], start + MAX_ENDED_SIGN_INS + ENDED_SIGN_IN_KEEP_MS)))
      .toEqual([id(999)]);
  });

  it("refuses whole a tenant with more rows than END_CHAINS_SCAN_ROWS, and ends at exactly that many", async () => {
    const tenant = `apple:rows-${crypto.randomUUID()}`;
    const chain = "a".repeat(64);
    const stub = bindings.AUTH.get(bindings.AUTH.idFromName("auth"));
    const putRows = (from: number, to: number) => runInDurableObject(stub, async (_i, state) => {
      for (let n = from; n < to; n += 128) {
        const rows: Record<string, unknown> = {};
        for (let k = n; k < Math.min(to, n + 128); k++) {
          rows[`tenant-session:${enc(tenant)}:${k.toString(16).padStart(64, "0")}`] = { accessHash: "b".repeat(64), generation: 0,
            ...(k === 0 ? { chain } : {}) };
        }
        await state.storage.put(rows);
      }
    });
    const end = () => runInDurableObject(stub, async (instance) => {
      const response = await instance.fetch(new Request("https://auth/end-sign-ins", { method: "POST",
        headers: { "content-type": "application/json", "x-admin": "1" }, body: JSON.stringify({ tenant, chains: [chain] }) }));
      return { status: response.status, body: await response.json() };
    });
    const count = () => runInDurableObject(stub, async (_i, state) =>
      (await state.storage.list({ prefix: `tenant-session:${enc(tenant)}:` })).size);
    await putRows(0, END_CHAINS_SCAN_ROWS + 1);
    expect(await end()).toEqual({ status: 503, body: { error: "too_many_sessions" } });
    expect(await count()).toBe(END_CHAINS_SCAN_ROWS + 1);
    await runInDurableObject(stub, async (_i, state) => {
      await state.storage.delete(`tenant-session:${enc(tenant)}:${END_CHAINS_SCAN_ROWS.toString(16).padStart(64, "0")}`);
    });
    expect(await end()).toEqual({ status: 200, body: { ended: 1 } });
    expect(await count()).toBe(END_CHAINS_SCAN_ROWS - 1);
  });

  it("ends only sessions under the linked account's own tenant in AuthObject", async () => {
    const stranger = await signIn();
    const chain = await runInDurableObject(bindings.AUTH.get(bindings.AUTH.idFromName("auth")), async (_i, state) => {
      const rows = await state.storage.list<{ chain?: string }>({ prefix: `tenant-session:${enc(stranger.tenant)}:` });
      return [...rows.values()][0]!.chain!;
    });
    const asked = await runInDurableObject(bindings.AUTH.get(bindings.AUTH.idFromName("auth")), async (instance) =>
      (await instance.fetch(new Request("https://auth/end-sign-ins", { method: "POST",
        headers: { "content-type": "application/json", "x-admin": "1" },
        body: JSON.stringify({ tenant: "apple:someone-else", chains: [chain] }) }))).json());
    expect(asked).toEqual({ ended: 0 });
    expect(await signInWorks(stranger)).toBe(true);
    // And never without the Worker's header, nor more than MAX_END_SIGN_INS at once.
    const status = (headers: Record<string, string>, chains: string[]) =>
      runInDurableObject(bindings.AUTH.get(bindings.AUTH.idFromName("auth")), async (instance) =>
        (await instance.fetch(new Request("https://auth/end-sign-ins", { method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify({ tenant: stranger.tenant, chains }) }))).status);
    expect(await status({}, [chain])).toBe(403);
    expect(await status({ "x-admin": "1" }, Array.from({ length: MAX_END_SIGN_INS + 1 }, () => chain))).toBe(400);
    expect(await status({ "x-admin": "1" }, Array.from({ length: MAX_END_SIGN_INS }, () => chain))).toBe(200);
    expect(await signInWorks(stranger)).toBe(false);
  });
});

/// The two routes are the owner's alone, checked in the handler: a helper is owner_only, the operator has no route, and a
/// body with anything else is refused.
async function checkOwnerOnly() {
  {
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
  }
}

/// The Worker's bindings with AuthObject's requests passed through `hooks`: `before` runs before a request reaches the
/// object and `after` once it has answered, each with the object's own path, so a test can put another request between.
function interceptAuth(hooks: { before?: (path: string, request: Request) => Promise<void>;
  after?: (path: string, request: Request) => Promise<void> }): typeof bindings {
  const namespace = bindings.AUTH;
  return { ...bindings, AUTH: {
    idFromName: (id: string) => namespace.idFromName(id),
    get: (id: DurableObjectId) => {
      const stub = namespace.get(id);
      return { fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        const path = new URL(request.url).pathname;
        await hooks.before?.(path, request.clone());
        const response = await stub.fetch(request.clone());
        await hooks.after?.(path, request);
        return response;
      } };
    },
  } as unknown as typeof bindings.AUTH };
}

/// A change straight to the shop's people record, as the Worker sends it (people-store.ts), for a limit the Worker never
/// reaches by itself.
async function peopleWrite(tenant: string, path: string, body: Record<string, unknown>) {
  const response = await tenantStub(bindings, tenant).fetch(new Request(`https://tenant${path}`, { method: "POST",
    headers: { "content-type": "application/json", "x-people": "1" }, body: JSON.stringify({ tenant, ...body }) }));
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

/// A device's own sign-out of the workspace, as the app's one sign-out sends it.
async function endOwnSession(shopHeaders: { authorization: string }) {
  expect((await asSession(shopHeaders, "POST", "/v1/shops/session/end", {})).status).toBe(200);
}

describe("CodeRabbit's findings on #921", () => {
  it("two devices signing each other out: the first goes on, the second ends nobody's sign-in", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const phone = await anotherDevice(owner, shop.tenant, "Mozilla/5.0 (iPhone)");
    const phoneId = await deviceIdOf(owner, phone.shop);
    const ownerId = await deviceIdOf(owner, owner.headers);
    // The owner's sign-out of the phone has claimed and is about to end the phone's sign-in when the phone asks to sign
    // the owner's device out.
    let second: Awaited<ReturnType<typeof asSession>> | null = null;
    const target = interceptAuth({ before: async (path) => {
      if (path === "/end-sign-ins" && second === null) {
        second = await asSession(phone.shop, "POST", "/v1/people/devices/mine/sign-out", { deviceId: ownerId });
      }
    } });
    expect(await callWith(target, "/v1/people/devices/mine/sign-out", { method: "POST", headers: owner.headers,
      body: { deviceId: phoneId } })).toEqual({ status: 200, body: { signedOut: phoneId, ended: [phoneId] } });
    expect(second).toEqual({ status: 409, body: { error: "sign_out_busy" } });
    // The owner's device keeps its sign-in and its session; the phone has neither.
    expect(await signInWorks(owner.person)).toBe(true);
    expect((await asSession(owner.headers, "GET", "/v1/people/security")).status).toBe(200);
    expect(await signInWorks(phone.person)).toBe(false);
    expect((await asSession(phone.shop, "GET", "/v1/people/security")).status).toBe(401);
    // With the first done, its claim is gone: the owner signs out another device at once.
    const tablet = await anotherDevice(owner, shop.tenant, "Mozilla/5.0 (iPad)");
    expect((await asSession(owner.headers, "POST", "/v1/people/devices/mine/sign-out-others", {})).body)
      .toEqual({ signedOut: 1 });
    expect(await signInWorks(tablet.person)).toBe(false);
  });

  it("a claim from a sign-out that failed half way stops blocking after SIGN_OUT_CLAIM_MS", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const phone = await anotherDevice(owner, shop.tenant, "Mozilla/5.0 (iPhone)");
    const ownerId = await deviceIdOf(owner, owner.headers);
    const failing = failingWhere("AUTH", (request) => new URL(request.url).pathname === "/end-sign-ins");
    expect(await callWith(failing, "/v1/people/devices/mine/sign-out-others", { method: "POST", headers: owner.headers,
      body: {} })).toEqual({ status: 503, body: { error: "sign_out_unavailable" } });
    expect(await asSession(phone.shop, "POST", "/v1/people/devices/mine/sign-out", { deviceId: ownerId }))
      .toEqual({ status: 409, body: { error: "sign_out_busy" } });
    // The owner asking again replaces their own claim, and finishes.
    expect((await asSession(owner.headers, "POST", "/v1/people/devices/mine/sign-out-others", {})).body)
      .toEqual({ signedOut: 1 });
    // A lapsed claim holds nothing: one taken a moment past its time no longer refuses.
    const fresh = await anotherDevice(owner, shop.tenant, "Mozilla/5.0 (iPad)");
    expect(await callWith(failing, "/v1/people/devices/mine/sign-out-others", { method: "POST", headers: owner.headers,
      body: {} })).toEqual({ status: 503, body: { error: "sign_out_unavailable" } });
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + SIGN_OUT_CLAIM_MS + 1);
    expect((await asSession(fresh.shop, "POST", "/v1/people/devices/mine/sign-out", { deviceId: ownerId })).status)
      .not.toBe(409);
  });

  it("a device that closes after its sign-in ended still has its other sessions here ended", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const phone = await anotherDevice(owner, shop.tenant, "Mozilla/5.0 (iPhone)");
    const second = await openOwnerDevice({ headers: phone.person.headers }, shop.tenant, "Mozilla/5.0 (iPhone)");
    const phoneId = await deviceIdOf(owner, phone.shop);
    const secondId = await deviceIdOf(owner, second);
    // The phone signs itself out of the workspace just after its account sign-in ended, before the write.
    let closed = false;
    const target = interceptAuth({ after: async (path) => {
      if (path === "/end-sign-ins" && !closed) {
        closed = true;
        await endOwnSession(phone.shop);
      }
    } });
    expect(await callWith(target, "/v1/people/devices/mine/sign-out", { method: "POST", headers: owner.headers,
      body: { deviceId: phoneId } })).toEqual({ status: 200, body: { signedOut: phoneId, ended: [phoneId, secondId] } });
    expect((await asSession(second, "GET", "/v1/people/security")).status).toBe(401);
    expect((await ownDevices(owner.headers)).map((one) => one.current)).toEqual([true]);
    // A device that never was is still unknown_device, and nothing of the owner's is touched.
    expect(await asSession(owner.headers, "POST", "/v1/people/devices/mine/sign-out", { deviceId: "os-never-was" }))
      .toEqual({ status: 404, body: { error: "unknown_device" } });
    expect(await signInWorks(owner.person)).toBe(true);
  });

  it("keeps the ended sign-ins when the last other device closed in between, so a late open is refused", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const phone = await anotherDevice(owner, shop.tenant, "Mozilla/5.0 (iPhone)");
    // The phone's next open has passed its check of the sign-in and is held.
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let checked!: () => void;
    const wasChecked = new Promise<void>((resolve) => { checked = resolve; });
    const holding = interceptAuth({ after: async (path, request) => {
      if (path !== "/verify") return;
      const { token } = (await request.json()) as { token?: string };
      if (token !== phone.person.accessToken) return;
      checked();
      await held;
    } });
    const opened = callWith(holding, "/v1/shops/session", { method: "POST", headers: phone.person.headers,
      body: { shop: shop.tenant } });
    await wasChecked;
    // Sign out everywhere else: the phone's own session closes just after its sign-in ended, so the write finds none.
    let closed = false;
    const closing = interceptAuth({ after: async (path) => {
      if (path === "/end-sign-ins" && !closed) {
        closed = true;
        await endOwnSession(phone.shop);
      }
    } });
    expect(await callWith(closing, "/v1/people/devices/mine/sign-out-others", { method: "POST", headers: owner.headers,
      body: {} })).toEqual({ status: 200, body: { signedOut: 0 } });
    release();
    expect((await opened).status).not.toBe(200);
    expect((await ownDevices(owner.headers)).map((one) => one.current)).toEqual([true]);
    // Nothing was signed out by this write, so nothing is logged.
    expect((await auditEntries(shop.tenant)).filter((entry) => entry.action === "owner.devices_signed_out")).toEqual([]);
  });

  it("says it could not confirm when the workspace's write throws after the sign-in ended", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const phone = await anotherDevice(owner, shop.tenant, "Mozilla/5.0 (iPhone)");
    const phoneId = await deviceIdOf(owner, phone.shop);
    for (const [path, route, body] of [["/v1/people/devices/mine/sign-out", "/people/end-owner-device", { deviceId: phoneId }],
      ["/v1/people/devices/mine/sign-out-others", "/people/end-owner-others", {}]] as const) {
      const target = failingWhere("TENANT", (request) => new URL(request.url).pathname === route, true);
      expect(await callWith(target, path, { method: "POST", headers: owner.headers, body }))
        .toEqual({ status: 503, body: { error: "sign_out_unconfirmed" } });
    }
    expect(await signInWorks(phone.person)).toBe(false);
    // A throw before any sign-in ended is the workspace being unavailable, as on every route.
    const planFails = failingWhere("TENANT", (request) => new URL(request.url).pathname === "/people/owner-sign-out-plan",
      true);
    expect(await callWith(planFails, "/v1/people/devices/mine/sign-out-others", { method: "POST", headers: owner.headers,
      body: {} })).toEqual({ status: 503, body: { error: "people_unavailable" } });
  });

  it("a busy plan on a retry, after a sign-in ended, is unconfirmed and not 'nothing changed' (CodeRabbit on #956)", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    await anotherDevice(owner, shop.tenant, "Mozilla/5.0 (iPhone)");
    const tablet = await anotherDevice(owner, shop.tenant, "Mozilla/5.0 (iPad)");
    const tabletId = await deviceIdOf(owner, tablet.shop);
    // While round 1's sign-ins end, a third device opens a session and claims its own sign-out of the tablet. Round 1's
    // write refuses `devices_changed` (that session was not in its plan), and round 2's plan finds the claim: busy.
    let claimed = false;
    const target = interceptAuth({ after: async (path) => {
      if (path !== "/end-sign-ins" || claimed) return;
      claimed = true;
      const third = await anotherDevice(owner, shop.tenant, "Mozilla/5.0 (Android)");
      const tokenHash = await sha256Hex(third.shop.authorization.slice("Bearer ".length));
      expect((await peopleWrite(shop.tenant, "/people/owner-sign-out-plan", { tokenHash, sessionId: tabletId })).status)
        .toBe(200);
    } });
    expect(await callWith(target, "/v1/people/devices/mine/sign-out-others", { method: "POST", headers: owner.headers,
      body: {} })).toEqual({ status: 503, body: { error: "sign_out_unconfirmed" } });
    // With nothing ended yet, the same refusal stays 409 sign_out_busy (the test above, "stops blocking").
  });

  it("takes every round's sign-ins in the write, up to MAX_SIGN_INS_SENT and not one more", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const tokenHash = await sha256Hex(owner.headers.authorization.slice("Bearer ".length));
    const ids = (n: number) => Array.from({ length: n }, (_, k) => k.toString(16).padStart(64, "0"));
    expect(MAX_SIGN_INS_SENT).toBeGreaterThan(MAX_END_SIGN_INS);
    // Two rounds' worth, more than one round's cap: kept, and the sign-out finishes.
    const plan = await peopleWrite(shop.tenant, "/people/owner-sign-out-plan", { tokenHash });
    expect(plan.status).toBe(200);
    expect(await peopleWrite(shop.tenant, "/people/end-owner-others",
      { tokenHash, signIns: ids(MAX_END_SIGN_INS + 1), actor: { kind: "owner", id: owner.accountId } }))
      .toEqual({ status: 200, body: { signedOut: 0 } });
    expect((await peopleWrite(shop.tenant, "/people/end-owner-others",
      { tokenHash, signIns: ids(MAX_SIGN_INS_SENT), actor: { kind: "owner", id: owner.accountId } })).status).toBe(200);
    expect(await peopleWrite(shop.tenant, "/people/end-owner-others",
      { tokenHash, signIns: ids(MAX_SIGN_INS_SENT + 1), actor: { kind: "owner", id: owner.accountId } }))
      .toEqual({ status: 400, body: { error: "invalid_request" } });
  });

  it("reads at most END_CHAINS_SCAN_ROWS rows and one more to refuse a tenant past it", async () => {
    const tenant = `apple:look-${crypto.randomUUID()}`;
    const stub = bindings.AUTH.get(bindings.AUTH.idFromName("auth"));
    const total = END_CHAINS_SCAN_ROWS + 128;
    const read = await runInDurableObject(stub, async (_i, state) => {
      for (let n = 0; n < total; n += 128) {
        const rows: Record<string, unknown> = {};
        for (let k = n; k < Math.min(total, n + 128); k++) {
          rows[`tenant-session:${enc(tenant)}:${k.toString(16).padStart(64, "0")}`] = { accessHash: "b".repeat(64), generation: 0 };
        }
        await state.storage.put(rows);
      }
      let rowsRead = 0;
      const counting = { ...state.storage, get: state.storage.get.bind(state.storage), put: state.storage.put.bind(state.storage),
        delete: state.storage.delete.bind(state.storage),
        list: async (options: DurableObjectListOptions) => {
          const page = await state.storage.list(options);
          rowsRead += page.size;
          return page;
        } } as unknown as Parameters<typeof endTenantChains>[0];
      expect(await endTenantChains(counting, tenant, new Set(["a".repeat(64)]))).toBeNull();
      return rowsRead;
    });
    expect(read).toBe(END_CHAINS_SCAN_ROWS + END_CHAINS_LOOKAHEAD);
  });
});
