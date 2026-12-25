import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WORKSPACE_ALERT_MANY, WORKSPACE_ALERT_ONE, WORKSPACE_ALERT_TITLE } from "../src/apns";
import { tenantStub } from "../src/tenant-data";
import { trustedTaskPut } from "./authenticated-fixtures";
import { contentKeys, ecdh, encodeWorkspacePushPayload, encryptPayload, isMinimalPushPayload } from "../src/web-push-payload";
import { pushTiming, sendPending, WORKSPACE_KINDS, type WorkspaceKind } from "../src/workspace-push";
import {
  admin,
  asSession,
  bindings,
  callWith,
  joinHelper,
  linkedOwner,
  plantRequest,
  setFlags,
  setupShop,
  shopTask,
  stubLine,
  type Shop,
} from "./people-fixtures";

// Push notifications for the workspace's own events (item 349; docs/pilot-api.md, "Workspace notifications";
// docs/remote-access.md, RT-11), through the real Worker and objects in workerd. A signed-in owner and each helper register
// their own device from their own shop session; an approval asked, a first-week question, a job that failed or a routine
// that stopped adds to the workspace's count; and the object's alarm sends one push per burst, carrying a fixed sentence
// and a count and nothing else. Every key here is made for the test and the push services are a stand-in on the global
// fetch: nothing leaves workerd.

const encoder = new TextEncoder();
const APPLE = "https://web.push.apple.com/QGuQyavXutnMH8iVgwGGgVwKbd5Wfa1DXQWCeQGAkdaBJgJ1wUtklzp9KgAoWwPbIaHRdQ0v7gkTSDN";
const GOOGLE = "https://fcm.googleapis.com/fcm/send/dpH5lCsTSSM:APA91bHqjZxM0VImWWqDRN7U0a3AycjUf4O-byuxb_wJsKRaKvV";
const TEAM = "TEAM349TST";
const TOPIC = "xyz.manut.ios";
/// Quiet hours that never hold (equal start and end mean none, `@manut/notify-rules`), so a test's push goes whatever the
/// hour in Bangkok.
const NEVER_QUIET = { start: "00:00", end: "00:00" };

type Sent = { url: string; headers: Headers; body: Uint8Array };
type Browser = { endpoint: string; p256dh: string; auth: string; privateKey: CryptoKey; publicKey: Uint8Array; authBytes: Uint8Array };
type Headers0 = { authorization: string };

let sent: Sent[] = [];
let answer: (url: string) => number | "throw" = () => 201;

function base64url(bytes: ArrayBuffer | Uint8Array): string {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

beforeEach(async () => {
  expect((await setFlags({ officeInbound: true, officeCloud: true, officeExternalWrites: true })).status).toBe(200);
  sent = [];
  answer = () => 201;
  pushTiming.coalesceMs = 0;
  let line: typeof fetch = fetch;
  stubLine((impl) => {
    line = impl;
  });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const host = new URL(request.url).hostname;
    if (!["web.push.apple.com", "fcm.googleapis.com", "api.push.apple.com", "api.sandbox.push.apple.com"].includes(host)) {
      return line(request);
    }
    sent.push({ url: request.url, headers: request.headers, body: new Uint8Array(await request.arrayBuffer()) });
    const status = answer(request.url);
    if (status === "throw") throw new Error("push service unreachable");
    return new Response(null, { status });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  pushTiming.coalesceMs = 60_000;
});

/// A browser's push subscription: its address and the keys a payload is sealed for, with the private half kept to open it.
async function browser(endpoint = APPLE): Promise<Browser> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const publicKey = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  const authBytes = crypto.getRandomValues(new Uint8Array(16));
  return { endpoint, p256dh: base64url(publicKey), auth: base64url(authBytes), privateKey: pair.privateKey, publicKey, authBytes };
}

/// Opens one `aes128gcm` push body as the browser does (RFC 8291), and answers its plaintext.
async function open(body: Uint8Array, to: Browser): Promise<string> {
  const salt = body.slice(0, 16);
  expect(new DataView(body.buffer, body.byteOffset).getUint32(16)).toBe(4096);
  expect(body[20]).toBe(65);
  const asPublic = body.slice(21, 86);
  const sender = await crypto.subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits(ecdh(sender), to.privateKey, 256));
  const { cek, nonce } = await contentKeys(shared, to.authBytes, to.publicKey, asPublic, salt);
  const key = await crypto.subtle.importKey("raw", cek as Uint8Array<ArrayBuffer>, "AES-GCM", false, ["decrypt"]);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce as Uint8Array<ArrayBuffer> }, key,
    body.slice(86)));
  expect(plain[plain.length - 1]).toBe(2);
  return new TextDecoder().decode(plain.slice(0, -1));
}

