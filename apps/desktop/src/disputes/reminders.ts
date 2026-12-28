// Dispute deadline reminders and sleep-wake coalescing (item 390, S4).
//
// Rules:
// - Remind at once ("now"), with 24 hours left ("24h"), and with 6 hours left ("6h"), each at most once per
//   (case, deadlineIso), through `showOutside` (`src/lib/notify.ts`).
// - Notification words name ONLY the marketplace and the time truly left, never the order number, notes, or paths.
// - Respect the "Notify me" setting (`notifyEnabled()`): when off, return false and leave buckets pending for catch-up.
// - If `showOutside` returns `false` (for example during quiet hours or before notification permission is granted),
//   do NOT mark the buckets as sent so the catch-up check delivers ONE reminder with the true time left once allowed.
// - If a notification succeeds but persisting `markReminded` fails, retain an in-memory delivery receipt so later
//   checks retry `markReminded` without re-sending the same notification.
// - Serialize checks so overlapping ticks, focus, or visibility events can never double-deliver a reminder, and
//   re-verify the live single case right before OS display (carrying `stillValid` through `showOutside`'s internal waits)
//   so a case closed, deleted, edited, or signed out in flight never notifies.
// - Never pass `focusOpen: true` to `showOutside`: returning to Manut AI from Seller Centre must not disturb an open
//   draft; only clicking the notification itself requests opening that case (tied to its workspace).
// - Only runs for an owned workspace while the app is open; from the moment sign-out starts, disputes stay suspended
//   (nothing syncs, reads, writes, or notifies) until a new authenticated session has begun and delivered fresh shops.
import { t } from "../i18n";
import { showOutside } from "../lib/notify";
import { runtimeKind, startedRuntime } from "../runtime";
import { onForgetShop, onSignedIn } from "../runtime/http";
import { getStore, notifyEnabled } from "../state/store";
import { computeDeadline, DAY_MS, HOUR_MS, MARKETPLACE_NAME } from "./deadlines";
import {
  beginDisputeSession,
  disputeSessionPhase,
  getDisputesHost,
  isDisputeSessionShut,
  MAX_CASES_PER_WORKSPACE,
  observeDisputeShops,
  onDisputeSessionChange,
  resolveDisputeScope,
  retryPendingDisputeClear,
  shutDisputeSession,
  syncDisputeRoles,
  type DisputesHost,
} from "./host";
import type { DisputeCase, Marketplace, ReminderBucket } from "./types";

const TICK_INTERVAL_MS = 30_000;
const MINUTE_MS = 60_000;

export interface PlannedReminder {
  readonly caseId: string;
  readonly marketplace: Marketplace;
  readonly deadlineIso: string;
  /** All buckets satisfied at `nowMs` that have not yet been marked for `deadlineIso`. */
  readonly bucketsToMark: readonly ReminderBucket[];
  /** True remaining milliseconds at `nowMs` (<= 0 when past due). */
  readonly remainingMs: number;
}

/**
 * Determine whether a single case needs a reminder at `nowMs`.
 * Coalesces all newly-due unsent buckets (e.g. after sleep or when a case is created with < 6h left) into ONE
 * reminder carrying the time truly left.
 */
export function planCaseReminder(c: DisputeCase, nowMs: number): PlannedReminder | null {
  if (c.outcome !== "open") return null;
  const eff = computeDeadline(c);
  if (eff.kind !== "known") return null;

  const remainingMs = eff.deadlineMs - nowMs;
  const dueBuckets: ReminderBucket[] = ["now"];
  if (remainingMs <= 24 * HOUR_MS) dueBuckets.push("24h");
  if (remainingMs <= 6 * HOUR_MS) dueBuckets.push("6h");

  const alreadySent =
    c.reminded.deadlineIso === eff.deadlineIso ? new Set<ReminderBucket>(c.reminded.buckets) : new Set<ReminderBucket>();

  const unsent = dueBuckets.filter((b) => !alreadySent.has(b));
  if (unsent.length === 0) return null;

  return {
    caseId: c.id,
    marketplace: c.marketplace,
    deadlineIso: eff.deadlineIso,
    bucketsToMark: unsent,
    remainingMs,
  };
}

