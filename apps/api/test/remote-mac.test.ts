import { SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { decisionChallenge, fromBase64Url } from "@manut/remote-channel";
import { RemoteMac } from "../../desktop/src/remote/host";
import { memoryKeyring } from "../../desktop/src/remote/keys";
import type { RelaySocket } from "../../desktop/src/remote/link";
import { FakeChats, PLAIN } from "../../desktop/src/remote/testkit/chats";
import { type PhoneSocket, TestPhone } from "../../desktop/src/remote/testkit/phone";
import { MachineTerminals } from "../../desktop/src/remote/terminals";
import { MachineViews } from "../../desktop/src/remote/views";
import type { MachineSimulators } from "../../desktop/src/remote/simulators";
import type { MachineFiles } from "../../desktop/src/remote/files";
import type { MachineEditors } from "../../desktop/src/remote/editors";
import { newGitHubSecret, newHookId, type HookDelivery, type HookDesk } from "../../desktop/src/workflows/hooks";
import { waitUntil } from "./wait";

/// The Mac's side of reaching it from a phone (item 78b, apps/desktop/src/remote/), run against the REAL relay object in
/// workerd: the Mac is the desktop's own RemoteMac, with a keyring in memory and chats a test controls, and the phone is
/// built from `@manut/remote-channel` and a stand-in passkey (testkit/phone.ts). They pair through the relay, open a
/// session through it, and do each of the six requests. Every message either side sent or received through the relay
/// is kept, and none may carry a chat's words, an ask's, the phone's name or any key in a form anyone can read.
///
/// Every key here is made for the test. The relay is on in the test configuration (wrangler.test.json).

const ORIGIN = "https://dev.manut.xyz";
const RP = { id: "dev.manut.xyz", origin: ORIGIN };

type Carried = { side: "mac" | "phone"; way: "sent" | "received"; data: string | Uint8Array };

/// A documentation-only IPv6 /64 of its own for each socket, so no test meets another's upgrade limit.
function source(): string {
  const [a = 0, b = 0, c = 0, d = 0] = crypto.getRandomValues(new Uint16Array(4));
  return `2001:db8:${a.toString(16)}:${b.toString(16)}:${c.toString(16)}::${d.toString(16)}`;
}

/// A workerd client socket as the shape the Mac's link and the test phone take, keeping every message it carried.
function socketTo(path: string, side: Carried["side"], carried: Carried[]): RelaySocket & PhoneSocket {
  let ws: WebSocket | null = null;
  const waiting: (string | Uint8Array)[] = [];
  let closed = false;
  const socket: RelaySocket & PhoneSocket = {
    binaryType: "arraybuffer",
    onmessage: null,
    onclose: null,
    onerror: null,
    send(data) {
      carried.push({ side, way: "sent", data: typeof data === "string" ? data : data.slice() });
      if (ws) ws.send(data as string | Uint8Array<ArrayBuffer>);
      else waiting.push(data);
    },
    close(code, reason) {
      closed = true;
      try {
        ws?.close(code ?? 1000, reason ?? "");
      } catch {
        // Already closed.
      }
    },
  };
  void SELF.fetch(`https://relay.test${path}`, { headers: { upgrade: "websocket", "cf-connecting-ip": source() } }).then((response) => {
    const client = response.webSocket;
    if (!client) {
      socket.onclose?.({ code: 1006, reason: "" });
      return;
    }
    ws = client;
    client.binaryType = "arraybuffer";
    client.accept();
    client.addEventListener("message", (event) => {
      const data = typeof event.data === "string" ? event.data : new Uint8Array(event.data as ArrayBuffer);
      carried.push({ side, way: "received", data: typeof data === "string" ? data : data.slice() });
      socket.onmessage?.({ data: typeof data === "string" ? data : data.slice().buffer });
    });
    client.addEventListener("close", (event) => socket.onclose?.({ code: event.code, reason: event.reason }));
    if (closed) client.close(1000, "");
    for (const data of waiting.splice(0)) client.send(data as string | Uint8Array<ArrayBuffer>);
  });
  return socket;
}

function contains(hay: Uint8Array, needle: Uint8Array): boolean {
  if (needle.length === 0 || needle.length > hay.length) return false;
  outer: for (let i = 0; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const toB64Url = (bytes: Uint8Array) => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
};

/// A Mac on the real relay, switched on and through its hello.
async function macOnRelay(carried: Carried[] = [], terminals?: MachineTerminals, views?: MachineViews, simulators?: MachineSimulators, hooks?: HookDesk, files?: MachineFiles, editors?: MachineEditors) {
  const keyring = memoryKeyring();
  const chats = new FakeChats();
  const remote = new RemoteMac({
    keyring,
    origin: ORIGIN,
    connect: (url) => socketTo(new URL(url.replace(/^wss:/, "https:")).pathname, "mac", carried),
    probe: async () => "on",
    chats,
    actions: chats.actions,
    ...(terminals ? { terminals } : {}),
    ...(views ? { views } : {}),
    ...(simulators ? { simulators } : {}),
    ...(hooks ? { hooks } : {}),
    ...(files ? { files } : {}),
    ...(editors ? { editors } : {}),
    now: () => Date.now(),
  });
  await remote.turnOn();
  await waitUntil(() => expect(remote.snapshot().link).toBe("ready"), { timeout: 5_000 });
  return { remote, keyring, chats, carried };
}

/// Dials the relay as a phone with `device` and `token`, and says how the relay answered: `ready`, or its close code.
async function dialAs(hostId: string, device: string, token: string): Promise<string | number> {
  const socket = socketTo(`/relay/v1/hosts/${hostId}/phone`, "phone", []);
  const answer = new Promise<string | number>((resolve) => {
    socket.onmessage = (event) => resolve(typeof event.data === "string" ? (JSON.parse(event.data) as { t: string }).t : "binary");
    socket.onclose = (event) => resolve(event.code);
  });
  socket.send(JSON.stringify({ t: "hello", v: 1, device, token }));
  const result = await answer;
  socket.close(1000, "");
  return result;
}

describe("the Mac and a phone through the real relay", () => {
  it("pair, open a session and do each of the six requests, and no readable word or key crosses the relay", async () => {
    const { remote, keyring, chats, carried } = await macOnRelay();

    // Pairing: the code through the relay's one-use door, the four digits typed at the Mac, the passkey back.
    const phone = new TestPhone({ name: "Somchai's iPhone", connect: (host) => socketTo(`/relay/v1/hosts/${host}/phone`, "phone", carried) });
    expect(await remote.startPairing()).toBe(true);
    const view = remote.snapshot().pairing;
    if (view.phase !== "showing") throw new Error("no code");
    let pairingSecret: Uint8Array | null = null;
    const outcome = await phone.pair(view.link, (code) => remote.typeCode(code), { rp: RP, before: (offer) => (pairingSecret = offer.secret.slice()) });
    expect(outcome).toBe("paired");
    expect(remote.snapshot().phones.map((p) => p.name)).toEqual(["Somchai's iPhone"]);
    expect(remote.snapshot().pairing).toEqual({ phase: "paired", name: "Somchai's iPhone" });

    // A session with K, and the six requests.
    const session = await phone.connect();
    await waitUntil(() => expect(remote.snapshot().phones[0]?.connected).toBe(true), { timeout: 5_000 });
    const list = await session.request({ t: "list" });
    expect(list).toMatchObject({ t: "chats", chats: [{ chat: "buddy", title: PLAIN.title, state: "needs_you" }, { chat: "kit", state: "done" }] });
    const opened = await session.request({ t: "open", chat: "buddy" });
    expect(opened.t).toBe("chat");
    const chat = opened.view as { messages: { text: string }[]; asks: { id: string; revision: number; command?: string }[]; step: string };
    expect(chat.messages.map((m) => m.text)).toEqual([PLAIN.message, PLAIN.reply]);
    expect(chat.asks.find((a) => a.id === "req-1")?.command).toBe(PLAIN.command);
    const caught = await session.request({ t: "catchup", chat: "buddy", cursor: opened.cursor });
    expect(caught).toMatchObject({ t: "events", events: [] });
    expect(await phone.allow(session, { chat: "buddy", ask: "req-1", revision: 1 })).toMatchObject({ t: "done" });
    // An answer to a question needs Face ID as an Allow does: alone, the request is answered with a challenge.
    expect(await session.request({ t: "reply", chat: "buddy", ask: "q-1", revision: 1, answer: "Friday" })).toMatchObject({ t: "challenge" });
    expect(await phone.answer(session, { chat: "buddy", ask: "q-1", revision: 1 }, { answer: "Friday" })).toMatchObject({ t: "done" });
    expect(await session.request({ t: "stop", chat: "buddy" })).toMatchObject({ t: "done" });
    expect(await session.request({ t: "always", chat: "buddy", ask: "req-1" })).toMatchObject({ t: "refused", request: "always", reason: "stays_on_mac" });
    expect(chats.done).toEqual([
      { action: "allowOnce", chat: "buddy", ask: "req-1", by: phone.deviceId },
      { action: "answer", chat: "buddy", ask: "q-1", by: phone.deviceId, answer: "Friday" },
      { action: "stop", chat: "buddy" },
    ]);

    // Unpair: the Mac ends the session itself, and the relay is told.
    await remote.unpair(phone.deviceId!);
    await waitUntil(() => expect(session.inbox.closed).not.toBeNull(), { timeout: 5_000 });
    remote.turnOff();

    // Nothing readable crossed: not a chat's or an ask's words, not the phone's name, not K, the code's secret or the
    // Mac's relay key.
    const { secret } = phone.secrets();
    const hostKey = keyring.doc()!.host!;
    const words = [PLAIN.title, PLAIN.message, PLAIN.reply, PLAIN.command, PLAIN.question, "Reading the price list", "Somchai", "Friday"];
    const keys = [secret!, pairingSecret!];
    expect(carried.length).toBeGreaterThan(20);
    // The opened chat crossed as one sealed frame, larger than any handshake message.
    expect(carried.some((c) => c.side === "phone" && c.way === "received" && c.data instanceof Uint8Array && c.data.length > 400)).toBe(true);
    for (const { data } of carried) {
      const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
      for (const word of words) expect(contains(bytes, new TextEncoder().encode(word)), word).toBe(false);
      for (const key of keys) {
        expect(contains(bytes, key)).toBe(false);
        for (const text of [toHex(key), toB64Url(key)]) expect(contains(bytes, new TextEncoder().encode(text))).toBe(false);
      }
      expect(contains(bytes, new TextEncoder().encode(hostKey.d))).toBe(false);
    }
  });

  it("a terminal opened from a phone sends what is typed and printed only sealed, and ends with the session (item 108f)", async () => {
    const carried: Carried[] = [];
    let print: (data: Uint8Array | string) => void = () => {};
    const shell = {
      start: vi.fn(async (_cwd: string | null, _cols: number, _rows: number, out: (data: Uint8Array | string) => void) => { print = out; return { id: 5 }; }),
      write: vi.fn(async () => {}), resize: vi.fn(async () => {}), close: vi.fn(async () => {}), ack: vi.fn(),
    };
    const terminals = new MachineTerminals(shell, async (project) => (project === null ? null : undefined),
      { set: (run, ms) => setTimeout(run, ms), clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>) });
    const { remote } = await macOnRelay(carried, terminals);
    const phone = new TestPhone({ name: "Somchai's iPhone", connect: (host) => socketTo(`/relay/v1/hosts/${host}/phone`, "phone", carried) });
    expect(await remote.startPairing()).toBe(true);
    const view = remote.snapshot().pairing;
    if (view.phase !== "showing") throw new Error("no code");
    expect(await phone.pair(view.link, (code) => remote.typeCode(code), { rp: RP })).toBe("paired");
    const id = phone.deviceId!;
    const session = await phone.connect();
    await waitUntil(() => expect(remote.snapshot().phones[0]?.connected).toBe(true), { timeout: 5_000 });

    // Paired as Answer, so a terminal is refused; Work alone is refused too; Work and Terminal, given at the Mac, opens one
    // after a passkey for exactly that opening.
    const open = { t: "term_open", project: null, cols: 80, rows: 24 };
    expect(await session.request(open)).toMatchObject({ t: "refused", reason: "level" });
    await remote.setLevel(id, "work");
    expect(await session.request(open)).toMatchObject({ t: "refused", reason: "level" });
    await remote.setTerminal(id, true);
    const challenge = await session.request(open);
    expect(challenge.t).toBe("challenge");
    const bytes = await decisionChallenge(fromBase64Url(String(challenge.nonce)), { deviceId: id, requestId: String(challenge.binding), revision: 1, optionId: String(challenge.option) });
    const proof = await phone.authenticator.get(RP, bytes);
    const opened = await session.request({ ...open, passkey: { challengeId: challenge.nonce, credentialId: toB64Url(proof.credentialId), clientDataJSON: toB64Url(proof.clientDataJSON),
      authenticatorData: toB64Url(proof.authenticatorData), signature: toB64Url(proof.signature) } });
    expect(opened.t).toBe("done");
    const terminal = String(opened.terminal);
    expect(shell.start).toHaveBeenCalledTimes(1);
    expect(shell.start.mock.calls[0]?.slice(0, 3)).toEqual([null, 80, 24]);

    // Typing goes in, printing comes out, across the real relay.
    expect(await session.request({ t: "term_input", terminal, data: "private-input-marker\r" })).toMatchObject({ t: "done" });
    expect(shell.write).toHaveBeenCalledWith(5, "private-input-marker\r");
    print("private-output-marker\r\n");
    const [printed] = await session.pushed(1);
    expect(printed).toMatchObject({ t: "term_output", terminal });
    expect(new TextDecoder().decode(fromBase64Url(String(printed!.data)))).toBe("private-output-marker\r\n");
    expect(remote.snapshot().terminals).toEqual([{ terminal, device: id }]);

    // The session going away takes the terminal with it.
    session.close();
    await waitUntil(() => expect(shell.close).toHaveBeenCalledWith(5), { timeout: 5_000 });
    expect(remote.snapshot().terminals).toEqual([]);
    remote.turnOff();

    // What crossed the relay held neither marker, as it was typed, as the shell printed it, or as base64url or hex of it.
    expect(carried.length).toBeGreaterThan(20);
    for (const { data } of carried) {
      const frame = typeof data === "string" ? new TextEncoder().encode(data) : data;
      for (const marker of ["private-input-marker", "private-output-marker"]) {
        const raw = new TextEncoder().encode(marker);
        for (const form of [raw, new TextEncoder().encode(toB64Url(raw)), new TextEncoder().encode(toHex(raw))]) expect(contains(frame, form), marker).toBe(false);
      }
    }
  });

  it("a preview from a phone's request sends its picture and typing only sealed, and ends with the session (item 108g)", async () => {
    const carried: Carried[] = [];
    // A raster by its signature, with words in it that no frame may carry readable: its bytes are the screen the person sees.
    const picture = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, ...new TextEncoder().encode("private-picture-marker"));
    const host = {
      open: vi.fn(async (_target: unknown) => ({ view: "native-view" })),
      picture: vi.fn(async (_view: string) => ({ mime: "image/png", data: toB64Url(picture), width: 8, height: 8 })),
      control: vi.fn(async () => {}), input: vi.fn(async () => true), close: vi.fn(async () => {}),
    };
    const views = new MachineViews(host, { set: (run, ms) => setTimeout(run, ms), clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>) });
    const { remote } = await macOnRelay(carried, undefined, views);
    const phone = new TestPhone({ name: "Somchai's iPhone", connect: (hostId) => socketTo(`/relay/v1/hosts/${hostId}/phone`, "phone", carried) });
    expect(await remote.startPairing()).toBe(true);
    const code = remote.snapshot().pairing;
    if (code.phase !== "showing") throw new Error("no code");
    expect(await phone.pair(code.link, (digits) => remote.typeCode(digits), { rp: RP })).toBe("paired");
    const id = phone.deviceId!;
    const session = await phone.connect();
    await waitUntil(() => expect(remote.snapshot().phones[0]?.connected).toBe(true), { timeout: 5_000 });

    // Paired as Answer, a preview is refused; at Work it opens after a passkey for exactly that port, and no address is asked.
    const open = { t: "view_open", port: 5173 };
    expect(await session.request(open)).toMatchObject({ t: "refused", reason: "level" });
    await remote.setLevel(id, "work");
    expect(await session.request({ ...open, url: "http://example.com/" })).toMatchObject({ t: "refused", reason: "malformed" });
    const challenge = await session.request(open);
    expect(challenge.t).toBe("challenge");
    const bytes = await decisionChallenge(fromBase64Url(String(challenge.nonce)), { deviceId: id, requestId: String(challenge.binding), revision: 1, optionId: String(challenge.option) });
    const proof = await phone.authenticator.get(RP, bytes);
    const opened = await session.request({ ...open, passkey: { challengeId: challenge.nonce, credentialId: toB64Url(proof.credentialId), clientDataJSON: toB64Url(proof.clientDataJSON),
      authenticatorData: toB64Url(proof.authenticatorData), signature: toB64Url(proof.signature) } });
    expect(opened.t).toBe("done");
    const view = String(opened.view);
    expect(host.open).toHaveBeenCalledWith({ port: 5173 });
    // The viewer's own name is not the shell's (the shell's never leaves the machine).
    expect(view).not.toBe("native-view");

    // Typing is dropped until Take control is held, and said to be (item 108l: not_taken, never done); then it reaches the window,
    // across the real relay.
    const type = { t: "view_input", view, action: { kind: "text", text: "private-typing-marker" } };
    expect(await session.request(type)).toMatchObject({ t: "refused", reason: "not_taken" });
    expect(host.input).not.toHaveBeenCalled();
    expect(await session.request({ t: "view_input", view, action: { kind: "control", held: true } })).toMatchObject({ t: "done" });
    expect(await session.request(type)).toMatchObject({ t: "done" });
    expect(host.input).toHaveBeenCalledWith("native-view", { kind: "text", text: "private-typing-marker" });

    // The picture comes in the client's own chunks and holds the marker once it is open on the phone's side.
    const shown = await session.request({ t: "view_input", view, action: { kind: "picture", frame: null, offset: 0 } });
    expect(shown).toMatchObject({ t: "done", picture: { mime: "image/png", total: picture.length, offset: 0 } });
    expect(new TextDecoder().decode(fromBase64Url(String((shown.picture as { data: string }).data)))).toContain("private-picture-marker");

    // The session going away takes the window with it.
    session.close();
    await waitUntil(() => expect(host.close).toHaveBeenCalledWith("native-view"), { timeout: 5_000 });
    remote.turnOff();

    // What crossed the relay held neither marker, as sent or as base64url or hex of it.
    expect(carried.length).toBeGreaterThan(20);
    for (const { data } of carried) {
      const frame = typeof data === "string" ? new TextEncoder().encode(data) : data;
      for (const marker of ["private-picture-marker", "private-typing-marker"]) {
        const raw = new TextEncoder().encode(marker);
        for (const form of [raw, new TextEncoder().encode(toB64Url(raw)), new TextEncoder().encode(toHex(raw))]) expect(contains(frame, form), marker).toBe(false);
      }
    }
  });

  it("a phone simulator's list and screen cross only sealed, and erasing one stays on the Mac (item 110)", async () => {
    const carried: Carried[] = [];
    const picture = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, ...new TextEncoder().encode("private-simulator-screen"));
    const SIM = "android:Private_Sim_Marker";
    const host = {
      open: vi.fn(async (_target: unknown) => ({ view: `${SIM}#1` })),
      picture: vi.fn(async (_view: string) => ({ mime: "image/png", data: toB64Url(picture), width: 8, height: 8 })),
      control: vi.fn(async () => {}), input: vi.fn(async () => true), close: vi.fn(async () => {}),
    };
    const simulators: MachineSimulators = {
      list: async () => ({ ios: "missing", android: "ready", devices: [{ id: SIM, name: "Private_Sim_Marker", platform: "android", system: "Android", state: "on" }] }),
      power: vi.fn(async () => null),
    };
    const views = new MachineViews(host, { set: (run, ms) => setTimeout(run, ms), clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>) });
    const { remote } = await macOnRelay(carried, undefined, views, simulators);
    const phone = new TestPhone({ name: "Somchai's iPhone", connect: (hostId) => socketTo(`/relay/v1/hosts/${hostId}/phone`, "phone", carried) });
    expect(await remote.startPairing()).toBe(true);
    const code = remote.snapshot().pairing;
    if (code.phase !== "showing") throw new Error("no code");
    expect(await phone.pair(code.link, (digits) => remote.typeCode(digits), { rp: RP })).toBe("paired");
    const id = phone.deviceId!;
    const session = await phone.connect();
    await waitUntil(() => expect(remote.snapshot().phones[0]?.connected).toBe(true), { timeout: 5_000 });

    // At Answer the simulators are refused whole; at Work they are listed, readable only inside the channel.
    expect(await session.request({ t: "sim_list" })).toMatchObject({ t: "refused", reason: "level" });
    await remote.setLevel(id, "work");
    expect(await session.request({ t: "sim_list" })).toMatchObject({ t: "simulators", simulators: { devices: [{ id: SIM, state: "on" }] } });
    expect(await session.request({ t: "sim_erase", simulator: SIM })).toMatchObject({ t: "refused", reason: "stays_on_mac" });

    // A simulator's screen opens after a passkey for exactly that simulator, and its picture is the machine's.
    const open = { t: "view_open", simulator: SIM };
    const challenge = await session.request(open);
    expect(challenge.t).toBe("challenge");
    const bytes = await decisionChallenge(fromBase64Url(String(challenge.nonce)), { deviceId: id, requestId: String(challenge.binding), revision: 1, optionId: String(challenge.option) });
    const proof = await phone.authenticator.get(RP, bytes);
    const opened = await session.request({ ...open, passkey: { challengeId: challenge.nonce, credentialId: toB64Url(proof.credentialId), clientDataJSON: toB64Url(proof.clientDataJSON),
      authenticatorData: toB64Url(proof.authenticatorData), signature: toB64Url(proof.signature) } });
    expect(opened.t).toBe("done");
    expect(host.open).toHaveBeenCalledWith({ simulator: SIM });
    const shown = await session.request({ t: "view_input", view: String(opened.view), action: { kind: "picture", frame: null, offset: 0 } });
    expect(new TextDecoder().decode(fromBase64Url(String((shown.picture as { data: string }).data)))).toContain("private-simulator-screen");
    session.close();
    await waitUntil(() => expect(host.close).toHaveBeenCalled(), { timeout: 5_000 });
    remote.turnOff();

    // Neither the simulator's name nor its screen crossed the relay readable, as sent or as base64url or hex of it.
    expect(carried.length).toBeGreaterThan(10);
    for (const { data } of carried) {
      const frame = typeof data === "string" ? new TextEncoder().encode(data) : data;
      for (const marker of ["Private_Sim_Marker", "private-simulator-screen"]) {
        const raw = new TextEncoder().encode(marker);
        for (const form of [raw, new TextEncoder().encode(toB64Url(raw)), new TextEncoder().encode(toHex(raw))]) expect(contains(frame, form), marker).toBe(false);
      }
      // and not the picture whole as the machine encoded it, whose marker sits after the PNG's signature
      expect(contains(frame, new TextEncoder().encode(toB64Url(picture))), "the encoded picture").toBe(false);
    }
  });

  it("a remote lane's paths and a file read from it and a save to it cross only sealed (items 278h and 278i)", async () => {
    const carried: Carried[] = [];
    const LANE = "agent:fix-cart";
    const PATH = "src/private-path-marker.ts";
    // The machine's files as the server sees them (files.ts's MachineFiles): this lane's chat and its one listed path, read
    // only while the session may. The reading itself (filesHost.ts, the shell's lane_files.rs) has its own tests; what this
    // checks is what of it crosses the relay.
    const files: MachineFiles = {
      check: (chat, path) => (chat !== LANE ? "no_lane" : path !== null && path !== PATH ? "path_refused" : null),
      list: async (_chat, may) => {
        const denied = may();
        return denied ? { ok: false, why: denied } : { ok: true, value: { paths: [PATH, "README.md"], cut: false } };
      },
      read: async (_chat, path, may) => {
        const denied = may();
        return denied ? { ok: false, why: denied } : { ok: true, value: { path, kind: "text", content: "const secretWord = \"private-file-marker\";\n", cut: false, hash: "a".repeat(64) } };
      },
      // Item 278i: a save, written while the session may, as the shell's own save answers one.
      save: async (_chat, _path, _content, _hash, may) => {
        const denied = may();
        return denied ? { ok: false, why: denied } : { ok: true, value: { status: "saved", hash: "b".repeat(64) } };
      },
    };
    const { remote } = await macOnRelay(carried, undefined, undefined, undefined, undefined, files);
    const phone = new TestPhone({ name: "Somchai's iPhone", connect: (hostId) => socketTo(`/relay/v1/hosts/${hostId}/phone`, "phone", carried) });
    expect(await remote.startPairing()).toBe(true);
    const code = remote.snapshot().pairing;
    if (code.phase !== "showing") throw new Error("no code");
    expect(await phone.pair(code.link, (digits) => remote.typeCode(digits), { rp: RP })).toBe("paired");
    const id = phone.deviceId!;
    const session = await phone.connect();
    await waitUntil(() => expect(remote.snapshot().phones[0]?.connected).toBe(true), { timeout: 5_000 });

    // Paired as Answer, a lane's files are refused whole; at Work its paths are listed with no passkey.
    expect(await session.request({ t: "files_list", chat: LANE })).toMatchObject({ t: "refused", reason: "level" });
    await remote.setLevel(id, "work");
    expect(await session.request({ t: "files_list", chat: LANE })).toMatchObject({ t: "files_list", files: { paths: [PATH, "README.md"], cut: false } });
    // A chat that is no lane, and a path its lane does not list, are refused before any passkey is asked for.
    expect(await session.request({ t: "file_read", chat: "buddy", path: PATH })).toMatchObject({ t: "refused", reason: "no_lane" });
    expect(await session.request({ t: "file_read", chat: LANE, path: ".git/config" })).toMatchObject({ t: "refused", reason: "path_refused" });

    // The file opens after the session's passkey for exactly that chat and path.
    const ask = { t: "file_read", chat: LANE, path: PATH };
    const challenge = await session.request(ask);
    expect(challenge.t).toBe("challenge");
    const bytes = await decisionChallenge(fromBase64Url(String(challenge.nonce)), { deviceId: id, requestId: String(challenge.binding), revision: 1, optionId: String(challenge.option) });
    const proof = await phone.authenticator.get(RP, bytes);
    const opened = await session.request({ ...ask, passkey: { challengeId: challenge.nonce, credentialId: toB64Url(proof.credentialId), clientDataJSON: toB64Url(proof.clientDataJSON),
      authenticatorData: toB64Url(proof.authenticatorData), signature: toB64Url(proof.signature) } });
    expect(opened).toMatchObject({ t: "done", file: { path: PATH, kind: "text", cut: false } });
    expect(String((opened.file as { content: string }).content)).toContain("private-file-marker");
    // Item 278i: with Terminal, a save inside the fifteen minutes the read began writes with no sheet, and its text crosses sealed.
    const save = { t: "file_save", chat: LANE, path: PATH, content: "const secretWord = \"private-save-marker\";\n", hash: "a".repeat(64) };
    expect(await session.request(save)).toMatchObject({ t: "refused", reason: "level" });
    await remote.setTerminal(id, true);
    expect(await session.request(save)).toMatchObject({ t: "done", saved: { status: "saved", hash: "b".repeat(64) } });
    session.close();
    remote.turnOff();

    // Neither the path nor the file's text crossed the relay readable, as sent or as base64url or hex of it.
    expect(carried.length).toBeGreaterThan(10);
    for (const { data } of carried) {
      const frame = typeof data === "string" ? new TextEncoder().encode(data) : data;
      for (const marker of ["private-path-marker", "private-file-marker", "private-save-marker"]) {
        const raw = new TextEncoder().encode(marker);
        for (const form of [raw, new TextEncoder().encode(toB64Url(raw)), new TextEncoder().encode(toHex(raw))]) expect(contains(frame, form), marker).toBe(false);
      }
    }
  });

  it("an opening in an editor on the machine crosses only sealed, and only with Work, Terminal and its passkey (item 278o)", async () => {
    const carried: Carried[] = [];
    const LANE = "agent:private-editor-marker";
    const opened: unknown[] = [];
    // The machine's editors as the server sees them (editors.ts's MachineEditors): one lane, two editors. The launcher itself
    // (editorsHost.ts, the shell's folder_open.rs) has its own tests; what this checks is what of the request crosses the relay.
    const editors: MachineEditors = {
      installed: async () => ["vscode", "zed"],
      check: async (target, editor) => ("chat" in target && target.chat !== LANE ? "no_lane" : editor === "vscode" || editor === "zed" ? null : "no_editor"),
      open: async (target, editor, may) => {
        const denied = may();
        if (denied) return denied;
        opened.push({ target, editor });
        return null;
      },
    };
    const { remote } = await macOnRelay(carried, undefined, undefined, undefined, undefined, undefined, editors);
    const phone = new TestPhone({ name: "Somchai's iPhone", connect: (hostId) => socketTo(`/relay/v1/hosts/${hostId}/phone`, "phone", carried) });
    expect(await remote.startPairing()).toBe(true);
    const code = remote.snapshot().pairing;
    if (code.phase !== "showing") throw new Error("no code");
    expect(await phone.pair(code.link, (digits) => remote.typeCode(digits), { rp: RP })).toBe("paired");
    const id = phone.deviceId!;
    const session = await phone.connect();
    await waitUntil(() => expect(remote.snapshot().phones[0]?.connected).toBe(true), { timeout: 5_000 });

    const ask = { t: "editor_open", chat: LANE, editor: "vscode" };
    // Below Work, and at Work without Terminal, the opening is refused whole, before any passkey is asked for.
    expect(await session.request(ask)).toMatchObject({ t: "refused", reason: "level" });
    await remote.setLevel(id, "work");
    expect(await session.request(ask)).toMatchObject({ t: "refused", reason: "level" });
    await remote.setTerminal(id, true);
    // A chat that is no lane, and an editor outside the list, are refused before any passkey too, and nothing opens.
    expect(await session.request({ ...ask, chat: "buddy" })).toMatchObject({ t: "refused", reason: "no_lane" });
    expect(await session.request({ ...ask, editor: "/usr/bin/private-editor-marker" })).toMatchObject({ t: "refused", reason: "malformed" });
    expect(opened).toEqual([]);

    // With Work and Terminal it opens only after the passkey for exactly that chat and editor, and asks again each time.
    for (let round = 0; round < 2; round += 1) {
      const challenge = await session.request(ask);
      expect(challenge.t).toBe("challenge");
      const bytes = await decisionChallenge(fromBase64Url(String(challenge.nonce)), { deviceId: id, requestId: String(challenge.binding), revision: 1, optionId: String(challenge.option) });
      const proof = await phone.authenticator.get(RP, bytes);
      expect(await session.request({ ...ask, passkey: { challengeId: challenge.nonce, credentialId: toB64Url(proof.credentialId), clientDataJSON: toB64Url(proof.clientDataJSON),
        authenticatorData: toB64Url(proof.authenticatorData), signature: toB64Url(proof.signature) } })).toMatchObject({ t: "done" });
    }
    expect(opened).toEqual([{ target: { chat: LANE }, editor: "vscode" }, { target: { chat: LANE }, editor: "vscode" }]);
    session.close();
    remote.turnOff();

    // Neither the chat nor the refused editor's text crossed the relay readable, as sent or as base64url or hex of it.
    expect(carried.length).toBeGreaterThan(10);
    for (const { data } of carried) {
      const frame = typeof data === "string" ? new TextEncoder().encode(data) : data;
      for (const marker of ["private-editor-marker", LANE]) {
        const raw = new TextEncoder().encode(marker);
        for (const form of [raw, new TextEncoder().encode(toB64Url(raw)), new TextEncoder().encode(toHex(raw))]) expect(contains(frame, form), marker).toBe(false);
      }
    }
  });

  it("ends a pairing on a wrong code and shuts its door on the relay", async () => {
    const { remote } = await macOnRelay();
    const phone = new TestPhone({ name: "Pixel", connect: (host) => socketTo(`/relay/v1/hosts/${host}/phone`, "phone", []) });
    expect(await remote.startPairing()).toBe(true);
    const view = remote.snapshot().pairing;
    if (view.phase !== "showing") throw new Error("no code");
    let door: { id: string; token: string } | null = null;
    const outcome = await phone.pair(view.link, (code) => remote.typeCode(code === "0000" ? "0001" : "0000"), {
      rp: RP,
      before: (offer) => (door = { id: offer.doorId, token: toB64Url(offer.doorToken) }),
    }).catch(() => "closed");
    expect(outcome).not.toBe("paired");
    expect(remote.snapshot().pairing).toEqual({ phase: "failed", reason: "wrong_code" });
    // The one-use door no longer opens: the relay forgot it.
    await waitUntil(async () => expect(await dialAs(remote.hostId!, door!.id, door!.token)).toBe(4401), { timeout: 5_000 });
    remote.turnOff();
  });

  it("unpairs a phone while the relay cannot be reached, and revokes it on the relay once it can", async () => {
    const { remote } = await macOnRelay();
    const phone = new TestPhone({ name: "Pixel", connect: (host) => socketTo(`/relay/v1/hosts/${host}/phone`, "phone", []) });
    await remote.startPairing();
    const view = remote.snapshot().pairing;
    if (view.phase !== "showing") throw new Error("no code");
    expect(await phone.pair(view.link, (code) => remote.typeCode(code), { rp: RP })).toBe("paired");
    const token = phone.secrets().token!;
    expect(await dialAs(remote.hostId!, phone.deviceId!, token)).toBe("ready");
    // The switch goes off (the socket closes), the phone is unpaired with no relay to tell, and the switch comes back.
    remote.turnOff();
    await remote.unpair(phone.deviceId!);
    expect(remote.snapshot().phones).toEqual([]);
    await remote.turnOn();
    await waitUntil(() => expect(remote.snapshot().link).toBe("ready"), { timeout: 5_000 });
    // At `ready` the relay still listed the phone, and the Mac revoked it: its token no longer opens the door.
    await waitUntil(async () => expect(await dialAs(remote.hostId!, phone.deviceId!, token)).toBe(4401), { timeout: 5_000 });
    remote.turnOff();
  });
});

