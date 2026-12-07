import { DecisionChallenges, decisionChallenge, fromBase64Url, toBase64Url, verifyPasskeyRegistration, type StoredPasskey } from "@manut/remote-channel";
import { expect, it, vi } from "vitest";
import { REQUESTS, Server } from "./serve";
import type { Grant } from "./levels";
import { ANYTHING, type MachineRole, type RoleStatus, type RoleWanted } from "./role";
import type { MachineStatus } from "./work";
import { FakeChats } from "./testkit/chats";
import { settle } from "./testkit/clock";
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

async function setup(extra: Partial<ConstructorParameters<typeof Server>[0]> = {}) {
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
  // What this machine is kept for (part 14), read by the server at each start; Anything until a test sets one.
  let role: MachineRole = ANYTHING;
  const work = {
    status: vi.fn(async (): Promise<MachineStatus> => ({ name: "Mac", memory: null, atOnce: 2, working: 0, waiting: 0, disk: { level: "ok" as const, free: 100 }, agents: [] })),
    projects: vi.fn(async () => [{ id: "p1", name: "Till", identity: null }]),
    start: vi.fn(async () => ({ ok: true as const, chat: "agent:s1" })),
    send: vi.fn(async () => null),
    sendFile: vi.fn(async (_chat: string, _message: string, _file: { name: string; text: string }) => null),
    picture: vi.fn(async () => ({ mime: "image/png", data: "iVBORw0KGgo=", total: 8, offset: 0 })),
    role: vi.fn((): MachineRole => role),
    // Changing the role from afar (item 278g): this machine lists p1 and p2, and keeps a role naming only those, as fromMachine.ts does.
    checkRole: vi.fn(async (wanted: RoleWanted) => wanted.kind === "projects" && !wanted.projects.every((id) => ["p1", "p2"].includes(id)) ? "no_project" : null),
    setRole: vi.fn(async (wanted: RoleWanted, may: () => string | null) => {
      const denied = may();
      if (denied) return denied;
      role = wanted.kind === "projects" ? only(...wanted.projects) : { kind: wanted.kind };
      return null;
    }),
  };
  const revoke = vi.fn(async (id: string) => { paired.delete(id); });
  const challenges = new DecisionChallenges();
  // Whether a challenge was ever issued: a start refused for its role must leave no passkey to spend.
  const issue = vi.spyOn(challenges, "issue");
  const pushSession = vi.fn();
  const server = new Server({ chats: new FakeChats(), actions: new FakeChats().actions, phones: { has: (id) => paired.has(id), grant: (id) => levels.get(id), passkey: (id) => keys.get(id), seen }, challenges, rp: RP, now: () => now, push: () => {}, work, revoke, pushSession, ...extra });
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
  return { server, send, sign, act, work, revoke, levels, paired, seen, issue, pushSession, setRole: (next: MachineRole) => { role = next; }, role: () => role, advance: (ms: number) => { now += ms; } };
}

