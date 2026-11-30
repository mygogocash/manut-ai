import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { propertyOptions } from "../../../test/property-options";
import { DECISION_TTL_MS, DecisionChallenges, answerOption, decisionChallenge, type DecisionBinding } from "../src/index";
import { DEVICE_ID, OTHER_DEVICE_ID, seededRandom } from "./support";
import { FLAG, RP, assertion, newAuthenticator } from "./passkey";

const text = fc.string({ unit: "grapheme", minLength: 1, maxLength: 30 });
const binding = fc.record({ deviceId: fc.constant(DEVICE_ID), requestId: text, revision: fc.integer({ min: 1, max: 0xffff_fffe }), optionId: text });
const nonce = fc.uint8Array({ minLength: 32, maxLength: 32 });

describe("passkey decision properties (item 115)", () => {
  it("every binding field and nonce is covered by the challenge", async () => {
    await fc.assert(fc.asyncProperty(binding, nonce, async (bound, bytes) => {
      const challenge = await decisionChallenge(bytes, bound);
      const changed: DecisionBinding[] = [
        { ...bound, deviceId: OTHER_DEVICE_ID }, { ...bound, requestId: bound.requestId + "!" },
        { ...bound, revision: bound.revision + 1 }, { ...bound, optionId: bound.optionId + "!" },
      ];
      for (const other of changed) expect(await decisionChallenge(bytes, other)).not.toEqual(challenge);
      const different = bytes.slice(); different[0] = different[0]! ^ 1;
      expect(await decisionChallenge(different, bound)).not.toEqual(challenge);
    }), propertyOptions);
  });

  it("question answers bind their exact text, type, order and skipped values", async () => {
    await fc.assert(fc.asyncProperty(text, text, async (id, answer) => {
      expect(await answerOption(answer)).not.toBe(await answerOption(answer + "!"));
      expect(await answerOption(answer)).not.toBe(await answerOption([[id, answer]]));
      expect(await answerOption([[id, answer], [id + "!", null]])).not.toBe(await answerOption([[id + "!", null], [id, answer]]));
      expect(await answerOption([[id, null]])).not.toBe(await answerOption([[id, ""]]));
    }), propertyOptions);
  });

  it("concurrent valid answers consume a challenge once, with any generated binding", async () => {
    const device = await newAuthenticator();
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
    const device = await newAuthenticator();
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
