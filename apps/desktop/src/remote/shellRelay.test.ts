// The relay's road when the shell holds the socket (item 206d): what the page says to the shell, what it takes from it,
// and a host whose phone's session the shell answers and which goes on across a reload of the page.
import { describe, expect, it } from "vitest";
import { ShellRelayLink, type ShellRelayEvents } from "./shellRelay";
import { toBase64 } from "./coreChannel";
import type { CoreGate } from "./coreGate";
import type { RelayRoad } from "./link";
import type { RemoteMode } from "./host";
import { macHarness } from "./testkit/harness";
import { settle } from "./testkit/clock";

const DEVICE = "D1E2F3A4-B5C6-4D7E-8F90-A1B2C3D4E5F6";
const STRANGER = "0A0B0C0D-0E0F-4A1B-8C2D-3E4F5A6B7C8D";
const HASH = "A".repeat(43);
const HOOK = "h".repeat(43);
const encoder = new TextEncoder();
const decoder = new TextDecoder();

type Call = [string, Record<string, unknown> | undefined];

/** A shell that answers each command as `answers` says, and keeps every call. */
function fakeShell(answers: Record<string, (args?: Record<string, unknown>) => unknown> = {}) {
  const said: Call[] = [];
  let onEvent: ((event: unknown) => void) | null = null;
  let resolveStart: ((value: unknown) => void) | null = null;
  const invoke = async <T,>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
    said.push([cmd, args]);
    if (cmd === "remote_relay_start" && !answers[cmd]) {
      return new Promise<T>((resolve) => { resolveStart = resolve as (value: unknown) => void; });
    }
    const answer = answers[cmd];
    return (answer ? answer(args) : undefined) as T;
  };
  return {
    said,
    invoke,
    channel: (handler: (event: unknown) => void) => { onEvent = handler; return "the channel"; },
    emit: (event: unknown) => onEvent?.(event),
    attach: (attached: unknown) => resolveStart?.(attached),
    sent: () => said.filter(([cmd]) => cmd === "remote_relay_send").map(([, args]) => args?.message),
  };
}

function recorder(): ShellRelayEvents & { log: unknown[][] } {
  const log: unknown[][] = [];
  return {
    log,
    onOpen: (...a) => log.push(["open", ...a]),
    onFrame: (stream, payload) => log.push(["frame", stream, decoder.decode(payload)]),
    onClose: (...a) => log.push(["close", ...a]),
    onState: (...a) => log.push(["state", ...a]),
    onSession: (...a) => log.push(["session", ...a]),
    onMessage: (stream, message) => log.push(["message", stream, decoder.decode(message)]),
    onHooks: (...a) => log.push(["hooks", ...a]),
    onUnreadable: (...a) => log.push(["unreadable", ...a]),
    onPushGone: (...a) => log.push(["pushGone", ...a]),
    onDelivery: (...a) => log.push(["delivery", ...a]),
  };
}

function road(shell: ReturnType<typeof fakeShell>, mode: RemoteMode = "phones") {
  const events = recorder();
  return { link: new ShellRelayLink({ invoke: shell.invoke, channel: shell.channel, mode, events }), events };
}

