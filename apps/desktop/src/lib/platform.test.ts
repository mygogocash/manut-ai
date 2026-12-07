import { afterEach, describe, expect, it, vi } from "vitest";
import { isMacPlatform } from "./platform";

// The check reads `navigator.platform` at each call, so a test sets it with a stub and restores it after.
describe("isMacPlatform", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["MacIntel", true],
    ["iPhone", true],
    ["iPad", true],
    ["Win32", false],
    ["Linux x86_64", false],
  ])("%s gives %s", (platform, expected) => {
    vi.stubGlobal("navigator", { platform });
    expect(isMacPlatform()).toBe(expected);
  });

  it("is false when there is no navigator", () => {
    vi.stubGlobal("navigator", undefined);
    expect(isMacPlatform()).toBe(false);
  });
});
