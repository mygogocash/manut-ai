// What the screens are told about the connection (item 324): the box waits as soon as the runtime is away, and the app says
// it is offline only once that has lasted, or at once when only a kept copy of the shop is shown.
import { describe, expect, it } from "vitest";
import { OFFLINE_AFTER_MS, connectionOf } from "./connection";

describe("connectionOf", () => {
  it("is open and says nothing while the runtime answers", () => {
    expect(connectionOf(true, false, false)).toEqual({ open: true, offline: false, away: false });
  });

  it("only connecting at first, and between one retry and the next: Send waits, but no banner and no chip yet", () => {
    expect(connectionOf(false, false, false)).toEqual({ open: false, offline: false, away: "connecting" });
  });

  it("offline once the connection has been missing a moment", () => {
    expect(connectionOf(false, false, true)).toEqual({ open: false, offline: true, away: "offline" });
  });

  it("offline at once while only a kept copy is shown, though the runtime itself is open (its chat writes are refused then)", () => {
    expect(connectionOf(true, true, false)).toEqual({ open: true, offline: true, away: "offline" });
  });

  it("rides out a drop that the bridge's first two retries mend (250ms, then 500ms after it, lib/bridge.ts) without a flash", () => {
    expect(OFFLINE_AFTER_MS).toBeGreaterThan(250 + 500);
  });
});
