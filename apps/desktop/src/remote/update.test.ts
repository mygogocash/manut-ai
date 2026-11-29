import { afterEach, expect, it, vi } from "vitest";
import { MachineUpdater, machineUpdateHost, UPDATE_WAIT_MS, type UpdateActivity } from "./update";
import { ManualClock } from "./testkit/clock";
import { machineUpdateHeld, reserveMachineUpdate } from "./updateGate";
import { readFileSync } from "node:fs";

const plugin = vi.hoisted(() => ({ check: vi.fn(), relaunch: vi.fn() }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: plugin.check }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: plugin.relaunch }));
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });
function setup() {
  const clock = new ManualClock();
  const activity: UpdateActivity = { turns: [], asks: 0 };
  let held = false, allowed = true;
  const release = vi.fn(() => { held = false; });
  const install = vi.fn(async () => {}), relaunch = vi.fn(async () => {}), resumeRelease = vi.fn();
  const check = vi.fn(async () => ({ version: "0.9.0", install }));
  const stop = vi.fn(async (id: string) => { activity.turns = activity.turns.filter((t) => t.id !== id); return null; });
  const holdResume = vi.fn(() => resumeRelease);
  const acquireIdle = vi.fn(() => { held = true; return release; });
  const updater = new MachineUpdater({ host: { check, relaunch }, read: () => activity, stop, holdResume, acquireIdle, now: () => clock.now, timers: clock, changed: () => {} });
  return { updater, clock, activity, install, relaunch, check, stop, holdResume, acquireIdle, resumeRelease, release, held: () => held, may: () => allowed ? null : "level", narrow: () => { allowed = false; } };
}

it.each(["turn", "ask"])("idle rule: a waiting %s defers installation until both kinds of work are absent", async (kind) => {
  const s = setup();
  if (kind === "turn") s.activity.turns = [{ id: '["agent:s1","turn1"]', title: "Till" }];
  else s.activity.asks = 1;
  expect(await s.updater.request(false, [], s.may, "0.9.0")).toBeNull();
  await s.updater.tick();
  expect(s.install).not.toHaveBeenCalled();
  expect(s.holdResume).not.toHaveBeenCalled();
  expect(s.updater.snapshot().state).toBe("waiting");
  s.activity.turns = []; s.activity.asks = 0;
  await s.updater.tick();
  expect(s.holdResume).toHaveBeenCalledOnce();
  expect(s.install).toHaveBeenCalledOnce();
  expect(s.relaunch).toHaveBeenCalledOnce();
  expect(s.resumeRelease).not.toHaveBeenCalled();
  expect(s.held()).toBe(true);
  s.updater.dispose();
});

it("expires after one day without stopping a running turn or answering its ask", async () => {
  const s = setup();
  s.activity.turns = [{ id: "t1", title: "Orders" }]; s.activity.asks = 1;
  await s.updater.request(false, [], s.may, "0.9.0");
  s.clock.now += UPDATE_WAIT_MS;
  await s.updater.tick();
  expect(s.updater.snapshot()).toMatchObject({ state: "failed", reason: "expired" });
  expect(s.install).not.toHaveBeenCalled(); expect(s.stop).not.toHaveBeenCalled();
  s.updater.dispose();
});

it("Now stops only the exact named turn revisions, then still waits for an ask", async () => {
  const s = setup();
  s.activity.turns = [{ id: '["agent:s1","turn1"]', title: "Orders" }]; s.activity.asks = 1;
  expect(await s.updater.request(true, ['["agent:s1","turn1"]'], s.may, "0.9.0")).toBeNull();
  expect(s.stop).toHaveBeenCalledWith('["agent:s1","turn1"]');
  await s.updater.tick();
  expect(s.install).not.toHaveBeenCalled();
  s.activity.asks = 0; await s.updater.tick();
  expect(s.install).toHaveBeenCalledOnce();
  s.updater.dispose();
});

it("Now refuses a changed turn in the same lane or an incomplete or duplicate list", async () => {
  for (const shown of [['["agent:s1","old"]'], [], ['["agent:s1","new"]', '["agent:s1","new"]']]) {
    const s = setup(); s.activity.turns = [{ id: '["agent:s1","new"]', title: "Orders" }];
    expect(await s.updater.request(true, shown, s.may, "0.9.0")).toBe("changed");
    expect(s.stop).not.toHaveBeenCalled(); expect(s.install).not.toHaveBeenCalled();
    s.updater.dispose();
  }
});

it("authority is checked after feed lookup and again while waiting", async () => {
  for (const duringCheck of [false, true]) {
    const s = setup(); s.activity.asks = 1;
    if (duringCheck) s.check.mockImplementation(async () => { s.narrow(); return { version: "0.9.0", install: s.install }; });
    expect(await s.updater.request(false, [], s.may, "0.9.0")).toBe(duringCheck ? "level" : null);
    if (!duringCheck) { s.narrow(); s.activity.asks = 0; await s.updater.tick(); }
    expect(s.install).not.toHaveBeenCalled();
    s.updater.dispose();
  }
});

