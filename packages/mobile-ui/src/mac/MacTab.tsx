import { useEffect, useId, useRef, useState, type CSSProperties, type FormEvent } from "react";
import {
  type ChatRow,
  type ChatState,
  type MacBackend,
  type Machines,
  type MacRemote,
  type MacView,
  type MessageView,
  type OpenChat,
} from "@manut/machine-client";
import { BrokenLinkIcon, CheckIcon, CloudOffIcon, Loading, Notice, QrIcon, OWNER_CARD as CARD, OWNER_TAP as TAP, OWNER_TOUCH as TOUCH, Pulse } from "@manut/ui-kit";
import { whenText } from "@manut/format";
import { answerOf, ApprovalCard, CommandBox, NoteBanner, QuestionCard, SettledAsk } from "../asks/AskCards";
import type { AppStrings } from "../strings/app";
import type { MacStrings } from "../strings/mac";
import { MachineActions, NewThread, OperationNote, Picture, SendMessage } from "./MachineWork";
import { Notify } from "./Notify";
import { useMachines } from "./useMachines";
import { MachineTelemetry, MachineManagement, UpdateAll } from "./Management";
import { MachinePreviewPanel } from "./Preview";
import { MachineTerminalPanel } from "./Terminal";
import { MachineSimulatorsPanel } from "./Simulators";
import { MachineEditorPanel } from "./Editor";
import { MachineMovePanel } from "./MoveProject";
import { MachineDrafts, MachineFilesPanel } from "./Files";
import "./machines.css";
import type { PracticeBackend } from "./practice";
import { browserScanner, type Scanner } from "./scan";
import type { MacChatTarget, OpenedLink } from "./opened";

// The ask cards, the command box, the notifications switch and the one list of Macs are shared with the iPhone app's frame
// and live beside this file (item 335b). They keep their names here, for what imports them from this file.
export { answerOf, ApprovalCard, CommandBox, NoteBanner, Notify, QuestionCard, SettledAsk, useMachines };

/// The Your Mac tab (docs/remote-access.md, "What a person does", steps 3 to 5): pair this phone with the person's Mac
/// by its code and the four digits, then watch the Mac's chats and answer their asks. It is drawn from `MacRemote`'s
/// state alone, and offers exactly four answers: Allow once (with the passkey), No, an answer to a question, and Stop. An
/// ask shows every word the Mac's card shows, whole. Nothing of a chat is kept, put in the address or sent anywhere but
/// to the Mac; a link in a reply is plain text and never opens from here.
///
/// Motion is the kit's own and only on what changes: an ask rises in once and stays still, and the answer's outcome
/// settles in (`rise`, `pop`, packages/ui-kit/app.css). Reduced motion stops both.

const H1: CSSProperties = { margin: 0, fontSize: 24, fontWeight: 600, letterSpacing: "-.03em" };
const H2: CSSProperties = { margin: 0, fontSize: 17, fontWeight: 600 };

