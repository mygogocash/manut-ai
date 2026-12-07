// The phone engines drive the real Files card and the real CodeMirror over a pretend client that keeps one draft the way the
// shared client does (the client's own transitions are tested in packages/machine-client; this fixture is for what only a
// browser shows: typing and Mod-S in the editor, the banner and the buttons at phone sizes). No relay, passkey or machine.
import "@manut/ui-kit/app.css";
import "../src/app.css";
import "../src/app/mac/machines.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { MacRemote, RemoteDraft, RemoteFile } from "@manut/machine-client";
import { MachineDrafts, MachineFilesPanel } from "../src/app/mac/Files";
import { en } from "../src/app/strings";
import { OWNER_MAIN } from "../src/ui/owner";

export interface Probe {
  saves: { text: string; base: string }[];
  conflict(): void;
  drop(): void;
  discards: number;
}
const CHAT = "agent:lane-1";
const FILE: RemoteFile = { path: "src/cart.ts", kind: "text", content: "export const total = 0;\n", cut: false, hash: "a".repeat(64) };
let draft: RemoteDraft | null = null;
let shown: RemoteFile | null = null;
const listeners = new Set<() => void>();
const redraw = () => listeners.forEach((l) => l());
const probe: Probe = { saves: [], discards: 0,
  conflict: () => { if (draft) { draft = { ...draft, state: "conflict", theirs: "b".repeat(64) }; redraw(); } },
  drop: () => { if (draft) { draft = { ...draft, state: "unknown" }; redraw(); } },
};
(window as unknown as { __files: Probe }).__files = probe;
Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.resolve() } });

const remote = {
  may: () => true,
  get view() { return { phase: "paired", operation: { busy: false, confirm: null }, drafts: draft ? [draft] : [] }; },
  listFiles: async () => {}, closeFile: () => { shown = null; redraw(); },
  openFile: async () => { shown = FILE; redraw(); },
  draftOf: () => draft,
  editFile: (text: string) => {
    if (draft ? draft.state !== "editing" : text === FILE.content) return;
    draft = { ...(draft ?? { chat: CHAT, path: FILE.path, base: FILE.hash!, state: "editing", theirs: null, found: null, gone: false }), text };
    redraw();
  },
  saveFile: async () => {
    if (!draft || (draft.state !== "editing" && draft.state !== "unknown")) return;
    probe.saves.push({ text: draft.text, base: draft.base });
    draft = { ...draft, state: "saving" }; redraw();
    await new Promise((r) => setTimeout(r, 50));
    if (probe.saves.length === 1 && new URLSearchParams(location.search).get("state") === "conflict") { probe.conflict(); return; }
    shown = { ...FILE, content: draft.text }; draft = null; redraw();
  },
  overwriteFile: async () => { if (draft?.theirs) { draft = { ...draft, state: "editing", base: draft.theirs, theirs: null }; redraw(); await remote.saveFile(); } },
  keepEditing: () => { if (draft) { draft = { ...draft, state: "editing", theirs: null }; redraw(); } },
  loadFromMachine: async () => { draft = null; redraw(); },
  lookAgain: async () => { if (draft) { draft = { ...draft, state: "editing", found: "opened" }; redraw(); } },
  discardDraft: () => { probe.discards++; draft = null; redraw(); },
} as unknown as MacRemote;

function Card() {
  const [, tick] = useState(0);
  useEffect(() => { const l = () => tick((n) => n + 1); listeners.add(l); return () => { listeners.delete(l); }; }, []);
  const files = { list: { paths: [FILE.path, "README.md"], cut: false }, listing: false, file: shown, reading: null, note: null };
  return <main className="main" style={{ ...OWNER_MAIN, margin: "auto" }}>
    <MachineFilesPanel m={en.mac} remote={remote} files={files} note={() => null} chat={CHAT} machine="Practice Mini" />
    <MachineDrafts m={en.mac} remote={remote} drafts={draft ? [draft] : []} machine="Practice Mini" shown={shown ? { chat: CHAT, path: shown.path } : null} />
  </main>;
}
createRoot(document.getElementById("root")!).render(<StrictMode><Card /></StrictMode>);
