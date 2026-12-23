// The test build of `dictionaries.ts` (vite.config.ts aliases it in under vitest): all five languages imported
// statically, so a test that reads `DICT.ko` straight after `import "./i18n"` finds it, as it did before the languages
// became lazy. The lazy path itself is tested in lazy.test.ts, which replaces this module with a controlled one.
import { en } from "./en";
import { ja } from "./ja";
import { ko } from "./ko";
import { th } from "./th";
import { zh } from "./zh";
import type { Dict } from "./dictionaries";
import type { Lang } from "./index";

export type { Dict };

export const startDictionaries = (): Partial<Record<Lang, Dict>> => ({ en, th, ja, ko, zh });

export const loaders: Record<Lang, () => Promise<Dict>> = {
  en: async () => en,
  th: async () => th,
  ja: async () => ja,
  ko: async () => ko,
  zh: async () => zh,
};