/// A throwaway Web Push key pair, in the form the Wrangler secrets hold it.
async function webPushSettings(): Promise<Record<string, string>> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
  return { WEB_PUSH_PUBLIC_KEY: base64url((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer),
    WEB_PUSH_PRIVATE_KEY: jwk.d! };
}

/// A throwaway APNs key as its `.p8` holds it, with a key id of the test's own.
async function apnsSettings(): Promise<Record<string, string>> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const body = new Uint8Array((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer);
  const lines = btoa(String.fromCharCode(...body)).match(/.{1,64}/g)!.join("\n");
  const keyId = `K${crypto.randomUUID().replaceAll("-", "").slice(0, 9).toUpperCase()}`;
  return { APNS_ENABLED: "1", APNS_KEY: `-----BEGIN PRIVATE KEY-----\n${lines}\n-----END PRIVATE KEY-----\n`, APNS_KEY_ID: keyId,
    APNS_TEAM_ID: TEAM, APNS_TOPIC: TOPIC };
}

function setEnv(stub: DurableObjectStub, values: Record<string, string>): Promise<void> {
  return runInDurableObject(stub, (instance) => {
    const object = instance as unknown as { env: Record<string, unknown> };
    object.env = { ...object.env, ...values };
  });
}

/// The workspace's object, and the APNs key's signer when APNs is on, given these settings, as one deploy gives them all.
async function turnOn(shop: Shop, values: Record<string, string>): Promise<void> {
  await setEnv(tenantStub(bindings, shop.tenant), values);
  if (values.APNS_KEY_ID) {
    await setEnv(bindings.APNS_TOKEN.get(bindings.APNS_TOKEN.idFromName(`apns:${values.APNS_KEY_ID}`)), values);
  }
}

function deviceToken(): string {
  return [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

type Read = { on: boolean; quietHours: { start: string; end: string }; timeZone: string; device: { web: boolean; apns: boolean };
  available: { webPush: string | null; apns: string }; kinds: string[]; error?: string };

function register(headers: Headers0, body: Record<string, unknown>) {
  return asSession<Read>(headers, "POST", "/v1/notify/device", body);
}

function webOf(b: Browser) {
  return { endpoint: b.endpoint, p256dh: b.p256dh, auth: b.auth };
}

function prefs(headers: Headers0, body: Record<string, unknown>) {
  return asSession<Read>(headers, "PUT", "/v1/notify/prefs", body);
}

/// An event straight to the workspace's object, as a task object sends one.
async function event(shop: Shop, kind: WorkspaceKind): Promise<void> {
  const response = await tenantStub(bindings, shop.tenant).fetch("https://tenant/notify/event", { method: "POST",
    headers: { "content-type": "application/json", "x-notify": "1" }, body: JSON.stringify({ tenant: shop.tenant, kind }) });
  expect(response.status).toBe(200);
}

/// The workspace's alarm, run now.
async function alarm(shop: Shop): Promise<void> {
  await runDurableObjectAlarm(tenantStub(bindings, shop.tenant));
}

async function storedKeys(shop: Shop, prefix: string): Promise<string[]> {
  return runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) =>
    [...(await state.storage.list({ prefix })).keys()]);
}

/// A shop with its owner and one helper, each with a browser registered and quiet hours that never hold, and Web Push on.
async function workspace() {
  const shop = await setupShop();
  const owner = await linkedOwner(shop);
  const helper = await joinHelper(shop);
  const ownerBrowser = await browser(APPLE);
  const helperBrowser = await browser(GOOGLE);
  await turnOn(shop, await webPushSettings());
  expect((await register(owner.headers, { web: webOf(ownerBrowser) })).status).toBe(200);
  expect((await register(helper.headers, { web: webOf(helperBrowser) })).status).toBe(200);
  expect((await prefs(owner.headers, { on: true, quietHours: NEVER_QUIET })).status).toBe(200);
  expect((await prefs(helper.headers, { on: true, quietHours: NEVER_QUIET })).status).toBe(200);
  return { shop, owner, helper, ownerBrowser, helperBrowser };
}

