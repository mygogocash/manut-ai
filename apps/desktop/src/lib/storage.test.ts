import { afterEach, describe, expect, it, vi } from "vitest";
import { readStorage, writeStorage } from "./storage";

afterEach(() => vi.unstubAllGlobals());

describe("preference storage", () => {
  it("reads existing values and missing keys through the supplied key", () => {
    const getItem = vi.fn((key: string) => key === "manut.test" ? "saved" : null);
    vi.stubGlobal("localStorage", { getItem });
    expect(readStorage("manut.test")).toBe("saved");
    expect(readStorage("missing")).toBeNull();
    expect(getItem.mock.calls).toEqual([["manut.test"], ["missing"]]);
  });

  it("writes the exact key and value with the storage receiver", () => {
    expect.assertions(2);
    const storage = {
      setItem(key: string, value: string) {
        expect(this).toBe(storage);
        expect([key, value]).toEqual(["manut.test", ""]);
      },
    };
    vi.stubGlobal("localStorage", storage);
    writeStorage("manut.test", "");
  });

  it("treats absent browser storage as missing and drops writes", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(readStorage("manut.test")).toBeNull();
    expect(() => writeStorage("manut.test", "saved")).not.toThrow();
  });

  it("treats a blocked storage getter as missing and drops writes", () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("blocked"); } });
    try {
      expect(readStorage("manut.test")).toBeNull();
      expect(() => writeStorage("manut.test", "saved")).not.toThrow();
    } finally {
      if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });

  it("treats storage method failures as missing and drops writes", () => {
    vi.stubGlobal("localStorage", {
      getItem() { throw new Error("blocked"); },
      setItem() { throw new Error("quota"); },
    });
    expect(readStorage("manut.test")).toBeNull();
    expect(() => writeStorage("manut.test", "saved")).not.toThrow();
  });
});
