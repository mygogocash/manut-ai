// Free-tier Gemini personal-info confirmation card (items 396, U11): stops to ask before sending phone numbers,
// emails, ID numbers or bank account numbers to a free or uncertain-tier Gemini key.
// Drawn as an approval-style card: title -> structured facts (what would go, sent to) -> action buttons.
import { useSyncExternalStore } from "react";
import { listText, t, type Key } from "../../i18n";
import type { PersonalInfoKind } from "./freeGeminiGuard";
import "../cards/cards.css";
import "../../settings/keysU11.css";

export interface PendingPiiAsk {
  chatKey: string;
  kinds: PersonalInfoKind[];
  proceed: () => void;
  cancel: () => void;
}

const pending = new Map<string, PendingPiiAsk>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of [...listeners]) fn();
}

export function askFreeGeminiPii(chatKey: string, kinds: PersonalInfoKind[]): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const prev = pending.get(chatKey);
    if (prev) prev.cancel();
    const finish = (ok: boolean) => {
      if (pending.get(chatKey) === entry) {
        pending.delete(chatKey);
        emit();
      }
      resolve(ok);
    };
    const entry: PendingPiiAsk = {
      chatKey,
      kinds,
      proceed: () => finish(true),
      cancel: () => finish(false),
    };
    pending.set(chatKey, entry);
    emit();
  });
}

export function clearFreeGeminiPii(chatKey?: string): void {
  if (chatKey) {
    const prev = pending.get(chatKey);
    if (prev) prev.cancel();
  } else {
    for (const entry of [...pending.values()]) entry.cancel();
  }
}

export function useFreeGeminiPii(chatKey: string): PendingPiiAsk | null {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => pending.get(chatKey) ?? null,
    () => null,
  );
}

const KIND_KEY: Record<PersonalInfoKind, Key> = {
  phone: "bai.pii.phone",
  email: "bai.pii.email",
  id_number: "bai.pii.idNumber",
  bank_account: "bai.pii.bankAccount",
};

export function FreeGeminiPiiCard({ chatKey }: { chatKey: string }) {
  const ask = useFreeGeminiPii(chatKey);
  if (!ask) return null;
  const labels = listText(ask.kinds.map((k) => t(KIND_KEY[k])));
  return (
    <div
      className="card u11-guard-card"
      role="alert"
      data-testid="free-gemini-pii-guard"
    >
      <div className="card-title">{t("bai.pii.title", { kinds: labels })}</div>
      <dl className="u11-guard-facts">
        <div className="u11-guard-fact">
          <dt>{t("bai.guard.factWhat")}</dt>
          <dd data-testid="free-gemini-pii-what">{t("bai.pii.whatSummary", { kinds: labels })}</dd>
        </div>
        <div className="u11-guard-fact">
          <dt>{t("bai.guard.factTo")}</dt>
          <dd data-testid="free-gemini-pii-to">
            <div>{t("bai.pii.toWhom")}</div>
            <div>{t("bai.pii.detail")}</div>
          </dd>
        </div>
      </dl>
      <div className="u11-guard-acts">
        <button
          type="button"
          className="st-btn"
          onClick={ask.cancel}
          data-testid="free-gemini-pii-cancel"
        >
          {t("bai.pii.cancel")}
        </button>
        <button
          type="button"
          className="st-btn"
          onClick={ask.proceed}
          data-testid="free-gemini-pii-send"
        >
          {t("bai.pii.sendAnyway")}
        </button>
      </div>
    </div>
  );
}
