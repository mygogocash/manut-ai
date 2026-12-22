// More, the shell's third tab (item 339, Gate G2 in docs/decisions/2026-12-05-mobile-redesign.md; the owner's reference
// 3df2ec7c): a two-column bento grid of rounded tiles (three or four columns on a tablet), each a title at its top left and an
// icon at its bottom left in a member's `--face-*-wear` hue (item 335a), and under the grid one line that says a tile can be held
// to pin it to the tab bar.
//
// The grid holds only what exists now. A tile whose item is not built, or that this person may not use, is not given to it by the
// host, so it is left out, never greyed. A tile opens its page; it never reaches a Mac. Pinning is a person's own shortcut:
//
// - a long press on a tile pins it (or unpins it), kept in the preferences store as `pinnedTabs`;
// - the same is a button of the tile's own menu ("Pin to tab bar"), which the keyboard (Tab to the tile's options, or the menu
//   key on the tile) and a screen reader reach, since a long press cannot be done without a finger;
// - at most two are pinned, and a third asks which of the two to replace, in a dialog that takes the focus.
import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { keepTab } from "../frame/AskSheet";
import { ChatItem, focusBeforeTraySwitch, type CloudChats } from "../frame/ChatRow";
import { DotsIcon, PinIcon } from "../frame/icons";
import { isPinnableTab, type PinnableTab } from "../prefsSchema";
import { cloudReadsEn } from "../strings/cloudReads";
import { fill, type MoreWords } from "../strings/frame";
import { replaceTab, toggleTab } from "./pins";
import { usePrefs } from "./usePrefs";
import "./more.css";

/** The workspace's cloud chats shown under the bento grid on More (item 339c), reusing the drawer's exact row menu,
 *  settle-once removal approval flow, share sheet entry, offline refusal, and pending/failed status UI. */
export interface MoreCloudChats extends CloudChats {
  /** Section heading above the cloud chats ("Chats"); defaults to `cloudReadsEn.chatsHeading`. */
  readonly heading?: string;
  /** Accessible name template for each row's actions button ("Actions for {title}"); defaults to `cloudReadsEn.chatActions`. */
  readonly actionsLabel?: string;
  /** Workspace id this chat list belongs to, keying open swipe trays so switching workspaces never carries a tray across. */
  readonly workspace?: string;
  /** Opens a cloud chat when tapped. */
  readonly open: (id: string) => void;
  /** Announces failed/pending status via `role="alert"` / `role="status"` (true by default; false on tablet when the sidebar Drawer already announces it). */
  readonly announceStatus?: boolean;
}

/** The members' hues a tile's icon wears (`--face-<hue>-wear`, item 335a). Never the working blue: blue means Working only. */
export type Hue = "mali" | "kit" | "nok" | "ploy" | "arm" | "t1" | "t2";

export interface MoreTile {
  /** The id the tab is pinned by: one of the store's pinnable tabs (`needs`, `machines`, `shops`). A tile whose id is not one (Sites,
   *  item 344b) only opens: it has no hold, no menu and no pin, since the store would not keep it. */
  id: PinnableTab | "sites";
  title: string;
  hue: Hue;
  icon: ReactNode;
  /** What waits (Needs you's count), in the corner and in the tile's name for a screen reader. */
  badge?: number;
  /** The tile's name for a screen reader, where its title alone would not say enough (a count). */
  name?: string;
  open: () => void;
}

/** How long a finger rests on a tile before it counts as a long press, in milliseconds. */
export const HOLD_MS = 500;
/** How far a finger may drift while it rests, in CSS pixels, before it is a scroll and not a hold. */
const DRIFT_PX = 10;

