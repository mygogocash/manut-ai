// One machine's chat, opened from a row marked with its machine (item 108e, docs/multi-machine.md, part 12): its messages, its
// asks, and the few things a connection may do there. It is drawn from the shared client's state for that one machine
// (packages/machine-client `MacRemote`), so what is offered is exactly what that machine told this desktop it may do:
//
// - Allow once and an answer to a question go out only as a signature the machine's own challenge asked for, from this Mac's
//   key behind macOS's own sheet (Touch ID or the login password), for exactly the ask and revision on screen. No and Stop only
//   hold back and need none. Always allow, the dial and the rest stay on the machine that does the work.
// - A message to a coding chat and a picture are offered only where the machine's `status` says Work (or Watch for a
//   picture); a connection narrowed there stops being offered them within seconds.
// - A coding chat's files are offered at Work too, listed on the person's press and shown read only (item 278h, Files.tsx):
//   a file opens with the session's passkey, and what was read goes with the chat.
// - A link in a reply is plain text. Nothing of a chat is written anywhere: up to 8 chats a machine are in the client's memory,
//   each shown at once as it was left when the person comes back to it ("As of 14:32. Bringing it up to date.", its asks
//   without buttons until the machine has answered for it, since one may have been settled there meanwhile), greyed while
//   the machine is away and cleared 15 minutes after it last confirmed it (item 278c, docs/multi-machine.md, part 13).
//
// It is a sheet over the main column, as the key sheet is, so the store's own views, back and forward stay as they were.
// `MachineChatView` draws a given machine's client so a test can drive it; `MachineChatSheet` reads the open chat.
import { useEffect, useState, useSyncExternalStore } from "react";
import type { ApprovalAsk, AskNote, AskState, AskView, MacRemote, MessageView, Operation, QuestionAsk } from "@manut/machine-client";
import "./machines.css";
import { MachinePreviewPanel } from "./Preview";
import { MachineDrafts, MachineFilesPanel } from "./Files";
import { MachineEditorPanel } from "./Editor";
import { dayTime } from "../app/time";
import { answerOf, EMPTY, type Pick } from "../chat/cards/answers";
import { detectPastedApiKey } from "../chat/keyBox/detectPastedKey";
import { KeyPasteGuard } from "../chat/keyBox/KeyPasteGuard";
import { type Key, t } from "../i18n";
import { getStore } from "../state/store";
import { Icon } from "../ui/icons";
import { closeMachineChat, useOpenMachineChat } from "./chat";
import { useMachines } from "./client";

const NOTE_WORDS: Record<AskNote, Key> = {
  allowed: "machines.note.allowed",
  declined: "machines.note.declined",
  answered: "machines.note.answered",
  stopped: "machines.note.stopped",
  confirm: "machines.note.confirm",
  passkey_failed: "machines.note.passkey_failed",
  changed: "machines.note.changed",
  closed: "machines.note.closed",
  gone: "machines.note.gone",
  not_offered: "machines.note.not_offered",
  needs_update: "machines.note.needs_update",
  busy: "machines.note.busy",
  late: "machines.note.late",
  not_taken: "machines.note.not_taken",
  uncertain: "machines.note.uncertain",
  in_use: "machines.note.in_use",
  already_open: "machines.note.already_open",
  one_preview: "machines.note.one_preview",
  too_long: "machines.note.too_long",
  no_turn: "machines.note.no_turn",
  passkey_refused: "machines.note.passkey_refused",
  forgotten: "machines.note.forgotten",
  level: "machines.note.level",
  no_answer: "machines.note.no_answer",
  no_lane: "machines.note.no_lane",
  path_refused: "machines.note.path_refused",
  unread: "machines.note.unread",
  no_editor: "machines.note.no_editor",
  no_project: "machines.note.no_project",
  role: "machines.note.role",
  not_editable: "machines.note.not_editable",
  too_large: "machines.note.too_large",
  unwritten: "machines.note.unwritten",
  displaced_kept: "machines.note.displaced_kept",
  bad_file: "machines.note.bad_file",
};