/** Human-readable duration in the active app language, never leaking order numbers or timestamps. */
export function formatDurationText(absMs: number): string {
  const clamped = Math.max(0, absMs);
  if (clamped < MINUTE_MS) return t("dispute.time.lessThanMin");
  const totalMinutes = Math.floor(clamped / MINUTE_MS);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const mins = totalMinutes % 60;
  if (days > 0) {
    return hours > 0 ? t("dispute.time.daysHours", { d: days, h: hours }) : t("dispute.time.days", { d: days });
  }
  if (hours > 0) {
    return mins > 0 ? t("dispute.time.hoursMins", { h: hours, m: mins }) : t("dispute.time.hours", { h: hours });
  }
  return t("dispute.time.mins", { m: mins });
}

/**
 * Build notification title and body for a planned reminder.
 * Names the marketplace and the time truly left, never the order number, notes, or any path.
 */
export function formatReminderWords(plan: Pick<PlannedReminder, "marketplace" | "remainingMs">): {
  title: string;
  body: string;
} {
  const marketplace = MARKETPLACE_NAME[plan.marketplace];
  const title = t("dispute.notify.title", { marketplace });
  if (plan.remainingMs <= 0) {
    const overdue = formatDurationText(Math.abs(plan.remainingMs));
    return { title, body: t("dispute.notify.pastDue", { marketplace, time: overdue }) };
  }
  const left = formatDurationText(plan.remainingMs);
  return { title, body: t("dispute.notify.left", { marketplace, time: left }) };
}

export interface ReminderNotifier {
  send(
    plan: PlannedReminder,
    words: { title: string; body: string },
    open: () => void,
    stillValid?: () => boolean | Promise<boolean>,
  ): Promise<boolean>;
}

const defaultNotifier: ReminderNotifier = {
  async send(plan, words, open, stillValid) {
    if (!notifyEnabled()) return false;
    if (stillValid && !(await stillValid())) return false;
    // Pass focusOpen = false so switching back from Seller Centre never hijacks an open form draft.
    return showOutside(
      { kind: "notice", title: words.title, body: words.body },
      { open },
      `manut:dispute:${plan.caseId}`,
      false,
      1,
      stillValid,
    );
  },
};

export interface ReminderScope {
  workspace: string;
  owner: boolean;
  pending?: boolean;
}

export interface ReminderRunnerDeps {
  host?: () => DisputesHost;
  notifier?: ReminderNotifier;
  now?: () => number;
  getScope?: () => ReminderScope;
  syncRoles?: () => Promise<void>;
  onOpenCase?: (workspace: string, caseId: string) => void;
  onCasesUpdated?: () => void;
}

/**
 * Stateful reminder evaluator serialized on a single promise chain and guarded by generation numbers so concurrent
 * ticks, focus events, workspace switches, or sign-out can never double-deliver or act on a stale/closed case.
 */
export class DisputeReminderEngine {
  private generation = 0;
  private queue: Promise<void> = Promise.resolve();
  /** In-memory receipts for notifications already delivered whose `markReminded` write failed; bounded and wiped on reset. */
  private readonly pendingReceipts = new Map<string, { deadlineIso: string; buckets: Set<ReminderBucket> }>();
  private readonly hostFn: () => DisputesHost;
  private readonly notifier: ReminderNotifier;
  private readonly now: () => number;
  private readonly getScope: () => ReminderScope;
  private readonly syncRolesFn: (() => Promise<void>) | null;
  private readonly onOpenCase: (workspace: string, caseId: string) => void;
  private readonly onCasesUpdated: () => void;

