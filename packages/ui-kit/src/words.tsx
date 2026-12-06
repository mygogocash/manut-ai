// The few words the controls say themselves: a field's count near its limit, a toast's Undo, a skeleton's slow line.
// Every other word a control shows is its caller's (a label, a toast's sentence), already in the person's language. The
// kit has no dictionary of its own, so the host hands these over once from its own (the desktop's `kitWords()` reads
// them from src/i18n in all four languages); English is only what a host that hands none over gets.
import { createContext, useContext, type ReactNode } from "react";

export interface KitWords {
  /** Near a field's limit: "12 left". */
  left: (n: number) => string;
  /** Past a field's limit, in words rather than a cut: "Up to 80 characters." */
  limit: (n: number) => string;
  /** A toast's undo button. */
  undo: string;
  /** What a screen reader hears for a toast that can be undone, its note and its action: "Removed. Undo available."
   *  The whole sentence is the dictionary's, since how the two join is the language's. */
  undoAvailable: (note: string) => string;
  /** Said once when a skeleton has shown for a second and its caller named nothing: "Loading." */
  loading: string;
  /** Shown under a skeleton after ten seconds: "Still loading. You can leave this page." */
  stillLoading: string;
}

export const ENGLISH: KitWords = {
  left: (n) => `${n} left`,
  limit: (n) => `Up to ${n} characters.`,
  undo: "Undo",
  undoAvailable: (note) => `${note}. Undo available.`,
  loading: "Loading.",
  stillLoading: "Still loading. You can leave this page.",
};

const Words = createContext<KitWords>(ENGLISH);

/** Hands the controls inside it their words in the person's language. */
export function KitWordsProvider({ words, children }: { words: KitWords; children: ReactNode }) {
  return <Words value={words}>{children}</Words>;
}

export const useKitWords = (): KitWords => useContext(Words);
