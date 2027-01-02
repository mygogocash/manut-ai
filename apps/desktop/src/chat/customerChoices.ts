// Memory-only, workspace- and chat-scoped store for pending same-name LINE customer choices (item 383l).
// Never written to disk or offline cache; cleared immediately on workspace switch, sign-out, chat forget, or dismiss.
import { useSyncExternalStore } from "react";
import type { CustomerChoice } from "../lib/protocol";

export interface PendingCustomerChoice {
  readonly shop: string;
  readonly chatKey: string;
  readonly localMsgId: string;
  readonly bot: string;
  readonly session?: string;
  readonly name: string;
  readonly words: string;
  readonly customers: readonly CustomerChoice[];
  readonly withBefore?: true;
  readonly costSatang?: number;
  /** Pinned when an explicit pick ended UNCONFIRMED so retries stay on this customer only (never starts a second customer). */
  readonly unconfirmedMessageId?: string;
}

const byChat = new Map<string, PendingCustomerChoice>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) fn();
}

export function setPendingCustomerChoice(
  shop: string | null,
  chatKey: string,
  entry: Omit<PendingCustomerChoice, "shop" | "chatKey">,
): void {
  if (!shop || entry.customers.length < 2) {
    if (byChat.delete(chatKey)) notify();
    return;
  }
  byChat.set(chatKey, { ...entry, shop, chatKey });
  notify();
}

export function getPendingCustomerChoice(shop: string | null, chatKey: string): PendingCustomerChoice | null {
  if (!shop) return null;
  const entry = byChat.get(chatKey);
  return entry && entry.shop === shop ? entry : null;
}

export function pinUnconfirmedCustomerChoice(
  shop: string | null,
  chatKey: string,
  localMsgId: string,
  messageId: string,
): void {
  if (!shop) return;
  const entry = byChat.get(chatKey);
  if (!entry || entry.shop !== shop || entry.localMsgId !== localMsgId) return;
  if (!entry.customers.some((c) => c.messageId === messageId)) return;
  if (entry.unconfirmedMessageId === messageId) return;
  byChat.set(chatKey, { ...entry, unconfirmedMessageId: messageId });
  notify();
}

export function clearPendingCustomerChoice(chatKey?: string): void {
  if (chatKey === undefined) {
    if (byChat.size === 0) return;
    byChat.clear();
    notify();
    return;
  }
  if (byChat.delete(chatKey)) notify();
}

export function usePendingCustomerChoice(shop: string | null, chatKey: string): PendingCustomerChoice | null {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
    () => getPendingCustomerChoice(shop, chatKey),
    () => getPendingCustomerChoice(shop, chatKey),
  );
}
