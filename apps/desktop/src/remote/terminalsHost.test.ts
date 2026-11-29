// A terminal from a machine (item 108f) through the real RemoteMac: a paired phone's channel through the fake relay, the
// machine's own Settings giving and taking the Terminal permission, the list the machine's window shows with Close, and
// every way a terminal ends. The shell is a stand-in, so no process starts.
import { decisionChallenge, fromBase64Url, toBase64Url } from "@manut/remote-channel";
import { expect, it, vi } from "vitest";
import { MachineTerminals } from "./terminals";
import { ManualClock, settle } from "./testkit/clock";
import { RP, macHarness, pairPhone, turnOn, waitFor } from "./testkit/harness";
import { TestAuthenticator, type PhoneSession, type TestPhone } from "./testkit/phone";

const open = { t: "term_open", project: null, cols: 80, rows: 24 };

async function machine() {
  const clock = new ManualClock();
  let print: (data: Uint8Array | string) => void = () => {};
  const shell = {
    start: vi.fn(async (_cwd: string | null, _cols: number, _rows: number, out: typeof print) => { print = out; return { id: 41 }; }),
    write: vi.fn(async () => {}), resize: vi.fn(async () => {}), close: vi.fn(async () => {}), ack: vi.fn(),
  };
  const terminals = new MachineTerminals(shell, async (project) => project === null ? null : undefined, clock, () => clock.now);
  // `status` is what a client reads its own grant and the machine's requests from.
  const work = { status: async () => ({ name: "Mini", memory: null, atOnce: 2, working: 0, waiting: 0, disk: { level: "ok" as const, free: 100 }, agents: [] }),
    projects: async () => [], start: vi.fn(), send: vi.fn(), picture: async () => null };
  const h = macHarness({ terminals, work });
  await turnOn(h);
  const { phone } = await pairPhone(h, { authenticator: new TestAuthenticator(61) });
  const id = phone.deviceId!;
  const sign = async (phoneOf: TestPhone, c: Record<string, unknown>) => {
    const bytes = await decisionChallenge(fromBase64Url(String(c.nonce)), { deviceId: phoneOf.deviceId!, requestId: String(c.binding), revision: 1, optionId: String(c.option) });
    const p = await phoneOf.authenticator.get(RP, bytes);
    return { challengeId: c.nonce, credentialId: toBase64Url(p.credentialId), clientDataJSON: toBase64Url(p.clientDataJSON), authenticatorData: toBase64Url(p.authenticatorData), signature: toBase64Url(p.signature) };
  };
  const openOn = async (session: PhoneSession) => {
    const c = await session.request(open);
    return session.request({ ...open, passkey: await sign(phone, c) });
  };
  return { h, clock, shell, terminals, phone, id, sign, openOn, print: (data: Uint8Array | string) => print(data) };
}

