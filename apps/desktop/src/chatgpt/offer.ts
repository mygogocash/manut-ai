// The one-time ChatGPT import offer (item 311d, updated in UX G01 #1110): never opens a blocking modal over Home after
// setup. Instead, finishing a first run arms the offer (`"pending"` in `manut.chatgptOffer`), and the offer renders inline
// once after the user's first completed live chat result (or anytime on an explicit request in chat or Settings › General).
// Nothing is read from disk or `chatStore` before the user selects an export file; storage holds only `manut.chatgptOffer`
// (`"pending"` while armed, `"1"` once shown, accepted, or dismissed) and `manut.chatgptOffer.dismissed` (bounded list of
// dismissed durable explicit-request scopes).
import { useSyncExternalStore } from "react";
import type { ImportRecord } from "../importPast/offer";
import type { ChatItem, MessageItem } from "../state/types";

const OFFER_KEY = "manut.chatgptOffer";
const OFFER_PENDING = "pending";
const OFFER_DONE = "1";
const EXPLICIT_DISMISSED_KEY = "manut.chatgptOffer.dismissed";
const PENDING_EXPLICIT_KEY = "manut.chatgptOffer.pendingExplicit";

/** Maximum characters inspected when matching an explicit chat request to import from ChatGPT. */
export const MAX_CHATGPT_MATCH_CHARS = 500;

/** Maximum dismissed explicit-request scopes (`shop:chat:msgId`) kept in memory and storage; oldest entries drop past this cap. */
export const MAX_DISMISSED_EXPLICIT_SCOPES = 200;

/** Maximum pending ephemeral dismissal fingerprints kept across reloads before `chat.opened` hydration; oldest entries drop past this cap. */
export const MAX_PENDING_EXPLICIT_SCOPES = 50;

/** Timestamp tolerance (seconds) when matching a pending pre-hydration dismissal against a hydrated runtime user message. */
export const PENDING_EXPLICIT_WINDOW_S = 120;

/** Maximum chat scopes tracked in memory as having completed a live assistant result in this app run. */
export const MAX_LIVE_RESULT_SCOPES = 200;

type OfferStatus = "unset" | "pending" | "done";

interface ActiveAutoOffer {
  shop: string | null;
  chat: string;
}

interface PendingExplicitEntry {
  shop: string;
  chat: string;
  hash: string;
  at: number;
  afterDurableId: string;
  occurrenceAfter: number;
  uncertainBefore?: number;
  boundScope?: string;
}

/** Maximum pending pre-hydration attempts retained for a single local message id (across resends of unknown steers). */
const MAX_PENDING_ATTEMPTS_PER_LOCAL = 10;

interface HeldDismissedEntry {
  scope: string;
  shop: string | null;
  chat: string;
  hash: string;
  at: number;
}

interface DismissedLocalRecord {
  scope: string;
  shop: string | null;
  chat: string;
  hash: string;
  at: number;
  entries: PendingExplicitEntry[];
  hasPriorUnknownEntry?: boolean;
}

let status: OfferStatus | null = null;
let activeAutoOffer: ActiveAutoOffer | null = null;
let dismissedExplicit: string[] | null = null;
let dismissedExplicitPersisted = true;
let dismissedEphemeralExplicit: string[] = [];
let pendingExplicit: PendingExplicitEntry[] | null = null;
const dismissedLocalPendingEntries = new Map<string, DismissedLocalRecord>();
const heldDismissedExplicit = new Map<string, HeldDismissedEntry>();
const pendingRetryTarget = new Map<string, string>();
let liveCompletedChats: string[] = [];

function setBoundedMap<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function pendingEntryKey(p: PendingExplicitEntry): string {
  return `${p.shop}\0${p.chat}\0${p.hash}\0${p.at}\0${p.afterDurableId}\0${p.occurrenceAfter}\0${p.uncertainBefore ?? 0}`;
}
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of listeners) fn();
}

function readStatus(): OfferStatus {
  if (status === null) {
    try {
      const raw = localStorage.getItem(OFFER_KEY);
      if (raw === OFFER_DONE) status = "done";
      else if (raw === OFFER_PENDING) status = "pending";
      else status = "unset";
    } catch {
      // Storage that cannot be read counts as done so the offer never nags repeatedly; Settings › General stays reachable.
      status = "done";
    }
  }
  return status;
}

function readDismissedExplicit(): string[] {
  if (dismissedExplicit === null) {
    try {
      const raw = localStorage.getItem(EXPLICIT_DISMISSED_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) {
        const unique: string[] = [];
        for (const item of parsed) {
          if (typeof item === "string" && item.length > 0 && !unique.includes(item)) unique.push(item);
        }
        dismissedExplicit = unique.slice(-MAX_DISMISSED_EXPLICIT_SCOPES);
      } else {
        dismissedExplicit = [];
      }
    } catch {
      dismissedExplicit = [];
    }
  }
  return dismissedExplicit;
}

/** Non-reversible 64-bit FNV-1a hex digest of normalized prompt text so pre-hydration reconciliation never writes raw
 *  user message text into localStorage. */
