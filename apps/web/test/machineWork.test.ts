// The browser drives the real machine handlers with in-process channels and a stand-in WebAuthn authenticator.
import { DecisionChallenges, fromBase64Url, verifyPasskeyRegistration, toBase64Url, type Grant } from "@manut/remote-channel";
import { expect, it, vi } from "vitest";
import { Server } from "../../desktop/src/remote/serve";
import { MachineTerminals } from "../../desktop/src/remote/terminals";
import { FakeChats } from "../../desktop/src/remote/testkit/chats";
import { CLEAR_MS, LIST_MS, type MacBackend, type MacLink, MacRemote, type Message } from "@manut/machine-client";
import { indexedDbVault } from "../src/app/mac/vault";
import { ManualClock, StandInPasskeys, RP, settle, importSharedSecret } from "./macKit";
import { recordingIndexedDb } from "./recordingVault";
import { PasskeyCancelled } from "../src/app/mac/passkeys";

const DEVICE = "0B6A2C1E-4D5F-4A6B-8C7D-9E0F1A2B3C4D";
const OTHER = "E621E1F8-C36C-495A-93FC-0C247A3E6E5F";
const START = { project: "p", agent: "claude", title: "Check", message: "private-first-message", model: "model", effort: "high" };
const WORK: Grant = { level: "work", terminal: false, manage: false };
async function setup(initial: Grant = WORK, first: (m: Message) => Message = (m) => m) {
  const clock = new ManualClock(), passkeys = new StandInPasskeys(), storage = recordingIndexedDb(), vault = indexedDbVault(storage.factory);
  const challenge = new Uint8Array(32).fill(3);
  const made = await passkeys.create({ rpId: RP.id, challenge, userId: DEVICE });
  const registration = await verifyPasskeyRegistration({ credentialId: fromBase64Url(toBase64Url(made.credentialId)), clientDataJSON: fromBase64Url(toBase64Url(made.clientDataJSON)), authenticatorData: fromBase64Url(toBase64Url(made.authenticatorData)) }, { challenge, rp: RP });
  if (!registration.ok) throw new Error(registration.refused);
  let grant = initial, paired = true, session = 0;
  const sent: Message[] = [], writes = storage.writes, links: MacLink[] = [];
  const mac = { hostId: "M".repeat(43), deviceId: DEVICE, doorToken: new Uint8Array(32), k: await importSharedSecret(new Uint8Array(32)), credentialId: passkeys.credentialId, rpId: RP.id, pairedAt: clock.now };
  await vault.save(mac); writes.length = 0;
  const chats = new FakeChats();
  chats.chats.push({ ...chats.chats[1]!, key: "agent:one" });
  const work = { status: vi.fn(async () => ({ name: "Mini", memory: null, atOnce: 2, working: 1, waiting: 0, disk: { level: "ok" as const, free: 100 }, agents: [{ id: "claude", name: "Claude Code", ready: true }], version: "1.0.0", update: { newest: "1.1.0", state: "idle" as const, reason: null } })),
    projects: vi.fn(async () => [{ id: "p", name: "Workspace", identity: null }]), start: vi.fn(async (_request: unknown, _may: unknown) => ({ ok: true as const, chat: "agent:one" })), send: vi.fn(async () => null),
    picture: vi.fn(async (p: { offset: number }) => ({ mime: "image/png", data: toBase64Url(new Uint8Array(Math.min(32768, 40000 - p.offset)).fill(1)), total: 40000, offset: p.offset })) };
  const revoke = vi.fn(async (id: string) => { if (id === DEVICE) paired = false; });
  const manage = { report: vi.fn(async () => "Masked report"), update: vi.fn(async () => null) };
  const devices = { connections: () => [], setLevel: vi.fn(async () => {}), pairCode: vi.fn(async () => ({ phase: "showing", link: "test-code" })), pairAllow: vi.fn(async () => true) };
  const shell = { start: vi.fn(async () => ({ id: 1 })), write: vi.fn(async () => {}), resize: vi.fn(async () => {}), close: vi.fn(async () => {}), ack: vi.fn() };
  const terminals = new MachineTerminals(shell, async (project) => project === null ? null : project === "p" ? "/practice/website" : undefined, clock, () => clock.now);
  const server = new Server({ chats, actions: chats.actions, phones: { has: () => paired, grant: () => grant, passkey: () => registration.passkey, seen: async () => {} }, work, revoke, manage, devices, terminals,
    now: () => clock.now, rp: RP, challenges: new DecisionChallenges(), push: () => {}, pushSession: (_device, session, message) => links[Number(session) - 1]?.onEvent?.(message) });
  let mutate: (m: Message) => Message = first;
  const backend: MacBackend = { vault, passkeys, timers: clock, now: () => clock.now, relay: async () => "on", pair: async () => ({ ok: false, why: "bad_link" }),
    connect: async () => {
      const id = String(++session); let seq = 0;
      const link: MacLink = { onEvent: null, onEnd: null, request: async (m) => { sent.push(m); const result = (await server.handle(DEVICE, new TextEncoder().encode(JSON.stringify({ ...m, id: ++seq })), id))[0] ?? null; return result ? mutate(result) : null; }, close: () => { server.endSession(DEVICE, id); } };
      links.push(link); return { ok: true, link };
    } };
  const remote = new MacRemote(backend);
  await remote.start(); await settle();
  return { remote, chats, work, revoke, manage, devices, server, terminals, shell, passkeys, clock, sent, writes, vault, links, backend, grant: (g: Grant) => { grant = g; }, mutate: (m: typeof mutate) => { mutate = m; } };
}
it("the browser opens a shell through the real machine server with a fresh verified passkey each time, then obeys its close", async () => {
  const s = await setup({ ...WORK, terminal: true });
  await s.remote.refreshProjects();
  const first = await s.remote.openTerminal("p");
  expect(first).not.toBeNull(); expect(s.shell.start).toHaveBeenCalledOnce();
  expect(s.shell.start.mock.calls[0]).toEqual(["/practice/website", 80, 24, expect.any(Function), expect.any(Function)]);
  await s.terminals.close(first!.id, "machine");
  expect(first!.closed).toBe(true); expect(first!.buffer.bytes()).toHaveLength(0);
  const second = await s.remote.openTerminal(null);
  expect(second).not.toBeNull(); expect(second!.id).not.toBe(first!.id);
  expect(s.passkeys.signed.map((p) => p.purpose)).toEqual(["term_open", "term_open"]);
  expect(s.writes).toEqual([]);
  await second!.close(); s.remote.dispose();
});
it("the real machine server starts no shell without Terminal or an answered passkey", async () => {
  const denied = await setup();
  const reply = await denied.links[0]!.request({ t: "term_open", project: null, cols: 80, rows: 24 });
  expect(reply).toMatchObject({ t: "refused", reason: "level" }); expect(denied.shell.start).not.toHaveBeenCalled(); denied.remote.dispose();
  const s = await setup({ ...WORK, terminal: true });
  s.passkeys.refuse.push(new PasskeyCancelled());
  const pending = s.remote.openTerminal(null); await settle();
  expect(s.remote.view).toMatchObject({ operation: { note: "confirm" } });
  expect(s.shell.start).not.toHaveBeenCalled();
  s.remote.setOnline(false); expect(await pending).toBeNull(); s.remote.dispose();
});
it("binds the browser's first Work request to its exact fields, verifies its passkey on the real server, and renews grace only for Work", async () => {
  const s = await setup();
  expect((await s.remote.startThread(START))?.t).toBe("done");
  expect(s.work.start).toHaveBeenCalledOnce(); expect(s.passkeys.signed).toHaveLength(1);
  expect(s.passkeys.signed[0]?.purpose).toBe("start");
  expect(s.work.start.mock.calls[0]?.[0]).toEqual(START);
  expect((await s.remote.startThread(START))?.t).toBe("done");
  expect(s.passkeys.signed).toHaveLength(1);
  s.clock.advance(CLEAR_MS); await settle();
  expect((await s.remote.startThread(START))?.t).toBe("done");
  expect(s.passkeys.signed).toHaveLength(2);
  s.remote.setOnline(false); s.remote.setOnline(true); await settle();
  expect((await s.remote.startThread(START))?.t).toBe("done");
  expect(s.passkeys.signed).toHaveLength(3);
  expect(s.writes).toEqual([]);
  s.remote.dispose();
});
it.each(["watch", "answer", "work"] as const)("offers and sends only the actions permitted by %s", async (level) => {
  const s = await setup({ ...WORK, level });
  expect(s.remote.may("allow")).toBe(level !== "watch");
  expect(s.remote.may("reply", { no: true })).toBe(true);
  expect(s.remote.may("picture")).toBe(true);
  expect(s.remote.may("start")).toBe(level === "work");
  expect(s.remote.may("term_open")).toBe(false); expect(s.remote.may("update")).toBe(false);
  await s.remote.startThread(START);
  expect(s.work.start).toHaveBeenCalledTimes(level === "work" ? 1 : 0);
  if (level !== "work") expect(s.sent.some((r) => r.t === "projects" || r.t === "start")).toBe(false);
  s.remote.dispose();
});
it.each(["binding", "option", "revision", "nonce", "expiresAt"])("refuses a mismatched Work challenge %s before prompting", async (field) => {
  const s = await setup();
  s.mutate((m) => m.t === "challenge" ? { ...m, [field]: field === "revision" || field === "expiresAt" ? 0 : "wrong" } : m);
  await s.remote.startThread(START);
  expect(s.passkeys.signed).toHaveLength(0); expect(s.work.start).not.toHaveBeenCalled();
  s.remote.dispose();
});
it("retries a cancelled passkey only from Confirm, and cannot send its proof after disconnect", async () => {
  const s = await setup();
  s.passkeys.refuse.push(new PasskeyCancelled());
  const pending = s.remote.startThread(START);
  await settle();
  if (s.remote.view.phase !== "paired") throw new Error("not paired");
  const confirm = s.remote.view.operation.confirm;
  expect(confirm).toBeTypeOf("function");
  s.remote.setOnline(false); confirm?.(); await pending; await settle();
  expect(s.work.start).not.toHaveBeenCalled();
  expect(s.sent.filter((m) => m.passkey)).toHaveLength(0);
  s.remote.dispose();
});
it("revokes another device with its passkey at Watch; self-revoke and Forget need none, and Forget deletes only this host", async () => {
  const s = await setup({ ...WORK, level: "watch" });
  expect((await s.remote.revoke(OTHER))?.t).toBe("done");
  expect(s.passkeys.signed).toHaveLength(1); expect(s.revoke).toHaveBeenCalledWith(OTHER);
  const mac = await s.vault.load();
  await s.vault.save({ ...mac!, hostId: "other-host" });
  await s.remote.forget();
  expect(s.revoke).toHaveBeenCalledWith(DEVICE);
  expect(s.passkeys.signed).toHaveLength(1);
  expect((await s.vault.list()).map((m) => m.hostId)).toEqual(["other-host"]);
  s.remote.dispose();
});
it("loads a bounded raster in chunks without persisting it, and refuses SVG or inconsistent chunks", async () => {
  const s = await setup();
  await s.remote.openChat("buddy");
  const image = await s.remote.picture("message", 0);
  expect(image?.size).toBe(40000); expect(image?.type).toBe("image/png");
  expect(s.work.picture.mock.calls.map(([p]) => p.offset)).toEqual([0, 32768]);
  expect(s.writes).toEqual([]);
  s.mutate((m) => m.t === "picture" ? { ...m, picture: { ...(m.picture as Message), mime: "image/svg+xml" } } : m);
  expect(await s.remote.picture("message", 0)).toBeNull();
  s.remote.dispose();
});

