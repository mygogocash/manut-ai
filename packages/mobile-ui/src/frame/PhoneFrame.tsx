// The phone app's one screen once it has something to show (item 330; docs/design/redesign/flows/machines.md, "Chat on the
// phone" and "Approve on the phone"): the chat the app opens on, or Manut's greeting; a top bar with the menu, the title
// and, where a Mac allows it, New chat; the drawer for everything else; and an approval as a bottom sheet over the chat.
//
// It owns the one list of Macs (`useMachines`), and hands each page the `MacRemote` it draws from, so the app holds one
// session to each Mac whichever page is open. Nothing here answers anything: the sheet and the cards answer through the
// remote, which the Mac settles through approval-core (AskSheet.tsx, model.ts). What the frame decides is only where the
// person is: which page, whether the drawer is out, and which sheet, if any, is up.
//
// Before a Mac is paired there is no chat to open: the bare frame holds the Your Mac page's pairing screen, as before.
// The Your Mac page itself (pairing, the Macs and their controls) is the host's (host.tsx `YourMac`).
import type { MacBackend } from "@manut/machine-client";
import { BrandMark, Button, Skeleton, Tag, ToastShelf, useToasts } from "@manut/ui-kit";
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useMobileHost } from "../host";
import { useMachines } from "../mac/useMachines";
import type { MobileStrings, MobileWords } from "../strings/frame";
import { AskSheet } from "./AskSheet";
import { useAskHaptics } from "./askHaptics";
import { ChatPage } from "./ChatPage";
import { Drawer, placeOf, type Page } from "./Drawer";
import { useBackOnline, useKeyboardInset, useNow, useSwipe, useWide } from "./hooks";
import { MenuIcon, NewChatIcon } from "./icons";
import {
  EDGE_PX,
  chatLive,
  chatsOf,
  firstChat,
  forgetSheets,
  listsSettled,
  rememberSheet,
  samePlace,
  sheetAsk,
  sheetDone,
  sheetKey,
  type ChatPlace,
} from "./model";
import { ManutPage, MorePage, NeedsPage, NewPage } from "./Pages";
import "./frame.css";

/** How long the app waits for every Mac's chats before it opens on what it has: a Mac that is slow to answer does not keep a
 *  person from the chat another has already sent. */
export const SETTLE_MS = 4000;

export interface FrameProps {
  s: MobileStrings;
  words: MobileWords;
  /** The live backend, or Practice mode's pretend Mac. */
  backend: MacBackend;
  /** Whether this is Practice mode, for the tag that says so. The host's Your Mac page knows the pretend Mac itself. */
  practice: boolean;
  /** The clock, in milliseconds. `Date.now` in the app; a test hands its own. */
  clock?: () => number;
  /** A note under the top bar for as long as it is shown (Practice mode's, with the way out of it). */
  bar?: ReactNode;
  /** Under the pairing screen while no Mac is paired (the way into Practice mode). */
  unpaired?: ReactNode;
}

/** The frame before there is a chat to open: the brand's mark and name where the title is, and the page's own content. */
export function BareFrame({ children, bar }: { children: ReactNode; bar?: ReactNode }) {
  return (
    <main className="pf pf-bare" data-testid="phone-frame">
      <header className="pf-bar">
        <BrandMark />
        {/* Not a heading: the page under it (the pairing screen, "Your Mac") has its own, and a page has one. */}
        <span className="pf-title">Manut AI</span>
      </header>
      {bar}
      <div className="pf-scroll">
        <div className="pf-page">{children}</div>
      </div>
    </main>
  );
}

