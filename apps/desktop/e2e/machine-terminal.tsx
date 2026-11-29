// The Terminal card of a machine's row (src/machines/Terminal.tsx) over a stand-in connection, for machine-terminal.spec.ts to
// drive in a real browser: what the person types is recorded as the requests the machine would get, and what the machine
// "prints" is whatever the spec hands the terminal. `?theme=` picks the theme. Everything that could reach the clipboard is
// replaced by a recorder, so the spec can say that nothing a program printed did.
import { createRoot } from "react-dom/client";
import "../src/theme/tokens.css";
import "../src/theme/base.css";
import "../src/theme/motion.css";
import "../src/settings/settings.css";
import "../src/settings/remote.css";
import "../src/machines/machines.css";
import { MachineTerminal, type MacRemote } from "@manut/machine-client";
import { setLang } from "../src/i18n";
import { MachineTerminalPanel } from "../src/machines/Terminal";

export interface Probe {
  sent: [string, Record<string, unknown>][];
  opened: (string | null)[];
  clipboard: string[];
  popups: string[];
  terminal: MachineTerminal | null;
}
const probe: Probe = { sent: [], opened: [], clipboard: [], popups: [], terminal: null };
(window as unknown as { __probe: Probe }).__probe = probe;

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = params.get("theme") === "light" ? "light" : "dark";
setLang("en");

const record = (name: string) => () => { probe.clipboard.push(name); return Promise.resolve(""); };
Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: record("writeText"), readText: record("readText"), write: record("write"), read: record("read") } });
for (const name of ["copy", "cut", "paste"]) document.addEventListener(name, () => probe.clipboard.push(`${name} event`));
window.open = (url) => { probe.popups.push(String(url)); return null; };
window.confirm = () => { probe.popups.push("confirm"); return false; };

const view = { phase: "paired", projects: [{ id: "shop", name: "Shop", identity: null }, { id: "till", name: "Till", identity: null }], operation: { busy: false, note: null, confirm: null } };
const remote = {
  get view() { return view; },
  may: (name: string) => name === "term_open",
  async openTerminal(project: string | null) {
    probe.opened.push(project);
    const terminal = new MachineTerminal("0b5c2d11-7e4a-4f0b-9c3d-2a1b3c4d5e6f", async (name, fields) => { probe.sent.push([name, fields]); return true; });
    // What the machine had printed before this screen was drawn.
    terminal.receive(new TextEncoder().encode("earlier output\r\n"));
    probe.terminal = terminal;
    return terminal;
  },
} as unknown as MacRemote;

createRoot(document.getElementById("root")!).render(
  <div style={{ background: "var(--bg)", minHeight: "100vh" }}>
    <div className="st-body" style={{ width: 720, margin: "0 auto" }}>
      {/* The page's own wrappers (src/settings/MachinesPage.tsx), so the card is styled as it is on a machine's row. */}
      <div className="st-page rm mc"><div className="mc-row"><MachineTerminalPanel remote={remote} name="Mac mini" /></div></div>
    </div>
  </div>,
);
