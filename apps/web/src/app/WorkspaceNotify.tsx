import { useEffect, useRef, useState } from "react";
import type { PilotApi, WebPushSubscription } from "../api";
import { fromBase64Url } from "@manut/remote-channel";
import { WORKER } from "./register";
import type { AppStrings } from "@manut/mobile-ui";

/// Workspace notifications (item 349; docs/pilot-api.md, "Workspace notifications"): the row on each workspace in the
/// app's Shops tab, where a person turns on or off being told, on this phone or computer, that something waits for them
/// in that workspace, with their quiet hours shown. The pushes say only that something waits and how many
/// (apps/api/src/workspace-push.ts); nothing is ever approved from one.
///
/// Turning it on asks the browser for permission straight from the tap (Safari asks only then), subscribes with the push
/// key the API offers, hands the subscription to the workspace under this browser's own session for it, and sets the
/// person's switch on. Turning it off sets the switch off and keeps the subscription, which the Your Mac tab may use too;
/// signing out forgets the registration on the server by itself. The row says plainly when the browser cannot, when the
/// API has no key yet, and when permission was refused.

/// The browser's push subscription, as this row needs it: whether pushes are possible here, and a subscription with its
/// keys for `key`. The real one is `browserSubscriber` below; tests pass their own.
export type Subscriber = {
  supported(): boolean;
  /// Whether the browser still holds a push subscription at all. The Your Mac tab's switch removes it when turned off,
  /// and the workspace's registration of its address then goes quiet without the server being told.
  held(): Promise<boolean>;
  subscribe(key: string): Promise<{ ok: true; web: WebPushSubscription } | { ok: false; why: "denied" | "failed" }>;
};

type Read = { on: boolean; quietHours: { start: string; end: string }; device: { web: boolean }; available: { webPush: string | null } };

