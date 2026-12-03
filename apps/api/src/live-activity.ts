import { ACTIVITY_DISMISS_SECONDS, ACTIVITY_STALE_SECONDS, type ActivityContent, type LiveEvent, type LiveTimes, MAX_ACTIVITY_COUNT,
  apnsDeviceToken } from "./apns";

/// When the relay starts, updates and ends the iPhone app's Live Activity (item 242; docs/ios-design.md, question 5;
/// docs/remote-access.md, "The Live Activity"), as pure functions of what the relay keeps for one device, so every rule is
/// tested without a socket.
///
/// The app hands the Mac, inside the channel, two more tokens beside its device token: its push-to-start token (iOS 17.2
/// and later) and the token of the activity running now, if any. The Mac hands both to the relay with `pushToken`, and
/// sends the relay its counts (`activity`): how many chats need the person and how many are working, and nothing else.
/// For each device that gave tokens, each count the Mac sends becomes at most one push:
///
/// - **Work goes on** (someone is needed or something is working): an `update` to the running activity's token; with none,
///   a `start` with the push-to-start token, once. A started activity's own token reaches the relay only when the app,
///   woken or opened, hands it to the Mac in its next session, so until then nothing can update it, and no second start
///   is sent either, or each count would open one more activity.
/// - **Work ends** (both counts zero): an `end` to the running activity's token, which then stays on the Lock Screen for
///   20 minutes showing "Done". The relay is then done with that token.
/// - **Eight hours.** iOS ends an activity eight hours after it started (Apple, "Displaying live data with Live
///   Activities"). Every push's stale date stays inside them, and once they are over the relay is done with the token and
///   may start a new activity. The relay knows when an activity it started began; for one the app started itself it
///   counts from when the token came, which the app hands on as soon as it has it.
/// - **A push that did not go.** A start or an end that APNs did not take, or that had no provider token to go with, is
///   taken back (`liveMissed`), and the Mac hears `activity_failed` and sends its counts again a little later, so it is
///   tried once more: a start refused for good would otherwise hold every later one back for eight hours, and an end
///   would leave the activity showing work that is over.
/// - **A token taken away.** The app hands on no activity token from the moment it follows a newer activity until that
///   one's token comes, and none once its activity ended or the person dismissed it. The relay cannot tell these apart,
///   and need not: the running activity's token, taken away, is kept with when it was taken away (`liveHeld`), and that
///   activity is no longer updated, nor another one started, until an activity token comes or eight hours from then. A
///   newer activity begun about then is not doubled within its own eight hours, and one the person dismissed does not
///   come back. The same token handed again is that activity again, counted from its own start; a new one is counted
///   from when it comes, not from the old one's start; and the work's end still ends the old one. The hold is apart
///   from a start's own (`livePushed`), so settling a start never ends it. It holds whether or not the device has a
///   push-to-start token just then (the app may hand that token later): the kept token is also what tells a failed end
///   of an older activity that another came since (`liveMissed`).
/// - **Work ending before a start went.** A start is decided, and kept, before its provider token is in hand. A count
///   that says the work is done meanwhile marks it (`liveDone`), whether or not that count also ends an activity, or
///   was refused by the hour's allowance (`liveRefused`), and it does not go (`liveDispatch`); a later count of work
///   going on clears the mark. One that went keeps its hold, and when its token comes the Mac sends its counts again,
///   which end it.
/// - **A new registration.** Another device token or environment (the app installed again, or another build) keeps
///   none of the old registration's starts or holds, only the tokens the relay is done with, and the running activity's
///   token if the app hands it again (`liveAnew`).
///
/// A token the relay is done with, ended or refused by APNs as gone, is remembered (`liveSpent`, the last few), since the
/// Mac hands its last known tokens back at every `ready` and would otherwise bring an ended activity back to life. The
/// last activity token the relay was done with is also kept apart (`liveEnded`), so a failed end can tell whether
/// another activity came since.