function hashPromptText(text: string): string {
  const norm = text.trim();
  let h1 = 0x811c9dc5;
  let h2 = 0x050c5d1f;
  for (let i = 0; i < norm.length; i += 1) {
    const code = norm.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code ^ ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

function samePendingExplicitEntry(a: PendingExplicitEntry, b: PendingExplicitEntry): boolean {
  return (
    a.shop === b.shop &&
    a.chat === b.chat &&
    a.hash === b.hash &&
    a.at === b.at &&
    a.afterDurableId === b.afterDurableId &&
    a.occurrenceAfter === b.occurrenceAfter &&
    (a.uncertainBefore ?? 0) === (b.uncertainBefore ?? 0) &&
    (a.boundScope ?? "") === (b.boundScope ?? "")
  );
}

function matchesPendingEntryIdentity(e: PendingExplicitEntry, d: PendingExplicitEntry): boolean {
  return (
    e.shop === d.shop &&
    e.chat === d.chat &&
    e.hash === d.hash &&
    e.at === d.at &&
    e.afterDurableId === d.afterDurableId &&
    e.occurrenceAfter === d.occurrenceAfter &&
    (e.uncertainBefore ?? 0) === (d.uncertainBefore ?? 0)
  );
}

function dedupePendingExplicit(entries: readonly PendingExplicitEntry[]): PendingExplicitEntry[] {
  const out: PendingExplicitEntry[] = [];
  for (const entry of entries) {
    const idx = out.findIndex((existing) => samePendingExplicitEntry(existing, entry));
    if (idx !== -1) out.splice(idx, 1);
    out.push(entry);
  }
  if (out.length <= MAX_PENDING_EXPLICIT_SCOPES) return out;
  // Evict oldest unbound entries first so boundScope retry targets survive past the cap until storage recovers;
  // only if more than MAX_PENDING_EXPLICIT_SCOPES bound retries exist (saturation), drop oldest bound retries too.
  let overflow = out.length - MAX_PENDING_EXPLICIT_SCOPES;
  const kept: PendingExplicitEntry[] = [];
  for (const entry of out) {
    if (overflow > 0 && entry.boundScope === undefined) {
      overflow -= 1;
      continue;
    }
    kept.push(entry);
  }
  if (kept.length > MAX_PENDING_EXPLICIT_SCOPES) {
    const dropCount = kept.length - MAX_PENDING_EXPLICIT_SCOPES;
    for (let i = 0; i < dropCount; i += 1) pendingRetryTarget.delete(pendingEntryKey(kept[i]!));
    return kept.slice(dropCount);
  }
  return kept;
}

function readPendingExplicit(): PendingExplicitEntry[] {
  if (pendingExplicit === null) {
    try {
      const raw = localStorage.getItem(PENDING_EXPLICIT_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) {
        const clean: PendingExplicitEntry[] = [];
        for (const entry of parsed) {
          if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
          const r = entry as Record<string, unknown>;
          const validAnchor = typeof r.afterDurableId === "string" && !isEphemeralMessageId(r.afterDurableId);
          if (
            typeof r.shop === "string" &&
            typeof r.chat === "string" &&
            r.chat.length > 0 &&
            typeof r.hash === "string" &&
            r.hash.length > 0 &&
            typeof r.at === "number" &&
            Number.isFinite(r.at) &&
            validAnchor &&
            typeof r.occurrenceAfter === "number" &&
            Number.isInteger(r.occurrenceAfter) &&
            r.occurrenceAfter >= 0
          ) {
            const rawUncertain = r.uncertainBefore;
            const validUncertain =
              rawUncertain === undefined ||
              (typeof rawUncertain === "number" && Number.isInteger(rawUncertain) && rawUncertain >= 0);
            if (!validUncertain) continue;
            const uncertainBefore = typeof rawUncertain === "number" && rawUncertain > 0 ? rawUncertain : 0;
            const expectedPrefix = `${r.shop}:${r.chat}:`;
            const rawBound = typeof r.boundScope === "string" ? r.boundScope : "";
            const boundId = rawBound.startsWith(expectedPrefix) ? rawBound.slice(expectedPrefix.length) : "";
            const boundScope = boundId.length > 0 && !isEphemeralMessageId(boundId) ? rawBound : undefined;
            clean.push({
              shop: r.shop,
              chat: r.chat,
              hash: r.hash,
              at: r.at,
              afterDurableId: r.afterDurableId as string,
              occurrenceAfter: r.occurrenceAfter,
              ...(uncertainBefore > 0 ? { uncertainBefore } : {}),
              ...(boundScope ? { boundScope } : {}),
            });
          }
        }
        pendingExplicit = dedupePendingExplicit(clean);
      } else {
        pendingExplicit = [];
      }
    } catch {
      pendingExplicit = [];
    }
  }
  return pendingExplicit;
}

function writePendingExplicit(next: PendingExplicitEntry[]): void {
  pendingExplicit = next;
  try {
    if (next.length === 0) localStorage.removeItem(PENDING_EXPLICIT_KEY);
    else localStorage.setItem(PENDING_EXPLICIT_KEY, JSON.stringify(next));
  } catch {
    /* no storage: stays in memory for this run */
  }
}

/** Whether a message id is an unhydrated client-local id (`local-N`) whose counter restarts at 0 on app restart. */
export function isEphemeralMessageId(messageId: string): boolean {
  return typeof messageId === "string" && messageId.startsWith("local-");
}

/** Stable workspace- and message-scoped key for an explicit inline ChatGPT import offer. */
export function explicitOfferScope(shop: string | null, chat: string, messageId: string): string {
  return `${shop ?? ""}:${chat}:${messageId}`;
}

function liveResultScope(shop: string | null, chat: string): string {
  return `${shop ?? ""}:${chat}`;
}

/** Whether the explicit inline offer for `scope` was already dismissed or accepted (either in-memory for an unhydrated
 *  `local-N` message in this run or persisted for a durable runtime message id). */
export function isExplicitChatgptOfferDismissed(scope: string): boolean {
  return scope.length > 0 && (dismissedEphemeralExplicit.includes(scope) || readDismissedExplicit().includes(scope));
}

/** Persists a durable explicit-offer dismissal scope into `manut.chatgptOffer.dismissed` (capped at
 *  `MAX_DISMISSED_EXPLICIT_SCOPES`). Returns `true` iff storage confirmed the write so callers never drop a pending
 *  fingerprint when durable storage is temporarily unavailable. */
function persistDismissedExplicit(scope: string): boolean {
  if (!scope) return false;
  const current = readDismissedExplicit();
  const alreadyPresent = current.includes(scope);
  if (alreadyPresent && dismissedExplicitPersisted) return true;
  const next = alreadyPresent ? current : [...current, scope].slice(-MAX_DISMISSED_EXPLICIT_SCOPES);
  dismissedExplicit = next;
  try {
    localStorage.setItem(EXPLICIT_DISMISSED_KEY, JSON.stringify(next));
    dismissedExplicitPersisted = true;
  } catch {
    /* no storage: stays dismissed in memory for this run */
    dismissedExplicitPersisted = false;
  }
  if (!alreadyPresent) emit();
  return dismissedExplicitPersisted;
}

/** Records an explicit inline offer scope as dismissed. Durable runtime ids persist in `manut.chatgptOffer.dismissed`
 *  (capped at `MAX_DISMISSED_EXPLICIT_SCOPES`); ephemeral `local-N` ids stay in memory only so restarting `localSeq` at 0
 *  never collides with a fresh request, and when chat history is loaded (`afterDurableId !== null`) record a hashed,
 *  positionally anchored pre-hydration fingerprint (`pending`) so reloading before `chat.opened` still promotes the
 *  hydrated runtime message id without matching fresh `local-N` sends. Unloaded chats (`afterDurableId === null`) keep
 *  ephemeral dismissals in memory for the current run and promote them to durable storage when a same-run `chat.opened`
 *  pairs the local row via `hydratedLocalPairs` (rows that stay unpaired, such as held `steerUnknown` rows skipped by
 *  `matchLocalTwins` or already-sent rows before a reload even if history later loads without pairing them, stay
 *  memory-only for the run). */
export function dismissExplicitChatgptOffer(
  scope: string,
  ephemeral = false,
  pending?: {
    shop: string | null;
    chat: string;
    text: string;
    at: number;
    held?: boolean;
    afterDurableId?: string | null;
    occurrenceAfter?: number;
    uncertainBefore?: number;
  },
): void {
  if (!scope) return;
  if (ephemeral) {
    let changed = false;
    if (!dismissedEphemeralExplicit.includes(scope)) {
      dismissedEphemeralExplicit = [...dismissedEphemeralExplicit, scope].slice(-MAX_DISMISSED_EXPLICIT_SCOPES);
      changed = true;
    }
    const lastColon = scope.lastIndexOf(":");
    const localId = lastColon >= 0 ? scope.slice(lastColon + 1) : scope;
    const hash = pending && typeof pending.text === "string" && pending.text.trim() ? hashPromptText(pending.text) : "";
    // Held/unsent rows stay in memory only until handoff or steer start so restarting or reordering a queue never leaves an orphan in localStorage.
    if (pending?.held) {
      if (isEphemeralMessageId(localId) && pending.chat && hash && Number.isFinite(pending.at)) {
        setBoundedMap(
          heldDismissedExplicit,
          localId,
          { scope, shop: pending.shop, chat: pending.chat, hash, at: pending.at },
          MAX_DISMISSED_EXPLICIT_SCOPES,
        );
      }
      if (changed) emit();
      return;
    }
    let savedEntry: PendingExplicitEntry | null = null;
    const afterDurableId =
      pending && typeof pending.afterDurableId === "string" && !isEphemeralMessageId(pending.afterDurableId)
        ? pending.afterDurableId
        : null;
    if (pending && pending.chat && hash && Number.isFinite(pending.at) && afterDurableId !== null) {
      const occurrenceAfter =
        typeof pending.occurrenceAfter === "number" && Number.isInteger(pending.occurrenceAfter) && pending.occurrenceAfter >= 0
          ? pending.occurrenceAfter
          : 0;
      const uncertainBefore =
        typeof pending.uncertainBefore === "number" &&
        Number.isInteger(pending.uncertainBefore) &&
        pending.uncertainBefore > 0
          ? pending.uncertainBefore
          : 0;
      const entry: PendingExplicitEntry = {
        shop: pending.shop ?? "",
        chat: pending.chat,
        hash,
        at: pending.at,
        afterDurableId,
        occurrenceAfter,
        ...(uncertainBefore > 0 ? { uncertainBefore } : {}),
      };
      writePendingExplicit(dedupePendingExplicit([...readPendingExplicit(), entry]));
      savedEntry = entry;
      changed = true;
    }
    if (isEphemeralMessageId(localId)) {
      setBoundedMap(
        dismissedLocalPendingEntries,
        localId,
        {
          scope,
          shop: pending?.shop ?? null,
          chat: pending?.chat ?? "",
          hash,
          at: pending && Number.isFinite(pending.at) ? pending.at : 0,
          entries: savedEntry ? [savedEntry] : [],
        },
        MAX_DISMISSED_EXPLICIT_SCOPES,
      );
    }
    if (changed) emit();
    return;
  }
  persistDismissedExplicit(scope);
}

function isEntryBound(oe: PendingExplicitEntry, cur: readonly PendingExplicitEntry[]): boolean {
  return (
    pendingRetryTarget.has(pendingEntryKey(oe)) ||
    cur.some((e) => matchesPendingEntryIdentity(e, oe) && e.boundScope !== undefined)
  );
}

/** Promotes an in-memory dismissal of a held local row into `manut.chatgptOffer.pendingExplicit` at the moment the row is
 *  handed off (`local.handoff`) or starts steering (`queue.steering`) when chat history is loaded (`afterDurableId !== null`).
 *  Unloaded chats (`afterDurableId === null`) stay in memory only (moving any held dismissal into `dismissedLocalPendingEntries`
 *  with `entries: []` so demotion or a later loaded-chat resend still works without writing unanchored storage entries).
 *  When `localId` already has persisted entries (e.g. a resent `queue.resend` row), preserves any already-bound `boundScope`;
 *  when `opts.preserveExisting` is true (an earlier steer had unknown delivery), preserves all prior active entries (bound or
 *  unbound) alongside a new attempt entry whose `uncertainBefore` counts only prior unbound attempts (never already-bound ones);
 *  otherwise replaces the prior entry in place unless already bound. */
export function promoteHeldExplicitDismissalToPending(
  localId: string,
  anchor: { afterDurableId: string | null; occurrenceAfter: number; uncertainBefore?: number; at?: number; text?: string },
  opts?: { preserveExisting?: boolean },
): void {
  const afterDurableId =
    typeof anchor.afterDurableId === "string" && !isEphemeralMessageId(anchor.afterDurableId)
      ? anchor.afterDurableId
      : null;
  const occurrenceAfter =
    typeof anchor.occurrenceAfter === "number" && Number.isInteger(anchor.occurrenceAfter) && anchor.occurrenceAfter >= 0
      ? anchor.occurrenceAfter
      : 0;
  const uncertainBefore =
    afterDurableId !== null &&
    typeof anchor.uncertainBefore === "number" &&
    Number.isInteger(anchor.uncertainBefore) &&
    anchor.uncertainBefore > 0
      ? anchor.uncertainBefore
      : 0;

  const heldEntry = heldDismissedExplicit.get(localId);
  if (heldEntry) {
    heldDismissedExplicit.delete(localId);
    const hash = typeof anchor.text === "string" && anchor.text.trim() ? hashPromptText(anchor.text) : heldEntry.hash;
    const nextAt = anchor.at !== undefined && Number.isFinite(anchor.at) ? anchor.at : heldEntry.at;
    if (afterDurableId === null) {
      setBoundedMap(
        dismissedLocalPendingEntries,
        localId,
        {
          scope: heldEntry.scope,
          shop: heldEntry.shop,
          chat: heldEntry.chat,
          hash,
          at: nextAt,
          entries: [],
          hasPriorUnknownEntry: false,
        },
        MAX_DISMISSED_EXPLICIT_SCOPES,
      );
      return;
    }
    const totalUncertain = uncertainBefore + (opts?.preserveExisting ? 1 : 0);
    const entry: PendingExplicitEntry = {
      shop: heldEntry.shop ?? "",
      chat: heldEntry.chat,
      hash,
      at: nextAt,
      afterDurableId,
      occurrenceAfter,
      ...(totalUncertain > 0 ? { uncertainBefore: totalUncertain } : {}),
    };
    writePendingExplicit(dedupePendingExplicit([...readPendingExplicit(), entry]));
    setBoundedMap(
      dismissedLocalPendingEntries,
      localId,
      {
        scope: heldEntry.scope,
        shop: heldEntry.shop,
        chat: heldEntry.chat,
        hash,
        at: nextAt,
        entries: [entry],
        hasPriorUnknownEntry: false,
      },
      MAX_DISMISSED_EXPLICIT_SCOPES,
    );
    return;
  }

  const existing = dismissedLocalPendingEntries.get(localId);
  if (!existing || afterDurableId === null) return;

  const hash = typeof anchor.text === "string" && anchor.text.trim() ? hashPromptText(anchor.text) : existing.hash;
  if (existing.entries.length === 0) {
    if (!existing.chat || !hash) return;
    const nextAt = anchor.at !== undefined && Number.isFinite(anchor.at) ? anchor.at : existing.at;
    const totalUncertain = uncertainBefore + (opts?.preserveExisting ? 1 : 0);
    const entry: PendingExplicitEntry = {
      shop: existing.shop ?? "",
      chat: existing.chat,
      hash,
      at: nextAt,
      afterDurableId,
      occurrenceAfter,
      ...(totalUncertain > 0 ? { uncertainBefore: totalUncertain } : {}),
    };
    writePendingExplicit(dedupePendingExplicit([...readPendingExplicit(), entry]));
    setBoundedMap(
      dismissedLocalPendingEntries,
      localId,
      {
        scope: existing.scope,
        shop: existing.shop,
        chat: existing.chat,
        hash,
        at: nextAt,
        entries: [entry],
        hasPriorUnknownEntry: false,
      },
      MAX_DISMISSED_EXPLICIT_SCOPES,
    );
    return;
  }

  const cur = readPendingExplicit();
  const hasBound = existing.entries.some((oe) => isEntryBound(oe, cur));
  // Repeated notification for the same attempt: keep an already-resolved durable target untouched.
  if (!opts?.preserveExisting && hasBound) return;

  if (opts?.preserveExisting) {
    const priorActive = existing.entries.filter((oe) => cur.some((e) => matchesPendingEntryIdentity(e, oe)));
    const priorUnbound = priorActive.filter((oe) => !isEntryBound(oe, cur));
    const nextAt =
      anchor.at !== undefined && Number.isFinite(anchor.at) ? anchor.at : (priorActive[priorActive.length - 1]?.at ?? existing.at);
    // Idempotency for repeated notifications of the exact same resend attempt.
    const lastActive = priorActive[priorActive.length - 1];
    if (lastActive && !isEntryBound(lastActive, cur)) {
      const expectedUncertainIfRepeat = uncertainBefore + Math.max(0, priorUnbound.length - 1);
      if (
        lastActive.hash === hash &&
        lastActive.at === nextAt &&
        lastActive.afterDurableId === afterDurableId &&
        lastActive.occurrenceAfter === occurrenceAfter &&
        (lastActive.uncertainBefore ?? 0) === expectedUncertainIfRepeat
      ) {
        return;
      }
    }
    // Never count already-bound entries in totalUncertain (they are already matched to durable messages at or before afterDurableId).
    const totalUncertain = uncertainBefore + priorUnbound.length;
    const nextEntry: PendingExplicitEntry = {
      shop: existing.shop ?? "",
      chat: existing.chat,
      hash,
      at: nextAt,
      afterDurableId,
      occurrenceAfter,
      ...(totalUncertain > 0 ? { uncertainBefore: totalUncertain } : {}),
    };
    const allEntries = [...priorActive, nextEntry];
    let overflow = Math.max(0, allEntries.length - MAX_PENDING_ATTEMPTS_PER_LOCAL);
    const evicted: PendingExplicitEntry[] = [];
    const keptEntries: PendingExplicitEntry[] = [];
    // Never evict bound entries; evict oldest unbound entries past MAX_PENDING_ATTEMPTS_PER_LOCAL first.
    for (const entry of allEntries) {
      if (overflow > 0 && entry !== nextEntry && !isEntryBound(entry, cur)) {
        evicted.push(entry);
        overflow -= 1;
      } else {
        keptEntries.push(entry);
      }
    }
    for (const ev of evicted) pendingRetryTarget.delete(pendingEntryKey(ev));
    const withoutEvicted =
      evicted.length > 0
        ? cur.filter((e) => !(e.boundScope === undefined && evicted.some((ev) => matchesPendingEntryIdentity(e, ev))))
        : cur;
    writePendingExplicit(dedupePendingExplicit([...withoutEvicted, nextEntry]));
    setBoundedMap(
      dismissedLocalPendingEntries,
      localId,
      {
        scope: existing.scope,
        shop: existing.shop,
        chat: existing.chat,
        hash,
        at: nextAt,
        entries: keptEntries,
        hasPriorUnknownEntry: priorActive.length > 0,
      },
      MAX_DISMISSED_EXPLICIT_SCOPES,
    );
    return;
  }

  const lastOld = existing.entries[existing.entries.length - 1]!;
  const nextAt = anchor.at !== undefined && Number.isFinite(anchor.at) ? anchor.at : lastOld.at;
  const refreshed: PendingExplicitEntry = {
    shop: existing.shop ?? "",
    chat: existing.chat,
    hash,
    at: nextAt,
    afterDurableId,
    occurrenceAfter,
    ...(uncertainBefore > 0 ? { uncertainBefore } : {}),
  };
  for (const oe of existing.entries) pendingRetryTarget.delete(pendingEntryKey(oe));
  const withoutOld = cur.filter((e) => !existing.entries.some((oe) => matchesPendingEntryIdentity(e, oe)));
  writePendingExplicit(dedupePendingExplicit([...withoutOld, refreshed]));
  setBoundedMap(
    dismissedLocalPendingEntries,
    localId,
    {
      scope: existing.scope,
      shop: existing.shop,
      chat: existing.chat,
      hash,
      at: nextAt,
      entries: [refreshed],
      hasPriorUnknownEntry: false,
    },
    MAX_DISMISSED_EXPLICIT_SCOPES,
  );
}

/** Demotes a rejected steer's pending explicit entry back into in-memory `heldDismissedExplicit` when the row stays queued,
 *  so restarting while re-queued leaves no orphan in storage. */
export function demotePendingExplicitToHeld(localId: string): void {
  const dismissedSelf = dismissedLocalPendingEntries.get(localId);
  if (!dismissedSelf) return;
  dismissedLocalPendingEntries.delete(localId);
  if (dismissedSelf.entries.length > 0) {
    const cur = readPendingExplicit();
    for (const d of dismissedSelf.entries) {
      if (!isEntryBound(d, cur)) pendingRetryTarget.delete(pendingEntryKey(d));
    }
    const filtered = cur.filter(
      (e) => !(e.boundScope === undefined && dismissedSelf.entries.some((d) => matchesPendingEntryIdentity(e, d))),
    );
    if (filtered.length !== cur.length) writePendingExplicit(filtered);
  }
  if (dismissedSelf.chat && dismissedSelf.hash) {
    setBoundedMap(
      heldDismissedExplicit,
      localId,
      {
        scope: dismissedSelf.scope,
        shop: dismissedSelf.shop,
        chat: dismissedSelf.chat,
        hash: dismissedSelf.hash,
        at: dismissedSelf.entries[dismissedSelf.entries.length - 1]?.at ?? dismissedSelf.at,
      },
      MAX_DISMISSED_EXPLICIT_SCOPES,
    );
  }
}

/** Removes all unbound persisted pending fingerprints for a local send confirmed not delivered (dropped held row,
 *  `queue.unsent`, `drafts.cleared`, `shop.switched`, or unmatched errored/steerUnknown row on `chat.opened`), keeping its
 *  in-memory dismissal when `keepInMemoryDismissal` is true so a visible bubble does not re-open a dismissed card. */
export function clearLocalPendingExplicitDismissal(localId: string, opts?: { keepInMemoryDismissal?: boolean }): void {
  let emitted = false;
  const heldSelf = heldDismissedExplicit.get(localId);
  if (heldSelf) {
    heldDismissedExplicit.delete(localId);
    if (!opts?.keepInMemoryDismissal && dismissedEphemeralExplicit.includes(heldSelf.scope)) {
      dismissedEphemeralExplicit = dismissedEphemeralExplicit.filter((s) => s !== heldSelf.scope);
      emitted = true;
    }
  }
  const dismissedSelf = dismissedLocalPendingEntries.get(localId);
  if (dismissedSelf) {
    dismissedLocalPendingEntries.delete(localId);
    if (!opts?.keepInMemoryDismissal && dismissedEphemeralExplicit.includes(dismissedSelf.scope)) {
      dismissedEphemeralExplicit = dismissedEphemeralExplicit.filter((s) => s !== dismissedSelf.scope);
      emitted = true;
    }
    if (dismissedSelf.entries.length > 0) {
      const cur = readPendingExplicit();
      for (const d of dismissedSelf.entries) {
        if (!isEntryBound(d, cur)) pendingRetryTarget.delete(pendingEntryKey(d));
      }
      const filtered = cur.filter(
        (e) => !(e.boundScope === undefined && dismissedSelf.entries.some((d) => matchesPendingEntryIdentity(e, d))),
      );
      if (filtered.length !== cur.length) {
        writePendingExplicit(filtered);
        emitted = true;
      }
    }
  }
  if (emitted) emit();
}

/** Discards only the newest unbound retry attempt for `localId` (e.g. a confirmed-refused second steer or failed resend on
 *  a row whose earlier steer had unknown delivery). When `entries.length > 1`, preserves earlier unknown attempt entry(ies);
 *  when `entries.length === 1 && !hasPriorUnknownEntry` (row was dismissed only after `queue.resend`), demotes back to held
 *  when `opts.demoteIfHeld` is true or removes the single entry from storage otherwise. */
export function discardLatestPendingAttempt(
  localId: string,
  opts?: { demoteIfHeld?: boolean; keepInMemoryDismissal?: boolean },
): void {
  const dismissedSelf = dismissedLocalPendingEntries.get(localId);
  if (!dismissedSelf || dismissedSelf.entries.length === 0) return;
  if (dismissedSelf.entries.length === 1) {
    if (dismissedSelf.hasPriorUnknownEntry) return;
    if (opts?.demoteIfHeld) {
      demotePendingExplicitToHeld(localId);
    } else {
      clearLocalPendingExplicitDismissal(localId, { keepInMemoryDismissal: opts?.keepInMemoryDismissal });
    }
    return;
  }
  const latest = dismissedSelf.entries[dismissedSelf.entries.length - 1]!;
  const latestKey = pendingEntryKey(latest);
  const cur = readPendingExplicit();
  if (isEntryBound(latest, cur)) return;
  pendingRetryTarget.delete(latestKey);
  const remainingEntries = dismissedSelf.entries.slice(0, -1);
  setBoundedMap(
    dismissedLocalPendingEntries,
    localId,
    { ...dismissedSelf, entries: remainingEntries },
    MAX_DISMISSED_EXPLICIT_SCOPES,
  );
  const filtered = cur.filter((e) => !(e.boundScope === undefined && matchesPendingEntryIdentity(e, latest)));
  if (filtered.length !== cur.length) {
    writePendingExplicit(filtered);
    emit();
  }
}

/** Whether any pending explicit dismissal attempt for `localId` was just matched/bound during
 *  `reconcilePendingExplicitChatgptOffers` or already carries a persisted/in-memory `boundScope` retry target. */
export function isLocalPendingMatchedOrBound(localId: string, matchedKeys?: ReadonlySet<string>): boolean {
  const dismissedSelf = dismissedLocalPendingEntries.get(localId);
  if (!dismissedSelf || dismissedSelf.entries.length === 0) return false;
  const cur = readPendingExplicit();
  return dismissedSelf.entries.some((entry) => {
    const key = pendingEntryKey(entry);
    return Boolean(matchedKeys?.has(key) || isEntryBound(entry, cur));
  });
}

/** Releases in-memory tracking for a local send confirmed delivered during `chat.opened`, removes any other unbound &
 *  unmatched attempt entries whose send time predates `opts.snapshotSinceMs`, and preserves any active `boundScope` retry
 *  target or newer resend attempt. Returns `true` iff no unresolved unbound resend attempt remains
 *  (`stillPendingUnboundEntries.length === 0`). */
export function confirmLocalSendDelivered(
  localId: string,
  matchedKeys?: ReadonlySet<string>,
  opts?: { snapshotSinceMs?: number },
): boolean {
  heldDismissedExplicit.delete(localId);
  const dismissedSelf = dismissedLocalPendingEntries.get(localId);
  if (!dismissedSelf) return true;
  if (dismissedSelf.entries.length === 0) {
    dismissedLocalPendingEntries.delete(localId);
    return true;
  }
  const cur = readPendingExplicit();
  const stillBoundEntries: PendingExplicitEntry[] = [];
  const stillPendingUnboundEntries: PendingExplicitEntry[] = [];
  const unusedEntries: PendingExplicitEntry[] = [];
  for (const entry of dismissedSelf.entries) {
    const key = pendingEntryKey(entry);
    if (isEntryBound(entry, cur)) {
      stillBoundEntries.push(entry);
    } else if (matchedKeys?.has(key)) {
      // Matched and persisted to durable storage.
    } else if (opts?.snapshotSinceMs !== undefined && entry.at * 1000 >= opts.snapshotSinceMs) {
      // Stale snapshot predating a newer resend attempt: keep this attempt pending.
      stillPendingUnboundEntries.push(entry);
    } else {
      unusedEntries.push(entry);
    }
  }
  if (unusedEntries.length > 0) {
    for (const u of unusedEntries) pendingRetryTarget.delete(pendingEntryKey(u));
    const filtered = cur.filter(
      (e) => !(e.boundScope === undefined && unusedEntries.some((u) => matchesPendingEntryIdentity(e, u))),
    );
    if (filtered.length !== cur.length) {
      writePendingExplicit(filtered);
      emit();
    }
  }
  const keptEntries = [...stillBoundEntries, ...stillPendingUnboundEntries];
  if (keptEntries.length === 0) {
    dismissedLocalPendingEntries.delete(localId);
  } else {
    setBoundedMap(
      dismissedLocalPendingEntries,
      localId,
      { ...dismissedSelf, entries: keptEntries },
      MAX_DISMISSED_EXPLICIT_SCOPES,
    );
  }
  return stillPendingUnboundEntries.length === 0;
}

/** Reconciles an in-memory dismissal of an unhydrated `local-N` message onto its durable runtime id when history hydration
 *  replaces the local row (`applyOpened`), persisting the durable scope so dismissal survives reloads and workspace switches.
 *  Immediately retires older unbound (or same-scope) `pendingExplicit` entries for `localId` on success while keeping entries
 *  bound to a different durable scope — and, when `opts.preserveNewerAttempts` is set, newer unbound resend attempts with
 *  `at * 1000 >= opts.snapshotSinceMs` — intact for `reconcilePendingExplicitChatgptOffers`. When durable storage fails,
 *  binds the newest older entry (or writes a single bound retry record when none exists) to `durableScope` without touching
 *  other-bound or newer-attempt entries. Returns `true` iff no newer unbound resend attempt remains pending. */
export function reconcileExplicitChatgptOfferId(
  shop: string | null,
  chat: string,
  localId: string,
  durableId: string,
  opts?: { snapshotSinceMs?: number; preserveNewerAttempts?: boolean },
): boolean {
  const dismissedSelf = dismissedLocalPendingEntries.get(localId);
  heldDismissedExplicit.delete(localId);
  const oldScope = explicitOfferScope(shop, chat, localId);
  if (!dismissedEphemeralExplicit.includes(oldScope)) {
    dismissedLocalPendingEntries.delete(localId);
    return true;
  }
  dismissedEphemeralExplicit = dismissedEphemeralExplicit.filter((s) => s !== oldScope);
  const durableScope = explicitOfferScope(shop, chat, durableId);
  if (isEphemeralMessageId(durableId)) {
    dismissedLocalPendingEntries.delete(localId);
    dismissExplicitChatgptOffer(durableScope, true);
    return true;
  }
  const persisted = persistDismissedExplicit(durableScope);
  if (!dismissedSelf || dismissedSelf.entries.length === 0) {
    dismissedLocalPendingEntries.delete(localId);
    if (!persisted && chat.length > 0) {
      const retryEntry: PendingExplicitEntry = {
        shop: shop ?? "",
        chat,
        hash: dismissedSelf?.hash || hashPromptText(durableId),
        at: dismissedSelf && Number.isFinite(dismissedSelf.at) ? dismissedSelf.at : 0,
        afterDurableId: "",
        occurrenceAfter: 0,
        boundScope: durableScope,
      };
      setBoundedMap(pendingRetryTarget, pendingEntryKey(retryEntry), durableScope, MAX_PENDING_EXPLICIT_SCOPES);
      writePendingExplicit(dedupePendingExplicit([...readPendingExplicit(), retryEntry]));
    }
    return true;
  }
  const entries = dismissedSelf.entries;
  const cur = readPendingExplicit();
  const isBoundOther = (entry: PendingExplicitEntry): boolean => {
    const k = pendingEntryKey(entry);
    const retryScope = pendingRetryTarget.get(k);
    if (retryScope !== undefined && retryScope !== durableScope) return true;
    return cur.some(
      (e) => matchesPendingEntryIdentity(e, entry) && e.boundScope !== undefined && e.boundScope !== durableScope,
    );
  };
  const boundOtherEntries: PendingExplicitEntry[] = [];
  const newerUnboundEntries: PendingExplicitEntry[] = [];
  const olderEntries: PendingExplicitEntry[] = [];
  for (const d of entries) {
    if (isBoundOther(d)) {
      boundOtherEntries.push(d);
    } else if (
      Boolean(opts?.preserveNewerAttempts) &&
      opts?.snapshotSinceMs !== undefined &&
      !isEntryBound(d, cur) &&
      d.at * 1000 >= opts.snapshotSinceMs
    ) {
      newerUnboundEntries.push(d);
    } else {
      olderEntries.push(d);
    }
  }
  if (persisted) {
    for (const d of olderEntries) pendingRetryTarget.delete(pendingEntryKey(d));
    const filtered = cur.filter(
      (e) =>
        boundOtherEntries.some((b) => matchesPendingEntryIdentity(e, b)) ||
        newerUnboundEntries.some((n) => matchesPendingEntryIdentity(e, n)) ||
        !olderEntries.some((o) => matchesPendingEntryIdentity(e, o)),
    );
    if (filtered.length !== cur.length) writePendingExplicit(filtered);
  } else if (olderEntries.length > 0) {
    const latestOlder = olderEntries[olderEntries.length - 1]!;
    const dropOlder = olderEntries.slice(0, -1);
    for (const d of dropOlder) {
      if (!isEntryBound(d, cur)) pendingRetryTarget.delete(pendingEntryKey(d));
    }
    let mutated = false;
    let boundLatest = false;
    const updated: PendingExplicitEntry[] = [];
    for (const e of cur) {
      if (
        dropOlder.some((d) => matchesPendingEntryIdentity(e, d)) &&
        e.boundScope === undefined &&
        !pendingRetryTarget.has(pendingEntryKey(e))
      ) {
        mutated = true;
        continue;
      }
      if (matchesPendingEntryIdentity(e, latestOlder)) {
        mutated = true;
        boundLatest = true;
        setBoundedMap(pendingRetryTarget, pendingEntryKey(e), durableScope, MAX_PENDING_EXPLICIT_SCOPES);
        updated.push({ ...e, boundScope: durableScope });
        continue;
      }
      updated.push(e);
    }
    if (!boundLatest && chat.length > 0) {
      const retryEntry: PendingExplicitEntry = {
        shop: shop ?? "",
        chat,
        hash: dismissedSelf.hash || hashPromptText(durableId),
        at: Number.isFinite(dismissedSelf.at) ? dismissedSelf.at : 0,
        afterDurableId: "",
        occurrenceAfter: 0,
        boundScope: durableScope,
      };
      setBoundedMap(pendingRetryTarget, pendingEntryKey(retryEntry), durableScope, MAX_PENDING_EXPLICIT_SCOPES);
      updated.push(retryEntry);
      mutated = true;
    }
    if (mutated) writePendingExplicit(dedupePendingExplicit(updated));
  } else if (chat.length > 0) {
    const retryEntry: PendingExplicitEntry = {
      shop: shop ?? "",
      chat,
      hash: dismissedSelf.hash || hashPromptText(durableId),
      at: Number.isFinite(dismissedSelf.at) ? dismissedSelf.at : 0,
      afterDurableId: "",
      occurrenceAfter: 0,
      boundScope: durableScope,
    };
    setBoundedMap(pendingRetryTarget, pendingEntryKey(retryEntry), durableScope, MAX_PENDING_EXPLICIT_SCOPES);
    writePendingExplicit(dedupePendingExplicit([...cur, retryEntry]));
  }
  if (newerUnboundEntries.length > 0) {
    setBoundedMap(
      dismissedLocalPendingEntries,
      localId,
      { ...dismissedSelf, entries: [...boundOtherEntries, ...newerUnboundEntries] },
      MAX_DISMISSED_EXPLICIT_SCOPES,
    );
    return false;
  }
  dismissedLocalPendingEntries.delete(localId);
  return true;
}

function findClosestUndismissed(
  durableUsers: readonly { id: string; hash: string; ts: number }[],
  shop: string | null,
  chat: string,
  p: PendingExplicitEntry,
): { id: string; hash: string; ts: number } | undefined {
  let bestDist = Infinity;
  let target: { id: string; hash: string; ts: number } | undefined;
  for (const m of durableUsers) {
    if (m.hash !== p.hash) continue;
    const dist = Math.abs(m.ts - p.at);
    if (dist > PENDING_EXPLICIT_WINDOW_S) continue;
    if (isExplicitChatgptOfferDismissed(explicitOfferScope(shop, chat, m.id))) continue;
    if (dist <= bestDist) {
      bestDist = dist;
      target = m;
    }
  }
  return target;
}

type AnchoredMatchResult =
  | { kind: "match"; target: { id: string; hash: string; ts: number } }
  | { kind: "ambiguous" }
  | { kind: "none" };

function findAnchoredTarget(
  matches: readonly { id: string; hash: string; ts: number }[],
  shop: string | null,
  chat: string,
  p: PendingExplicitEntry,
): AnchoredMatchResult {
  const uncertainBefore = p.uncertainBefore ?? 0;
  if (uncertainBefore === 0) {
    const candidate = matches[p.occurrenceAfter];
    return candidate !== undefined && Math.abs(candidate.ts - p.at) <= PENDING_EXPLICIT_WINDOW_S
      ? { kind: "match", target: candidate }
      : { kind: "none" };
  }
  const minIdx = p.occurrenceAfter;
  const maxIdx = Math.min(p.occurrenceAfter + uncertainBefore, matches.length - 1);
  if (minIdx > maxIdx) return { kind: "none" };
  const eligible: { id: string; hash: string; ts: number }[] = [];
  for (let idx = minIdx; idx <= maxIdx; idx += 1) {
    const m = matches[idx]!;
    if (Math.abs(m.ts - p.at) > PENDING_EXPLICIT_WINDOW_S) continue;
    if (isExplicitChatgptOfferDismissed(explicitOfferScope(shop, chat, m.id))) continue;
    eligible.push(m);
  }
  if (eligible.length === 1) return { kind: "match", target: eligible[0]! };
  if (eligible.length > 1) return { kind: "ambiguous" };
  return { kind: "none" };
}

/** Matches hydrated durable runtime user messages on `chat.opened` against pending pre-hydration dismissals persisted before
 *  a reload for loaded chats using positional `(afterDurableId, occurrenceAfter, uncertainBefore?)` anchoring, promoting
 *  each matched durable runtime id into `manut.chatgptOffer.dismissed` and consuming the pending entry. Never matches
 *  ephemeral `local-N` sends so a fresh send after restart never collides. Unbound entries whose send time is at or after
 *  `opts.snapshotSinceMs` stay pending so a stale snapshot never consumes a newer retry's dismissal against an earlier copy
 *  (already-bound `boundScope` entries always retry persisting their known durable target). Returns the set of
 *  `pendingEntryKey` values that were matched to a real durable message (consumed or bound with `boundScope`, not retired
 *  as ambiguous). */
export function reconcilePendingExplicitChatgptOffers(
  shop: string | null,
  chat: string,
  messages: readonly { id: string; role: string; text: string; ts: number }[],
  opts?: { snapshotSinceMs?: number },
): Set<string> {
  const matchedKeys = new Set<string>();
  const cur = readPendingExplicit();
  if (cur.length === 0 || messages.length === 0) return matchedKeys;
  const durableUsers: { id: string; hash: string; ts: number }[] = [];
  for (const m of messages) {
    if (
      m &&
      m.role === "user" &&
      typeof m.id === "string" &&
      m.id.length > 0 &&
      !isEphemeralMessageId(m.id) &&
      !m.id.startsWith("seed-") &&
      typeof m.text === "string" &&
      m.text.trim().length > 0 &&
      typeof m.ts === "number" &&
      Number.isFinite(m.ts)
    ) {
      durableUsers.push({ id: m.id, hash: hashPromptText(m.text), ts: m.ts });
    }
  }
  if (durableUsers.length === 0) return matchedKeys;

  const shopKey = shop ?? "";
  const nextRemaining: PendingExplicitEntry[] = [];
  let mutated = false;
  for (const p of cur) {
    if (p.shop !== shopKey || p.chat !== chat) {
      nextRemaining.push(p);
      continue;
    }
    const pKey = pendingEntryKey(p);
    const boundScope = p.boundScope ?? pendingRetryTarget.get(pKey);
    if (boundScope !== undefined) {
      // Previously matched to boundScope when writing manut.chatgptOffer.dismissed failed: only retry persisting boundScope
      // so the retained fingerprint can never match a second identical message within ±120s (even across restarts).
      matchedKeys.add(pKey);
      if (persistDismissedExplicit(boundScope)) {
        mutated = true;
        pendingRetryTarget.delete(pKey);
      } else {
        setBoundedMap(pendingRetryTarget, pKey, boundScope, MAX_PENDING_EXPLICIT_SCOPES);
        nextRemaining.push(p.boundScope === boundScope ? p : { ...p, boundScope });
      }
      continue;
    }
    if (opts?.snapshotSinceMs !== undefined && p.at * 1000 >= opts.snapshotSinceMs) {
      nextRemaining.push(p);
      continue;
    }
    let target: { id: string; hash: string; ts: number } | undefined;
    if (p.afterDurableId === "") {
      // Start-of-chat anchor (chatLoaded was true with no preceding durable message): index across all matching-hash
      // durable messages (or the [occurrenceAfter, occurrenceAfter + uncertainBefore] interval when uncertain predecessors exist).
      const matches = durableUsers.filter((m) => m.hash === p.hash);
      const res = findAnchoredTarget(matches, shop, chat, p);
      if (res.kind === "ambiguous") {
        mutated = true;
        continue;
      }
      if (res.kind === "match") target = res.target;
    } else {
      const anchorIdx = durableUsers.findIndex((m) => m.id === p.afterDurableId);
      if (anchorIdx !== -1) {
        // Anchored strictly after a durable message: index across all matching-hash durable messages after the anchor
        // (or the uncertainBefore interval when uncertain predecessors exist).
        const matches = durableUsers.slice(anchorIdx + 1).filter((m) => m.hash === p.hash);
        const res = findAnchoredTarget(matches, shop, chat, p);
        if (res.kind === "ambiguous") {
          mutated = true;
          continue;
        }
        if (res.kind === "match") target = res.target;
      } else {
        // Paginated tail where the anchor scrolled off: pick the non-dismissed match within window closest in timestamp (ties -> newest).
        target = findClosestUndismissed(durableUsers, shop, chat, p);
      }
    }
    if (!target) {
      nextRemaining.push(p);
      continue;
    }
    matchedKeys.add(pKey);
    const targetScope = explicitOfferScope(shop, chat, target.id);
    if (persistDismissedExplicit(targetScope)) {
      mutated = true;
    } else {
      setBoundedMap(pendingRetryTarget, pKey, targetScope, MAX_PENDING_EXPLICIT_SCOPES);
      nextRemaining.push({ ...p, boundScope: targetScope });
      mutated = true;
    }
  }
  if (mutated) {
    writePendingExplicit(nextRemaining);
    emit();
  }
  return matchedKeys;
}

/** Marks that a live (non-hydrated, non-replay) assistant result completed in `{ shop, chat }` during this run, so
 *  restored chat history alone never claims or burns the pending one-time offer. */
export function recordLiveChatResult(shop: string | null, chat: string): void {
  const key = liveResultScope(shop, chat);
  if (liveCompletedChats.includes(key)) return;
  liveCompletedChats = [...liveCompletedChats, key].slice(-MAX_LIVE_RESULT_SCOPES);
  emit();
}

/** Whether `{ shop, chat }` has completed a live assistant result in this run. */
export function hasLiveChatResult(shop: string | null, chat: string): boolean {
  return liveCompletedChats.includes(liveResultScope(shop, chat));
}

/** Whether the one-time offer was already made or dismissed on this computer. Storage that cannot be read says yes, so
 *  the offer is never drawn again and again over someone whose storage fails: the rows in Settings are still there. */
export function chatgptOfferMade(): boolean {
  return readStatus() === "done";
}

/** Whether the one-time inline offer is armed and waiting for the user's first completed result. */
export function chatgptOfferPending(): boolean {
  return readStatus() === "pending";
}

/** Arms the one-time inline offer when a first-time user completes or skips initial setup. No-op if already offered. */
export function armChatgptOffer(): void {
  if (readStatus() !== "unset") return;
  status = "pending";
  try {
    localStorage.setItem(OFFER_KEY, OFFER_PENDING);
  } catch {
    /* no storage: stays armed in memory for this run only */
  }
  emit();
}

/** The offer was made: it does not appear automatically again. */
export function markChatgptOffered(): void {
  if (readStatus() === "done") return;
  status = "done";
  try {
    localStorage.setItem(OFFER_KEY, OFFER_DONE);
  } catch {
    /* no storage: stays marked done until the app is closed */
  }
  emit();
}

/** Claims the one-time auto inline offer for the given workspace and chat, marking `manut.chatgptOffer` done immediately so
 *  reloading or switching workspaces can never show it a second time, while keeping it visible in this chat until dismissed,
 *  accepted, or scoped away. Idempotent for the same `{ shop, chat }` so React StrictMode double-effects keep it visible. */
export function claimChatgptAutoOffer(shop: string | null, chat: string): boolean {
  if (activeAutoOffer && activeAutoOffer.shop === shop && activeAutoOffer.chat === chat) return true;
  if (readStatus() !== "pending") return false;
  activeAutoOffer = { shop, chat };
  status = "done";
  try {
    localStorage.setItem(OFFER_KEY, OFFER_DONE);
  } catch {
    /* no storage: stays marked done in memory */
  }
  emit();
  return true;
}

/** Whether this workspace and chat currently owns the active one-time inline offer. */
export function isActiveChatgptAutoOffer(shop: string | null, chat: string): boolean {
  return activeAutoOffer !== null && activeAutoOffer.shop === shop && activeAutoOffer.chat === chat;
}

/** Closes the currently shown one-time inline offer (after Yes or Not now). */
export function dismissChatgptAutoOffer(): void {
  if (!activeAutoOffer) return;
  activeAutoOffer = null;
  emit();
}

/** Clears any active auto inline offer when the person switches to a different workspace or chat, so switching back never resurrects it. */
export function clearChatgptAutoOfferOnScopeChange(shop: string | null, chat?: string): void {
  if (activeAutoOffer && (activeAutoOffer.shop !== shop || (chat !== undefined && activeAutoOffer.chat !== chat))) {
    activeAutoOffer = null;
    emit();
  }
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useChatgptOfferMade(): boolean {
  return useSyncExternalStore(subscribe, chatgptOfferMade, chatgptOfferMade);
}

export function useChatgptOfferPending(): boolean {
  return useSyncExternalStore(subscribe, chatgptOfferPending, chatgptOfferPending);
}

export function useActiveChatgptAutoOffer(shop: string | null, chat: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => isActiveChatgptAutoOffer(shop, chat),
    () => isActiveChatgptAutoOffer(shop, chat),
  );
}

export function useExplicitChatgptOfferDismissed(scope: string | null): boolean {
  return useSyncExternalStore(
    subscribe,
    () => scope !== null && isExplicitChatgptOfferDismissed(scope),
    () => scope !== null && isExplicitChatgptOfferDismissed(scope),
  );
}

export function useHasLiveChatResult(shop: string | null, chat: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => hasLiveChatResult(shop, chat),
    () => hasLiveChatResult(shop, chat),
  );
}

/** For tests: forget what was read, active inline claim, ephemeral/pending dismissals, and live completion markers. */
export function resetChatgptOfferForTests(): void {
  status = null;
  activeAutoOffer = null;
  dismissedExplicit = null;
  dismissedExplicitPersisted = true;
  dismissedEphemeralExplicit = [];
  pendingExplicit = null;
  dismissedLocalPendingEntries.clear();
  heldDismissedExplicit.clear();
  pendingRetryTarget.clear();
  liveCompletedChats = [];
}

/** Whether a launch is eligible for the ChatGPT offer: first-run setup is out of the way, the offer was not made yet,
 *  and Bring over's own coding offer is not still waiting to open on this launch. */
export function shouldOfferChatgpt(o: { firstRun: boolean; made: boolean; bring: ImportRecord; bringComes: boolean }): boolean {
  if (o.firstRun || o.made) return false;
  return !(o.bringComes && !o.bring.offered);
}

/** Whether the one-time inline ChatGPT offer should appear now: eligible, armed after first run, and a first live chat
 *  result has completed so the offer never blocks the first composer or burns on restored history. */
export function shouldShowInlineChatgptOffer(o: {
  firstRun: boolean;
  pending: boolean;
  made: boolean;
  bring: ImportRecord;
  bringComes: boolean;
  hasResult: boolean;
}): boolean {
  if (!o.pending || !o.hasResult) return false;
  return shouldOfferChatgpt(o);
}

/** What the offer remembers of the first-run setup within this run of the app: `saw` that it was open, and `finished` once it
 *  closed after being open. A launch that begins with the setup already done never finishes one. */
export interface SetupSeen {
  saw: boolean;
  finished: boolean;
}

export function setupSeen(s: SetupSeen, firstRun: boolean): SetupSeen {
  if (firstRun) return s.saw ? s : { saw: true, finished: false };
  return s.saw && !s.finished ? { saw: true, finished: true } : s;
}

/** Whether a chat has at least one completed assistant result following a user message (ignoring pre-seeded demo
 *  history, in-flight turns, partial/stopped answers, and watch notices). Paired with `hasLiveChatResult` so restored
 *  history never claims the pending offer on its own. */
export function hasCompletedChatResult(items: readonly ChatItem[] | undefined, running: boolean): boolean {
  if (running || !items || items.length === 0) return false;
  let sawUser = false;
  for (const item of items) {
    if (!item || typeof item.id !== "string") continue;
    if (item.kind === "user" && !item.error && !item.held && !item.id.startsWith("seed-")) {
      sawUser = true;
      continue;
    }
    if (
      sawUser &&
      item.kind === "assistant" &&
      !item.partial &&
      !item.watch &&
      !item.id.startsWith("seed-") &&
      typeof item.text === "string" &&
      item.text.trim().length > 0
    ) {
      return true;
    }
  }
  return false;
}

function isUserMessageForAnchor(item: ChatItem | undefined): item is MessageItem {
  return Boolean(
    item &&
      item.kind === "user" &&
      typeof item.id === "string" &&
      item.id.length > 0 &&
      !item.id.startsWith("seed-") &&
      typeof item.text === "string" &&
      item.text.trim().length > 0,
  );
}

function isEligibleUserMessage(item: ChatItem | undefined): item is MessageItem {
  return isUserMessageForAnchor(item) && !item.error;
}

/** Computes the positional anchor (`afterDurableId`, `occurrenceAfter`, `uncertainBefore`) for `targetId` inside `items`,
 *  ignoring other still-held non-`steerUnknown` rows (which have not been sent to the server yet). For loaded chats
 *  (`afterDurableId !== null`), definitely-sent predecessors count into `occurrenceAfter` while `steerUnknown`/`error`
 *  predecessors count into `uncertainBefore` so reconciliation searches `[occurrenceAfter, occurrenceAfter + uncertainBefore]`.
 *  For unloaded chats with no preceding durable message (`afterDurableId === null`), returns `occurrenceAfter: 0` and
 *  `uncertainBefore: 0` so callers keep the dismissal in memory only without persisting an unanchored entry. When
 *  `opts.asAppended` is true (e.g. a steer moving after every already-sent row per `queue.ts`), scans all sent,
 *  `steerUnknown`, or errored user rows across `items` except `targetId` itself. */
export function computePendingAnchor(
  items: readonly ChatItem[] | undefined,
  targetId: string,
  chatLoaded = true,
  opts?: { asAppended?: boolean },
): { afterDurableId: string | null; occurrenceAfter: number; uncertainBefore: number } | null {
  if (!items || items.length === 0) return null;
  const idx = items.findIndex((i) => isEligibleUserMessage(i) && i.id === targetId);
  if (idx < 0) return null;
  const item = items[idx] as MessageItem;
  const sent = typeof item.sent === "string" ? item.sent : item.text;
  const targetHash = hashPromptText(sent);
  let foundDurableId: string | null = null;
  let definiteEphemeralSameHash = 0;
  let uncertainEphemeralSameHash = 0;
  const start = opts?.asAppended ? items.length - 1 : idx - 1;
  for (let j = start; j >= 0; j -= 1) {
    const prev = items[j];
    if (!isUserMessageForAnchor(prev) || prev.id === targetId || (prev.held && !prev.steerUnknown)) continue;
    if (!isEphemeralMessageId(prev.id)) {
      if (prev.error) continue;
      foundDurableId = prev.id;
      break;
    }
    const prevSent = typeof prev.sent === "string" ? prev.sent : prev.text;
    if (hashPromptText(prevSent) === targetHash) {
      if (prev.steerUnknown || prev.error) {
        uncertainEphemeralSameHash += 1;
      } else {
        definiteEphemeralSameHash += 1;
      }
    }
  }
  const afterDurableId = foundDurableId !== null ? foundDurableId : chatLoaded ? "" : null;
  const occurrenceAfter = afterDurableId !== null ? definiteEphemeralSameHash : 0;
  const uncertainBefore = afterDurableId !== null ? uncertainEphemeralSameHash : 0;
  return { afterDurableId, occurrenceAfter, uncertainBefore };
}

/** Returns the newest non-seeded user message in a chat timeline along with its positional anchor (`afterDurableId`,
 *  `occurrenceAfter`, and `uncertainBefore`), used to detect and unambiguously reconcile explicit ChatGPT import requests
 *  across reloads. Ignores preceding still-held non-`steerUnknown` rows (which are not on the server yet). */
export function latestChatUserMessage(
  items: readonly ChatItem[] | undefined,
  chatLoaded = true,
): {
  id: string;
  text: string;
  sent: string;
  ts: number;
  held: boolean;
  leaving: boolean;
  steerUnknown: boolean;
  afterDurableId: string | null;
  occurrenceAfter: number;
  uncertainBefore: number;
} | null {
  if (!items || items.length === 0) return null;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (!isEligibleUserMessage(item)) continue;
    const sent = typeof item.sent === "string" ? item.sent : item.text;
    const anchor = computePendingAnchor(items, item.id, chatLoaded) ?? {
      afterDurableId: chatLoaded ? "" : null,
      occurrenceAfter: 0,
      uncertainBefore: 0,
    };
    return {
      id: item.id,
      text: item.text,
      sent,
      ts: item.ts,
      held: Boolean(item.held),
      leaving: Boolean(item.leaving),
      steerUnknown: Boolean(item.steerUnknown),
      afterDurableId: anchor.afterDurableId,
      occurrenceAfter: anchor.occurrenceAfter,
      uncertainBefore: anchor.uncertainBefore,
    };
  }
  return null;
}