const rows = [
  [{ t: "status" }, "watch", "none", "status"],
  [{ t: "projects" }, "work", "none", "projects"],
  [start, "work", "session", "start"],
  [{ t: "send", chat: "agent:s1", message: "allow" }, "work", "session", "send"],
  [{ t: "send_file", chat: "agent:s1", message: "see this", file: { name: "notes.txt", text: "hello" } }, "work", "session", "sendFile"],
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
      expect(action === "revoke" ? s.revoke : s.work[action as "start" | "send" | "sendFile"]).not.toHaveBeenCalled();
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
    expect(status.requests).toEqual([...REQUESTS, "send_file", "set_role"]);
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

// A machine's role (docs/multi-machine.md, part 14; item 278e): what the server does with it. `fromMachine.start` asks again just before the lane
// opens, which fromMachine.test.ts tests; role.test.ts pins what a role is.
const only = (...ids: string[]): MachineRole => ({ kind: "projects", projects: ids.map((id) => ({ id, name: `Name of ${id}` })) });
const statusWith = (role: RoleStatus) => async (): Promise<MachineStatus> => ({ name: "Mac", memory: null, atOnce: 2, working: 0, waiting: 0, disk: { level: "ok" as const, free: 100 }, agents: [], role });

it("refuses a start outside the machine's role as `role` before any passkey challenge, so no passkey is spent on it", async () => {
  const s = await setup();
  for (const outside of [only("other"), only()]) {
    s.setRole(outside);
    expect(await s.send(start)).toMatchObject({ t: "refused", request: "start", reason: "role" });
  }
  expect(s.issue).not.toHaveBeenCalled();
  expect(s.work.start).not.toHaveBeenCalled();
  // Inside the role it asks for the passkey as an ordinary start does, and then starts.
  s.setRole(only("other", "p1"));
  const asked = await s.send(start);
  expect(asked.t).toBe("challenge");
  expect(s.issue).toHaveBeenCalledTimes(1);
  expect((await s.send({ ...start, passkey: await s.sign(asked) })).t).toBe("done");
  // Anything and picking by name refuse nothing: the machine cannot tell a named pick from a Freest one, so the clients hold that.
  for (const free of [ANYTHING, { kind: "named" } as const]) {
    s.setRole(free);
    expect((await s.send(start)).t, free.kind).toBe("done");
  }
  expect(s.work.start).toHaveBeenCalledTimes(3);
});

it("checks the level before the role, so a connection without Work learns nothing of the role from a refusal", async () => {
  const s = await setup();
  s.setRole(only("other"));
  for (const grant of grants.slice(0, 2)) {
    s.levels.set(A, grant);
    expect(await s.send(start)).toMatchObject({ t: "refused", reason: "level" });
  }
  expect(s.work.role).not.toHaveBeenCalled();
  expect(s.issue).not.toHaveBeenCalled();
});

it("refuses at the passkey's own step a start whose role changed while the person used their passkey, and spends that challenge", async () => {
  const s = await setup();
  s.setRole(only("p1"));
  const challenge = await s.send(start);
  expect(challenge.t).toBe("challenge");
  const proof = await s.sign(challenge);
  // The owner narrows the machine while the person looks at Face ID.
  s.setRole(only("other"));
  expect(await s.send({ ...start, passkey: proof })).toMatchObject({ t: "refused", request: "start", reason: "role" });
  expect(s.work.start).not.toHaveBeenCalled();
  // The refusal spent the challenge: the same proof opens nothing, even once the role takes the project again.
  s.setRole(only("p1"));
  expect((await s.send({ ...start, passkey: proof })).t).toBe("refused");
  expect(s.work.start).not.toHaveBeenCalled();
});

it("leaves send, projects and status to every role: a role is about new work, and a chat already running is not", async () => {
  const s = await setup();
  s.setRole(only());
  expect((await s.act({ t: "send", chat: "agent:s1", message: "Next" })).t).toBe("done");
  expect((await s.send({ t: "projects" })).t).toBe("projects");
  expect((await s.send({ t: "status" })).t).toBe("status");
  expect(s.work.send).toHaveBeenCalledTimes(1);
  // The role was read for none of them.
  expect(s.work.role).not.toHaveBeenCalled();
});

it("starts as before on a machine that keeps no role", async () => {
  const s = await setup();
  delete (s.work as { role?: unknown }).role;
  expect((await s.act(start)).t).toBe("done");
  expect(s.work.start).toHaveBeenCalledTimes(1);
});

it("tells status the machine's role, with the project ids only to a connection that may read projects", async () => {
  const s = await setup();
  for (const role of [{ kind: "any" }, { kind: "named" }, { kind: "projects", projects: ["p1", "p2"] }] as const) {
    s.work.status.mockImplementation(statusWith(role as RoleStatus));
    for (const grant of grants) {
      s.levels.set(A, grant);
      const got = ((await s.send({ t: "status" })).status as { role?: unknown }).role;
      const mayRead = grant.level === "work";
      expect(got, `${JSON.stringify(role)} for ${JSON.stringify(grant)}`).toEqual(role.kind === "projects" && !mayRead ? { kind: "projects" } : role);
    }
  }
  // A machine that sends no role says none, which a client reads as Anything.
  s.work.status.mockImplementation(async () => ({ name: "Mac", memory: null, atOnce: 2, working: 0, waiting: 0, disk: { level: "ok" as const, free: 100 }, agents: [] }));
  expect((await s.send({ t: "status" })).status).not.toHaveProperty("role");
});

it("pushes a changed role to a watching channel the same way: the ids only to a connection that may read projects", async () => {
  const s = await setup();
  s.levels.set(B, grants[0]);
  s.work.status.mockImplementation(statusWith({ kind: "any" }));
  await s.send({ t: "status" }, A, "one");
  await s.send({ t: "status" }, B, "two");
  s.work.status.mockImplementation(statusWith({ kind: "projects", projects: ["p1"] }));
  s.advance(5_000);
  s.server.publishStatus();
  await settle();
  const pushed = s.pushSession.mock.calls.map(([device, session, message]) => [device, session, (message as { status: { role: unknown } }).status.role]);
  expect(pushed).toEqual([[A, "one", { kind: "projects", projects: ["p1"] }], [B, "two", { kind: "projects" }]]);
});

// Item 278g: changing the role from afar (part 14, question 10). Work and Manage, a passkey every time, and the challenge binds the exact role, so
// the touch names it; the table row itself is tested cell by cell in packages/remote-channel's levels.test.ts.
const setRole = (role: unknown) => ({ t: "set_role", role });
const MANAGE: Grant = { level: "work", terminal: false, manage: true };

it("lets only a connection with Work and Manage change the role, each with a challenge, and refuses every other as `level` before any", async () => {
  for (const grant of grants) {
    const s = await setup();
    s.levels.set(A, grant);
    const got = await s.send(setRole({ kind: "named" }));
    if (grant.level === "work" && grant.manage) {
      expect(got.t, JSON.stringify(grant)).toBe("challenge");
      expect(s.work.setRole).not.toHaveBeenCalled();
      expect((await s.send({ ...setRole({ kind: "named" }), passkey: await s.sign(got) })).t).toBe("done");
      expect(s.role()).toEqual({ kind: "named" });
    } else {
      expect(got, JSON.stringify(grant)).toMatchObject({ t: "refused", request: "set_role", reason: "level" });
      expect(s.issue).not.toHaveBeenCalled();
      expect(s.work.checkRole).not.toHaveBeenCalled();
      expect(s.work.setRole).not.toHaveBeenCalled();
      expect(s.role()).toBe(ANYTHING);
    }
  }
});

it("asks for the passkey every time, even inside Work's fifteen minutes and right after another change", async () => {
  const s = await setup();
  s.levels.set(A, MANAGE);
  expect((await s.act(start)).t).toBe("done");
  for (const role of [{ kind: "projects", projects: ["p1"] }, { kind: "projects", projects: ["p1", "p2"] }, { kind: "any" }]) {
    const asked = await s.send(setRole(role));
    expect(asked.t, JSON.stringify(role)).toBe("challenge");
    expect((await s.send({ ...setRole(role), passkey: await s.sign(asked) })).t).toBe("done");
  }
  expect(s.work.setRole).toHaveBeenCalledTimes(3);
  expect(s.role()).toEqual({ kind: "any" });
});

it("binds the challenge to the exact role: a touch for one role keeps no other, and is spent", async () => {
  const s = await setup();
  s.levels.set(A, MANAGE);
  const asked = await s.send(setRole({ kind: "projects", projects: ["p1"] }));
  const proof = await s.sign(asked);
  for (const other of [{ kind: "projects", projects: ["p2"] }, { kind: "projects", projects: ["p1", "p2"] }, { kind: "any" }, { kind: "named" }, { kind: "projects", projects: [] }]) {
    expect((await s.send({ ...setRole(other), passkey: proof })).t, JSON.stringify(other)).toBe("refused");
  }
  expect(s.work.setRole).not.toHaveBeenCalled();
  // The first refusal spent it, so even the role it was asked for is not kept with it now.
  expect((await s.send({ ...setRole({ kind: "projects", projects: ["p1"] }), passkey: proof })).t).toBe("refused");
  expect(s.role()).toBe(ANYTHING);
});

it("refuses a role it cannot read whole, or a project this machine does not list, before any challenge", async () => {
  const s = await setup();
  s.levels.set(A, MANAGE);
  const odd: unknown[] = [
    undefined, null, "any", [], {}, { kind: "Any" }, { kind: "admin" },
    { kind: "any", projects: [] }, { kind: "named", extra: 1 },
    { kind: "projects" }, { kind: "projects", projects: "p1" }, { kind: "projects", projects: [1] }, { kind: "projects", projects: [""] },
    { kind: "projects", projects: [{ id: "p1", name: "Till" }] }, { kind: "projects", projects: ["p1", "p1"] },
    { kind: "projects", projects: Array.from({ length: 21 }, (_, i) => `p${i}`) }, { kind: "projects", projects: ["x".repeat(129)] },
    { kind: "projects", projects: ["p1"], names: ["Till"] },
  ];
  for (const role of odd) expect(await s.send(setRole(role)), JSON.stringify(role)).toMatchObject({ t: "refused", reason: "malformed" });
  expect(await s.send({ ...setRole({ kind: "any" }), device: B })).toMatchObject({ t: "refused", reason: "malformed" });
  expect(await s.send(setRole({ kind: "projects", projects: ["p1", "gone"] }))).toMatchObject({ t: "refused", reason: "no_project" });
  expect(s.issue).not.toHaveBeenCalled();
  expect(s.work.setRole).not.toHaveBeenCalled();
});

it("keeps nothing for a connection narrowed while the person used their passkey", async () => {
  const s = await setup();
  s.levels.set(A, MANAGE);
  const asked = await s.send(setRole({ kind: "named" }));
  const proof = await s.sign(asked);
  s.levels.set(A, grants[2]);
  expect(await s.send({ ...setRole({ kind: "named" }), passkey: proof })).toMatchObject({ t: "refused", reason: "level" });
  expect(s.work.setRole).not.toHaveBeenCalled();
  expect(s.role()).toBe(ANYTHING);
});

it("tells every watching channel the new role once it is kept", async () => {
  const s = await setup();
  s.levels.set(A, MANAGE);
  s.work.status.mockImplementation(async () => ({ name: "Mac", memory: null, atOnce: 2, working: 0, waiting: 0, disk: { level: "ok" as const, free: 100 }, agents: [], role: s.role().kind === "projects" ? { kind: "projects", projects: ["p1"] } : { kind: s.role().kind } as RoleStatus }));
  await s.send({ t: "status" }, B, "two");
  s.advance(5_000);
  expect((await s.act(setRole({ kind: "projects", projects: ["p1"] }))).t).toBe("done");
  await settle();
  expect(s.pushSession.mock.calls.map(([device, , message]) => [device, (message as { status: { role: unknown } }).status.role])).toEqual([[B, { kind: "projects", projects: ["p1"] }]]);
});

it("serves set_role only where the machine can keep a role, and refuses it by name where it cannot", async () => {
  const s = await setup();
  expect(s.server.requests).toContain("set_role");
  delete (s.work as Partial<typeof s.work>).setRole;
  expect(s.server.requests).not.toContain("set_role");
  s.levels.set(A, MANAGE);
  expect(await s.send(setRole({ kind: "named" }))).toMatchObject({ t: "refused", reason: "unknown_request" });
});

// Item 343b: words with one text file. The request is `send`'s act at `send`'s level and passkey (the table row above), served only
// where the machine has `sendFile`, checked before any challenge, and handed to the agent as the shell's gate gives it back.
const withFile = (file: unknown, message = "see this") => ({ t: "send_file", chat: "agent:s1", message, file });
const note = { name: "notes.txt", text: "hello" };

it("lists send_file only where the machine can hand a file over, and refuses it by name where it cannot", async () => {
  const s = await setup();
  expect(s.server.requests).toContain("send_file");
  const status = await s.send({ t: "status" });
  expect(status.requests).toContain("send_file");
  delete (s.work as Partial<typeof s.work>).sendFile;
  expect(s.server.requests).not.toContain("send_file");
  expect(await s.send(withFile(note))).toMatchObject({ t: "refused", reason: "unknown_request" });
});

it("refuses a file it would not take before any passkey challenge, and never cuts one", async () => {
  const s = await setup();
  const cases: [unknown, string][] = [
    [{ name: "notes.txt", text: "a".repeat(20_001) }, "file_too_long"],
    [{ name: "say \"hi\".txt", text: "words" }, "bad_file"],
    [{ name: "n".repeat(121), text: "words" }, "bad_file"],
    [{ name: "notes.txt", text: "   " }, "bad_file"],
    [{ name: "notes.txt", text: "nul\u0000" }, "bad_file"],
    [{ name: "notes.txt", text: "words", path: "/etc/passwd" }, "bad_file"],
    ["notes.txt", "bad_file"],
  ];
  for (const [file, reason] of cases) expect(await s.send(withFile(file)), JSON.stringify(file).slice(0, 60)).toMatchObject({ t: "refused", reason });
  expect(await s.send({ ...withFile(note), extra: 1 })).toMatchObject({ t: "refused", reason: "malformed" });
  expect(s.issue).not.toHaveBeenCalled();
  expect(s.work.sendFile).not.toHaveBeenCalled();
  // The longest file goes whole.
  const whole = { name: "notes.txt", text: "ก".repeat(20_000) };
  expect((await s.act(withFile(whole))).t).toBe("done");
  expect(s.work.sendFile.mock.calls[0]![2]).toEqual(whole);
});

it("binds the passkey to the exact file, and a message with only a file needs no words", async () => {
  const s = await setup();
  const challenge = await s.send(withFile(note, ""));
  expect(challenge.t).toBe("challenge");
  const passkey = await s.sign(challenge);
  expect((await s.send({ ...withFile({ ...note, text: "changed" }, ""), passkey })).t).toBe("refused");
  expect(s.work.sendFile).not.toHaveBeenCalled();
  expect((await s.act(withFile(note, ""))).t).toBe("done");
  expect(s.work.sendFile).toHaveBeenCalledWith("agent:s1", "", note, expect.any(Function));
  // A send in Work's grace renews it, as a message does.
  expect((await s.send(withFile(note))).t).toBe("done");
});

it("hands the agent the file as the shell's gate gives it back, and refuses what the gate refuses", async () => {
  const file = vi.fn(async (name: string, text: string): Promise<{ name: string; text: string } | { refused: string }> => ({ name, text: text.replace("ghp_secret", "••••") }));
  const core = { admit: vi.fn(async () => ({ passkey: "session" as const, epoch: 1 })), grace: vi.fn(async () => true), renew: vi.fn(async () => true), end: vi.fn(), reset: vi.fn(), file };
  const s = await setup({ core });
  expect((await s.act(withFile({ name: "notes.txt", text: "key ghp_secret" }))).t).toBe("done");
  expect(core.admit).toHaveBeenCalledWith(A, "send_file", "full");
  expect(s.work.sendFile.mock.calls[0]![2]).toEqual({ name: "notes.txt", text: "key ••••" });
  file.mockResolvedValueOnce({ refused: "file_too_long" });
  s.issue.mockClear();
  expect(await s.send(withFile(note))).toMatchObject({ t: "refused", reason: "file_too_long" });
  expect(s.issue).not.toHaveBeenCalled();
  expect(s.work.sendFile).toHaveBeenCalledTimes(1);
});

it("refuses a file whose channel closed while the shell checked it, and gives no new session to a phone that has gone", async () => {
  // The channel's Work session is ended by `endSession` when it closes. Without taking it before the wait, the request would
  // be given a fresh one afterwards and be delivered, its reply lost on the closed stream (CodeRabbit, PR 537).
  const file = vi.fn(async (name: string, text: string): Promise<{ name: string; text: string } | { refused: string }> => ({ name, text }));
  const core = { admit: vi.fn(async () => ({ passkey: "session" as const, epoch: 1 })), grace: vi.fn(async () => true), renew: vi.fn(async () => true), end: vi.fn(), reset: vi.fn(), file };
  const s = await setup({ core });
  file.mockImplementationOnce(async (name, text) => { s.server.endSession(A, "one"); return { name, text }; });
  expect(await s.send(withFile(note))).toMatchObject({ t: "refused", reason: "unknown_device" });
  expect(s.work.sendFile).not.toHaveBeenCalled();
  // A request on a channel that stays still goes through.
  expect((await s.act(withFile(note))).t).toBe("done");
  expect(s.work.sendFile).toHaveBeenCalledTimes(1);
});