/// Apple's limit on a Live Activity's life, in seconds.
export const LIVE_LIMIT_SECONDS = 8 * 3_600;
/// How many tokens the relay remembers being done with, for one device. The Mac's book holds one target a device, so it
/// can hand back at most two old tokens at once; a few more cover a phone that changed them while the Mac was away.
export const MAX_SPENT_TOKENS = 4;
/// Past this the app's own dismissal date reads as "now": iOS removes an ended activity from the Lock Screen at once.
const AT_ONCE_SECONDS = 60;

/// What the relay keeps for one device's Live Activity, beside its APNs device token (relay-object.ts `Devices`).
export type LiveFields = {
  /// The push-to-start token, lower-case hex.
  readonly liveStart?: string;
  /// The running activity's token, lower-case hex.
  readonly liveToken?: string;
  /// When that activity began, as far as the relay knows (Unix seconds).
  readonly liveSince?: number;
  /// When the relay last sent a start whose activity's token has not come yet (Unix seconds).
  readonly livePushed?: number;
  /// When a count said the work was done while that start's activity token had not come (Unix seconds): the start, if
  /// it has not gone yet, does not go, unless a later count says work goes on.
  readonly liveDone?: number;
  /// When the Mac took the running activity's token away (Unix seconds), with or without a push-to-start token: that
  /// activity is not updated, and none is started, until an activity token comes or eight hours from then.
  readonly liveHeld?: number;
  /// Tokens the relay is done with, oldest first.
  readonly liveSpent?: readonly string[];
  /// The activity token the relay was last done with (ended, past its eight hours, or gone): an end that failed gives
  /// its token back only while it is still this one. Kept apart from `liveSpent`, where a push-to-start token APNs said
  /// was gone also goes, since that token never stood for an activity.
  readonly liveEnded?: string;
};

export const LIVE_FIELDS = ["liveStart", "liveToken", "liveSince", "livePushed", "liveDone", "liveHeld", "liveSpent",
  "liveEnded"] as const satisfies readonly (keyof LiveFields)[];

/// One push the rules ask for: which token, which event, and its times. An end also says when its activity began, so an
/// end that did not go can give its token back (`liveMissed`).
export type LivePush = { readonly token: string; readonly event: LiveEvent; readonly times: LiveTimes; readonly since?: number };

/// A token field of `pushToken` as the relay takes it: absent or null for none, or a token by the device token's rule.
export function liveTokenField(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || apnsDeviceToken(value);
}

/// The content the Mac's counts make: "needs you" while any chat needs the person, else "working" while any works,
/// else "done". Null for anything but two whole counts from 0 to 999, which the relay refuses.
export function activityContent(needsYou: unknown, working: unknown): ActivityContent | null {
  const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= MAX_ACTIVITY_COUNT;
  if (!count(needsYou) || !count(working)) return null;
  return { status: needsYou > 0 ? "needs_you" : working > 0 ? "working" : "done", needsYou, working };
}

/// The fields of `device` that are about its Live Activity, and nothing else of it.
export function liveFieldsOf(device: LiveFields): LiveFields {
  const out: { -readonly [K in keyof LiveFields]: LiveFields[K] } = {};
  if (device.liveStart !== undefined) out.liveStart = device.liveStart;
  if (device.liveToken !== undefined) out.liveToken = device.liveToken;
  if (device.liveSince !== undefined) out.liveSince = device.liveSince;
  if (device.livePushed !== undefined) out.livePushed = device.livePushed;
  if (device.liveDone !== undefined) out.liveDone = device.liveDone;
  if (device.liveHeld !== undefined) out.liveHeld = device.liveHeld;
  if (device.liveSpent !== undefined && device.liveSpent.length > 0) out.liveSpent = device.liveSpent;
  if (device.liveEnded !== undefined) out.liveEnded = device.liveEnded;
  return out;
}

/// `device` with its Live Activity fields replaced by `fields`.
export function withLive<T extends LiveFields>(device: T, fields: LiveFields): T {
  const rest = { ...device } as Record<string, unknown>;
  for (const key of LIVE_FIELDS) delete rest[key];
  return { ...rest, ...liveFieldsOf(fields) } as T;
}

function spend(spent: readonly string[] | undefined, token: string): readonly string[] {
  const kept = (spent ?? []).filter((t) => t !== token);
  return [...kept, token].slice(-MAX_SPENT_TOKENS);
}