export function PhoneFrame({ s, words, backend, practice, clock = Date.now, bar, unpaired }: FrameProps) {
  const m = s.mac;
  const f = words.frame;
  const machines = useMachines(backend);
  const { YourMac, haptics } = useMobileHost();
  const wide = useWide();
  const keyboard = useKeyboardInset();
  const now = useNow(clock);
  const drawerId = useId();
  const toasts = useToasts();
  const [page, setPage] = useState<Page | null>(null);
  const [menu, setMenu] = useState(false);
  const [sheet, setSheet] = useState<{ place: ChatPlace; ask: string } | null>(null);
  const [shown, setShown] = useState<ReadonlySet<string>>(() => new Set());
  const [patient, setPatient] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  // Where the focus goes after the next render: the page's title when a page was opened (so a screen reader says where it
  // is), the menu button when the drawer was closed without going anywhere.
  const refocus = useRef<"title" | "menu" | null>(null);

  const ready = machines?.ready === true;
  const entries = machines?.entries ?? [];
  const chats = machines ? chatsOf(machines) : [];
  const multi = entries.length > 1;
  const settled = machines ? listsSettled(machines) : false;
  const place = page?.kind === "chat" ? page.place : null;
  const remote = (place && entries.find((e) => e.id === place.host)?.remote) || null;
  const view = remote?.view ?? null;
  const modal = !wide;

  useBackOnline(machines, () => toasts.say(f["phone.backOnline"]));
  // The chat on screen is where an answer is pressed, on its card or on its sheet: a haptic once the Mac settles or refuses it.
  useAskHaptics(haptics, place ? `${place.host}\n${place.chat}` : null, view?.phase === "paired" && view.open ? view.open.asks : null);

  // The app opens on the last chat that needs the person, else the newest, else Manut's greeting, once every Mac has said
  // what it has (or the wait has gone on long enough).
  useEffect(() => {
    if (!ready || entries.length === 0 || page !== null) return;
    const wait = setTimeout(() => setPatient(true), SETTLE_MS);
    return () => clearTimeout(wait);
  }, [ready, entries.length, page]);
  const opening = page === null && ready && entries.length > 0 && (settled || patient);
  const opensOn = opening ? firstChat(chats) : null;
  const opensHost = opensOn?.host, opensChat = opensOn?.row.chat;
  useEffect(() => {
    if (!opening) return;
    setPage(opensHost !== undefined && opensChat !== undefined ? { kind: "chat", place: { host: opensHost, chat: opensChat } } : { kind: "manut" });
  }, [opening, opensHost, opensChat]);

  // The chat on screen is the one its Mac has open: ask for it when the page is a chat, and again if the Mac comes up late.
  const paired = view?.phase === "paired";
  const chatId = place?.chat ?? null, chatHost = place?.host ?? null;
  useEffect(() => {
    if (remote && chatId !== null && paired) void remote.openChat(chatId);
  }, [remote, chatId, paired]);

  // The sheet: the next approval of the chat on screen that this phone can answer, once; closed, it waits in the chat.
  const candidate = place && remote && view ? sheetAsk(view, place, remote, shown) : null;
  const candidateId = candidate?.id ?? null;
  const sheetOn = sheet !== null;
  // The drawer is a cover over the page on a phone only. On a tablet it is a sidebar beside the page and covers nothing, so a
  // menu left open when the screen widened neither holds a sheet back nor makes the page modal; and the open state is let go
  // of at the widening, or narrowing again would bring back a drawer that nobody opened, over whatever is in front by then.
  const drawerOpen = modal && menu;
  const modalOpen = drawerOpen || sheetOn;
  useEffect(() => {
    if (wide) setMenu(false);
  }, [wide]);
  useEffect(() => {
    if (!sheetOn && candidateId !== null && chatHost !== null && chatId !== null && !drawerOpen) setSheet({ place: { host: chatHost, chat: chatId }, ask: candidateId });
  }, [sheetOn, candidateId, chatHost, chatId, drawerOpen]);
  const sheetRemote = sheet ? (entries.find((e) => e.id === sheet.place.host)?.remote ?? null) : null;
  const sheetView = sheetRemote?.view ?? null;
  // The sheet goes by itself once its ask is settled (by this phone's answer, or at the Mac), or its Mac is gone; a closed or
  // answered one is remembered, so it does not come back for the same ask.
  const sheetGone = sheet !== null && (!sheetView || sheetDone(sheetView, sheet.place, sheet.ask));
  const closeSheet = () => {
    if (!sheet) return;
    setShown((was) => rememberSheet(was, sheetKey(sheet.place, sheet.ask)));
    setSheet(null);
  };
  useEffect(() => {
    if (!sheetGone || !sheet) return;
    setShown((was) => rememberSheet(was, sheetKey(sheet.place, sheet.ask)));
    setSheet(null);
  }, [sheetGone, sheet]);

  useEffect(() => {
    const to = refocus.current;
    refocus.current = null;
    if (to === "title") title.current?.focus();
    else if (to === "menu") frame.current?.querySelector<HTMLElement>("[data-menu]")?.focus();
  });

  const go = (next: Page, again = false) => {
    // A tick for reaching another page; pressing the page already shown (a chat opened again for its sheet) moves nothing.
    const moved = page === null || page.kind !== next.kind || (page.kind === "chat" && next.kind === "chat" && !samePlace(page.place, next.place));
    if (moved) haptics?.selection();
    // The Mac of the chat left goes back to its list, unless the next page is a chat of the same Mac, which takes over.
    if (page?.kind === "chat" && !(next.kind === "chat" && next.place.host === page.place.host)) {
      entries.find((e) => e.id === page.place.host)?.remote.closeChat();
    }
    if (again && next.kind === "chat") setShown((was) => forgetSheets(was, next.place));
    refocus.current = "title";
    setSheet(null);
    setPage(next);
    setMenu(false);
  };
  const closeMenu = () => {
    refocus.current = "menu";
    setMenu(false);
  };
  // The edge is refused where the touch starts if something modal is up, and again where the lift ends: a sheet can come up
  // while the finger is on its way in, and the drawer must not open over it.
  const edge = useSwipe(
    (way) => {
      if (way === "open" && modal && !modalOpen) setMenu(true);
    },
    (x) => x <= EDGE_PX && !modalOpen,
  );

  if (!machines || !ready) {
    return (
      <BareFrame {...(bar ? { bar } : {})}>
        <Skeleton label={m.checking} lines={["100%", "72%"]} />
      </BareFrame>
    );
  }
  if (entries.length === 0) {
    return (
      <BareFrame {...(bar ? { bar } : {})}>
        <YourMac machines={machines} now={clock} />
        {unpaired}
      </BareFrame>
    );
  }

  const canStart = entries.some((e) => e.remote.may("start"));
  const row = place ? chats.find((c) => samePlace(placeOf(c), place)) : undefined;
  const heading =
    page?.kind === "chat"
      ? ((view?.phase === "paired" && view.open?.view.chat === page.place.chat ? view.open.view.title : "") || row?.row.title || "")
      : page?.kind === "needs"
        ? f["phone.needsYou"]
        : page?.kind === "more"
          ? f["phone.more"]
          : page?.kind === "new"
            ? f["phone.newChat"]
            : f["phone.manut"];

  let content: ReactNode;
  if (page === null) {
    content = (
      <div className="pf-scroll">
        <div className="pf-page">
          <Skeleton label={m.loadingChats} lines={["100%", "72%", "48%"]} />
        </div>
      </div>
    );
  } else if (page.kind === "chat") {
    content = remote ? (
      <ChatPage key={`${page.place.host}\n${page.place.chat}`} s={s} words={f} remote={remote} place={page.place} now={now} />
    ) : (
      <div className="pf-scroll" />
    );
  } else if (page.kind === "needs") {
    content = <NeedsPage s={s} words={f} machines={machines} chats={chats} multi={multi} settled={settled} now={now} go={go} />;
  } else if (page.kind === "more") {
    content = <MorePage machines={machines} now={clock} />;
  } else if (page.kind === "new") {
    content = <NewPage m={m} machines={machines} done={() => go({ kind: "manut" })} />;
  } else {
    // `patient` ends the wait for the first page and nothing else: the loading lines follow the Macs' lists, however late.
    content = <ManutPage s={s} words={f} machines={machines} chats={chats} multi={multi} settled={settled} now={now} go={go} />;
  }

  const sheetAskView = sheetView?.phase === "paired" && sheetView.open ? sheetView.open.view.asks.find((a) => a.id === sheet?.ask) : undefined;
  return (
    <div
      ref={frame}
      className="pf"
      data-wide={wide || undefined}
      style={{ "--pf-kb": `${keyboard}px` } as CSSProperties}
      data-testid="phone-frame"
      {...edge}
    >
      {wide && (
        <Drawer m={m} words={f} chats={chats} page={page} now={now} canStart={canStart} multi={multi} go={go} modal={false} open close={closeMenu} id={drawerId} inert={sheetOn} />
      )}
      <main className="pf-main" inert={modalOpen || undefined}>
        <header className="pf-bar">
          {modal && (
            <Button
              kind="icon"
              label={f["phone.menu"]}
              aria-expanded={menu}
              aria-controls={drawerId}
              data-menu=""
              onClick={() => setMenu(true)}
              testId="phone-menu"
            >
              <MenuIcon />
            </Button>
          )}
          <h1 ref={title} tabIndex={-1} className="pf-title" data-testid="phone-title">
            {heading}
          </h1>
          {practice && <Tag tone="idle" testId="phone-practice-tag">{f["phone.practice"]}</Tag>}
          {canStart && (
            <Button kind="icon" label={f["phone.newChat"]} onClick={() => go({ kind: "new" })} testId="phone-new">
              <NewChatIcon />
            </Button>
          )}
        </header>
        {bar}
        {content}
      </main>
      {modal && (
        <Drawer m={m} words={f} chats={chats} page={page} now={now} canStart={canStart} multi={multi} go={go} modal open={menu} close={closeMenu} id={drawerId} />
      )}
      {sheet && sheetRemote && sheetView?.phase === "paired" && sheetView.open && sheetAskView?.kind === "approval" && (
        <AskSheet
          key={sheetKey(sheet.place, sheet.ask)}
          m={m}
          words={f}
          ask={sheetAskView}
          state={sheetView.open.asks.get(sheet.ask) ?? null}
          remote={sheetRemote}
          live={chatLive(sheetView)}
          close={closeSheet}
        />
      )}
      <ToastShelf notes={toasts.notes} onGone={toasts.gone} />
    </div>
  );
}
