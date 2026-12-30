// Per-chat own-key limit notice state (items 395, U11): keeps K3's 80% warning and 100% stop card out of Chat.tsx.
import { useSyncExternalStore } from "react";
import type { Provider } from "../../runtime/ownKey";

export type KeyLimitNotice =
  | { kind: "warn"; provider: Provider }
  | {
      kind: "stop";
      provider: Provider;
      reason: "cap_reached" | "no_credit" | "rate_brake";
      /** Optional positive integer satang estimate for finishing the paused turn; never interpolated unless valid. */
      estimatedRemainingSatang?: number;
    };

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

/** Ceiling matching `MAX_CAP_SATANG` (`runtime/ownKey.ts`, `own_key/limits.rs`) without introducing a circular import. */
const MAX_ESTIMATE_SATANG = 1_000_000_000;

export function reportKeyLimitStop(
  chatKey: string,
  provider: Provider,
  reason: "cap_reached" | "no_credit" | "rate_brake",
  estimatedRemainingSatang?: number,
): void {
  const est =
    typeof estimatedRemainingSatang === "number" &&
    Number.isSafeInteger(estimatedRemainingSatang) &&
    estimatedRemainingSatang > 0 &&
    estimatedRemainingSatang <= MAX_ESTIMATE_SATANG
      ? estimatedRemainingSatang
      : undefined;
  notices.set(chatKey, {
    kind: "stop",
    provider,
    reason,
    ...(est !== undefined ? { estimatedRemainingSatang: est } : {}),
  });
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
