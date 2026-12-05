import { pkcs8 } from "./apple-tokens";
import { base64url } from "./relay";

/// APNs for the relay (item 241, docs/remote-access.md, "Push to the iPhone app"; docs/ios-design.md, questions 4 and 5):
/// a push with no content that wakes the iPhone app (item 240) as Web Push wakes the Your Mac tab (web-push.ts), and the
/// pushes that start, update and end its Live Activity (item 242, live-activity.ts says when), which carry a status word
/// and two counts and nothing else.
///
/// - **Token-based connection** (Apple, "Establishing a token-based connection to APNs"). Each request carries
///   `authorization: bearer <JWT>`: a provider token signed with ES256 by the owner's APNs key (the `.p8` file's text,
///   Wrangler secret `APNS_KEY`), whose header names the key's 10-character id (`kid`, secret `APNS_KEY_ID`) and whose
///   claims are the 10-character Team ID (`iss`, secret `APNS_TEAM_ID`) and when it was signed (`iat`). Apple asks for a
///   new token no more often than every 20 minutes and no less often than every 60, and refuses one signed more than an
///   hour ago. One object signs every token for one key (apns-token-object.ts), so the relay's many objects never send
///   two tokens of one key side by side, and each token is handed out until it is 40 minutes old (`reuseToken`).
/// - **No content.** The alert says only "Your Mac needs you", the words of the web's notification
///   (apps/web/src/app/swPush.ts), with no count, no name and nothing a chat says. A newer one replaces one still waiting
///   (`apns-collapse-id`), and one not delivered within an hour is dropped (`apns-expiration`).
/// - **Two fixed hosts.** A device token belongs to one APNs environment, which the phone names with it: `sandbox` for a
///   build run from Xcode, `production` for TestFlight and the App Store. Each request goes to that environment's own
///   host, `api.sandbox.push.apple.com` or `api.push.apple.com`, and nowhere else, so the bearer token never reaches a
///   host that a setting or a message could name.
/// - **Off until the owner turns it on.** Nothing is sent until `APNS_ENABLED` is exactly "1", the key, its id and the
///   team id are set and readable, and `APNS_TOPIC` names the app's bundle id.
///
/// HTTP/2 (docs/decisions/241-iphone-push.md, the spike): APNs speaks HTTP/2 alone. On Cloudflare's edge a Worker's
/// `fetch` reaches it, since the proxy speaks HTTP/2 to Apple (GoSpark's spike B0: 62 real APNs answers), while local
/// workerd speaks HTTP/1.1 only and cannot. So the tests stand in for Apple on the global fetch, and a first real push
/// needs a deployed Worker. Nothing here logs a key, a provider token or a device token.

/// The APNs environments, as `@manut/remote-channel`'s `ApnsEnvironment` (packages/remote-channel/src/push.ts).
export type ApnsEnvironment = "sandbox" | "production";

/// Apple's two hosts, by environment ("Sending notification requests to APNs").
export const APNS_ORIGINS: Readonly<Record<ApnsEnvironment, string>> = {
  sandbox: "https://api.sandbox.push.apple.com",
  production: "https://api.push.apple.com",
};

/// A device token's shortest and longest form, in hex characters, as `@manut/remote-channel`'s `MIN_APNS_TOKEN` and
/// `MAX_APNS_TOKEN`, whose rule the relay's tests hold this copy to.
export const MIN_APNS_TOKEN = 64;
export const MAX_APNS_TOKEN = 510;

/// Whether `value` is a device token the relay may send to: lower-case hex of 32 to 255 whole bytes. Hex alone, so a
/// token cannot change the request's path.
export function apnsDeviceToken(value: unknown): value is string {
  return typeof value === "string" && value.length >= MIN_APNS_TOKEN && value.length <= MAX_APNS_TOKEN &&
    value.length % 2 === 0 && /^[0-9a-f]+$/.test(value);
}

export function apnsEnvironment(value: unknown): value is ApnsEnvironment {
  return value === "sandbox" || value === "production";
}

