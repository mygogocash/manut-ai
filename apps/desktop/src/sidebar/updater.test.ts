import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CHANNEL_EVENT } from "./updateChannel";
import { percent, retryDelay, shortError, tauriHost, UPDATER_ENABLED, updateHost, watchForUpdates, type PendingUpdate } from "./updater";

describe("updater helpers", () => {
  it("rounds progress down and caps it at 100", () => {
    expect(percent({ done: 0, total: 1000 })).toBe(0);
    expect(percent({ done: 999, total: 1000 })).toBe(99);
    expect(percent({ done: 2000, total: 1000 })).toBe(100);
    expect(percent({ done: 10, total: null })).toBeNull();
    expect(percent({ done: 10, total: 0 })).toBeNull();
  });

  it("keeps an error to its first line", () => {
    expect(shortError(new Error("signature mismatch\nat x"))).toBe("signature mismatch");
    expect(shortError("offline")).toBe("offline");
    expect(shortError({})).toBe("Update failed");
    expect(shortError("x".repeat(200))).toHaveLength(80);
  });
});

/** The shell's own files, read as they are, so the pinned key and the endpoint cannot drift unseen. */
const shellFile = (name: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../src-tauri/${name}`, import.meta.url)), "utf8"));

describe("the shell's updater config", () => {
  const conf = shellFile("tauri.conf.json");

  it("pins Manut AI's own public key, minisign key id B63CC33A3F959336", () => {
    const pub = Buffer.from(conf.plugins.updater.pubkey, "base64").toString("utf8");
    expect(pub).toContain("minisign public key: B63CC33A3F959336");
  });

  it("asks one https endpoint on this repository's releases that skips drafts, so it moves only when the owner publishes", () => {
    expect(conf.plugins.updater.endpoints).toEqual(["https://github.com/mygogocash/manut-ai/releases/latest/download/latest.json"]);
    expect(conf.plugins.updater.dangerousInsecureTransportProtocol).toBeUndefined();
  });

  it("makes the updater's files and lets the page call the updater", () => {
    expect(conf.bundle.createUpdaterArtifacts).toBe(true);
    expect(shellFile("capabilities/default.json").permissions).toContain("updater:default");
  });

  it("the Mac App Store overlay makes no updater files and builds the listing's app (docs/app-store.md)", () => {
    const store = shellFile("tauri.appstore.conf.json");
    expect(store.bundle.createUpdaterArtifacts).toBe(false);
    expect(store.identifier).toBe("co.gogocash.gogocode");
    expect(store.productName).toBe("Manut AI");
    // above the record's Mac 1.1.1; the build number is a UTC timestamp the script passes (scripts/appstore-mac.sh)
    expect(store.version).toBe("2.0.0");
    expect(store.bundle.macOS.bundleVersion).toBeUndefined();
    // filed under Business, with Developer Tools the listing's second category in App Store Connect (owner, 26 Nov)
    expect(store.bundle.category).toBe("Business");
    expect(store.bundle.macOS.entitlements).toBe("./AppStore.entitlements");
    expect(store.bundle.macOS.signingIdentity).toMatch(/^Apple Distribution: .*\(N66J8AA6TA\)$/);
    // the GitHub build is untouched: its own file still names its own app
    expect(conf.identifier).toBe("xyz.manut.desktop");
  });
});

const MIN = 60_000;
const HOUR = 60 * MIN;

/** The injected host (`window.__manutUpdateHost`): each check takes the next answer, then keeps the last one. An answer is
 *  "fail", "none", "hold" (held until `release`, then finds 9.9.9), "holdfail" (held until `release`, then fails) or the version that
 *  was found. */
type Answer = string;
let asked: number[] = [];
let found: (string | null)[] = [];
let release: () => void = () => {};
let doc: EventTarget & { visibilityState: string };

function open(answers: Answer[], paused: () => boolean = () => false, hooks: { failed?: () => void; changed?: () => void } = {}) {
  const left = [...answers];
  const update = (version: string): PendingUpdate => ({ version, install: async () => {} });
  const win = Object.assign(new EventTarget(), {
    __manutUpdateHost: {
      check: async () => {
        asked.push(Date.now());
        const a = left.length > 1 ? left.shift()! : left[0];
        if (a === "fail") throw new Error("network down");
        if (a === "none") return null;
        if (a === "hold") {
          await new Promise<void>((r) => (release = r));
          return update("9.9.9");
        }
        if (a === "holdfail") {
          await new Promise<void>((r) => (release = r));
          throw new Error("network down");
        }
        return update(a);
      },
      relaunch: async () => {},
    },
  });
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  return watchForUpdates(updateHost()!, (u) => void found.push(u ? u.version : null), paused, hooks.failed, hooks.changed);
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const focus = () => window.dispatchEvent(new Event("focus"));
const shown = () => document.dispatchEvent(new Event("visibilitychange"));
/** Minutes after launch at which each check was sent. */
const askedAt = () => asked.map((t) => t / MIN);

describe("an app left open keeps looking for a newer release", () => {
  beforeEach(() => {
    asked = [];
    found = [];
    doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("tries a failed check again within minutes, not 6 hours later", async () => {
    const stop = open(["fail", "0.2.8"]);
    await pass(0);
    expect(found).toEqual([]);
    await pass(2 * MIN);
    expect(found).toEqual(["0.2.8"]);
    expect(askedAt()).toEqual([0, 2]);
    stop();
  });

  it("backs off while checks keep failing, and never waits longer than an hour", async () => {
    expect([1, 2, 3, 4, 5, 6, 7, 20].map((n) => retryDelay(n) / MIN)).toEqual([2, 4, 8, 16, 32, 60, 60, 60]);
    const stop = open(["fail"]);
    await pass(4 * HOUR);
    expect(askedAt()).toEqual([0, 2, 6, 14, 30, 62, 122, 182]);
    expect(found).toEqual([]);
    stop();
  });

  it("after a good check waits 6 hours, and a failure after that is retried in minutes again", async () => {
    const stop = open(["fail", "fail", "none", "fail", "0.2.8"]);
    await pass(6 * HOUR + 10 * MIN);
    expect(askedAt()).toEqual([0, 2, 6, 366, 368]);
    expect(found).toEqual([null, "0.2.8"]);
    stop();
  });

  it("checks when the window gets focus 31 minutes after the last good check", async () => {
    const stop = open(["none", "0.2.8"]);
    await pass(31 * MIN);
    expect(askedAt()).toEqual([0]);
    focus();
    await pass(0);
    expect(askedAt()).toEqual([0, 31]);
    expect(found).toEqual([null, "0.2.8"]);
    stop();
  });

  it("checks when the window is shown again, and not while it is hidden", async () => {
    const stop = open(["none", "0.2.8"]);
    await pass(31 * MIN);
    doc.visibilityState = "hidden";
    shown();
    focus();
    await pass(0);
    expect(askedAt()).toEqual([0]);
    doc.visibilityState = "visible";
    shown();
    await pass(0);
    expect(askedAt()).toEqual([0, 31]);
    stop();
  });

  it("sends nothing on focus 5 minutes after a good check", async () => {
    const stop = open(["none"]);
    await pass(5 * MIN);
    focus();
    shown();
    await pass(0);
    expect(askedAt()).toEqual([0]);
    await pass(24 * MIN);
    focus();
    await pass(0);
    expect(askedAt()).toEqual([0]);
    await pass(MIN);
    focus();
    await pass(0);
    expect(askedAt()).toEqual([0, 30]);
    stop();
  });

  it("sends one request however often the window comes back while a check is in flight", async () => {
    const stop = open(["none", "hold"]);
    await pass(31 * MIN);
    focus();
    shown();
    await pass(5 * MIN);
    focus();
    shown();
    await pass(0);
    expect(askedAt()).toEqual([0, 31]);
    expect(found).toEqual([null]);
    release();
    await pass(0);
    expect(found).toEqual([null, "9.9.9"]);
    expect(askedAt()).toEqual([0, 31]);
    stop();
  });

  it("while checks fail, coming back asks again but not more than once a minute", async () => {
    const stop = open(["fail"]);
    await pass(0);
    focus();
    shown();
    await pass(30_000);
    focus();
    await pass(0);
    expect(askedAt()).toEqual([0]);
    await pass(30_000);
    focus();
    await pass(0);
    expect(askedAt()).toEqual([0, 1]);
    stop();
  });

  it("a check that answers after the button is gone reports nothing and plans no further check", async () => {
    const stop = open(["hold"]);
    await pass(0);
    stop();
    release();
    await pass(7 * HOUR);
    expect(found).toEqual([]);
    expect(askedAt()).toEqual([0]);
  });

  it("gives the shell's own check a time limit, so one that never answers cannot hold back the next", async () => {
    // the shell's side of the bridge: what the updater's own check hands to Tauri
    const sent: [string, { timeout?: number }][] = [];
    const invoke = async (cmd: string, args: { timeout?: number }) => {
      sent.push([cmd, args]);
      return null;
    };
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    expect(await tauriHost().check()).toBeNull();
    expect(sent.map(([cmd, args]) => [cmd, args.timeout])).toEqual([["check_update_channel", 30_000]]);
  });

  it("is on in the desktop app: outside Tauri nothing is asked, inside it the shell's updater is the host", async () => {
    vi.stubGlobal("window", {});
    expect(UPDATER_ENABLED).toBe(true);
    expect(updateHost()).toBeNull();
    const sent: string[] = [];
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke: async (cmd: string) => (sent.push(cmd), null) } });
    const host = updateHost();
    expect(host).not.toBeNull();
    expect(await host!.check()).toBeNull();
    expect(sent).toEqual(["check_update_channel"]);
  });

  it("asks nothing in the Mac App Store edition, inside Tauri or with e2e's stand-in host (Guideline 2.4.5(vii))", async () => {
    const sent: string[] = [];
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke: async (cmd: string) => (sent.push(cmd), null) } });
    expect(updateHost(true)).toBeNull();
    vi.stubGlobal("window", { __manutUpdateHost: { check: async () => null, relaunch: async () => {} } });
    expect(updateHost(true)).toBeNull();
    // the page's own reading: e2e's stand-in for the edition turns it on, never off
    vi.stubGlobal("__manutAppStore", true);
    expect(updateHost()).toBeNull();
    expect(sent).toEqual([]);
  });

  // A channel is a feed of its own: what was found, or what failed, was said of the old one (CodeRabbit on #478), so the reader of this
  // watcher is told of the change before the new feed is asked, and hears nothing from a check that was still on its way for the old one.
  describe("when the channel changes", () => {
    const change = () => window.dispatchEvent(new Event(CHANNEL_EVENT));

    it("tells its reader before the new channel is asked, once for each change, and for no other reason", async () => {
      const told: number[] = [];
      const stop = open(["none", "0.2.8"], () => false, { changed: () => void told.push(asked.length) });
      await pass(0);
      expect(found).toEqual([null]);
      focus();
      shown();
      await pass(0);
      expect(told).toEqual([]);
      change();
      // told first, with one check asked so far, then the new feed is asked
      expect(told).toEqual([1]);
      await pass(0);
      expect(askedAt()).toEqual([0, 0]);
      expect(found).toEqual([null, "0.2.8"]);
      change();
      expect(told).toEqual([1, 2]);
      stop();
    });

    it("hears nothing from a check that was in flight for the old channel, a failure included, and hears the new channel's answer", async () => {
      const failures: number[] = [];
      const stop = open(["holdfail", "none"], () => false, { failed: () => void failures.push(1) });
      await pass(0);
      change();
      // the old channel's check fails after the change: that is not the new channel's answer
      release();
      await pass(0);
      expect(failures).toEqual([]);
      expect(askedAt()).toEqual([0, 0]);
      expect(found).toEqual([null]);
      stop();
    });

    it("still hears the failure of a check for the channel that is now chosen", async () => {
      const failures: number[] = [];
      const stop = open(["fail", "none"], () => false, { failed: () => void failures.push(1) });
      await pass(0);
      expect(failures).toEqual([1]);
      change();
      await pass(0);
      expect(found).toEqual([null]);
      stop();
    });
  });

  it("checks soon after an install that failed lets go, including for a channel chosen while it ran", async () => {
    let installing = true;
    const stop = open(["0.2.8"], () => installing);
    await pass(0);
    expect(askedAt()).toEqual([]);
    window.dispatchEvent(new Event(CHANNEL_EVENT));
    await pass(5 * MIN);
    expect(askedAt()).toEqual([]);
    installing = false;
    await pass(MIN);
    // one look a minute, not the six hours of a good check's wait
    expect(askedAt()).toEqual([6]);
    expect(found).toEqual(["0.2.8"]);
    stop();
  });

  it("asks again soon when a check's answer lands during an install, and does not call it a good check", async () => {
    let installing = false;
    const stop = open(["hold", "0.2.8"], () => installing);
    await pass(0);
    installing = true;
    release();
    await pass(0);
    expect(found).toEqual([]);
    installing = false;
    await pass(MIN);
    expect(askedAt()).toEqual([0, 1]);
    expect(found).toEqual(["0.2.8"]);
    stop();
  });

  it("does not check while an install runs, and stops for good when the button is gone", async () => {
    let installing = true;
    const stop = open(["0.2.8"], () => installing);
    await pass(31 * MIN);
    focus();
    await pass(0);
    expect(askedAt()).toEqual([]);
    installing = false;
    focus();
    await pass(0);
    expect(askedAt()).toEqual([31]);
    const gone = [vi.spyOn(window, "removeEventListener"), vi.spyOn(document, "removeEventListener")];
    stop();
    expect(gone.map((g) => g.mock.calls.map((c) => c[0]))).toEqual([["focus", "manut:update-channel"], ["visibilitychange"]]);
    await pass(7 * HOUR);
    focus();
    shown();
    await pass(0);
    expect(askedAt()).toEqual([31]);
  });
});
