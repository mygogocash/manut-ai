import { DecisionChallenges, decisionChallenge, fromBase64Url, toBase64Url, verifyPasskeyRegistration, type StoredPasskey } from "@manut/remote-channel";
import { expect, it, vi } from "vitest";
import { REQUESTS, Server } from "./serve";
import type { Grant } from "./levels";
import { FakeChats } from "./testkit/chats";
import { TestAuthenticator } from "./testkit/phone";
import { RP } from "./testkit/harness";

const A = "0B5C2D11-7E4A-4F0B-9C3D-2A1B3C4D5E6F";
const B = "E621E1F8-C36C-495A-93FC-0C247A3E6E5F";
const start = { t: "start", project: "p1", agent: "claude", title: "Check", message: "Run tests" };
const grants: Grant[] = [
  { level: "watch", terminal: false, manage: false },
  { level: "answer", terminal: false, manage: false },
  ...[false, true].flatMap((terminal) => [false, true].map((manage): Grant => ({ level: "work", terminal, manage }))),
];

async function setup() {
  const auth = new Map([[A, new TestAuthenticator(1)], [B, new TestAuthenticator(2)]]);
  const keys = new Map<string, StoredPasskey>();
  for (const [id, a] of auth) {
    const challenge = new Uint8Array(32).fill(9);
    const got = await verifyPasskeyRegistration(await a.create(RP, challenge), { challenge, rp: RP });
    if (!got.ok) throw new Error(got.refused);
    keys.set(id, got.passkey);
  }
  let now = 1_800_000_000_000;
  const levels = new Map([[A, grants[2]], [B, grants[2]]]);
  const paired = new Set([A, B]);
  const seen = vi.fn(async () => {});
  const work = {
    status: vi.fn(async () => ({ name: "Mac", memory: null, atOnce: 2, working: 0, waiting: 0, disk: { level: "ok" as const, free: 100 }, agents: [] })),
    projects: vi.fn(async () => [{ id: "p1", name: "Till", identity: null }]),
    start: vi.fn(async () => ({ ok: true as const, chat: "agent:s1" })),
    send: vi.fn(async () => null),
    picture: vi.fn(async () => ({ mime: "image/png", data: "iVBORw0KGgo=", total: 8, offset: 0 })),
  };
  const revoke = vi.fn(async (id: string) => { paired.delete(id); });
  const server = new Server({ chats: new FakeChats(), actions: new FakeChats().actions, phones: { has: (id) => paired.has(id), grant: (id) => levels.get(id), passkey: (id) => keys.get(id), seen }, challenges: new DecisionChallenges(), rp: RP, now: () => now, push: () => {}, work, revoke });
  let seq = 0;
  const send = async (request: Record<string, unknown>, device = A, session = "one") => (await server.handle(device, new TextEncoder().encode(JSON.stringify({ ...request, id: ++seq })), session))[0]!;
  const sign = async (challenge: Record<string, unknown>, device = A, shape: { origin?: string; flags?: number } = {}) => {
    const bytes = await decisionChallenge(fromBase64Url(String(challenge.nonce)), { deviceId: device, requestId: String(challenge.binding), revision: 1, optionId: String(challenge.option) });
    const a = await auth.get(device)!.get(RP, bytes, shape);
    return { challengeId: challenge.nonce, credentialId: toBase64Url(a.credentialId), clientDataJSON: toBase64Url(a.clientDataJSON), authenticatorData: toBase64Url(a.authenticatorData), signature: toBase64Url(a.signature) };
  };
  const act = async (request: Record<string, unknown>, device = A, session = "one") => {
    const c = await send(request, device, session);
    return c.t === "challenge" ? send({ ...request, passkey: await sign(c, device) }, device, session) : c;
  };
  return { server, send, sign, act, work, revoke, levels, paired, seen, advance: (ms: number) => { now += ms; } };
}

const rows = [
  [{ t: "status" }, "watch", "none", "status"],
  [{ t: "projects" }, "work", "none", "projects"],
  [start, "work", "session", "start"],
  [{ t: "send", chat: "agent:s1", message: "allow" }, "work", "session", "send"],
  [{ t: "picture", chat: "agent:s1", message: "m1", index: 0, offset: 0 }, "watch", "none", "picture"],
  [{ t: "revoke", device: B }, "watch", "each", "revoke"],
  [{ t: "revoke", device: A }, "watch", "none", "revoke"],
] as const;

it.each(rows)("serves %j at every level with its passkey cell", async (request, minimum, passkey, action) => {
  for (const grant of grants) {
    const s = await setup();
    s.levels.set(A, grant);
    const response = await s.send(request);
    const allowed = minimum === "watch" || grant.level === "work";
    expect(response.t).toBe(allowed ? passkey === "none" ? action === "revoke" ? "done" : action : "challenge" : "refused");
    if (!allowed) expect(response.reason).toBe("level");
    if (!allowed) {
      expect(s.revoke).not.toHaveBeenCalled();
      for (const called of Object.values(s.work)) expect(called).not.toHaveBeenCalled();
    }
    if (allowed && passkey !== "none") {
      expect(action === "revoke" ? s.revoke : s.work[action as "start" | "send"]).not.toHaveBeenCalled();
      expect((await s.send({ ...request, passkey: await s.sign(response) })).t).toBe("done");
    }
  }
});