/// Redraws the tab when a list it was handed changes, as `useMachines` does for the one it makes.
function useWatched(machines: Machines | null): void {
  const [, redraw] = useState(0);
  useEffect(() => machines?.subscribe(() => redraw((n) => n + 1)), [machines]);
}
/// `machines`, when given, is a list someone else made and keeps (the iPhone app's, item 330): the tab draws from it and
/// leaves its life to its maker, so no second session to a Mac is opened. Without it the tab makes its own from `backend`.
/// `chats` is whether a paired Mac shows its chats here; the iPhone app's More page, which has the chats in its own drawer,
/// leaves them out so there is one place to read a chat. It is on everywhere else.
export function MacTab({ s, backend, machines: given = null, chats = true, practice = null, opened = null, target = null, scanner, now = Date.now }: {
  s: AppStrings; backend: MacBackend; machines?: Machines | null; chats?: boolean; practice?: PracticeBackend | null; opened?: OpenedLink | null; target?: MacChatTarget | null; scanner?: Scanner; now?: () => number;
}) {
  const own = useMachines(given ? null : backend), m = s.mac;
  useWatched(given);
  const machines = given ?? own;
  const [newThread, setNewThread] = useState(false), [revokeAll, setRevokeAll] = useState(false), [revokeAsked, setRevokeAsked] = useState<{ asked: number; missed: number } | null>(null);
  // A pairing link the page was opened with, while machines are already paired, starts that pairing beside them: the code
  // form then shows it. With no machine paired the tab already opens on the code form.
  const ready = machines?.ready === true, taken = useRef<OpenedLink | null>(null);
  useEffect(() => {
    if (!machines || !ready || !opened || taken.current === opened) return;
    taken.current = opened;
    if (machines.entries.length > 0) { setNewThread(false); machines.pairAnother(); }
  }, [machines, ready, opened]);
  // A chat chosen elsewhere (e.g. Search on `/app/`): select its Mac as soon as the list is ready, then open the chat once
  // that Mac's session finishes loading as paired. If the user manually switches machines before it pairs, leave their choice.
  const targetEntry = target ? (machines?.entries.find((e) => e.id === target.host) ?? null) : null;
  const targetPhase = targetEntry?.remote.view.phase ?? null;
  const selectedTarget = useRef<MacChatTarget | null>(null);
  const takenTarget = useRef<MacChatTarget | null>(null);
  useEffect(() => {
    if (!machines || !ready || !chats || !target || takenTarget.current === target) return;
    if (!targetEntry) {
      takenTarget.current = target;
      return;
    }
    if (selectedTarget.current !== target) {
      selectedTarget.current = target;
      setNewThread(false);
      machines.select(target.host);
    }
    if (targetPhase === "paired") {
      takenTarget.current = target;
      if (machines.selected !== target.host) return;
      void targetEntry.remote.openChat(target.chat);
    } else if (targetPhase === "unpaired" || targetPhase === "unavailable") {
      takenTarget.current = target;
    }
  }, [machines, ready, chats, target, targetEntry, targetPhase]);
  if (!machines?.ready) return <Loading label={m.checking} />;
  const remote = machines.current;
  const view = remote?.view;
  const entries = machines.entries;
  const canStart = entries.some((e) => e.remote.may("start"));
  return <>
    <h1 style={H1}>{m.title}</h1>
    {machines.failed && <p role="alert">{m.loadFailed}</p>}
    {entries.length > 0 && <div className="chips">
      <button type="button" className="btn" style={TAP} onClick={() => { setNewThread(false); machines.pairAnother(); }}>{m.pairMachine}</button>
      {canStart && <button type="button" className="btn dark" style={TAP} onClick={() => setNewThread(true)}>{m.newThread}</button>}
      {entries.some((e) => e.remote.may("revoke", {}, true)) && <button type="button" className="btn" style={TAP} onClick={() => setRevokeAll(!revokeAll)}>{m.revokeEverywhere}</button>}
    </div>}
    {entries.length > 0 && <UpdateAll m={m} machines={machines} />}
    {revokeAll && <section className="box" style={CARD}><p style={{ margin: 0 }}>{m.revokeEverywhereBody}</p><div><button type="button" className="btn" style={TAP} onClick={() => {
      // One revoke of this browser's own record to each machine that is reachable now, which needs no passkey (108c). A
      // machine that closes the session as it removes this browser answers nothing, so the words say who was asked.
      const asked = entries.filter((e) => e.remote.deviceId && e.remote.may("revoke", {}, true));
      setRevokeAll(false);
      setRevokeAsked({ asked: asked.length, missed: entries.length - asked.length });
      for (const e of asked) void e.remote.revoke(e.remote.deviceId!);
    }}>{m.revokeEverywhereConfirm}</button></div></section>}
    {revokeAsked && <p role="status" style={{ margin: 0 }}>{m.revokeEverywhereAsked(revokeAsked.asked, revokeAsked.missed)}</p>}
    <div className={entries.length ? "machines-layout" : ""}>
      {entries.length > 0 && <aside aria-label={m.machineList} className="machines-list"><ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
        {entries.map((e, i) => {
          const v = e.remote.view, paired = v.phase === "paired" ? v : null;
          const status = paired?.machine?.status;
          const seen = paired?.confirmedAt;
          return <li className="box" key={e.id} style={{ padding: 8 }}>
            <button type="button" className="rowl machine-row" style={{ width: "100%", textAlign: "left" }} aria-pressed={machines.selected === e.id} onClick={() => { setNewThread(false); machines.select(e.id); }}>
              <strong>{status?.name ?? m.machineNumber(i + 1)}</strong>
              <span className="hint" style={{ margin: 0 }}>{paired?.link === "live" ? m.online : paired?.link === "connecting" && paired.down === null ? m.rowConnecting : seen ? m.lastSeen(whenText(s, new Date(seen).toISOString(), now())) : m.notSeen}</span>
              {paired && !paired.cleared && (status || paired.chats) && <span className="hint" style={{ margin: 0 }}>{m.machineLoad(status?.working ?? paired.chats?.filter((c) => c.state === "working").length ?? 0, status?.waiting ?? 0, paired.chats?.filter((c) => c.state === "needs_you").length ?? 0)}</span>}
            </button>
            {paired?.machine && <MachineTelemetry m={m} info={paired.machine} lastSeen={paired.confirmedAt} live={paired.link === "live"} road={paired.road === "local" ? null : paired.road ?? null} />}
            <MachineManagement m={m} remote={e.remote} machines={machines} id={e.id} />
            {(machines.selected !== e.id || newThread) && paired && <MachineActions m={m} remote={e.remote} forget={<Forget m={m} remote={e.remote} forgetting={paired.forgetting} />} />}
          </li>;
        })}
      </ul></aside>}
      <div className="machine-content">
        {newThread ? <NewThread m={m} machines={machines} close={() => setNewThread(false)} />
          : remote && view ? <SingleMachine key={machines.selected ?? "pairing"} s={s} machines={machines} machineId={machines.selected ?? remote.hostId} remote={remote} view={view} chats={chats} practice={practice} opened={opened} {...(scanner ? { scanner } : {})} now={now} />
          : entries.length > 0 ? <p className="hint" style={{ margin: 0 }}>{m.chooseMachine}</p> : null}
      </div>
    </div>
    {entries.length > 0 && !newThread && !(view?.phase === "paired" && view.open) && <Notify m={m} notify={machines.notify} remote={machines} />}
  </>;
}
function SingleMachine({ s, machines, machineId, remote, view, chats, practice, opened, scanner, now }: {
  s: AppStrings; machines: Machines; machineId: string | null; remote: MacRemote; view: MacView; chats: boolean; practice: PracticeBackend | null; opened: OpenedLink | null; scanner?: Scanner; now: () => number;
}) {
  const m = s.mac;
  const [moveActive, setMoveActive] = useState(false);
  if (view.phase === "checking") return <Loading label={m.checking} />;
  switch (view.phase) {
    case "unavailable": return <><Notice icon={<CloudOffIcon />} title={m.unavailableTitle} body={m.unavailableBody} /><div className="chips"><Forget m={m} remote={remote} forgetting={false} /></div></>;
    case "unpaired": return <>
      {practice && <p className="banner info" role="note">{m.practice}</p>}
      {view.failed ? <section className="box" style={CARD}><h2>{m.failedTitle}</h2><p role="alert">{m.failed[view.failed]}</p><button type="button" className="btn" style={TAP} onClick={() => remote.again()}>{m.startAgain}</button></section>
        : <CodeForm m={m} remote={remote} opened={opened} {...(scanner ? { scanner } : {})} />}
    </>;
    case "pairing": return <PairingCard m={m} step={view.step} practice={practice} />;
    case "paired": {
      const machineName = view.machine?.status.name ?? m.machine;
      // Suppress OperationNote only while MachineMovePanel is mounted and owns the source machine's `move_out` passkey open.
      const moveOwnsNote = !(chats && view.open) && Boolean(machineId) && moveActive;
      return <>
        <Paired s={s} view={view} remote={remote} chats={chats} now={now} />
        <MachineTerminalPanel m={m} remote={remote} name={machineName} />
        <MachineSimulatorsPanel m={m} remote={remote} />
        {/* Listed-project opening (item 278p) sits on the machine overview above OperationNote; an open chat shows its own lane card when it is a coding chat, never two editor cards at once. */}
        {!(chats && view.open) && <MachineEditorPanel m={m} remote={remote} name={machineName} />}
        {/* Project copy to another paired machine (item 108i) stays on the machine overview and renders only when both ends hold Work and serve moves. */}
        {!(chats && view.open) && machineId && <MachineMovePanel m={m} locale={s.locale} machines={machines} machineId={machineId} remote={remote} name={machineName} onActiveChange={setMoveActive} />}
        {!moveOwnsNote && <OperationNote m={m} operation={view.operation} />}
        <MachineActions m={m} remote={remote} forget={<Forget m={m} remote={remote} forgetting={view.forgetting} />} />
      </>;
    }
  }
}

