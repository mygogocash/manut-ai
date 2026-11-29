import { afterEach, expect, it, vi } from "vitest";
import { DecisionChallenges, decisionChallenge, fromBase64Url, toBase64Url, verifyPasskeyRegistration, type Grant } from "@manut/remote-channel";
import { MachineTerminals, TERMINAL_IDLE_MS } from "./terminals";
import { Server } from "./serve";
import { FakeChats } from "./testkit/chats";
import { RP } from "./testkit/harness";
import { TestAuthenticator } from "./testkit/phone";

const A = "0B5C2D11-7E4A-4F0B-9C3D-2A1B3C4D5E6F";
const B = "E621E1F8-C36C-495A-93FC-0C247A3E6E5F";
const open = { t: "term_open", project: null, cols: 80, rows: 24 };
const encoder = new TextEncoder();
const timers = { set: (run: () => void, ms: number) => setTimeout(run, ms), clear: (id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>) };
afterEach(() => { vi.useRealTimers(); });
async function setup() {
  const auth = new TestAuthenticator(1);
  const challenge = new Uint8Array(32).fill(9);
  const key = await verifyPasskeyRegistration(await auth.create(RP, challenge), { challenge, rp: RP });
  if (!key.ok) throw new Error(key.refused);
  const grants = new Map<string, Grant>([A, B].map((id) => [id, { level: "work", terminal: true, manage: false }]));
  let output: (data: Uint8Array | string) => void = () => {};
  let exit: () => void = () => {};
  const host = {
    start: vi.fn(async (_cwd: string | null, _cols: number, _rows: number, out: typeof output, end: () => void) => { output = out; exit = end; return { id: 77, cwd: "/home/person" }; }),
    write: vi.fn(async () => {}), resize: vi.fn(async () => {}), close: vi.fn(async () => {}), ack: vi.fn(),
  };
  const folder = vi.fn(async (project: string | null) => project === null ? null : project === "p1" ? "/known/project" : undefined);
  const terminals = new MachineTerminals(host, folder, timers);
  const pushed: { device: string; session: string; message: Record<string, unknown> }[] = [];
  const chats = new FakeChats();
  const server = new Server({ chats, actions: chats.actions, phones: { has: () => true, grant: (id) => grants.get(id), passkey: () => key.passkey, seen: async () => {} },
    challenges: new DecisionChallenges(), rp: RP, now: () => Date.now(), push: () => {}, terminals, timers,
    pushSession: (device, session, message) => { pushed.push({ device, session, message }); } });
  let seq = 0;
  const send = async (p: Record<string, unknown>, device = A, session = "one") => (await server.handle(device, encoder.encode(JSON.stringify({ ...p, id: ++seq })), session))[0]!;
  const sign = async (c: Record<string, unknown>) => {
    const signed = await decisionChallenge(fromBase64Url(String(c.nonce)), { deviceId: A, requestId: String(c.binding), revision: 1, optionId: String(c.option) });
    const a = await auth.get(RP, signed);
    return { challengeId: c.nonce, credentialId: toBase64Url(a.credentialId), clientDataJSON: toBase64Url(a.clientDataJSON), authenticatorData: toBase64Url(a.authenticatorData), signature: toBase64Url(a.signature) };
  };
  const act = async (p = open) => { const c = await send(p); return send({ ...p, passkey: await sign(c) }); };
  return { host, terminals, server, send, sign, act, grants, folder, pushed, output: (d: Uint8Array | string) => output(d), exit: () => exit() };
}

