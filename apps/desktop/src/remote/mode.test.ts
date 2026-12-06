// The relay link's mode from the two kept choices (item 274, mode.ts).
import { describe, expect, it } from "vitest";
import { HOOKS_ONLY_CONSENT_VERSION, choiceHolds, linkMode, readKept } from "./mode";

const off = { on: false, consent: null };
const given = (version: number, on = true) => ({ on, consent: { at: 1, version } });

describe("the link's mode", () => {
  it("is the whole one while the phone switch holds, whatever the webhook-only choice", () => {
    expect(linkMode(given(1), 1, off)).toBe("phones");
    expect(linkMode(given(1), 1, given(HOOKS_ONLY_CONSENT_VERSION))).toBe("phones");
  });

  it("is webhooks alone only with the phone switch off and its own sheet accepted as it reads now", () => {
    expect(linkMode(off, 1, given(HOOKS_ONLY_CONSENT_VERSION))).toBe("hooks");
    expect(linkMode(given(1, false), 1, given(HOOKS_ONLY_CONSENT_VERSION))).toBe("hooks");
    expect(linkMode(off, 1, given(HOOKS_ONLY_CONSENT_VERSION - 1))).toBeNull();
    expect(linkMode(off, 1, given(HOOKS_ONLY_CONSENT_VERSION, false))).toBeNull();
  });

  it("is none with neither, and a phone switch under an older sheet asks again rather than run", () => {
    expect(linkMode(off, 1, off)).toBeNull();
    expect(linkMode(given(1), 2, off)).toBeNull();
    expect(linkMode(given(1), 2, given(HOOKS_ONLY_CONSENT_VERSION))).toBe("hooks");
  });

  it("holds a choice only when on with a consent at least as new", () => {
    expect(choiceHolds(given(2), 1)).toBe(true);
    expect(choiceHolds(given(1), 2)).toBe(false);
    expect(choiceHolds({ on: true, consent: null }, 1)).toBe(false);
  });
});

describe("a kept choice", () => {
  it("reads what was written, and anything unreadable as off with no consent", () => {
    expect(readKept(JSON.stringify(given(1)))).toEqual(given(1));
    for (const raw of [null, undefined, "", "{", "[]", JSON.stringify({ on: "yes" }), JSON.stringify({ on: true, consent: { at: "1", version: 1 } })]) {
      const read = readKept(raw);
      expect(read.on && read.consent !== null).toBe(false);
    }
  });
});
