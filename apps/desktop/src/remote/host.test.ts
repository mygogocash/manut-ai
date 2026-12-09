// The Mac's side put together (host.ts), against a relay in memory and a phone built from the package: built switched
// off, sessions only for a device the Mac holds K for, Unpair ending everything of that phone on the Mac itself (with or
// without a relay), and the switch ending everything.
import { acceptSession, readPairingLink, startSession, toBase64Url } from "@manut/remote-channel";
import { describe, expect, it } from "vitest";
import { settle } from "./testkit/clock";
import { PLAIN } from "./testkit/chats";
import { macHarness, pairPhone, turnOn, waitFor } from "./testkit/harness";
import { DoorKeptError, type DoorEvent, type DoorShell } from "./door";
import type { CoreGate } from "./coreGate";
import { HOOK_ANSWER_MS, SETTLE_RETRY_MAX_MS, SETTLE_RETRY_MS } from "./host";
import { HOOK_ASK, memoryHookSettleStore, newHookAsk, type HookDelivery, type HookDesk } from "../workflows/hooks";

describe("switched off", () => {
  it("opens no socket and makes no key until the switch is turned on", async () => {
    const h = macHarness();
    await h.remote.loadPhones();
    await settle();
    expect(h.relay.urls).toEqual([]);
    expect(h.keyring.doc()).toBeNull();
    expect(h.remote.snapshot()).toMatchObject({ on: false, link: "stopped", phones: [] });
    expect(await h.remote.startPairing()).toBe(false);
    await turnOn(h);
    const host = h.keyring.doc()?.host;
    expect(host).toBeTruthy();
    expect(h.relay.urls).toEqual([`wss://dev.manut.xyz/relay/v1/hosts/${h.remote.hostId}/socket`]);
    // The relay key is made once: turned off and on again, the Mac is the same host.
    h.remote.turnOff();
    await turnOn(h);
    expect(h.keyring.doc()?.host).toEqual(host);
  });

  it("opens no socket where the page may not reach the relay (Practice, another host)", async () => {
    for (const origin of [null, "https://api.example.com", "https://manut.xyz.example.com", "http://dev.manut.xyz"]) {
      const h = macHarness({ origin });
      await h.remote.turnOn();
      await settle();
      expect(h.remote.snapshot().link).toBe("no_origin");
      expect(h.relay.urls).toEqual([]);
      expect(h.keyring.doc()).toBeNull();
    }
  });
});

describe("sessions", () => {
  it("opens a session only with K, and lists the chats", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const session = await phone.connect();
    await waitFor(() => h.remote.snapshot().phones[0]?.connected === true);
    expect(await session.request({ t: "list" })).toMatchObject({ t: "chats", chats: [{ chat: "buddy", title: PLAIN.title }, { chat: "kit" }] });
  });

  it("refuses a hello from a device it holds no K for, and sends nothing back", async () => {
    const h = macHarness();
    await turnOn(h);
    const stranger = "11111111-2222-4333-8444-555555555555";
    const token = new Uint8Array(32).fill(3);
    h.relay.devices.set(stranger, toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", token))));
    const socket = h.relay.connectPhone(h.remote.hostId!);
    const got: unknown[] = [];
    let closed: number | null = null;
    socket.onmessage = (event) => got.push(event.data);
    socket.onclose = (event) => (closed = event.code);
    socket.send(JSON.stringify({ t: "hello", v: 1, device: stranger, token: toBase64Url(token) }));
    await settle();
    const { hello } = await startSession({ hostId: h.remote.hostId!, deviceId: stranger, secret: new Uint8Array(32).fill(5) });
    socket.send(hello);
    await waitFor(() => closed !== null);
    // Only the relay's own `ready` arrived: no welcome.
    expect(got).toEqual([JSON.stringify({ t: "ready", v: 1 })]);
    expect(closed).toBe(1000);
  });

  it("refuses a session whose phone proves the wrong K", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const { token } = phone.secrets();
    const socket = h.relay.connectPhone(h.remote.hostId!);
    const frames: Uint8Array[] = [];
    let closed = false;
    socket.onmessage = (event) => event.data instanceof ArrayBuffer && frames.push(new Uint8Array(event.data));
    socket.onclose = () => (closed = true);
    socket.send(JSON.stringify({ t: "hello", v: 1, device: phone.deviceId, token }));
    await settle();
    const { hello, phone: handshake } = await startSession({ hostId: h.remote.hostId!, deviceId: phone.deviceId!, secret: new Uint8Array(32).fill(6) });
    socket.send(hello);
    await waitFor(() => frames.length === 1);
    // The phone cannot check the Mac's proof with the wrong K, and a made-up finish closes the stream on the Mac.
    await expect(handshake.receiveWelcome(frames[0]!)).rejects.toThrow();
    socket.send(Uint8Array.of(0x22, 0x01, ...new Uint8Array(32)));
    await waitFor(() => closed);
    expect(h.remote.snapshot().phones[0]?.connected).toBe(false);
    // acceptSession itself would have refused an unknown device before sending anything.
    await expect(acceptSession(hello, { hostId: h.remote.hostId!, secretFor: () => undefined })).rejects.toThrow();
  });
});

describe("Unpair", () => {
  it("closes the phone's channels on the Mac, drops its challenges, forgets its K and revokes it on the relay", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const session = await phone.connect();
    await session.request({ t: "open", chat: "buddy" });
    expect(await session.request({ t: "allow", chat: "buddy", ask: "req-1", revision: 1 })).toMatchObject({ t: "challenge" });
    expect(h.remote.challenges.size).toBe(1);
    await h.remote.unpair(phone.deviceId!);
    expect(h.remote.challenges.size).toBe(0);
    expect(h.remote.snapshot().phones).toEqual([]);
    expect(h.keyring.doc()?.devices).toEqual([]);
    await waitFor(() => session.inbox.closed !== null);
    expect(session.channel.isClosed).toBe(false);
    await waitFor(() => !h.relay.devices.has(phone.deviceId!));
    expect(h.relay.fromMacText.filter((m) => m.t === "revoke").map((m) => m.id)).toContain(phone.deviceId);
    // A new session from it is refused: the relay shuts its door, and the Mac holds no K for it anyway.
    await expect(phone.connect()).rejects.toThrow();
  });

  it("takes effect on the Mac with the relay unreachable, and revokes on the relay once it is back", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const session = await phone.connect();
    await waitFor(() => h.remote.snapshot().phones[0]?.connected === true);
    // The relay goes away with the stream still open on the Mac's side as far as the phone knows.
    h.relay.reachable = false;
    h.relay.cut();
    await waitFor(() => h.remote.snapshot().link === "waiting");
    // The first wait after a drop is one second.
    // The relay retry and the independent machine-status refresh both remain scheduled while sharing is on.
    expect(h.clock.pending()).toEqual([1_000, 5_000]);
    await h.remote.unpair(phone.deviceId!);
    expect(h.remote.snapshot().phones).toEqual([]);
    expect(h.keyring.doc()?.devices).toEqual([]);
    expect(h.relay.devices.has(phone.deviceId!)).toBe(true);
    // Back: at `ready` the relay still lists the phone, and the Mac revokes it.
    h.relay.reachable = true;
    h.clock.advance(1_000);
    await waitFor(() => h.remote.snapshot().link === "ready");
    await waitFor(() => !h.relay.devices.has(phone.deviceId!));
    expect(session.inbox.closed).not.toBeNull();
    h.remote.turnOff();
    expect(h.clock.pending()).toEqual([]);
  });
  it("closes the chats a dropped phone's server holds at once, where the drop alone holds them (item 278a)", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const session = await phone.connect();
    const opened = await session.request({ t: "open", chat: "buddy" });
    session.close();
    await waitFor(() => h.remote.snapshot().phones[0]?.connected === false);
    const server = h.remote.server!;
    expect([server.holding(phone.deviceId!), server.journal.isOpen("buddy")]).toEqual([true, true]);
    // A redial within the hold catches up from its cursor.
    const again = await phone.connect();
    expect(await again.request({ t: "catchup", chat: "buddy", cursor: opened.cursor })).toMatchObject({ t: "events", events: [] });
    again.close();
    await waitFor(() => server.holding(phone.deviceId!));
    await h.remote.unpair(phone.deviceId!);
    expect([server.holding(phone.deviceId!), server.watching(phone.deviceId!), server.journal.isOpen("buddy")]).toEqual([false, [], false]);
  });

  it("ends the phone's sessions before the keychain write, so a relay that ignores the revoke gets it no new session and no event", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const first = await phone.connect();
    await first.request({ t: "open", chat: "buddy" });
    h.relay.hostile = true;
    // The keychain takes its time to forget the phone.
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const remove = h.keyring.removeDevice;
    h.keyring.removeDevice = async (id) => {
      await held;
      return remove(id);
    };
    const unpairing = h.remote.unpair(phone.deviceId!);
    // While the keychain write waits, the phone dials again through the relay that ignored the revoke, and asks.
    const again = await phone.connect().catch(() => null);
    const asked = again ? await again.request({ t: "open", chat: "buddy" }, 500).catch(() => null) : null;
    release();
    await unpairing;
    // The store changes and the Mac tells the phones watching: nothing reaches the unpaired phone.
    h.chats.update("buddy", (items) => [...items, { kind: "message", id: "m9", role: "assistant", text: "After the unpair", ts: 1_800_000_900 }]);
    h.remote.publish();
    await settle();
    const heard = again ? await again.pushed(1, 300).catch(() => []) : [];
    expect({ session: again !== null, asked: asked?.t ?? null, heard: heard.length }).toEqual({ session: false, asked: null, heard: 0 });
    expect(h.remote.snapshot().phones).toEqual([]);
    expect(h.relay.openPhones).toBe(0);
  });
});

