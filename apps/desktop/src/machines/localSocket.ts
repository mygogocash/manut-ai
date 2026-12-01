// Only the desktop shell can dial a local address. Page WebSockets and their content policies remain unchanged.
//
// The local road is a plain socket on a network anyone may listen to or pose as the machine on, so the door token never
// goes on it (item 108j). The page hands the shell the token's SHA-256, the key of the door's proof, and the shell says
// the hello itself (src-tauri/src/local_socket.rs). After it the page sends the channel's sealed records and the `ping`
// keepalive, and nothing else in words: a text that is not `ping` ends the socket here, before the shell, which refuses it
// too, is asked.
import type { PhoneConnect, PhoneSocket } from "@manut/machine-client";
import { fromBase64, toBase64 } from "../remote/door";

export interface LocalSocketShell {
  /** `key` is base64url of the door token's SHA-256: never the token. */
  connect(address: string, host: string, device: string, key: string, heard: (e: { t: string; data?: string; code?: number }) => void): Promise<number>;
  send(socket: number, data: string, binary: boolean): Promise<boolean>;
  close(socket: number): Promise<void>;
}
export function localConnect(shell: LocalSocketShell, address: string, host: string, device: string, key: string): PhoneConnect {
  return () => {
    let id: number | null = null, closed = false;
    let sending: Promise<unknown> = Promise.resolve();
    let queued = 0;
    const waiting: (string | Uint8Array)[] = [];
    const end = (code: number) => {
      if (closed) return;
      closed = true;
      waiting.length = 0;
      if (id !== null) void shell.close(id).catch(() => undefined);
      socket.onclose?.({ code, reason: "" });
    };
    const send = (data: string | Uint8Array) => {
      if (++queued > 32) { end(1006); return; }
      const socketId = id!;
      sending = sending.then(async () => {
        if (!closed && !await shell.send(socketId, typeof data === "string" ? data : toBase64(data), typeof data !== "string")) end(1006);
      }).catch(() => end(1006)).finally(() => { queued--; });
    };
    const socket: PhoneSocket = {
      onmessage: null, onclose: null,
      send(data) {
        if (closed) return;
        // The shell said the hello; a hello of the page's, or anything else in words, has no place on this road.
        if (typeof data === "string" && data !== "ping") { end(1006); return; }
        if (data.length > 65_536) { end(1006); return; }
        if (id !== null) send(data);
        else if (waiting.length < 8) waiting.push(typeof data === "string" ? data : data.slice());
        else end(1006);
      },
      close: () => end(1000),
    };
    void shell.connect(address, host, device, key, (event) => {
      if (closed) return;
      if (event.t === "close") end(event.code ?? 1006);
      else if (event.t === "text") socket.onmessage?.({ data: event.data });
      else if (event.t === "binary" && event.data) {
        const bytes = fromBase64(event.data);
        if (bytes) socket.onmessage?.({ data: bytes.buffer });
        else end(1006);
      }
    }).then((value) => {
      id = value;
      if (closed) void shell.close(id).catch(() => undefined);
      else for (const data of waiting.splice(0)) send(data);
    }).catch(() => end(1006));
    return socket;
  };
}

export function shellLocalSocket(): LocalSocketShell {
  const invoke = async <T>(cmd: string, args: Record<string, unknown>) => (await import("@tauri-apps/api/core")).invoke<T>(cmd, args);
  return {
    async connect(address, host, device, key, heard) {
      const { Channel } = await import("@tauri-apps/api/core");
      const channel = new Channel<Parameters<typeof heard>[0]>(); channel.onmessage = heard;
      return invoke<number>("local_connect", { address, host, device, key, onEvent: channel });
    },
    send: (socket, data, binary) => invoke<boolean>("local_send", { socket, data, binary }),
    close: (socket) => invoke<void>("local_disconnect", { socket }),
  };
}
