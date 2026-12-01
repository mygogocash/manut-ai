// Only the desktop shell can dial a local address. Page WebSockets and their content policies remain unchanged.
//
// The local road is a plain socket on a network anyone may listen to or pose as the machine on, so the door token never
// goes on it (item 108j). The page hands the shell the token's SHA-256, the key of the door's proof, and the shell says
// the hello itself (src-tauri/src/local_socket.rs). After it the page sends the channel's sealed records and the `ping`
// keepalive, and nothing else in words: a text that is not `ping` ends the socket here, before the shell, which refuses it
// too, is asked.
//
// The relay code hands a socket every frame of a message at once, in one loop (`MacSession.request`), and the channel cuts
// a message into as many frames as it needs: a project move's 2 MiB chunk into about 43, its largest message into 65. The
// shell takes one frame at a time, as the door reads (`local_send` answers once its socket's queue has room), so the
// frames wait here, counted in bytes up to `LOCAL_QUEUE_BYTES`, and never by how many there are.
import type { PhoneConnect, PhoneSocket } from "@manut/machine-client";
import { DEFAULT_MAX_MESSAGE_BYTES, MAX_CHUNK_BYTES, MAX_FRAME_BYTES } from "@manut/remote-channel";
import { fromBase64, toBase64 } from "../remote/door";

/** The most the page holds for the shell, in bytes of frames: four of the largest messages the channel seals (4 MiB, cut
 *  into 65 frames). A message of any size, or a few in a row, waits here while the door reads; a door that has stopped
 *  reading costs at most this before the socket ends. */
export const LOCAL_QUEUE_BYTES = 4 * Math.ceil(DEFAULT_MAX_MESSAGE_BYTES / MAX_CHUNK_BYTES) * MAX_FRAME_BYTES;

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
    // The bytes handed to this socket that the shell has not taken yet: waiting for the socket's number, or for room.
    let queued = 0;
    const waiting: (string | Uint8Array)[] = [];
    const end = (code: number) => {
      if (closed) return;
      closed = true;
      waiting.length = 0;
      if (id !== null) void shell.close(id).catch(() => undefined);
      socket.onclose?.({ code, reason: "" });
    };
    // One frame at a time, each after the shell has taken the last, so they reach the door in the order they were sent.
    const send = (data: string | Uint8Array) => {
      const socketId = id!;
      sending = sending.then(async () => {
        if (!closed && !await shell.send(socketId, typeof data === "string" ? data : toBase64(data), typeof data !== "string")) end(1006);
      }).catch(() => end(1006)).finally(() => { queued -= data.length; });
    };
    const socket: PhoneSocket = {
      onmessage: null, onclose: null,
      send(data) {
        if (closed) return;
        // The shell said the hello; a hello of the page's, or anything else in words, has no place on this road.
        if (typeof data === "string" && data !== "ping") { end(1006); return; }
        if (data.length > 65_536) { end(1006); return; }
        queued += data.length;
        if (queued > LOCAL_QUEUE_BYTES) { end(1006); return; }
        if (id !== null) send(data);
        else waiting.push(typeof data === "string" ? data : data.slice());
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