const MENTIONS_CHATGPT = /\bchat\s*gpt\b|แชตจีพีที|แชทจีพีที/i;

/** Unambiguous import/export intent across EN, TH, JA, KO, and ZH. */
const SPECIFIC_IMPORT_INTENT =
  /\b(?:import|bring\s*over|bring\s+in|bring\s+my|migrate|export)\b|นำเข้า|ย้ายแชต|ย้ายประวัติ|ดึงแชต|ส่งออก|取り込|インポート|移行|持ち込|エクスポート|가져오|불러오|옮기|이전|내보내|导入|迁移|带入|转移|导出/i;

/** Generic English action verbs require ChatGPT-history/import context so prompts like "Move the ChatGPT draft into my notes" do not match. */
const GENERIC_EN_IMPORT_VERB = /\b(?:move|transfer|load|upload)\b/i;
const CHATGPT_HISTORY_CONTEXT =
  /\b(?:from\s+chat\s*gpt|chat\s*gpt\s+(?:chats?|conversations?|history|export|data|memor(?:y|ies)|zip)|chats?|conversations?|history|export|over|into\s+manut)\b/i;

const NEGATED_IMPORT =
  /\b(?:don['\u2019]?t|do\s+not|never|no\s+need\s+to|not\s+going\s+to|stop)\s+(?:(?:ever|really|actually|just|even|yet|now|again|please|want\s+to|need\s+to|try\s+to)\s+)*(?:import|bring|migrate|transfer|move|export|load|upload)\b|(?:ไม่|อย่า)[^.,!?\n]{0,16}(?:นำเข้า|ย้าย|ดึง|ส่งออก)|(?:取り込ま|持ち込ま|インポートし|移行し|エクスポートし)(?:ない|なくて|ません|たくない)|(?:取り込み|持ち込み|インポート|移行|エクスポート)(?:は|も)?(?:しない|しません|不要|いらない|いりません)|(?:가져오|불러오|옮기|내보내|이전하)지|(?:가져올|불러올|옮길|내보낼|이전할)\s*필요\s*없|(?:가져오기|불러오기|옮기기|내보내기|이전)\s*(?:는|은)?\s*필요\s*없|(?:不要|不用|不想|不需要)\s*(?:导入|迁移|带入|转移|导出)/i;

// Lookbehind-free Chinese 别 refusal check (macOS 11 Safari forbids regex lookbehinds in built bundles).
const ZH_BIE_NEGATED_IMPORT = /别\s*(?:导入|迁移|带入|转移|导出)/g;
const ZH_FEN_WORD_PREFIX = /[部成身充十水养]/;

function hasZhBieNegation(text: string): boolean {
  ZH_BIE_NEGATED_IMPORT.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ZH_BIE_NEGATED_IMPORT.exec(text)) !== null) {
    const idx = m.index;
    if (idx === 0 || text[idx - 1] !== "分") return true;
    if (idx >= 2 && ZH_FEN_WORD_PREFIX.test(text[idx - 2]!)) return true;
  }
  return false;
}

/** Matches an explicit user request in chat to import from ChatGPT (EN, TH, JA, KO, ZH). Pure and side-effect free:
 *  opening the inline offer never reads or accesses any file before selection and consent. */
export function matchChatgptImportRequest(text: string): boolean {
  const clean = text.trim();
  if (!clean || clean.length > MAX_CHATGPT_MATCH_CHARS) return false;
  if (!MENTIONS_CHATGPT.test(clean)) return false;
  if (NEGATED_IMPORT.test(clean) || hasZhBieNegation(clean)) return false;
  if (SPECIFIC_IMPORT_INTENT.test(clean)) return true;
  return GENERIC_EN_IMPORT_VERB.test(clean) && CHATGPT_HISTORY_CONTEXT.test(clean);
}
