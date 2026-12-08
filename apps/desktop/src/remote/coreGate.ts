// The phone session's gate in the desktop's Rust core (item 206, src-tauri/src/remote_gate.rs), as serve.ts asks it. The
// shell decides from its own compiled request table, the level in each phone's keychain record and its own clock whether
// a request may go on and whether Work's 15 minutes still hold. serve.ts keeps every check it made before, and asks the
// shell as well: a request goes on only when both say yes, and the stricter passkey of the two is asked. Without the shell
// (the web build and the tests that hand in none), serve.ts decides alone, as it did before this item.
//
// Since item 206b the shell also holds the passkey check (src-tauri/src/remote_passkey.rs): it issues every one-use
// challenge a phone signs, checks each answer against the passkey in the phone's own keychain record, stores the counter,
// and begins Work's grace only after an answer it checked itself. `shellChallenges` is that check as serve.ts and host.ts
// use `DecisionChallenges`, so nothing that settles an ask changes: an answer the shell says `ok` to still reaches
// approval-core's `settleApproval` once, through the same code, and one it refuses reaches nothing.
import {
  type DecisionAnswer,
  type DecisionBinding,
  type DecisionRefusal,
  type DecisionResult,
  type IssuedChallenge,
  type RelyingParty,
  type StoredPasskey,
  RemoteChannelError,
  decisionChallenge,
  fromBase64Url,
  toBase64Url,
} from "@manut/remote-channel";
import type { Passkey } from "./levels";
import { type Sessions, shellSessions } from "./coreChannel";
import type { RelayRoad } from "./link";
import { type RelayMode, type ShellRelayEvents, ShellRelayLink } from "./shellRelay";
import type { PairingRole } from "./pairing";
import { ShellPairing, type ShellPairingDeps } from "./shellPairing";

/** The open passkey challenges, as serve.ts and host.ts use them: the page's own `DecisionChallenges`, or the shell's
 *  (`shellChallenges`). `spend` and `revoke` say nothing back that anyone reads. `size` is the page's alone, for tests. */
export interface Challenges {
  issue(binding: DecisionBinding, now: number): Promise<IssuedChallenge>;
  verify(answer: DecisionAnswer, context: { readonly deviceId: string; readonly passkey: StoredPasskey; readonly rp: RelyingParty; readonly now: number }): Promise<DecisionResult>;
  spend(challengeId: string, deviceId: string): unknown;
  revoke(deviceId: string): unknown;
  readonly size?: number;
}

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
  /** The shell's passkey check for a new server (item 206b): every challenge it issues and every answer it checks from then
   *  on, against the API origin the shell kept when the switch turned on (item 206d), never one the page names. Left out
   *  by a gate that has none, where the page's `DecisionChallenges` stands. */
  challenges?(): Challenges;
  /** The shell's sessions for a new server (item 206c): it holds K and answers every hello. Left out by a gate that has
   *  none, where the page answers with `@manut/remote-channel` itself. */
  sessions?(phones: boolean): Sessions;
  /** The relay's socket in the shell (item 206d, shellRelay.ts): it signs the hello, answers every phone's session and
   *  outlives a reload of the page. Left out by a gate that has none, where the page dials the relay itself. */
  relay?(mode: RelayMode, events: ShellRelayEvents): RelayRoad;
  /** "Pair a phone" in the shell (item 206h, shellPairing.ts): it makes the code, reads the pairing door's stream on every
   *  road, makes K and keeps the phone, and the page sees only what it draws. Left out by a gate that has none, where the
   *  page pairs with `@manut/remote-channel` itself (pairing.ts). */
  pairing?(deps: Omit<ShellPairingDeps, "invoke" | "channel">): PairingRole;
}

/** The words the shell refuses an answer with: `DecisionChallenges.verify`'s, and `unknown_device` for a phone its record
 *  does not hold. Anything else is `unknown`, which refuses as surely and names nothing that arrived. */
const ANSWER_WORDS = new Set<string>([
  "unknown", "expired", "other_device", "other_request", "other_revision", "other_choice", "wrong_credential", "malformed",
  "wrong_type", "wrong_challenge", "wrong_origin", "cross_origin", "wrong_rp", "no_presence", "no_verification",
  "bad_signature", "counter", "unsupported_key", "unknown_device",
]);

