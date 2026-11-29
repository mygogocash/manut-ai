// Moving a project, on a machine's side (item 108i): the request table's Work cells at both ends, a passkey for each side bound to
// the digest of the list shown (and the folder), a list that changed since refused, the 256 MB relay limit, a move that belongs to
// one device and one channel, the chunks only where a part stands, and nothing deleted on either side. The whole move runs through
// the shared client against two real servers. Every shell, clock and authenticator here is a stand-in; the shell's own rules (what
// may be read, where it may be written) are src-tauri/src/move_project.rs's tests.
import { expect, it, vi } from "vitest";
import { DecisionChallenges, answerOption, decisionChallenge, fromBase64Url, toBase64Url, verifyPasskeyRegistration, type Grant } from "@manut/remote-channel";
import {
  MOVE_CHUNK, MOVE_IDLE_MS, MOVE_LIMIT, MOVE_REQUESTS, RELAY_MOVE_LIMIT, moveDigest, readMoveBundle, remoteSource, remoteTarget, runMove,
  type MacRemote, type MoveBundle, type MoveList, type MovePart, type MovePlan,
} from "@manut/machine-client";
import { MOVE_OPEN_MAX, MachineMoves, codeOf, type MoveShell } from "./moves";
import { Server } from "./serve";
import { FakeChats } from "./testkit/chats";
import { ManualClock } from "./testkit/clock";
import { RP } from "./testkit/harness";
import { TestAuthenticator } from "./testkit/phone";

const A = "0B5C2D11-7E4A-4F0B-9C3D-2A1B3C4D5E6F";
const B = "E621E1F8-C36C-495A-93FC-0C247A3E6E5F";
const HOME = "/home/person";
const WORK: Grant = { level: "work", terminal: false, manage: false };
const encoder = new TextEncoder();
const TIP_FEAT = "a".repeat(40), TIP_MAIN = "b".repeat(40);

const sha = async (bytes: Uint8Array): Promise<string> => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>))].map((b) => b.toString(16).padStart(2, "0")).join("");
const filled = (n: number, v: number): Uint8Array => new Uint8Array(n).fill(v);
const join = (chunks: Uint8Array[]): Uint8Array => { const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0)); let at = 0; for (const c of chunks) { out.set(c, at); at += c.length; } return out; };

/** A source project as the shell would read it: what a bundle, a patch and the new files hold, and what was held back. */
interface Tree {
  name: string;
  bundle: Uint8Array;
  patch: Uint8Array;
  files: { path: string; data: Uint8Array; exec?: boolean }[];
  held?: MovePlan["held"];
  leftOut?: MovePlan["leftOut"];
  /** The bytes the list says the move would carry, when a test needs a size no stand-in could hold. */
  estimate?: number;
}

function tree(extra: Partial<Tree> = {}): Tree {
  return { name: "shop", bundle: filled(5000, 7), patch: filled(700, 9), files: [{ path: "notes.txt", data: filled(300, 3) }, { path: "run.sh", data: filled(40, 4), exec: true }], ...extra };
}

async function listOf(t: Tree): Promise<MoveList> {
  const total = t.bundle.length + t.patch.length + t.files.reduce((n, f) => n + f.data.length, 0);
  const plan: MovePlan = {
    v: 1, name: t.name, current: "feat", branches: [{ name: "feat", tip: TIP_FEAT }, { name: "main", tip: TIP_MAIN }], remote: "https://example.com/shop/till.git",
    patch: { bytes: t.patch.length, sha256: await sha(t.patch), files: t.patch.length ? [{ path: "app.txt", bytes: t.patch.length }] : [] },
    files: await Promise.all(t.files.map(async (f) => ({ path: f.path, bytes: f.data.length, sha256: await sha(f.data), exec: !!f.exec }))),
    held: t.held ?? [], leftOut: t.leftOut ?? [], submodules: false,
  };
  return { plan, available: [{ name: "feat", tip: TIP_FEAT, current: true, base: false }, { name: "main", tip: TIP_MAIN, current: false, base: true }], estimate: t.estimate ?? total };
}

/** A shell that holds a few projects and a few staging folders in memory, and can only forget a staging folder it made: it has no
 *  way to delete anything else, so a test sees what a move removed by what it was asked to forget. */
function fakeShell(trees: Map<string, Tree>, existing: string[] = []) {
  type Out = { kind: "out"; tree: Tree };
  type In = { kind: "in"; plan?: MovePlan; bundle?: MoveBundle; parts: Map<string, Uint8Array[]> };
  const staging = new Map<string, Out | In>();
  const forgotten: string[] = [];
  const made: string[] = [];
  const built: { folder: string; plan: MovePlan; bundle: Uint8Array; patch: Uint8Array; files: Uint8Array[] }[] = [];
  let n = 0;
  const newId = () => { const id = `m${(++n).toString(16).padStart(32, "0")}`; made.push(id); return id; };
  const bytesOf = (t: Tree, part: MovePart, index: number): Uint8Array => (part === "bundle" ? t.bundle : part === "patch" ? t.patch : t.files[index]!.data);
  const gate: { hold: Promise<void> | null } = { hold: null };
  const shell = {
    scan: vi.fn(async (cwd: string, _picked: string[]) => { const t = trees.get(cwd); if (!t) throw "no_folder"; return listOf(t); }),
    pack: vi.fn(async (cwd: string, _picked: string[], limit: number) => {
      const t = trees.get(cwd);
      if (!t) throw "no_folder";
      if (t.bundle.length > limit) throw "too_large";
      const id = newId();
      staging.set(id, { kind: "out", tree: t });
      return { staging: id, scan: await listOf(t), bundle: { bytes: t.bundle.length, sha256: await sha(t.bundle) } };
    }),
    read: vi.fn(async (id: string, part: MovePart, index: number, offset: number) => {
      const s = staging.get(id);
      if (!s || s.kind !== "out") throw "no_move";
      const bytes = bytesOf(s.tree, part, index);
      if (offset >= bytes.length) throw "range";
      return { data: toBase64Url(bytes.slice(offset, offset + MOVE_CHUNK)), total: bytes.length, offset };
    }),
    folder: vi.fn(async (folder: string) => {
      if (!folder.startsWith(`${HOME}/`) || folder.includes("..")) throw "outside_home";
      if (existing.includes(folder)) throw "exists";
      return folder;
    }),
    begin: vi.fn(async () => { const id = newId(); staging.set(id, { kind: "in", parts: new Map() }); return id; }),
    plan: vi.fn(async (id: string, plan: MovePlan, bundle: MoveBundle) => {
      const s = staging.get(id);
      if (!s || s.kind !== "in") throw "no_move";
      s.plan = plan; s.bundle = bundle;
    }),
    write: vi.fn(async (id: string, part: MovePart, index: number, offset: number, data: string) => {
      if (gate.hold) await gate.hold;
      const s = staging.get(id);
      if (!s || s.kind !== "in") throw "no_move";
      const k = `${part}:${index}`, have = s.parts.get(k) ?? [];
      if (have.reduce((x, c) => x + c.length, 0) !== offset) throw "offset";
      have.push(fromBase64Url(data));
      s.parts.set(k, have);
    }),
    finish: vi.fn(async (id: string, folder: string) => {
      const s = staging.get(id);
      if (!s || s.kind !== "in" || !s.plan || !s.bundle) throw "no_move";
      const part = (k: string) => join(s.parts.get(k) ?? []);
      if (existing.includes(folder)) throw "exists";
      // The target checks every part against its hash before it builds anything, as the shell does.
      if ((await sha(part("bundle:0"))) !== s.bundle.sha256 || (await sha(part("patch:0"))) !== s.plan.patch.sha256) throw "hash";
      for (const [i, f] of s.plan.files.entries()) if ((await sha(part(`file:${i}`))) !== f.sha256) throw "hash";
      built.push({ folder, plan: s.plan, bundle: part("bundle:0"), patch: part("patch:0"), files: s.plan.files.map((_, i) => part(`file:${i}`)) });
      return { folder, name: folder.split("/").pop()! };
    }),
    forget: vi.fn(async (id: string) => { forgotten.push(id); staging.delete(id); }),
  };
  return { shell: shell as MoveShell & typeof shell, staging, forgotten, made, built, gate };
}

