// The ask cards a Mac's chat shows (item 335b moved them here from apps/web/src/app/mac/MacTab.tsx, which imports them back):
// an approval with Allow once and No, a question answered by choosing or typing, an ask that is settled, the command in its
// mono block and the note an answer leaves. Each answers only through the `MacRemote` it is handed, which the Mac settles
// through approval-core, so nothing here decides anything itself; the web's Your Mac tab and the phone's frame draw the same
// cards. Motion is the kit's own and only on what changes: an ask rises in once and stays still, and the answer's outcome
// settles in (`rise`, `pop`, packages/ui-kit/app.css). Reduced motion stops both.
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { ApprovalAsk, AskNote, AskState, AskView, MacRemote, QuestionAsk } from "@manut/machine-client";
import { CheckIcon, OWNER_CARD as CARD, OWNER_TAP as TAP, OWNER_TOUCH as TOUCH, Pulse } from "@manut/ui-kit";
import "./command.css";
import type { MacStrings } from "../strings/mac";

const SOFT: CSSProperties = { margin: 0, padding: "12px 14px", borderRadius: "var(--rad)", background: "var(--soft)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" };
/// A command, as the Mac's card shows it: whole, its line breaks kept, in the mono block, scrolling inside its own box once
/// it is taller than half the screen, so the answer buttons stay near and nothing of it is cut (item 117).
const COMMAND: CSSProperties = { ...SOFT, fontFamily: "var(--aui-font-mono)", fontSize: 13, maxHeight: "50vh", overflowY: "auto", overscrollBehavior: "contain" };

/// A command in its mono block, whole. While more of it is below the fold, its lower edge fades (command.css `.mac-cmd.more`),
/// as the Mac's card does, so the box reads as one that scrolls; the fade is gone once it is scrolled to its end.
export function CommandBox({ text, testId }: { text: string; testId?: string }) {
  const ref = useRef<HTMLPreElement>(null);
  const [more, setMore] = useState(false);
  const measure = (el: HTMLElement) => setMore(el.scrollTop + el.clientHeight < el.scrollHeight - 1);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure(el);
    const seen = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => measure(el));
    seen?.observe(el);
    return () => seen?.disconnect();
  }, [text]);
  return (
    <pre ref={ref} className={more ? "mac-cmd more" : "mac-cmd"} data-testid={testId} style={COMMAND} tabIndex={0} onScroll={(e) => measure(e.currentTarget)}>
      {text}
    </pre>
  );
}

/// The words an approval's card leads with (item 309c): "Start working on this plan?" for a plan, else the Mac card's plain
/// sentence in the phone's words when the Mac sent one, else the Mac's title as it came, as before the Mac sent sentences.
export function approvalWords(m: MacStrings, ask: ApprovalAsk): string {
  if (ask.plan) return m.startPlan;
  const p = ask.plain;
  if (!p) return ask.title || m.approvalNeeded;
  const w = m.plain;
  switch (p.says) {
    case "change":
    case "delete":
    case "read":
      return w[p.says](p.file);
    case "changeN":
    case "deleteN":
    case "readN":
      return w[p.says](p.n);
    case "tool":
      return w.tool(p.tool);
    default:
      return w[p.says];
  }
}

/// The names a plain sentence shows under it, each whole and one to a line, as the Mac's card shows them above its buttons:
/// the file names the raw title carried that the sentence itself cannot hold.
export function PlainFiles({ ask }: { ask: ApprovalAsk }) {
  const files = ask.plan ? [] : (ask.plain?.files ?? []);
  return files.length ? (
    <ul style={{ ...SOFT, listStyle: "none", fontFamily: "var(--aui-font-mono)", fontSize: 13 }} data-testid="mac-plain-files">
      {files.map((f, i) => (
        <li key={i}>{f}</li>
      ))}
    </ul>
  ) : null;
}

