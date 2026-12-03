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
  /// The device token this app holds now, with its environment, or null while notifications are off. Since item 242 it
  /// carries the app's Live Activity tokens too (`start`, `activity`), where it has them.
  current(): Promise<ApnsTarget | null>;
  /// Asks for permission (call it straight from a tap) and registers with Apple.
  register(): Promise<RegisterResult>;
  /// Unregisters, so the token no longer reaches this phone, and ends the app's Live Activity.
  unregister(): Promise<void>;
  /// The Live Activity on the Lock Screen and in the Dynamic Island (item 242), where the app has it.
  readonly activity?: LiveActivity;
}

/// What a Live Activity shows (item 242): how many chats need the person and how many are working, nothing else.
export type ActivityCounts = { readonly needsYou: number; readonly working: number };

/// The iPhone app's Live Activity (item 242, docs/remote-access.md, "The Live Activity"), from the same Swift plugin as
/// `NativePush`. Its tokens ride in the target `current()` and `register()` give, so the Mac hears them in the same
/// `notify` and hands them to the relay, which starts, updates and ends the activity by push from the Mac's counts.
export interface LiveActivity {
  /// True where iOS lets the relay start the activity by push (iOS 17.2 and later); then the app never starts one.
  readonly pushToStart: boolean;
  /// Calls `listener` whenever the app's Live Activity tokens change (a started activity's token came, the push-to-start
  /// token changed, an activity ended), so the Mac hears them within the session. Returns what stops it.
  watch(listener: () => void): () => void;
  /// Where `pushToStart` is false (iOS 17.0 and 17.1): starts or updates the app's own activity with these counts, or
  /// ends it once both are zero. The client calls it only while the app is open with its switch on.
  show(counts: ActivityCounts): Promise<void>;
}
