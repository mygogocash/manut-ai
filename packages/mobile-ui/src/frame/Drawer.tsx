// The drawer (item 330; machines.md, "Chat on the phone", step 2): New chat, Manut, Needs you, then the chats by day, then
// More. On a phone it slides over the page from the left, from the menu or a swipe from the screen's edge, and a swipe
// back, a tap outside it, its Close button or Escape closes it; on a tablet it stays open beside the page as a sidebar.
//
// On a phone it is always in the page and only slides out of the way (`data-open`, frame.css), so it moves on the
// stylesheet's one panel-sliding transition (`--tr-slide`, docs/motion.md) and with reduced motion simply is or is not
// there. Closed, it is inert: nothing in it can be reached by touch, Tab or a screen reader.
//
// The design's My team row is left out, and Search is a row only where the host gave its words (item 340): the phone has no team page, and a page a person cannot use is left
// out of their menu, not greyed (the design system's No permission pattern). New chat shows only where a Mac lets this
// phone start one, which the app's Answer level never does (answerOnly.ts).
import { BrandMark, Button } from "@manut/ui-kit";
import { useEffect, useId, useRef, type ReactNode } from "react";
import type { MacStrings } from "../strings/mac";
import { fill, type FrameWords } from "../strings/frame";
import { keepTab } from "./AskSheet";
import { MemberFace } from "./Face";
import { useSwipe } from "./hooks";
import { CloseIcon, MoreIcon, NeedsIcon, NewChatIcon, SearchIcon } from "./icons";
import { byDay, samePlace, type ChatPlace, type PhoneChat } from "./model";

export type Page = { readonly kind: "chat"; readonly place: ChatPlace } | { readonly kind: "home" | "manut" | "needs" | "more" | "new" };

export const placeOf = (chat: PhoneChat): ChatPlace => ({ host: chat.host, chat: chat.row.chat });

function Row({ icon, label, name, current, badge, onClick, testId }: {
  icon: ReactNode;
  label: ReactNode;
  /** The row's name for a screen reader, where its words alone would not say enough (a count). */
  name?: string | undefined;
  current: boolean;
  badge?: number;
  onClick: () => void;
  testId?: string;
}) {
  return (
    <button
      type="button"
      className="pf-row"
      aria-current={current ? "page" : undefined}
      aria-label={name}
      data-waiting={badge ? "" : undefined}
      data-testid={testId}
      onClick={onClick}
    >
      <span className="pf-row-icon">{icon}</span>
      <span className="pf-row-main">
        <span className="pf-row-title">{label}</span>
      </span>
      {badge ? <span className="pf-badge">{badge}</span> : null}
    </button>
  );
}

