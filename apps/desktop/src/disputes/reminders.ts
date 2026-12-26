// Dispute deadline reminders and sleep-wake coalescing (item 390, S4).
//
// Rules:
// - Remind at once ("now"), with 24 hours left ("24h"), and with 6 hours left ("6h"), each at most once per
//   (case, deadlineIso), through `showOutside` (`src/lib/notify.ts`).
// - Notification words name ONLY the marketplace and the time truly left — NEVER the order number, notes, or paths.
// - If the computer slept across one or more thresholds (e.g. both 24h and 6h fell due while asleep, or the deadline
//   passed while asleep), coalesce all newly due buckets into ONE reminder on waking with the time truly left, never
//   a queue of stale reminders.
// - Only runs for an owned workspace while the app is open; sign-out cancels in-flight work and clears state.
import { t } from "../i18n";
import { showOutside } from "../lib/notify";
import { runtimeKind, startedRuntime } from "../runtime";
import { getStore } from "../state/store";
import { computeDeadline, DAY_MS, HOUR_MS, MARKETPLACE_NAME } from "./deadlines";
import { getDisputesHost, resolveDisputeScope, type DisputesHost } from "./host";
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
 * Names the marketplace and the time truly left — NEVER the order number, notes, or any path.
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
  send(plan: PlannedReminder, words: { title: string; body: string }, open: () => void): Promise<boolean>;
}

const defaultNotifier: ReminderNotifier = {
  send(plan, words, open) {
    return showOutside(
      { kind: "notice", title: words.title, body: words.body },
      { open },
      `manut:dispute:${plan.caseId}`,
      true,
    );
  },
};

export interface ReminderRunnerDeps {
  host?: () => DisputesHost;
  notifier?: ReminderNotifier;
  now?: () => number;
  getScope?: () => { workspace: string; owner: boolean };
  onOpenCase?: (caseId: string) => void;
  onCasesUpdated?: () => void;
}

/**
 * Stateful reminder evaluator guarded by generation numbers and an in-flight set so concurrent ticks, workspace
 * switches, or sign-out never double-deliver a reminder or act on a stale workspace.
 */
export class DisputeReminderEngine {
  private generation = 0;
  private readonly inFlight = new Set<string>();
  private readonly hostFn: () => DisputesHost;
  private readonly notifier: ReminderNotifier;
  private readonly now: () => number;
  private readonly getScope: () => { workspace: string; owner: boolean };
  private readonly onOpenCase: (caseId: string) => void;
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
        const scope = resolveDisputeScope(state.shops, connected);
        return { workspace: scope.workspace, owner: scope.owner };
      });
    this.onOpenCase =
      deps.onOpenCase ??
      ((caseId) => {
        selectedCaseFromNotification = caseId;
        getStore().actions.openPage("artifacts");
        notifySelectionListeners();
      });
    this.onCasesUpdated = deps.onCasesUpdated ?? (() => notifyCaseDataListeners());
  }

  /** Invalidate all pending async reminder work (called on sign-out or workspace switch). */
  reset(): void {
    this.generation += 1;
    this.inFlight.clear();
  }

  /** Evaluate all cases for the active owned workspace once at `now()`, delivering at most one reminder per due case. */
  async checkOnce(): Promise<number> {
    const gen = this.generation;
    const scope = this.getScope();
    if (!scope.owner) return 0;

    let listed;
    try {
      listed = await this.hostFn().list(scope.workspace, "owner");
    } catch {
      return 0;
    }
    if (gen !== this.generation) return 0;
    const afterScope = this.getScope();
    if (!afterScope.owner || afterScope.workspace !== scope.workspace) return 0;

    let sent = 0;
    const nowMs = this.now();
    for (const c of listed.cases) {
      const plan = planCaseReminder(c, nowMs);
      if (!plan) continue;
      const key = `${scope.workspace}:${plan.caseId}:${plan.deadlineIso}`;
      if (this.inFlight.has(key)) continue;
      this.inFlight.add(key);
      try {
        // Persist reminded state BEFORE sending the OS notification so a reload or second tick never double-sends.
        await this.hostFn().markReminded(
          scope.workspace,
          "owner",
          plan.caseId,
          plan.deadlineIso,
          plan.bucketsToMark,
        );
        if (gen !== this.generation) break;
        const still = this.getScope();
        if (!still.owner || still.workspace !== scope.workspace) break;

        // Recompute words with the true time left at delivery moment (handles any wait across sleep/wake).
        const trueRemaining = Date.parse(plan.deadlineIso) - this.now();
        const words = formatReminderWords({ marketplace: plan.marketplace, remainingMs: trueRemaining });
        await this.notifier.send(plan, words, () => this.onOpenCase(plan.caseId));
        sent += 1;
      } catch {
        /* best effort: damaged or removed case stops cleanly without sending */
      } finally {
        this.inFlight.delete(key);
      }
    }
    if (sent > 0) this.onCasesUpdated();
    return sent;
  }
}

// ---- App-wide singleton wiring (for App.tsx, signOutClear.ts, and DisputesSection.tsx) ----------------------------

let selectedCaseFromNotification: string | null = null;
const selectionListeners = new Set<() => void>();
const dataListeners = new Set<() => void>();

function notifySelectionListeners(): void {
  for (const fn of [...selectionListeners]) fn();
}

function notifyCaseDataListeners(): void {
  for (const fn of [...dataListeners]) fn();
}

export function consumeNotificationCaseSelection(): string | null {
  const id = selectedCaseFromNotification;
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

let sharedEngine: DisputeReminderEngine | null = null;
let started = false;
let timer: ReturnType<typeof setInterval> | null = null;

function engine(): DisputeReminderEngine {
  return (sharedEngine ??= new DisputeReminderEngine());
}

/** Trigger an immediate reminder check (e.g. right after saving a case with a new or changed deadline). */
export function triggerDisputeReminderCheck(): void {
  void engine().checkOnce();
}

/** Stop any in-flight reminder work and drop pending notification selection on deliberate sign-out. */
export function clearDisputeSessionState(): void {
  selectedCaseFromNotification = null;
  sharedEngine?.reset();
  notifyCaseDataListeners();
}

/** Start the background reminder loop once while the main window runs; also re-checks immediately on wake/focus. */
export function startDisputeReminders(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  const run = () => {
    void engine().checkOnce();
  };
  run();
  timer = setInterval(run, TICK_INTERVAL_MS);
  const onVisible = () => {
    if (typeof document === "undefined" || document.visibilityState === "visible") run();
  };
  window.addEventListener("focus", run);
  document.addEventListener("visibilitychange", onVisible);
}

/** Test-only helper to stop the shared interval cleanly. */
export function stopDisputeRemindersForTest(): void {
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
  started = false;
  sharedEngine?.reset();
  sharedEngine = null;
  selectedCaseFromNotification = null;
}

// Keep unused DAY_MS re-exportable for reminder callers/tests without lint warnings.
export const REMINDER_DAY_MS = DAY_MS;
