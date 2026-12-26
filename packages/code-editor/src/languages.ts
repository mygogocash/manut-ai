// The editor's language packs, each loaded through a dynamic import on the first file of its kind (item rfb7). The @lezer parsers
// were about 280 KiB of the editor's chunk and were all fetched for the first file whatever its kind; now a `.py` file fetches
// only the Python pack. The editor shows the text plain at once and adds the highlighting when the pack arrives.
import type { Extension } from "@codemirror/state";
import type { LanguageSupport } from "@codemirror/language";

export type LanguagePack = "javascript" | "json" | "html" | "css" | "markdown" | "python" | "rust";
type MakeSupport = (path: string) => LanguageSupport;

const JS_EXTENSIONS = ["js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts"];
const TS_EXTENSIONS = ["ts", "tsx", "mts", "cts"];

const FENCE_ALIASES: Readonly<Record<string, { readonly pack: LanguagePack; readonly ext: string }>> = {
  js: { pack: "javascript", ext: "js" },
  javascript: { pack: "javascript", ext: "js" },
  mjs: { pack: "javascript", ext: "mjs" },
  cjs: { pack: "javascript", ext: "cjs" },
  jsx: { pack: "javascript", ext: "jsx" },
  ts: { pack: "javascript", ext: "ts" },
  typescript: { pack: "javascript", ext: "ts" },
  mts: { pack: "javascript", ext: "mts" },
  cts: { pack: "javascript", ext: "cts" },
  tsx: { pack: "javascript", ext: "tsx" },
  json: { pack: "json", ext: "json" },
  jsonc: { pack: "json", ext: "json" },
  html: { pack: "html", ext: "html" },
  htm: { pack: "html", ext: "html" },
  xml: { pack: "html", ext: "html" },
  svg: { pack: "html", ext: "html" },
  css: { pack: "css", ext: "css" },
  md: { pack: "markdown", ext: "md" },
  markdown: { pack: "markdown", ext: "md" },
  py: { pack: "python", ext: "py" },
  python: { pack: "python", ext: "py" },
  rs: { pack: "rust", ext: "rs" },
  rust: { pack: "rust", ext: "rs" },
};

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

/** Maps a fenced code block language label (for example `ts`, `python`, `svg`) to its lazy language pack and synthetic filename. */
export function languageTargetForFence(fence: string | null): { readonly pack: LanguagePack; readonly path: string } | null {
  if (!fence) return null;
  const key = fence.trim().toLowerCase().split(/\s+/)[0] ?? "";
  const hit = FENCE_ALIASES[key];
  return hit ? { pack: hit.pack, path: `code.${hit.ext}` } : null;
}

export function languagePackForFence(fence: string | null): LanguagePack | null {
  return languageTargetForFence(fence)?.pack ?? null;
}

const loaders: Record<LanguagePack, () => Promise<MakeSupport>> = {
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

const loaded = new Map<LanguagePack, MakeSupport>();
const pending = new Map<LanguagePack, Promise<MakeSupport>>();

/** The cached LanguageSupport for a path whose pack has already loaded, or null when still cold. */
export function loadedLanguageSupport(path: string): LanguageSupport | null {
  const pack = languagePackFor(path);
  const make = pack ? loaded.get(pack) : undefined;
  return make ? make(path) : null;
}

/** The extension for a path whose pack has already loaded, so switching between files of loaded kinds is instant and sync. */
export function loadedLanguage(path: string): Extension | null {
  return loadedLanguageSupport(path);
}

/** Loads and caches the LanguageSupport for a path so both CodeMirror and read-only highlighting share one loader cache. */
export async function loadLanguageSupport(path: string): Promise<LanguageSupport | null> {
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

/**
 * Loads the pack for a path. Resolves to null for an unknown kind. A failed load rejects and is forgotten, so the next file of
 * that kind tries again; the caller keeps the file as plain text meanwhile. One request is shared by every caller in flight.
 */
export async function loadLanguage(path: string): Promise<Extension | null> {
  return loadLanguageSupport(path);
}

/** Test seam: forget what has loaded so a test starts cold. */
export function resetLanguagesForTest(): void { loaded.clear(); pending.clear(); }
export const languageLoadersForTest = loaders;