it("Terminal is the machine's to give, only to a Work connection, and every new Work connection starts without it", async () => {
  const m = await machine();
  expect(m.h.remote.snapshot().phones[0]?.grant).toEqual({ level: "answer", terminal: false, manage: false });
  await expect(m.h.remote.setTerminal(m.id, true)).rejects.toThrow("not_offered");
  await expect(m.h.remote.setTerminal("0B5C2D11-7E4A-4F0B-9C3D-2A1B3C4D5E6F", true)).rejects.toThrow("not_offered");
  await m.h.remote.setLevel(m.id, "work");
  const session = await m.phone.connect();
  expect(await session.request(open)).toMatchObject({ t: "refused", reason: "level" });
  expect((await session.request({ t: "status" })).requests).toEqual(expect.arrayContaining(["term_open", "term_input", "term_resize", "term_close"]));
  expect(await m.h.remote.setTerminal(m.id, true)).toBeUndefined();
  expect(m.h.remote.snapshot().phones[0]?.grant).toEqual({ level: "work", terminal: true, manage: false });
  expect((await session.request({ t: "status" })).grant).toEqual({ level: "work", terminal: true, manage: false });
  expect((await session.request(open)).t).toBe("challenge");
  // A level chosen again starts from nothing: Terminal does not survive a change of level.
  await m.h.remote.setLevel(m.id, "answer"); await m.h.remote.setLevel(m.id, "work");
  expect(m.h.remote.snapshot().phones[0]?.grant).toEqual({ level: "work", terminal: false, manage: false });
  expect(m.shell.start).not.toHaveBeenCalled();
  m.h.remote.turnOff();
});
it("opens with a passkey, carries typing and printing on its channel, lists the device, and ends at the machine's Close", async () => {
  const m = await machine();
  await m.h.remote.setLevel(m.id, "work"); await m.h.remote.setTerminal(m.id, true);
  const session = await m.phone.connect();
  const opened = await m.openOn(session);
  expect(opened.t).toBe("done"); const terminal = String(opened.terminal);
  expect(terminal).toMatch(/^[0-9a-f-]{36}$/);
  expect(m.shell.start.mock.calls[0]?.slice(0, 3)).toEqual([null, 80, 24]);
  expect(m.h.remote.snapshot().terminals).toEqual([{ terminal, device: m.id }]);
  m.print("private-output-marker\r\n");
  const [out] = await session.pushed(1);
  expect(out).toMatchObject({ t: "term_output", terminal });
  expect(new TextDecoder().decode(fromBase64Url(String(out!.data)))).toBe("private-output-marker\r\n");
  expect(await session.request({ t: "term_input", terminal, data: "ls\r" })).toMatchObject({ t: "done" });
  expect(m.shell.write).toHaveBeenCalledWith(41, "ls\r");
  expect(await session.request({ t: "term_resize", terminal, cols: 100, rows: 30 })).toMatchObject({ t: "done" });
  // The machine's own Close, from its window.
  await m.h.remote.closeTerminal(terminal);
  expect((await session.pushed(1))[0]).toMatchObject({ t: "term_closed", terminal });
  expect(m.shell.close).toHaveBeenCalledWith(41); expect(m.h.remote.snapshot().terminals).toEqual([]);
  expect(await session.request({ t: "term_input", terminal, data: "x" })).toMatchObject({ t: "refused", reason: "no_terminal" });
  await expect(m.h.remote.closeTerminal("no-such-terminal")).resolves.toBeUndefined();
  m.h.remote.turnOff();
});
it("turning Terminal off, or narrowing the level, closes an open terminal at once", async () => {
  for (const how of ["terminal", "level"] as const) {
    const m = await machine();
    await m.h.remote.setLevel(m.id, "work"); await m.h.remote.setTerminal(m.id, true);
    const session = await m.phone.connect(); const terminal = String((await m.openOn(session)).terminal);
    if (how === "terminal") await m.h.remote.setTerminal(m.id, false); else await m.h.remote.setLevel(m.id, "answer");
    expect((await session.pushed(1))[0]).toMatchObject({ t: "term_closed", terminal, reason: "permission" });
    expect(m.shell.close).toHaveBeenCalledWith(41); expect(m.h.remote.snapshot().terminals).toEqual([]);
    expect(await session.request({ t: "term_input", terminal, data: "x" })).toMatchObject({ t: "refused", reason: "level" });
    expect(m.shell.write).not.toHaveBeenCalled();
    m.h.remote.turnOff();
  }
});
it("a dropped session, an Unpair and the switch each close the terminal", async () => {
  for (const how of ["drop", "unpair", "off"] as const) {
    const m = await machine();
    await m.h.remote.setLevel(m.id, "work"); await m.h.remote.setTerminal(m.id, true);
    const session = await m.phone.connect();
    expect((await m.openOn(session)).t).toBe("done");
    await settle(5); expect(m.shell.close).not.toHaveBeenCalled(); expect(m.h.remote.snapshot().terminals).toHaveLength(1);
    if (how === "drop") session.close(); else if (how === "unpair") await m.h.remote.unpair(m.id); else m.h.remote.turnOff();
    await waitFor(() => m.shell.close.mock.calls.length > 0);
    expect(m.shell.close).toHaveBeenCalledWith(41); expect(m.h.remote.snapshot().terminals).toEqual([]);
    m.h.remote.turnOff();
  }
});
it("closes after 15 minutes without typing, through the real channel, and tells the phone", async () => {
  const m = await machine();
  await m.h.remote.setLevel(m.id, "work"); await m.h.remote.setTerminal(m.id, true);
  const session = await m.phone.connect(); const terminal = String((await m.openOn(session)).terminal);
  m.clock.advance(14 * 60_000); m.print("tick");
  await session.pushed(1);
  expect(m.shell.close).not.toHaveBeenCalled();
  m.clock.advance(60_000);
  expect((await session.pushed(1))[0]).toMatchObject({ t: "term_closed", terminal, reason: "idle" });
  expect(m.shell.close).toHaveBeenCalledWith(41); m.h.remote.turnOff();
});
it("a connection with Manage that takes Terminal from another device closes that device's terminal at once", async () => {
  const m = await machine();
  await m.h.remote.setLevel(m.id, "work"); await m.h.remote.setTerminal(m.id, true);
  const manager = (await pairPhone(m.h, { name: "Manager", authenticator: new TestAuthenticator(62) })).phone;
  await m.h.remote.setLevel(manager.deviceId!, "work"); await m.h.remote.setManage(manager.deviceId!, true);
  const user = await m.phone.connect(); const terminal = String((await m.openOn(user)).terminal);
  const session = await manager.connect();
  const ask = { t: "set_level", device: m.id, grant: { level: "work", terminal: false, manage: false } };
  const challenge = await session.request(ask);
  expect(await session.request({ ...ask, passkey: await m.sign(manager, challenge) })).toMatchObject({ t: "done" });
  expect((await user.pushed(1))[0]).toMatchObject({ t: "term_closed", terminal, reason: "permission" });
  expect(m.shell.close).toHaveBeenCalledWith(41); expect(m.h.remote.snapshot().terminals).toEqual([]);
  expect(m.h.remote.snapshot().phones.find((p) => p.id === m.id)?.grant).toEqual({ level: "work", terminal: false, manage: false });
  m.h.remote.turnOff();
});