  constructor(deps: ReminderRunnerDeps = {}) {
    this.hostFn = deps.host ?? getDisputesHost;
    this.notifier = deps.notifier ?? defaultNotifier;
    this.now = deps.now ?? Date.now;
    this.getScope =
      deps.getScope ??
      (() => {
        const state = getStore().getState();
        const connected = runtimeKind(startedRuntime()) === "http";
        return resolveDisputeScope(state.shops, connected);
      });
    this.syncRolesFn =
      deps.syncRoles !== undefined
        ? deps.syncRoles
        : deps.getScope
          ? null
          : () => {
              const state = getStore().getState();
              const connected = runtimeKind(startedRuntime()) === "http";
              return syncDisputeRoles(this.hostFn(), state.shops, connected);
            };
    this.onOpenCase =
      deps.onOpenCase ??
      ((workspace, caseId) => {
        if (isDisputeSessionShut()) return;
        selectedCaseFromNotification = { workspace, caseId };
        getStore().actions.openPage("artifacts");
        notifySelectionListeners();
      });
    this.onCasesUpdated = deps.onCasesUpdated ?? (() => notifyCaseDataListeners());
  }

  /** Invalidate all pending async reminder work and clear delivery receipts (called on sign-out or reset). */
  reset(): void {
    this.generation += 1;
    this.pendingReceipts.clear();
  }

  private stillInScope(gen: number, workspace: string): boolean {
    if (isDisputeSessionShut() || gen !== this.generation) return false;
    const s = this.getScope();
    return s.owner && !s.pending && s.workspace === workspace;
  }

  private recordPendingReceipt(key: string, deadlineIso: string, buckets: readonly ReminderBucket[]): void {
    const prev = this.pendingReceipts.get(key);
    const next = prev && prev.deadlineIso === deadlineIso ? new Set(prev.buckets) : new Set<ReminderBucket>();
    for (const b of buckets) next.add(b);
    if (!this.pendingReceipts.has(key) && this.pendingReceipts.size >= MAX_CASES_PER_WORKSPACE) {
      const oldest = this.pendingReceipts.keys().next().value;
      if (oldest !== undefined) this.pendingReceipts.delete(oldest);
    }
    this.pendingReceipts.set(key, { deadlineIso, buckets: next });
  }

