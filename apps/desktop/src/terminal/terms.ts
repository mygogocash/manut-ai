// The xterm side of the bottom terminal panel: one terminal per pane (a tab holds up to four), kept for the page's life
// so a hidden panel (or a tab in the back) keeps its scrollback while its shell runs on. Built from the SESSIONS
// terminal engine (src/sessions/term: look, Orca themes, renderer, find, links, clipboard settings), imported, not
// copied. As a TERMINALS terminal does, a pane rings (bell, OSC 9 message, OSC 777 notify: the tab's dot, no text
// kept), takes a dropped file (saved, its path typed), and closes when its shell ends.
//
// What a pane's shell is given or told is the owner's (sessions/termOwner.ts, item 163k), as for a TERMINALS terminal (item 163i): its
// output and the credit for it, the replies and the person's keys, its size, and the one place its shell is closed. The xterm drawn in
// the panel is the main window's display of it, so a copy of its screen in the second window (windows/terminalBinding.ts) is a second
// display, which only shows, and moving a pane there starts no shell and closing that window closes none: `paneOwner` is the one handle.
import type { ScriptLaunch } from "./scriptTypes";
import { scriptError } from "./scripts";
import type { ITerminalInitOnlyOptions, ITerminalOptions, Terminal } from "@xterm/xterm";
import type { FitAddon } from "@xterm/addon-fit";
import { afterOpen, bracketedPaste, CELLS_EVENT, isParked, live, onVisible, PICTURE_EVENT, programEnded, type Remake } from "../sessions/term/engine";
import { setTermFolder } from "../sessions/term/engine-paths";
import { TERM_INPUT_EVENT } from "../sessions/term/paste-guard";
import { onCwd } from "../sessions/term/engine-marks";
import { applyLook, termOptions } from "../sessions/term/look";
import { termFontsReady } from "../sessions/term/fonts";
import { onTermSettings, readTermSettings } from "../sessions/term/settings";
import { termTheme } from "../sessions/term/themes";
import { attachFromDaemon } from "../sessions/term/daemon-attach";
import { isDaemonId } from "../sessions/term/daemon";
import { t } from "../i18n";
import { sandboxSaid } from "../appStore";
import { getShellHost } from "./host";
import { GH_LOGIN_ENDED, claimPaneAdopt, closePane, hasPanePendingAdopt, paneIn, restorePaneAdopt, ringPane, setPaneCwd, setPaneDaemon, setPaneFg, setPaneSaid, waitPanelReady } from "./state";
import { onSessionFg } from "../sessions/fg";
import { getHost } from "../sessions/host";
import { pathsTyped, shellQuote } from "../sessions/attach";
import { termEnd } from "../sessions/agents";
import { forgetHistory, restoredText, trackHistory } from "../sessions/term/history";
import { onShellReturn, shellReturnLine } from "../sessions/shellReturn";
import { TermOwner, type OwnedTerm } from "../sessions/termOwner";
import { enterName } from "../app/keyHints";
import { isMacHere } from "../app/keys";