describe("registering a device", () => {
  it("keeps each person's own device under their own session, and says what this deploy can send", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const helper = await joinHelper(shop);
    const keys = await webPushSettings();
    const before = await asSession<Read>(owner.headers, "GET", "/v1/notify");
    expect(before.status).toBe(200);
    expect(before.body).toMatchObject({ on: true, quietHours: { start: "22:00", end: "08:00" }, timeZone: "Asia/Bangkok",
      device: { web: false, apns: false }, kinds: [...WORKSPACE_KINDS] });
    const b = await browser();
    const made = await register(owner.headers, { web: webOf(b), apns: { token: deviceToken(), env: "sandbox" } });
    expect(made.status).toBe(200);
    expect(made.body.device).toEqual({ web: true, apns: true });
    // The helper's own read sees none of the owner's device, and hears only of approvals.
    const theirs = await asSession<Read>(helper.headers, "GET", "/v1/notify");
    expect(theirs.body.device).toEqual({ web: false, apns: false });
    expect(theirs.body.kinds).toEqual(["approval"]);
    // The key is offered once it is configured, from the Worker's own settings.
    expect(before.body.available).toEqual({ webPush: null, apns: "off" });
    const configured = await callWith({ ...bindings, ...keys } as typeof bindings, "/v1/notify", { headers: owner.headers });
    expect(configured.body.available).toEqual({ webPush: keys.WEB_PUSH_PUBLIC_KEY, apns: "off" });
    // Removing one part keeps the other; removing the device forgets it.
    expect((await register(owner.headers, { apns: null })).body.device).toEqual({ web: true, apns: false });
    expect((await asSession(owner.headers, "POST", "/v1/notify/device/remove", {})).status).toBe(200);
    expect((await asSession<Read>(owner.headers, "GET", "/v1/notify")).body.device).toEqual({ web: false, apns: false });
  });

  it("refuses an address off the push services, keys of the wrong shape, other fields and the shop's own session", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const b = await browser();
    for (const body of [
      { web: { ...webOf(b), endpoint: "https://evil.example/push" } },
      { web: { ...webOf(b), p256dh: b.p256dh.slice(1) } },
      { web: { ...webOf(b), auth: "short" } },
      { web: { ...webOf(b), extra: 1 } },
      { apns: { token: "XYZ", env: "sandbox" } },
      { apns: { token: deviceToken(), env: "staging" } },
      { role: "owner", web: webOf(b) },
      {},
    ]) {
      expect((await register(owner.headers, body)).status).toBe(400);
    }
    expect((await prefs(owner.headers, { on: "yes" })).status).toBe(400);
    expect((await prefs(owner.headers, { on: true, quietHours: { start: "25:00", end: "08:00" } })).status).toBe(400);
    expect((await prefs(owner.headers, { on: true, person: "owner:someone-else" })).status).toBe(400);
    expect((await asSession(owner.headers, "GET", "/v1/notify?shop=other")).status).toBe(400);
    expect((await asSession(owner.headers, "POST", "/v1/notify")).status).toBe(405);
    // A person's own sign-in is not a shop session: it has nothing to register under.
    expect((await asSession(owner.person.headers, "GET", "/v1/notify")).status).toBe(403);
    expect((await asSession({ authorization: "Bearer nope" }, "GET", "/v1/notify")).status).toBe(401);
  });

  it("forgets a device when its session signs out, and a helper's when the owner removes them", async () => {
    const { shop, owner, helper } = await workspace();
    expect(await storedKeys(shop, "wpush:dev:")).toHaveLength(2);
    const ended = await asSession(owner.headers, "POST", "/v1/shops/session/end", {});
    expect(ended.status).toBe(200);
    expect(await storedKeys(shop, "wpush:dev:")).toHaveLength(1);
    const gone = await admin("POST", "/v1/admin/people/remove", { tenant: shop.tenant, helperId: helper.id });
    expect(gone.status).toBe(200);
    expect(await storedKeys(shop, "wpush:dev:")).toHaveLength(0);
    // And a burst after it sends nothing to either.
    await event(shop, "approval");
    await alarm(shop);
    expect(sent).toHaveLength(0);
  });
});

