// Remote bytes only reach an in-memory emulator. No local history, clipboard or link addon is loaded here.
import { useEffect, useId, useRef, useState } from "react";
import { type MachineTerminal, type MacRemote, NO_LINKS, TERMINAL_LINES, TYPED_BACKLOG, refuseTerminalClipboard, typedSlices } from "@manut/machine-client";
import { OWNER_CARD, OWNER_TAP } from "@manut/ui-kit";
import type { MacStrings } from "../strings/mac";
import "@xterm/xterm/css/xterm.css";

export function TerminalScreen({ terminal, m }: { terminal: MachineTerminal; m: MacStrings }) {
  const node = useRef<HTMLDivElement>(null);
  const [closed, setClosed] = useState(terminal.closed), [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    const host = node.current;
    let stopped = false;
    let destroy: (() => void) | null = null;
    const end = () => {
      stopped = true;
      destroy?.(); destroy = null;
      // Disposing also drops writes still waiting for xterm's parser, so none can redraw private output after close.
      host?.replaceChildren();
      setClosed(true);
    };
    const off = terminal.subscribe((bytes) => { if (bytes === null) end(); });
    void Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit")]).then(([{ Terminal }, { FitAddon }]) => {
      if (stopped || !host || terminal.closed) return;
      const term = new Terminal({ scrollback: TERMINAL_LINES, allowProposedApi: false, linkHandler: NO_LINKS,
        screenReaderMode: true, fontSize: 14, fontFamily: "monospace", theme: { background: "#111111", foreground: "#eeeeee" } });
      const fit = new FitAddon();
      term.loadAddon(fit);
      // The clipboard refusal is registered last and before even replayed bytes are parsed.
      const clipboard = refuseTerminalClipboard(term);
      let observer: ResizeObserver | null = null;
      let unlisten = () => {};
      let input: { dispose(): void } | null = null;
      destroy = () => { unlisten(); input?.dispose(); observer?.disconnect(); clipboard.dispose(); term.reset(); term.dispose(); };
      term.open(host);
      term.textarea?.setAttribute("aria-label", m.terminalInput);
      term.write(terminal.buffer.bytes());
      unlisten = terminal.subscribe((bytes) => { if (bytes && !stopped) term.write(bytes); });
      let pending = 0;
      let writing = Promise.resolve();
      input = term.onData((data) => {
        if (stopped || terminal.closed || pending + data.length > TYPED_BACKLOG) return;
        pending += data.length;
        writing = writing.then(async () => {
          for (const slice of typedSlices(data)) {
            if (stopped || terminal.closed) break;
            if (!await terminal.input(slice)) throw new Error("terminal input refused");
          }
        }).catch(() => { if (!stopped) { setFailure(m.terminalInputFailed); void terminal.close(); } }).finally(() => { pending -= data.length; });
      });
      const resize = () => {
        if (stopped || terminal.closed) return;
        fit.fit();
        void terminal.resize(term.cols, term.rows);
      };
      observer = new ResizeObserver(resize); observer.observe(host); resize();
      if (terminal.closed) end();
    }).catch(() => { if (!stopped) { setFailure(m.terminalFailed); void terminal.close(); } });
    if (terminal.closed) end();
    return () => { stopped = true; off(); destroy?.(); host?.replaceChildren(); };
  }, [terminal, m]);
  return <>
    <div ref={node} className="machine-terminal-screen" data-testid="machine-terminal-screen" />
    {failure ? <p role="status">{failure}</p> : closed && <p role="status">{m.terminalClosed}</p>}
  </>;
}

export function MachineTerminalPanel({ remote, name, m }: { remote: MacRemote; name: string; m: MacStrings }) {
  const [terminal, setTerminal] = useState<MachineTerminal | null>(null), [project, setProject] = useState("");
  const [opening, setOpening] = useState(false), [failed, setFailed] = useState(false);
  const here = useRef(false), current = useRef<MachineTerminal | null>(null), folderId = useId();
  // The card owns the remote lifetime. The screen's effect can restart under StrictMode without closing the shell.
  useEffect(() => { here.current = true; return () => { here.current = false; void current.current?.close(); }; }, []);
  const allowed = remote.may("term_open"), view = remote.view;
  useEffect(() => { if (!allowed && terminal) { void terminal.close(); setTerminal(null); } }, [allowed, terminal]);
  if (!allowed && !terminal) return null;
  const busy = opening || view.phase !== "paired" || view.operation.busy || !!view.operation.confirm;
  const open = async () => {
    if (busy || !remote.may("term_open")) return;
    setOpening(true); setFailed(false);
    try {
      const made = await remote.openTerminal(project || null);
      // A passkey can finish after navigation or permission withdrawal. A terminal with no card is closed at once.
      if (!here.current || !remote.may("term_open")) void made?.close();
      else if (made) { current.current = made; setTerminal(made); }
      else setFailed(true);
    } catch {
      if (here.current && remote.may("term_open")) { remote.clearOperation(); setFailed(true); }
    } finally {
      if (here.current) setOpening(false);
    }
  };
  return <section className="box" style={OWNER_CARD} aria-label={m.terminalTitle(name)}>
    <h2 style={{ margin: 0, fontSize: 17 }}>{m.terminalTitle(name)}</h2>
    <p className="hint" style={{ margin: 0 }}>{m.terminalHelp(name)}</p>
    {terminal ? <>
      <TerminalScreen terminal={terminal} m={m} />
      <button type="button" className="btn" style={OWNER_TAP} onClick={() => { void terminal.close(); setTerminal(null); }}>{m.terminalClose}</button>
    </> : <form onSubmit={(e) => { e.preventDefault(); void open(); }} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="field"><label htmlFor={folderId}>{m.terminalFolder}</label>
        <select id={folderId} className="input" style={OWNER_TAP} value={project} disabled={busy} onChange={(e) => setProject(e.target.value)}>
          <option value="">{m.terminalHome}</option>
          {view.phase === "paired" && view.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>
      <button type="submit" className="btn" style={OWNER_TAP} disabled={busy || !allowed}>{opening ? m.terminalOpening : m.terminalOpen}</button>
      {failed && <p role="status">{m.terminalFailed}</p>}
    </form>}
  </section>;
}
