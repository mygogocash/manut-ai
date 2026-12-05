// Item 110's requests through the real Server (docs/phone-simulators.md): `sim_list` and `sim_power` at Work, erasing kept
// on the Mac, and a simulator's screen opened as one of 108g's views, with the passkey bound to the simulator it names.
import { expect, it, vi } from "vitest";
import { DecisionChallenges, decisionChallenge, fromBase64Url, toBase64Url, verifyPasskeyRegistration, type Grant } from "@manut/remote-channel";
import type { SimListing } from "@manut/machine-client";
import { MachineViews, type ViewTarget } from "./views";
import { Server } from "./serve";
import { machineSimulators, type MachineSimulators } from "./simulators";
import type { SimulatorShell } from "../simulators/shell";
import { FakeChats } from "./testkit/chats";
import { ManualClock } from "./testkit/clock";
import { RP } from "./testkit/harness";
import { TestAuthenticator } from "./testkit/phone";

const A = "0B5C2D11-7E4A-4F0B-9C3D-2A1B3C4D5E6F";
const IPHONE = "ios:0A1B2C3D-4E5F-4061-8293-A4B5C6D7E8F9";
const PIXEL = "android:Pixel_Test_API_36";
const LISTING: SimListing = {
  ios: "ready",
  android: "ready",
  devices: [
    { id: IPHONE, name: "iPhone 18 Pro", platform: "ios", system: "iOS 27.2", state: "on" },
    { id: PIXEL, name: "Pixel_Test_API_36", platform: "android", system: "Android", state: "off" },
  ],
};

async function setup(offer: { simulators?: boolean } = {}) {
  const clock = new ManualClock();
  const auth = new TestAuthenticator(1), challenge = new Uint8Array(32).fill(7);
  const key = await verifyPasskeyRegistration(await auth.create(RP, challenge), { challenge, rp: RP });
  if (!key.ok) throw new Error(key.refused);
  const host = { open: vi.fn(async (_target: ViewTarget) => ({ view: `${IPHONE}#1` })), picture: vi.fn(async () => null), control: vi.fn(async () => {}), input: vi.fn(async () => true), close: vi.fn(async () => {}) };
  const sims: MachineSimulators = { list: vi.fn(async () => LISTING), power: vi.fn(async () => null) };
  const grants = new Map<string, Grant>([[A, { level: "work", terminal: false, manage: false }]]);
  const chats = new FakeChats();
  const server = new Server({ chats, actions: chats.actions, phones: { has: () => true, grant: (id) => grants.get(id), passkey: () => key.passkey, seen: async () => {} },
    challenges: new DecisionChallenges(), rp: RP, now: () => clock.now, push: () => {}, views: new MachineViews(host, clock, () => clock.now), ...(offer.simulators === false ? {} : { simulators: sims }) });
  let seq = 0;
  const send = async (p: Record<string, unknown>) => (await server.handle(A, new TextEncoder().encode(JSON.stringify({ ...p, id: ++seq })), "one"))[0]!;
  const sign = async (c: Record<string, unknown>) => {
    const signed = await decisionChallenge(fromBase64Url(String(c.nonce)), { deviceId: A, requestId: String(c.binding), revision: 1, optionId: String(c.option) });
    const a = await auth.get(RP, signed);
    return { challengeId: c.nonce, credentialId: toBase64Url(a.credentialId), clientDataJSON: toBase64Url(a.clientDataJSON), authenticatorData: toBase64Url(a.authenticatorData), signature: toBase64Url(a.signature) };
  };
  return { clock, host, sims, grants, server, send, sign };
}

it("lists this Mac's simulators to Work with no passkey, and to nothing below it", async () => {
  const s = await setup();
  expect(s.server.requests).toEqual(expect.arrayContaining(["sim_list", "sim_power"]));
  expect(await s.send({ t: "sim_list" })).toEqual({ t: "simulators", id: 1, simulators: LISTING });
  for (const level of ["watch", "answer"] as const) {
    s.grants.set(A, { level, terminal: false, manage: false });
    expect(await s.send({ t: "sim_list" })).toMatchObject({ t: "refused", reason: "level" });
    expect(await s.send({ t: "sim_power", simulator: PIXEL, action: "boot" })).toMatchObject({ t: "refused", reason: "level" });
  }
  expect(s.sims.list).toHaveBeenCalledTimes(1);
  expect(s.sims.power).not.toHaveBeenCalled();
});

it("starts or shuts down one simulator only after the session's passkey, and renews Work's grace", async () => {
  const s = await setup();
  const first = await s.send({ t: "sim_power", simulator: PIXEL, action: "boot" });
  expect(first).toMatchObject({ t: "challenge" });
  expect(s.sims.power).not.toHaveBeenCalled();
  expect(await s.send({ t: "sim_power", simulator: PIXEL, action: "boot", passkey: await s.sign(first) })).toMatchObject({ t: "done" });
  expect(s.sims.power).toHaveBeenCalledWith(PIXEL, "boot", expect.any(Function));
  // within the session's fifteen minutes the next act needs no passkey, as start's does not
  expect(await s.send({ t: "sim_power", simulator: IPHONE, action: "shutdown" })).toMatchObject({ t: "done" });
  expect(s.sims.power).toHaveBeenLastCalledWith(IPHONE, "shutdown", expect.any(Function));
});