export type ApnsBindings = {
  /// The switch: only exactly "1" sends anything.
  APNS_ENABLED?: string;
  /// Wrangler secrets: the APNs key's `.p8` text (or its body alone in base64), its 10-character id, and the Team ID.
  APNS_KEY?: string;
  APNS_KEY_ID?: string;
  APNS_TEAM_ID?: string;
  /// The iPhone app's bundle id, every alert's `apns-topic`.
  APNS_TOPIC?: string;
  /// The provider tokens' one signer (apns-token-object.ts).
  APNS_TOKEN?: DurableObjectNamespace;
};

/// What signs provider tokens: the key's PKCS #8 body, its id and the team's.
export type ApnsSigner = { readonly keyId: string; readonly teamId: string; readonly key: Uint8Array };

/// What the relay needs to send: whose object signs (by the key's id), and the topic.
export type ApnsConfig = { readonly keyId: string; readonly topic: string };

/// A key id and a Team ID: ten upper-case letters and digits, as apple-tokens.ts reads the Sign in with Apple ones.
const ID_SHAPE = /^[A-Z0-9]{10}$/;
/// A bundle id: two or more dot-separated parts of letters, digits and hyphens.
const TOPIC_SHAPE = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const MAX_TOPIC = 155;

/// How every P-256 private key in PKCS #8 goes on after its outer length: version 0, then the algorithm, an EC public key
/// on the curve prime256v1. Apple's `.p8` files are such keys.
const P256_PKCS8 = [0x02, 0x01, 0x00, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a, 0x86, 0x48,
  0xce, 0x3d, 0x03, 0x01, 0x07];

/// Whether `bytes` are one whole P-256 key in PKCS #8, read without importing it, so the health answer, which says
/// whether pushes can go, stays cheap and does not say "on" for any base64 at all.
function p256Key(bytes: Uint8Array): boolean {
  if (bytes[0] !== 0x30) return false;
  const long = bytes[1] === 0x81;
  const length = long ? bytes[2] : bytes[1];
  const start = long ? 3 : 2;
  if (length === undefined || (!long && length > 0x7f) || bytes.length !== start + length) return false;
  return P256_PKCS8.every((byte, i) => bytes[start + i] === byte);
}

/// The key, its id and the team id, or null while any is missing or unreadable.
export function apnsSigner(env: ApnsBindings): ApnsSigner | null {
  const keyId = env.APNS_KEY_ID?.trim() ?? "";
  const teamId = env.APNS_TEAM_ID?.trim() ?? "";
  const text = env.APNS_KEY?.trim() ?? "";
  const key = text ? pkcs8(text) : null;
  if (!ID_SHAPE.test(keyId) || !ID_SHAPE.test(teamId) || key === null || !p256Key(key)) return null;
  return { keyId, teamId, key };
}

/// The relay's APNs settings, or null while pushes to the iPhone app are off: the switch is not "1", the token object is
/// not bound, or the key or the topic is missing or unreadable. Null sends nothing, and the health answer says
/// `apns: "off"`, so the app does not offer its switch.
export function apnsConfig(env: ApnsBindings): ApnsConfig | null {
  if (env.APNS_ENABLED !== "1" || !env.APNS_TOKEN) return null;
  const signer = apnsSigner(env);
  const topic = env.APNS_TOPIC?.trim() ?? "";
  if (signer === null || topic.length > MAX_TOPIC || !TOPIC_SHAPE.test(topic)) return null;
  return { keyId: signer.keyId, topic };
}

/// How old a provider token may be when it is handed out: 40 minutes, in the middle of Apple's 20 to 60, which leaves
/// room for clocks that differ and for pushes already on their way, so no token older than an hour is ever sent
/// (GoSpark's spike B0, its rule 3).
export const RENEW_AFTER_SECONDS = 40 * 60;

/// The provider token the signing object holds, and what it was signed with. `publicKey` is the key's public half (its
/// `x`), which tells a new `.p8` under the same key id from the old one and is no secret.
export type HeldToken = { jwt: string; iat: number; keyId: string; teamId: string; publicKey: string };

