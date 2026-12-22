// Needs you across the person's workspaces, and answering one ask, shared by `/app/` and the iPhone app (item 342c).
// Every read and every decision goes to one workspace with that workspace's own session, so an answer can never reach a
// workspace it was not asked in. Nothing here keeps anything: what was read lives in memory until the next read.
import { isUnknown, mayDecide, type OptionEffect, type WireDecision } from "@manut/approval-core";
import type { Who } from "../strings/app";
import { answerable, isAsk, optionFor, readDecision, readListing, verifyAskFreshness, type Left, type Outcome, type ShopApproval } from "./asks";
import type { CloudAnswer, CloudClient, CloudResult, CloudWorkspace } from "./client";
import type { WebAnswer } from "./companion";
import { endsSession } from "./reads";

/** One request of one workspace. */
export type Ask = { shop: CloudWorkspace; approval: ShopApproval };

/** Why a workspace's requests are not shown: it could not be read now, or the person's place in it ended. */
export type ShopProblem = { shop: CloudWorkspace; why: "unavailable" } | { shop: CloudWorkspace; why: "left"; left: Left };

export type NeedsRead =
  | {
      ok: true;
      /** Every request still waiting, oldest asked first, as the desktop's Needs you orders them. */
      asks: Ask[];
      /** The newest requests answered lately, or that nobody answered in time, newest first. */
      recent: Ask[];
      /** Every request the recent listings named as settled, before `recent` is cut to what is shown, as `shop/request`.
       *  A request that settled lately is known from this, not from the shown few. */
      settledIds: string[];
      /** The workspaces whose recent listing was read, so a request's absence from it is evidence only for those. */
      recentRead: string[];
      problems: ShopProblem[];
      /** How many entries could not be read at all. */
      unreadable: number;
      /** The workspaces as the last read of them said, when a session had to be opened again on the way; else null. */
      shops: CloudWorkspace[] | null;
    }
  /** No answer from the API: the phone is offline, or the API cannot be reached. */
  | { ok: false; why: "offline" }
  /** The sign-in has ended (`signed_out` when the workspaces were read again). */
  | { ok: false; why: "signed_out" };

/** Signals that a transport call failed for want of a network reply, distinct from an HTTP error answer. */
export class CloudOfflineError extends Error {
  constructor() {
    super("offline");
    this.name = "CloudOfflineError";
  }
}

/** The three calls reading and deciding approvals need, implemented by `/app/`'s `PilotApi` and the phone's `CloudClient`. */
export interface NeedsApi {
  approvals(shop: string, state: "open" | "recent"): Promise<WebAnswer>;
  decide(input: { shop: string; requestId: string; optionId: string; seenRevision: number }): Promise<WebAnswer>;
  /** Opens ended workspace sessions (`POST /v1/web/shops`). Absent when the host hands a refused session to its account check. */
  reopen?(): Promise<{ signedIn: true; shops: CloudWorkspace[] } | { signedIn: false }>;
}

/** Adapts the shared cloud client to `NeedsApi`. When `reopen` is false (the phone's reads), a 401 or non-`owner_only` 403
 *  notifies `onSessionEnded` instead of opening sessions itself, so the account card owns the one check. */
export function cloudNeedsApi(
  client: CloudClient,
  options: { reopen?: boolean; onSessionEnded?: (why?: "signed_out" | "session_ended") => void } = {},
): NeedsApi {
  const from = async (call: Promise<CloudResult<CloudAnswer>>): Promise<WebAnswer> => {
    const read = await call;
    if (!read.ok) {
      if (read.refusal.kind === "offline") throw new CloudOfflineError();
      return { status: 0, body: {} };
    }
    if (endsSession(read.value)) {
      const body = read.value.body;
      const err = typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>).error : undefined;
      options.onSessionEnded?.(read.value.status === 401 && err === "signed_out" ? "signed_out" : "session_ended");
    }
    return read.value;
  };
  const api: NeedsApi = {
    approvals: (shop, state) => from(client.approvals(shop, state)),
    decide: (input) =>
      from(client.decide({ workspace: input.shop, requestId: input.requestId, optionId: input.optionId, seenRevision: input.seenRevision })),
  };
  if (options.reopen !== false) {
    api.reopen = async () => {
      const read = await client.workspaces();
      if (!read.ok) {
        if (read.refusal.kind === "offline") throw new CloudOfflineError();
        throw new Error("workspaces_failed");
      }
      return read.value.signedIn ? { signedIn: true, shops: [...read.value.workspaces] } : { signedIn: false };
    };
  }
  return api;
}