describe("what is sent", () => {
  it("sends the owner and the helper one sealed push for an approval asked, carrying the marker and the count alone", async () => {
    const { shop, ownerBrowser, helperBrowser } = await workspace();
    const taskId = await shopTask(shop.tenant);
    await plantRequest(shop.tenant, taskId, "reply");
    expect(await storedKeys(shop, "wpush:pending:")).toHaveLength(1);
    await alarm(shop);
    expect(sent.map((s) => s.url).sort()).toEqual([APPLE, GOOGLE].sort());
    for (const push of sent) {
      expect(push.headers.get("content-encoding")).toBe("aes128gcm");
      expect(push.headers.get("topic")).toBe("manut-workspace");
      expect(push.headers.get("authorization")).toMatch(/^vapid t=/);
      const to = push.url === APPLE ? ownerBrowser : helperBrowser;
      expect(JSON.parse(await open(push.body, to))).toEqual({ v: 1, k: "workspace", n: 1 });
    }
    expect(await storedKeys(shop, "wpush:pending:")).toHaveLength(0);
  });

  it("carries nothing of any kind's content: the same fixed shape for every kind, and never the shop's name or a word", async () => {
    const { shop, ownerBrowser } = await workspace();
    for (const kind of WORKSPACE_KINDS) {
      sent = [];
      await event(shop, kind);
      await alarm(shop);
      const mine = sent.filter((s) => s.url === APPLE);
      expect(mine).toHaveLength(1);
      const plain = await open(mine[0]!.body, ownerBrowser);
      expect(plain).toBe('{"v":1,"k":"workspace","n":1}');
      expect(plain).not.toContain(shop.name);
      expect(plain).not.toContain(kind);
      // The push service sees only sealed bytes: not even the marker.
      expect(new TextDecoder().decode(mine[0]!.body)).not.toContain("workspace");
    }
  });

  it("tells a helper of approvals alone: a question, a failed job or a stopped routine reaches the owner only", async () => {
    const { shop, helperBrowser, ownerBrowser } = await workspace();
    for (const kind of ["question", "job_failed", "routine_stopped"] as const) await event(shop, kind);
    await alarm(shop);
    expect(sent.map((s) => s.url)).toEqual([APPLE]);
    expect(JSON.parse(await open(sent[0]!.body, ownerBrowser)).n).toBe(3);
    sent = [];
    await event(shop, "approval");
    await event(shop, "job_failed");
    await alarm(shop);
    const helperPush = sent.find((s) => s.url === GOOGLE)!;
    expect(JSON.parse(await open(helperPush.body, helperBrowser)).n).toBe(1);
    expect(JSON.parse(await open(sent.find((s) => s.url === APPLE)!.body, ownerBrowser)).n).toBe(2);
  });

  it("gathers a burst into one push saying how many, and caps the count at 99", async () => {
    const { shop, ownerBrowser } = await workspace();
    pushTiming.coalesceMs = 60_000;
    for (let i = 0; i < 5; i += 1) await event(shop, "approval");
    // Not yet: the burst is still gathering.
    await alarm(shop);
    expect(sent).toHaveLength(0);
    pushTiming.coalesceMs = 0;
    await alarm(shop);
    expect(sent.filter((s) => s.url === APPLE)).toHaveLength(1);
    expect(JSON.parse(await open(sent.find((s) => s.url === APPLE)!.body, ownerBrowser)).n).toBe(5);
    sent = [];
    for (let i = 0; i < 120; i += 1) await event(shop, "approval");
    await alarm(shop);
    expect(JSON.parse(await open(sent.find((s) => s.url === APPLE)!.body, ownerBrowser)).n).toBe(99);
  });

  it("sends the phone a fixed alert of localization keys and the count, opening the waiting asks", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const token = deviceToken();
    const apns = await apnsSettings();
    await turnOn(shop, apns);
    expect((await register(owner.headers, { apns: { token, env: "sandbox" } })).status).toBe(200);
    const read = await callWith({ ...bindings, ...apns } as typeof bindings, "/v1/notify", { headers: owner.headers });
    expect(read.body.available).toEqual({ webPush: null, apns: "on" });
    await prefs(owner.headers, { on: true, quietHours: NEVER_QUIET });
    await event(shop, "routine_stopped");
    await alarm(shop);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe(`https://api.sandbox.push.apple.com/3/device/${token}`);
    expect(sent[0]!.headers.get("apns-collapse-id")).toBe("manut-workspace");
    expect(sent[0]!.headers.get("apns-push-type")).toBe("alert");
    expect(JSON.parse(new TextDecoder().decode(sent[0]!.body))).toEqual({
      aps: { alert: { "title-loc-key": WORKSPACE_ALERT_TITLE, "loc-key": WORKSPACE_ALERT_ONE }, sound: "default",
        "thread-id": "manut-workspace" },
      manut: { v: 1, open: "needs" },
    });
    sent = [];
    await event(shop, "question");
    await event(shop, "job_failed");
    await alarm(shop);
    expect(JSON.parse(new TextDecoder().decode(sent[0]!.body)).aps.alert).toEqual(
      { "title-loc-key": WORKSPACE_ALERT_TITLE, "loc-key": WORKSPACE_ALERT_MANY, "loc-args": ["2"] });
  });
});

