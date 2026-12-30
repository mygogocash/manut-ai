// One chat on the phone (item 330; machines.md, "Chat on the phone"): what the Mac says of its link, the messages and
// asks oldest to newest, and the box at the foot, above the keyboard. It is drawn from the chat's `MacRemote` alone, as
// the Your Mac page's chat is (apps/web/src/app/mac/MacTab.tsx, `ChatScreen`), and answers only through it: an ask in the
// thread is the Mac's own card, with its own buttons.
//
// The states, as the flow names them and as the code does each:
// - Loading: a skeleton answer while the chat loads; "Still loading" if the Mac is slow.
// - Offline, or the Mac away: a thin banner in the Mac's words, and what is shown greyed with the time it was current.
//   Nothing waits to be sent: an answer needs the Mac's own fresh challenge, so the phone answers only while connected.
// - Partial: a chat kept from before shows at once, says when it was current, and is brought up to date.
// - No permission: the box says messages are sent from the Mac, with a lock, since the app watches and answers only.
// - Error: an answer that did not go says why on its card. Success: the card settles.
//
// Item 338 (Gate G7) made it the mobile chat screen. The companion, the Manut tab's one conversation, draws Manut's answers
// in bubbles; a task or code chat draws them full width with no bubble; the person's own words are in a bubble in both. A
// message the person sends carries an honest receipt (chat/model.ts): Sending, Queued or Didn't send with Try again; once it
// is in the chat, Seen only from the Mac's read acknowledgement, or Queued while the Mac says its agent holds it (item 343b).
// On a Mac that lists `send_file` the composer has the + of the chat with Manut, for one text file a message (item 343b). The page scrolls under the shell's floating title, behind its one blur (shell.css `.ps-blur`).
import { ChatMarkdown } from "@manut/chat-markdown";
import "@manut/chat-markdown/markdown.css";
import { highlightCode } from "@manut/code-editor/highlight";
import { FAMILY } from "@manut/faces";
import { whenText } from "@manut/format";
import type { AskView, MacRemote, MacView, MessageView } from "@manut/machine-client";
import { Banner, BrokenLinkIcon, Button, CloudOffIcon, Notice, Pulse, Skeleton } from "@manut/ui-kit";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ApprovalCard, NoteBanner, QuestionCard, SettledAsk } from "../asks/AskCards";
import { Composer, MESSAGE_MAX } from "../chat/Composer";
import { AttachedChip, useAttach } from "../chat/Attach";
import type { Attachment } from "../chat/attachRules";
import { CopyReplyButton, dayKeyOf, DEFAULT_MD_WORDS, formatDayDivider, hasRichMarkdown, JumpToBottomButton } from "../chat/chatHelpers";
import { answerStyle, finalRefusal, receiptOf, reconcile, stillOutgoing, threadReceipt, withReceipt, type AnswerStyle, type Outgoing, type ThreadReceipt } from "../chat/model";
import { DeskDoneLine, DeskSheet, LiveDeskLine, deskSnapshotFromChat, phoneDeskTypedNotice } from "../desk";
import { Picture } from "../mac/MachineWork";
import { deskSheetWordsFor } from "../strings/deskSheet";
import type { FrameWords, MobileStrings } from "../strings/frame";
import { useEscape } from "../useEscape";
import { useCall, type Call } from "../voiceui/useCall";
import type { MacStrings } from "../strings/mac";
import { MemberFace } from "./Face";
import { LockIcon, StopIcon } from "./icons";
import { chatLive, folds, memberOf, type ChatPlace } from "./model";
import "../chat/chat.css";

type Paired = Extract<MacView, { phase: "paired" }>;

/** A thread's item: a message, or an ask where it was asked. */
type Item = { readonly ts: number; readonly message: MessageView } | { readonly ts: number; readonly ask: AskView };

/** The messages and asks in the order they came, oldest first, a message before an ask of the same second. */
export function threadOf(messages: readonly MessageView[], asks: readonly AskView[]): Item[] {
  const items: Item[] = [...messages.map((message) => ({ ts: message.ts, message })), ...asks.map((ask) => ({ ts: ask.ts, ask }))];
  return items.toSorted((a, b) => a.ts - b.ts || Number("ask" in a) - Number("ask" in b));
}

/** What the Mac says of the link, under the top bar: nothing while connected, a pulse while reaching it, and a thin banner
 *  in the Mac's words while it is down, with when what is shown was current. */