/// The fields after the tokens the Mac handed on: the push-to-start token as given, and an activity token that is new
/// to the relay counted from the start the relay sent, if one is waiting for its token, or else from now. A token the
/// relay is done with is not taken again. The running activity's token handed as none is kept and held from now
/// (`liveHeld`; the rules above, "A token taken away"), and any activity token that comes ends the hold.
export function liveArrive(fields: LiveFields, start: string | null, activity: string | null, now: number): LiveFields {
  const spent = fields.liveSpent ?? [];
  const startToken = start !== null && !spent.includes(start) ? start : undefined;
  const token = activity !== null && !spent.includes(activity) ? activity : undefined;
  const base = { ...(startToken !== undefined ? { liveStart: startToken } : {}), ...(spent.length > 0 ? { liveSpent: spent } : {}),
    ...(fields.liveEnded !== undefined ? { liveEnded: fields.liveEnded } : {}) };
  if (token === undefined) {
    // A start still waiting for its activity's token keeps its hold, and its mark if work ended meanwhile.
    const pushed = fields.livePushed !== undefined
      ? { livePushed: fields.livePushed, ...(fields.liveDone !== undefined ? { liveDone: fields.liveDone } : {}) }
      : {};
    const held = fields.liveHeld !== undefined ? { liveHeld: fields.liveHeld } : {};
    if (fields.liveToken === undefined) return { ...base, ...pushed, ...held };
    return { ...base, ...pushed, liveToken: fields.liveToken, ...(fields.liveSince !== undefined ? { liveSince: fields.liveSince } : {}),
      liveHeld: fields.liveHeld ?? now };
  }
  if (token === fields.liveToken) {
    return { ...base, liveToken: token, ...(fields.liveSince !== undefined ? { liveSince: fields.liveSince } : {}) };
  }
  return { ...base, liveToken: token, liveSince: fields.livePushed ?? now };
}

/// What a new registration of the device (another APNs device token or environment: the app installed again, or another
/// build) keeps of the old one's fields, before the tokens it hands are taken (`liveArrive`): the tokens the relay is
/// done with, still refused, and the running activity's token if the app hands it again, with when that activity began.
/// Nothing that holds a start back is kept, neither a start sent nor a token taken away: deleting an app ends its
/// activities, so a hold from before would keep the new registration from starting one for up to eight hours. Nor is
/// the last ended token, since an end decided for the old registration gives nothing back to a new one.
export function liveAnew(fields: LiveFields, activity: string | null): LiveFields {
  const again = activity !== null && activity === fields.liveToken
    ? { liveToken: activity, ...(fields.liveSince !== undefined ? { liveSince: fields.liveSince } : {}) }
    : {};
  return { ...(fields.liveSpent !== undefined && fields.liveSpent.length > 0 ? { liveSpent: fields.liveSpent } : {}), ...again };
}

/// The fields once eight hours are over: an activity past them is iOS's to end, so its token is spent, and a start sent,
/// or a token taken away, that long ago no longer holds the next one back.
export function liveExpire(fields: LiveFields, now: number): LiveFields {
  let out: LiveFields = fields;
  if (out.liveHeld !== undefined && now >= out.liveHeld + LIVE_LIMIT_SECONDS) {
    const { liveHeld: _held, ...rest } = out;
    out = rest;
  }
  if (out.liveToken !== undefined && now >= (out.liveSince ?? now) + LIVE_LIMIT_SECONDS) {
    const { liveToken, liveSince: _since, ...rest } = out;
    out = { ...rest, liveSpent: spend(rest.liveSpent, liveToken), liveEnded: liveToken };
  }
  if (out.livePushed !== undefined && now >= out.livePushed + LIVE_LIMIT_SECONDS) {
    const { livePushed: _pushed, liveDone: _done, ...rest } = out;
    out = rest;
  }
  return out;
}

/// A push's stale date: 15 minutes on, never past the eight hours of its activity, which ends at `ends`.
function staleBy(now: number, ends: number): number {
  return Math.min(now + ACTIVITY_STALE_SECONDS, ends);
}