export function MoreHub({ words, tiles, cloud = null }: { words: MoreWords; tiles: readonly MoreTile[]; cloud?: MoreCloudChats | null | undefined }) {
  const { prefs, update } = usePrefs();
  const known = new Set<string>(tiles.map((t) => t.id));
  // Pins this host cannot open are not counted, as the tab bar leaves them out.
  const pinned = prefs.pinnedTabs.filter((id) => known.has(id));
  // A pin this host cannot show (Scheduled in a helper workspace) stays in the stored list and keeps its slot of the two, so
  // an owner who comes back to an owned workspace finds it still pinned; only a pin the person can see is offered to replace.
  const stored = prefs.pinnedTabs;
  const [menu, setMenu] = useState<string | null>(null);
  const [choosing, setChoosing] = useState<PinnableTab | null>(null);
  const [said, setSaid] = useState("");
  const [swiped, setSwiped] = useState<string | null>(null);
  const held = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const fired = useRef(false);
  const back = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const chatsTitleId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const chatsRef = useRef<HTMLElement>(null);
  const byId = new Map(tiles.map((t) => [t.id, t] as const));
  const cloudWorkspace = cloud?.workspace ?? null;
  const swipeKey = (id: string) => `${cloudWorkspace ?? ""}\n${id}`;
  const hasCloudActions = cloud !== null && (cloud.remove !== undefined || cloud.share !== undefined);
  const openSwiped =
    swiped !== null && hasCloudActions && cloud.chats.some((c) => swipeKey(c.id) === swiped) ? swiped : null;
  const setSwipe = (key: string, on: boolean) => {
    if (on && openSwiped !== null && openSwiped !== key) focusBeforeTraySwitch(chatsRef.current);
    setSwiped(on ? key : (was) => (was === key ? null : was));
  };
  useEffect(() => {
    setSwiped(null);
  }, [cloudWorkspace]);
  useEffect(() => {
    if (swiped !== null && openSwiped === null) setSwiped(null);
  }, [swiped, openSwiped]);
  useEffect(() => {
    if (choosing !== null) setSwiped(null);
  }, [choosing]);

  const save = (tabs: readonly string[]) => update({ pinnedTabs: tabs.filter(isPinnableTab) });
  const toggle = (tile: MoreTile) => {
    if (!isPinnableTab(tile.id)) return;
    const next = toggleTab(stored, tile.id);
    if (next.kind === "choose" && pinned.length === 0) {
      // Both slots hold pins this host hides, so there is nothing visible to replace. The stored pins stay as they are (the
      // owner's Scheduled comes back with the owned workspace) and the person is told why nothing changed.
      setSaid(words.pinsFull);
      return;
    }
    if (next.kind === "choose") {
      back.current = document.activeElement as HTMLElement | null;
      setChoosing(tile.id);
      return;
    }
    save(next.tabs);
    setSaid(fill(next.kind === "pinned" ? words.pinned : words.unpinned, { name: tile.title }));
  };
  const replace = (out: PinnableTab) => {
    if (!choosing) return;
    const tile = byId.get(choosing);
    save(replaceTab(stored, out, choosing));
    if (tile) setSaid(fill(words.pinned, { name: tile.title }));
    setChoosing(null);
  };

  const rest = () => {
    if (held.current) clearTimeout(held.current.timer);
    held.current = null;
  };
  useEffect(() => rest, []);
  // The picker takes the focus, and gives it back to where the person was when it goes.
  useEffect(() => {
    if (choosing) dialog.current?.querySelector<HTMLElement>("button")?.focus();
    else if (back.current) {
      back.current.focus();
      back.current = null;
    }
  }, [choosing]);
  // A tap outside an open menu closes it, as does Escape (below).
  useEffect(() => {
    if (menu === null) return;
    const away = (e: Event) => {
      if (!(e.target instanceof Element) || !e.target.closest("[data-menu-of]")) setMenu(null);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [menu]);

  const press = (tile: MoreTile) => ({
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0 || !e.isPrimary) return;
      // Cleared before the pinnable check: a hold that ended in a pointercancel leaves it true, and the next tap on a tile that
      // cannot be pinned (Sites) would then be swallowed as the end of a hold.
      fired.current = false;
      if (!isPinnableTab(tile.id)) return;
      rest();
      const timer = setTimeout(() => {
        held.current = null;
        fired.current = true;
        toggle(tile);
      }, HOLD_MS);
      held.current = { timer, x: e.clientX, y: e.clientY };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const at = held.current;
      if (at && Math.hypot(e.clientX - at.x, e.clientY - at.y) > DRIFT_PX) rest();
    },
    onPointerUp: rest,
    onPointerCancel: rest,
    onPointerLeave: rest,
    // A hold that pinned is not also a tap: the page must not open under the finger that just pinned it.
    onClick: (e: MouseEvent) => {
      if (fired.current) {
        fired.current = false;
        e.preventDefault();
        return;
      }
      tile.open();
    },
    onContextMenu: (e: MouseEvent) => {
      // The menu key, Shift+F10 and a right click open the tile's own menu; a long press on a phone must not open the system's.
      e.preventDefault();
      if (!fired.current && isPinnableTab(tile.id)) setMenu(tile.id);
    },
  });

  return (
    <div className="pf-scroll">
      <div className="pf-page mh-page">
        <ul className="mh-grid" data-testid="more-grid" inert={choosing !== null || undefined}>
          {tiles.map((tile) => {
            const on = isPinnableTab(tile.id) && pinned.includes(tile.id);
            const open = menu === tile.id;
            return (
              <li key={tile.id} className="mh-cell" data-menu-of={tile.id} data-hue={tile.hue}>
                {/* The tile is a card, not a button: the button that opens it holds its title and spreads over the whole card (more.css),
                    and the tile's own menu button sits in the card's foot, so no button lies over another. */}
                <div className="mh-tile">
                  <button
                    type="button"
                    className="mh-open"
                    data-testid={`more-tile-${tile.id}`}
                    data-pinned={on || undefined}
                    aria-label={tile.name}
                    {...press(tile)}
                    onKeyDown={(e: KeyboardEvent) => {
                      fired.current = false;
                      if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
                        e.preventDefault();
                        if (isPinnableTab(tile.id)) setMenu(tile.id);
                      }
                    }}
                  >
                    <span className="mh-title">{tile.title}</span>
                    {tile.badge ? (
                      <span className="mh-badge" aria-hidden="true">
                        {tile.badge}
                      </span>
                    ) : null}
                  </button>
                  <div className="mh-foot">
                    <span className="mh-icon" aria-hidden="true">
                      {tile.icon}
                    </span>
                    {on && (
                      <span className="mh-pin" aria-hidden="true">
                        <PinIcon />
                      </span>
                    )}
                    {isPinnableTab(tile.id) && (
                      <button
                        type="button"
                        className="mh-more"
                        aria-label={fill(words.options, { name: tile.title })}
                        aria-haspopup="menu"
                        aria-expanded={open}
                        data-testid={`more-options-${tile.id}`}
                        onClick={() => setMenu(open ? null : tile.id)}
                      >
                        <DotsIcon />
                      </button>
                    )}
                  </div>
                </div>
                {open && (
                  <ul
                    className="mh-menu"
                    role="menu"
                    aria-label={tile.title}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        e.stopPropagation();
                        setMenu(null);
                        e.currentTarget.parentElement?.querySelector<HTMLElement>(".mh-more")?.focus();
                      }
                    }}
                  >
                    <li role="none">
                      <button
                        type="button"
                        role="menuitem"
                        className="mh-item"
                        data-testid={`more-pin-${tile.id}`}
                        ref={(el) => el?.focus()}
                        onClick={() => {
                          setMenu(null);
                          toggle(tile);
                        }}
                      >
                        {on ? words.unpin : words.pin}
                      </button>
                    </li>
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
        <p className="mh-hint" data-testid="more-hint" inert={choosing !== null || undefined}>
          {words.hint}
        </p>
        {cloud && (cloud.chats.length > 0 || cloud.failed || cloud.pending) && (
          <section
            ref={chatsRef}
            className="mh-chats"
            aria-labelledby={chatsTitleId}
            data-testid="more-cloud-chats"
            inert={choosing !== null || undefined}
          >
            <h2 id={chatsTitleId} className="mh-chats-title">
              {cloud.heading ?? cloudReadsEn.chatsHeading}
            </h2>
            {(cloud.failed || cloud.pending) && (
              <div
                className="mh-chats-note"
                role={cloud.announceStatus !== false && cloud.failed ? "alert" : undefined}
                data-testid={cloud.failed ? "more-cloud-chats-error" : "more-cloud-chats-pending"}
              >
                {cloud.failed ? (
                  <p>{cloud.failed.text}</p>
                ) : (
                  <p
                    role={cloud.announceStatus !== false ? "status" : undefined}
                    aria-live={cloud.announceStatus !== false ? "polite" : undefined}
                    aria-atomic={cloud.announceStatus !== false ? "true" : undefined}
                  >
                    {cloud.pending!.text}
                  </p>
                )}
                <button
                  type="button"
                  className="pf-row"
                  onClick={(cloud.failed ?? cloud.pending!).retry}
                  data-testid="more-cloud-chats-retry"
                >
                  {(cloud.failed ?? cloud.pending!).retryLabel}
                </button>
              </div>
            )}
            {cloud.chats.length > 0 && (
              <div className="mh-chats-card">
                <ul className="pf-rows">
                  {cloud.chats.map((chat) => {
                    const key = swipeKey(chat.id);
                    return (
                      <ChatItem
                        key={chat.id}
                        chat={{ title: chat.title, sub: cloud.where, state: null, id: chat.id }}
                        labels={{ chatActions: cloud.actionsLabel ?? cloudReadsEn.chatActions }}
                        here={false}
                        pinned={false}
                        canPin={false}
                        onRemove={cloud.remove ? () => cloud.remove!({ id: chat.id, title: chat.title }) : undefined}
                        onShare={cloud.share ? () => cloud.share!({ id: chat.id, title: chat.title }) : undefined}
                        {...(cloud.shareWords ? { shareWords: cloud.shareWords } : {})}
                        removeOffline={cloud.offline ?? false}
                        {...(cloud.removeWords ? { removeWords: cloud.removeWords } : {})}
                        open={openSwiped === key}
                        setOpen={(on) => setSwipe(key, on)}
                        go={() => cloud.open(chat.id)}
                        pin={() => undefined}
                        testId="more-cloud-chat"
                        pinTestId="more-chat-pin"
                        shareTestId="more-chat-share"
                        removeTestId="more-chat-remove"
                        dataAttr="cloud"
                      />
                    );
                  })}
                </ul>
              </div>
            )}
          </section>
        )}
        <p className="k-vh" role="status" data-testid="more-said">
          {said}
        </p>
        {choosing && (
          <div className="mh-scrim" onClick={() => setChoosing(null)}>
            <div
              ref={dialog}
              className="mh-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby={titleId}
              data-testid="more-replace"
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setChoosing(null);
                } else keepTab(e, dialog.current);
              }}
            >
              <h2 id={titleId} className="mh-dialog-title">
                {words.replaceTitle}
              </h2>
              {pinned.map((id) => {
                const tile = byId.get(id as PinnableTab);
                return tile ? (
                  <button key={id} type="button" className="mh-choice" data-testid={`more-replace-${id}`} onClick={() => replace(id as PinnableTab)}>
                    {fill(words.replaceWith, { name: tile.title })}
                  </button>
                ) : null;
              })}
              <button type="button" className="mh-choice mh-cancel" data-testid="more-replace-cancel" onClick={() => setChoosing(null)}>
                {words.cancel}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
