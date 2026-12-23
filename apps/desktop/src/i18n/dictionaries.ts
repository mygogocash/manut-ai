// Where the dictionaries come from at run time (item rfb1). English is imported statically: it is the fallback for a
// missing key, so it is always in place. Every other language is its own chunk, fetched by `loadLang` only when it is
// the active language at start or when the person changes to it, so a window no longer carries the three dictionaries
// it will not show (1.7 MiB raw of the start path, measured in docs/decisions/rfb1-lazy-dictionaries.md).
//
// The unit tests read every language synchronously (`DICT.ja[...]`), so vite.config.ts aliases this file to
// `dictionaries.eager.ts` under vitest; that file has the same two exports with all five languages in place.
import { en } from "./en";
import type { Key, Lang } from "./index";

export type Dict = Record<Key, string>;

/** The dictionaries in place before anything is loaded: English alone. */
export const startDictionaries = (): Partial<Record<Lang, Dict>> => ({ en });

/** How each language is fetched. A rejection (a chunk that cannot be read) is `loadLang`'s to handle. */
export const loaders: Record<Lang, () => Promise<Dict>> = {
  en: async () => en,
  th: async () => (await import("./th")).th,
  ja: async () => (await import("./ja")).ja,
  ko: async () => (await import("./ko")).ko,
  zh: async () => (await import("./zh")).zh,
};