it("a feed version changed since the signed confirmation queues and installs nothing", async () => {
  const s = setup();
  expect(await s.updater.request(false, [], s.may, "0.8.0")).toBe("changed");
  await s.updater.tick();
  expect(s.install).not.toHaveBeenCalled(); expect(s.stop).not.toHaveBeenCalled();
  expect(s.updater.snapshot().state).toBe("idle");
  s.updater.dispose();
});

it("rechecks idle after reserving admission and before calling the updater", async () => {
  const s = setup();
  s.acquireIdle.mockImplementation(() => { s.activity.asks = 1; return s.release; });
  await s.updater.request(false, [], s.may, "0.9.0"); await s.updater.tick();
  expect(s.install).not.toHaveBeenCalled(); expect(s.release).toHaveBeenCalledOnce();
  s.updater.dispose();
});

it("a bad signature or failed install never relaunches and releases admission and the temporary resume hold", async () => {
  const s = setup(); s.install.mockRejectedValue(new Error("bad signature"));
  await s.updater.request(false, [], s.may, "0.9.0"); await s.updater.tick();
  expect(s.updater.snapshot()).toMatchObject({ state: "failed", reason: "install_failed" });
  expect(s.relaunch).not.toHaveBeenCalled(); expect(s.resumeRelease).toHaveBeenCalledOnce(); expect(s.held()).toBe(false);
  s.updater.dispose();
});

it("a failed durable resume hold prevents download and install", async () => {
  const s = setup(); s.holdResume.mockImplementation(() => { throw new Error("storage full"); });
  await s.updater.request(false, [], s.may, "0.9.0"); await s.updater.tick();
  expect(s.install).not.toHaveBeenCalled(); expect(s.relaunch).not.toHaveBeenCalled();
  expect(s.held()).toBe(false); s.updater.dispose();
});

it("releases admission after a failed install even when storage cannot remove the resume marker", async () => {
  const s = setup(); s.install.mockRejectedValue(new Error("bad signature"));
  s.resumeRelease.mockImplementation(() => { throw new Error("storage unavailable"); });
  await s.updater.request(false, [], s.may, "0.9.0");
  await expect(s.updater.tick()).resolves.toBeUndefined();
  expect(s.held()).toBe(false); expect(s.relaunch).not.toHaveBeenCalled();
  s.updater.dispose();
});

it("finishes an installation already committed when remote access is switched off", async () => {
  const s = setup();
  let finish!: () => void;
  s.install.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
  await s.updater.request(false, [], s.may, "0.9.0");
  const installing = s.updater.tick();
  expect(s.install).toHaveBeenCalledOnce();
  s.updater.dispose();
  expect(s.held()).toBe(true);
  finish(); await installing;
  expect(s.relaunch).toHaveBeenCalledOnce();
  expect(s.resumeRelease).not.toHaveBeenCalled();
  s.updater.dispose();
});

it("a failed relaunch retains the durable no-continuation marker and releases admission", async () => {
  const s = setup(); s.relaunch.mockRejectedValue(new Error("restart failed"));
  await s.updater.request(false, [], s.may, "0.9.0"); await s.updater.tick();
  expect(s.updater.snapshot()).toMatchObject({ state: "failed", reason: "install_failed" });
  expect(s.resumeRelease).not.toHaveBeenCalled(); expect(s.held()).toBe(false);
  s.updater.dispose();
});

it("checks only the plugin's compiled feed with no source or version argument", async () => {
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  const downloadAndInstall = vi.fn(async () => {});
  plugin.check.mockResolvedValue({ version: "0.9.0", downloadAndInstall });
  const host = machineUpdateHost()!;
  const config = JSON.parse(readFileSync(new URL("../../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
  expect(config.plugins.updater.endpoints).toEqual(["https://github.com/mygogocash/manut-ai/releases/latest/download/latest.json"]);
  expect(atob(config.plugins.updater.pubkey)).toContain("untrusted comment: minisign public key:");
  const update = await host.check();
  expect(plugin.check).toHaveBeenCalledWith({ timeout: 30_000 });
  await update!.install(() => {});
  expect(downloadAndInstall).toHaveBeenCalledWith();
  await host.relaunch(); expect(plugin.relaunch).toHaveBeenCalledOnce();
  vi.stubGlobal("window", {}); expect(machineUpdateHost()).toBeNull();
});

it("the admission reservation is exclusive and off until an idle update takes it", () => {
  expect(machineUpdateHeld()).toBe(false);
  const release = reserveMachineUpdate()!;
  try { expect(machineUpdateHeld()).toBe(true); expect(reserveMachineUpdate()).toBeNull(); }
  finally { release(); }
  expect(machineUpdateHeld()).toBe(false);
});
