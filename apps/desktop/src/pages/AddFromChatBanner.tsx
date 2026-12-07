// Quiet owner-only inline suggestion above the chat composer when the owner's latest message asks to add a team member
// (item 327b). Opening it switches to My team with Add a member pre-filled on the matched role; it never adds silently.
import { useLayoutEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { helpedShop } from "../lib/shops";
import { runtimeKind } from "../runtime";
import { MEMBER_TEMPLATES } from "../runtime/mission";
import { useStore } from "../state/store";
import type { ChatItem } from "../state/types";
import { availableChatAdd, latestUserMessage, matchAddFromChat } from "./addFromChat";

/** Moves keyboard focus to an enabled composer input (or another enabled control outside this banner, falling back to the main
 *  container) so focus never stays stranded on document.body when the banner is dismissed or disappears on a state change. */
function moveFocusOutOfBanner(): void {
  const target =
    document.querySelector<HTMLElement>('[data-testid="composer"]:not(:disabled), .composer textarea:not(:disabled)') ??
    Array.from(document.querySelectorAll<HTMLElement>('main button:not(:disabled), [role="main"] button:not(:disabled), button:not(:disabled)')).find(
      (el) => !el.closest('[data-testid="chat-add-member-suggest"]'),
    ) ??
    document.querySelector<HTMLElement>('main, [role="main"]');
  if (!target) return;
  if (target.tabIndex < 0 && !target.hasAttribute("tabindex") && !target.matches("button, input, textarea, select, a[href]")) {
    target.setAttribute("tabindex", "-1");
  }
  target.focus();
}

export function AddFromChatBanner({ chatKey, items }: { chatKey: string; items: readonly ChatItem[] | undefined }) {
  const s = useStore();
  const [dismissed, setDismissed] = useState<string | null>(null);
  const bannerHadFocus = useRef(false);
  const wasVisible = useRef(false);
  const latest = latestUserMessage(items);
  const scopeKey = latest ? `${s.shops.current ?? ""}:${chatKey}:${latest.id}` : null;
  // Helpers cannot choose the team, and Practice has a fixed team; offline cannot open a live add either.
  const offer =
    !helpedShop(s.shops) && s.conn === "open" && runtimeKind() !== "mock" && latest && scopeKey !== null && dismissed !== scopeKey
      ? availableChatAdd(matchAddFromChat(latest.text), s.bots, true)
      : null;
  const visible = offer !== null;

  useLayoutEffect(() => {
    if (wasVisible.current && !visible) {
      const lostToBody = !document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected;
      if (bannerHadFocus.current && lostToBody) {
        moveFocusOutOfBanner();
      }
      bannerHadFocus.current = false;
    }
    wasVisible.current = visible;
  }, [visible]);

  if (!offer || scopeKey === null) return null;
  const template = offer.template;
  const known = template ? MEMBER_TEMPLATES[template] : null;
  const line = known
    ? t("team.fromChat.role", { name: known.name, role: t(known.role) })
    : t("team.fromChat.any");
  const openLabel = known ? t("team.fromChat.openRole", { name: known.name }) : t("team.fromChat.open");
  const onOpen = () => {
    bannerHadFocus.current = false;
    s.openAddMember(template);
  };
  const onDismiss = () => {
    bannerHadFocus.current = false;
    moveFocusOutOfBanner();
    setDismissed(scopeKey);
  };
  return (
    <div
      className="chat-add-suggest"
      role="status"
      aria-live="polite"
      data-testid="chat-add-member-suggest"
      data-template={template ?? ""}
      onFocus={() => {
        bannerHadFocus.current = true;
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) bannerHadFocus.current = false;
      }}
    >
      <span className="chat-add-suggest-text">{line}</span>
      <div className="chat-add-suggest-acts">
        <button type="button" className="chat-add-suggest-open" onClick={onOpen} data-testid="chat-add-member-open">
          {openLabel}
        </button>
        <button type="button" className="chat-add-suggest-dismiss" onClick={onDismiss} data-testid="chat-add-member-dismiss">
          {t("team.fromChat.dismiss")}
        </button>
      </div>
    </div>
  );
}
