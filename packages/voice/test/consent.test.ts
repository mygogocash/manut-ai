// The question before audio leaves the device (consent.ts): asked once, in the person's language, before the first listen
// in a language the device cannot recognize itself; never for one it can; "Not now" listens to nothing and keeps nothing.
import { describe, expect, it, vi } from "vitest";
import { planListen } from "../src/consent";
import type { Ears } from "../src/engine";
import { readPrefs, type HearStatus } from "../src/rules";
import type { ConsentWords } from "../src/words";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
const ears = (over: Partial<HearStatus> = {}): Ears => ({
  status: async (lang) => ({ lang, supported: true, available: true, onDevice: false, speech: "notAsked", mic: "notAsked", ...over }),
  listen: () => Promise.reject(new Error("planListen never listens")),
});

describe("the question before audio leaves the device", () => {
  it("is asked once, in Thai for Thai, and the yes is kept", async () => {
    const store = memory();
    const ask = vi.fn(async (_words: ConsentWords) => true);
    expect(await planListen(ears(), "th-TH", "iphone", ask, store)).toEqual({ kind: "listen", apple: true });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0]![0].yes).toBe("ใช้เซิร์ฟเวอร์ของ Apple");
    expect(readPrefs(store).where).toBe("apple");
    expect(await planListen(ears(), "th-TH", "iphone", ask, store)).toEqual({ kind: "listen", apple: true });
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("is never asked for a language the device recognizes itself", async () => {
    const ask = vi.fn(async (_words: ConsentWords) => true);
    expect(await planListen(ears({ onDevice: true }), "en-US", "iphone", ask, memory())).toEqual({ kind: "listen", apple: false });
    expect(ask).not.toHaveBeenCalled();
  });

  it("not now listens to nothing, keeps nothing, and asks again next time", async () => {
    const store = memory();
    const ask = vi.fn(async (_words: ConsentWords) => false);
    expect(await planListen(ears(), "en-US", "web", ask, store)).toEqual({ kind: "notNow" });
    expect(readPrefs(store).where).toBe("device");
    await planListen(ears(), "en-US", "web", ask, store);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask.mock.calls[0]![0].body).toContain("Google");
  });

  it("says why it cannot, before asking anything", async () => {
    const ask = vi.fn(async (_words: ConsentWords) => true);
    expect(await planListen(ears({ mic: "denied" }), "th-TH", "iphone", ask, memory())).toEqual({ kind: "refuse", why: "mic-denied" });
    expect(await planListen(ears({ supported: false }), "th-TH", "web", ask, memory())).toEqual({ kind: "refuse", why: "unsupported" });
    expect(ask).not.toHaveBeenCalled();
  });
});