async function setup(options: { grant?: Grant; trees?: Map<string, Tree>; road?: "relay" | "door" | null; existing?: string[] } = {}) {
  const clock = new ManualClock();
  const auth = new TestAuthenticator(1);
  const challenge = new Uint8Array(32).fill(9);
  const key = await verifyPasskeyRegistration(await auth.create(RP, challenge), { challenge, rp: RP });
  if (!key.ok) throw new Error(key.refused);
  const grants = new Map<string, Grant>([[A, options.grant ?? { ...WORK }], [B, { ...WORK }]]);
  const trees = options.trees ?? new Map<string, Tree>([[`${HOME}/shop`, tree()]]);
  const fake = fakeShell(trees, options.existing ?? []);
  const added: string[] = [];
  const disk = { critical: false };
  const road: { value: "relay" | "door" | null } = { value: options.road === undefined ? "relay" : options.road };
  const moves = new MachineMoves({
    shell: fake.shell, folder: async (p) => (p === "p1" || p === "p1-again" ? `${HOME}/shop` : undefined), timers: clock, now: () => clock.now,
    diskCritical: async () => disk.critical, addProject: (folder) => added.push(folder),
  });
  const chats = new FakeChats();
  const server = new Server({
    chats, actions: chats.actions, phones: { has: () => true, grant: (id) => grants.get(id), passkey: () => key.passkey, seen: async () => {} },
    challenges: new DecisionChallenges(), rp: RP, now: () => clock.now, push: () => {}, moves, timers: clock, road: () => road.value,
  });
  let seq = 0;
  const challenges: Record<string, unknown>[] = [];
  const send = async (p: Record<string, unknown>, device = A, session = "one"): Promise<Record<string, unknown>> => {
    const reply = (await server.handle(device, encoder.encode(JSON.stringify({ ...p, id: ++seq })), session))[0]!;
    if (reply.t === "challenge") challenges.push(reply);
    return reply;
  };
  const sign = async (c: Record<string, unknown>) => {
    const signed = await decisionChallenge(fromBase64Url(String(c.nonce)), { deviceId: A, requestId: String(c.binding), revision: 1, optionId: String(c.option) });
    const a = await auth.get(RP, signed);
    return { challengeId: c.nonce, credentialId: toBase64Url(a.credentialId), clientDataJSON: toBase64Url(a.clientDataJSON), authenticatorData: toBase64Url(a.authenticatorData), signature: toBase64Url(a.signature) };
  };
  /** A request that asks for a passkey, asked, signed and sent again. */
  const act = async (p: Record<string, unknown>, device = A, session = "one") => {
    const c = await send(p, device, session);
    return c.t === "challenge" ? send({ ...p, passkey: await sign(c) }, device, session) : c;
  };
  return { clock, grants, trees, fake, shell: fake.shell, added, disk, road, moves, server, send, sign, act, challenges };
}
type Machine = Awaited<ReturnType<typeof setup>>;

/** A paired machine as the shared client sees it, over a real server: `moveOpen` is the request that asks for a passkey, signed;
 *  `moveAsk` the rest. `remoteSource` and `remoteTarget` are the client's own. */
const remoteOf = (m: Machine, road: "relay" | "tailnet" = "relay"): MacRemote =>
  ({
    view: { phase: "paired", link: "live", road, operation: { busy: false, note: null, confirm: null } },
    may: () => true,
    moveOpen: (name: string, payload: Record<string, unknown>) => m.act({ t: name, ...payload }),
    moveAsk: (message: Record<string, unknown>) => m.send(message),
  }) as unknown as MacRemote;

const shown = async (m: Machine, project = "p1"): Promise<MoveList> => {
  const got = await remoteSource(remoteOf(m)).list(project, undefined);
  if (!got.ok) throw new Error(got.why);
  return got.list;
};
const outOpen = async (m: Machine) => {
  const list = await shown(m);
  const digest = await moveDigest(list.plan);
  return { list, digest, request: { t: "move_out", step: "open", project: "p1", branches: ["feat", "main"], digest } as Record<string, unknown> };
};
const inOpen = async (_m: Machine, folder = `${HOME}/work/shop-copy`) => {
  const list = await listOf(tree());
  const digest = await moveDigest(list.plan);
  return { list, digest, folder, request: { t: "move_in", step: "open", digest, folder } as Record<string, unknown> };
};

it("serves the three move requests only to a machine that has a moves store", async () => {
  const m = await setup();
  expect(m.server.requests).toEqual(expect.arrayContaining([...MOVE_REQUESTS]));
  expect(MOVE_REQUESTS).toEqual(["move_list", "move_out", "move_in"]);
  const chats = new FakeChats();
  const bare = new Server({ chats, actions: chats.actions, phones: { has: () => true, grant: () => WORK, passkey: () => undefined, seen: async () => {} }, challenges: new DecisionChallenges(), rp: RP, now: () => m.clock.now, push: () => {} });
  expect(JSON.stringify(bare.requests)).not.toContain("move_");
  for (const request of [{ t: "move_list", id: 1, project: "p1" }, { t: "move_out", id: 2, step: "end", move: A.toLowerCase() }, { t: "move_in", id: 3, step: "end", move: A.toLowerCase() }]) {
    expect((await bare.handle(A, encoder.encode(JSON.stringify(request)), "one"))[0]).toMatchObject({ t: "refused", reason: "unknown_request" });
  }
});

