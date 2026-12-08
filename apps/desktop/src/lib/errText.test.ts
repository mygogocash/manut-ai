import { describe, expect, it } from "vitest";
import { MASK } from "./secrets";
import { errText } from "./errText";

describe("errText", () => {
  it("says the message of an Error or a refusal, and the value of anything else", () => {
    expect(errText(new Error("no"))).toBe("no");
    expect(errText({ message: "refused" })).toBe("refused");
    expect(errText("plain")).toBe("plain");
    expect(errText(null)).toBe("null");
    expect(errText(42)).toBe("42");
    expect(errText({})).toBe("[object Object]");
  });

  it("masks secrets embedded in thrown errors, refusal objects, and strings", () => {
    const token = ["ghp", "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8"].join("_");
    const stripe = ["sk", "test", "1234567890abcdef"].join("_");
    const auth = `Authorization: Bearer ${"A1b2C3d4".repeat(4)}`;
    expect(errText(new Error(`failed with ${token}`))).toBe(`failed with ${MASK}`);
    expect(errText({ message: `bad key ${stripe}` })).toBe(`bad key ${MASK}`);
    expect(errText(auth)).not.toContain("A1b2C3d4");
    expect(errText(auth)).toContain(MASK);
  });
});
