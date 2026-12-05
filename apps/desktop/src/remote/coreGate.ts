// The phone session's gate in the desktop's Rust core (item 206, src-tauri/src/remote_gate.rs), as serve.ts asks it. The
// shell decides from its own compiled request table, the level in each phone's keychain record and its own clock whether
// a request may go on and whether Work's 15 minutes still hold. serve.ts keeps every check it made before, and asks the
// shell as well: a request goes on only when both say yes, and the stricter passkey of the two is asked. Without the shell
// (the web build and the tests that hand in none), serve.ts decides alone, as it did before this item.
import type { Passkey } from "./levels";

/** Which form of a request was read: `no` for a `reply` that says No and carries no answer, `own` for a `revoke` of the
 *  asking device or a `set_level` of its own level, `full` for everything else. */
export type CoreForm = "full" | "no" | "own";

export interface CoreGate {
  /** The passkey the shell asks for this request, with the count of grant changes read before it (a renewal after the
   *  act carries it back), or the word it refused it with. */
  admit(device: string, name: string, form: CoreForm): Promise<{ readonly passkey: Passkey; readonly epoch: number } | { readonly refused: string }>;
  /** Whether this channel is inside Work's grace on the shell's clock; false when the shell cannot say. */
  grace(device: string, session: string): Promise<boolean>;
  /** Starts or renews this channel's grace after an act. The shell takes it only when no phone's grant changed since
   *  `epoch`, the count its admission carried; false says it did not, and the page then renews nothing either. */
  renew(device: string, session: string, epoch: number): Promise<boolean>;
  /** Ends this channel's grace with the channel. */
  end(device: string, session: string): void;
  /** Forgets every channel's grace, as a new server begins with none. */
  reset(): void;
  /** A `send_file`'s file (item 343b), checked by the shell's own limits and masked by its own masker: what the agent is
   *  handed, or the word it refused it with. Left out by a gate that has no such check, where the page's check stands. */
  file?(name: string, text: string): Promise<{ readonly name: string; readonly text: string } | { readonly refused: string }>;
}

/** The words the shell refuses with (`Gate::admit`). Anything else it says, or a call that fails, is refused as
 *  `not_taken`: a gate that cannot answer lets nothing through. */
const WORDS = new Set(["stays_on_mac", "unknown_request", "unknown_device", "level"]);
/** The words the shell refuses a file with (`check_file`). */
const FILE_WORDS = new Set(["bad_file", "file_too_long"]);
const PASSKEYS = new Set<string>(["none", "session", "each"]);

const RANK: Readonly<Record<Passkey, number>> = { none: 0, session: 1, each: 2 };

/** The stricter of two passkey rules. */
export function stricter(a: Passkey, b: Passkey): Passkey {
  return RANK[b] > RANK[a] ? b : a;
}

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

/** The shell's gate over Tauri's `invoke`. */
export function shellGate(invoke: Invoke): CoreGate {
  return {
    async admit(device, name, form) {
      try {
        // Read before the admission: a grant that changes between the two only makes the renewal stale, never wrongly fresh.
        const epoch = await invoke<number>("remote_gate_epoch");
        const passkey = await invoke<string>("remote_gate_admit", { device, name, form });
        return PASSKEYS.has(passkey) && typeof epoch === "number" ? { passkey: passkey as Passkey, epoch } : { refused: "not_taken" };
      } catch (error) {
        return { refused: typeof error === "string" && WORDS.has(error) ? error : "not_taken" };
      }
    },
    async grace(device, session) {
      try {
        return (await invoke<boolean>("remote_gate_grace", { device, session })) === true;
      } catch {
        return false;
      }
    },
    async renew(device, session, epoch) {
      // A renewal the shell did not take only means the next act asks for the passkey again.
      return (await invoke<boolean>("remote_gate_renew", { device, session, epoch }).catch(() => false)) === true;
    },
    end(device, session) {
      void invoke("remote_gate_end", { device, session }).catch(() => undefined);
    },
    reset() {
      void invoke("remote_gate_reset").catch(() => undefined);
    },
    async file(name, text) {
      try {
        const got = await invoke<{ name?: unknown; text?: unknown }>("remote_gate_file", { name, text });
        // Anything but the two strings is no answer, and a gate that cannot answer lets nothing through.
        return got && typeof got.name === "string" && typeof got.text === "string" ? { name: got.name, text: got.text } : { refused: "not_taken" };
      } catch (error) {
        return { refused: typeof error === "string" && FILE_WORDS.has(error) ? error : "not_taken" };
      }
    },
  };
}
