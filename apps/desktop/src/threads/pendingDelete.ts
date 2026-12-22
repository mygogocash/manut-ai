// Deferred-commit chat deletion with an 8-second Undo window (item 368; docs/design/redesign/flows/chat.md).
// Because `POST /v1/chat/threads/remove` is permanent with no restore route and approvals settle once,
// confirming Delete hides the thread locally and shows an 8-second Undo toast before settling `approve: true`
// and calling `removeThread`. Clicking Undo cancels the timer, restores the row in place, and declines the
// open removal approval (`approve: false`). Workspace switch and deliberate sign-out cancel pending timers
// and withdraw toasts cleanly with zero cross-shop leakage.
import { draftGen, onDraftGen, onShopMoved, shopOf } from "../app/draftScope";
import { t } from "../i18n";
import { isBridgeError } from "../lib/protocol";
import { sayToast, withdrawToast } from "../ui/toasts";
import type { ConversationRef } from "./removeAsk";
import { threadKey, type RemovalApproval } from "./types";

/** Duration of the chat-deletion Undo window, matching the UI kit's 8-second Undo toast timing. */
export const DELETE_UNDO_MS = 8_000;

/** Upper bound on concurrently pending deferred deletes so in-memory tracking stays strictly bounded. */
export const MAX_PENDING_DELETES = 64;

type EntryState = "waiting" | "committing" | "undone" | "cancelled";

interface PendingDeleteEntry {
  key: string;
  ref: ConversationRef;
  approval: RemovalApproval | null;
  shop: string;
  gen: number;
  toastKey: string;
  state: EntryState;
  timer: ReturnType<typeof setTimeout> | null;
}

export interface PendingDeleteDeps {
  hide(c: ConversationRef): void;
  restore(c: ConversationRef): void;
  decide(c: ConversationRef, approval: RemovalApproval, approve: boolean): Promise<void>;
  remove(c: ConversationRef, approval: RemovalApproval | null): Promise<void>;
  toast?: (text: string, undo?: () => void, key?: string) => number;
  withdraw?: (key: string) => void;
  getShop?: () => string;
  getDraftGen?: () => number;
  undoMs?: number;
}

/** Builds a user-facing toast sentence when a deferred delete commit fails after the Undo window. */
function failureWords(err: unknown): string {
  // Surface explicit permission refusals honestly instead of telling a non-owner to try again.
  if (isBridgeError(err) && err.code === "owner_only" && typeof err.message === "string" && err.message) {
    return err.message;
  }
  return t("thread.chatDeleteFailed");
}

/** Coordinates 8-second deferred-commit Undo timers for confirmed chat deletions, scoped per workspace and session. */
export class PendingDeleteManager {
  private readonly entries = new Map<string, PendingDeleteEntry>();
  private readonly subs = new Set<() => void>();
  private readonly undoMs: number;
  private readonly toast: (text: string, undo?: () => void, key?: string) => number;
  private readonly withdraw: (key: string) => void;
  private readonly getShop: () => string;
  private readonly getDraftGen: () => number;
  private snapshot: ReadonlySet<string> = new Set();

  constructor(private readonly deps: PendingDeleteDeps) {
    this.undoMs = deps.undoMs ?? DELETE_UNDO_MS;
    this.toast = deps.toast ?? ((text, undo, key) => sayToast(text, undo, key));
    this.withdraw = deps.withdraw ?? withdrawToast;
    this.getShop = deps.getShop ?? shopOf;
    this.getDraftGen = deps.getDraftGen ?? draftGen;
  }

  /** Whether `bot`/`thread` is currently hidden in the 8-second Undo window or committing deletion. */
  isPending(bot: string, thread: string): boolean {
    return this.snapshot.has(threadKey(bot, thread));
  }

  /** Stable snapshot of all pending-delete thread keys (`fold:<bot>:<thread>`), safe for external-store subscriptions. */
  pendingKeys = (): ReadonlySet<string> => this.snapshot;

  subscribe = (fn: () => void): (() => void) => {
    this.subs.add(fn);
    return () => void this.subs.delete(fn);
  };