/** A note's tone: what settled well, what only holds back, and what the person must do or know. */
const NOTE_TONE: Record<AskNote, "ok" | "info" | "warn"> = {
  allowed: "ok",
  declined: "info",
  answered: "ok",
  stopped: "info",
  confirm: "warn",
  passkey_failed: "warn",
  changed: "warn",
  closed: "info",
  gone: "info",
  not_offered: "warn",
  needs_update: "warn",
  busy: "info",
  late: "info",
  not_taken: "info",
  uncertain: "warn",
  in_use: "info",
  already_open: "info",
  one_preview: "info",
  too_long: "warn",
  no_turn: "info",
  passkey_refused: "warn",
  forgotten: "warn",
  level: "warn",
  no_answer: "warn",
  no_lane: "info",
  path_refused: "warn",
  unread: "warn",
  no_editor: "warn",
  no_project: "warn",
  role: "warn",
  not_editable: "warn",
  too_large: "warn",
  unwritten: "warn",
  displaced_kept: "warn",
  bad_file: "warn",
};

function Note({ note }: { note: AskNote }) {
  return (
    <p className={`mcs-note ${NOTE_TONE[note]}`} role={NOTE_TONE[note] === "warn" ? "alert" : "status"} data-testid="machine-ask-note" data-note={note}>
      {t(NOTE_WORDS[note])}
    </p>
  );
}

function Message({ message, now }: { message: MessageView; now: number }) {
  const mine = message.role === "user";
  return (
    <article className={`mcs-msg${mine ? " mine" : ""}`} data-testid="machine-message">
      <span className="mcs-who">{`${t(mine ? "machines.chat.you" : "machines.chat.reply")}, ${dayTime(message.ts * 1000, now)}`}</span>
      {/* a reply's words as plain text: a link in one is never something to press */}
      <p>{message.text}</p>
    </article>
  );
}