/// The push one count asks for, if any, and the fields after it (see the rules above).
export function liveStep(fields: LiveFields, content: ActivityContent, now: number): { fields: LiveFields; push: LivePush | null } {
  const current = liveExpire(fields, now);
  const { liveToken: token, liveSince: since = now } = current;
  const ends = since + LIVE_LIMIT_SECONDS;
  if (content.status === "done") {
    // A start decided but not sent yet is for work that is over, so it is marked not to go, whether or not this count
    // also ends an activity (one whose failed end gave its token back while the start waited).
    const marked = current.livePushed !== undefined ? { ...current, liveDone: now } : current;
    if (token === undefined) return { fields: marked, push: null };
    const { liveToken: _token, liveSince: _since, ...rest } = marked;
    return {
      fields: { ...rest, liveSpent: spend(rest.liveSpent, token), liveEnded: token },
      // An end is worth delivering for as long as the activity could still be showing "working"; its stale date stays
      // inside the eight hours like any other, while its 20 minutes on the Lock Screen may run past them.
      push: {
        token, event: "end", since,
        times: { staleAt: staleBy(now, ends), dismissAt: now + ACTIVITY_DISMISS_SECONDS, expireAt: Math.max(ends, now + ACTIVITY_STALE_SECONDS) },
      },
    };
  }
  // A token taken away: nothing more to its activity, and no other one started, while the hold lasts.
  if (current.liveHeld !== undefined) return { fields: current, push: null };
  if (token !== undefined) {
    return { fields: current, push: { token, event: "update", times: { staleAt: staleBy(now, ends) } } };
  }
  if (current.liveStart !== undefined && current.livePushed === undefined) {
    return { fields: { ...current, livePushed: now }, push: { token: current.liveStart, event: "start", times: {} } };
  }
  // Work goes on, so a start marked by a count that said done may go after all.
  const { liveDone: _done, ...going } = current;
  return { fields: going, push: null };
}

/// The fields after a count the hour's allowance refused (relay-object.ts `liveActivity`). Nothing is sent, so nothing
/// a push would have settled is kept, and nothing that would let a push go either; what needs no push is kept: the
/// eight hours' end, and a start waiting to go marked not to when the count says the work is done (`liveDone`), even
/// when the push that count asked for was another phone's.
export function liveRefused(fields: LiveFields, content: ActivityContent, now: number): LiveFields {
  const current = liveExpire(fields, now);
  return content.status === "done" && current.livePushed !== undefined ? { ...current, liveDone: now } : current;
}

/// The push that ends the running activity and takes it off the Lock Screen at once, when the device is unpaired
/// (`revoke`), if one is running: a phone the Mac no longer knows keeps showing nothing of it.
export function liveEndNow(fields: LiveFields, now: number): LivePush | null {
  const current = liveExpire(fields, now);
  if (current.liveToken === undefined) return null;
  const ends = (current.liveSince ?? now) + LIVE_LIMIT_SECONDS;
  return { token: current.liveToken, event: "end", times: { staleAt: staleBy(now, ends), dismissAt: now - AT_ONCE_SECONDS } };
}

/// What the relay keeps for one device that the rules below read: its Live Activity fields, and its APNs device token
/// with that token's environment.
export type LiveDevice = LiveFields & { readonly pushToken?: string; readonly pushEnv?: string };

/// The registration a push was decided for: a device token in its environment. Another device token or environment is
/// another registration (relay-object.ts `setPushToken`, `liveAnew`).
export type LiveOwner = { readonly token: string; readonly env: string };

/// Whether `device` is still the registration `owner` names.
export function liveRegistered(device: LiveDevice | undefined, owner: LiveOwner): boolean {
  return device?.pushToken === owner.token && device.pushEnv === owner.env;
}