export function LinkBanner({ s, view, now }: { s: MobileStrings; view: Paired; now: number }) {
  const m = s.mac;
  if (view.link === "live" || view.forgotten) return null;
  if (view.link === "connecting" && view.down === null) {
    return (
      <p className="pf-status" role="status">
        <Pulse />
        {m.reaching}
      </p>
    );
  }
  const asOf = view.open?.loaded ? (view.open.asOf ?? view.confirmedAt) : view.confirmedAt;
  const shown = (view.open !== null || view.chats !== null) && !view.cleared;
  const words = `${m.down(view.down ?? "lost", null)}${shown && asOf !== null ? ` ${m.greyed(whenText(s, new Date(asOf).toISOString(), now))}` : ""}`;
  return (
    <div className="pf-banner">
      <Banner tone="warn" icon={<CloudOffIcon />} say={m.down(view.down ?? "lost", null)} testId="phone-down">
        {words}
      </Banner>
    </div>
  );
}

/** A message's words, folded past twelve lines with Show all, and its pictures. Assistant replies render rich Markdown with links disabled so Mac URLs stay plain text. */
function Words({ m, words, message, remote, markdown = false }: { m: MacStrings; words: FrameWords; message: Pick<MessageView, "id" | "text" | "pictures">; remote: MacRemote | null; markdown?: boolean }) {
  const [open, setOpen] = useState(false);
  const long = folds(message.text);
  const useMarkdown = markdown && !(long && !open) && hasRichMarkdown(message.text);
  return (
    <>
      {useMarkdown ? (
        <ChatMarkdown text={message.text} words={DEFAULT_MD_WORDS} highlight={highlightCode} disableLinks className="pf-text" />
      ) : (
        <p className={`pf-text${long && !open ? " pf-fold" : ""}`}>{message.text}</p>
      )}
      {long && (
        <Button kind="quiet" className="pf-more-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? words["phone.showLess"] : words["phone.showAll"]}
        </Button>
      )}
      {remote && message.pictures?.map((p) => <Picture key={p.index} m={m} remote={remote} message={message.id} index={p.index} name={p.name} />)}
    </>
  );
}

/** A message: the person's on the right in a bubble. An answer in the companion is open prose (keeping data-style="bubble" and
 *  .pc-bubble for compatibility); in a task or code chat it is full width under the member's face and name. */
function Bubble({ m, words, message, member, remote, when, style, receipt }: { m: MacStrings; words: FrameWords; message: MessageView; member: string | null; remote: MacRemote; when: string; style: AnswerStyle; receipt: ThreadReceipt | null }) {
  const isUser = message.role === "user";
  const text = <Words m={m} words={words} message={message} remote={remote} markdown={!isUser} />;
  if (isUser) {
    const said = receipt === "seen" ? words["phone.seen"] : receipt === "queued" ? words["phone.queued"] : null;
    return (
      <>
        {/* A file sent with no words (item 343c) has no bubble of an empty line: the file's name below is the message. */}
        {(message.text.trim() !== "" || !message.files?.length) && (
          <article className="pf-you" aria-label={`${m.you}, ${when}${said ? `, ${said}` : ""}`} data-message={message.id}>
            {text}
          </article>
        )}
        {message.files?.map((f, i) => (
          // The file by its name alone: its words stay on the Mac.
          <p key={i} className="pc-receipt" data-testid="chat-file">
            {f.name}
          </p>
        ))}
        {said && (
          <p className="pc-receipt" role="status" data-receipt={receipt} data-testid="chat-thread-receipt">
            {said}
          </p>
        )}
      </>
    );
  }
  const name = member === "manut" ? words["phone.manut"] : m.reply;
  const acts = (
    <div className="pc-msg-acts">
      <CopyReplyButton text={message.text} />
    </div>
  );
  if (style === "bubble") {
    return (
      <article className="pf-reply pc-bubbled" aria-label={`${name}, ${when}`} data-message={message.id} data-style="bubble">
        <div className="pc-bubble">{text}</div>
        {acts}
      </article>
    );
  }
  return (
    <article className="pf-reply pc-flat" data-message={message.id} data-style="flat">
      <div className="pc-who-row">
        {member ? <MemberFace member={member} size={24} /> : <span className="pf-face-gap" aria-hidden="true" />}
        <p className="pf-who">
          {name}
          <span className="pf-when">{`, ${when}`}</span>
        </p>
      </div>
      <div className="pf-reply-body">{text}</div>
      {acts}
    </article>
  );
}

