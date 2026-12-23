// Practice's people (docs/people.md), so Settings › People can be seen and tried without an API: the design canvas's sample,
// Fon the owner, Mint a helper who joined three weeks ago and Beam, whose invite waits (People.dc.html). They belong to the
// person's own shop; at Noi Photography, the sample shop they help at, only Noi, its owner, sees or changes who can help (host.ts).
//
// The rules are the API's, because they are the same code: `@manut/people-rules` decides every change here as it decides it in
// the shop's record (an invite is for one account and works once, a second invite for the same account is refused while the
// first waits, removal ends every session of the helper's, cover is one current helper until a date in the future). What the
// API's own routes add on top is said again here: a name is 1 to 80 characters with no control characters, and an identity is
// exactly a LINE ID or an email address (`helperNameOf`, `identityOk`, which the connected runtime uses too).
//
// Nothing here is real and nothing leaves the app. An invite's link goes nowhere on purpose: its address ends in `.invalid`, which
// is reserved so that it can never be a real one, so a link copied from Practice cannot be taken for an invite to a real shop.
import { decideTransition, openTransition, type ApprovalRecord } from "@manut/approval-core";
import {
  clearAway,
  coverAt,
  endSession,
  helperSees,
  INVITE_LIFETIME_MS,
  invite as makeInvite,
  removeHelper,
  revokeInvite,
  sameIdentity,
  setAccess,
  setAway,
  type PeopleState,
} from "@manut/people-rules";
import { helperNameOf, hoursOk, identityOk, type HelperDevice, type HelperSees, type InviteApproval, type PersonIdentity, type ShopAway, type ShopInvite, type ShopPeople, type ShopRemoval, type ShopSecurity, type UsualHours } from "../people";

export type PeopleResult<T> = { ok: true; value: T } | { ok: false; code: string; message: string };

const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;

const refused = (code: string, message: string): PeopleResult<never> => ({ ok: false, code, message });

/** The address an invite's link has in Practice. `.invalid` never resolves (RFC 2606). */
export const PRACTICE_JOIN = "https://practice.manut.invalid/join/";

/** The owner's name in the sample, as the canvas has her. */
const OWNER = "Fon";
/** The owner's own account in the sample, which the rules refuse an invite for (`is_owner`, item 359: "You can't invite yourself"). The
 *  connected API names no address for its owner, so only Practice can show this. `.example` never resolves (RFC 2606). */
const OWNER_ACCOUNT: PersonIdentity = { kind: "email", address: "fon@example.com" };
const MINT = "practice-helper-mint";
const BEAM = "practice-invite-beam";

type HeldInviteApproval = { name: string; identity: PersonIdentity; record: ApprovalRecord; consumed: boolean };

export class PracticePeople {
  private state: PeopleState;
  /** The name the owner gave each invite and helper, by id, as the shop's record keeps them. */
  private names: Record<string, string>;
  private seq = 0;
  /** The helpers the owner let write their usual hours, and the hours they wrote (item 237k). Mint may, and wrote the canvas's. */
  private mayHours = new Set<string>([MINT]);
  private hours: Record<string, UsualHours> = { [MINT]: { from: "18:00", to: "22:00" } };
  /** Each helper session's device, by session id, for the Security page: Mint's phone and her laptop's app. */
  private devices: Record<string, Omit<HelperDevice, "id">> = {};
  /** Live approval-core invite asks for Practice mode (item 327b), settled once and consumed atomically. */
  private inviteApprovals = new Map<string, HeldInviteApproval>();

  /** The sample as it stands at `now` (seconds): Mint joined 22 days ago and is signed in on two devices, and Beam's invite was
   *  made 40 minutes ago, for a LINE ID. */
  constructor(now: number) {
    const made = (now - 40 * MINUTE) * 1000;
    this.state = {
      shop: "practice:own-shop",
      ownerId: "practice-owner",
      helpers: [{ id: MINT, identity: { kind: "email", address: "mint@example.com" }, joinedAt: (now - 22 * DAY) * 1000, sessions: ["practice-session-mint-1", "practice-session-mint-2"] }],
      invites: [{ id: BEAM, identity: { kind: "line", id: "beam.northlight" }, createdAt: made, expiresAt: made + INVITE_LIFETIME_MS, status: "pending" }],
      away: null,
      passedOn: [],
      removed: [],
    };
    this.names = { [MINT]: "Mint", [BEAM]: "Beam" };
    this.devices = {
      "practice-session-mint-1": { kind: "iphone", signedInAt: now - 22 * DAY, lastSeenAt: now - 12 * MINUTE },
      "practice-session-mint-2": { kind: "app", signedInAt: now - 3 * DAY, lastSeenAt: now - 2 * DAY },
    };
  }