it("requires Work for every step of every move request, at the source and at the target", async () => {
  const m = await setup();
  const move = "11111111-1111-1111-1111-111111111111";
  const requests: Record<string, unknown>[] = [
    { t: "move_list", project: "p1" },
    { t: "move_out", step: "open", project: "p1", branches: ["feat"], digest: "a".repeat(64) }, { t: "move_out", step: "read", move, part: "bundle", index: 0, offset: 0 }, { t: "move_out", step: "end", move },
    { t: "move_in", step: "open", digest: "a".repeat(64), folder: `${HOME}/x` }, { t: "move_in", step: "plan", move, plan: {}, bundle: {} },
    { t: "move_in", step: "write", move, part: "bundle", index: 0, offset: 0, data: "AAAA" }, { t: "move_in", step: "finish", move }, { t: "move_in", step: "end", move },
  ];
  for (const grant of [{ level: "watch", terminal: false, manage: false }, { level: "answer", terminal: false, manage: false }] as Grant[]) {
    m.grants.set(A, grant);
    for (const request of requests) expect(await m.send(request), `${grant.level} ${JSON.stringify(request)}`).toMatchObject({ t: "refused", reason: "level" });
  }
  // Terminal and Manage ride on Work and add nothing here; Work alone is enough
  m.grants.set(A, { level: "work", terminal: false, manage: false });
  expect((await m.send(requests[0]!)).t).toBe("move_list");
  // the level is read from this connection's own record: another device's does not count
  m.grants.set(A, { level: "answer", terminal: false, manage: false });
  expect((await m.send(requests[0]!, B)).t).toBe("move_list");
  expect(await m.send(requests[0]!, A)).toMatchObject({ reason: "level" });
  expect(m.shell.scan).toHaveBeenCalledTimes(2);
  expect(m.shell.pack).not.toHaveBeenCalled();
  expect(m.shell.begin).not.toHaveBeenCalled();
});

it("refuses any field outside a step's set, and any shape that is not exactly it, before anything is looked up or a passkey is issued", async () => {
  const m = await setup();
  const move = "11111111-1111-1111-1111-111111111111", digest = "a".repeat(64);
  const steps: Record<string, unknown>[] = [
    { t: "move_list", project: "p1" },
    { t: "move_out", step: "open", project: "p1", branches: ["feat"], digest }, { t: "move_out", step: "read", move, part: "bundle", index: 0, offset: 0 }, { t: "move_out", step: "end", move },
    { t: "move_in", step: "open", digest, folder: `${HOME}/x` }, { t: "move_in", step: "plan", move, plan: {}, bundle: {} },
    { t: "move_in", step: "write", move, part: "bundle", index: 0, offset: 0, data: "AAAA" }, { t: "move_in", step: "finish", move }, { t: "move_in", step: "end", move },
  ];
  // a name or a field no step has: a path, a command, a mode, another folder, a permission, an approval
  for (const field of ["path", "cwd", "command", "args", "mode", "permission", "approve", "url", "device", "level", "terminal", "source", "ref", "pathspec"]) {
    for (const request of steps) expect(await m.send({ ...request, [field]: "x" }), `${field} ${JSON.stringify(request)}`).toMatchObject({ reason: "malformed" });
  }
  // a field that belongs to another step of the same name
  expect(await m.send({ t: "move_out", step: "read", move, part: "bundle", index: 0, offset: 0, digest })).toMatchObject({ reason: "malformed" });
  expect(await m.send({ t: "move_out", step: "open", project: "p1", branches: ["feat"], digest, folder: `${HOME}/x` })).toMatchObject({ reason: "malformed" });
  expect(await m.send({ t: "move_in", step: "open", digest, folder: `${HOME}/x`, project: "p1" })).toMatchObject({ reason: "malformed" });
  expect(await m.send({ t: "move_in", step: "write", move, part: "bundle", index: 0, offset: 0, data: "AAAA", passkey: {} })).toMatchObject({ reason: "malformed" });
  // an unknown or missing step, a missing field, a field of the wrong kind
  for (const bad of [
    { t: "move_out" }, { t: "move_out", step: "start" }, { t: "move_in", step: 1 }, { t: "move_list" }, { t: "move_list", project: "" }, { t: "move_list", project: 7 }, { t: "move_list", project: "p1", branches: "feat" },
    { t: "move_list", project: "p1", branches: ["--output=x"] }, { t: "move_list", project: "p1", branches: ["refs/../x"] }, { t: "move_list", project: "p1", branches: Array(201).fill("a") },
    { t: "move_out", step: "open", project: "p1", digest }, { t: "move_out", step: "open", project: "p1", branches: [], digest }, { t: "move_out", step: "open", project: "p1", branches: ["feat"], digest: "A".repeat(64) },
    { t: "move_out", step: "open", project: "p1", branches: ["feat"], digest: "a".repeat(63) }, { t: "move_in", step: "open", digest, folder: "" }, { t: "move_in", step: "open", folder: `${HOME}/x` },
    { t: "move_out", step: "read", move: "../x", part: "bundle", index: 0, offset: 0 }, { t: "move_out", step: "read", move, part: "other", index: 0, offset: 0 }, { t: "move_out", step: "read", move, part: "bundle", index: -1, offset: 0 },
    { t: "move_out", step: "read", move, part: "bundle", index: 0, offset: 1.5 }, { t: "move_out", step: "read", move, part: "bundle", index: 0, offset: "0" }, { t: "move_out", step: "read", move, part: "bundle", index: 0 },
    { t: "move_in", step: "write", move, part: "bundle", index: 0, offset: 0, data: "AA==" }, { t: "move_in", step: "write", move, part: "bundle", index: 0, offset: 0, data: "" },
    { t: "move_in", step: "write", move, part: "bundle", index: 0, offset: 0, data: "A".repeat(2_796_300) }, { t: "move_in", step: "plan", move, plan: [], bundle: {} }, { t: "move_in", step: "plan", move, bundle: {} },
  ]) expect(await m.send(bad as Record<string, unknown>), JSON.stringify(bad).slice(0, 120)).toMatchObject({ reason: "malformed" });
  expect(m.shell.scan).not.toHaveBeenCalled(); expect(m.shell.folder).not.toHaveBeenCalled(); expect(m.shell.begin).not.toHaveBeenCalled(); expect(m.challenges).toEqual([]);
});

