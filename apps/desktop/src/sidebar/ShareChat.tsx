// Share… on a chat (gap-share-chat): the entry in a chat's menu (`shareLine`) and the dialog it opens (`ShareChat`, drawn once over
// whatever is showing). The steps and the one ask are shareFlow.ts's. The dialog is the removal question's small card
// (threads/remove.css): focus stays inside, Tab goes round, Escape cancels, and nothing moves (docs/motion.md).
import "../threads/remove.css";
import "./shareDialog.css";
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { t } from "../i18n";
import { artifactSettings } from "../lib/artifactLinks";
import { getStore } from "../state/store";
import { sayToast } from "../ui/toasts";
import type { ConversationRef } from "../threads/removeAsk";
import { SHARE_MESSAGES } from "../runtime/chatLinks";
import { ShareChatFlow, type ShareState } from "./shareFlow";

/** The app's one share dialog. */
export const shareFlow = new ShareChatFlow({
  target: (bot, thread) => getStore().actions.chatLinkTarget(bot, thread),
  create: (ask) => getStore().actions.chatLinksCreate(ask),
  copy: async (text) => {
    // A webview with no clipboard, or one that refuses, leaves the link on the dialog to copy by hand.
    const clip = typeof navigator === "undefined" ? undefined : navigator.clipboard;
    if (!clip) return false;
    try {
      await clip.writeText(text);
      return true;
    } catch {
      return false;
    }
  },
  toast: (text) => void sayToast(text),
});

/** What Share… in a chat's menu does for `ref`: opens the dialog, or is drawn unavailable with why. Only a conversation with Manut the
 *  API keeps can be shared (`ref`), only while Settings › Artifacts › Allow sharing chats by link is on, and only with a connection. */
export function shareLine(ref: ConversationRef | undefined, offline: boolean): { open?: () => void; why?: string } {
  if (!ref) return { why: t("row.soon") };
  if (!artifactSettings().chats) return { why: t("shr.menuOff") };
  if (offline) return { why: t("shr.offline") };
  return { open: () => void shareFlow.open(ref) };
}

const FOCUSABLE = "button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex='-1'])";

/** A command shortcut that would open or act on something behind the dialog (Cmd+K for Search, say). Copy, paste, cut, select all and
 *  undo are the editing keys of the dialog's own fields and stay. */
export function isBehindShortcut(e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey">): boolean {
  return (e.metaKey || e.ctrlKey) && !["c", "v", "x", "a", "z", "y"].includes(e.key.toLowerCase());
}

export interface ShareChatViewProps {
  state: ShareState;
  onDetails: (on: boolean) => void;
  onCreate: () => void;
  onClose: () => void;
  onCopy: (url: string) => void;
}

