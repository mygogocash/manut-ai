// Non-secret mobile UI preferences schema and web lazy-localStorage adapter tests (item 335c).
// Pins every allowlisted key, value bound, fail-closed rejection, and the critical invariant that Practice mode and
// default/read-only live sessions keep localStorage.length + sessionStorage.length === 0.
import { describe, expect, it, vi } from "vitest";
import {
  applyMobilePrefsPatch,
  createMobilePrefsStore,
  createWebPrefsStore,
  DEFAULT_MOBILE_PREFS,
  localStoragePrefsBacking,
  MAX_MOBILE_PREFS_BYTES,
  MAX_PINNED_IDS,
  MAX_PINNED_TABS,
  MOBILE_PREFS_KEYS,
  MOBILE_TEXT_SIZES,
  MOBILE_THEMES,
  parseMobilePrefs,
  PINNABLE_TABS,
  PINNED_ID_MAX_LEN,
  sanitizeMobilePrefs,
  serializeMobilePrefs,
  togglePinnedId,
  togglePinnedTab,
  validateMobilePrefsStrict,
  WEB_PREFS_STORAGE_KEY,
  type MobilePrefs,
  type MobilePrefsBacking,
  type PinnableTab,
  type WebPrefsStorage,
} from "../src/app/prefs";