/// Whether the token held may be handed out at `now`: signed by this very key for this team, and less than
/// RENEW_AFTER_SECONDS ago. Otherwise a new one is signed.
export function reuseToken(held: HeldToken | undefined, signer: { keyId: string; teamId: string; publicKey: string }, now: number): boolean {
  return held !== undefined && held.keyId === signer.keyId && held.teamId === signer.teamId &&
    held.publicKey === signer.publicKey && now - held.iat < RENEW_AFTER_SECONDS;
}

/// The key's public half, as its JWK `x`, or null when the key cannot be read.
export async function signerPublicKey(signer: ApnsSigner): Promise<string | null> {
  try {
    const key = await crypto.subtle.importKey("pkcs8", signer.key, { name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
    const { x } = (await crypto.subtle.exportKey("jwk", key)) as JsonWebKey;
    return typeof x === "string" && x.length > 0 ? x : null;
  } catch {
    return null;
  }
}

/// A provider token as Apple describes it: header `alg` ES256 and `kid`, claims `iss` and `iat`, and the signature.
/// WebCrypto's ECDSA signature is already the raw 64-byte `r || s` a JWS ES256 signature is, so nothing is unwrapped
/// (as web-push.ts and apple-tokens.ts sign). Null when the key cannot sign.
export async function signProviderToken(signer: ApnsSigner, iat: number): Promise<string | null> {
  try {
    const key = await crypto.subtle.importKey("pkcs8", signer.key, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    const encoder = new TextEncoder();
    const head = base64url(encoder.encode(JSON.stringify({ alg: "ES256", kid: signer.keyId })));
    const claims = base64url(encoder.encode(JSON.stringify({ iss: signer.teamId, iat })));
    const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, encoder.encode(`${head}.${claims}`));
    return `${head}.${claims}.${base64url(signature)}`;
  } catch {
    return null;
  }
}

/// The provider token for the key `keyId` names, from that key's own signing object, or null when none could be had.
export async function providerToken(env: ApnsBindings, keyId: string): Promise<string | null> {
  const namespace = env.APNS_TOKEN;
  if (!namespace) return null;
  try {
    const response = await namespace.get(namespace.idFromName(`apns:${keyId}`)).fetch("https://apns-token/token", { method: "POST" });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const { jwt } = (await response.json()) as { jwt?: unknown };
    return typeof jwt === "string" && jwt.length > 0 ? jwt : null;
  } catch {
    return null;
  }
}

/// One request to APNs: where, with which headers, and its JSON body.
export type ApnsRequest = { readonly url: string; readonly headers: Readonly<Record<string, string>>; readonly body: string };

/// A device token and the environment it belongs to.
export type ApnsTarget = { readonly token: string; readonly env: ApnsEnvironment };

/// What the iPhone app shows, the web's own words (apps/web/src/app/swPush.ts, `PUSH_TITLE`), which the relay's tests
/// hold equal.
export const APNS_ALERT_TITLE = "Your Mac needs you";
/// How long an alert waits at APNs for a phone that is off, as Web Push's TTL: after an hour it is no longer news.
const ALERT_EXPIRATION_SECONDS = 3_600;
/// The coalescing key, as Web Push's topic: a newer alert replaces one the phone still shows, so it hears once.
const ALERT_COLLAPSE_ID = "manut-mac";
const SEND_TIMEOUT_MS = 10_000;

function requestTo(target: ApnsTarget, headers: Record<string, string>, body: unknown): ApnsRequest {
  return {
    url: `${APNS_ORIGINS[target.env]}/3/device/${target.token}`,
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

/// The alert that wakes the iPhone app: a title and the default sound, nothing else. `now` is in Unix seconds.
export function alertRequest(config: ApnsConfig, target: ApnsTarget, bearer: string, now: number): ApnsRequest {
  return requestTo(target, {
    authorization: `bearer ${bearer}`,
    "apns-push-type": "alert",
    "apns-topic": config.topic,
    "apns-priority": "10",
    "apns-expiration": String(now + ALERT_EXPIRATION_SECONDS),
    "apns-collapse-id": ALERT_COLLAPSE_ID,
  }, { aps: { alert: { title: APNS_ALERT_TITLE }, sound: "default" } });
}

/// The workspace's alert (item 349, workspace-push.ts): one fixed title and one of two fixed sentences, with the only
/// variable part a count, as localization keys the app's `Localizable.strings` turns into the phone's language. Each key
/// is the English sentence itself, as the Live Activity's start alert keys are (below), so a phone without the strings shows English. No name, no
/// words of a message, no amount, and nothing an action could be taken from: `manut.open` only says which screen of the
/// app opens on a tap, the waiting asks (`needs`), where every ask is read whole before anything is decided.
export const WORKSPACE_ALERT_TITLE = "Manut AI needs you";
export const WORKSPACE_ALERT_ONE = "One new thing waits for you";
export const WORKSPACE_ALERT_MANY = "%@ new things wait for you";
/// The workspace's own coalescing key, so its alert and the relay's ("manut-mac") never replace each other.
export const WORKSPACE_COLLAPSE_ID = "manut-workspace";

/// The workspace's alert to one device token, for `count` new things (1 to 99; the caller caps it).
export function workspaceAlertRequest(config: ApnsConfig, target: ApnsTarget, bearer: string, now: number, count: number):
  ApnsRequest {
  const n = Math.max(1, Math.min(99, Math.trunc(count)));
  const alert = n === 1
    ? { "title-loc-key": WORKSPACE_ALERT_TITLE, "loc-key": WORKSPACE_ALERT_ONE }
    : { "title-loc-key": WORKSPACE_ALERT_TITLE, "loc-key": WORKSPACE_ALERT_MANY, "loc-args": [String(n)] };
  return requestTo(target, {
    authorization: `bearer ${bearer}`,
    "apns-push-type": "alert",
    "apns-topic": config.topic,
    "apns-priority": "10",
    "apns-expiration": String(now + ALERT_EXPIRATION_SECONDS),
    "apns-collapse-id": WORKSPACE_COLLAPSE_ID,
  }, { aps: { alert, sound: "default", "thread-id": WORKSPACE_COLLAPSE_ID }, manut: { v: 1, open: "needs" } });
}

/// What a Live Activity may show (item 242; docs/ios-design.md, question 5, as the owner settled it on 3 Dec 2026): one
/// status word and two counts, nothing a chat says.
export const ACTIVITY_STATUSES = ["needs_you", "working", "done"] as const;
export type ActivityStatus = (typeof ACTIVITY_STATUSES)[number];
export type ActivityContent = { readonly status: ActivityStatus; readonly needsYou: number; readonly working: number };
/// The highest count a push carries. The Mac sends no more (apps/desktop/src/remote/live.ts), and the widget shows
/// "999" at most.
export const MAX_ACTIVITY_COUNT = 999;
/// How long an update stays current before iOS shows it as out of date: the Mac sends its counts again every ten minutes
/// while work goes on (apps/desktop/src/remote/live.ts), so an activity it could no longer follow, a Mac that slept or
/// lost its network, says so within a quarter of an hour instead of claiming to be live.
export const ACTIVITY_STALE_SECONDS = 15 * 60;
/// How long an ended activity stays on the Lock Screen: 20 minutes, GoSpark's `dismissAfter`, within the 15 to 30 the
/// Human Interface Guidelines suggest.
export const ACTIVITY_DISMISS_SECONDS = 20 * 60;

/// The Swift type the app declares its activity with (`ManutActivityAttributes`, apps/phone/src-tauri/live): a push that
/// starts an activity names it (`attributes-type`), and its attributes are empty, so a start carries nothing an update
/// does not.
export const ACTIVITY_ATTRIBUTES_TYPE = "ManutActivityAttributes";

/// The alert a push-to-start must carry (Apple: "Include an alert in the JSON payload", so an activity never appears
/// unannounced): a title only, one of two fixed keys, which the app's `Localizable.strings` turns into the phone's
/// language (apps/phone/src-tauri/gen/apple/manut-phone_iOS/<language>.lproj). Each key is the English sentence itself,
/// so a phone without the strings shows English. No sound: the alert that says "Your Mac needs you" already sounds, and
/// a start that sounded too would ring twice for one ask.
export const LIVE_ALERT_KEYS: Readonly<Record<Exclude<ActivityStatus, "done">, string>> = {
  needs_you: "Manut needs you",
  working: "Manut is working",
};

/// What a Live Activity push does: `start` a new one with the push-to-start token (iOS 17.2 and later), or `update` or
/// `end` the one an activity token names.
export type LiveEvent = "start" | "update" | "end";

/// The times a Live Activity push carries, in Unix seconds, when the caller sets them (live-activity.ts sets them from
/// the activity's eight hours): when iOS shows it as out of date (`stale-date`), when APNs stops trying to deliver it
/// (`apns-expiration`), and for an end, when it leaves the Lock Screen (`dismissal-date`, at once when in the past).
export type LiveTimes = { readonly staleAt?: number; readonly expireAt?: number; readonly dismissAt?: number };

/// A Live Activity push (Apple, "Starting and updating Live Activities with ActivityKit push notifications"): push type
/// `liveactivity`, the topic with `.push-type.liveactivity` added, and a `content-state` of the status word and the counts
/// alone, rebuilt here so nothing else can ride along. Its `timestamp` is the relay's own `now`, never a caller's, since a
/// time far ahead would freeze the activity. Every push carries a `stale-date` (15 minutes on unless `times` says
/// sooner), and an end a `dismissal-date` (20 minutes on unless `times` says otherwise). A start adds what Apple asks of
/// one: the attributes' type with empty attributes, `input-push-token` so that iOS 18 gives the new activity a token the
/// app can hand on, and an alert whose title is one of `LIVE_ALERT_KEYS`. Priority 10 for a start and when the person is
/// needed, since Apple budgets those; otherwise 5. Null for content that is not a status word and two counts from 0 to
/// 999, and for a start that would show "Done".
export function liveActivityRequest(config: ApnsConfig, target: ApnsTarget, bearer: string, event: LiveEvent,
  content: ActivityContent, now: number, times: LiveTimes = {}): ApnsRequest | null {
  const counts = [content.needsYou, content.working];
  if (!ACTIVITY_STATUSES.includes(content.status) || !counts.every((n) => Number.isSafeInteger(n) && n >= 0 && n <= MAX_ACTIVITY_COUNT)) {
    return null;
  }
  const { status } = content;
  if (event === "start" && status === "done") return null;
  const staleAt = times.staleAt ?? now + ACTIVITY_STALE_SECONDS;
  return requestTo(target, {
    authorization: `bearer ${bearer}`,
    "apns-push-type": "liveactivity",
    "apns-topic": `${config.topic}.push-type.liveactivity`,
    "apns-priority": event === "start" || status === "needs_you" ? "10" : "5",
    "apns-expiration": String(times.expireAt ?? staleAt),
  }, {
    aps: {
      timestamp: now,
      event,
      "content-state": { status, needsYou: content.needsYou, working: content.working },
      "stale-date": staleAt,
      ...(event === "end" ? { "dismissal-date": times.dismissAt ?? now + ACTIVITY_DISMISS_SECONDS } : {}),
      ...(event === "start" && status !== "done"
        ? {
          "attributes-type": ACTIVITY_ATTRIBUTES_TYPE,
          attributes: {},
          "input-push-token": 1,
          alert: { title: { "loc-key": LIVE_ALERT_KEYS[status] } },
        }
        : {}),
    },
  });
}

/// What became of one request: taken by APNs (200); `gone`, APNs's 410, the device token no longer active for the topic
/// (`Unregistered`, or `ExpiredToken`), so the token is forgotten; or `failed` for anything else, `BadDeviceToken` and
/// every provider token error included, which keeps the device token.
export type ApnsOutcome = "sent" | "gone" | "failed";

export async function sendApns(request: ApnsRequest, fetchImpl: typeof fetch = fetch): Promise<ApnsOutcome> {
  try {
    const response = await fetchImpl(request.url, {
      method: "POST",
      headers: request.headers,
      body: request.body,
      redirect: "manual",
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    // Its body is a reason the relay does not act on beyond the status, and is not read.
    await response.body?.cancel();
    if (response.status === 410) return "gone";
    return response.status === 200 ? "sent" : "failed";
  } catch {
    return "failed";
  }
}