/// The push that goes, if any, once its provider token is in hand (relay-object.ts `sendLive`), for `push` decided at
/// `now` for the registration `owner` (null for `revoke`'s own end) and `device` as the relay keeps it then (undefined
/// once unpaired). The Mac may have unpaired the phone, turned its switch off, registered it anew or handed other
/// activity tokens while the provider token came:
///
/// - An end always goes, since ending is what each of those wants of an activity. An end decided just before an unpair
///   has already spent its token, so `revoke` found none to end itself: it goes off the Lock Screen at once, as
///   `revoke`'s own end does.
/// - A start goes only while the device is still the registration it was decided for, the same device token in the
///   same environment, so an unpaired phone, or one whose switch went off, is shown nothing more, and nothing goes to
///   an environment the device has left; and only while all that decided it still holds: its own hold
///   (`livePushed`) still the one set when it was decided, no count since saying the work is done (`liveDone`), the
///   same push-to-start token (Apple: a replaced one is not to be used), and no activity token. An activity token that
///   came meanwhile, even one taken away since, or an end's token given back, means an activity is there already, and
///   a second start would show two.
/// - An update goes only while the device is that registration too, and has that activity token, not taken away
///   (`liveHeld`): one the app took away belongs to an activity it is ending.
export function liveDispatch<P extends LivePush>(push: P, owner: LiveOwner | null, device: LiveDevice | undefined, now: number): P | null {
  if (push.event === "end") {
    return owner !== null && device === undefined ? { ...push, times: { ...push.times, dismissAt: now - AT_ONCE_SECONDS } } : push;
  }
  if (owner !== null && !liveRegistered(device, owner)) return null;
  if (push.event === "start" && (device?.livePushed !== now || device.liveDone !== undefined || device.liveStart !== push.token ||
    device.liveToken !== undefined)) return null;
  if (push.event === "update" && (device?.liveToken !== push.token || device.liveHeld !== undefined)) return null;
  return push;
}

/// What an ended activity shows: "Done", with nothing counted.
export const DONE: ActivityContent = { status: "done", needsYou: 0, working: 0 };

/// The fields after `push`, decided at `sentAt`, did not reach its activity, read again once it was out:
///
/// - `gone`, APNs's 410: its token is spent, and forgotten as the start token or the activity's; an activity's is then
///   the last activity token the relay was done with (`liveEnded`).
/// - `failed`, any other answer or no provider token to send it with: what the push settled is taken back, so the Mac's
///   counts, which it sends again on hearing `activity_failed`, try once more. An end gives its token back, with when its
///   activity began, only while no other activity token is the device's and its own is still the last activity token
///   the relay was done with (`liveEnded`): another that came meanwhile, running or ended since, replaced that
///   activity, and one no longer counted as ended was taken away. A push-to-start token APNs said was gone meanwhile
///   is no activity, and changes nothing here. The caller skips restoration once a successor start is submitted
///   unless APNs has already confirmed its token is gone. An update needs nothing, as the next count updates.
/// - `unsent`, not sent because the device's registration changed while it waited, or answered for a registration the
///   device has left (relay-object.ts `sendLive`): nothing is given back to, or spent from, a registration that did not
///   decide it.
/// - In all three, a start that did not go no longer holds the next one back, if the hold is still this start's own.
export function liveMissed(fields: LiveFields, push: LivePush, outcome: "gone" | "failed" | "unsent", sentAt: number): LiveFields {
  const out: { -readonly [K in keyof LiveFields]: LiveFields[K] } = { ...fields };
  if (push.event === "start" && out.livePushed === sentAt) {
    delete out.livePushed;
    delete out.liveDone;
  }
  if (outcome === "gone") {
    if (out.liveStart !== push.token && out.liveToken !== push.token) return out;
    out.liveSpent = spend(out.liveSpent, push.token);
    if (out.liveStart === push.token) delete out.liveStart;
    if (out.liveToken === push.token) {
      delete out.liveToken;
      delete out.liveSince;
      out.liveEnded = push.token;
    }
    return out;
  }
  if (outcome === "failed" && push.event === "end" && push.since !== undefined && out.liveToken === undefined &&
      out.liveEnded === push.token) {
    out.liveToken = push.token;
    out.liveSince = push.since;
    delete out.liveEnded;
    const spent = (out.liveSpent ?? []).filter((t) => t !== push.token);
    if (spent.length > 0) out.liveSpent = spent;
    else delete out.liveSpent;
  }
  return out;
}
