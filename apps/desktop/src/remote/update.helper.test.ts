// Item 108's part 9 is left as it is for the first release of 153 (docs/terminal-daemon.md, "How it fits item 108a's hidden machine",
// and question 6): an update installs only when no turn runs and no ask waits, and a terminal helper that keeps terminals changes
// neither half of that. Relaxing it is the owner's, after a real hand-over across two signed builds (153j).
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { MachineUpdater, type UpdateActivity } from "./update";
import { ManualClock } from "./testkit/clock";
import { helperStore, resetHelper } from "../terminal/helper";

const plugin = vi.hoisted(() => ({ check: vi.fn(), relaunch: vi.fn() }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: plugin.check }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: plugin.relaunch }));
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

function setup() {
  const clock = new ManualClock();
  const activity: UpdateActivity = { turns: [], asks: 0 };
  const install = vi.fn(async () => {}), relaunch = vi.fn(async () => {});
  const updater = new MachineUpdater({
    host: { check: vi.fn(async () => ({ version: "0.9.0", install })), relaunch },
    read: () => activity,
    stop: vi.fn(async () => null),
    holdResume: vi.fn(() => vi.fn()),
    acquireIdle: vi.fn(() => vi.fn()),
    now: () => clock.now,
    timers: clock,
    changed: () => {},
  });
  return { updater, activity, install };
}

/** The page's helper, as a spec turns it on: running, healthy and keeping three terminals. */
async function helperKeeping(sessions: number) {
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", { getItem: () => JSON.stringify({ enabled: true, state: "running", version: "0.1.1", sessions, health: "healthy" }), setItem: () => {} });
  resetHelper();
  await helperStore().load();
  expect(helperStore().snapshot().status.sessions).toBe(sessions);
}

it.each(["turn", "ask"])("a helper that keeps terminals does not make a waiting %s any less of a reason to wait", async (kind) => {
  await helperKeeping(3);
  const s = setup();
  if (kind === "turn") s.activity.turns = [{ id: '["agent:s1","turn1"]', title: "Till" }];
  else s.activity.asks = 1;
  expect(await s.updater.request(false, [], () => null, "0.9.0")).toBeNull();
  await s.updater.tick();
  expect(s.install).not.toHaveBeenCalled();
  expect(s.updater.snapshot().state).toBe("waiting");
  s.activity.turns = []; s.activity.asks = 0;
  await s.updater.tick();
  expect(s.install).toHaveBeenCalledOnce();
  s.updater.dispose();
});

it("nothing on the update path reads the helper: it is left as 108 wrote it", () => {
  for (const file of ["update.ts", "updateGate.ts", "work.ts"]) {
    const source = readFileSync(new URL(`./${file}`, import.meta.url), "utf8");
    expect(source, file).not.toMatch(/terminal\/helper|term_daemon|daemon_status|daemon_stop|helperStore|HelperStatus/);
  }
});