describe("the person's settings and quiet hours", () => {
  it("sends nothing to a person who turned them off, and again once they turn them on", async () => {
    const { shop, owner } = await workspace();
    const off = await prefs(owner.headers, { on: false });
    expect(off.body.on).toBe(false);
    // Turning off keeps the quiet hours chosen.
    expect(off.body.quietHours).toEqual(NEVER_QUIET);
    await event(shop, "approval");
    await alarm(shop);
    expect(sent.map((s) => s.url)).toEqual([GOOGLE]);
    sent = [];
    await prefs(owner.headers, { on: true });
    await event(shop, "approval");
    await alarm(shop);
    expect(sent.map((s) => s.url).sort()).toEqual([APPLE, GOOGLE].sort());
  });

  it("sends nothing during the person's quiet hours, and keeps nothing for later", async () => {
    const { shop, owner } = await workspace();
    const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Asia/Bangkok" })
      .format(Date.now()));
    const clock = (h: number) => `${String((h + 24) % 24).padStart(2, "0")}:00`;
    await prefs(owner.headers, { on: true, quietHours: { start: clock(hour - 1), end: clock(hour + 2) } });
    await event(shop, "approval");
    await alarm(shop);
    expect(sent.map((s) => s.url)).toEqual([GOOGLE]);
    expect(await storedKeys(shop, "wpush:pending:")).toHaveLength(0);
  });
});

describe("a burst that is gathering", () => {
  it("keeps its alarm when more events arrive, so a steady trickle never postpones the push", async () => {
    const { shop } = await workspace();
    const alarmAt = () => runInDurableObject(tenantStub(bindings, shop.tenant), (_i, state) => state.storage.getAlarm());
    await event(shop, "approval");
    const first = await alarmAt();
    expect(first).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await event(shop, "question");
    expect(await alarmAt()).toBe(first);
  });
});

describe("a send that waits on the network", () => {
  /// `sendPending` run on the workspace's own storage with `fetchImpl` and `clock`, as the alarm runs it.
  function sendWith(shop: Shop, fetchImpl: typeof fetch, clock: () => number): Promise<void> {
    return runInDurableObject(tenantStub(bindings, shop.tenant), async (instance, state) => {
      const env = (instance as unknown as { env: Parameters<typeof sendPending>[1] }).env;
      await sendPending(state.storage, env, Date.now(), fetchImpl, clock);
    });
  }

  it("does not send to a device whose registration went while an earlier one was being sent to", async () => {
    const { shop } = await workspace();
    await event(shop, "approval");
    const urls: string[] = [];
    await runInDurableObject(tenantStub(bindings, shop.tenant), async (instance, state) => {
      const env = (instance as unknown as { env: Parameters<typeof sendPending>[1] }).env;
      const fetchImpl = (async (input: RequestInfo | URL) => {
        urls.push(new Request(input).url);
        // The owner removes the other person's device while this request is out.
        for (const [key, registration] of [...state.storage.kv.list<{ web?: { endpoint: string } }>({ prefix: "wpush:dev:" })]) {
          if (registration.web?.endpoint !== urls[0]) state.storage.kv.delete(key);
        }
        return new Response(null, { status: 201 });
      }) as typeof fetch;
      await sendPending(state.storage, env, Date.now(), fetchImpl);
    });
    expect(urls).toHaveLength(1);
  });

  it("does not send to a Web Push address a device dropped while an earlier one was being sent to", async () => {
    const { shop } = await workspace();
    await event(shop, "approval");
    const urls: string[] = [];
    await runInDurableObject(tenantStub(bindings, shop.tenant), async (instance, state) => {
      const env = (instance as unknown as { env: Parameters<typeof sendPending>[1] }).env;
      const fetchImpl = (async (input: RequestInfo | URL) => {
        urls.push(new Request(input).url);
        // The other person's device turns off only its Web Push; the registration itself stays.
        for (const [key, registration] of [...state.storage.kv.list<{ web?: { endpoint: string } }>({ prefix: "wpush:dev:" })]) {
          if (registration.web?.endpoint !== urls[0]) {
            const { web: _dropped, ...rest } = registration;
            state.storage.kv.put(key, rest);
          }
        }
        return new Response(null, { status: 201 });
      }) as typeof fetch;
      await sendPending(state.storage, env, Date.now(), fetchImpl);
    });
    expect(urls).toHaveLength(1);
  });

  it("checks quiet hours at the moment of each send, not at the moment the alarm began", async () => {
    const { shop, owner, helper } = await workspace();
    const quiet = { start: "22:00", end: "08:00" };
    await prefs(owner.headers, { on: true, quietHours: quiet });
    await prefs(helper.headers, { on: true, quietHours: quiet });
    await event(shop, "approval");
    // Bangkok is UTC+7: noon is outside quiet hours and 23:00 inside, on the same day.
    const dayStart = Math.floor((Date.now() + 7 * 3_600_000) / 86_400_000) * 86_400_000 - 7 * 3_600_000;
    const times = [dayStart + 12 * 3_600_000, dayStart + 23 * 3_600_000];
    let asked = 0;
    const urls: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      urls.push(new Request(input).url);
      return new Response(null, { status: 201 });
    }) as typeof fetch;
    await sendWith(shop, fetchImpl, () => times[Math.min(asked++, 1)]!);
    expect(urls).toHaveLength(1);
  });
});