describe("a phone's level (item 108b)", () => {
  it("publishes the newest selection while a stale Answer completion cannot authorize an open phone session", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const id = phone.deviceId!;
    const session = await phone.connect();
    await session.request({ t: "open", chat: "buddy" });
    await h.remote.setLevel(id, "watch");
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const persist = h.keyring.setLevel;
    h.keyring.setLevel = async (deviceId, grant) => { await held; await persist(deviceId, grant); };
    const shown: string[] = [];
    const unsubscribe = h.remote.subscribe((s) => shown.push((s.phones[0]!.pendingGrant ?? s.phones[0]!.grant).level));
    const widening = h.remote.setLevel(id, "answer");
    await settle(1);
    expect(shown.at(-1)).toBe("answer");
    expect(h.remote.snapshot().phones[0]?.grant.level).toBe("watch");
    const narrowing = h.remote.setLevel(id, "watch");
    expect(shown.at(-1)).toBe("watch");
    const allow = { t: "allow", chat: "buddy", ask: "req-1", revision: 1 };
    expect(await session.request(allow)).toMatchObject({ t: "refused", reason: "level" });
    release();
    await Promise.all([widening, narrowing]);
    expect(await session.request(allow)).toMatchObject({ t: "refused", reason: "level" });
    expect(h.remote.snapshot().phones[0]).not.toHaveProperty("pendingGrant");
    expect(h.remote.snapshot().phones[0]?.grant.level).toBe("watch");
    expect(h.keyring.doc()?.devices[0]?.level).toBe("watch");
    expect(h.remote.challenges.size).toBe(0);
    expect(h.chats.done).toEqual([]);
    unsubscribe();
  });

  it("is Answer when paired, and a level set at this Mac applies to the phone's next request on its open session", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const id = phone.deviceId!;
    expect(h.remote.snapshot().phones[0]?.grant).toEqual({ level: "answer", terminal: false, manage: false });
    const session = await phone.connect();
    await session.request({ t: "open", chat: "buddy" });
    await h.remote.setLevel(id, "watch");
    expect(h.remote.snapshot().phones[0]?.grant.level).toBe("watch");
    expect(h.keyring.doc()?.devices[0]?.level).toBe("watch");
    expect(await session.request({ t: "allow", chat: "buddy", ask: "req-1", revision: 1 })).toMatchObject({ t: "refused", reason: "level" });
    expect(await session.request({ t: "stop", chat: "buddy" })).toMatchObject({ t: "done" });
    expect(h.remote.challenges.size).toBe(0);
    // Work is offered once its requests exist.
    await h.remote.setLevel(id, "work");
    expect(h.keyring.doc()?.devices[0]?.level).toBe("work");
    await h.remote.setLevel(id, "answer");
    expect(await session.request({ t: "allow", chat: "buddy", ask: "req-1", revision: 1 })).toMatchObject({ t: "challenge" });
    expect(h.chats.done).toEqual([{ action: "stop", chat: "buddy" }]);
  });

  it("is set with the switch off too, read without making anything", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    h.remote.turnOff();
    await h.remote.setLevel(phone.deviceId!, "watch");
    expect(h.keyring.doc()?.devices[0]?.level).toBe("watch");
    expect(h.remote.snapshot().phones[0]?.grant.level).toBe("watch");
  });
});

describe("turning the switch off", () => {
  it("ends the pairing, every session, every challenge and journal, and the socket", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const session = await phone.connect();
    await session.request({ t: "open", chat: "buddy" });
    await session.request({ t: "allow", chat: "buddy", ask: "req-1", revision: 1 });
    expect(await h.remote.startPairing()).toBe(true);
    expect(h.remote.challenges.size).toBe(1);
    expect(h.remote.server?.journal.isOpen("buddy")).toBe(true);
    const server = h.remote.server!;
    h.remote.turnOff();
    expect(h.remote.snapshot()).toMatchObject({ on: false, link: "stopped", pairing: { phase: "idle" } });
    expect(h.remote.challenges.size).toBe(0);
    expect(server.journal.isOpen("buddy")).toBe(false);
    expect(h.remote.server).toBeNull();
    await waitFor(() => !h.relay.macConnected);
    await waitFor(() => session.inbox.closed !== null);
    expect(h.relay.presence).toBe("off");
    // The phone stays paired for when the switch comes back.
    expect(h.remote.snapshot().phones.map((p) => p.id)).toEqual([phone.deviceId]);
    // Nothing reconnects by itself.
    h.clock.advance(60 * 60_000);
    await settle();
    expect(h.relay.urls).toHaveLength(1);
  });

  it("closes the chats held for a dropped phone, and their timers go (item 278a)", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const session = await phone.connect();
    await session.request({ t: "open", chat: "buddy" });
    session.close();
    const server = h.remote.server!;
    await waitFor(() => server.holding(phone.deviceId!));
    h.remote.turnOff();
    expect([server.holding(phone.deviceId!), server.journal.isOpen("buddy"), h.clock.pending()]).toEqual([false, false, []]);
  });
});