it("names a project only by the id the machine listed, never by a path", async () => {
  const m = await setup();
  for (const project of ["/home/person/shop", "../shop", "~/shop", `${HOME}/shop`, "P1", " p1", "p2"]) expect(await m.send({ t: "move_list", project }), project).toMatchObject({ t: "refused", reason: "no_project" });
  expect(m.shell.scan).not.toHaveBeenCalled();
  expect(await m.send({ t: "move_list", project: "p1" })).toMatchObject({ t: "move_list", list: { plan: { name: "shop", current: "feat" } } });
  expect(m.shell.scan).toHaveBeenCalledWith(`${HOME}/shop`, []);
  // the picks are passed as the person named them
  await m.send({ t: "move_list", project: "p1", branches: ["feat", "extra"] });
  expect(m.shell.scan).toHaveBeenLastCalledWith(`${HOME}/shop`, ["feat", "extra"]);
});

it("lists what would go, held and left out included, and the digest of it changes with every word of it", async () => {
  const m = await setup({ trees: new Map([[`${HOME}/shop`, tree({ held: [{ path: ".env.local", why: "key", in: "file" }], leftOut: [{ path: "vendor/thing", why: "repository" }] })]]) });
  const list = await shown(m);
  expect(list.plan.held).toEqual([{ path: ".env.local", why: "key", in: "file" }]);
  expect(list.plan.leftOut).toEqual([{ path: "vendor/thing", why: "repository" }]);
  expect(list.plan.remote).toBe("https://example.com/shop/till.git");
  const digest = await moveDigest(list.plan);
  expect(digest).toMatch(/^[0-9a-f]{64}$/);
  const edits: ((p: MovePlan) => MovePlan)[] = [
    (p) => ({ ...p, name: "other" }), (p) => ({ ...p, current: "main" }), (p) => ({ ...p, branches: [{ ...p.branches[0]!, tip: "c".repeat(40) }, p.branches[1]!] }), (p) => ({ ...p, remote: null }),
    (p) => ({ ...p, patch: { ...p.patch, sha256: "0".repeat(64) } }), (p) => ({ ...p, files: [{ ...p.files[0]!, sha256: "0".repeat(64) }, p.files[1]!] }), (p) => ({ ...p, files: [p.files[0]!, { ...p.files[1]!, exec: false }] }),
    (p) => ({ ...p, held: [] }), (p) => ({ ...p, leftOut: [] }), (p) => ({ ...p, submodules: true }),
  ];
  for (const edit of edits) expect(await moveDigest(edit(list.plan))).not.toBe(digest);
  expect(await moveDigest({ ...list.plan })).toBe(digest);
});

it("asks for a passkey to open a move out, bound to the exact list shown, and its proof opens nothing else", async () => {
  const m = await setup();
  const { list, digest, request } = await outOpen(m);
  const c = await m.send(request);
  expect(c.t).toBe("challenge");
  expect(c.option).toBe(await answerOption(JSON.stringify(["move_out", { step: "open", project: "p1", branches: ["feat", "main"], digest }])));
  expect(m.shell.pack).not.toHaveBeenCalled();
  // a proof is spent by the first try, so each way of asking differently gets a challenge and a proof of its own: the same list with
  // the branches in another order, or named by another id of the same folder. The proof binds the words, not the list alone.
  for (const changed of [{ branches: ["main", "feat"] }, { project: "p1-again" }]) {
    const own = await m.send(request);
    const reply = await m.send({ ...request, ...changed, passkey: await m.sign(own) });
    expect(reply, JSON.stringify(changed)).toMatchObject({ t: "refused" });
    expect(reply.reason).not.toBe("changed");
  }
  // for another list: a digest the project does not have is refused as changed, before a prompt is asked, and with a proof
  const other = await moveDigest({ ...list.plan, name: "other" });
  expect(await m.send({ ...request, digest: other })).toMatchObject({ t: "refused", reason: "changed" });
  expect(await m.send({ ...request, digest: other, passkey: await m.sign(c) })).toMatchObject({ t: "refused", reason: "changed" });
  expect(m.shell.pack).not.toHaveBeenCalled();
  // the right words open it, once
  const fresh = await m.send(request);
  const proof = await m.sign(fresh);
  const opened = await m.send({ ...request, passkey: proof });
  expect(opened).toMatchObject({ t: "done", bundle: { bytes: 5000 } });
  expect(String(opened.move)).toMatch(/^[0-9a-f-]{36}$/);
  expect(m.shell.pack).toHaveBeenCalledTimes(1);
  expect(await m.send({ ...request, passkey: proof })).toMatchObject({ t: "refused" });
  expect(m.shell.pack).toHaveBeenCalledTimes(1);
});

it("a challenge made for a move out answers nothing else: not a move in, not an Allow, not a move on another channel", async () => {
  const m = await setup();
  const out = await outOpen(m), into = await inOpen(m);
  await m.send({ t: "open", chat: "buddy" });
  const forOut = await m.send(out.request), forIn = await m.send(into.request), forAllow = await m.send({ t: "allow", chat: "buddy", ask: "req-1", revision: 1 });
  expect([forOut.t, forIn.t, forAllow.t]).toEqual(["challenge", "challenge", "challenge"]);
  expect(await m.send({ ...into.request, passkey: await m.sign(forOut) })).toMatchObject({ t: "refused" });
  expect(await m.send({ ...out.request, passkey: await m.sign(forIn) })).toMatchObject({ t: "refused" });
  expect(await m.send({ ...out.request, passkey: await m.sign(forAllow) })).toMatchObject({ t: "refused" });
  // and the other way: a challenge made for a move opens no Allow
  const another = await m.send(out.request);
  expect(await m.send({ t: "allow", chat: "buddy", ask: "req-1", revision: 1, answer: await m.sign(another) })).toMatchObject({ t: "refused" });
  // a proof made on one channel opens nothing on another
  const here = await m.send(out.request, A, "one");
  expect(await m.send({ ...out.request, passkey: await m.sign(here) }, A, "two")).toMatchObject({ t: "refused" });
  expect(m.shell.pack).not.toHaveBeenCalled();
  expect(m.shell.begin).not.toHaveBeenCalled();
});