describe("switches and failures", () => {
  it("sends nothing and fails nothing with no push key and APNs off, and the event's own write stands", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    expect((await register(owner.headers, { web: webOf(await browser()) })).status).toBe(200);
    await prefs(owner.headers, { on: true, quietHours: NEVER_QUIET });
    const taskId = await shopTask(shop.tenant);
    const requestId = await plantRequest(shop.tenant, taskId, "reply");
    await alarm(shop);
    expect(sent).toHaveLength(0);
    expect(await storedKeys(shop, "wpush:pending:")).toHaveLength(0);
    const listed = await asSession<{ approvals: { record: { request: { id: string } } }[] }>(owner.headers, "GET",
      "/v1/approvals?state=open");
    expect(listed.body.approvals.map((a) => a.record.request.id)).toContain(requestId);
  });

  it("never fails the event when the push service is down, and does not send the burst twice", async () => {
    const { shop, owner } = await workspace();
    answer = () => "throw";
    const taskId = await shopTask(shop.tenant);
    const requestId = await plantRequest(shop.tenant, taskId, "message");
    await alarm(shop);
    expect(sent).toHaveLength(2);
    sent = [];
    await alarm(shop);
    expect(sent).toHaveLength(0);
    // Both registrations are kept: a failure is not a gone subscription.
    expect(await storedKeys(shop, "wpush:dev:")).toHaveLength(2);
    const listed = await asSession<{ approvals: { record: { request: { id: string } } }[] }>(owner.headers, "GET",
      "/v1/approvals?state=open");
    expect(listed.body.approvals.map((a) => a.record.request.id)).toContain(requestId);
  });

  it("forgets an address the push service says is gone (410), and a token APNs says is gone, keeping the rest", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const token = deviceToken();
    await turnOn(shop, { ...(await webPushSettings()), ...(await apnsSettings()) });
    await register(owner.headers, { web: webOf(await browser(APPLE)), apns: { token, env: "production" } });
    await prefs(owner.headers, { on: true, quietHours: NEVER_QUIET });
    answer = (url) => (url === APPLE ? 410 : 200);
    await event(shop, "approval");
    await alarm(shop);
    expect(sent).toHaveLength(2);
    expect((await asSession<Read>(owner.headers, "GET", "/v1/notify")).body.device).toEqual({ web: false, apns: true });
    answer = () => 410;
    await event(shop, "approval");
    await alarm(shop);
    expect((await asSession<Read>(owner.headers, "GET", "/v1/notify")).body.device).toEqual({ web: false, apns: false });
  });

  it("refuses an event or a registration without the Worker's header, and an event of a kind it does not know", async () => {
    const shop = await setupShop();
    const stub = tenantStub(bindings, shop.tenant);
    const bare = await stub.fetch("https://tenant/notify/event", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ tenant: shop.tenant, kind: "approval" }) });
    expect(bare.status).toBe(403);
    const odd = await stub.fetch("https://tenant/notify/event", { method: "POST",
      headers: { "content-type": "application/json", "x-notify": "1" }, body: JSON.stringify({ tenant: shop.tenant, kind: "sale" }) });
    expect(odd.status).toBe(400);
  });
});