describe("ShellRelayLink", () => {
  it("starts the shell's socket in its mode, and says again what the relay must hear once the shell has it", async () => {
    const shell = fakeShell();
    const { link, events } = road(shell);
    // Said before the start, as the roads say them when a road is added: kept, and said once the shell answers.
    link.allowDevice(DEVICE, HASH);
    link.setWebPush(DEVICE, "https://push.example/x");
    link.setPresence("available", 5.7);
    link.start();
    await settle();
    expect(shell.said).toEqual([["remote_relay_start", { mode: "phones", devices: [{ id: DEVICE, tokenHash: HASH }], events: "the channel" }]]);
    // An event that comes before the start's answer waits for it, and is handled after it.
    shell.emit({ t: "state", state: "ready" });
    expect(events.log).toEqual([["state", "connecting"]]);
    shell.attach({ state: "connecting", sessions: [], queued: [] });
    await settle();
    expect(shell.sent()).toEqual([
      { t: "device", v: 1, id: DEVICE, tokenHash: HASH },
      { t: "webpush", v: 1, id: DEVICE, endpoint: "https://push.example/x" },
      { t: "status", v: 1, state: "available", at: 5 },
    ]);
    expect(events.log).toEqual([["state", "connecting"], ["state", "ready"]]);
    expect(link.isReady).toBe(true);
    // While up, each goes at once.
    link.revokeDevice(DEVICE);
    expect(link.push([DEVICE, "not a device"])).toBe(true);
    expect(link.dropHook(HOOK)).toBe(true);
    await settle();
    expect(shell.sent().slice(3)).toEqual([
      { t: "revoke", v: 1, id: DEVICE },
      { t: "push", v: 1, kind: "decision", devices: [DEVICE] },
      { t: "unhook", v: 1, id: HOOK },
    ]);
  });

  it("is handed a reload's sessions and what waited, and the phone's messages whole, never its frames", async () => {
    const shell = fakeShell();
    const { link, events } = road(shell);
    link.start();
    await settle();
    shell.attach({
      state: "ready",
      sessions: [{ stream: 7, device: DEVICE, session: 41 }],
      queued: [{ t: "message", stream: 7, message: toBase64(encoder.encode("while reloading")) }, { t: "relay", message: { t: "webpush", v: 1, id: DEVICE, endpoint: null } }],
    });
    await settle();
    expect(events.log).toEqual([
      ["state", "connecting"],
      ["state", "ready"],
      ["session", 7, DEVICE, 41],
      ["message", 7, "while reloading"],
      ["pushGone", DEVICE, "webpush"],
    ]);
    // A message to the phone names its exact session, and goes whole.
    await link.sendMessage(7, 41, encoder.encode("answer"));
    expect(shell.said.at(-1)).toEqual(["remote_relay_message", { stream: 7, session: 41, message: toBase64(encoder.encode("answer")) }]);
    // Another session's id, or a stream with none, is refused before anything reaches the shell.
    await expect(link.sendMessage(7, 40, encoder.encode("x"))).rejects.toThrow("closed");
    await expect(link.sendMessage(8, 41, encoder.encode("x"))).rejects.toThrow("closed");
    // A raw frame on a phone's session is refused: only the pairing door's stream takes one.
    expect(link.sendFrame(7, encoder.encode("x"))).toBe(false);
    // A message for a stream with no session, or not base64, is not handed on.
    shell.emit({ t: "message", stream: 9, message: toBase64(encoder.encode("x")) });
    shell.emit({ t: "message", stream: 7, message: "!!!" });
    expect(events.log.slice(5)).toEqual([["close", 7, "closed"]]);
    expect(shell.said.at(-1)).toEqual(["remote_relay_close", { stream: 7 }]);
  });

  it("hands the page no raw stream, the pairing door's included, and every session ends when the socket drops or the road stops", async () => {
    const shell = fakeShell();
    const { link, events } = road(shell);
    link.start();
    await settle();
    shell.attach({ state: "ready", sessions: [], queued: [] });
    await settle();
    // The pairing door's stream ends in the shell (item 206h): an `open` or a `frame` reaches nothing, and the page sends none.
    shell.emit({ t: "open", stream: 9, device: STRANGER });
    shell.emit({ t: "frame", stream: 9, payload: toBase64(encoder.encode("door")) });
    expect(link.sendFrame(9, encoder.encode("reply"))).toBe(false);
    expect(shell.said.some(([cmd]) => cmd === "remote_relay_frame")).toBe(false);
    link.closeStream(9);
    expect(shell.said.some(([cmd]) => cmd === "remote_relay_close")).toBe(false);
    shell.emit({ t: "session", stream: 7, device: DEVICE, session: 3 });
    // Anything not in its shape is not handed on.
    for (const bad of [{ t: "session", stream: -1, device: DEVICE, session: 3 }, { t: "session", stream: 8, device: "lower", session: 3 }, { t: "session", stream: 8, device: DEVICE, session: 0 },
      { t: "open", stream: 1.5, device: STRANGER }, { t: "frame", stream: 10, payload: "AAAA" }, { t: "nonsense" }, null, "text"]) shell.emit(bad);
    expect(events.log.slice(2)).toEqual([["session", 7, DEVICE, 3]]);
    shell.emit({ t: "state", state: "waiting" });
    expect(events.log.slice(3)).toEqual([["state", "waiting"], ["close", 7, "closed"]]);
    link.stop();
    await settle();
    expect(shell.said.at(-1)).toEqual(["remote_relay_stop", undefined]);
    // After the stop, nothing that arrives reaches the host.
    shell.emit({ t: "open", stream: 1, device: STRANGER });
    expect(events.log.at(-1)).toEqual(["state", "stopped"]);
  });

  it("starts nothing for a road stopped before its turn, and a start and a stop go to the shell in the order they were made", async () => {
    const order: string[] = [];
    const shell = fakeShell({
      remote_relay_start: (args) => { order.push(`start ${String(args?.mode)}`); return { state: "connecting", sessions: [], queued: [] }; },
      remote_relay_stop: () => { order.push("stop"); },
    });
    // A mode change: the old road stops and a new one starts at once.
    const first = road(shell).link;
    first.start();
    first.stop();
    const second = road(shell, "hooks").link;
    second.start();
    await settle();
    await settle();
    expect(order).toEqual(["stop", "start hooks"]);
  });

  it("names every device it holds at the start, an empty list in the webhook-only mode, and revokes one removed before the answer", async () => {
    // Item 206k: a link the shell makes anew wants the saved phones from its first `ready`.
    const shell = fakeShell();
    const { link } = road(shell);
    link.allowDevice(DEVICE, HASH);
    link.allowDevice(STRANGER, HASH);
    link.start();
    await settle();
    expect(shell.said[0]?.[1]?.devices).toEqual([{ id: DEVICE, tokenHash: HASH }, { id: STRANGER, tokenHash: HASH }]);
    // Unpaired while the shell had not answered: nothing reached the shell then, so the revoke goes once it has.
    link.revokeDevice(STRANGER);
    expect(shell.sent()).toEqual([]);
    shell.attach({ state: "connecting", sessions: [], queued: [] });
    await settle();
    expect(shell.sent()).toEqual([{ t: "revoke", v: 1, id: STRANGER }, { t: "device", v: 1, id: DEVICE, tokenHash: HASH }]);

    const hooks = fakeShell();
    road(hooks, "hooks").link.start();
    await settle();
    expect(hooks.said[0]).toEqual(["remote_relay_start", { mode: "hooks", devices: [], events: "the channel" }]);
  });

  it("names the devices held when its turn comes, not when it was asked to start", async () => {
    let releaseStop: () => void = () => undefined;
    const shell = fakeShell({ remote_relay_stop: () => new Promise<void>((resolve) => { releaseStop = resolve; }) });
    const first = road(shell).link;
    first.start();
    await settle();
    // The first start is answered, so the stop's turn comes and it is held there, in the shell.
    shell.attach({ state: "connecting", sessions: [], queued: [] });
    await settle();
    first.stop();
    await settle();
    expect(shell.said.map(([cmd]) => cmd)).toEqual(["remote_relay_start", "remote_relay_stop"]);
    const second = road(shell).link;
    second.allowDevice(DEVICE, HASH);
    second.start();
    // Removed while the earlier stop held the turn: the start that follows names none.
    second.revokeDevice(DEVICE);
    await settle();
    expect(shell.said.filter(([cmd]) => cmd === "remote_relay_start")).toHaveLength(1);
    releaseStop();
    await settle();
    await settle();
    const starts = shell.said.filter(([cmd]) => cmd === "remote_relay_start");
    expect(starts).toHaveLength(2);
    expect(starts[1]?.[1]?.devices).toEqual([]);
  });

  it("stays down and says so when the shell refuses to start", async () => {
    const shell = fakeShell({ remote_relay_start: () => { throw "off"; } });
    const { link, events } = road(shell);
    link.start();
    await settle();
    await settle();
    expect(events.log).toEqual([["state", "connecting"], ["state", "stopped"]]);
    expect(link.isReady).toBe(false);
    link.allowDevice(DEVICE, HASH);
    await settle();
    expect(shell.sent()).toEqual([]);
  });
});

