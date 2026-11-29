import { expect, it } from "vitest";
import { fromBase64Url, verifyPasskeyAssertion, verifyPasskeyRegistration } from "@manut/remote-channel";
import fixture from "../../src-tauri/test-data/machine-passkey.json";

it("the machine verifies the Rust shell's registration and signature with user verification required", async () => {
  const registration = {
    credentialId: fromBase64Url(fixture.registration.credentialId),
    clientDataJSON: fromBase64Url(fixture.registration.clientDataJSON),
    authenticatorData: fromBase64Url(fixture.registration.authenticatorData),
  };
  const expected = { challenge: fromBase64Url(fixture.registration.challenge), rp: fixture.rp };
  const made = await verifyPasskeyRegistration(registration, expected);
  expect(made.ok).toBe(true);
  if (!made.ok) throw new Error(made.refused);
  const assertion = {
    credentialId: fromBase64Url(fixture.assertion.credentialId),
    clientDataJSON: fromBase64Url(fixture.assertion.clientDataJSON),
    authenticatorData: fromBase64Url(fixture.assertion.authenticatorData),
    signature: fromBase64Url(fixture.assertion.signature),
  };
  const get = { challenge: fromBase64Url(fixture.assertion.challenge), rp: fixture.rp, passkey: made.passkey };
  expect(await verifyPasskeyAssertion(assertion, get)).toEqual({ ok: true, signCount: 0 });
  registration.authenticatorData[32]! &= ~0x04;
  expect(await verifyPasskeyRegistration(registration, expected)).toMatchObject({ ok: false, refused: "no_verification" });
  assertion.authenticatorData[32]! &= ~0x04;
  expect(await verifyPasskeyAssertion(assertion, get)).toMatchObject({ ok: false, refused: "no_verification" });
  expect(await verifyPasskeyAssertion(assertion, { ...get, challenge: new Uint8Array(32) })).toMatchObject({ ok: false, refused: "wrong_challenge" });
});
