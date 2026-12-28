// Settings › Your data (U9): accurate storage overview for this computer, honest status for
// pending local chat storage controls, data movement shortcuts, account deletion affordance gated
// by signed-in state, and the typed-workspace-name confirmation gate for deleting all chats when
// wired. Keeps packages/approval-core untouched.
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { t } from "../i18n";
import { composing } from "../lib/ime";
import { useStore } from "../state/store";
import { Icon } from "../ui/icons";
import { DELETE_PAGE, sameName, useAccountStatus, type AccountStatus } from "./DeleteAccount";
import { Row } from "./DevRow";

const DIALOG_FOCUSABLE =
  'button:not([disabled]):not([tabindex="-1"]), input:not([disabled]):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])';

export interface DataPageViewProps {
  workspaceName: string;
  accountStatus: AccountStatus;
  onOpenGeneralImport: () => void;
  onOpenDeleteAccount: () => void;
  /** Optional handler invoked after the typed-workspace-name gate succeeds. When omitted, the
   *  row shows a quiet Coming soon status rather than opening a dead-end destructive modal. */
  onConfirmDeleteChats?: () => void;
}

export function DataPageView({
  workspaceName,
  accountStatus,
  onOpenGeneralImport,
  onOpenDeleteAccount,
  onConfirmDeleteChats,
}: DataPageViewProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!confirmOpen) return;
    inputRef.current?.focus();
  }, [confirmOpen]);

  const closeDialog = () => {
    setConfirmOpen(false);
    setTyped("");
    setError(false);
    openerRef.current?.focus();
  };

  const handleSubmit = () => {
    if (!sameName(typed, workspaceName)) {
      setError(true);
      inputRef.current?.focus();
      return;
    }
    setError(false);
    onConfirmDeleteChats?.();
    closeDialog();
  };

  const handleDialogKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      if (composing(e)) return;
      e.preventDefault();
      e.stopPropagation();
      closeDialog();
      return;
    }
    if (e.key !== "Tab" || !dialogRef.current) return;
    const focusables = [...dialogRef.current.querySelectorAll<HTMLElement>(DIALOG_FOCUSABLE)];
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (!first || !last) return;
    const at = document.activeElement;
    if (e.shiftKey && (at === first || at === dialogRef.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && at === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const deleteAccountHint =
    accountStatus === "practice"
      ? t("acct.practiceHint")
      : accountStatus === "signed_out"
        ? t("acct.signedOutHint")
        : accountStatus === "deleted"
          ? t("acct.done")
          : t("set.data.deleteAccountHint");

  return (
    <div className="st-page" data-testid="data-page">
      <div className="st-u9-ban" data-testid="data-encryption-banner">
        <span className="st-u9-ban-i" aria-hidden="true">
          <Icon name="info" />
        </span>
        <div className="st-u9-ban-copy">
          <b>{t("set.data.encryptedTitle")}</b>
          <span>{t("set.data.encryptedBody")}</span>
        </div>
      </div>

      <div className="st-gh">{t("set.data.onComputerSection")}</div>
      <div className="st-grp">
        <Row title={t("set.data.localChatsTitle")} hint={t("set.data.localChatsHint")} testId="data-local-chats-row">
          <span className="st-val">{t("set.data.localChatsValue")}</span>
        </Row>
        <Row title={t("set.data.cloudRetentionTitle")} hint={t("set.data.cloudRetentionHint")} testId="data-cloud-row">
          <span className="st-val">{t("set.data.cloudRetentionValue")}</span>
        </Row>
      </div>

      <div className="st-gh">{t("set.data.moveSection")}</div>
      <div className="st-grp">
        <Row title={t("set.data.importTitle")} hint={t("set.data.importHint")} testId="data-import-row">
          <button type="button" className="st-btn" onClick={onOpenGeneralImport} data-testid="data-open-import">
            {t("set.data.openImport")}
          </button>
        </Row>
      </div>

      <div className="st-gh">{t("set.data.deleteSection")}</div>
      <div className="st-grp">
        <Row title={t("set.data.deleteChatsTitle")} hint={t("set.data.deleteChatsHint")} testId="data-delete-chats-row">
          {onConfirmDeleteChats ? (
            <button
              ref={openerRef}
              type="button"
              className="st-btn danger"
              onClick={() => {
                setTyped("");
                setError(false);
                setConfirmOpen(true);
              }}
              data-testid="data-delete-chats-open"
            >
              {t("set.data.deleteChatsAction")}
            </button>
          ) : (
            <span className="st-val" data-testid="data-delete-chats-soon">
              {t("set.data.localChatsValue")}
            </span>
          )}
        </Row>
        <Row
          title={t("acct.delete")}
          hint={deleteAccountHint}
          testId="data-delete-account-row"
          attrs={{ "data-status": accountStatus }}
        >
          {accountStatus === "signed_in" ? (
            <button type="button" className="st-btn danger" onClick={onOpenDeleteAccount} data-testid="data-delete-account-open">
              {t("acct.delete")}
            </button>
          ) : undefined}
        </Row>
      </div>

      {confirmOpen && onConfirmDeleteChats && (
        <div
          className="st-u9-scrim"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closeDialog();
          }}
          data-testid="delete-all-scrim"
        >
          <div
            ref={dialogRef}
            className="st-u9-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-all-title"
            tabIndex={-1}
            onKeyDown={handleDialogKeyDown}
            data-testid="delete-all-dialog"
          >
            <h3 id="delete-all-title">{t("set.data.deleteDialogTitle")}</h3>
            <p>{t("set.data.deleteDialogLead")}</p>
            <ul className="st-u9-dialog-list">
              <li>{t("set.data.deleteDialogGoes")}</li>
              <li>{t("set.data.deleteDialogStays")}</li>
            </ul>
            <form
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                handleSubmit();
              }}
            >
              <label className="st-u9-field">
                <span>{t("set.data.typeWorkspace", { shop: workspaceName })}</span>
                <input
                  ref={inputRef}
                  type="text"
                  className="dev-in"
                  value={typed}
                  onChange={(e) => {
                    setTyped(e.target.value);
                    if (error) setError(false);
                  }}
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={error ? true : undefined}
                  data-testid="delete-all-input"
                />
              </label>
              {error && (
                <p className="st-u9-err" role="alert" data-testid="delete-all-error">
                  {t("set.data.nameMismatch")}
                </p>
              )}
              <div className="st-u9-acts">
                <button type="button" className="st-btn dark" onClick={closeDialog} data-testid="delete-all-keep">
                  {t("set.data.keepChats")}
                </button>
                <button type="submit" className="st-btn danger solid" data-testid="delete-all-confirm">
                  {t("set.data.deleteChatsAction")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export function DataPage() {
  const s = useStore();
  const { status } = useAccountStatus();
  const currentShop = s.shops.list.find((r) => r.id === s.shops.current);
  const workspaceName = currentShop?.name?.trim() || s.ui.shop?.shop?.trim() || t("set.data.defaultWorkspace");
  return (
    <DataPageView
      workspaceName={workspaceName}
      accountStatus={status}
      onOpenGeneralImport={() => s.openSettings("general")}
      onOpenDeleteAccount={() => s.openSettings(DELETE_PAGE)}
    />
  );
}
