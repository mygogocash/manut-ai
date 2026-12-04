// The Files card of a machine's coding chat (src/machines/Files.tsx) over a stand-in client, for machine-files.spec.ts to
// drive in a real browser. The client answers a list and a read from one fixed lane, as the shared client's `listFiles`,
// `openFile` and `closeFile` leave its view once the machine answered (packages/machine-client/src/remote.ts), so the spec
// sees the card's own look: the list with Find, a text file, markdown shown as its text, a picture, a file that is not
// shown, and a cut one. `?theme=` picks the theme.
import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import "../src/theme/tokens.css";
import "../src/theme/base.css";
import "../src/theme/motion.css";
import "../src/settings/settings.css";
import "../src/machines/machines.css";
import type { FilesView, MacRemote, RemoteDraft, RemoteFile } from "@manut/machine-client";
import { setLang, t } from "../src/i18n";
import { MachineDrafts, MachineFilesPanel } from "../src/machines/Files";

export interface Probe {
  /** What the card asked the client for, in order. */
  asked: string[];
}
const probe: Probe = { asked: [] };
(window as unknown as { __probe: Probe }).__probe = probe;

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = params.get("theme") === "light" ? "light" : "dark";
setLang("en");

/** A small PNG made in the page, as a machine's picture arrives: a data address of PNG bytes. */
function picture(): string {
  const canvas = document.createElement("canvas");
  canvas.width = 240; canvas.height = 120;
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#1d3b2f"; g.fillRect(0, 0, 240, 120);
  g.fillStyle = "#ffffff"; g.font = "20px sans-serif"; g.fillText("Shop logo", 60, 66);
  return canvas.toDataURL("image/png");
}

const FILES: Record<string, RemoteFile> = {
  "src/cart.ts": { path: "src/cart.ts", kind: "text", content: "export function total(items: { price: number }[]): number {\n  return items.reduce((sum, item) => sum + item.price, 0);\n}\n", cut: false, hash: "a".repeat(64) },
  "README.md": { path: "README.md", kind: "markdown", content: "# Shop\n\nPay at [our page](https://pay.example.test).\n\n<script>alert(1)</script>\n", cut: false, hash: "b".repeat(64) },
  "public/logo.png": { path: "public/logo.png", kind: "image", content: picture(), cut: false },
  "fonts/shop.woff2": { path: "fonts/shop.woff2", kind: "binary", content: "", cut: false },
  "data/prices.csv": { path: "data/prices.csv", kind: "text", content: "item,price\n" + Array.from({ length: 40 }, (_, i) => `item ${i},${(i + 1) * 25}`).join("\n"), cut: true },
};
const PATHS = [...Object.keys(FILES), ...Array.from({ length: 230 }, (_, i) => `src/pages/page-${String(i).padStart(3, "0")}.tsx`)];

let files: FilesView | undefined;
const listeners = new Set<() => void>();
const set = (change: Partial<FilesView>) => {
  files = { ...(files ?? { list: null, listing: false, file: null, reading: null, note: null }), ...change };
  for (const listener of listeners) listener();
};
const view = { phase: "paired", operation: { busy: false, note: null, confirm: null } };
// `?save=1` gives this device Terminal (item 278i): a whole text opens in the editor, and a save comes to what the spec sets in
// `__next` (written, a conflict, or cut by the link so it is not known), as the shared client leaves its draft.
const saving = params.get("save") === "1";
const CHAT = "agent:fix-cart";
let draft: RemoteDraft | null = null;
const next = window as unknown as { __next: "saved" | "conflict" | "unknown" };
next.__next = "saved";
const setDraft = (d: RemoteDraft | null) => { draft = d; set({}); };
const remote = {
  get view() { return view; },
  may: (name: string) => ["files_list", "file_read", ...(saving ? ["file_save"] : [])].includes(name),
  async listFiles() { probe.asked.push("files_list"); set({ listing: false, list: { paths: PATHS, cut: false }, note: null }); },
  async openFile(path: string) { probe.asked.push(`file_read ${path}`); set({ file: FILES[path] ?? null, reading: null }); },
  closeFile() { probe.asked.push("close"); set({ file: null, reading: null }); },
  draftOf: (chat: string, path: string) => (draft?.chat === chat && draft.path === path ? draft : null),
  editFile(text: string) {
    const file = files?.file;
    if (!file?.hash || (draft && draft.state !== "editing")) return;
    setDraft(draft ? { ...draft, text } : { chat: CHAT, path: file.path, text, base: file.hash, state: "editing", theirs: null, found: null, gone: false });
  },
  async saveFile() {
    if (!draft) return;
    probe.asked.push(`file_save ${draft.path}`);
    if (next.__next === "saved") { set({ file: { ...files!.file!, content: draft.text, hash: "d".repeat(64) } }); return setDraft(null); }
    setDraft(next.__next === "conflict" ? { ...draft, state: "conflict", theirs: "c".repeat(64) } : { ...draft, state: "unknown" });
  },
  async overwriteFile() { probe.asked.push("overwrite"); setDraft(null); },
  keepEditing() { if (draft) setDraft({ ...draft, state: "editing", theirs: null }); },
  async loadFromMachine() { probe.asked.push("load"); setDraft(null); },
  discardDraft() { setDraft(null); },
  async lookAgain(path: string) { probe.asked.push(`look ${path}`); if (draft) setDraft({ ...draft, state: "editing", found: "edits" }); },
} as unknown as MacRemote;

function Card() {
  const shown = useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => files);
  return (
    <>
      <MachineFilesPanel remote={remote} files={shown} chat={CHAT} machine="Studio Mac" note={(n) => <p className="mcs-note warn" role="status">{t(`machines.note.${n}` as Parameters<typeof t>[0])}</p>} />
      <MachineDrafts remote={remote} drafts={draft ? [draft] : []} machine="Studio Mac" shown={shown?.file?.hash && saving ? { chat: CHAT, path: shown.file.path } : null} />
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <div style={{ background: "var(--bg)", minHeight: "100vh" }}>
    {/* The chat sheet's own wrappers (src/machines/MachineChat.tsx), so the card is styled as it is in the sheet. */}
    <section className="mcs" style={{ position: "relative", left: 0, width: 800, margin: "0 auto", minHeight: "100vh" }}>
      <div className="mcs-body"><Card /></div>
    </section>
  </div>,
);
