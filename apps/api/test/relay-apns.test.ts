import { createExecutionContext, env, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_APNS_TOKEN as CHANNEL_MAX, MIN_APNS_TOKEN as CHANNEL_MIN, apnsTokenOk } from "../../../packages/remote-channel/src/push";
import { PUSH_TITLE } from "../../web/src/app/swPush";
import {
  APNS_ALERT_TITLE, APNS_ORIGINS, MAX_APNS_TOKEN, MIN_APNS_TOKEN, RENEW_AFTER_SECONDS, apnsDeviceToken, liveActivityRequest, reuseToken,
} from "../src/apns";
import worker, { type Env } from "../src/index";
import { sourceWorker } from "./source-worker";

/// Push to the iPhone app (item 241, src/apns.ts and src/apns-token-object.ts; docs/relay-protocol-v1.md, `pushToken` and
/// `push`): the Mac gives one of its own devices an APNs device token with its environment, and the relay wakes it with an
/// alert that says only "Your Mac needs you", under a provider token one object signs for each key. Every key here is made
/// for the test, and APNs is a stand-in on the global fetch: nothing leaves workerd, which could not reach Apple anyway,
/// since it speaks HTTP/1.1 alone (docs/decisions/241-iphone-push.md, the spike).

const bindings = env as unknown as Env;
const encoder = new TextEncoder();
const TEAM = "TEAM241TST";
const TOPIC = "xyz.manut.ios";
const ALERT = { aps: { alert: { title: "Your Mac needs you" }, sound: "default" } };
const WEB = "https://web.push.apple.com/QGuQyavXutnMH8iVgwGGgVwKbd5Wfa1DXQWCeQGAkdaBJgJ1wUtklzp9KgAoWwPbIaHRdQ0v7gkTSDN";

type Message = Record<string, unknown>;
type Received = Message | string | ArrayBuffer;
type Socket = { next(): Promise<Received>; send(value: Message | string): void; closed: Promise<{ code: number }> };
type Device = { device: string; token: string; tokenHash: string };
type StoredDevice = { tokenHash: string; webPush?: string; pushToken?: string; pushEnv?: string };
type Stored = { devices?: Record<string, StoredDevice>; pushes?: { hour: number; count: number } };
/// A made-up APNs key: its `.p8` text, the id it goes by, and its public half to check signatures with.
type ApnsKey = { pem: string; keyId: string; verifier: CryptoKey };

afterEach(() => {
  vi.restoreAllMocks();
});

