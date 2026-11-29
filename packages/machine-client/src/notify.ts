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
