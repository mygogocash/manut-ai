/// The client's passkey: made once at pairing, and used for every Allow (docs/remote-access.md, "Each decision"). In the
/// browser page the browser makes and keeps it (iCloud Keychain on an iPhone, the Google Password Manager on Android);
/// the page only asks it to sign. In the desktop app the shell makes and keeps it in the keychain and signs only after
/// macOS's own sheet (Touch ID or the login password), in WebAuthn's own shape so the machine checks it as any passkey
/// (item 108e, apps/desktop/src/machines/passkeys.ts). Both calls need the person's own unlock, and both are made straight
/// from the person's tap, since Safari refuses a passkey prompt the person did not start.
///
/// What a page can never do with it: read its private key, make it sign without the person, or delete it.

export interface PasskeyCreate {
  /// The relying party: this page's host, which the Mac names too.
  readonly rpId: string;
  /// The Mac's 32 random bytes for this registration.
  readonly challenge: Uint8Array;
  /// This phone's device id, which the Mac sent as the passkey's user.
  readonly userId: string;
  /// The name the phone's passwords list shows for it.
  readonly label: string;
}

/// What the passkey is being asked to approve, so a client that shows its own sheet (the desktop's) can say so in words.
/// The browser's own prompt names nothing of it and ignores this.
export type PasskeyPurpose = "view_open" | "view_input" | "term_open" | "move_out" | "move_in" | "allow" | "answer" | "start" | "send" | "revoke" | "update" | "pair_code" | "pair_allow" | "set_level" | "set_role" | "file_read" | "file_save" | "editor_open";

/// The role a `set_role` would keep (item 278g), as a sheet says it: the projects by the names this client was shown for them. The touch is asked
/// for this role and no other, since the machine binds its challenge to the exact role, so a sheet that shows its own words names it.
export type PasskeyRole = { readonly kind: "any" } | { readonly kind: "named" } | { readonly kind: "projects"; readonly names: readonly string[] };

export interface PasskeyGet {
  readonly rpId: string;
  /// What the passkey signs: the decision challenge the phone computed (`decisionChallenge`).
  readonly challenge: Uint8Array;
  readonly credentialId: Uint8Array;
  readonly purpose?: PasskeyPurpose;
  /// With `set_role`: the new role, for the sheet's words.
  readonly role?: PasskeyRole;
}

export interface Registration {
  readonly credentialId: Uint8Array;
  readonly clientDataJSON: Uint8Array;
  readonly authenticatorData: Uint8Array;
}

export interface Assertion extends Registration {
  readonly signature: Uint8Array;
}

/// The person closed the prompt, or the browser refused it because it did not come from a tap. Either way the person
/// can press again.
export class PasskeyCancelled extends Error {
  constructor() {
    super("The passkey prompt was closed.");
    this.name = "PasskeyCancelled";
  }
}

/// Anything else: no passkey support, another site's relying party, a broken answer.
export class PasskeyFailed extends Error {
  constructor() {
    super("The phone could not use a passkey.");
    this.name = "PasskeyFailed";
  }
}

export interface Passkeys {
  /// Whether this client can make and use a passkey at all.
  readonly available: boolean;
  create(request: PasskeyCreate): Promise<Registration>;
  get(request: PasskeyGet): Promise<Assertion>;
}
