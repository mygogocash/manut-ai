// Which update channel this Mac follows (item 111, owner 27 Nov 2026; opt-in Alpha, item 111f, owner 4 Dec 2026): Stable,
// the releases the owner publishes, or Alpha, early builds of the alpha branch made each night it changed. The person sees
// "Alpha"; the name kept here and in storage is still `nightly`, the name of the workflow, its feed and its key, so a
// choice saved before 111f still reads the same. The choice is kept on this Mac in the page's storage and read at every
// check, so changing it needs no restart. It is off until the person turns it on and confirms (Settings.slot.tsx).
//
// Alpha's files are signed with a key of their own. A build offers Alpha only when it was made holding that key's public
// half (`NIGHTLY_UPDATER_PUBKEY`, read at build time in vite.config.ts and, for the shell, in update_channel.rs). Without
// it the row offers Stable only, as since item 141c, and the shell refuses Alpha on its own.
//
// The page names a channel and never an address or a key: `@tauri-apps/plugin-updater` 2.14.1's `check` can take neither,
// so every check goes through the shell's `check_update_channel` (src-tauri/src/update_channel.rs), which maps the name
// to a feed and the one key that feed is signed with. The addresses are repeated here only to show and to test;
// update_channel.rs is the one that acts on them, and a test pins the two files together.
//
// The Mac App Store edition has no channel: the store updates it (updater.ts `updateHost`), and Settings does not show the
// row there.

export type UpdateChannel = "stable" | "nightly";
export const UPDATE_CHANNELS: readonly UpdateChannel[] = ["stable", "nightly"];

declare const __MANUT_NIGHTLY__: boolean | undefined;
declare const __MANUT_ALPHA_KEY__: boolean | undefined;
const BUILT_FOR_NIGHTLY = typeof __MANUT_NIGHTLY__ === "boolean" && __MANUT_NIGHTLY__;
const BUILT_WITH_ALPHA_KEY = typeof __MANUT_ALPHA_KEY__ === "boolean" && __MANUT_ALPHA_KEY__;

const devStandIn = (name: "__manutNightly" | "__manutAlphaKey") =>
  import.meta.env.DEV && (globalThis as Record<string, unknown>)[name] === true;

/** This build is itself an Alpha build: the nightly workflow's version marker becomes this flag in vite.config.ts. The
 *  stand-in is only for dev and tests. It decides only the wording of going back to Stable. */
export function isNightlyBuild(): boolean {
  return BUILT_FOR_NIGHTLY || devStandIn("__manutNightly");
}

/** This build holds the alpha key, so it can verify Alpha's files and may offer Alpha. A packaged page cannot turn it on
 *  at runtime, and the shell checks its own copy of the key independently. */
export function holdsAlphaKey(): boolean {
  return BUILT_WITH_ALPHA_KEY || devStandIn("__manutAlphaKey");
}

/** Only a build holding the alpha key offers Alpha. */
export const availableChannels = (): readonly UpdateChannel[] => holdsAlphaKey() ? UPDATE_CHANNELS : ["stable"];

const KEY = "manut.update.channel";
/** Sent on `window` after the choice changes, so a watching button asks the new channel at once. */
export const CHANNEL_EVENT = "manut:update-channel";

/** The feed each channel reads. */
export const FEEDS: Record<UpdateChannel, string> = {
  stable: "https://github.com/mygogocash/manut-ai/releases/latest/download/latest.json",
  nightly: "https://github.com/mygogocash/manut-ai/releases/download/nightly/nightly.json",
};

/** A build without the alpha key ignores a kept Alpha. Anything but the exact word "nightly" also reads as Stable. */
export function parseChannel(raw: string | null | undefined): UpdateChannel {
  return holdsAlphaKey() && raw === "nightly" ? "nightly" : "stable";
}

/** What choosing `next` in the Settings row does. Alpha asks first, because it is the person's own opt-in and nothing turns
 *  it on by itself; Stable is set at once, since going back is always safe; choosing what is already on does nothing, so
 *  the confirm appears once per opt-in and never again while Alpha stays on. */
export function pickChannel(current: UpdateChannel, next: UpdateChannel): "ask" | "set" | "none" {
  if (next === current) return "none";
  return next === "nightly" ? "ask" : "set";
}

/** Whether the row says what going back to Stable means: only on an Alpha build, whose version is newer than the newest
 *  Stable release, so the updater waits for the next Stable release newer than it instead of going back a version. */
export const showsBackNote = (channel: UpdateChannel): boolean => holdsAlphaKey() && isNightlyBuild() && channel === "stable";

/** The feed a channel reads. */
export function feedFor(channel: UpdateChannel): string {
  return FEEDS[channel];
}

function read(): string | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** The channel this Mac follows (Stable until the person chooses Alpha). */
export const updateChannel = (): UpdateChannel => parseChannel(read());

/** Keep the choice on this Mac. Stable removes the key, so the default is the absence of a choice. */
export function setUpdateChannel(channel: UpdateChannel): void {
  try {
    if (parseChannel(channel) === "nightly") localStorage.setItem(KEY, "nightly");
    else localStorage.removeItem(KEY);
  } catch {
    /* no storage: the choice lasts only until the page closes, which is Stable */
  }
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") window.dispatchEvent(new Event(CHANNEL_EVENT));
}
