// `setTheme` and `setLook` hold a choice in memory for the run and write a copy to this computer for the next start. They say whether the
// copy was written, so that a row of Settings that tells the person "Saved" can tell a choice that held from one that the storage
// refused (CodeRabbit on #478); the choice itself is in force for the run either way, as it always was.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getStore, parseLook, savedLook } from "./store";

describe("setTheme and setLook say whether the copy on this computer was written", () => {
  const store = getStore();
  let disk: Map<string, string>;
  let shut: boolean;
  beforeEach(() => {
    disk = new Map();
    shut = false;
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => disk.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (shut) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
        disk.set(k, v);
      },
      removeItem: (k: string) => void disk.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("say true when the storage took the write, and the copy holds the choice", () => {
    expect(store.actions.setLook({ text: "large" })).toBe(true);
    expect(store.getState().ui.look.text).toBe("large");
    expect(disk.get("manut.look")).toBe(savedLook(store.getState().ui.look));
    expect(store.actions.setTheme("light")).toBe(true);
    expect(store.getState().ui.theme).toBe("light");
    expect(disk.get("manut.theme")).toBe("light");
  });

  it("say false when the storage refuses the write, and the choice is in force for the run all the same", () => {
    expect(store.actions.setLook({ text: "medium" })).toBe(true);
    expect(store.actions.setTheme("light")).toBe(true);
    const look = disk.get("manut.look");
    shut = true;
    expect(store.actions.setLook({ text: "small" })).toBe(false);
    expect(store.getState().ui.look.text).toBe("small");
    expect(store.actions.setTheme("dark")).toBe(false);
    expect(store.getState().ui.theme).toBe("dark");
    // what a restart reads is what was kept before
    expect(disk.get("manut.look")).toBe(look);
    expect(disk.get("manut.theme")).toBe("light");
  });

  it("say false with no storage at all, and the choice is in force too", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(store.actions.setLook({ text: "large" })).toBe(false);
    expect(store.getState().ui.look.text).toBe("large");
    expect(store.actions.setTheme("system")).toBe(false);
    expect(store.getState().ui.theme).toBe("system");
  });

  it("say true again once the storage takes a write, which carries the whole look and not only the part that changed", () => {
    shut = true;
    expect(store.actions.setLook({ width: "wide" })).toBe(false);
    shut = false;
    expect(store.actions.setLook({ bubbles: "solid" })).toBe(true);
    const kept = JSON.parse(disk.get("manut.look")!) as Record<string, unknown>;
    expect(kept.width).toBe("wide");
    expect(kept.bubbles).toBe("solid");
  });

  it("persists and parses the fourth text size (largest, 125%) and rejects unknown text sizes to medium", () => {
    expect(store.actions.setLook({ text: "largest" })).toBe(true);
    expect(store.getState().ui.look.text).toBe("largest");
    const raw = disk.get("manut.look")!;
    expect(parseLook(raw).text).toBe("largest");
    // Unknown values still fall back to medium, and legacy pre-v2 small still migrates to medium while largest stays.
    expect(parseLook(JSON.stringify({ text: "huge", v: 2 })).text).toBe("medium");
    expect(parseLook(JSON.stringify({ text: "small" })).text).toBe("medium");
    expect(parseLook(JSON.stringify({ text: "largest" })).text).toBe("largest");
    // When storage refuses, setLook reports false and does not overwrite the stored look.
    shut = true;
    expect(store.actions.setLook({ text: "small" })).toBe(false);
    expect(disk.get("manut.look")).toBe(raw);
  });
});
