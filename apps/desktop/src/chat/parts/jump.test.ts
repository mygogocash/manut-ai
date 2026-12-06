import { afterEach, describe, expect, it } from "vitest";
import { clearJump, jumpTo, takeJump } from "./jump";

afterEach(clearJump);

describe("the hand-over from History to a chat's timeline (item 302)", () => {
  it("gives the message once, to the chat it was asked for, when its row is drawn", () => {
    jumpTo("fold:buddy:a", "m2");
    expect(takeJump("fold:buddy:b", () => true)).toBeNull();
    expect(takeJump("fold:buddy:a", () => true)).toBe("m2");
    expect(takeJump("fold:buddy:a", () => true)).toBeNull();
  });

  it("keeps the ask while the message is not drawn yet, as a chat still loading its messages", () => {
    jumpTo("fold:buddy:a", "m2");
    expect(takeJump("fold:buddy:a", () => false)).toBeNull();
    expect(takeJump("fold:buddy:a", (id) => id === "m2")).toBe("m2");
  });

  it("is replaced by a newer ask", () => {
    jumpTo("fold:buddy:a", "m1");
    jumpTo("fold:buddy:c", "m5");
    expect(takeJump("fold:buddy:a", () => true)).toBeNull();
    expect(takeJump("fold:buddy:c", () => true)).toBe("m5");
  });
});