/// The settings in an answer, read field by field, or null when it is not one.
function readOf(body: unknown): Read | null {
  if (body === null || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const quiet = b.quietHours as Record<string, unknown> | undefined;
  const device = b.device as Record<string, unknown> | undefined;
  const available = b.available as Record<string, unknown> | undefined;
  if (typeof b.on !== "boolean" || typeof quiet?.start !== "string" || typeof quiet.end !== "string" ||
      typeof device?.web !== "boolean" || !available || !(available.webPush === null || typeof available.webPush === "string")) {
    return null;
  }
  return { on: b.on, quietHours: { start: quiet.start, end: quiet.end }, device: { web: device.web },
    available: { webPush: available.webPush as string | null } };
}

type Note = "unsupported" | "unavailable" | "denied" | "failed" | null;

export function WorkspaceNotify({ s, api, shop, subscriber }: { s: AppStrings; api: PilotApi; shop: string; subscriber: Subscriber }) {
  const [read, setRead] = useState<Read | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  // Bumped by the retry action: the read depends on nothing else that changes when a connection comes back.
  const [attempt, setAttempt] = useState(0);
  const [held, setHeld] = useState(true);
  const heldByAction = useRef(false);

  useEffect(() => {
    let gone = false;
    // A retry starts the read over, so what an earlier action established no longer outranks it.
    heldByAction.current = false;
    api.webNotify(shop).then(
      (answer) => {
        if (gone) return;
        const settings = answer.status === 200 ? readOf(answer.body) : null;
        if (settings) {
          setRead(settings);
          setNote(null);
        } else setNote("failed");
      },
      () => {
        if (!gone) setNote("failed");
      },
    );
    subscriber.held().then(
      (yes) => {
        // A read that settles after the person's own subscribe describes the browser from before it, so it is dropped.
        if (!gone && !heldByAction.current) setHeld(yes);
      },
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [api, shop, subscriber, attempt]);

  const supported = subscriber.supported();
  const key = read?.available.webPush ?? null;
  // On here means the person's switch is on, this browser is registered and it still holds its subscription: any one alone
  // tells this browser nothing. A subscription the Your Mac tab removed reads as Off here, so the person can turn it on
  // again instead of waiting for pushes that cannot come.
  const on = read !== null && read.on && read.device.web && held;
  const shownNote: Note = note ?? (read && !supported ? "unsupported" : read && key === null ? "unavailable" : null);
  const usable = read !== null && supported && (key !== null || on);

  async function turn(next: boolean): Promise<void> {
    if (!read || busy) return;
    setNote(null);
    // First, before any await, so Safari takes the permission request as coming from the tap.
    const subscribing = next && key !== null ? subscriber.subscribe(key) : null;
    setBusy(true);
    try {
      if (subscribing) {
        const subscribed = await subscribing;
        if (!subscribed.ok) {
          setNote(subscribed.why);
          return;
        }
        // The browser holds the subscription whatever the registration answer is, and a late startup read must not undo it.
        heldByAction.current = true;
        setHeld(true);
        let after: Read | null = null;
        try {
          const registered = await api.webNotifyDevice(shop, subscribed.web);
          after = registered.status === 200 ? readOf(registered.body) : null;
        } catch {
          after = null;
        }
        if (!after) {
          // The server may have stored the device though the answer was lost: read it again so the row says what it holds.
          setNote("failed");
          await reconcile();
          return;
        }
        // Kept at once: with the person's switch already on, registering is what starts the pushes, so the row must say
        // so even if the write that follows fails.
        setRead(after);
      }
      try {
        const changed = await api.webNotifyPrefs(shop, next);
        const after = changed.status === 200 ? readOf(changed.body) : null;
        if (after) setRead(after);
        else {
          setNote("failed");
          await reconcile();
        }
      } catch {
        setNote("failed");
        await reconcile();
      }
    } catch {
      setNote("failed");
    } finally {
      setBusy(false);
    }
  }

  /// Reads the settings again after a write whose result is not known, so the row shows what the server holds.
  async function reconcile(): Promise<void> {
    try {
      const answer = await api.webNotify(shop);
      const settings = answer.status === 200 ? readOf(answer.body) : null;
      if (settings) setRead(settings);
    } catch {
      // Still unknown: the row keeps what it showed, with its note.
    }
  }

  const noteText = shownNote === null ? null : s.notify[shownNote];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, borderTop: "1px solid var(--line)", paddingTop: 10 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span className="grow" style={{ fontWeight: 600 }} id={`notify-${shop}`}>
          {s.notify.title}
        </span>
        {/* Only a switch that can be pressed is drawn: while the settings load, in a browser that cannot show notifications
            and on a deploy with no key yet, the row says why in words instead. */}
        {usable && (
          <button
            type="button"
            role="switch"
            className="btn"
            aria-labelledby={`notify-${shop}`}
            aria-checked={on}
            aria-busy={busy || undefined}
            disabled={busy}
            style={{ minHeight: 44, minWidth: 64 }}
            onClick={() => void turn(!on)}
          >
            {on ? s.notify.on : s.notify.off}
          </button>
        )}
      </div>
      {read === null && note === null ? (
        <p className="hint" style={{ margin: 0 }}>
          {s.notify.loading}
        </p>
      ) : (
        <>
          <p className="hint" style={{ margin: 0 }}>
            {s.notify.body}
          </p>
          {read && (
            <p className="hint" style={{ margin: 0 }}>
              {s.notify.quiet(read.quietHours.start, read.quietHours.end)}
            </p>
          )}
        </>
      )}
      {noteText && (
        <p className="hint" role="status" style={{ margin: 0 }}>
          {noteText}
        </p>
      )}
      {read === null && note === "failed" && (
        <button type="button" className="btn" style={{ minHeight: 44, alignSelf: "flex-start" }}
          onClick={() => {
            setNote(null);
            setAttempt((n) => n + 1);
          }}>
          {s.notify.retry}
        </button>
      )}
    </div>
  );
}

/// The browser's own subscriber: the app's service worker registration (`/app/`, register.ts) and its push manager, as
/// the Your Mac tab's (mac/notify.ts), answering the subscription's keys as well as its address. A subscription made with
/// another key (the API's key changed) cannot be reused and blocks a new one, so it goes first. On an iPhone the Push API
/// exists only in the app opened from the Home Screen (iOS 16.4 and later), so Safari's own tab reads as not supported.
export function browserSubscriber(): Subscriber {
  return {
    supported: () => typeof window !== "undefined" && typeof navigator !== "undefined" && "serviceWorker" in navigator &&
      "PushManager" in window && "Notification" in window,
    held: async () => {
      const found = await navigator.serviceWorker.getRegistration(WORKER.scope);
      return (await found?.pushManager.getSubscription()) != null;
    },
    subscribe: async (key) => {
      // First, before any await, so Safari takes it as coming from the tap.
      const permission = Notification.requestPermission();
      try {
        if ((await permission) !== "granted") return { ok: false, why: "denied" };
        const found = await navigator.serviceWorker.getRegistration(WORKER.scope);
        if (!found) return { ok: false, why: "failed" };
        const serverKey = fromBase64Url(key);
        let subscription = await found.pushManager.getSubscription();
        if (subscription && !sameKey(subscription.options.applicationServerKey, serverKey)) {
          await subscription.unsubscribe();
          subscription = null;
        }
        subscription ??= await found.pushManager.subscribe({ userVisibleOnly: true,
          applicationServerKey: serverKey as Uint8Array<ArrayBuffer> });
        const { keys } = subscription.toJSON();
        if (!keys?.p256dh || !keys.auth) return { ok: false, why: "failed" };
        return { ok: true, web: { endpoint: subscription.endpoint, p256dh: keys.p256dh, auth: keys.auth } };
      } catch {
        return { ok: false, why: "failed" };
      }
    },
  };
}

/// Whether two keys are the same bytes.
function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a || a.byteLength !== b.length) return false;
  const bytes = new Uint8Array(a);
  return bytes.every((byte, i) => byte === b[i]);
}
