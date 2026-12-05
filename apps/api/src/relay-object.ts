import { DurableObject } from "cloudflare:workers";
import { type ActivityContent, type ApnsBindings, type ApnsConfig, type ApnsEnvironment, type ApnsOutcome, type ApnsTarget, alertRequest,
  apnsConfig, apnsDeviceToken, apnsEnvironment, liveActivityRequest, providerToken, sendApns } from "./apns";
import { base64UrlDecode } from "./auth";
import { DELIVERY_ID, HOOK_ASK, HOOK_EVENTS, HOOK_ID, HOOK_KINDS, HOOK_NOT_KEPT, HOOK_SECRET, type HookKind, hooksEnabled } from "./hooks";
import { DONE, type LiveFields, type LivePush, activityContent, liveAnew, liveArrive, liveDispatch, liveEndNow, liveFieldsOf, liveMissed,
  liveRefused, liveRegistered, liveStep, liveTokenField, withLive } from "./live-activity";
import { RELAY_DIGEST, base64url, relayEnabled, verifyHostHello } from "./relay";
import { type WebPushEnv, sendWebPush, webPushAddress, webPushConfig } from "./web-push";

/// One Mac's relay, named `relay:<hostID>` (docs/relay-protocol-v1.md). It holds the Mac's socket
/// (its challenge and hello, its devices and its status) and up to eight phone sockets, and
/// forwards opaque binary frames between them without reading one. It also keeps the day's byte
/// budget and forgets the Mac once it has been gone long enough.
///
/// Sockets hibernate between messages, so everything a socket needs lives in its attachment and
/// never in a field of this instance. Storage keeps only what the threat model's section 6 lists:
/// `hostKey`, `devices`, `status`, `lastHostSeen` and `usage:<YYYY-MM-DD>`, and since item 78d each
/// device's push address inside `devices` and the hour's count of pushes, `pushes`, since item 241
/// each device's APNs token and its environment inside `devices`, and since item 242 its Live Activity
/// tokens and when its activity began inside `devices` and the hour's count of `activities`, never the
/// counts themselves. The object logs nothing, so no key, token, nonce, signature, frame, push address
/// or device token can reach a log.
///
/// Push (item 78d, docs/remote-access.md): the Mac's `webpush` gives one of its own devices a push
/// address on a known push service, or takes it away, and its `push` wakes the devices it names with
/// a Web Push that carries nothing (web-push.ts), at most `pushesPerHour` times an hour. A push
/// service that says the address is gone (404, 410) makes the relay forget it and tell the Mac.
///
/// Push to the iPhone app (item 241, apns.ts): the Mac's `pushToken` gives one of its own devices an
/// APNs device token with its environment, or takes it away, and the same `push` wakes that device
/// with an alert that says only "Your Mac needs you", while `APNS_ENABLED` is on. APNs's 410 makes the
/// relay forget the token and tell the Mac with its own `pushToken`.
///
/// The Live Activity (item 242, live-activity.ts): `pushToken` may also carry the app's push-to-start token and its
/// running activity's token, kept beside the device token, and the Mac's `activity` gives the relay two counts, how many
/// chats need the person and how many are working. While APNs is on, each `activity` starts, updates or ends each such
/// device's activity with a push that carries a status word and the two counts, at most `activitiesPerHour` times an
/// hour; the counts themselves are never stored. A start or an end that did not go is taken back, and the Mac hears
/// `activity_failed` and sends its counts again. Unpairing a device (`revoke`) ends its activity at once.
///
/// Webhook addresses (item 109, hooks.ts, hook-object.ts), only while `HOOKS_ENABLED` is on as well: the Mac's `hook`
/// gives one of its addresses its kind and secret, which go to the address's own object (`hook:<id>`) and never into this
/// one's storage; here `hooks` keeps each address's id and kind. The address's object checks a delivery and hands this one
/// its id, event and time, kept as `held:<address>:<delivery id>` for `holdMs` (at most MAX_HELD_PER_HOOK for each
/// address) and sent to the Mac as `delivery` while its socket is up and again after every `ready`, until the Mac says
/// `taken`. `unhook` lets an address go, here and in its object. Forgetting the Mac lets every address of it go. Each
/// address's object asks here once a day whether the Mac still keeps it, saying whether its card should ask for a secret;
/// the Mac hears which of its addresses' should (`unreadable`), and `confirm`s a new secret its page showed, which the
/// relay acknowledges (`confirmed`). Each `hook` may name a version (`ask`), which every answer to it names too (item
/// 109b). The Mac `revert`s a new secret no page showed, which the relay acknowledges (`reverted`), and each of the two is
/// acknowledged only once the address's object gave an answer no try again would change (item 109c).

type Presence = "available" | "paused" | "sleeping" | "off";

/// What a socket carries across hibernation. `nonce`, `host` and `source` exist only until the
/// socket authenticates.
type Attachment = {
  role: "host" | "phone";
  authed: boolean;
  /// When a socket that has not authenticated is closed with 4401, in Unix milliseconds.
  deadline: number;
  /// The challenge this socket was sent. It is good for this socket alone.
  nonce?: string;
  /// The host id from the route, which the hello's key must hash to.
  host?: string;
  /// The Worker's digest of the upgrade's source group, never the address itself.
  source?: string;
  /// A phone's stream number, chosen at the upgrade so the socket carries its `stream:<n>` tag.
  stream?: number;
  /// A phone's device id, once its hello proves it.
  device?: string;
  /// A Mac socket closed because a newer one authenticated. Its phones were closed with it.
  replaced?: boolean;
  /// A phone the relay closed itself, after telling the Mac whatever the Mac needed to hear.
  ended?: boolean;
};

/// `webPush` is the device's push address (item 78d), the endpoint of its Web Push subscription. `pushToken` and
/// `pushEnv` are GoSpark's APNs fields, kept since item 241: the iPhone app's device token, lower-case hex, and the
/// APNs environment it belongs to, `sandbox` or `production`. The `live*` fields are the Live Activity's (item 242,
/// live-activity.ts `LiveFields`): its tokens, which belong to the device token's environment, and when its activity began.
type Device = { tokenHash: string; pushToken?: string; pushEnv?: string; webPush?: string } & LiveFields;
type Devices = Record<string, Device>;
/// One Live Activity push on its way (item 242): for which device, on which APNs host (`env`), and the device token it
/// was decided for (`owner`), which in that environment is the registration the device must still be when it goes and
/// when its answer is settled; null for `revoke`'s end, whose device is already forgotten.
type LiveOutgoing = LivePush & { id: string; env: ApnsEnvironment; owner: string | null };
/// A clock hour (hours since 1970) and how many messages of one kind were taken in it: `pushes`, `hookAsks` (item 109a)
/// and `activities` (item 242).
type HourCount = { hour: number; count: number };
type Status = { state: Presence; at: number };
type Usage = { day: string; stored: number; unflushed: number };
/// The Mac's webhook addresses by id (item 109): the kind only. The secret is the address's object's. A new address is
/// `claiming` while its first claim is out (item 109a): `ready` leaves it out and its deliveries are refused with 503,
/// so the Mac hears of it only from the claim's own answer, and its senders try again once that has come. An address
/// whose object says its card should ask for a secret is `unreadable` (item 109b): its seal opens under no configured
/// key, so every delivery to it is refused, or its secret is a new one nobody may hold. The mark stays until the object
/// says otherwise or confirms the Mac's new secret (`settleHook`), not at a new secret's claim: an answer that came after
/// the Mac stopped waiting showed the person nothing.
type Hooks = Record<string, { kind: HookKind; claiming?: true; unreadable?: true }>;
/// One delivery held for the Mac: which address, the sender's id for it, its event, and when the API took it (seconds).
type Held = { hook: string; id: string; event: string; at: number };

/// Close codes, under their Swift names in `RemoteRelayCloseCode`, plus the normal close.
const CLOSE = {
  normal: 1000,
  badRequest: 4400,
  unauthenticated: 4401,
  revoked: 4403,
  hostUnavailable: 4404,
  replaced: 4409,
  tooLarge: 4413,
  overBudget: 4429,
  disabled: 4503,
} as const;

/// Spec section 9. Provisional until the owner sets final values (D12, gate G9).
const MAX_DEVICES = 8;
const MAX_PHONES = 8;
const MAX_PENDING = 16;
const MAX_PENDING_PER_SOURCE = 4;
/// Every hop carries at most 65,536 bytes per message. The relay adds or strips a 4-byte stream
/// number, so a phone may send at most 65,532.
const MAX_MESSAGE_BYTES = 65_536;
const STREAM_HEADER_BYTES = 4;
const MAX_PAYLOAD_BYTES = MAX_MESSAGE_BYTES - STREAM_HEADER_BYTES;
/// The day's byte count is written at least this often (plan A4c), and at each alarm.
const USAGE_FLUSH_BYTES = 1 << 20;
/// How often the alarm sweeps while the object holds a socket or any storage: it notices the kill
/// switch, refreshes `lastHostSeen`, writes and prunes byte counts, and forgets an idle Mac.
const SWEEP_MS = 60 * 60_000;
const DAY_MS = 86_400_000;