  private invite(i: PeopleState["invites"][number], nowMs: number, name = this.names[i.id] ?? ""): ShopInvite | null {
    const waiting = i.status === "pending";
    // An invite past its 7 days is never used, so it reads as ran out whatever the record still says (as the API words it).
    const state = waiting && nowMs >= i.expiresAt ? "expired" : waiting ? "pending" : null;
    if (!state) return null;
    return {
      id: i.id,
      name,
      identity: i.identity.kind === "line" ? { kind: "line", id: i.identity.id } : { kind: "email", address: i.identity.address },
      state,
      createdAt: i.createdAt / 1000,
      expiresAt: i.expiresAt / 1000,
      link: state === "pending" ? `${PRACTICE_JOIN}${i.id}` : null,
    };
  }

  private cover(nowMs: number): ShopAway | null {
    const away = this.state.away;
    if (!away) return null;
    return { helperId: away.helperId, name: this.names[away.helperId] ?? "", until: away.until / 1000, inForce: coverAt(this.state, nowMs) !== null };
  }

  /** The shop's people at `now` (seconds), each a copy the caller cannot change them through. Invites newest first. */
  list(shop: string, now: number): ShopPeople {
    const nowMs = now * 1000;
    return {
      shop,
      owner: { name: OWNER, devices: 1, identity: { ...OWNER_ACCOUNT } },
      helpers: this.state.helpers.map((h) => {
        const seen = h.sessions.map((s) => this.devices[s]?.lastSeenAt).filter((v): v is number => typeof v === "number");
        return {
          id: h.id,
          name: this.names[h.id] ?? "",
          identity: h.identity.kind === "line" ? { kind: "line", id: h.identity.id } : { kind: "email", address: h.identity.address },
          joinedAt: h.joinedAt / 1000,
          devices: h.sessions.length,
          lastSeenAt: seen.length > 0 ? Math.max(...seen) : null,
          hours: this.hours[h.id] ? { ...this.hours[h.id]! } : null,
          mayHours: this.mayHours.has(h.id),
          sees: helperSees(h),
        };
      }),
      invites: this.state.invites
        .map((i) => this.invite(i, nowMs))
        .filter((i): i is ShopInvite => i !== null)
        .sort((a, b) => b.createdAt - a.createdAt),
      away: this.cover(nowMs),
    };
  }

  /** Opens an approval-core ask for inviting one account, after running the same preflight checks (item 327b). */
  openInviteApproval(shop: string, name: unknown, identity: unknown, now: number): PeopleResult<InviteApproval> {
    const kept = helperNameOf(name);
    if (!kept) return refused("invalid_name", "A name is 1 to 80 letters.");
    const who = identityOk(identity);
    if (!who) return refused("bad_identity", "Write a LINE ID, or an email address.");
    // Run rules preflight on a dry id without mutating state so is_owner / already_invited / already_helper / helper_limit fail up front.
    const check = makeInvite(this.state, "practice-preflight", who, now * 1000, OWNER_ACCOUNT);
    if (!check.ok) return refused(check.refused, `The invite was refused: ${check.refused}.`);
    const id = `practice-invite-ask-${++this.seq}`;
    const opened = openTransition(
      undefined,
      {
        id,
        kind: "message",
        expiresAt: now * 1000 + 600_000,
        detail: { action: "people.invite", tenant: shop, shopName: "Northlight Studio", name: kept, identity: who },
        options: [
          { id: "approve", label: "Approve invite", effect: "approve" },
          { id: "decline", label: "Cancel", effect: "decline" },
        ],
      },
      now * 1000,
    );
    if (!opened.result.ok || !opened.next) return refused("unavailable", "Could not open the invite approval.");
    this.inviteApprovals.set(id, { name: kept, identity: who, record: opened.next, consumed: false });
    return { ok: true, value: { id: opened.result.request.id, revision: opened.result.request.revision } };
  }