it("rejects every named command, program, arguments, script, shell and path before issuing a passkey or starting a shell", async () => {
  const s = await setup();
  for (const field of ["command", "program", "args", "argv", "cwd", "folder", "path", "shell", "shellId", "script", "data", "mode", "permission"]) {
    expect(await s.send({ ...open, [field]: "private-input-marker" })).toMatchObject({ t: "refused", reason: "malformed" });
  }
  expect(s.folder).not.toHaveBeenCalled(); expect(s.host.start).not.toHaveBeenCalled();
  s.server.clear();
});
it("requires Work and the independently granted Terminal permission for all four requests", async () => {
  const s = await setup();
  for (const grant of [{ level: "watch", terminal: false, manage: false }, { level: "answer", terminal: false, manage: false }, { level: "work", terminal: false, manage: true }] as Grant[]) {
    s.grants.set(A, grant);
    for (const request of [open, { t: "term_input", terminal: "x", data: "x" }, { t: "term_resize", terminal: "x", cols: 80, rows: 24 }, { t: "term_close", terminal: "x" }]) {
      expect(await s.send(request)).toMatchObject({ t: "refused", reason: "level" });
    }
  }
  expect(s.host.start).not.toHaveBeenCalled(); expect(s.folder).not.toHaveBeenCalled(); s.server.clear();
});
it("requires a distinct passkey each opening, bound to its project and session, and never types startup input", async () => {
  const s = await setup();
  const c = await s.send(open); expect(c.t).toBe("challenge"); expect(s.host.start).not.toHaveBeenCalled();
  const proof = await s.sign(c);
  expect(await s.send({ ...open, project: "p1", passkey: proof })).toMatchObject({ t: "refused" });
  const result = await s.act(); expect(result.t).toBe("done");
  expect(s.host.start.mock.calls[0]).toHaveLength(5);
  expect(s.host.start.mock.calls[0]?.slice(0, 3)).toEqual([null, 80, 24]); expect(s.host.write).not.toHaveBeenCalled();
  expect((await s.send(open)).t).toBe("challenge");
  const next = await s.send(open), passkey = await s.sign(next);
  expect(await s.send({ ...open, passkey }, A, "two")).toMatchObject({ t: "refused" });
  expect(await s.act({ ...open, project: "p1" })).toMatchObject({ t: "done" });
  expect(s.host.start.mock.calls[1]?.[0]).toBe("/known/project");
  expect(await s.send({ ...open, passkey: proof })).toMatchObject({ t: "refused" }); s.server.clear();
});
it("cannot select any folder except a machine project id or home, and bounds sizes and input", async () => {
  const s = await setup();
  for (const project of ["/etc", "../other", "/known/project/subdir", "unknown"]) expect(await s.act({ ...open, project })).toMatchObject({ t: "refused" });
  for (const patch of [{ project: {} }, { cols: 501 }, { rows: 201 }, { cols: 0 }, { rows: 1.5 }]) expect(await s.send({ ...open, ...patch })).toMatchObject({ reason: "malformed" });
  expect(s.host.start).not.toHaveBeenCalled(); s.server.clear();
});
it("input, resize and close belong only to the opening session, including a second road of the same device", async () => {
  const s = await setup(); const { terminal } = await s.act();
  for (const [device, session] of [[B, "one"], [A, "two"]]) for (const request of [
    { t: "term_input", terminal, data: "private-input-marker" }, { t: "term_resize", terminal, cols: 90, rows: 30 }, { t: "term_close", terminal },
  ]) expect(await s.send(request, device, session)).toMatchObject({ reason: "no_terminal" });
  expect(s.host.write).not.toHaveBeenCalled(); expect(s.host.resize).not.toHaveBeenCalled(); expect(s.host.close).not.toHaveBeenCalled();
  expect(await s.send({ t: "term_input", terminal, data: "x".repeat(16385) })).toMatchObject({ reason: "malformed" });
  expect(await s.send({ t: "term_input", terminal, data: "private-input-marker" })).toMatchObject({ t: "done" });
  expect(s.host.write).toHaveBeenCalledWith(77, "private-input-marker");
  expect(await s.send({ t: "term_resize", terminal, cols: 90, rows: 30 })).toMatchObject({ t: "done" });
  s.output("private-output-marker"); await Promise.resolve(); await Promise.resolve();
  expect(s.pushed.filter((p) => p.message.t === "term_output").every((p) => p.device === A && p.session === "one")).toBe(true);
  expect(await s.send({ t: "term_close", terminal })).toMatchObject({ t: "done" });
  const journal = JSON.stringify(s.terminals.journal.catchUp("terminals", { ...s.terminals.journal.cursor("terminals")!, seq: 0 }));
  expect(journal).toContain("opened"); expect(journal).toContain("closed"); expect(journal).not.toContain("private-");
  expect(s.terminals.scrollback(String(terminal))).toHaveLength(0); s.server.clear();
});
it("idle uses input alone, not output or resize, and closes precisely after 15 minutes", async () => {
  const s = await setup(); vi.useFakeTimers(); const { terminal } = await s.act();
  await vi.advanceTimersByTimeAsync(14 * 60_000);
  s.output("still printing"); await s.send({ t: "term_resize", terminal, cols: 90, rows: 30 });
  await s.send({ t: "term_input", terminal, data: "x" });
  await vi.advanceTimersByTimeAsync(TERMINAL_IDLE_MS - 1); expect(s.host.close).not.toHaveBeenCalled();
  s.output("still printing"); await vi.advanceTimersByTimeAsync(1);
  expect(s.host.close).toHaveBeenCalledWith(77); expect(s.terminals.list()).toHaveLength(0); s.server.clear();
});
it("a dropped session closes only its terminals even if the device has another channel", async () => {
  const s = await setup(); vi.useFakeTimers(); await s.act();
  s.server.endSession(A, "two"); expect(s.host.close).not.toHaveBeenCalled();
  s.server.endSession(A, "one"); expect(s.host.close).toHaveBeenCalledWith(77); expect(s.terminals.list()).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(TERMINAL_IDLE_MS); expect(s.host.close).toHaveBeenCalledTimes(1); s.server.clear();
});
it("a permission narrowed during authentication or folder resolution cannot open a shell", async () => {
  const s = await setup(); const c = await s.send(open); const passkey = await s.sign(c);
  s.grants.set(A, { level: "work", terminal: false, manage: false });
  expect(await s.send({ ...open, passkey })).toMatchObject({ reason: "level" }); expect(s.host.start).not.toHaveBeenCalled();
  s.grants.set(A, { level: "work", terminal: true, manage: false });
  s.folder.mockImplementationOnce(async () => { s.server.endSession(A, "one"); return null; });
  expect(await s.act()).toMatchObject({ t: "refused" }); expect(s.host.start).not.toHaveBeenCalled(); s.server.clear();
});
it("a shell starting across disconnect is killed as soon as its native id arrives", async () => {
  const s = await setup(); s.host.start.mockImplementationOnce(async () => { s.server.endSession(A, "one"); return { id: 88, cwd: "/home/person" }; });
  expect(await s.act()).toMatchObject({ t: "refused" }); expect(s.host.close).toHaveBeenCalledWith(88); expect(s.terminals.list()).toHaveLength(0); s.server.clear();
});
it("permission withdrawal, native exit and switching off erase the terminal and close its shell", async () => {
  for (const how of ["permission", "exit", "off", "local"]) {
    const s = await setup(); const { terminal } = await s.act(); s.output("private-output-marker");
    if (how === "permission") { s.grants.set(A, { level: "work", terminal: false, manage: false }); s.server.publishStatus(); }
    else if (how === "exit") s.exit(); else if (how === "off") s.server.clear(); else await s.terminals.close(String(terminal));
    expect(s.host.close).toHaveBeenCalledWith(77); expect(s.terminals.list()).toHaveLength(0); expect(s.terminals.scrollback(String(terminal))).toHaveLength(0); s.server.clear();
  }
});
it("the machine keeps at most 5000 lines and 8 MiB without putting output in its journal", async () => {
  const s = await setup(); const { terminal } = await s.act();
  s.output("old\n" + "line\n".repeat(6000));
  expect(new TextDecoder().decode(s.terminals.scrollback(String(terminal))).split("\n").length).toBeLessThanOrEqual(5000);
  s.output(new Uint8Array(8 * 1024 * 1024).fill(65));
  expect(s.terminals.scrollback(String(terminal)).byteLength).toBeLessThanOrEqual(8 * 1024 * 1024);
  s.server.clear();
});
