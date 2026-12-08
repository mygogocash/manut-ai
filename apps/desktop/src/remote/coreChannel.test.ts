import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { RemoteChannelError, fromHex, importSharedSecret, startSession, toBase64Url, toHex } from "@manut/remote-channel";
import { acceptSessionWith, startSessionWith } from "../../../../packages/remote-channel/src/testing";
import { fromBase64, pageSessions, shellSessions, toBase64 } from "./coreChannel";
import type { CoreGate } from "./coreGate";
import { macHarness, pairPhone, turnOn, waitFor } from "./testkit/harness";

const DEVICE = "D1E2F3A4-B5C6-4D7E-8F90-A1B2C3D4E5F6";
const HOST = toBase64Url(new Uint8Array(32).fill(9));
const K = new Uint8Array(32).fill(5);

/** Made-up throwaway keys, fixed so the run is the same bytes each time. They protect nothing. */
const PHONE_KEY = { d: "6aPjfaVus-a4XZsjx9KE48mvm7V4zIXebtF6Gi9dfIA", x: "7RMahqTm-UeI82Tw5LPtx7w4NYJMKcU8hRffB6Z7Nkw", y: "v1K92JHfTQT93OHa-fU40WzBR3u3F1YfjXiamNxtmlM" };
const MAC_KEY = { d: "J8mm2li27BA0iivnD-1rvBCe6MkwzkrCcV-4lDDTSWk", x: "R2PjY1YcXe9d-_FBXWeMueB2x3_AqJmZxaqTttSNe8Q", y: "RbeHzqH_DF9G91QPfdqKQucpEzZWgKGKQ5_8tG50JSY" };

async function pair(key: { d: string; x: string; y: string }): Promise<CryptoKeyPair> {
  const curve = { name: "ECDH", namedCurve: "P-256" } as const;
  const privateKey = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", ...key }, curve, false, ["deriveBits"]);
  const publicKey = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: key.x, y: key.y }, curve, true, []);
  return { privateKey, publicKey };
}

describe("the session's bytes", () => {
  /** Read by `remote_channel.rs`'s `matches_the_bytes_the_package_makes`, so the shell answers a phone with the same bytes
   *  the package does; `UPDATE_CHANNEL_VECTOR=1` writes it again. */
  const FILE = fileURLToPath(new URL("../../src-tauri/src/remote_channel_vector.json", import.meta.url));

  it("are the same in the shell and the package, a record each way included", async () => {
    const phonePair = await pair(PHONE_KEY);
    const macPair = await pair(MAC_KEY);
    const { hello, phone } = await startSessionWith({ hostId: HOST, deviceId: DEVICE, secret: K }, phonePair);
    const { welcome, mac } = await acceptSessionWith(hello, { hostId: HOST, secretFor: () => K }, macPair);
    const { finish, channel: phoneChannel } = await phone.receiveWelcome(welcome);
    const macChannel = await mac.receiveFinish(finish);
    const peer = await crypto.subtle.importKey("raw", welcome.slice(2, 67), { name: "ECDH", namedCurve: "P-256" }, false, []);
    const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: peer }, phonePair.privateKey, 256));
    const core = welcome.slice(0, 67);
    const label = new TextEncoder().encode("manut-remote-v1 session");
    const hostBytes = new Uint8Array(32).fill(9);
    const all = new Uint8Array([...label, ...hostBytes, ...hello, ...core]);
    const th = new Uint8Array(await crypto.subtle.digest("SHA-256", all));
    const phoneMessage = JSON.stringify({ t: "status", id: "1" });
    const macMessage = JSON.stringify({ t: "ok", note: "ก" });
    const [phoneRecord] = await phoneChannel.seal(new TextEncoder().encode(phoneMessage));
    const [macRecord] = await macChannel.seal(new TextEncoder().encode(macMessage));
    // The package agrees with itself before the shell is asked to.
    expect(new TextDecoder().decode((await macChannel.open(phoneRecord!))!)).toBe(phoneMessage);
    const vector = {
      hostId: HOST, deviceId: DEVICE, k: toHex(K), hello: toHex(hello), welcome: toHex(welcome), finish: toHex(finish),
      ecdh: toHex(ecdh), th: toHex(th), phoneMessage, phoneRecord: toHex(phoneRecord!), macMessage, macRecord: toHex(macRecord!),
    };
    const want = `${JSON.stringify(vector, null, 2)}\n`;
    if (process.env.UPDATE_CHANNEL_VECTOR === "1") writeFileSync(FILE, want);
    // Parsed, so a checkout that wrote the file with CRLF line endings still compares the same bytes.
    expect(JSON.parse(readFileSync(FILE, "utf8"))).toEqual(vector);
  });
});

