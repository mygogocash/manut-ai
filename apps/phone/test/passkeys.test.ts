// The passkey seam until item 243 (src/passkeys.ts): the app says it has no passkeys, so a pairing stops before anything
// is spent: no door marked used on the phone, no socket opened to the relay, and the code still good on the Mac.
import { liveBackend, memoryVault, PasskeyFailed, type PairStep } from "@manut/machine-client";
import { newPairingOffer, pairingLink, toBase64Url } from "@manut/remote-channel";
import { describe, expect, it } from "vitest";
import { noPasskeysYet } from "../src/passkeys";

const ORIGIN = "https://dev.manut.xyz";

describe("passkeys before item 243", () => {
  it("are not available, and making or using one fails as a closed sheet does", async () => {
    const passkeys = noPasskeysYet();
    expect(passkeys.available).toBe(false);
    await expect(passkeys.create({} as Parameters<typeof passkeys.create>[0])).rejects.toBeInstanceOf(PasskeyFailed);
    await expect(passkeys.get({} as Parameters<typeof passkeys.get>[0])).rejects.toBeInstanceOf(PasskeyFailed);
  });

  it("stop a pairing with no_passkeys before the code is spent or the relay is dialled", async () => {
    const vault = memoryVault();
    let spent = 0;
    const counted = { ...vault, spend: (door: string) => ((spent += 1), vault.spend(door)) };
    const dialled: string[] = [];
    const backend = liveBackend({
      origin: ORIGIN,
      connect: (url) => {
        dialled.push(url);
        throw new Error("no socket in this test");
      },
      vault: counted,
      passkeys: noPasskeysYet(),
      relay: async () => "on",
      name: "iPhone, Manut AI app",
      label: "Your Mac",
    });
    const link = pairingLink(`${ORIGIN}/app/`, newPairingOffer(toBase64Url(new Uint8Array(32).fill(7))));
    const steps: PairStep[] = [];
    expect(await backend.pair(link, (step) => steps.push(step))).toEqual({ ok: false, why: "no_passkeys" });
    expect(spent).toBe(0);
    expect(dialled).toEqual([]);
    expect(steps).toEqual([]);
  });
});
