// Memory-only, workspace- and chat-scoped store for remaining jobs from a multi-job chat message (item 383k).
// Never written to disk or offline cache; cleared on workspace switch, sign-out, chat forget, reload, new send, or dismiss.
import { useSyncExternalStore } from "react";
import type { RemainingJobItem } from "../lib/protocol";

export interface PendingRemainingJobs {
  readonly shop: string;
  readonly chatKey: string;
  readonly localMsgId: string;
  readonly bot: string;
  readonly session?: string;
  readonly started: { readonly kind: string; readonly member: string } | null;
  readonly words: string;
  readonly items: readonly RemainingJobItem[];
  readonly withBefore?: true;
  readonly beforeTaskId?: string;
  readonly costSatang?: number;
  /** Pinned when an explicit follow-up start ended UNCONFIRMED so retries stay on that single part only. */
  readonly unconfirmedKey?: string;
}

export const remainingItemKey = (item: Pick<RemainingJobItem, "kind" | "to">): string =>
  `${item.kind}\0${item.to ?? ""}`;

const byChat = new Map<string, PendingRemainingJobs>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) fn();
}

export function setPendingRemainingJobs(
  shop: string | null,
  chatKey: string,
  entry: Omit<PendingRemainingJobs, "shop" | "chatKey">,
): void {
  if (!shop || entry.items.length === 0) {
    if (byChat.delete(chatKey)) notify();
    return;
  }
  byChat.set(chatKey, { ...entry, shop, chatKey });
  notify();
}

export function getPendingRemainingJobs(shop: string | null, chatKey: string): PendingRemainingJobs | null {
  if (!shop) return null;
  const entry = byChat.get(chatKey);
  return entry && entry.shop === shop ? entry : null;
}

export function removeRemainingJobItem(
  shop: string | null,
  chatKey: string,
  localMsgId: string,
  item: Pick<RemainingJobItem, "kind" | "to">,
): void {
  if (!shop) return;
  const entry = byChat.get(chatKey);
  if (!entry || entry.shop !== shop || entry.localMsgId !== localMsgId) return;
  const targetKey = remainingItemKey(item);
  const rest = entry.items.filter((i) => remainingItemKey(i) !== targetKey);
  if (rest.length === entry.items.length) return;
  if (rest.length === 0) {
    byChat.delete(chatKey);
  } else {
    const nextUnconfirmed = entry.unconfirmedKey === targetKey ? undefined : entry.unconfirmedKey;
    byChat.set(chatKey, {
      ...entry,
      items: rest,
      ...(nextUnconfirmed !== undefined ? { unconfirmedKey: nextUnconfirmed } : { unconfirmedKey: undefined }),
    });
  }
  notify();
}

export function pinUnconfirmedRemainingJob(
  shop: string | null,
  chatKey: string,
  localMsgId: string,
  item: Pick<RemainingJobItem, "kind" | "to">,
): void {
  if (!shop) return;
  const entry = byChat.get(chatKey);
  if (!entry || entry.shop !== shop || entry.localMsgId !== localMsgId) return;
  const key = remainingItemKey(item);
  if (!entry.items.some((i) => remainingItemKey(i) === key && i.status === "waiting")) return;
  if (entry.unconfirmedKey === key) return;
  byChat.set(chatKey, { ...entry, unconfirmedKey: key });
  notify();
}

export function clearPendingRemainingJobs(chatKey?: string): void {
  if (chatKey === undefined) {
    if (byChat.size === 0) return;
    byChat.clear();
    notify();
    return;
  }
  if (byChat.delete(chatKey)) notify();
}

export function usePendingRemainingJobs(shop: string | null, chatKey: string): PendingRemainingJobs | null {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
    () => getPendingRemainingJobs(shop, chatKey),
    () => getPendingRemainingJobs(shop, chatKey),
  );
}