const NOTE_TONE: Readonly<Record<AskNote, "ok" | "info" | "warn" | "err">> = {
  allowed: "ok",
  declined: "info",
  answered: "ok",
  stopped: "info",
  confirm: "warn",
  passkey_failed: "err",
  changed: "warn",
  closed: "info",
  gone: "info",
  not_offered: "warn",
  needs_update: "warn",
  busy: "warn",
  late: "warn",
  not_taken: "err",
  no_turn: "info",
  passkey_refused: "err",
  forgotten: "err",
  level: "warn",
  no_answer: "warn",
  uncertain: "warn",
  in_use: "warn",
  already_open: "warn",
  one_preview: "warn",
  too_long: "warn",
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

export function NoteBanner({ m, note }: { m: MacStrings; note: AskNote }) {
  const tone = NOTE_TONE[note];
  return (
    <div className={`banner ${tone} pop`} role={tone === "warn" || tone === "err" ? "alert" : "status"}>
      {tone === "ok" && <CheckIcon />}
      <span className="grow">{m.notes[note]}</span>
    </div>
  );
}

function AskFrom({ m, from }: { m: MacStrings; from: string | undefined }) {
  return from ? (
    <span className="mut" style={{ fontSize: 13, overflowWrap: "anywhere" }}>
      {m.askedBy(from)}
    </span>
  ) : null;
}

/// An approval, as the Mac's card shows it: who asks, the title (or "Start working on this plan?"), the whole command,
/// the plan and the folder. Allow once and No only, and only while the Mac is connected. A command too long for a phone
/// shows its start and says only the Mac can allow it; No stays. One the Mac keeps because it may hold a key says so, and
/// only No stays (item 121).
export function ApprovalCard({ m, ask, state, live, waiting, remote }: { m: MacStrings; ask: ApprovalAsk; state: AskState | null; live: boolean; waiting: boolean; remote: MacRemote }) {
  const titleId = `mac-ask-${ask.id}`;
  const busy = state?.busy ?? null;
  const offersOnce = ask.offers.includes("once") && remote.may("allow");
  const offersNo = ask.offers.includes("deny") && remote.may("reply", { no: true });
  const answerable = live && !ask.needsUpdate && (offersOnce || offersNo);
  const settled = state?.note === "allowed" || state?.note === "declined";
  return (
    <article className="box rise" style={CARD} aria-labelledby={titleId} data-ask={ask.id}>
      <AskFrom m={m} from={ask.from} />
      <p className="big" id={titleId}>
        {approvalWords(m, ask)}
      </p>
      <PlainFiles ask={ask} />
      {ask.command && <CommandBox text={ask.command} testId="mac-command" />}
      {ask.long && (
        <p className="hint" style={{ margin: 0 }} data-testid="mac-command-long">
          {m.tooLongHere}
        </p>
      )}
      {ask.keyed && (
        <p className="hint" style={{ margin: 0 }} data-testid="mac-command-keyed">
          {m.keyedHere}
        </p>
      )}
      {ask.hidden && (
        <p className="hint" style={{ margin: 0 }} data-testid="mac-command-hidden">
          {m.hiddenHere}
        </p>
      )}
      {ask.plan && <p style={SOFT}>{ask.plan}</p>}
      {ask.cwd && (
        <p className="hint" style={{ margin: 0, overflowWrap: "anywhere" }}>
          {m.inCwd(ask.cwd)}
        </p>
      )}
      {state?.note && <NoteBanner m={m} note={state.note} />}
      {state?.confirm && live ? (
        <div>
          <button type="button" className="btn dark" style={TAP} onClick={() => state.confirm?.()}>
            {m.confirm}
          </button>
        </div>
      ) : answerable && !settled ? (
        <div className="chips">
          {offersOnce && (
            <button
              type="button"
              className="btn dark"
              style={TOUCH}
              disabled={busy !== null}
              aria-busy={busy === "allow" || undefined}
              onClick={() => void remote.allowOnce(ask.id)}
            >
              {busy === "allow" ? (
                <>
                  <Pulse />
                  {m.allowing}
                </>
              ) : (
                m.allowOnce
              )}
            </button>
          )}
          {offersNo && (
            <button type="button" className="btn" style={TOUCH} disabled={busy !== null} aria-busy={busy === "no" || undefined} onClick={() => void remote.no(ask.id)}>
              {busy === "no" ? (
                <>
                  <Pulse />
                  {m.sayingNo}
                </>
              ) : (
                m.no
              )}
            </button>
          )}
        </div>
      ) : !settled ? (
        <p className="hint" style={{ margin: 0 }}>
          {live ? m.onlyOnMac : waiting ? m.askWaiting : m.answerWhenBack}
        </p>
      ) : null}
    </article>
  );
}

/// What the Mac reads back for a question (apps/desktop/src/chat/cards/answers.ts `answerOf`): the choice or the typed
/// text, a JSON list of choices for one that takes several, or null when skipped.
export function answerOf(chosen: readonly string[], other: string, multi: boolean): string | null {
  const typed = other.trim();
  if (multi) {
    const all = [...chosen, ...(typed ? [typed] : [])];
    return all.length ? JSON.stringify(all) : null;
  }
  return typed || chosen[0] || null;
}

type Pick = { chosen: string[]; other: string };

function Choices({
  idBase,
  question,
  hideQuestion = false,
  choices,
  multi,
  pick,
  disabled,
  onChange,
  m,
}: {
  idBase: string;
  question: string;
  /// The question is already the card's title: said to a screen reader only.
  hideQuestion?: boolean;
  choices: readonly string[];
  multi: boolean;
  pick: Pick;
  disabled: boolean;
  onChange: (pick: Pick) => void;
  m: MacStrings;
}) {
  return (
    <fieldset style={{ margin: 0, padding: 0, border: 0, display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
      <legend className={hideQuestion ? "vh" : "lab"} style={{ padding: 0, marginBottom: 4, overflowWrap: "anywhere" }}>
        {question}
      </legend>
      {choices.map((choice) => {
        const on = pick.chosen.includes(choice);
        return (
          <button
            key={choice}
            type="button"
            className="pick"
            aria-pressed={on}
            disabled={disabled}
            style={{ textAlign: "left", overflowWrap: "anywhere" }}
            onClick={() => onChange({ ...pick, chosen: multi ? (on ? pick.chosen.filter((c) => c !== choice) : [...pick.chosen, choice]) : on ? [] : [choice] })}
          >
            {/* The kit's row: the choice, then its mark at the end (packages/ui-kit/app.css, .pick and .dot). */}
            <span>{choice}</span>
            <span className="dot" aria-hidden="true">
              <CheckIcon />
            </span>
          </button>
        );
      })}
      <div className="field">
        <label htmlFor={`${idBase}-other`}>{choices.length > 0 ? m.otherLabel : m.answerLabel}</label>
        <input id={`${idBase}-other`} className="input" type="text" value={pick.other} disabled={disabled} onChange={(e) => onChange({ ...pick, other: e.target.value })} />
      </div>
    </fieldset>
  );
}

/// A question, or an interview of several, answered by choosing or typing. Nothing goes until Send is pressed.
export function QuestionCard({ m, ask, state, live: connected, waiting, remote }: { m: MacStrings; ask: QuestionAsk; state: AskState | null; live: boolean; waiting: boolean; remote: MacRemote }) {
  const live = connected && remote.may("reply");
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [unready, setUnready] = useState(false);
  const titleId = `mac-ask-${ask.id}`;
  const busy = state?.busy === "answer";
  const settled = state?.note === "answered";
  const interview = ask.questions ?? null;
  const pickOf = (id: string): Pick => picks[id] ?? { chosen: [], other: "" };
  const set = (id: string, pick: Pick) => {
    setUnready(false);
    setPicks((all) => ({ ...all, [id]: pick }));
  };
  const single = answerOf(pickOf("").chosen, pickOf("").other, !!ask.multi);
  const answers = interview ? Object.fromEntries(interview.map((q) => [q.id, answerOf(pickOf(q.id).chosen, pickOf(q.id).other, !!q.multi)])) : null;
  const ready = interview ? Object.values(answers!).some((a) => a !== null) : single !== null;
  const send = () => {
    if (interview && answers) void remote.answer(ask.id, answers);
    else if (single !== null) void remote.answer(ask.id, single);
  };
  return (
    <article className="box rise" style={CARD} aria-labelledby={titleId} data-ask={ask.id}>
      <AskFrom m={m} from={ask.from} />
      <p className="big" id={titleId} style={{ overflowWrap: "anywhere" }}>
        {ask.question}
      </p>
      {state?.note && <NoteBanner m={m} note={state.note} />}
      {state?.confirm && live ? (
        <div>
          {/* The passkey prompt opens inside this tap, as Safari requires. */}
          <button type="button" className="btn dark" style={TAP} onClick={() => state.confirm?.()}>
            {m.confirm}
          </button>
        </div>
      ) : live && !settled ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setUnready(!ready);
            if (ready && !busy) send();
          }}
          style={{ display: "flex", flexDirection: "column", gap: 12 }}
        >
          {interview ? (
            <>
              {interview.map((q) => (
                <Choices key={q.id} idBase={`${titleId}-${q.id}`} question={q.question} choices={q.choices ?? []} multi={!!q.multi} pick={pickOf(q.id)} disabled={busy} onChange={(p) => set(q.id, p)} m={m} />
              ))}
              <p className="hint" style={{ margin: 0 }}>
                {m.skipHint}
              </p>
            </>
          ) : (
            <Choices idBase={titleId} question={ask.question} hideQuestion choices={ask.choices ?? []} multi={!!ask.multi} pick={pickOf("")} disabled={busy} onChange={(p) => set("", p)} m={m} />
          )}
          {unready && (
            <p className="help err" role="alert" style={{ margin: 0 }}>
              {m.answerFirst}
            </p>
          )}
          <div>
            <button type="submit" className="btn dark" style={{ ...TAP, width: "100%" }} disabled={busy} aria-busy={busy || undefined}>
              {busy ? (
                <>
                  <Pulse />
                  {m.sending}
                </>
              ) : (
                m.sendAnswer
              )}
            </button>
          </div>
        </form>
      ) : !settled ? (
        <p className="hint" style={{ margin: 0 }}>
          {waiting ? m.askWaiting : m.answerWhenBack}
        </p>
      ) : null}
    </article>
  );
}

export function SettledAsk({ m, ask, note }: { m: MacStrings; ask: AskView; note: AskNote | null }) {
  const words = ask.kind === "approval" ? approvalWords(m, ask) : ask.question;
  return (
    <li className="box" style={{ padding: "10px 12px", display: "flex", flexDirection: "column", gap: 6 }} data-ask={ask.id}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        {ask.outcome && <span className={`tag${ask.outcome === "allowed" || ask.outcome === "answered" ? " ok" : ""}`}>{m.outcomes[ask.outcome]}</span>}
        <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{words}</span>
      </div>
      {ask.kind === "approval" && <PlainFiles ask={ask} />}
      {ask.kind === "approval" && ask.command && <CommandBox text={ask.command} />}
      {note && note !== "allowed" && note !== "declined" && note !== "answered" && <NoteBanner m={m} note={note} />}
    </li>
  );
}
