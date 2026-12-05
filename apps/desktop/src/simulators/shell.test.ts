// The page's side of the shell's phone simulators (item 110): every answer read again, the browser's stand-in, and the
// commands and fields sent to the shell, which are only ever a listed device's id and 108g's click or typing.
import { afterEach, describe, expect, it, vi } from "vitest";
import { toBase64Url } from "@manut/remote-channel";
import { SIM_ID, readFound, readListing, readPicture, refusal, simulatorShell, typable, typingRefusal } from "./shell";
import { SimulatorHolds } from "./holds";

const tauri = vi.hoisted(() => ({ on: false, invoke: vi.fn(async (_c: string, _a?: unknown): Promise<unknown> => undefined) }));
vi.mock("../lib/tauri", () => ({ inTauri: () => tauri.on }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke }));

const PNG = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 0, 0);
const IPHONE = "ios:0A1B2C3D-4E5F-4061-8293-A4B5C6D7E8F9";
const PIXEL = "android:Pixel_Test_API_36";

afterEach(() => {
  tauri.on = false; tauri.invoke.mockReset();
  delete (globalThis as { window?: unknown }).window;
});

describe("reading the shell's answers", () => {
  it("names a device only by an id the shell can give", () => {
    expect(SIM_ID.test(IPHONE) && SIM_ID.test(PIXEL)).toBe(true);
    for (const bad of ["ios:booted", "ios:all", "ios:0a1b2c3d-4e5f-4061-8293-a4b5c6d7e8f9", "android:-wipe-data", "android:", "android:a b", "emulator-5554", "android:R58M 1"]) expect(SIM_ID.test(bad), bad).toBe(false);
  });

  it("keeps only devices with a known id, name, system and state, and says failed for a tool word it does not know", () => {
    const l = readListing({ ios: "ready", android: "maybe", devices: [
      { id: IPHONE, name: "iPhone 18 Pro", platform: "ios", system: "iOS 27.2", state: "on", dataPath: "/Users/someone/x" },
      { id: PIXEL, name: "Pixel", platform: "ios", system: "Android", state: "off" },
      { id: "android:Ok", name: "Bell\u0007", platform: "android", system: "Android", state: "off" },
      { id: "android:Ok2", name: "Ok", platform: "android", system: "Android", state: "exploded" },
    ] });
    expect(l).toEqual({ ios: "ready", android: "failed", devices: [{ id: IPHONE, name: "iPhone 18 Pro", platform: "ios", system: "iOS 27.2", state: "on" }] });
    expect(readListing(null)).toEqual({ ios: "failed", android: "failed", devices: [] });
    expect(readFound({ ios: true, android: "yes" })).toEqual({ ios: true, android: false });
  });

  it("keeps a picture only when it is a PNG within 108g's caps", () => {
    expect(readPicture({ mime: "image/png", data: toBase64Url(PNG), width: 64, height: 32 })).toEqual({ bytes: PNG, width: 64, height: 32 });
    for (const bad of [
      { mime: "image/svg+xml", data: toBase64Url(PNG), width: 1, height: 1 },
      { mime: "image/png", data: toBase64Url(Uint8Array.of(1, 2, 3)), width: 1, height: 1 },
      { mime: "image/png", data: toBase64Url(PNG), width: 5000, height: 1 },
      { mime: "image/png", data: "not base64url!", width: 1, height: 1 },
      null,
    ]) expect(() => readPicture(bad)).toThrow("no_picture");
  });

  it("types only printable ASCII into an Android device", () => {
    expect(typable("hello world 100%sure ~")).toBe(true);
    for (const bad of ["", "สวัสดี", "smile \u{1F600}", "tab\t", "a".repeat(4097)]) expect(typable(bad), bad).toBe(false);
    // Up to seven `%s`, which simulators.rs types as eight parts at most (item 110a), and each refusal says which it is.
    expect(typable("%s".repeat(7))).toBe(true);
    expect(typable("%s".repeat(8))).toBe(false);
    expect(typingRefusal("%s".repeat(8))).toBe("too_long");
    expect(typingRefusal("สวัสดี")).toBe("ascii");
    expect(typingRefusal("hello")).toBeNull();
  });

  it("passes on only a fixed word from a refusal", () => {
    expect(refusal("not_off")).toBe("not_off");
    expect(refusal(new Error("busy"))).toBe("busy");
    expect(refusal("Unable to boot device in current state: /Users/someone")).toBe("not_taken");
    expect(refusal({})).toBe("not_taken");
  });
});