/** True only when every workspace was read and every entry in them could be read. Home may say "Nothing needs you" only
 *  then: a workspace that failed to load, or an entry nothing could show, may hold a request that waits. */
export function readInFull(read: NeedsRead | null | undefined): boolean {
  return read?.ok === true && read.problems.length === 0 && read.unreadable === 0;
}

/** The requests Search may read. Customer text in a request is not removed by secret masking, so once the sign-in has ended
 *  no request goes to Search, even if the last read still sits in memory: another person may now hold the same device. */
export function searchableAsks(signedIn: boolean, read: NeedsRead | null | undefined): Ask[] {
  return signedIn && read?.ok ? read.asks : [];
}

/** How many answered requests "Answered lately" shows. */
const RECENT_SHOWN = 6;

class SignedOut extends Error {}

/** Reads every ready workspace's waiting requests and those answered lately, in parallel. When `api.reopen` is given, a
 *  workspace whose session the client no longer holds is opened again once, shared across every workspace of this read, and
 *  read again. */
export async function readNeeds(api: NeedsApi, shops: readonly CloudWorkspace[]): Promise<NeedsRead> {
  let reopened: Promise<CloudWorkspace[]> | null = null;
  let latest: CloudWorkspace[] | null = null;
  const reopen = () => {
    const open = api.reopen;
    if (!open) return null;
    reopened ??= open().then((session) => {
      if (!session.signedIn) throw new SignedOut();
      return (latest = [...session.shops]);
    });
    return reopened;
  };

  async function read(shop: CloudWorkspace, state: "open" | "recent") {
    for (let attempt = 0; ; attempt += 1) {
      let answer: WebAnswer;
      try {
        answer = await api.approvals(shop.id, state);
      } catch (err) {
        if (err instanceof CloudOfflineError) throw err;
        return { ok: false as const, why: "unavailable" as const };
      }
      const body =
        typeof answer.body === "object" && answer.body !== null && !Array.isArray(answer.body)
          ? (answer.body as Record<string, unknown>)
          : null;
      // Preserve an explicit 401 signed_out as a batch-level sign-out immediately rather than collapsing it or combining it
      // with another listing's private approvals.
      if (answer.status === 401 && body?.error === "signed_out") throw new SignedOut();
      const listing = readListing(answer);
      if (listing.ok || listing.why !== "session_ended" || attempt > 0) return listing;
      const opening = reopen();
      if (!opening) return listing;
      await opening.catch((err: unknown) => {
        if (err instanceof SignedOut || err instanceof CloudOfflineError) throw err;
      });
    }
  }

  try {
    const ready = shops.filter((shop) => shop.ready);
    const reads = await Promise.all(ready.map(async (shop) => ({ shop, open: await read(shop, "open"), recent: await read(shop, "recent") })));
    const asks: Ask[] = [];
    const recent: Ask[] = [];
    const settledIds: string[] = [];
    const recentRead: string[] = [];
    // A workspace whose session could not be opened (`ready: false`) was never read, so it may hold a request that waits:
    // it is a problem like one that failed to load, not an empty listing (CodeRabbit, 6 Dec 2026, on #509).
    const problems: ShopProblem[] = shops.filter((shop) => !shop.ready).map((shop) => ({ shop, why: "unavailable" as const }));
    let unreadable = 0;
    for (const { shop, open, recent: answered } of reads) {
      // A workspace either listing reports as left offers nothing: its role is no longer the person's to act on. A transient
      // failure of one listing keeps the other's approvals and records the problem so `readInFull` stays false.
      const gone = (!open.ok && open.why === "left") || (!answered.ok && answered.why === "left");
      if (open.ok && !gone) {
        unreadable += open.unreadable.length;
        for (const approval of open.approvals) if (isAsk(approval)) asks.push({ shop, approval });
      }
      if (answered.ok && !gone) {
        unreadable += answered.unreadable.length;
        recentRead.push(shop.id);
        for (const approval of answered.approvals) {
          if (isAsk(approval)) continue;
          recent.push({ shop, approval });
          settledIds.push(`${shop.id}/${approval.record.request.id}`);
        }
      }
      if (!open.ok || !answered.ok) {
        const left = !open.ok && open.why === "left" ? open.left : !answered.ok && answered.why === "left" ? answered.left : null;
        problems.push(left ? { shop, why: "left", left } : { shop, why: "unavailable" });
      }
    }
    const asked = (ask: Ask) => ask.approval.record.request.createdAt;
    asks.sort((a, b) => asked(a) - asked(b) || compare(a.approval.record.request.id, b.approval.record.request.id));
    recent.sort((a, b) => settledAt(b) - settledAt(a) || compare(b.approval.record.request.id, a.approval.record.request.id));
    return { ok: true, asks, recent: recent.slice(0, RECENT_SHOWN), settledIds, recentRead, problems, unreadable, shops: latest };
  } catch (err) {
    if (err instanceof SignedOut) return { ok: false, why: "signed_out" };
    if (err instanceof CloudOfflineError) return { ok: false, why: "offline" };
    throw err;
  }
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** When an answered request was settled, as its standing says: when it was decided, or ran out; else when it was asked. */
function settledAt(ask: Ask): number {
  const standing = ask.approval.standing;
  if (standing.state === "decided") return standing.decision.decidedAt;
  if (standing.state === "expired") return standing.expiredAt;
  return ask.approval.record.request.createdAt;
}

/** Whether the person may answer the ask, by approval-core's own rule for their role there: a helper decides messages and
 *  replies, and money, public posts, payment confirmations and commands wait for the owner. A kind this build does not
 *  know is decided by nobody here. */
export function mayAnswer(ask: Ask): boolean {
  const kind = ask.approval.record.request.kind;
  return !isUnknown(kind) && mayDecide(ask.shop.role, kind) && answerable(ask.approval) !== null;
}

/** Sends the person's answer to one ask through that workspace's own session, choosing the option by what it does. A
 *  workspace that no longer holds the session for it answers 401 before it reads the body, so nothing was decided: when
 *  `api.reopen` is given, the workspace is opened again once and the same answer sent once more only if the same session,
 *  workspace, role and account still hold. No answer at all is `unclear`, never taken for an answer that arrived or one that
 *  did not. */
export async function decideAsk(
  api: NeedsApi,
  ask: Ask,
  effect: OptionEffect,
  stillCurrent?: () => boolean,
): Promise<Outcome> {
  const request = answerable(ask.approval);
  const option = request ? optionFor(request, effect) : null;
  if (!request || !option) return { kind: "not_offered" };
  const input = { shop: ask.shop.id, requestId: request.id, optionId: option.id, seenRevision: request.revision };
  for (let attempt = 0; ; attempt += 1) {
    let raw: WebAnswer;
    let outcome: Outcome;
    try {
      raw = await api.decide(input);
      outcome = readDecision(raw, effect === "approve");
    } catch {
      return { kind: "unclear" };
    }
    const body = raw.body;
    const signedOut =
      raw.status === 401 &&
      typeof body === "object" &&
      body !== null &&
      !Array.isArray(body) &&
      (body as Record<string, unknown>).error === "signed_out";
    if (outcome.kind !== "session_ended" || signedOut || attempt > 0 || !api.reopen) return outcome;
    try {
      const session = await api.reopen();
      if (stillCurrent && !stillCurrent()) return outcome;
      if (!session.signedIn) return outcome;
      // Retry only when the reopened session still belongs to the exact workspace, role and account that began this decision.
      const same = session.shops.find(
        (shop) =>
          shop.id === ask.shop.id &&
          shop.ready &&
          shop.role === ask.shop.role &&
          // A missing account id on both sides is no proof of the same account: the answer is not sent again (rule 4).
          ask.shop.you !== null &&
          shop.you === ask.shop.you,
      );
      if (!same) return outcome;
    } catch {
      return outcome;
    }
  }
}

/** Who decided, as this person can be told: themselves (on any of their devices, or from the LINE link when they own the
 *  workspace), the workspace's owner, a helper (the client is not told helpers' names), or someone in a role this build
 *  does not know. */
export function whoDecided(decision: WireDecision, shop: CloudWorkspace): Who {
  const link = decision.decidedBy === "owner-link";
  if (isUnknown(decision.role)) return { kind: "someone" };
  if (decision.decidedBy === shop.you || (decision.role === "owner" && shop.role === "owner")) return { kind: "you", link };
  if (decision.role === "owner") return { kind: "owner", name: shop.ownerName, link };
  return { kind: "helper" };
}

/** Whether an outcome means the request is over, so the workspace is read again and the ask leaves Needs you. */
export function isOver(outcome: Outcome): boolean {
  return ["decided", "already", "changed", "superseded", "expired", "gone", "left"].includes(outcome.kind);
}

/** Options controlling pre-answer identity, workspace, revision, and online freshness rechecks (UX X03, #1127). */
export interface RecheckOptions {
  /** False while the device is offline: fails closed with nothing queued and zero network requests. */
  readonly online?: boolean;
  /** Current known workspace memberships for validating active role, account, readiness, and workspace scope. */
  readonly workspaces?: readonly CloudWorkspace[];
  /** Checked after every async step so a sign-out or workspace switch mid-recheck aborts cleanly. */
  readonly stillCurrent?: () => boolean;
}

/** Outcome of re-checking an approval's active revision and current permission before answering. */
export type RecheckResult =
  | { readonly ok: true; readonly ask: Ask }
  | {
      readonly ok: false;
      readonly reason: "offline" | "wrong_workspace" | "not_permitted" | "changed" | "already_decided" | "expired" | "superseded" | "outdated" | "gone" | "left" | "session_ended" | "unavailable";
      readonly outcome: Outcome;
      readonly latest?: ShopApproval;
    };

/** Re-checks workspace membership, current role permission, online state, and active server revision before deciding.
 *  Fails closed on offline, wrong/removed workspace, role downgrade, stale revision, or prior settlement. */
export async function recheckAskBeforeAnswer(
  api: NeedsApi,
  ask: Ask,
  options: RecheckOptions = {},
): Promise<RecheckResult> {
  if (options.online === false) {
    return { ok: false, reason: "offline", outcome: { kind: "unclear" } };
  }
  if (options.stillCurrent && !options.stillCurrent()) {
    return { ok: false, reason: "session_ended", outcome: { kind: "session_ended" } };
  }
  let currentShop = ask.shop;
  if (options.workspaces !== undefined) {
    const found = options.workspaces.find((w) => w.id === ask.shop.id);
    if (!found) {
      return { ok: false, reason: "wrong_workspace", outcome: { kind: "gone" } };
    }
    if (!found.ready) {
      return { ok: false, reason: "session_ended", outcome: { kind: "session_ended" } };
    }
    if (ask.shop.you !== null && found.you !== ask.shop.you) {
      return { ok: false, reason: "session_ended", outcome: { kind: "session_ended" } };
    }
    currentShop = found;
  }
  const kind = ask.approval.record.request.kind;
  if (isUnknown(kind)) {
    return { ok: false, reason: "outdated", outcome: { kind: "not_offered" } };
  }
  if (!mayDecide(currentShop.role, kind)) {
    return { ok: false, reason: "not_permitted", outcome: { kind: "not_permitted" } };
  }
  if (answerable(ask.approval) === null) {
    return { ok: false, reason: "outdated", outcome: { kind: "not_offered" } };
  }

  let openAnswer: WebAnswer;
  try {
    openAnswer = await api.approvals(currentShop.id, "open");
  } catch (err) {
    if (err instanceof CloudOfflineError) return { ok: false, reason: "offline", outcome: { kind: "unclear" } };
    return { ok: false, reason: "unavailable", outcome: { kind: "unclear" } };
  }
  if (options.stillCurrent && !options.stillCurrent()) {
    return { ok: false, reason: "session_ended", outcome: { kind: "session_ended" } };
  }
  const openListing = readListing(openAnswer);
  if (!openListing.ok) {
    if (openListing.why === "left") return { ok: false, reason: "left", outcome: { kind: "left", left: openListing.left } };
    if (openListing.why === "session_ended") return { ok: false, reason: "session_ended", outcome: { kind: "session_ended" } };
    return { ok: false, reason: "unavailable", outcome: { kind: "unclear" } };
  }

  const openCheck = verifyAskFreshness(ask.approval, openListing.approvals);
  if (openCheck.state === "fresh") {
    const refreshedAsk: Ask = { shop: currentShop, approval: openCheck.latest };
    if (!mayAnswer(refreshedAsk)) {
      return { ok: false, reason: "not_permitted", outcome: { kind: "not_permitted" }, latest: openCheck.latest };
    }
    return { ok: true, ask: refreshedAsk };
  }
  if (openCheck.state === "changed") {
    return { ok: false, reason: "changed", outcome: { kind: "changed" }, latest: openCheck.latest };
  }
  if (openCheck.state === "outdated") {
    return { ok: false, reason: "outdated", outcome: { kind: "not_offered" }, latest: openCheck.latest };
  }

  // Not listed as open: check recent listings to report whether another device already settled, expired, or withdrew it.
  let recentApprovals: ShopApproval[] = [];
  try {
    const recentAnswer = await api.approvals(currentShop.id, "recent");
    if (options.stillCurrent && !options.stillCurrent()) {
      return { ok: false, reason: "session_ended", outcome: { kind: "session_ended" } };
    }
    const recentListing = readListing(recentAnswer);
    if (!recentListing.ok && recentListing.why === "left") {
      return { ok: false, reason: "left", outcome: { kind: "left", left: recentListing.left } };
    }
    if (recentListing.ok) recentApprovals = recentListing.approvals;
  } catch (err) {
    if (err instanceof CloudOfflineError) return { ok: false, reason: "offline", outcome: { kind: "unclear" } };
  }

  const settledCheck = verifyAskFreshness(ask.approval, [], recentApprovals);
  if (settledCheck.state === "already_decided") {
    return {
      ok: false,
      reason: "already_decided",
      outcome: { kind: "already", decision: settledCheck.decision, action: null },
      latest: settledCheck.latest,
    };
  }
  if (settledCheck.state === "expired") {
    return { ok: false, reason: "expired", outcome: { kind: "expired", at: settledCheck.at }, latest: settledCheck.latest };
  }
  if (settledCheck.state === "superseded") {
    return { ok: false, reason: "superseded", outcome: { kind: "superseded", reason: settledCheck.reason }, latest: settledCheck.latest };
  }
  return { ok: false, reason: "gone", outcome: { kind: "gone" } };
}

/** Re-checks active revision, workspace scope, permission, and online state before submitting a cloud approval decision.
 *  Never dispatches POST /decision when the request has changed, settled elsewhere, or permission was revoked. */
export async function decideAskWithRecheck(
  api: NeedsApi,
  ask: Ask,
  effect: OptionEffect,
  options: RecheckOptions = {},
): Promise<Outcome> {
  const checked = await recheckAskBeforeAnswer(api, ask, options);
  if (!checked.ok) return checked.outcome;
  return decideAsk(api, checked.ask, effect, options.stillCurrent);
}
