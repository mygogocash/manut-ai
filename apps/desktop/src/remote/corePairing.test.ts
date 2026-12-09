// Pairing's bytes, as the package makes them (item 206h): the shell's Mac side (src-tauri/src/remote_pairing.rs) is pinned
// to them by `matches_the_bytes_the_package_makes`, so a phone, which runs the package unchanged, cannot tell which side
// answered it. `UPDATE_PAIRING_VECTOR=1` writes the vector again.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type PairingOffer, doorTokenHash, encodePairingGrant, macPairing, pairingLink, toBase64Url, toHex } from "@manut/remote-channel";
import { forgetStartedPairings, macReceiveCommitWith, startPairingWith } from "../../../../packages/remote-channel/src/testing";

const FILE = fileURLToPath(new URL("../../src-tauri/src/remote_pairing_vector.json", import.meta.url));
const HOST = toBase64Url(new Uint8Array(32).fill(9));
const DOOR = "6A1E2B3C-4D5E-4F60-8172-8394A5B6C7D8";
const DEVICE = "D1E2F3A4-B5C6-4D7E-8F90-A1B2C3D4E5F6";

/** Made-up throwaway keys, fixed so the run is the same bytes each time. They protect nothing. */
const PHONE_KEY = { d: "6aPjfaVus-a4XZsjx9KE48mvm7V4zIXebtF6Gi9dfIA", x: "7RMahqTm-UeI82Tw5LPtx7w4NYJMKcU8hRffB6Z7Nkw", y: "v1K92JHfTQT93OHa-fU40WzBR3u3F1YfjXiamNxtmlM" };
const MAC_KEY = { d: "J8mm2li27BA0iivnD-1rvBCe6MkwzkrCcV-4lDDTSWk", x: "R2PjY1YcXe9d-_FBXWeMueB2x3_AqJmZxaqTttSNe8Q", y: "RbeHzqH_DF9G91QPfdqKQucpEzZWgKGKQ5_8tG50JSY" };

async function pair(key: { d: string; x: string; y: string }): Promise<CryptoKeyPair> {
  const curve = { name: "ECDH", namedCurve: "P-256" } as const;
  const privateKey = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", ...key }, curve, false, ["deriveBits"]);
  const publicKey = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: key.x, y: key.y }, curve, true, []);
  return { privateKey, publicKey };
}

describe("pairing's bytes", () => {
  it("are the same in the shell and the package, the grant and a record from the phone included", async () => {
    forgetStartedPairings();
    const offer: PairingOffer = { hostId: HOST, doorId: DOOR, doorToken: new Uint8Array(32).fill(7), secret: new Uint8Array(32).fill(8) };
    const link = pairingLink("https://manut.xyz/app/", offer);
    const tailnetLink = pairingLink("https://manut.xyz/app/", { ...offer, tailnet: "mac.tail1.ts.net" });
    const mac = macPairing({ ...offer, secret: offer.secret.slice() }, 0);
    const phonePair = await pair(PHONE_KEY);
    const { commit, phone } = await startPairingWith({ ...offer, secret: offer.secret.slice() }, phonePair);
    const key = await macReceiveCommitWith(mac, commit, 1, await pair(MAC_KEY));
    const proof = await phone.receiveKey(key);
    const { confirm } = await mac.receiveProof(proof, 2);
    const { checkCode, channel: phoneChannel } = await phone.receiveConfirm(confirm);
    const macChannel = mac.allow(checkCode, 3);
    const grant = { deviceId: DEVICE, doorToken: new Uint8Array(32).fill(4), secret: new Uint8Array(32).fill(5) };
    const [grantRecord] = await macChannel.seal(encodePairingGrant(grant));
    const phoneMessage = JSON.stringify({ t: "registered", name: "Phone" });
    const [phoneRecord] = await phoneChannel.seal(new TextEncoder().encode(phoneMessage));
    // The package agrees with itself before the shell is asked to.
    expect(new TextDecoder().decode((await macChannel.open(phoneRecord!))!)).toBe(phoneMessage);
    expect(await phoneChannel.open(grantRecord!)).toEqual(encodePairingGrant(grant));
    const peer = await crypto.subtle.importKey("raw", key.slice(2), { name: "ECDH", namedCurve: "P-256" }, false, []);
    const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: peer }, phonePair.privateKey, 256));
    const door = Uint8Array.from(DOOR.replace(/-/g, "").match(/../g)!.map((h) => parseInt(h, 16)));
    const label = new TextEncoder().encode("manut-remote-v1 pair");
    const all = new Uint8Array([...label, ...new Uint8Array(32).fill(9), ...door, ...commit, ...key, ...proof.slice(0, 67)]);
    const th = new Uint8Array(await crypto.subtle.digest("SHA-256", all));
    const vector = {
      hostId: HOST, doorId: DOOR, secret: toHex(offer.secret), doorToken: toHex(offer.doorToken), doorTokenHash: await doorTokenHash(offer.doorToken),
      link, tailnetLink, commit: toHex(commit), key: toHex(key), proof: toHex(proof), confirm: toHex(confirm), ecdh: toHex(ecdh), th: toHex(th),
      checkCode, deviceId: DEVICE, grantToken: toHex(grant.doorToken), k: toHex(grant.secret), grantRecord: toHex(grantRecord!),
      phoneMessage, phoneRecord: toHex(phoneRecord!),
    };
    const want = `${JSON.stringify(vector, null, 2)}\n`;
    if (process.env.UPDATE_PAIRING_VECTOR === "1") writeFileSync(FILE, want);
    // Parsed, so a checkout that wrote the file with CRLF line endings still compares the same bytes.
    expect(JSON.parse(readFileSync(FILE, "utf8"))).toEqual(vector);
  });
});
