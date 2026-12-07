// Quiet owner-only inline suggestion above the chat composer when the owner's latest message asks to add a team member
// (item 327b). Opening it switches to My team with Add a member pre-filled on the matched role; it never adds silently.
import { useState } from "react";
import { t } from "../i18n";
import { helpedShop } from "../lib/shops";
import { runtimeKind } from "../runtime";
import { MEMBER_TEMPLATES } from "../runtime/mission";
import { useStore } from "../state/store";
import type { ChatItem } from "../state/types";
import { availableChatAdd, latestUserMessage, matchAddFromChat } from "./addFromChat";

export function AddFromChatBanner({ chatKey, items }: { chatKey: string; items: readonly ChatItem[] | undefined }) {
  const s = useStore();
  const [dismissed, setDismissed] = useState<string | null>(null);
  // Helpers cannot choose the team, and Practice has a fixed team; offline cannot open a live add either.
  if (helpedShop(s.shops) || s.conn !== "open" || runtimeKind() === "mock") return null;
  const latest = latestUserMessage(items);
  if (!latest) return null;
  const scopeKey = `${s.shops.current ?? ""}:${chatKey}:${latest.id}`;
  if (dismissed === scopeKey) return null;
  const offer = availableChatAdd(matchAddFromChat(latest.text), s.bots, true);
  if (!offer) return null;
  const template = offer.template;
  const known = template ? MEMBER_TEMPLATES[template] : null;
  const line = known
    ? t("team.fromChat.role", { name: known.name, role: t(known.role) })
    : t("team.fromChat.any");
  const openLabel = known ? t("team.fromChat.openRole", { name: known.name }) : t("team.fromChat.open");
  const onDismiss = () => {
    // Move focus to an enabled composer input (or another enabled control outside this banner) before unmounting so keyboard focus never drops to document.body.
    const target =
      document.querySelector<HTMLElement>('[data-testid="composer"]:not(:disabled), .composer textarea:not(:disabled)') ??
      Array.from(document.querySelectorAll<HTMLElement>('main button:not(:disabled), [role="main"] button:not(:disabled), button:not(:disabled)')).find(
        (el) => !el.closest('[data-testid="chat-add-member-suggest"]'),
      );
    target?.focus();
    setDismissed(scopeKey);
  };
  return (
    <div className="chat-add-suggest" role="status" aria-live="polite" data-testid="chat-add-member-suggest" data-template={template ?? ""}>
      <span className="chat-add-suggest-text">{line}</span>
      <div className="chat-add-suggest-acts">
        <button type="button" className="chat-add-suggest-open" onClick={() => s.openAddMember(template)} data-testid="chat-add-member-open">
          {openLabel}
        </button>
        <button type="button" className="chat-add-suggest-dismiss" onClick={onDismiss} data-testid="chat-add-member-dismiss">
          {t("team.fromChat.dismiss")}
        </button>
      </div>
    </div>
  );
}
