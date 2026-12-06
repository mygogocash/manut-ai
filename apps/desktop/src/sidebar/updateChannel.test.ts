import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CHANNEL_EVENT, FEEDS, availableChannels, feedFor, parseChannel, pickChannel, setUpdateChannel, showsBackNote, updateChannel } from "./updateChannel";
import { tauriHost } from "./updater";

/** A stand-in for the page's storage: the real one is per browser, and the node test has none. */
function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    data,
  };
}

const shellFile = (name: string) => readFileSync(fileURLToPath(new URL(`../../src-tauri/${name}`, import.meta.url)), "utf8");

describe("the update channel setting", () => {
  beforeEach(() => {
    vi.stubGlobal("__manutAlphaKey", true);
    vi.stubGlobal("localStorage", memoryStorage());
    vi.stubGlobal("window", new EventTarget());
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is Stable until the person chooses Nightly, and Nightly only for the exact word", () => {
    expect(updateChannel()).toBe("stable");
    expect(parseChannel("nightly")).toBe("nightly");
    for (const odd of [null, undefined, "", "Nightly", "beta", "stable", "nightly ", "1"]) expect(parseChannel(odd)).toBe("stable");
  });

  it("keeps the choice on this Mac and Stable is the absence of a choice", () => {
    setUpdateChannel("nightly");
    expect(updateChannel()).toBe("nightly");
    expect((localStorage as unknown as ReturnType<typeof memoryStorage>).data.get("manut.update.channel")).toBe("nightly");
    setUpdateChannel("stable");
    expect(updateChannel()).toBe("stable");
    expect((localStorage as unknown as ReturnType<typeof memoryStorage>).data.size).toBe(0);
  });

  it("reads a kept Nightly as Stable in a stable build and cannot keep a new Nightly choice", () => {
    vi.stubGlobal("__manutAlphaKey", false);
    vi.stubGlobal("localStorage", memoryStorage({ "manut.update.channel": "nightly" }));
    expect(parseChannel("nightly")).toBe("stable");
    expect(updateChannel()).toBe("stable");
    setUpdateChannel("nightly");
    expect(localStorage.getItem("manut.update.channel")).toBeNull();
  });

  it("offers Alpha only in a build that holds the alpha key, whatever version the build is", () => {
    expect(availableChannels()).toEqual(["stable", "nightly"]);
    vi.stubGlobal("__manutAlphaKey", false);
    expect(availableChannels()).toEqual(["stable"]);
    vi.stubGlobal("__manutNightly", true);
    expect(availableChannels()).toEqual(["stable"]);
  });

  it("asks before turning Alpha on, once per opt-in, and goes back to Stable at once", () => {
    expect(pickChannel("stable", "nightly")).toBe("ask");
    expect(pickChannel("nightly", "nightly")).toBe("none");
    expect(pickChannel("nightly", "stable")).toBe("set");
    expect(pickChannel("stable", "stable")).toBe("none");
  });

  it("says what going back to Stable means only on an Alpha build with Stable chosen", () => {
    expect(showsBackNote("stable")).toBe(false);
    vi.stubGlobal("__manutNightly", true);
    expect(showsBackNote("stable")).toBe(true);
    expect(showsBackNote("nightly")).toBe(false);
    vi.stubGlobal("__manutAlphaKey", false);
    expect(showsBackNote("stable")).toBe(false);
  });

  it("tells a watching button when it changes", () => {
    const heard: number[] = [];
    window.addEventListener(CHANNEL_EVENT, () => heard.push(1));
    setUpdateChannel("nightly");
    setUpdateChannel("stable");
    expect(heard).toHaveLength(2);
  });

  it("falls back to Stable when the storage cannot be read or written", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    });
    expect(updateChannel()).toBe("stable");
    expect(() => setUpdateChannel("nightly")).not.toThrow();
  });
});

