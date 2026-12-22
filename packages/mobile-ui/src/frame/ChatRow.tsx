// Shared swipeable chat row and row menu used by both the mobile Drawer (items 339, 339b, 331k) and More (item 339c).
// Keeping one component guarantees both surfaces enforce the exact same touch swipe, keyboard ArrowLeft/ArrowRight/Escape,
// screen-reader Actions button, offline disabling, and focus-restoration rules.
import type { ChatState } from "@manut/machine-client";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { fill } from "../strings/frame";
import { removeChatEn, type RemoveChatWords } from "../strings/removeChat";
import { shareChatEn, type ShareChatWords } from "../strings/shareChat";
import { useSwipe } from "./hooks";

/** What a chat row shows of one chat, a Mac's or the workspace's in the cloud. */
export interface ShownChat {
  readonly title: string;
  /** The line under the title: the Mac it is on, or "In the cloud". */
  readonly sub: string | null;
  readonly state: ChatState | null;
  /** Row identifier written to `data-chat` or `data-cloud`. */
  readonly id: string;
}

/** The chats a signed-in phone's workspace keeps in the cloud (items 341e, 339b, 331k, 339c). */
export interface CloudChats {
  /** "In the cloud", the line under each, as a Mac's chat says which Mac it is on. */
  where: string;
  chats: readonly { readonly id: string; readonly title: string }[];
  /** Opens the shared approval-core removal flow (owner only; omitted for helpers). */
  remove?: (chat: { readonly id: string; readonly title: string }) => void;
  /** True while offline: Remove and Share stay visible on swipe but disabled so neither can start offline. */
  offline?: boolean;
  /** Optional localized copy for the Remove swipe action; defaults to `removeChatEn`. */
  removeWords?: Pick<RemoveChatWords, "remove" | "removeNamed" | "offline">;
  /** Opens the share sheet for a chat (owner only; omitted for helpers, who never see Share). Item 331k. */
  share?: (chat: { readonly id: string; readonly title: string }) => void;
  shareWords?: Pick<ShareChatWords, "share" | "shareNamed">;
  /** The chats could not be read: the line to say so and the button that reads again. A failed read is not an empty list. */
  failed?: { readonly text: string; readonly retryLabel: string; readonly retry: () => void };
  /** An uncertain removal could not be settled yet: polite status line with a button to check again. */
  pending?: { readonly text: string; readonly retryLabel: string; readonly retry: () => void };
}

/** Words `ChatItem` reads for its row actions and optional Mac state dots. */
export interface ChatItemLabels {
  /** Accessible name template for the row's actions toggle ("Actions for {title}"). */
  readonly chatActions: string;
  readonly pinChat?: string;
  readonly unpinChat?: string;
  readonly needsYou?: string;
  readonly working?: string;
}

/** Moves focus out of an open swipe action tray back to its chat row before switching to another row makes the outgoing tray inert. */
export function focusBeforeTraySwitch(container: HTMLElement | null) {
  const active = container?.ownerDocument.activeElement;
  const tray = active instanceof HTMLElement ? active.closest<HTMLElement>(".pf-swipe-acts") : null;
  if (tray && container?.contains(tray)) {
    const target =
      tray.closest(".pf-swipe")?.querySelector<HTMLElement>(".pf-chat:not(:disabled)") ??
      container.querySelector<HTMLElement>(".pf-row:not(:disabled)");
    target?.focus();
  }
}

/** One swipeable chat row: tapping opens it, and swiping left (or pressing ArrowLeft / the SR Actions button) reveals what the
 *  person may do with it (Pin for Mac chats; Share and/or Remove for owner cloud chats). Helpers and read-only rows receive no
 *  actions and leave swipe propagation intact. */
