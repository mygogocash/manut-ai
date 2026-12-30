// The one box for pasting any supported AI key (items 396, U11; S2, S9, S11).
// Reads the key prefix locally from @manut/model-catalog before anything leaves the computer, refuses admin keys,
// asks "Where did you get this key?" when uncertain, asks "Free or paid?" for Gemini ("Not sure" keeps both
// free-tier privacy guards and Manut's daily spending cap),
// asks first-time per-company data consent (S9), sends the key to the shell once and empties the field immediately.
import { useEffect, useRef, useState } from "react";
import { CATALOG, detectKeyPrefix, findProvider, type Catalog, type ProviderSpec } from "@manut/model-catalog";
import { t, type Key } from "../i18n";
import { consumeKeyBoxFocus, onKeyBoxFocus } from "../chat/keyBox/keyBoxFocus";
import type { CompanyConsent, KeyTier, Provider } from "../runtime/ownKey";
import "./keysU11.css";

const DATA_NOTE_KEYS: Readonly<Record<string, Key>> = {
  openai_api_default: "bai.dataNote.openai_api_default",
  anthropic_api_default: "bai.dataNote.anthropic_api_default",
  gemini_api_terms: "bai.dataNote.gemini_api_terms",
  deepseek_api_terms: "bai.dataNote.deepseek_api_terms",
  openrouter_zero_retention: "bai.dataNote.openrouter_zero_retention",
};

function localizedDataNote(spec: ProviderSpec): string {
  const key = DATA_NOTE_KEYS[spec.dataNote.id];
  return key ? t(key) : spec.dataNote.summary;
}

export type BoxStatus =
  | { kind: "idle" }
  | { kind: "testing"; provider: Provider }
  | { kind: "saved"; provider: Provider }
  | { kind: "offline"; provider: Provider }
  | { kind: "refused"; provider: Provider; text: string }
  | { kind: "error"; provider: Provider; text: string };

export interface OneKeyBoxProps {
  catalog?: Catalog;
  draft: string;
  consents: readonly CompanyConsent[];
  status: BoxStatus;
  disabled?: boolean;
  /** When true, displays the pre-dispatch 5-check / 6,000-output-token smoke-test notice before Save. */
  autoTryoutNotice?: boolean;
  onDraft: (value: string) => void;
  onSubmit: (args: {
    provider: Provider;
    freeTier: boolean;
    keyTier: KeyTier;
    consentWords?: string;
  }) => void;
}

