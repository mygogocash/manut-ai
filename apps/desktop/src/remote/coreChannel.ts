// A paired phone's session as host.ts holds it (item 206c, src-tauri/src/remote_channel.rs). In the desktop app the shell
// holds K, answers each hello, checks each finish and keeps the open channel: the page hands it the frames that arrive and
// is handed each whole message, and never holds a phone's K or a session's keys. Without the shell (the web build's
// preview and the tests that hand in none) the page answers with `@manut/remote-channel` itself, as it did before this
// item, so both sides of a session are the same bytes either way (remote_channel_vector.json pins them). Since item 206d
// these are the doors' sessions only: the relay's are answered by the shell's own socket (shellRelay.ts), and a reset
// here leaves them running.
import {
  type Channel,
  RemoteChannelError,
  acceptSession,
  fromBase64Url,
  toBase64Url,
  uuidFromBytes,
} from "@manut/remote-channel";

/** One session after its hello: its finish, then its records. `close` says nothing back. */
export interface Session {
  /** Checks the phone's finish: the device the session belongs to. */
  finish(bytes: Uint8Array): Promise<string>;
  /** Opens one frame: the whole message once its last chunk is in, else null. A refusal ends the session. */
  open(frame: Uint8Array): Promise<Uint8Array | null>;
  /** Seals one message into the frames to send, in order. */
  seal(message: Uint8Array): Promise<Uint8Array[]>;
  close(): void;
}

export interface Sessions {
  /** Answers a phone's hello on a stream the road opened for `claimed`: the welcome to send back and the session that
   *  waits for its finish. A hello naming another device than the stream's is refused (item 206e). */
  hello(bytes: Uint8Array, claimed: string): Promise<{ readonly welcome: Uint8Array; readonly session: Session }>;
  /** Ends every session these hold, as the switch going off does; a hello after it is refused. */
  reset(): void;
}

/** The words the shell refuses with (`remote_channel.rs`, `word`). Anything else is `malformed`, naming nothing that
 *  arrived. */
const WORDS = new Set(["malformed", "unknown_device", "unauthenticated", "closed", "too_large", "exhausted", "invalid", "busy", "off"]);

function refused(error: unknown): RemoteChannelError {
  if (typeof error !== "string" || !WORDS.has(error)) return new RemoteChannelError("malformed");
  // `off` is the shell's own (its switch is off, or it keeps no record); the package has no such word, so it reaches
  // host.ts as `closed`, which ends the stream as every refusal does.
  return new RemoteChannelError(error === "off" ? "closed" : (error as ConstructorParameters<typeof RemoteChannelError>[0]));
}

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

/** The page's own sessions, from the host id and each device's K it holds (`RemoteVault.secretFor`). */
export function pageSessions(hostId: () => string | null, secretFor: (id: string) => CryptoKey | undefined): Sessions {
  // A reset closes every session still held, as the shell's does, so no handle outlives it whatever the caller did
  // first; a closed session drops itself from the set (finding on #725).
  let ended = false;
  const held = new Set<Session>();
  return {
    reset() {
      ended = true;
      for (const session of [...held]) session.close();
    },
    async hello(bytes, claimed) {
      const id = hostId();
      if (id === null || ended) throw new RemoteChannelError("closed");
      // As the shell does (`remote_channel.rs`, `hello_with`): a hello too short to name a device is the package's to
      // refuse by its shape, and one naming another device than the stream's is refused before any key is used.
      if (bytes.length >= 18 && uuidFromBytes(bytes.subarray(2, 18)) !== claimed) throw new RemoteChannelError("unauthenticated");
      const { welcome, mac } = await acceptSession(bytes, { hostId: id, secretFor });
      // A reset that came while the hello was checked ends it too, so no session is made after one.
      if (ended) throw new RemoteChannelError("closed");
      let channel: Channel | null = null;
      let closed = false;
      const session: Session = {
        async finish(finish) {
          if (closed) throw new RemoteChannelError("closed");
          channel = await mac.receiveFinish(finish);
          // Closed while the finish was checked: the channel it made is closed too.
          if (closed) channel.close();
          if (channel.deviceId === null || closed) throw new RemoteChannelError("closed");
          return channel.deviceId;
        },
        async open(frame) {
          if (closed || !channel) throw new RemoteChannelError("closed");
          return channel.open(frame);
        },
        async seal(message) {
          if (closed || !channel) throw new RemoteChannelError("closed");
          return channel.seal(message);
        },
        close() {
          closed = true;
          held.delete(session);
          channel?.close();
        },
      };
      held.add(session);
      return { welcome, session };
    },
  };
}