it("keeps a pending Work operation on its proved channel when the machine announces a road", async () => {
  const s = await setup();
  const get = s.passkeys.get.bind(s.passkeys);
  let release: (() => void) | null = null;
  s.passkeys.get = async (request) => { await new Promise<void>((resolve) => { release = resolve; }); return get(request); };
  const pending = s.remote.startThread(START);
  await settle();
  s.links[0]?.onRoad?.({ name: "mini.tail123.ts.net", port: 47100 });
  (release as (() => void) | null)?.();
  expect((await pending)?.t).toBe("done");
  expect(s.work.start).toHaveBeenCalledOnce();
  expect(s.remote.view).toMatchObject({ operation: { busy: false, note: "done" } });
  s.remote.dispose();
});
it("Confirm completes the original Work request, and sending is restricted to a coding chat", async () => {
  const s = await setup();
  s.passkeys.refuse.push(new PasskeyCancelled());
  const pending = s.remote.startThread(START); await settle();
  if (s.remote.view.phase !== "paired") throw new Error("not paired");
  s.remote.view.operation.confirm?.();
  expect((await pending)?.t).toBe("done");
  await s.remote.openChat("buddy");
  expect(await s.remote.sendMessage("private-send-marker")).toBeNull();
  await s.remote.openChat("agent:one");
  expect((await s.remote.sendMessage("private-send-marker"))?.t).toBe("done");
  expect(s.work.send).toHaveBeenCalledOnce();
  expect(s.writes).toEqual([]);
  s.remote.setOnline(false); s.clock.advance(CLEAR_MS); await settle();
  expect(s.remote.view).toMatchObject({ cleared: true, chats: null, open: null, machine: null, projects: [] });
  s.remote.dispose();
  expect(s.remote.view).toEqual({ phase: "unpaired", failed: null });
});