describe("the sealed payload (RFC 8291)", () => {
  it("opens with the browser's own key, and with no other", async () => {
    const to = await browser();
    const other = await browser();
    const sealed = (await encryptPayload(to, encoder.encode('{"v":1,"k":"workspace","n":7}')))!;
    expect(await open(sealed, to)).toBe('{"v":1,"k":"workspace","n":7}');
    await expect(open(sealed, { ...other, publicKey: to.publicKey, authBytes: to.authBytes })).rejects.toThrow();
    expect(await encryptPayload({ p256dh: "x", auth: to.auth }, encoder.encode("{}"))).toBeNull();
  });

  it("refuses any non-minimal Web Push payload carrying customer text, approval content, URLs, or extra fields (#1127)", async () => {
    const to = await browser();
    // Empty nudge and exact minimal workspace count payload succeed.
    const emptySealed = await encryptPayload(to, new Uint8Array(0));
    expect(emptySealed).not.toBeNull();
    expect(await open(emptySealed!, to)).toBe("");
    expect(isMinimalPushPayload(encodeWorkspacePushPayload(Number.NaN))).toBe(true);
    expect(isMinimalPushPayload(encodeWorkspacePushPayload(Number.POSITIVE_INFINITY))).toBe(true);

    // Every non-minimal payload must be refused at the encryption boundary so private content never leaves in a push.
    for (const bad of [
      '{"v":1,"k":"workspace","n":1,"text":"Customer message"}',
      '{"v":1,"k":"workspace","n":1,"shop":"Northlight Studio"}',
      '{"v":1,"k":"workspace","n":1,"url":"/approve/secret-token"}',
      '{"v":1,"k":"workspace","n":"private text","n":1}',
      '{ "v": 1, "k": "workspace", "n": 1 }',
      '{"v":1,"k":"workspace","n":0}',
      '{"v":1,"k":"workspace","n":100}',
      '{"v":2,"k":"workspace","n":1}',
      '{"v":1,"k":"approval","n":1}',
      "Send refund of 500 THB to customer",
      "{}",
    ]) {
      expect(await encryptPayload(to, encoder.encode(bad)), bad).toBeNull();
    }
  });
});