/// A device id exactly as Swift writes a UUID: upper case, 8-4-4-4-12.
const DEVICE_ID = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;
const PRESENCE: ReadonlySet<string> = new Set<Presence>(["available", "paused", "sleeping", "off"]);
/// What a `push` may say woke the phone (spec section 4). The push carries none of it: the phone hears no content.
const PUSH_KINDS: ReadonlySet<string> = new Set(["decision", "finished", "failed"]);
const HOUR_MS = 60 * 60_000;
/// Item 109: at most this many webhook addresses for one Mac, and this many deliveries held for each, the oldest going
/// first. Since nothing from a delivery reaches a run, the newest one says all the Mac needs to hear.
const MAX_HOOKS = 20;
const MAX_HELD_PER_HOOK = 10;
const HOOK_EVENT_NAMES: ReadonlySet<string> = new Set(Object.values(HOOK_EVENTS));
/// Storage deletes at most 128 keys a call.
const DELETE_BATCH = 128;

type RelayEnv = { RELAY_ENABLED?: string; HOOKS_ENABLED?: string; HOOK?: DurableObjectNamespace } & WebPushEnv & ApnsBindings;

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/// The UTC date a byte count belongs to.
function utcDay(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

/// A message's size in bytes, or null when it is over `limit`. UTF-8 never takes fewer bytes than
/// UTF-16 code units, so an oversized text is refused without encoding it.
function sizeWithin(message: string | ArrayBuffer, limit: number): number | null {
  if (typeof message !== "string") return message.byteLength > limit ? null : message.byteLength;
  if (message.length > limit) return null;
  const bytes = new TextEncoder().encode(message).byteLength;
  return bytes > limit ? null : bytes;
}

/// The ids of the listed addresses whose seal opens under no configured key (item 109b).
function unreadableOf(hooks: Hooks): string[] {
  return Object.keys(hooks).filter((id) => !hooks[id]!.claiming && hooks[id]!.unreadable);
}

/// Whether two device records say the same, whatever order their keys were written in.
function sameDevice(a: Device, b: Device): boolean {
  const canonical = (d: Device) => JSON.stringify(Object.entries(d).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)));
  return canonical(a) === canonical(b);
}

/// A live token field's shape before its rule is read: absent, null or a string. Anything else is a message the relay
/// cannot read.
function liveShape(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "string";
}

/// The answers of an address's object to the Mac's `confirm` or `revert` that no try again would change (item 109c): it
/// was done (200), or there was nothing it could do (400; 404 or 409 for a confirm, hook-object.ts `confirm`; 409 for a
/// revert, whose object answers 200 when it holds no claim). Only these are acknowledged, so the Mac stops sending it. Any
/// other answer is not: a 503 for a new secret whose seal does not open now, which a key put back opens, or a 404 from an
/// object still running code from before `revert`, which says nothing of the address. The Mac sends it again later, and
/// the object meanwhile takes the secret before.
const SETTLED: Record<"confirm" | "revert", ReadonlySet<number>> = {
  confirm: new Set([200, 400, 404, 409]),
  revert: new Set([200, 400, 409]),
};

function attachmentOf(ws: WebSocket): Attachment {
  return ws.deserializeAttachment() as Attachment;
}

function readObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export class RelayObject extends DurableObject {
  /// Static so tests can shorten them.
  static authTimeoutMs = 10_000;
  static dailyBudgetBytes = 1 << 30;
  static idleRetentionMs = 30 * DAY_MS;
  /// The most `push` messages one Mac may have sent on in a clock hour (item 78d). The Mac sends at most one an ask and
  /// waits two minutes between two (apps/desktop/src/remote/host.ts), so an honest Mac never reaches it.
  static pushesPerHour = 30;
  /// The most `hook` messages one Mac may send in a clock hour (item 109a). Each is a claim at an address's object, and a
  /// new address's first claim a write to the one index of addresses (hook-index.ts), while a host id needs no account
  /// (threat model RT-1) and the byte budget alone let one send tens a second. A Mac sends `hook` only when its person
  /// makes an address, gives one a new secret or pastes Stripe's (apps/desktop/src/remote/host.ts), a handful a day, so
  /// thirty lets a person make all twenty addresses in one hour and try some again, and holds a host id that loops to
  /// one claim every two minutes. Each `confirm` that reaches an address's object counts too (item 109b), and each
  /// `revert` (item 109c): the Mac sends one after each new secret, and again at a `ready` and on a timer that waits a
  /// minute and then twice as long each time, up to an hour, only until the relay says it was taken.
  static hooksPerHour = 30;
  /// The most `activity` messages one Mac may have sent on in a clock hour (item 242), counting only those that send
  /// some push. The Mac sends one when its counts change, at most every 15 seconds, and again every ten minutes while
  /// work goes on (apps/desktop/src/remote/live.ts), so an honest Mac stays under 240; past it the Mac hears
  /// `activity_limit` and nothing is sent until the next hour.
  static activitiesPerHour = 240;
  /// The clock those allowances count clock hours by (`spendInHour`), so a test can keep its messages inside one hour,
  /// or move on to the next, instead of failing when a real hour ends between two of them.
  static hourClock: () => number = () => Date.now();
  /// How long the relay waits for an address's object to answer one call, a claim, a release or a confirmation (item
  /// 109a): twice the Mac's own wait for an answer (HOOK_ANSWER_MS, 15 seconds, apps/desktop/src/remote/host.ts), so the
  /// relay never gives up on a claim the Mac still waits for. An object that never answers holds the Mac's turn, and the
  /// alarm behind it, for a minute at most: a new address's claim that runs out of time is followed in the same turn by
  /// its release, with a deadline of its own. A claim that runs out of time is a failed one; the object does not write it
  /// once the release has come (hook-object.ts `forgets`, item 109b), and a new secret it did write leaves the one before
  /// it working until the Mac confirms the new one.
  static hookCallMs = 30_000;
  /// How long a webhook delivery waits for the Mac (item 109): a day, from when the API took it.
  static holdMs = DAY_MS;

  /// Today's byte count: what storage holds, and what arrived since it was written. It goes with
  /// the instance, so the count is approximate by design (section 9).
  private usage: Usage | null = null;
  /// The Mac's `hook`, `unhook` and `confirm` are handled one at a time, in the order they came (items 109a, 109b): each waits on an
  /// address's object, which lets other messages in meanwhile, and two of them for one address must not cross, or one
  /// could undo what the other kept. Deliveries are not held up by them. Nothing is waiting once a turn ends, so the
  /// instance going with hibernation loses nothing.
  private hookTurn: Promise<void> = Promise.resolve();
  /// The Mac's latest counts for the Live Activity, and when they came (item 242): a start not yet sent shows these,
  /// not the ones that decided it, should newer ones come while it waits for its provider token (`sendLive`). They
  /// are never stored: they matter only while a start waits, when the object is awake, and the count that decides a
  /// start sets them first, so the instance going with hibernation loses nothing.
  private liveLatest: { content: ActivityContent; at: number } | null = null;
  /// Pending ends and the number of successor starts submitted for each without a confirmed gone token.
  private readonly livePendingEnds = new Map<LiveOutgoing, number>();

  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    // The runtime answers the text keepalive itself, so it never wakes the object (section 11).
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  private get relayEnv(): RelayEnv {
    return this.env as unknown as RelayEnv;
  }

  override async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/host" || pathname === "/phone") return this.accept(request, pathname === "/host" ? "host" : "phone");
    // Only a webhook address's own object asks these (hook-object.ts): the Worker hands an object nothing but `/host` and
    // `/phone` upgrades (relay.ts).
    if (pathname === "/hook-delivery" && request.method === "POST") return this.holdDelivery(request);
    if (pathname === "/hook-check" && request.method === "POST") return this.checkHook(request);
    return Response.json({ error: "not_found" }, { status: 404 });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    // Messages already on their way when the relay closed a socket (4400, 4401, 4409) are
    // dropped: a closed door changes nothing, not even the presence a replaced Mac last sent.
    if (ws.readyState !== WebSocket.OPEN) return;
    const attachment = attachmentOf(ws);
    // A relay that finds itself switched off while a socket is open closes it (section 9).
    if (!relayEnabled(this.relayEnv)) return this.end(ws, CLOSE.disabled, "disabled");
    // A message the relay could not forward within 65,536 bytes closes its socket before anything
    // reads or counts it (section 9).
    const size = sizeWithin(message, attachment.role === "host" ? MAX_MESSAGE_BYTES : MAX_PAYLOAD_BYTES);
    if (size === null) return this.end(ws, CLOSE.tooLarge, "too_large");
    if (attachment.authed) {
      // Only the Mac's and its phones' messages count against the day's budget, so a stranger who
      // knows the host id cannot spend it. A spent budget closes every stream and turns phones away
      // until the next UTC day, while the Mac's socket stays.
      if (await this.count(size)) {
        this.endPhones(CLOSE.overBudget, "over_budget");
        if (attachment.role === "phone") return;
      }
    } else if (attachment.role === "phone" && (await this.count(0))) {
      // Counting nothing reads whether today is spent: then a new phone's hello gets 4429 before
      // its token is read.
      return this.end(ws, CLOSE.overBudget, "over_budget");
    }
    // `ping` is answered without waking the object; a `pong` is skipped the same way.
    if (message === "pong") return;
    if (attachment.role === "phone") return this.fromPhone(ws, attachment, message);
    if (!attachment.authed) return this.hostHello(ws, attachment, message);
    if (typeof message === "string") return this.hostMessage(ws, message);
    this.hostFrame(ws, message);
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    const attachment = attachmentOf(ws);
    if (!attachment.authed) return;
    if (attachment.role === "phone") {
      // A phone that closed by itself: the Mac hears that its stream ended (section 6).
      if (!attachment.ended) this.tellHost({ t: "close", v: 1, stream: attachment.stream, reason: "closed" });
      return;
    }
    await this.ctx.storage.put("lastHostSeen", nowSeconds());
    // A replaced socket's phones went with it, and once another Mac socket is live the phones
    // that remain joined through that one.
    if (attachment.replaced || this.liveHost()) return;
    const told = await this.whyUnavailable();
    for (const phone of this.livePhones()) this.turnAway(phone, told, "unavailable", false);
  }

  /// Closes with 4401 every socket that did not authenticate in time, closes everything with 4503
  /// once the relay is switched off, notes that the relay saw the Mac while its socket is open,
  /// writes and prunes byte counts, and forgets a Mac gone longer than the retention window.
  override async alarm(): Promise<void> {
    const now = Date.now();
    const enabled = relayEnabled(this.relayEnv);
    let next: number | null = null;
    let hostOpen = false;
    const open = this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN);
    for (const ws of open) {
      const { role, authed, deadline } = attachmentOf(ws);
      if (!enabled) {
        // Hibernated sockets outlive a redeploy and a keepalive never wakes the object, so an idle
        // socket learns here that the relay is off.
        this.end(ws, CLOSE.disabled, "disabled", false);
      } else if (authed) {
        if (role === "host") hostOpen = true;
      } else if (deadline <= now) {
        ws.close(CLOSE.unauthenticated, "unauthenticated");
      } else {
        next = Math.min(next ?? deadline, deadline);
      }
    }
    if (hostOpen) await this.ctx.storage.put("lastHostSeen", Math.floor(now / 1000));
    await this.flushUsage();
    await this.pruneUsage(now);
    // A first claim whose answer never came is let go (item 109a), within the hour this alarm keeps. One that could not
    // be let go now is tried again at the next alarm, which the rest of this one still sets.
    await this.inHookTurn(() => this.settleClaims()).catch(() => undefined);
    await this.heldNow(now);
    if (!hostOpen && (await this.forgotten(now))) {
      // Its webhook addresses go with it: their objects forget the Mac and the secret. One that does not hear it
      // forgets them at its next delivery, which this object, holding nothing, refuses.
      await this.releaseHooks(Object.keys((await this.ctx.storage.get<Hooks>("hooks")) ?? {}));
      await this.ctx.storage.deleteAll();
      this.usage = null;
      return;
    }
    if (open.length > 0 || (await this.ctx.storage.list({ limit: 1 })).size > 0) {
      next = Math.min(next ?? now + SWEEP_MS, now + SWEEP_MS);
    }
    if (next !== null) await this.alarmBy(next);
  }

  /// Section 5 and 6: the Mac's socket gets a fresh nonce to sign. A phone speaks first, and its
  /// stream number is chosen now so its socket can carry the `stream:<n>` tag.
  private async accept(request: Request, role: "host" | "phone"): Promise<Response> {
    const source = request.headers.get("x-relay-source") ?? "";
    if (!this.admits(source)) {
      return Response.json({ error: "rate_limited" }, { status: 429, headers: { "retry-after": "60" } });
    }
    const { 0: client, 1: server } = new WebSocketPair();
    const deadline = Date.now() + RelayObject.authTimeoutMs;
    if (role === "host") {
      const nonce = base64url(crypto.getRandomValues(new Uint8Array(32)));
      this.ctx.acceptWebSocket(server, ["host"]);
      server.serializeAttachment({
        role, authed: false, deadline, nonce, host: request.headers.get("x-relay-host-id") ?? "", source,
      } satisfies Attachment);
      server.send(JSON.stringify({ t: "challenge", v: 1, nonce }));
    } else {
      const stream = this.freeStream();
      this.ctx.acceptWebSocket(server, ["phone", `stream:${stream}`]);
      server.serializeAttachment({ role, authed: false, deadline, source, stream } satisfies Attachment);
    }
    await this.alarmBy(deadline);
    return new Response(null, { status: 101, webSocket: client });
  }

  /// Section 9: at most 16 sockets wait to authenticate, Mac and phone sockets together, and at
  /// most 4 of them from one source group, so one network cannot hold every door of a Mac.
  private admits(source: string): boolean {
    let pending = 0;
    let fromSource = 0;
    for (const ws of this.ctx.getWebSockets()) {
      const attachment = attachmentOf(ws);
      if (ws.readyState !== WebSocket.OPEN || attachment.authed) continue;
      pending++;
      if (attachment.source === source) fromSource++;
    }
    return pending < MAX_PENDING && fromSource < MAX_PENDING_PER_SOURCE;
  }

  /// A random 32-bit stream number that no socket of this object carries (section 7).
  private freeStream(): number {
    for (;;) {
      const [stream = 0] = crypto.getRandomValues(new Uint32Array(1));
      if (this.ctx.getWebSockets(`stream:${stream}`).length === 0) return stream;
    }
  }

  private async alarmBy(time: number): Promise<void> {
    const alarm = await this.ctx.storage.getAlarm();
    if (alarm === null || alarm > time) await this.ctx.storage.setAlarm(time);
  }

  /// The Mac's authenticated socket, if one is open.
  private liveHost(): WebSocket | undefined {
    return this.ctx.getWebSockets("host").find((ws) => ws.readyState === WebSocket.OPEN && attachmentOf(ws).authed);
  }

  /// Every phone that has a stream open.
  private livePhones(): WebSocket[] {
    return this.ctx.getWebSockets("phone").filter((ws) => ws.readyState === WebSocket.OPEN && attachmentOf(ws).authed);
  }

  private phoneOn(stream: number): WebSocket | undefined {
    return this.ctx.getWebSockets(`stream:${stream}`)
      .find((ws) => ws.readyState === WebSocket.OPEN && attachmentOf(ws).authed);
  }

  private tellHost(message: Record<string, unknown>): void {
    this.liveHost()?.send(JSON.stringify(message));
  }

  /// Closes a socket. A phone with a stream is reported to the Mac first, with the reason, unless
  /// the Mac asked for the close itself, and is marked so that its close is not reported twice.
  private end(ws: WebSocket, code: number, reason: string, tellHost = true): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    const attachment = attachmentOf(ws);
    if (attachment.role === "phone") {
      ws.serializeAttachment({ ...attachment, ended: true } satisfies Attachment);
      if (tellHost && attachment.authed) this.tellHost({ t: "close", v: 1, stream: attachment.stream, reason });
    }
    ws.close(code, reason);
  }

  private endPhones(code: number, reason: string, tellHost = true): void {
    for (const phone of this.livePhones()) this.end(phone, code, reason, tellHost);
  }

  private endDevice(device: string, code: number, reason: string): void {
    for (const phone of this.livePhones()) if (attachmentOf(phone).device === device) this.end(phone, code, reason);
  }

  /// Section 8: a phone the Mac cannot take hears why, just before its socket closes with 4404.
  private turnAway(ws: WebSocket, told: Record<string, unknown>, reason: string, tellHost: boolean): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(told));
    this.end(ws, CLOSE.hostUnavailable, reason, tellHost);
  }

  /// The `host` message of section 8: a paused, sleeping or off Mac says so with the time of that
  /// status; otherwise the Mac is offline, with when the relay last saw it, if it ever has.
  private async whyUnavailable(): Promise<Record<string, unknown>> {
    const { status, lastHostSeen } = Object.fromEntries(await this.ctx.storage.get(["status", "lastHostSeen"])) as
      { status?: Status; lastHostSeen?: number };
    if (status !== undefined && status.state !== "available") return { t: "host", v: 1, state: status.state, at: status.at };
    return lastHostSeen === undefined
      ? { t: "host", v: 1, state: "offline" }
      : { t: "host", v: 1, state: "offline", at: lastHostSeen };
  }

  /// Adds a message to today's count and says whether the day's budget is spent. The count is
  /// written every 1 MiB, at each alarm, and as soon as the budget is spent, so that a refusal
  /// outlives the instance.
  private async count(bytes: number): Promise<boolean> {
    const day = utcDay(Date.now());
    let usage = this.usage;
    if (usage?.day !== day) {
      await this.flushUsage();
      usage = { day, stored: (await this.ctx.storage.get<number>(`usage:${day}`)) ?? 0, unflushed: 0 };
      this.usage = usage;
    }
    const wasSpent = usage.stored + usage.unflushed >= RelayObject.dailyBudgetBytes;
    usage.unflushed += bytes;
    const spent = usage.stored + usage.unflushed >= RelayObject.dailyBudgetBytes;
    if (usage.unflushed >= USAGE_FLUSH_BYTES || (spent && !wasSpent)) await this.flushUsage();
    return spent;
  }

  private async flushUsage(): Promise<void> {
    const usage = this.usage;
    if (usage === null || usage.unflushed === 0) return;
    usage.stored += usage.unflushed;
    usage.unflushed = 0;
    await this.ctx.storage.put(`usage:${usage.day}`, usage.stored);
  }

  /// Byte counts older than two days go: today's, yesterday's and the day before's stay.
  private async pruneUsage(now: number): Promise<void> {
    const stale = await this.ctx.storage.list({ prefix: "usage:", end: `usage:${utcDay(now - 2 * DAY_MS)}`, limit: 128 });
    if (stale.size > 0) await this.ctx.storage.delete([...stale.keys()]);
  }

  /// Section 9: the object forgets the Mac once the relay last saw it, at its hello, when its
  /// socket closed or at an alarm while it was open, longer ago than the retention window.
  private async forgotten(now: number): Promise<boolean> {
    const lastHostSeen = await this.ctx.storage.get<number>("lastHostSeen");
    return lastHostSeen !== undefined && now - lastHostSeen * 1000 > RelayObject.idleRetentionMs;
  }

  /// Until `ready`, the Mac may send only a valid `hello` (section 5). Anything else is 4401.
  private async hostHello(ws: WebSocket, pending: Attachment, message: string | ArrayBuffer): Promise<void> {
    const hello = typeof message === "string" ? readObject(message) : null;
    const key = hello?.t === "hello" && hello.v === 1 && typeof hello.key === "string" ? hello.key : null;
    const sig = typeof hello?.sig === "string" ? hello.sig : null;
    if (key === null || sig === null || Date.now() > pending.deadline ||
        !(await verifyHostHello(pending.host ?? "", pending.nonce ?? "", key, sig))) {
      return ws.close(CLOSE.unauthenticated, "unauthenticated");
    }
    // Checking the signature awaited, so the deadline may have closed this socket meanwhile, or an
    // earlier hello on it may have finished first.
    if (ws.readyState !== WebSocket.OPEN || attachmentOf(ws).authed) return;
    for (const other of this.ctx.getWebSockets("host")) {
      if (other === ws || other.readyState !== WebSocket.OPEN || !attachmentOf(other).authed) continue;
      other.serializeAttachment({ ...attachmentOf(other), replaced: true } satisfies Attachment);
      other.close(CLOSE.replaced, "replaced");
    }
    // Every phone streamed through an earlier Mac socket, which this one never heard of (section 5).
    this.endPhones(CLOSE.replaced, "replaced", false);
    ws.serializeAttachment({ role: "host", authed: true, deadline: pending.deadline } satisfies Attachment);
    await this.ctx.storage.put({ hostKey: key, lastHostSeen: nowSeconds() });
    const devices = (await this.ctx.storage.get<Devices>("devices")) ?? {};
    // Item 109: while webhooks are on, `ready` lists the Mac's addresses (no list says this relay keeps none now), and
    // every delivery still held follows it, oldest first, for the Mac to take. An address whose first claim is still out
    // is left out (item 109a): a Mac that reconnects meanwhile hears of it only from the claim's answer, which comes to
    // this socket, so an address that then fails is never shown as kept. Nothing is held for it (`holdDelivery`).
    const hooksOn = hooksEnabled(this.relayEnv);
    const stored = hooksOn ? (await this.ctx.storage.get<Hooks>("hooks")) ?? {} : null;
    const hooks = stored ? Object.keys(stored).filter((id) => !stored[id]!.claiming) : null;
    // Item 109b: the listed addresses whose seal opens under no configured key, only when there is one, so a `ready` with
    // none reads as it always did.
    const unreadable = stored ? unreadableOf(stored) : [];
    const held = hooksOn ? await this.heldNow(Date.now()) : [];
    ws.send(JSON.stringify({ t: "ready", v: 1, devices: Object.keys(devices), ...(hooks ? { hooks } : {}),
      ...(unreadable.length > 0 ? { unreadable } : {}) }));
    for (const delivery of held) ws.send(JSON.stringify({ t: "delivery", v: 1, ...delivery }));
    await this.alarmBy(Date.now() + SWEEP_MS);
  }

  /// After `ready`, unknown types and versions are ignored, so a newer Mac can talk to an older
  /// relay, and a message the relay knows but cannot read closes the socket with 4400.
  private async hostMessage(ws: WebSocket, text: string): Promise<void> {
    const message = readObject(text);
    if (message?.v !== 1) return;
    switch (message.t) {
      case "device":
        return this.registerDevice(ws, message);
      case "revoke":
        return this.revokeDevice(ws, message);
      case "status":
        return this.recordStatus(ws, message);
      case "close":
        return this.closeStream(ws, message);
      case "webpush":
        return this.setWebPush(ws, message);
      case "pushToken":
        return this.setPushToken(ws, message);
      case "push":
        return this.push(ws, message);
      case "activity":
        return this.liveActivity(ws, message);
      case "hook":
        return this.inHookTurn(() => this.keepHook(ws, message));
      case "unhook":
        return this.inHookTurn(() => this.dropHook(ws, message));
      case "confirm":
        return this.inHookTurn(() => this.settleHook(ws, message, "confirm"));
      case "revert":
        return this.inHookTurn(() => this.settleHook(ws, message, "revert"));
      case "taken":
        return this.takeDelivery(ws, message);
      default:
        return;
    }
  }

  /// A stream frame from the Mac: its payload goes to the phone on that stream, without the stream
  /// number. A frame for a stream that is not open is dropped (section 7).
  private hostFrame(ws: WebSocket, frame: ArrayBuffer): void {
    if (frame.byteLength < STREAM_HEADER_BYTES) return ws.close(CLOSE.badRequest, "bad_request");
    this.phoneOn(new DataView(frame).getUint32(0))?.send(frame.slice(STREAM_HEADER_BYTES));
  }

  /// The Mac ends one stream: that phone's socket closes with 1000, and nothing echoes back.
  private closeStream(ws: WebSocket, message: Record<string, unknown>): void {
    const { stream } = message;
    if (typeof stream !== "number" || !Number.isInteger(stream) || stream < 0 || stream > 0xffff_ffff) {
      return ws.close(CLOSE.badRequest, "bad_request");
    }
    const phone = this.phoneOn(stream);
    if (phone) this.end(phone, CLOSE.normal, "closed", false);
  }

  /// Registers a device or replaces its token hash. A ninth device is not registered, and a new
  /// hash closes the device's socket with 4403, since its old token no longer opens the door.
  private async registerDevice(ws: WebSocket, message: Record<string, unknown>): Promise<void> {
    const { id, tokenHash } = message;
    if (typeof id !== "string" || !DEVICE_ID.test(id) || typeof tokenHash !== "string" || !RELAY_DIGEST.test(tokenHash)) {
      return ws.close(CLOSE.badRequest, "bad_request");
    }
    const devices = (await this.ctx.storage.get<Devices>("devices")) ?? {};
    const known = devices[id];
    if (known?.tokenHash === tokenHash) return;
    if (!known && Object.keys(devices).length >= MAX_DEVICES) {
      ws.send(JSON.stringify({ t: "error", v: 1, code: "device_limit" }));
      return;
    }
    devices[id] = { ...known, tokenHash };
    await this.ctx.storage.put("devices", devices);
    if (known) this.endDevice(id, CLOSE.revoked, "revoked");
  }

  /// Forgets a device with its token hash and closes its socket with 4403. The relay keeps no
  /// record of revoked devices, and an unknown id is ignored. A Live Activity the device has running is ended and taken
  /// off its Lock Screen at once while APNs is on (item 242), after the device is forgotten.
  private async revokeDevice(ws: WebSocket, message: Record<string, unknown>): Promise<void> {
    const { id } = message;
    if (typeof id !== "string" || !DEVICE_ID.test(id)) return ws.close(CLOSE.badRequest, "bad_request");
    const devices = (await this.ctx.storage.get<Devices>("devices")) ?? {};
    const device = devices[id];
    if (device === undefined) return;
    delete devices[id];
    await this.ctx.storage.put("devices", devices);
    this.endDevice(id, CLOSE.revoked, "revoked");
    const apns = apnsConfig(this.relayEnv);
    const now = nowSeconds();
    const end = apns !== null && apnsEnvironment(device.pushEnv) ? liveEndNow(liveFieldsOf(device), now) : null;
    if (apns !== null && end !== null) await this.sendLive(apns, [{ ...end, id, env: device.pushEnv as ApnsEnvironment, owner: null }], DONE, now);
  }

  /// Gives one of this Mac's devices a push address, or takes it away with `endpoint: null` (item 78d). Only a device
  /// the Mac registered here: an id this object does not hold, another Mac's included, is ignored, as `revoke` ignores
  /// one. An address that is not on a known push service is not kept, and the Mac hears `push_address`. Only the
  /// address is kept, beside the device's token hash.
  private async setWebPush(ws: WebSocket, message: Record<string, unknown>): Promise<void> {
    const { id, endpoint } = message;
    if (typeof id !== "string" || !DEVICE_ID.test(id) || (endpoint !== null && typeof endpoint !== "string")) {
      return ws.close(CLOSE.badRequest, "bad_request");
    }
    if (endpoint !== null && !webPushAddress(endpoint)) {
      ws.send(JSON.stringify({ t: "error", v: 1, code: "push_address" }));
      return;
    }
    const devices = (await this.ctx.storage.get<Devices>("devices")) ?? {};
    const known = devices[id];
    if (!known || (known.webPush ?? null) === endpoint) return;
    const { webPush: _old, ...rest } = known;
    devices[id] = endpoint === null ? rest : { ...rest, webPush: endpoint };
    await this.ctx.storage.put("devices", devices);
  }

  /// Gives one of this Mac's devices its APNs device token with the environment it belongs to, or takes it away with
  /// `token: null` (item 241; GoSpark's `pushToken`, whose `env` this relay reads only beside a token). Only a device the
  /// Mac registered here: an id this object does not hold, another Mac's included, is ignored, as `webpush` ignores one.
  /// A token or an environment the relay would not send to is not kept, and the Mac hears `push_token`. Only the token
  /// and its environment are kept, beside the device's token hash, whether or not pushes to the app are on, as a push
  /// address is kept while no push key is set.
  ///
  /// Since item 242 it may also carry the app's Live Activity tokens, `start` (push-to-start) and `activity` (the running
  /// activity's), each absent or null for none and otherwise by the device token's rule, or nothing is kept and the Mac
  /// hears `push_token`. They are kept beside the device token, belong to its environment, and go with it
  /// (live-activity.ts `liveArrive` says how an activity token is counted from). A new registration, another device
  /// token or environment, keeps none of the old one's starts or holds (`liveAnew`); the same one handing its tokens
  /// again, as the Mac does at every `ready`, keeps them.
  private async setPushToken(ws: WebSocket, message: Record<string, unknown>): Promise<void> {
    const { id, token, env, start, activity } = message;
    if (typeof id !== "string" || !DEVICE_ID.test(id) || (token !== null && (typeof token !== "string" || typeof env !== "string")) ||
        !liveShape(start) || !liveShape(activity)) {
      return ws.close(CLOSE.badRequest, "bad_request");
    }
    if (token !== null && (!apnsDeviceToken(token) || !apnsEnvironment(env) || !liveTokenField(start) || !liveTokenField(activity))) {
      ws.send(JSON.stringify({ t: "error", v: 1, code: "push_token" }));
      return;
    }
    const devices = (await this.ctx.storage.get<Devices>("devices")) ?? {};
    const known = devices[id];
    if (!known) return;
    const { pushToken: _token, pushEnv: _env, ...rest } = known;
    const handed = (activity as string | null | undefined) ?? null;
    const kept = known.pushToken === token && known.pushEnv === env ? liveFieldsOf(known) : liveAnew(liveFieldsOf(known), handed);
    const next = token === null
      ? withLive(rest, {})
      : withLive({ ...rest, pushToken: token, pushEnv: env as string }, liveArrive(kept, (start as string | null | undefined) ?? null, handed, nowSeconds()));
    if (sameDevice(known, next)) return;
    devices[id] = next;
    await this.ctx.storage.put("devices", devices);
  }

  /// The Mac's counts (item 242): how many chats need the person and how many are working, two whole numbers from 0 to
  /// 999 (anything else closes the socket with 4400). While APNs is on, each device that handed the relay Live Activity
  /// tokens gets the one push live-activity.ts's rules ask for, a start, an update or an end, carrying the status word
  /// and the two counts alone. At most `activitiesPerHour` of these a clock hour count, and only those that ask for a
  /// push; past that the Mac hears `activity_limit`, nothing is sent, and only what needs no push is kept
  /// (live-activity.ts `liveRefused`). When a push did not go, other than to a token APNs says is gone, the Mac hears
  /// `activity_failed`. The counts are not stored, only held in memory as the latest (`liveLatest`).
  private async liveActivity(ws: WebSocket, message: Record<string, unknown>): Promise<void> {
    const content = activityContent(message.needsYou, message.working);
    if (content === null) return ws.close(CLOSE.badRequest, "bad_request");
    const apns = apnsConfig(this.relayEnv);
    if (apns === null) return;
    const now = nowSeconds();
    this.liveLatest = { content, at: now };
    const devices = (await this.ctx.storage.get<Devices>("devices")) ?? {};
    // A device whose start still waits is read too, though the Mac last handed it no token: a count saying the work is
    // done must mark that start, which would otherwise go should the same push-to-start token come back first.
    const live = Object.keys(devices).filter((id) => {
      const device = devices[id]!;
      return device.pushToken !== undefined && apnsEnvironment(device.pushEnv) &&
        (device.liveStart !== undefined || device.liveToken !== undefined || device.livePushed !== undefined);
    });
    if (live.length === 0) return;
    const steps = live.map((id) => ({ id, device: devices[id]!, ...liveStep(liveFieldsOf(devices[id]!), content, now) }));
    const pushes: LiveOutgoing[] = steps.flatMap(({ id, device, push }) =>
      push === null ? [] : [{ ...push, id, env: device.pushEnv as ApnsEnvironment, owner: device.pushToken as string }]);
    // Only a count that asks for a push is charged to the hour's allowance: a phone whose started activity's token is
    // still to come, or whose token was taken away, gets none, and must not use up the counts that will update it.
    // Past the allowance nothing is sent, so nothing a push would have settled is kept, but what needs no push is: a
    // waiting start marked not to go stays marked when another phone's end was what the count asked for. Storage
    // alone is awaited from the read to the write below, so no other message is taken in between.
    const allowed = pushes.length === 0 || (await this.spendInHour("activities", RelayObject.activitiesPerHour));
    for (const { id, device, fields } of steps) {
      devices[id] = withLive(device, allowed ? fields : liveRefused(liveFieldsOf(device), content, now));
    }
    // Kept before anything is sent, in the turn that read them: a count that arrives while these pushes are out reads
    // what this one decided, so one activity is never started twice.
    await this.ctx.storage.put("devices", devices);
    if (!allowed) {
      ws.send(JSON.stringify({ t: "error", v: 1, code: "activity_limit" }));
      return;
    }
    // A push that did not go was taken back, and the Mac sends its counts again a little later (desktop live.ts), to
    // whichever Mac socket is open by then.
    for (const push of pushes) {
      if (push.event === "end") this.livePendingEnds.set(push, 0);
    }
    try {
      if (!(await this.sendLive(apns, pushes, content, now))) this.tellHost({ t: "error", v: 1, code: "activity_failed" });
    } finally {
      for (const push of pushes) this.livePendingEnds.delete(push);
    }
  }

  /// Sends each Live Activity push with the one provider token its key's own object hands out, as `sendAlerts` does, and
  /// says whether none failed. Without a provider token none goes.
  ///
  /// The devices are read again once the provider token is in hand, since the Mac may have unpaired a device, or taken
  /// its tokens away or replaced them, while it came; live-activity.ts `liveDispatch` says what still goes: every end
  /// (at once off the Lock Screen when its device was unpaired, since that end had spent the token `revoke` would have
  /// ended), a start only while the device is still the registration it was decided for (`owner`, a device token in
  /// its environment, `env`) and still waits on that start (the same push-to-start token, no activity token, and no
  /// count since saying the work is done), and an update only while it also still has that activity token. `revoke`'s
  /// own end has no owner, being for a device already forgotten. A start shows the Mac's latest counts (`liveLatest`),
  /// which may have come while it waited: it is its activity's only push until the app hands that activity's token on.
  /// An update and an end show the counts that decided them.
  ///
  /// A push that did not go is settled by live-activity.ts `liveMissed` only while the device is still the registration
  /// it was decided for: a token APNs says is gone (410) is spent and forgotten, and a start or an end that failed is
  /// taken back, so the Mac's counts sent again try once more. An answer for a registration the device has left, or for
  /// `revoke`'s end, settles nothing but a start's own hold: a 410 from an environment the device left says nothing of
  /// the tokens it has now. Neither a gone token nor a push that was not sent is a failure the Mac is told of: the app
  /// hands its tokens again at its next session, and a new registration has counts of its own.
  private async sendLive(config: ApnsConfig, pushes: LiveOutgoing[], content: ActivityContent, now: number): Promise<boolean> {
    if (pushes.length === 0) return true;
    const bearer = await providerToken(this.relayEnv, config.keyId);
    const paired = (await this.ctx.storage.get<Devices>("devices")) ?? {};
    // Read in the same turn as the devices: a count that said the work is done also marked a waiting start, which then
    // does not go, so the latest counts a start shows always say work goes on.
    const latest = this.liveLatest ?? { content, at: now };
    const outcomes = await Promise.all(pushes.map(async (decided) => {
      const push = liveDispatch(decided, decided.owner === null ? null : { token: decided.owner, env: decided.env }, paired[decided.id], now);
      if (push === null) return { ...decided, outcome: "unsent" as const, decided };
      const shown = push.event === "start" ? latest : { content, at: now };
      const request = bearer === null ? null
        : liveActivityRequest(config, { token: push.token, env: push.env }, bearer, push.event, shown.content, shown.at, push.times);
      if (request === null) return { ...push, outcome: "failed" as const, decided };
      const superseded: LiveOutgoing[] = [];
      if (push.event === "start") {
        // A decided start can still be cancelled. Once submitted, it may replace the last ended activity even
        // before APNs answers, so an overlapping end failure must not bring that token back.
        const ended = paired[push.id]?.liveEnded;
        for (const [end, starts] of this.livePendingEnds) {
          if (end.id !== push.id || end.owner !== push.owner || end.env !== push.env || end.token !== ended) continue;
          this.livePendingEnds.set(end, starts + 1);
          superseded.push(end);
        }
      }
      const outcome = await sendApns(request);
      // A 410 confirms that this start could not create an activity. A generic failure may be a lost response.
      if (outcome === "gone") {
        for (const end of superseded) {
          const starts = this.livePendingEnds.get(end);
          if (starts !== undefined) this.livePendingEnds.set(end, starts - 1);
        }
      }
      return { ...push, outcome, decided };
    }));
    const missed = outcomes.filter((o) => o.outcome !== "sent");
    if (missed.length === 0) return true;
    // Read again: the Mac may have handed new tokens while the pushes were out.
    const devices = (await this.ctx.storage.get<Devices>("devices")) ?? {};
    let changed = false;
    for (const { id, outcome, owner, env, decided, ...push } of missed) {
      const device = devices[id];
      if (device === undefined || outcome === "sent") continue;
      if (outcome === "failed" && (this.livePendingEnds.get(decided) ?? 0) > 0) continue;
      const settled = owner !== null && liveRegistered(device, { token: owner, env }) ? outcome : "unsent";
      const next = withLive(device, liveMissed(liveFieldsOf(device), push, settled, now));
      if (sameDevice(device, next)) continue;
      devices[id] = next;
      changed = true;
    }
    if (changed) await this.ctx.storage.put("devices", devices);
    return !missed.some((o) => o.outcome === "failed");
  }

  /// Wakes the devices the Mac names (all of its devices with a push address or an APNs token when it names none) with a
  /// push that carries nothing: a Web Push (web-push.ts) to each address while the push key is configured, and an APNs
  /// alert (apns.ts) to each token while pushes to the iPhone app are on. It does nothing while neither is, and at most
  /// `pushesPerHour` times a clock hour, one `push` counting once however many it wakes: past that the Mac hears
  /// `push_limit` and nothing is sent. A push service that says an address is gone, or APNs a token (410), has it
  /// forgotten, if it is still the device's, and the Mac hears `webpush` with no address, or `pushToken` with no token,
  /// for that device.
  private async push(ws: WebSocket, message: Record<string, unknown>): Promise<void> {
    const { kind, devices: named } = message;
    const names = named === undefined ? null : Array.isArray(named) ? named : [null];
    if (typeof kind !== "string" || !PUSH_KINDS.has(kind) || (names !== null &&
        (names.length > MAX_DEVICES || !names.every((d) => typeof d === "string" && DEVICE_ID.test(d))))) {
      return ws.close(CLOSE.badRequest, "bad_request");
    }
    const web = webPushConfig(this.relayEnv);
    const apns = apnsConfig(this.relayEnv);
    if (web === null && apns === null) return;
    const devices = (await this.ctx.storage.get<Devices>("devices")) ?? {};
    const wanted = Object.entries(devices).filter(([id]) => names === null || names.includes(id));
    const addresses = web === null ? [] : wanted.flatMap(([id, device]) => (device.webPush !== undefined ? [{ id, address: device.webPush }] : []));
    const tokens = apns === null ? [] : wanted.flatMap(([id, device]) =>
      device.pushToken !== undefined && apnsEnvironment(device.pushEnv) ? [{ id, token: device.pushToken, env: device.pushEnv }] : []);
    if (addresses.length === 0 && tokens.length === 0) return;
    if (!(await this.spendPush())) {
      ws.send(JSON.stringify({ t: "error", v: 1, code: "push_limit" }));
      return;
    }
    const [webOutcomes, apnsOutcomes] = await Promise.all([
      web === null ? [] : Promise.all(addresses.map(async (target) => ({ ...target, outcome: await sendWebPush(web, target.address) }))),
      this.sendAlerts(apns, tokens),
    ]);
    const goneAddresses = webOutcomes.filter((o) => o.outcome === "gone");
    const goneTokens = apnsOutcomes.filter((o) => o.outcome === "gone");
    if (goneAddresses.length === 0 && goneTokens.length === 0) return;
    // Read again: the Mac may have changed an address or a token while the pushes were out.
    const now = (await this.ctx.storage.get<Devices>("devices")) ?? {};
    const told: Record<string, unknown>[] = [];
    for (const { id, address } of goneAddresses) {
      const device = now[id];
      if (device?.webPush !== address) continue;
      const { webPush: _gone, ...rest } = device;
      now[id] = rest;
      told.push({ t: "webpush", v: 1, id, endpoint: null });
    }
    for (const { id, token, env } of goneTokens) {
      const device = now[id];
      // Only while the device is still that token in that environment: a 410 from the environment it left says nothing
      // of the registration it has now.
      if (device?.pushToken !== token || device.pushEnv !== env) continue;
      const { pushToken: _gone, pushEnv: _env, ...rest } = device;
      // The Live Activity's tokens go with the device token they came beside (item 242).
      now[id] = withLive(rest, {});
      told.push({ t: "pushToken", v: 1, id, token: null });
    }
    if (told.length === 0) return;
    await this.ctx.storage.put("devices", now);
    for (const message of told) this.tellHost(message);
  }

  /// Sends each device token the alert, every one with the one provider token its key's own object hands out (item 241,
  /// apns-token-object.ts). When no provider token can be had nothing is sent, and every device token is kept.
  private async sendAlerts(config: ApnsConfig | null, targets: (ApnsTarget & { id: string })[]):
    Promise<(ApnsTarget & { id: string; outcome: ApnsOutcome })[]> {
    if (config === null || targets.length === 0) return [];
    const bearer = await providerToken(this.relayEnv, config.keyId);
    if (bearer === null) return [];
    const now = nowSeconds();
    return Promise.all(targets.map(async (target) => ({ ...target, outcome: await sendApns(alertRequest(config, target, bearer, now)) })));
  }

  /// Counts one `push` against this clock hour's allowance, and says whether it was within it.
  private spendPush(): Promise<boolean> {
    return this.spendInHour("pushes", RelayObject.pushesPerHour);
  }

  /// Counts one message against this clock hour's allowance under `key` (`pushes`, `hookAsks` since item 109a, or
  /// `activities` since item 242), and says whether it was within it. One past the allowance is not counted.
  private async spendInHour(key: "pushes" | "hookAsks" | "activities", allowance: number): Promise<boolean> {
    const hour = Math.floor(RelayObject.hourClock() / HOUR_MS);
    const kept = await this.ctx.storage.get<HourCount>(key);
    const count = kept?.hour === hour ? kept.count : 0;
    if (count >= allowance) return false;
    await this.ctx.storage.put(key, { hour, count: count + 1 } satisfies HourCount);
    return true;
  }

  /// This Mac's host id, from the key its hello proved: what an address's object is told it belongs to.
  private async hostId(): Promise<string | null> {
    const key = await this.ctx.storage.get<string>("hostKey");
    if (key === undefined) return null;
    try {
      return base64url(await crypto.subtle.digest("SHA-256", base64UrlDecode(key)));
    } catch {
      return null;
    }
  }

  private hookStub(id: string): DurableObjectStub | null {
    const namespace = this.relayEnv.HOOK;
    return namespace ? namespace.get(namespace.idFromName(`hook:${id}`)) : null;
  }

  /// Tells the Mac why an address was not kept, naming it and the ask's version when it named one (item 109b), on its
  /// socket now: the one that asked, or the one that replaced it while the claim was out (item 109a).
  private hookError(id: string, code: string, ask?: string): void {
    this.tellHost({ t: "error", v: 1, code, id, ...(ask ? { ask } : {}) });
  }

  /// Runs one of the Mac's `hook` or `unhook` after the ones before it (see `hookTurn`).
  private inHookTurn(work: () => Promise<void>): Promise<void> {
    const turn = this.hookTurn.then(work);
    this.hookTurn = turn.catch(() => undefined);
    return turn;
  }

  /// Item 109: the Mac keeps webhook address `id`, of `kind`, with `secret`: a new address, or a new secret for one it
  /// keeps. The secret goes to the address's own object, which takes it only for this Mac; this object keeps the id and
  /// the kind. The Mac hears `hook` with the id once it is kept, or `error` with the id and why: `hooks_off` while
  /// webhooks are off, `hook_limit` past MAX_HOOKS, `hook_taken` for an address another Mac holds, `hook_failed` when the
  /// address's object could not be asked, would not keep it or did not answer within `hookCallMs`, and also past
  /// `hooksPerHour` `hook` messages in this clock hour (item 109a), which an honest Mac never reaches and for which the
  /// Mac's words for `hook_failed`, to try again, are right.
  ///
  /// The address is kept here before its object is asked, and that is undone if the claim fails (item 109a): while the
  /// claim is out, the object may already have stored it and pass on a delivery (Stripe's endpoint exists before its
  /// secret is pasted, so its retries come), and an address this object did not list would answer that 404, which makes
  /// the address's object forget the claim it had just stored, leaving an address that answers every delivery 401. A new
  /// address is kept marked `claiming` until the claim answers: `ready` leaves it out, and a delivery for it is refused
  /// with 503 (`holdDelivery`), so nothing reaches the Mac, or is told to its sender as taken, for an address whose claim
  /// may yet fail. The answer goes to the Mac's socket as it is then, naming the `ask` the `hook` named (item 109b), so the
  /// Mac takes it only as the answer to that ask.
  private async keepHook(ws: WebSocket, message: Record<string, unknown>): Promise<void> {
    const { id, kind, secret, ask } = message;
    if (typeof id !== "string" || !HOOK_ID.test(id) || typeof kind !== "string" || !HOOK_KINDS.has(kind) ||
        typeof secret !== "string" || !HOOK_SECRET.test(secret) ||
        (ask !== undefined && (typeof ask !== "string" || !HOOK_ASK.test(ask)))) {
      return ws.close(CLOSE.badRequest, "bad_request");
    }
    const version = ask as string | undefined;
    if (!hooksEnabled(this.relayEnv)) return this.hookError(id, "hooks_off", version);
    if (!(await this.spendInHour("hookAsks", RelayObject.hooksPerHour))) return this.hookError(id, "hook_failed", version);
    const host = await this.hostId();
    const stub = this.hookStub(id);
    if (host === null || stub === null) return this.hookError(id, "hook_failed", version);
    // From this read to the write only storage is awaited, so the limit holds for every `hook`.
    const hooks = (await this.ctx.storage.get<Hooks>("hooks")) ?? {};
    const listed = Object.hasOwn(hooks, id) ? hooks[id] : undefined;
    // One still marked has no claim this object knows of (its answer never came; see `settleClaims`), so it is new again.
    const before = listed?.claiming ? undefined : listed;
    if (listed === undefined && Object.keys(hooks).length >= MAX_HOOKS) return this.hookError(id, "hook_limit", version);
    if (before === undefined) {
      await this.ctx.storage.put("hooks", { ...hooks, [id]: { kind: kind as HookKind, claiming: true } });
    } else if (before.kind !== kind) {
      await this.ctx.storage.put("hooks", { ...hooks, [id]: { ...before, kind: kind as HookKind } });
    }
    let status = 0;
    try {
      status = (await this.askHook(stub, new Request("https://hook/claim", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, host, kind, secret, ...(version ? { ask: version } : {}) }),
      }))).status;
    } catch {
      // Not reached, or no answer within `hookCallMs`: a failed claim.
      status = 0;
    }
    const now = (await this.ctx.storage.get<Hooks>("hooks")) ?? {};
    if (status === 200) {
      // Kept: a new address is no longer claiming. One whose card asks for a secret goes on asking until the Mac confirms
      // the new one (item 109b): this answer may come after the Mac stopped waiting, and then nobody was shown the secret.
      if (before === undefined && Object.hasOwn(now, id)) {
        now[id] = { kind: kind as HookKind };
        await this.ctx.storage.put("hooks", now);
      }
      this.tellHost({ t: "hook", v: 1, id, ...(version ? { ask: version } : {}) });
      return;
    }
    // Undone: an address new to this Mac goes again (nothing was held for it); one it had keeps its kind.
    if (before === undefined) {
      delete now[id];
      await this.ctx.storage.put("hooks", now);
      // A 409 left nothing in an object another Mac holds. Any other failure may have come after the object stored the
      // claim, so it is let go there too.
      if (status !== 409) await this.releaseHooks([id], host);
    } else if (before.kind !== kind) {
      now[id] = before;
      await this.ctx.storage.put("hooks", now);
    }
    this.hookError(id, status === 409 ? "hook_taken" : "hook_failed", version);
  }

  /// Lets go every address still marked `claiming` (item 109a), run as a turn of its own, so no claim of this instance is
  /// out meanwhile: each one's claim was asked by an instance that went before its answer came (a deploy at that moment).
  /// The Mac heard no answer, so the address goes as a failed claim does, and its object forgets it. Nothing was held for
  /// it: its deliveries were answered 503, so their senders try again. A Stripe card then still asks for its secret, and
  /// a GitHub address the Mac dropped is gone here too.
  private async settleClaims(): Promise<void> {
    const hooks = (await this.ctx.storage.get<Hooks>("hooks")) ?? {};
    const stale = Object.keys(hooks).filter((id) => hooks[id]!.claiming);
    if (stale.length === 0) return;
    for (const id of stale) delete hooks[id];
    await this.ctx.storage.put("hooks", hooks);
    await this.releaseHooks(stale);
  }

  /// Item 109: the Mac stopped address `id`. It goes from here with every delivery held for it, and its object forgets
  /// the Mac and the secret. An id this Mac does not keep is ignored, as `revoke` ignores one.
  private async dropHook(ws: WebSocket, message: Record<string, unknown>): Promise<void> {
    const { id } = message;
    if (typeof id !== "string" || !HOOK_ID.test(id)) return ws.close(CLOSE.badRequest, "bad_request");
    const hooks = (await this.ctx.storage.get<Hooks>("hooks")) ?? {};
    if (!Object.hasOwn(hooks, id)) return;
    delete hooks[id];
    await this.ctx.storage.put("hooks", hooks);
    await this.deleteKeys([...(await this.ctx.storage.list({ prefix: `held:${id}:` })).keys()]);
    await this.releaseHooks([id]);
  }

  /// Items 109b and 109c: the Mac settles the new secret its `hook` `ask` gave address `id`. A `confirm` says its page showed
  /// it (or the person pasted it from Stripe), so the address's object settles it and no longer takes the one before it; a
  /// `revert` says no page did, so the object goes back to the one before (hook-object.ts `confirm`, `revert`). Run as a turn
  /// of its own, after the `hook` it settles, so it never settles a newer secret; and the object settles only the secret of
  /// that very `ask`, so one sent again after a newer `hook` settles nothing. Once the object gave an answer no try again
  /// would change (`SETTLED`), the Mac hears `confirmed` or `reverted` with the id and the ask, and stops sending it; until
  /// then it sends it again at each `ready` and on a timer (item 109c, remote/host.ts). On a confirm's 200 the address's card
  /// no longer asks for a secret: the one the Mac confirmed opens. A revert leaves the mark as it is: the object tells the
  /// relay at its next delivery or daily check should that change. An id this Mac does not keep, or keeps only as
  /// claiming, has nothing to settle, and the Mac hears so. Counted against `hooksPerHour`, as a `hook` is, since each one
  /// that reaches an object costs a call there.
  private async settleHook(ws: WebSocket, message: Record<string, unknown>, how: "confirm" | "revert"): Promise<void> {
    const { id, ask } = message;
    if (typeof id !== "string" || !HOOK_ID.test(id) || typeof ask !== "string" || !HOOK_ASK.test(ask)) {
      return ws.close(CLOSE.badRequest, "bad_request");
    }
    const done = { t: how === "confirm" ? "confirmed" : "reverted", v: 1, id, ask };
    if (!hooksEnabled(this.relayEnv)) return;
    const hooks = (await this.ctx.storage.get<Hooks>("hooks")) ?? {};
    const kept = Object.hasOwn(hooks, id) ? hooks[id] : undefined;
    if (kept === undefined || kept.claiming) return this.tellHost(done);
    // Past the hour's allowance it is not passed on, nor acknowledged, so the Mac sends it again later: the object keeps
    // taking the secret before meanwhile.
    if (!(await this.spendInHour("hookAsks", RelayObject.hooksPerHour))) return;
    const host = await this.hostId();
    const stub = this.hookStub(id);
    if (host === null || stub === null) return;
    let status = 0;
    try {
      status = (await this.askHook(stub, new Request(`https://hook/${how}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ host, ask }),
      }))).status;
    } catch {
      // Not answered: the Mac sends it again later, and the object meanwhile drops the secret before at the first delivery
      // signed with the new one.
      return;
    }
    if (!SETTLED[how].has(status)) return;
    if (how === "confirm" && status === 200) {
      const now = (await this.ctx.storage.get<Hooks>("hooks")) ?? {};
      const entry = Object.hasOwn(now, id) ? now[id] : undefined;
      if (entry?.unreadable) {
        now[id] = { kind: entry.kind };
        await this.ctx.storage.put("hooks", now);
        this.tellHost({ t: "unreadable", v: 1, ids: unreadableOf(now) });
      }
    }
    this.tellHost(done);
  }

  /// Item 109b: an address's object asks, at its daily check, whether this Mac still keeps it, and says whether its card
  /// should ask for a secret; it asks too, at a delivery, once that changes. HOOK_NOT_KEPT (410) says the Mac no longer
  /// keeps it, so the object forgets it (a release that never arrived); 200 that it does. A change of `unreadable` is kept
  /// and the Mac hears the whole list at once (`unreadable`), so its card asks for the secret again. 503 while webhooks are
  /// off, which the object takes as no answer and keeps the address. Nothing is written for an address this Mac does not
  /// keep.
  private async checkHook(request: Request): Promise<Response> {
    if (!hooksEnabled(this.relayEnv)) return new Response(null, { status: 503 });
    const body = (await request.json().catch(() => null)) as { hook?: unknown; unreadable?: unknown } | null;
    if (typeof body?.hook !== "string" || !HOOK_ID.test(body.hook) || typeof body.unreadable !== "boolean") {
      return new Response(null, { status: 400 });
    }
    const hooks = (await this.ctx.storage.get<Hooks>("hooks")) ?? {};
    const kept = Object.hasOwn(hooks, body.hook) ? hooks[body.hook] : undefined;
    if (kept === undefined) return new Response(null, { status: HOOK_NOT_KEPT });
    // An address whose first claim is still out has no seal to speak of yet.
    if (!kept.claiming && (kept.unreadable === true) !== body.unreadable) {
      hooks[body.hook] = body.unreadable ? { kind: kept.kind, unreadable: true } : { kind: kept.kind };
      await this.ctx.storage.put("hooks", hooks);
      this.tellHost({ t: "unreadable", v: 1, ids: unreadableOf(hooks) });
    }
    return new Response(null, { status: 200 });
  }

  /// Item 109: the Mac took a delivery (it started the workflow's run, or kept it as skipped), so it is not sent again.
  private async takeDelivery(ws: WebSocket, message: Record<string, unknown>): Promise<void> {
    const { hook, id } = message;
    if (typeof hook !== "string" || !HOOK_ID.test(hook) || typeof id !== "string" || !DELIVERY_ID.test(id)) {
      return ws.close(CLOSE.badRequest, "bad_request");
    }
    await this.ctx.storage.delete(`held:${hook}:${id}`);
  }

  /// Asks each address's object to forget this Mac, each within `hookCallMs`. A failure is left: that object forgets at
  /// its next delivery, which this object refuses for an address it does not keep.
  private async releaseHooks(ids: readonly string[], known?: string): Promise<void> {
    if (ids.length === 0) return;
    const host = known ?? (await this.hostId());
    if (host === null) return;
    await Promise.all(ids.map(async (id) => {
      const stub = this.hookStub(id);
      if (stub === null) return;
      try {
        await this.askHook(stub, new Request("https://hook/claim", {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ host }),
        }));
      } catch {
        // Left for the object to notice.
      }
    }));
  }

  /// One call to an address's object, given up after `hookCallMs` as a failed one (item 109a): an object that never
  /// answers must not hold the Mac's turn, or the alarm waiting behind it, for ever. The call itself is not stopped, so
  /// the object may still do what it asked after; the timer is cleared as soon as either side settles.
  private async askHook(stub: DurableObjectStub, request: Request): Promise<Response> {
    const call = stub.fetch(request);
    // A failure that comes after the deadline is nobody's to hear.
    call.catch(() => undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error("deadline")), RelayObject.hookCallMs);
    });
    try {
      return await Promise.race([call, deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  /// Item 109: an address's object passes on a delivery it checked. It is held for the Mac, under its address and id
  /// (one Stripe event sent to two addresses is two deliveries), and sent at once while the Mac's socket is up.
  /// HOOK_NOT_KEPT (410, item 109b) says the Mac no longer keeps the address; 503 that webhooks are off, or that the
  /// address's first claim is still out.
  private async holdDelivery(request: Request): Promise<Response> {
    if (!hooksEnabled(this.relayEnv)) return new Response(null, { status: 503 });
    const body = (await request.json().catch(() => null)) as Partial<Record<keyof Held, unknown>> | null;
    if (body === null || typeof body !== "object" || typeof body.hook !== "string" || !HOOK_ID.test(body.hook) ||
        typeof body.id !== "string" || !DELIVERY_ID.test(body.id) || typeof body.event !== "string" ||
        !HOOK_EVENT_NAMES.has(body.event) || typeof body.at !== "number" || !Number.isSafeInteger(body.at)) {
      return new Response(null, { status: 400 });
    }
    const hooks = (await this.ctx.storage.get<Hooks>("hooks")) ?? {};
    const kept = Object.hasOwn(hooks, body.hook) ? hooks[body.hook] : undefined;
    if (kept === undefined) return new Response(null, { status: HOOK_NOT_KEPT });
    if (HOOK_EVENTS[kept.kind] !== body.event) return new Response(null, { status: 400 });
    // A new address whose first claim is still out takes nothing (item 109a). The claim may yet fail, and a delivery held
    // for it would then go with it, after its sender had been told it was taken and so never sent it again. Refused, the
    // address's object forgets its id and answers 503, and the sender tries again once the claim has answered: Stripe by
    // itself, for three days.
    if (kept.claiming) return new Response(null, { status: 503 });
    const held: Held = { hook: body.hook, id: body.id, event: body.event, at: body.at };
    const key = `held:${held.hook}:${held.id}`;
    if ((await this.ctx.storage.get(key)) !== undefined) return new Response(null, { status: 200 });
    const others = await this.ctx.storage.list<Held>({ prefix: `held:${held.hook}:` });
    if (others.size >= MAX_HELD_PER_HOOK) {
      const oldest = [...others].sort(([, a], [, b]) => a.at - b.at).slice(0, others.size - MAX_HELD_PER_HOOK + 1);
      await this.deleteKeys(oldest.map(([stale]) => stale));
      this.letGoUntaken(oldest.map(([, stale]) => stale));
    }
    await this.ctx.storage.put(key, held);
    this.tellHost({ t: "delivery", v: 1, ...held });
    await this.alarmBy(Date.now() + SWEEP_MS);
    return new Response(null, { status: 200 });
  }

  /// Every delivery still held, oldest first; those held longer than `holdMs` are deleted on the way.
  private async heldNow(now: number): Promise<Held[]> {
    const listed = await this.ctx.storage.list<Held>({ prefix: "held:" });
    const stale: string[] = [];
    const fresh: Held[] = [];
    const dropped: Held[] = [];
    for (const [key, held] of listed) {
      if (held.at * 1000 <= now - RelayObject.holdMs) {
        stale.push(key);
        dropped.push(held);
      } else fresh.push(held);
    }
    await this.deleteKeys(stale);
    this.letGoUntaken(dropped);
    return fresh.sort((a, b) => a.at - b.at);
  }

  /// Item 274: deliveries the Mac never took, let go here (held past `holdMs`, or the oldest past an address's
  /// MAX_HELD_PER_HOOK), are let go at their addresses too, so each address forgets the id it wrote when it took the
  /// delivery, and GitHub's Redeliver of that pull request, pressed once the Mac is back, is taken rather than answered
  /// 200 as a copy of one that started nothing. The address forgets only the record that very hand-over wrote (its `at`),
  /// so a copy taken since keeps its own. Only a delivery the Mac never said `taken` for is held this long, and a Mac
  /// that started a run but whose `taken` was lost still finds the id in its own record (workflows/hooks.ts, kept 4 days)
  /// and starts nothing again. Best effort, and not waited for: an address that does not hear it keeps the id, and a
  /// redelivery is then answered as before.
  private letGoUntaken(dropped: readonly Held[]): void {
    if (dropped.length === 0 || this.relayEnv.HOOK === undefined) return;
    const going = (async () => {
      const host = await this.hostId();
      if (host === null) return;
      await Promise.all(dropped.map(async (held) => {
        const stub = this.hookStub(held.hook);
        if (stub === null) return;
        try {
          await this.askHook(stub, new Request("https://hook/unseen", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ host, id: held.id, at: held.at }),
          }));
        } catch {
          // Left as it is: the id is forgotten at its own time.
        }
      }));
    })().catch(() => undefined);
    this.ctx.waitUntil(going);
  }

  private async deleteKeys(keys: readonly string[]): Promise<void> {
    for (let i = 0; i < keys.length; i += DELETE_BATCH) await this.ctx.storage.delete(keys.slice(i, i + DELETE_BATCH));
  }

  /// Records the Mac's presence. The Mac never sends `offline`, the relay's word for no Mac socket.
  /// `at` is informational, so any whole number is read. `off` also turns every phone away.
  private async recordStatus(ws: WebSocket, message: Record<string, unknown>): Promise<void> {
    const { state, at } = message;
    if (typeof state !== "string" || !PRESENCE.has(state) || typeof at !== "number" || !Number.isSafeInteger(at)) {
      return ws.close(CLOSE.badRequest, "bad_request");
    }
    await this.ctx.storage.put("status", { state, at });
    if (state === "off") {
      for (const phone of this.livePhones()) this.turnAway(phone, { t: "host", v: 1, state, at }, "off", true);
    }
  }

  /// Section 6: a phone's first message is its hello, and anything else is 4401. Binary flows once
  /// it is through, and a text message after that, other than the keepalive, is 4400.
  private async fromPhone(ws: WebSocket, attachment: Attachment, message: string | ArrayBuffer): Promise<void> {
    if (!attachment.authed) return this.phoneHello(ws, attachment, message);
    if (typeof message === "string") return this.end(ws, CLOSE.badRequest, "closed");
    const host = this.liveHost();
    if (host === undefined || attachment.stream === undefined) return;
    const frame = new Uint8Array(STREAM_HEADER_BYTES + message.byteLength);
    new DataView(frame.buffer).setUint32(0, attachment.stream);
    frame.set(new Uint8Array(message), STREAM_HEADER_BYTES);
    host.send(frame);
  }

  /// A device the Mac registered, with the token whose hash it registered, gets its stream: the Mac
  /// hears `open`, then the phone `ready`. A refusal is 4401, and the Mac hears nothing (GS-41-AC04).
  private async phoneHello(ws: WebSocket, pending: Attachment, message: string | ArrayBuffer): Promise<void> {
    const hello = typeof message === "string" ? readObject(message) : null;
    const device = hello?.t === "hello" && hello.v === 1 && typeof hello.device === "string" &&
      DEVICE_ID.test(hello.device) ? hello.device : null;
    const token = typeof hello?.token === "string" ? hello.token : null;
    if (device === null || token === null || Date.now() > pending.deadline || !(await this.tokenOpens(device, token))) {
      return ws.close(CLOSE.unauthenticated, "unauthenticated");
    }
    const status = await this.ctx.storage.get<Status>("status");
    const told = await this.whyUnavailable();
    // The checks awaited, so the deadline may have closed this socket meanwhile.
    if (ws.readyState !== WebSocket.OPEN || attachmentOf(ws).authed || pending.stream === undefined) return;
    if (this.livePhones().filter((phone) => attachmentOf(phone).device !== device).length >= MAX_PHONES) {
      return ws.close(CLOSE.overBudget, "phone_limit");
    }
    const host = this.liveHost();
    if (host === undefined || (status !== undefined && status.state !== "available")) {
      return this.turnAway(ws, told, "unavailable", false);
    }
    // One socket per device: the older one closes, and the Mac hears so before the new stream opens.
    this.endDevice(device, CLOSE.replaced, "replaced");
    ws.serializeAttachment({
      role: "phone", authed: true, deadline: pending.deadline, stream: pending.stream, device,
    } satisfies Attachment);
    host.send(JSON.stringify({ t: "open", v: 1, stream: pending.stream, device }));
    ws.send(JSON.stringify({ t: "ready", v: 1 }));
  }

  /// Whether the SHA-256 of the 32 token bytes, not of their text, is the hash the Mac registered
  /// for this device, compared in constant time (section 6).
  private async tokenOpens(device: string, token: string): Promise<boolean> {
    const registered = (await this.ctx.storage.get<Devices>("devices"))?.[device]?.tokenHash;
    if (registered === undefined) return false;
    try {
      const bytes = base64UrlDecode(token);
      const expected = base64UrlDecode(registered);
      if (bytes.byteLength !== 32 || expected.byteLength !== 32) return false;
      return crypto.subtle.timingSafeEqual(await crypto.subtle.digest("SHA-256", bytes), expected);
    } catch {
      return false;
    }
  }
}