  /** Settles an open Practice invite approval strictly once through approval-core. */
  decideInviteApproval(approval: InviteApproval, approve: boolean, now: number): PeopleResult<Record<string, never>> {
    const held = this.inviteApprovals.get(approval.id);
    if (!held) return refused("approval_not_found", "That invite approval is no longer open.");
    const decided = decideTransition(
      held.record,
      {
        requestId: approval.id,
        seenRevision: approval.revision,
        optionId: approve ? "approve" : "decline",
        decidedBy: "practice-owner",
        role: "owner",
      },
      { now: now * 1000, running: {} },
    );
    if (!decided.result.ok) {
      return refused(
        decided.result.refused === "expired" ? "approval_expired" : decided.result.refused,
        decided.result.refused === "expired" ? "That invite approval ran out of time." : "That invite approval was already answered.",
      );
    }
    if (decided.next) held.record = decided.next;
    return { ok: true, value: {} };
  }

  /** An invite for one account, made at `now` (seconds). When `approval` is given, verifies and consumes it atomically. */
  makeInvite(name: unknown, identity: unknown, now: number, approval?: string): PeopleResult<ShopInvite> {
    const kept = helperNameOf(name);
    if (!kept) return refused("invalid_name", "A name is 1 to 80 letters.");
    const who = identityOk(identity);
    if (!who) return refused("bad_identity", "Write a LINE ID, or an email address.");
    let heldApproval: HeldInviteApproval | undefined;
    if (approval !== undefined) {
      const held = this.inviteApprovals.get(approval);
      if (!held) return refused("approval_not_found", "That invite approval is no longer open.");
      if (held.consumed) return refused("approval_consumed", "That invite approval was already used.");
      if (held.name !== kept || !sameIdentity(held.identity, who)) return refused("approval_mismatch", "That approval was for a different invite.");
      if (now * 1000 >= (held.record.request.expiresAt ?? 0)) return refused("approval_expired", "That invite approval ran out of time.");
      if (held.record.status !== "decided") return refused("approval_required", "Approve this invite first.");
      if (held.record.decision.optionId !== "approve") return refused("approval_declined", "That invite was not approved.");
      heldApproval = held;
    }
    const id = `practice-invite-${++this.seq}`;
    const made = makeInvite(this.state, id, who, now * 1000, OWNER_ACCOUNT);
    if (!made.ok) return refused(made.refused, `The invite was refused: ${made.refused}.`);
    const shown = this.invite(made.invite, now * 1000, kept);
    if (!shown) return refused("unavailable", "The invite could not be shown.");
    // Consume only after invite creation succeeds so a late refusal (already_invited, helper_limit) leaves the approval unconsumed.
    if (heldApproval) heldApproval.consumed = true;
    this.state = made.state;
    this.names = { ...this.names, [id]: kept };
    return { ok: true, value: shown };
  }

  /** Cancels an invite that waits. */
  cancelInvite(inviteId: unknown): PeopleResult<string> {
    const id = typeof inviteId === "string" ? inviteId : "";
    const done = revokeInvite(this.state, id);
    if (!done.ok) return refused(done.refused, done.refused === "unknown_invite" ? "That invite is gone." : "That invite was already used or cancelled.");
    this.state = done.state;
    return { ok: true, value: id };
  }

  /** Removes a helper: every session of theirs ends, their invites and their cover go, and their name stays with what they did. */
  remove(helperId: unknown): PeopleResult<ShopRemoval> {
    const id = typeof helperId === "string" ? helperId : "";
    const done = removeHelper(this.state, id);
    if (!done.ok) return refused(done.refused, "That person is not a helper.");
    this.state = done.state;
    // Their grant and their hours go with them, as the shop's record drops them.
    this.mayHours.delete(id);
    delete this.hours[id];
    return { ok: true, value: { helper: id, sessionsEnded: done.endSessions.length, invitesRevoked: done.revokedInvites.length, coverEnded: done.coverEnded } };
  }

