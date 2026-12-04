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
import type { AskView, MacRemote, MacView, MessageView } from "@manut/machine-client";
import { FAMILY } from "@manut/faces";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ApprovalCard, NoteBanner, QuestionCard, SettledAsk } from "../../../web/src/app/mac/MacTab";
import { Picture, SendMessage } from "../../../web/src/app/mac/MachineWork";
import type { AppStrings, MacStrings } from "../../../web/src/app/strings";
import { BrokenLinkIcon, CloudOffIcon } from "../../../web/src/ui/marks";
import { Notice, Pulse, whenText } from "../../../web/src/ui/owner";
import type { FrameWords } from "../strings";
import { MemberFace } from "./Face";
import { LockIcon, StopIcon } from "./icons";
import { chatLive, folds, memberOf, type ChatPlace } from "./model";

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
export function LinkBanner({ s, view, now }: { s: AppStrings; view: Paired; now: number }) {
  const m = s.mac;
  if (view.link === "live" || view.forgotten) return null;
  if (view.link === "connecting" && view.down === null) {
    return (
      <p className="pf-status mut" role="status">
        <Pulse />
        {m.reaching}
      </p>
    );
  }
  const asOf = view.open?.loaded ? (view.open.asOf ?? view.confirmedAt) : view.confirmedAt;
  const shown = (view.open !== null || view.chats !== null) && !view.cleared;
  return (
    <div className="banner warn pf-banner" role="status" data-testid="phone-down">
      <CloudOffIcon />
      <span className="grow">
        {m.down(view.down ?? "lost", null)}
        {shown && asOf !== null ? ` ${m.greyed(whenText(s, new Date(asOf).toISOString(), now))}` : ""}
      </span>
    </div>
  );
}

/** A message: the person's on the right in a bubble; a reply under the member's face and name where the chat names
 *  them, else under the word Reply. One longer than twelve lines starts folded, with Show all. */
function Bubble({ m, words, message, member, remote, when }: { m: MacStrings; words: FrameWords; message: MessageView; member: string | null; remote: MacRemote; when: string }) {
  const [open, setOpen] = useState(false);
  const long = folds(message.text);
  const text = (
    <>
      <p className={`pf-text${long && !open ? " pf-fold" : ""}`}>{message.text}</p>
      {long && (
        <button type="button" className="btn ghost pf-more-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? words["phone.showLess"] : words["phone.showAll"]}
        </button>
      )}
      {message.pictures?.map((p) => <Picture key={p.index} m={m} remote={remote} message={message.id} index={p.index} name={p.name} />)}
    </>
  );
  if (message.role === "user") {
    return (
      <article className="pf-you" aria-label={`${m.you}, ${when}`} data-message={message.id}>
        {text}
      </article>
    );
  }
  const name = member === "manut" ? words["phone.manut"] : m.reply;
  return (
    <article className="pf-reply" data-message={message.id}>
      {member ? <MemberFace member={member} size={28} /> : <span className="pf-face-gap" aria-hidden="true" />}
      <div className="pf-reply-body">
        <p className="pf-who">
          {name}
          <span className="pf-when">{`, ${when}`}</span>
        </p>
        {text}
      </div>
    </article>
  );
}