/** A relay road the test drives as the shell would: it keeps what the host sends each session. */
function standInShellRelay() {
  const made: { mode: RemoteMode; events: ShellRelayEvents; sent: [number, number, string][]; started: number; stopped: number }[] = [];
  const relay = (mode: RemoteMode, events: ShellRelayEvents): RelayRoad => {
    const entry = { mode, events, sent: [] as [number, number, string][], started: 0, stopped: 0 };
    made.push(entry);
    return {
      state: "ready",
      isReady: true,
      start: () => { entry.started += 1; events.onState("ready"); },
      stop: () => { entry.stopped += 1; },
      allowDevice: () => undefined, revokeDevice: () => undefined, setWebPush: () => undefined, setApnsToken: () => undefined,
      push: () => false, activity: () => false, setPresence: () => undefined,
      keepHook: () => false, dropHook: () => false, confirmHook: () => false, revertHook: () => false, taken: () => undefined,
      sendFrame: () => false, closeStream: () => undefined,
      sendMessage: async (stream, session, message) => { entry.sent.push([stream, session, decoder.decode(message)]); },
    };
  };
  return { made, relay };
}

const RECORD = {
  id: DEVICE, name: "iPhone", pairedAt: 1, lastSeen: null, k: "ab".repeat(32), tokenHash: HASH, credentialId: "AAAA",
  publicKey: "A".repeat(87), signCount: 0,
};