describe("pageSessions", () => {
  it("answers a phone with the K its vault holds and carries messages both ways", async () => {
    const secret = await importSharedSecret(K);
    const sessions = pageSessions(() => HOST, (id) => (id === DEVICE ? secret : undefined));
    const { hello, phone } = await startSession({ hostId: HOST, deviceId: DEVICE, secret: K });
    const { welcome, session } = await sessions.hello(hello, DEVICE);
    const { finish, channel } = await phone.receiveWelcome(welcome);
    expect(await session.finish(finish)).toBe(DEVICE);
    const [frame] = await channel.seal(new TextEncoder().encode("hi"));
    expect(new TextDecoder().decode((await session.open(frame!))!)).toBe("hi");
    const [back] = await session.seal(new TextEncoder().encode("yes"));
    expect(new TextDecoder().decode((await channel.open(back!))!)).toBe("yes");
    session.close();
    await expect(session.seal(new Uint8Array(1))).rejects.toThrow(RemoteChannelError);
  });

  it("refuses a device it holds no K for, and has no session without a host", async () => {
    const sessions = pageSessions(() => HOST, () => undefined);
    const { hello } = await startSession({ hostId: HOST, deviceId: DEVICE, secret: K });
    await expect(sessions.hello(hello, DEVICE)).rejects.toMatchObject({ problem: "unknown_device" });
    await expect(pageSessions(() => null, () => undefined).hello(hello, DEVICE)).rejects.toMatchObject({ problem: "closed" });
  });

  it("refuses a hello naming another device than the stream's, in any spelling, before any key is used", async () => {
    let asked = 0;
    const secret = await importSharedSecret(K);
    const sessions = pageSessions(() => HOST, () => { asked += 1; return secret; });
    const { hello } = await startSession({ hostId: HOST, deviceId: DEVICE, secret: K });
    for (const claimed of ["0A0B0C0D-0E0F-4A1B-8C2D-3E4F5A6B7C8D", DEVICE.toLowerCase(), ""]) {
      await expect(sessions.hello(hello, claimed)).rejects.toMatchObject({ problem: "unauthenticated" });
    }
    expect(asked).toBe(0);
    // Too short to name a device: refused by its shape, as the package does.
    await expect(sessions.hello(hello.subarray(0, 10), DEVICE)).rejects.toMatchObject({ problem: "malformed" });
    expect((await sessions.hello(hello, DEVICE)).welcome.length).toBe(99);
  });

  it("answers no hello once reset", async () => {
    const secret = await importSharedSecret(K);
    const sessions = pageSessions(() => HOST, () => secret);
    const { hello } = await startSession({ hostId: HOST, deviceId: DEVICE, secret: K });
    sessions.reset();
    await expect(sessions.hello(hello, DEVICE)).rejects.toMatchObject({ problem: "closed" });
  });

  it("ends a session it holds at a reset, so its handle opens and seals nothing", async () => {
    const secret = await importSharedSecret(K);
    const sessions = pageSessions(() => HOST, () => secret);
    const { hello, phone } = await startSession({ hostId: HOST, deviceId: DEVICE, secret: K });
    const { welcome, session } = await sessions.hello(hello, DEVICE);
    const { finish, channel } = await phone.receiveWelcome(welcome);
    await session.finish(finish);
    const [frame] = await channel.seal(new TextEncoder().encode("hi"));
    sessions.reset();
    await expect(session.open(frame!)).rejects.toMatchObject({ problem: "closed" });
    await expect(session.seal(new Uint8Array(1))).rejects.toMatchObject({ problem: "closed" });
  });

  it("closed while its finish is checked, keeps no channel", async () => {
    const secret = await importSharedSecret(K);
    const sessions = pageSessions(() => HOST, () => secret);
    const { hello, phone } = await startSession({ hostId: HOST, deviceId: DEVICE, secret: K });
    const { welcome, session } = await sessions.hello(hello, DEVICE);
    const { finish } = await phone.receiveWelcome(welcome);
    const finishing = session.finish(finish);
    session.close();
    await expect(finishing).rejects.toMatchObject({ problem: "closed" });
    await expect(session.open(new Uint8Array(20))).rejects.toMatchObject({ problem: "closed" });
  });
});

