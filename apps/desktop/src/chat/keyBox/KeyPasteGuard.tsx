// Inline alert shown when an API key is pasted into any chat box (S11, item 396).
// Caught before sending or saving, with two choices: open the key box, or send with the key hidden.
// Pure component with zero owner-store imports so secondary windows (LaneView) can reuse it safely.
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
      className="cmp-keys"
      role="alert"
      data-testid="chat-paste-key-guard"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 6,
        padding: "8px 10px",
        border: "1px solid var(--border, #ccc)",
        borderRadius: 8,
        marginBottom: 6,
      }}
    >
      <div>{t("bai.guard.pastedKey")}</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {onOpenKeyBox && (
          <button
            type="button"
            className="st-btn"
            onClick={openBox}
            data-testid="paste-guard-open-box"
          >
            {t("bai.guard.openKeyBox")}
          </button>
        )}
        <button
          type="button"
          className="st-btn"
          onClick={() => onInsertHidden(maskedText)}
          data-testid="paste-guard-send-hidden"
        >
          {t("bai.guard.sendHidden")}
        </button>
        <button
          type="button"
          className="st-btn"
          onClick={onDismiss}
          data-testid="paste-guard-cancel"
        >
          {t("bai.guard.cancel")}
        </button>
      </div>
    </div>
  );
}