export function ChatItem({
  chat,
  labels,
  here,
  pinned,
  canPin,
  onRemove,
  removeOffline = false,
  removeWords = removeChatEn,
  onShare,
  shareWords = shareChatEn,
  open,
  setOpen,
  go,
  pin,
  testId = "phone-chat-item",
  pinTestId = "phone-chat-pin",
  shareTestId = "phone-chat-share",
  removeTestId = "phone-chat-remove",
  dataAttr = "chat",
}: {
  chat: ShownChat;
  labels: ChatItemLabels;
  here: boolean;
  pinned: boolean;
  canPin: boolean;
  /** Only passed for owner cloud chats; omitted on Mac chats and for helpers so no dead Remove control is ever drawn. */
  onRemove?: (() => void) | undefined;
  removeOffline?: boolean;
  removeWords?: Pick<RemoveChatWords, "remove" | "removeNamed" | "offline">;
  /** Only passed for owner cloud chats (item 331k): opens the share sheet. Disabled offline, as Remove is. */
  onShare?: (() => void) | undefined;
  shareWords?: Pick<ShareChatWords, "share" | "shareNamed">;
  open: boolean;
  setOpen: (open: boolean) => void;
  go: () => void;
  pin: () => void;
  testId?: string;
  pinTestId?: string;
  shareTestId?: string;
  removeTestId?: string;
  dataAttr?: "chat" | "cloud";
}) {
  const state = chat.state;
  const rowBtn = useRef<HTMLButtonElement>(null);
  const actsBox = useRef<HTMLDivElement>(null);
  const removeBtn = useRef<HTMLButtonElement>(null);
  const shareBtn = useRef<HTMLButtonElement>(null);
  const [removeDisabled, setRemoveDisabled] = useState(removeOffline);
  const [trayInert, setTrayInert] = useState(!open);
  const focusTrayOnOpen = useRef(false);
  const canRemove = onRemove !== undefined;
  const canShare = onShare !== undefined;
  const actionCount = (canPin ? 1 : 0) + (canShare ? 1 : 0) + (canRemove ? 1 : 0);
  const hasActions = actionCount > 0;
  // Move focus back to the row before marking the actions tray inert on any external close (such as a workspace switch).
  useLayoutEffect(() => {
    if (!open) {
      if (actsBox.current && document.activeElement instanceof Node && actsBox.current.contains(document.activeElement)) {
        rowBtn.current?.focus();
      }
      setTrayInert(true);
    } else {
      setTrayInert(false);
    }
  }, [open]);
  // When ArrowLeft or the Actions button opened the tray, move focus to its first enabled action once inert clears.
  useEffect(() => {
    if (!open || trayInert || !focusTrayOnOpen.current) return;
    focusTrayOnOpen.current = false;
    actsBox.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [open, trayInert]);
  // Move focus back to the row before disabling the focused Remove or Share button when going offline so focus never drops to body.
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (removeOffline && focused !== null && (focused === removeBtn.current || focused === shareBtn.current)) {
      rowBtn.current?.focus();
    }
    setRemoveDisabled(removeOffline);
  }, [removeOffline]);
  // Move focus back to the row before setting the actions container inert so focus never drops to the document body.
  const closeActions = () => {
    if (actsBox.current && document.activeElement instanceof Node && actsBox.current.contains(document.activeElement)) {
      rowBtn.current?.focus();
    }
    setOpen(false);
  };
  const swipe = useSwipe((way) => {
    if (!hasActions) return;
    if (way === "close") setOpen(true);
    else if (way === "open") closeActions();
  });
  const act = (e: KeyboardEvent) => {
    if (!hasActions) return;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      if (open) {
        actsBox.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
      } else {
        focusTrayOnOpen.current = true;
        setOpen(true);
      }
    } else if (e.key === "ArrowRight" || e.key === "Escape") {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        closeActions();
      }
    }
  };
  return (
    <li
      className="pf-swipe"
      data-open={open || undefined}
      data-actions={actionCount > 1 ? String(actionCount) : undefined}
      data-testid={testId}
      onKeyDown={act}
    >
      {hasActions && (
        <div ref={actsBox} className="pf-swipe-acts" inert={trayInert || undefined}>
          {canPin && (
            <button
              type="button"
              className="pf-act"
              data-testid={pinTestId}
              onClick={() => {
                closeActions();
                pin();
              }}
            >
              {pinned ? (labels.unpinChat ?? "") : (labels.pinChat ?? "")}
            </button>
          )}
          {canShare && (
            <button
              ref={shareBtn}
              type="button"
              className="pf-act"
              data-testid={shareTestId}
              aria-label={fill(shareWords.shareNamed, { title: chat.title })}
              disabled={removeDisabled}
              title={removeOffline ? removeWords.offline : undefined}
              onClick={() => {
                if (removeOffline) return;
                closeActions();
                onShare();
              }}
            >
              {shareWords.share}
            </button>
          )}
          {canRemove && (
            <button
              ref={removeBtn}
              type="button"
              className="pf-act pf-act-danger"
              data-testid={removeTestId}
              aria-label={fill(removeWords.removeNamed, { title: chat.title })}
              disabled={removeDisabled}
              title={removeOffline ? removeWords.offline : undefined}
              onClick={() => {
                if (removeOffline) return;
                closeActions();
                onRemove();
              }}
            >
              {removeWords.remove}
            </button>
          )}
        </div>
      )}
      <div
        className="pf-swipe-row"
        // Stop propagation only when this row owns swipe actions so swiping left over read-only/helper rows still closes a modal drawer.
        onPointerDown={(e) => {
          if (!hasActions) return;
          e.stopPropagation();
          swipe.onPointerDown(e);
        }}
      >
        <button
          ref={rowBtn}
          type="button"
          className="pf-row pf-chat"
          aria-current={here ? "page" : undefined}
          data-chat={dataAttr === "chat" ? chat.id : undefined}
          data-cloud={dataAttr === "cloud" ? chat.id : undefined}
          data-state={state ?? undefined}
          data-pinned={pinned || undefined}
          onClick={() => {
            if (open) closeActions();
            else go();
          }}
        >
          <span className="pf-row-main">
            <span className="pf-row-title">{chat.title}</span>
            {chat.sub && <span className="pf-row-sub">{chat.sub}</span>}
          </span>
          {state === "needs_you" && <span className="pf-dot" role="img" aria-label={labels.needsYou} />}
          {state === "working" && <span className="pf-dot pf-dot-work" role="img" aria-label={labels.working} />}
        </button>
        {hasActions && (
          <button
            type="button"
            className="pf-act-sr k-vh"
            aria-expanded={open}
            aria-label={fill(labels.chatActions, { title: chat.title })}
            onClick={() => {
              if (open) closeActions();
              else {
                focusTrayOnOpen.current = true;
                setOpen(true);
              }
            }}
          >
            <span aria-hidden="true">•••</span>
          </button>
        )}
      </div>
    </li>
  );
}