function isBinding(value: unknown): value is DecisionBinding {
  const b = value as Partial<DecisionBinding> | null;
  return !!b && typeof b.deviceId === "string" && typeof b.requestId === "string" && typeof b.revision === "number" && typeof b.optionId === "string";
}

/** The shell's passkey check over Tauri's `invoke`, for a new server. The shell binds it to the origin it kept when the
 *  switch turned on (item 206d), and until it has begun it issues and accepts nothing. */
export function shellChallenges(invoke: Invoke): Challenges {
  const begun = invoke("remote_passkey_begin").then(() => true, () => false);
  const spend = (challengeId: string, deviceId: string) => void invoke("remote_passkey_spend", { id: challengeId, device: deviceId }).catch(() => undefined);
  return {
    async issue(binding) {
      if (!(await begun)) throw new RemoteChannelError("invalid");
      let got: { id?: unknown; expiresAt?: unknown } | null;
      try {
        got = await invoke("remote_passkey_issue", { binding: { deviceId: binding.deviceId, requestId: binding.requestId, revision: binding.revision, optionId: binding.optionId } });
      } catch (error) {
        throw new RemoteChannelError(error === "busy" ? "busy" : "invalid");
      }
      if (!got || typeof got.id !== "string" || typeof got.expiresAt !== "number") throw new RemoteChannelError("invalid");
      const nonce = fromBase64Url(got.id);
      // The page recomputes the bytes the phone will sign, as the phone does, from the nonce the shell drew.
      return { id: got.id, nonce, challenge: await decisionChallenge(nonce, binding), expiresAt: got.expiresAt };
    },
    async verify(answer, context) {
      const challengeId = typeof answer.challengeId === "string" ? answer.challengeId : null;
      if (challengeId === null) return { ok: false, refused: "unknown" };
      const fields = [answer.credentialId, answer.clientDataJSON, answer.authenticatorData, answer.signature];
      // Every answer spends its challenge, whatever it carries: one the shell could not even read spends it here.
      if (!(await begun) || !fields.every((f) => f instanceof Uint8Array)) {
        spend(challengeId, context.deviceId);
        return { ok: false, refused: (await begun) ? "malformed" : "unknown" };
      }
      try {
        const got = await invoke<{ binding?: unknown; signCount?: unknown }>("remote_passkey_verify", {
          device: context.deviceId,
          answer: {
            challengeId, requestId: answer.requestId, revision: answer.revision, optionId: answer.optionId,
            credentialId: toBase64Url(answer.credentialId), clientDataJSON: toBase64Url(answer.clientDataJSON),
            authenticatorData: toBase64Url(answer.authenticatorData), signature: toBase64Url(answer.signature),
          },
        });
        if (!got || !isBinding(got.binding) || typeof got.signCount !== "number") return { ok: false, refused: "unknown" };
        return { ok: true, binding: got.binding, signCount: got.signCount };
      } catch (error) {
        if (typeof error === "string" && ANSWER_WORDS.has(error)) return { ok: false, refused: error as DecisionRefusal };
        // An answer the shell could not read (a revision that is no number, say) never reached its check: spend it.
        spend(challengeId, context.deviceId);
        return { ok: false, refused: "unknown" };
      }
    },
    spend,
    revoke(deviceId) {
      void invoke("remote_passkey_revoke", { device: deviceId }).catch(() => undefined);
    },
  };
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

/** The shell's gate over Tauri's `invoke`, with the relay's socket in the shell when `channel` makes the channel its
 *  events come over. */
export function shellGate(invoke: Invoke, channel?: (onEvent: (event: unknown) => void) => unknown): CoreGate {
  return {
    ...(channel ? { relay: (mode: RelayMode, events: ShellRelayEvents) => new ShellRelayLink({ invoke, channel, mode, events }) , pairing: (deps: Omit<ShellPairingDeps, "invoke" | "channel">) => new ShellPairing({ ...deps, invoke, channel }) } : {}),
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
    challenges: () => shellChallenges(invoke),
    sessions: (phones) => shellSessions(invoke, phones),
  };
}