type Xterm = [typeof import("@xterm/xterm"), typeof import("@xterm/addon-fit")];
let load: Promise<Xterm> | null = null;
const loadXterm = () =>
  (load ??= Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit"), import("@xterm/xterm/css/xterm.css"), termFontsReady()]).then(([x, f]) => [x, f] as Xterm));

/** One pane's terminal. It is an `OwnedTerm`: the owner reads the xterm, the shell's id, whether it ended, the host it runs in and the size it
 *  was told from this record, and nothing else of the pane (the shell's session id is `hostId`; the pane's own key is the key of `terms`). */
interface PanelTerm extends OwnedTerm {
  /** the xterm it has, parked or not */
  raw: Terminal;
  fit: FitAddon;
  /** makes it again after it was parked */
  remake: Remake;
  el: HTMLDivElement;
  /** the owner of its shell's output and credit, the person's keys and its replies, its size and its close (sessions/termOwner.ts) */
  readonly owner: TermOwner;
  /** the person pressed a key or pasted in it once its shell ran, not the terminal's own replies to the shell's
   *  queries (a shell that ends after that closes its pane) */
  typed: boolean;
  /** files dropped on it were saved (removed with the pane) */
  saved: boolean;
  undo: () => void;
  /** the folder its shell started in when that is the one the pane was asked for, else null: where a file path in its output may
   *  open from (a shell that started in the home folder because its folder was gone has no folder of its own) */
  folder: string | null;
  /** stops following the shell's foreground CLI */
  fgOff?: () => void;
  /** stops following the folder its shell reports */
  cwdOff?: () => void;
  /** its history keeping (term/history.ts), once its shell started */
  hist?: { touch: () => void; stop: () => void };
  /** True while `adoptPanel` is running `daemonAdopt` and replaying the kept screen, so a second window cannot capture a blank pre-replay snapshot. */
  adopting?: boolean;
}

const terms = new Map<number, PanelTerm>();
let look: "dark" | "light" = "dark";

function refit(p: PanelTerm): void {
  if (!p.el.isConnected || p.el.clientWidth === 0 || p.el.clientHeight === 0) return;
  // another display holds the terminal's size: the panel does not fit it meanwhile (the owner's one resize authority)
  if (!p.owner.mayFit()) return;
  try {
    p.fit.fit();
  } catch {
    /* not measurable yet */
  }
}

function create([{ Terminal }, { FitAddon }]: Xterm, key: number): PanelTerm {
  const settings = readTermSettings();
  const theme = termTheme(look, settings);
  const el = document.createElement("div");
  el.className = "term-host";
  const make = (opts: ITerminalOptions & ITerminalInitOnlyOptions) => {
    const term = new Terminal(opts);
    const fit = new FitAddon();
    term.loadAddon(fit);
    return { term, fit };
  };
  const first = make(termOptions(theme, settings));
  const host = getShellHost();
  const wire = (term: Terminal) => {
    // what the terminal sends its shell (the person's keys, paste and its own replies to queries) and its size changing go to the owner,
    // which holds the gates (one writer, one resize authority) and the one place the shell is told a size
    p.owner.watch(term);
    // The bell, and the notification escapes agents send instead (OSC 9 with a message, not a `9;<n>` report such as
    // the 9;4 progress bar; OSC 777 `notify`), ring as a TERMINALS terminal's do (sessions.ts): the tab's dot. Their
    // text is never shown or kept.
    const ring = () => {
      if (!p.closed) ringPane(key);
    };
    term.onBell(ring);
    term.parser.registerOscHandler(9, (d) => {
      if (!/^\d+(;|$)/.test(d)) ring();
      return false; // not consumed: another handler may want the escape
    });
    term.parser.registerOscHandler(777, (d) => {
      if (d.startsWith("notify;")) ring();
      return false;
    });
  };
  const record: Omit<PanelTerm, "owner"> = {
    get term() {
      return live(this.raw);
    },
    raw: first.term,
    fit: first.fit,
    // a parked terminal made again: the same options and handlers, at the size it had, where it was
    remake: ({ cols, rows }) => {
      const s = readTermSettings();
      const th = termTheme(look, s);
      const next = make({ ...termOptions(th, s), cols, rows });
      p.raw = next.term;
      p.fit = next.fit;
      wire(next.term);
      next.term.open(p.el);
      p.undo = afterOpen(next.term, p.el, s, p.remake);
      applyLook(next.term, th, s);
      return next.term;
    },
    el,
    hostId: null,
    closed: false,
    io: host,
    run: 0,
    told: null,
    reflowed: false,
    typed: false,
    saved: false,
    folder: null,
    settle: null,
    undo: () => undefined,
  };
  // The bytes the person types in a display of this pane in another window mark it typed as the keys pressed on the page do, so a shell
  // exited there closes its pane as one exited here does; the terminal's own replies never count (item 163k, as 163j's for a session row).
  const p: PanelTerm = Object.assign(record, {
    owner: new TermOwner(record, {
      input: (_data, origin) => {
        if (origin === "user") record.typed = true;
      },
    }),
  });
  terms.set(key, p);
  // file paths in its output (term/engine-paths.ts); the element outlives a parked terminal made again
  setTermFolder(el, () => p.folder);
  wire(first.term);
  // the person's own keys or paste (engine-input.ts, engine-ime.ts, paste-guard.ts)
  el.addEventListener(TERM_INPUT_EVENT, () => {
    if (p.hostId !== null && !p.closed) p.typed = true;
  });
  // a picture placed in it: a copy of its screen elsewhere would drift, so the owner ends that display (termOwner.ts `pictureAdded`)
  el.addEventListener(PICTURE_EVENT, () => p.owner.pictureAdded());
  // the folder its shell reports (OSC 7) names the pane, and so the tab while it is the focused one; the element
  // outlives a parked terminal made again
  p.cwdOff = onCwd(el, (path) => setPaneSaid(key, path));
  return p;
}

/** The history key of pane `key`. */
const histKey = (key: number) => `panel-${key}`;
/** The shell's `gone` refusal when a kept local shell is no longer held (for example after an app quit and relaunch). */
const adoptGone = (e: unknown): boolean => e === "gone" || (e instanceof Error && e.message === "gone");
/** The size the panel measured for pane `p`, falling back to xterm's current size when not yet measurable. */
const fitted = (p: PanelTerm): { cols: number; rows: number } => {
  const d = p.fit.proposeDimensions();
  return d && Number.isInteger(d.cols) && Number.isInteger(d.rows) && d.cols > 0 && d.rows > 0 ? { cols: d.cols, rows: d.rows } : { cols: p.term.cols, rows: p.term.rows };
};

/** Take up a bottom-panel shell kept locally across a page load (item 214b). Returns true when handled (adopted or held on
 *  non-`gone` refusal so no second shell starts beside it), or false on `gone` so `start` falls back to a fresh login shell. */
async function adoptPanel(key: number, p: PanelTerm, run: number, daemon: string, want: string | null): Promise<boolean> {
  const sessionHost = getHost();
  if (!sessionHost.daemonAdopt) return false;
  const owns = () => terms.get(key) === p && p.run === run;
  // In Tauri both hosts call the same `session_*` commands; in the mock host `daemonAdopt` owns the adopted pty.
  p.io = sessionHost;
  p.hostId = null;
  p.closed = false;
  p.told = null;
  p.adopting = true;
  const port = p.owner.forRun(run, sessionHost);
  const gate: { drawing: boolean; early: (Uint8Array | string)[]; exit?: { code: number | null } } = { drawing: true, early: [] };
  const onLive = (data: Uint8Array | string) => {
    if (!owns()) return;
    void port.output(data);
    p.hist?.touch();
  };
  const ended = (code: number | null, whileDetached: boolean) => {
    if (!owns()) return;
    p.closed = true;
    setPaneFg(key, null);
    setPaneDaemon(key, undefined);
    programEnded(p.term, p.el, { agent: false, write: (escapes) => void p.owner.print(escapes) });
    if (!whileDetached && termEnd({ ofChat: false, shell: true, keyed: p.typed, code }) === "close") {
      closePane(key);
      return;
    }
    const advice = shellReturnLine(p.owner, () => t("termpanel.shellReturn", { key: enterName(isMacHere()) }));
    void p.owner.print(`\r\n\x1b[2m[${code ? t("termpanel.endedCode", { code }) : t("termpanel.ended")}]${advice ? ` ${advice}` : ""}\x1b[0m\r\n`);
  };
  try {
    let a;
    try {
      a = await sessionHost.daemonAdopt(
        daemon,
        (d) => (gate.drawing ? gate.early.push(d) : onLive(d)),
        (c) => (gate.drawing ? void (gate.exit = { code: c }) : ended(c, false)),
      );
    } catch (e) {
      if (adoptGone(e)) {
        setPaneDaemon(key, undefined);
        return false;
      }
      if (!owns() || p.closed) return true;
      // Preserve the saved daemon name and restore retryable pendingAdopt (matching `adoptKept` in terminals.ts) so Return
      // retries adoption instead of spawning a second shell beside the still-running kept shell.
      restorePaneAdopt(key, daemon);
      p.closed = true;
      const msg = e instanceof Error ? e.message : String(e);
      if (msg !== "a newer page load began") {
        void p.owner.print(`\x1b[31m${t("termpanel.couldNotStart", { error: sandboxSaid(msg, t) })}\x1b[0m\r\n`);
        const advice = shellReturnLine(p.owner, () => t("termpanel.shellReturn", { key: enterName(isMacHere()) }));
        if (advice) void p.owner.print(`${advice}\r\n`);
      }
      return true;
    }
    if (!owns() || p.closed) {
      // The pane was closed or restarted while adoption was in flight: stop the adopted shell immediately so it never lingers.
      void sessionHost.close(a.id).catch(() => undefined);
      return true;
    }
    p.hostId = a.id;
    port.known(a.id);
    p.folder = want && a.folder === want ? want : (a.folder || null);
    // Set the adopted foreground snapshot before registering the watcher so a newer change is not overwritten by an older snapshot.
    if (a.fg) setPaneFg(key, a.fg);
    p.fgOff = onSessionFg(a.id, (agent) => setPaneFg(key, agent));
    p.hist = trackHistory(sessionHost, histKey(key), () => (terms.get(key) === p && !isParked(p.raw) ? p.term : null));
    try {
      p.term.resize(Math.max(2, a.cols), Math.max(1, a.rows));
      const tell = a.running ? ({ cols, rows }: { cols: number; rows: number }) => sessionHost.resize(a.id, cols, rows).catch(() => undefined) : async () => undefined;
      await attachFromDaemon({ term: p.term, el: p.el, modes: a.modes, replay: a.replay.byteLength ? [a.replay] : [], realSize: () => fitted(p), resize: tell });
    } catch (e) {
      if (!owns() || p.closed) return true;
      void p.owner.print(`\x1b[31m${e instanceof Error ? e.message : String(e)}\x1b[0m\r\n`);
    }
    if (!owns() || p.closed) return true;
    p.told = { cols: p.term.cols, rows: p.term.rows };
    p.reflowed = false;
    port.release();
    if (a.folder) setPaneCwd(key, a.folder);
    gate.drawing = false;
    for (const data of gate.early.splice(0)) onLive(data);
    if (gate.exit) {
      ended(gate.exit.code, true);
      return true;
    }
    return true;
  } finally {
    if (owns()) p.adopting = false;
  }
}

async function start(key: number, p: PanelTerm, want: string | null, restored: boolean, gh?: { host: string | null }, script?: ScriptLaunch): Promise<void> {
  const host = getShellHost();
  const run = ++p.run;
  const owns = () => terms.get(key) === p && p.run === run;
  // Wait for the page-load reset (`session_close_all`) to finish detaching kept shells before claiming and adopting a restored pane.
  if (!gh && !script && getHost().daemonAdopt) {
    await waitPanelReady();
    if (!owns()) return;
    const pending = claimPaneAdopt(key);
    if (pending && (await adoptPanel(key, p, run, pending, want))) return;
    if (!owns()) return;
  }
  p.io = host;
  // a tab put back after a restart shows what it showed before first, dimmed, under a divider
  if (restored) {
    const back = await restoredText(getHost(), histKey(key));
    if (!owns()) return;
    if (back) void p.owner.print(back);
  }
  p.hist = trackHistory(getHost(), histKey(key), () => (terms.get(key) === p && !isParked(p.raw) ? p.term : null));
  // this shell's side of the owner: what it prints is parsed by the terminal and then acknowledged once, in order, to this shell only (the
  // shell reads no further ahead of the page than its credit), and what is parsed before its id is known is owed until it is
  const port = p.owner.forRun(run, p.io);
  const { cols, rows } = p.term;
  const begin = (onData: (d: Uint8Array | string) => void, onExit: (code: number | null) => void) =>
    gh ? host.startGhLogin(gh.host, cols, rows, onData, onExit) : host.start(want, cols, rows, onData, onExit, undefined, script, script ? undefined : "local");
  void begin(
      (d) => {
        if (!owns()) return;
        void port.output(d);
        p.hist?.touch();
      },
      (code) => {
        if (!owns()) return;
        p.closed = true;
        setPaneFg(key, null);
        setPaneDaemon(key, undefined);
        if (gh && typeof window !== "undefined") window.dispatchEvent(new CustomEvent(GH_LOGIN_ENDED));
        // as a TERMINALS shell: one that ends (exit, Ctrl+D, any code once the person typed) closes its pane and the
        // pane beside it takes the room; one that ended with an error before any typing stays, saying so
        if (termEnd({ ofChat: false, shell: true, keyed: p.typed, code }) === "close") closePane(key);
        else {
          // how to start another shell is said only where Return does it (a window's display takes no key once the program has ended)
          const advice = gh ? "" : shellReturnLine(p.owner, () => t("termpanel.shellReturn", { key: enterName(isMacHere()) }));
          void p.owner.print(`\r\n\x1b[2m[${code ? t("termpanel.endedCode", { code }) : t("termpanel.ended")}]${advice ? ` ${advice}` : ""}\x1b[0m\r\n`);
        }
      },
    )
    .then(
      (started) => {
        if (!owns()) {
          // the tab closed while the shell started
          void host.close(started.id).catch(() => undefined);
          return;
        }
        p.hostId = started.id;
        port.known(started.id);
        p.folder = want && started.cwd === want ? want : null;
        // the tab's mark follows the CLI in the shell's foreground
        p.fgOff = onSessionFg(started.id, (agent) => setPaneFg(key, agent));
        port.release();
        // the shell started at this size; one that changed while it started is sent now
        p.told = { cols, rows };
        p.reflowed = false;
        if (p.settle === null) p.owner.tellSize();
        setPaneCwd(key, started.cwd);
        // Learn this shell's app-local keep name (`local-...`) so a page reload adopts it instead of resetting it (item 214b).
        if (!gh && !script) {
          void getHost()
            .sessionLocalName?.(started.id)
            .then((name) => {
              if (name && name.startsWith("local-") && isDaemonId(name) && owns() && p.hostId === started.id && !p.closed) setPaneDaemon(key, name);
            })
            .catch(() => undefined);
        }
      },
      (e) => {
        if (!owns()) return;
        p.closed = true;
        setPaneDaemon(key, undefined);
        if (script) { void p.owner.print(`\x1b[31m${scriptError(e)}\x1b[0m\r\n`); return; }
        // (a terminal the App Store edition's sandbox refused is said in plain words, src/appStore.ts)
        void p.owner.print(`\x1b[31m${t("termpanel.couldNotStart", { error: sandboxSaid(e instanceof Error ? e.message : String(e), t) })}\x1b[0m\r\n`);
        const advice = gh ? "" : shellReturnLine(p.owner, () => t("termpanel.shellReturn", { key: enterName(isMacHere()) }));
        if (advice) void p.owner.print(`${advice}\r\n`);
      },
    );
}

/** Put pane `key`'s terminal into `box` (made and its shell started the first time). Returns what takes it out. */
export function attachTerm(key: number, want: string | null, box: HTMLElement, mode: "dark" | "light", restored = false, gh?: { host: string | null }, script?: ScriptLaunch): () => void {
  look = mode;
  let gone = false;
  let detach: (() => void) | null = null;
  const mount = (m: Xterm) => {
    let p = terms.get(key);
    const fresh = !p;
    if (!p) p = create(m, key);
    const pt = p;
    box.appendChild(pt.el);
    if (fresh) {
      pt.raw.open(pt.el);
      pt.undo = afterOpen(pt.raw, pt.el, readTermSettings(), pt.remake);
      pt.el.addEventListener("keydown", (e) => {
        onShellReturn(e, { shell: !gh, ended: pt.closed, held: false }, () => {
          // Claim the retry before starting, so a held key cannot open a second shell.
          pt.closed = false;
          pt.hostId = null;
          pt.told = null;
          pt.typed = false;
          pt.fgOff?.();
          pt.hist?.stop();
          // Keep the saved daemon marker when retrying a failed adoption so Return retries adoption instead of starting a second shell.
          if (!hasPanePendingAdopt(key)) setPaneDaemon(key, undefined);
          void start(key, pt, pt.folder ?? want, false);
        });
      }, true);
    }
    applyLook(pt.term, termTheme(look, readTermSettings()), readTermSettings());
    refit(pt);
    if (fresh) void start(key, pt, want, restored, gh, script);
    const ro = new ResizeObserver(() => refit(pt));
    ro.observe(box);
    // and when its cells change size (the GPU renderer arrived after this fit, or went)
    const cells = () => refit(pt);
    pt.el.addEventListener(CELLS_EVENT, cells);
    onVisible(pt.term, true);
    // a pane is made when it comes to the front (a new tab, a split): once xterm has loaded, it takes the keyboard
    if (fresh) pt.term.focus();
    detach = () => {
      ro.disconnect();
      pt.el.removeEventListener(CELLS_EVENT, cells);
      onVisible(pt.raw, false);
      if (pt.el.parentElement === box) box.removeChild(pt.el);
    };
  };
  void loadXterm().then((m) => {
    if (!gone) mount(m);
  });
  return () => {
    gone = true;
    detach?.();
  };
}

/** The owner (sessions/termOwner.ts) of the shell in pane `paneId` of tab `tabId`, or null: what moves the pane to the second window and
 *  carries its screen there (windows/terminalBinding.ts) reads and drives it through this and nothing else. Both numbers must name a pane the
 *  panel holds, in the tab that holds it: a tab's key and a pane's id are counted apart and overlap (a restored tab's one pane has the tab's
 *  key, a split adds a pane no tab has the number of), so a pane is never found under another tab's number, and a session's id, which is a
 *  string, never reaches this at all (item 163k). Null too for a pane that has no terminal yet, which is one whose box was never mounted. */
export function paneOwner(tabId: number, paneId: number): TermOwner | null {
  if (!paneIn(tabId, paneId)) return null;
  const p = terms.get(paneId);
  // Block second-window binding while `adoptPanel` is replaying directly to `p.term`, so `TermOwner.capture` never caches a blank screen.
  return p && !p.adopting ? p.owner : null;
}

/** Give pane `key`'s terminal the keyboard (after the panel opens, or a tab or pane is picked). */
export function focusTerm(key: number): void {
  const p = terms.get(key);
  if (!p) return;
  refit(p);
  p.term.focus();
}

/** The panel shows or hides: a hidden terminal gives its GPU context back; a shown one is measured again. */
export function showTerm(key: number, shown: boolean): void {
  const p = terms.get(key);
  if (!p) return;
  onVisible(shown ? p.term : p.raw, shown);
  if (shown) refit(p);
}

/** Close pane `key`: its shell is stopped, its terminal thrown away and the files dropped on it removed. */
export function disposeTerm(key: number): void {
  const p = terms.get(key);
  if (!p) return;
  terms.delete(key);
  p.hist?.stop();
  forgetHistory(getHost(), histKey(key));
  // The one place a pane's shell is closed: the pane was closed (its tab, its x, its shell ended). A display in another window coming or
  // going never reaches this, so a window that closes or crashes leaves the shell running, and so does moving the pane there (item 163k).
  p.owner.stopProgram();
  p.owner.dispose();
  if (p.saved && p.hostId !== null) void getHost().removeFiles(filesId(p.hostId)).catch(() => undefined);
  if (p.settle !== null) clearTimeout(p.settle);
  const wasParked = isParked(p.raw);
  p.undo();
  p.fgOff?.();
  p.cwdOff?.();
  if (!wasParked) p.raw.dispose(); // a parked one was disposed when it was parked
  p.el.remove();
}

/** Every panel terminal takes the look again (the app theme or a terminal setting changed). */
export function relookTerms(mode: "dark" | "light" = look): void {
  look = mode;
  const settings = readTermSettings();
  const theme = termTheme(look, settings);
  for (const p of terms.values()) {
    if (isParked(p.raw)) continue; // takes the look when it is made again
    applyLook(p.term, theme, settings);
    refit(p);
  }
}
onTermSettings(() => relookTerms());

/** The folder name a panel shell's saved files go under (`~/.manut/session-files/<this>/`): `s0` and the shell's
 *  session id. A TERMINALS session's ids are `s1`, `s2`... (never a leading zero), so the two never share a folder. */
const filesId = (shellId: number): string => `s0${shellId}`;

/** A file as a terminal's drop and paste hand it on. */
export interface DroppedFile {
  name: string;
  read: () => Promise<Uint8Array>;
}
const fileIn = (f: File): DroppedFile => ({ name: f.name || "pasted.png", read: async () => new Uint8Array(await f.arrayBuffer()) });
export const isWindows = (): boolean => typeof navigator !== "undefined" && navigator.platform.startsWith("Win");

/** A file dropped on `el`, or a picture pasted there, goes to `onFiles` (as a system terminal types a dropped file's
 *  path). Plain text pastes stay xterm's own. Shared by TERMINALS (SessionView) and the bottom panel's panes. */
export function wireFileDrop(el: HTMLElement, onFiles: (files: DroppedFile[]) => void): () => void {
  const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");
  const over = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  };
  const drop = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    const files = [...(e.dataTransfer?.files ?? [])];
    if (files.length) onFiles(files.map(fileIn));
  };
  const paste = (e: ClipboardEvent) => {
    const files = [...(e.clipboardData?.files ?? [])];
    if (!files.length) return;
    e.preventDefault();
    e.stopPropagation();
    onFiles(files.map(fileIn));
  };
  el.addEventListener("dragenter", over);
  el.addEventListener("dragover", over);
  el.addEventListener("drop", drop);
  el.addEventListener("paste", paste, true);
  return () => {
    el.removeEventListener("dragenter", over);
    el.removeEventListener("dragover", over);
    el.removeEventListener("drop", drop);
    el.removeEventListener("paste", paste, true);
  };
}

