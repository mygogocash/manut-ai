/// A paired phone's push address (item 78d, docs/remote-access.md, "Push"): the endpoint of its Web Push subscription,
/// which the phone sends the Mac inside the channel and the Mac hands the relay, so the relay can wake the phone with a
/// push that carries nothing. The phone, the Mac and the relay check it by this one rule; the relay's own copy is
/// `apps/api/src/web-push.ts`, held to this list by its tests.
///
/// Only the three push services the browsers that can run the Your Mac tab subscribe with are taken, each by its exact
/// host: Apple's (Safari, and the installed app on an iPhone), Google's (Chrome) and Mozilla's (Firefox). An address
/// anywhere else is refused, so a phone, a Mac or anything that speaks for them cannot turn the relay into a client
/// that sends signed requests to a host of its choosing (docs/remote-access.md, "Attacks considered").

/// The push services' hosts. Apple's page for web push ("Sending web push notifications in web apps and browsers") asks
/// a server behind a firewall to allow `*.push.apple.com`; its subscriptions are on `web.push.apple.com`, the one host
/// taken here. Mozilla names `updates.push.services.mozilla.com` as its service's origin (its VAPID post, 23 Aug 2016),
/// and Chrome's subscriptions are on `fcm.googleapis.com`.
export const PUSH_HOSTS: readonly string[] = ["web.push.apple.com", "fcm.googleapis.com", "updates.push.services.mozilla.com"];

/// The longest push address taken, in characters. The services' addresses are a few hundred characters at most.
export const MAX_PUSH_ADDRESS = 2_048;

/// Whether `value` is a push address the relay may send to: an https URL on one of `PUSH_HOSTS` at the default port,
/// with a path, no user, no fragment, and already in the form the URL parser writes, so what is kept and compared is
/// exactly what is sent to.
export function pushAddressOk(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_PUSH_ADDRESS) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.href === value &&
    url.protocol === "https:" &&
    url.username === "" &&
    url.password === "" &&
    url.port === "" &&
    url.hash === "" &&
    url.pathname.length > 1 &&
    PUSH_HOSTS.includes(url.hostname)
  );
}

/// A paired iPhone app's APNs device token (item 241, docs/remote-access.md, "Push to the iPhone app"): the token Apple
/// gave the app (item 240) when it registered for notifications, which the phone sends the Mac inside the channel
/// (`notify` with `apns`) and the Mac hands the relay (`pushToken`), together with the APNs environment the app was
/// signed for: `sandbox` for a build run from Xcode, `production` for TestFlight and the App Store. A token belongs to one
/// environment, and the relay sends to that environment's own host, one of Apple's two. The phone, the Mac and the relay
/// check it by this one rule; the relay's own copy is `apps/api/src/apns.ts`, held to this one by its tests.

/// The APNs environments, each the name of one of Apple's two hosts.
export type ApnsEnvironment = "sandbox" | "production";
export const APNS_ENVIRONMENTS: readonly ApnsEnvironment[] = ["sandbox", "production"];

/// Where the relay wakes an iPhone app: its device token, and the environment that token belongs to. Since item 242 it
/// may carry the app's Live Activity tokens as well (docs/remote-access.md, "The Live Activity"): `start`, the token that
/// lets the relay start an activity (iOS 17.2 and later), and `activity`, the token of the activity running now; each
/// absent or null for none. They belong to the device token's environment and go wherever it goes.
export type ApnsTarget = {
  readonly token: string;
  readonly env: ApnsEnvironment;
  readonly start?: string | null;
  readonly activity?: string | null;
};

/// The shortest and longest device token taken, in hex characters. Apple's tokens are 32 bytes today and Apple asks
/// providers not to count on a fixed length, so up to 255 bytes are taken. Only lower-case hex, so what is kept and
/// compared is exactly what goes into the request's path.
export const MIN_APNS_TOKEN = 64;
export const MAX_APNS_TOKEN = 510;

/// Whether `value` is a device token the relay may send to: lower-case hex of 32 to 255 whole bytes.
export function apnsTokenOk(value: unknown): value is string {
  return typeof value === "string" && value.length >= MIN_APNS_TOKEN && value.length <= MAX_APNS_TOKEN &&
    value.length % 2 === 0 && /^[0-9a-f]+$/.test(value);
}

/// Whether `value` is a whole APNs target: a token `apnsTokenOk` takes, one of the two environments, and Live Activity
/// tokens that are absent, null, or taken by the same rule.
export function apnsTargetOk(value: unknown): value is ApnsTarget {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const { token, env, start, activity } = value as Record<string, unknown>;
  const live = (t: unknown) => t === undefined || t === null || apnsTokenOk(t);
  return apnsTokenOk(token) && APNS_ENVIRONMENTS.includes(env as ApnsEnvironment) && live(start) && live(activity);
}

/// The target as it is kept and handed on: the device token, its environment and the Live Activity tokens it has, and
/// nothing else, so a field a phone added never reaches the Mac's store or the relay.
export function apnsTargetOf(target: ApnsTarget): ApnsTarget {
  return {
    token: target.token,
    env: target.env,
    ...(target.start ? { start: target.start } : {}),
    ...(target.activity ? { activity: target.activity } : {}),
  };
}

/// Whether two APNs targets name the same tokens, a missing Live Activity token and a null one being the same.
export function sameApnsTarget(a: ApnsTarget, b: ApnsTarget): boolean {
  return a.token === b.token && a.env === b.env && (a.start ?? null) === (b.start ?? null) && (a.activity ?? null) === (b.activity ?? null);
}
