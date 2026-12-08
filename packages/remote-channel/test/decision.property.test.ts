import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { propertyOptions } from "../../../test/property-options";
import { DECISION_TTL_MS, DecisionChallenges, answerOption, decisionChallenge, type DecisionBinding } from "../src/index";
import { DEVICE_ID, OTHER_DEVICE_ID, seededRandom } from "./support";
import { FLAG, RP, assertion, newAuthenticator, type Authenticator } from "./passkey";

const text = fc.string({ unit: "grapheme", minLength: 1, maxLength: 30 });
const binding = fc.record({ deviceId: fc.constant(DEVICE_ID), requestId: text, revision: fc.integer({ min: 1, max: 0xffff_fffe }), optionId: text });
const nonce = fc.uint8Array({ minLength: 32, maxLength: 32 });

describe("passkey decision properties (item 115)", () => {
  // The stand-in P-256 keypair is read-only during verification (`verifyPasskeyAssertion` copies `publicKey`), so lazily
  // sharing one keypair across the two property tests avoids generating a second P-256 key without work during collection.
  let cachedDevice: Promise<Authenticator> | undefined;
  const getDevice = (): Promise<Authenticator> => {
    if (cachedDevice === undefined) {
      cachedDevice = newAuthenticator().catch((err) => {
        cachedDevice = undefined;
        throw err;
      });
    }
    return cachedDevice;
  };

  it("every binding field and nonce is covered by the challenge", async () => {
    await fc.assert(fc.asyncProperty(binding, nonce, async (bound, bytes) => {
      const different = bytes.slice(); different[0] = different[0]! ^ 1;
      const changed: DecisionBinding[] = [
        { ...bound, deviceId: OTHER_DEVICE_ID }, { ...bound, requestId: bound.requestId + "!" },
        { ...bound, revision: bound.revision + 1 }, { ...bound, optionId: bound.optionId + "!" },
      ];
      const [challenge, flipped, ...others] = await Promise.all([
        decisionChallenge(bytes, bound),
        decisionChallenge(different, bound),
        ...changed.map((other) => decisionChallenge(bytes, other)),
      ]);
      for (const other of others) expect(other).not.toEqual(challenge);
      expect(flipped).not.toEqual(challenge);
    }), propertyOptions);
  });

  it("question answers bind their exact text, type, order and skipped values", async () => {
    await fc.assert(fc.asyncProperty(text, text, async (id, answer) => {
      const [plain, bumped, paired, ordered, reversed, skipped, empty] = await Promise.all([
        answerOption(answer),
        answerOption(answer + "!"),
        answerOption([[id, answer]]),
        answerOption([[id, answer], [id + "!", null]]),
        answerOption([[id + "!", null], [id, answer]]),
        answerOption([[id, null]]),
        answerOption([[id, ""]]),
      ]);
      expect(plain).not.toBe(bumped);
      expect(plain).not.toBe(paired);
      expect(ordered).not.toBe(reversed);
      expect(skipped).not.toBe(empty);
    }), propertyOptions);
  });

  it("concurrent valid answers consume a challenge once, with any generated binding", async () => {
    const device = await getDevice();
    await fc.assert(fc.asyncProperty(binding, fc.integer({ min: 0, max: DECISION_TTL_MS - 1 }), async (bound, elapsed) => {
      const vault = new DecisionChallenges({ random: seededRandom(178) });
      const issued = await vault.issue(bound, 1_000);
      const signed = await assertion(device, issued.challenge);
      const answer = { ...signed, ...bound, challengeId: issued.id };
      const context = { deviceId: DEVICE_ID, passkey: device.passkey, rp: RP, now: 1_000 + elapsed };
      const results = await Promise.all([vault.verify(answer, context), vault.verify(answer, context)]);
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results).toContainEqual({ ok: false, refused: "unknown" });
      expect(vault.size).toBe(0);
    }), propertyOptions);
  });

  it("wrong bindings, expiry and absent user verification refuse and spend the challenge", async () => {
    const device = await getDevice();
    await fc.assert(fc.asyncProperty(binding, fc.constantFrom("request", "revision", "choice", "device", "expired", "unverified"), async (bound, fault) => {
      const vault = new DecisionChallenges({ random: seededRandom(178) });
      const issued = await vault.issue(bound, 1_000);
      const signed = await assertion(device, issued.challenge, fault === "unverified" ? { flags: FLAG.UP } : {});
      const answer = { ...signed, ...bound, challengeId: issued.id,
        ...(fault === "request" ? { requestId: bound.requestId + "!" } : {}),
        ...(fault === "revision" ? { revision: bound.revision + 1 } : {}),
        ...(fault === "choice" ? { optionId: bound.optionId + "!" } : {}),
      };
      const context = { deviceId: fault === "device" ? OTHER_DEVICE_ID : DEVICE_ID, passkey: device.passkey, rp: RP, now: fault === "expired" ? issued.expiresAt : 1_001 };
      const refused = { request: "other_request", revision: "other_revision", choice: "other_choice", device: "other_device", expired: "expired", unverified: "no_verification" }[fault];
      expect(await vault.verify(answer, context)).toEqual({ ok: false, refused });
      expect(await vault.verify(answer, context)).toEqual({ ok: false, refused: "unknown" });
    }), propertyOptions);
  });
});
