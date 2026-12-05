import { describe, expect, it } from "vitest";
import { namesMatch } from "../src/delete/confirm";

describe("the typed name that turns Delete forever on", () => {
  it("matches the shop's name exactly", () => {
    expect(namesMatch("Baan Mali", "Baan Mali")).toBe(true);
    expect(namesMatch("Baan Mal", "Baan Mali")).toBe(false);
    expect(namesMatch("Baan Mali ", "Baan Mali!")).toBe(false);
    expect(namesMatch("", "Baan Mali")).toBe(false);
  });

  it("ignores spaces at the ends of what was typed, and of the name, but nothing else", () => {
    expect(namesMatch("  Baan Mali\n", "Baan Mali")).toBe(true);
    expect(namesMatch("Baan Mali", "  Baan Mali  ")).toBe(true);
    expect(namesMatch("Baan  Mali", "Baan Mali")).toBe(false);
    expect(namesMatch("baan mali", "Baan Mali")).toBe(false);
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
