// The pages the drawer opens besides a chat (item 330): Manut's, which is the greeting the app opens on when there is no
// chat; Needs you, every chat that waits on the person, oldest first; and More, the Your Mac page as it was, with the
// Macs, pairing another, and each Mac's own controls.
import { whenText } from "@manut/format";
import type { Machines } from "@manut/machine-client";
import { Banner, BrokenLinkIcon, Button, CloudOffIcon, EmptyState, Pulse, Skeleton, Tag, type TagTone } from "@manut/ui-kit";
import type { ReactNode } from "react";
import { useMobileHost } from "../host";
import { NewThread } from "../mac/MachineWork";
import { Notify } from "../mac/Notify";
import { fill, type FrameWords, type MobileStrings } from "../strings/frame";
import type { MacStrings } from "../strings/mac";
import type { Page } from "./Drawer";
import { placeOf } from "./Drawer";
import { MemberFace } from "./Face";
import { allClear, greetingAt, suggestions, waitingChats, type PhoneChat } from "./model";

const TONE: Record<PhoneChat["row"]["state"], TagTone> = { working: "work", needs_you: "wait", done: "ok" };

/** One chat as a card to tap: its title, its state, which Mac when there are several, and when it last changed. */
function ChatCard({ s, words, chat, multi, now, go }: { s: MobileStrings; words: FrameWords; chat: PhoneChat; multi: boolean; now: number; go: () => void }) {
  const m = s.mac;
  const state = chat.row.state;
  return (
    <button type="button" className="pf-card" data-chat={chat.row.chat} onClick={go}>
      <span className="pf-card-title">{chat.row.title}</span>
      <span className="pf-card-sub">
        <Tag tone={TONE[state]}>{m.states[state]}</Tag>
        <span className="pf-card-when">
          {multi && chat.machine ? `${fill(words["phone.onMachine"], { machine: chat.machine })} · ` : ""}
          {m.updated(whenText(s, new Date(chat.row.updatedAt * 1000).toISOString(), now))}
        </span>
      </span>
    </button>
  );
}

/** What each Mac that is not connected says, so a page that lists chats says why a list may be short or old: a Mac that does
 *  not know this phone says so with the way to forget it, one that is away says why (in the Mac's own words), and one being
 *  reached says that. A Mac still being checked, and one the phone cannot reach because the relay is off (`unavailable`), have
 *  no name to give and no chats to show, so each says its one line however many Macs are in that state: without it the page
 *  over such a Mac would be a bare greeting with nothing said. Nothing for a Mac that is connected. Over any of them a page
 *  does not say "all clear" (model.ts `allClear`). */
export function MacNotes({ s, words, machines, multi, go }: { s: MobileStrings; words: FrameWords; machines: Machines; multi: boolean; go: (page: Page) => void }) {
  const m = s.mac;
  const notes: ReactNode[] = [];
  let checking = false, unavailable = false;
  for (const { id, remote } of machines.entries) {
    const view = remote.view;
    if (view.phase === "checking" && !checking) {
      checking = true;
      notes.push(
        <p key="checking" className="pf-status" role="status" data-testid="phone-note-checking">
          <Pulse />
          {m.checking}
        </p>,
      );
    } else if (view.phase === "unavailable" && !unavailable) {
      unavailable = true;
      notes.push(
        <Banner key="unavailable" tone="warn" icon={<CloudOffIcon />} say={m.unavailableTitle} testId="phone-note-unavailable">
          {m.unavailableTitle}. {m.unavailableBody}
        </Banner>,
      );
    }
    if (view.phase !== "paired" || view.link === "live") continue;
    const name = multi ? `${view.machine?.status.name ?? m.machine}: ` : "";
    if (view.forgotten) {
      notes.push(
        <Banner
          key={id}
          tone="bad"
          icon={<BrokenLinkIcon />}
          say={m.forgottenTitle}
          action={
            <Button kind="secondary" onClick={() => go({ kind: "more" })}>
              {words["phone.more"]}
            </Button>
          }
          testId="phone-note-forgotten"
        >
          {name}
          {m.forgottenTitle}
        </Banner>,
      );
    } else if (view.link === "connecting" && view.down === null) {
      notes.push(
        <p key={id} className="pf-status" role="status">
          <Pulse />
          {name}
          {m.reaching}
        </p>,
      );
    } else {
      const why = m.down(view.down ?? "lost", null);
      notes.push(
        <Banner key={id} tone="warn" icon={<CloudOffIcon />} say={why} testId="phone-note-down">
          {name}
          {why}
        </Banner>,
      );
    }
  }
  return notes.length > 0 ? <div className="pf-notes">{notes}</div> : null;
}