describe("the feed each channel reads", () => {
  it("is latest.json under the newest published release for Stable, and nightly.json under the fixed nightly release", () => {
    expect(feedFor("stable")).toBe("https://github.com/mygogocash/manut-ai/releases/latest/download/latest.json");
    expect(feedFor("nightly")).toBe("https://github.com/mygogocash/manut-ai/releases/download/nightly/nightly.json");
  });

  it("is the same address the shell reads: tauri.conf.json for Stable and update_channel.rs for each", () => {
    const conf = JSON.parse(shellFile("tauri.conf.json"));
    expect(conf.plugins.updater.endpoints).toEqual([FEEDS.stable]);
    const rust = shellFile("src/update_channel.rs");
    expect(rust).toContain(`pub const STABLE_FEED: &str = "${FEEDS.stable}";`);
    expect(rust).toContain(`pub const NIGHTLY_FEED: &str = "${FEEDS.nightly}";`);
  });

  it("is not offered in the Mac App Store edition, which makes no updater files", () => {
    expect(JSON.parse(shellFile("tauri.appstore.conf.json")).bundle.createUpdaterArtifacts).toBe(false);
    // Settings › Updates (item 326) answers for the store first and returns: the channel row is only drawn after that
    expect(readFileSync(fileURLToPath(new URL("../settings/UpdatesPage.tsx", import.meta.url)), "utf8")).toMatch(
      /if \(isAppStore\(\)\)\s*return \([\s\S]*?\);\s*return \([\s\S]*?<ChannelRow \/>/,
    );
  });
});

describe("a check on each channel", () => {
  const sent: [string, Record<string, unknown>][] = [];
  beforeEach(() => {
    sent.length = 0;
    vi.stubGlobal("__manutAlphaKey", true);
    vi.stubGlobal("localStorage", memoryStorage());
    vi.stubGlobal("window", {
      __TAURI_INTERNALS__: {
        invoke: async (cmd: string, args: Record<string, unknown>) => {
          sent.push([cmd, args]);
          return null;
        },
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("Stable asks the shell by name, so it reads Stable's feed with the stable key even in an Alpha build", async () => {
    vi.stubGlobal("__manutNightly", true);
    expect(await tauriHost().check()).toBeNull();
    expect(sent).toEqual([["check_update_channel", { channel: "stable", timeout: 30_000 }]]);
  });

  it("a build without the alpha key, with a kept Alpha, never asks Alpha's feed", async () => {
    vi.stubGlobal("__manutAlphaKey", false);
    vi.stubGlobal("localStorage", memoryStorage({ "manut.update.channel": "nightly" }));
    await tauriHost().check();
    expect(sent).toEqual([["check_update_channel", { channel: "stable", timeout: 30_000 }]]);
  });

  it("Nightly asks the shell's own command with the channel's name and never an address", async () => {
    setUpdateChannel("nightly");
    expect(await tauriHost().check()).toBeNull();
    expect(sent).toEqual([["check_update_channel", { channel: "nightly", timeout: 30_000 }]]);
    expect(JSON.stringify(sent)).not.toContain("http");
  });

  it("asks Stable again when the person goes back to Stable", async () => {
    setUpdateChannel("nightly");
    setUpdateChannel("stable");
    await tauriHost().check();
    expect(sent).toEqual([["check_update_channel", { channel: "stable", timeout: 30_000 }]]);
  });

  it("turns the shell's answer into the plugin's own update, so download and install are the plugin's", async () => {
    const calls: [string, Record<string, unknown>][] = [];
    vi.stubGlobal("window", {
      __TAURI_INTERNALS__: {
        invoke: async (cmd: string, args: Record<string, unknown>) => {
          calls.push([cmd, args]);
          if (cmd === "check_update_channel") return { rid: 7, currentVersion: "0.1.1", version: "0.1.2-nightly.20261127", rawJson: {} };
          return 8;
        },
        transformCallback: () => 1,
      },
    });
    setUpdateChannel("nightly");
    const pending = await tauriHost().check();
    expect(pending?.version).toBe("0.1.2-nightly.20261127");
    await pending!.install(() => {});
    // the plugin's own command, for the resource the shell stored (tauri-plugin-updater 2.14.1, commands.rs)
    expect(calls.map(([cmd]) => cmd)).toEqual(["check_update_channel", "plugin:updater|download_and_install"]);
    expect(calls[1][1]).toMatchObject({ rid: 7 });
  });
});
