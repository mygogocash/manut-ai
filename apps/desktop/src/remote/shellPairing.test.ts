// The page's side of the shell's pairing (item 206h, shellPairing.ts): the page is handed only what it draws (the link, the
// steps, the new phone's name) and what it registers (the door, the new phone's id and token hash); it holds no K, and
// each of its own checks still refuses a pairing. The shell's side, every rule of the exchange included, is tested in
// src-tauri/src/remote_pairing/tests.rs.
import { describe, expect, it } from "vitest";
import { toBase64Url } from "@manut/remote-channel";
import { type DeviceRecord, RemoteVault, memoryKeyring } from "./keys";
import type { PairingView } from "./pairing";
import { ShellPairing } from "./shellPairing";
import { settle } from "./testkit/clock";

const PHONE = "E621E1F8-C36C-495A-93FC-0C247A3E6E5F";
const DOOR = "0A0B0C0D-0E0F-4A1B-8C2D-3E4F5A6B7C8D";
const HASH = "A".repeat(43);
const LINK = "https://dev.manut.xyz/app/#pair=made-up";

type Handler = (args?: Record<string, unknown>) => unknown;

/** `madeLater` hands the channel back as a promise, as the app's own factory does (state.ts imports Tauri's `Channel` when
 *  it is first needed). */
async function harness(handlers: Record<string, Handler> = {}, madeLater = false) {
  const keyring = memoryKeyring();
  await keyring.setSwitch(true);
  // The shell's read never carries K since item 206c: the page is given each phone without it.
  const read = keyring.read;
  keyring.read = async () => {
    const doc = await read();
    return doc ? { ...doc, devices: doc.devices.map(({ k: _k, ...rest }) => rest) } : null;
  };
  const vault = await RemoteVault.open(keyring, false);
  const said: [string, Record<string, unknown> | undefined][] = [];
  let listen: (event: unknown) => void = () => {};
  const record: DeviceRecord = { id: PHONE, name: "Pixel", pairedAt: 1, lastSeen: 1, k: "ab".repeat(32), tokenHash: "B".repeat(43), credentialId: "AQID", publicKey: toBase64Url(Uint8Array.of(4, ...new Uint8Array(64).fill(2))), signCount: 0 };
  const answers: Record<string, Handler> = {
    remote_pairing_start: () => ({ pairing: 4, doorId: DOOR, tokenHash: HASH, link: LINK, expiresAt: 120_000 }),
    remote_pairing_allow: () => undefined,
    remote_pairing_keep: async () => {
      // The shell writes the phone to the keychain, K and all; the page reads it back without K.
      keyring.gate.pairing = true;
      await keyring.addDevice(record);
      return { id: PHONE, name: "Pixel", tokenHash: record.tokenHash };
    },
    remote_pairing_finish: () => undefined,
    remote_pairing_cancel: () => undefined,
    ...handlers,
  };
  const invoke = async <T,>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
    said.push([cmd, args]);
    return (await answers[cmd]!(args)) as T;
  };
  const allowed: string[] = [];
  const views: PairingView[] = [];
  const paired: string[] = [];
  let checks: string | null = null;
  const pairing = new ShellPairing({
    invoke,
    channel: (onEvent) => {
      listen = onEvent;
      const made = { made: "channel" };
      return madeLater ? Promise.resolve(made) : made;
    },
    vault,
    allowDevice: (id, hash) => allowed.push(`+${id} ${hash}`),
    revokeDevice: (id) => allowed.push(`-${id}`),
    tailnet: () => "mac.tail1234.ts.net",
    onView: (view) => views.push(view),
    onPaired: (id) => paired.push(id),
  });
  return {
    pairing, vault, keyring, said, allowed, views, paired,
    may: () => checks,
    fail: (word: string | null) => { checks = word; },
    emit: (event: Record<string, unknown>) => listen({ t: "pairing", pairing: 4, ...event }),
    cmds: () => said.map(([cmd]) => cmd),
  };
}

async function toRegistered(h: Awaited<ReturnType<typeof harness>>) {
  expect(await h.pairing.start(h.may)).toBe(true);
  h.emit({ phase: "checking" });
  h.emit({ phase: "code" });
  expect(await h.pairing.typeCode("1234", { level: "work", terminal: true, manage: false }, h.may)).toBe(true);
}

