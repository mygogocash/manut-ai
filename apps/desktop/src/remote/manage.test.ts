import { DecisionChallenges, decisionChallenge, fromBase64Url, toBase64Url, verifyPasskeyRegistration } from "@manut/remote-channel";
import { expect, it, vi } from "vitest";
import { Server } from "./serve";
import type { Grant } from "./levels";
import { FakeChats } from "./testkit/chats";
import { TestAuthenticator } from "./testkit/phone";
import { RP, macHarness, pairPhone, turnOn, waitFor } from "./testkit/harness";
import { ManualClock, settle } from "./testkit/clock";
import { machineText } from "./manage";

const A = "0B5C2D11-7E4A-4F0B-9C3D-2A1B3C4D5E6F";
const B = "E621E1F8-C36C-495A-93FC-0C247A3E6E5F";
const MANAGER: Grant = { level: "work", terminal: false, manage: true };
const WATCH: Grant = { level: "watch", terminal: false, manage: false };
const clock = () => new ManualClock();

async function setup() {
  const time = clock(), auth = new TestAuthenticator(71), challenge = new Uint8Array(32).fill(8);
  const key = await verifyPasskeyRegistration(await auth.create(RP, challenge), { rp: RP, challenge });
  if (!key.ok) throw new Error(key.refused);
  const grants = new Map([[A, MANAGER], [B, WATCH]]);
  const devices = {
    connections: vi.fn(() => [{ id: B, name: "Phone", grant: WATCH, lastSeen: 1 }]),
    setLevel: vi.fn(async () => {}), pairCode: vi.fn(async () => ({ phase: "showing", link: "test-only-link" })), pairAllow: vi.fn(async () => true),
  };
  const manage = { update: vi.fn(async () => null), report: vi.fn(async () => "Masked report") };
  const status = { name: "Mini", memory: null, atOnce: 2, working: 0, waiting: 0, disk: { level: "ok" as const, free: 100 }, agents: [], version: "0.8.0", update: { newest: "0.9.0", state: "idle" as const, reason: null }, pairing: { phase: "showing", link: "test-only-link" } };
  const work = { status: vi.fn(async () => ({ ...status })), projects: async () => [], start: vi.fn(), send: vi.fn(), picture: async () => null };
  const pushSession = vi.fn(), seen = vi.fn(async () => {});
  const chats = new FakeChats();
  const server = new Server({ chats, actions: chats.actions, challenges: new DecisionChallenges(), rp: RP, now: () => time.now,
    phones: { has: (id) => grants.has(id), passkey: () => key.passkey, grant: (id) => grants.get(id), seen },
    work, manage, devices, timers: time, pushSession, push: () => {} });
  let id = 0;
  const send = async (request: Record<string, unknown>, device = A, session = "one") => (await server.handle(device, new TextEncoder().encode(JSON.stringify({ ...request, id: ++id })), session))[0]!;
  const sign = async (c: Record<string, unknown>) => {
    const bytes = await decisionChallenge(fromBase64Url(String(c.nonce)), { deviceId: A, requestId: String(c.binding), revision: 1, optionId: String(c.option) });
    const proof = await auth.get(RP, bytes);
    return { challengeId: c.nonce, credentialId: toBase64Url(proof.credentialId), clientDataJSON: toBase64Url(proof.clientDataJSON), authenticatorData: toBase64Url(proof.authenticatorData), signature: toBase64Url(proof.signature) };
  };
  const act = async (r: Record<string, unknown>) => { const c = await send(r); return c.t === "challenge" ? send({ ...r, passkey: await sign(c) }) : c; };
  await send({ t: "status" });
  return { time, server, grants, manage, devices, status, work, send, sign, act, pushSession, seen };
}

const requests = [{ t: "update", now: false, turns: [] }, { t: "report" }, { t: "pair_code" }, { t: "pair_allow", digits: "1234", grant: WATCH }, { t: "set_level", device: B, grant: WATCH }];
it.each(requests)("Manage required before lookup or challenge for %j", async (request) => {
  const s = await setup();
  for (const level of ["watch", "answer", "work"] as const) {
    s.grants.set(A, { level, terminal: false, manage: false });
    expect(await s.send(request)).toMatchObject({ t: "refused", reason: "level" });
  }
  expect(s.manage.update).not.toHaveBeenCalled(); expect(s.manage.report).not.toHaveBeenCalled();
  expect(s.devices.pairCode).not.toHaveBeenCalled(); expect(s.devices.pairAllow).not.toHaveBeenCalled(); expect(s.devices.setLevel).not.toHaveBeenCalled();
  s.grants.set(A, MANAGER);
  expect((await s.act(request)).t).toBe(request.t === "report" || request.t === "pair_code" ? request.t : "done");
});

it.each(["address", "url", "file", "version", "endpoint", "mode", "extra"])("update refuses extra %s before authentication or install", async (field) => {
  const s = await setup();
  expect(await s.send({ t: "update", now: false, turns: [], [field]: "test-only" })).toMatchObject({ t: "refused", reason: "malformed" });
  expect(s.manage.update).not.toHaveBeenCalled();
});

it("binds an update to exact Now and turn choices and always needs a new passkey", async () => {
  const s = await setup(), r = { t: "update", now: false, turns: [] };
  const c = await s.send(r), passkey = await s.sign(c);
  expect(await s.send({ ...r, now: true, passkey })).toMatchObject({ t: "refused" });
  expect(s.manage.update).not.toHaveBeenCalled();
  expect(await s.act(r)).toMatchObject({ t: "done" });
  expect(await s.send(r)).toMatchObject({ t: "challenge" });
});

