// What the app runs on (item 240): the live backend for a real Mac, and Practice mode's pretend Mac. Both are the shared
// client the web app's Your Mac pages use (`@manut/machine-client`), with the app's own parts in place of the
// browser's: the Keychain vault (keychain.ts), the passkey seam until item 243 (passkeys.ts), Apple's notifications and
// the Live Activity from the push plugin (nativePush.ts, items 241 and 242), and the app's floor under every
// session (grantFloor.ts): Work at most, never Terminal or Manage.
import { browserConnect, healthOf, liveBackend, phoneName, type MacBackend, type NativePush, type PhoneConnect } from "@manut/machine-client";
import type { CloudTransport, OfflineStore } from "@manut/mobile-ui";
import { practiceBackend, type PracticeBackend } from "../../web/src/app/mac/practice";
import { PHONE_MOST, grantFloor } from "./grantFloor";
import { phoneApi, phoneTransport, type PhoneApi } from "./api";
import { phoneOffline } from "./offline";
import { keychainVault, nativeKeychain, type KeychainItem, type VaultRefusal } from "./keychain";
import { nativePush } from "./nativePush";
import { noPasskeysYet } from "./passkeys";

/** The API the app was built for (`VITE_API_ORIGIN`), when it is one the app's content policy lets it reach: https,
 *  manut.xyz or a name under it, the default port, and nothing but the origin. Anything else is no API, and the app
 *  shows practice only, as the web app does with none. */
export function apiOriginOf(text: string | undefined): string | null {
  if (!text?.trim()) return null;
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return null;
  }
  const ours = url.hostname === "manut.xyz" || url.hostname.endsWith(".manut.xyz");
  if (url.protocol !== "https:" || !ours || url.port !== "" || url.username || url.password) return null;
  if (url.pathname !== "/" || url.search || url.hash) return null;
  return url.origin;
}

/** The name this phone pairs by, in the Mac's list of devices: the kind of device and the app ("iPhone, Manut AI app").
 *  Never the desktop's name, which a Mac reads as a paired desktop (`DESKTOP_NAME`). */
export function appName(userAgent: string): string {
  return `${phoneName(userAgent).split(",")[0] ?? "Phone"}, Manut AI app`;
}

/** What the vault said last, for the app's frame: how many Macs it keeps, and why it could not be read. */
export interface VaultState {
  readonly machines: number | null;
  readonly refusal: VaultRefusal | null;
}

/** The vault's last word, kept where the app's frame can watch it (`useSyncExternalStore`). */
export class VaultWatch {
  #state: VaultState = { machines: null, refusal: null };
  readonly #listeners = new Set<() => void>();
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  readonly get = (): VaultState => this.#state;
  #set(state: VaultState): void {
    this.#state = state;
    for (const listener of this.#listeners) listener();
  }
  machines(count: number): void {
    this.#set({ machines: count, refusal: null });
  }
  refused(refusal: VaultRefusal): void {
    this.#set({ machines: null, refusal });
  }
  /** Before the frame asks again: the last refusal is no longer the news. */
  retry(): void {
    this.#set({ machines: null, refusal: null });
  }
}

export interface PhoneSetup {
  /** The real Mac's backend, or null when the app was built with no API to reach. */
  readonly live: MacBackend | null;
  /** The way to Manut AI's cloud through the API plugin (item 341c), or null when the app was built with no API. Practice
   *  never uses it. */
  readonly cloud: CloudTransport | null;
  /** The sealed offline copy through the offline plugin (item 345), off until the person turns it on; null with no API,
   *  since a copy is kept only of what the cloud gave a signed-in person. Practice never uses it. */
  readonly offline: OfflineStore | null;
  /** A new pretend Mac, forgotten when practice ends. */
  practice(): { backend: MacBackend; practice: PracticeBackend };
}

export function phoneSetup(options: {
  apiOrigin: string | undefined;
  /** The passkey's name in the phone's passwords (the pages' `passkeyName`). */
  label: string;
  /** The Face ID sheet's words. */
  reason: string;
  userAgent: string;
  watch: VaultWatch;
  /** The Keychain item, the relay's socket and push: the plugins and the web view's own, except in tests. */
  keychain?: KeychainItem;
  connect?: PhoneConnect;
  push?: NativePush;
  /** The API plugin, except in tests. */
  api?: PhoneApi;
  /** The offline plugin, except in tests. */
  offline?: OfflineStore;
}): PhoneSetup {
  const origin = apiOriginOf(options.apiOrigin);
  const watch = options.watch;
  const practice = () => {
    // The pretend Mac gives this phone the most the app does (Work, without Terminal or Manage), so practice shows the full
    // composer: starting a chat and sending to one (item 342). A real Mac gives what its owner chose.
    const pretend = practiceBackend({ relay: "on", grant: PHONE_MOST });
    // Practice shows what the app does, with a pretend Mac that no push can reach: its switch for the browser's
    // notifications, which the app's web view does not have, is left out, and the app's own (`nativePush`) belongs to a
    // real Mac only.
    const { push: _push, pushKey: _pushKey, ...asTheAppIs } = pretend;
    return { backend: grantFloor(asTheAppIs), practice: pretend };
  };
  if (!origin) return { live: null, cloud: null, offline: null, practice };
  const vault = keychainVault(options.keychain ?? nativeKeychain(), {
    reason: options.reason,
    onRefused: (refusal) => watch.refused(refusal),
    onMachines: (count) => watch.machines(count),
  });
  const live = liveBackend({
    origin,
    connect: options.connect ?? browserConnect,
    vault,
    passkeys: noPasskeysYet(),
    // The relay's switch is the API's public health answer, as the web app reads it. The API answers it without CORS for
    // the app's own origin yet, so here it reads as unknown until item 243 (apps/phone/README.md); before then no phone
    // can pair, so nothing waits on it.
    relay: async () => (await healthOf(origin)).relay,
    // Whether the relay pushes to the app (item 241), from the same answer; the switch is offered only then. Until item
    // 243 lets the app read that answer it reads as off, so the plugin's switch waits with the relay's.
    apns: async () => (await healthOf(origin)).apns,
    nativePush: options.push ?? nativePush(),
    name: appName(options.userAgent),
    label: options.label,
  });
  return { live: grantFloor(live), cloud: phoneTransport(options.api ?? phoneApi()), offline: options.offline ?? phoneOffline(), practice };
}