it("a narrowed grant cancels the pending proof and releases Work for a later widening", async () => {
  const s = await setup();
  const get = s.passkeys.get.bind(s.passkeys);
  let release: (() => void) | null = null;
  s.passkeys.get = async (request) => { await new Promise<void>((resolve) => { release = resolve; }); return get(request); };
  const pending = s.remote.startThread(START); await settle();
  s.grant({ ...WORK, level: "watch" }); await s.remote.refreshProjects();
  (release as (() => void) | null)?.();
  expect(await pending).toBeNull();
  expect(s.work.start).not.toHaveBeenCalled();
  expect(s.remote.view).toMatchObject({ operation: { busy: false, confirm: null } });
  s.grant(WORK); await s.remote.refreshProjects(); s.passkeys.get = get;
  expect((await s.remote.startThread(START))?.t).toBe("done");
  s.remote.dispose();
});

// A page newer than its machine must not send what the machine cannot read (part 9): `status` lists the requests it serves.
it("offers only the requests the machine says it serves, and only a phone's own seven when it answers no status", async () => {
  const s = await setup();
  expect(s.remote.may("start")).toBe(true); expect(s.remote.may("picture")).toBe(true);
  s.mutate((m) => m.t === "status" ? { ...m, requests: (m.requests as string[]).filter((r) => r !== "start" && r !== "picture") } : m);
  await s.remote.refreshProjects();
  expect(s.remote.may("start")).toBe(false); expect(s.remote.may("picture")).toBe(false);
  expect(s.remote.may("send")).toBe(true); expect(s.remote.may("allow")).toBe(true);
  await s.remote.startThread(START);
  expect(s.sent.some((r) => r.t === "start")).toBe(false); expect(s.work.start).not.toHaveBeenCalled();
  s.remote.dispose();
  // A machine from before Work refuses `status` by name. It is shown nothing of Work, and Answer is assumed for what a phone always did.
  const old = await setup(WORK, (m) => m.t === "status" ? { t: "refused", reason: "unknown_request" } : m);
  expect(old.remote.view).toMatchObject({ machine: null });
  for (const name of ["start", "send", "projects", "picture", "revoke", "status"]) expect(old.remote.may(name), name).toBe(false);
  for (const name of ["list", "open", "catchup", "allow", "stop", "notify"]) expect(old.remote.may(name), name).toBe(true);
  expect(old.remote.may("reply", { no: true })).toBe(true); expect(old.remote.may("reply")).toBe(true);
  await old.remote.startThread(START);
  expect(old.sent.some((r) => r.t === "start" || r.t === "projects")).toBe(false);
  old.remote.dispose();
});

