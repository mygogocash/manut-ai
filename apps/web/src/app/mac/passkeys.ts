/// The browser's own passkeys, through `navigator.credentials` (the shared types and errors are
/// `@manut/machine-client`'s, `src/passkeys.ts`). Made once at pairing and used for every Allow; both calls need Face ID,
/// a fingerprint or the phone's passcode (`userVerification: "required"`), and both are made straight from the person's
/// tap, since Safari refuses a passkey prompt the person did not start.
import { PasskeyCancelled, PasskeyFailed, type Passkeys } from "@manut/machine-client";

export { PasskeyCancelled, PasskeyFailed, type Assertion, type PasskeyCreate, type PasskeyGet, type Passkeys, type Registration } from "@manut/machine-client";

const bytes = (buffer: ArrayBuffer | ArrayBufferView): Uint8Array =>
  buffer instanceof ArrayBuffer ? new Uint8Array(buffer.slice(0)) : new Uint8Array(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));

const own = (data: Uint8Array): Uint8Array<ArrayBuffer> => {
  const copy = new Uint8Array(data.length);
  copy.set(data);
  return copy;
};

function failure(error: unknown): Error {
  // NotAllowedError is both a closed prompt and a prompt that was not started from a tap; AbortError is a prompt the page
  // or the system cancelled. Each can be pressed again.
  const name = error instanceof DOMException || error instanceof Error ? error.name : "";
  return name === "NotAllowedError" || name === "AbortError" ? new PasskeyCancelled() : new PasskeyFailed();
}

/// The browser's own WebAuthn, through `navigator.credentials`.
export function browserPasskeys(): Passkeys {
  const available = typeof window !== "undefined" && typeof window.PublicKeyCredential === "function" && !!navigator.credentials;
  return {
    available,
    create: async (request) => {
      if (!available) throw new PasskeyFailed();
      let credential: Credential | null;
      try {
        credential = await navigator.credentials.create({
          publicKey: {
            rp: { id: request.rpId, name: "Manut AI" },
            user: { id: own(new TextEncoder().encode(request.userId)), name: request.label, displayName: request.label },
            challenge: own(request.challenge),
            pubKeyCredParams: [{ type: "public-key", alg: -7 }],
            authenticatorSelection: { authenticatorAttachment: "platform", residentKey: "preferred", userVerification: "required" },
            attestation: "none",
            timeout: 120_000,
          },
        });
      } catch (error) {
        throw failure(error);
      }
      const response = (credential as PublicKeyCredential | null)?.response as AuthenticatorAttestationResponse | undefined;
      if (!credential || !response || typeof response.getAuthenticatorData !== "function") throw new PasskeyFailed();
      return {
        credentialId: bytes((credential as PublicKeyCredential).rawId),
        clientDataJSON: bytes(response.clientDataJSON),
        authenticatorData: bytes(response.getAuthenticatorData()),
      };
    },
    get: async (request) => {
      if (!available) throw new PasskeyFailed();
      let credential: Credential | null;
      try {
        credential = await navigator.credentials.get({
          publicKey: {
            rpId: request.rpId,
            challenge: own(request.challenge),
            allowCredentials: [{ type: "public-key", id: own(request.credentialId) }],
            userVerification: "required",
            timeout: 60_000,
          },
        });
      } catch (error) {
        throw failure(error);
      }
      const response = (credential as PublicKeyCredential | null)?.response as AuthenticatorAssertionResponse | undefined;
      if (!credential || !response) throw new PasskeyFailed();
      return {
        credentialId: bytes((credential as PublicKeyCredential).rawId),
        clientDataJSON: bytes(response.clientDataJSON),
        authenticatorData: bytes(response.authenticatorData),
        signature: bytes(response.signature),
      };
    },
  };
}
