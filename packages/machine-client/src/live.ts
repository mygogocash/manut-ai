/// The Your Mac tab's backend where the page runs on the API's own origin: the relay there, the vault in this origin's
/// IndexedDB, and the browser's passkeys. The API's tests build the same backend with a socket into workerd, a vault in
/// memory and a stand-in passkey (apps/api/test/remote-phone.test.ts), so the code they drive is this code.
import { pairWithMac } from "./pair";
import type { NativePush, PhonePush } from "./notify";
import type { Passkeys } from "./passkeys";
import { type PhoneConnect, type Timers, systemTimers } from "./relay";
import type { MacBackend } from "./remote";
import { openSession } from "./session";
import type { PhoneVault } from "./vault";

export interface LiveParams {
  /// This page's origin, whose relay is dialled and whose host the passkey is made for.
  readonly origin: string;
  readonly connect: PhoneConnect;
  readonly vault: PhoneVault;
  readonly passkeys: Passkeys;
  /// Whether the relay is switched on: the API's public health answer (`relay: "on" | "off"`).
  relay(): Promise<"on" | "off" | "unknown">;
  /// The push key the API offers (item 78d), and the browser's notifications, when there are both.
  pushKey?(): Promise<string | null>;
  readonly push?: PhonePush;
  /// Whether the relay pushes to the iPhone app (item 241, the health answer's `apns`), and the app's own notifications,
  /// which item 240's app gives.
  readonly apns?: () => Promise<boolean>;
  readonly nativePush?: NativePush;
  /// This phone's name for the Mac's list, and the passkey's name in the phone's passwords.
  readonly name: string;
  readonly label: string;
  readonly now?: () => number;
  readonly timers?: Timers;
  /// What a Mac says, inside the channel, of its local-network door (item 108j): the desktop keeps it for the next connect.
  /// The browser page gives none.
  readonly onLocalRoad?: (hostId: string, value: unknown) => void;
}

export function liveBackend(params: LiveParams): MacBackend {
  const now = params.now ?? (() => Date.now());
  const timers = params.timers ?? systemTimers;
  const rpId = new URL(params.origin).hostname;
  return {
    relay: params.relay,
    ...(params.pushKey ? { pushKey: params.pushKey } : {}),
    ...(params.push ? { push: params.push } : {}),
    ...(params.apns ? { apns: params.apns } : {}),
    ...(params.nativePush ? { nativePush: params.nativePush } : {}),
    vault: params.vault,
    passkeys: params.passkeys,
    now,
    timers,
    pair: (text, onStep) =>
      pairWithMac(
        { origin: params.origin, rpId, connect: params.connect, vault: params.vault, passkeys: params.passkeys, name: params.name, label: params.label, now, timers },
        text,
        onStep,
      ),
    connect: async (mac) => {
      const onLocalRoad = params.onLocalRoad;
      const opened = await openSession({ origin: params.origin, connect: params.connect, timers, ...(onLocalRoad ? { onLocalRoad: (value) => onLocalRoad(mac.hostId, value) } : {}) }, mac);
      return opened.ok ? { ok: true, link: opened.session } : opened;
    },
  };
}

/// What the API's public health answer on this origin says for the Your Mac tab: the relay's switch, the push key a
/// phone subscribes with (item 78d), offered only while the relay is on and its key is set, and whether the relay pushes
/// to the iPhone app (item 241). Anything unreadable is unknown, which the tab treats as off, and no key and no push.
export type Health = { readonly relay: "on" | "off" | "unknown"; readonly webPush: string | null; readonly apns: boolean };

export async function healthOf(origin: string, fetcher: typeof fetch = fetch): Promise<Health> {
  try {
    const response = await fetcher(`${origin}/v1/health`, { headers: { accept: "application/json" }, cache: "no-store" });
    if (!response.ok) return { relay: "unknown", webPush: null, apns: false };
    const body = (await response.json()) as { relay?: unknown; webPush?: unknown; apns?: unknown };
    const relay = body.relay === "on" || body.relay === "off" ? body.relay : "unknown";
    // An uncompressed P-256 point, base64url: 65 bytes are 87 characters.
    const webPush = relay === "on" && typeof body.webPush === "string" && /^[A-Za-z0-9_-]{87}$/.test(body.webPush) ? body.webPush : null;
    return { relay, webPush, apns: relay === "on" && body.apns === "on" };
  } catch {
    return { relay: "unknown", webPush: null, apns: false };
  }
}
