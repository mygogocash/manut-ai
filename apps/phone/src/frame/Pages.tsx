// The pages the drawer opens besides a chat (item 330): Manut's, which is the greeting the app opens on when there is no
// chat; Needs you, every chat that waits on the person, oldest first; and More, the Your Mac page as it was, with the
// Macs, pairing another, and each Mac's own controls.
import type { MacBackend, Machines } from "@manut/machine-client";
import type { ReactNode } from "react";
import { MacTab, Notify } from "../../../web/src/app/mac/MacTab";
import { NewThread } from "../../../web/src/app/mac/MachineWork";
import type { PracticeBackend } from "../../../web/src/app/mac/practice";
import type { AppStrings, MacStrings } from "../../../web/src/app/strings";
import { CheckIcon } from "../../../web/src/ui/marks";
import { whenText } from "../../../web/src/ui/owner";
import { fill, type FrameWords } from "../strings";
import type { Page } from "./Drawer";
import { placeOf } from "./Drawer";
import { MemberFace } from "./Face";
import { greetingAt, suggestions, waitingChats, type PhoneChat } from "./model";

/** One chat as a card to tap: its title, its state, which Mac when there are several, and when it last changed. */
function ChatCard({ s, words, chat, multi, now, go }: { s: AppStrings; words: FrameWords; chat: PhoneChat; multi: boolean; now: number; go: () => void }) {
  const m = s.mac;
  const state = chat.row.state;
  return (
    <button type="button" className="pf-card" data-chat={chat.row.chat} onClick={go}>
      <span className="pf-card-title">{chat.row.title}</span>
      <span className="pf-card-sub">
        <span className={`tag${state === "working" ? " run" : state === "needs_you" ? " warn" : ""}`}>{m.states[state]}</span>
        <span className="mut">
          {multi && chat.machine ? `${fill(words["phone.onMachine"], { machine: chat.machine })} · ` : ""}
          {m.updated(whenText(s, new Date(chat.row.updatedAt * 1000).toISOString(), now))}
        </span>
      </span>
    </button>
  );
}

export function ManutPage({ s, words, machines, chats, multi, settled, now, go }: {
  s: AppStrings;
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
  return (
    <div className="pf-scroll">
      <div className="pf-page">
        <div className="pf-hello">
          <MemberFace member="manut" state={waiting > 0 ? "ask" : "idle"} size={56} />
          <h2 className="pf-hello-title">{words[`phone.${greetingAt(now)}`]}</h2>
          <p className="pf-hello-line" role="status">
            {waiting === 0 ? words["phone.allClear"] : waiting === 1 ? words["phone.waitingOne"] : fill(words["phone.waitingMany"], { count: waiting })}
          </p>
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
        ) : settled ? (
          <p className="hint" style={{ margin: 0 }}>
            {m.noChatsBody}
          </p>
        ) : null}
        {/* Notifications off, said here once with the switch to turn them on (the flow's No permission state). */}
        <Notify m={m} notify={machines.notify} remote={machines} />
      </div>
    </div>
  );
}

export function NeedsPage({ s, words, chats, multi, now, go }: { s: AppStrings; words: FrameWords; chats: readonly PhoneChat[]; multi: boolean; now: number; go: (page: Page, again?: boolean) => void }) {
  const waiting = waitingChats(chats);
  return (
    <div className="pf-scroll">
      <div className="pf-page">
        {waiting.length === 0 ? (
          // Said as it appears, so a person who opened the page by its count hears that it emptied.
          <div className="pf-empty" role="status" data-testid="phone-needs-empty">
            <CheckIcon />
            <h2 className="pf-empty-title">{words["phone.allClear"]}</h2>
            <p className="hint" style={{ margin: 0 }}>
              {words["phone.allClearBody"]}
            </p>
          </div>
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

export function MorePage({ s, machines, backend, practice, now }: { s: AppStrings; machines: Machines; backend: MacBackend; practice: PracticeBackend | null; now: () => number }) {
  return (
    <div className="pf-scroll">
      <div className="pf-page pf-more">
        <MacTab s={s} backend={backend} machines={machines} practice={practice} now={now} />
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
