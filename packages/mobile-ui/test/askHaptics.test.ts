// Which finished answers earn a haptic (src/frame/askHaptics.ts, item 347b). The frame's own flow, the press and the Mac's reply, is
// tested in the phone app over the pretend Mac (apps/phone/test/PhoneFrame.test.tsx, "haptics").
import { describe, expect, it } from "vitest";
import { hapticFor } from "../src/frame/askHaptics";

describe("the haptic a finished answer earns", () => {
  it("is a success for an ask the Mac settled", () => {
    for (const note of ["allowed", "declined", "answered"] as const) expect(hapticFor(note)).toBe("success");
  });
  it("is a warning for an ask the Mac refused", () => {
    for (const note of ["changed", "late", "busy", "not_offered", "level", "closed"] as const) expect(hapticFor(note)).toBe("warning");
  });
  it("is none where the Mac said nothing or the passkey prompt did not finish", () => {
    for (const note of ["confirm", "passkey_failed", "passkey_refused", "no_answer", "uncertain"] as const) expect(hapticFor(note)).toBeNull();
  });
});