export function Drawer({ m, words, chats, page, now, canStart, multi, go, modal, open, close, id, inert = false, search, searchLabel }: {
  m: MacStrings;
  words: FrameWords;
  chats: readonly PhoneChat[];
  page: Page | null;
  now: number;
  canStart: boolean;
  /** More than one Mac is paired: each chat then says which it is on. */
  multi: boolean;
  go: (page: Page, again?: boolean) => void;
  /** Over the page, on a phone; beside it on a tablet. */
  modal: boolean;
  /** Over the page and drawn now. A sidebar is always open. */
  open: boolean;
  close: () => void;
  /** The element's id, which the menu button names (`aria-controls`). */
  id: string;
  /** Search (item 340): a row that opens it, where the host has its words. */
  search?: (() => void) | undefined;
  searchLabel?: string | undefined;
  /** Out of reach, as a sidebar is behind an approval sheet: it is outside the page's own `main`, which the sheet makes inert,
   *  so it is made so on its own. A drawer over the page has its own rule (inert while it is shut). */
  inert?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const base = useId();
  const waiting = chats.filter((c) => c.row.state === "needs_you").length;
  const swipe = useSwipe((way) => {
    if (modal && open && way === "close") close();
  });
  // Opened over the page, the drawer takes the focus on its first row, so the next swipe or Tab is in it.
  useEffect(() => {
    if (modal && open) panel.current?.querySelector<HTMLElement>(".pf-row")?.focus();
  }, [modal, open]);
  const nav = (
    <nav aria-label={words["phone.menu"]} className="pf-nav">
      <div className="pf-dhead">
        <BrandMark />
        <span className="pf-dname">Manut AI</span>
        {modal && (
          <Button kind="icon" label={words["phone.closeMenu"]} onClick={close} testId="phone-drawer-close">
            <CloseIcon />
          </Button>
        )}
      </div>
      <ul className="pf-rows">
        {canStart && (
          <li>
            <Row icon={<NewChatIcon />} label={words["phone.newChat"]} current={page?.kind === "new"} onClick={() => go({ kind: "new" })} testId="phone-row-new" />
          </li>
        )}
        {search && searchLabel !== undefined && (
          <li>
            <Row icon={<SearchIcon />} label={searchLabel} current={false} onClick={search} testId="phone-row-search" />
          </li>
        )}
        <li>
          <Row icon={<MemberFace member="manut" size={24} />} label={words["phone.manut"]} current={page?.kind === "manut"} onClick={() => go({ kind: "manut" })} testId="phone-row-manut" />
        </li>
        <li>
          <Row
            icon={<NeedsIcon />}
            label={words["phone.needsYou"]}
            name={waiting > 0 ? fill(words["phone.needsYouCount"], { count: waiting }) : undefined}
            badge={waiting}
            current={page?.kind === "needs"}
            onClick={() => go({ kind: "needs" })}
            testId="phone-row-needs"
          />
        </li>
      </ul>
      {byDay(chats, now).map(({ day, chats: rows }) => (
        <section key={day} aria-labelledby={`${base}-${day}`}>
          <h2 id={`${base}-${day}`} className="pf-day">
            {words[`phone.${day}`]}
          </h2>
          <ul className="pf-rows">
            {rows.map((chat) => {
              const here = page?.kind === "chat" && samePlace(page.place, placeOf(chat));
              const needs = chat.row.state === "needs_you";
              return (
                <li key={`${chat.host}\n${chat.row.chat}`}>
                  <button
                    type="button"
                    className="pf-row pf-chat"
                    aria-current={here ? "page" : undefined}
                    data-chat={chat.row.chat}
                    onClick={() => go({ kind: "chat", place: placeOf(chat) })}
                  >
                    <span className="pf-row-main">
                      <span className="pf-row-title">{chat.row.title}</span>
                      {multi && chat.machine && <span className="pf-row-sub">{fill(words["phone.onMachine"], { machine: chat.machine })}</span>}
                    </span>
                    {needs && <span className="pf-dot" role="img" aria-label={m.states.needs_you} />}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <ul className="pf-rows pf-rows-end">
        <li>
          <Row icon={<MoreIcon />} label={words["phone.more"]} current={page?.kind === "more"} onClick={() => go({ kind: "more" })} testId="phone-row-more" />
        </li>
      </ul>
    </nav>
  );
  if (!modal) {
    return (
      <div id={id} className="pf-drawer side" inert={inert || undefined} data-testid="phone-drawer">
        {nav}
      </div>
    );
  }
  return (
    <>
      <div className="pf-scrim" data-open={open} aria-hidden="true" onClick={close} data-testid="phone-drawer-scrim" />
      <div
        id={id}
        ref={panel}
        className="pf-drawer modal"
        data-open={open}
        role="dialog"
        aria-modal={open || undefined}
        aria-label={words["phone.menu"]}
        aria-hidden={!open || undefined}
        inert={!open || undefined}
        data-testid="phone-drawer"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            close();
          } else keepTab(e, panel.current);
        }}
        {...swipe}
      >
        {nav}
      </div>
    </>
  );
}