describe("the revision a phone was shown, across the switch", () => {
  it("is refused once the ask changed while the switch was off, and kept when it did not", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    let session = await phone.connect();
    await session.request({ t: "open", chat: "buddy" });
    h.chats.update("buddy", (items) => [...items, { kind: "approval", id: "req-7", ts: 7, open: true, title: "Post the sale", command: "post --page shop", choices: ["once", "deny"] }]);
    h.remote.publish();
    await session.pushed(1);
    // Off, the ask changes, on again: the phone comes back with what it saw.
    h.remote.turnOff();
    h.chats.update("buddy", (items) => items.map((i) => (i.kind === "approval" && i.id === "req-1" ? { ...i, command: "line broadcast --to everyone" } : i)));
    await turnOn(h);
    session = await phone.connect();
    expect(await session.request({ t: "allow", chat: "buddy", ask: "req-1", revision: 1 })).toMatchObject({ t: "refused", reason: "changed" });
    // The ask that did not change keeps the revision the phone saw.
    expect(await phone.allow(session, { chat: "buddy", ask: "req-7", revision: 1 })).toMatchObject({ t: "done" });
    expect(h.chats.done).toEqual([{ action: "allowOnce", chat: "buddy", ask: "req-7", by: phone.deviceId }]);
  });
});

describe("what crosses the relay", () => {
  it("carries no chat's or ask's words, no phone's name and no key in a form anyone can read", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h, { name: "Somchai's iPhone" });
    const session = await phone.connect();
    await session.request({ t: "list" });
    await session.request({ t: "open", chat: "buddy" });
    expect(await phone.allow(session, { chat: "buddy", ask: "req-1", revision: 1 })).toMatchObject({ t: "done" });
    expect(await phone.answer(session, { chat: "buddy", ask: "q-1", revision: 1 }, { answer: "Saturday" })).toMatchObject({ t: "done" });
    expect(h.chats.done.at(-1)).toEqual({ action: "answer", chat: "buddy", ask: "q-1", by: phone.deviceId, answer: "Saturday" });
    const { secret } = phone.secrets();
    const words = [PLAIN.title, PLAIN.message, PLAIN.reply, PLAIN.command, PLAIN.question, "Somchai"];
    const contains = (hay: Uint8Array, needle: Uint8Array) => {
      outer: for (let i = 0; i + needle.length <= hay.length; i++) {
        for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
        return true;
      }
      return false;
    };
    const hex = Array.from(secret!, (b) => b.toString(16).padStart(2, "0")).join("");
    for (const { data } of h.relay.carried) {
      const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
      for (const word of words) expect(contains(bytes, new TextEncoder().encode(word)), word).toBe(false);
      for (const key of [secret!, new TextEncoder().encode(hex), new TextEncoder().encode(toBase64Url(secret!))]) expect(contains(bytes, key)).toBe(false);
      expect(contains(bytes, new TextEncoder().encode(h.keyring.doc()!.host!.d))).toBe(false);
    }
  });
});

describe("the Tailscale road (item 78f-2b)", () => {
  it("leaves the running door alone when Tailscale refuses to serve it again (CodeRabbit on #926)", async () => {
    const refused = door("something else serves that port", true);
    const h = macHarness({ door: refused.shell });
    await turnOn(h);
    expect(await h.remote.turnTailscaleOn()).toBe(false);
    await settle();
    expect(h.remote.snapshot().tailscale).toEqual({ state: "failed", why: "something else serves that port" });
    // The shell's door and its phones' sessions stay: no off was asked of it.
    expect(refused.calls).not.toContain("off");
  });

  function door(fail?: string, kept = false) {
    const calls: string[] = [];
    const shell: DoorShell = {
      async on(hostId, origin) {
        calls.push(`on ${hostId === "" ? "-" : "host"} ${origin}`);
        if (fail) throw kept ? new DoorKeptError(fail) : new Error(fail);
        return { name: "mac.tail1234.ts.net", port: 47100 };
      },
      async off() {
        calls.push("off");
      },
      async devices(list) {
        calls.push(`devices ${list.map((d) => d.id).join(",")}`);
        return true;
      },
      async status(state) {
        calls.push(`status ${state}`);
        return true;
      },
      async send() {
        return true;
      },
      async close() {
        return true;
      },
    };
    return { shell, calls };
  }

  it("goes on only while the main switch is on, and is told the paired phones and the Mac's state as the relay is", async () => {
    const d = door();
    const h = macHarness({ door: d.shell });
    expect(h.remote.snapshot().tailscale).toEqual({ state: "off" });
    expect(await h.remote.turnTailscaleOn()).toBe(false);
    expect(d.calls).toEqual([]);
    await turnOn(h);
    await pairPhone(h);
    const phoneId = h.remote.snapshot().phones[0]!.id;
    expect(await h.remote.turnTailscaleOn()).toBe(true);
    expect(h.remote.snapshot().tailscale).toEqual({ state: "on", name: "mac.tail1234.ts.net", port: 47100 });
    expect(d.calls[0]).toBe("on host https://dev.manut.xyz");
    expect(d.calls).toContain(`devices ${phoneId}`);
    expect(d.calls).toContain("status available");
    // Unpair reaches the door too: the phone can no longer come in by either road
    await h.remote.unpair(phoneId);
    await settle();
    expect(d.calls.at(-1)).toBe("devices ");
    // off: Tailscale stops serving, the relay's road goes on
    h.remote.turnTailscaleOff();
    await settle();
    expect(d.calls.at(-1)).toBe("off");
    expect(h.remote.snapshot()).toMatchObject({ tailscale: { state: "off" }, link: "ready" });
  });

  it("a start that an off and a newer start overtook settles nothing, whichever way it ends", async () => {
    const d = door();
    const answers: { resolve: (v: { name: string; port: number }) => void; reject: (e: Error) => void }[] = [];
    const shell: DoorShell = {
      ...d.shell,
      on: () => new Promise((resolve, reject) => answers.push({ resolve, reject })),
    };
    const h = macHarness({ door: shell });
    await turnOn(h);
    const first = h.remote.turnTailscaleOn();
    await settle();
    h.remote.turnTailscaleOff();
    const second = h.remote.turnTailscaleOn();
    await settle();
    expect(answers).toHaveLength(2);
    // The first start fails late: the newer start's door stays, and its state with it.
    answers[0]!.reject(new Error("Tailscale is not ready on this Mac"));
    expect(await first).toBe(false);
    expect(h.remote.snapshot().tailscale).toEqual({ state: "starting" });
    answers[1]!.resolve({ name: "mac.tail1234.ts.net", port: 47100 });
    expect(await second).toBe(true);
    expect(h.remote.snapshot().tailscale).toEqual({ state: "on", name: "mac.tail1234.ts.net", port: 47100 });

    // And a late success of an overtaken start does not say the newer one is on.
    h.remote.turnTailscaleOff();
    const third = h.remote.turnTailscaleOn();
    await settle();
    h.remote.turnTailscaleOff();
    const fourth = h.remote.turnTailscaleOn();
    await settle();
    answers[2]!.resolve({ name: "old.tail1234.ts.net", port: 47100 });
    expect(await third).toBe(false);
    expect(h.remote.snapshot().tailscale).toEqual({ state: "starting" });
    answers[3]!.resolve({ name: "mac.tail1234.ts.net", port: 47100 });
    expect(await fourth).toBe(true);
  });

  it("says why when the door did not start, and the whole switch going off takes the road with it", async () => {
    const failing = door("Tailscale is not ready on this Mac");
    const h = macHarness({ door: failing.shell });
    await turnOn(h);
    expect(await h.remote.turnTailscaleOn()).toBe(false);
    expect(h.remote.snapshot().tailscale).toEqual({ state: "failed", why: "Tailscale is not ready on this Mac" });
    const d = door();
    const h2 = macHarness({ door: d.shell });
    await turnOn(h2);
    await h2.remote.turnTailscaleOn();
    h2.remote.turnOff();
    await settle();
    expect(d.calls.at(-1)).toBe("off");
    expect(h2.remote.snapshot().tailscale).toEqual({ state: "off" });
    // A door that did not start is stopped with the road, so no half-made one is left listening.
    expect(failing.calls).toContain("off");
    // with no door at all (a browser), it says so
    const h3 = macHarness();
    await turnOn(h3);
    expect(await h3.remote.turnTailscaleOn()).toBe(false);
    expect(h3.remote.snapshot().tailscale).toMatchObject({ state: "failed" });
  });
});