  private emit(): void {
    this.snapshot = new Set(this.entries.keys());
    for (const fn of [...this.subs]) fn();
  }

  private isSameScope(entry: PendingDeleteEntry): boolean {
    return this.getShop() === entry.shop && this.getDraftGen() === entry.gen;
  }

  /** Hides `ref`, shows the 8-second Undo toast, and schedules `decide(true) + remove` on timer expiry. */
  schedule(ref: ConversationRef, approval: RemovalApproval | null): void {
    const key = threadKey(ref.bot, ref.thread);
    const existing = this.entries.get(key);
    if (existing && (existing.state === "waiting" || existing.state === "committing")) return;

    // Enforce bounded capacity by cancelling the oldest waiting entry if the cap is reached.
    while (this.entries.size >= MAX_PENDING_DELETES) {
      const oldest = [...this.entries.values()].find((e) => e.state === "waiting") ?? this.entries.values().next().value;
      if (!oldest) break;
      this.evict(oldest);
    }

    const shop = this.getShop();
    const gen = this.getDraftGen();
    const toastKey = `delete-chat:${shop}:${key}`;
    const entry: PendingDeleteEntry = {
      key,
      ref,
      approval,
      shop,
      gen,
      toastKey,
      state: "waiting",
      timer: null,
    };
    entry.timer = setTimeout(() => {
      void this.commit(key);
    }, this.undoMs);

    this.entries.set(key, entry);
    this.emit();
    this.deps.hide(ref);
    this.toast(t("thread.chatDeleted"), () => void this.undo(key), toastKey);
  }

  /** Cancels a waiting deletion, restores the row in place, withdraws the toast, and declines the open approval. */
  async undo(key: string): Promise<void> {
    const entry = this.entries.get(key);
    if (!entry || entry.state !== "waiting") return;
    entry.state = "undone";
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    this.entries.delete(key);
    this.emit();
    this.withdraw(entry.toastKey);

    // Guard restore and decline so a stale Undo click cannot leak into a switched workspace or signed-out session.
    if (!this.isSameScope(entry)) return;
    this.deps.restore(entry.ref);
    if (entry.approval) {
      try {
        await this.deps.decide(entry.ref, entry.approval, false);
      } catch {
        // The row was never removed and is already restored locally; swallow transient or terminal decline errors.
      }
    }
  }

  /** Finalizes deletion once the 8-second Undo window expires: withdraws Undo, settles yes, and removes the thread. */
  async commit(key: string): Promise<void> {
    const entry = this.entries.get(key);
    if (!entry || entry.state !== "waiting") return;
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    if (!this.isSameScope(entry)) {
      entry.state = "cancelled";
      this.entries.delete(key);
      this.emit();
      this.withdraw(entry.toastKey);
      return;
    }
    // Withdraw the Undo toast as soon as commit starts so Undo can never race an irreversible delete.
    entry.state = "committing";
    this.withdraw(entry.toastKey);
    try {
      if (entry.approval) {
        await this.deps.decide(entry.ref, entry.approval, true);
      }
      // Abort before deletion if deliberate sign-out or workspace switch happened while settling approval.
      if (!this.isSameScope(entry)) {
        this.entries.delete(key);
        this.emit();
        return;
      }
      await this.deps.remove(entry.ref, entry.approval);
    } catch (err) {
      this.entries.delete(key);
      this.emit();
      if (this.isSameScope(entry)) {
        this.deps.restore(entry.ref);
        this.toast(failureWords(err));
      }
      return;
    }
    this.entries.delete(key);
    this.emit();
  }

  /** Cancels waiting timers and withdraws Undo toasts on workspace switch or deliberate sign-out with zero cross-shop leak. */
  cancelForScopeChange(reason: "workspace" | "signout"): void {
    const all = [...this.entries.values()];
    if (!all.length) return;
    let changed = false;
    for (const entry of all) {
      if (entry.timer !== null) {
        clearTimeout(entry.timer);
        entry.timer = null;
      }
      this.withdraw(entry.toastKey);
      if (entry.state === "waiting") {
        entry.state = "cancelled";
        this.entries.delete(entry.key);
        changed = true;
        // On workspace switch, best-effort decline the open approval so it does not linger; on sign-out, make zero writes.
        if (reason === "workspace" && entry.approval) {
          void this.deps.decide(entry.ref, entry.approval, false).catch(() => {});
        }
      }
    }
    if (changed) this.emit();
  }

