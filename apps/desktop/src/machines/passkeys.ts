// The desktop's passkey for the machines it reaches (item 108e, docs/multi-machine.md, part 12), as the shared client asks
// for one (`Passkeys`, packages/machine-client/src/passkeys.ts).
//
// The browser page uses `navigator.credentials`. Support for passkeys in this desktop web view was not checked, so
// this client uses the shell as its authenticator
// instead (src-tauri/src/machine_passkey.rs): it makes a key for each machine and signs only after macOS's own sheet,
// Touch ID or the login password, was answered for that one use, and it answers in WebAuthn's own shape, so the machine
// checks this key with the verifier it has for any passkey and nothing on the machine changes.
//
// The page never holds the key. It names the machine's credential and what the person is being asked to approve; the
// shell finds the key, builds the client data from the origin it kept at pairing, and signs. A closed sheet is
// `PasskeyCancelled`, so the person can press again, as the browser's closed prompt is.
import { type Assertion, PasskeyCancelled, PasskeyFailed, type PasskeyGet, type PasskeyPurpose, type PasskeyRole, type Passkeys, type Registration } from "@manut/machine-client";
import { fromBase64Url, toBase64Url } from "@manut/remote-channel";
import { type Key, t } from "../i18n";
import { type Keyring, refusalOf } from "./keys";

/** What the sheet says for each act, after "Manut AI is trying to". `{machine}` is the machine's name, or "a machine". */
const REASONS: Record<PasskeyPurpose | "pair", Key> = {
  pair: "machines.touch.pair",
  term_open: "machines.touch.term_open",
  view_open: "machines.touch.view_open",
  view_input: "machines.touch.view_input",
  move_out: "machines.touch.move_out",
  move_in: "machines.touch.move_in",
  allow: "machines.touch.allow",
  answer: "machines.touch.answer",
  start: "machines.touch.start",
  send: "machines.touch.send",
  revoke: "machines.touch.revoke",
  update: "machines.touch.update",
  pair_code: "machines.touch.pair_code",
  pair_allow: "machines.touch.pair_allow",
  set_level: "machines.touch.set_level",
  set_role: "machines.touch.set_role",
  file_read: "machines.touch.file_read",
  editor_open: "machines.touch.editor_open",
  file_save: "machines.touch.file_save",
};

export interface ShellPasskeysOptions {
  /** The API's origin: the relying party's exact origin, as the machine writes it (`relyingParty` in remote/host.ts). */
  readonly origin: string;
  /** Whether this window is the desktop shell on a Mac. */
  readonly available: boolean;
  /** The name of the machine a credential belongs to, for the sheet's words; "" or none reads as "a machine". */
  nameOf?(credentialId: Uint8Array): string;
}

/** The words of the sheet for one act. A role's change names the new role (item 278g; the owner's yes to question 10 on 6 Dec 2026): the
 *  machine binds its challenge to that exact role, so the person's touch is asked for what the sheet says and nothing else. */
function reasonFor(purpose: PasskeyPurpose | "pair", machine: string, role?: PasskeyRole): string {
  const name = machine || t("machines.aMachine");
  if (purpose === "set_role" && role) {
    if (role.kind !== "projects") return t(role.kind === "any" ? "machines.touch.set_role.any" : "machines.touch.set_role.named", { machine: name });
    return role.names.length ? t("machines.touch.set_role.projects", { machine: name, names: role.names.join(", ") }) : t("machines.touch.set_role.none", { machine: name });
  }
  return t(REASONS[purpose], { machine: name });
}

export function shellPasskeys(keyring: Keyring, options: ShellPasskeysOptions): Passkeys {
  const failure = (error: unknown): Error => (refusalOf(error) === "cancelled" ? new PasskeyCancelled() : new PasskeyFailed());
  return {
    available: options.available,
    create: async (request): Promise<Registration> => {
      if (!options.available) throw new PasskeyFailed();
      try {
        const made = await keyring.makePasskey({ rpId: request.rpId, origin: options.origin, challenge: toBase64Url(request.challenge), reason: reasonFor("pair", "") });
        return { credentialId: fromBase64Url(made.credentialId), clientDataJSON: fromBase64Url(made.clientDataJSON), authenticatorData: fromBase64Url(made.authenticatorData) };
      } catch (error) {
        throw failure(error);
      }
    },
    get: async (request: PasskeyGet): Promise<Assertion> => {
      if (!options.available) throw new PasskeyFailed();
      try {
        const answer = await keyring.signPasskey({
          credential: toBase64Url(request.credentialId),
          rpId: request.rpId,
          challenge: toBase64Url(request.challenge),
          reason: reasonFor(request.purpose ?? "allow", options.nameOf?.(request.credentialId) ?? "", request.role),
        });
        return {
          credentialId: fromBase64Url(answer.credentialId),
          clientDataJSON: fromBase64Url(answer.clientDataJSON),
          authenticatorData: fromBase64Url(answer.authenticatorData),
          signature: fromBase64Url(answer.signature),
        };
      } catch (error) {
        throw failure(error);
      }
    },
  };
}
