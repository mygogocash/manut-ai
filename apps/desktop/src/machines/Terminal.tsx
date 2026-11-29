// This emulator is deliberately separate from local terminals: no disk history, agent input, link or clipboard addon, and
// what a machine prints goes into the screen only (R13). Its text is kept in memory, and goes when the terminal closes.
import { useEffect, useRef, useState } from "react";
import type { MachineTerminal, MacRemote } from "@manut/machine-client";
import { loadXterm } from "../sessions/terminals";
import { readTermSettings } from "../sessions/term/settings";
import { termFont } from "../sessions/term/look";
import { termTheme } from "../sessions/term/themes";
import { NO_LINKS, TYPED_BACKLOG, refuseTerminalClipboard, typedSlices } from "./terminalIo";
import { t } from "../i18n";

export function TerminalScreen({ terminal }: { terminal: MachineTerminal }) {
  const node = useRef<HTMLDivElement>(null);
  const [closed, setClosed] = useState(terminal.closed);
  useEffect(() => {
    let stopped = false;
    let destroy: (() => void) | null = null;
    void loadXterm().then(([{ Terminal }, { FitAddon }]) => {
      if (stopped || !node.current) return;
      // The person's own terminal look (colours, font), read and never written; the limits are this terminal's own.
      const look = readTermSettings();
      const term = new Terminal({
        scrollback: 5_000, allowProposedApi: false, linkHandler: NO_LINKS, fontFamily: termFont(look.fontFamily), fontSize: look.fontSize,
        theme: termTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark", look),
      });
      const fit = new FitAddon();
      term.loadAddon(fit); term.open(node.current);
      // Installed after every addon and before the first replayed byte is parsed.
      const clipboard = refuseTerminalClipboard(term);
      term.write(terminal.buffer.bytes());
      const off = terminal.subscribe((bytes) => {
        if (bytes) term.write(bytes);
        else { term.reset(); term.options.disableStdin = true; setClosed(true); }
      });
      let pending = 0;
      let writing = Promise.resolve();
      const input = term.onData((data) => {
        // A large paste is bounded and ordered, with no agent or saved-input route.
        if (terminal.closed || pending + data.length > TYPED_BACKLOG) return;
        pending += data.length;
        writing = writing.then(async () => {
          for (const slice of typedSlices(data)) if (!await terminal.input(slice)) break;
        }).catch(() => undefined).finally(() => { pending -= data.length; });
      });
      const resize = () => { fit.fit(); void terminal.resize(term.cols, term.rows); };
      const observer = new ResizeObserver(resize); observer.observe(node.current); resize();
      if (terminal.closed) { term.reset(); term.options.disableStdin = true; setClosed(true); }
      destroy = () => { off(); input.dispose(); clipboard.dispose(); observer.disconnect(); term.dispose(); };
    });
    return () => { stopped = true; destroy?.(); void terminal.close(); };
  }, [terminal]);
  return <div>
    <div ref={node} className="mc-terminal-screen" data-testid="machine-terminal-screen" />
    {closed && <p role="status">{t("machines.terminal.closed")}</p>}
  </div>;
}

export function MachineTerminalPanel({ remote, name }: { remote: MacRemote; name: string }) {
  const [terminal, setTerminal] = useState<MachineTerminal | null>(null);
  const [project, setProject] = useState("");
  const [failed, setFailed] = useState(false);
  // An opening answered after this card went (Settings left, or the machine forgotten) has no screen to show it on, so the
  // terminal it made is closed rather than left open on the machine.
  const here = useRef(true);
  useEffect(() => () => { here.current = false; }, []);
  const view = remote.view;
  const allowed = remote.may("term_open");
  useEffect(() => {
    if (!allowed && terminal) { void terminal.close(); setTerminal(null); }
  }, [allowed, terminal]);
  const busy = view.phase !== "paired" || view.operation.busy || !!view.operation.confirm;
  if (!allowed && !terminal) return null;
  return <section className="rm-card" aria-label={t("machines.terminal.title", { machine: name })}>
    <p>{t("machines.terminal.title", { machine: name })}</p>
    <span className="help">{t("machines.terminal.help", { machine: name })}</span>
    {!terminal ? <form onSubmit={(e) => {
      e.preventDefault(); setFailed(false);
      void remote.openTerminal(project || null).then((term) => {
        if (!here.current) void term?.close();
        else if (term) setTerminal(term);
        else setFailed(true);
      });
    }}>
      <label>{t("machines.terminal.folder")} <select className="input" value={project} onChange={(e) => setProject(e.target.value)} disabled={busy}>
        <option value="">{t("machines.terminal.home")}</option>
        {view.phase === "paired" && view.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>
      <button type="submit" className="btn" disabled={!allowed || busy} data-testid="machine-terminal-open">{t("machines.terminal.open")}</button>
      {failed && <p role="status">{t("machines.terminal.failed")}</p>}
    </form> : <>
      <TerminalScreen terminal={terminal} />
      <button type="button" className="btn" onClick={() => { void terminal.close(); setTerminal(null); }} data-testid="machine-terminal-close">{t("machines.terminal.close")}</button>
    </>}
  </section>;
}
