// Pure, portable non-secret mobile UI preferences schema, allowlist validator, and observable store (item 335c).
// Kept free of DOM, localStorage, React, and Tauri imports so item 335b can lift this file directly into
// packages/mobile-ui/src/prefs.ts without changing any consumer contract.
//
// Security invariant: only the seven display, pin, and opaque workspace-id keys listed in MOBILE_PREFS_KEYS may pass
// through this module. Unknown keys, oversized payloads, invalid enum values, and non-matching IDs are stripped or
// rejected fail-closed so tokens, credentials, workspace names, and chat words never reach UserDefaults or localStorage.

export const MOBILE_THEMES = ["system", "light", "dark"] as const;
export type MobileTheme = (typeof MOBILE_THEMES)[number];

export const MOBILE_TEXT_SIZES = ["small", "medium", "large", "largest"] as const;
export type MobileTextSize = (typeof MOBILE_TEXT_SIZES)[number];

export const PINNABLE_TABS = [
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
] as const;
export type PinnableTab = (typeof PINNABLE_TABS)[number];

export const MOBILE_PREFS_KEYS = [
  "theme",
  "oledDark",
  "textSize",
  "pinnedTabs",
  "pinnedIds",
  "tabLabels",
  "activeWorkspace",
] as const;
export type MobilePrefsKey = (typeof MOBILE_PREFS_KEYS)[number];

export const MAX_PINNED_TABS = 2;
export const MAX_PINNED_IDS = 20;
export const PINNED_ID_MAX_LEN = 80;
/** Strict ASCII opaque identifier pattern so spaces, chat words, URLs, and multi-segment secrets cannot be stored. */
export const PINNED_ID_PATTERN = /^[A-Za-z0-9:_-]{1,80}$/;
export const WORKSPACE_ID_MAX_LEN = 128;
/** Strict ASCII workspace identifier pattern shared with `workspacesOf` and the chat-link grammar (allows dots, up to 128 chars). */
export const WORKSPACE_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
/** Hard byte ceiling enforced before JSON.parse so oversized blobs are discarded without parsing. */
export const MAX_MOBILE_PREFS_BYTES = 4096;

export interface MobilePrefs {
  readonly theme: MobileTheme;
  readonly oledDark: boolean;
  readonly textSize: MobileTextSize;
  readonly pinnedTabs: readonly PinnableTab[];
  readonly pinnedIds: readonly string[];
  readonly tabLabels: boolean;
  /** Opaque id of the workspace chosen in Settings, or null for the default. Never a name or credential. */
  readonly activeWorkspace: string | null;
}

export type MobilePrefsPatch = {
  readonly theme?: MobileTheme;
  readonly oledDark?: boolean;
  readonly textSize?: MobileTextSize;
  readonly pinnedTabs?: readonly PinnableTab[];
  readonly pinnedIds?: readonly string[];
  readonly tabLabels?: boolean;
  readonly activeWorkspace?: string | null;
};

export type StrictPrefsResult =
  | { readonly ok: true; readonly prefs: MobilePrefs }
  | { readonly ok: false; readonly reason: string };

export const DEFAULT_MOBILE_PREFS: MobilePrefs = Object.freeze({
  theme: "system",
  oledDark: false,
  textSize: "medium",
  pinnedTabs: Object.freeze([]),
  pinnedIds: Object.freeze([]),
  tabLabels: false,
  activeWorkspace: null,
});

const ALLOWED_KEY_SET: ReadonlySet<string> = new Set(MOBILE_PREFS_KEYS);
const UTF8 = new TextEncoder();

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function utf8ByteLength(text: string): number {
  return UTF8.encode(text).byteLength;
}

function freezePrefs(prefs: MobilePrefs): MobilePrefs {
  return Object.freeze({
    theme: prefs.theme,
    oledDark: prefs.oledDark,
    textSize: prefs.textSize,
    pinnedTabs: Object.freeze([...prefs.pinnedTabs]),
    pinnedIds: Object.freeze([...prefs.pinnedIds]),
    tabLabels: prefs.tabLabels,
    activeWorkspace: prefs.activeWorkspace,
  });
}

export function isMobileTheme(value: unknown): value is MobileTheme {
  return typeof value === "string" && (MOBILE_THEMES as readonly string[]).includes(value);
}

