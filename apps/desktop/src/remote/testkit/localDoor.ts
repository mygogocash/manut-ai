// The local-network door in memory, for the desktop's tests (item 108j): what `src-tauri/src/local_door.rs` is to the host,
// seen as the `DoorShell` the host talks to, and the socket a desktop would hold to it. It keeps the rules of the real door
// that a test can see: it opens only when asked, a socket's first message must be a hello that matches a device it was told
// of, and until then nothing is answered (a bad hello just ends the socket); a device it is no longer told of is closed. It
// records every call, so a test can say that no door was made, and which devices and state it was given, and every message
// it carried, so a test can look for what must never travel in the clear.
import type { DoorEvent, DoorShell } from "../door";
import { fromBase64, toBase64 } from "../door";
import type { PhoneSocket } from "./phone";

const unb64url = (text: string): Uint8Array<ArrayBuffer> => {
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
};
const b64url = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
};
const later = (run: () => void) => void Promise.resolve().then(run);

class DoorEnd implements PhoneSocket {
  onmessage: PhoneSocket["onmessage"] = null;
  onclose: PhoneSocket["onclose"] = null;
  open = true;
  device: string | null = null;
  stream = 0;

  constructor(readonly door: FakeLocalDoor) {}

  send(data: string | Uint8Array): void {
    if (!this.open) return;
    const copy = typeof data === "string" ? data : data.slice();
    this.door.carried.push(copy);
    later(() => void this.door.fromDevice(this, copy));
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    later(() => this.door.deviceClosed(this));
  }

  deliver(data: string | Uint8Array): void {
    if (!this.open) return;
    if (typeof data === "string") this.door.carried.push(data);
    later(() => this.onmessage?.({ data: typeof data === "string" ? data : data.slice().buffer }));
  }

  shut(code: number, reason: string): void {
    if (!this.open) return;
    this.open = false;
    later(() => this.onclose?.({ code, reason }));
  }
}

export class FakeLocalDoor {
  /** Every call the host made to the shell, in order. Empty means no door was ever asked for. */
  readonly calls: string[] = [];
  /** Every message the door carried, either way, as the network would show it. */
  readonly carried: (string | Uint8Array)[] = [];
  /** What the shell says its door listens on once it is on. */
  addresses = ["192.168.1.20:47101"];
  /** Makes the next start fail, as a machine with no private address does. */
  failWith: string | null = null;
  /** Holds the next start until this resolves, as a shell that is slow to bind does. */
  hold: Promise<void> | null = null;
  isOpen = false;
  #heard: ((event: DoorEvent) => void) | null = null;
  #devices = new Map<string, string>();
  readonly #ends = new Set<DoorEnd>();
  #next = 500;

  readonly shell: DoorShell<string[]> = {
    on: async (_hostId, _origin, onEvent) => {
      this.calls.push("on");
      const held = this.hold;
      this.hold = null;
      if (held) await held;
      if (this.failWith) throw new Error(this.failWith);
      this.#heard = onEvent;
      this.isOpen = true;
      return this.addresses;
    },
    off: async () => {
      this.calls.push("off");
      this.isOpen = false;
      this.#heard = null;
      // every socket it holds ends at once, with no close code, as a shut socket does
      for (const end of this.#ends) end.shut(1006, "");
      this.#ends.clear();
    },
    devices: async (list) => {
      this.calls.push(`devices ${list.map((d) => d.id).join(",")}`);
      this.#devices = new Map(list.map((d) => [d.id, d.tokenHash]));
      for (const end of [...this.#ends]) {
        if (end.device !== null && !this.#devices.has(end.device)) {
          this.#ends.delete(end);
          this.#heard?.({ t: "close", stream: end.stream, reason: "revoked" });
          end.shut(4403, "revoked");
        }
      }
      return true;
    },
    status: async (state) => {
      this.calls.push(`status ${state}`);
      return true;
    },
    send: async (stream, data) => {
      const end = [...this.#ends].find((e) => e.stream === stream && e.open);
      const bytes = fromBase64(data);
      if (!end || !bytes) return false;
      end.deliver(bytes);
      return true;
    },
    close: async (stream) => {
      const end = [...this.#ends].find((e) => e.stream === stream);
      if (!end) return false;
      this.#ends.delete(end);
      end.shut(1000, "closed");
      return true;
    },
  };

  /** A device's socket to the door, as a desktop's native socket would be: shut at once when the door is not open. */
  readonly connectPhone = (_hostId: string): PhoneSocket => {
    const end = new DoorEnd(this);
    if (!this.isOpen) end.shut(1006, "");
    else this.#ends.add(end);
    return end;
  };

  /** How many devices have a stream open on it. */
  get openDevices(): number {
    return [...this.#ends].filter((e) => e.open && e.device !== null).length;
  }

  /** How many sockets it holds, whether or not they have said a hello yet. */
  get sockets(): number {
    return [...this.#ends].filter((e) => e.open).length;
  }

  async fromDevice(end: DoorEnd, data: string | Uint8Array): Promise<void> {
    if (!end.open) return;
    if (end.device === null) {
      // before a hello the door answers nothing: anything but a good hello just ends the socket
      let hello: Record<string, unknown> | null = null;
      try {
        hello = typeof data === "string" ? (JSON.parse(data) as Record<string, unknown>) : null;
      } catch {
        hello = null;
      }
      const device = typeof hello?.device === "string" ? hello.device : "";
      const token = typeof hello?.token === "string" ? hello.token : "";
      const want = this.#devices.get(device);
      const hash = token ? b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", unb64url(token)))) : "";
      if (hello?.t !== "hello" || hello.v !== 1 || want === undefined || want !== hash) {
        this.#ends.delete(end);
        return end.shut(1006, "");
      }
      end.device = device;
      end.stream = this.#next++;
      this.#heard?.({ t: "open", stream: end.stream, device });
      end.deliver(JSON.stringify({ t: "ready", v: 1 }));
      return;
    }
    if (typeof data === "string") return data === "ping" ? end.deliver("pong") : undefined;
    this.#heard?.({ t: "frame", stream: end.stream, data: toBase64(data) });
  }

  deviceClosed(end: DoorEnd): void {
    if (!this.#ends.delete(end) || end.device === null) return;
    this.#heard?.({ t: "close", stream: end.stream, reason: "closed" });
  }
}