type Said = [string, Record<string, unknown> | undefined];

function fakeShell(answer: (cmd: string, args?: Record<string, unknown>) => unknown) {
  const said: Said[] = [];
  const invoke = async <T,>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
    said.push([cmd, args]);
    return (await answer(cmd, args)) as T;
  };
  return { said, invoke };
}

describe("shellSessions", () => {
  it("ends the last server's sessions first, then hands the shell each step as base64 and never K", async () => {
    const { said, invoke } = fakeShell((cmd) => {
      if (cmd === "remote_channel_hello") return { id: 4, welcome: toBase64(Uint8Array.of(1, 2, 3)) };
      if (cmd === "remote_channel_finish") return DEVICE;
      if (cmd === "remote_channel_open") return toBase64(new TextEncoder().encode("hi"));
      if (cmd === "remote_channel_seal") return [toBase64(Uint8Array.of(9)), toBase64(Uint8Array.of(8))];
      return undefined;
    });
    const sessions = shellSessions(invoke, true);
    const { welcome, session } = await sessions.hello(Uint8Array.of(0x20, 0x01), DEVICE);
    expect([...welcome]).toEqual([1, 2, 3]);
    expect(await session.finish(Uint8Array.of(0x22))).toBe(DEVICE);
    expect(new TextDecoder().decode((await session.open(Uint8Array.of(0x30)))!)).toBe("hi");
    expect((await session.seal(new TextEncoder().encode("x"))).map((f) => [...f])).toEqual([[9], [8]]);
    session.close();
    session.close();
    await Promise.resolve();
    expect(said).toEqual([
      ["remote_channel_reset", { phones: true }],
      ["remote_channel_hello", { hello: "IAE=", device: DEVICE }],
      ["remote_channel_finish", { id: 4, finish: "Ig==" }],
      ["remote_channel_open", { id: 4, frame: "MA==" }],
      ["remote_channel_seal", { id: 4, message: "eA==" }],
      ["remote_channel_close", { id: 4 }],
    ]);
  });

  it("drops the frames the shell sealed after the session closed, so a stream that took the number never gets them", async () => {
    let release: (frames: string[]) => void = () => undefined;
    const { invoke } = fakeShell((cmd) => {
      if (cmd === "remote_channel_hello") return { id: 4, welcome: toBase64(Uint8Array.of(1)) };
      if (cmd === "remote_channel_seal") return new Promise<string[]>((resolve) => (release = resolve));
      return undefined;
    });
    const { session } = await shellSessions(invoke, true).hello(Uint8Array.of(0x20), DEVICE);
    const sealing = session.seal(new TextEncoder().encode("x"));
    // Close first, then let the shell's late reply arrive.
    await Promise.resolve();
    session.close();
    release([toBase64(Uint8Array.of(9))]);
    await expect(sealing).rejects.toMatchObject({ problem: "closed" });
  });

  it("passes the shell's refusal words through, turns any other into malformed, and ends the session at a failure", async () => {
    let fail: unknown = "unauthenticated";
    const { said, invoke } = fakeShell((cmd) => {
      if (cmd === "remote_channel_hello") return { id: 1, welcome: "" };
      if (cmd === "remote_channel_finish") throw fail;
      return undefined;
    });
    const sessions = shellSessions(invoke, true);
    const { session } = await sessions.hello(new Uint8Array(1), DEVICE);
    await expect(session.finish(new Uint8Array(1))).rejects.toMatchObject({ problem: "unauthenticated" });
    expect(said.filter(([c]) => c === "remote_channel_close")).toEqual([["remote_channel_close", { id: 1 }]]);
    // Ended: nothing more reaches the shell for it.
    await expect(session.open(new Uint8Array(1))).rejects.toMatchObject({ problem: "closed" });
    expect(said.filter(([c]) => c === "remote_channel_open")).toEqual([]);
    fail = "the keychain at /Users/someone said no";
    const again = (await sessions.hello(new Uint8Array(1), DEVICE)).session;
    const error = await again.finish(new Uint8Array(1)).catch((e: unknown) => e);
    expect(error).toMatchObject({ problem: "malformed" });
    expect(String((error as Error).message)).not.toContain("someone");
  });

  it("tells the shell a webhook-only server serves no phone, so the shell refuses its hellos itself", async () => {
    const { said, invoke } = fakeShell(() => undefined);
    shellSessions(invoke, false);
    expect(said).toEqual([["remote_channel_reset", { phones: false }]]);
  });

  it("refuses a hello the shell refused or answered oddly, and a shell that could not begin answers nothing", async () => {
    const off = shellSessions(fakeShell((cmd) => { if (cmd === "remote_channel_hello") throw "off"; }).invoke, true);
    await expect(off.hello(new Uint8Array(1), DEVICE)).rejects.toMatchObject({ problem: "closed" });
    const busy = shellSessions(fakeShell((cmd) => { if (cmd === "remote_channel_hello") throw "busy"; }).invoke, true);
    await expect(busy.hello(new Uint8Array(1), DEVICE)).rejects.toMatchObject({ problem: "busy" });
    for (const odd of [null, { id: "1", welcome: "" }, { id: 1.5, welcome: "" }, { id: 1 }, { id: 1, welcome: "%%%%" }]) {
      const s = shellSessions(fakeShell((cmd) => (cmd === "remote_channel_hello" ? odd : undefined)).invoke, true);
      await expect(s.hello(new Uint8Array(1), DEVICE)).rejects.toMatchObject({ problem: "malformed" });
    }
    const unbegun = fakeShell((cmd) => { if (cmd === "remote_channel_reset") throw "gone"; return { id: 1, welcome: "" }; });
    await expect(shellSessions(unbegun.invoke, true).hello(new Uint8Array(1), DEVICE)).rejects.toMatchObject({ problem: "closed" });
    expect(unbegun.said.map(([c]) => c)).toEqual(["remote_channel_reset"]);
  });

  it("tells the shell to end every session at a reset, once, and asks it nothing after", async () => {
    const shell = fakeShell((cmd) => (cmd === "remote_channel_hello" ? { id: 3, welcome: "" } : undefined));
    const sessions = shellSessions(shell.invoke, true);
    await sessions.hello(new Uint8Array(1), DEVICE);
    sessions.reset();
    sessions.reset();
    await expect(sessions.hello(new Uint8Array(1), DEVICE)).rejects.toMatchObject({ problem: "closed" });
    expect(shell.said.map(([c]) => c)).toEqual(["remote_channel_reset", "remote_channel_hello", "remote_channel_reset"]);
  });

  it("ends a retained handle at once when the reset starts, and drops what the shell answered after it (finding on #725)", async () => {
    let release: (frames: string[]) => void = () => undefined;
    const shell = fakeShell((cmd) => {
      if (cmd === "remote_channel_hello") return { id: 3, welcome: "" };
      if (cmd === "remote_channel_seal") return new Promise<string[]>((resolve) => (release = resolve));
      return "";
    });
    const sessions = shellSessions(shell.invoke, true);
    const { session } = await sessions.hello(new Uint8Array(1), DEVICE);
    const sealing = session.seal(new TextEncoder().encode("x"));
    await Promise.resolve();
    sessions.reset();
    release([toBase64(Uint8Array.of(9))]);
    await expect(sealing).rejects.toMatchObject({ problem: "closed" });
    // The reset has begun but not been answered: the handle still reaches the shell for nothing.
    await expect(session.finish(new Uint8Array(1))).rejects.toMatchObject({ problem: "closed" });
    await expect(session.open(new Uint8Array(1))).rejects.toMatchObject({ problem: "closed" });
    await expect(session.seal(new Uint8Array(1))).rejects.toMatchObject({ problem: "closed" });
    const sent = shell.said.map(([c]) => c);
    expect(sent.filter((c) => c === "remote_channel_finish" || c === "remote_channel_open")).toEqual([]);
    expect(sent.filter((c) => c === "remote_channel_seal")).toHaveLength(1);
    // No close for a number the reset may already have given away.
    expect(sent).not.toContain("remote_channel_close");
  });

  it("sends a new server's first command only after the last server's reset has been answered", async () => {
    const said: string[] = [];
    const release: Array<() => void> = [];
    const invoke = (async (cmd: string) => {
      said.push(cmd);
      if (cmd === "remote_channel_reset") await new Promise<void>((resolve) => release.push(resolve));
      return { id: 1, welcome: "" };
    }) as unknown as Parameters<typeof shellSessions>[0];
    const first = shellSessions(invoke, true);
    await vi.waitFor(() => expect(release.length).toBe(1));
    release.shift()!(); // the first server's begin
    await first.hello(new Uint8Array(1), DEVICE);
    first.reset(); // the old server's reset, held by the shell
    const second = shellSessions(invoke, true);
    const hello = second.hello(new Uint8Array(1), DEVICE);
    await vi.waitFor(() => expect(release.length).toBe(1));
    // Only the old reset has been sent: the new server's begin and hello wait behind it.
    expect(said).toEqual(["remote_channel_reset", "remote_channel_hello", "remote_channel_reset"]);
    release.shift()!();
    await vi.waitFor(() => expect(release.length).toBe(1));
    release.shift()!();
    await hello;
    expect(said).toEqual(["remote_channel_reset", "remote_channel_hello", "remote_channel_reset", "remote_channel_reset", "remote_channel_hello"]);
  });

  it("ends a session whose answer is not the shape it should be", async () => {
    for (const [cmd, odd] of [["remote_channel_finish", 5], ["remote_channel_open", 5], ["remote_channel_seal", [1]], ["remote_channel_seal", "x"]] as const) {
      const shell = fakeShell((c) => (c === "remote_channel_hello" ? { id: 2, welcome: "" } : c === cmd ? odd : undefined));
      const { session } = await shellSessions(shell.invoke, true).hello(new Uint8Array(1), DEVICE);
      const step = cmd === "remote_channel_finish" ? session.finish(new Uint8Array(1)) : cmd === "remote_channel_open" ? session.open(new Uint8Array(1)) : session.seal(new Uint8Array(1));
      await expect(step).rejects.toMatchObject({ problem: "malformed" });
      expect(shell.said.at(-1)).toEqual(["remote_channel_close", { id: 2 }]);
    }
  });
});

