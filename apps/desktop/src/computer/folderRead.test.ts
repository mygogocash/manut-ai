// @vitest-environment jsdom
// Item 324c: the shell's words for a folder read, as the page takes them. A refusal is its own outcome and nothing else becomes one.
import { afterEach, describe, expect, it, vi } from "vitest";
import { folderLabel, folderReadOf, probeFolder } from "./folderRead";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

afterEach(() => {
  invoke.mockReset();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

describe("folderReadOf", () => {
  it("maps each of the shell's words to its own outcome, and the refusal only from `refused`", () => {
    expect(["read", "empty", "refused", "missing", "failed"].map(folderReadOf)).toEqual(["read", "empty", "folderRefused", "missing", "failed"]);
    for (const other of ["", "Refused", "denied", null, undefined, 1, {}]) expect(folderReadOf(other), String(other)).toBe("unknown");
  });
});

describe("folderLabel", () => {
  it("is the last part of the path, in each shape", () => {
    expect(folderLabel("/Users/fon/Documents")).toBe("Documents");
    expect(folderLabel("/Users/fon/Documents/")).toBe("Documents");
    expect(folderLabel("C:\\Users\\fon\\Desktop")).toBe("Desktop");
    expect(folderLabel("/Volumes/Backup Drive")).toBe("Backup Drive");
  });
});

describe("probeFolder", () => {
  it("asks nothing outside the Mac app", async () => {
    expect(await probeFolder("/x")).toBe("unknown");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("asks the shell for the path and maps its word", async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    invoke.mockResolvedValue("refused");
    expect(await probeFolder("/Users/fon/Documents")).toBe("folderRefused");
    expect(invoke).toHaveBeenCalledExactlyOnceWith("folder_probe", { path: "/Users/fon/Documents" });
  });

  it("is unknown, never a refusal, when the shell could not be asked", async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    invoke.mockRejectedValue(new Error("Operation not permitted"));
    expect(await probeFolder("/x")).toBe("unknown");
  });
});