describe("the shell", () => {
  it("is nothing in a plain browser without a stand-in, so the web demo shows no band", () => {
    expect(simulatorShell()).toBeNull();
  });

  it("is the browser's stand-in when one is set, its answers read again", async () => {
    (globalThis as { window?: unknown }).window = { __manutSimulators: {
      found: async () => ({ ios: true, android: false }),
      list: async () => ({ ios: "ready", android: "missing", devices: [{ id: IPHONE, name: "iPhone", platform: "ios", system: "iOS 27.2", state: "off", extra: 1 }] }),
    } };
    const shell = simulatorShell()!;
    expect(await shell.found()).toEqual({ ios: true, android: false });
    expect((await shell.list()).devices).toEqual([{ id: IPHONE, name: "iPhone", platform: "ios", system: "iOS 27.2", state: "off" }]);
    await expect(shell.start(IPHONE)).rejects.toThrow("not_taken");
  });

  it("sends the shell only a device's id, and 108g's click or typing", async () => {
    tauri.on = true;
    tauri.invoke.mockImplementation(async (command: string) => (command === "simulators_picture" ? { mime: "image/png", data: toBase64Url(PNG), width: 2, height: 4 } : command === "simulators_list" ? { ios: "missing", android: "missing", devices: [] } : command === "simulators_found" ? { ios: false, android: false } : undefined));
    const shell = simulatorShell()!;
    await shell.found(); await shell.versions(); await shell.list();
    await shell.start(PIXEL); await shell.stop(PIXEL); await shell.erase(IPHONE);
    expect(await shell.picture(PIXEL)).toEqual({ bytes: PNG, width: 2, height: 4 });
    await shell.input(PIXEL, { kind: "click", x: 0.25, y: 0.5 });
    expect(tauri.invoke.mock.calls).toEqual([
      ["simulators_found", undefined], ["simulators_versions", undefined], ["simulators_list", undefined],
      ["simulators_start", { id: PIXEL }], ["simulators_stop", { id: PIXEL }], ["simulators_erase", { id: IPHONE }],
      ["simulators_picture", { id: PIXEL }], ["simulators_input", { id: PIXEL, input: { kind: "click", x: 0.25, y: 0.5 } }],
    ]);
    tauri.invoke.mockRejectedValueOnce("not_off");
    await expect(shell.start(PIXEL)).rejects.toThrow("not_off");
    tauri.invoke.mockRejectedValueOnce("simctl said: /Users/someone/Library");
    await expect(shell.start(PIXEL)).rejects.toThrow("not_taken");
  });
});

describe("a phone's hold on a simulator", () => {
  it("is held by view and seen by device, and tells its listeners only on a change", () => {
    const holds = new SimulatorHolds(), heard = vi.fn();
    const off = holds.subscribe(heard);
    holds.set(`${PIXEL}#1`, true);
    holds.set(`${PIXEL}#1`, true);
    expect(holds.has(PIXEL)).toBe(true);
    expect(holds.has(IPHONE)).toBe(false);
    expect(heard).toHaveBeenCalledTimes(1);
    const version = holds.version;
    holds.set(`${PIXEL}#1`, false);
    expect(holds.version).toBe(version + 1);
    expect(holds.has(PIXEL)).toBe(false);
    off();
    holds.set(`${PIXEL}#2`, true);
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

describe("the tools' versions (item 277b)", () => {
  it("keeps only plain numbers from what the shell says, and nothing when none is left", async () => {
    tauri.on = true;
    tauri.invoke.mockImplementation(async () => ({ xcode: "16.2", emulator: "35.4.9 extra", platformTools: "35.0.2" }));
    expect(await simulatorShell()!.versions()).toEqual({ xcode: "16.2", platformTools: "35.0.2" });
    tauri.invoke.mockImplementation(async () => ({ xcode: null }));
    expect(await simulatorShell()!.versions()).toBeUndefined();
  });

  it("goes without the versions when the read stalls, and never starts a second read while one is running", async () => {
    vi.useFakeTimers();
    try {
      tauri.on = true;
      // The read's own promise is made up front: the shell reaches `invoke` only after a dynamic import has settled.
      let finish: (v: unknown) => void = () => undefined;
      const stalled = new Promise((resolve) => { finish = resolve; });
      tauri.invoke.mockImplementation(() => stalled);
      const first = simulatorShell()!.versions(), second = simulatorShell()!.versions();
      await vi.advanceTimersByTimeAsync(2500);
      expect(await first).toBeUndefined();
      expect(await second).toBeUndefined();
      expect(tauri.invoke).toHaveBeenCalledTimes(1);
      finish({ xcode: "16.2" });
      await vi.advanceTimersByTimeAsync(0);
      expect(await simulatorShell()!.versions()).toEqual({ xcode: "16.2" });
    } finally { vi.useRealTimers(); }
  });
});
