// The View preview card of a machine's coding chat (src/machines/Preview.tsx) over a stand-in machine, for
// machine-preview.spec.ts to drive in a real browser. The machine here is the app's own `MachineViews` (src/remote/views.ts)
// with the native window replaced by a recorder, and the client is the shared `MachinePreview`, so the chunking, the pace and
// the Take control gate are the real ones; only the pixels are made here (a canvas) and the window's calls are written down.
// `?theme=` picks the theme. The page's picture changes when the spec raises `__probe.version`.
import { createRoot } from "react-dom/client";
import "../src/theme/tokens.css";
import "../src/theme/base.css";
import "../src/theme/motion.css";
import "../src/settings/settings.css";
import "../src/machines/machines.css";
import { MachinePreview, type MacRemote } from "@manut/machine-client";
import { toBase64Url } from "@manut/remote-channel";
import { setLang } from "../src/i18n";
import { MachinePreviewPanel } from "../src/machines/Preview";
import { MachineViews, viewAction, type ViewHost } from "../src/remote/views";

export interface Probe {
  /** The ports the person asked to view. */
  opened: number[];
  /** What the client sent the machine, by name and fields. */
  sent: [string, Record<string, unknown>][];
  /** What the machine's window was asked to do: its control, its input, its close. */
  native: unknown[][];
  /** How many pictures the window was asked for. */
  pictures: number;
  /** The look of the page: a new number is a new picture. */
  version: number;
  /** The machine refuses a picture for want of a passkey, as it does once Work's 15 minutes without an act have passed. It
   *  does not ask: nobody answers a challenge for a poll (item 108l). */
  idle: boolean;
  /** The machine refuses to open a window. */
  refuseOpen: boolean;
  preview: MachinePreview | null;
}
const probe: Probe = { opened: [], sent: [], native: [], pictures: 0, version: 1, idle: false, refuseOpen: false, preview: null };
(window as unknown as { __probe: Probe }).__probe = probe;

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = params.get("theme") === "light" ? "light" : "dark";
setLang("en");

const WIDTH = 440, HEIGHT = 300;
/** A real PNG made in the page. A band of seeded noise keeps it well over one 32 KiB chunk, so a picture arrives in several. */
async function raster(version: number): Promise<Uint8Array> {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH; canvas.height = HEIGHT;
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#f7f3ea"; g.fillRect(0, 0, WIDTH, HEIGHT);
  g.fillStyle = "#1d3b2f"; g.fillRect(0, 0, WIDTH, 40);
  g.fillStyle = "#ffffff"; g.font = "20px sans-serif"; g.fillText("Shop preview", 12, 27);
  g.fillStyle = "#222222"; g.font = "16px sans-serif"; g.fillText(`page look ${version}`, 20, 76);
  g.fillStyle = "#c2410c"; g.fillRect(20, 236, 150, 44);
  const noise = g.createImageData(WIDTH, 120);
  let seed = (version * 2654435761) >>> 0;
  for (let i = 0; i < noise.data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    noise.data[i] = seed >>> 24; noise.data[i + 1] = (seed >>> 16) & 255; noise.data[i + 2] = (seed >>> 8) & 255; noise.data[i + 3] = 255;
  }
  g.putImageData(noise, 0, 100);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("no png"))), "image/png"));
  return new Uint8Array(await blob.arrayBuffer());
}

const host: ViewHost = {
  open: async () => { if (probe.refuseOpen) throw new Error("no_preview"); return { view: "native-1" }; },
  picture: async () => { probe.pictures++; return { mime: "image/png", data: toBase64Url(await raster(probe.version)), width: WIDTH, height: HEIGHT }; },
  control: async (_view, held) => { probe.native.push(["control", held]); },
  input: async (_view, input) => { probe.native.push(["input", input]); return true; },
  close: async () => { probe.native.push(["close"]); },
};
const views = new MachineViews(host, { set: (run, ms) => setTimeout(run, ms), clear: (timer) => clearTimeout(timer as number) });

const view = { phase: "paired", operation: { busy: false, note: null, confirm: null } };
const remote = {
  get view() { return view; },
  may: (name: string) => ["view_open", "view_input", "view_close"].includes(name),
  async openPreview(port: number) {
    probe.opened.push(port);
    // A target as the machine's server passes it (src/remote/serve.ts). A refused opening, thrown or answered by its word (a
    // second view of one port on one session, item 110a, or the Mac's one preview window, item 110b), opens nothing.
    const opened = await views.open("device", "session", { port }, () => null).catch(() => null);
    if (opened === null || typeof opened === "string") return null;
    const id = opened.view;
    const preview = new MachinePreview(id, async (name, fields) => {
      probe.sent.push([name, fields]);
      if (name === "view_close") { await views.closeOwned("device", "session", id); return { t: "done" }; }
      const action = viewAction(fields.action);
      if (!action) return { t: "refused", reason: "malformed" };
      if (probe.idle && action.kind === "picture") return { t: "refused", reason: "passkey_required" };
      const reply = await views.action("device", "session", id, action);
      // As the server answers: nothing done is not taken, and one of the view's own words is refused under that word.
      if (reply === null) return { t: "refused", reason: "not_taken" };
      return typeof reply === "string" ? { t: "refused", reason: reply } : { t: "done", ...reply };
    });
    probe.preview = preview;
    return preview;
  },
} as unknown as MacRemote;

createRoot(document.getElementById("root")!).render(
  <div style={{ background: "var(--bg)", minHeight: "100vh" }}>
    {/* The chat sheet's own wrappers (src/machines/MachineChat.tsx), so the card is styled as it is in the sheet. */}
    <section className="mcs" style={{ position: "relative", left: 0, width: 800, margin: "0 auto", minHeight: "100vh" }}>
      <div className="mcs-body"><MachinePreviewPanel remote={remote} /></div>
    </section>
  </div>,
);