  /** Withdraws a waiting Undo toast if another device or window already removed the thread remotely. */
  dismissIfGone(bot: string, thread: string): void {
    const key = threadKey(bot, thread);
    const entry = this.entries.get(key);
    if (!entry || entry.state !== "waiting") return;
    entry.state = "cancelled";
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    this.entries.delete(key);
    this.emit();
    this.withdraw(entry.toastKey);
  }

  /** Subscribes this manager to workspace switch and deliberate sign-out signals; returns an unsubscribe function. */
  attachScopeListeners(onScope?: (reason: "workspace" | "signout") => void): () => void {
    const offBeforeSwitch = onBeforeShopSwitch(() => {
      onScope?.("workspace");
      this.cancelForScopeChange("workspace");
    });
    const offShop = onShopMoved(() => {
      onScope?.("workspace");
      this.cancelForScopeChange("workspace");
    });
    const offSignOut = onDraftGen(() => {
      onScope?.("signout");
      this.cancelForScopeChange("signout");
    });
    return () => {
      offBeforeSwitch();
      offShop();
      offSignOut();
    };
  }

  /** Clears all timers, toasts, and listeners (used by tests and cleanup). */
  dispose(): void {
    for (const entry of this.entries.values()) {
      if (entry.timer !== null) clearTimeout(entry.timer);
      this.withdraw(entry.toastKey);
    }
    this.entries.clear();
    this.snapshot = new Set();
    this.subs.clear();
  }

  private evict(entry: PendingDeleteEntry): void {
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    this.withdraw(entry.toastKey);
    this.entries.delete(entry.key);
    if (entry.state === "waiting") {
      entry.state = "cancelled";
      if (this.isSameScope(entry)) {
        this.deps.restore(entry.ref);
        if (entry.approval) void this.deps.decide(entry.ref, entry.approval, false).catch(() => {});
      }
    }
  }
}

// Lightweight app-wide bridge so createStore and palette/registry can coordinate with the active PendingDeleteManager
// without introducing an import cycle through state/store.ts.
let activeManager: PendingDeleteManager | null = null;
const beforeShopSwitchListeners = new Set<() => void>();

/** Registers the active app-level PendingDeleteManager (or clears it in tests). */
export function registerAppPendingDelete(manager: PendingDeleteManager | null): void {
  activeManager = manager;
}

/** Read-only check for palette/registry and selectors: whether `bot`/`thread` is hidden pending deletion. */
export function isThreadPendingDelete(bot: string, thread: string): boolean {
  return activeManager?.isPending(bot, thread) ?? false;
}

/** Subscribes to run right before `shops.switch` moves the runtime to another workspace. */
export function onBeforeShopSwitch(fn: () => void): () => void {
  beforeShopSwitchListeners.add(fn);
  return () => void beforeShopSwitchListeners.delete(fn);
}

/** Called by `createStore.switchShop` right before sending `shops.switch` so outgoing pending deletes decline cleanly. */
export function notifyBeforeShopSwitch(): void {
  for (const fn of [...beforeShopSwitchListeners]) fn();
}

/** Called when `thread.removed` arrives remotely so a waiting Undo toast is withdrawn instead of offering stale Undo. */
export function notifyThreadGone(bot: string, thread: string): void {
  activeManager?.dismissIfGone(bot, thread);
}

/** Filters out chat rows currently hidden in the 8-second delete Undo window so ⌘K never offers a chat pending deletion (item 368). */
export function withoutPendingDeletedChats<T extends { id: string }>(
  rows: readonly T[],
  isPending: (bot: string, thread: string) => boolean = isThreadPendingDelete,
): T[] {
  return rows.filter((r) => {
    if (!r.id.startsWith("chat:")) return true;
    const rest = r.id.slice("chat:".length);
    const sep = rest.indexOf(":");
    if (sep <= 0) return true;
    return !isPending(rest.slice(0, sep), rest.slice(sep + 1));
  });
}