describe("a door's session the shell holds (item 206g)", () => {
  /** A door whose shell answers sessions itself: `on` hands back a session a reload left open, as `openInOrder` does before
   *  the answer resolves, and every whole message the host sends is recorded. */
  function sessionDoor(session: () => { stream: number; device: string; session: number } | null) {
    const sent: { stream: number; session: number; message: Record<string, unknown> }[] = [];
    const closed: number[] = [];
    let emit: (e: DoorEvent) => void = () => {};
    const shell: DoorShell = {
      on: async (_hostId, _origin, onEvent) => {
        emit = onEvent;
        const open = session();
        if (open) onEvent({ t: "session", ...open });
        return { name: "mac.tail1234.ts.net", port: 47100 };
      },
      off: async () => {},
      devices: async () => true,
      status: async () => true,
      send: async () => true,
      close: async (stream) => { closed.push(stream); return true; },
      message: async (stream, session, data) => {
        sent.push({ stream, session, message: JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)))) });
      },
    };
    return { shell, sent, closed, emit: (e: DoorEvent) => emit(e) };
  }

  it("serves a phone's session a reload left open on the door, with no new handshake, down that same road", async () => {
    let device = "";
    const d = sessionDoor(() => ({ stream: 31, device, session: 5 }));
    const h = macHarness({ door: d.shell });
    await turnOn(h);
    await pairPhone(h);
    device = h.remote.snapshot().phones[0]!.id;
    expect(await h.remote.turnTailscaleOn()).toBe(true);
    // The road message goes to the phone at once, sealed in the shell for exactly that session, and again once the road is on.
    await waitFor(() => d.sent.length >= 2);
    expect(d.sent.map((m) => [m.stream, m.session, m.message.t])).toEqual([[31, 5, "road"], [31, 5, "road"]]);
    expect(d.sent[1]!.message).toEqual({ t: "road", name: "mac.tail1234.ts.net", port: 47100 });
    // A whole message from the phone is answered on the same session.
    d.emit({ t: "message", stream: 31, message: btoa(JSON.stringify({ t: "status", id: 7 })) });
    await waitFor(() => d.sent.some((m) => m.message.id === 7));
    expect(d.sent.find((m) => m.message.id === 7)).toMatchObject({ stream: 31, session: 5 });
    expect(d.closed).toEqual([]);
  });

  it("ends a session the shell hands it for a device the page does not keep", async () => {
    const d = sessionDoor(() => ({ stream: 32, device: "0A0B0C0D-0E0F-4A1B-8C2D-3E4F5A6B7C8D", session: 6 }));
    const h = macHarness({ door: d.shell });
    await turnOn(h);
    expect(await h.remote.turnTailscaleOn()).toBe(true);
    await settle();
    expect(d.closed).toEqual([32]);
    expect(d.sent).toEqual([]);
  });
});

describe("the road message (item 78f-2c)", () => {
  function servingDoor(): DoorShell {
    return {
      on: async () => ({ name: "mac.tail1234.ts.net", port: 47100 }),
      off: async () => {},
      devices: async () => true,
      status: async () => true,
      send: async () => true,
      close: async () => true,
    };
  }

  it("tells a phone at each session where the Mac's tailnet door is, or that it has none, and again when that changes", async () => {
    const h = macHarness({ door: servingDoor() });
    await turnOn(h);
    // a phone, which never hears the `local` field: only a paired desktop is told where the local door is (item 108j)
    const { phone } = await pairPhone(h);
    const session = await phone.connect();
    expect(await session.roadsHeard(1)).toEqual([{ t: "road", name: null }]);
    await h.remote.turnTailscaleOn();
    expect((await session.roadsHeard(2))[1]).toEqual({ t: "road", name: "mac.tail1234.ts.net", port: 47100 });
    // a new session hears it at once
    const next = await phone.connect();
    expect(await next.roadsHeard(1)).toEqual([{ t: "road", name: "mac.tail1234.ts.net", port: 47100 }]);
    // off: the open session hears there is none any more
    h.remote.turnTailscaleOff();
    expect((await next.roadsHeard(2))[1]).toEqual({ t: "road", name: null });
  });
});

describe("the pairing code and the Tailscale road (item 78f-2d)", () => {
  it("names the Mac's tailnet in the code while the road is on, and is a version 1 code otherwise", async () => {
    const shell: DoorShell = {
      on: async () => ({ name: "mac.tail1234.ts.net", port: 47100 }),
      off: async () => {},
      devices: async () => true,
      status: async () => true,
      send: async () => true,
      close: async () => true,
    };
    const h = macHarness({ door: shell });
    await turnOn(h);
    expect(await h.remote.startPairing()).toBe(true);
    let view = h.remote.snapshot().pairing;
    if (view.phase !== "showing") throw new Error(view.phase);
    expect(readPairingLink(view.link).tailnet).toBeUndefined();
    h.remote.cancelPairing();
    await h.remote.turnTailscaleOn();
    expect(await h.remote.startPairing()).toBe(true);
    view = h.remote.snapshot().pairing;
    if (view.phase !== "showing") throw new Error(view.phase);
    expect(readPairingLink(view.link).tailnet).toBe("mac.tail1234.ts.net");
  });
});