export function isMobileTextSize(value: unknown): value is MobileTextSize {
  return typeof value === "string" && (MOBILE_TEXT_SIZES as readonly string[]).includes(value);
}

export function isPinnableTab(value: unknown): value is PinnableTab {
  return typeof value === "string" && (PINNABLE_TABS as readonly string[]).includes(value);
}

export function isPinnedId(value: unknown): value is string {
  return typeof value === "string" && value.length <= PINNED_ID_MAX_LEN && PINNED_ID_PATTERN.test(value);
}

/** Valid workspace identifier matching the chat-link grammar (`^[A-Za-z0-9._:-]{1,128}$`). */
export function isWorkspaceId(value: unknown): value is string {
  return typeof value === "string" && value.length <= WORKSPACE_ID_MAX_LEN && WORKSPACE_ID_PATTERN.test(value);
}

/** Valid active workspace preference: either null (use default) or an opaque ASCII workspace id matching WORKSPACE_ID_PATTERN. */
export function isActiveWorkspace(value: unknown): value is string | null {
  return value === null || isWorkspaceId(value);
}

/** Filters to allowlisted pinnable tabs, deduplicates preserving first-seen order, and caps at MAX_PINNED_TABS. */
export function sanitizePinnedTabs(input: unknown): readonly PinnableTab[] {
  if (!Array.isArray(input)) return DEFAULT_MOBILE_PREFS.pinnedTabs;
  const seen = new Set<PinnableTab>();
  const out: PinnableTab[] = [];
  for (const item of input) {
    if (!isPinnableTab(item) || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length === MAX_PINNED_TABS) break;
  }
  return Object.freeze(out);
}

/** Filters to valid opaque ASCII IDs, deduplicates preserving first-seen order, and caps at MAX_PINNED_IDS. */
export function sanitizePinnedIds(input: unknown): readonly string[] {
  if (!Array.isArray(input)) return DEFAULT_MOBILE_PREFS.pinnedIds;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of input) {
    if (!isPinnedId(item) || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length === MAX_PINNED_IDS) break;
  }
  return Object.freeze(out);
}

/** Fail-closed sanitizer for reads: strips unknown keys, drops invalid values to defaults, and freezes the result. */
export function sanitizeMobilePrefs(input: unknown): MobilePrefs {
  if (!isPlainRecord(input)) return DEFAULT_MOBILE_PREFS;
  const theme = Object.hasOwn(input, "theme") && isMobileTheme(input["theme"]) ? input["theme"] : DEFAULT_MOBILE_PREFS.theme;
  const oledDark = Object.hasOwn(input, "oledDark") && typeof input["oledDark"] === "boolean" ? input["oledDark"] : DEFAULT_MOBILE_PREFS.oledDark;
  const textSize = Object.hasOwn(input, "textSize") && isMobileTextSize(input["textSize"]) ? input["textSize"] : DEFAULT_MOBILE_PREFS.textSize;
  const pinnedTabs = Object.hasOwn(input, "pinnedTabs") ? sanitizePinnedTabs(input["pinnedTabs"]) : DEFAULT_MOBILE_PREFS.pinnedTabs;
  const pinnedIds = Object.hasOwn(input, "pinnedIds") ? sanitizePinnedIds(input["pinnedIds"]) : DEFAULT_MOBILE_PREFS.pinnedIds;
  const tabLabels = Object.hasOwn(input, "tabLabels") && typeof input["tabLabels"] === "boolean" ? input["tabLabels"] : DEFAULT_MOBILE_PREFS.tabLabels;
  const activeWorkspace = Object.hasOwn(input, "activeWorkspace") && isActiveWorkspace(input["activeWorkspace"])
    ? input["activeWorkspace"]
    : DEFAULT_MOBILE_PREFS.activeWorkspace;
  return freezePrefs({ theme, oledDark, textSize, pinnedTabs, pinnedIds, tabLabels, activeWorkspace });
}

