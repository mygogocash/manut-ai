// Local chat notices (item 400): tells the person when chats cannot be saved on this computer (platforms without a
// keychain yet: Windows, Linux) or when the current local chat reached its 32 MB limit and offers a New chat button.
import { useSyncExternalStore } from "react";
import { Banner } from "@manut/ui-kit";
import { t } from "../i18n";
import { Icon } from "../ui/icons";
import { runtimeKind } from "../runtime";
import { BUDDY } from "../lib/lead";
import { getLocalChatUiState, subscribeLocalChatUi } from "../runtime/localChatLog";

export function LocalChatBanners({
  botName,
  chatId,
  onNewChat,
}: {
  botName: string;
  chatId: string;
  onNewChat?: () => void;
}) {
  const state = useSyncExternalStore(subscribeLocalChatUi, getLocalChatUiState, getLocalChatUiState);
  if (runtimeKind() !== "mock" || botName !== BUDDY) return null;
  const full = state.fullChats.has(chatId);
  const notKept = state.storage === "unavailable";
  const locked = state.storage === "locked";
  if (!full && !notKept && !locked) return null;
  return (
    <>
      {notKept && (
        <div className="chat-banner">
          <Banner tone="info" icon={<Icon name="info" />} testId="chat-not-kept">
            {t("chat.notKeptHere")}
          </Banner>
        </div>
      )}
      {locked && (
        <div className="chat-banner">
          <Banner tone="warn" icon={<Icon name="circle-alert" />} testId="chat-keychain-locked">
            {t("chat.localKeychainLocked")}
          </Banner>
        </div>
      )}
      {full && (
        <div className="chat-banner">
          <Banner tone="warn" icon={<Icon name="circle-alert" />} testId="chat-local-full">
            <span>{t("chat.localFull")}</span>
            {onNewChat && (
              <button type="button" className="chat-stuck-act" onClick={onNewChat} data-testid="chat-full-new">
                {t("chat.newChat")}
              </button>
            )}
          </Banner>
        </div>
      )}
    </>
  );
}
