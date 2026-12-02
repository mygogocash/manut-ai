// Passkeys in the app: the seam item 243 fills (docs/ios-design.md, question 3; apps/phone/README.md, "What waits for
// the owner's Apple account").
//
// The person's passkey belongs to the web app's relying party (manut.xyz, or dev.manut.xyz for the dev API). The app's
// page is `tauri://localhost`, so the web view's own `navigator.credentials` may not make or use a passkey for it. The
// road is the system's own passkey sheet through AuthenticationServices, which iOS allows only to an app whose
// associated domains name that relying party, checked against `apple-app-site-association` on the domain, which names
// the app by the owner's Apple team ID. Until the owner's team is in the app (item 243), passkeys are not available
// here. The shared client then stops a pairing before the code is spent (`pairWithMac`: `no_passkeys`) and says why, so
// a code is never used up on a phone that could not finish.
//
// Item 243 replaces `noPasskeysYet` with a small Swift plugin answering `create` and `get` as `navigator.credentials`
// does (`Registration`, `Assertion`), and the rest of the app stays as it is.
import { PasskeyFailed, type Passkeys } from "@manut/machine-client";

export function noPasskeysYet(): Passkeys {
  return {
    available: false,
    create: async () => {
      throw new PasskeyFailed();
    },
    get: async () => {
      throw new PasskeyFailed();
    },
  };
}
