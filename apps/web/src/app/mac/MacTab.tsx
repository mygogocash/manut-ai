import { useEffect, useId, useRef, useState, type CSSProperties, type FormEvent } from "react";
import {
  type ApprovalAsk,
  type AskNote,
  type AskState,
  type AskView,
  type ChatRow,
  type ChatState,
  type MacBackend,
  Machines,
  MacRemote,
  type MacView,
  type MessageView,
  type NotifyView,
  type OpenChat,
  type QuestionAsk,
} from "@manut/machine-client";
import { MachineTelemetry, MachineManagement, UpdateAll } from "./Management";
import { MachinePreviewPanel } from "./Preview";
import { MachineActions, NewThread, OperationNote, Picture, SendMessage } from "./MachineWork";
import { MachineTerminalPanel } from "./Terminal";
import { MachineSimulatorsPanel } from "./Simulators";
import { MachineFilesPanel } from "./Files";
import "./machines.css";
import { BrokenLinkIcon, CheckIcon, CloudOffIcon, QrIcon } from "../../ui/marks";
import { Loading, Notice, OWNER_CARD as CARD, OWNER_TAP as TAP, OWNER_TOUCH as TOUCH, Pulse, whenText } from "../../ui/owner";
import type { AppStrings, MacStrings } from "../strings";
import type { PracticeBackend } from "./practice";
import { browserScanner, type Scanner } from "./scan";
import type { OpenedLink } from "./setup";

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
const SOFT: CSSProperties = { margin: 0, padding: "12px 14px", borderRadius: "var(--rad)", background: "var(--soft)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" };
/// A command, as the Mac's card shows it: whole, its line breaks kept, in the mono block, scrolling inside its own box once
/// it is taller than half the screen, so the answer buttons stay near and nothing of it is cut (item 117).
const COMMAND: CSSProperties = { ...SOFT, fontFamily: "var(--aui-font-mono)", fontSize: 13, maxHeight: "50vh", overflowY: "auto", overscrollBehavior: "contain" };

/// A command in its mono block, whole. While more of it is below the fold, its lower edge fades (app.css `.mac-cmd.more`),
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
};

