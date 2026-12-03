import type { ApnsTarget } from "@manut/remote-channel";

/// What the client needs of push, so the shared client does not depend on a browser (item 78d, docs/remote-access.md,
/// "Push"). The browser page's notifications and Web Push (`browserPush`, apps/web/src/app/mac/notify.ts) are the one
/// implementation; the desktop app has none and offers no switch. The push address goes to the Mac inside the encrypted
/// channel (remote.ts, `notify`), never to the API in the clear.
export type SubscribeResult = { readonly ok: true; readonly endpoint: string } | { readonly ok: false; readonly why: "denied" | "failed" };

export interface PhonePush {
  /// Whether this browser can be told at all: a service worker, the Push API and notifications.
  supported(): boolean;
  /// The push address of this app's subscription now, or null when there is none.
  current(): Promise<string | null>;
  /// Asks for permission (call it straight from a tap) and subscribes with the API's push key.
  subscribe(key: string): Promise<SubscribeResult>;
  /// Ends this app's subscription, so its push address no longer reaches this phone.
  unsubscribe(): Promise<void>;
}

export type RegisterResult = { readonly ok: true; readonly target: ApnsTarget } | { readonly ok: false; readonly why: "denied" | "failed" };

/// The iPhone app's own notifications (item 241, docs/remote-access.md, "Push to the iPhone app"), which item 240's app
/// gives from its Swift side: it asks iOS for permission, registers with Apple, and hands over the device token with the
/// environment the app was signed for. The client sends both to the Mac inside the channel (remote.ts, `notify` with
/// `apns`), never to the API, and the Mac hands them to the relay. No key: the relay signs its own requests to Apple.
/// Where the app gives this, it is used in place of the browser's push, which the app's web view does not have.
export interface NativePush {
  /// The device token this app holds now, with its environment, or null while notifications are off.
  current(): Promise<ApnsTarget | null>;
  /// Asks for permission (call it straight from a tap) and registers with Apple.
  register(): Promise<RegisterResult>;
  /// Unregisters, so the token no longer reaches this phone.
  unregister(): Promise<void>;
}