export function ChatPage({ s, words, remote, place, now }: { s: AppStrings; words: FrameWords; remote: MacRemote; place: ChatPlace; now: number }) {
  const m = s.mac;
  const view = remote.view;
  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const seen = useRef<{ chat: string; ids: Set<string> } | null>(null);
  const [said, setSaid] = useState("");
  const paired = view.phase === "paired" ? view : null;
  const open = paired?.open?.view.chat === place.chat ? paired.open : null;
  const member = memberOf(place.chat, FAMILY);
  const items = open?.loaded ? threadOf(open.view.messages, open.view.asks) : [];
  const last = items.at(-1);
  const lastKey = last ? ("message" in last ? `m${last.message.id}` : `a${last.ask.id}${last.ask.open ? "" : "x"}`) : "";

  // The thread opens at its newest end, and follows what arrives while the person is there; one who scrolled back to read
  // stays where they are.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [place.chat, open?.loaded, lastKey]);
  useLayoutEffect(() => {
    atEnd.current = true;
  }, [place.chat]);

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

  if (!paired) return <div className="pf-scroll" />;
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
      <div className="banner warn" role="status" data-testid="phone-chat-gone">
        <span className="grow">{m.chatGone}</span>
      </div>
    ) : (
      <Skeleton label={m.chatLoading} />
    );
  } else {
    body = (
      <>
        {catchingUp && (
          <p className="pf-line mut" role="status" data-testid="phone-catching-up">
            <Pulse />
            {m.catchingUp(whenText(s, new Date(open.asOf!).toISOString(), now))}
          </p>
        )}
        {!open.loaded && (live || paired.link === "connecting" ? <Skeleton label={m.chatLoading} /> : <p className="pf-line mut" role="status">{m.chatNotLoaded}</p>)}
        {open.slow && live && (
          <p className="pf-line mut" role="status">
            <Pulse />
            {m.stillLoading}
          </p>
        )}
        {items.map((item) =>
          "message" in item ? (
            <Bubble key={`m${item.message.id}`} m={m} words={words} message={item.message} member={member} remote={remote} when={when(item.message.ts)} />
          ) : item.ask.open ? (
            <div key={`a${item.ask.id}`} className="pf-ask">
              {item.ask.kind === "approval" ? (
                <ApprovalCard m={m} ask={item.ask} state={open.asks.get(item.ask.id) ?? null} live={answerable} waiting={catchingUp} remote={remote} />
              ) : (
                <QuestionCard m={m} ask={item.ask} state={open.asks.get(item.ask.id) ?? null} live={answerable} waiting={catchingUp} remote={remote} />
              )}
            </div>
          ) : (
            <ul key={`a${item.ask.id}`} className="pf-settled">
              <SettledAsk m={m} ask={item.ask} note={open.asks.get(item.ask.id)?.note ?? null} />
            </ul>
          ),
        )}
        {open.loaded && open.view.messages.some((msg) => /https?:\/\//i.test(msg.text)) && <p className="hint" style={{ margin: 0 }}>{m.linksNote}</p>}
      </>
    );
  }

  const canSend = !!open && place.chat.startsWith("agent:") && remote.may("send");
  const canStop = !!open && state !== null && state !== "done" && live && remote.may("stop");
  return (
    <>
      <LinkBanner s={s} view={paired} now={now} />
      <div
        ref={scroller}
        className="pf-scroll"
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 80;
        }}
      >
        <div className="pf-thread" data-greyed={(greyed && !!open) || undefined} data-testid="phone-thread">
          {body}
        </div>
      </div>
      <footer className="pf-foot">
        {open?.stopNote && <NoteBanner m={m} note={open.stopNote} />}
        {state === "working" && (
          <p className="pf-working" data-testid="phone-working">
            {member && <MemberFace member={member} state="work" size={20} />}
            <span className="pf-working-text">{open?.view.step ? m.stepNow(open.view.step) : m.states.working}</span>
          </p>
        )}
        <div className="pf-box">
          {canSend ? (
            <div className="pf-send">
              <SendMessage key={place.chat} m={m} remote={remote} />
            </div>
          ) : (
            <p className="pf-pill" data-testid="phone-box-locked">
              <LockIcon />
              <span>{words["phone.boxLocked"]}</span>
            </p>
          )}
          {canStop && (
            <button
              type="button"
              className="pf-round"
              aria-label={open?.stopping ? m.stopping : m.stop}
              aria-busy={open?.stopping || undefined}
              disabled={open?.stopping}
              data-testid="phone-stop"
              onClick={() => void remote.stop()}
            >
              <StopIcon />
            </button>
          )}
        </div>
        <p className="vh" aria-live="polite">
          {said}
        </p>
      </footer>
    </>
  );
}

/** A skeleton answer while the chat loads, said once as "Loading". */
function Skeleton({ label }: { label: string }) {
  return (
    <div className="pf-skeleton" role="status" aria-busy="true" data-testid="phone-chat-loading">
      <span className="vh">{label}</span>
      <div className="skel" style={{ width: "62%", height: 14, alignSelf: "flex-end" }} />
      <div className="skel" style={{ width: "78%", height: 14 }} />
      <div className="skel" style={{ width: "54%", height: 14 }} />
    </div>
  );
}
