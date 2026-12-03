// What the report is gathered from (item 212 adds the counters). The rest of the gathering is read by the browser specs, which run
// the real page; this reads that the counters are the shell's reading and nothing else, and that a failed read never stops the report.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gather } from "./gather";
import { setMeasures, type MeasuresHost, type MeasuresSnapshot } from "../measures/shell";

const reading: MeasuresSnapshot = {
  since: 1_000,
  now: 2_000,
  launches: [{ at: 1_000, loads: 2, ends: 1, pages: [{ beganMs: 10, firstPaintMs: 300, listMs: 400, chatsMs: [500] }] }],
  asks: { answered: 1, allowed: 1, refused: 0 },
};
const host = (read: MeasuresHost["read"]): MeasuresHost => ({ mark: async () => {}, ask: async () => {}, read });

beforeEach(() => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
});
afterEach(() => {
  setMeasures(null);
  vi.unstubAllGlobals();
});

describe("what the report is gathered from", () => {
  it("holds the counters as the shell reads them", async () => {
    setMeasures(host(async () => reading));
    expect((await gather()).measures).toEqual(reading);
  });

  it("holds none where none are kept, and where the read failed, and goes on", async () => {
    setMeasures(host(async () => null));
    expect((await gather()).measures).toBeNull();
    setMeasures(host(() => Promise.reject(new Error("the shell is gone"))));
    expect((await gather()).measures).toBeNull();
  });
});