/** Files dropped or pasted on pane `key`: each saved under its shell's own folder (the page never sees a dropped file's
 *  own path), then the saved paths typed at its prompt, shell-quoted (a paste when the program turned bracketed paste
 *  on), as TERMINALS does (sessions.ts dropOnTerminal). */
export async function dropOnPane(key: number, files: DroppedFile[], windows = isWindows()): Promise<void> {
  const p = terms.get(key);
  if (!p || p.hostId === null || p.closed) return;
  const id = p.hostId;
  const paths: string[] = [];
  for (const f of files) {
    try {
      paths.push(shellQuote(await getHost().saveFile(filesId(id), f.name, await f.read()), windows));
      p.saved = true;
    } catch (e) {
      void p.owner.print(`\r\n\x1b[31m${t("att.failed", { name: f.name, error: e instanceof Error ? e.message : String(e) })}\x1b[0m\r\n`);
      return;
    }
  }
  if (!paths.length || p.closed) return;
  p.typed = true;
  // the owner's `write`: the same gate as a key, and, as for a TERMINALS terminal (item 163j), a path the person dropped reaches the shell
  // whichever display holds the keys, since dropping it was their own act in the window they are in
  await p.owner.write(pathsTyped(paths, bracketedPaste(p.raw)));
  p.term.focus();
}