// Narrowing is the person's quickest way to take power back (Settings on the machine), and it must show on a chat that is
// already open, not only on the list: the grant is read with the list every few seconds whatever is on screen.
it("reads the grant again while a chat is open, so a narrowing takes the buttons away within one poll", async () => {
  const s = await setup();
  await s.remote.openChat("agent:one");
  expect(s.remote.may("send")).toBe(true); expect(s.remote.may("allow")).toBe(true);
  // A first poll with the chat open, then the narrowing, then the next poll: the reading goes on while the chat is on screen.
  s.clock.advance(LIST_MS); await settle();
  expect(s.remote.may("send")).toBe(true);
  s.grant({ ...WORK, level: "watch" });
  s.clock.advance(LIST_MS); await settle();
  expect(s.remote.view).toMatchObject({ open: { view: { chat: "agent:one" } } });
  expect(s.remote.may("send")).toBe(false); expect(s.remote.may("allow")).toBe(false);
  expect(s.remote.may("reply", { no: true })).toBe(true); expect(s.remote.may("stop")).toBe(true);
  s.remote.dispose();
});

it("a real management update verifies its own passkey and sends no source or version field", async () => {
  const s = await setup({ ...WORK, manage: true });
  try {
    expect(await s.remote.update(false, [])).toMatchObject({ t: "done" });
    expect(s.passkeys.signed[0]?.purpose).toBe("update");
    expect(s.manage.update).toHaveBeenCalledWith(false, [], expect.any(Function), "1.1.0");
    const sent = s.sent.filter((r) => r.t === "update");
    expect(sent).toHaveLength(2);
    expect(sent[0]).toEqual({ t: "update", now: false, turns: [] });
    expect(Object.keys(sent[1]!).sort()).toEqual(["now", "passkey", "t", "turns"]);
    expect(s.writes).toEqual([]);
  } finally { s.remote.dispose(); }
});
it("management pairing and another device's level each need their own passkey; grants above the manager never leave the client", async () => {
  const s = await setup({ ...WORK, manage: true });
  try {
    expect(await s.remote.pairCode()).toMatchObject({ t: "pair_code" });
    expect(await s.remote.pairAllow("1234", WORK)).toMatchObject({ t: "done" });
    expect(await s.remote.setLevel(OTHER, WORK)).toMatchObject({ t: "done" });
    expect(s.passkeys.signed.map((p) => p.purpose)).toEqual(["pair_code", "pair_allow", "set_level"]);
    const before = s.sent.length;
    expect(await s.remote.pairAllow("1234", { ...WORK, terminal: true })).toBeNull();
    expect(await s.remote.setLevel(OTHER, { ...WORK, terminal: true })).toBeNull();
    expect(s.sent.length).toBe(before);
  } finally { s.remote.dispose(); }
});