it("refuses a list that changed since it was shown, before the passkey is asked and again after it was given, and packs nothing", async () => {
  const m = await setup();
  const { request } = await outOpen(m);
  const c = await m.send(request);
  expect(c.t).toBe("challenge");
  // the project changes while the person reaches for the sensor
  m.trees.get(`${HOME}/shop`)!.patch = filled(701, 1);
  expect(await m.send({ ...request, passkey: await m.sign(c) })).toMatchObject({ t: "refused", reason: "changed" });
  expect(m.shell.pack).not.toHaveBeenCalled();
  // and a fresh ask gives no challenge at all: the person is never asked to approve a list the project no longer has
  const before = m.challenges.length;
  expect(await m.send(request)).toMatchObject({ t: "refused", reason: "changed" });
  expect(m.challenges.length).toBe(before);
  // a change that lands while the bundle is made is caught on what the shell packed
  m.trees.get(`${HOME}/shop`)!.patch = filled(700, 9);
  const again = await m.send(request);
  expect(again.t).toBe("challenge");
  m.shell.pack.mockImplementationOnce(async (cwd: string) => {
    const t = m.trees.get(cwd)!;
    const staging = `m${"f".repeat(32)}`;
    return { staging, scan: await listOf({ ...t, files: [...t.files, { path: "late.txt", data: filled(3, 5) }] }), bundle: { bytes: t.bundle.length, sha256: await sha(t.bundle) } };
  });
  expect(await m.send({ ...request, passkey: await m.sign(again) })).toMatchObject({ t: "refused", reason: "changed" });
  expect(m.fake.forgotten).toContain(`m${"f".repeat(32)}`);
  expect(m.moves.open).toBe(0);
});

it("asks for a passkey to open a move in bound to the digest and the folder, and refuses a folder that exists or lies outside the home before it asks", async () => {
  const folder = `${HOME}/work/shop-copy`;
  const m = await setup({ existing: [`${HOME}/work/taken`] });
  const { digest, request } = await inOpen(m, folder);
  // a folder that exists, or lies outside the home, or climbs out of it: refused with its reason, no challenge, nothing begun
  for (const [bad, why] of [[`${HOME}/work/taken`, "exists"], ["/etc/shop-copy", "outside_home"], [`${HOME}/../other/x`, "outside_home"], ["relative/x", "outside_home"]] as const) {
    expect(await m.send({ ...request, folder: bad }), bad).toMatchObject({ t: "refused", reason: why });
  }
  expect(m.challenges).toEqual([]);
  expect(m.shell.begin).not.toHaveBeenCalled();
  const c = await m.send(request);
  expect(c.option).toBe(await answerOption(JSON.stringify(["move_in", { step: "open", digest, folder }])));
  // the proof for this folder opens no other, and none made for another list opens this one (each try spends its proof)
  const forFolder = await m.send(request);
  expect(await m.send({ ...request, folder: `${HOME}/work/other`, passkey: await m.sign(forFolder) })).toMatchObject({ t: "refused" });
  const forList = await m.send(request);
  expect(await m.send({ ...request, digest: "b".repeat(64), passkey: await m.sign(forList) })).toMatchObject({ t: "refused" });
  expect(m.shell.begin).not.toHaveBeenCalled();
  expect(await m.send({ ...request, passkey: await m.sign(c) })).toMatchObject({ t: "done" });
  expect(m.shell.begin).toHaveBeenCalledTimes(1);
  // a disk that is critical takes no move
  m.disk.critical = true;
  expect(await m.send(request)).toMatchObject({ t: "refused", reason: "disk_critical" });
});

it("takes a plan only if it hashes to the digest the passkey was bound to, and keeps nothing otherwise", async () => {
  const m = await setup();
  const { list, request } = await inOpen(m);
  const move = String((await m.act(request)).move);
  const bundle = { bytes: 5000, sha256: await sha(filled(5000, 7)) };
  for (const edited of [{ ...list.plan, name: "other" }, { ...list.plan, held: [{ path: "a", why: "key", in: "file" }] }, { ...list.plan, files: [] }]) {
    expect(await m.send({ t: "move_in", step: "plan", move, plan: edited, bundle })).toMatchObject({ t: "refused", reason: "changed" });
  }
  expect(await m.send({ t: "move_in", step: "plan", move, plan: { ...list.plan, v: 2 }, bundle })).toMatchObject({ reason: "bad_plan" });
  expect(await m.send({ t: "move_in", step: "plan", move, plan: list.plan, bundle: { bytes: 5000 } })).toMatchObject({ reason: "bad_plan" });
  expect(m.shell.plan).not.toHaveBeenCalled();
  // a field the plan does not have is dropped, not passed on to the shell
  expect(await m.send({ t: "move_in", step: "plan", move, plan: { ...list.plan, extra: "x" }, bundle })).toMatchObject({ t: "done" });
  expect(m.shell.plan.mock.calls[0]![1]).toEqual(list.plan);
  expect(await m.send({ t: "move_in", step: "plan", move, plan: list.plan, bundle })).toMatchObject({ reason: "planned" });
});

it("holds a move to 256 MB over the relay and to the declared maximum on the tailnet's door, and says why", async () => {
  const big = 300 * 1024 * 1024;
  const trees = new Map([[`${HOME}/shop`, tree({ estimate: big })]]);
  const relay = await setup({ trees, road: "relay" });
  const { request } = await outOpen(relay);
  // a 300 MB move over the relay: refused with its reason, before any passkey, and nothing is packed
  expect(await relay.send(request)).toMatchObject({ t: "refused", reason: "too_large" });
  expect(relay.challenges).toEqual([]); expect(relay.shell.pack).not.toHaveBeenCalled();
  // a road that is not known counts as the relay
  const unknown = await setup({ trees: new Map([[`${HOME}/shop`, tree({ estimate: big })]]), road: null });
  expect(await unknown.send((await outOpen(unknown)).request)).toMatchObject({ reason: "too_large" });
  // the same list over the door goes on, and the bundle may be as large as the limit leaves after the patch and the files
  const door = await setup({ trees: new Map([[`${HOME}/shop`, tree({ estimate: big })]]), road: "door" });
  const opened = await door.act((await outOpen(door)).request);
  expect(opened).toMatchObject({ t: "done" });
  expect(door.shell.pack.mock.calls[0]![2]).toBe(MOVE_LIMIT - (700 + 300 + 40));
  // exactly 256 MB over the relay still goes: the limit is on the bytes, and the bundle gets what the patch and files leave
  const edge = await setup({ trees: new Map([[`${HOME}/shop`, tree({ estimate: RELAY_MOVE_LIMIT })]]), road: "relay" });
  expect((await edge.act((await outOpen(edge)).request)).t).toBe("done");
  expect(edge.shell.pack.mock.calls[0]![2]).toBe(RELAY_MOVE_LIMIT - (700 + 300 + 40));
  const over = await setup({ trees: new Map([[`${HOME}/shop`, tree({ estimate: RELAY_MOVE_LIMIT + 1 })]]), road: "relay" });
  expect(await over.send((await outOpen(over)).request)).toMatchObject({ reason: "too_large" });
  // the target holds the same limit on what the plan and the bundle declare
  const target = await setup({ road: "relay" });
  const { list, request: into } = await inOpen(target);
  const move = String((await target.act(into)).move);
  const declared = { bytes: RELAY_MOVE_LIMIT, sha256: "a".repeat(64) };
  expect(await target.send({ t: "move_in", step: "plan", move, plan: list.plan, bundle: declared })).toMatchObject({ reason: "too_large" });
  expect(target.shell.plan).not.toHaveBeenCalled();
  const wide = await setup({ road: "door" });
  const w = await inOpen(wide);
  const moveW = String((await wide.act(w.request)).move);
  expect((await wide.send({ t: "move_in", step: "plan", move: moveW, plan: w.list.plan, bundle: declared })).t).toBe("done");
  expect(await wide.send({ t: "move_in", step: "plan", move: String((await wide.act(w.request)).move), plan: w.list.plan, bundle: { ...declared, bytes: MOVE_LIMIT } })).toMatchObject({ reason: "too_large" });
});