export function OneKeyBox({
  catalog = CATALOG,
  draft,
  consents,
  status,
  disabled = false,
  autoTryoutNotice = false,
  onDraft,
  onSubmit,
}: OneKeyBoxProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const saveBtnRef = useRef<HTMLButtonElement>(null);
  const wasBusyRef = useRef(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [geminiTier, setGeminiTier] = useState<KeyTier>("not_sure");

  useEffect(() => {
    const focusIfWanted = () => {
      if (consumeKeyBoxFocus()) inputRef.current?.focus();
    };
    focusIfWanted();
    return onKeyBoxFocus(focusIfWanted);
  }, []);

  const trimmed = draft.trim();
  const cloudProviders = catalog.providers.filter((p) => !p.local);
  const detection = trimmed ? detectKeyPrefix(trimmed, catalog) : null;

  // Reset manual pick and Gemini tier when the user clears the input so a new key never inherits a prior paid pick.
  useEffect(() => {
    if (!trimmed) {
      setPicked(null);
      setGeminiTier("not_sure");
    } else if (detection?.kind === "certain" || detection?.kind === "refused") {
      setPicked(null);
    }
  }, [trimmed, detection?.kind]);

  const candidates =
    detection?.kind === "uncertain"
      ? cloudProviders.filter((p) => detection.providers.includes(p.id))
      : detection?.kind === "unknown"
        ? cloudProviders
        : [];

  const selectedProviderId: Provider | null =
    detection?.kind === "certain"
      ? detection.provider
      : picked && picked !== "__other__" && candidates.some((c) => c.id === picked)
        ? picked
        : null;

  const selectedSpec = selectedProviderId ? findProvider(selectedProviderId, catalog) : null;
  const needsConsent =
    selectedSpec !== null &&
    !consents.some((c) => c.provider === selectedSpec.id && c.noteId === selectedSpec.dataNote.id);
  const showAutoTryoutNotice = autoTryoutNotice && selectedSpec !== null && !selectedSpec.local;
  const tryoutNoticeText = showAutoTryoutNotice ? t("bai.try.autoNotice") : "";
  const consentText = selectedSpec
    ? [
        t("bai.box.consentBody", { provider: selectedSpec.name, note: localizedDataNote(selectedSpec) }),
        tryoutNoticeText,
      ]
        .filter(Boolean)
        .join(" ")
    : "";

  const isBusy = disabled || status.kind === "testing";
  const canSave = !isBusy && !!trimmed && selectedSpec !== null && detection?.kind !== "refused";

  // Restore keyboard focus to the key field once a test finishes (disabling the input during `testing` drops focus).
  useEffect(() => {
    if (wasBusyRef.current && !isBusy) {
      inputRef.current?.focus();
    }
    wasBusyRef.current = isBusy;
  }, [isBusy]);

  const describedBy = [
    "one-key-box-desc",
    detection?.kind === "refused" ? "one-key-box-admin-refused" : null,
    detection?.kind === "certain" && selectedSpec ? "one-key-box-detected" : null,
    detection?.kind === "uncertain" || detection?.kind === "unknown" ? "one-key-box-unsure" : null,
    selectedSpec?.id === "gemini" ? "one-key-gemini-tier" : null,
    needsConsent && selectedSpec ? "one-key-consent" : null,
    showAutoTryoutNotice && !needsConsent ? "one-key-tryout-notice" : null,
  ]
    .filter(Boolean)
    .join(" ");

  const triggerSave = () => {
    if (!canSave || !selectedSpec) return;
    const keyTier: KeyTier = selectedSpec.id === "gemini" ? geminiTier : "paid";
    // Keep `freeTier` true for both `"free"` and `"not_sure"` so any legacy caller that reads only the boolean
    // keeps free-tier privacy guards active, while `keyTier` passes the exact 3-way choice to the shell.
    const freeTier = keyTier !== "paid";
    onSubmit({
      provider: selectedSpec.id,
      freeTier,
      keyTier,
      ...(needsConsent ? { consentWords: consentText } : {}),
    });
  };

  return (
    <div
      className="st-grp"
      data-testid="one-key-box"
      data-box-state={
        status.kind === "testing"
          ? "testing"
          : !trimmed
            ? "empty"
            : detection?.kind === "refused"
              ? "refused_prefix"
              : detection?.kind === "certain"
                ? "certain"
                : "unsure"
      }
    >
      <div className="st-row">
        <div className="st-k">
          <label htmlFor="one-key-box-input">
            <b>{t("bai.box.title")}</b>
          </label>
          <span id="one-key-box-desc" data-testid="one-key-box-note">
            {t("bai.box.ownAccount")}
          </span>
        </div>
      </div>
      <div className="st-row u11-actions">
        <input
          id="one-key-box-input"
          ref={inputRef}
          type="password"
          className="dev-in"
          value={draft}
          placeholder={t("bai.box.placeholder")}
          aria-label={t("bai.box.label")}
          aria-describedby={describedBy}
          autoComplete="off"
          spellCheck={false}
          maxLength={512}
          disabled={isBusy}
          onChange={(e) => onDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && canSave) {
              e.preventDefault();
              // First-time S9 consent must be confirmed explicitly rather than silently submitted from the password field.
              if (needsConsent) {
                saveBtnRef.current?.focus();
              } else {
                triggerSave();
              }
            } else if (e.key === "Escape" && draft) {
              e.preventDefault();
              onDraft("");
              setPicked(null);
            }
          }}
          data-testid="one-key-box-input"
        />
        <button
          ref={saveBtnRef}
          type="button"
          className="st-btn"
          disabled={!canSave}
          onClick={triggerSave}
          data-testid="one-key-box-save"
        >
          {needsConsent && selectedSpec
            ? t("bai.box.agreeSave", { provider: selectedSpec.name })
            : t("bai.save")}
        </button>
      </div>

      {/* Refused admin key prefix (checked locally; nothing leaves the computer). */}
      {detection?.kind === "refused" && (
        <div id="one-key-box-admin-refused" className="u11-panel u11-panel-bad" role="alert" data-testid="one-key-box-admin-refused">
          {t("bai.box.adminRefused", {
            provider: findProvider(detection.provider, catalog)?.name ?? detection.provider,
          })}
        </div>
      )}

      {/* Certain prefix detected locally. */}
      {detection?.kind === "certain" && selectedSpec && (
        <div id="one-key-box-detected" className="st-note" role="status" data-testid="one-key-box-detected">
          {t("bai.box.detected", { provider: selectedSpec.name })}
        </div>
      )}

      {/* Uncertain (`sk-`) or unknown prefix: ask "Where did you get this key?" before anything leaves. */}
      {(detection?.kind === "uncertain" || detection?.kind === "unknown") && (
        <div
          id="one-key-box-unsure"
          className="u11-panel u11-stack"
          data-testid="one-key-box-unsure"
          role="region"
          aria-live="polite"
          aria-label={t("bai.box.whereFrom")}
        >
          <div className="u11-panel-title">{t("bai.box.whereFrom")}</div>
          <div className="u11-actions">
            {candidates.map((spec) => (
              <button
                key={spec.id}
                type="button"
                className="st-btn"
                aria-pressed={picked === spec.id}
                onClick={() => setPicked(spec.id)}
                data-testid={`one-key-pick-${spec.id}`}
              >
                {spec.name}
              </button>
            ))}
            <button
              type="button"
              className="st-btn"
              aria-pressed={picked === "__other__"}
              onClick={() => setPicked("__other__")}
              data-testid="one-key-pick-other"
            >
              {t("bai.box.somewhereElse")}
            </button>
          </div>
          {picked === "__other__" && (
            <div className="u11-panel-sub" role="status" data-testid="one-key-other-note">
              {t("bai.box.otherNote")}
            </div>
          )}
          <div className="u11-panel-sub" data-testid="one-key-paste-safe-note">
            {t("bai.box.pasteSafeNote")}
          </div>
        </div>
      )}

      {/* Gemini keys: ask free or paid ("Not sure" keeps both free-tier privacy guards and Manut's daily cap). */}
      {selectedSpec?.id === "gemini" && (
        <div
          id="one-key-gemini-tier"
          className="u11-panel u11-stack"
          role="radiogroup"
          aria-live="polite"
          aria-label={t("bai.box.geminiTierTitle")}
          data-testid="one-key-gemini-tier"
        >
          <div className="u11-panel-title">{t("bai.box.geminiTierTitle")}</div>
          <div className="u11-actions">
            {(
              [
                ["free", "bai.box.tierFree", "free"],
                ["paid", "bai.box.tierPaid", "paid"],
                ["not_sure", "bai.box.tierUnsure", "unsure"],
              ] as const
            ).map(([val, key, testKey], idx, list) => (
              <button
                key={val}
                type="button"
                role="radio"
                aria-checked={geminiTier === val}
                tabIndex={geminiTier === val ? 0 : -1}
                className="st-btn"
                onClick={() => setGeminiTier(val)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowRight" || e.key === "ArrowDown") {
                    e.preventDefault();
                    const next = list[(idx + 1) % list.length][0];
                    setGeminiTier(next);
                    (e.currentTarget.parentElement?.children[(idx + 1) % list.length] as HTMLElement | undefined)?.focus();
                  } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
                    e.preventDefault();
                    const prevIdx = (idx - 1 + list.length) % list.length;
                    const prev = list[prevIdx][0];
                    setGeminiTier(prev);
                    (e.currentTarget.parentElement?.children[prevIdx] as HTMLElement | undefined)?.focus();
                  }
                }}
                data-testid={`one-key-tier-${testKey}`}
              >
                {t(key)}
              </button>
            ))}
          </div>
          {geminiTier !== "paid" && (
            <div className="u11-panel-sub" data-testid="one-key-tier-free-note">
              {t(geminiTier === "not_sure" ? "bai.box.tierUnsureNote" : "bai.box.tierFreeNote")}
            </div>
          )}
        </div>
      )}

      {/* First-time company data consent (S9): show company name, that words go to it, its data note, and the 5-check try-out ceiling. */}
      {needsConsent && selectedSpec && (
        <div
          id="one-key-consent"
          className="u11-panel"
          role="region"
          aria-live="polite"
          aria-label={t("bai.box.consentTitle", { provider: selectedSpec.name })}
          data-testid="one-key-consent"
        >
          <div className="u11-panel-title">
            {t("bai.box.consentTitle", { provider: selectedSpec.name })}
          </div>
          <div className="u11-panel-sub">{consentText}</div>
        </div>
      )}

      {/* Returning provider (already consented): still show the 5-check / 6,000-output-token try-out notice before Save. */}
      {showAutoTryoutNotice && !needsConsent && (
        <div id="one-key-tryout-notice" className="st-note" data-testid="one-key-tryout-notice">
          {tryoutNoticeText}
        </div>
      )}

      {/* Status / result message for testing, saved, offline (untested), refused, or error. */}
      {status.kind !== "idle" && (
        <div
          className={status.kind === "refused" || status.kind === "error" ? "u11-panel u11-panel-bad" : "st-note"}
          role={status.kind === "refused" || status.kind === "error" ? "alert" : "status"}
          aria-live={status.kind === "refused" || status.kind === "error" ? "assertive" : "polite"}
          data-testid="one-key-box-status"
          data-state={status.kind}
        >
          {status.kind === "testing"
            ? t("bai.box.testingProvider", {
                provider: findProvider(status.provider, catalog)?.name ?? status.provider,
              })
            : status.kind === "saved"
              ? t("bai.ok", {
                  provider: findProvider(status.provider, catalog)?.name ?? status.provider,
                })
              : status.kind === "offline"
                ? t("bai.box.savedUntested", {
                    provider: findProvider(status.provider, catalog)?.name ?? status.provider,
                  })
                : status.text}
        </div>
      )}
    </div>
  );
}
