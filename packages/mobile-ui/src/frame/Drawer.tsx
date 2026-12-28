// The drawer (item 330, redrawn by item 339; machines.md, "Chat on the phone", step 2; the owner's reference 14be3318): Home,
// Manut, Needs you with its amber count and More; a Pinned section (the chats pinned on this phone, at most twenty, with See
// all); the chats by day, a blue dot while one is working, an amber one while it waits, and the Mac's name when there is more
// than one; and at its foot a floating New pill and a joined Search and Account pill. A swipe left on a chat offers Pin. It
// offers no Remove: a Mac's chat has no remote removal (remote_gate_table.json has none), and `/app/` lists no chats yet.
// A host signed in to the cloud gives the workspace's chats too (item 343, `MobileHost.workspace`): they are listed by day beside
// the Macs', and their pins are the server's, so they follow the person; a Mac chat's pin stays this device's own.
// On a phone it slides over the page from the left, from the menu or a swipe from the screen's edge, and a swipe back, a tap
// outside it, its Close button or Escape closes it; on a tablet it stays open beside the page as a sidebar. Both are
// translucent and blurred (frame.css), solid when the person asked for less transparency.
//
// On a phone it is always in the page and only slides out of the way (`data-open`, frame.css), so it moves on the
// stylesheet's one panel-sliding transition (`--tr-slide`, docs/motion.md) and with reduced motion simply is or is not
// there. Closed, it is inert: nothing in it can be reached by touch, Tab or a screen reader.
//
// The design's Search and My team rows are left out: the phone has neither page, and a page a person cannot use is left
// out of their menu, not greyed (the design system's No permission pattern). New chat shows only where a Mac lets this
// phone start one: Work, which the app allows since item 342 (apps/phone/src/grantFloor.ts) when the Mac gives it.
import { BrandMark, Button } from "@manut/ui-kit";
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { useMobileHost, type WorkspaceChat } from "../host";
import { PINNED_SHOWN, chatPinId, pinnedChatsOf, toggleChat } from "../more/pins";
import { usePrefs } from "../more/usePrefs";
import type { MacStrings } from "../strings/mac";
import { fill, type FrameWords } from "../strings/frame";
import { keepTab } from "./AskSheet";
import { ChatItem, focusBeforeTraySwitch, type CloudChats, type ShownChat } from "./ChatRow";
import { MemberFace } from "./Face";
import { useSheetDrag } from "./hooks";
import { AccountIcon, CloseIcon, HomeIcon, MoreIcon, NeedsIcon, NewChatIcon, PinIcon, SearchIcon } from "./icons";
import { daysOf, samePlace, type ChatPlace, type PhoneChat } from "./model";

export type { CloudChats } from "./ChatRow";

/** Where the person is. `cloud` is a chat kept in the workspace's cloud (item 341e), by its id; `scheduled`,
 *  `customize`, `sites` and `data` are the signed-in owner's live control views (item 344d). */
export type Page =
  | { readonly kind: "chat"; readonly place: ChatPlace }
  // `workspace` is the one that opened the thread: its id means nothing under another, so it is never mounted under one.
  | { readonly kind: "cloud"; readonly thread: string; readonly workspace?: string }
  | { readonly kind: "home" | "manut" | "needs" | "more" | "mac" | "scheduled" | "customize" | "sites" | "data" }
  /** New chat, with the words Home's microphone heard in its first message, where it heard any (item 346b). */
  | { readonly kind: "new"; readonly message?: string };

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

const keyOf = (chat: PhoneChat): string => `${chat.host}\n${chat.row.chat}`;
/** A chat the drawer lists: a Mac's, or the workspace's in the cloud. */
type Entry = { readonly mac: PhoneChat } | { readonly ws: WorkspaceChat };
const pinIdOf = (chat: PhoneChat): string | null => chatPinId(chat.host, chat.row.chat);

const shownOf = (chat: PhoneChat, words: FrameWords, multi: boolean): ShownChat => ({
  title: chat.row.title,
  sub: multi && chat.machine ? fill(words["phone.onMachine"], { machine: chat.machine }) : null,
  state: chat.row.state,
  id: chat.row.chat,
});

function sameHosts(a: ReadonlyMap<string, boolean> | undefined, b: ReadonlyMap<string, boolean> | undefined): boolean {
  if (!a || !b) return a === b;
  return a.size === b.size && [...a].every(([id, p]) => b.get(id) === p);
}

/** The one polite live region that says a paired Mac's list became partial, and that it became whole again (CodeRabbit on
 *  #949): mounted once, outside the drawer and the sidebar, so it is heard in every layout, with the drawer shut too. It says
 *  only a change, never what held when the app opened, which the drawer's line and the pages' note show. */