it("takes a chunk only at the offset a part has reached, never past its size, and never past what the move declared", async () => {
  const data = filled(MOVE_CHUNK + 100, 5);
  const m = await setup({ trees: new Map([[`${HOME}/shop`, tree({ files: [{ path: "big.bin", data }] })]]) });
  const { request } = await inOpen(m);
  const bigList = await listOf(tree({ files: [{ path: "big.bin", data }] }));
  const digest = await moveDigest(bigList.plan);
  const move = String((await m.act({ ...request, digest })).move);
  const bundle = { bytes: 5000, sha256: await sha(filled(5000, 7)) };
  expect(await m.send({ t: "move_in", step: "plan", move, plan: bigList.plan, bundle })).toMatchObject({ t: "done" });
  const w = (part: string, index: number, offset: number, bytes: Uint8Array) => m.send({ t: "move_in", step: "write", move, part, index, offset, data: toBase64Url(bytes) });
  // before the plan's parts: wrong index, a part the plan does not have, a patch of the plan's size only
  expect(await w("file", 5, 0, filled(3, 1))).toMatchObject({ reason: "no_part" });
  expect(await w("bundle", 1, 0, filled(3, 1))).toMatchObject({ reason: "no_part" });
  // not at the start, past the size, and in two chunks that add up
  expect(await w("file", 0, 10, filled(3, 1))).toMatchObject({ reason: "offset" });
  expect(await w("file", 0, 0, filled(MOVE_CHUNK + 101, 1))).toMatchObject({ reason: "malformed" });
  expect(await w("file", 0, 0, filled(MOVE_CHUNK, 5))).toMatchObject({ t: "done" });
  expect(await w("file", 0, 0, filled(3, 1))).toMatchObject({ reason: "offset" });
  expect(await w("file", 0, MOVE_CHUNK, filled(101, 1))).toMatchObject({ reason: "over" });
  expect(await w("file", 0, MOVE_CHUNK, filled(100, 5))).toMatchObject({ t: "done" });
  expect(await w("file", 0, MOVE_CHUNK + 100, filled(1, 1))).toMatchObject({ reason: "over" });
  // the move is not finished until every part is whole
  expect(await m.send({ t: "move_in", step: "finish", move })).toMatchObject({ reason: "incomplete" });
  expect(m.shell.finish).not.toHaveBeenCalled();
  const whole = await w("bundle", 0, 0, filled(5000, 7));
  expect(whole, JSON.stringify(whole)).toMatchObject({ t: "done" });
  expect(await w("patch", 0, 0, filled(700, 9))).toMatchObject({ t: "done" });
  expect(await m.send({ t: "move_in", step: "finish", move })).toMatchObject({ t: "done", moved: { name: "shop-copy" } });
  expect(m.fake.built[0]!.files[0]).toEqual(data);
});

it("gives a move to the device and the channel that opened it, and to nothing else", async () => {
  const m = await setup();
  const { request } = await outOpen(m);
  const opened = await m.act(request, A, "one");
  const move = String(opened.move);
  const read = { t: "move_out", step: "read", move, part: "bundle", index: 0, offset: 0 };
  expect((await m.send(read, A, "one")).t).toBe("move_data");
  // another device, another channel of the same device (a reconnect), and the other role's request: none finds it
  expect(await m.send(read, B, "one")).toMatchObject({ reason: "no_move" });
  expect(await m.send(read, A, "two")).toMatchObject({ reason: "no_move" });
  expect(await m.send({ t: "move_in", step: "write", move, part: "bundle", index: 0, offset: 0, data: "AAAA" }, A, "one")).toMatchObject({ reason: "no_move" });
  expect(await m.send({ t: "move_in", step: "end", move }, A, "one")).toMatchObject({ t: "done" });
  expect((await m.send(read, A, "one")).t).toBe("move_data");
  expect(await m.send({ t: "move_out", step: "end", move }, B, "one")).toMatchObject({ t: "done" });
  expect((await m.send(read, A, "one")).t).toBe("move_data");
  // ending the channel drops it with its staging folder
  m.server.endSession(A, "one");
  expect(await m.send(read, A, "one")).toMatchObject({ reason: "no_move" });
  expect(m.fake.forgotten).toEqual(m.fake.made);
  // a move that was never made, or another's id, is no_move too
  expect(await m.send({ ...read, move: "22222222-2222-2222-2222-222222222222" })).toMatchObject({ reason: "no_move" });
});

it("drops a move nobody touches for ten minutes, with its staging folder, and a move whose device left", async () => {
  const m = await setup();
  const { request } = await outOpen(m);
  const move = String((await m.act(request)).move);
  const read = { t: "move_out", step: "read", move, part: "bundle", index: 0, offset: 0 };
  // a step restarts the clock
  m.clock.advance(MOVE_IDLE_MS - 1_000);
  expect((await m.send(read)).t).toBe("move_data");
  m.clock.advance(MOVE_IDLE_MS - 1_000);
  expect((await m.send(read)).t).toBe("move_data");
  expect(m.fake.forgotten).toEqual([]);
  m.clock.advance(MOVE_IDLE_MS);
  expect(await m.send(read)).toMatchObject({ reason: "no_move" });
  expect(m.fake.forgotten).toEqual(m.fake.made);
  expect(m.moves.open).toBe(0);
  // the device leaving takes its moves, and the switch going off takes all
  const again = String((await m.act((await outOpen(m)).request)).move);
  m.server.left(A);
  expect(await m.send({ ...read, move: again })).toMatchObject({ reason: "no_move" });
  await m.act((await outOpen(m)).request);
  m.server.clear();
  expect(m.moves.open).toBe(0);
  expect(m.fake.forgotten.length).toBe(m.fake.made.length);
});