// Kept chats (item 278c) against the machine's own server, not a stand-in: what the status says, what `catchup` answers, and the
// chat the client builds from it, which must be what a fresh `open` gives.
const bought = (id: string, text: string) => ({ kind: "message" as const, id, role: "assistant" as const, text, ts: 1_800_000_300 });
const shown = (s: Awaited<ReturnType<typeof setup>>) => {
  const view = s.remote.view;
  if (view.phase !== "paired" || !view.open) throw new Error("no chat on screen");
  return view.open;
};
async function backToBuddy(s: Awaited<ReturnType<typeof setup>>) {
  await s.remote.openChat("buddy");
  await s.remote.openChat("kit");
  // While buddy is out of front the machine moves it on: its first approval is settled, and it says one more thing.
  s.chats.update("buddy", (items) => [...items.map((i) => (i.kind === "approval" ? ({ ...i, open: false, resolved: "deny" } as typeof i) : i)), bought("m3", "Sent to every customer")], { working: false, step: null });
  s.server.publish();
  s.sent.length = 0;
  await s.remote.openChat("buddy");
  await settle();
  // What the client asked for on going back, before the test asks for the whole chat to compare with.
  const asked = [...s.sent];
  const fresh = await s.links[0]!.request({ t: "open", chat: "buddy" });
  expect(shown(s).current).toBe(true);
  expect(JSON.parse(JSON.stringify(shown(s).view))).toEqual(fresh!.view);
  expect(shown(s).view.messages.map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
  expect(shown(s).view.asks.map((a) => [a.id, a.open])).toEqual([["req-1", false], ["q-1", true]]);
  return asked;
}
it("goes back to a kept chat against the real machine server in the compact form its status says it takes, and builds the chat it has", async () => {
  const s = await setup();
  try {
    expect(s.remote.view).toMatchObject({ phase: "paired", machine: { compact: true } });
    const asked = await backToBuddy(s);
    expect(asked.filter((m) => m.t === "catchup")).toEqual([{ t: "catchup", chat: "buddy", cursor: { journal: expect.any(String), seq: 0 }, compact: true }]);
    expect(asked.filter((m) => m.t === "open")).toEqual([]);
    expect(s.writes).toEqual([]);
  } finally { s.remote.dispose(); }
});
it("goes back to a kept chat against a real machine server that does not say it takes `compact`, by the events since its cursor", async () => {
  const s = await setup(WORK, (m) => { if (m.t !== "status") return m; const { compact: _compact, ...older } = m; return older; });
  try {
    // The status the machine pushes is the older one's too.
    const link = s.links[0]!, deliver = link.onEvent!;
    link.onEvent = (m) => { if (m.t !== "status") deliver(m); };
    expect(s.remote.view).toMatchObject({ phase: "paired", machine: { status: { name: "Mini" } } });
    expect(s.remote.view.phase === "paired" && s.remote.view.machine?.compact).toBeUndefined();
    const asked = await backToBuddy(s);
    expect(asked.filter((m) => m.t === "catchup")).toEqual([{ t: "catchup", chat: "buddy", cursor: { journal: expect.any(String), seq: 0 } }]);
    expect(asked.filter((m) => m.t === "open")).toEqual([]);
    expect(s.writes).toEqual([]);
  } finally { s.remote.dispose(); }
});