export function ManutPage({ s, words, machines, chats, multi, settled, now, go }: {
  s: MobileStrings;
  words: FrameWords;
  machines: Machines;
  chats: readonly PhoneChat[];
  multi: boolean;
  /** Every Mac has said which chats it has (model.ts `listsSettled`). */
  settled: boolean;
  now: number;
  go: (page: Page, again?: boolean) => void;
}) {
  const m = s.mac;
  const waiting = chats.filter((c) => c.row.state === "needs_you").length;
  const picks = suggestions(chats);
  const clear = allClear(machines, chats);
  return (
    <div className="pf-scroll">
      <div className="pf-page">
        <MacNotes s={s} words={words} machines={machines} multi={multi} go={go} />
        <div className="pf-hello">
          <MemberFace member="manut" state={waiting > 0 ? "ask" : "idle"} size={56} />
          <h2 className="pf-hello-title">{words[`phone.${greetingAt(now)}`]}</h2>
          {(waiting > 0 || clear) && (
            <p className="pf-hello-line" role="status">
              {waiting === 0 ? words["phone.allClear"] : waiting === 1 ? words["phone.waitingOne"] : fill(words["phone.waitingMany"], { count: waiting })}
            </p>
          )}
        </div>
        {picks.length > 0 ? (
          <section aria-labelledby="pf-recent" className="pf-section">
            <h3 id="pf-recent" className="pf-day">
              {words["phone.recent"]}
            </h3>
            <ul className="pf-cards">
              {picks.map((chat) => (
                <li key={`${chat.host}\n${chat.row.chat}`}>
                  <ChatCard s={s} words={words} chat={chat} multi={multi} now={now} go={() => go({ kind: "chat", place: placeOf(chat) }, true)} />
                </li>
              ))}
            </ul>
          </section>
        ) : clear ? (
          // No chats at all, said only by Macs that can be asked: over one that cannot, the note above is what is known.
          <p className="hint pf-flat">{m.noChatsBody}</p>
        ) : settled ? null : (
          <Skeleton label={m.loadingChats} lines={["100%", "100%"]} />
        )}
        {/* Notifications off, said here once with the switch to turn them on (the flow's No permission state). */}
        <Notify m={m} notify={machines.notify} remote={machines} />
      </div>
    </div>
  );
}

