// The editor's language packs, each loaded through a dynamic import on the first file of its kind (item rfb7). The @lezer parsers
// were about 280 KiB of the editor's chunk and were all fetched for the first file whatever its kind; now a `.py` file fetches
// only the Python pack. The editor shows the text plain at once and adds the highlighting when the pack arrives.
import type { Extension } from "@codemirror/state";

export type LanguagePack = "javascript" | "json" | "html" | "css" | "markdown" | "python" | "rust";
type MakeExtension = (path: string) => Extension;

const JS_EXTENSIONS = ["js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts"];
const TS_EXTENSIONS = ["ts", "tsx", "mts", "cts"];

/** The pack a path needs, or null for a file kind with no language (plain text, as before). */
export function languagePackFor(path: string): LanguagePack | null {
  const ext = path.split(".").at(-1)?.toLowerCase();
  if (!ext) return null;
  if (JS_EXTENSIONS.includes(ext)) return "javascript";
  if (ext === "json") return "json";
  if (ext === "html" || ext === "htm") return "html";
  if (ext === "css") return "css";
  if (ext === "md" || ext === "markdown") return "markdown";
  if (ext === "py") return "python";
  if (ext === "rs") return "rust";
  return null;
}

const loaders: Record<LanguagePack, () => Promise<MakeExtension>> = {
  javascript: async () => {
    const { javascript } = await import("@codemirror/lang-javascript");
    return (path) => {
      const ext = path.split(".").at(-1)?.toLowerCase() ?? "";
      return javascript({ typescript: TS_EXTENSIONS.includes(ext), jsx: ext === "jsx" || ext === "tsx" });
    };
  },
  json: async () => { const { json } = await import("@codemirror/lang-json"); return () => json(); },
  html: async () => { const { html } = await import("@codemirror/lang-html"); return () => html(); },
  css: async () => { const { css } = await import("@codemirror/lang-css"); return () => css(); },
  markdown: async () => { const { markdown } = await import("@codemirror/lang-markdown"); return () => markdown(); },
  python: async () => { const { python } = await import("@codemirror/lang-python"); return () => python(); },
  rust: async () => { const { rust } = await import("@codemirror/lang-rust"); return () => rust(); },
};

const loaded = new Map<LanguagePack, MakeExtension>();
const pending = new Map<LanguagePack, Promise<MakeExtension>>();

/** The extension for a path whose pack has already loaded, so switching between files of loaded kinds is instant and sync. */
export function loadedLanguage(path: string): Extension | null {
  const pack = languagePackFor(path);
  const make = pack ? loaded.get(pack) : undefined;
  return make ? make(path) : null;
}

/**
 * Loads the pack for a path. Resolves to null for an unknown kind. A failed load rejects and is forgotten, so the next file of
 * that kind tries again; the caller keeps the file as plain text meanwhile. One request is shared by every caller in flight.
 */
export async function loadLanguage(path: string): Promise<Extension | null> {
  const pack = languagePackFor(path);
  if (!pack) return null;
  let make = loaded.get(pack);
  if (!make) {
    let request = pending.get(pack);
    if (!request) {
      request = loaders[pack]().then((made) => { loaded.set(pack, made); return made; }).finally(() => { pending.delete(pack); });
      pending.set(pack, request);
    }
    make = await request;
  }
  return make(path);
}

/** Test seam: forget what has loaded so a test starts cold. */
export function resetLanguagesForTest(): void { loaded.clear(); pending.clear(); }
export const languageLoadersForTest = loaders;