describe("webhook addresses (item 109)", () => {
  const A = "A".repeat(42) + "w";
  const B = "B".repeat(42) + "g";
  const C = "C".repeat(42) + "Q";
  const SECRET = "test-only-hook-secret-0123456789";
  const PR = "github.pull_request.opened" as const;
  function desk(wanted: string[], deliver: (d: HookDelivery) => Promise<void> = async () => {}) {
    const listed: (readonly string[] | null)[] = [];
    const d: HookDesk = { wanted: () => new Set(wanted), deliver, listed: (ids) => void listed.push(ids) };
    return { desk: d, listed };
  }

  it("lets go at each ready an address the workflows no longer keep, and hears the relay's answer to the card's keep", async () => {
    // C is the card's new address, which the workflows keep before the relay is asked (runner.ts `makeHook`)
    const { desk: hooks, listed } = desk([A, C]);
    const h = macHarness({ hooks });
    h.relay.hooks = [A, B];
    await turnOn(h);
    await waitFor(() => listed.length > 0);
    expect(listed).toEqual([[A, B]]);
    expect(h.relay.sent("unhook")).toEqual([{ t: "unhook", v: 1, id: B }]);
    expect(h.remote.snapshot().hooks).toEqual([A, B]);
    expect(await h.remote.keepHook(C, "github", SECRET)).toBe("kept");
    expect(h.relay.sent("hook")).toEqual([{ t: "hook", v: 1, id: C, kind: "github", secret: SECRET, ask: expect.stringMatching(HOOK_ASK) }]);
    // item 109a: the kept address is in the list the card reads at once, not only after the next ready, so a card made just
    // now never reads as lost at the server; the workflows hear the list too
    expect(h.remote.snapshot().hooks).toEqual([A, B, C]);
    expect(listed.at(-1)).toEqual([A, B, C]);
    // the road the card asks through is the same
    h.remote.hookRoad().drop(C);
    await waitFor(() => h.relay.sent("unhook").length === 2);
    expect(h.relay.sent("unhook").at(-1)).toEqual({ t: "unhook", v: 1, id: C });
  });

  it("answers down while switched off, hooks_off while the relay takes none, and timeout when no answer comes", async () => {
    const h = macHarness({ hooks: desk([]).desk });
    expect(await h.remote.keepHook(A, "github", SECRET)).toBe("down");
    await turnOn(h);
    expect(h.remote.snapshot().hooks).toBeNull();
    expect(await h.remote.keepHook(A, "github", SECRET)).toBe("hooks_off");
    expect(h.relay.sent("hook")).toEqual([]);
    const quiet = macHarness({ hooks: desk([A, B]).desk });
    quiet.relay.hooks = [];
    quiet.relay.answerHooks = false;
    await turnOn(quiet);
    const waiting = quiet.remote.keepHook(A, "github", SECRET);
    await settle();
    quiet.clock.advance(HOOK_ANSWER_MS);
    expect(await waiting).toBe("timeout");
    // an answer that comes after the wait ended still adds the address (item 109a); an answer that refuses adds nothing
    quiet.relay.tellMac({ t: "error", v: 1, code: "hook_failed", id: B });
    quiet.relay.tellMac({ t: "hook", v: 1, id: A });
    await waitFor(() => quiet.remote.snapshot().hooks?.includes(A) === true);
    expect(quiet.remote.snapshot().hooks).toEqual([A]);
    // the switch going off ends a wait at once, and the relay's list is no longer said
    const ending = quiet.remote.keepHook(B, "github", SECRET);
    quiet.remote.turnOff();
    expect(await ending).toBe("down");
    expect(quiet.remote.snapshot().hooks).toBeUndefined();
  });

  it("hands deliveries to the workflows one at a time, in the relay's order, and says taken after each is handled", async () => {
    const order: string[] = [];
    let release: (() => void) | null = null;
    const { desk: hooks } = desk([A], async (d) => {
      order.push(`start ${d.id}`);
      if (d.id === "d-1") await new Promise<void>((resolve) => (release = resolve));
      order.push(`end ${d.id}`);
    });
    const h = macHarness({ hooks });
    h.relay.hooks = [A];
    await turnOn(h);
    h.relay.tellMac({ t: "delivery", v: 1, hook: A, id: "d-1", event: PR, at: 1 });
    h.relay.tellMac({ t: "delivery", v: 1, hook: A, id: "d-2", event: PR, at: 2 });
    await settle();
    expect(order).toEqual(["start d-1"]);
    expect(h.relay.sent("taken")).toEqual([]);
    release!();
    await waitFor(() => h.relay.sent("taken").length === 2);
    expect(order).toEqual(["start d-1", "end d-1", "start d-2", "end d-2"]);
    expect(h.relay.sent("taken")).toEqual([{ t: "taken", v: 1, hook: A, id: "d-1" }, { t: "taken", v: 1, hook: A, id: "d-2" }]);
  });

  it("carries webhooks alone in the webhook-only mode: no phone is let in, paired, pushed to or served (item 274)", async () => {
    const got: string[] = [];
    const { desk: hooks, listed } = desk([A], async (d) => void got.push(d.id));
    const h = macHarness({ hooks });
    h.relay.hooks = [A];
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const session = await phone.connect();
    await waitFor(() => h.remote.snapshot().phones[0]?.connected === true);
    // switched to the webhook-only mode while a phone is in: its session ends, and the relay is told no device and "off"
    await h.remote.turnOn("hooks");
    await waitFor(() => h.relay.macConnected && h.remote.snapshot().link === "ready");
    await waitFor(() => session.inbox.closed !== null);
    expect(h.remote.snapshot()).toMatchObject({ on: false, hooksOnly: true, link: "ready", hooks: [A] });
    expect(h.remote.isOn).toBe(false);
    expect(h.relay.devices.size).toBe(0);
    expect(h.relay.sent("revoke").map((m) => m.id)).toContain(phone.deviceId);
    expect(h.relay.presence).toBe("off");
    // the phone stays paired on this Mac, but nothing lets it in or pairs another
    expect(h.remote.snapshot().phones).toHaveLength(1);
    await expect(phone.connect()).rejects.toThrow();
    expect(await h.remote.startPairing()).toBe(false);
    expect(await h.remote.turnTailscaleOn()).toBe(false);
    expect(await h.remote.turnLocalOn()).toBe(false);
    // a stream the relay opens anyway is closed at once, never served
    h.relay.tellMac({ t: "open", v: 1, stream: 77, device: phone.deviceId! });
    await waitFor(() => h.relay.sent("close").some((m) => m.stream === 77));
    // and webhooks ride it as before
    expect(listed.at(-1)).toEqual([A]);
    h.relay.tellMac({ t: "delivery", v: 1, hook: A, id: "d-1", event: PR, at: 1 });
    await waitFor(() => h.relay.sent("taken").length === 1);
    expect(got).toEqual(["d-1"]);
    expect(await h.remote.keepHook(A, "github", SECRET)).toBe("kept");
    // back to the whole mode, the paired phone is let in again with no new pairing, and the keychain switch stayed on
    await h.remote.turnOn("phones");
    await waitFor(() => h.relay.macConnected && h.remote.snapshot().link === "ready");
    expect(h.remote.snapshot()).toMatchObject({ on: true, link: "ready" });
    expect(h.remote.snapshot().hooksOnly).toBeUndefined();
    await waitFor(() => h.relay.devices.has(phone.deviceId!));
    expect(h.relay.presence).toBe("available");
    await phone.connect();
    await waitFor(() => h.remote.snapshot().phones[0]?.connected === true);
    // turning off ends the webhook-only mode as it ends the whole one
    await h.remote.turnOn("hooks");
    h.remote.turnOff();
    expect(h.remote.snapshot()).toMatchObject({ on: false, link: "stopped" });
    expect(h.remote.hooksOnly).toBe(false);
  });

  it("takes a delivery the workflows could not handle, so the relay does not send it again", async () => {
    const h = macHarness({ hooks: desk([A], async () => { throw new Error("the folder could not be read"); }).desk });
    h.relay.hooks = [A];
    await turnOn(h);
    h.relay.tellMac({ t: "delivery", v: 1, hook: A, id: "d-1", event: PR, at: 1 });
    await waitFor(() => h.relay.sent("taken").length === 1);
  });

  it("lets go at once an address the relay kept after the workflows stopped wanting it (item 109b)", async () => {
    const wanted = [A, B];
    const { desk: hooks, listed } = desk(wanted);
    const h = macHarness({ hooks });
    h.relay.hooks = [A];
    h.relay.answerHooks = false;
    await turnOn(h);
    const waiting = h.remote.keepHook(B, "github", SECRET);
    await settle();
    h.clock.advance(HOOK_ANSWER_MS);
    expect(await waiting).toBe("timeout");
    // the card forgot the new address its wait gave up on (runner.ts `makeHook`): nobody holds the secret it was kept with
    wanted.splice(wanted.indexOf(B), 1);
    h.relay.tellMac({ t: "hook", v: 1, id: B });
    await waitFor(() => h.relay.sent("unhook").length === 1);
    expect(h.relay.sent("unhook")).toEqual([{ t: "unhook", v: 1, id: B }]);
    expect(h.remote.snapshot().hooks).toEqual([A]);
    expect(listed).toEqual([[A]]);
  });

  it("says which addresses' secrets the server cannot open while the link is up, and a new secret opens one once confirmed (item 109b)", async () => {
    const h = macHarness({ hooks: desk([A, B]).desk });
    h.relay.hooks = [A, B];
    h.relay.unreadable = [A];
    await turnOn(h);
    await waitFor(() => h.remote.snapshot().unreadableHooks !== undefined);
    expect(h.remote.snapshot().unreadableHooks).toEqual([A]);
    // the relay says the whole list again when it changes
    h.relay.unreadable = [A, B];
    h.relay.tellMac({ t: "unreadable", v: 1, ids: [A, B] });
    await waitFor(() => h.remote.snapshot().unreadableHooks?.length === 2);
    // a secret the relay kept is one nobody has been shown yet, so the card goes on asking for one: a kept answer that came
    // after the page stopped showing anything would otherwise turn it Ready while deliveries still got 401
    const kept = newHookAsk();
    expect(await h.remote.keepHook(A, "github", SECRET, kept)).toBe("kept");
    await settle();
    expect(h.remote.snapshot().unreadableHooks).toEqual([A, B]);
    // the page showed it: the confirm names the version that was kept, and the relay takes the address off once its object
    // settled the secret
    h.remote.hookRoad().confirm(A, kept);
    await waitFor(() => h.remote.snapshot().unreadableHooks?.length === 1);
    expect(h.remote.snapshot().unreadableHooks).toEqual([B]);
    expect(h.relay.sent("hook")[0]!.ask).toBe(kept);
    expect(h.relay.sent("confirm")).toEqual([{ t: "confirm", v: 1, id: A, ask: kept }]);
    // nothing was kept in time since, so a second confirm of that version sends nothing
    h.remote.hookRoad().confirm(A, kept);
    await settle();
    expect(h.relay.sent("confirm")).toHaveLength(1);
    h.relay.tellMac({ t: "unreadable", v: 1, ids: [] });
    await waitFor(() => h.remote.snapshot().unreadableHooks === undefined);
    // the list holds only while the link is up
    h.relay.tellMac({ t: "unreadable", v: 1, ids: [B] });
    await waitFor(() => h.remote.snapshot().unreadableHooks !== undefined);
    h.relay.cut();
    await waitFor(() => h.remote.snapshot().link !== "ready");
    expect(h.remote.snapshot().unreadableHooks).toBeUndefined();
  });

  it("ends a wait only with the answer naming its own version, so a late answer to an earlier New secret is not this one's (item 109b)", async () => {
    const h = macHarness({ hooks: desk([A]).desk });
    h.relay.hooks = [A];
    h.relay.answerHooks = false;
    await turnOn(h);
    const first = h.remote.keepHook(A, "github", SECRET);
    await settle();
    h.clock.advance(HOOK_ANSWER_MS);
    expect(await first).toBe("timeout");
    let answered: string | null = null;
    const second = h.remote.keepHook(A, "github", "test-only-hook-secret-abcdefghij");
    void second.then((answer) => (answered = answer));
    await settle();
    const [one, two] = h.relay.sent("hook").map((m) => m.ask as string);
    expect(one).toMatch(HOOK_ASK);
    expect(two).toMatch(HOOK_ASK);
    expect(two).not.toBe(one);
    // the relay's answers to the first come now: neither is the second's
    h.relay.tellMac({ t: "hook", v: 1, id: A, ask: one });
    h.relay.tellMac({ t: "error", v: 1, code: "hook_failed", id: A, ask: one });
    await settle();
    expect(answered).toBeNull();
    // nor is the first's version, kept only after its wait ended, one a confirm can name
    h.remote.hookRoad().confirm(A, one);
    await settle();
    expect(h.relay.sent("confirm")).toEqual([]);
    h.relay.tellMac({ t: "hook", v: 1, id: A, ask: two });
    expect(await second).toBe("kept");
    h.remote.hookRoad().confirm(A, two);
    await waitFor(() => h.relay.sent("confirm").length === 1);
    expect(h.relay.sent("confirm")).toEqual([{ t: "confirm", v: 1, id: A, ask: two }]);
  });

  it("sends a confirm again at each ready until the relay says confirmed, and before that address's next hook (item 109b)", async () => {
    const h = macHarness({ hooks: desk([A, B]).desk });
    h.relay.hooks = [A, B];
    h.relay.answerConfirms = false;
    await turnOn(h);
    expect(await h.remote.keepHook(A, "github", SECRET)).toBe("kept");
    expect(await h.remote.keepHook(B, "github", SECRET)).toBe("kept");
    const [askA, askB] = h.relay.sent("hook").map((m) => m.ask as string);
    h.remote.hookRoad().confirm(A, askA);
    h.remote.hookRoad().confirm(B, askB);
    await waitFor(() => h.relay.sent("confirm").length === 2);
    // the socket drops before the relay answered either: lost, the server would go on taking the secret before
    const reconnect = async () => {
      h.relay.cut();
      await waitFor(() => h.remote.snapshot().link === "waiting");
      h.clock.advance(1_000);
      await waitFor(() => h.remote.snapshot().link === "ready");
      await settle();
    };
    await reconnect();
    expect(h.relay.sent("confirm").slice(2)).toEqual([{ t: "confirm", v: 1, id: A, ask: askA }, { t: "confirm", v: 1, id: B, ask: askB }]);
    // before a newer secret for that address, so the one the person was shown is settled before it is replaced
    h.relay.answerConfirms = true;
    expect(await h.remote.keepHook(A, "github", "test-only-hook-secret-abcdefghij")).toBe("kept");
    const said = h.relay.fromMacText.filter((m) => m.t === "confirm" || m.t === "hook").slice(-2);
    expect(said).toEqual([{ t: "confirm", v: 1, id: A, ask: askA }, expect.objectContaining({ t: "hook", id: A })]);
    // once the relay said confirmed, it is not sent again; and one for an address the relay no longer lists is let go
    await waitFor(() => h.relay.sent("confirm").length === 5);
    h.relay.answerConfirms = false;
    h.relay.hooks = [A];
    await reconnect();
    expect(h.relay.sent("confirm")).toHaveLength(5);
    h.relay.hooks = [A, B];
    await reconnect();
    expect(h.relay.sent("confirm")).toHaveLength(5);
  });

  it("takes an answer naming no version, which only a relay from before item 109b gives, as the answer to the ask waiting (CodeRabbit on #161)", async () => {
    const h = macHarness({ hooks: desk([A]).desk });
    h.relay.hooks = [A];
    h.relay.answerHooks = false;
    await turnOn(h);
    const waiting = h.remote.keepHook(A, "github", SECRET);
    await settle();
    h.relay.tellMac({ t: "hook", v: 1, id: A });
    expect(await waiting).toBe("kept");
    // and the page's confirm then names the version this Mac asked with, which such a relay ignores
    h.remote.hookRoad().confirm(A, h.relay.sent("hook")[0]!.ask as string);
    await waitFor(() => h.relay.sent("confirm").length === 1);
    expect(h.relay.sent("confirm")).toEqual([{ t: "confirm", v: 1, id: A, ask: h.relay.sent("hook")[0]!.ask }]);
  });

  it("sends a confirm nobody acknowledged with its own version, so it never settles a newer secret (CodeRabbit on #161)", async () => {
    const h = macHarness({ hooks: desk([A]).desk });
    h.relay.hooks = [A];
    h.relay.unreadable = [A];
    h.relay.answerConfirms = false;
    await turnOn(h);
    expect(await h.remote.keepHook(A, "github", SECRET)).toBe("kept");
    const first = h.relay.sent("hook")[0]!.ask as string;
    h.remote.hookRoad().confirm(A, first);
    // a newer secret is kept before the relay acknowledged the confirm of the first, which goes again just before it
    expect(await h.remote.keepHook(A, "github", "test-only-hook-secret-abcdefghij")).toBe("kept");
    const newer = h.relay.sent("hook")[1]!.ask as string;
    // at the next ready the confirm goes again, naming the first version: acknowledged, it settles nothing, and the card
    // goes on asking until the page confirms the newer one
    h.relay.answerConfirms = true;
    h.relay.cut();
    await waitFor(() => h.remote.snapshot().link === "waiting");
    h.clock.advance(1_000);
    await waitFor(() => h.remote.snapshot().link === "ready");
    await waitFor(() => h.relay.sent("confirm").length === 3);
    expect(h.relay.sent("confirm").map((m) => m.ask)).toEqual([first, first, first]);
    await settle();
    expect(h.remote.snapshot().unreadableHooks).toEqual([A]);
    h.remote.hookRoad().confirm(A, newer);
    await waitFor(() => h.remote.snapshot().unreadableHooks === undefined);
    expect(h.relay.sent("confirm").at(-1)).toEqual({ t: "confirm", v: 1, id: A, ask: newer });
  });

  it("confirms only the version of the caller's own keep, so a page that showed an older secret settles none kept after it (CodeRabbit on #161)", async () => {
    const h = macHarness({ hooks: desk([A]).desk });
    h.relay.hooks = [A];
    h.relay.unreadable = [A];
    await turnOn(h);
    const older = newHookAsk();
    const newer = newHookAsk();
    expect(await h.remote.keepHook(A, "github", SECRET, older)).toBe("kept");
    // a second keep of the address is kept before the page that shows the first confirms it
    expect(await h.remote.keepHook(A, "github", "test-only-hook-secret-abcdefghij", newer)).toBe("kept");
    h.remote.hookRoad().confirm(A, older);
    await settle();
    expect(h.relay.sent("confirm")).toEqual([]);
    expect(h.remote.snapshot().unreadableHooks).toEqual([A]);
    // the page that shows the newer one confirms that one
    h.remote.hookRoad().confirm(A, newer);
    await waitFor(() => h.remote.snapshot().unreadableHooks === undefined);
    expect(h.relay.sent("confirm")).toEqual([{ t: "confirm", v: 1, id: A, ask: newer }]);
  });

  it("is answered by a test relay that, as the real one, settles no confirm for an address it no longer keeps (CodeRabbit on #161)", async () => {
    const h = macHarness({ hooks: desk([A]).desk });
    h.relay.hooks = [A];
    h.relay.unreadable = [A];
    h.relay.answerConfirms = false;
    await turnOn(h);
    const shown = newHookAsk();
    expect(await h.remote.keepHook(A, "github", SECRET, shown)).toBe("kept");
    h.remote.hookRoad().confirm(A, shown);
    await waitFor(() => h.relay.sent("confirm").length === 1);
    // the relay lets the address go by itself before it acknowledged the confirm; a new secret for it is asked, and the
    // confirm goes again just before it, for an address the relay no longer keeps
    h.relay.hooks = [];
    h.relay.answerConfirms = true;
    expect(await h.remote.keepHook(A, "github", "test-only-hook-secret-abcdefghij")).toBe("kept");
    expect(h.relay.sent("confirm")).toEqual([{ t: "confirm", v: 1, id: A, ask: shown }, { t: "confirm", v: 1, id: A, ask: shown }]);
    await settle();
    // acknowledged, and the card goes on asking: nobody was shown the secret the address holds now
    expect(h.remote.snapshot().unreadableHooks).toEqual([A]);
  });

  it("lets the page confirm the version kept last while a later keep was refused, since the server holds that secret still (CodeRabbit on #161)", async () => {
    const h = macHarness({ hooks: desk([A]).desk });
    h.relay.hooks = [A];
    h.relay.unreadable = [A];
    await turnOn(h);
    const kept = newHookAsk();
    const refused = newHookAsk();
    expect(await h.remote.keepHook(A, "github", SECRET, kept)).toBe("kept");
    // a second keep starts before the first's page confirmed, and the relay refuses it
    h.relay.answerHooks = false;
    const second = h.remote.keepHook(A, "github", "test-only-hook-secret-abcdefghij", refused);
    await settle();
    h.relay.tellMac({ t: "error", v: 1, code: "hook_failed", id: A, ask: refused });
    expect(await second).toBe("hook_failed");
    h.remote.hookRoad().confirm(A, kept);
    await waitFor(() => h.remote.snapshot().unreadableHooks === undefined);
    expect(h.relay.sent("confirm")).toEqual([{ t: "confirm", v: 1, id: A, ask: kept }]);
  });

  it("is answered by a test relay that, as the real one, drops an address's mark when it lets the address go (CodeRabbit on #161)", async () => {
    const h = macHarness({ hooks: desk([A, B]).desk });
    h.relay.hooks = [A, B];
    h.relay.unreadable = [A, B];
    await turnOn(h);
    await waitFor(() => h.remote.snapshot().unreadableHooks?.length === 2);
    expect(h.remote.dropHook(A)).toBe(true);
    const ask = newHookAsk();
    expect(await h.remote.keepHook(B, "github", SECRET, ask)).toBe("kept");
    h.remote.hookRoad().confirm(B, ask);
    // the list the relay says once B's mark is lifted holds neither: A's went with its address
    await waitFor(() => h.remote.snapshot().unreadableHooks === undefined);
  });

  describe("what 109b's reviews left (item 109c)", () => {
    const said = (h: ReturnType<typeof macHarness>) => h.relay.fromMacText.filter((m) => m.t === "confirm" || m.t === "revert");
    /** Cuts the link and lets it come back, as a short drop of the network does. */
    async function reconnect(h: ReturnType<typeof macHarness>) {
      h.relay.cut();
      await waitFor(() => h.remote.snapshot().link === "waiting");
      h.clock.advance(1_000);
      await waitFor(() => h.remote.snapshot().link === "ready");
      await settle();
    }

    it("keeps a confirm the relay has not acknowledged where it outlives the app, and the next life sends it at its first ready", async () => {
      const settles = memoryHookSettleStore();
      const h = macHarness({ hooks: desk([A]).desk, settles });
      h.relay.hooks = [A];
      h.relay.answerConfirms = false;
      await turnOn(h);
      const ask = newHookAsk();
      expect(await h.remote.keepHook(A, "github", SECRET, ask)).toBe("kept");
      // kept in time and not yet shown: noted with nothing decided
      expect(settles.read()).toEqual({ [A]: [{ ask, kind: "github" }] });
      h.remote.hookRoad().confirm(A, ask);
      await waitFor(() => said(h).length === 1);
      expect(settles.read()).toEqual({ [A]: [{ ask, kind: "github", by: "confirm" }] });
      // the app quits before the relay acknowledged it, and starts again
      h.remote.turnOff();
      const next = macHarness({ hooks: desk([A]).desk, settles });
      next.relay.hooks = [A];
      await turnOn(next);
      await waitFor(() => said(next).length === 1);
      expect(said(next)).toEqual([{ t: "confirm", v: 1, id: A, ask }]);
      // acknowledged, it is kept no more
      expect(settles.read()).toEqual({});
    });

    it("finishes as its kind is a keep an earlier life left undecided: a GitHub secret nobody can be shown now is reverted, a pasted Stripe one confirmed", async () => {
      const [askA, askB] = [newHookAsk(), newHookAsk()];
      const settles = memoryHookSettleStore({ [A]: [{ ask: askA, kind: "github" }], [B]: [{ ask: askB, kind: "stripe" }] });
      const h = macHarness({ hooks: desk([A, B]).desk, settles });
      expect(settles.read()).toEqual({ [A]: [{ ask: askA, kind: "github", by: "revert" }], [B]: [{ ask: askB, kind: "stripe", by: "confirm" }] });
      h.relay.hooks = [A, B];
      await turnOn(h);
      await waitFor(() => said(h).length === 2);
      expect(said(h)).toEqual([{ t: "revert", v: 1, id: A, ask: askA }, { t: "confirm", v: 1, id: B, ask: askB }]);
      await waitFor(() => Object.keys(settles.read()).length === 0);
    });

    it("reverts a GitHub keep whose answer was lost and confirms a Stripe one, and finishes nothing the relay refused", async () => {
      const settles = memoryHookSettleStore();
      const h = macHarness({ hooks: desk([A, B, C]).desk, settles });
      h.relay.hooks = [A, B, C];
      h.relay.answerHooks = false;
      h.relay.answerConfirms = false;
      await turnOn(h);
      const [github, stripe, refused] = [newHookAsk(), newHookAsk(), newHookAsk()];
      const one = h.remote.keepHook(A, "github", SECRET, github);
      const two = h.remote.keepHook(B, "stripe", SECRET, stripe);
      await settle();
      h.clock.advance(HOOK_ANSWER_MS);
      expect([await one, await two]).toEqual(["timeout", "timeout"]);
      await settle();
      // the server may have kept either all the same: nobody was shown GitHub's, and Stripe's is the one the person pasted
      expect(said(h)).toEqual([{ t: "revert", v: 1, id: A, ask: github }, { t: "confirm", v: 1, id: B, ask: stripe }]);
      // a keep the relay refused left nothing at the server to finish
      const three = h.remote.keepHook(C, "github", SECRET, refused);
      await settle();
      h.relay.tellMac({ t: "error", v: 1, code: "hook_taken", id: C, ask: refused });
      expect(await three).toBe("hook_taken");
      await settle();
      expect(said(h)).toHaveLength(2);
      expect(Object.keys(settles.read())).toEqual([A, B]);
      // the switch going off ends a wait: that keep may have reached the server too, so it is finished at the next ready
      const four = h.remote.keepHook(C, "github", SECRET, refused);
      h.remote.turnOff();
      expect(await four).toBe("down");
      expect(settles.read()[C]).toEqual([{ ask: refused, kind: "github", by: "revert" }]);
    });

    it("reverts a kept secret no page showed, and then neither confirms nor reverts that keep again", async () => {
      const settles = memoryHookSettleStore();
      const h = macHarness({ hooks: desk([A]).desk, settles });
      h.relay.hooks = [A];
      await turnOn(h);
      const ask = newHookAsk();
      expect(await h.remote.keepHook(A, "github", SECRET, ask)).toBe("kept");
      h.remote.hookRoad().revert(A, ask);
      await waitFor(() => said(h).length === 1);
      expect(said(h)).toEqual([{ t: "revert", v: 1, id: A, ask }]);
      await waitFor(() => Object.keys(settles.read()).length === 0);
      h.remote.hookRoad().confirm(A, ask);
      h.remote.hookRoad().revert(A, ask);
      await settle();
      expect(said(h)).toHaveLength(1);
    });

    it("sends again what the relay left unanswered on a timer that waits a minute, then twice as long each time up to an hour", async () => {
      const h = macHarness({ hooks: desk([A]).desk });
      h.relay.hooks = [A];
      h.relay.answerConfirms = false;
      await turnOn(h);
      const ask = newHookAsk();
      expect(await h.remote.keepHook(A, "github", SECRET, ask)).toBe("kept");
      h.remote.hookRoad().confirm(A, ask);
      await waitFor(() => said(h).length === 1);
      let sent = 1;
      for (const wait of [1, 2, 4, 8, 16, 32, 60, 60].map((minutes) => minutes * 60_000)) {
        h.clock.advance(wait - 1);
        await settle();
        expect(said(h)).toHaveLength(sent);
        h.clock.advance(1);
        sent += 1;
        await waitFor(() => said(h).length === sent);
      }
      expect(said(h).every((m) => m.t === "confirm" && m.ask === ask)).toBe(true);
      expect([SETTLE_RETRY_MS, SETTLE_RETRY_MAX_MS]).toEqual([60_000, 3_600_000]);
      // acknowledged at last: nothing more is sent, however long the link stays up
      h.relay.answerConfirms = true;
      h.clock.advance(SETTLE_RETRY_MAX_MS);
      await waitFor(() => said(h).length === sent + 1);
      h.clock.advance(3 * SETTLE_RETRY_MAX_MS);
      await settle();
      expect(said(h)).toHaveLength(sent + 1);
    });

    it("sends one of each at a ready however long the link was down or however often it came back, and starts the waits over", async () => {
      const h = macHarness({ hooks: desk([A, B]).desk });
      h.relay.hooks = [A, B];
      h.relay.answerConfirms = false;
      await turnOn(h);
      const [askA, askB] = [newHookAsk(), newHookAsk()];
      expect(await h.remote.keepHook(A, "github", SECRET, askA)).toBe("kept");
      expect(await h.remote.keepHook(B, "github", SECRET, askB)).toBe("kept");
      h.remote.hookRoad().confirm(A, askA);
      h.remote.hookRoad().revert(B, askB);
      await waitFor(() => said(h).length === 2);
      // the timer has doubled its wait twice by now
      h.clock.advance(3 * 60_000);
      await waitFor(() => said(h).length === 6);
      // down for six hours: nothing goes meanwhile
      h.relay.reachable = false;
      h.relay.cut();
      await waitFor(() => h.remote.snapshot().link !== "ready");
      h.clock.advance(6 * 3_600_000);
      await settle();
      expect(said(h)).toHaveLength(6);
      // back: one of each, not one for every wait missed. The clock moves a second at a time, so the link's own wait for
      // the relay's hello does not run out before the relay's words reach it.
      h.relay.reachable = true;
      for (let i = 0; i < 120 && h.remote.snapshot().link !== "ready"; i++) {
        h.clock.advance(1_000);
        await settle();
      }
      expect(h.remote.snapshot().link).toBe("ready");
      await settle();
      expect(said(h)).toHaveLength(8);
      // and twice more in quick succession, one of each every time
      await reconnect(h);
      await reconnect(h);
      expect(said(h)).toHaveLength(12);
      // the waits started over: the next try is a minute after the last ready, and sends one of each
      h.clock.advance(60_000 - 1);
      await settle();
      expect(said(h)).toHaveLength(12);
      h.clock.advance(1);
      await waitFor(() => said(h).length === 14);
      await settle();
      expect(said(h)).toHaveLength(14);
      expect(said(h).slice(-2)).toEqual([{ t: "confirm", v: 1, id: A, ask: askA }, { t: "revert", v: 1, id: B, ask: askB }]);
    });
  });
});