/** A gate that lets every request through, beside the relay road the test hands in. */
function gateWith(relay: CoreGate["relay"]): CoreGate {
  return {
    admit: async () => ({ passkey: "none", epoch: 0 }),
    grace: async () => false,
    renew: async () => true,
    end: () => undefined,
    reset: () => undefined,
    relay,
  };
}

describe("a host whose relay socket is the shell's", () => {
  async function onWithPhone(relay: CoreGate["relay"]) {
    const h = macHarness({ core: gateWith(relay) });
    await h.keyring.setSwitch(true);
    await h.keyring.setPairing(true);
    await h.keyring.addDevice(RECORD);
    await h.remote.turnOn();
    await settle();
    return h;
  }

  it("takes the shell's sessions open, answers their messages through the shell, and dials no socket of its own", async () => {
    const stand = standInShellRelay();
    const h = await onWithPhone(stand.relay);
    expect(h.relay.macConnected).toBe(false);
    expect(stand.made).toHaveLength(1);
    const shell = stand.made[0]!;
    expect(shell.mode).toBe("phones");
    expect(shell.started).toBe(1);
    shell.events.onSession(7, DEVICE, 41);
    await settle();
    // The phone hears where the tailnet's door is, inside its channel, through the shell, for exactly that session.
    expect(shell.sent).toEqual([[7, 41, JSON.stringify({ t: "road", name: null })]]);
    expect(h.remote.snapshot().phones.find((p) => p.id === DEVICE)?.connected).toBe(true);
    // A request that came whole is answered whole.
    shell.events.onMessage(7, encoder.encode(JSON.stringify({ t: "nonsense", id: 1 })));
    await settle();
    expect(shell.sent.length).toBe(2);
    expect(shell.sent[1]![0]).toBe(7);
    expect(shell.sent[1]![1]).toBe(41);
    // The stream ends at the road: the session is gone.
    shell.events.onClose(7, "closed");
    await settle();
    expect(h.remote.snapshot().phones.find((p) => p.id === DEVICE)?.connected).toBe(false);
  });

  it("refuses a session for a phone its own record does not keep, and serves none in the webhook-only mode", async () => {
    const stand = standInShellRelay();
    const h = await onWithPhone(stand.relay);
    stand.made[0]!.events.onSession(8, STRANGER, 5);
    await settle();
    expect(stand.made[0]!.sent).toEqual([]);
    await h.remote.turnOn("hooks");
    await settle();
    expect(stand.made[0]!.stopped).toBe(1);
    expect(stand.made[1]!.mode).toBe("hooks");
    stand.made[1]!.events.onSession(9, DEVICE, 6);
    await settle();
    expect(stand.made[1]!.sent).toEqual([]);
  });

  it("goes on across a reload: the next page's host is handed the session and answers it with no new handshake", async () => {
    const stand = standInShellRelay();
    await onWithPhone(stand.relay);
    stand.made[0]!.events.onSession(7, DEVICE, 41);
    await settle();
    // The page reloads: a new host is made, and the shell, whose socket and session went on, hands it the session.
    await onWithPhone(stand.relay);
    expect(stand.made[0]!.stopped).toBe(0);
    stand.made[1]!.events.onSession(7, DEVICE, 41);
    stand.made[1]!.events.onMessage(7, encoder.encode(JSON.stringify({ t: "nonsense", id: 2 })));
    await settle();
    expect(stand.made[1]!.sent.map(([stream, session]) => [stream, session])).toEqual([[7, 41], [7, 41]]);
  });
});