function base64url(bytes: ArrayBuffer | Uint8Array): string {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function unbase64url(text: string): Uint8Array {
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/// A device token as the app would hand it over: 32 random bytes in lower-case hex.
function deviceToken(): string {
  return [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/// A throwaway P-256 key in the form Apple's `.p8` file holds it, a PEM of its PKCS #8 body.
async function apnsKey(keyId: string): Promise<ApnsKey> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const body = new Uint8Array((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer);
  const lines = btoa(String.fromCharCode(...body)).match(/.{1,64}/g)!.join("\n");
  return { pem: `-----BEGIN PRIVATE KEY-----\n${lines}\n-----END PRIVATE KEY-----\n`, keyId, verifier: pair.publicKey };
}

/// A throwaway Web Push key pair, in the form the relay-push tests set it.
async function webPushSettings(): Promise<Record<string, string>> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
  return { WEB_PUSH_PUBLIC_KEY: base64url((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer), WEB_PUSH_PRIVATE_KEY: jwk.d! };
}

function apnsSettings(key: ApnsKey): Record<string, string> {
  return { APNS_ENABLED: "1", APNS_KEY: key.pem, APNS_KEY_ID: key.keyId, APNS_TEAM_ID: TEAM, APNS_TOPIC: TOPIC };
}

async function freshHost() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const x963 = (await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer;
  const hostID = base64url(await crypto.subtle.digest("SHA-256", x963));
  const sign = async (message: string) =>
    base64url(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, encoder.encode(message)));
  return { hostID, key: base64url(x963), sign };
}

function wire(ws: WebSocket): Socket {
  const queue: Received[] = [];
  const waiting: ((value: Received) => void)[] = [];
  ws.addEventListener("message", (event) => {
    let value: Received = event.data as ArrayBuffer;
    if (typeof event.data === "string") {
      try {
        value = JSON.parse(event.data) as Message;
      } catch {
        value = event.data;
      }
    }
    const waiter = waiting.shift();
    if (waiter) waiter(value);
    else queue.push(value);
  });
  const closed = new Promise<{ code: number }>((resolve) => {
    ws.addEventListener("close", (event) => resolve({ code: event.code }), { once: true });
  });
  ws.binaryType = "arraybuffer";
  ws.accept();
  return {
    closed,
    next: () => (queue.length > 0 ? Promise.resolve(queue.shift()!) : new Promise((resolve) => waiting.push(resolve))),
    send: (value) => ws.send(typeof value === "string" ? value : JSON.stringify(value)),
  };
}

async function open(hostID: string): Promise<Socket> {
  const response = await sourceWorker.fetch(`https://relay.test/relay/v1/hosts/${hostID}/socket`, { headers: { upgrade: "websocket" } });
  expect(response.status).toBe(101);
  return wire(response.webSocket!);
}

function deviceID(index: number): string {
  return `00000000-0000-4000-8000-${index.toString(16).toUpperCase().padStart(12, "0")}`;
}

async function newDevice(index: number): Promise<Device> {
  const token = crypto.getRandomValues(new Uint8Array(32));
  return { device: deviceID(index), token: base64url(token), tokenHash: base64url(await crypto.subtle.digest("SHA-256", token)) };
}

function relayStub(hostID: string): DurableObjectStub {
  return bindings.RELAY.get(bindings.RELAY.idFromName(`relay:${hostID}`));
}

function signerStub(keyId: string): DurableObjectStub {
  return bindings.APNS_TOKEN.get(bindings.APNS_TOKEN.idFromName(`apns:${keyId}`));
}

function stored(hostID: string): Promise<Stored> {
  return runInDurableObject(relayStub(hostID), async (_instance, state) =>
    Object.fromEntries(await state.storage.get(["devices", "pushes"])) as Stored);
}

/// Sets one object's environment, as a deploy with these settings would.
function setEnv(stub: DurableObjectStub, values: Record<string, string>): Promise<void> {
  return runInDurableObject(stub, (instance) => {
    const object = instance as unknown as { env: Record<string, unknown> };
    object.env = { ...object.env, ...values };
  });
}

/// Gives the relay object and the key's signing object the APNs settings of `key`, as one deploy gives every object.
async function turnOn(hostID: string, key: ApnsKey, extra: Record<string, string> = {}): Promise<void> {
  await setEnv(relayStub(hostID), { ...apnsSettings(key), ...extra });
  await setEnv(signerStub(key.keyId), apnsSettings(key));
}

/// A Mac through its hello on a relay object of its own, with `devices` registered.
async function macWith(devices: Device[]) {
  const host = await freshHost();
  const mac = await open(host.hostID);
  const challenge = (await mac.next()) as Message;
  mac.send({ t: "hello", v: 1, key: host.key, sig: await host.sign(`gospark-relay-v1|host|${host.hostID}|${challenge.nonce as string}`) });
  expect(await mac.next()).toMatchObject({ t: "ready" });
  for (const { device, tokenHash } of devices) mac.send({ t: "device", v: 1, id: device, tokenHash });
  await vi.waitFor(async () => expect(Object.keys((await stored(host.hostID)).devices ?? {})).toEqual(devices.map((d) => d.device)));
  return { host, mac };
}

/// Gives `device` its APNs token and waits until the relay holds it.
async function giveToken(mac: Socket, hostID: string, device: string, token: string, environment: "sandbox" | "production" = "sandbox") {
  mac.send({ t: "pushToken", v: 1, id: device, token, env: environment });
  await vi.waitFor(async () => expect((await stored(hostID)).devices?.[device]).toMatchObject({ pushToken: token, pushEnv: environment }));
}

type Sent = { url: string; method: string; headers: Headers; body: string };

/// APNs, on the global fetch: each request is kept, and answered with the status `answer` gives it (a promise, so a test
/// can hold an answer back) and APNs's JSON reason. A 410 comes with no body, so nothing but storage stands between it and
/// the relay's handling of it.
function apnsStandIn(answer: (url: string) => number | Promise<number> = () => 200) {
  const sent: Sent[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    sent.push({ url: request.url, method: request.method, headers: request.headers, body: await request.text() });
    const status = await answer(request.url);
    const reasons: Record<number, string> = { 400: "BadDeviceToken", 403: "ExpiredProviderToken", 429: "TooManyRequests", 500: "InternalServerError" };
    return new Response(status === 200 || status === 410 ? null : JSON.stringify({ reason: reasons[status] ?? "Unknown" }), { status });
  });
  return sent;
}

/// The bearer token of one request, read and checked against the key that must have signed it: ES256, the key's id, the
/// team, signed within the last `withinSeconds`, and nothing else in it.
async function checkBearer(request: Sent, key: ApnsKey, withinSeconds = 5): Promise<{ jwt: string; iat: number }> {
  const match = /^bearer ([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(request.headers.get("authorization") ?? "");
  expect(match, request.headers.get("authorization") ?? "").not.toBeNull();
  const [, head, claims, signature] = match! as unknown as [string, string, string, string];
  expect(JSON.parse(new TextDecoder().decode(unbase64url(head)))).toEqual({ alg: "ES256", kid: key.keyId });
  const body = JSON.parse(new TextDecoder().decode(unbase64url(claims))) as { iss: string; iat: number };
  expect(Object.keys(body).sort()).toEqual(["iat", "iss"]);
  expect(body.iss).toBe(TEAM);
  expect(body.iat).toBeLessThanOrEqual(nowSeconds());
  expect(body.iat).toBeGreaterThan(nowSeconds() - withinSeconds);
  const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key.verifier, unbase64url(signature), encoder.encode(`${head}.${claims}`));
  expect(ok).toBe(true);
  return { jwt: `${head}.${claims}.${signature}`, iat: body.iat };
}

/// Moves the signing object's token back in time, as if it had been signed `ageSeconds` ago.
function ageToken(keyId: string, ageSeconds: number): Promise<void> {
  return runInDurableObject(signerStub(keyId), async (_instance, state) => {
    const held = (await state.storage.get<{ iat: number }>("token"))!;
    await state.storage.put("token", { ...held, iat: nowSeconds() - ageSeconds });
  });
}

async function health(values: Partial<Env>): Promise<Record<string, unknown>> {
  const context = createExecutionContext();
  const response = await worker.fetch(new Request("https://relay.test/v1/health", { headers: { "cf-connecting-ip": "192.0.2.78" } }),
    { ...bindings, ...values } as Env, context);
  await waitOnExecutionContext(context);
  expect(response.status).toBe(200);
  return (await response.json()) as Record<string, unknown>;
}

describe("the rules the relay shares", () => {
  it("takes device tokens by the same rule as the phone and the Mac", () => {
    expect([MIN_APNS_TOKEN, MAX_APNS_TOKEN]).toEqual([CHANNEL_MIN, CHANNEL_MAX]);
    const token = deviceToken();
    for (const value of [token, "0".repeat(64), "f".repeat(510), "a1".repeat(31), "0".repeat(512), `${token}0`, token.toUpperCase(),
      `${token.slice(2)}/x`, "", null, 7]) {
      expect(apnsDeviceToken(value), String(value)).toBe(apnsTokenOk(value));
    }
  });

  it("says in the alert exactly the words the web's notification says", () => {
    expect(APNS_ALERT_TITLE).toBe(PUSH_TITLE);
  });
});

describe("the health answer", () => {
  it("says apns is on only while the relay, the switch, the key, its ids and the topic are all there", async () => {
    const key = await apnsKey("HEALTH2410");
    const all = { RELAY_ENABLED: "1", ...apnsSettings(key) };
    expect((await health(all)).apns).toBe("on");
    for (const change of [{ RELAY_ENABLED: "0" }, { APNS_ENABLED: "0" }, { APNS_ENABLED: "1 " }, { APNS_KEY: "" }, { APNS_KEY: "not a key" },
      { APNS_KEY_ID: "short" }, { APNS_TEAM_ID: "team241tst" }, { APNS_TOPIC: "" }, { APNS_TOPIC: "manut" }, { APNS_TOPIC: "xyz.manut.ios/../x" }]) {
      expect((await health({ ...all, ...change })).apns, JSON.stringify(change)).toBe("off");
    }
    // The key never appears in it, nor its id or the team.
    const said = JSON.stringify(await health(all));
    for (const secret of [key.pem.split("\n")[1]!, key.keyId, TEAM]) expect(said).not.toContain(secret);
  });
});

describe("pushToken", () => {
  it("keeps the token and its environment beside the Mac's own device, takes them away with null, and goes with the device's revoke", async () => {
    const phone = await newDevice(101);
    const { host, mac } = await macWith([phone]);
    const token = deviceToken();
    await giveToken(mac, host.hostID, phone.device, token, "production");
    expect((await stored(host.hostID)).devices).toEqual({ [phone.device]: { tokenHash: phone.tokenHash, pushToken: token, pushEnv: "production" } });
    // The same token in the other environment replaces the environment.
    await giveToken(mac, host.hostID, phone.device, token, "sandbox");
    mac.send({ t: "pushToken", v: 1, id: phone.device, token: null });
    await vi.waitFor(async () => expect((await stored(host.hostID)).devices).toEqual({ [phone.device]: { tokenHash: phone.tokenHash } }));
    // GoSpark's own form of the removal names an environment too, which is read only beside a token.
    await giveToken(mac, host.hostID, phone.device, token);
    mac.send({ t: "pushToken", v: 1, id: phone.device, token: null, env: "sandbox" });
    await vi.waitFor(async () => expect((await stored(host.hostID)).devices).toEqual({ [phone.device]: { tokenHash: phone.tokenHash } }));
    await giveToken(mac, host.hostID, phone.device, deviceToken());
    mac.send({ t: "revoke", v: 1, id: phone.device });
    await vi.waitFor(async () => expect((await stored(host.hostID)).devices).toEqual({}));
  });

  it("is ignored for a device this Mac did not register, another Mac's included", async () => {
    const theirs = await newDevice(102);
    const mine = await newDevice(103);
    const other = await macWith([theirs]);
    const { host, mac } = await macWith([mine]);
    mac.send({ t: "pushToken", v: 1, id: theirs.device, token: deviceToken(), env: "sandbox" });
    // Messages are read in order, so once the next one is kept the first was read and left nothing.
    await giveToken(mac, host.hostID, mine.device, deviceToken());
    expect(Object.keys((await stored(host.hostID)).devices ?? {})).toEqual([mine.device]);
    expect((await stored(other.host.hostID)).devices).toEqual({ [theirs.device]: { tokenHash: theirs.tokenHash } });
  });

  it("refuses a token or an environment the relay would not send to, and keeps nothing", async () => {
    const phone = await newDevice(104);
    const { host, mac } = await macWith([phone]);
    const token = deviceToken();
    for (const [bad, environment] of [[token.toUpperCase(), "sandbox"], [token.slice(1), "sandbox"], [`${token.slice(4)}/../`, "sandbox"],
      ["ab", "sandbox"], [token, "development"], [token, "Production"]]) {
      mac.send({ t: "pushToken", v: 1, id: phone.device, token: bad, env: environment });
      expect(await mac.next(), `${bad} ${environment}`).toEqual({ t: "error", v: 1, code: "push_token" });
    }
    expect((await stored(host.hostID)).devices).toEqual({ [phone.device]: { tokenHash: phone.tokenHash } });
  });

  it("closes the Mac's socket with 4400 when it cannot be read", async () => {
    for (const bad of [{ id: "not-a-device", token: deviceToken(), env: "sandbox" }, { id: deviceID(105), token: 42, env: "sandbox" },
      { id: deviceID(105), token: deviceToken() }, { id: deviceID(105) }]) {
      const phone = await newDevice(105);
      const { mac } = await macWith([phone]);
      mac.send({ t: "pushToken", v: 1, ...bad });
      expect((await mac.closed).code, JSON.stringify(bad)).toBe(4400);
    }
  });
});

describe("push to the iPhone app", () => {
  it("sends each named device's token one alert with no content, to its own environment's host, in the push that wakes the web", async () => {
    const key = await apnsKey("ALERT24101");
    const [one, two, three, web] = await Promise.all([newDevice(110), newDevice(111), newDevice(112), newDevice(113)]);
    const { host, mac } = await macWith([one!, two!, three!, web!]);
    await turnOn(host.hostID, key, await webPushSettings());
    const tokens = [deviceToken(), deviceToken(), deviceToken()];
    await giveToken(mac, host.hostID, one!.device, tokens[0]!, "sandbox");
    await giveToken(mac, host.hostID, two!.device, tokens[1]!, "production");
    await giveToken(mac, host.hostID, three!.device, tokens[2]!, "production");
    mac.send({ t: "webpush", v: 1, id: web!.device, endpoint: WEB });
    await vi.waitFor(async () => expect((await stored(host.hostID)).devices?.[web!.device]?.webPush).toBe(WEB));
    const sent = apnsStandIn();
    // The third device is not named.
    mac.send({ t: "push", v: 1, kind: "decision", devices: [one!.device, two!.device, web!.device] });
    await vi.waitFor(() => expect(sent).toHaveLength(3));
    expect(sent.map((s) => s.url).sort()).toEqual([
      `https://api.push.apple.com/3/device/${tokens[1]}`,
      `https://api.sandbox.push.apple.com/3/device/${tokens[0]}`,
      WEB,
    ]);
    expect(APNS_ORIGINS).toEqual({ sandbox: "https://api.sandbox.push.apple.com", production: "https://api.push.apple.com" });
    const alerts = sent.filter((s) => s.url !== WEB);
    for (const request of alerts) {
      expect(request.method).toBe("POST");
      expect(JSON.parse(request.body)).toEqual(ALERT);
      expect(request.headers.get("apns-push-type")).toBe("alert");
      expect(request.headers.get("apns-topic")).toBe(TOPIC);
      expect(request.headers.get("apns-priority")).toBe("10");
      expect(request.headers.get("apns-collapse-id")).toBe("manut-mac");
      expect(request.headers.get("content-type")).toBe("application/json");
      const expiration = Number(request.headers.get("apns-expiration")) - nowSeconds();
      expect(expiration).toBeGreaterThan(3_590);
      expect(expiration).toBeLessThanOrEqual(3_600);
      await checkBearer(request, key);
    }
    // One provider token for the whole push, and one push counted however many it woke, by APNs and by Web Push.
    expect(alerts[0]!.headers.get("authorization")).toBe(alerts[1]!.headers.get("authorization"));
    expect((await stored(host.hostID)).pushes?.count).toBe(1);
    // Named by no one, every device with a token or an address is woken.
    mac.send({ t: "push", v: 1, kind: "decision" });
    await vi.waitFor(() => expect(sent).toHaveLength(7));
    expect(new Set(sent.slice(3).map((s) => s.url.split("/").at(-1)))).toEqual(new Set([...tokens, WEB.split("/").at(-1)]));
  });

  it("forgets a token APNs says is no longer active (410), tells the Mac, and keeps it on any other answer", async () => {
    const key = await apnsKey("GONE241001");
    const [gone, bad, expired, failing] = await Promise.all([newDevice(120), newDevice(121), newDevice(122), newDevice(123)]);
    const { host, mac } = await macWith([gone!, bad!, expired!, failing!]);
    await turnOn(host.hostID, key);
    const tokens = { gone: deviceToken(), bad: deviceToken(), expired: deviceToken(), failing: deviceToken() };
    await giveToken(mac, host.hostID, gone!.device, tokens.gone);
    await giveToken(mac, host.hostID, bad!.device, tokens.bad);
    await giveToken(mac, host.hostID, expired!.device, tokens.expired);
    await giveToken(mac, host.hostID, failing!.device, tokens.failing, "production");
    const statusFor: Record<string, number> = { [tokens.gone]: 410, [tokens.bad]: 400, [tokens.expired]: 403, [tokens.failing]: 500 };
    const sent = apnsStandIn((url) => statusFor[url.split("/").at(-1)!]!);
    mac.send({ t: "push", v: 1, kind: "decision" });
    expect(await mac.next()).toEqual({ t: "pushToken", v: 1, id: gone!.device, token: null });
    expect(sent).toHaveLength(4);
    // A message after it, answered, shows the push was handled whole: the Mac heard nothing else.
    mac.send({ t: "pushToken", v: 1, id: gone!.device, token: "zz", env: "sandbox" });
    expect(await mac.next()).toEqual({ t: "error", v: 1, code: "push_token" });
    const devices = (await stored(host.hostID)).devices!;
    expect(devices[gone!.device]).toEqual({ tokenHash: gone!.tokenHash });
    expect(devices[bad!.device]).toMatchObject({ pushToken: tokens.bad, pushEnv: "sandbox" });
    expect(devices[expired!.device]).toMatchObject({ pushToken: tokens.expired, pushEnv: "sandbox" });
    expect(devices[failing!.device]).toMatchObject({ pushToken: tokens.failing, pushEnv: "production" });
  });

  it("does not forget a token the Mac changed while the push was out", async () => {
    const key = await apnsKey("RACE241001");
    const phone = await newDevice(130);
    const { host, mac } = await macWith([phone]);
    await turnOn(host.hostID, key);
    const old = deviceToken();
    const newer = deviceToken();
    await giveToken(mac, host.hostID, phone.device, old);
    let answer!: (status: number) => void;
    const held = new Promise<number>((resolve) => (answer = resolve));
    const sent = apnsStandIn(() => held);
    mac.send({ t: "push", v: 1, kind: "decision" });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    // While APNs has not answered, the phone gave the Mac a new token.
    await giveToken(mac, host.hostID, phone.device, newer);
    answer(410);
    // The answer reaches the relay by way of this test's own context, which gives no order against the next message, so
    // the relay is given time to handle it whole: one that forgot the newer token would have done so, and told the Mac,
    // well within it. Waiting cannot fail a relay that forgets nothing.
    await new Promise((resolve) => setTimeout(resolve, 250));
    mac.send({ t: "pushToken", v: 1, id: phone.device, token: "zz", env: "sandbox" });
    expect(await mac.next()).toEqual({ t: "error", v: 1, code: "push_token" });
    expect((await stored(host.hostID)).devices?.[phone.device]).toMatchObject({ pushToken: newer });
  });

  it("sends nothing, and counts nothing, while the switch is off or a setting is missing", async () => {
    const key = await apnsKey("OFF2410001");
    for (const change of [{ APNS_ENABLED: "" }, { APNS_ENABLED: "true" }, { APNS_KEY: "" }, { APNS_KEY_ID: "" }, { APNS_TEAM_ID: "" }, { APNS_TOPIC: "" }]) {
      const phone = await newDevice(140);
      const { host, mac } = await macWith([phone]);
      await turnOn(host.hostID, key, change);
      await giveToken(mac, host.hostID, phone.device, deviceToken());
      const sent = apnsStandIn();
      mac.send({ t: "push", v: 1, kind: "decision" });
      // A message after it, answered, shows the push was read.
      mac.send({ t: "pushToken", v: 1, id: phone.device, token: "zz", env: "sandbox" });
      expect(await mac.next(), JSON.stringify(change)).toEqual({ t: "error", v: 1, code: "push_token" });
      expect(sent, JSON.stringify(change)).toEqual([]);
      expect((await stored(host.hostID)).pushes).toBeUndefined();
      vi.restoreAllMocks();
    }
  });

  it("does nothing while the relay is switched off", async () => {
    const key = await apnsKey("RELAYOFF24");
    const phone = await newDevice(150);
    const { host, mac } = await macWith([phone]);
    await turnOn(host.hostID, key);
    await giveToken(mac, host.hostID, phone.device, deviceToken());
    const sent = apnsStandIn();
    await setEnv(relayStub(host.hostID), { RELAY_ENABLED: "0" });
    mac.send({ t: "push", v: 1, kind: "decision" });
    expect((await mac.closed).code).toBe(4503);
    expect(sent).toEqual([]);
  });
});

describe("the provider token", () => {
  it("is reused for every push until it is 40 minutes old, then signed again", async () => {
    const key = await apnsKey("RENEW24101");
    const phone = await newDevice(160);
    const { host, mac } = await macWith([phone]);
    await turnOn(host.hostID, key);
    await giveToken(mac, host.hostID, phone.device, deviceToken());
    const sent = apnsStandIn();
    const pushed = async (count: number) => {
      mac.send({ t: "push", v: 1, kind: "decision" });
      await vi.waitFor(() => expect(sent).toHaveLength(count));
      return checkBearer(sent[count - 1]!, key);
    };
    const first = await pushed(1);
    expect((await pushed(2)).jwt).toBe(first.jwt);
    // Signed 39 minutes ago: still handed out.
    await ageToken(key.keyId, 39 * 60);
    expect((await pushed(3)).jwt).toBe(first.jwt);
    // Signed 40 minutes ago: a new one, signed now.
    await ageToken(key.keyId, RENEW_AFTER_SECONDS);
    const second = await pushed(4);
    expect(second.jwt).not.toBe(first.jwt);
    expect((await pushed(5)).jwt).toBe(second.jwt);
  });

  it("is signed again at once for a new key under the same id", async () => {
    const before = await apnsKey("ROTATE2410");
    const after = await apnsKey("ROTATE2410");
    const phone = await newDevice(170);
    const { host, mac } = await macWith([phone]);
    await turnOn(host.hostID, before);
    await giveToken(mac, host.hostID, phone.device, deviceToken());
    const sent = apnsStandIn();
    mac.send({ t: "push", v: 1, kind: "decision" });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await checkBearer(sent[0]!, before);
    await turnOn(host.hostID, after);
    mac.send({ t: "push", v: 1, kind: "decision" });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    await checkBearer(sent[1]!, after);
  });

  it("is one token for every relay that asks at once", async () => {
    const key = await apnsKey("ONCE241001");
    const macs = await Promise.all([200, 201, 202].map(async (index) => {
      const phone = await newDevice(index);
      const { host, mac } = await macWith([phone]);
      await turnOn(host.hostID, key);
      await giveToken(mac, host.hostID, phone.device, deviceToken());
      return mac;
    }));
    const sent = apnsStandIn();
    for (const mac of macs) mac.send({ t: "push", v: 1, kind: "decision" });
    await vi.waitFor(() => expect(sent).toHaveLength(3));
    expect(new Set(sent.map((s) => s.headers.get("authorization"))).size).toBe(1);
  });

  it("hands out a token only while its age is under 40 minutes, from this very key and team", () => {
    const signer = { keyId: "KEYID24101", teamId: TEAM, publicKey: "x-of-the-key" };
    const held = { jwt: "a.b.c", iat: 1_000_000, ...signer };
    expect(RENEW_AFTER_SECONDS).toBe(2_400);
    expect(reuseToken(held, signer, 1_000_000)).toBe(true);
    expect(reuseToken(held, signer, 1_000_000 + 2_399)).toBe(true);
    expect(reuseToken(held, signer, 1_000_000 + 2_400)).toBe(false);
    expect(reuseToken(held, signer, 1_000_000 + 3_600)).toBe(false);
    expect(reuseToken(undefined, signer, 1_000_000)).toBe(false);
    for (const other of [{ keyId: "KEYID24102" }, { teamId: "TEAM241OTH" }, { publicKey: "x-of-another" }]) {
      expect(reuseToken(held, { ...signer, ...other }, 1_000_001), JSON.stringify(other)).toBe(false);
    }
  });

  it("is handed out by its object only to a POST of /token, and not without a key", async () => {
    const key = await apnsKey("ASKS241001");
    const stub = signerStub(key.keyId);
    expect((await stub.fetch("https://apns-token/token", { method: "POST" })).status).toBe(503);
    await setEnv(stub, apnsSettings(key));
    expect((await stub.fetch("https://apns-token/token")).status).toBe(405);
    expect((await stub.fetch("https://apns-token/other", { method: "POST" })).status).toBe(404);
    const answer = await stub.fetch("https://apns-token/token", { method: "POST" });
    expect(answer.status).toBe(200);
    const { jwt } = (await answer.json()) as { jwt: string };
    // It keeps the token and what signed it, and never the key.
    const kept = await runInDurableObject(stub, async (_instance, state) => [...(await state.storage.list()).entries()]);
    expect(kept.map(([name]) => name)).toEqual(["token"]);
    expect(Object.keys(kept[0]![1] as object).sort()).toEqual(["iat", "jwt", "keyId", "publicKey", "teamId"]);
    expect((kept[0]![1] as { jwt: string }).jwt).toBe(jwt);
    expect(JSON.stringify(kept)).not.toContain(key.pem.split("\n")[1]!);
  });
});

describe("a Live Activity request (item 242 sends it; nothing does yet)", () => {
  const config = { keyId: "LIVE241001", topic: TOPIC };
  const target = { token: "ab".repeat(32), env: "production" as const };

  it("is a liveactivity push to the topic's own Live Activity topic, with a status word and two counts only", () => {
    const now = 1_800_000_000;
    const update = liveActivityRequest(config, target, "a.b.c", "update", { status: "needs_you", needsYou: 2, working: 1 }, now)!;
    expect(update.url).toBe(`https://api.push.apple.com/3/device/${target.token}`);
    expect(update.headers).toEqual({
      authorization: "bearer a.b.c",
      "apns-push-type": "liveactivity",
      "apns-topic": "xyz.manut.ios.push-type.liveactivity",
      "apns-priority": "10",
      "apns-expiration": String(now + 900),
      "content-type": "application/json",
    });
    expect(JSON.parse(update.body)).toEqual({
      aps: { timestamp: now, event: "update", "content-state": { status: "needs_you", needsYou: 2, working: 1 }, "stale-date": now + 900 },
    });
    // Not needed now: priority 5, which Apple does not budget. An end is dismissed 20 minutes later.
    const end = liveActivityRequest(config, target, "a.b.c", "end", { status: "done", needsYou: 0, working: 0 }, now)!;
    expect(end.headers["apns-priority"]).toBe("5");
    expect(JSON.parse(end.body)).toEqual({
      aps: { timestamp: now, event: "end", "content-state": { status: "done", needsYou: 0, working: 0 }, "stale-date": now + 900,
        "dismissal-date": now + 1_200 },
    });
  });

  it("carries nothing but the status and the counts, and refuses anything else", () => {
    const smuggled = { status: "working", needsYou: 0, working: 3, title: "Refund for order 1042" } as unknown as Parameters<typeof liveActivityRequest>[4];
    const body = JSON.parse(liveActivityRequest(config, target, "a.b.c", "update", smuggled, 1)!.body) as { aps: Record<string, unknown> };
    expect(body.aps["content-state"]).toEqual({ status: "working", needsYou: 0, working: 3 });
    for (const content of [{ status: "Refund for order 1042", needsYou: 0, working: 0 }, { status: "working", needsYou: -1, working: 0 },
      { status: "working", needsYou: 0, working: 1.5 }, { status: "working", needsYou: 1_000, working: 0 }]) {
      expect(liveActivityRequest(config, target, "a.b.c", "update", content as Parameters<typeof liveActivityRequest>[4], 1), JSON.stringify(content)).toBeNull();
    }
  });
});