/** Strict validator matching Swift PrefsCore's decodeStrict: rejects unknown keys, bad types, duplicates, and over-limit arrays. */
export function validateMobilePrefsStrict(input: unknown): StrictPrefsResult {
  if (!isPlainRecord(input)) return { ok: false, reason: "not_an_object" };
  for (const key of Object.keys(input)) {
    if (!ALLOWED_KEY_SET.has(key)) return { ok: false, reason: "unknown_key" };
  }

  let theme: MobileTheme = DEFAULT_MOBILE_PREFS.theme;
  if (Object.hasOwn(input, "theme")) {
    if (!isMobileTheme(input["theme"])) return { ok: false, reason: "invalid_theme" };
    theme = input["theme"];
  }

  let oledDark = DEFAULT_MOBILE_PREFS.oledDark;
  if (Object.hasOwn(input, "oledDark")) {
    if (typeof input["oledDark"] !== "boolean") return { ok: false, reason: "invalid_oledDark" };
    oledDark = input["oledDark"];
  }

  let textSize: MobileTextSize = DEFAULT_MOBILE_PREFS.textSize;
  if (Object.hasOwn(input, "textSize")) {
    if (!isMobileTextSize(input["textSize"])) return { ok: false, reason: "invalid_textSize" };
    textSize = input["textSize"];
  }

  let pinnedTabs: readonly PinnableTab[] = DEFAULT_MOBILE_PREFS.pinnedTabs;
  if (Object.hasOwn(input, "pinnedTabs")) {
    const rawTabs = input["pinnedTabs"];
    if (!Array.isArray(rawTabs) || rawTabs.length > MAX_PINNED_TABS) return { ok: false, reason: "invalid_pinnedTabs" };
    const seen = new Set<PinnableTab>();
    const tabs: PinnableTab[] = [];
    for (const item of rawTabs) {
      if (!isPinnableTab(item) || seen.has(item)) return { ok: false, reason: "invalid_pinnedTabs" };
      seen.add(item);
      tabs.push(item);
    }
    pinnedTabs = Object.freeze(tabs);
  }

  let pinnedIds: readonly string[] = DEFAULT_MOBILE_PREFS.pinnedIds;
  if (Object.hasOwn(input, "pinnedIds")) {
    const rawIds = input["pinnedIds"];
    if (!Array.isArray(rawIds) || rawIds.length > MAX_PINNED_IDS) return { ok: false, reason: "invalid_pinnedIds" };
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const item of rawIds) {
      if (!isPinnedId(item) || seen.has(item)) return { ok: false, reason: "invalid_pinnedIds" };
      seen.add(item);
      ids.push(item);
    }
    pinnedIds = Object.freeze(ids);
  }

  let tabLabels = DEFAULT_MOBILE_PREFS.tabLabels;
  if (Object.hasOwn(input, "tabLabels")) {
    if (typeof input["tabLabels"] !== "boolean") return { ok: false, reason: "invalid_tabLabels" };
    tabLabels = input["tabLabels"];
  }

  let activeWorkspace: string | null = DEFAULT_MOBILE_PREFS.activeWorkspace;
  if (Object.hasOwn(input, "activeWorkspace")) {
    if (!isActiveWorkspace(input["activeWorkspace"])) return { ok: false, reason: "invalid_activeWorkspace" };
    activeWorkspace = input["activeWorkspace"];
  }

  return { ok: true, prefs: freezePrefs({ theme, oledDark, textSize, pinnedTabs, pinnedIds, tabLabels, activeWorkspace }) };
}

/** Parses stored JSON fail-closed: rejects oversized, empty, or malformed payloads and strips any unknown keys. */
export function parseMobilePrefs(raw: string | null | undefined): MobilePrefs {
  if (typeof raw !== "string" || raw.length === 0) return DEFAULT_MOBILE_PREFS;
  if (raw.length > MAX_MOBILE_PREFS_BYTES || utf8ByteLength(raw) > MAX_MOBILE_PREFS_BYTES) {
    return DEFAULT_MOBILE_PREFS;
  }
  try {
    return sanitizeMobilePrefs(JSON.parse(raw) as unknown);
  } catch {
    return DEFAULT_MOBILE_PREFS;
  }
}

