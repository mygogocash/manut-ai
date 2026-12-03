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
import type { FilesView, MacRemote, RemoteFile } from "@manut/machine-client";
import { setLang, t } from "../src/i18n";
import { MachineFilesPanel } from "../src/machines/Files";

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
const remote = {
  get view() { return view; },
  may: (name: string) => ["files_list", "file_read"].includes(name),
  async listFiles() { probe.asked.push("files_list"); set({ listing: false, list: { paths: PATHS, cut: false }, note: null }); },
  async openFile(path: string) { probe.asked.push(`file_read ${path}`); set({ file: FILES[path] ?? null, reading: null }); },
  closeFile() { probe.asked.push("close"); set({ file: null, reading: null }); },
} as unknown as MacRemote;

function Card() {
  const shown = useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => files);
  return <MachineFilesPanel remote={remote} files={shown} note={(n) => <p className="mcs-note warn" role="status">{t(`machines.note.${n}` as Parameters<typeof t>[0])}</p>} />;
}

createRoot(document.getElementById("root")!).render(
  <div style={{ background: "var(--bg)", minHeight: "100vh" }}>
    {/* The chat sheet's own wrappers (src/machines/MachineChat.tsx), so the card is styled as it is in the sheet. */}
    <section className="mcs" style={{ position: "relative", left: 0, width: 800, margin: "0 auto", minHeight: "100vh" }}>
      <div className="mcs-body"><Card /></div>
    </section>
  </div>,
);
