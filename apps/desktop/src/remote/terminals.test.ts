// A terminal from a machine (item 108f), on the machine's side: the request table's Work and Terminal cells, a passkey
// for each opening, the one folder rule, the 15-minute idle close, the close with the channel, the scrollback, the pace of
// output, and a journal that never holds a byte typed or printed. Every shell, clock and authenticator here is a stand-in.
import { expect, it, vi } from "vitest";
import { DecisionChallenges, decisionChallenge, fromBase64Url, toBase64Url, verifyPasskeyRegistration, type Grant } from "@manut/remote-channel";
import { TERMINAL_PART, TerminalScrollback } from "@manut/machine-client";
import { MachineTerminals, OUTPUT_BURST, OUTPUT_BYTES_PER_SECOND, TERMINAL_IDLE_MS, TERMINAL_REQUESTS } from "./terminals";
import { Server } from "./serve";
import { FakeChats } from "./testkit/chats";
import { ManualClock, settle } from "./testkit/clock";
import { RP } from "./testkit/harness";
import { TestAuthenticator } from "./testkit/phone";

const A = "0B5C2D11-7E4A-4F0B-9C3D-2A1B3C4D5E6F";
const B = "E621E1F8-C36C-495A-93FC-0C247A3E6E5F";
const open: Record<string, unknown> = { t: "term_open", project: null, cols: 80, rows: 24 };
const WORK_TERMINAL: Grant = { level: "work", terminal: true, manage: false };
const encoder = new TextEncoder();

async function setup(options: { early?: Uint8Array } = {}) {
  const clock = new ManualClock();
  const auth = new TestAuthenticator(1);
  const challenge = new Uint8Array(32).fill(9);
  const key = await verifyPasskeyRegistration(await auth.create(RP, challenge), { challenge, rp: RP });
  if (!key.ok) throw new Error(key.refused);
  const grants = new Map<string, Grant>([A, B].map((id) => [id, { ...WORK_TERMINAL }]));
  let output: (data: Uint8Array | string) => void = () => {};
  let exit: () => void = () => {};
  const host = {
    start: vi.fn(async (_cwd: string | null, _cols: number, _rows: number, out: typeof output, end: (code: number | null) => void) => {
      output = out; exit = () => end(0);
      // What a shell prints at once can arrive before the call that started it has answered.
      if (options.early) { out(options.early); await new Promise<void>((resolve) => setTimeout(resolve, 0)); }
      return { id: 77, cwd: "/home/person" };
    }),
    write: vi.fn(async () => {}), resize: vi.fn(async () => {}), close: vi.fn(async () => {}), ack: vi.fn(),
  };
  const folder = vi.fn(async (project: string | null) => project === null ? null : project === "p1" ? "/known/project" : undefined);
  // The wall clock the pacing reads can be set apart from the timers, which count elapsed time, as a real clock can.
  const skew = { ms: 0 };
  const buffers: TerminalScrollback[] = [];
  const terminals = new MachineTerminals(host, folder, clock, () => clock.now + skew.ms, () => { const buffer = new TerminalScrollback(); buffers.push(buffer); return buffer; });
  const pushed: { device: string; session: string; message: Record<string, unknown> }[] = [];
  const gate: { hold: Promise<void> | null; release: () => void } = { hold: null, release: () => {} };
  const chats = new FakeChats();
  const server = new Server({ chats, actions: chats.actions, phones: { has: () => true, grant: (id) => grants.get(id), passkey: () => key.passkey, seen: async () => {} },
    challenges: new DecisionChallenges(), rp: RP, now: () => clock.now, push: () => {}, terminals, timers: clock,
    pushSession: (device, session, message) => { pushed.push({ device, session, message }); return gate.hold ?? undefined; } });
  let seq = 0;
  const send = async (p: Record<string, unknown>, device = A, session = "one") => (await server.handle(device, encoder.encode(JSON.stringify({ ...p, id: ++seq })), session))[0]!;
  const sign = async (c: Record<string, unknown>) => {
    const signed = await decisionChallenge(fromBase64Url(String(c.nonce)), { deviceId: A, requestId: String(c.binding), revision: 1, optionId: String(c.option) });
    const a = await auth.get(RP, signed);
    return { challengeId: c.nonce, credentialId: toBase64Url(a.credentialId), clientDataJSON: toBase64Url(a.clientDataJSON), authenticatorData: toBase64Url(a.authenticatorData), signature: toBase64Url(a.signature) };
  };
  const act = async (p = open) => { const c = await send(p); return send({ ...p, passkey: await sign(c) }); };
  const printed = () => pushed.filter((p) => p.message.t === "term_output");
  const acked = () => host.ack.mock.calls.reduce((n, call) => n + (call[1] as number), 0);
  return { clock, skew, buffers, host, terminals, server, send, sign, act, grants, folder, pushed, printed, acked, gate, chats,
    output: (d: Uint8Array | string) => output(d), exit: () => exit() };
}

