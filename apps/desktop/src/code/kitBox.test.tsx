// What a lane's chat box draws beside its text (item 251c): which chips each view keeps. The box's own Add files, microphone, Send and
// Rewind are not on this list; the live menus are drawn from stores, so e2e/lane-owner.spec.ts is where a browser walks them.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { boxChips } from "./ownerLane";

describe("the chips of a lane's box", () => {
  it("keeps none of the agent's own choices in the owner's view", () => {
    expect(boxChips("owner", true)).toEqual({ agent: false, model: false, modes: false });
  });
  it("keeps all of them in the developer's view", () => {
    expect(boxChips("developer", true)).toEqual({ agent: true, model: true, modes: true });
  });
  it("keeps all of them in a chat that is not a lane, in either view", () => {
    expect(boxChips("owner", false)).toEqual({ agent: true, model: true, modes: true });
    expect(boxChips("developer", false)).toEqual({ agent: true, model: true, modes: true });
  });
  it("is what the session's box reads, and says the dial's level as the approval button's word", () => {
    const src = readFileSync(new URL("../sessions/SessionView.tsx", import.meta.url), "utf8");
    expect(src).toContain("boxChips(useCodeView(), isLaneChat(chatKey))");
    expect(src).toContain("chips.agent &&");
    expect(src).toContain("chips.model &&");
    expect(src).toContain("modes={chips.modes}");
    expect(src).toContain("t(`kit.level.${careful ? DEFAULT_KIT_LEVEL : project.level}`)");
  });
});