  /** Evaluate all cases for the active owned workspace once, serialized so two checks never overlap. */
  checkOnce(): Promise<number> {
    if (isDisputeSessionShut()) return Promise.resolve(0);
    const gen = this.generation;
    const run = this.queue.then(() => this.runCheckOnce(gen));
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async runCheckOnce(gen: number): Promise<number> {
    if (isDisputeSessionShut() || gen !== this.generation) return 0;
    const scope = this.getScope();
    if (!scope.owner || scope.pending) return 0;

    if (this.syncRolesFn) {
      try {
        await this.syncRolesFn();
      } catch {
        return 0;
      }
      if (!this.stillInScope(gen, scope.workspace)) return 0;
    }

    let listed;
    try {
      listed = await this.hostFn().list(scope.workspace, "owner");
    } catch {
      return 0;
    }
    if (!this.stillInScope(gen, scope.workspace)) return 0;

    const nowMs = this.now();
    const candidates = listed.cases.filter((c) => planCaseReminder(c, nowMs) !== null);
    if (candidates.length === 0) return 0;

    let sent = 0;
    let marked = 0;
    for (const candidate of candidates) {
      if (!this.stillInScope(gen, scope.workspace)) break;
      const receiptKey = `${scope.workspace}\0${candidate.id}`;

      try {
        // Targeted single-case read right before notifying so we validate open/deleted/deadline state in O(1).
        const fresh = await this.hostFn().get(scope.workspace, "owner", candidate.id);
        if (!this.stillInScope(gen, scope.workspace)) break;
        if (!fresh || fresh.outcome !== "open") {
          this.pendingReceipts.delete(receiptKey);
          continue;
        }

        const plan = planCaseReminder(fresh, this.now());
        if (!plan) {
          this.pendingReceipts.delete(receiptKey);
          continue;
        }

        // Check whether every due bucket was already delivered in an earlier tick whose markReminded failed.
        const existingReceipt = this.pendingReceipts.get(receiptKey);
        const deliveredAlready =
          existingReceipt && existingReceipt.deadlineIso === plan.deadlineIso ? existingReceipt.buckets : null;
        if (deliveredAlready) {
          const unsentBuckets = plan.bucketsToMark.filter((b) => !deliveredAlready.has(b));
          if (unsentBuckets.length === 0) {
            await this.hostFn().markReminded(scope.workspace, "owner", plan.caseId, plan.deadlineIso, [
              ...deliveredAlready,
            ]);
            this.pendingReceipts.delete(receiptKey);
            marked += 1;
            continue;
          }
        }

        const trueRemaining = Date.parse(plan.deadlineIso) - this.now();
        const words = formatReminderWords({ marketplace: plan.marketplace, remainingMs: trueRemaining });
        const stillValid = async (): Promise<boolean> => {
          if (!this.stillInScope(gen, scope.workspace)) return false;
          try {
            const latest = await this.hostFn().get(scope.workspace, "owner", plan.caseId);
            if (!this.stillInScope(gen, scope.workspace)) return false;
            if (!latest || latest.outcome !== "open") return false;
            const latestPlan = planCaseReminder(latest, this.now());
            if (!latestPlan || latestPlan.deadlineIso !== plan.deadlineIso) return false;
            const rec = this.pendingReceipts.get(receiptKey);
            const recSet = rec && rec.deadlineIso === plan.deadlineIso ? rec.buckets : null;
            return latestPlan.bucketsToMark.some((b) => !recSet?.has(b));
          } catch {
            return false;
          }
        };

        const delivered = await this.notifier.send(
          plan,
          words,
          () => this.onOpenCase(scope.workspace, plan.caseId),
          stillValid,
        );
        if (!delivered) {
          // Quiet hours, Notify me off, missing permission, or invalidated in flight: keep pending for catch-up.
          continue;
        }

        // Record delivery immediately BEFORE persisting so a failed markReminded never triggers a duplicate notice.
        const combinedBuckets: ReminderBucket[] = deliveredAlready
          ? [...new Set<ReminderBucket>([...deliveredAlready, ...plan.bucketsToMark])]
          : [...plan.bucketsToMark];
        this.recordPendingReceipt(receiptKey, plan.deadlineIso, combinedBuckets);
        sent += 1;

        if (!this.stillInScope(gen, scope.workspace)) break;

        await this.hostFn().markReminded(
          scope.workspace,
          "owner",
          plan.caseId,
          plan.deadlineIso,
          combinedBuckets,
        );
        this.pendingReceipts.delete(receiptKey);
        marked += 1;
      } catch {
        /* best effort: damaged/removed case or failed mark write leaves pending receipt intact without crashing */
      }
    }
    if ((sent > 0 || marked > 0) && this.stillInScope(gen, scope.workspace)) {
      this.onCasesUpdated();
    }
    return sent;
  }
}

// ---- App-wide singleton wiring (for App.tsx, signOutClear.ts, and DisputesSection.tsx) ----------------------------

let selectedCaseFromNotification: { workspace: string; caseId: string } | null = null;
const selectionListeners = new Set<() => void>();
const dataListeners = new Set<() => void>();
const signOutListeners = new Set<() => void>();

function notifySelectionListeners(): void {
  for (const fn of [...selectionListeners]) fn();
}

function notifyCaseDataListeners(): void {
  for (const fn of [...dataListeners]) fn();
}

function notifySignOutListeners(): void {
  for (const fn of [...signOutListeners]) fn();
}

/** Read and consume a pending notification selection ONLY when it belongs to `workspace`. */
export function consumeNotificationCaseSelection(workspace: string): string | null {
  if (!selectedCaseFromNotification || selectedCaseFromNotification.workspace !== workspace) return null;
  const id = selectedCaseFromNotification.caseId;
  selectedCaseFromNotification = null;
  return id;
}

export function onDisputeSelectionRequest(fn: () => void): () => void {
  selectionListeners.add(fn);
  return () => selectionListeners.delete(fn);
}

export function onDisputeDataChanged(fn: () => void): () => void {
  dataListeners.add(fn);
  return () => dataListeners.delete(fn);
}

/** Notify mounted dispute views (such as `DisputesSection`) that a case or evidence pack changed elsewhere. */
export function emitDisputeDataChanged(): void {
  for (const fn of [...dataListeners]) {
    try {
      fn();
    } catch {
      /* keep notifying remaining listeners */
    }
  }
}

/** Subscribe to deliberate sign-out so mounted UI drops case data and open drafts immediately without reloading. */
export function onDisputeSignOut(fn: () => void): () => void {
  signOutListeners.add(fn);
  return () => signOutListeners.delete(fn);
}

let sharedEngine: DisputeReminderEngine | null = null;
let started = false;
let timer: ReturnType<typeof setInterval> | null = null;
let unsubStore: (() => void) | null = null;
let unsubSession: (() => void) | null = null;
let removeWindowListeners: (() => void) | null = null;

function engine(): DisputeReminderEngine {
  return (sharedEngine ??= new DisputeReminderEngine());
}

/** Trigger an immediate reminder check (e.g. right after saving a case with a new or changed deadline). */
export function triggerDisputeReminderCheck(): void {
  if (isDisputeSessionShut()) return;
  void engine().checkOnce();
}

function currentStoreShops(): unknown {
  const store = getStore();
  const state = store && typeof store.getState === "function" ? store.getState() : undefined;
  return state ? state.shops : undefined;
}

/**
 * Suspend all dispute access immediately, cancel any in-flight reminder work, revoke shell roles with a higher
 * monotonic sequence number, and wipe mounted UI state. Stays shut until a new authenticated sign-in starts.
 */
export function clearDisputeSessionState(): void {
  selectedCaseFromNotification = null;
  sharedEngine?.reset();
  void shutDisputeSession(getDisputesHost(), currentStoreShops());
  notifySignOutListeners();
}

// Keep dispute access shut on any non-deliberate session end too (expiry, helper removal) and lift suspension only
// once a fresh authenticated sign-in succeeds and delivers a new workspace list.
onForgetShop(() => {
  clearDisputeSessionState();
});
onSignedIn(() => {
  beginDisputeSession(currentStoreShops());
});

/** Start the background reminder loop once while the main window runs; syncs workspace roles from app start. */
export function startDisputeReminders(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  const syncFromStore = (): Promise<void> => {
    const state = getStore().getState();
    observeDisputeShops(state.shops);
    if (isDisputeSessionShut()) {
      void retryPendingDisputeClear(getDisputesHost());
      return Promise.reject(new Error("signed_out"));
    }
    const connected = runtimeKind(startedRuntime()) === "http";
    return syncDisputeRoles(getDisputesHost(), state.shops, connected);
  };
  const run = () => {
    void syncFromStore()
      .then(() => engine().checkOnce())
      .catch(() => undefined);
  };
  run();
  unsubStore = getStore().subscribe(() => {
    void syncFromStore().catch(() => undefined);
  });
  unsubSession = onDisputeSessionChange(() => {
    if (disputeSessionPhase() === "active") run();
  });
  timer = setInterval(run, TICK_INTERVAL_MS);
  const onVisible = () => {
    if (typeof document === "undefined" || document.visibilityState === "visible") run();
  };
  window.addEventListener("focus", run);
  document.addEventListener("visibilitychange", onVisible);
  removeWindowListeners = () => {
    window.removeEventListener("focus", run);
    document.removeEventListener("visibilitychange", onVisible);
  };
}

/** Test-only helper to stop the shared interval and listeners cleanly. */
export function stopDisputeRemindersForTest(): void {
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
  unsubStore?.();
  unsubStore = null;
  unsubSession?.();
  unsubSession = null;
  removeWindowListeners?.();
  removeWindowListeners = null;
  started = false;
  sharedEngine?.reset();
  sharedEngine = null;
  selectedCaseFromNotification = null;
}

export const REMINDER_DAY_MS = DAY_MS;