it("requires user verification at the paired origin and refuses another device's credential", async () => {
  for (const bad of ["origin", "touch", "credential"]) {
    const s = await setup();
    const challenge = await s.send(start);
    const passkey = await s.sign(challenge, bad === "credential" ? B : A, bad === "origin" ? { origin: "https://other.example" } : bad === "touch" ? { flags: 1 } : {});
    expect((await s.send({ ...start, passkey })).t).toBe("refused");
    expect(s.work.start).not.toHaveBeenCalled();
  }
});

it("read requests do not renew Work, successful sends do, and Work never exempts revoking another device", async () => {
  const s = await setup();
  expect((await s.act(start)).t).toBe("done");
  s.advance(14 * 60_000);
  expect((await s.send({ t: "status" })).t).toBe("status");
  expect((await s.send({ t: "revoke", device: B })).t).toBe("challenge");
  expect((await s.send({ t: "send", chat: "agent:s1", message: "Next" })).t).toBe("done");
  s.advance(14 * 60_000);
  expect((await s.send(start)).t).toBe("done");
  s.advance(15 * 60_000);
  expect((await s.send({ t: "projects" })).t).toBe("projects");
  expect((await s.send(start)).t).toBe("challenge");
});

it("checks narrowed authority on an already authorized channel, before looking up anything else", async () => {
  const s = await setup();
  await s.act(start);
  s.work.start.mockClear();
  s.levels.set(A, grants[0]);
  expect(await s.send(start)).toMatchObject({ t: "refused", reason: "level" });
  expect(s.work.start).not.toHaveBeenCalled();
});

it("shares Work authorization only within one channel, expires after 15 idle minutes and resets on close", async () => {
  const s = await setup();
  expect((await s.act(start)).t).toBe("done");
  expect((await s.send({ t: "send", chat: "agent:s1", message: "Next" })).t).toBe("done");
  expect((await s.send(start, A, "two")).t).toBe("challenge");
  s.advance(15 * 60_000);
  expect((await s.send(start)).t).toBe("challenge");
  expect((await s.act(start)).t).toBe("done");
  s.server.endSession(A, "one");
  expect((await s.send(start)).t).toBe("challenge");
});

it("refuses expired, replayed, other-device, other-session and changed-request proofs", async () => {
  for (const change of ["expired", "replay", "device", "session", "words"]) {
    const s = await setup();
    const c = await s.send(start);
    const proof = await s.sign(c);
    if (change === "expired") s.advance(60_000);
    if (change === "replay") expect((await s.send({ ...start, passkey: proof })).t).toBe("done");
    const reply = await s.send({ ...start, ...(change === "words" ? { message: "Different" } : {}), passkey: proof }, change === "device" ? B : A, change === "session" ? "two" : "one");
    expect(reply.t, change).toBe("refused");
    expect(s.work.start).toHaveBeenCalledTimes(change === "replay" ? 1 : 0);
  }
});

it("checks the level again after the passkey counter write, immediately before a store action", async () => {
  const s = await setup();
  s.seen.mockImplementation(async () => { s.levels.set(A, grants[0]); });
  expect(await s.act(start)).toMatchObject({ t: "refused", reason: "level" });
  expect(s.work.start).not.toHaveBeenCalled();
});

it("checks revocation and switch-off again after passkey verification", async () => {
  for (const off of [false, true]) {
    const s = await setup();
    s.seen.mockImplementation(async () => { if (off) s.server.clear(); else s.paired.delete(A); });
    expect(await s.act(start)).toMatchObject({ t: "refused", reason: "unknown_device" });
    expect(s.work.start).not.toHaveBeenCalled();
  }
});

it("rejects unknown fields before any work, and never interprets mode or approvals", async () => {
  const s = await setup();
  for (const field of ["mode", "permission", "approve", "command", "cwd", "level", "__proto__"]) {
    expect(await s.send({ ...start, [field]: "auto" })).toMatchObject({ t: "refused", reason: "malformed" });
  }
  expect(s.work.start).not.toHaveBeenCalled();
  for (const [request] of rows) expect(await s.send({ ...request, mode: "auto" })).toMatchObject({ t: "refused", reason: "malformed" });
  expect(await s.send({ t: "revoke", device: "invalid" })).toMatchObject({ reason: "malformed" });
  expect(await s.send({ t: "execute" })).toMatchObject({ reason: "unknown_request" });
});

// The browser hides what a connection may not do (108d), so `status` says what the device's own record holds, which
// requests this machine serves, and the binding of the channel's challenges: the page refuses a challenge for another.
it("answers status with the device's own grant, the requests served and the channel's binding, which a challenge repeats", async () => {
  const s = await setup();
  for (const grant of grants) {
    s.levels.set(A, grant);
    const status = await s.send({ t: "status" });
    // `compact` says this machine answers a catch-up with a chat's changes when asked (item 278a).
    expect(status).toMatchObject({ t: "status", grant, binding: JSON.stringify(["machine-work", JSON.stringify([A, "one"])]), compact: true });
    expect(status.requests).toEqual([...REQUESTS]);
  }
  s.levels.set(A, grants[2]);
  const status = await s.send({ t: "status" });
  expect((await s.send(start)).binding).toBe(status.binding);
  // Another channel of the same device, and another device, are bound differently.
  expect((await s.send({ t: "status" }, A, "two")).binding).not.toBe(status.binding);
  expect((await s.send({ t: "status" }, B)).binding).not.toBe(status.binding);
  // A narrowing shows at once, and a record this machine cannot read is refused rather than described.
  s.levels.set(A, grants[0]);
  expect((await s.send({ t: "status" })).grant).toEqual(grants[0]);
  s.levels.delete(A);
  expect(await s.send({ t: "status" })).toMatchObject({ t: "refused", reason: "unknown_device" });
});