describe("a webhook address made on the Mac, through the real relay and the real address object (item 109)", () => {
  it("is kept with the Mac's own secret, takes a signed delivery, and the Mac hears only its address, id, event and time", async () => {
    const id = newHookId();
    const secret = newGitHubSecret();
    const delivered: HookDelivery[] = [];
    const listed: (readonly string[] | null)[] = [];
    const desk: HookDesk = { wanted: () => new Set([id]), deliver: async (d) => void delivered.push(d), listed: (ids) => void listed.push(ids) };
    const carried: Carried[] = [];
    const { remote } = await macOnRelay(carried, undefined, undefined, undefined, desk);
    // the test configuration turns webhooks on, so the relay's ready lists this Mac's addresses: none yet
    await waitUntil(() => expect(listed).toEqual([[]]), { timeout: 5_000 });
    expect(await remote.keepHook(id, "github", secret)).toBe("kept");
    // the kept address is in the list the card reads at once, not only at the next ready (item 109a)
    expect(remote.snapshot().hooks).toEqual([id]);
    expect(listed.at(-1)).toEqual([id]);

    const body = JSON.stringify({ action: "opened", number: 3, pull_request: { created_at: new Date().toISOString(), title: "TITLE-SENTINEL", body: "BODY-SENTINEL" } });
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const signature = toHex(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body))));
    const post = (sig: string) => SELF.fetch(`https://relay.test/v1/inbound/hook/${id}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-github-event": "pull_request", "x-github-delivery": "e2e-delivery-1", "x-hub-signature-256": sig, "cf-connecting-ip": source() },
      body,
    });
    expect((await post(`sha256=${"0".repeat(64)}`)).status).toBe(401);
    expect((await post(`sha256=${signature}`)).status).toBe(200);
    await waitUntil(() => expect(delivered).toHaveLength(1), { timeout: 5_000 });
    // GitHub signs the body and not its headers, so the delivery's id is the SHA-256 of the signed body
    const bodyId = toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body))));
    expect(delivered[0]).toEqual({ hook: id, id: bodyId, event: "github.pull_request.opened", at: expect.any(Number) });
    // the Mac said it took it, so the relay sends it no more
    const sentTexts = () => carried.flatMap((c) => (c.side === "mac" && c.way === "sent" && typeof c.data === "string" ? [c.data] : []));
    await waitUntil(() => expect(sentTexts().some((text) => text.includes('"t":"taken"'))).toBe(true), { timeout: 5_000 });
    // a redelivery, or the same body replayed with any X-GitHub-Delivery, is taken at the door and never reaches the Mac
    expect((await post(`sha256=${signature}`)).status).toBe(200);
    remote.turnOff();
    expect(delivered).toHaveLength(1);
    // nothing of the delivery's words crossed the relay, and the secret crossed once: in the Mac's own `hook`, to the relay
    for (const { data } of carried) {
      const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
      for (const word of ["TITLE-SENTINEL", "BODY-SENTINEL"]) expect(contains(bytes, new TextEncoder().encode(word)), word).toBe(false);
    }
    const withSecret = carried.filter(({ data }) => contains(typeof data === "string" ? new TextEncoder().encode(data) : data, new TextEncoder().encode(secret)));
    expect(withSecret.map((c) => [c.side, c.way])).toEqual([["mac", "sent"]]);
  });
});