/** The dialog for `state`: what will be shared, who can open it, when it stops, "Include details", and Create link. */
export function ShareChatView({ state, onDetails, onCreate, onClose, onCopy }: ShareChatViewProps) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close.current();
        return;
      }
      // The app's shortcuts listen on the window after this capture, so stopping the key here keeps a second dialog from opening
      // under this one and taking focus when it closes.
      if (isBehindShortcut(e)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.key !== "Tab" || !box.current) return;
      const els = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (!els.length) return;
      const [first, last] = [els[0], els[els.length - 1]];
      const at = document.activeElement;
      // Focus that has left the dialog (a button it held was taken away) comes back in on the next Tab, never on to the page behind.
      if (!box.current.contains(at)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && at === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && at === last) {
        e.preventDefault();
        first.focus();
      }
    };
    // capture: ahead of the app's own Esc and any popover under the veil
    document.addEventListener("keydown", onKey, true);
    // A step that removes the focused control (Create link on an error) hands focus to the page: bring it back to the dialog.
    const onFocusIn = (e: FocusEvent) => {
      if (box.current && e.target instanceof Node && !box.current.contains(e.target)) {
        box.current.querySelector<HTMLElement>(FOCUSABLE)?.focus();
      }
    };
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("focusin", onFocusIn);
      if (back?.isConnected) back.focus();
    };
  }, []);
  const { ref, phase, target, details, error, url } = state;
  // A step that takes away the focused button (Create link when the yes's answer was lost and the dialog ends in its error, or when
  // the link is made and Copy and Done take its place) leaves focus on nothing. Before the new step is painted, focus goes to the
  // step's own first control (Cancel, or Done), so a keyboard or screen reader user is never left outside the dialog (CodeRabbit
  // on #847). The mount's own focus is the effect above's, so the first phase is left to it.
  const shownPhase = useRef(phase);
  useLayoutEffect(() => {
    if (shownPhase.current === phase) return;
    shownPhase.current = phase;
    if (box.current && !box.current.contains(document.activeElement)) {
      box.current.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    }
  }, [phase]);
  if (!ref) return null;
  const busy = phase === "creating";
  const title = target?.title || ref.title || t("thread.untitled");
  return (
    <div className="rm-veil" data-testid="share-veil" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} className="rm-dlg sh-dlg" role="dialog" aria-modal="true" aria-labelledby="sh-t" aria-busy={busy || undefined} data-testid="share-chat">
        <h2 id="sh-t" className="rm-t" data-testid="share-title">
          {t("shr.title", { title })}
        </h2>
        {phase === "loading" && <p className="rm-b">{t("shr.loading")}</p>}
        {target && phase !== "made" && (
          <dl className="sh-facts">
            <dt>{t("shr.what")}</dt>
            <dd data-testid="share-what">{target.messages === 1 ? t("shr.whatBodyOne") : target.messages > SHARE_MESSAGES ? t("shr.whatBodyCut", { n: SHARE_MESSAGES, total: target.messages }) : t("shr.whatBody", { n: target.messages })}</dd>
            <dt>{t("shr.who")}</dt>
            <dd data-testid="share-who">{t("shr.anyone")}</dd>
            <dt>{t("shr.when")}</dt>
            <dd data-testid="share-when">{t("shr.days")}</dd>
          </dl>
        )}
        {target && phase !== "made" && (
          <label className="sh-tick">
            <input type="checkbox" checked={details} disabled={busy} onChange={(e) => onDetails(e.target.checked)} data-testid="share-details" />
            <span>
              {t("shr.details")}
              <span className="sh-hint">{t("shr.detailsHint")}</span>
            </span>
          </label>
        )}
        {phase === "made" && url && (
          <div className="sh-made">
            <p className="rm-b">{t("shr.made")}</p>
            <input className="sh-url" readOnly value={url} onFocus={(e) => e.target.select()} aria-label={t("shr.anyone")} data-testid="share-url" />
          </div>
        )}
        {error && (
          <p className="rm-err" role="alert" data-testid="share-error">
            {error}
          </p>
        )}
        <div className="rm-f">
          {phase === "made" && url ? (
            <>
              <button type="button" className="rm-btn" onClick={() => onCopy(url)} data-testid="share-copy">
                {t("shr.copy")}
              </button>
              <button type="button" className="rm-btn" onClick={onClose} data-autofocus data-testid="share-done">
                {t("shr.done")}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="rm-btn" aria-disabled={busy || undefined} onClick={onClose} data-autofocus data-testid="share-cancel">
                {t("shr.cancel")}
              </button>
              {phase !== "error" && (
                // Creating… on the button while the link is made (account.md, Loading); it cannot be pressed until the dialog can
                // show what will be shared
                <button type="button" className="rm-btn sh-go" aria-disabled={phase !== "ready" || undefined} aria-busy={busy || undefined}
                  onClick={() => phase === "ready" && onCreate()} data-testid="share-create">
                  {busy ? t("shr.creating") : t("shr.create")}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** The dialog, over whatever is showing, while it is open. */
export function ShareChat() {
  const state = useSyncExternalStore(shareFlow.subscribe, shareFlow.get, shareFlow.get);
  if (!state.ref) return null;
  return createPortal(
    <ShareChatView
      state={state}
      onDetails={(on) => void shareFlow.setDetails(on)}
      onCreate={() => void shareFlow.confirm()}
      onClose={() => shareFlow.close()}
      onCopy={(url) => void navigator.clipboard?.writeText(url).then(() => sayToast(t("shr.copied")), () => undefined)}
    />,
    document.body,
  );
}