export function NeedsPage({ s, words, machines, chats, multi, settled, now, go }: {
  s: MobileStrings;
  words: FrameWords;
  machines: Machines;
  chats: readonly PhoneChat[];
  multi: boolean;
  /** Every Mac has said which chats it has on the link that is up (model.ts `listsSettled`). */
  settled: boolean;
  now: number;
  go: (page: Page, again?: boolean) => void;
}) {
  const waiting = waitingChats(chats);
  const clear = allClear(machines, chats);
  return (
    <div className="pf-scroll">
      <div className="pf-page">
        <MacNotes s={s} words={words} machines={machines} multi={multi} go={go} />
        {waiting.length === 0 ? (
          // Said as it appears, so a person who opened the page by its count hears that it emptied. Not said at all over a
          // Mac that cannot be asked: its note above says what is known. While a connected Mac's list is being read again
          // (back from a drop, or from out of view, with the old list still held) the loading lines stand where it would be,
          // not a page with nothing on it.
          clear ? (
            <div role="status" data-testid="phone-needs-empty">
              <EmptyState face={<MemberFace member="manut" size={64} />} title={words["phone.allClear"]} line={words["phone.allClearBody"]} level={2} />
            </div>
          ) : settled ? null : (
            <Skeleton label={s.mac.loadingChats} lines={["100%", "100%"]} />
          )
        ) : (
          <ul className="pf-cards" data-testid="phone-needs-list">
            {waiting.map((chat) => (
              <li key={`${chat.host}\n${chat.row.chat}`}>
                {/* Each opens its chat with its approval as a sheet again, even one closed before. */}
                <ChatCard s={s} words={words} chat={chat} multi={multi} now={now} go={() => go({ kind: "chat", place: placeOf(chat) }, true)} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Home, the shell's first tab (item 336): what Needs you and Manut's greeting showed, in one place. Whatever waits comes
 *  first, oldest first, each card opening its chat with its approval up as a sheet; then the greeting with the latest chats
 *  that do not wait, and the notifications switch. Item 337 draws it anew; this keeps everything a person could do. */
export function HomePage({ s, words, machines, chats, multi, settled, now, go }: {
  s: MobileStrings;
  words: FrameWords;
  machines: Machines;
  chats: readonly PhoneChat[];
  multi: boolean;
  settled: boolean;
  now: number;
  go: (page: Page, again?: boolean) => void;
}) {
  const m = s.mac;
  const waiting = waitingChats(chats);
  const rest = suggestions(chats.filter((c) => c.row.state !== "needs_you"));
  const clear = allClear(machines, chats);
  return (
    <div className="pf-scroll">
      <div className="pf-page">
        <MacNotes s={s} words={words} machines={machines} multi={multi} go={go} />
        {waiting.length > 0 && (
          <section aria-labelledby="pf-home-needs" className="pf-section" data-testid="phone-home-needs">
            <h2 id="pf-home-needs" className="pf-day">
              {fill(words["phone.needsYouCount"], { count: waiting.length })}
            </h2>
            <ul className="pf-cards">
              {waiting.map((chat) => (
                <li key={`${chat.host}\n${chat.row.chat}`}>
                  <ChatCard s={s} words={words} chat={chat} multi={multi} now={now} go={() => go({ kind: "chat", place: placeOf(chat) }, true)} />
                </li>
              ))}
            </ul>
          </section>
        )}
        <div className="pf-hello">
          <MemberFace member="manut" state={waiting.length > 0 ? "ask" : "idle"} size={56} />
          <h2 className="pf-hello-title">{words[`phone.${greetingAt(now)}`]}</h2>
          {(waiting.length > 0 || clear) && (
            <p className="pf-hello-line" role="status">
              {waiting.length === 0 ? words["phone.allClear"] : waiting.length === 1 ? words["phone.waitingOne"] : fill(words["phone.waitingMany"], { count: waiting.length })}
            </p>
          )}
        </div>
        {rest.length > 0 ? (
          <section aria-labelledby="pf-home-recent" className="pf-section">
            <h3 id="pf-home-recent" className="pf-day">
              {words["phone.recent"]}
            </h3>
            <ul className="pf-cards">
              {rest.map((chat) => (
                <li key={`${chat.host}\n${chat.row.chat}`}>
                  <ChatCard s={s} words={words} chat={chat} multi={multi} now={now} go={() => go({ kind: "chat", place: placeOf(chat) }, true)} />
                </li>
              ))}
            </ul>
          </section>
        ) : clear && chats.length === 0 ? (
          <p className="hint pf-flat">{m.noChatsBody}</p>
        ) : settled ? null : (
          <Skeleton label={m.loadingChats} lines={["100%", "100%"]} />
        )}
        <Notify m={m} notify={machines.notify} remote={machines} />
      </div>
    </div>
  );
}

/** More: the Your Mac page as it was (the Macs, pairing another, each one's controls), with no chat list of its own, since
 *  the drawer has them. The page is the host's (host.tsx `YourMac`). */
export function MorePage({ machines, now }: { machines: Machines; now: () => number }) {
  const { YourMac } = useMobileHost();
  return (
    <div className="pf-scroll">
      <div className="pf-page pf-more">
        <YourMac machines={machines} chats={false} now={now} />
      </div>
    </div>
  );
}

/** New chat, where a Mac lets this phone start one: the Your Mac page's own form. */
export function NewPage({ m, machines, done }: { m: MacStrings; machines: Machines; done: () => void }): ReactNode {
  return (
    <div className="pf-scroll">
      <div className="pf-page">
        <NewThread m={m} machines={machines} close={done} />
      </div>
    </div>
  );
}