/** A message the person sent from this phone that the chat does not hold yet, with its receipt. Didn't send says why, in the
 *  Mac's words where it gave them, and offers Try again unless the Mac's refusal is one sending again cannot change
 *  (`finalRefusal`): then the one plain line is all. Nothing here ever says Seen. */
function Sent({ m, words, out, why, final, confirm, again }: { m: MacStrings; words: FrameWords; out: Outgoing; why: string | null; final: boolean; confirm: (() => void) | null; again: () => void }) {
  const receipt = out.receipt === "sending" ? words["phone.sending"] : out.receipt === "queued" ? words["phone.queued"] : words["phone.notSent"];
  return (
    <div className="pc-out" data-receipt={out.receipt} data-testid="chat-outgoing">
      {(out.text.trim() !== "" || !out.file) && (
        <article className="pf-you" aria-label={`${m.you}, ${receipt}`}>
          <Words m={m} words={words} message={{ id: `out-${out.key}`, text: out.text }} remote={null} />
        </article>
      )}
      {out.file && (
        <p className="pc-receipt" data-testid="chat-outgoing-file">
          {`${out.file.name}, ${m.attach.chars([...out.file.text].length)}`}
        </p>
      )}
      <p className="pc-receipt" role={out.receipt === "failed" ? "alert" : "status"} data-testid="chat-receipt">
        {receipt}
        {out.receipt === "failed" && why ? <span className="pc-why">{`. ${why}`}</span> : null}
      </p>
      {out.receipt === "sending" && confirm && (
        // The passkey prompt was closed or did not open: it opens again only inside a tap, as iOS requires.
        <Button kind="secondary" className="pc-again" onClick={confirm} testId="chat-confirm">
          {m.confirm}
        </Button>
      )}
      {out.receipt === "failed" && !final && (
        <Button kind="secondary" className="pc-again" onClick={again} testId="chat-again">
          {words["phone.tryAgain"]}
        </Button>
      )}
    </div>
  );
}

/** Why a send did not go, in the Mac's words, from the operation's note. */
function whyNot(m: MacStrings, note: string | null): string | null {
  if (note === null || note === "done") return null;
  if (note === "no_answer") return m.actionUnknown;
  return (m.notes as Record<string, string>)[note] ?? null;
}

