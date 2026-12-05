// Each agent's minimum version (item 260b): only a version known to be older says so, with the line that updates it, and
// every minimum names where in the repository it comes from.
import { afterEach, describe, expect, it } from "vitest";
import { LANGS, setLang, t } from "../../i18n";
import { MINIMUMS, oldNote, olderThan, tooOld, upgradeLine, versionParts } from "./minVersions";

afterEach(() => setLang("en"));

describe("comparing versions", () => {
  it("reads the numbers and leaves out a pre-release or build suffix", () => {
    expect(versionParts("2.1.322")).toEqual([2, 1, 322]);
    expect(versionParts("v0.167.0-alpha.3.2")).toEqual([0, 167, 0]);
    expect(versionParts("2026.11.22-1a2b3c")).toEqual([2026, 11, 22]);
    expect(versionParts("nightly")).toBeNull();
  });

  it("is older only when a number is smaller, and never when either side cannot be read", () => {
    expect(olderThan("2.1.300", "2.1.322")).toBe(true);
    expect(olderThan("2.0.999", "2.1.0")).toBe(true);
    expect(olderThan("2.1.322", "2.1.322")).toBe(false);
    expect(olderThan("2.1", "2.1.0")).toBe(false);
    expect(olderThan("3.0.0", "2.1.322")).toBe(false);
    expect(olderThan("0.167.0-alpha.3.2", "0.167.0")).toBe(false);
    expect(olderThan("dev", "2.1.322")).toBe(false);
  });
});

describe("the table", () => {
  it("lists only agents whose version the Providers page reads, each with its reason", () => {
    // VERSION_AGENTS in src-tauri/src/providers.rs
    const read = ["claude", "codex", "opencode", "gemini", "grok", "cursor-agent", "agy"];
    for (const [id, m] of Object.entries(MINIMUMS)) {
      expect(read, id).toContain(id);
      expect(versionParts(m.min), id).not.toBeNull();
      expect(m.why.length, id).toBeGreaterThan(20);
    }
  });

  it("says nothing for an agent with no minimum, an unread version, or one new enough", () => {
    expect(tooOld("omp", "1.0.0")).toBeNull();
    expect(tooOld("claude", undefined)).toBeNull();
    expect(tooOld("claude", "2.1.400")).toBeNull();
    expect(tooOld("claude", "2.1.100")?.min).toBe("2.1.322");
  });
});

describe("what an older agent says", () => {
  it("names the minimum and the agent's own install line, which installs the newest release", () => {
    expect(upgradeLine("claude")).toBe("npm i -g @anthropic-ai/claude-code");
    expect(oldNote("claude", "2.1.100")).toBe("Older than 2.1.322, the oldest version Manut AI was checked with. To update, run: npm i -g @anthropic-ai/claude-code");
    expect(oldNote("claude", "2.1.400")).toBe("");
    expect(oldNote("claude", undefined)).toBe("");
  });

  it("without a known line, says to update it the way it was installed", () => {
    // Cursor's line is its ACP row's, which no row describes in a test
    expect(oldNote("cursor-agent", "2026.1.1")).toBe(t("prov.oldVersionPlain", { min: "2026.11.22" }));
  });

  it("is worded in every language", () => {
    for (const lang of LANGS) {
      setLang(lang);
      expect(oldNote("claude", "1.0.0"), lang).toContain("2.1.322");
      expect(oldNote("claude", "1.0.0"), lang).toContain("npm i -g @anthropic-ai/claude-code");
      expect(t("prov.verOld", { v: "1.0.0" }), lang).toContain("1.0.0");
    }
  });
});
