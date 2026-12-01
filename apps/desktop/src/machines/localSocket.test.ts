// The shell's native socket seen as the page's `PhoneSocket` (item 108j, localSocket.ts): what the relay code writes to a
// socket goes to the shell in order, what the shell hears comes back as messages, and every way a socket can end ends it once.
// The shell says the local hello; the page gives it the device and the key of the proof, and sends no text but `ping`.
import { describe, expect, it } from "vitest";
import { toBase64 } from "../remote/door";
import { localConnect, type LocalSocketShell } from "./localSocket";

const HOST = "H".repeat(43);
const DEVICE = "E621E1F8-C36C-495A-93FC-0C247A3E6E5F";
const KEY = "K".repeat(43);

function shell(options: { fail?: boolean; hold?: Promise<void> } = {}) {
  const calls: string[] = [];
  const sent: { data: string; binary: boolean }[] = [];
  let heard: Parameters<LocalSocketShell["connect"]>[4] = () => undefined;
  let refuseSend = false;
  const stand: LocalSocketShell = {
    async connect(address, host, device, key, hear) {
      calls.push(`connect ${address} ${host === HOST ? "host" : host} ${device === DEVICE ? "device" : device} ${key === KEY ? "key" : key}`);
      heard = hear;
      if (options.hold) await options.hold;
      if (options.fail) throw new Error("local road unavailable");
      return 7;
    },
    async send(socket, data, binary) {
      calls.push(`send ${socket}`);
      if (refuseSend) return false;
      sent.push({ data, binary });
      return true;
    },
    async close(socket) {
      calls.push(`close ${socket}`);
    },
  };
  return { stand, calls, sent, hear: (e: Parameters<typeof heard>[0]) => heard(e), refuse: () => (refuseSend = true) };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const open = (s: ReturnType<typeof shell>, address = "10.0.0.5:47101") => localConnect(s.stand, address, HOST, DEVICE, KEY)("ignored");

describe("the page's socket over the shell's", () => {
  it("gives the shell the device and the key to say the hello with, holds what is sent before the shell has opened the socket, and sends it in order once it has", async () => {
    const s = shell();
    const socket = open(s, "192.168.1.20:47101");
    socket.send(Uint8Array.of(1, 2, 3));
    socket.send("ping");
    expect(s.sent).toEqual([]);
    await tick(); await tick();
    expect(s.calls[0]).toBe("connect 192.168.1.20:47101 host device key");
    expect(s.sent).toEqual([{ data: toBase64(Uint8Array.of(1, 2, 3)), binary: true }, { data: "ping", binary: false }]);
    socket.send(Uint8Array.of(4));
    await tick();
    expect(s.sent.at(-1)).toEqual({ data: toBase64(Uint8Array.of(4)), binary: true });
  });

  it("ends without asking the shell when the page tries to say a hello of its own, or any text but ping", async () => {
    for (const text of [JSON.stringify({ t: "hello", v: 1, device: DEVICE, token: "T".repeat(43) }), "pong", "", "ping "]) {
      const s = shell();
      const socket = open(s);
      const codes: number[] = [];
      socket.onclose = (event) => codes.push(event.code);
      await tick();
      socket.send(text);
      await tick(); await tick();
      expect(codes, text).toEqual([1006]);
      expect(s.sent, text).toEqual([]);
      expect(s.calls, text).toContain("close 7");
    }
  });

  it("hands the page what the shell hears, text as text and bytes as an ArrayBuffer, and ends once with the code it was given", async () => {
    const s = shell();
    const socket = open(s);
    const got: unknown[] = [];
    let ended: { code: number }[] = [];
    socket.onmessage = (event) => got.push(event.data);
    socket.onclose = (event) => ended.push(event);
    await tick();
    s.hear({ t: "text", data: "pong" });
    s.hear({ t: "binary", data: toBase64(Uint8Array.of(9, 8, 7)) });
    expect(got[0]).toBe("pong");
    expect(got[1]).toBeInstanceOf(ArrayBuffer);
    expect(Array.from(new Uint8Array(got[1] as ArrayBuffer))).toEqual([9, 8, 7]);
    s.hear({ t: "close", code: 4403 });
    s.hear({ t: "close", code: 1006 });
    s.hear({ t: "text", data: "late" });
    expect(ended.map((e) => e.code)).toEqual([4403]);
    expect(got).toHaveLength(2);
    // it lets go of the native socket, and a message sent afterwards goes nowhere
    await tick();
    expect(s.calls).toContain("close 7");
    socket.send("ping");
    await tick();
    expect(s.sent).toEqual([]);
    ended = [];
  });

  it("ends with 1006 when the shell cannot open it, and sends nothing", async () => {
    const s = shell({ fail: true });
    const socket = open(s);
    const codes: number[] = [];
    socket.onclose = (event) => codes.push(event.code);
    socket.send(Uint8Array.of(1));
    await tick(); await tick();
    expect(codes).toEqual([1006]);
    expect(s.sent).toEqual([]);
  });

  it("ends with 1006 when the shell refuses a message, with 1000 when the page closes it, and closes the native socket either way", async () => {
    const refusing = shell();
    const a = open(refusing);
    const codes: number[] = [];
    a.onclose = (event) => codes.push(event.code);
    await tick();
    refusing.refuse();
    a.send("ping");
    await tick(); await tick();
    expect(codes).toEqual([1006]);
    expect(refusing.calls).toContain("close 7");
    const closing = shell();
    const b = open(closing);
    const more: number[] = [];
    b.onclose = (event) => more.push(event.code);
    await tick();
    b.close();
    b.close();
    expect(more).toEqual([1000]);
    expect(closing.calls).toContain("close 7");
  });

  it("closes the native socket that arrives after the page already closed the socket", async () => {
    let release!: () => void;
    const s = shell({ hold: new Promise<void>((resolve) => (release = resolve)) });
    const socket = open(s);
    socket.send(Uint8Array.of(1));
    socket.close();
    release();
    await tick(); await tick();
    expect(s.calls).toContain("close 7");
    expect(s.sent).toEqual([]);
  });

  it("refuses a message bigger than the relay protocol allows, and a queue longer than the shell could hold", async () => {
    const big = shell();
    const a = open(big);
    const codes: number[] = [];
    a.onclose = (event) => codes.push(event.code);
    await tick();
    a.send(new Uint8Array(65_537));
    expect(codes).toEqual([1006]);
    let release!: () => void;
    const slow = shell({ hold: new Promise<void>((resolve) => (release = resolve)) });
    const b = open(slow);
    const ended: number[] = [];
    b.onclose = (event) => ended.push(event.code);
    for (let i = 0; i < 9; i++) b.send(Uint8Array.of(i));
    expect(ended).toEqual([1006]);
    release();
    await tick();
  });
});
