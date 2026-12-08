// What the screens are told about the connection (item 324, 237v): the box waits as soon as the runtime is away, offline waits
// for a moment (or shows at once while a kept copy stands in), and server trouble ("unavailable") is told apart from offline.
import { describe, expect, it } from "vitest";
import { OFFLINE_AFTER_MS, connectionOf } from "./connection";

describe("connectionOf", () => {
  it("is open and says nothing while the runtime answers", () => {
    expect(connectionOf(true, false, false)).toEqual({ open: true, offline: false, trouble: false, away: false });
    expect(connectionOf(true, false, false, "open")).toEqual({ open: true, offline: false, trouble: false, away: false });
  });

  it("only connecting at first, and between one retry and the next: Send waits, but no banner and no chip yet", () => {
    expect(connectionOf(false, false, false)).toEqual({ open: false, offline: false, trouble: false, away: "connecting" });
    expect(connectionOf(false, false, false, "connecting")).toEqual({ open: false, offline: false, trouble: false, away: "connecting" });
  });

  it("offline once the connection has been missing a moment", () => {
    expect(connectionOf(false, false, true)).toEqual({ open: false, offline: true, trouble: false, away: "offline" });
    expect(connectionOf(false, false, true, "offline")).toEqual({ open: false, offline: true, trouble: false, away: "offline" });
  });

  it("offline at once while only a kept copy is shown, though the runtime itself is open (its chat writes are refused then)", () => {
    expect(connectionOf(true, true, false)).toEqual({ open: true, offline: true, trouble: false, away: "offline" });
    expect(connectionOf(true, true, false, "offline")).toEqual({ open: true, offline: true, trouble: false, away: "offline" });
  });

  it("tells server trouble apart from offline when the API answers unavailable, with or without a kept copy", () => {
    expect(connectionOf(true, true, false, "unavailable")).toEqual({ open: true, offline: false, trouble: true, away: "trouble" });
    expect(connectionOf(false, false, false, "unavailable")).toEqual({ open: false, offline: false, trouble: true, away: "trouble" });
    expect(connectionOf(false, false, true, "unavailable")).toEqual({ open: false, offline: false, trouble: true, away: "trouble" });
  });

  it("rides out a drop that the bridge's first two retries mend (250ms, then 500ms after it, lib/bridge.ts) without a flash", () => {
    expect(OFFLINE_AFTER_MS).toBeGreaterThan(250 + 500);
  });
});