it("lets one request work on a move at a time, and a machine hold at most two moves", async () => {
  const m = await setup();
  const { list, request } = await inOpen(m);
  const move = String((await m.act(request)).move);
  const bundle = { bytes: 5000, sha256: await sha(filled(5000, 7)) };
  await m.send({ t: "move_in", step: "plan", move, plan: list.plan, bundle });
  let release: () => void = () => {};
  m.fake.gate.hold = new Promise<void>((resolve) => { release = resolve; });
  const write = { t: "move_in", step: "write", move, part: "bundle", index: 0, offset: 0, data: toBase64Url(filled(100, 7)) };
  const first = m.send(write);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  expect(await m.send({ ...write, offset: 100 })).toMatchObject({ reason: "busy" });
  expect(await m.send({ t: "move_in", step: "finish", move })).toMatchObject({ reason: "busy" });
  release();
  expect(await first).toMatchObject({ t: "done" });
  m.fake.gate.hold = null;
  expect(await m.send({ ...write, offset: 100 })).toMatchObject({ t: "done" });
  // a second move opens, a third does not: each holds a staging folder
  expect(MOVE_OPEN_MAX).toBe(2);
  expect((await m.act((await inOpen(m, `${HOME}/work/two`)).request)).t).toBe("done");
  expect(await m.send((await inOpen(m, `${HOME}/work/three`)).request)).toMatchObject({ reason: "busy" });
  expect(await m.send((await outOpen(m)).request)).toMatchObject({ reason: "busy" });
  expect(m.moves.open).toBe(2);
});

it("stops a move at its next step when the person narrows the connection", async () => {
  const m = await setup();
  const { request } = await outOpen(m);
  const move = String((await m.act(request)).move);
  const read = { t: "move_out", step: "read", move, part: "bundle", index: 0, offset: 0 };
  expect((await m.send(read)).t).toBe("move_data");
  m.grants.set(A, { level: "answer", terminal: false, manage: false });
  expect(await m.send(read)).toMatchObject({ reason: "level" });
  // narrowed while the shell was reading: what it read is not sent
  m.grants.set(A, { ...WORK });
  m.shell.read.mockImplementationOnce(async (...args: [string, MovePart, number, number]) => {
    m.grants.set(A, { level: "watch", terminal: false, manage: false });
    return { data: toBase64Url(filled(4, 1)), total: 5000, offset: args[3] };
  });
  expect(await m.send(read)).toMatchObject({ t: "refused", reason: "level" });
  // narrowed while the passkey's work ran: the bundle is made, but never kept for a connection that may not hold it
  m.grants.set(A, { ...WORK });
  const second = await outOpen(m);
  m.moves.endSession(A);
  const challenge = await m.send(second.request);
  m.shell.pack.mockImplementationOnce(async (cwd: string) => {
    m.grants.set(A, { level: "answer", terminal: false, manage: false });
    const t = m.trees.get(cwd)!;
    return { staging: `m${"e".repeat(32)}`, scan: await listOf(t), bundle: { bytes: t.bundle.length, sha256: await sha(t.bundle) } };
  });
  expect(await m.send({ ...second.request, passkey: await m.sign(challenge) })).toMatchObject({ reason: "level" });
  expect(m.fake.forgotten).toContain(`m${"e".repeat(32)}`);
  expect(m.moves.open).toBe(0);
});

it("says only a short code when the shell fails, so no path crosses the channel", async () => {
  const m = await setup();
  m.shell.scan.mockRejectedValueOnce(new Error("could not read /Users/person/secret-shop/.git"));
  const reply = await m.send({ t: "move_list", project: "p1" });
  expect(reply).toMatchObject({ t: "refused", reason: "not_taken" });
  expect(JSON.stringify(reply)).not.toContain("/Users");
  m.shell.scan.mockRejectedValueOnce("config_risk");
  expect(await m.send({ t: "move_list", project: "p1" })).toMatchObject({ reason: "config_risk" });
  m.shell.scan.mockRejectedValueOnce("/Users/person/shop has a problem");
  expect(await m.send({ t: "move_list", project: "p1" })).toMatchObject({ reason: "not_taken" });
  expect([codeOf("exists"), codeOf(new Error("hash")), codeOf(new Error("a b")), codeOf({}), codeOf("Exists"), codeOf("x".repeat(40))]).toEqual(["exists", "hash", "not_taken", "not_taken", "not_taken", "not_taken"]);
  // a request that fails in a way nobody planned is refused the same way
  m.shell.folder.mockRejectedValueOnce(new Error("/Users/person/private"));
  const folder = await m.send((await inOpen(m)).request);
  expect(folder).toMatchObject({ reason: "not_taken" });
});

it("carries the whole move from one machine to another through the client, a passkey for each side bound to one digest, and deletes nothing", async () => {
  const data = join([filled(MOVE_CHUNK, 1), filled(MOVE_CHUNK, 2), filled(1234, 3)]);
  const source = tree({ bundle: filled(MOVE_CHUNK + 17, 7), files: [{ path: "notes.txt", data }, { path: "empty.txt", data: new Uint8Array(0) }, { path: "run.sh", data: filled(40, 4), exec: true }] });
  const snapshot = structuredClone(source);
  const src = await setup({ trees: new Map([[`${HOME}/shop`, source]]) });
  const dst = await setup({ trees: new Map(), existing: [`${HOME}/work/taken`] });
  const list = await shown(src);
  const progress: number[] = [];
  const folder = `${HOME}/work/shop-copy`;
  const result = await runMove({ source: remoteSource(remoteOf(src)), target: remoteTarget(remoteOf(dst)), project: "p1", list, folder, progress: (done) => progress.push(done) });
  expect(result).toEqual({ ok: true, name: "shop-copy" });
  // the target holds exactly the plan that was shown and every part of it
  const built = dst.fake.built;
  expect(built).toHaveLength(1);
  expect(built[0]!.folder).toBe(folder);
  expect(built[0]!.plan).toEqual(list.plan);
  expect(built[0]!.bundle).toEqual(source.bundle);
  expect(built[0]!.patch).toEqual(source.patch);
  expect(built[0]!.files).toEqual(source.files.map((f) => f.data));
  expect(built[0]!.plan.files.map((f) => f.exec)).toEqual([false, false, true]);
  expect(dst.added).toEqual([folder]);
  // one passkey on each side, each bound to the digest of the list the person was shown
  const digest = await moveDigest(list.plan);
  expect(src.challenges).toHaveLength(1);
  expect(dst.challenges).toHaveLength(1);
  expect(src.challenges[0]!.option).toBe(await answerOption(JSON.stringify(["move_out", { step: "open", project: "p1", branches: ["feat", "main"], digest }])));
  expect(dst.challenges[0]!.option).toBe(await answerOption(JSON.stringify(["move_in", { step: "open", digest, folder }])));
  // nothing was deleted: the source is what it was, no folder on the target was touched, and the only thing either machine let go
  // of is the staging folder it made for the move
  expect(source).toEqual(snapshot);
  expect(src.fake.forgotten).toEqual(src.fake.made);
  expect(dst.fake.forgotten).toEqual(dst.fake.made);
  expect(src.fake.made).toHaveLength(1);
  expect(dst.fake.made).toHaveLength(1);
  expect(src.moves.open).toBe(0);
  expect(dst.moves.open).toBe(0);
  // progress counted every byte, in order
  const total = source.bundle.length + source.patch.length + source.files.reduce((n, f) => n + f.data.length, 0);
  expect(progress.at(-1)).toBe(total);
  expect(progress).toEqual([...progress].sort((a, b) => a - b));
  // what the target replied names the project, never a path
  expect(JSON.stringify(result)).not.toContain(HOME);
});

