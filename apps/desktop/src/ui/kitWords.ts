// The kit's controls say a few words of their own (a field's count, a toast's Undo, a skeleton's loading lines), and the
// kit has no dictionary (packages/ui-kit/src/words.tsx). These are those words from the desktop's, in the person's
// language: hand them to the controls once with `<KitWordsProvider words={kitWords()}>` (item 321; the kit gallery,
// e2e/kit-gallery.tsx, does; the app's root will once a page uses the controls).
import type { KitWords } from "@manut/ui-kit";
import { t, type Lang } from "../i18n";

export const kitWords = (l?: Lang): KitWords => ({
  left: (n) => t("ui.left", { n }, l),
  limit: (n) => t("ui.limit", { n }, l),
  undo: t("ui.undo", undefined, l),
  undoAvailable: (note) => t("ui.undoAvailable", { note }, l),
  loading: t("ui.loading", undefined, l),
  stillLoading: t("ui.stillLoading", undefined, l),
});
