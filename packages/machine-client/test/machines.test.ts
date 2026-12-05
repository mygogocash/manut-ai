import { importSharedSecret } from "@manut/remote-channel";
import { expect, it } from "vitest";
import { memoryVault } from "../src/vault";
import { Machines } from "../src/machines";
import type { MacBackend } from "../src/remote";
import { ManualClock, StandInPasskeys, settle } from "./kit";

it("keeps one record per host, narrows writes to pairing fields and forgets only the named host", async () => {
  const vault = memoryVault();
  const base = { deviceId: "0B6A2C1E-4D5F-4A6B-8C7D-9E0F1A2B3C4D", doorToken: new Uint8Array(32), k: await importSharedSecret(new Uint8Array(32)), credentialId: new Uint8Array(16), rpId: "test", pairedAt: 1 };
  await vault.save({ ...base, hostId: "one", chat: "must-never-persist" } as typeof base & { hostId: string });
  await vault.save({ ...base, hostId: "two" });
  await vault.save({ ...base, hostId: "one", pairedAt: 2 });
  expect(await vault.list()).toHaveLength(2);
  expect(await vault.load("one")).not.toHaveProperty("chat");
  await vault.forget("one");
  expect((await vault.list()).map((m) => m.hostId)).toEqual(["two"]);
});

it("opens a sole machine, retains two independent states, and closes every channel on leaving", async () => {
  const vault = memoryVault(), clock = new ManualClock();
  const base = { deviceId: "0B6A2C1E-4D5F-4A6B-8C7D-9E0F1A2B3C4D", doorToken: new Uint8Array(32), k: await importSharedSecret(new Uint8Array(32)), credentialId: new Uint8Array(16), rpId: "test", pairedAt: 1 };
  await vault.save({ ...base, hostId: "one" });
  const closed: string[] = [];
  const backend: MacBackend = { vault, timers: clock, now: () => clock.now, passkeys: new StandInPasskeys(), relay: async () => "on", pair: async () => ({ ok: false, why: "bad_link" }),
    connect: async (m) => ({ ok: true, link: { onEnd: null, onEvent: null, close: () => { closed.push(m.hostId); }, request: async (r) => r.t === "list" ? { t: "chats", chats: [{ chat: "chat", title: m.hostId, state: "working", updatedAt: 1 }] } : { t: "refused", reason: "unknown_request" } } }) };
  const machines = new Machines(backend);
  await machines.start(); await settle();
  expect(machines.selected).toBe("one");
  expect(machines.entries[0]?.remote.view).toMatchObject({ chats: [{ title: "one" }] });
  await vault.save({ ...base, hostId: "two" });
  await machines.reload(); await settle();
  expect(machines.entries).toHaveLength(2);
  machines.select("two");
  expect(machines.current?.view).toMatchObject({ chats: [{ title: "two" }] });
  machines.dispose();
  expect(closed.sort()).toEqual(["one", "two"]);
});

// Two pairings of one browser share nothing: a session to one machine is opened with that machine's own device id and K,
// and never with the other's (R8; that a session opened with the wrong K fails its handshake is the package's own test).
it("connects each machine with its own record's device id and K, and a forgotten machine's record is not used again", async () => {
  const vault = memoryVault(), clock = new ManualClock(), opened: { hostId: string; deviceId: string; k: CryptoKey }[] = [];
  const records = await Promise.all(["one", "two"].map(async (hostId, i) => ({
    hostId, deviceId: i === 0 ? "0B6A2C1E-4D5F-4A6B-8C7D-9E0F1A2B3C4D" : "E621E1F8-C36C-495A-93FC-0C247A3E6E5F", doorToken: new Uint8Array(32).fill(i + 1),
    k: await importSharedSecret(new Uint8Array(32).fill(i + 1)), credentialId: new Uint8Array(16), rpId: "test", pairedAt: 1,
  })));
  for (const record of records) await vault.save(record);
  const backend: MacBackend = { vault, timers: clock, now: () => clock.now, passkeys: new StandInPasskeys(), relay: async () => "on", pair: async () => ({ ok: false, why: "bad_link" }),
    connect: async (m) => { opened.push({ hostId: m.hostId, deviceId: m.deviceId, k: m.k }); return { ok: true, link: { onEnd: null, onEvent: null, close: () => {}, request: async () => null } }; } };
  const machines = new Machines(backend);
  await machines.start(); await settle();
  expect(opened.map((o) => o.hostId).sort()).toEqual(["one", "two"]);
  for (const o of opened) {
    const own = records.find((r) => r.hostId === o.hostId)!, other = records.find((r) => r.hostId !== o.hostId)!;
    expect(o.deviceId).toBe(own.deviceId); expect(o.k).toBe(own.k);
    expect(o.deviceId).not.toBe(other.deviceId); expect(o.k).not.toBe(other.k);
  }
  // Forget on one machine deletes its record and no other, and a reload of the list finds only the other.
  await machines.entries.find((e) => e.id === "one")!.remote.forget();
  await settle();
  expect(machines.entries.map((e) => e.id)).toEqual(["two"]);
  expect(machines.selected).toBe("two");
  expect((await vault.list()).map((r) => r.hostId)).toEqual(["two"]);
  machines.dispose();
});

// A phone that opens with the app already in the background, or offline, must not start its Macs as if they were in view:
// `Machines.setVisible` and `setOnline` reach only remotes that exist, so the state is kept and given to each new one.
it("gives a Mac made while the app is hidden or offline that state before it starts", async () => {
  const vault = memoryVault(), clock = new ManualClock();
  const base = { deviceId: "0B6A2C1E-4D5F-4A6B-8C7D-9E0F1A2B3C4D", doorToken: new Uint8Array(32), k: await importSharedSecret(new Uint8Array(32)), credentialId: new Uint8Array(16), rpId: "test", pairedAt: 1 };
  await vault.save({ ...base, hostId: "one" });
  let connects = 0;
  const backend: MacBackend = { vault, timers: clock, now: () => clock.now, passkeys: new StandInPasskeys(), relay: async () => "on", pair: async () => ({ ok: false, why: "bad_link" }),
    connect: async () => { connects += 1; return { ok: true, link: { onEnd: null, onEvent: null, close: () => {}, request: async (r) => r.t === "list" ? { t: "chats", chats: [] } : { t: "refused", reason: "unknown_request" } } }; } };
  const hidden = new Machines(backend);
  hidden.setVisible(false);
  await hidden.start(); await settle();
  expect(connects).toBe(1);
  expect(hidden.entries[0]?.remote.view).toMatchObject({ listed: false });
  hidden.dispose();
  const offline = new Machines(backend);
  offline.setOnline(false);
  connects = 0;
  await offline.start(); await settle();
  expect(connects).toBe(0);
  offline.dispose();
});