it("needs Work at the target before the source is asked, and at the source after the target was, and lets go of the target when the source refuses", async () => {
  const source = tree();
  const list = await listOf(source);
  // Answer at the target: refused at once, and the person touched nothing at the source
  const src = await setup({ trees: new Map([[`${HOME}/shop`, source]]) });
  const low = await setup({ grant: { level: "answer", terminal: false, manage: false }, trees: new Map() });
  expect(await runMove({ source: remoteSource(remoteOf(src)), target: remoteTarget(remoteOf(low)), project: "p1", list, folder: `${HOME}/work/shop-copy` })).toEqual({ ok: false, why: "level" });
  expect(src.challenges).toEqual([]); expect(src.shell.pack).not.toHaveBeenCalled(); expect(low.shell.begin).not.toHaveBeenCalled();
  // Answer at the source: the target had begun, and is let go of
  const dst = await setup({ trees: new Map() });
  const weak = await setup({ grant: { level: "answer", terminal: false, manage: false }, trees: new Map([[`${HOME}/shop`, source]]) });
  expect(await runMove({ source: remoteSource(remoteOf(weak)), target: remoteTarget(remoteOf(dst)), project: "p1", list, folder: `${HOME}/work/shop-copy` })).toEqual({ ok: false, why: "level" });
  expect(dst.moves.open).toBe(0);
  expect(dst.fake.forgotten).toEqual(dst.fake.made);
  expect(dst.fake.built).toEqual([]);
  expect(weak.shell.pack).not.toHaveBeenCalled();
  // a source that changed since the list was shown: the person is not asked at the source, and the target is let go of
  const moved = await setup({ trees: new Map([[`${HOME}/shop`, tree({ patch: filled(701, 9) })]]) });
  const next = await setup({ trees: new Map() });
  expect(await runMove({ source: remoteSource(remoteOf(moved)), target: remoteTarget(remoteOf(next)), project: "p1", list, folder: `${HOME}/work/shop-copy` })).toEqual({ ok: false, why: "changed" });
  expect(moved.challenges).toEqual([]); expect(next.moves.open).toBe(0); expect(next.fake.built).toEqual([]);
});

it("holds a move to the smaller limit of the two roads before any passkey, and ends both ends when it is cancelled", async () => {
  const big = tree({ estimate: 300 * 1024 * 1024 });
  const list = await listOf(big);
  const src = await setup({ trees: new Map([[`${HOME}/shop`, big]]), road: "door" });
  const dst = await setup({ trees: new Map(), road: "relay" });
  // the client reads each end's own road: the target's is the relay, so 300 MB is refused before either asks the person
  expect(await runMove({ source: remoteSource(remoteOf(src, "tailnet")), target: remoteTarget(remoteOf(dst, "relay")), project: "p1", list, folder: `${HOME}/work/x` })).toEqual({ ok: false, why: "too_large" });
  expect(src.challenges).toEqual([]); expect(dst.challenges).toEqual([]);
  // both on the door: it goes on to the passkeys (a bundle of the declared size is the shell's to refuse, not the list's)
  const wide = await setup({ trees: new Map([[`${HOME}/shop`, tree()]]), road: "door" });
  const here = await setup({ trees: new Map(), road: "door" });
  const small = await shown(wide);
  const controller = new AbortController();
  const result = await runMove({ source: remoteSource(remoteOf(wide, "tailnet")), target: remoteTarget(remoteOf(here, "tailnet")), project: "p1", list: small, folder: `${HOME}/work/x`, signal: controller.signal, progress: () => controller.abort() });
  expect(result).toEqual({ ok: false, why: "cancelled" });
  expect(here.fake.built).toEqual([]); expect(here.added).toEqual([]);
  expect(wide.moves.open).toBe(0); expect(here.moves.open).toBe(0);
  expect(wide.fake.forgotten).toEqual(wide.fake.made); expect(here.fake.forgotten).toEqual(here.fake.made);
});

it("builds nothing from a chunk that changed on the way, and lists nothing on the target", async () => {
  const src = await setup();
  const dst = await setup({ trees: new Map() });
  const list = await shown(src);
  const target = remoteTarget(remoteOf(dst));
  // the client carries the chunks, so the target is the one that checks them: one byte changed in the patch fails its hash
  const flipping = { ...target, write: async (move: string, part: MovePart, index: number, offset: number, data: string) => {
    if (part !== "patch") return target.write(move, part, index, offset, data);
    const bytes = fromBase64Url(data); bytes[0] = bytes[0]! ^ 1;
    return target.write(move, part, index, offset, toBase64Url(bytes));
  } };
  expect(await runMove({ source: remoteSource(remoteOf(src)), target: flipping, project: "p1", list, folder: `${HOME}/work/shop-copy` })).toEqual({ ok: false, why: "hash" });
  expect(dst.fake.built).toEqual([]); expect(dst.added).toEqual([]);
  expect(dst.moves.open).toBe(0); expect(src.moves.open).toBe(0);
  expect(dst.fake.forgotten).toEqual(dst.fake.made);
});

it("reads the bundle a machine declares, and nothing it does not", async () => {
  expect(readMoveBundle({ bytes: 10, sha256: "a".repeat(64) })).toEqual({ bytes: 10, sha256: "a".repeat(64) });
  for (const bad of [null, {}, { bytes: 0, sha256: "a".repeat(64) }, { bytes: -1, sha256: "a".repeat(64) }, { bytes: 1.5, sha256: "a".repeat(64) }, { bytes: 10, sha256: "A".repeat(64) }, { bytes: 10, sha256: "a".repeat(63) }, { bytes: "10", sha256: "a".repeat(64) }]) expect(readMoveBundle(bad)).toBeNull();
});