/** The last reset each `invoke` was sent, so the next server's waits for it. */
const lastReset = new WeakMap<Invoke, Promise<unknown>>();

/** The shell's sessions over Tauri's `invoke`. Made once for each server: every session the last server held ends first,
 *  so none outlives the page that began it. `phones` is false for the webhook-only mode (item 274), where the shell
 *  refuses every hello itself and does not rely on the page to hold them back. */
export function shellSessions(invoke: Invoke, phones: boolean): Sessions {
  // The shell's table is one for the process, and a reset clears all of it. So a new server's own reset waits for the
  // last server's, or a late one could clear the new server's sessions (finding on #725).
  const before = lastReset.get(invoke) ?? Promise.resolve();
  // With no earlier reset to wait for, the first one is sent at once.
  const first = lastReset.has(invoke) ? before.then(() => invoke("remote_channel_reset", { phones })) : invoke("remote_channel_reset", { phones });
  const begun = first.then(() => true, () => false);
  lastReset.set(invoke, begun);
  let ended = false;
  return {
    reset() {
      if (ended) return;
      ended = true;
      const done = begun.then(() => invoke("remote_channel_reset", { phones: false })).then(() => undefined, () => undefined);
      lastReset.set(invoke, done);
    },
    async hello(bytes, claimed) {
      if (!(await begun) || ended) throw new RemoteChannelError("closed");
      let got: { id?: unknown; welcome?: unknown } | null;
      try {
        got = await invoke("remote_channel_hello", { hello: toBase64(bytes), device: claimed });
      } catch (error) {
        throw refused(error);
      }
      if (!got || typeof got.id !== "number" || !Number.isSafeInteger(got.id) || typeof got.welcome !== "string") {
        throw new RemoteChannelError("malformed");
      }
      const id = got.id;
      const welcome = fromBase64(got.welcome);
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        void invoke("remote_channel_close", { id }).catch(() => undefined);
      };
      // A call that fails ends the session on both sides: the shell has already ended it for any refusal of its own.
      const call = async <T,>(cmd: string, args: Record<string, unknown>): Promise<T> => {
        if (closed || ended) throw new RemoteChannelError("closed");
        let result: T;
        try {
          result = await invoke<T>(cmd, { id, ...args });
        } catch (error) {
          close();
          throw refused(error);
        }
        // A reset that began while the shell worked ends this session: what it answered is dropped. No close is sent,
        // since the reset clears the shell's whole table and its number may already belong to a newer session (finding
        // on #725).
        if (ended) {
          closed = true;
          throw new RemoteChannelError("closed");
        }
        return result;
      };
      return {
        welcome,
        session: {
          async finish(finish) {
            const device = await call<unknown>("remote_channel_finish", { finish: toBase64(finish) });
            if (typeof device !== "string") {
              close();
              throw new RemoteChannelError("malformed");
            }
            return device;
          },
          async open(frame) {
            const message = await call<unknown>("remote_channel_open", { frame: toBase64(frame) });
            if (message === null) return null;
            if (typeof message !== "string") {
              close();
              throw new RemoteChannelError("malformed");
            }
            return fromBase64(message);
          },
          async seal(message) {
            const frames = await call<unknown>("remote_channel_seal", { message: toBase64(message) });
            // Closed while the shell sealed: its frames belong to a stream that may since have given its number away, so
            // they are dropped, as the package's channel drops a message sealed after its close.
            if (closed || ended) throw new RemoteChannelError("closed");
            if (!Array.isArray(frames) || !frames.every((f): f is string => typeof f === "string")) {
              close();
              throw new RemoteChannelError("malformed");
            }
            return frames.map(fromBase64);
          },
          close,
        },
      };
    },
  };
}

/** Standard base64 with padding, as the shell's `data_encoding::BASE64` reads and writes it. */
export function toBase64(bytes: Uint8Array): string {
  const url = toBase64Url(bytes).replaceAll("-", "+").replaceAll("_", "/");
  return url + "=".repeat((4 - (url.length % 4)) % 4);
}

export function fromBase64(text: string): Uint8Array {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) throw new RemoteChannelError("malformed");
  return fromBase64Url(text.replace(/=+$/, "").replaceAll("+", "-").replaceAll("/", "_"));
}