it("serves the four terminal requests only to a machine that has a terminal store", async () => {
  const s = await setup();
  expect(s.server.requests).toEqual(expect.arrayContaining([...TERMINAL_REQUESTS]));
  expect(TERMINAL_REQUESTS).toEqual(["term_open", "term_input", "term_resize", "term_close"]);
  const bare = new Server({ chats: s.chats, actions: s.chats.actions, phones: { has: () => true, grant: () => WORK_TERMINAL, passkey: () => undefined, seen: async () => {} },
    challenges: new DecisionChallenges(), rp: RP, now: () => s.clock.now, push: () => {} });
  expect(bare.requests).not.toEqual(expect.arrayContaining(["term_open"]));
  expect(JSON.stringify(bare.requests)).not.toContain("term_");
  const reply = (await bare.handle(A, encoder.encode(JSON.stringify({ ...open, id: 1 })), "one"))[0];
  expect(reply).toMatchObject({ t: "refused", reason: "unknown_request" });
  s.server.clear();
});
it("rejects every named command, program, arguments, script, shell and path before issuing a passkey or starting a shell", async () => {
  const s = await setup();
  for (const field of ["command", "cmd", "program", "exec", "args", "argv", "env", "cwd", "folder", "path", "dir", "shell", "shellId", "script", "login", "input", "initial", "data", "mode", "permission", "approve", "agent", "terminal"]) {
    expect(await s.send({ ...open, [field]: "private-input-marker" })).toMatchObject({ t: "refused", reason: "malformed" });
    expect(await s.send({ ...open, [field]: ["private-input-marker"] })).toMatchObject({ t: "refused", reason: "malformed" });
  }
  // The same for each later request: it names a terminal and the one thing it does, nothing else.
  for (const field of ["command", "program", "args", "cwd", "shell", "script", "project", "passkey"]) {
    for (const request of [{ t: "term_input", terminal: "x", data: "x" }, { t: "term_resize", terminal: "x", cols: 80, rows: 24 }, { t: "term_close", terminal: "x" }]) {
      expect(await s.send({ ...request, [field]: "private-input-marker" })).toMatchObject({ t: "refused", reason: "malformed" });
    }
  }
  expect(s.folder).not.toHaveBeenCalled(); expect(s.host.start).not.toHaveBeenCalled(); expect(s.host.write).not.toHaveBeenCalled();
  s.server.clear();
});
it("requires Work and the independently granted Terminal permission for all four requests", async () => {
  const s = await setup();
  const narrow: Grant[] = [
    { level: "watch", terminal: false, manage: false }, { level: "answer", terminal: false, manage: false },
    { level: "work", terminal: false, manage: true }, { level: "work", terminal: false, manage: false },
    // Terminal rides on Work: held without it, it opens nothing.
    { level: "watch", terminal: true, manage: false }, { level: "answer", terminal: true, manage: false },
  ];
  for (const grant of narrow) {
    s.grants.set(A, grant);
    for (const request of [open, { t: "term_input", terminal: "x", data: "x" }, { t: "term_resize", terminal: "x", cols: 80, rows: 24 }, { t: "term_close", terminal: "x" }]) {
      expect(await s.send(request), JSON.stringify(grant)).toMatchObject({ t: "refused", reason: "level" });
    }
  }
  expect(s.host.start).not.toHaveBeenCalled(); expect(s.folder).not.toHaveBeenCalled();
  // The permission is read from the connection's own record at every request: another device's does not count.
  s.grants.set(A, { level: "work", terminal: false, manage: false });
  expect(await s.send(open, A, "one")).toMatchObject({ reason: "level" });
  expect((await s.send(open, B, "one")).t).toBe("challenge");
  s.server.clear();
});
it("requires a distinct passkey each opening, bound to its project and session, and never types startup input", async () => {
  const s = await setup();
  const c = await s.send(open); expect(c.t).toBe("challenge"); expect(s.host.start).not.toHaveBeenCalled();
  const proof = await s.sign(c);
  expect(await s.send({ ...open, project: "p1", passkey: proof })).toMatchObject({ t: "refused" });
  const result = await s.act(); expect(result.t).toBe("done");
  // The shell is started with a folder, a size and the two callbacks: no shell choice, no script, no first input.
  expect(s.host.start.mock.calls[0]).toHaveLength(5);
  expect(s.host.start.mock.calls[0]?.slice(0, 3)).toEqual([null, 80, 24]); expect(s.host.write).not.toHaveBeenCalled();
  expect((await s.send(open)).t).toBe("challenge");
  const next = await s.send(open), passkey = await s.sign(next);
  expect(await s.send({ ...open, passkey }, A, "two")).toMatchObject({ t: "refused" });
  expect(await s.act({ ...open, project: "p1" })).toMatchObject({ t: "done" });
  expect(s.host.start.mock.calls[1]?.[0]).toBe("/known/project");
  expect(await s.send({ ...open, passkey: proof })).toMatchObject({ t: "refused" });
  // Time does not carry a passkey over: the next opening, a second later, still asks.
  s.clock.advance(1_000);
  expect((await s.send(open)).t).toBe("challenge"); s.server.clear();
});
it("a challenge made for a terminal answers nothing else, and one made for an Allow opens no terminal", async () => {
  const s = await setup();
  await s.send({ t: "open", chat: "buddy" });
  const forTerminal = await s.send(open), forAllow = await s.send({ t: "allow", chat: "buddy", ask: "req-1", revision: 1 });
  expect(forTerminal.t).toBe("challenge"); expect(forAllow.t).toBe("challenge");
  expect(await s.send({ t: "allow", chat: "buddy", ask: "req-1", revision: 1, answer: await s.sign(forTerminal) })).toMatchObject({ t: "refused" });
  expect(s.chats.done).toEqual([]);
  expect(await s.send({ ...open, passkey: await s.sign(forAllow) })).toMatchObject({ t: "refused" });
  expect(s.host.start).not.toHaveBeenCalled(); expect(s.terminals.list()).toEqual([]);
  s.server.clear();
});
it("cannot select any folder except a machine project id or home, and bounds sizes and input", async () => {
  const s = await setup();
  for (const project of ["/etc", "../other", "/known/project/subdir", "unknown", "~", "p1/../p1", "P1", " p1"]) expect(await s.act({ ...open, project })).toMatchObject({ t: "refused" });
  for (const patch of [{ project: {} }, { project: 7 }, { project: "" }, { project: undefined }, { cols: 501 }, { rows: 201 }, { cols: 0 }, { cols: 1 }, { rows: 0 }, { rows: 1.5 }, { cols: "80" }, { cols: null }]) {
    expect(await s.send({ ...open, ...patch })).toMatchObject({ reason: "malformed" });
  }
  expect(s.host.start).not.toHaveBeenCalled();
  // A listed id and home are the only two ways in.
  expect(await s.act({ ...open, project: "p1" })).toMatchObject({ t: "done" });
  expect(await s.act({ ...open, project: null })).toMatchObject({ t: "done" });
  expect(s.host.start.mock.calls.map((c) => c[0])).toEqual(["/known/project", null]);
  s.server.clear();
});
it("input, resize and close belong only to the opening session, including a second road of the same device", async () => {
  const s = await setup(); const { terminal } = await s.act();
  for (const [device, session] of [[B, "one"], [A, "two"]]) for (const request of [
    { t: "term_input", terminal, data: "private-input-marker" }, { t: "term_resize", terminal, cols: 90, rows: 30 }, { t: "term_close", terminal },
  ]) expect(await s.send(request, device, session)).toMatchObject({ reason: "no_terminal" });
  expect(s.host.write).not.toHaveBeenCalled(); expect(s.host.resize).not.toHaveBeenCalled(); expect(s.host.close).not.toHaveBeenCalled();
  for (const bad of ["x".repeat(TERMINAL_PART + 1), "", 7, null, ["x"]]) expect(await s.send({ t: "term_input", terminal, data: bad })).toMatchObject({ reason: "malformed" });
  expect(await s.send({ t: "term_input", terminal: "no-such-terminal", data: "x" })).toMatchObject({ reason: "no_terminal" });
  expect(await s.send({ t: "term_input", terminal, data: "private-input-marker" })).toMatchObject({ t: "done" });
  expect(s.host.write).toHaveBeenCalledWith(77, "private-input-marker");
  expect(await s.send({ t: "term_resize", terminal, cols: 90, rows: 30 })).toMatchObject({ t: "done" });
  expect(s.host.resize).toHaveBeenCalledWith(77, 90, 30);
  s.output("private-output-marker"); await settle(2);
  expect(s.printed().length).toBeGreaterThan(0);
  expect(s.pushed.every((p) => p.device === A && p.session === "one")).toBe(true);
  expect(await s.send({ t: "term_close", terminal })).toMatchObject({ t: "done" });
  expect(s.terminals.scrollback(String(terminal))).toHaveLength(0); s.server.clear();
});
it("the journal holds that a terminal opened and closed and why, and never a byte typed or printed or the folder", async () => {
  const s = await setup(); const { terminal } = await s.act({ ...open, project: "p1" });
  await s.send({ t: "term_input", terminal, data: "private-input-marker\r" }); s.output("private-output-marker\r\n");
  await settle(2); await s.send({ t: "term_close", terminal });
  const cursor = s.terminals.journal.cursor("terminals")!;
  const caught = s.terminals.journal.catchUp("terminals", { ...cursor, seq: 0 });
  if (caught.kind !== "replay") throw new Error("the journal started over");
  expect(caught.events.map((e) => e.event)).toEqual([{ k: "opened", terminal, device: A }, { k: "closed", terminal, device: A, reason: "closed" }]);
  const everything = JSON.stringify(caught) + JSON.stringify(s.terminals.list());
  for (const secret of ["private-", "/known/project", "p1"]) expect(everything).not.toContain(secret);
  s.server.clear();
});
it("idle uses input alone, not output or resize, and closes precisely after 15 minutes", async () => {
  const s = await setup(); const { terminal } = await s.act();
  s.clock.advance(14 * 60_000);
  s.output("still printing"); await s.send({ t: "term_resize", terminal, cols: 90, rows: 30 });
  await s.send({ t: "term_input", terminal, data: "x" });
  s.clock.advance(TERMINAL_IDLE_MS - 1); await settle(); expect(s.host.close).not.toHaveBeenCalled();
  s.output("still printing"); s.clock.advance(1); await settle();
  expect(s.host.close).toHaveBeenCalledWith(77); expect(s.terminals.list()).toHaveLength(0);
  expect(s.pushed.at(-1)?.message).toMatchObject({ t: "term_closed", terminal, reason: "idle" });
  s.server.clear();
});
it("without any input the first 15 minutes run from the opening, whatever the shell prints", async () => {
  const s = await setup(); await s.act();
  for (let minute = 0; minute < 14; minute++) { s.clock.advance(60_000); s.output("tick\n"); await settle(2); }
  expect(s.host.close).not.toHaveBeenCalled();
  s.clock.advance(60_000); await settle(); expect(s.host.close).toHaveBeenCalledTimes(1); s.server.clear();
});
it("a dropped session closes only its terminals even if the device has another channel", async () => {
  const s = await setup(); await s.act();
  s.server.endSession(A, "two"); expect(s.host.close).not.toHaveBeenCalled();
  s.server.endSession(A, "one"); await settle(); expect(s.host.close).toHaveBeenCalledWith(77); expect(s.terminals.list()).toHaveLength(0);
  s.clock.advance(TERMINAL_IDLE_MS); await settle(); expect(s.host.close).toHaveBeenCalledTimes(1);
  // A device that has no channel left takes every terminal of its own with it, and nobody else's.
  const again = await setup(); await again.act(); again.server.left(B); await settle(); expect(again.terminals.list()).toHaveLength(1);
  again.server.left(A); await settle(); expect(again.terminals.list()).toHaveLength(0); expect(again.host.close).toHaveBeenCalledWith(77);
  s.server.clear(); again.server.clear();
});
it("a permission narrowed during authentication or folder resolution cannot open a shell", async () => {
  const s = await setup(); const c = await s.send(open); const passkey = await s.sign(c);
  s.grants.set(A, { level: "work", terminal: false, manage: false });
  expect(await s.send({ ...open, passkey })).toMatchObject({ reason: "level" }); expect(s.host.start).not.toHaveBeenCalled();
  s.grants.set(A, { ...WORK_TERMINAL });
  s.folder.mockImplementationOnce(async () => { s.server.endSession(A, "one"); return null; });
  expect(await s.act()).toMatchObject({ t: "refused" }); expect(s.host.start).not.toHaveBeenCalled();
  s.grants.set(A, { ...WORK_TERMINAL });
  s.folder.mockImplementationOnce(async () => { s.grants.set(A, { level: "work", terminal: false, manage: false }); return null; });
  expect(await s.act()).toMatchObject({ t: "refused" }); expect(s.host.start).not.toHaveBeenCalled(); expect(s.terminals.list()).toEqual([]); s.server.clear();
});
it("a shell starting across disconnect, or across a narrowing, is killed as soon as its native id arrives", async () => {
  const s = await setup(); s.host.start.mockImplementationOnce(async () => { s.server.endSession(A, "one"); return { id: 88, cwd: "/home/person" }; });
  expect(await s.act()).toMatchObject({ t: "refused" }); expect(s.host.close).toHaveBeenCalledWith(88); expect(s.host.close).toHaveBeenCalledTimes(1); expect(s.terminals.list()).toHaveLength(0);
  const n = await setup(); n.host.start.mockImplementationOnce(async () => { n.grants.set(A, { level: "work", terminal: false, manage: false }); return { id: 89, cwd: "/home/person" }; });
  expect(await n.act()).toMatchObject({ t: "refused" }); expect(n.host.close).toHaveBeenCalledWith(89); expect(n.terminals.list()).toHaveLength(0);
  const f = await setup(); f.host.start.mockImplementationOnce(async () => { throw new Error("no shell /private/path"); });
  const failed = await f.act(); expect(failed).toMatchObject({ t: "refused", reason: "not_taken" }); expect(JSON.stringify(failed)).not.toContain("private"); expect(f.terminals.list()).toHaveLength(0);
  s.server.clear(); n.server.clear(); f.server.clear();
});
it("permission withdrawal, native exit and switching off erase the terminal and close its shell", async () => {
  for (const how of ["permission", "exit", "off", "local"]) {
    // No output is waiting in the "off" case, so only the switch itself can close the idle shell.
    const s = await setup(); const { terminal } = await s.act(); if (how !== "off") s.output("private-output-marker");
    if (how === "permission") { s.grants.set(A, { level: "work", terminal: false, manage: false }); s.server.publishStatus(); }
    else if (how === "exit") s.exit(); else if (how === "off") s.server.clear(); else await s.terminals.close(String(terminal));
    await settle();
    expect(s.host.close, how).toHaveBeenCalledWith(77); expect(s.terminals.list()).toHaveLength(0); expect(s.terminals.scrollback(String(terminal))).toHaveLength(0);
    if (how !== "off") expect(s.pushed.at(-1)?.message).toMatchObject({ t: "term_closed", terminal }); s.server.clear();
  }
});
it("a narrowing or a lost channel that reaches the store between requests closes the terminal at the next touch", async () => {
  const s = await setup(); const { terminal } = await s.act(); const id = String(terminal);
  s.grants.set(A, { level: "work", terminal: false, manage: false });
  expect(await s.terminals.input(A, "one", id, "x")).toBe(false);
  await settle(); expect(s.terminals.list()).toEqual([]); expect(s.host.write).not.toHaveBeenCalled(); expect(s.host.close).toHaveBeenCalledWith(77);
  s.grants.set(A, { ...WORK_TERMINAL });
  const r = await s.act(); const rid = String(r.terminal);
  s.grants.set(A, { level: "work", terminal: false, manage: false });
  expect(await s.terminals.resize(A, "one", rid, 90, 30)).toBe(false); await settle();
  expect(s.terminals.list()).toEqual([]); expect(s.host.resize).not.toHaveBeenCalled(); s.server.clear();
});
it("keeps the newest 5000 lines and 8 MiB, erases them at close, and a flood does not close the terminal", async () => {
  const s = await setup(); const { terminal } = await s.act(); const id = String(terminal);
  s.output("old\n" + "line\n".repeat(6000));
  const lines = new TextDecoder().decode(s.terminals.scrollback(id)).split("\n");
  // 4999 line feeds and the last, unfinished line: 5000 lines, the oldest gone.
  expect(lines).toHaveLength(5000); expect(lines.slice(0, 2)).toEqual(["line", "line"]); expect(lines.at(-1)).toBe("");
  expect(new TextDecoder().decode(s.terminals.scrollback(id))).not.toContain("old");
  s.terminals.scrollback(id).fill(0);
  expect(new TextDecoder().decode(s.terminals.scrollback(id)).startsWith("line\n")).toBe(true);
  // 8 MiB in the reads a shell makes: only the newest 8 MiB stay, and the terminal is still open.
  for (let i = 0; i < 160; i++) { s.output(new Uint8Array(64 * 1024).fill(65 + (i % 2))); s.clock.advance(1_000); await settle(1); }
  expect(s.terminals.scrollback(id).byteLength).toBe(8 * 1024 * 1024);
  expect(s.terminals.list()).toHaveLength(1);
  await s.terminals.close(id); expect(s.terminals.scrollback(id)).toHaveLength(0);
  s.server.clear();
});
it("what a shell prints after Terminal was taken away is neither kept nor sent, and the terminal is closed before anything else runs", async () => {
  const s = await setup(); const { terminal } = await s.act(); const id = String(terminal);
  s.output("before\n"); await settle(2); expect(s.printed()).toHaveLength(1);
  // Narrowed, with nothing published: the shell's next bytes are the first to meet it.
  s.grants.set(A, { level: "work", terminal: false, manage: false });
  s.output("private-output-marker\n");
  // Checked at once, not a turn later: nothing of it was stored, and the terminal is already gone.
  expect(s.terminals.list()).toEqual([]); expect(s.terminals.scrollback(id)).toHaveLength(0);
  await settle(2);
  expect(s.printed()).toHaveLength(1); expect(s.host.close).toHaveBeenCalledWith(77); s.server.clear();
});
it("erases the scrollback bytes themselves when the terminal closes, whatever closes it", async () => {
  for (const how of ["close", "idle", "exit", "session"]) {
    const s = await setup(); const { terminal } = await s.act();
    s.output("private-output-marker\n"); await settle(2);
    expect(s.buffers).toHaveLength(1); expect(s.buffers[0]!.bytes().length).toBeGreaterThan(0);
    if (how === "close") await s.send({ t: "term_close", terminal }); else if (how === "idle") s.clock.advance(TERMINAL_IDLE_MS); else if (how === "exit") s.exit(); else s.server.endSession(A, "one");
    await settle(2);
    expect(s.terminals.list(), how).toEqual([]); expect(s.buffers[0]!.bytes(), how).toHaveLength(0); s.server.clear();
  }
});
it("a shell that cannot be sent to as fast as it prints is closed rather than held in memory without end", async () => {
  const s = await setup(); await s.act();
  s.gate.hold = new Promise<void>(() => {});
  for (let i = 0; i < 129; i++) s.output(new Uint8Array(64 * 1024).fill(66));
  await settle(2);
  expect(s.terminals.list()).toHaveLength(0); expect(s.host.close).toHaveBeenCalledWith(77); s.server.clear();
});
it("sends output in parts of at most 16 KiB, as base64url, only on its own channel, and credits the shell once each part is sent", async () => {
  const s = await setup(); await s.act();
  const text = "private-output-marker " + "z".repeat(40_000);
  const sent = new TextEncoder().encode(text);
  s.gate.hold = new Promise<void>((resolve) => { s.gate.release = resolve; });
  s.output(sent); await settle(2);
  // The first part is out, and no credit goes back while it is still being sent.
  expect(s.printed()).toHaveLength(1); expect(s.acked()).toBe(0);
  s.gate.release(); s.gate.hold = null; await settle();
  expect(s.printed()).toHaveLength(3); expect(s.acked()).toBe(sent.length);
  const parts = s.printed().map((p) => fromBase64Url(String(p.message.data)));
  expect(parts.every((p) => p.length <= TERMINAL_PART)).toBe(true);
  expect(new TextDecoder().decode(Uint8Array.from(parts.flatMap((p) => [...p])))).toBe(text);
  expect(s.printed().every((p) => p.device === A && p.session === "one" && Object.keys(p.message).sort().join() === "data,t,terminal")).toBe(true);
  s.server.clear();
});
it("holds a flood to the pace and the burst, so a reply never waits behind megabytes", async () => {
  const s = await setup(); await s.act();
  for (let i = 0; i < 16; i++) s.output(new Uint8Array(64 * 1024).fill(65));
  await settle();
  // The burst is credited at once, the next part is sent and then waits for its turn.
  expect(s.acked()).toBe(OUTPUT_BURST); expect(s.printed()).toHaveLength(OUTPUT_BURST / TERMINAL_PART + 1);
  const wait = Math.ceil(TERMINAL_PART * 1000 / OUTPUT_BYTES_PER_SECOND);
  s.clock.advance(wait - 1); await settle(); expect(s.acked()).toBe(OUTPUT_BURST);
  s.clock.advance(1); await settle(); expect(s.acked()).toBe(OUTPUT_BURST + TERMINAL_PART);
  // A reply to typing is not held by it: it goes at once, whatever the flood has left to send.
  expect(await s.send({ t: "term_input", terminal: s.terminals.list()[0]!.terminal, data: "x" })).toMatchObject({ t: "done" });
  for (let i = 0; i < 20 && s.acked() < 1024 * 1024; i++) { s.clock.advance(1_000); await settle(2); }
  expect(s.acked()).toBe(1024 * 1024); expect(s.terminals.list()).toHaveLength(1); s.server.clear();
});
it("a clock set back does not stall output", async () => {
  const s = await setup(); await s.act();
  for (let i = 0; i < 16; i++) s.output(new Uint8Array(64 * 1024).fill(65));
  await settle();
  s.skew.ms = -3_600_000;
  // Whatever the wall clock did, the next part is due within the time one part needs, not an hour.
  for (let i = 0; i < 40 && s.acked() < 1024 * 1024; i++) { s.clock.advance(100); await settle(2); }
  expect(s.acked()).toBe(1024 * 1024); expect(s.terminals.list()).toHaveLength(1); s.server.clear();
});
it("credit for what the shell printed before its number was known goes back as soon as it is", async () => {
  const s = await setup({ early: new Uint8Array(100).fill(67) }); await s.act();
  await settle();
  expect(s.host.ack.mock.calls).toEqual([[77, 100]]);
  expect(s.printed()).toHaveLength(1); s.server.clear();
});
