// @vitest-environment jsdom
// Settings › Voice, used in a browser document (item 326): a choice of language or speech route that this computer would not keep is
// "Couldn't save" with the old one still chosen, where the row said "Saved" for a choice the next start would not have. savePrefs
// (voice/voice.ts) drops what the storage refuses, so each choice is read back before the row says anything (settings/window/kept.ts,
// CodeRabbit and Qodo on #478). The page drawn in each state, and its words, are VoicePage.test.tsx's.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { readPrefs, readStoredPrefs } from "../voice/voice";
import { VoicePage } from "./VoicePage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The page is the Mac app's: it is offered here, with nothing to hear or say, since this test is about what is kept.
vi.mock("../voice/engine", async (importOriginal) => {
  const real = await importOriginal<typeof import("../voice/engine")>();
  return { ...real, voiceOffered: () => true, getVoiceEngines: () => ({ ears: { status: async () => { throw new Error("no ears in a test"); } }, mouth: undefined }) };
});

const WHY = "Couldn’t save. This computer would not keep it. Try again.";

describe("Settings › Voice, used", () => {
  let host: HTMLDivElement;
  let root: Root;
  const q = (testId: string) => host.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!;
  const rowOf = (testId: string) => q(testId).closest<HTMLElement>(".st-row")!;
  const radios = (testId: string) => [...q(testId).querySelectorAll<HTMLElement>('[role="radio"]')];
  const chosen = (testId: string) => radios(testId).find((r) => r.getAttribute("aria-checked") === "true")?.textContent;
  const choose = (testId: string, label: string) =>
    act(async () => {
      radios(testId)
        .find((r) => r.textContent === label)!
        .click();
    });

  beforeEach(async () => {
    setLang("en");
    localStorage.clear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root.render(<VoicePage />);
    });
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("says Saved for a language that was kept, and the next start has it", async () => {
    expect(chosen("voice-lang")).toBe("Thai (ไทย)");
    await choose("voice-lang", "English");
    expect(chosen("voice-lang")).toBe("English");
    expect(readPrefs().lang).toBe("en-US");
    expect(rowOf("voice-lang").querySelector('[data-testid="row-save"]')?.textContent).toContain("Saved");
  });

  it("says it could not save a language the storage refused, and keeps the old one chosen", async () => {
    const refuse = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage is full");
    });
    try {
      await choose("voice-lang", "English");
      expect(refuse).toHaveBeenCalled();
    } finally {
      refuse.mockRestore();
    }
    expect(chosen("voice-lang")).toBe("Thai (ไทย)");
    expect(readStoredPrefs().lang).toBe("th-TH");
    // Rolled back in force too, not held in memory: what voice reads is what the page shows (CodeRabbit on #512).
    expect(readPrefs().lang).toBe("th-TH");
    expect(rowOf("voice-lang").querySelector('[data-testid="row-why"]')?.textContent).toBe(WHY);
    expect(rowOf("voice-lang").querySelector('[data-testid="row-save"]')?.textContent ?? "").not.toContain("Saved");
  });

  it("says it could not save a speech route the storage refused", async () => {
    const refuse = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage is full");
    });
    try {
      await choose("voice-where", "Apple when needed");
    } finally {
      refuse.mockRestore();
    }
    expect(chosen("voice-where")).toBe("This Mac only");
    expect(rowOf("voice-where").querySelector('[data-testid="row-why"]')?.textContent).toBe(WHY);
    // The refused yes to Apple is not in force: audio would go off the Mac on a choice the page shows as declined.
    expect(readPrefs().where).toBe("device");
  });

  it("does not keep a refused speech route to be saved later with another choice (CodeRabbit on #512)", async () => {
    const refuse = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage is full");
    });
    try {
      await choose("voice-where", "Apple when needed");
    } finally {
      refuse.mockRestore();
    }
    await choose("voice-lang", "English");
    expect(readStoredPrefs()).toMatchObject({ lang: "en-US", where: "device" });
    expect(readPrefs().where).toBe("device");
  });
});
