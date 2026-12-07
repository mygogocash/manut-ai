// Security regression tests for tasks/state.ts: hydrating poisoned JSON from localStorage must drop prototype-polluting keys
// (`__proto__`, `constructor`, `prototype`) in `folders` while preserving valid folder mappings.
import { afterEach, describe, expect, it, vi } from "vitest";

const KEY = "manut.tasks";

describe("tasks/state.ts prototype-pollution guard", () => {
  const originalStorage = globalThis.localStorage;

  afterEach(() => {
    if (originalStorage === undefined) {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    } else {
      globalThis.localStorage = originalStorage;
    }
    vi.resetModules();
  });

  it("drops __proto__, constructor, and prototype keys when reading folders from localStorage", async () => {
    const map = new Map<string, string>([
      [
        KEY,
        '{"folders":{"__proto__":"/tmp/pwn","constructor":"/etc/passwd","prototype":"/var/bad","github:org/repo":"/Users/me/repo"}}',
      ],
    ]);
    globalThis.localStorage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
      clear: () => map.clear(),
      key: () => null,
      length: map.size,
    } as Storage;

    vi.resetModules();
    const { getTasks } = await import("./state");
    const folders = getTasks().folders;
    expect(Object.keys(folders)).toEqual(["github:org/repo"]);
    expect(folders["github:org/repo"]).toBe("/Users/me/repo");
    expect(Object.getPrototypeOf(folders)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(folders, "__proto__")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(folders, "constructor")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(folders, "prototype")).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
