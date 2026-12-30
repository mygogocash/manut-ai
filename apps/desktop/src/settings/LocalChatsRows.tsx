// Settings › General › Chats on this computer (item 400): deletes every saved chat file in `~/.manut/chats` and the
// keychain sealing key, behind an accessible confirmation dialog with focus management and keyboard trapping.
import { useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { getHost } from "../sessions/host";
import { deleteAllLocalChats, type ChatLogHost } from "../runtime/localChatLog";
import { getStore } from "../state/store";
import { Row } from "./DevRow";

export interface LocalChatsRowsProps {
  /** Override host for unit tests; defaults to `getHost()`. */
  host?: Partial<ChatLogHost>;
  /** Optional callback after deletion succeeds (for example clearing store chats). */
  onDeleted?: () => void;
}

export function LocalChatsRowsView({ host, onDeleted }: LocalChatsRowsProps) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const wasConfirmingRef = useRef(false);
  const genRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      genRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (confirming) {
      wasConfirmingRef.current = true;
      cancelRef.current?.focus();
    } else if (wasConfirmingRef.current && !busy) {
      wasConfirmingRef.current = false;
      openerRef.current?.focus();
    }
  }, [confirming, busy]);

  const closeAndReturnFocus = () => {
    setConfirming(false);
  };

  const handleConfirm = async () => {
    if (busy) return;
    const gen = ++genRef.current;
    setBusy(true);
    setStatus(null);
    try {
      await deleteAllLocalChats(host ?? getHost());
      if (!mountedRef.current || genRef.current !== gen) return;
      onDeleted?.();
      setStatus({ kind: "ok", text: t("lchat.deleted") });
      closeAndReturnFocus();
    } catch {
      if (!mountedRef.current || genRef.current !== gen) return;
      setStatus({ kind: "error", text: t("lchat.deleteFailed") });
      closeAndReturnFocus();
    } finally {
      if (mountedRef.current && genRef.current === gen) {
        setBusy(false);
      }
    }
  };

  const onDialogKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape" && !busy) {
      e.preventDefault();
      e.stopPropagation();
      closeAndReturnFocus();
      return;
    }
    if (e.key === "Tab") {
      const buttons = [confirmRef.current, cancelRef.current].filter((el): el is HTMLButtonElement => !!el && !el.disabled);
      if (buttons.length === 0) return;
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      } else if (!buttons.includes(document.activeElement as HTMLButtonElement)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    }
  };

  return (
    <>
      <div className="st-gh">{t("lchat.group")}</div>
      <div className="st-grp" data-testid="set-local-chats">
        <Row
          title={t("lchat.deleteAll")}
          hint={t("lchat.deleteAllHint")}
          hints={[t("lchat.signOutNote"), t("lchat.contextNote")]}
        >
          <button
            ref={openerRef}
            type="button"
            className="st-btn danger"
            disabled={busy}
            onClick={() => {
              setStatus(null);
              setConfirming(true);
            }}
            data-testid="lchat-delete-btn"
          >
            {t("lchat.deleteBtn")}
          </button>
        </Row>
        {confirming && (
          <div
            className="st-del-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="lchat-confirm-title"
            onKeyDown={onDialogKeyDown}
            data-testid="lchat-delete-dialog"
          >
            <h3 id="lchat-confirm-title">{t("lchat.confirmTitle")}</h3>
            <p>{t("lchat.confirmBody")}</p>
            <div className="st-del-acts">
              <button
                ref={confirmRef}
                type="button"
                className="st-btn danger solid"
                disabled={busy}
                aria-busy={busy || undefined}
                onClick={() => void handleConfirm()}
                data-testid="lchat-delete-confirm"
              >
                {busy ? t("lchat.deleting") : t("lchat.confirmYes")}
              </button>
              <button
                ref={cancelRef}
                type="button"
                className="st-btn dark"
                disabled={busy}
                onClick={closeAndReturnFocus}
                data-testid="lchat-delete-cancel"
              >
                {t("lchat.confirmCancel")}
              </button>
            </div>
          </div>
        )}
        <div role="status" aria-live="polite" className={status?.kind === "error" ? "st-del-msg" : "st-note"} data-testid="lchat-delete-status">
          {status?.text ?? ""}
        </div>
      </div>
    </>
  );
}

export function LocalChatsRows() {
  return (
    <LocalChatsRowsView
      onDeleted={() => {
        const store = getStore();
        const reloadBuddy = store.getState().selectedBot === "buddy";
        store.dispatch({ type: "chat.forget", bot: "buddy" });
        if (reloadBuddy) {
          void store.actions.selectBot("buddy", true);
        }
      }}
    />
  );
}