it("passes the machine's refusal word on", async () => {
  const s = await setup();
  vi.mocked(s.sims.power).mockResolvedValue("not_off");
  const c = await s.send({ t: "sim_power", simulator: IPHONE, action: "boot" });
  expect(await s.send({ t: "sim_power", simulator: IPHONE, action: "boot", passkey: await s.sign(c) })).toMatchObject({ t: "refused", reason: "not_off" });
});

it("refuses a malformed simulator request whole, and keeps erasing on the Mac", async () => {
  const s = await setup();
  for (const bad of [
    { t: "sim_power", simulator: PIXEL, action: "erase" },
    { t: "sim_power", simulator: PIXEL, action: "install" },
    { t: "sim_power", simulator: "ios:booted", action: "boot" },
    { t: "sim_power", simulator: "android:-wipe-data", action: "boot" },
    { t: "sim_power", simulator: "android:R58M1234567 ; id", action: "boot" },
    { t: "sim_power", simulator: PIXEL, action: "boot", path: "/tmp/app.apk" },
    { t: "sim_list", device: "x" },
  ]) expect(await s.send(bad), JSON.stringify(bad)).toMatchObject({ t: "refused", reason: "malformed" });
  expect(await s.send({ t: "sim_erase", simulator: PIXEL })).toMatchObject({ t: "refused", reason: "stays_on_mac" });
  expect(s.sims.power).not.toHaveBeenCalled();
});

it("does not offer the requests on a Mac without the shell's simulators", async () => {
  const s = await setup({ simulators: false });
  expect(s.server.requests).not.toContain("sim_list");
  expect(await s.send({ t: "sim_list" })).toMatchObject({ t: "refused", reason: "unknown_request" });
});

it("opens a simulator's screen as a view, with the passkey bound to that simulator", async () => {
  const s = await setup();
  const c = await s.send({ t: "view_open", simulator: IPHONE });
  expect(c).toMatchObject({ t: "challenge" });
  // the answer to one simulator's challenge does not open another: the machine computes the option from the request it got
  expect(await s.send({ t: "view_open", simulator: "ios:11111111-2222-4333-8444-555555555555", passkey: await s.sign(c) })).toMatchObject({ t: "refused" });
  expect(s.host.open).not.toHaveBeenCalled();
  const again = await s.send({ t: "view_open", simulator: IPHONE });
  const opened = await s.send({ t: "view_open", simulator: IPHONE, passkey: await s.sign(again) });
  expect(opened).toMatchObject({ t: "done" });
  expect(s.host.open).toHaveBeenCalledWith({ simulator: IPHONE });
});

it("takes exactly one of a port and a simulator for a view", async () => {
  const s = await setup();
  for (const bad of [{ t: "view_open" }, { t: "view_open", port: 3000, simulator: IPHONE }, { t: "view_open", simulator: "ios:booted" }, { t: "view_open", simulator: 3000 }])
    expect(await s.send(bad), JSON.stringify(bad)).toMatchObject({ t: "refused", reason: "malformed" });
  expect(await s.send({ t: "view_open", port: 3000 })).toMatchObject({ t: "challenge" });
});

function shellStandIn(overrides: Partial<SimulatorShell> = {}): SimulatorShell {
  return {
    found: async () => ({ ios: true, android: true }),
    versions: async () => undefined,
    list: async () => LISTING,
    start: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    erase: vi.fn(async () => {}),
    picture: async () => { throw new Error("no_picture"); },
    input: vi.fn(async () => {}),
    ...overrides,
  };
}

it("starts and stops through the shell, asking the level first, and says only the shell's own fixed words", async () => {
  const shell = shellStandIn();
  const sims = machineSimulators(shell)!;
  expect(await sims.power(PIXEL, "boot", () => null)).toBeNull();
  expect(shell.start).toHaveBeenCalledWith(PIXEL);
  expect(await sims.power(IPHONE, "shutdown", () => null)).toBeNull();
  expect(shell.stop).toHaveBeenCalledWith(IPHONE);
  expect(await sims.power(PIXEL, "boot", () => "level")).toBe("level");
  expect(shell.start).toHaveBeenCalledTimes(1);
  // a level narrowed while it started is said once it is done (what was done stands, and the server renews nothing)
  let narrowed = false;
  const slow = machineSimulators(shellStandIn({ start: async () => { narrowed = true; } }))!;
  expect(await slow.power(PIXEL, "boot", () => (narrowed ? "level" : null))).toBe("level");
  const failing = machineSimulators(shellStandIn({ start: async () => { throw new Error("not_off"); }, stop: async () => { throw new Error("/Users/someone/secret path"); } }))!;
  expect(await failing.power(PIXEL, "boot", () => null)).toBe("not_off");
  expect(await failing.power(PIXEL, "shutdown", () => null)).toBe("not_taken");
  expect(machineSimulators(null)).toBeUndefined();
});