export function ChatPage({ s, words, remote, place, now, companion = false, call }: {
  s: MobileStrings;
  words: FrameWords;
  remote: MacRemote;
  place: ChatPlace;
  now: number;
  /** The Manut tab's one conversation (Gate G7): Manut's answers in bubbles. A task or code chat's are full width. */
  companion?: boolean;
  /** Call's flag on the Manut tab (item 346b): the shell's top-right button sets it, and voice mode runs on this chat. */
  call?: Call;
}) {
  const m = s.mac;
  const view = remote.view;
  const style = answerStyle(companion);
  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const seen = useRef<{ chat: string; ids: Set<string> } | null>(null);
  const [said, setSaid] = useState("");
  const [outgoing, setOutgoing] = useState<readonly Outgoing[]>([]);
  // Sends that have not settled. Apart from the receipts shown: a message echoed back by the chat loses its receipt while its send
  // is still travelling, and voice mode's no-answer clock must wait on the send itself.
  const [inFlight, setInFlight] = useState(0);
  const [file, setFile] = useState<Attachment | null>(null);
  const [showJump, setShowJump] = useState(false);
  const [deskOpenForKey, setDeskOpenForKey] = useState<string | null>(null);
  const [sentDuringRunFor, setSentDuringRunFor] = useState<string | null>(null);
  const chatRunKey = `${place.host}\0${place.chat}`;
  const syncScrollState = useCallback((el: HTMLDivElement) => {
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    atEnd.current = dist <= 80;
    setShowJump(dist > 160);
  }, []);
  const [why, setWhy] = useState<ReadonlyMap<number, { text: string | null; final: boolean }>>(() => new Map());
  const nextKey = useRef(0);
  const paired = view.phase === "paired" ? view : null;
  const open = paired?.open?.view.chat === place.chat ? paired.open : null;
  useEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (atEnd.current) {
        el.scrollTop = el.scrollHeight;
        setShowJump(false);
      } else {
        syncScrollState(el);
      }
    });
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    const thread = el.querySelector(".pf-thread");
    if (thread) ro.observe(thread);
    return () => ro.disconnect();
  }, [place.chat, open?.loaded, syncScrollState]);
  const member = memberOf(place.chat, FAMILY);
  const items = open?.loaded ? threadOf(open.view.messages, open.view.asks) : [];
  const heldMessages = open?.loaded ? open.view.messages : null;
  // The ids of messages that have answered a send already dropped: pruning must not hand them to a twin send again.
  const claimed = useRef<Set<string>>(new Set());
  const pending = stillOutgoing(outgoing, heldMessages ?? [], claimed.current);
  const receipt = threadReceipt(heldMessages ?? [], pending);
  // The + only where this Mac lists `send_file` and this phone may send it (item 343b): a Mac built before it, or a phone below
  // Work, gets the plain box. `may` also says the link is live.
  const takesFile = !!open && place.chat.startsWith("agent:") && remote.may("send_file");
  const busy = paired?.operation.busy || !!paired?.operation.confirm;
  const { plus, sheet } = useAttach({ words: s.mac.attach, disabled: !!busy, held: file !== null, onAttach: setFile });
  // A send whose message has arrived is dropped from what is kept, with its failure reason: the client holds only the newest
  // messages, so one kept here would show its receipt again, and Try again for a delivered message, once it scrolled out.
  useEffect(() => {
    if (!heldMessages) return;
    const gone = reconcile(outgoing, heldMessages, claimed.current);
    if (gone.size === 0) return;
    for (const id of gone.values()) claimed.current.add(id);
    setOutgoing((was) => was.filter((o) => !gone.has(o.key)));
    setWhy((was) => {
      const next = new Map(was);
      for (const k of gone.keys()) next.delete(k);
      return next;
    });
  }, [outgoing, heldMessages]);
  const last = items.at(-1);
  const lastKey = `${last ? ("message" in last ? `m${last.message.id}` : `a${last.ask.id}${last.ask.open ? "" : "x"}`) : ""}/${pending.map((o) => `${o.key}${o.receipt}`).join(",")}`;

  /** Sends `text` to the chat through its remote, the one road, and keeps its receipt honest: Sending until the Mac answers,
   *  then Queued (until the chat holds it) or Didn't send. */
  const send = (text: string, again?: Outgoing) => {
    const ids = new Set((open?.loaded ? open.view.messages : []).map((msg) => msg.id));
    const key = again?.key ?? nextKey.current++;
    // The attached file goes with this message, once: it leaves the box with the words, and Try again sends it again.
    const sent = again ? again.file : (file ?? undefined);
    if (!again) setFile(null);
    if (open?.loaded && open.view.state === "working") setSentDuringRunFor(chatRunKey);
    atEnd.current = true;
    setOutgoing((was) => (again ? withReceipt(was, key, "sending") : [...was, { key, text, receipt: "sending", before: ids, ...(sent ? { file: sent } : {}) }]));
    const was = remote.view.phase === "paired" ? remote.view.operation : null;
    setInFlight((n) => n + 1);
    void (sent ? remote.sendMessage(text, sent) : remote.sendMessage(text)).then((answer) => {
      setInFlight((n) => n - 1);
      const after = remote.view;
      // The operation's note belongs to the send that wrote it. A send that came back with no answer and left the operation
      // as it found it never started one (another was busy, or the grant fell meanwhile), so the note there is an earlier
      // send's: reading it would hand this send that one's final refusal and take its Try again away.
      const own = after.phase === "paired" && (answer !== null || after.operation !== was);
      const note = own && after.phase === "paired" ? after.operation.note : null;
      const receipt = receiptOf(answer);
      const failed = receipt === "failed";
      setWhy((was) => new Map(was).set(key, { text: failed ? whyNot(m, note ?? "no_answer") : null, final: failed && finalRefusal(note) }));
      setOutgoing((was) => withReceipt(was, key, receipt));
    });
  };

  // Voice mode on this chat (Call, item 346b): the chat's own state is all it reads, and its sends go through `send` below, the
  // one road, with the same receipts. An ask that waits (`asking`) stops it listening and reading in this render.
  const heard = open?.loaded ? open.view.messages : [];
  const openAskIds = (open?.view.asks ?? [])
    .filter((a) => a.open)
    .map((a) => `${a.id}:${a.revision}`)
    .join(",");
  const asking = openAskIds.length > 0;
  const liveCurrent =
    paired !== null && !paired.cleared && open?.loaded === true && chatLive(paired) && paired.partial !== true;
  const isWorkingNow = liveCurrent && open.view.state === "working";
  const stoppedHereNow = liveCurrent && open.stopNote === "stopped" && open.view.state !== "working";
  const hasDeskSnapshot = isWorkingNow || stoppedHereNow;
  const sentDuringRun = isWorkingNow && sentDuringRunFor === chatRunKey;
  const deskContextKey = `${place.host}\0${place.chat}\0${openAskIds}\0${hasDeskSnapshot ? "1" : "0"}`;
  // Synchronously derive open state from the exact chat/host/ask/live context at tap time so incoming
  // approvals, host/chat switches, or link drops close DeskSheet on the same render with zero 1-frame overlap.
  const deskSheetOpen = hasDeskSnapshot && deskOpenForKey === deskContextKey;
  // Clear stale open markers whenever the context no longer matches so reconnecting or starting a later turn
  // never auto-reopens DeskSheet uninvited.
  useEffect(() => {
    if (!deskSheetOpen && deskOpenForKey !== null) setDeskOpenForKey(null);
  }, [deskSheetOpen, deskOpenForKey]);
  useEffect(() => {
    if (!isWorkingNow || sentDuringRunFor !== chatRunKey) setSentDuringRunFor(null);
  }, [place.host, place.chat, remote, isWorkingNow, sentDuringRunFor, chatRunKey]);
  const focusAfterDeskClose = useCallback(() => {
    const candidates = [
      document.querySelector<HTMLElement>('[data-testid="phone-live-desk-line"]'),
      document.querySelector<HTMLElement>('[data-testid="phone-desk-done-line"]'),
      document.querySelector<HTMLElement>(".pf-send textarea:not([disabled])"),
      scroller.current,
    ];
    for (const el of candidates) {
      if (el?.isConnected && !el.closest("[inert], [hidden]")) {
        el.focus({ preventScroll: true });
        return;
      }
    }
  }, []);
  // In React 19, unmounting DeskSheet runs its cleanup before sibling `inert` attributes are cleared during mutation
  // commit; recover focus here in commitLayoutEffects (after `inert` is gone) only if focus landed on body/null.
  const wasDeskOpen = useRef(false);
  useLayoutEffect(() => {
    const was = wasDeskOpen.current;
    wasDeskOpen.current = deskSheetOpen;
    if (!was || deskSheetOpen) return;
    if (document.activeElement !== null && document.activeElement !== document.body) return;
    focusAfterDeskClose();
  }, [deskSheetOpen, focusAfterDeskClose]);
  const voice = useCall(
    call,
    {
      // The turn, and apart from it the send still travelling: a send answered before the Mac shows the turn is not a turn that ended.
      running: open?.view.state === "working",
      sending: inFlight > 0,
      asking,
      answers: heard.filter((msg) => msg.role !== "user").map((msg) => ({ id: msg.id, text: msg.text })),
      send: (text) => send(text),
      max: MESSAGE_MAX,
    },
    // Ready as the composer is: a chat this phone may send to. A grant taken away while Call runs ends it, since what it hears
    // would go through `send` and be refused by the Mac.
    !!open?.loaded && !!paired && chatLive(paired) && place.chat.startsWith("agent:") && remote.may("send"),
  );

  // The thread opens at its newest end, and follows what arrives while the person is there; one who scrolled back to read
  // stays where they are. A chat just opened is at its end, wherever the last one was left, so that is settled first.
  const shownChat = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (shownChat.current !== place.chat) {
      shownChat.current = place.chat;
      atEnd.current = true;
    }
    const el = scroller.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [place.chat, open?.loaded, lastKey]);

  // A reply that arrives while the chat is on screen is said once, whole (the flow's last block): the Mac sends each
  // message complete, so nothing is said word by word. What the chat held when it opened is not said again.
  useLayoutEffect(() => {
    if (!open?.loaded) return;
    const ids = new Set(open.view.messages.map((msg) => msg.id));
    const before = seen.current;
    seen.current = { chat: place.chat, ids };
    if (!before || before.chat !== place.chat) return;
    const fresh = open.view.messages.filter((msg) => !before.ids.has(msg.id) && msg.role !== "user").at(-1);
    if (fresh) setSaid(`${member === "manut" ? words["phone.manut"] : m.reply}: ${fresh.text}`);
  }, [open, place.chat, member, words, m.reply]);

  // Layered Escape ("stream" tier, lowest priority): stops an active Mac turn only after overlays (DeskSheet, AttachSheet)
  // and composer layers unwind, and never while an open approval/question waits.
  const canStopForEscape =
    paired !== null &&
    !paired.forgotten &&
    paired.link === "live" &&
    !!open &&
    place.chat.startsWith("agent:") &&
    open.view.state === "working" &&
    remote.may("stop") &&
    !open.stopping &&
    !deskSheetOpen &&
    !asking;
  useEscape(canStopForEscape, () => void remote.stop(), "stream");

  if (!paired) {
    // A Mac the phone cannot reach because the relay is off says so, as the Home page's banner does; one still being
    // checked shows nothing yet, so a chat opened early has its place held without a flash of warning.
    if (view.phase === "unavailable") {
      return (
        <div className="pf-scroll">
          <div className="pf-page">
            <Notice icon={<CloudOffIcon />} title={m.unavailableTitle} body={m.unavailableBody} />
          </div>
        </div>
      );
    }
    return <div className="pf-scroll" />;
  }
  if (paired.forgotten) {
    // The Mac no longer knows this phone: More › Machines is where it is forgotten here, or paired again.
    return (
      <div className="pf-scroll">
        <div className="pf-page">
          <Notice icon={<BrokenLinkIcon />} title={m.forgottenTitle} body={m.forgottenBody} />
        </div>
      </div>
    );
  }
  const live = paired.link === "live";
  const answerable = chatLive(paired) && open !== null;
  const greyed = !live && !paired.cleared;
  const catchingUp = live && !!open && open.loaded && !open.current && open.asOf !== null;
  const when = (seconds: number) => whenText(s, new Date(seconds * 1000).toISOString(), now);
  const state = open?.view.state ?? null;

  let body: ReactNode;
  if (paired.cleared) {
    body = <Notice icon={<CloudOffIcon />} title={m.clearedTitle} body={m.clearedBody} />;
  } else if (!open) {
    body = paired.chatGone ? (
      <div className="pf-banner">
        <Banner tone="warn" say={m.chatGone} testId="phone-chat-gone">
          {m.chatGone}
        </Banner>
      </div>
    ) : (
      <ChatSkeleton label={m.chatLoading} />
    );
  } else {
    body = (
      <>
        {catchingUp && (
          <p className="pf-line" role="status" data-testid="phone-catching-up">
            <Pulse />
            {m.catchingUp(whenText(s, new Date(open.asOf).toISOString(), now))}
          </p>
        )}
        {!open.loaded && (live || paired.link === "connecting" ? <ChatSkeleton label={m.chatLoading} /> : <p className="pf-line" role="status">{m.chatNotLoaded}</p>)}
        {open.slow && live && (
          <p className="pf-line" role="status">
            <Pulse />
            {m.stillLoading}
          </p>
        )}
        {items.map((item, idx) => {
          const prev = idx > 0 ? items[idx - 1] : null;
          const itemMs = item.ts * 1000;
          const showDay = !prev || dayKeyOf(prev.ts * 1000) !== dayKeyOf(itemMs);
          return (
            <Fragment key={"message" in item ? `m${item.message.id}` : `a${item.ask.id}`}>
              {showDay && (
                <div className="pc-day-sep" data-day-sep="true">
                  <time className="pc-day-pill" dateTime={new Date(itemMs).toISOString()}>
                    {formatDayDivider(itemMs, now, { today: words["phone.today"], yesterday: words["phone.yesterday"] })}
                  </time>
                </div>
              )}
              {"message" in item ? (
                <Bubble m={m} words={words} message={item.message} member={member} remote={remote} when={when(item.message.ts)} style={style} receipt={receipt?.id === item.message.id ? receipt.receipt : null} />
              ) : item.ask.open ? (
                <div className="pf-ask">
                  {item.ask.kind === "approval" ? (
                    <ApprovalCard m={m} ask={item.ask} state={open.asks.get(item.ask.id) ?? null} live={answerable} waiting={catchingUp} remote={remote} />
                  ) : (
                    <QuestionCard m={m} ask={item.ask} state={open.asks.get(item.ask.id) ?? null} live={answerable} waiting={catchingUp} remote={remote} />
                  )}
                </div>
              ) : (
                <ul className="pf-settled">
                  <SettledAsk m={m} ask={item.ask} note={open.asks.get(item.ask.id)?.note ?? null} />
                </ul>
              )}
            </Fragment>
          );
        })}
        {pending.map((out) => (
          <Sent
            key={`o${out.key}`}
            m={m}
            words={words}
            out={out}
            why={why.get(out.key)?.text ?? null}
            final={why.get(out.key)?.final ?? false}
            confirm={paired.operation.confirm}
            again={() => {
              if (!paired.operation.busy) send(out.text, out);
            }}
          />
        ))}
        {state === "working" && (
          <p className="pf-working" data-testid="phone-working">
            {member && <MemberFace member={member} state="work" size={20} />}
            <span className="pf-working-text">{open?.view.step ? m.stepNow(open.view.step) : m.states.working}</span>
          </p>
        )}
        {open.loaded && open.view.messages.some((msg) => /https?:\/\//i.test(msg.text)) && <p className="hint pf-flat">{m.linksNote}</p>}
      </>
    );
  }

  const canSend = !!open && place.chat.startsWith("agent:") && remote.may("send");
  // Stop belongs to a turn that is running. A chat that waits for the person has nothing streaming to stop, and beside a locked
  // composer in Manut's own chat (Practice) a lone Stop looked broken (qaios2). A coding lane keeps Stop even when this phone may
  // not send: halting a running agent is the one thing a watching phone must still be able to do.
  const canStop = !!open && place.chat.startsWith("agent:") && state === "working" && live && remote.may("stop");
  const deskWords = deskSheetWordsFor(s.locale);
  // Fail-closed: require a live, current, non-partial, non-cleared chat view for both working and stopped desk views.
  const deskSnapshot =
    hasDeskSnapshot && open
      ? deskSnapshotFromChat({
          chat: open.view.chat,
          title: open.view.title,
          state: open.view.state,
          step: open.view.step,
          messages: open.view.messages,
          asks: open.view.asks,
          stopped: stoppedHereNow,
          locale: s.locale,
        })
      : null;
  const openDesk = () => setDeskOpenForKey(deskContextKey);
  const closeDesk = () => setDeskOpenForKey(null);
  const typedPhase =
    sentDuringRun &&
    (pending.some((o) => o.receipt === "queued" || o.receipt === "sending") || receipt?.receipt === "queued")
      ? "queued"
      : deskSnapshot?.stage === "working" && sentDuringRun && receipt?.receipt === "seen"
        ? "read"
        : "idle";
  const deskTypedNotice =
    deskSnapshot && canSend
      ? phoneDeskTypedNotice(
          {
            working: deskSnapshot.stage === "working",
            liveService: false,
            who: deskSnapshot.name,
            phase: typedPhase,
          },
          deskWords,
        )
      : null;
  return (
    <>
      <div
        ref={scroller}
        className="pf-scroll pc-scroll"
        // Focusable by script only, so the focus has somewhere to land when Stop leaves on a chat with no composer.
        tabIndex={-1}
        inert={deskSheetOpen || undefined}
        onScroll={(e) => {
          syncScrollState(e.currentTarget);
        }}
      >
        {/* What the Mac says of its link stays in view under the floating title as the thread scrolls under it. */}
        <div className="pc-link">
          <LinkBanner s={s} view={paired} now={now} />
        </div>
        <div className="pf-thread" data-greyed={(greyed && !!open) || undefined} data-style={style} data-testid="phone-thread">
          {body}
        </div>
      </div>
      <footer className="pf-foot" inert={deskSheetOpen || undefined}>
        {showJump && (
          <JumpToBottomButton
            onClick={() => {
              const el = scroller.current;
              if (!el) return;
              atEnd.current = true;
              setShowJump(false);
              el.scrollTop = el.scrollHeight;
              if (typeof el.scrollTo === "function") el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
            }}
          />
        )}
        {open?.stopNote && <NoteBanner m={m} note={open.stopNote} />}
        {/* Rule 10 (item 387a Part 2): one live working line above the box while working, opening the desk bottom sheet. */}
        {deskSnapshot && deskSnapshot.stage === "working" && (
          <>
            <DeskLineFocusKeeper testId="phone-live-desk-line" />
            <LiveDeskLine desk={deskSnapshot} words={deskWords} onOpen={openDesk} />
          </>
        )}
        {deskSnapshot && deskSnapshot.stage === "stopped" && (
          <>
            <DeskLineFocusKeeper testId="phone-desk-done-line" />
            <DeskDoneLine desk={deskSnapshot} words={deskWords} onOpen={openDesk} />
          </>
        )}
        {/* The sheet and the attached file are rows of the foot's column, above the box, as in the chat with Manut. */}
        {canSend && takesFile && sheet}
        {canSend && takesFile && file && <AttachedChip words={m.attach} file={file} onRemove={() => setFile(null)} />}
        {voice.card}
        {voice.line}
        <div className="pf-box">
          {canSend ? (
            <div className="pf-send">
              <Composer
                key={place.chat}
                label={m.messageLabel}
                sendLabel={m.sendMessage}
                // Until the chat is loaded there is no baseline of what it already holds, and an older message with the same words would be taken for this send arriving.
                locked={paired.operation.busy || !!paired.operation.confirm || !open?.loaded}
                working={canStop}
                onStop={canStop ? () => void remote.stop() : undefined}
                stopLabel={open?.stopping ? m.stopping : m.stop}
                stopBusy={Boolean(open?.stopping)}
                attach={takesFile ? plus : null}
                hasFile={takesFile && file !== null}
                send={(text) => send(text)}
                // Until the chat is loaded and current, an ask may already wait on the Mac that this view has not read yet, so the
                // microphone stays off (the draft is kept, and dictation under way is cancelled).
                mic={{ asking, off: voice.on || (call?.on ?? false), unsure: !open?.loaded || !open.current }}
              />
            </div>
          ) : (
            <p className="pf-pill" data-testid="phone-box-locked">
              <LockIcon />
              <span>{words["phone.boxLocked"]}</span>
            </p>
          )}
          {!canSend && canStop && (
            <>
              <StopFocusKeeper />
              <Button
                kind="icon"
                label={open?.stopping ? m.stopping : m.stop}
                busy={open?.stopping}
                className="pf-round"
                onClick={() => void remote.stop()}
                testId="phone-stop"
              >
                <StopIcon />
              </Button>
            </>
          )}
        </div>
        <p className="k-vh" aria-live="polite">
          {said}
        </p>
      </footer>
      {deskSnapshot && (
        <DeskSheet
          desk={deskSnapshot}
          words={deskWords}
          open={deskSheetOpen}
          canStop={canStop}
          stopping={Boolean(open?.stopping)}
          onStop={() => void remote.stop()}
          typedNotice={deskTypedNotice}
          fallbackFocus={focusAfterDeskClose}
          onClose={closeDesk}
        />
      )}
    </>
  );
}

/** Keeps keyboard focus off `document.body` when `LiveDeskLine` or `DeskDoneLine` unmounts while focused. */
function DeskLineFocusKeeper({ testId }: { testId: string }) {
  useLayoutEffect(
    () => () => {
      const here = document.activeElement;
      if (here?.getAttribute("data-testid") !== testId) return;
      const fallback =
        document.querySelector<HTMLElement>('[data-testid="phone-desk-done-line"]') ??
        document.querySelector<HTMLElement>(".pf-send textarea:not([disabled])") ??
        document.querySelector<HTMLElement>(".pc-scroll");
      if (fallback && !fallback.closest("[inert], [hidden]")) fallback.focus({ preventScroll: true });
    },
    [testId],
  );
  return null;
}

/**
 * Renders nothing. It sits just before Stop, so that when Stop leaves (the chat starts waiting for the person) while it holds the
 * focus, the focus moves to the composer first and a keyboard or screen-reader user is not dropped at the top of the page. Its
 * cleanup runs before Stop is taken out of the page, so the focus is still on Stop when it looks.
 */
function StopFocusKeeper() {
  useLayoutEffect(
    () => () => {
      const here = document.activeElement;
      if (here?.getAttribute("data-testid") !== "phone-stop") return;
      // A phone that only watches has no composer: the thread itself takes the focus then, so it is never dropped on the body.
      (document.querySelector<HTMLElement>(".pf-send textarea:not([disabled])") ?? document.querySelector<HTMLElement>(".pc-scroll"))?.focus();
    },
    [],
  );
  return null;
}

/** A skeleton answer while the chat loads, in the shape of one: the person's line, then the reply's. */
function ChatSkeleton({ label }: { label: string }) {
  return (
    <div data-testid="phone-chat-loading">
      <Skeleton label={label}>
        <span className="k-skel pf-skel-you" />
        <span className="k-skel" style={{ width: "78%" }} />
        <span className="k-skel" style={{ width: "54%" }} />
      </Skeleton>
    </div>
  );
}