export function ChatsPartialStatus({ partial, hosts, words }: { partial: boolean; hosts?: ReadonlyMap<string, boolean> | undefined; words: FrameWords }) {
  // The state before this render, kept in state so the change is said in the render that sees it (no effect to wait on).
  const [before, setBefore] = useState(partial);
  const [seen, setSeen] = useState(hosts);
  const [said, setSaid] = useState<"partial" | "whole" | null>(null);
  if (hosts !== seen && !sameHosts(hosts, seen)) setSeen(hosts);
  if (before !== partial) {
    setBefore(partial);
    // With each Mac's own state given, "whole again" is said only when a Mac that was partial is still paired and now lists whole: a
    // partial Mac that was forgotten restored nothing, and the Macs left were already whole.
    const restored = partial || !hosts || !seen || [...seen].some(([id, was]) => was && hosts.get(id) === false);
    setSaid(partial ? "partial" : restored ? "whole" : null);
  }
  return (
    <p className="pf-sr" role="status" aria-live="polite" aria-atomic="true" data-testid="phone-chats-partial-status">
      {said === "partial" ? words["phone.chatsPartial"] : said === "whole" ? words["phone.chatsWhole"] : ""}
    </p>
  );
}

export function Drawer({ m, words, chats, partial = false, cloud = null, charactersSection, page, now, canStart, multi, go, modal, open, close, id, inert = false, panelRef, scrimRef }: {
  m: MacStrings;
  words: FrameWords;
  chats: readonly PhoneChat[];
  /** A paired Mac listed only some of its chats (item 222b, model.ts `listsPartial`): the drawer says the rest come back once
   *  Manut AI is open on it, so an empty or short list is never read as all there is. The change is said aloud once, by
   *  `ChatsPartialStatus`, not here: the drawer and the sidebar are both mounted, and the shut drawer is hidden. */
  partial?: boolean;
  cloud?: CloudChats | null;
  /** Optional character picker section rendered under the main nav rows (uses `.cp-*`, not `.pf-row`). */
  charactersSection?: ReactNode;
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
  /** Out of reach, as a sidebar is behind an approval sheet: it is outside the page's own `main`, which the sheet makes inert,
   *  so it is made so on its own. A drawer over the page has its own rule (inert while it is shut). */
  inert?: boolean;
  /** Optional refs exposed to `PhoneFrame` so an edge swipe drags the closed modal drawer 1:1 from the left edge. */
  panelRef?: RefObject<HTMLDivElement | null> | undefined;
  scrimRef?: RefObject<HTMLDivElement | null> | undefined;
}) {
  const localPanel = useRef<HTMLDivElement>(null);
  const localScrim = useRef<HTMLDivElement>(null);
  const panel = panelRef ?? localPanel;
  const scrim = scrimRef ?? localScrim;
  const navRef = useRef<HTMLElement>(null);
  const base = useId();
  const { onSearch, onSettings, workspace } = useMobileHost();
  const { prefs, update } = usePrefs();
  const [swiped, setSwiped] = useState<string | null>(null);
  const setSwipe = (key: string, on: boolean) => {
    // Move focus out of an outgoing tray onto its row (or another drawer row) before switching `swiped` makes it inert.
    if (on && swiped !== null && swiped !== key) focusBeforeTraySwitch(navRef.current);
    setSwiped(on ? key : (was) => (was === key ? null : was));
  };
  const chatLabels = {
    chatActions: words["phone.chatActions"],
    pinChat: words["phone.pinChat"],
    unpinChat: words["phone.unpinChat"],
    needsYou: m.states.needs_you,
    working: m.states.working,
  };
  const [all, setAll] = useState(false);
  const [said, setSaid] = useState("");
  const waiting = chats.filter((c) => c.row.state === "needs_you").length;
  const drag = useSheetDrag({
    direction: "left",
    surface: panel,
    scrim,
    enabled: modal && open,
    onComplete: close,
  });
  // Opened over the page, the drawer takes the focus on its first row, so the next swipe or Tab is in it.
  useEffect(() => {
    if (modal && open) panel.current?.querySelector<HTMLElement>(".pf-row")?.focus();
    if (!open) setSwiped(null);
  }, [modal, open, panel]);
  // Two kinds of pin (item 343): a workspace chat's is the server's, so it follows the person to every device; a Mac chat's
  // is this device's own (`pinnedIds`, item 339), since a Mac keeps no pins. The workspace's pinned chats come first.
  const wsChats = workspace?.chats ?? [];
  const cloudPinned = wsChats.filter((c) => c.pinned);
  const cloudOthers = wsChats.filter((c) => !c.pinned);
  const pinnedChats = pinnedChatsOf(chats, prefs.pinnedIds, pinIdOf);
  // A pinned chat is listed once, under Pinned, and not again among the days.
  const pinnedKeys = new Set(pinnedChats.map(keyOf));
  const others = chats.filter((c) => !pinnedKeys.has(keyOf(c)));
  const pinnedAll: Entry[] = [...cloudPinned.map((c) => ({ ws: c })), ...pinnedChats.map((c) => ({ mac: c }))];
  const shown = all ? pinnedAll : pinnedAll.slice(0, PINNED_SHOWN);
  const stamp = (e: Entry): number => ("mac" in e ? e.mac.row.updatedAt * 1000 : e.ws.updatedAt);
  // `daysOf` keeps the order it is given within a day, so the two lists are merged newest first here, as the drawer's days
  // always read (CodeRabbit on #532). The sort is stable, so equal times keep the workspace chats after the Macs'.
  const days = daysOf<Entry>([...others.map((c) => ({ mac: c })), ...cloudOthers.map((c) => ({ ws: c }))].sort((a, b) => stamp(b) - stamp(a)), stamp, now);
  const pinCloud = (chat: WorkspaceChat) => {
    if (!workspace) return;
    setSaid("");
    void workspace.pin(chat.id, !chat.pinned).then(
      (took) => {
        if (!took) setSaid(words["phone.pinFailed"]);
      },
      () => setSaid(words["phone.pinFailed"]),
    );
  };
  const pinOf = (chat: PhoneChat) => {
    const pinId = pinIdOf(chat);
    if (pinId === null) return;
    const next = toggleChat(prefs.pinnedIds, pinId);
    if (next.full) setSaid(words["phone.pinsFull"]);
    else {
      setSaid("");
      update({ pinnedIds: next.ids });
    }
  };
  const item = (entry: Entry) => {
    if ("ws" in entry) {
      const chat = entry.ws;
      const key = `ws\n${chat.id}`;
      return (
        <ChatItem
          key={key}
          chat={{ title: chat.title, sub: null, state: null, id: `ws:${chat.id}` }}
          labels={chatLabels}
          here={false}
          pinned={chat.pinned}
          canPin
          onRemove={workspace?.remove ? () => workspace.remove!({ id: chat.id, title: chat.title }) : undefined}
          onShare={workspace?.share ? () => workspace.share!({ id: chat.id, title: chat.title }) : undefined}
          {...(workspace?.shareWords ? { shareWords: workspace.shareWords } : {})}
          removeOffline={workspace?.offline ?? false}
          {...(workspace?.removeWords ? { removeWords: workspace.removeWords } : {})}
          open={swiped === key}
          setOpen={(on) => setSwipe(key, on)}
          go={() => {
            // A Mac's chat closes the drawer through `moveTo`; this one does not pass through it, so the modal drawer is shut
            // here, and a tablet's sidebar stays (CodeRabbit on #532).
            if (modal) close();
            workspace?.open(chat.id);
          }}
          pin={() => pinCloud(chat)}
        />
      );
    }
    const chat = entry.mac;
    const key = keyOf(chat);
    const pinId = pinIdOf(chat);
    return (
      <ChatItem
        key={key}
        chat={shownOf(chat, words, multi)}
        labels={chatLabels}
        here={page?.kind === "chat" && samePlace(page.place, placeOf(chat))}
        pinned={pinId !== null && prefs.pinnedIds.includes(pinId)}
        canPin={pinId !== null}
        open={swiped === key}
        setOpen={(on) => setSwipe(key, on)}
        go={() => go({ kind: "chat", place: placeOf(chat) })}
        pin={() => pinOf(chat)}
      />
    );
  };
  const nav = (
    <nav ref={navRef} aria-label={words["phone.menu"]} className="pf-nav">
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
        <li>
          <Row icon={<HomeIcon />} label={words["phone.home"]} current={page?.kind === "home"} onClick={() => go({ kind: "home" })} testId="phone-row-home" />
        </li>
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
        <li>
          <Row icon={<MoreIcon />} label={words["phone.more"]} current={page?.kind === "more"} onClick={() => go({ kind: "more" })} testId="phone-row-more" />
        </li>
      </ul>
      {charactersSection}
      {pinnedAll.length > 0 && (
        <section aria-labelledby={`${base}-pinned`} data-testid="phone-pinned">
          <h2 id={`${base}-pinned`} className="pf-day">
            <span className="pf-day-icon">
              <PinIcon />
            </span>
            {words["phone.pinned"]}
          </h2>
          <ul className="pf-rows">{shown.map(item)}</ul>
          {pinnedAll.length > PINNED_SHOWN && (
            <button type="button" className="pf-row pf-seeall" aria-expanded={all} onClick={() => setAll(!all)} data-testid="phone-pinned-all">
              {all ? words["phone.showLess"] : words["phone.seeAll"]}
            </button>
          )}
        </section>
      )}
      {said && (
        <p className="pf-said" role="status" data-testid="phone-pins-full">
          {said}
        </p>
      )}
      {(days.length > 0 || (cloud?.chats.length ?? 0) > 0 || cloud?.failed || cloud?.pending) && <h2 className="pf-day pf-chats">{words["phone.chats"]}</h2>}
      {days.map(({ day, chats: rows }) => (
        <section key={day} aria-labelledby={`${base}-${day}`}>
          <h3 id={`${base}-${day}`} className="pf-day pf-day-sub">
            {words[`phone.${day}`]}
          </h3>
          <ul className="pf-rows">{rows.map(item)}</ul>
        </section>
      ))}
      {partial && (
        <p className="pf-line" data-testid="phone-chats-partial">
          {words["phone.chatsPartial"]}
        </p>
      )}
      {(cloud?.failed || cloud?.pending) && (
        <div
          className="pf-line"
          role={cloud.failed ? "alert" : undefined}
          data-testid={cloud.failed ? "phone-cloud-chats-error" : "phone-cloud-chats-pending"}
        >
          {cloud.failed ? (
            <p>{cloud.failed.text}</p>
          ) : (
            <p role="status" aria-live="polite" aria-atomic="true">
              {cloud.pending!.text}
            </p>
          )}
          <button
            type="button"
            className="pf-row"
            onClick={(cloud.failed ?? cloud.pending!).retry}
            data-testid="phone-cloud-chats-retry"
          >
            {(cloud.failed ?? cloud.pending!).retryLabel}
          </button>
        </div>
      )}
      {cloud && cloud.chats.length > 0 && (
        <section aria-labelledby={`${base}-cloud`} data-testid="phone-cloud-chats">
          <h3 id={`${base}-cloud`} className="pf-day pf-day-sub">
            {cloud.where}
          </h3>
          <ul className="pf-rows">
            {cloud.chats.map((chat) => {
              const key = `cloud\n${chat.id}`;
              return (
                <ChatItem
                  key={chat.id}
                  chat={{ title: chat.title, sub: cloud.where, state: null, id: chat.id }}
                  labels={chatLabels}
                  here={page?.kind === "cloud" && page.thread === chat.id}
                  pinned={false}
                  canPin={false}
                  onRemove={cloud.remove ? () => cloud.remove!({ id: chat.id, title: chat.title }) : undefined}
                  onShare={cloud.share ? () => cloud.share!({ id: chat.id, title: chat.title }) : undefined}
                  {...(cloud.shareWords ? { shareWords: cloud.shareWords } : {})}
                  removeOffline={cloud.offline ?? false}
                  {...(cloud.removeWords ? { removeWords: cloud.removeWords } : {})}
                  open={swiped === key}
                  setOpen={(on) => setSwipe(key, on)}
                  go={() => go({ kind: "cloud", thread: chat.id })}
                  pin={() => undefined}
                  testId="phone-cloud-chat"
                  dataAttr="cloud"
                />
              );
            })}
          </ul>
        </section>
      )}
      {(canStart || onSearch || onSettings) && (
        <div className="pf-dfoot">
          {canStart ? (
            <button type="button" className="pf-new" onClick={() => go({ kind: "new" })} data-testid="phone-row-new" aria-current={page?.kind === "new" ? "page" : undefined}>
              <NewChatIcon />
              <span>{words["phone.newChat"]}</span>
            </button>
          ) : (
            <span />
          )}
          {(onSearch || onSettings) && (
            <div className="pf-join">
              {onSearch && (
                <button type="button" className="pf-join-btn" aria-label={words["phone.search"]} onClick={onSearch} data-testid="phone-drawer-search">
                  <SearchIcon />
                </button>
              )}
              {onSettings && (
                <button type="button" className="pf-join-btn" aria-label={words["phone.account"]} onClick={onSettings} data-testid="phone-drawer-account">
                  <AccountIcon />
                </button>
              )}
            </div>
          )}
        </div>
      )}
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
      <div ref={scrim} className="pf-scrim" data-open={open} aria-hidden="true" onClick={close} data-testid="phone-drawer-scrim" />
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
        {...drag}
      >
        {nav}
      </div>
    </>
  );
}