  /** One current helper covers messages until `until` (seconds), which must be after `now`. */
  setAway(helperId: unknown, until: unknown, now: number): PeopleResult<ShopAway> {
    const id = typeof helperId === "string" ? helperId : "";
    const done = setAway(this.state, id, typeof until === "number" ? until * 1000 : Number.NaN, now * 1000);
    if (!done.ok) return refused(done.refused, done.refused === "bad_date" ? "Choose a day that has not passed yet." : "That person is not a helper.");
    this.state = done.state;
    const cover = this.cover(now * 1000);
    return cover ? { ok: true, value: cover } : refused("unavailable", "The cover could not be shown.");
  }

  /** Ends the cover, whoever it was for. */
  clearAway(): PeopleResult<null> {
    this.state = clearAway(this.state);
    return { ok: true, value: null };
  }

  /** Turns on or off whether a helper may write their usual hours. Turning it off takes the hours they wrote away. */
  allowHours(helperId: unknown, allowed: unknown): PeopleResult<{ helper: string; mayHours: boolean }> {
    const id = typeof helperId === "string" ? helperId : "";
    if (!this.state.helpers.some((h) => h.id === id)) return refused("not_a_helper", "That person is not a helper.");
    if (typeof allowed !== "boolean") return refused("invalid_request", "Say true or false.");
    if (allowed) this.mayHours.add(id);
    else {
      this.mayHours.delete(id);
      delete this.hours[id];
    }
    return { ok: true, value: { helper: id, mayHours: allowed } };
  }

  /** Each helper with the devices they are signed in on, last seen first. */
  security(shop: string): ShopSecurity {
    return {
      shop,
      helpers: this.state.helpers.map((h) => ({
        id: h.id,
        name: this.names[h.id] ?? "",
        devices: h.sessions
          .flatMap((session) => {
            const device = this.devices[session];
            return device ? [{ id: session, ...device }] : [];
          })
          .sort((a, b) => b.lastSeenAt - a.lastSeenAt),
      })),
    };
  }

  /** Signs one of a helper's devices out: that session ends (`endSession`, as the shop's record ends it), and no other. */
  signOutDevice(helperId: unknown, device: unknown): PeopleResult<{ helper: string; device: string }> {
    const id = typeof helperId === "string" ? helperId : "";
    const session = typeof device === "string" ? device : "";
    const done = endSession(this.state, id, session);
    if (!done.ok) return refused("unknown_device", "That device is not signed in any more.");
    this.state = done.state;
    delete this.devices[session];
    return { ok: true, value: { helper: id, device: session } };
  }

  /** What one helper may see: one switch at a time, exactly true or false, as the API takes it; the other keeps its stored value. */
  setAccess(helperId: unknown, access: unknown, on: unknown): PeopleResult<{ helper: string; sees: HelperSees }> {
    const id = typeof helperId === "string" ? helperId : "";
    if ((access !== "sales" && access !== "chats") || typeof on !== "boolean") return refused("invalid_request", "Say which switch, and true or false.");
    const done = setAccess(this.state, id, access, on);
    if (!done.ok) return refused(done.refused, "That person is not a helper.");
    this.state = done.state;
    return { ok: true, value: { helper: id, sees: { ...done.sees } } };
  }
}

/** The person's own place at Ran Pa Noi, the sample shop they help at, in Practice: Noi let them write their usual hours, and they
 *  have not yet. */
export class PracticeHelperPlace {
  private hours: UsualHours | null = null;

  read(shop: string) {
    return { shop, hours: this.hours ? { ...this.hours } : null, mayHours: true };
  }

  set(hours: unknown): PeopleResult<{ hours: UsualHours | null }> {
    const kept = hours === null ? null : hoursOk(hours);
    if (hours !== null && !kept) return refused("bad_hours", "Choose two different times of day.");
    this.hours = kept;
    return { ok: true, value: { hours: kept ? { ...kept } : null } };
  }
}