describe("mobile prefs schema and fail-closed validation", () => {
  it("exposes the exact allowlisted keys, enums, caps, and defaults", () => {
    expect(MOBILE_PREFS_KEYS).toEqual(["theme", "oledDark", "textSize", "pinnedTabs", "pinnedIds", "tabLabels", "activeWorkspace"]);
    expect(MOBILE_THEMES).toEqual(["system", "light", "dark"]);
    expect(MOBILE_TEXT_SIZES).toEqual(["small", "medium", "large", "largest"]);
    expect(PINNABLE_TABS).toEqual([
      "needs",
      "team",
      "projects",
      "scheduled",
      "code",
      "plugins",
      "customize",
      "machines",
      "activity",
      "shops",
    ]);
    expect(MAX_PINNED_TABS).toBe(2);
    expect(MAX_PINNED_IDS).toBe(20);
    expect(PINNED_ID_MAX_LEN).toBe(80);
    expect(DEFAULT_MOBILE_PREFS).toEqual({
      theme: "system",
      oledDark: false,
      textSize: "medium",
      pinnedTabs: [],
      pinnedIds: [],
      tabLabels: false,
      activeWorkspace: null,
    });
  });

  it("strips unknown keys, prototype-pollution keys, and invalid values on read", () => {
    const dirty = JSON.stringify({
      theme: "dark",
      oledDark: 1,
      textSize: "huge",
      pinnedTabs: ["needs", "home", "needs", "code", "shops"],
      pinnedIds: [
        "thread:1",
        "chat words with spaces",
        "a".repeat(81),
        "thread:1",
        "lane_abc-2",
        "https://manut.xyz/secret",
        "jwt.payload.sig",
        "แชท_1",
        "",
      ],
      tabLabels: true,
      token: "never-keep",
      secret: "sk_test_123",
      chatText: "hello customer",
    });

    const parsed = parseMobilePrefs(dirty);
    expect(parsed).toEqual({
      theme: "dark",
      oledDark: false,
      textSize: "medium",
      pinnedTabs: ["needs", "code"],
      pinnedIds: ["thread:1", "lane_abc-2"],
      tabLabels: true,
      activeWorkspace: null,
    });
    expect(Object.keys(parsed).sort()).toEqual([...MOBILE_PREFS_KEYS].sort());

    // Prototype keys in JSON must never pollute or pass through.
    const protoJson = '{"__proto__":{"polluted":true},"constructor":{"bad":1},"theme":"light"}';
    const protoParsed = parseMobilePrefs(protoJson);
    expect(protoParsed.theme).toBe("light");
    expect(Object.keys(protoParsed).sort()).toEqual([...MOBILE_PREFS_KEYS].sort());
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  it("rejects malformed, non-object, empty, and oversized UTF-8 payloads fail-closed", () => {
    const oversizedAscii = JSON.stringify({ theme: "dark", pad: "a".repeat(MAX_MOBILE_PREFS_BYTES) });
    // Multi-byte Thai text stays under 4096 UTF-16 code units but exceeds 4096 UTF-8 bytes.
    const oversizedUtf8 = JSON.stringify({ theme: "dark", pad: "ก".repeat(1400) });
    expect(oversizedUtf8.length).toBeLessThan(MAX_MOBILE_PREFS_BYTES);
    expect(new TextEncoder().encode(oversizedUtf8).byteLength).toBeGreaterThan(MAX_MOBILE_PREFS_BYTES);

    for (const raw of [null, undefined, "", "{broken", "[]", "null", '"dark"', "42", "true", oversizedAscii, oversizedUtf8]) {
      expect(parseMobilePrefs(raw)).toEqual(DEFAULT_MOBILE_PREFS);
    }
    for (const value of [null, undefined, [], "dark", 123, false]) {
      expect(sanitizeMobilePrefs(value)).toEqual(DEFAULT_MOBILE_PREFS);
    }
  });

  it("enforces strict validation matching Swift PrefsCore", () => {
    const maxIds = Array.from({ length: 20 }, (_, i) => (i === 0 ? "A".repeat(80) : `shop:id_${i}-Az09`));
    const valid = validateMobilePrefsStrict({
      theme: "dark",
      oledDark: true,
      textSize: "largest",
      pinnedTabs: ["needs", "machines"],
      pinnedIds: maxIds,
      tabLabels: true,
      activeWorkspace: "shop:id_1-Az09",
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.prefs.textSize).toBe("largest");
      expect(valid.prefs.pinnedIds).toHaveLength(20);
      expect(valid.prefs.pinnedTabs).toEqual(["needs", "machines"]);
      expect(valid.prefs.activeWorkspace).toBe("shop:id_1-Az09");
    }
    expect(parseMobilePrefs(JSON.stringify({ textSize: "largest" })).textSize).toBe("largest");
    expect(validateMobilePrefsStrict({ activeWorkspace: null }).ok).toBe(true);

    const invalidInputs: unknown[] = [
      null,
      [],
      "dark",
      { theme: "dark", extra: "secret" },
      { theme: "oled" },
      { oledDark: 1 },
      { oledDark: "true" },
      { textSize: "xl" },
      { tabLabels: 0 },
      { pinnedTabs: ["home"] },
      { pinnedTabs: ["needs", "team", "code"] },
      { pinnedTabs: ["needs", "needs"] },
      { pinnedTabs: "needs" },
      { pinnedIds: [""] },
      { pinnedIds: ["a".repeat(81)] },
      { pinnedIds: ["chat message"] },
      { pinnedIds: ["line1\nline2"] },
      { pinnedIds: ["dup", "dup"] },
      { pinnedIds: Array.from({ length: 21 }, (_, i) => `id_${i}`) },
      { activeWorkspace: "" },
      { activeWorkspace: "a".repeat(129) },
      { activeWorkspace: "Northlight Studio" },
      { activeWorkspace: "https://manut.xyz" },
      { activeWorkspace: 123 },
    ];
    for (const bad of invalidInputs) {
      expect(validateMobilePrefsStrict(bad).ok).toBe(false);
    }
    expect(validateMobilePrefsStrict({ activeWorkspace: "legacy.one" }).ok).toBe(true);
    expect(validateMobilePrefsStrict({ activeWorkspace: "a".repeat(128) }).ok).toBe(true);
  });

  it("serializes only the six allowlisted keys even if cast with extra properties", () => {
    const unsafe = {
      ...DEFAULT_MOBILE_PREFS,
      theme: "light",
      token: "should-never-serialize",
      chat: "customer message",
    } as unknown as MobilePrefs;
    const text = serializeMobilePrefs(unsafe);
    expect(text).not.toContain("token");
    expect(text).not.toContain("should-never-serialize");
    expect(text).not.toContain("customer message");
    expect(Object.keys(JSON.parse(text) as Record<string, unknown>).sort()).toEqual([...MOBILE_PREFS_KEYS].sort());
  });

  it("patches fail-closed with referential stability and toggles pins without evicting existing ones", () => {
    const start = DEFAULT_MOBILE_PREFS;
    // Unknown or invalid fields produce no state change and keep the exact same object reference.
    expect(applyMobilePrefsPatch(start, { theme: "invalid" as never, secret: "nope" } as never)).toBe(start);
    expect(applyMobilePrefsPatch(start, { theme: "system" })).toBe(start);

    const updated = applyMobilePrefsPatch(start, {
      theme: "dark",
      oledDark: true,
      pinnedTabs: ["needs", "code", "shops"] as unknown as readonly PinnableTab[],
      pinnedIds: ["ok_1", "bad id", "ok_2"],
    });
    expect(updated).toEqual({
      theme: "dark",
      oledDark: true,
      textSize: "medium",
      pinnedTabs: ["needs", "code"],
      pinnedIds: ["ok_1", "ok_2"],
      tabLabels: false,
      activeWorkspace: null,
    });

    // Pinning tabs stops at 2 without evicting; unpinning frees a slot.
    let tabsState = togglePinnedTab(start, "needs");
    tabsState = togglePinnedTab(tabsState, "code");
    expect(tabsState.pinnedTabs).toEqual(["needs", "code"]);
    expect(togglePinnedTab(tabsState, "shops")).toBe(tabsState);
    expect(togglePinnedTab(tabsState, "home" as PinnableTab)).toBe(tabsState);
    tabsState = togglePinnedTab(tabsState, "needs");
    expect(tabsState.pinnedTabs).toEqual(["code"]);

    // Pinning IDs rejects invalid IDs and stops at 20 without evicting.
    let idsState = start;
    expect(togglePinnedId(idsState, "contains space")).toBe(idsState);
    for (let i = 1; i <= 20; i += 1) {
      idsState = togglePinnedId(idsState, `id_${i}`);
    }
    expect(idsState.pinnedIds).toHaveLength(20);
    expect(togglePinnedId(idsState, "id_21")).toBe(idsState);
    idsState = togglePinnedId(idsState, "id_1");
    expect(idsState.pinnedIds).toHaveLength(19);
    expect(idsState.pinnedIds).not.toContain("id_1");
  });
});

describe("web MobilePrefsStore localStorage invariants", () => {
  it("keeps localStorage and sessionStorage completely empty in Practice mode even after mutations", async () => {
    for (const mode of ["fake", "practice"] as const) {
      const store = createWebPrefsStore({ mode });
      await store.load();
      await store.update({ theme: "dark", oledDark: true, pinnedTabs: ["needs"], pinnedIds: ["chat_1"], tabLabels: true });
      expect(store.get()).toEqual({
        theme: "dark",
        oledDark: true,
        textSize: "medium",
        pinnedTabs: ["needs"],
        pinnedIds: ["chat_1"],
        tabLabels: true,
        activeWorkspace: null,
      });
      expect(localStorage.length + sessionStorage.length).toBe(0);
      await store.reset();
      expect(store.get()).toEqual(DEFAULT_MOBILE_PREFS);
      expect(localStorage.length + sessionStorage.length).toBe(0);
    }
  });

  it("never writes to localStorage on initial mount, read, corrupted read, or no-op/invalid update in live mode", async () => {
    const store = createWebPrefsStore({ mode: "live" });
    expect(store.get()).toEqual(DEFAULT_MOBILE_PREFS);
    expect(localStorage.length + sessionStorage.length).toBe(0);

    await store.load();
    expect(localStorage.length + sessionStorage.length).toBe(0);

    // Invalid and no-op patches must not create a localStorage entry.
    await store.update({ theme: "system" });
    await store.update({ theme: "neon" as never, secret: "nope" } as never);
    expect(localStorage.length + sessionStorage.length).toBe(0);

    // Reading malformed JSON never writes back over storage.
    const spySet = vi.spyOn(Storage.prototype, "setItem");
    localStorage.setItem(WEB_PREFS_STORAGE_KEY, "{corrupt");
    spySet.mockClear();
    const corruptStore = createWebPrefsStore({ mode: "live" });
    expect(corruptStore.get()).toEqual(DEFAULT_MOBILE_PREFS);
    await corruptStore.load();
    expect(spySet).not.toHaveBeenCalled();
  });

  it("lazily writes one allowlisted key on explicit live mutation, hydrates on reload, and clears on reset", async () => {
    const store = createWebPrefsStore({ mode: "live" });
    const notifications: MobilePrefs[] = [];
    const unsubscribe = store.subscribe(() => notifications.push(store.get()));

    expect(localStorage.length).toBe(0);
    await store.update({
      theme: "dark",
      oledDark: true,
      textSize: "large",
      pinnedTabs: ["needs", "scheduled"],
      pinnedIds: ["thread:main_1"],
      tabLabels: true,
      // Extra fields cast in at runtime must never reach localStorage.
      ...({ accessToken: "secret-should-strip" } as object),
    });

    expect(notifications).toHaveLength(1);
    expect(localStorage.length).toBe(1);
    expect(sessionStorage.length).toBe(0);
    const raw = localStorage.getItem(WEB_PREFS_STORAGE_KEY);
    expect(raw).not.toBeNull();
    expect(raw).not.toContain("accessToken");
    expect(raw).not.toContain("secret-should-strip");

    // A fresh store in live mode hydrates synchronously without calling setItem.
    const setCalls: string[] = [];
    const watchingStorage: WebPrefsStorage = {
      getItem: (key) => localStorage.getItem(key),
      setItem: (key, value) => {
        setCalls.push(key);
        localStorage.setItem(key, value);
      },
      removeItem: (key) => localStorage.removeItem(key),
    };
    const reloaded = createWebPrefsStore({ mode: "live", storage: watchingStorage });
    expect(reloaded.get()).toEqual({
      theme: "dark",
      oledDark: true,
      textSize: "large",
      pinnedTabs: ["needs", "scheduled"],
      pinnedIds: ["thread:main_1"],
      tabLabels: true,
      activeWorkspace: null,
    });
    expect(setCalls).toEqual([]);

    unsubscribe();
    await store.reset();
    expect(notifications).toHaveLength(1);
    expect(store.get()).toEqual(DEFAULT_MOBILE_PREFS);
    expect(localStorage.length).toBe(0);
  });

  it("keeps in-memory state working and reports errors when localStorage throws", async () => {
    const errors: unknown[] = [];
    const broken: WebPrefsStorage = {
      getItem: () => {
        throw new Error("storage blocked");
      },
      setItem: () => {
        throw new Error("quota exceeded");
      },
      removeItem: () => {
        throw new Error("remove blocked");
      },
    };
    const store = createWebPrefsStore({ mode: "live", storage: broken, onError: (err) => errors.push(err) });
    expect(store.get()).toEqual(DEFAULT_MOBILE_PREFS);
    await store.load();
    await store.update({ theme: "light", tabLabels: true });
    expect(store.get()).toMatchObject({ theme: "light", tabLabels: true });
    await store.reset();
    expect(store.get()).toEqual(DEFAULT_MOBILE_PREFS);
    // Initial readSync, async load, write, and remove each reported cleanly without rejecting.
    expect(errors).toHaveLength(4);
    expect(localStoragePrefsBacking(null)).toBeNull();
  });
});

describe("review fixes for the web store (item 335c)", () => {
  function fakeStorage(): WebPrefsStorage & { data: Map<string, string>; sets: number } {
    const data = new Map<string, string>();
    const storage = {
      data,
      sets: 0,
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.sets += 1;
        data.set(key, value);
      },
      removeItem: (key: string) => {
        data.delete(key);
      },
    };
    return storage;
  }

  it("rejects an invalid or oversized document in the localStorage backing without touching storage", async () => {
    const storage = fakeStorage();
    const backing = localStoragePrefsBacking(storage);
    await backing!.write(serializeMobilePrefs({ ...DEFAULT_MOBILE_PREFS, theme: "dark" }));
    const saved = storage.data.get(WEB_PREFS_STORAGE_KEY);
    for (const bad of [
      "{broken",
      JSON.stringify({ theme: "neon" }),
      JSON.stringify({ theme: "dark", extra: 1 }),
      JSON.stringify({ pinnedIds: ["a".repeat(MAX_MOBILE_PREFS_BYTES)] }),
    ]) {
      await expect(backing!.write(bad)).rejects.toThrow(/rejected/);
    }
    expect(storage.sets).toBe(1);
    expect(storage.data.get(WEB_PREFS_STORAGE_KEY)).toBe(saved);
  });

  it("replays a call-time copy of a pin array given during a load", async () => {
    const storage = fakeStorage();
    const store = createWebPrefsStore({ mode: "live", storage });
    const tabs: PinnableTab[] = ["needs"];
    const loading = store.load();
    const updating = store.update({ pinnedTabs: tabs });
    tabs.push("code");
    await Promise.all([loading, updating]);
    expect(store.get().pinnedTabs).toEqual(["needs"]);
    expect(parseMobilePrefs(storage.data.get(WEB_PREFS_STORAGE_KEY)).pinnedTabs).toEqual(["needs"]);
  });

  it("keeps an update that was queued before a load when a newer update follows the load", async () => {
    const storage = fakeStorage();
    const store = createWebPrefsStore({ mode: "live", storage });
    void store.update({ theme: "dark" });
    const loading = store.load();
    const last = store.update({ textSize: "large" });
    await Promise.all([loading, last]);
    expect(store.get()).toMatchObject({ theme: "dark", textSize: "large" });
    expect(parseMobilePrefs(storage.data.get(WEB_PREFS_STORAGE_KEY))).toMatchObject({ theme: "dark", textSize: "large" });
  });

  it("keeps a reset that was queued before a load when a newer update follows the load", async () => {
    const storage = fakeStorage();
    storage.data.set(WEB_PREFS_STORAGE_KEY, serializeMobilePrefs({ ...DEFAULT_MOBILE_PREFS, theme: "dark", tabLabels: true }));
    const store = createWebPrefsStore({ mode: "live", storage });
    void store.reset();
    const loading = store.load();
    const last = store.update({ textSize: "large" });
    await Promise.all([loading, last]);
    expect(store.get()).toMatchObject({ theme: "system", tabLabels: DEFAULT_MOBILE_PREFS.tabLabels, textSize: "large" });
    expect(parseMobilePrefs(storage.data.get(WEB_PREFS_STORAGE_KEY))).toMatchObject({ theme: "system", textSize: "large" });
  });
});

describe("review fixes for the store's first write (item 335c, CodeRabbit round 3)", () => {
  function asyncBacking(stored: string | null, failReads: number) {
    let reads = failReads;
    const state = { stored, writes: 0, removes: 0 };
    const backing: MobilePrefsBacking = {
      read: async () => {
        if (reads > 0) {
          reads -= 1;
          throw new Error("read failed");
        }
        return state.stored;
      },
      write: async (document) => {
        state.writes += 1;
        state.stored = document;
      },
      remove: async () => {
        state.removes += 1;
        state.stored = null;
      },
    };
    return { backing, state };
  }

  it("never replaces stored prefs with defaults when the first read fails, and retries the read before writing", async () => {
    const saved = serializeMobilePrefs({ ...DEFAULT_MOBILE_PREFS, theme: "dark", tabLabels: true });
    const { backing, state } = asyncBacking(saved, 1);
    const store = createMobilePrefsStore(backing);
    await store.update({ textSize: "large" });
    expect(store.get()).toMatchObject({ theme: "dark", tabLabels: true, textSize: "large" });
    expect(parseMobilePrefs(state.stored)).toMatchObject({ theme: "dark", tabLabels: true, textSize: "large" });
  });

  it("does not replay a patch the retry write already saved, when a later choice is loaded (CodeRabbit on #493)", async () => {
    const { backing, state } = asyncBacking(serializeMobilePrefs(DEFAULT_MOBILE_PREFS), 1);
    const store = createMobilePrefsStore(backing);
    await store.update({ theme: "light" });
    await store.update({ theme: "dark" });
    expect(parseMobilePrefs(state.stored).theme).toBe("dark");
    await store.load();
    expect(store.get().theme).toBe("dark");
    await store.update({ textSize: "large" });
    expect(parseMobilePrefs(state.stored)).toMatchObject({ theme: "dark", textSize: "large" });
  });

  it("holds the write back while every read fails, so storage keeps what it had", async () => {
    const saved = serializeMobilePrefs({ ...DEFAULT_MOBILE_PREFS, theme: "dark" });
    const { backing, state } = asyncBacking(saved, 5);
    const store = createMobilePrefsStore(backing, { onError: () => {} });
    await store.update({ textSize: "large" });
    expect(state.writes).toBe(0);
    expect(state.stored).toBe(saved);
    expect(store.get().textSize).toBe("large");
  });

  it("keeps a reset made by a subscriber during the first update", async () => {
    const saved = serializeMobilePrefs({ ...DEFAULT_MOBILE_PREFS, tabLabels: true });
    const { backing, state } = asyncBacking(saved, 0);
    const store = createMobilePrefsStore(backing);
    let once = true;
    let resetting: Promise<unknown> = Promise.resolve();
    store.subscribe(() => {
      if (!once) return;
      once = false;
      resetting = store.reset();
    });
    await Promise.all([store.update({ theme: "dark" }), store.load()]);
    await resetting;
    expect(store.get()).toEqual(DEFAULT_MOBILE_PREFS);
    expect(state.stored).toBeNull();
  });
});

describe("review fixes for unsaved mutations (item 339, CodeRabbit on #513)", () => {
  function flakyBacking(failReads: number, failWrites: number, failRemoves = 0) {
    let reads = failReads;
    let writes = failWrites;
    let removes = failRemoves;
    const state: { stored: string | null } = { stored: null };
    const backing: MobilePrefsBacking = {
      read: async () => {
        if (reads > 0) {
          reads -= 1;
          throw new Error("read failed");
        }
        return state.stored;
      },
      write: async (document) => {
        if (writes > 0) {
          writes -= 1;
          throw new Error("write failed");
        }
        state.stored = document;
      },
      remove: async () => {
        if (removes > 0) {
          removes -= 1;
          throw new Error("remove failed");
        }
        state.stored = null;
      },
    };
    return { backing, state };
  }

  it("writes a held-back update once a later load recovers the read", async () => {
    const { backing, state } = flakyBacking(2, 0);
    const store = createMobilePrefsStore(backing, { onError: () => {} });
    await store.update({ theme: "dark" });
    expect(state.stored).toBeNull();
    await store.load();
    expect(store.get().theme).toBe("dark");
    expect(parseMobilePrefs(state.stored).theme).toBe("dark");
  });

  it("keeps an update whose write failed through a later load, and saves it on the next success", async () => {
    const saved = serializeMobilePrefs({ ...DEFAULT_MOBILE_PREFS, tabLabels: true });
    const { backing, state } = flakyBacking(0, 1);
    state.stored = saved;
    const store = createMobilePrefsStore(backing, { onError: () => {} });
    await store.load();
    await store.update({ theme: "dark" });
    expect(state.stored).toBe(saved);
    await store.load();
    expect(store.get()).toMatchObject({ theme: "dark", tabLabels: true });
    expect(parseMobilePrefs(state.stored)).toMatchObject({ theme: "dark", tabLabels: true });
  });

  it("keeps a reset whose removal failed through a later load", async () => {
    const saved = serializeMobilePrefs({ ...DEFAULT_MOBILE_PREFS, theme: "dark" });
    const { backing, state } = flakyBacking(0, 0, 1);
    state.stored = saved;
    const store = createMobilePrefsStore(backing, { onError: () => {} });
    await store.load();
    await store.reset();
    await store.load();
    expect(store.get()).toEqual(DEFAULT_MOBILE_PREFS);
    expect(state.stored).toBeNull();
  });

  it("stays read-only on a load with nothing unsaved", async () => {
    const saved = serializeMobilePrefs({ ...DEFAULT_MOBILE_PREFS, theme: "dark" });
    const { backing, state } = flakyBacking(1, 0);
    state.stored = saved;
    const write = vi.spyOn(backing, "write");
    const store = createMobilePrefsStore(backing, { onError: () => {} });
    await store.load();
    await store.load();
    expect(write).not.toHaveBeenCalled();
  });
});

// Item crfd: CodeRabbit's two findings on merged #513 about replay after a failure. A replay must save only what no newer
// successful write has superseded, and a patch skipped because a newer write covers it must be kept until that write succeeds.
describe("replay after a failure never brings back a superseded value (item crfd, CodeRabbit on #513)", () => {
  function controllable(stored: string | null, failReads = 0) {
    const control = { failReads, failWrites: 0 };
    const state = { stored };
    const backing: MobilePrefsBacking = {
      read: async () => {
        if (control.failReads > 0) {
          control.failReads -= 1;
          throw new Error("read failed");
        }
        return state.stored;
      },
      write: async (document) => {
        if (control.failWrites > 0) {
          control.failWrites -= 1;
          throw new Error("write failed");
        }
        state.stored = document;
      },
      remove: async () => {
        state.stored = null;
      },
    };
    return { backing, state, control };
  }
  const light = () => serializeMobilePrefs({ ...DEFAULT_MOBILE_PREFS, theme: "light" });

  it("does not replay an update held through a failed first load once a write has saved it and a newer one superseded it", async () => {
    const { backing, state, control } = controllable(light(), 1);
    const store = createMobilePrefsStore(backing, { onError: () => {} });
    await store.load();
    await store.update({ theme: "dark" });
    await store.update({ theme: "light" });
    control.failWrites = 1;
    await store.update({ textSize: "large" });
    await store.load();
    expect(store.get()).toMatchObject({ theme: "light", textSize: "large" });
    expect(parseMobilePrefs(state.stored)).toMatchObject({ theme: "light", textSize: "large" });
  });

  it("keeps a mutation made after the snapshot a write saved, while that write was in flight during a load", async () => {
    const { backing, state } = controllable(null, 1);
    const store = createMobilePrefsStore(backing, { onError: () => {} });
    void store.load();
    const first = store.update({ theme: "dark" });
    const second = store.update({ textSize: "small" });
    await Promise.all([first, second]);
    await store.load();
    expect(store.get()).toMatchObject({ theme: "dark", textSize: "small" });
    expect(parseMobilePrefs(state.stored)).toMatchObject({ theme: "dark", textSize: "small" });
  });

  it("keeps patches whose writes were coalesced until the covering write succeeds, so a failure cannot restore an older value", async () => {
    const { backing, state, control } = controllable(light());
    const store = createMobilePrefsStore(backing, { onError: () => {} });
    await store.load();
    control.failWrites = 1;
    await store.update({ theme: "dark" });
    control.failWrites = 1;
    const second = store.update({ theme: "light" });
    const third = store.update({ textSize: "large" });
    await Promise.all([second, third]);
    await store.load();
    expect(store.get()).toMatchObject({ theme: "light", textSize: "large" });
    expect(parseMobilePrefs(state.stored)).toMatchObject({ theme: "light", textSize: "large" });
  });

  it("keeps a reset whose removal was coalesced behind a newer update that then failed", async () => {
    const { backing, state, control } = controllable(serializeMobilePrefs({ ...DEFAULT_MOBILE_PREFS, theme: "dark" }));
    const store = createMobilePrefsStore(backing, { onError: () => {} });
    await store.load();
    const reset = store.reset();
    control.failWrites = 1;
    const update = store.update({ textSize: "large" });
    await Promise.all([reset, update]);
    await store.load();
    expect(store.get()).toMatchObject({ theme: "system", textSize: "large" });
    expect(parseMobilePrefs(state.stored)).toMatchObject({ theme: "system", textSize: "large" });
  });
});