describe("pairing in the shell (item 206h)", () => {
  it("asks the core's pairing, never the page's, and ends it with the switch", async () => {
    const calls: string[] = [];
    const core: CoreGate = {
      admit: async () => ({ refused: "not_taken" }),
      grace: async () => false,
      renew: async () => false,
      end: () => {},
      reset: () => {},
      pairing: (deps) => ({
        view: { phase: "idle" },
        doorId: null,
        async start() {
          calls.push("start");
          deps.onView({ phase: "showing", link: "https://dev.manut.xyz/app/#pair=made-up", expiresAt: 1 });
          return true;
        },
        cancel: () => calls.push("cancel"),
        takeStream: () => false,
        ownsStream: () => false,
        streamClosed: () => {},
        onFrame: () => {},
        typeCode: async (typed) => { calls.push(`code ${typed}`); return true; },
      }),
    };
    const h = macHarness({ core });
    await turnOn(h);
    expect(await h.remote.startPairing()).toBe(true);
    expect(h.remote.snapshot().pairing).toEqual({ phase: "showing", link: "https://dev.manut.xyz/app/#pair=made-up", expiresAt: 1 });
    expect(await h.remote.typeCode("1234")).toBe(true);
    h.remote.turnOff();
    expect(calls).toEqual(["start", "code 1234", "cancel"]);
    expect(h.remote.snapshot().pairing).toEqual({ phase: "idle" });
  });
});