describe("base64 for the shell", () => {
  it("round-trips every length the padding takes, and refuses what is not base64", () => {
    for (const n of [0, 1, 2, 3, 4, 5]) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => 250 + i);
      expect([...fromBase64(toBase64(bytes))]).toEqual([...bytes]);
    }
    expect(toBase64(Uint8Array.of(0xfb, 0xff))).toBe("+/8=");
    for (const bad of ["A", "AB=", "-_8=", "AAAA=", "A=AA"]) expect(() => fromBase64(bad)).toThrow(RemoteChannelError);
  });
});

describe("host.ts with the shell's sessions (item 206c)", () => {
  /** A core whose sessions stand in for the shell's: K comes from the keyring's own record, as the shell reads it, and
   *  every hello, finish and close is noted. */
  function shellCore(h: () => ReturnType<typeof macHarness>) {
    const calls: string[] = [];
    let made = 0;
    const core: CoreGate = {
      admit: async () => ({ passkey: "none", epoch: 0 }),
      grace: async () => false,
      renew: async () => true,
      end: () => undefined,
      reset: () => undefined,
      sessions() {
        made += 1;
        return {
          reset() {
            calls.push("reset");
          },
          async hello(bytes, claimed) {
            calls.push(`hello ${claimed}`);
            const record = h().keyring.doc()?.devices.find((d) => d.k !== undefined);
            const secret = record ? await importSharedSecret(fromHex(record.k)) : undefined;
            const { welcome, session } = await pageSessions(() => h().remote.hostId, () => secret).hello(bytes, claimed);
            return {
              welcome,
              session: {
                finish: async (b) => { calls.push("finish"); return session.finish(b); },
                open: (f) => session.open(f),
                seal: (m) => session.seal(m),
                close: () => { calls.push("close"); session.close(); },
              },
            };
          },
        };
      },
    };
    return { core, calls, made: () => made };
  }

  it("answers every hello through the shell's sessions, made anew for each server, and closes them with the stream", async () => {
    let harness: ReturnType<typeof macHarness> | null = null;
    const shell = shellCore(() => harness!);
    harness = macHarness({ core: shell.core });
    const h = harness;
    await turnOn(h);
    expect(shell.made()).toBe(1);
    const { phone } = await pairPhone(h);
    const session = await phone.connect();
    expect(await session.request({ t: "list" })).toMatchObject({ t: "chats" });
    // The stream's device reaches the shell with the hello, which the shell compares with the device the hello names.
    expect(shell.calls).toEqual([`hello ${h.keyring.doc()?.devices[0]?.id}`, "finish"]);
    h.remote.turnOff();
    await waitFor(() => shell.calls.includes("close"));
    // Turning off resets the shell's table itself, not only the next server's beginning (item 206e).
    expect(shell.calls.filter((c) => c === "reset")).toEqual(["reset"]);
    await turnOn(h);
    expect(shell.made()).toBe(2);
  });
});