/// One `MacRemote` for as long as the tab is shown: made and started when it mounts, and its session closed and what
/// it showed forgotten when the person leaves the tab. The iPhone app's chat (item 330) makes its own with this and hands it
/// to the tab too, so both screens read one session to each Mac; with no backend it makes nothing.
export function useMachines(backend: MacBackend | null): Machines | null {
  const [machines, setMachines] = useState<Machines | null>(null);
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!backend) {
      setMachines(null);
      return;
    }
    const made = new Machines(backend);
    setMachines(made);
    const off = made.subscribe(() => redraw((n) => n + 1));
    void made.start();
    const visible = () => made.setVisible(document.visibilityState !== "hidden");
    const online = () => made.setOnline(true), offline = () => made.setOnline(false);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", online); window.addEventListener("offline", offline);
    return () => { off(); made.dispose(); document.removeEventListener("visibilitychange", visible); window.removeEventListener("online", online); window.removeEventListener("offline", offline); };
  }, [backend]);
  return machines;
}
/// Redraws the tab when a list it was handed changes, as `useMachines` does for the one it makes.
function useWatched(machines: Machines | null): void {
  const [, redraw] = useState(0);
  useEffect(() => machines?.subscribe(() => redraw((n) => n + 1)), [machines]);
}
/// `machines`, when given, is a list someone else made and keeps (the iPhone app's, item 330): the tab draws from it and
/// leaves its life to its maker, so no second session to a Mac is opened. Without it the tab makes its own from `backend`.
/// `chats` is whether a paired Mac shows its chats here; the iPhone app's More page, which has the chats in its own drawer,
/// leaves them out so there is one place to read a chat. It is on everywhere else.
export function MacTab({ s, backend, machines: given = null, chats = true, practice = null, opened = null, scanner, now = Date.now }: {
  s: AppStrings; backend: MacBackend; machines?: Machines | null; chats?: boolean; practice?: PracticeBackend | null; opened?: OpenedLink | null; scanner?: Scanner; now?: () => number;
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
          : remote && view ? <SingleMachine key={machines.selected ?? "pairing"} s={s} remote={remote} view={view} chats={chats} practice={practice} opened={opened} {...(scanner ? { scanner } : {})} now={now} />
          : entries.length > 0 ? <p className="hint" style={{ margin: 0 }}>{m.chooseMachine}</p> : null}
      </div>
    </div>
    {entries.length > 0 && !newThread && !(view?.phase === "paired" && view.open) && <Notify m={m} notify={machines.notify} remote={machines} />}
  </>;
}
function SingleMachine({ s, remote, view, chats, practice, opened, scanner, now }: {
  s: AppStrings; remote: MacRemote; view: MacView; chats: boolean; practice: PracticeBackend | null; opened: OpenedLink | null; scanner?: Scanner; now: () => number;
}) {
  const m = s.mac;
  if (view.phase === "checking") return <Loading label={m.checking} />;
  switch (view.phase) {
    case "unavailable": return <><Notice icon={<CloudOffIcon />} title={m.unavailableTitle} body={m.unavailableBody} /><div className="chips"><Forget m={m} remote={remote} forgetting={false} /></div></>;
    case "unpaired": return <>
      {practice && <p className="banner info" role="note">{m.practice}</p>}
      {view.failed ? <section className="box" style={CARD}><h2>{m.failedTitle}</h2><p role="alert">{m.failed[view.failed]}</p><button type="button" className="btn" style={TAP} onClick={() => remote.again()}>{m.startAgain}</button></section>
        : <CodeForm m={m} remote={remote} opened={opened} {...(scanner ? { scanner } : {})} />}
    </>;
    case "pairing": return <PairingCard m={m} step={view.step} practice={practice} />;
    case "paired": return <>
      <Paired s={s} view={view} remote={remote} chats={chats} now={now} />
      <MachineTerminalPanel m={m} remote={remote} name={view.machine?.status.name ?? m.machine} />
      <MachineSimulatorsPanel m={m} remote={remote} />
      <OperationNote m={m} operation={view.operation} />
      <MachineActions m={m} remote={remote} forget={<Forget m={m} remote={remote} forgetting={view.forgetting} />} />
    </>;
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

/// "Tell me when my Mac needs me" (item 78d): a switch, what it does in one breath (the words of the notification, that
/// nothing more is in it, and that the relay keeps this phone's push address), and why it did not turn on. Where only the
/// app on the Home Screen can be told (Safari's own tab on an iPhone), one line says so instead.
export function Notify({ m, notify, remote }: { m: MacStrings; notify: NotifyView; remote: { notifyOn(): Promise<void>; notifyOff(): Promise<void> } }) {
  if (notify.offered === "no") return null;
  if (notify.offered === "install") {
    return (
      <p className="hint" style={{ margin: 0 }} data-testid="mac-notify-install">
        {m.notifyInstall}
      </p>
    );
  }
  const tone: Record<NonNullable<NotifyView["note"]>, string> = { denied: "warn", failed: "err", refused: "warn", mac: "warn", later: "info" };
  return (
    <section className="box" style={CARD} aria-labelledby="mac-notify-title">
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <h2 id="mac-notify-title" className="grow" style={{ ...H2, minWidth: 0 }}>
          {m.notifyTitle}
        </h2>
        <button
          type="button"
          className="sw"
          role="switch"
          aria-checked={notify.on}
          aria-labelledby="mac-notify-title"
          aria-describedby="mac-notify-body"
          aria-busy={notify.busy || undefined}
          disabled={notify.busy}
          data-testid="mac-notify"
          // Straight from the tap, so Safari opens its permission prompt.
          onClick={() => void (notify.on ? remote.notifyOff() : remote.notifyOn())}
        />
      </div>
      <p id="mac-notify-body" className="hint" style={{ margin: 0 }}>
        {m.notifyBody}
      </p>
      {notify.note && (
        <div className={`banner ${tone[notify.note]}`} role={notify.note === "later" ? "status" : "alert"}>
          <span className="grow">{m.notifyNotes[notify.note]}</span>
        </div>
      )}
    </section>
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
          {m.catchingUp(whenText(s, new Date(open.asOf!).toISOString(), now()))}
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
      {view.chat.startsWith("agent:") && <MachineFilesPanel key={`files:${view.chat}`} m={m} remote={remote} files={open.files} note={(n) => <NoteBanner m={m} note={n} />} />}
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
        {ask.plan ? m.startPlan : ask.title || m.approvalNeeded}
      </p>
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
            <button type="submit" className="btn dark" style={TAP} disabled={busy} aria-busy={busy || undefined}>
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
  const words = ask.kind === "approval" ? (ask.plan ? m.startPlan : ask.title || m.approvalNeeded) : ask.question;
  return (
    <li className="box" style={{ padding: "10px 12px", display: "flex", flexDirection: "column", gap: 6 }} data-ask={ask.id}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        {ask.outcome && <span className={`tag${ask.outcome === "allowed" || ask.outcome === "answered" ? " ok" : ""}`}>{m.outcomes[ask.outcome]}</span>}
        <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{words}</span>
      </div>
      {ask.kind === "approval" && ask.command && <CommandBox text={ask.command} />}
      {note && note !== "allowed" && note !== "declined" && note !== "answered" && <NoteBanner m={m} note={note} />}
    </li>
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
