// The activity log's save answers (item 237b): a plain browser's stand-in host must not be reported as a saved file.
import { afterEach, describe, expect, it } from "vitest";
import { saveCsv } from "./saveFile";

afterEach(() => {
  delete (globalThis as { __manutSaveCsv?: string }).__manutSaveCsv;
});

describe("saveCsv", () => {
  it("says not_yet in a plain browser, whose default host only simulates a save", async () => {
    expect(await saveCsv("x.csv", "a,b")).toBe("not_yet");
  });

  it("lets a spec drive the stand-in on purpose", async () => {
    (globalThis as { __manutSaveCsv?: string }).__manutSaveCsv = "cancelled";
    expect(await saveCsv("x.csv", "a,b")).toBe("cancelled");
  });

  it("uses a host passed in, and reads a throw as failed", async () => {
    expect(await saveCsv("x.csv", "a", { saveCsv: async () => "saved" })).toBe("saved");
    expect(await saveCsv("x.csv", "a", { saveCsv: async () => Promise.reject(new Error("write_failed")) })).toBe("failed");
    expect(await saveCsv("x.csv", "a", {})).toBe("not_yet");
  });
});
