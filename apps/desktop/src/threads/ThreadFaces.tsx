// Overlapping 28px faces in a chat's header (item 383c4d; docs/design/team-first): Manut (or the chat's owner) first,
// keeping `thread-back` so pressing it leads to their main chat, followed by each team member given work in this chat.
// Pressing a member's face opens their page through `openMember` / `openSpecialistPath` so Back returns to this chat
// and restores scroll position and focus onto the button that opened it. Past four faces, extra members fold into a
// "+N" button with a keyboard-accessible popover so the header never overflows at 900x600.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getDraft } from "../app/drafts";
import { t } from "../i18n";
import type { Bot } from "../lib/protocol";
import { helpedShop } from "../lib/shops";
import { useReturnFocus } from "../pages/specialistPath";
import { openMember } from "../pages/teamNow";
import { useStore, type TimelineItem } from "../state/store";
import { Avatar, Popover } from "../ui";
import { chatParticipants, type ChatParticipant } from "./faces";

/** Reads the open chat timeline's scroll position from its sibling `.pane[data-pane]` element. */
function paneScrollTop(chatKey: string): number | null {
  if (typeof document === "undefined") return null;
  for (const pane of document.querySelectorAll<HTMLElement>("[data-pane]")) {
    if (pane.dataset.pane === chatKey) {
      const scroller = pane.querySelector<HTMLElement>(".thread");
      return scroller ? scroller.scrollTop : null;
    }
  }
  return null;
}

function MemberFaceButton({
  participant,
  chatKey,
  sourceLabel,
  helping,
  onOpen,
}: {
  participant: ChatParticipant;
  chatKey: string;
  sourceLabel: string;
  helping: boolean;
  onOpen: (participant: ChatParticipant, returnFocusSelector: string) => void;
}) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const testId = `thread-face-${participant.id}`;
  const selector = `[data-testid="${testId}"]`;
  const label = helping ? t("thread.openMain", { name: participant.name }) : t("thread.openMember", { name: participant.name });
  useReturnFocus(chatKey, null, btnRef, selector);

  return (
    <button
      ref={btnRef}
      type="button"
      className="th-face"
      aria-label={label}
      title={label}
      onClick={() => onOpen(participant, selector)}
      data-testid={testId}
      data-source={sourceLabel}
    >
      <Avatar bot={participant.id} size={28} />
    </button>
  );
}

export function ThreadFaces({
  bot,
  chatKey,
  sourceLabel,
  items,
}: {
  bot: Bot;
  chatKey: string;
  sourceLabel: string;
  items: readonly TimelineItem[] | undefined;
}) {
  const s = useStore();
  const helping = !!helpedShop(s.shops);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const { shown, overflow } = useMemo(() => chatParticipants(bot, items, s.bots), [bot, items, s.bots]);

  // Close the overflow popover when switching chats or workspaces so a previous chat's list never stays open.
  useEffect(() => {
    setMoreOpen(false);
  }, [chatKey, s.shops.current]);

  useReturnFocus(chatKey, null, moreRef, '[data-testid="thread-faces-more"]');

  const closeMore = useCallback((why: "escape" | "outside") => {
    setMoreOpen(false);
    if (why === "escape") moreRef.current?.focus();
  }, []);

  const openGivenMember = useCallback(
    (participant: ChatParticipant, returnFocusSelector: string) => {
      openMember(
        s,
        { id: participant.id, lead: false },
        {
          sourceChat: chatKey,
          sourceLabel,
          messageId: null,
          jobId: participant.jobId,
          signedMemberId: participant.id,
          signedMemberName: participant.name,
          scrollTop: paneScrollTop(chatKey),
          draftText: getDraft(chatKey),
          returnFocusSelector,
        },
      );
    },
    [s, chatKey, sourceLabel],
  );

  const ownerLabel = t("thread.openMain", { name: bot.display_name });
  const moreLabel = overflow.length === 1 ? t("thread.moreMember1") : t("thread.moreMembers", { n: overflow.length });

  return (
    <div className="th-faces" role="group" aria-label={t("thread.inChat")} data-testid="thread-faces">
      {shown.map((p) =>
        p.owner ? (
          <button
            key={p.id}
            type="button"
            className="th-face"
            aria-label={ownerLabel}
            title={ownerLabel}
            onClick={() => void s.openThread(bot.name, null)}
            data-testid="thread-back"
          >
            <Avatar bot={p.id} size={28} />
          </button>
        ) : (
          <MemberFaceButton
            key={p.id}
            participant={p}
            chatKey={chatKey}
            sourceLabel={sourceLabel}
            helping={helping}
            onOpen={openGivenMember}
          />
        ),
      )}
      {overflow.length > 0 && (
        <span className="th-faces-more-wrap">
          <button
            ref={moreRef}
            type="button"
            className="th-face th-faces-more"
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            aria-label={moreLabel}
            title={moreLabel}
            onClick={() => setMoreOpen((v) => !v)}
            data-testid="thread-faces-more"
          >
            +{overflow.length}
          </button>
          <Popover
            open={moreOpen}
            onClose={closeMore}
            align="right"
            fit
            width={220}
            label={t("thread.inChat")}
            className="th-faces-pop"
            testId="thread-faces-pop"
          >
            {overflow.map((p) => {
              const label = helping ? t("thread.openMain", { name: p.name }) : t("thread.openMember", { name: p.name });
              return (
                <button
                  key={p.id}
                  type="button"
                  className="th-faces-pop-row"
                  aria-label={label}
                  onClick={() => {
                    setMoreOpen(false);
                    openGivenMember(p, '[data-testid="thread-faces-more"]');
                  }}
                  data-testid={`thread-face-${p.id}`}
                >
                  <Avatar bot={p.id} size={24} />
                  <span className="th-faces-pop-n">{p.name}</span>
                </button>
              );
            })}
          </Popover>
        </span>
      )}
    </div>
  );
}
