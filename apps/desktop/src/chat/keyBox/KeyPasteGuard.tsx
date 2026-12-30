// Inline approval-style alert shown when an API key is pasted into any chat box (S11, items 396, U11).
// Caught before sending or saving, with clear facts (masked preview + where keys belong) above the buttons.
// Pure component with zero owner-store or stylesheet imports so secondary windows (LaneView) can reuse it safely.
import { t } from "../../i18n";
import { requestKeyBoxFocus } from "./keyBoxFocus";

export interface KeyPasteGuardProps {
  /** Text with every detected key already hidden (`••••`). Raw keys are never held here. */
  maskedText: string;
  onInsertHidden: (masked: string) => void;
  onDismiss: () => void;
  onOpenKeyBox?: () => void;
}

export function KeyPasteGuard({ maskedText, onInsertHidden, onDismiss, onOpenKeyBox }: KeyPasteGuardProps) {
  const openBox = () => {
    onDismiss();
    requestKeyBoxFocus();
    onOpenKeyBox?.();
  };

  return (
    <div
      className="cmp-keys card u11-guard-card lane-ask"
      role="alert"
      data-testid="chat-paste-key-guard"
    >
      <div className="card-title lane-ask-title">{t("bai.guard.pastedKey")}</div>
      <dl className="u11-guard-facts lane-ask">
        <div className="u11-guard-fact">
          <dt className="lane-ask-state">{t("bai.guard.factWhat")}</dt>
          <dd>
            <div className="u11-guard-preview lane-ask-action" data-testid="paste-guard-preview">
              {maskedText}
            </div>
          </dd>
        </div>
        <div className="u11-guard-fact">
          <dt className="lane-ask-state">{t("bai.guard.factWhere")}</dt>
          <dd>{t("bai.guard.whereNote")}</dd>
        </div>
      </dl>
      <div className="u11-guard-acts lane-ask-choices">
        {onOpenKeyBox && (
          <button
            type="button"
            className="st-btn lane-act"
            onClick={openBox}
            data-testid="paste-guard-open-box"
          >
            {t("bai.guard.openKeyBox")}
          </button>
        )}
        <button
          type="button"
          className="st-btn lane-act"
          onClick={() => onInsertHidden(maskedText)}
          data-testid="paste-guard-send-hidden"
        >
          {t("bai.guard.sendHidden")}
        </button>
        <button
          type="button"
          className="st-btn lane-act"
          onClick={onDismiss}
          data-testid="paste-guard-cancel"
        >
          {t("bai.guard.cancel")}
        </button>
      </div>
    </div>
  );
}