it("binds update consent to the version from this channel's status without a version request field", async () => {
  const s = await setup(), request = { t: "update", now: false, turns: [] };
  const c = await s.send(request), passkey = await s.sign(c);
  s.status.update.newest = "1.0.0";
  await s.send({ t: "status" });
  expect(await s.send({ ...request, passkey })).toMatchObject({ t: "refused" });
  expect(s.manage.update).not.toHaveBeenCalled();
  expect(await s.act(request)).toMatchObject({ t: "done" });
  expect(s.manage.update).toHaveBeenCalledWith(false, [], expect.any(Function), "1.0.0");
});

it("When idle refuses a stop list before opening any passkey challenge", async () => {
  const s = await setup();
  expect(await s.send({ t: "update", now: false, turns: ["turn"] })).toMatchObject({ reason: "malformed" });
  expect(s.manage.update).not.toHaveBeenCalled();
});

it("masks paths and accounts in remote reports and labels while preserving report lines", () => {
  const safe = machineText("Report\nCould not read /tmp/private/project or ~/Shop and /Users/owner/code; owner@example.test");
  expect(safe).toBe("Report\nCould not read [path] or [path] and [path]; [email]");
});

it.each(["pair_allow", "set_level"])("refuses %s above the manager, including loss of Terminal during verification", async (t) => {
  const s = await setup();
  const r = { t, ...(t === "pair_allow" ? { digits: "1234" } : { device: B }), grant: { ...MANAGER, terminal: true } };
  expect(await s.send(r)).toMatchObject({ t: "refused", reason: "level" });
  s.grants.set(A, { ...MANAGER, terminal: true });
  const c = await s.send(r);
  s.seen.mockImplementation(async () => { s.grants.set(A, MANAGER); });
  expect(await s.send({ ...r, passkey: await s.sign(c) })).toMatchObject({ t: "refused", reason: "level" });
  expect(s.devices.pairAllow).not.toHaveBeenCalled(); expect(s.devices.setLevel).not.toHaveBeenCalled();
});

it("self narrowing needs no passkey; self widening and unknown grant fields are refused", async () => {
  const s = await setup(); s.grants.set(A, WATCH);
  expect(await s.send({ t: "set_level", device: A, grant: WATCH })).toMatchObject({ t: "done" });
  expect(await s.send({ t: "set_level", device: A, grant: MANAGER })).toMatchObject({ reason: "level" });
  expect(await s.send({ t: "set_level", device: A, grant: { ...WATCH, root: true } })).toMatchObject({ reason: "malformed" });
});

it("coalesces status changes to five seconds, binds each channel, masks pairing from Watch and stops after close", async () => {
  const s = await setup();
  await s.send({ t: "status" });
  const watch = await s.send({ t: "status" }, B, "two");
  expect(watch.status).not.toHaveProperty("pairing");
  s.status.working = 1; s.server.publish(); await settle();
  s.time.advance(4999); await settle(); expect(s.pushSession).not.toHaveBeenCalled();
  s.status.working = 2; s.time.advance(1); await settle();
  expect(s.pushSession).toHaveBeenCalledTimes(2);
  // A pushed status says `compact` as the answer does (item 278a), so reading one never makes a client forget it.
  expect(s.pushSession.mock.calls[0][2]).toMatchObject({ t: "status", status: { working: 2 }, binding: JSON.stringify(["machine-work", JSON.stringify([A, "one"])]), compact: true });
  expect(s.pushSession.mock.calls[1][2].status).not.toHaveProperty("pairing");
  s.status.working = 3; s.server.publish(); s.time.advance(4999); await settle(); expect(s.pushSession).toHaveBeenCalledTimes(2);
  s.server.clear(); s.time.advance(1); await settle(); expect(s.pushSession).toHaveBeenCalledTimes(2);
});

it("pairs from afar through the existing door and persists the chosen grant only after its one-use digits", async () => {
  const h = macHarness(); await turnOn(h);
  const manager = (await pairPhone(h, { authenticator: new TestAuthenticator(101) })).phone;
  await h.remote.setLevel(manager.deviceId!, "work"); await h.remote.setManage(manager.deviceId!, true);
  const session = await manager.connect();
  const act = async (r: Record<string, unknown>) => {
    const c = await session.request(r);
    const bytes = await decisionChallenge(fromBase64Url(String(c.nonce)), { deviceId: manager.deviceId!, requestId: String(c.binding), revision: 1, optionId: String(c.option) });
    const p = await manager.authenticator.get(RP, bytes);
    return session.request({ ...r, passkey: { challengeId: c.nonce, credentialId: toBase64Url(p.credentialId), clientDataJSON: toBase64Url(p.clientDataJSON), authenticatorData: toBase64Url(p.authenticatorData), signature: toBase64Url(p.signature) } });
  };
  const code = await act({ t: "pair_code" });
  expect(code.t).toBe("pair_code");
  const { TestPhone } = await import("./testkit/phone");
  const phone = new TestPhone({ name: "New phone", connect: h.relay.connectPhone, authenticator: new TestAuthenticator(102) });
  const outcome = await phone.pair((code.pairing as { link: string }).link, async (digits) => {
    await waitFor(() => h.remote.snapshot().pairing.phase === "code");
    expect(await act({ t: "pair_allow", digits, grant: WATCH })).toMatchObject({ t: "done" });
  }, { rp: RP });
  expect(outcome).toBe("paired");
  expect(h.remote.snapshot().phones.find((p) => p.id === phone.deviceId)?.grant).toEqual(WATCH);
  expect(await act({ t: "pair_allow", digits: "1234", grant: WATCH })).toMatchObject({ t: "refused" });
  h.remote.turnOff();
});
