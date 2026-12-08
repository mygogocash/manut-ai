import { describe, expect, it } from "vitest";
import { namesMatch } from "../src/delete/confirm";

describe("the typed name that turns Delete forever on", () => {
  it("matches the shop's name exactly", () => {
    expect(namesMatch("Northlight Studio", "Northlight Studio")).toBe(true);
    expect(namesMatch("Northlight Studi", "Northlight Studio")).toBe(false);
    expect(namesMatch("Northlight Studio ", "Northlight Studio!")).toBe(false);
    expect(namesMatch("", "Northlight Studio")).toBe(false);
  });

  it("ignores spaces at the ends of what was typed, and of the name, but nothing else", () => {
    expect(namesMatch("  Northlight Studio\n", "Northlight Studio")).toBe(true);
    expect(namesMatch("Northlight Studio", "  Northlight Studio  ")).toBe(true);
    expect(namesMatch("Northlight  Studio", "Northlight Studio")).toBe(false);
    expect(namesMatch("northlight studio", "Northlight Studio")).toBe(false);
  });

  it("counts a name written two ways in Unicode as the same name", () => {
    expect(namesMatch("café".normalize("NFD"), "café".normalize("NFC"))).toBe(true);
    expect(namesMatch("ร้านน้ำ".normalize("NFD"), "ร้านน้ำ".normalize("NFC"))).toBe(true);
    expect(namesMatch("cafe", "café")).toBe(false);
  });

  it("has nothing to ask for when the shop has no name", () => {
    expect(namesMatch("", "")).toBe(true);
    expect(namesMatch("", "   ")).toBe(true);
  });
});