/// Scan, or paste the link; or, for a link the page was opened with outside the installed app, why it paired nothing.
function CodeForm({ m, remote, opened, scanner: given }: { m: MacStrings; remote: MacRemote; opened: OpenedLink | null; scanner?: Scanner }) {
  const [text, setText] = useState(() => (opened?.installed ? opened.link : ""));
  const [scanner, setScanner] = useState<Scanner | null>(given ?? null);
  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [empty, setEmpty] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const stop = useRef<AbortController | null>(null);

  useEffect(() => {
    if (given) return;
    let live = true;
    void browserScanner().then((found) => live && setScanner(found));
    return () => {
      live = false;
    };
  }, [given]);
  // The camera stops when the tab goes away.
  useEffect(() => () => stop.current?.abort(), []);

  if (opened && !opened.installed) {
    return (
      <section className="box" style={CARD} aria-labelledby="mac-outside-title">
        <h2 id="mac-outside-title" style={H2}>
          {m.outsideTitle}
        </h2>
        <p style={{ margin: 0 }}>{m.outsideBody}</p>
        <div>
          <button
            type="button"
            className="btn dark"
            style={TAP}
            onClick={() => void navigator.clipboard?.writeText(opened.link).then(() => setCopied(true), () => undefined)}
          >
            {m.copyLink}
          </button>
        </div>
        {copied && (
          <p className="help" role="status" style={{ margin: 0 }}>
            {m.copied}
          </p>
        )}
      </section>
    );
  }

  const scan = async () => {
    if (!scanner?.available || scanning || !video.current) return;
    setScanNote(null);
    setScanning(true);
    const controller = new AbortController();
    stop.current = controller;
    const read = await scanner.scan(video.current, controller.signal);
    stop.current = null;
    setScanning(false);
    if (read === "refused") return setScanNote(m.cameraRefused);
    // The phone's reader has already had the link read and refused; the browser's is judged by the check below.
    if (read === "unreadable") return setScanNote(m.scanNotCode);
    if (read === null) return;
    if (!/#pair=|^[A-Za-z0-9_-]{100,}$/.test(read.trim())) return setScanNote(m.scanNotCode);
    void remote.pair(read);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setEmpty(!text.trim());
    if (text.trim()) void remote.pair(text);
  };
  const canScan = scanner?.available === true;
  return (
    <section className="box" style={CARD} aria-labelledby="mac-scan-title">
      <h2 id="mac-scan-title" style={H2}>
        {m.scanTitle}
      </h2>
      <p className="hint" style={{ margin: 0 }}>
        {m.scanBody}
      </p>
      {/* The camera's picture, only while scanning. */}
      <video ref={video} playsInline muted aria-hidden="true" style={{ display: scanning ? "block" : "none", width: "100%", borderRadius: "var(--rad)", background: "var(--soft)" }} />
      {canScan && (
        <div>
          {scanning ? (
            <button type="button" className="btn" style={TAP} onClick={() => stop.current?.abort()}>
              {m.cancelScan}
            </button>
          ) : (
            <button type="button" className="btn dark" style={TAP} onClick={() => void scan()}>
              <QrIcon />
              {m.scan}
            </button>
          )}
        </div>
      )}
      {scanning && (
        <p className="help" role="status" style={{ margin: 0 }}>
          {m.scanning}
        </p>
      )}
      {scanner && !canScan && (
        <p className="hint" style={{ margin: 0 }}>
          {m.noScanner}
        </p>
      )}
      {scanNote && (
        <p className="help err" role="alert" style={{ margin: 0 }}>
          {scanNote}
        </p>
      )}
      <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="field">
          <label htmlFor="mac-link">{m.pasteLabel}</label>
          <input
            id="mac-link"
            className="input"
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setEmpty(false);
            }}
            aria-invalid={empty || undefined}
            aria-describedby="mac-link-help"
          />
          {empty ? (
            <span id="mac-link-help" className="help err" role="alert">
              {m.pasteFirst}
            </span>
          ) : (
            <span id="mac-link-help" className="help">
              {m.pasteHelp}
            </span>
          )}
        </div>
        <div>
          <button type="submit" className={canScan ? "btn" : "btn dark"} style={TAP}>
            {m.pair}
          </button>
        </div>
      </form>
    </section>
  );
}