/** Serializes only the seven allowlisted keys after sanitizing so unsafe properties can never cross a storage boundary. */
export function serializeMobilePrefs(prefs: MobilePrefs): string {
  const clean = sanitizeMobilePrefs(prefs);
  return JSON.stringify({
    activeWorkspace: clean.activeWorkspace,
    oledDark: clean.oledDark,
    pinnedIds: clean.pinnedIds,
    pinnedTabs: clean.pinnedTabs,
    tabLabels: clean.tabLabels,
    textSize: clean.textSize,
    theme: clean.theme,
  });
}

function arrayEqual<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function mobilePrefsEqual(a: MobilePrefs, b: MobilePrefs): boolean {
  return (
    a.theme === b.theme &&
    a.oledDark === b.oledDark &&
    a.textSize === b.textSize &&
    a.tabLabels === b.tabLabels &&
    a.activeWorkspace === b.activeWorkspace &&
    arrayEqual(a.pinnedTabs, b.pinnedTabs) &&
    arrayEqual(a.pinnedIds, b.pinnedIds)
  );
}

/** Applies a partial patch fail-closed onto `current`, ignoring unknown keys or invalid field values and keeping
 *  referential equality when nothing changed so React subscribers and backing storage stay quiet. */
export function applyMobilePrefsPatch(current: MobilePrefs, patch: MobilePrefsPatch): MobilePrefs {
  if (!isPlainRecord(patch)) return current;
  const theme = Object.hasOwn(patch, "theme") && isMobileTheme(patch["theme"]) ? patch["theme"] : current.theme;
  const oledDark = Object.hasOwn(patch, "oledDark") && typeof patch["oledDark"] === "boolean" ? patch["oledDark"] : current.oledDark;
  const textSize = Object.hasOwn(patch, "textSize") && isMobileTextSize(patch["textSize"]) ? patch["textSize"] : current.textSize;
  const pinnedTabs = Object.hasOwn(patch, "pinnedTabs") && Array.isArray(patch["pinnedTabs"])
    ? sanitizePinnedTabs(patch["pinnedTabs"])
    : current.pinnedTabs;
  const pinnedIds = Object.hasOwn(patch, "pinnedIds") && Array.isArray(patch["pinnedIds"])
    ? sanitizePinnedIds(patch["pinnedIds"])
    : current.pinnedIds;
  const tabLabels = Object.hasOwn(patch, "tabLabels") && typeof patch["tabLabels"] === "boolean" ? patch["tabLabels"] : current.tabLabels;
  const activeWorkspace = Object.hasOwn(patch, "activeWorkspace") && isActiveWorkspace(patch["activeWorkspace"])
    ? patch["activeWorkspace"]
    : current.activeWorkspace;

  const next: MobilePrefs = { theme, oledDark, textSize, pinnedTabs, pinnedIds, tabLabels, activeWorkspace };
  return mobilePrefsEqual(current, next) ? current : freezePrefs(next);
}

/** Toggles one pinnable tab without evicting an existing pin when the two-slot cap is already full. */
export function togglePinnedTab(current: MobilePrefs, tab: PinnableTab): MobilePrefs {
  if (!isPinnableTab(tab)) return current;
  if (current.pinnedTabs.includes(tab)) {
    return applyMobilePrefsPatch(current, { pinnedTabs: current.pinnedTabs.filter((item) => item !== tab) });
  }
  if (current.pinnedTabs.length >= MAX_PINNED_TABS) return current;
  return applyMobilePrefsPatch(current, { pinnedTabs: [...current.pinnedTabs, tab] });
}

/** Toggles one opaque pinned ID without evicting existing pins when the 20-item cap is already full. */
export function togglePinnedId(current: MobilePrefs, id: string): MobilePrefs {
  if (!isPinnedId(id)) return current;
  if (current.pinnedIds.includes(id)) {
    return applyMobilePrefsPatch(current, { pinnedIds: current.pinnedIds.filter((item) => item !== id) });
  }
  if (current.pinnedIds.length >= MAX_PINNED_IDS) return current;
  return applyMobilePrefsPatch(current, { pinnedIds: [...current.pinnedIds, id] });
}

/** Persistence seam behind `createMobilePrefsStore`: iOS UserDefaults via Tauri, lazy localStorage on live web, or none. */
export interface MobilePrefsBacking {
  /** Optional synchronous read-only initial hydration (used by live web localStorage for zero-flash first paint). */
  readSync?(): string | null;
  read(): Promise<string | null>;
  write(document: string): Promise<void>;
  remove(): Promise<void>;
}