function Picture({ remote, message, index, name }: { remote: MacRemote; message: string; index: number; name: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const live = remote.may("picture");
  // An address made for a picture is let go when the picture leaves the screen, and nothing of it is written anywhere.
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  useEffect(() => {
    if (!live) setUrl(null);
  }, [live]);
  const read = async () => {
    setBusy(true);
    setFailed(false);
    const blob = await remote.picture(message, index);
    if (blob && remote.may("picture")) setUrl(URL.createObjectURL(blob));
    else setFailed(true);
    setBusy(false);
  };
  return (
    <div className="mcs-pic">
      {url ? <img src={url} alt={name} /> : live && <button type="button" className="btn" disabled={busy} onClick={() => void read()} data-testid="machine-picture">{t("machines.chat.showPicture", { name })}</button>}
      {failed && <p className="mcs-note warn" role="status">{t("machines.chat.pictureFailed")}</p>}
    </div>
  );
}

function AskFrom({ from }: { from: string | undefined }) {
  return from ? <span className="mcs-from">{t("machines.chat.askedBy", { who: from })}</span> : null;
}

function ApprovalCard({ ask, state, live, waiting, remote }: { ask: ApprovalAsk; state: AskState | null; live: boolean; waiting: boolean; remote: MacRemote }) {
  const busy = state?.busy ?? null;
  const offersOnce = ask.offers.includes("once") && remote.may("allow");
  const offersNo = ask.offers.includes("deny") && remote.may("reply", { no: true });
  const answerable = live && !ask.needsUpdate && (offersOnce || offersNo);
  const settled = state?.note === "allowed" || state?.note === "declined";
  return (
    <article className="mcs-ask" data-testid="machine-ask" data-ask={ask.id} data-kind="approval">
      <AskFrom from={ask.from} />
      <p className="mcs-big">{ask.plan ? t("machines.chat.startPlan") : ask.title || t("machines.chat.approvalNeeded")}</p>
      {ask.command && <pre className="mcs-cmd" tabIndex={0} data-testid="machine-command">{ask.command}</pre>}
      {ask.long && <p className="help">{t("machines.chat.tooLong")}</p>}
      {ask.keyed && <p className="help">{t("machines.chat.keyed")}</p>}
      {ask.hidden && <p className="help">{t("machines.chat.hidden")}</p>}
      {ask.plan && <p className="mcs-plan">{ask.plan}</p>}
      {ask.cwd && <p className="help mcs-cwd">{t("machines.chat.inCwd", { cwd: ask.cwd })}</p>}
      {state?.note && <Note note={state.note} />}
      {state?.confirm && live ? (
        <div className="mcs-acts">
          {/* the sheet opens from this press, as the person's own act */}
          <button type="button" className="btn dark" onClick={() => state.confirm?.()} data-testid="machine-confirm">{t("machines.chat.confirm")}</button>
        </div>
      ) : answerable && !settled ? (
        <div className="mcs-acts">
          {offersOnce && (
            <button type="button" className="btn dark" disabled={busy !== null} aria-busy={busy === "allow" || undefined} onClick={() => void remote.allowOnce(ask.id)} data-testid="machine-allow">
              {busy === "allow" ? t("machines.chat.allowing") : t("machines.chat.allowOnce")}
            </button>
          )}
          {offersNo && (
            <button type="button" className="btn" disabled={busy !== null} aria-busy={busy === "no" || undefined} onClick={() => void remote.no(ask.id)} data-testid="machine-no">
              {busy === "no" ? t("machines.chat.sayingNo") : t("machines.chat.no")}
            </button>
          )}
        </div>
      ) : !settled ? (
        <p className="help">{t(live ? "machines.chat.onlyThere" : waiting ? "machines.chat.waitingAsk" : "machines.chat.answerWhenBack")}</p>
      ) : null}
    </article>
  );
}

function Choices({ idBase, question, hide, choices, multi, pick, disabled, onChange }: { idBase: string; question: string; hide?: boolean; choices: readonly string[]; multi: boolean; pick: Pick; disabled: boolean; onChange(pick: Pick): void }) {
  return (
    <fieldset className="mcs-choices">
      <legend className={hide ? "vh" : "mcs-q"}>{question}</legend>
      {choices.map((choice) => {
        const on = pick.chosen.includes(choice);
        return (
          <button key={choice} type="button" className="mcs-pick" aria-pressed={on} disabled={disabled} onClick={() => onChange({ ...pick, chosen: multi ? (on ? pick.chosen.filter((c) => c !== choice) : [...pick.chosen, choice]) : on ? [] : [choice] })}>
            {choice}
          </button>
        );
      })}
      <label htmlFor={`${idBase}-other`} className="mcs-q">{t(choices.length > 0 ? "machines.chat.otherLabel" : "machines.chat.answerLabel")}</label>
      <input id={`${idBase}-other`} className="input" type="text" value={pick.other} disabled={disabled} onChange={(e) => onChange({ ...pick, other: e.target.value })} />
    </fieldset>
  );
}

function QuestionCard({ ask, state, connected, waiting, remote }: { ask: QuestionAsk; state: AskState | null; connected: boolean; waiting: boolean; remote: MacRemote }) {
  const live = connected && remote.may("reply");
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [unready, setUnready] = useState(false);
  const busy = state?.busy === "answer";
  const settled = state?.note === "answered";
  const interview = ask.questions ?? null;
  const pickOf = (id: string): Pick => picks[id] ?? EMPTY;
  const set = (id: string, pick: Pick) => {
    setUnready(false);
    setPicks((all) => ({ ...all, [id]: pick }));
  };
  const single = answerOf(pickOf(""), !!ask.multi);
  const answers = interview ? Object.fromEntries(interview.map((q) => [q.id, answerOf(pickOf(q.id), !!q.multi)])) : null;
  const ready = answers ? Object.values(answers).some((a) => a !== null) : single !== null;
  const idBase = `machine-ask-${ask.id}`;
  return (
    <article className="mcs-ask" data-testid="machine-ask" data-ask={ask.id} data-kind="question">
      <AskFrom from={ask.from} />
      <p className="mcs-big">{ask.question}</p>
      {state?.note && <Note note={state.note} />}
      {state?.confirm && live ? (
        <div className="mcs-acts">
          <button type="button" className="btn dark" onClick={() => state.confirm?.()} data-testid="machine-confirm">{t("machines.chat.confirm")}</button>
        </div>
      ) : live && !settled ? (
        <form
          className="mcs-form"
          onSubmit={(e) => {
            e.preventDefault();
            setUnready(!ready);
            if (!ready || busy) return;
            if (answers) void remote.answer(ask.id, answers);
            else if (single !== null) void remote.answer(ask.id, single);
          }}
        >
          {interview ? (
            <>
              {interview.map((q) => (
                <Choices key={q.id} idBase={`${idBase}-${q.id}`} question={q.question} choices={q.choices ?? []} multi={!!q.multi} pick={pickOf(q.id)} disabled={busy} onChange={(p) => set(q.id, p)} />
              ))}
              <p className="help">{t("machines.chat.skipHint")}</p>
            </>
          ) : (
            <Choices idBase={idBase} question={ask.question} hide choices={ask.choices ?? []} multi={!!ask.multi} pick={pickOf("")} disabled={busy} onChange={(p) => set("", p)} />
          )}
          {unready && <p className="mcs-note warn" role="alert">{t("machines.chat.answerFirst")}</p>}
          <div className="mcs-acts">
            <button type="submit" className="btn dark" disabled={busy} aria-busy={busy || undefined} data-testid="machine-answer">
              {busy ? t("machines.chat.sending") : t("machines.chat.sendAnswer")}
            </button>
          </div>
        </form>
      ) : !settled ? (
        <p className="help">{t(waiting ? "machines.chat.waitingAsk" : "machines.chat.answerWhenBack")}</p>
      ) : null}
    </article>
  );
}

function SettledAsk({ ask, note }: { ask: AskView; note: AskNote | null }) {
  const words = ask.kind === "approval" ? (ask.plan ? t("machines.chat.startPlan") : ask.title || t("machines.chat.approvalNeeded")) : ask.question;
  const outcome = ask.outcome ? t(`machines.chat.outcome.${ask.outcome}`) : null;
  return (
    <li className="mcs-settled" data-testid="machine-settled" data-ask={ask.id}>
      {outcome && <span className={`mcs-tag${ask.outcome === "allowed" || ask.outcome === "answered" ? " ok" : ""}`}>{outcome}</span>}
      <span>{words}</span>
      {ask.kind === "approval" && ask.command && <pre className="mcs-cmd">{ask.command}</pre>}
      {note && note !== "allowed" && note !== "declined" && note !== "answered" && <Note note={note} />}
    </li>
  );
}

function SendBox({ remote }: { remote: MacRemote }) {
  const [text, setText] = useState("");
  const [pastedGuard, setPastedGuard] = useState<{ masked: string; start: number; end: number } | null>(null);
  if (!remote.may("send")) return null;
  const view = remote.view;
  const locked = view.phase !== "paired" || view.operation.busy || !!view.operation.confirm;
  const catchKey = (incoming: string, el: HTMLTextAreaElement): boolean => {
    if (!incoming) return false;
    const match = detectPastedApiKey(incoming);
    if (!match.detected) return false;
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? start;
    setPastedGuard({ masked: match.maskedText, start, end });
    return true;
  };
  return (
    <form
      className="mcs-form"
      onSubmit={(e) => {
        e.preventDefault();
        void remote.sendMessage(text).then((answer) => answer?.t === "done" && setText(""));
      }}
    >
      <label htmlFor="machine-send" className="mcs-q">{t("machines.chat.messageLabel")}</label>
      {pastedGuard !== null && (
        <KeyPasteGuard
          maskedText={pastedGuard.masked}
          onOpenKeyBox={() => {
            closeMachineChat();
            getStore().actions.openSettings("ai");
          }}
          onInsertHidden={(masked) => {
            const s = Math.max(0, Math.min(pastedGuard.start, text.length));
            const e = Math.max(s, Math.min(pastedGuard.end, text.length));
            const next = `${text.slice(0, s)}${masked}${text.slice(e)}`;
            setPastedGuard(null);
            if (!locked && next.trim()) {
              void remote.sendMessage(next).then((answer) => {
                if (answer?.t === "done") setText("");
                else setText(next);
              });
            } else {
              setText(next);
            }
          }}
          onDismiss={() => setPastedGuard(null)}
        />
      )}
      <textarea
        id="machine-send"
        className="input mcs-box"
        value={text}
        disabled={locked}
        maxLength={32000}
        rows={3}
        onChange={(e) => {
          setPastedGuard(null);
          setText(e.target.value);
        }}
        onPaste={(e) => {
          const pasted = typeof e.clipboardData?.getData === "function" ? e.clipboardData.getData("text/plain") : "";
          if (catchKey(pasted, e.currentTarget)) e.preventDefault();
        }}
        onDrop={(e) => {
          const dropped = typeof e.dataTransfer?.getData === "function" ? e.dataTransfer.getData("text/plain") : "";
          if (catchKey(dropped, e.currentTarget)) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        data-testid="machine-send"
      />
      <div className="mcs-acts">
        <button type="submit" className="btn dark" disabled={!text.trim() || locked} data-testid="machine-send-go">{t("machines.chat.send")}</button>
      </div>
    </form>
  );
}

/** What an operation (Start, a message, a Revoke) left: its words, and Confirm when the sheet was closed. */
export function OperationNote({ remote }: { remote: MacRemote }) {
  const view = remote.view;
  if (view.phase !== "paired") return null;
  return <OperationFeedback operation={view.operation} />;
}

/** Settings and chat must both offer the same retry when the person closes macOS's sheet. */
export function OperationFeedback({ operation: op }: { operation: Operation }) {
  return (
    <>
      {op.note && (
        <p className={`mcs-note ${op.note === "done" ? "ok" : NOTE_TONE[op.note]}`} role="status" data-testid="machine-operation">
          {op.note === "done" ? t("machines.chat.opDone") : op.note === "no_answer" ? t("machines.chat.opUnknown") : t(NOTE_WORDS[op.note])}
        </p>
      )}
      {op.confirm && <button type="button" className="btn dark" onClick={op.confirm} data-testid="machine-op-confirm">{t("machines.chat.confirm")}</button>}
    </>
  );
}

/** The state of one machine's client, followed while the sheet is drawn. */
export function useRemoteView(remote: MacRemote) {
  return useSyncExternalStore(
    (listener) => remote.subscribe(listener),
    () => remote.view,
    () => remote.view,
  );
}

export function MachineChatView({ remote, machine, onClose, now = Date.now() }: { remote: MacRemote; machine: string; onClose(): void; now?: number }) {
  const view = useRemoteView(remote);
  if (view.phase !== "paired") return null;
  const open = view.open;
  const live = view.link === "live";
  const chat = open?.view;
  const waiting = chat?.asks.filter((a) => a.open) ?? [];
  const settled = chat?.asks.filter((a) => !a.open) ?? [];
  // A chat kept from before is shown at once, and its asks have no buttons until the machine has answered for it on this link:
  // one may have been settled there meanwhile (item 278c). `answerable` is that, and not only the link being up.
  const answerable = live && !!open?.current;
  const catchingUp = live && !!open?.loaded && !open.current && open.asOf !== null;
  const gone = view.chatGone && !open;
  // A chat nothing of is held and that is not in the machine's list is only its id, with an empty title (`#frontOf`): its state
  // is not known, and a "Done" tag on it would be a guess.
  const stateKnown = !!open && (open.loaded || open.view.title !== "");
  return (
    <section className="mcs" aria-label={t("machines.chat.label", { machine: machine || t("machines.aMachine") })} data-testid="machine-chat" data-live={live ? "true" : "false"}>
      <header className="mcs-head">
        <button type="button" className="mcs-close" aria-label={t("machines.chat.close")} title={t("machines.chat.close")} onClick={onClose} data-testid="machine-chat-close">
          <Icon name="x" />
        </button>
        <div className="mcs-title">
          <h1>{chat?.title || t(gone ? "machines.chat.gone" : "machines.chat.loading")}</h1>
          <span className="mcs-on" data-testid="machine-chat-machine">{t("machines.chat.on", { machine: machine || t("machines.aMachine") })}</span>
        </div>
        {chat && stateKnown && <span className={`mcs-tag ${chat.state}`} data-testid="machine-chat-state">{t(`machines.chat.state.${chat.state}`)}</span>}
      </header>
      <div className={`mcs-body${live ? "" : " greyed"}`}>
        {!live && <p className="mcs-note info" role="status" data-testid="machine-chat-away">{view.cleared ? t("machines.chat.cleared") : t("machines.chat.greyed")}</p>}
        {!live && !view.cleared && open?.loaded && open.asOf !== null && <p className="help" data-testid="machine-chat-asof">{t("machines.chat.asOf", { time: dayTime(open.asOf, now) })}</p>}
        {catchingUp && <p className="help" role="status" data-testid="machine-chat-catching-up">{t("machines.chat.catchingUp", { time: dayTime(open.asOf, now) })}</p>}
        {!chat && live && !gone && <p className="help" role="status">{t("machines.chat.loading")}</p>}
        {open?.slow && live && <p className="help" role="status" data-testid="machine-chat-slow">{t("machines.chat.stillLoading")}</p>}
        {open && !open.loaded && <p className="help" role="status" data-testid="machine-chat-not-loaded">{t(live ? "machines.chat.loadingNow" : "machines.chat.notLoaded")}</p>}
        {chat?.step && <p className="help">{t("machines.chat.stepNow", { step: chat.step })}</p>}
        {chat && waiting.length > 0 && (
          <section className="mcs-asks" aria-label={t("machines.chat.asks")}>
            {waiting.map((ask) =>
              ask.kind === "approval" ? <ApprovalCard key={ask.id} ask={ask} state={open?.asks.get(ask.id) ?? null} live={answerable} waiting={catchingUp} remote={remote} /> : <QuestionCard key={ask.id} ask={ask} state={open?.asks.get(ask.id) ?? null} connected={answerable} waiting={catchingUp} remote={remote} />,
            )}
          </section>
        )}
        {chat && settled.length > 0 && (
          <ul className="mcs-settled-list">
            {settled.map((ask) => <SettledAsk key={ask.id} ask={ask} note={open?.asks.get(ask.id)?.note ?? null} />)}
          </ul>
        )}
        {chat && open?.loaded && (
          <section className="mcs-msgs" aria-label={t("machines.chat.messages")}>
            {chat.messages.map((message) => (
              <div key={message.id}>
                <Message message={message} now={now} />
                {message.pictures?.map((p) => <Picture key={p.index} remote={remote} message={message.id} index={p.index} name={p.name} />)}
              </div>
            ))}
            {chat.messages.some((m) => /https?:\/\//i.test(m.text)) && <p className="help">{t("machines.chat.linksNote")}</p>}
          </section>
        )}
        {chat && chat.chat.startsWith("agent:") && <MachinePreviewPanel key={`preview:${chat.chat}`} remote={remote} />}
        {chat && chat.chat.startsWith("agent:") && <MachineFilesPanel key={`files:${chat.chat}`} remote={remote} files={open?.files} chat={chat.chat} machine={machine || t("machines.aMachine")} note={(n) => <Note note={n} />} />}
        {chat && chat.chat.startsWith("agent:") && <MachineEditorPanel key={`editor:${chat.chat}`} remote={remote} name={machine} chat={chat.chat} />}
        {/* The person's unsaved edits stay after the greyed view's clear, Back and another chat (item 278i). */}
        <MachineDrafts remote={remote} drafts={view.drafts ?? []} machine={machine || t("machines.aMachine")} shown={chat && open?.files?.file?.hash && remote.may("file_save") ? { chat: chat.chat, path: open.files.file.path } : null} />
        {chat && chat.chat.startsWith("agent:") && <SendBox key={chat.chat} remote={remote} />}
        <OperationNote remote={remote} />
        {chat && open && chat.state !== "done" && live && remote.may("stop") && (
          <div className="mcs-acts">
            {open.stopNote && <Note note={open.stopNote} />}
            <button type="button" className="btn" disabled={open.stopping} aria-busy={open.stopping || undefined} onClick={() => void remote.stop()} data-testid="machine-stop">
              {t(open.stopping ? "machines.chat.stopping" : "machines.chat.stop")}
            </button>
          </div>
        )}
        {chat && open && chat.state === "done" && open.stopNote && <Note note={open.stopNote} />}
      </div>
    </section>
  );
}

/** The sheet over the main column while a row's chat is open. Opening it asks the machine for the chat; closing it lets the
 *  client's view of it go. Escape closes it. */
export function MachineChatSheet() {
  const open = useOpenMachineChat();
  const machines = useMachines();
  const remote = open ? (machines?.entries.find((e) => e.id === open.host)?.remote ?? null) : null;
  // Read as strings so the effect starts again only when the chat or its machine changes, not for each new `open` object.
  const host = open?.host;
  const chat = open?.chat;
  useEffect(() => {
    if (chat === undefined || !remote) return;
    void remote.openChat(chat);
    return () => remote.closeChat();
  }, [host, chat, remote]);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) closeMachineChat();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [open]);
  if (!open || !remote) return null;
  const view = remote.view;
  const name = view.phase === "paired" ? (view.machine?.status.name ?? "") : "";
  return <MachineChatView key={open.host} remote={remote} machine={name} onClose={closeMachineChat} />;
}