describe("pairing a phone in the shell, from the page", () => {
  it("draws each step from the shell's words, registers the door and the new phone, and holds no K", async () => {
    const h = await harness();
    await toRegistered(h);
    expect(h.said[0]).toEqual(["remote_pairing_start", { tailnet: "mac.tail1234.ts.net", events: { made: "channel" } }]);
    expect(h.said[1]).toEqual(["remote_pairing_allow", { pairing: 4, code: "1234", grant: { level: "work", terminal: true, manage: false } }]);
    h.emit({ phase: "registered" });
    await settle();
    await settle();
    expect(h.cmds().slice(2)).toEqual(["remote_pairing_keep", "remote_pairing_finish"]);
    expect(h.said.at(-1)).toEqual(["remote_pairing_finish", { pairing: 4, yes: true }]);
    h.emit({ phase: "paired", name: "Pixel", id: PHONE });
    expect(h.views).toEqual([
      { phase: "showing", link: LINK, expiresAt: 120_000 },
      { phase: "checking", expiresAt: 120_000 },
      { phase: "code", expiresAt: 120_000 },
      { phase: "finishing" },
      { phase: "paired", name: "Pixel" },
    ]);
    expect(h.allowed).toEqual([`+${DOOR} ${HASH}`, `+${PHONE} ${"B".repeat(43)}`, `-${DOOR}`]);
    expect(h.paired).toEqual([PHONE]);
    // Held from the keychain as the page is given it: its grant and passkey, and no K.
    expect(h.vault.has(PHONE)).toBe(true);
    expect(h.vault.grant(PHONE)).toEqual({ level: "answer", terminal: false, manage: false });
    expect(h.vault.secretFor(PHONE)).toBeUndefined();
    expect(h.pairing.doorId).toBeNull();
  });

  it("is never handed a stream of the pairing door", async () => {
    const h = await harness();
    await h.pairing.start();
    expect(h.pairing.takeStream(3, DOOR)).toBe(false);
    expect(h.pairing.ownsStream(3)).toBe(false);
  });

  it("refuses at the page's check before the keep, and the shell is told to end it", async () => {
    const h = await harness();
    await toRegistered(h);
    h.fail("off");
    h.emit({ phase: "registered" });
    await settle();
    expect(h.cmds()).not.toContain("remote_pairing_keep");
    expect(h.said.at(-1)).toEqual(["remote_pairing_cancel", { pairing: 4 }]);
    expect(h.views.at(-1)).toEqual({ phase: "failed", reason: "refused" });
    expect(h.allowed.at(-1)).toBe(`-${DOOR}`);
  });

  it("says no when the page's check fails while the keychain wrote, and forgets the phone here too", async () => {
    const h = await harness();
    await toRegistered(h);
    // The check fails while the shell writes.
    const write = h.keyring.addDevice;
    h.keyring.addDevice = async (device) => {
      await write(device);
      h.fail("off");
    };
    h.emit({ phase: "registered" });
    await settle();
    await settle();
    expect(h.said.at(-1)).toEqual(["remote_pairing_finish", { pairing: 4, yes: false }]);
    expect(h.vault.has(PHONE)).toBe(false);
    expect(h.allowed).not.toContain(`+${PHONE} ${"B".repeat(43)}`);
    expect(h.views.at(-1)).toEqual({ phase: "failed", reason: "refused" });
  });

  it("never holds a phone whose pairing was cancelled while the keychain wrote or the page read it back", async () => {
    for (const at of ["write", "read"] as const) {
      const h = await harness();
      await toRegistered(h);
      if (at === "write") {
        const write = h.keyring.addDevice;
        h.keyring.addDevice = async (device) => {
          await write(device);
          h.pairing.cancel();
        };
      } else {
        const read = h.keyring.read;
        h.keyring.read = async () => {
          const doc = await read();
          h.pairing.cancel();
          return doc;
        };
      }
      h.emit({ phase: "registered" });
      await settle();
      await settle();
      await settle();
      expect(h.vault.has(PHONE), at).toBe(false);
      expect(h.allowed, at).not.toContain(`+${PHONE} ${"B".repeat(43)}`);
      expect(h.said.at(-1), at).toEqual(["remote_pairing_finish", { pairing: 4, yes: false }]);
      expect(h.views.at(-1), at).toEqual({ phase: "idle" });
    }
  });

  it("forgets a kept phone when the shell ends the pairing after all", async () => {
    const h = await harness();
    await toRegistered(h);
    h.emit({ phase: "registered" });
    await settle();
    await settle();
    expect(h.vault.has(PHONE)).toBe(true);
    // The finish came after the shell's wait: the shell forgot the phone and says so.
    h.emit({ phase: "failed", reason: "expired" });
    await settle();
    expect(h.vault.has(PHONE)).toBe(false);
    expect(h.allowed.slice(-2)).toEqual([`-${DOOR}`, `-${PHONE}`]);
    expect(h.views.at(-1)).toEqual({ phase: "failed", reason: "expired" });
    expect(h.paired).toEqual([]);
  });

  it("hands the shell the channel itself when the app makes it later, never a promise of it", async () => {
    const h = await harness({}, true);
    expect(await h.pairing.start(h.may)).toBe(true);
    const events = h.said[0]?.[1]?.events;
    expect(events).not.toBeInstanceOf(Promise);
    expect(events).toEqual({ made: "channel" });
    h.emit({ phase: "checking" });
    expect(h.views.at(-1)).toEqual({ phase: "checking", expiresAt: 120_000 });
  });

  it("asks nothing of the shell when cancelled while the channel was being made", async () => {
    const h = await harness({}, true);
    const starting = h.pairing.start();
    h.pairing.cancel();
    expect(await starting).toBe(false);
    expect(h.cmds()).toEqual([]);
    expect(h.views).toEqual([{ phase: "idle" }]);
  });

  it("drops the events of any other pairing and any of another shape", async () => {
    const h = await harness();
    await h.pairing.start();
    h.emit({ pairing: 3, phase: "checking" });
    h.emit({ t: "other", phase: "checking" });
    h.emit({ phase: "nonsense" });
    // A step out of order changes nothing either.
    h.emit({ phase: "code" });
    h.emit({ phase: "registered" });
    expect(h.views).toEqual([{ phase: "showing", link: LINK, expiresAt: 120_000 }]);
    // An unknown word ends it as refused, never as something the page cannot show.
    h.emit({ phase: "failed", reason: "secret 1234" });
    expect(h.views.at(-1)).toEqual({ phase: "failed", reason: "refused" });
  });

  it("shows `full` when the shell has the most phones, and nothing for its other refusals", async () => {
    const full = await harness({ remote_pairing_start: () => { throw "full"; } });
    expect(await full.pairing.start()).toBe(false);
    expect(full.views).toEqual([{ phase: "failed", reason: "full" }]);
    const busy = await harness({ remote_pairing_start: () => { throw "busy"; } });
    expect(await busy.pairing.start()).toBe(false);
    expect(busy.views).toEqual([]);
    expect(busy.allowed).toEqual([]);
  });

  it("ends a code made after a cancel, without showing it", async () => {
    let made: (value: unknown) => void = () => {};
    const h = await harness({ remote_pairing_start: () => new Promise((resolve) => { made = resolve; }) });
    const starting = h.pairing.start();
    await settle();
    h.pairing.cancel();
    made({ pairing: 4, doorId: DOOR, tokenHash: HASH, link: LINK, expiresAt: 120_000 });
    expect(await starting).toBe(false);
    expect(h.said.at(-1)).toEqual(["remote_pairing_cancel", { pairing: 4 }]);
    expect(h.views).toEqual([{ phase: "idle" }]);
    expect(h.allowed).toEqual([]);
  });

  it("waits for a cancel to reach the shell before it asks for a new code (CodeRabbit on #908)", async () => {
    let cancelled: () => void = () => {};
    let open = false;
    const h = await harness({
      // The shell's pairing stays open until its cancel is done, and a start meanwhile is `busy`, as the shell's own is.
      remote_pairing_start: () => {
        if (open) throw "busy";
        open = true;
        return { pairing: 4, doorId: DOOR, tokenHash: HASH, link: LINK, expiresAt: 120_000 };
      },
      remote_pairing_cancel: () => new Promise<void>((resolve) => { cancelled = () => { open = false; resolve(); }; }),
    });
    expect(await h.pairing.start()).toBe(true);
    h.pairing.cancel();
    const again = h.pairing.start();
    await settle();
    expect(h.cmds().filter((c) => c === "remote_pairing_start")).toHaveLength(1);
    cancelled();
    expect(await again).toBe(true);
    expect(h.views.at(-1)).toEqual({ phase: "showing", link: LINK, expiresAt: 120_000 });
  });

  it("asks nothing when cancelled again while it waited for the last cancel", async () => {
    let cancelled: () => void = () => {};
    const h = await harness({ remote_pairing_cancel: () => new Promise<void>((resolve) => { cancelled = resolve; }) });
    expect(await h.pairing.start()).toBe(true);
    h.pairing.cancel();
    const again = h.pairing.start();
    await settle();
    h.pairing.cancel();
    cancelled();
    expect(await again).toBe(false);
    expect(h.cmds().filter((c) => c === "remote_pairing_start")).toHaveLength(1);
    expect(h.views.at(-1)).toEqual({ phase: "idle" });
  });

  it("ends at a wrong code, and takes no digits before the shell asks for them", async () => {
    const early = await harness();
    await early.pairing.start();
    expect(await early.pairing.typeCode("1234")).toBe(false);
    expect(early.cmds()).not.toContain("remote_pairing_allow");

    const h = await harness({ remote_pairing_allow: () => { throw "wrong_code"; } });
    await h.pairing.start();
    h.emit({ phase: "checking" });
    h.emit({ phase: "code" });
    expect(await h.pairing.typeCode("0000")).toBe(false);
    expect(h.views.at(-1)).toEqual({ phase: "failed", reason: "wrong_code" });
    expect(h.allowed.at(-1)).toBe(`-${DOOR}`);
  });

  it("refuses the digits at the page's own check, and the shell is told to end it", async () => {
    const h = await harness();
    await h.pairing.start(h.may);
    h.emit({ phase: "checking" });
    h.emit({ phase: "code" });
    expect(await h.pairing.typeCode("1234", undefined, () => "level")).toBe(false);
    expect(h.cmds()).not.toContain("remote_pairing_allow");
    expect(h.said.at(-1)).toEqual(["remote_pairing_cancel", { pairing: 4 }]);
    expect(h.views.at(-1)).toEqual({ phase: "failed", reason: "refused" });
  });
});
