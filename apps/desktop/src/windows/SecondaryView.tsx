import { useSyncExternalStore } from "react";
import { t, type Key } from "../i18n";
import type { SecondaryModel } from "./secondaryModel";

// The words of each screen, by key: every one is in all four dictionaries (i18n/<lang>/second.ts).
const WORDS = {
  loading: ["second.loadingTitle", "second.loadingNote"],
  disconnected: ["second.disconnectedTitle", "second.disconnectedNote"],
  failed: ["second.failedTitle", "second.failedNote"],
} as const satisfies Record<string, readonly [Key, Key]>;

/** A second window's minimal screens (item 163f): one message in the app's own tokens, for the wait for main's first snapshot, for a
 *  window that cannot reach main, and for a view that cannot be shown. Once main has answered, the lane's own title; the lane view
 *  itself is 163g's. There is no button: a read that fails is tried again by the client, and the window's own close button ends it.
 *  Everything drawn from main is text. */
export function SecondaryView({ model }: { model: SecondaryModel }) {
  const screen = useSyncExternalStore(model.subscribe, model.getSnapshot, model.getSnapshot);
  if (screen.kind === "ready") {
    return (
      <main className="second" data-testid="second-window" data-screen="ready">
        {screen.title ? <h1 className="second-title">{screen.title}</h1> : null}
      </main>
    );
  }
  const [title, note] = WORDS[screen.kind];
  return (
    <main className="second" data-testid="second-window" data-screen={screen.kind} aria-busy={screen.kind === "loading"}>
      <h1 className="second-title">{t(title)}</h1>
      <p className="second-note" role={screen.kind === "failed" ? "alert" : "status"}>
        {t(note)}
      </p>
    </main>
  );
}