function PairingCard({ m, step, practice }: { m: MacStrings; step: Extract<MacView, { phase: "pairing" }>["step"]; practice: PracticeBackend | null }) {
  switch (step.step) {
    case "connecting":
    case "finishing":
      return (
        <section className="box" style={{ ...CARD, flexDirection: "row", alignItems: "center" }} role="status">
          <Pulse />
          <span>{step.step === "connecting" ? m.connecting : m.finishing}</span>
        </section>
      );
    case "digits":
      return (
        <>
          <section className="box" style={CARD} aria-labelledby="mac-digits-title">
            <h2 id="mac-digits-title" style={H2}>
              {m.digitsTitle}
            </h2>
            <p
              role="img"
              aria-label={m.digitsSpoken(step.digits)}
              data-testid="mac-digits"
              style={{ margin: 0, display: "flex", gap: 16, fontSize: 44, lineHeight: 1.05, fontWeight: 600, fontVariantNumeric: "tabular-nums" }}
            >
              {step.digits.split("").map((digit, i) => (
                <span key={i} aria-hidden="true">
                  {digit}
                </span>
              ))}
            </p>
            <p className="hint" style={{ margin: 0 }}>
              {m.digitsBody}
            </p>
            <p className="mut" role="status" style={{ margin: 0, display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
              <Pulse />
              {m.waitingForMac}
            </p>
          </section>
          {practice && (
            <div className="banner info" role="note">
              <span className="grow">{m.practiceDigits}</span>
              <button type="button" className="btn" style={TAP} onClick={() => practice.typeDigits()}>
                {m.practiceTypeDigits}
              </button>
            </div>
          )}
        </>
      );
    case "passkey":
      return (
        <section className="box" style={CARD} aria-labelledby="mac-passkey-title">
          <h2 id="mac-passkey-title" style={H2}>
            {m.passkeyTitle}
          </h2>
          <p style={{ margin: 0 }}>{m.passkeyBody}</p>
          {step.cancelled && (
            <div className="banner warn" role="alert">
              <span className="grow">{m.passkeyClosed}</span>
            </div>
          )}
          <div>
            {/* The prompt opens inside this tap, as Safari requires. */}
            <button type="button" className="btn dark" style={TAP} onClick={() => step.make()}>
              {m.makePasskey}
            </button>
          </div>
        </section>
      );
  }
}

function Paired({ s, view, remote, chats, now }: { s: AppStrings; view: Extract<MacView, { phase: "paired" }>; remote: MacRemote; chats: boolean; now: () => number }) {
  const m = s.mac;
  const live = view.link === "live";
  const when = (ms: number) => whenText(s, new Date(ms).toISOString(), now());
  const shown = view.open !== null || view.chats !== null;
  const greyed = !live && shown && !view.cleared;
  // What the tab shows is as of the last word the machine said, except a chat kept from before and shown while the link is down:
  // that one is as of when the machine last answered for it (item 278c).
  const asOf = view.open?.loaded ? (view.open.asOf ?? view.confirmedAt) : view.confirmedAt;
  const status = live ? (
    <span className="tag ok" style={{ alignSelf: "flex-start" }}>
      {m.live}
    </span>
  ) : view.link === "connecting" && view.down === null ? (
    <p className="mut" role="status" style={{ margin: 0, display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
      <Pulse />
      {m.reaching}
    </p>
  ) : view.forgotten ? null : (
    <div className="banner warn" role="status">
      <CloudOffIcon />
      <span className="grow">
        {m.down(view.down ?? "lost", null)}
        {greyed && asOf !== null ? ` ${m.greyed(when(asOf))}` : ""}
      </span>
    </div>
  );

  if (view.forgotten) {
    return (
      <>
        <Notice icon={<BrokenLinkIcon />} title={m.forgottenTitle} body={m.forgottenBody} />
      </>
    );
  }
  // A page that keeps its chats elsewhere shows only how the Mac is (live, reaching, or why not).
  if (!chats) return <>{status}</>;
  if (view.open) {
    return (
      <div data-greyed={greyed || undefined} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div>
          <button type="button" className="btn" style={TAP} onClick={() => remote.closeChat()}>
            {m.allChats}
          </button>
        </div>
        {status}
        <ChatScreen s={s} open={view.open} live={live} greyed={greyed} remote={remote} now={now} />
      </div>
    );
  }
  return (
    <>
      {status}
      {view.chatGone && (
        <div className="banner warn" role="status" data-testid="mac-chat-gone">
          <span className="grow">{m.chatGone}</span>
        </div>
      )}
      {view.cleared ? (
        <Notice icon={<CloudOffIcon />} title={m.clearedTitle} body={m.clearedBody} />
      ) : view.chats === null ? (
        <Loading label={m.loadingChats} />
      ) : view.chats.length === 0 ? (
        <Notice icon={<CheckIcon />} title={m.noChatsTitle} body={m.noChatsBody} />
      ) : (
        <div data-greyed={greyed || undefined} style={{ display: "flex", flexDirection: "column", gap: 14, ...(greyed ? { opacity: 0.6 } : {}) }}>
          {(["needs_you", "working", "done"] as const).map((state) => (
            <ChatGroup key={state} m={m} state={state} rows={view.chats!.filter((r) => r.state === state)} remote={remote} when={when} />
          ))}
        </div>
      )}
    </>
  );
}

function ChatGroup({ m, state, rows, remote, when }: { m: MacStrings; state: ChatState; rows: ChatRow[]; remote: MacRemote; when: (ms: number) => string }) {
  if (rows.length === 0) return null;
  const id = `mac-group-${state}`;
  return (
    <section aria-labelledby={id} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <h2 id={id} className="mut" style={{ margin: 0, fontSize: 13, fontWeight: 500 }}>
        {m.states[state]}
      </h2>
      <ul className="box" style={{ margin: 0, padding: 4, listStyle: "none", display: "flex", flexDirection: "column", gap: 2 }}>
        {rows.map((row) => (
          <li key={row.chat}>
            <button
              type="button"
              className="rowl"
              data-chat={row.chat}
              style={{ width: "100%", textAlign: "left", flexDirection: "column", alignItems: "flex-start", gap: 2 }}
              onClick={() => void remote.openChat(row.chat)}
            >
              <span style={{ fontWeight: 500, overflowWrap: "anywhere" }}>{row.title}</span>
              <span className="mut" style={{ fontSize: 12.5 }}>
                {m.updated(when(row.updatedAt * 1000))}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ChatScreen({ s, open, live, greyed, remote, now }: { s: AppStrings; open: OpenChat; live: boolean; greyed: boolean; remote: MacRemote; now: () => number }) {
  const m = s.mac;
  const view = open.view;
  const waiting = view.asks.filter((a) => a.open);
  const settled = view.asks.filter((a) => !a.open);
  const hasLink = view.messages.some((msg) => /https?:\/\//i.test(msg.text));
  const when = (seconds: number) => whenText(s, new Date(seconds * 1000).toISOString(), now());
  // A chat kept from before is shown at once, and its asks have no buttons until the Mac has answered for it on this link: one may
  // have been settled there meanwhile (item 278c). `live` below is that, and not only the link being up.
  const answerable = live && open.current;
  const paired = remote.view.phase === "paired" ? remote.view : null;
  const machineName = paired?.machine?.status.name ?? m.machine;
  const drafts = paired?.drafts ?? [];
  const catchingUp = live && open.loaded && !open.current && open.asOf !== null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, ...(greyed ? { opacity: 0.6 } : {}) }}>
      <h1 style={H1}>{view.title}</h1>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span className={`tag${view.state === "working" ? " run" : view.state === "needs_you" ? " warn" : ""}`}>{m.states[view.state]}</span>
        {view.step && (
          <span className="mut" style={{ fontSize: 13, minWidth: 0, overflowWrap: "anywhere" }}>
            {m.stepNow(view.step)}
          </span>
        )}
      </div>
      {catchingUp && (
        <p className="mut" role="status" data-testid="mac-catching-up" style={{ margin: 0, display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
          <Pulse />
          {m.catchingUp(whenText(s, new Date(open.asOf).toISOString(), now()))}
        </p>
      )}
      {!open.loaded && (
        <p className="mut" role="status" data-testid="mac-chat-not-loaded" style={{ margin: 0, display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
          {live ? (
            <>
              <Pulse />
              {m.chatLoading}
            </>
          ) : (
            m.chatNotLoaded
          )}
        </p>
      )}
      {open.slow && live && (
        <p className="mut" role="status" data-testid="mac-chat-slow" style={{ margin: 0, display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
          <Pulse />
          {m.stillLoading}
        </p>
      )}
      {waiting.length > 0 && (
        <section aria-label={m.asksTitle} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {waiting.map((ask) =>
            ask.kind === "approval" ? (
              <ApprovalCard key={ask.id} m={m} ask={ask} state={open.asks.get(ask.id) ?? null} live={answerable} waiting={catchingUp} remote={remote} />
            ) : (
              <QuestionCard key={ask.id} m={m} ask={ask} state={open.asks.get(ask.id) ?? null} live={answerable} waiting={catchingUp} remote={remote} />
            ),
          )}
        </section>
      )}
      {settled.length > 0 && (
        <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 8 }}>
          {settled.map((ask) => (
            <SettledAsk key={ask.id} m={m} ask={ask} note={open.asks.get(ask.id)?.note ?? null} />
          ))}
        </ul>
      )}
      {open.loaded && (
        <section aria-labelledby="mac-messages-title" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <h2 id="mac-messages-title" className="mut" style={{ margin: 0, fontSize: 13, fontWeight: 500 }}>
            {m.messagesTitle}
          </h2>
          {view.messages.map((message) => (
            <div key={message.id}><Message m={m} message={message} when={when} />{message.pictures?.map((p) => <Picture key={p.index} m={m} remote={remote} message={message.id} index={p.index} name={p.name} />)}</div>
          ))}
          {hasLink && (
            <p className="hint" style={{ margin: 0 }}>
              {m.linksNote}
            </p>
          )}
        </section>
      )}
      {view.chat.startsWith("agent:") && <MachinePreviewPanel key={`preview:${view.chat}`} m={m} remote={remote} />}
      {view.chat.startsWith("agent:") && <MachineFilesPanel key={`files:${view.chat}`} m={m} remote={remote} files={open.files} chat={view.chat} machine={machineName} note={(n) => <NoteBanner m={m} note={n} />} />}
      {view.chat.startsWith("agent:") && <MachineEditorPanel key={`editor:${view.chat}`} m={m} remote={remote} name={machineName} chat={view.chat} />}
      <MachineDrafts m={m} remote={remote} drafts={drafts} machine={machineName} shown={open.files?.file?.hash && remote.may("file_save") ? { chat: view.chat, path: open.files.file.path } : null} />
      {view.chat.startsWith("agent:") && <SendMessage key={view.chat} m={m} remote={remote} />}
      {view.state !== "done" && live && remote.may("stop") && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {open.stopNote && <NoteBanner m={m} note={open.stopNote} />}
          <div>
            <button type="button" className="btn" style={TAP} disabled={open.stopping} aria-busy={open.stopping || undefined} onClick={() => void remote.stop()}>
              {open.stopping ? (
                <>
                  <Pulse />
                  {m.stopping}
                </>
              ) : (
                m.stop
              )}
            </button>
          </div>
        </div>
      )}
      {view.state === "done" && open.stopNote && <NoteBanner m={m} note={open.stopNote} />}
    </div>
  );
}

/// A reply's words, as plain text: a link in one is never made something to tap (GoSpark's docs/remote.md).
function Message({ m, message, when }: { m: MacStrings; message: MessageView; when: (seconds: number) => string }) {
  const mine = message.role === "user";
  return (
    <article style={{ display: "flex", flexDirection: "column", gap: 4, ...(mine ? { padding: "10px 12px", borderRadius: "var(--rad-lg)", background: "var(--band)" } : { padding: "0 2px" }) }}>
      <span className="mut" style={{ fontSize: 12.5 }}>
        {`${mine ? m.you : m.reply}, ${when(message.ts)}`}
      </span>
      <p style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{message.text}</p>
    </article>
  );
}

/// Forget this Mac, said twice: what it removes, and that the Mac keeps listing this phone until it is unpaired there.
function Forget({ m, remote, forgetting }: { m: MacStrings; remote: MacRemote; forgetting: boolean }) {
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState(false);
  // Each machine in the list can have its panel open at once, so each names its own heading.
  const titleId = useId();
  if (!asking) {
    return (
      <button type="button" className="btn" style={TAP} onClick={() => setAsking(true)}>
        {m.forget}
      </button>
    );
  }
  // In a wrapping row of buttons its panel takes the whole row; alone, the width is the page's.
  return (
    <section className="box" style={{ ...CARD, flex: "1 1 100%" }} aria-labelledby={titleId}>
      <h2 id={titleId} style={H2}>
        {m.forgetTitle}
      </h2>
      <p style={{ margin: 0 }}>{m.forgetBody}</p>
      {failed && (
        <div className="banner err" role="alert">
          <span className="grow">{m.forgetFailed}</span>
        </div>
      )}
      <div className="chips">
        <button
          type="button"
          className="btn danger"
          style={TOUCH}
          disabled={forgetting}
          aria-busy={forgetting || undefined}
          onClick={() => void remote.forget().then((done) => setFailed(!done))}
        >
          {forgetting ? m.forgetting : m.forgetConfirm}
        </button>
        <button type="button" className="btn" style={TOUCH} disabled={forgetting} onClick={() => setAsking(false)}>
          {m.keep}
        </button>
      </div>
    </section>
  );
}
