// The desktop as a client of the person's machines (item 108e, docs/multi-machine.md, part 12): one `Machines`
// (packages/machine-client) for the whole app, built over this desktop's own vault (the keychain item, through the shell),
// its own passkey (the shell's key, behind macOS's own sheet) and the relay the page's content policy lets it reach. The
// browser page builds the same `Machines` over IndexedDB and the browser's passkeys.
//
// Nothing here listens on this desktop: a machine is reached over the roads that exist (the relay, and its Tailscale door
// when it has one), dialled out from this page. Nothing is dialled until there is a machine to reach: the app reads the
// keychain item at launch (`resumeMachines`) and builds the client only when it holds one, or when the person opens
// Settings › Machines to pair the first.
import { useSyncExternalStore } from "react";
import { type MacBackend, Machines, type PhoneConnect, browserConnect, liveBackend, preferenceStore, systemTimers, type Timers } from "@manut/machine-client";
import { changes } from "../lib/changes";
import { inTauri } from "../lib/tauri";
import { readRuntimeSetting } from "../runtime/setting";
import { healthProbe } from "../remote/fromShell";
import { type Keyring, keychainVault, shellKeyring } from "./keys";
import { shellPasskeys } from "./passkeys";

/** The name each machine lists this desktop by in its own Settings, as a phone's browser is "iPhone, Safari". */
export const DEVICE_NAME = "Mac, Manut AI";

export interface ClientEnv {
  /** The API's origin: the relay lives beside it and its host is the passkey's relying party. */
  readonly origin: string;
  readonly keyring: Keyring;
  /** This window is the desktop shell on a Mac, where the keychain and the key are. */
  readonly inShell: boolean;
  /** Whether the relay is on: the API's public health answer, read through the shell. */
  relay(): Promise<"on" | "off" | "unknown">;
  readonly connect?: PhoneConnect;
  readonly timers?: Timers;
  now?(): number;
}

/** The backend the shared client runs on in the desktop: the keychain vault, the shell's passkey, the page's socket. The
 *  shell's pairing window is open exactly while a pairing runs, so no key is made or machine kept outside one. */
export function desktopBackend(env: ClientEnv, names: { nameOf(credentialId: Uint8Array): string } = { nameOf: () => "" }): MacBackend {
  const vault = keychainVault(env.keyring);
  const passkeys = shellPasskeys(env.keyring, { origin: env.origin, available: env.inShell, nameOf: names.nameOf });
  const live = liveBackend({
    origin: env.origin,
    connect: env.connect ?? browserConnect,
    vault,
    passkeys,
    relay: env.relay,
    name: DEVICE_NAME,
    label: "Manut AI",
    ...(env.now ? { now: env.now } : {}),
    ...(env.timers ? { timers: env.timers } : {}),
  });
  return {
    ...live,
    ...(typeof localStorage === "undefined" ? {} : { preferences: preferenceStore(localStorage) }),
    pair: async (text, onStep) => {
      await env.keyring.setPairing(true);
      try {
        return await live.pair(text, onStep);
      } finally {
        await env.keyring.setPairing(false).catch(() => undefined);
      }
    },
  };
}

/** Why the client is not there: Practice mode has no API to reach the relay of, and only the desktop app has the keychain. */
export type Unavailable = "practice" | "window";

/** What this window can do about machines now: the environment, or why there is none. */
export function clientEnv(): ClientEnv | Unavailable {
  const setting = readRuntimeSetting();
  if (setting.mode !== "connected") return "practice";
  if (!inTauri()) return "window";
  return { origin: setting.origin, keyring: shellKeyring(), inShell: true, relay: healthProbe(setting.origin) };
}

let machines: Machines | null = null;
let version = 0;
const listeners = changes();
let unsubscribe: (() => void) | null = null;
let stopFollowing: (() => void) | null = null;

/** New pairings inherit the window's state too, so hidden windows do not poll and offline windows do not reconnect. */
function followWindow(client: Machines): () => void {
  if (typeof document === "undefined" || typeof window === "undefined" || !window.addEventListener) return () => {};
  const visible = () => document.visibilityState !== "hidden";
  const online = () => navigator.onLine !== false;
  const seen = new WeakSet();
  const syncNew = () => {
    for (const remote of [...client.entries.map((e) => e.remote), client.current]) {
      if (!remote || seen.has(remote)) continue;
      seen.add(remote);
      remote.setVisible(visible());
      if (!online()) remote.setOnline(false);
    }
  };
  const onVisible = () => client.setVisible(visible());
  const onOnline = () => client.setOnline(online());
  const off = client.subscribe(syncNew);
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("online", onOnline);
  window.addEventListener("offline", onOnline);
  syncNew();
  return () => {
    off();
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("online", onOnline);
    window.removeEventListener("offline", onOnline);
  };
}

/** The app's `Machines`, built and started the first time it is asked for with an environment; null with none. */
export function machinesClient(env: ClientEnv | Unavailable = clientEnv(), backend?: MacBackend): Machines | null {
  if (machines) return machines;
  if (typeof env === "string") return null;
  const made = new Machines(backend ?? desktopBackend(env, { nameOf: (id) => nameByCredential(id) }));
  machines = made;
  stopFollowing = followWindow(made);
  unsubscribe = made.subscribe(() => {
    version += 1;
    listeners.emit();
  });
  void made.start();
  return made;
}

/** The name of the machine a credential belongs to, from what each machine last said of itself: "" before it did. */
function nameByCredential(credentialId: Uint8Array): string {
  if (!machines) return "";
  const text = [...credentialId].join(",");
  for (const entry of machines.entries) {
    const view = entry.remote.view;
    const own = entry.remote.credentialId;
    if (view.phase === "paired" && view.machine && own && [...own].join(",") === text) return view.machine.status.name;
  }
  return "";
}

/** At launch: reads the keychain item and builds the client only when it holds a machine, so a desktop with none dials
 *  nothing and asks the API nothing. */
export async function resumeMachines(env: ClientEnv | Unavailable = clientEnv()): Promise<void> {
  if (typeof env === "string" || machines) return;
  const doc = await env.keyring.read().catch(() => null);
  if (doc && doc.machines.length > 0) machinesClient(env);
}

/** For tests: let go of the app's client. */
export function resetMachinesForTests(): void {
  stopFollowing?.();
  stopFollowing = null;
  machines?.dispose();
  unsubscribe?.();
  unsubscribe = null;
  machines = null;
  version = 0;
}

function subscribe(listener: () => void): () => void {
  return listeners.subscribe(listener);
}

/** The Machines a view reads (null with none), and a number that changes whenever anything in them does, so a view that
 *  reads `entries` and each view of them draws again. */
export function useMachines(): Machines | null {
  useSyncExternalStore(subscribe, () => version, () => version);
  return machines;
}
