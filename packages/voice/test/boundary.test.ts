// What this package may reach and keep (item 346a): it imports nothing from an app and no other package, logs nothing,
// fetches nothing, and keeps only the person's three voice choices in the page's storage, never words or audio.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..", "src");
const files = readdirSync(SRC).filter((f) => f.endsWith(".ts"));

describe("the voice package's boundary", () => {
  it("imports only its own files", () => {
    expect(files.length).toBeGreaterThanOrEqual(6);
    for (const f of files) {
      const imports = [...readFileSync(join(SRC, f), "utf8").matchAll(/^\s*(?:import|export)[^;]*?from\s+"([^"]+)"/gm)].map((m) => m[1]!);
      for (const i of imports) expect(i, `${f} imports ${i}`).toMatch(/^\.\/[\w]+$/);
    }
  });

  it("logs nothing, fetches nothing, and keeps only the three choices", () => {
    for (const f of files) expect(readFileSync(join(SRC, f), "utf8"), f).not.toMatch(/console\.|indexedDB|sessionStorage|\bfetch\(/);
    const rules = readFileSync(join(SRC, "rules.ts"), "utf8");
    expect([...rules.matchAll(/"(manut\.voice\.\w+)"/g)].map((m) => m[1]).sort()).toEqual(["manut.voice.lang", "manut.voice.voices", "manut.voice.where"]);
  });
});