describe("where events come from", () => {
  let next = 0;
  const fresh = () => `workspace-push-events:${next++}:${crypto.randomUUID()}`;

  function routines(tenant: string, path: string, body: Record<string, unknown>) {
    return tenantStub(bindings, tenant).fetch(`https://tenant${path}`, { method: "POST",
      headers: { "content-type": "application/json", "x-routines": "1" }, body: JSON.stringify({ tenant, ...body }) });
  }

  async function pending(tenant: string): Promise<Record<string, number> | undefined> {
    return runInDurableObject(tenantStub(bindings, tenant), (_instance, state) =>
      state.storage.kv.get<{ kinds: Record<string, number> }>(`wpush:pending:${encodeURIComponent(tenant)}`)?.kinds);
  }

  const routine = { id: "rt-push", name: "Daily brief", action: "brief", asksFirst: false, trigger: { kind: "daily", at: "08:00" },
    timeZone: "Asia/Bangkok", member: "pim", paused: false, createdAt: new Date().toISOString() };

  it("counts new first-week questions, a run that came too late and a routine's job that failed, and not the owner's pause", async () => {
    const tenant = fresh();
    const applied = await routines(tenant, "/routines/template", { template: "cafe", members: ["pim"], routines: [routine],
      questions: [{ id: "q1", text: "What time do you open?" }, { id: "q2", text: "Do you deliver?" }] });
    expect(applied.status).toBe(200);
    expect(await pending(tenant)).toEqual({ question: 1 });
    const now = Date.now();
    const missed = await routines(tenant, "/routines/claim", { routineId: routine.id, instant: now, late: true, gate: null, nowMs: now });
    expect(await missed.json()).toMatchObject({ outcome: "settled", run: { status: "missed" } });
    expect(await pending(tenant)).toEqual({ question: 1, routine_stopped: 1 });
    const claimed = await routines(tenant, "/routines/claim", { routineId: routine.id, instant: now + 1000, late: false, gate: null,
      nowMs: now });
    expect(await claimed.json()).toMatchObject({ outcome: "claimed" });
    const failed = await routines(tenant, "/routines/finish", { routineId: routine.id, instant: now + 1000, status: "failed",
      reason: "model_down", nowMs: now });
    expect(failed.status).toBe(200);
    expect(await pending(tenant)).toEqual({ question: 1, routine_stopped: 1, job_failed: 1 });
    // A retried finish is answered with the same failed run and is not a second failure.
    const retried = await routines(tenant, "/routines/finish", { routineId: routine.id, instant: now + 1000, status: "failed",
      reason: "model_down", nowMs: now });
    expect(retried.status).toBe(200);
    expect(await pending(tenant)).toEqual({ question: 1, routine_stopped: 1, job_failed: 1 });
    // The owner's own pause is a choice, not news.
    expect((await routines(tenant, "/routines/pause", { routineId: routine.id })).status).toBe(200);
    await (await routines(tenant, "/routines/claim", { routineId: routine.id, instant: now + 2000, late: false, gate: null,
      nowMs: now })).body?.cancel();
    expect(await pending(tenant)).toEqual({ question: 1, routine_stopped: 1, job_failed: 1 });
  });

  it("counts the first-week questions a new shop is made with, and none from a shop made without a template", async () => {
    const make = (tenant: string, setup: Record<string, unknown> | null) => tenantStub(bindings, tenant).fetch("https://tenant/pilot/shop",
      { method: "POST", headers: { "content-type": "application/json", "x-pilot": "1" },
        body: JSON.stringify({ tenant, name: "Northlight Studio", ownerName: "Fon", taskId: `pilot-task-${crypto.randomUUID()}`,
          ...(setup ? { template: "cafe", setup } : {}) }) });
    const withQuestions = fresh();
    expect((await make(withQuestions, { template: "cafe", members: ["pim"], routines: [routine],
      questions: [{ id: "q1", text: "What time do you open?" }] })).status).toBe(200);
    expect(await pending(withQuestions)).toEqual({ question: 1 });
    const plain = fresh();
    expect((await make(plain, null)).status).toBe(200);
    expect(await pending(plain)).toBeUndefined();
  });

  it("does not call an individually paused member's skipped run a stopped routine", async () => {
    const tenant = fresh();
    await (await routines(tenant, "/routines/template", { template: "cafe", members: ["pim"], routines: [routine],
      questions: [{ id: "q1", text: "What time do you open?" }] })).body?.cancel();
    const paused = await routines(tenant, "/routines/team/member", { member: "pim", paused: true, nowMs: Date.now() });
    expect(paused.status).toBe(200);
    const now = Date.now();
    const skipped = await routines(tenant, "/routines/claim", { routineId: routine.id, instant: now, late: false, gate: null, nowMs: now });
    expect(await skipped.json()).toMatchObject({ outcome: "settled", run: { status: "skipped", reason: "member_paused" } });
    expect(await pending(tenant)).toEqual({ question: 1 });
  });

  it("counts an approval once when its index write is repeated", async () => {
    const tenant = fresh();
    const asked = (requestId: string) => tenantStub(bindings, tenant).fetch("https://tenant/approvals/asked", { method: "POST",
      headers: { "content-type": "application/json", "x-approvals": "1" },
      body: JSON.stringify({ tenant, requestId, taskId: "task-349-retry" }) });
    expect(await (await asked("req-349-a")).json()).toEqual({ indexed: true, created: true, asker: null });
    expect(await (await asked("req-349-a")).json()).toEqual({ indexed: true, created: false, asker: null });
    expect(await pending(tenant)).toEqual({ approval: 1 });
    await (await asked("req-349-b")).body?.cancel();
    expect(await pending(tenant)).toEqual({ approval: 2 });
  });

  it("counts a task that fails, once, from the task object itself", async () => {
    const shop = await setupShop();
    const taskId = await shopTask(shop.tenant);
    const put = async (state: string) => {
      const response = await trustedTaskPut(taskId, { id: taskId, title: "Owner's requests", objective: "Wait for the owner",
        state, location: "cloud", funding: "cloudBYOK", criteria: [], updatedAt: new Date().toISOString() }, shop.tenant);
      expect(response.status).toBe(200);
      await response.body?.cancel();
    };
    const before = (await pending(shop.tenant))?.job_failed ?? 0;
    await put("queued");
    await put("failed");
    await vi.waitFor(async () => expect((await pending(shop.tenant))?.job_failed).toBe(before + 1));
    // Failed again from failed is no new failure.
    await put("failed");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect((await pending(shop.tenant))?.job_failed).toBe(before + 1);
  });
});