/** Observable, fail-closed non-secret UI preferences store shared across apps/phone and apps/web. */
export interface MobilePrefsStore {
  /** Returns the current validated snapshot; safe to hand directly to React's `useSyncExternalStore`. */
  get(): MobilePrefs;
  /** Subscribes to snapshot changes from hydration, explicit updates, or resets. */
  subscribe(listener: () => void): () => void;
  /** Hydrates from backing storage without ever writing back to it. */
  load(): Promise<MobilePrefs>;
  /** Applies a sanitized user mutation and persists only when state changes (or while a load is hydrating). */
  update(patch: MobilePrefsPatch): Promise<MobilePrefs>;
  /** Resets preferences to defaults and removes the stored entry from backing storage. */
  reset(): Promise<MobilePrefs>;
}

export interface MobilePrefsStoreOptions {
  /** Optional observer for storage read/write/remove failures; in-memory state stays usable even if storage throws. */
  readonly onError?: ((error: unknown) => void) | undefined;
}

/** In-memory backing store that records call counts, used by tests and non-persistent fallback environments. */
export function memoryPrefsBacking(
  initial: string | null = null,
): MobilePrefsBacking & { text: string | null; reads: number; writes: number; removes: number } {
  const backing = {
    text: initial,
    reads: 0,
    writes: 0,
    removes: 0,
    readSync: () => {
      backing.reads += 1;
      return backing.text;
    },
    read: async () => {
      backing.reads += 1;
      return backing.text;
    },
    write: async (document: string) => {
      backing.writes += 1;
      backing.text = document;
    },
    remove: async () => {
      backing.removes += 1;
      backing.text = null;
    },
  };
  return backing;
}

/** Copies each supplied field, pin arrays included, so a caller mutating its array later cannot change a replay. */
function copyPatch(patch: MobilePrefsPatch): MobilePrefsPatch {
  const copy: Record<string, unknown> = { ...patch };
  for (const key of ["pinnedTabs", "pinnedIds"] as const) {
    const value = copy[key];
    if (Array.isArray(value)) copy[key] = [...value];
  }
  return copy as MobilePrefsPatch;
}

/** True when the patch carries at least one field a store would accept, so it could change some stored state. */
function hasEffectivePatch(patch: MobilePrefsPatch): boolean {
  if (!isPlainRecord(patch)) return false;
  return (
    (Object.hasOwn(patch, "theme") && isMobileTheme(patch["theme"])) ||
    (Object.hasOwn(patch, "oledDark") && typeof patch["oledDark"] === "boolean") ||
    (Object.hasOwn(patch, "textSize") && isMobileTextSize(patch["textSize"])) ||
    (Object.hasOwn(patch, "pinnedTabs") && Array.isArray(patch["pinnedTabs"])) ||
    (Object.hasOwn(patch, "pinnedIds") && Array.isArray(patch["pinnedIds"])) ||
    (Object.hasOwn(patch, "tabLabels") && typeof patch["tabLabels"] === "boolean") ||
    (Object.hasOwn(patch, "activeWorkspace") && isActiveWorkspace(patch["activeWorkspace"]))
  );
}

type PendingOp = { readonly kind: "patch"; readonly patch: MobilePrefsPatch } | { readonly kind: "reset" };

/** Creates a fail-closed, race-safe preferences store over an optional persistence backing. Reads never write back to
 *  storage, mutations serialize behind in-flight loads without losing either side, and storage failures never break
 *  in-memory UI state. */
