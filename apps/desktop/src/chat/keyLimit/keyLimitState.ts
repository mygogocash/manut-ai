// Per-chat own-key limit notice state (item 395): keeps K3's 80% warning and 100% stop card out of Chat.tsx.
import { useSyncExternalStore } from "react";
import type { Provider } from "../../runtime/ownKey";

export type KeyLimitNotice =
  | { kind: "warn"; provider: Provider }
  | { kind: "stop"; provider: Provider; reason: "cap_reached" | "no_credit" | "rate_brake" };

const notices = new Map<string, KeyLimitNotice>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of [...listeners]) fn();
}

export function reportKeyLimitWarning(chatKey: string, provider: Provider): void {
  const cur = notices.get(chatKey);
  if (cur?.kind === "stop") return;
  notices.set(chatKey, { kind: "warn", provider });
  emit();
}

export function reportKeyLimitStop(
  chatKey: string,
  provider: Provider,
  reason: "cap_reached" | "no_credit" | "rate_brake",
): void {
  notices.set(chatKey, { kind: "stop", provider, reason });
  emit();
}

export function clearKeyLimitNotice(chatKey: string): void {
  if (!notices.delete(chatKey)) return;
  emit();
}

export function clearAllKeyLimitNotices(): void {
  if (notices.size === 0) return;
  notices.clear();
  emit();
}

export function getKeyLimitNotice(chatKey: string): KeyLimitNotice | null {
  return notices.get(chatKey) ?? null;
}

export function subscribeKeyLimitNotices(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useKeyLimitNotice(chatKey: string): KeyLimitNotice | null {
  return useSyncExternalStore(
    subscribeKeyLimitNotices,
    () => getKeyLimitNotice(chatKey),
    () => null,
  );
}
