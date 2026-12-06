// The phone engines drive the real client, card, parser and fit addon, with no relay, real passkey or shell.
import "@manut/ui-kit/app.css";
import "../src/app.css";
import "../src/app/mac/machines.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { answerOption, importSharedSecret, toBase64Url, type Grant } from "@manut/remote-channel";
import { MacRemote, PasskeyCancelled, memoryVault, systemTimers, type MacBackend, type MacLink, type MachineTerminal, type Message } from "@manut/machine-client";
import { MachineTerminalPanel } from "../src/app/mac/Terminal";
import { OperationNote } from "../src/app/mac/MachineWork";
import { en } from "../src/app/strings";
import { OWNER_MAIN } from "../src/ui/owner";

export interface Probe {
  sent: Message[];
  signed: number;
  terminal: MachineTerminal | null;
  clipboard: string[];
  popups: string[];
  print(text: string): void;
  end(): void;
  narrow(): void;
  leave(): void;
}
const state = new URLSearchParams(location.search).get("state");
// The machine names every terminal with a UUID of its own (apps/desktop/src/remote/terminals.ts), so a terminal opened after
// another was closed is never the same name. A stand-in that reused one name would have the client hand the new terminal's
// output to the closed one, which drops it: the second opening would show nothing and the spec would blame the card.
let opened = 0, ID = "";
const nextId = () => `0b5c2d11-7e4a-4f0b-9c3d-${String(++opened).padStart(12, "0")}`;
const probe: Probe = { sent: [], signed: 0, terminal: null, clipboard: [], popups: [],
  print: (text) => link.onEvent?.({ t: "term_output", terminal: ID, data: toBase64Url(new TextEncoder().encode(text)) }),
  end: () => link.onEvent?.({ t: "term_closed", terminal: ID, reason: "machine" }),
  narrow: () => { grant = { ...grant, terminal: false }; link.onEvent?.(status()); },
  leave: () => { root.unmount(); remote.dispose(); },
};
(window as unknown as { __terminal: Probe }).__terminal = probe;
const record = (name: string) => () => { probe.clipboard.push(name); return Promise.resolve(""); };
Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: record("writeText"), readText: record("readText"), write: record("write"), read: record("read") } });
window.open = (url) => { probe.popups.push(String(url)); return null; };
// xterm's own link handler asks with confirm() before it opens anything, and Playwright dismisses a dialog nobody listens
// to, so without this a click that reached that handler would open nothing and still look refused.
window.confirm = () => { probe.popups.push("confirm"); return false; };

let grant: Grant = { level: state === "watch" ? "watch" : "work", terminal: state !== "denied", manage: false };
let link!: MacLink;
const status = () => ({ t: "status", grant, binding: "phone-test", requests: ["status", "list", "projects", "term_open", "term_input", "term_resize", "term_close"],
  status: { name: "Practice Mini", atOnce: 2, working: 0, waiting: 0, disk: { level: "ok", free: 100 }, agents: [] } });
const vault = memoryVault();
await vault.save({ hostId: "H".repeat(43), deviceId: "0B6A2C1E-4D5F-4A6B-8C7D-9E0F1A2B3C4D", k: await importSharedSecret(new Uint8Array(32)), doorToken: new Uint8Array(32), credentialId: new Uint8Array(16), rpId: location.hostname, pairedAt: Date.now() });
const backend: MacBackend = { vault, relay: async () => "on", timers: systemTimers, now: Date.now, pair: async () => ({ ok: false, why: "bad_link" }),
  passkeys: { available: true, create: async () => { throw new Error("not pairing"); }, get: async () => {
    probe.signed++;
    if (state === "confirm" && probe.signed === 1) throw new PasskeyCancelled();
    return { credentialId: new Uint8Array(16), clientDataJSON: new Uint8Array(), authenticatorData: new Uint8Array(), signature: new Uint8Array() };
  } },
  connect: async () => {
    link = { onEvent: null, onEnd: null, close() {}, request: async (request) => {
      probe.sent.push(request);
      if (request.t === "status") return status();
      if (request.t === "projects") return { t: "projects", projects: [{ id: "shop", name: "Workspace", identity: null }] };
      if (request.t === "list") return { t: "chats", chats: [] };
      if (request.t === "term_open") {
        if (state === "failed") return { t: "refused", reason: "level" };
        if (!request.passkey) return { t: "challenge", binding: "phone-test", revision: 1, nonce: toBase64Url(new Uint8Array(32).fill(3)), expiresAt: Date.now() + 60_000,
          option: await answerOption(JSON.stringify(["term_open", { project: request.project, cols: request.cols, rows: request.rows }])) };
        ID = nextId();
        probe.print("earlier output\r\n$ ");
        return { t: "done", terminal: ID };
      }
      return { t: "done" };
    } };
    return { ok: true, link };
  },
};
const remote = new MacRemote(backend);
await remote.start(); await remote.refreshProjects();
const open = remote.openTerminal.bind(remote);
remote.openTerminal = async (...args) => { probe.terminal = await open(...args); return probe.terminal; };
function Card() {
  const [, redraw] = useState(0);
  useEffect(() => remote.subscribe(() => redraw((n) => n + 1)), []);
  return <main className="main" style={{ ...OWNER_MAIN, margin: "auto" }}>
    <MachineTerminalPanel remote={remote} name="Practice Mini" m={en.mac} />
    {remote.view.phase === "paired" && <OperationNote m={en.mac} operation={remote.view.operation} />}
  </main>;
}
const root = createRoot(document.getElementById("root")!);
root.render(<StrictMode><Card /></StrictMode>);
