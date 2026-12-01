// The shell's native socket seen as the page's `PhoneSocket` (item 108j, localSocket.ts): what the relay code writes to a
// socket goes to the shell in order, what the shell hears comes back as messages, and every way a socket can end ends it once.
import { describe, expect, it } from "vitest";
import { toBase64 } from "../remote/door";
import { localConnect, type LocalSocketShell } from "./localSocket";

const HOST = "H".repeat(43);

function shell(options: { fail?: boolean; hold?: Promise<void> } = {}) {
  const calls: string[] = [];
  const sent: { data: string; binary: boolean }[] = [];
  let heard: Parameters<LocalSocketShell["connect"]>[2] = () => undefined;
  let refuseSend = false;
  const stand: LocalSocketShell = {
    async connect(address, host, hear) {
      calls.push(`connect ${address} ${host === HOST ? "host" : host}`);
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

describe("the page's socket over the shell's", () => {
  it("holds what is sent before the shell has opened the socket, and sends it in order once it has, text as text and bytes in base64", async () => {
    const s = shell();
    const socket = localConnect(s.stand, "192.168.1.20:47101", HOST)("ignored");
    socket.send('{"t":"hello"}');
    socket.send(Uint8Array.of(1, 2, 3));
    expect(s.sent).toEqual([]);
    await tick(); await tick();
    expect(s.calls[0]).toBe("connect 192.168.1.20:47101 host");
    expect(s.sent).toEqual([{ data: '{"t":"hello"}', binary: false }, { data: toBase64(Uint8Array.of(1, 2, 3)), binary: true }]);
    socket.send("ping");
    await tick();
    expect(s.sent.at(-1)).toEqual({ data: "ping", binary: false });
  });

  it("hands the page what the shell hears, text as text and bytes as an ArrayBuffer, and ends once with the code it was given", async () => {
    const s = shell();
    const socket = localConnect(s.stand, "10.0.0.5:47101", HOST)("ignored");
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
    socket.send("after");
    await tick();
    expect(s.sent).toEqual([]);
    ended = [];
  });

  it("ends with 1006 when the shell cannot open it, and sends nothing", async () => {
    const s = shell({ fail: true });
    const socket = localConnect(s.stand, "10.0.0.5:47101", HOST)("ignored");
    const codes: number[] = [];
    socket.onclose = (event) => codes.push(event.code);
    socket.send('{"t":"hello"}');
    await tick(); await tick();
    expect(codes).toEqual([1006]);
    expect(s.sent).toEqual([]);
  });

  it("ends with 1006 when the shell refuses a message, with 1000 when the page closes it, and closes the native socket either way", async () => {
    const refusing = shell();
    const a = localConnect(refusing.stand, "10.0.0.5:47101", HOST)("ignored");
    const codes: number[] = [];
    a.onclose = (event) => codes.push(event.code);
    await tick();
    refusing.refuse();
    a.send("x");
    await tick(); await tick();
    expect(codes).toEqual([1006]);
    expect(refusing.calls).toContain("close 7");
    const closing = shell();
    const b = localConnect(closing.stand, "10.0.0.5:47101", HOST)("ignored");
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
    const socket = localConnect(s.stand, "10.0.0.5:47101", HOST)("ignored");
    socket.send("held");
    socket.close();
    release();
    await tick(); await tick();
    expect(s.calls).toContain("close 7");
    expect(s.sent).toEqual([]);
  });

  it("refuses a message bigger than the relay protocol allows, and a queue longer than the shell could hold", async () => {
    const big = shell();
    const a = localConnect(big.stand, "10.0.0.5:47101", HOST)("ignored");
    const codes: number[] = [];
    a.onclose = (event) => codes.push(event.code);
    await tick();
    a.send("x".repeat(65_537));
    expect(codes).toEqual([1006]);
    let release!: () => void;
    const slow = shell({ hold: new Promise<void>((resolve) => (release = resolve)) });
    const b = localConnect(slow.stand, "10.0.0.5:47101", HOST)("ignored");
    const ended: number[] = [];
    b.onclose = (event) => ended.push(event.code);
    for (let i = 0; i < 9; i++) b.send(`m${i}`);
    expect(ended).toEqual([1006]);
    release();
    await tick();
  });
});
