// @vitest-environment jsdom
// Settings › General › Sounds and chimes, used in a browser document (item 326): each choice saves at once and says "Saved" by its own
// row, and a choice this computer would not keep is "Couldn't save" with the old one still chosen, where the row used to say "Saved" for
// a sound that had not changed. The sounds are written by functions that drop what the storage refuses (sound/prefs.ts), so each choice
// is read back before the row says anything (window/save.ts `keptOrThrow`, CodeRabbit on #478). The rows as drawn and their words in
// four languages are SoundsRows.test.tsx's.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { PREF_KEYS } from "../sound";
import { SoundsRows } from "./SoundsRows";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A tone's file is fetched and played by the player. This page is about what is saved, so neither is done here.
const warmed = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../sound", async (importOriginal) => {
  const real = await importOriginal<typeof import("../sound")>();
  return { ...real, warmTone: warmed, previewTone: vi.fn(async () => true) };
});

const WHY = "Couldn’t save. This computer would not keep it. Try again.";

describe("Settings › Sounds and chimes, used", () => {
  let host: HTMLDivElement;
  let root: Root;
  const q = <E extends HTMLElement>(testId: string) => host.querySelector<E>(`[data-testid="${testId}"]`)!;
  const rowOf = (testId: string) => q(testId).closest<HTMLElement>(".st-row")!;
  const markOf = (testId: string) => rowOf(testId).querySelector<HTMLElement>('[data-testid="row-save"]')!;
  const whyOf = (testId: string) => rowOf(testId).querySelector<HTMLElement>('[data-testid="row-why"]');
  const radios = (testId: string) => [...q(testId).querySelectorAll<HTMLElement>('[role="radio"]')];
  const chosen = (testId: string) => radios(testId).find((r) => r.getAttribute("aria-checked") === "true")?.textContent;
  const choose = (testId: string, label: string) =>
    act(async () => {
      radios(testId)
        .find((r) => r.textContent === label)!
        .click();
    });
  /** Choose a sound the way a person does: the select's value is set through the browser's own setter and it says it changed. */
  const pick = (value: string) =>
    act(async () => {
      const el = q<HTMLSelectElement>("sound-tone");
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(el, value);
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
  /** Make the storage refuse every write, as a full or private one does, for the length of `attempt`. */
  const refusing = async (attempt: () => Promise<void>) => {
    const refuse = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage is full");
    });
    try {
      await attempt();
      expect(refuse).toHaveBeenCalled();
    } finally {
      refuse.mockRestore();
    }
  };

  /** Make the storage refuse every read as well as every write, as one does that was shut off or cleared under the page. */
  const unreadable = async (attempt: () => Promise<void>) => {
    const refuse = (): never => {
      throw new Error("storage is shut");
    };
    const reads = vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuse);
    const writes = vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
    try {
      await attempt();
      expect(reads).toHaveBeenCalled();
    } finally {
      reads.mockRestore();
      writes.mockRestore();
    }
  };

  beforeEach(async () => {
    setLang("en");
    localStorage.clear();
    warmed.mockClear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root.render(<SoundsRows />);
    });
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("keeps a switch that is turned off, says Saved by its own row and by no other", async () => {
    await choose("sound-settle-seg", "Off");
    expect(localStorage.getItem(PREF_KEYS.settle)).toBe("off");
    expect(chosen("sound-settle-seg")).toBe("Off");
    expect(markOf("sound-settle-seg").textContent).toBe("Saved");
    expect(markOf("sound-finish-seg").textContent).toBe("");
    expect(markOf("sound-effort-seg").textContent).toBe("");
    expect(markOf("sound-tone").textContent).toBe("");
  });

  it("keeps the sound chosen, says Saved by its row, and reads its file ahead of the next finish", async () => {
    await pick("krypton");
    expect(localStorage.getItem(PREF_KEYS.tone)).toBe("krypton");
    expect(q<HTMLSelectElement>("sound-tone").value).toBe("krypton");
    expect(markOf("sound-tone").textContent).toBe("Saved");
    expect(warmed).toHaveBeenCalledWith("krypton");
  });

  it.each([
    ["the finish chime", "sound-finish-seg", PREF_KEYS.finish],
    ["the settle sound", "sound-settle-seg", PREF_KEYS.settle],
    ["the effort slider's sound", "sound-effort-seg", PREF_KEYS.effort],
  ])("says it could not save, and leaves %s on, when the storage will not take Off", async (_name, testId, key) => {
    await refusing(() => choose(testId, "Off"));
    expect(localStorage.getItem(key)).toBeNull();
    expect(chosen(testId)).toBe("On");
    expect(markOf(testId).dataset.phase).toBe("failed");
    expect(markOf(testId).textContent).toBe("");
    expect(whyOf(testId)?.textContent).toBe(WHY);
  });

  it("says it could not save, and stays on the sound that is kept, when the storage will not take another", async () => {
    await refusing(() => pick("heaven"));
    expect(localStorage.getItem(PREF_KEYS.tone)).toBeNull();
    expect(q<HTMLSelectElement>("sound-tone").value).toBe("default");
    expect(markOf("sound-tone").dataset.phase).toBe("failed");
    expect(whyOf("sound-tone")?.textContent).toBe(WHY);
    // a sound that was not kept is not read ahead of the next finish either
    expect(warmed).not.toHaveBeenCalled();
  });

  it("stays on Off, and says it could not save, when the storage kept Off and will not take the change back to On", async () => {
    await choose("sound-settle-seg", "Off");
    expect(localStorage.getItem(PREF_KEYS.settle)).toBe("off");
    await refusing(() => choose("sound-settle-seg", "On"));
    // what is kept is still Off, and the control shows what is kept, not what was asked for
    expect(localStorage.getItem(PREF_KEYS.settle)).toBe("off");
    expect(chosen("sound-settle-seg")).toBe("Off");
    expect(whyOf("sound-settle-seg")?.textContent).toBe(WHY);
  });

  // The getters answer their default when a read throws, so with the storage shut a change back to the default would read back as kept
  // while the old choice is still stored (CodeRabbit on #478): it is a change that was not kept, and the control stays where it was.
  it("stays on Off, and says it could not save, when the storage can no longer be read and On is what every read answers", async () => {
    await choose("sound-settle-seg", "Off");
    expect(localStorage.getItem(PREF_KEYS.settle)).toBe("off");
    await unreadable(() => choose("sound-settle-seg", "On"));
    expect(localStorage.getItem(PREF_KEYS.settle)).toBe("off");
    expect(chosen("sound-settle-seg")).toBe("Off");
    expect(markOf("sound-settle-seg").dataset.phase).toBe("failed");
    expect(whyOf("sound-settle-seg")?.textContent).toBe(WHY);
  });

  it("stays on the sound that is kept, and does not read the default's file ahead, when the storage can no longer be read", async () => {
    await pick("krypton");
    expect(localStorage.getItem(PREF_KEYS.tone)).toBe("krypton");
    warmed.mockClear();
    await unreadable(() => pick("default"));
    expect(localStorage.getItem(PREF_KEYS.tone)).toBe("krypton");
    expect(q<HTMLSelectElement>("sound-tone").value).toBe("krypton");
    expect(markOf("sound-tone").dataset.phase).toBe("failed");
    expect(whyOf("sound-tone")?.textContent).toBe(WHY);
    expect(warmed).not.toHaveBeenCalled();
  });

  it("clears the reason when the next try is kept", async () => {
    await refusing(() => choose("sound-settle-seg", "Off"));
    expect(whyOf("sound-settle-seg")?.textContent).toBe(WHY);
    await choose("sound-settle-seg", "Off");
    expect(localStorage.getItem(PREF_KEYS.settle)).toBe("off");
    expect(chosen("sound-settle-seg")).toBe("Off");
    expect(whyOf("sound-settle-seg")).toBeNull();
    expect(markOf("sound-settle-seg").textContent).toBe("Saved");
  });
});