export function createMobilePrefsStore(
  backing: MobilePrefsBacking | null = null,
  options?: MobilePrefsStoreOptions,
): MobilePrefsStore {
  const report = (error: unknown) => {
    options?.onError?.(error);
  };

  // True only once storage was read successfully (a readSync that returned counts). A write before that would replace
  // stored values that were never read with defaults plus a patch, so writes retry the read first and hold back if it fails.
  let hydrated = false;

  let current: MobilePrefs = DEFAULT_MOBILE_PREFS;
  if (backing?.readSync) {
    try {
      current = parseMobilePrefs(backing.readSync());
      hydrated = true;
    } catch (error) {
      report(error);
      current = DEFAULT_MOBILE_PREFS;
    }
  }

  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of [...listeners]) listener();
  };

  let ioQueue: Promise<unknown> = Promise.resolve();
  let inFlightLoads = 0;
  let pendingDuringLoad: PendingOp[] = [];
  // Accepted mutations whose write or removal has not succeeded (storage threw, or the write was held back because the
  // read failed). Every read replays them over what it found, and the next successful read saves them, so a later load
  // can neither drop a pin the person still sees nor leave it out of storage. Cleared only by a successful write.
  let unsaved: PendingOp[] = [];
  // Mutations whose own write was skipped because a newer one is queued right behind and writes the final state. They are
  // kept until that covering write succeeds: if it fails they join `unsaved` in order, so a later replay cannot restore an
  // older value (item crfd, CodeRabbit on #513). Only the queue's tasks touch it, so it is never changed mid-write.
  let skipped: PendingOp[] = [];
  let latestMutationId = 0;
  // The newest mutation id that was queued before a load. A mutation at or below it must still run: skipping it because a
  // newer one follows would let that load read storage without it and revert it in memory.
  let loadBarrierId = 0;
  // True once a read was made or is under way; a readSync backing counts as read at construction.
  let hydrationStarted = Boolean(backing?.readSync);

  // A successful write or removal has saved these replay entries: they are dropped, by identity, so a later replay does not lay
  // them over newer state. Entries recorded after the saved snapshot are not in the list and stay.
  const saved = (entries: readonly PendingOp[]) => {
    pendingDuringLoad = pendingDuringLoad.filter((op) => !entries.includes(op));
  };
  // Removals queued and not yet finished. A write is ahead of every removal still in the queue, so when it succeeds the
  // document it saved is erased by them: it covers nothing for a later load, and its replay entries stay (CodeRabbit on #616).
  let removalsQueued = 0;
  const savedByWrite = (entries: readonly PendingOp[]) => {
    if (removalsQueued === 0) saved(entries);
  };

  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    const next = ioQueue.then(work);
    ioQueue = next.catch(() => undefined);
    return next;
  };

  // One read of storage with the replay of every mutation made since the last successful read. Runs inside the queue.
  // Returns whether the read succeeded.
  const readAndReplay = async (): Promise<boolean> => {
    if (!backing) return false;
    try {
      const raw = await backing.read();
      let next = parseMobilePrefs(raw);
      // Replay any explicit user mutations made before the read succeeded so neither persisted prefs nor the person's
      // tap are lost.
      for (const op of [...unsaved, ...pendingDuringLoad]) {
        next = op.kind === "reset" ? DEFAULT_MOBILE_PREFS : applyMobilePrefsPatch(next, op.patch);
      }
      hydrated = true;
      if (!mobilePrefsEqual(current, next)) {
        current = next;
        notify();
      }
      return true;
    } catch (error) {
      report(error);
      return false;
    }
  };

  // Saves the current state after a recovery read: a removal when the last unsaved op was a reset that nothing followed,
  // otherwise the whole document. The ops stay in `unsaved` if this fails too.
  const persistUnsaved = async (): Promise<void> => {
    if (!backing) return;
    try {
      const last = unsaved[unsaved.length - 1];
      // What the document being saved already holds: the replay entries recorded so far. Those made while it is written stay.
      const covered = [...pendingDuringLoad];
      if (last?.kind === "reset" && mobilePrefsEqual(current, DEFAULT_MOBILE_PREFS)) await backing.remove();
      else await backing.write(serializeMobilePrefs(current));
      unsaved = [];
      skipped = [];
      savedByWrite(covered);
    } catch (error) {
      report(error);
    }
  };

  const load = (): Promise<MobilePrefs> => {
    if (!backing) return Promise.resolve(current);
    hydrationStarted = true;
    loadBarrierId = latestMutationId;
    inFlightLoads += 1;
    return enqueue(async () => {
      try {
        // A read that recovers after a failed write saves what was left unsaved. A load with nothing unsaved stays
        // read-only.
        if ((await readAndReplay()) && unsaved.length > 0) await persistUnsaved();
      } finally {
        inFlightLoads -= 1;
        // Mutations stay recorded until a read has succeeded, so a later retry can still replay them.
        if (inFlightLoads === 0 && hydrated) pendingDuringLoad = [];
      }
      return current;
    });
  };

  return {
    get: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    load,
    update: (patch) => {
      // An async-only backing has not been read yet, so a write now would replace stored prefs with defaults plus this
      // patch. Start the hydration first: the patch is replayed on what it reads and the write queues behind it.
      if (backing && !hydrationStarted && hasEffectivePatch(patch)) void load();
      const next = applyMobilePrefsPatch(current, patch);
      const changed = !mobilePrefsEqual(current, next);
      if (changed) current = next;
      const recording = inFlightLoads > 0 || (backing !== null && !hydrated);
      let queued: Promise<MobilePrefs> | null = null;
      if (recording) {
        // A patch with no valid field changes no hydrated state either, so it must not create storage.
        if (hasEffectivePatch(patch)) pendingDuringLoad.push({ kind: "patch", patch: copyPatch(patch) });
        else queued = Promise.resolve(current);
      } else if (!changed) {
        queued = Promise.resolve(current);
      }
      if (!queued && !backing) queued = Promise.resolve(current);
      if (!queued && backing) {
        const opId = ++latestMutationId;
        // The write is queued before listeners run, so a subscriber that resets during notify queues its removal after it
        // and the replay keeps the order the person saw.
        const op: PendingOp = { kind: "patch", patch: copyPatch(patch) };
        queued = enqueue(async () => {
          // Coalesce rapid updates: a newer mutation or reset queued right behind this one will write the final state. This
          // one is kept until that write succeeds.
          if (opId !== latestMutationId && opId > loadBarrierId) {
            skipped.push(op);
            return current;
          }
          // Never write over storage that was not read: retry the read, and hold the write back if it still fails.
          if (!hydrated && !(await readAndReplay())) {
            unsaved.push(...skipped, op);
            skipped = [];
            return current;
          }
          try {
            // The document holds every mutation accepted so far, so the replay entries recorded up to now are saved by it and
            // must not be replayed over newer state later; entries recorded while it is written are not in it and stay.
            const covered = [...pendingDuringLoad];
            await backing.write(serializeMobilePrefs(current));
            unsaved = [];
            skipped = [];
            savedByWrite(covered);
          } catch (error) {
            report(error);
            unsaved.push(...skipped, op);
            skipped = [];
          }
          return current;
        });
      }
      if (changed) notify();
      return queued ?? Promise.resolve(current);
    },
    reset: () => {
      const changed = !mobilePrefsEqual(current, DEFAULT_MOBILE_PREFS);
      if (changed) current = DEFAULT_MOBILE_PREFS;
      if (inFlightLoads > 0 || (backing !== null && !hydrated)) {
        pendingDuringLoad.push({ kind: "reset" });
      }
      // A removal holds nothing made after it, so it saves only the replay entries recorded up to now, itself included.
      const coveredByReset = [...pendingDuringLoad];
      if (!backing) {
        if (changed) notify();
        return Promise.resolve(current);
      }
      const opId = ++latestMutationId;
      // The removal is queued before listeners run, so a subscriber that updates during notify queues its write after it
      // and is not coalesced away by it.
      removalsQueued += 1;
      const removed = enqueue(async () => {
        if (opId !== latestMutationId && opId > loadBarrierId) {
          removalsQueued -= 1;
          skipped.push({ kind: "reset" });
          return current;
        }
        try {
          await backing.remove();
          removalsQueued -= 1;
          unsaved = [];
          skipped = [];
          saved(coveredByReset);
        } catch (error) {
          removalsQueued -= 1;
          report(error);
          unsaved.push(...skipped, { kind: "reset" });
          skipped = [];
        }
        return current;
      });
      if (changed) notify();
      return removed;
    },
  };
}
/** Pure in-memory store that never touches localStorage, sessionStorage, or native plugins (for Practice mode and tests). */
export function createMemoryPrefsStore(initial?: MobilePrefsPatch): MobilePrefsStore {
  const store = createMobilePrefsStore(null);
  if (initial) void store.update(initial);
  return store;
}
