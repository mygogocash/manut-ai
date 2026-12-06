import { createExecutionContext, env, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_APNS_TOKEN as CHANNEL_MAX, MIN_APNS_TOKEN as CHANNEL_MIN, apnsTokenOk } from "../../../packages/remote-channel/src/push";
import { PUSH_TITLE } from "../../web/src/app/swPush";
import {
  ACTIVITY_ATTRIBUTES_TYPE, APNS_ALERT_TITLE, APNS_ORIGINS, LIVE_ALERT_KEYS, MAX_APNS_TOKEN, MIN_APNS_TOKEN, RENEW_AFTER_SECONDS,
  apnsConfig, apnsDeviceToken, liveActivityRequest, reuseToken,
} from "../src/apns";
import {
  LIVE_LIMIT_SECONDS, type LiveFields, MAX_SPENT_TOKENS, activityContent, liveAnew, liveArrive, liveDispatch, liveEndNow, liveExpire,
  liveMissed, liveRefused, liveStep,
} from "../src/live-activity";
import { RelayObject } from "../src/relay-object";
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
type StoredDevice = { tokenHash: string; webPush?: string; pushToken?: string; pushEnv?: string } & LiveFields;
type Stored = { devices?: Record<string, StoredDevice>; pushes?: { hour: number; count: number }; activities?: { hour: number; count: number } };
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
    Object.fromEntries(await state.storage.get(["devices", "pushes", "activities"])) as Stored);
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

  it("does not forget a token the Mac moved to the other environment while the push was out", async () => {
    const key = await apnsKey("RACE241002");
    const phone = await newDevice(131);
    const { host, mac } = await macWith([phone]);
    await turnOn(host.hostID, key);
    const [token, activity] = [deviceToken(), deviceToken()];
    await giveToken(mac, host.hostID, phone.device, token);
    let answer!: (status: number) => void;
    const held = new Promise<number>((resolve) => (answer = resolve));
    const sent = apnsStandIn(() => held);
    // Call the websocket handler directly so the test can await the whole push after releasing the APNs response.
    const pushFinished = runInDurableObject(relayStub(host.hostID), (instance: RelayObject) =>
      instance.webSocketMessage(instance["liveHost"]()!, JSON.stringify({ t: "push", v: 1, kind: "decision" })));
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.url).toBe(`https://api.sandbox.push.apple.com/3/device/${token}`);
    // While APNs has not answered, the same token comes for the other environment (another build of the app), with a
    // Live Activity token beside it: a registration the sandbox's 410 says nothing of.
    mac.send({ t: "pushToken", v: 1, id: phone.device, token, env: "production", activity });
    await vi.waitFor(async () => expect((await stored(host.hostID)).devices?.[phone.device]).toMatchObject({ pushEnv: "production" }));
    answer(410);
    await pushFinished;
    await settle(mac, phone.device);
    expect((await stored(host.hostID)).devices?.[phone.device]).toMatchObject({ pushToken: token, pushEnv: "production", liveToken: activity });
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


/// The keys each Live Activity push's `aps` holds, by event, and nothing else (item 242; docs/relay-protocol-v1.md,
/// `activity`).
const LIVE_APS_KEYS: Readonly<Record<string, readonly string[]>> = {
  start: ["alert", "attributes", "attributes-type", "content-state", "event", "input-push-token", "stale-date", "timestamp"],
  update: ["content-state", "event", "stale-date", "timestamp"],
  end: ["content-state", "dismissal-date", "event", "stale-date", "timestamp"],
};
/// Every string a Live Activity push may hold: an event, a status word, the attributes' type and the alert's fixed keys.
const LIVE_WORDS: ReadonlySet<string> = new Set(["start", "update", "end", "needs_you", "working", "done", ACTIVITY_ATTRIBUTES_TYPE,
  ...Object.values(LIVE_ALERT_KEYS)]);

/// What is wrong with a Live Activity push's body by the allow-list: only `aps`, only its event's keys, each value of its
/// own shape, and no string anywhere in it but one of `LIVE_WORDS`. An empty list is a body that carries nothing a chat
/// says. A word must be a string itself: one inside an array would pass a check that read it with `String`.
function liveBodyProblems(text: string): string[] {
  const problems: string[] = [];
  const keys = (value: unknown): string[] | null =>
    value !== null && typeof value === "object" && !Array.isArray(value) ? Object.keys(value).sort() : null;
  const same = (found: string[] | null, wanted: readonly string[]) =>
    found !== null && found.length === wanted.length && found.every((key, i) => key === [...wanted].sort()[i]);
  const body = JSON.parse(text) as Record<string, unknown>;
  if (!same(keys(body), ["aps"])) problems.push(`top: ${JSON.stringify(keys(body))}`);
  const aps = (body.aps ?? {}) as Record<string, unknown>;
  const wanted = typeof aps.event === "string" && Object.hasOwn(LIVE_APS_KEYS, aps.event) ? LIVE_APS_KEYS[aps.event] : undefined;
  if (wanted === undefined) problems.push(`event: ${JSON.stringify(aps.event)}`);
  else if (!same(keys(aps), wanted)) problems.push(`aps: ${JSON.stringify(keys(aps))}`);
  for (const time of ["timestamp", "stale-date", "dismissal-date"]) {
    if (time in aps && !Number.isSafeInteger(aps[time])) problems.push(`${time}: ${String(aps[time])}`);
  }
  const state = aps["content-state"] as Record<string, unknown> | undefined;
  if (!same(keys(state), ["needsYou", "status", "working"])) problems.push(`content-state: ${JSON.stringify(keys(state))}`);
  else {
    const status = state!.status;
    if (typeof status !== "string" || !["needs_you", "working", "done"].includes(status)) problems.push(`status: ${JSON.stringify(status)}`);
    for (const n of [state!.needsYou, state!.working]) {
      if (!(typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 999)) problems.push(`count: ${String(n)}`);
    }
  }
  if (aps.event === "start") {
    if (aps["attributes-type"] !== ACTIVITY_ATTRIBUTES_TYPE) problems.push(`attributes-type: ${String(aps["attributes-type"])}`);
    if (!same(keys(aps.attributes), [])) problems.push(`attributes: ${JSON.stringify(aps.attributes)}`);
    if (aps["input-push-token"] !== 1) problems.push(`input-push-token: ${String(aps["input-push-token"])}`);
    const alert = aps.alert as Record<string, unknown> | undefined;
    const title = alert?.title as Record<string, unknown> | undefined;
    const locKey = title?.["loc-key"];
    if (!same(keys(alert), ["title"]) || !same(keys(title), ["loc-key"]) || typeof locKey !== "string" ||
        !Object.values(LIVE_ALERT_KEYS).includes(locKey)) {
      problems.push(`alert: ${JSON.stringify(alert)}`);
    }
  }
  const strings = (value: unknown): string[] =>
    typeof value === "string" ? [value] : value !== null && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
  for (const word of strings(body)) if (!LIVE_WORDS.has(word)) problems.push(`string: ${word}`);
  return problems;
}

/// Sends a message the relay answers at once, and waits for the answer: every message the Mac sent before it was read,
/// and nothing else was said to the Mac meanwhile.
async function settle(mac: Socket, device: string): Promise<void> {
  mac.send({ t: "pushToken", v: 1, id: device, token: "zz", env: "sandbox" });
  expect(await mac.next()).toEqual({ t: "error", v: 1, code: "push_token" });
}

/// Gives `device` its device token and the app's Live Activity tokens, as the Mac hands on what the app gave it, and
/// waits until the relay has read them.
async function giveLive(mac: Socket, device: string, token: string, live: { start?: string | null; activity?: string | null }) {
  mac.send({ t: "pushToken", v: 1, id: device, token, env: "sandbox", ...live });
  await settle(mac, device);
}

/// Gives `device` these Live Activity fields beside the ones it has, as if the relay had decided them.
function setLive(hostID: string, device: string, fields: LiveFields): Promise<void> {
  return runInDurableObject(relayStub(hostID), async (_instance, state) => {
    const devices = (await state.storage.get<Record<string, StoredDevice>>("devices"))!;
    devices[device] = { ...devices[device]!, ...fields };
    await state.storage.put("devices", devices);
  });
}

/// Moves the time the relay counts `device`'s activity from, as if it had begun at `since`.
function setLiveSince(hostID: string, device: string, since: number): Promise<void> {
  return setLive(hostID, device, { liveSince: since });
}

describe("the Live Activity request", () => {
  const config = { keyId: "LIVE241001", topic: TOPIC };
  const target = { token: "ab".repeat(32), env: "production" as const };
  const now = 1_800_000_000;
  const working = { status: "working", needsYou: 0, working: 3 } as const;
  const needs = { status: "needs_you", needsYou: 2, working: 1 } as const;
  const done = { status: "done", needsYou: 0, working: 0 } as const;

  it("is a liveactivity push to the topic's own Live Activity topic, with a status word and two counts only", () => {
    const update = liveActivityRequest(config, target, "a.b.c", "update", needs, now)!;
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
    const end = liveActivityRequest(config, target, "a.b.c", "end", done, now)!;
    expect(end.headers["apns-priority"]).toBe("5");
    expect(JSON.parse(end.body)).toEqual({
      aps: { timestamp: now, event: "end", "content-state": { status: "done", needsYou: 0, working: 0 }, "stale-date": now + 900,
        "dismissal-date": now + 1_200 },
    });
  });

  it("starts an activity with what Apple asks of a start, a fixed alert key and nothing more, and never one that is done", () => {
    const start = liveActivityRequest(config, target, "a.b.c", "start", working, now)!;
    expect(start.headers["apns-priority"]).toBe("10");
    expect(start.headers["apns-push-type"]).toBe("liveactivity");
    expect(JSON.parse(start.body)).toEqual({
      aps: {
        timestamp: now, event: "start", "content-state": { status: "working", needsYou: 0, working: 3 }, "stale-date": now + 900,
        "attributes-type": "ManutActivityAttributes", attributes: {}, "input-push-token": 1, alert: { title: { "loc-key": "Manut is working" } },
      },
    });
    expect(JSON.parse(liveActivityRequest(config, target, "a.b.c", "start", needs, now)!.body).aps.alert).toEqual({ title: { "loc-key": "Manut needs you" } });
    expect(liveActivityRequest(config, target, "a.b.c", "start", done, now)).toBeNull();
  });

  it("takes the times it is given", () => {
    const update = liveActivityRequest(config, target, "a.b.c", "update", working, now, { staleAt: now + 60 })!;
    expect((JSON.parse(update.body) as { aps: Record<string, unknown> }).aps["stale-date"]).toBe(now + 60);
    expect(update.headers["apns-expiration"]).toBe(String(now + 60));
    const end = liveActivityRequest(config, target, "a.b.c", "end", done, now, { dismissAt: now - 60, expireAt: now + 7_200 })!;
    expect((JSON.parse(end.body) as { aps: Record<string, unknown> }).aps["dismissal-date"]).toBe(now - 60);
    expect(end.headers["apns-expiration"]).toBe(String(now + 7_200));
  });

  it("carries nothing but the status and the counts, and refuses anything else", () => {
    const smuggled = { status: "working", needsYou: 0, working: 3, title: "Refund for order 1042" } as unknown as Parameters<typeof liveActivityRequest>[4];
    for (const event of ["start", "update", "end"] as const) {
      const body = JSON.parse(liveActivityRequest(config, target, "a.b.c", event, smuggled, 1)!.body) as { aps: Record<string, unknown> };
      expect(body.aps["content-state"]).toEqual({ status: "working", needsYou: 0, working: 3 });
    }
    for (const content of [{ status: "Refund for order 1042", needsYou: 0, working: 0 }, { status: "working", needsYou: -1, working: 0 },
      { status: "working", needsYou: 0, working: 1.5 }, { status: "working", needsYou: 1_000, working: 0 }]) {
      expect(liveActivityRequest(config, target, "a.b.c", "update", content as Parameters<typeof liveActivityRequest>[4], 1), JSON.stringify(content)).toBeNull();
    }
  });

  it("holds every body it builds to the allow-list, which refuses anything more", () => {
    let built = 0;
    for (const event of ["start", "update", "end"] as const) {
      for (const [needsYou, workingCount] of [[0, 0], [0, 1], [1, 0], [999, 999], [3, 41]] as const) {
        const content = activityContent(needsYou, workingCount)!;
        for (const times of [{}, { staleAt: now + 5 }, { dismissAt: now - 60, expireAt: now + 600 }]) {
          const request = liveActivityRequest(config, target, "a.b.c", event, content, now, times);
          if (request === null) {
            expect([event, content.status]).toEqual(["start", "done"]);
            continue;
          }
          built++;
          expect(liveBodyProblems(request.body), `${event} ${JSON.stringify(content)}`).toEqual([]);
        }
      }
    }
    expect(built).toBe(42);
    // The rule itself: each of these makes a body it refuses.
    const good = JSON.parse(liveActivityRequest(config, target, "a.b.c", "start", needs, now)!.body) as { aps: Record<string, Record<string, unknown>> } & Record<string, unknown>;
    expect(liveBodyProblems(JSON.stringify(good))).toEqual([]);
    const changes: [string, (body: typeof good) => void][] = [
      ["a relevance score", (b) => { b.aps["relevance-score"] = 100 as never; }],
      ["a sound", (b) => { b.aps.sound = "default" as never; }],
      ["a chat's title in the content", (b) => { b.aps["content-state"]!.title = "Refund for order 1042"; }],
      ["another status", (b) => { b.aps["content-state"]!.status = "Refund for order 1042"; }],
      ["a count in the alert", (b) => { (b.aps.alert!.title as Record<string, unknown>)["loc-args"] = ["2"]; }],
      ["a body in the alert", (b) => { b.aps.alert!.body = { "loc-key": "Manut is working" }; }],
      ["another alert key", (b) => { (b.aps.alert!.title as Record<string, unknown>)["loc-key"] = "Refund for order 1042"; }],
      ["attributes", (b) => { b.aps.attributes!.chat = "Refund"; }],
      ["data beside aps", (b) => { b.data = {}; }],
      ["a time that is no number", (b) => { b.aps["stale-date"] = "soon" as never; }],
      ["an event inside an array", (b) => { b.aps.event = ["start"] as never; }],
      ["a status inside an array", (b) => { b.aps["content-state"]!.status = ["working"]; }],
      ["an alert key inside an array", (b) => { (b.aps.alert!.title as Record<string, unknown>)["loc-key"] = ["Manut needs you"]; }],
    ];
    for (const [name, change] of changes) {
      const body = structuredClone(good);
      change(body);
      expect(liveBodyProblems(JSON.stringify(body)), name).not.toEqual([]);
    }
  });
});

describe("the Live Activity's rules (live-activity.ts)", () => {
  const now = 1_800_000_000;
  const S = "5a".repeat(32);
  const T = "7b".repeat(32);
  const U = "9c".repeat(32);
  const working = activityContent(0, 2)!;
  const needs = activityContent(1, 2)!;
  const done = activityContent(0, 0)!;

  it("reads the status from the counts, and refuses anything but two whole counts from 0 to 999", () => {
    expect(activityContent(1, 0)).toEqual({ status: "needs_you", needsYou: 1, working: 0 });
    expect(activityContent(1, 3)).toEqual({ status: "needs_you", needsYou: 1, working: 3 });
    expect(activityContent(0, 3)).toEqual({ status: "working", needsYou: 0, working: 3 });
    expect(activityContent(0, 0)).toEqual({ status: "done", needsYou: 0, working: 0 });
    for (const [a, b] of [[-1, 0], [0, 1.5], [1_000, 0], ["1", 0], [null, 0], [0, undefined], [Number.NaN, 0], [0, Infinity]]) {
      expect(activityContent(a, b), `${String(a)} ${String(b)}`).toBeNull();
    }
  });

  it("starts an activity once with the push-to-start token, and updates the running one by its own token", () => {
    const first = liveStep({ liveStart: S }, working, now);
    expect(first.push).toEqual({ token: S, event: "start", times: {} });
    expect(first.fields).toEqual({ liveStart: S, livePushed: now });
    // The started activity's token has not come: nothing more, and no second start.
    expect(liveStep(first.fields, needs, now + 60)).toEqual({ fields: first.fields, push: null });
    // It comes, counted from the start.
    const arrived = liveArrive(first.fields, S, T, now + 600);
    expect(arrived).toEqual({ liveStart: S, liveToken: T, liveSince: now });
    const update = liveStep(arrived, needs, now + 700);
    expect(update.push).toEqual({ token: T, event: "update", times: { staleAt: now + 700 + 900 } });
    expect(update.fields).toEqual(arrived);
    // With no push-to-start token (iOS 17.0 and 17.1), nothing starts one: the app does, while it is open.
    expect(liveStep({}, working, now).push).toBeNull();
  });

  it("ends the running activity when the work ends, and is then done with its token", () => {
    const running: LiveFields = { liveStart: S, liveToken: T, liveSince: now };
    const end = liveStep(running, done, now + 100);
    expect(end.push).toEqual({
      token: T, event: "end", times: { staleAt: now + 100 + 900, dismissAt: now + 100 + 1_200, expireAt: now + LIVE_LIMIT_SECONDS }, since: now,
    });
    expect(end.fields).toEqual({ liveStart: S, liveSpent: [T], liveEnded: T });
    // Done again: nothing. The Mac handing the old token back does not bring it back.
    expect(liveStep(end.fields, done, now + 200).push).toBeNull();
    const handedBack = liveArrive(end.fields, S, T, now + 300);
    expect(handedBack).toEqual({ liveStart: S, liveSpent: [T], liveEnded: T });
    // The next work starts a new activity.
    expect(liveStep(handedBack, working, now + 400).push).toEqual({ token: S, event: "start", times: {} });
    // With no activity running, done sends nothing.
    expect(liveStep({ liveStart: S }, done, now).push).toBeNull();
  });

  it("keeps every stale date inside the activity's eight hours, and lets the activity go at their end", () => {
    const since = now - LIVE_LIMIT_SECONDS + 300;
    const running: LiveFields = { liveStart: S, liveToken: T, liveSince: since };
    expect(liveStep(running, working, now).push).toEqual({ token: T, event: "update", times: { staleAt: since + LIVE_LIMIT_SECONDS } });
    // An end a minute before their end too, and unpairing's: the stale date is their end, while the 20 minutes on the
    // Lock Screen, and the time APNs keeps trying, run past them.
    const ending = since + LIVE_LIMIT_SECONDS - 60;
    expect(liveStep(running, done, ending).push).toEqual({
      token: T, event: "end", since, times: { staleAt: since + LIVE_LIMIT_SECONDS, dismissAt: ending + 1_200, expireAt: ending + 900 },
    });
    expect(liveEndNow(running, ending)).toEqual({ token: T, event: "end", times: { staleAt: since + LIVE_LIMIT_SECONDS, dismissAt: ending - 60 } });
    // At eight hours the token is spent and a new activity starts.
    const over = liveStep(running, working, since + LIVE_LIMIT_SECONDS);
    expect(over.push).toEqual({ token: S, event: "start", times: {} });
    expect(over.fields).toEqual({ liveStart: S, liveSpent: [T], liveEnded: T, livePushed: since + LIVE_LIMIT_SECONDS });
    // An end past them is not sent: iOS has ended it.
    expect(liveStep(running, done, since + LIVE_LIMIT_SECONDS).push).toBeNull();
    // A start whose activity's token never came holds the next start back for eight hours, no longer.
    const waiting: LiveFields = { liveStart: S, livePushed: now };
    expect(liveStep(waiting, working, now + LIVE_LIMIT_SECONDS - 1).push).toBeNull();
    expect(liveStep(waiting, working, now + LIVE_LIMIT_SECONDS).push).toEqual({ token: S, event: "start", times: {} });
    expect(liveExpire({ liveToken: T, liveSince: now }, now + LIVE_LIMIT_SECONDS - 1)).toEqual({ liveToken: T, liveSince: now });
  });

  it("takes the tokens the Mac hands on", () => {
    // An activity the app started itself counts from when its token came; the same token again changes nothing.
    expect(liveArrive({}, S, T, now)).toEqual({ liveStart: S, liveToken: T, liveSince: now });
    expect(liveArrive({ liveStart: S, liveToken: T, liveSince: now - 50 }, S, T, now)).toEqual({ liveStart: S, liveToken: T, liveSince: now - 50 });
    // A new token is a new activity.
    expect(liveArrive({ liveStart: S, liveToken: T, liveSince: now - 50 }, S, U, now)).toEqual({ liveStart: S, liveToken: U, liveSince: now });
    // None handed on where one was held: the app follows a newer activity whose token is still to come, or the old one
    // ended or was dismissed. The token is kept, held from now: its activity is not updated, nor another one started,
    // until a token comes or eight hours from now are over.
    const taken = liveArrive({ liveStart: S, liveToken: T, liveSince: now - 50 }, S, null, now);
    expect(taken).toEqual({ liveStart: S, liveToken: T, liveSince: now - 50, liveHeld: now });
    expect(liveStep(taken, working, now + 10)).toEqual({ fields: taken, push: null });
    expect(liveArrive(taken, S, null, now + 10)).toEqual(taken);
    // A newer token is counted from when it comes, not from the old one's start; the same token again is that
    // activity again.
    expect(liveArrive(taken, S, U, now + 20)).toEqual({ liveStart: S, liveToken: U, liveSince: now + 20 });
    expect(liveArrive(taken, S, T, now + 20)).toEqual({ liveStart: S, liveToken: T, liveSince: now - 50 });
    // The work's end still ends the old one, and the hold stays for a newer one whose token is still to come.
    const ended = liveStep(taken, done, now + 30);
    expect(ended.push).toMatchObject({ token: T, event: "end" });
    expect(ended.fields).toEqual({ liveStart: S, liveHeld: now, liveSpent: [T], liveEnded: T });
    expect(liveStep(ended.fields, working, now + 40).push).toBeNull();
    // Without a push-to-start token just then, the token is kept and held all the same: the app may hand one again, and
    // the kept token is what tells a failed end of an older activity that this one came. A start still waiting for its
    // activity's token keeps its own hold.
    expect(liveArrive({ liveToken: T, liveSince: now - 50 }, null, null, now)).toEqual({ liveToken: T, liveSince: now - 50, liveHeld: now });
    expect(liveArrive({ liveStart: S, livePushed: now - 50 }, null, null, now)).toEqual({ livePushed: now - 50 });
    // A hold already made stays too, so the push-to-start token handed again starts nothing while it lasts.
    const unstarted = liveArrive(taken, null, null, now + 50);
    expect(unstarted).toEqual({ liveToken: T, liveSince: now - 50, liveHeld: now });
    const restarted = liveArrive(unstarted, S, null, now + 60);
    expect(restarted).toEqual({ liveStart: S, liveToken: T, liveSince: now - 50, liveHeld: now });
    expect(liveStep(restarted, working, now + 70).push).toBeNull();
    // A spent start token is not taken again either, and the list of spent tokens stays short.
    expect(liveArrive({ liveSpent: [S] }, S, null, now)).toEqual({ liveSpent: [S] });
    let fields: LiveFields = {};
    for (let i = 0; i < MAX_SPENT_TOKENS + 2; i++) fields = liveStep(liveArrive(fields, null, String(i).padStart(64, "0"), now), done, now).fields;
    expect(fields.liveSpent).toHaveLength(MAX_SPENT_TOKENS);
  });

  it("holds a token taken away for eight hours from then, not from the old activity's start, and apart from a start's own hold", () => {
    // The old activity is a minute from its eight hours when the app follows a newer one and takes the old token away.
    const since = now - LIVE_LIMIT_SECONDS + 60;
    const taken = liveArrive({ liveStart: S, liveToken: T, liveSince: since }, S, null, now);
    // The newer one's token comes before the old deadline: counted from when it comes, it is still updated after that
    // deadline, so the relay neither ends it then nor starts another beside it.
    const early = liveArrive(taken, S, U, now + 30);
    expect(early).toEqual({ liveStart: S, liveToken: U, liveSince: now + 30 });
    expect(liveStep(early, working, now + 120).push).toEqual({ token: U, event: "update", times: { staleAt: now + 120 + 900 } });
    // Its eight hours end: its token is spent, but the hold stays, so no start doubles the newer one.
    const past = liveStep(taken, working, now + 120);
    expect(past).toEqual({ fields: { liveStart: S, liveHeld: now, liveSpent: [T], liveEnded: T }, push: null });
    // The newer one's token comes after the old deadline: counted from when it comes, it is updated, not expired.
    const newer = liveArrive(past.fields, S, U, now + 180);
    expect(newer).toEqual({ liveStart: S, liveToken: U, liveSince: now + 180, liveSpent: [T], liveEnded: T });
    expect(liveStep(newer, working, now + 240).push).toEqual({ token: U, event: "update", times: { staleAt: now + 240 + 900 } });
    // With no token, the hold ends eight hours after the token was taken away, and only then may a start go.
    expect(liveStep(past.fields, working, now + LIVE_LIMIT_SECONDS - 1).push).toBeNull();
    expect(liveStep(past.fields, working, now + LIVE_LIMIT_SECONDS).push).toEqual({ token: S, event: "start", times: {} });
    // A start whose token came before its failure was settled, and whose activity was then dismissed: settling the
    // start ends the start's own hold, never the hold of the token taken away.
    const started = liveStep({ liveStart: S }, working, now);
    const dismissed = liveArrive(liveArrive(started.fields, S, T, now + 5), S, null, now + 10);
    const settled = liveMissed(dismissed, started.push!, "failed", now);
    expect(settled).toEqual({ liveStart: S, liveToken: T, liveSince: now, liveHeld: now + 10 });
    expect(liveStep(settled, working, now + 20).push).toBeNull();
  });

  it("forgets a token APNs says is gone", () => {
    const update = { token: T, event: "update", times: { staleAt: now + 900 } } as const;
    expect(liveMissed({ liveStart: S, liveToken: T, liveSince: now }, update, "gone", now)).toEqual({ liveStart: S, liveSpent: [T], liveEnded: T });
    expect(liveMissed({ liveStart: S, liveToken: T, liveSince: now }, { token: S, event: "start", times: {} }, "gone", now))
      .toEqual({ liveToken: T, liveSince: now, liveSpent: [S] });
    expect(liveMissed({ liveStart: S }, { ...update, token: U }, "gone", now)).toEqual({ liveStart: S });
  });

  it("takes back a start or an end that did not go, so the counts sent again try once more", () => {
    // A start that did not go, gone or failed, no longer holds the next one back; a failed one keeps its token.
    const started = liveStep({ liveStart: S }, working, now);
    expect(liveMissed(started.fields, started.push!, "gone", now)).toEqual({ liveSpent: [S] });
    const again = liveMissed(started.fields, started.push!, "failed", now);
    expect(again).toEqual({ liveStart: S });
    expect(liveStep(again, working, now + 300).push).toEqual({ token: S, event: "start", times: {} });
    // A hold that is not its own, a later start's, stays.
    expect(liveMissed({ liveStart: S, livePushed: now + 10 }, started.push!, "failed", now)).toEqual({ liveStart: S, livePushed: now + 10 });
    // An end that failed gives its token back, counted from when its activity began, and the next done ends it.
    const running: LiveFields = { liveStart: S, liveToken: T, liveSince: now };
    const end = liveStep(running, done, now + 100);
    const back = liveMissed(end.fields, end.push!, "failed", now + 100);
    expect(back).toEqual(running);
    expect(liveStep(back, done, now + 400).push).toMatchObject({ token: T, event: "end" });
    // Not when another activity token came meanwhile, nor once the relay no longer counts it as ended (the Mac took the
    // device's tokens away); and an update that failed changes nothing.
    const replaced: LiveFields = { ...end.fields, liveToken: U, liveSince: now + 150 };
    expect(liveMissed(replaced, end.push!, "failed", now + 100)).toEqual(replaced);
    // Nor once another came and was ended in turn: that activity replaced this one, so nothing is the device's to
    // update, and the old token stays spent.
    const replacedAndEnded = liveStep(replaced, done, now + 200);
    expect(replacedAndEnded.fields).toEqual({ liveStart: S, liveSpent: [T, U], liveEnded: U });
    expect(liveMissed(replacedAndEnded.fields, end.push!, "failed", now + 100)).toEqual(replacedAndEnded.fields);
    // Nor once another came and was taken away, with no push-to-start token at either time: its kept token says so.
    // The Mac handing its last known tokens on again meanwhile, as at every `ready`, is no other activity.
    expect(liveMissed(liveArrive(end.fields, S, T, now + 120), end.push!, "failed", now + 100)).toEqual(back);
    const withdrawn = liveArrive(liveArrive(end.fields, null, U, now + 150), null, null, now + 160);
    expect(withdrawn).toEqual({ liveSpent: [T], liveEnded: T, liveToken: U, liveSince: now + 150, liveHeld: now + 160 });
    expect(liveMissed(withdrawn, end.push!, "failed", now + 100)).toEqual(withdrawn);
    // But a push-to-start token APNs says is gone meanwhile is no activity: work went on, a start was tried and its
    // token was gone, and the end that failed still gets its token back.
    const retried = liveStep(end.fields, working, now + 110);
    const startGone = liveMissed(retried.fields, retried.push!, "gone", now + 110);
    expect(startGone).toEqual({ liveSpent: [T, S], liveEnded: T });
    expect(liveMissed(startGone, end.push!, "failed", now + 100)).toEqual({ liveSpent: [S], liveToken: T, liveSince: now });
    expect(liveMissed({ liveStart: S }, end.push!, "failed", now + 100)).toEqual({ liveStart: S });
    expect(liveMissed(running, { token: T, event: "update", times: { staleAt: now + 900 } }, "failed", now)).toEqual(running);
    // One not sent because the device's registration changed gives nothing back, but a start's own hold still goes.
    expect(liveMissed(end.fields, end.push!, "unsent", now + 100)).toEqual(end.fields);
    expect(liveMissed(started.fields, started.push!, "unsent", now)).toEqual({ liveStart: S });
  });

  it("sends every end, but a start or an update only to the registration and the activity it was decided for", () => {
    const D = "3d".repeat(32);
    const owner = { token: D, env: "sandbox" };
    const registered = { pushToken: D, pushEnv: "sandbox" };
    const start = { token: S, event: "start", times: {} } as const;
    const update = { token: T, event: "update", times: { staleAt: now + 900 } } as const;
    const end = { token: T, event: "end", times: { staleAt: now + 900, dismissAt: now + 1_200, expireAt: now + 3_600 }, since: now - 50 } as const;
    const device = { ...registered, liveStart: S, liveToken: T, liveSince: now - 50 };
    // The device as a start decided at `now` left it: waiting on that start.
    const waiting = { ...registered, liveStart: S, livePushed: now };
    // The registration as it was decided for: each goes as decided.
    expect(liveDispatch(start, owner, waiting, now)).toBe(start);
    for (const push of [update, end]) expect(liveDispatch(push, owner, device, now)).toBe(push);
    // Registered anew, by another device token or by the same in another environment, or the switch turned off: no
    // start or update, but the end still goes.
    const other = "4e".repeat(32);
    for (const changed of [{ ...waiting, pushToken: other }, { ...waiting, pushEnv: "production" }, {}]) {
      expect(liveDispatch(start, owner, changed, now)).toBeNull();
    }
    for (const changed of [{ ...device, pushToken: other }, { ...device, pushEnv: "production" }, {}]) {
      expect(liveDispatch(update, owner, changed, now)).toBeNull();
      expect(liveDispatch(end, owner, changed, now)).toBe(end);
    }
    // The activity token taken away or replaced: no update to it.
    for (const taken of [{ ...registered, liveStart: S, livePushed: now - 50 }, { ...device, liveToken: U }, { ...device, liveHeld: now - 5 }]) {
      expect(liveDispatch(update, owner, taken, now)).toBeNull();
    }
    // A start the device no longer waits on: an activity token came meanwhile, even one taken away since, or the hold
    // is another start's.
    for (const moved of [{ ...registered, liveStart: S, liveToken: T, liveSince: now }, { ...registered, liveStart: S, liveToken: T, liveSince: now, liveHeld: now },
      { ...waiting, livePushed: now - 300 }]) {
      expect(liveDispatch(start, owner, moved, now)).toBeNull();
    }
    // The whole race: a start's answer is lost, so it is taken back and tried again; while the second waits for the
    // provider token, the first one's activity token comes and is taken away. The second does not go.
    const first = liveStep({ liveStart: S }, working, now);
    const retried = liveStep(liveMissed(first.fields, first.push!, "failed", now), working, now + 300);
    expect(liveDispatch(retried.push!, owner, { ...retried.fields, ...registered }, now + 300)).toBe(retried.push);
    const meanwhile = liveArrive(liveArrive(retried.fields, S, T, now + 301), S, null, now + 302);
    expect(liveDispatch(retried.push!, owner, { ...meanwhile, ...registered }, now + 300)).toBeNull();
    // The push-to-start token replaced meanwhile: Apple says a replaced one is not to be used, so the start does not
    // go, and once settled the next count starts by the new one.
    const replaced = liveArrive(first.fields, U, null, now + 1);
    expect(liveDispatch(first.push!, owner, { ...replaced, ...registered }, now)).toBeNull();
    expect(liveStep(liveMissed(replaced, first.push!, "unsent", now), working, now + 2).push).toEqual({ token: U, event: "start", times: {} });
    // An end is out when work goes on again, so a start is decided; the end then fails, and its token comes back. Its
    // activity is still there, so the start does not go, and once settled the next count updates that activity.
    const running: LiveFields = { liveStart: S, liveToken: T, liveSince: now - 50 };
    const ended = liveStep(running, done, now);
    const resumed = liveStep(ended.fields, working, now + 1);
    expect(resumed.push).toEqual(start);
    const back = liveMissed(resumed.fields, ended.push!, "failed", now);
    expect(back).toEqual({ ...running, livePushed: now + 1 });
    expect(liveDispatch(resumed.push!, owner, { ...back, ...registered }, now + 1)).toBeNull();
    const settled = liveMissed(back, resumed.push!, "unsent", now + 1);
    expect(settled).toEqual(running);
    expect(liveStep(settled, working, now + 2).push).toEqual({ token: T, event: "update", times: { staleAt: now + 2 + 900 } });
    // Or, before it is settled, the work ends again: that count ends the activity whose token came back, and marks the
    // waiting start too, so with the token spent once more the start still does not go.
    const over = liveStep(back, done, now + 2);
    expect(over.push).toMatchObject({ token: T, event: "end" });
    expect(over.fields).toEqual({ liveStart: S, livePushed: now + 1, liveDone: now + 2, liveSpent: [T], liveEnded: T });
    expect(liveDispatch(resumed.push!, owner, { ...over.fields, ...registered }, now + 1)).toBeNull();
    // Unpaired: nothing but the end, which had spent the token `revoke` would have ended, so it goes off the Lock
    // Screen at once, as `revoke`'s own does, its other times kept; `revoke`'s own end has no owner and goes as it is.
    expect(liveDispatch(start, owner, undefined, now)).toBeNull();
    expect(liveDispatch(update, owner, undefined, now)).toBeNull();
    expect(liveDispatch(end, owner, undefined, now)).toEqual({ ...end, times: { ...end.times, dismissAt: now - 60 } });
    const revoked = { token: T, event: "end", times: { dismissAt: now - 60 } } as const;
    expect(liveDispatch(revoked, null, undefined, now)).toBe(revoked);
  });

  it("sends no start decided for work that ended before it went, and sends it if work goes on again", () => {
    const D = "3d".repeat(32);
    const owner = { token: D, env: "sandbox" };
    const registered = { pushToken: D, pushEnv: "sandbox" };
    // A start is decided and waits for its provider token; a count meanwhile says the work is done, and marks it.
    const started = liveStep({ liveStart: S }, working, now);
    const ended = liveStep(started.fields, done, now + 1);
    expect(ended).toEqual({ fields: { liveStart: S, livePushed: now, liveDone: now + 1 }, push: null });
    // It does not go, and once settled as not sent, the next count of work starts one.
    expect(liveDispatch(started.push!, owner, { ...ended.fields, ...registered }, now)).toBeNull();
    const settled = liveMissed(ended.fields, started.push!, "unsent", now);
    expect(settled).toEqual({ liveStart: S });
    expect(liveStep(settled, working, now + 300).push).toEqual({ token: S, event: "start", times: {} });
    // Work goes on again before it went: the mark goes, and the start goes after all.
    const resumed = liveStep(ended.fields, working, now + 2);
    expect(resumed).toEqual({ fields: { liveStart: S, livePushed: now }, push: null });
    expect(liveDispatch(started.push!, owner, { ...resumed.fields, ...registered }, now)).toBe(started.push);
    // A start that went before the mark keeps its hold; when its activity's token comes the mark goes, and the counts
    // the Mac sends on handing that token on end the activity.
    const arrived = liveArrive(ended.fields, S, T, now + 5);
    expect(arrived).toEqual({ liveStart: S, liveToken: T, liveSince: now });
    expect(liveStep(arrived, done, now + 6).push).toMatchObject({ token: T, event: "end" });
    // The mark stays while no activity token is handed on, and goes with the start's own hold: taken back, or over.
    expect(liveArrive(ended.fields, S, null, now + 5)).toEqual(ended.fields);
    expect(liveMissed(ended.fields, started.push!, "failed", now)).toEqual({ liveStart: S });
    expect(liveExpire(ended.fields, now + LIVE_LIMIT_SECONDS)).toEqual({ liveStart: S });
    // With no start waiting, a done count marks nothing.
    expect(liveStep({ liveStart: S }, done, now)).toEqual({ fields: { liveStart: S }, push: null });
  });

  it("keeps of a count past the hour's allowance only what needs no push", () => {
    const D = "3d".repeat(32);
    const owner = { token: D, env: "sandbox" };
    const registered = { pushToken: D, pushEnv: "sandbox" };
    // A done count refused still marks a start waiting for its provider token, so it does not go: the push that count
    // asked for may have been another phone's.
    const started = liveStep({ liveStart: S }, working, now);
    const refused = liveRefused(started.fields, done, now + 1);
    expect(refused).toEqual({ liveStart: S, livePushed: now, liveDone: now + 1 });
    expect(liveDispatch(started.push!, owner, { ...refused, ...registered }, now)).toBeNull();
    // A count of work refused does not clear the mark, since that would let a push go past the allowance; nor is an
    // end, a start or the eight hours' end of a start kept as if a push had gone.
    expect(liveRefused(refused, working, now + 2)).toEqual(refused);
    const running: LiveFields = { liveStart: S, liveToken: T, liveSince: now - 50 };
    expect(liveRefused(running, done, now)).toEqual(running);
    expect(liveRefused({ liveStart: S }, working, now)).toEqual({ liveStart: S });
    // The eight hours' end needs no push, and is kept.
    expect(liveRefused(running, working, now - 50 + LIVE_LIMIT_SECONDS)).toEqual({ liveStart: S, liveSpent: [T], liveEnded: T });
  });

  it("keeps of an old registration only the tokens the relay is done with, and the running activity's if handed again", () => {
    // Deleting the app ended its activities: no start sent, no mark, no token taken away and no ended token is the new
    // registration's, so nothing holds its first start back.
    const waiting: LiveFields = { liveStart: S, livePushed: now - 10, liveDone: now - 5, liveSpent: [U], liveEnded: U };
    expect(liveAnew(waiting, null)).toEqual({ liveSpent: [U] });
    const anew = liveArrive(liveAnew(waiting, null), S, null, now);
    expect(anew).toEqual({ liveStart: S, liveSpent: [U] });
    expect(liveStep(anew, working, now + 1).push).toEqual({ token: S, event: "start", times: {} });
    // A spent token is still refused.
    expect(liveArrive(liveAnew(waiting, U), null, U, now)).toEqual({ liveSpent: [U] });
    // The running activity's token handed again (another build of the same app) is that activity, counted from its
    // own start and no longer held; another token, or none, leaves nothing of it.
    const held: LiveFields = { liveStart: S, liveToken: T, liveSince: now - 50, liveHeld: now - 20 };
    expect(liveAnew(held, T)).toEqual({ liveToken: T, liveSince: now - 50 });
    expect(liveArrive(liveAnew(held, T), S, T, now)).toEqual({ liveStart: S, liveToken: T, liveSince: now - 50 });
    expect(liveAnew(held, U)).toEqual({});
    expect(liveAnew(held, null)).toEqual({});
  });
});

describe("the Live Activity through the relay", () => {
  it("keeps the app's tokens beside its device token, refuses one the relay would not send to, and lets them go with it", async () => {
    const phone = await newDevice(150);
    const { host, mac } = await macWith([phone]);
    const [token, start, activity] = [deviceToken(), deviceToken(), deviceToken()];
    await giveLive(mac, phone.device, token, { start, activity });
    const kept = (await stored(host.hostID)).devices![phone.device]!;
    expect(kept).toMatchObject({ pushToken: token, pushEnv: "sandbox", liveStart: start, liveToken: activity });
    expect(kept.liveSince).toBeGreaterThan(nowSeconds() - 5);
    for (const bad of [{ start: start.toUpperCase() }, { activity: "ab" }, { start, activity: `${activity.slice(4)}/../` }]) {
      mac.send({ t: "pushToken", v: 1, id: phone.device, token, env: "sandbox", ...bad });
      expect(await mac.next(), JSON.stringify(bad)).toEqual({ t: "error", v: 1, code: "push_token" });
    }
    expect((await stored(host.hostID)).devices![phone.device]).toEqual(kept);
    // Handed on without them, the push-to-start token goes, and the running activity's is kept but held, as the app may
    // follow a newer activity whose token is to come; all of them go with the device token.
    await giveLive(mac, phone.device, token, {});
    expect((await stored(host.hostID)).devices![phone.device]).toEqual({ tokenHash: phone.tokenHash, pushToken: token, pushEnv: "sandbox",
      liveToken: activity, liveSince: kept.liveSince, liveHeld: expect.any(Number) });
    await giveLive(mac, phone.device, token, { start, activity: null });
    mac.send({ t: "pushToken", v: 1, id: phone.device, token: null });
    await vi.waitFor(async () => expect((await stored(host.hostID)).devices![phone.device]).toEqual({ tokenHash: phone.tokenHash }));
    // A field that is neither a string nor null cannot be read.
    mac.send({ t: "pushToken", v: 1, id: phone.device, token, env: "sandbox", start: 7 });
    expect((await mac.closed).code).toBe(4400);
  });

  it("starts the activity once by push-to-start, updates it by its own token once handed on, and ends it when the work ends", async () => {
    const key = await apnsKey("LIVE242001");
    const phone = await newDevice(151);
    const { host, mac } = await macWith([phone]);
    await turnOn(host.hostID, key);
    const [token, start, activity] = [deviceToken(), deviceToken(), deviceToken()];
    await giveLive(mac, phone.device, token, { start });
    const sent = apnsStandIn();
    // Whatever else a message might carry never reaches a push: the relay reads the two counts alone.
    mac.send({ t: "activity", v: 1, needsYou: 0, working: 2, title: "Refund for order 1042", chat: "c1" });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    const [first] = sent;
    expect(first!.url).toBe(`https://api.sandbox.push.apple.com/3/device/${start}`);
    expect(first!.method).toBe("POST");
    expect(first!.headers.get("apns-push-type")).toBe("liveactivity");
    expect(first!.headers.get("apns-topic")).toBe(`${TOPIC}.push-type.liveactivity`);
    expect(first!.headers.get("apns-priority")).toBe("10");
    await checkBearer(first!, key);
    expect(JSON.parse(first!.body).aps).toMatchObject({ event: "start", "content-state": { status: "working", needsYou: 0, working: 2 },
      alert: { title: { "loc-key": "Manut is working" } } });
    const pushedAt = (await stored(host.hostID)).devices![phone.device]!.livePushed!;
    expect(pushedAt).toBeGreaterThan(nowSeconds() - 5);
    // Its activity's token has not come: a change sends nothing, and no second start.
    mac.send({ t: "activity", v: 1, needsYou: 1, working: 2 });
    await settle(mac, phone.device);
    expect(sent).toHaveLength(1);
    // The app hands the Mac its activity's token, which the Mac hands on: counted from the start, and updated from then on.
    await giveLive(mac, phone.device, token, { start, activity });
    expect((await stored(host.hostID)).devices![phone.device]).toMatchObject({ liveToken: activity, liveSince: pushedAt });
    expect((await stored(host.hostID)).devices![phone.device]!.livePushed).toBeUndefined();
    mac.send({ t: "activity", v: 1, needsYou: 1, working: 2 });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]!.url).toBe(`https://api.sandbox.push.apple.com/3/device/${activity}`);
    expect(sent[1]!.headers.get("apns-priority")).toBe("10");
    const update = JSON.parse(sent[1]!.body).aps as Record<string, number>;
    expect(update).toMatchObject({ event: "update", "content-state": { status: "needs_you", needsYou: 1, working: 2 } });
    expect(update["stale-date"]! - update.timestamp!).toBe(900);
    expect(Number(sent[1]!.headers.get("apns-expiration"))).toBe(update["stale-date"]);
    mac.send({ t: "activity", v: 1, needsYou: 0, working: 1 });
    await vi.waitFor(() => expect(sent).toHaveLength(3));
    expect(sent[2]!.headers.get("apns-priority")).toBe("5");
    // The work ends: the activity ends, showing Done for 20 minutes, and the relay is done with its token.
    mac.send({ t: "activity", v: 1, needsYou: 0, working: 0 });
    await vi.waitFor(() => expect(sent).toHaveLength(4));
    expect(sent[3]!.url).toBe(`https://api.sandbox.push.apple.com/3/device/${activity}`);
    const end = JSON.parse(sent[3]!.body).aps as Record<string, number>;
    expect(end).toMatchObject({ event: "end", "content-state": { status: "done", needsYou: 0, working: 0 } });
    expect(end["dismissal-date"]! - end.timestamp!).toBe(1_200);
    const after = (await stored(host.hostID)).devices![phone.device]!;
    expect(after.liveToken).toBeUndefined();
    expect(after.liveSpent).toEqual([activity]);
    // The Mac hands back what it last knew, as at every `ready`: the ended activity is not brought back, and new work
    // starts a new one.
    await giveLive(mac, phone.device, token, { start, activity });
    mac.send({ t: "activity", v: 1, needsYou: 0, working: 0 });
    mac.send({ t: "activity", v: 1, needsYou: 0, working: 1 });
    await vi.waitFor(() => expect(sent).toHaveLength(5));
    expect(sent[4]!.url).toBe(`https://api.sandbox.push.apple.com/3/device/${start}`);
    expect(JSON.parse(sent[4]!.body).aps.event).toBe("start");
    for (const request of sent) {
      expect(liveBodyProblems(request.body)).toEqual([]);
      expect(request.body).not.toContain("Refund");
    }
  });

  it("keeps the stale date inside the activity's eight hours, and starts a new activity once they are over", async () => {
    const key = await apnsKey("LIVE242002");
    const phone = await newDevice(152);
    const { host, mac } = await macWith([phone]);
    await turnOn(host.hostID, key);
    const [token, start, activity] = [deviceToken(), deviceToken(), deviceToken()];
    await giveLive(mac, phone.device, token, { start, activity });
    // The activity began nearly eight hours ago.
    const since = nowSeconds() - LIVE_LIMIT_SECONDS + 120;
    await setLiveSince(host.hostID, phone.device, since);
    const sent = apnsStandIn();
    mac.send({ t: "activity", v: 1, needsYou: 0, working: 1 });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    const update = JSON.parse(sent[0]!.body).aps as Record<string, unknown>;
    expect(update.event).toBe("update");
    expect(update["stale-date"]).toBe(since + LIVE_LIMIT_SECONDS);
    expect(Number(sent[0]!.headers.get("apns-expiration"))).toBe(since + LIVE_LIMIT_SECONDS);
    // Past them iOS has ended it, so no end goes to it, and work that goes on starts a new one.
    await setLiveSince(host.hostID, phone.device, nowSeconds() - LIVE_LIMIT_SECONDS - 1);
    mac.send({ t: "activity", v: 1, needsYou: 0, working: 1 });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]!.url).toBe(`https://api.sandbox.push.apple.com/3/device/${start}`);
    expect(JSON.parse(sent[1]!.body).aps.event).toBe("start");
    expect((await stored(host.hostID)).devices![phone.device]!.liveSpent).toEqual([activity]);
    for (const request of sent) expect(liveBodyProblems(request.body)).toEqual([]);
  });

  it("ends a running activity at once, off the Lock Screen, when the device is unpaired", async () => {
    const key = await apnsKey("LIVE242003");
    const phone = await newDevice(153);
    const { host, mac } = await macWith([phone]);
    await turnOn(host.hostID, key);
    const activity = deviceToken();
    await giveLive(mac, phone.device, deviceToken(), { activity });
    const sent = apnsStandIn();
    mac.send({ t: "revoke", v: 1, id: phone.device });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.url).toBe(`https://api.sandbox.push.apple.com/3/device/${activity}`);
    const end = JSON.parse(sent[0]!.body).aps as Record<string, number>;
    expect(end).toMatchObject({ event: "end", "content-state": { status: "done", needsYou: 0, working: 0 } });
    expect(end["dismissal-date"]).toBeLessThan(end.timestamp!);
    expect(liveBodyProblems(sent[0]!.body)).toEqual([]);
    expect((await stored(host.hostID)).devices).toEqual({});
  });

  it("forgets an activity token APNs says is gone without telling the Mac, and the device token's 410 takes them all", async () => {
    const key = await apnsKey("LIVE242004");
    const phone = await newDevice(154);
    const { host, mac } = await macWith([phone]);
    await turnOn(host.hostID, key);
    const [token, start, activity] = [deviceToken(), deviceToken(), deviceToken()];
    await giveLive(mac, phone.device, token, { start, activity });
    const sent = apnsStandIn(() => 410);
    mac.send({ t: "activity", v: 1, needsYou: 0, working: 1 });
    await vi.waitFor(async () => expect((await stored(host.hostID)).devices![phone.device]!.liveToken).toBeUndefined());
    expect(sent).toHaveLength(1);
    expect((await stored(host.hostID)).devices![phone.device]).toMatchObject({ liveStart: start, liveSpent: [activity] });
    await settle(mac, phone.device);
    // The device token gone (an alert's 410): the activity's tokens go with it.
    mac.send({ t: "push", v: 1, kind: "decision" });
    expect(await mac.next()).toEqual({ t: "pushToken", v: 1, id: phone.device, token: null });
    expect((await stored(host.hostID)).devices![phone.device]).toEqual({ tokenHash: phone.tokenHash });
  });

  it("takes back a start or an end APNs did not take, tells the Mac, and sends it with the next counts", async () => {
    const key = await apnsKey("LIVE242007");
    const phone = await newDevice(158);
    const { host, mac } = await macWith([phone]);
    await turnOn(host.hostID, key);
    const [token, start, activity] = [deviceToken(), deviceToken(), deviceToken()];
    await giveLive(mac, phone.device, token, { start });
    let status = 500;
    const sent = apnsStandIn(() => status);
    // The start is not taken: the Mac hears it, and nothing holds the next start back.
    mac.send({ t: "activity", v: 1, needsYou: 0, working: 1 });
    expect(await mac.next()).toEqual({ t: "error", v: 1, code: "activity_failed" });
    expect(sent).toHaveLength(1);
    expect((await stored(host.hostID)).devices![phone.device]).toMatchObject({ liveStart: start });
    expect((await stored(host.hostID)).devices![phone.device]!.livePushed).toBeUndefined();
    status = 200;
    mac.send({ t: "activity", v: 1, needsYou: 0, working: 1 });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]!.url).toBe(`https://api.sandbox.push.apple.com/3/device/${start}`);
    // Its activity's token comes, and the work ends, but the end is not taken: the token is given back, and the next
    // counts end the activity.
    await giveLive(mac, phone.device, token, { start, activity });
    status = 429;
    mac.send({ t: "activity", v: 1, needsYou: 0, working: 0 });
    expect(await mac.next()).toEqual({ t: "error", v: 1, code: "activity_failed" });
    expect((await stored(host.hostID)).devices![phone.device]).toMatchObject({ liveToken: activity });
    expect((await stored(host.hostID)).devices![phone.device]!.liveSpent).toBeUndefined();
    status = 200;
    mac.send({ t: "activity", v: 1, needsYou: 0, working: 0 });
    await vi.waitFor(() => expect(sent).toHaveLength(4));
    expect(sent[3]!.url).toBe(`https://api.sandbox.push.apple.com/3/device/${activity}`);
    expect(JSON.parse(sent[3]!.body).aps.event).toBe("end");
    // Taken, so the Mac hears nothing, and the relay is done with the token.
    await settle(mac, phone.device);
    expect((await stored(host.hostID)).devices![phone.device]).toMatchObject({ liveSpent: [activity] });
    expect((await stored(host.hostID)).devices![phone.device]!.liveToken).toBeUndefined();
    for (const request of sent) expect(liveBodyProblems(request.body)).toEqual([]);
  });

  it.each([200, 410])("settles a held end failure after APNs answers the successor start with %i", async (status) => {
    const key = await apnsKey("LIVE242021");
    const phone = await newDevice(173);
    const { host, mac } = await macWith([phone]);
    await turnOn(host.hostID, key);
    const [token, start, activity] = [deviceToken(), deviceToken(), deviceToken()];
    await giveLive(mac, phone.device, token, { start, activity });
    const end = Promise.withResolvers<number>();
    const sent = apnsStandIn((url) => url.endsWith(`/${start}`) ? status : sent.length === 1 ? end.promise : 200);
    try {
      mac.send({ t: "activity", v: 1, needsYou: 0, working: 0 });
      await vi.waitFor(() => expect(sent).toHaveLength(1));
      expect(JSON.parse(sent[0]!.body).aps.event).toBe("end");
      mac.send({ t: "activity", v: 1, needsYou: 0, working: 1 });
      await vi.waitFor(() => expect(sent).toHaveLength(2));
      expect(sent[1]!.url).toBe(`https://api.sandbox.push.apple.com/3/device/${start}`);
      expect(JSON.parse(sent[1]!.body).aps.event).toBe("start");
      if (status === 410) {
        await vi.waitFor(async () => expect((await stored(host.hostID)).devices![phone.device]!.liveStart).toBeUndefined());
      }
    } finally {
      end.resolve(500);
    }
    expect(await mac.next()).toEqual({ t: "error", v: 1, code: "activity_failed" });
    const after = (await stored(host.hostID)).devices![phone.device]!;
    expect(after.liveToken).toBe(status === 200 ? undefined : activity);
    const beforeRetry = (await stored(host.hostID)).activities;
    mac.send({ t: "activity", v: 1, needsYou: 0, working: 2 });
    await settle(mac, phone.device);
    if (status === 200) {
      expect(after.liveSpent).toContain(activity);
      expect((await stored(host.hostID)).activities).toEqual(beforeRetry);
      expect(sent).toHaveLength(2);
    } else {
      await vi.waitFor(() => expect(sent).toHaveLength(3));
      expect(sent[2]!.url).toBe(`https://api.sandbox.push.apple.com/3/device/${activity}`);
      expect(JSON.parse(sent[2]!.body).aps.event).toBe("update");
    }
  });

  it("sends nothing without a provider token, takes the start back and tells the Mac", async () => {
    const key = await apnsKey("LIVE242008");
    const phone = await newDevice(159);
    const { host, mac } = await macWith([phone]);
    // The relay is on, but the key's own object has no key to sign with.
    await setEnv(relayStub(host.hostID), apnsSettings(key));
    const start = deviceToken();
    await giveLive(mac, phone.device, deviceToken(), { start });
    const sent = apnsStandIn();
    mac.send({ t: "activity", v: 1, needsYou: 1, working: 0 });
    expect(await mac.next()).toEqual({ t: "error", v: 1, code: "activity_failed" });
    expect(sent).toEqual([]);
    expect((await stored(host.hostID)).devices![phone.device]!.livePushed).toBeUndefined();
    await setEnv(signerStub(key.keyId), apnsSettings(key));
    mac.send({ t: "activity", v: 1, needsYou: 1, working: 0 });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.url).toBe(`https://api.sandbox.push.apple.com/3/device/${start}`);
    expect(JSON.parse(sent[0]!.body).aps.event).toBe("start");
  });

  it("sends no update decided for a device unpaired, or whose tokens went or changed, while the provider token came, but every end", async () => {
    const key = await apnsKey("LIVE242010");
    const [phone, other] = [await newDevice(161), await newDevice(162)];
    const { host, mac } = await macWith([phone, other]);
    await turnOn(host.hostID, key);
    const [token, activity] = [deviceToken(), deviceToken()];
    await giveLive(mac, phone.device, token, { activity });
    const all = apnsStandIn(() => 500);
    // Only this test's own pushes count: its activity token is its own.
    const sent = () => all.filter((r) => r.url.endsWith(`/3/device/${activity}`));
    const now = nowSeconds();
    // The relay's own sender, as `activity` calls it once it has decided: the interleaving itself cannot be timed from
    // outside, so each case hands it what was decided before the registration changed.
    const send = (owner: string | null, event: "update" | "end" = "update", id = phone.device) =>
      runInDurableObject(relayStub(host.hostID), (instance: RelayObject) => instance["sendLive"](apnsConfig(instance["relayEnv"])!,
        [{ token: activity, event, times: event === "end" ? { dismissAt: now + 1_200, expireAt: now + 3_600 } : { staleAt: now + 900 }, id,
          env: "sandbox", owner }], activityContent(0, event === "end" ? 0 : 1)!, now));
    // Decided for a token the device no longer has, or for a device with none: nothing goes, and no failure is told.
    expect(await send(deviceToken())).toBe(true);
    expect(await send(token, "update", other.device)).toBe(true);
    // Nor an update to an activity token the app took away meanwhile: it belongs to an activity being ended.
    await giveLive(mac, phone.device, token, { activity: null });
    expect(await send(token)).toBe(true);
    expect(sent()).toEqual([]);
    await giveLive(mac, phone.device, token, { activity });
    // Decided for the tokens it has, it goes, and the stand-in's 500 is a failure the Mac hears of.
    expect(await send(token)).toBe(false);
    expect(sent()).toHaveLength(1);
    // Unpaired: `revoke` ends the running activity itself, with an end that has no owner, since the device is already
    // forgotten; and no update decided before goes any more.
    mac.send({ t: "revoke", v: 1, id: phone.device });
    await vi.waitFor(() => expect(sent()).toHaveLength(2));
    expect(JSON.parse(sent()[1]!.body).aps.event).toBe("end");
    expect(Object.keys((await stored(host.hostID)).devices!)).toEqual([other.device]);
    expect(await send(token)).toBe(true);
    expect(sent()).toHaveLength(2);
    // An end decided before the unpair still goes, off the Lock Screen at once: it had spent its token, so `revoke`
    // found no activity to end.
    expect(await send(token, "end")).toBe(false);
    expect(sent()).toHaveLength(3);
    const end = JSON.parse(sent()[2]!.body).aps as Record<string, number | string>;
    expect(end.event).toBe("end");
    expect(end["dismissal-date"]).toBeLessThan(end.timestamp as number);
  });

  it("gives a failed end back only to the registration that decided it", async () => {
    const key = await apnsKey("LIVE242011");
    const phone = await newDevice(163);
    const { host, mac } = await macWith([phone]);
    await turnOn(host.hostID, key);
    const [token, activity, next] = [deviceToken(), deviceToken(), deviceToken()];
    await giveLive(mac, phone.device, token, { activity });
    let state: DurableObjectState | null = null;
    await runInDurableObject(relayStub(host.hostID), (_instance, s) => {
      state = s;
    });
    // While the end is out, the phone's registration changes (a new device token, as after a reinstall), and APNs fails
    // the end.
    apnsStandIn(async () => {
      const devices = (await state!.storage.get<Record<string, StoredDevice>>("devices"))!;
      devices[phone.device] = { ...devices[phone.device]!, pushToken: next };
      await state!.storage.put("devices", devices);
      return 500;
    });
    mac.send({ t: "activity", v: 1, needsYou: 0, working: 0 });
    expect(await mac.next()).toEqual({ t: "error", v: 1, code: "activity_failed" });
    const after = (await stored(host.hostID)).devices![phone.device]!;
    expect(after.pushToken).toBe(next);
    expect(after.liveToken).toBeUndefined();
    expect(after.liveSpent).toEqual([activity]);
  });

  it("lets a start whose token APNs says is gone hold nothing back, so the app's next start token starts one", async () => {
    const key = await apnsKey("LIVE242009");
    const phone = await newDevice(160);
    const { host, mac } = await macWith([phone]);
    await turnOn(host.hostID, key);
    const [token, start, next] = [deviceToken(), deviceToken(), deviceToken()];
    await giveLive(mac, phone.device, token, { start });
    let status = 410;
    const sent = apnsStandIn(() => status);
    mac.send({ t: "activity", v: 1, needsYou: 0, working: 1 });
    await vi.waitFor(async () => expect((await stored(host.hostID)).devices![phone.device]!.liveSpent).toEqual([start]));
    const after = (await stored(host.hostID)).devices![phone.device]!;
    expect(after.liveStart).toBeUndefined();
    expect(after.livePushed).toBeUndefined();
    // A gone token is not a failure the Mac is told of: the app hands its tokens again at its next session.
    await settle(mac, phone.device);
    status = 200;
    await giveLive(mac, phone.device, token, { start: next });
    mac.send({ t: "activity", v: 1, needsYou: 0, working: 1 });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]!.url).toBe(`https://api.sandbox.push.apple.com/3/device/${next}`);
    expect(JSON.parse(sent[1]!.body).aps.event).toBe("start");
  });

  it("starts no second activity while the app follows a newer one whose token is still to come", async () => {
    const key = await apnsKey("LIVE242012");
    const phone = await newDevice(164);
    const { host, mac } = await macWith([phone]);
    await turnOn(host.hostID, key);
    const [token, start, old, replacement] = [deviceToken(), deviceToken(), deviceToken(), deviceToken()];
    await giveLive(mac, phone.device, token, { start, activity: old });
    const since = (await stored(host.hostID)).devices![phone.device]!.liveSince!;
    const sent = apnsStandIn();
    const mine = () => sent.filter((request) => [start, old, replacement].some((t) => request.url.endsWith(`/3/device/${t}`)));
    // The app follows a newer activity and takes the old one's token away before the new one's comes. The Mac hands that
    // on and sends its counts at once, and again: the push-to-start token is there, and still no start goes.
    await giveLive(mac, phone.device, token, { start, activity: null });
    mac.send({ t: "activity", v: 1, needsYou: 0, working: 2 });
    await settle(mac, phone.device);
    mac.send({ t: "activity", v: 1, needsYou: 1, working: 2 });
    await settle(mac, phone.device);
    expect(mine()).toHaveLength(0);
    const held = (await stored(host.hostID)).devices![phone.device]!;
    expect(held).toMatchObject({ liveStart: start, liveToken: old, liveSince: since });
    expect(held.liveHeld).toBeGreaterThan(nowSeconds() - 5);
    expect(held.livePushed).toBeUndefined();
    // The newer one's token comes: it is the activity updated from then on, counted from when it came.
    const before = nowSeconds();
    await giveLive(mac, phone.device, token, { start, activity: replacement });
    const kept = (await stored(host.hostID)).devices![phone.device]!;
    expect(kept).toMatchObject({ liveToken: replacement });
    expect(kept.liveSince).toBeGreaterThanOrEqual(before);
    expect(kept.liveHeld).toBeUndefined();
    mac.send({ t: "activity", v: 1, needsYou: 1, working: 2 });
    await vi.waitFor(() => expect(mine()).toHaveLength(1));
    expect(mine()[0]!.url).toBe(`https://api.sandbox.push.apple.com/3/device/${replacement}`);
    expect(JSON.parse(mine()[0]!.body).aps.event).toBe("update");
  });

  it("sends nothing and counts nothing while APNs is off or no device has a Live Activity token, and refuses counts it cannot read", async () => {
    const key = await apnsKey("LIVE242005");
    const phone = await newDevice(155);
    const { host, mac } = await macWith([phone]);
    await turnOn(host.hostID, key, { APNS_ENABLED: "" });
    await giveLive(mac, phone.device, deviceToken(), { start: deviceToken() });
    const sent = apnsStandIn();
    mac.send({ t: "activity", v: 1, needsYou: 1, working: 0 });
    await settle(mac, phone.device);
    await setEnv(relayStub(host.hostID), { APNS_ENABLED: "1" });
    await giveLive(mac, phone.device, deviceToken(), {});
    mac.send({ t: "activity", v: 1, needsYou: 1, working: 0 });
    await settle(mac, phone.device);
    expect(sent).toEqual([]);
    expect((await stored(host.hostID)).activities).toBeUndefined();
    for (const bad of [{ needsYou: -1, working: 0 }, { needsYou: 1 }, { needsYou: "1", working: 0 }, { needsYou: 0, working: 1_000 },
      { needsYou: 0.5, working: 0 }]) {
      const other = await macWith([await newDevice(156)]);
      other.mac.send({ t: "activity", v: 1, ...bad });
      expect((await other.mac.closed).code, JSON.stringify(bad)).toBe(4400);
    }
  });

  it("sends on at most activitiesPerHour counts in a clock hour, and again in the next", async () => {
    const key = await apnsKey("LIVE242006");
    const phone = await newDevice(157);
    const { host, mac } = await macWith([phone]);
    await turnOn(host.hostID, key);
    await giveLive(mac, phone.device, deviceToken(), { activity: deviceToken() });
    const sent = apnsStandIn();
    const allowance = RelayObject.activitiesPerHour;
    const clock = RelayObject.hourClock;
    // The relay's clock held in the middle of one hour, so the three counts fall in it even when a real hour ends
    // between two of them.
    const HOUR = 3_600_000;
    const hour = 500_000;
    RelayObject.activitiesPerHour = 2;
    RelayObject.hourClock = () => hour * HOUR + HOUR / 2;
    try {
      mac.send({ t: "activity", v: 1, needsYou: 0, working: 1 });
      mac.send({ t: "activity", v: 1, needsYou: 0, working: 2 });
      await vi.waitFor(() => expect(sent).toHaveLength(2));
      mac.send({ t: "activity", v: 1, needsYou: 0, working: 3 });
      expect(await mac.next()).toEqual({ t: "error", v: 1, code: "activity_limit" });
      expect(sent).toHaveLength(2);
      expect((await stored(host.hostID)).activities).toEqual({ hour, count: 2 });
      // The next hour has its own allowance.
      RelayObject.hourClock = () => (hour + 1) * HOUR + HOUR / 2;
      mac.send({ t: "activity", v: 1, needsYou: 0, working: 4 });
      await vi.waitFor(() => expect(sent).toHaveLength(3));
      expect((await stored(host.hostID)).activities).toEqual({ hour: hour + 1, count: 1 });
    } finally {
      RelayObject.activitiesPerHour = allowance;
      RelayObject.hourClock = clock;
    }
  });

  it("charges the hour's allowance only for counts that ask for a push, and keeps no push a count past it decided", async () => {
    const key = await apnsKey("LIVE242013");
    const phone = await newDevice(165);
    const { host, mac } = await macWith([phone]);
    await turnOn(host.hostID, key);
    const [token, start, activity] = [deviceToken(), deviceToken(), deviceToken()];
    await giveLive(mac, phone.device, token, { start });
    const sent = apnsStandIn();
    const allowance = RelayObject.activitiesPerHour;
    const clock = RelayObject.hourClock;
    const HOUR = 3_600_000;
    const hour = 500_000;
    RelayObject.activitiesPerHour = 2;
    RelayObject.hourClock = () => hour * HOUR + HOUR / 2;
    try {
      // The start is charged. The counts while its activity's token is still to come send nothing and are not charged,
      // so they leave the allowance to the counts that will update it.
      mac.send({ t: "activity", v: 1, needsYou: 0, working: 1 });
      await vi.waitFor(() => expect(sent).toHaveLength(1));
      for (const working of [2, 3, 4]) mac.send({ t: "activity", v: 1, needsYou: 0, working });
      await settle(mac, phone.device);
      expect(sent).toHaveLength(1);
      expect((await stored(host.hostID)).activities).toEqual({ hour, count: 1 });
      // Its token comes: the next count updates it, and is charged.
      await giveLive(mac, phone.device, token, { start, activity });
      mac.send({ t: "activity", v: 1, needsYou: 0, working: 5 });
      await vi.waitFor(() => expect(sent).toHaveLength(2));
      expect((await stored(host.hostID)).activities).toEqual({ hour, count: 2 });
      // Past the allowance the end the work's end asks for is not sent, nor kept as sent: the activity is still the
      // device's, and the same count in the next hour ends it.
      mac.send({ t: "activity", v: 1, needsYou: 0, working: 0 });
      expect(await mac.next()).toEqual({ t: "error", v: 1, code: "activity_limit" });
      expect(sent).toHaveLength(2);
      expect((await stored(host.hostID)).devices![phone.device]).toMatchObject({ liveToken: activity });
      RelayObject.hourClock = () => (hour + 1) * HOUR + HOUR / 2;
      mac.send({ t: "activity", v: 1, needsYou: 0, working: 0 });
      await vi.waitFor(() => expect(sent).toHaveLength(3));
      expect(sent[2]!.url).toBe(`https://api.sandbox.push.apple.com/3/device/${activity}`);
      expect(JSON.parse(sent[2]!.body).aps.event).toBe("end");
    } finally {
      RelayObject.activitiesPerHour = allowance;
      RelayObject.hourClock = clock;
    }
  });

  it("marks a waiting start not to go by a count that says the work is done, even one past the hour's allowance", async () => {
    const key = await apnsKey("LIVE242016");
    const [phone, other] = [await newDevice(168), await newDevice(169)];
    const { host, mac } = await macWith([phone, other]);
    await turnOn(host.hostID, key);
    const [token, start, activity] = [deviceToken(), deviceToken(), deviceToken()];
    await giveLive(mac, phone.device, token, { start });
    await giveLive(mac, other.device, deviceToken(), { activity });
    // A count of work decided the phone's start at `now`, and the start waits for its provider token.
    const now = nowSeconds();
    await setLive(host.hostID, phone.device, { livePushed: now });
    const sent = apnsStandIn();
    const allowance = RelayObject.activitiesPerHour;
    RelayObject.activitiesPerHour = 0;
    try {
      // The work ends with no allowance left this hour: the other phone's end does not go, and its activity is still
      // its own, but the phone's waiting start is marked all the same.
      mac.send({ t: "activity", v: 1, needsYou: 0, working: 0 });
      expect(await mac.next()).toEqual({ t: "error", v: 1, code: "activity_limit" });
      const devices = (await stored(host.hostID)).devices!;
      expect(devices[other.device]).toMatchObject({ liveToken: activity });
      expect(devices[phone.device]).toMatchObject({ livePushed: now, liveDone: expect.any(Number) });
    } finally {
      RelayObject.activitiesPerHour = allowance;
    }
    // So once its provider token is in hand the start does not go, which is no failure, and settled as not sent it
    // holds nothing back.
    const ok = await runInDurableObject(relayStub(host.hostID), (instance: RelayObject) => instance["sendLive"](apnsConfig(instance["relayEnv"])!,
      [{ token: start, event: "start", times: {}, id: phone.device, env: "sandbox", owner: token }], activityContent(0, 1)!, now));
    expect(ok).toBe(true);
    expect(sent).toEqual([]);
    expect((await stored(host.hostID)).devices![phone.device]).toEqual({ tokenHash: phone.tokenHash, pushToken: token, pushEnv: "sandbox",
      liveStart: start });
  });

  it("starts an activity with the Mac's latest counts, should newer ones come while the start waits, and ends one with its own", async () => {
    const key = await apnsKey("LIVE242015");
    const phone = await newDevice(167);
    const { host, mac } = await macWith([phone]);
    await turnOn(host.hostID, key);
    const [token, start, activity] = [deviceToken(), deviceToken(), deviceToken()];
    await giveLive(mac, phone.device, token, { start });
    const sent = apnsStandIn();
    // A count of work decided the phone's start at `now`, and while the start waits for its provider token the Mac's
    // next counts come: someone is needed now. They ask for no push of their own, as the start is still to go.
    const now = nowSeconds();
    await setLive(host.hostID, phone.device, { livePushed: now });
    mac.send({ t: "activity", v: 1, needsYou: 1, working: 0 });
    await settle(mac, phone.device);
    expect(sent).toEqual([]);
    // The relay's own sender, handed what the count at `now` decided, as `activity` calls it once the provider token
    // came (the interleaving cannot be timed from outside).
    const send = (push: { token: string; event: "start" | "end"; times: { dismissAt?: number } }, needsYou: number, working: number) =>
      runInDurableObject(relayStub(host.hostID), (instance: RelayObject) => instance["sendLive"](apnsConfig(instance["relayEnv"])!,
        [{ ...push, id: phone.device, env: "sandbox", owner: token }], activityContent(needsYou, working)!, now));
    // The start is its activity's only push until the app hands that activity's token on, so it shows the latest
    // counts, stamped with when they came.
    expect(await send({ token: start, event: "start", times: {} }, 0, 1)).toBe(true);
    expect(sent).toHaveLength(1);
    const begun = JSON.parse(sent[0]!.body).aps as Record<string, unknown>;
    expect(begun).toMatchObject({ event: "start", "content-state": { status: "needs_you", needsYou: 1, working: 0 },
      alert: { title: { "loc-key": LIVE_ALERT_KEYS.needs_you } } });
    expect(begun.timestamp).toBeGreaterThanOrEqual(now);
    expect(begun["stale-date"]).toBe((begun.timestamp as number) + 900);
    // An end shows the counts that decided it, "Done", whatever came since: work going on again is a new activity's.
    mac.send({ t: "activity", v: 1, needsYou: 0, working: 2 });
    await settle(mac, phone.device);
    expect(await send({ token: activity, event: "end", times: { dismissAt: now + 1_200 } }, 0, 0)).toBe(true);
    expect(sent).toHaveLength(2);
    expect(JSON.parse(sent[1]!.body).aps).toMatchObject({ event: "end", timestamp: now, "content-state": { status: "done", needsYou: 0, working: 0 } });
    for (const request of sent) expect(liveBodyProblems(request.body)).toEqual([]);
  });

  it("keeps a start's hold while the same registration hands its tokens again, and none of an old registration's", async () => {
    const key = await apnsKey("LIVE242014");
    const phone = await newDevice(166);
    const { host, mac } = await macWith([phone]);
    await turnOn(host.hostID, key);
    const [token, start, reinstalled, restart] = [deviceToken(), deviceToken(), deviceToken(), deviceToken()];
    await giveLive(mac, phone.device, token, { start });
    const sent = apnsStandIn();
    const pushed = async () => (await stored(host.hostID)).devices![phone.device]!.livePushed;
    mac.send({ t: "activity", v: 1, needsYou: 0, working: 1 });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    // The Mac hands the same registration on again, as at every `ready`, while the started activity's token is still
    // to come: the start's hold stays, and no second start goes.
    await giveLive(mac, phone.device, token, { start });
    expect(await pushed()).toBeGreaterThan(nowSeconds() - 5);
    mac.send({ t: "activity", v: 1, needsYou: 0, working: 2 });
    await settle(mac, phone.device);
    expect(sent).toHaveLength(1);
    // The app installed again: a new device token and push-to-start token. Deleting the app ended its activities, so
    // the old start holds nothing back, and the next count starts one by the new token.
    await giveLive(mac, phone.device, reinstalled, { start: restart });
    expect(await pushed()).toBeUndefined();
    mac.send({ t: "activity", v: 1, needsYou: 0, working: 2 });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]!.url).toBe(`https://api.sandbox.push.apple.com/3/device/${restart}`);
    // Another environment alone, another build of the app, is a new registration too.
    mac.send({ t: "pushToken", v: 1, id: phone.device, token: reinstalled, env: "production", start: restart });
    await settle(mac, phone.device);
    expect((await stored(host.hostID)).devices![phone.device]).toMatchObject({ pushEnv: "production", liveStart: restart });
    expect(await pushed()).toBeUndefined();
    mac.send({ t: "activity", v: 1, needsYou: 0, working: 2 });
    await vi.waitFor(() => expect(sent).toHaveLength(3));
    expect(sent[2]!.url).toBe(`https://api.push.apple.com/3/device/${restart}`);
    for (const request of sent) expect(JSON.parse(request.body).aps.event).toBe("start");
  });

  it("sends and settles a push only for the registration it was decided for, its environment included", async () => {
    const key = await apnsKey("LIVE242017");
    const phone = await newDevice(171);
    const { host, mac } = await macWith([phone]);
    await turnOn(host.hostID, key);
    const [token, activity] = [deviceToken(), deviceToken()];
    await giveLive(mac, phone.device, token, { activity });
    // Another build of the app hands the same tokens for the other environment: a new registration, which keeps the
    // running activity's token, handed again.
    mac.send({ t: "pushToken", v: 1, id: phone.device, token, env: "production", activity });
    await settle(mac, phone.device);
    expect((await stored(host.hostID)).devices![phone.device]).toMatchObject({ pushEnv: "production", liveToken: activity });
    const sent = apnsStandIn(() => 410);
    const now = nowSeconds();
    // The relay's own sender, handed pushes decided for the old environment before the change.
    const send = (event: "update" | "end") => runInDurableObject(relayStub(host.hostID), (instance: RelayObject) => instance["sendLive"](
      apnsConfig(instance["relayEnv"])!, [{ token: activity, event, times: event === "end" ? { dismissAt: now + 1_200 } : { staleAt: now + 900 },
        id: phone.device, env: "sandbox", owner: token }], activityContent(0, event === "end" ? 0 : 1)!, now));
    // An update does not go to the environment the device left.
    expect(await send("update")).toBe(true);
    expect(sent).toEqual([]);
    // An end goes, and that environment's 410 spends nothing of the registration the device has now.
    expect(await send("end")).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe(`https://api.sandbox.push.apple.com/3/device/${activity}`);
    const kept = (await stored(host.hostID)).devices![phone.device]!;
    expect(kept).toMatchObject({ pushEnv: "production", liveToken: activity });
    expect(kept.liveSpent).toBeUndefined();
  });

  it("marks a waiting start by a count that says the work is done, though the Mac last handed the phone no token", async () => {
    const key = await apnsKey("LIVE242018");
    const phone = await newDevice(172);
    const { host, mac } = await macWith([phone]);
    await turnOn(host.hostID, key);
    const [token, start] = [deviceToken(), deviceToken()];
    await giveLive(mac, phone.device, token, { start });
    // A count of work decided the phone's start at `now`, and the start waits for its provider token.
    const now = nowSeconds();
    await setLive(host.hostID, phone.device, { livePushed: now });
    const sent = apnsStandIn();
    // Meanwhile the Mac hands the phone on with no Live Activity token, the work ends, and the push-to-start token
    // comes back.
    await giveLive(mac, phone.device, token, {});
    expect((await stored(host.hostID)).devices![phone.device]).toEqual({ tokenHash: phone.tokenHash, pushToken: token, pushEnv: "sandbox",
      livePushed: now });
    mac.send({ t: "activity", v: 1, needsYou: 0, working: 0 });
    await settle(mac, phone.device);
    expect((await stored(host.hostID)).devices![phone.device]!.liveDone).toBeGreaterThanOrEqual(now);
    await giveLive(mac, phone.device, token, { start });
    // So once its provider token is in hand the start does not go, which is no failure the Mac would be told of.
    const ok = await runInDurableObject(relayStub(host.hostID), (instance: RelayObject) => instance["sendLive"](apnsConfig(instance["relayEnv"])!,
      [{ token: start, event: "start", times: {}, id: phone.device, env: "sandbox", owner: token }], activityContent(0, 1)!, now));
    expect(ok).toBe(true);
    expect(sent).toEqual([]);
  });
});
