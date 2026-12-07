// Phone app non-secret mobile UI preferences tests (item 335c): native Tauri `manut-prefs` IPC calls, jsdom and
// Practice in-memory fallbacks, async load/update/reset race safety, zero localStorage/Face-ID touches, and lockstep
// schema parity with Swift PrefsCore.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  createPhonePrefsStore,
  DEFAULT_MOBILE_PREFS,
  isTauriRuntime,
  MAX_MOBILE_PREFS_BYTES,
  MAX_PINNED_IDS,
  MAX_PINNED_TABS,
  memoryPrefsBacking,
  MOBILE_PREFS_KEYS,
  MOBILE_TEXT_SIZES,
  MOBILE_THEMES,
  nativePrefsBacking,
  PINNABLE_TABS,
  PINNED_ID_MAX_LEN,
  PREFS_PLUGIN_NAME,
  serializeMobilePrefs,
  WORKSPACE_ID_MAX_LEN,
  type MobilePrefsBacking,
  type PrefsPluginCall,
} from "../src/prefs";

const PHONE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("phone MobilePrefsStore over Tauri manut-prefs plugin", () => {
  const internals = window as unknown as {
    __TAURI_INTERNALS__?: { invoke: (cmd: string, args?: unknown) => Promise<unknown> };
  };

  afterEach(() => {
    delete internals.__TAURI_INTERNALS__;
  });

  it("invokes plugin:manut-prefs|read, write, and remove via Tauri internals without touching vault or localStorage", async () => {
    const calls: [string, unknown][] = [];
    let stored: string | null = null;
    internals.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        calls.push([cmd, args]);
        if (cmd === "plugin:manut-prefs|read") return { document: stored };
        if (cmd === "plugin:manut-prefs|write") {
          stored = (args as { document: string }).document;
          return undefined;
        }
        if (cmd === "plugin:manut-prefs|remove") {
          stored = null;
          return undefined;
        }
        throw new Error(`unexpected command ${cmd}`);
      },
    };

    expect(isTauriRuntime()).toBe(true);
    const store = createPhonePrefsStore();
    expect(await store.load()).toEqual(DEFAULT_MOBILE_PREFS);
    expect(calls).toEqual([["plugin:manut-prefs|read", {}]]);

    await store.update({
      theme: "dark",
      oledDark: true,
      textSize: "large",
      pinnedTabs: ["needs", "code"],
      pinnedIds: ["thread:1", "lane_2"],
      tabLabels: true,
      activeWorkspace: "t_2",
      ...({ secretToken: "never-sent" } as object),
    });

    expect(calls[1]?.[0]).toBe("plugin:manut-prefs|write");
    const writePayload = calls[1]?.[1] as { document?: string } | undefined;
    const writtenDoc = writePayload?.document ?? "";
    expect(writtenDoc).not.toBe("");
    expect(writtenDoc).not.toContain("secretToken");
    expect(writtenDoc).not.toContain("never-sent");
    expect(JSON.parse(writtenDoc)).toEqual({
      theme: "dark",
      oledDark: true,
      textSize: "large",
      pinnedTabs: ["needs", "code"],
      pinnedIds: ["thread:1", "lane_2"],
      tabLabels: true,
      activeWorkspace: "t_2",
    });

    // A fresh store hydrates from the persisted UserDefaults document without writing.
    const reloaded = createPhonePrefsStore();
    expect(await reloaded.load()).toEqual({
      theme: "dark",
      oledDark: true,
      textSize: "large",
      pinnedTabs: ["needs", "code"],
      pinnedIds: ["thread:1", "lane_2"],
      tabLabels: true,
      activeWorkspace: "t_2",
    });

    await store.reset();
    expect(calls.at(-1)).toEqual(["plugin:manut-prefs|remove", {}]);
    expect(stored).toBeNull();
    // Never invokes the Face ID vault plugin and never writes WebView storage.
    expect(calls.some(([cmd]) => cmd.includes("manut-vault"))).toBe(false);
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it("sanitizes corrupted or extra-key plugin responses on read without writing back", async () => {
    const calls: string[] = [];
    const call: PrefsPluginCall = async (command) => {
      calls.push(command);
      if (command === "plugin:manut-prefs|read") {
        return {
          document: JSON.stringify({
            theme: "light",
            oledDark: "yes",
            pinnedTabs: ["needs", "home", "needs", "machines", "shops"],
            pinnedIds: ["ok-1", "contains space", "ok-1", "ok_2"],
            secret: "do-not-expose",
          }),
        };
      }
      return undefined;
    };

    const store = createPhonePrefsStore({ call });
    const loaded = await store.load();
    expect(loaded).toEqual({
      theme: "light",
      oledDark: false,
      textSize: "medium",
      pinnedTabs: ["needs", "machines"],
      pinnedIds: ["ok-1", "ok_2"],
      tabLabels: false,
      activeWorkspace: null,
    });
    expect(calls).toEqual(["plugin:manut-prefs|read"]);
  });

  it("falls back cleanly to in-memory storage in jsdom and Practice mode without touching native or web storage", async () => {
    expect(isTauriRuntime()).toBe(false);
    const jsdomStore = createPhonePrefsStore();
    expect(await jsdomStore.load()).toEqual(DEFAULT_MOBILE_PREFS);
    await jsdomStore.update({ theme: "dark", tabLabels: true });
    expect(jsdomStore.get()).toMatchObject({ theme: "dark", tabLabels: true });
    expect(localStorage.length + sessionStorage.length).toBe(0);

    // Practice mode stays strictly in memory even when running inside Tauri.
    const nativeCalls: string[] = [];
    internals.__TAURI_INTERNALS__ = {
      invoke: async (cmd) => {
        nativeCalls.push(cmd);
        return { document: null };
      },
    };
    const practiceStore = createPhonePrefsStore({ practice: true });
    await practiceStore.load();
    await practiceStore.update({ theme: "light", oledDark: true, pinnedTabs: ["team"] });
    await practiceStore.reset();
    expect(nativeCalls).toEqual([]);
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it("preserves both disk state and concurrent user edits when update or reset races an in-flight load", async () => {
    const readGate = deferred<string | null>();
    const written: string[] = [];
    let removed = 0;
    const backing: MobilePrefsBacking = {
      read: () => readGate.promise,
      write: async (doc) => {
        written.push(doc);
      },
      remove: async () => {
        removed += 1;
      },
    };

    const store = createPhonePrefsStore({ backing });
    const loadPromise = store.load();
    // User taps theme before async UserDefaults read finishes.
    const updatePromise = store.update({ theme: "dark" });
    expect(store.get().theme).toBe("dark");

    readGate.resolve(JSON.stringify({ theme: "light", textSize: "large", pinnedTabs: ["shops"] }));
    await Promise.all([loadPromise, updatePromise]);

    // Kept disk's textSize and pinnedTabs while applying the user's dark theme on top.
    expect(store.get()).toEqual({
      theme: "dark",
      oledDark: false,
      textSize: "large",
      pinnedTabs: ["shops"],
      pinnedIds: [],
      tabLabels: false,
      activeWorkspace: null,
    });
    expect(written).toHaveLength(1);
    expect(JSON.parse(written[0]!)).toEqual(store.get());

    // Now race reset against an in-flight load: reset must win and remove storage.
    const readGate2 = deferred<string | null>();
    const backing2: MobilePrefsBacking = {
      read: () => readGate2.promise,
      write: async (doc) => {
        written.push(doc);
      },
      remove: async () => {
        removed += 1;
      },
    };
    const store2 = createPhonePrefsStore({ backing: backing2 });
    const load2 = store2.load();
    const reset2 = store2.reset();
    readGate2.resolve(JSON.stringify({ theme: "dark", oledDark: true }));
    await Promise.all([load2, reset2]);
    expect(store2.get()).toEqual(DEFAULT_MOBILE_PREFS);
    expect(removed).toBe(1);
  });

  it("coalesces rapid concurrent updates in order and survives native plugin errors", async () => {
    const backing = memoryPrefsBacking();
    const store = createPhonePrefsStore({ backing });

    await Promise.all([
      store.update({ theme: "dark" }),
      store.update({ oledDark: true }),
      store.update({ textSize: "large", pinnedTabs: ["needs", "code"] }),
    ]);
    expect(store.get()).toEqual({
      theme: "dark",
      oledDark: true,
      textSize: "large",
      pinnedTabs: ["needs", "code"],
      pinnedIds: [],
      tabLabels: false,
      activeWorkspace: null,
    });
    expect(backing.text).toBe(serializeMobilePrefs(store.get()));

    // Refusal outside Tauri or from plugin failure reports to onError without breaking in-memory state.
    await expect(nativePrefsBacking().read()).rejects.toThrow();
    const errors: unknown[] = [];
    const failingStore = createPhonePrefsStore({
      call: async () => {
        throw new Error("invalid");
      },
      onError: (err) => errors.push(err),
    });
    await failingStore.load();
    await failingStore.update({ theme: "light" });
    await failingStore.reset();
    expect(failingStore.get()).toEqual(DEFAULT_MOBILE_PREFS);
    expect(errors).toHaveLength(3);
  });
});

describe("MobilePrefsStore review fixes (async backing)", () => {
  function asyncBacking(initial: string | null) {
    const state = { text: initial, writes: 0, removes: 0, reads: 0 };
    const backing: MobilePrefsBacking = {
      read: async () => {
        state.reads += 1;
        return state.text;
      },
      write: async (doc) => {
        state.writes += 1;
        state.text = doc;
      },
      remove: async () => {
        state.removes += 1;
        state.text = null;
      },
    };
    return { state, backing };
  }

  it("keeps a subscriber's update made during reset so storage matches memory", async () => {
    const { state, backing } = asyncBacking(JSON.stringify({ theme: "dark" }));
    const store = createPhonePrefsStore({ backing });
    await store.load();
    let once = true;
    store.subscribe(() => {
      if (once) {
        once = false;
        void store.update({ textSize: "large" });
      }
    });
    await store.reset();
    await store.update({});
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(store.get().textSize).toBe("large");
    const fresh = createPhonePrefsStore({ backing });
    await fresh.load();
    expect(fresh.get().textSize).toBe("large");
    // The newer write supersedes the removal, so storage holds the final state rather than being cleared.
    expect(state.text).not.toBeNull();
  });

  it("does not create storage when an empty or invalid patch overlaps a load", async () => {
    const { state, backing } = asyncBacking(null);
    const store = createPhonePrefsStore({ backing });
    const loading = store.load();
    const a = store.update({});
    const b = store.update({ theme: "neon" } as never);
    await Promise.all([loading, a, b]);
    expect(state.writes).toBe(0);
    expect(state.text).toBeNull();
  });

  it("reads stored prefs before the first write so an early update cannot overwrite them", async () => {
    const { state, backing } = asyncBacking(JSON.stringify({ theme: "dark", tabLabels: true }));
    const store = createPhonePrefsStore({ backing });
    await store.update({ textSize: "large" });
    expect(JSON.parse(state.text!)).toMatchObject({ theme: "dark", tabLabels: true, textSize: "large" });
    expect(store.get()).toMatchObject({ theme: "dark", tabLabels: true, textSize: "large" });
  });
});

describe("cross-language schema parity with Swift PrefsCore and Tauri capability", () => {
  it("matches Swift PrefsCore allowlist, bounds, and default capability", () => {
    const swiftSchema = readFileSync(
      join(PHONE_ROOT, "src-tauri/prefs/core/Sources/PrefsCore/MobilePrefs.swift"),
      "utf8",
    );
    const capability = JSON.parse(
      readFileSync(join(PHONE_ROOT, "src-tauri/capabilities/default.json"), "utf8"),
    ) as { permissions: string[] };
    const pluginSwift = readFileSync(
      join(PHONE_ROOT, "src-tauri/prefs/ios/Sources/PrefsPlugin.swift"),
      "utf8",
    );

    const docSwift = readFileSync(
      join(PHONE_ROOT, "src-tauri/prefs/core/Sources/PrefsCore/PrefsDocument.swift"),
      "utf8",
    );

    expect(capability.permissions).toContain(`${PREFS_PLUGIN_NAME}:default`);
    // Swift plugin and PrefsCore must never import LocalAuthentication/Security or call Keychain/LAContext APIs.
    for (const swift of [pluginSwift, swiftSchema, docSwift]) {
      expect(swift).not.toMatch(/^\s*import\s+(LocalAuthentication|Security)\b/m);
      expect(swift).not.toMatch(/\b(SecItem\w+|LAContext)\b/);
    }

    expect(swiftSchema).toContain(`maxPinnedTabs = ${MAX_PINNED_TABS}`);
    expect(swiftSchema).toContain(`maxPinnedIds = ${MAX_PINNED_IDS}`);
    expect(swiftSchema).toContain(`maxPinnedIdLength = ${PINNED_ID_MAX_LEN}`);
    expect(swiftSchema).toContain(`maxWorkspaceIdLength = ${WORKSPACE_ID_MAX_LEN}`);
    expect(swiftSchema).toContain(`maxPayloadBytes = ${MAX_MOBILE_PREFS_BYTES}`);

    for (const key of MOBILE_PREFS_KEYS) {
      expect(swiftSchema).toContain(`"${key}"`);
    }
    for (const theme of MOBILE_THEMES) {
      expect(swiftSchema).toContain(`case ${theme}`);
    }
    for (const size of MOBILE_TEXT_SIZES) {
      expect(swiftSchema).toContain(`case ${size}`);
    }
    for (const tab of PINNABLE_TABS) {
      expect(swiftSchema).toContain(`case ${tab}`);
    }
  });
});
