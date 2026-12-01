import { useSyncExternalStore } from "react";
import { t, type Key } from "../i18n";
import type { WindowBridge } from "./bridge";
import { LaneHost, type LaneClient } from "./LaneView";
import type { SecondaryModel } from "./secondaryModel";

// The words of each screen, by key: every one is in all four dictionaries (i18n/<lang>/second.ts).
const WORDS = {
  loading: ["second.loadingTitle", "second.loadingNote"],
  disconnected: ["second.disconnectedTitle", "second.disconnectedNote"],
  failed: ["second.failedTitle", "second.failedNote"],
} as const satisfies Record<string, readonly [Key, Key]>;

/** A second window's screens: one message in the app's own tokens for the wait for main's first view, for a window that cannot reach main
 *  and for a view that cannot be shown (item 163f), and, once main has answered, the lane itself (item 163g, LaneView.tsx). The messages
 *  have no button, since a read that fails is tried again by the client. Everything drawn from main is text. */
export function SecondaryView({ model, client, bridge }: { model: SecondaryModel; client: LaneClient; bridge: Pick<WindowBridge, "receipt"> }) {
  const screen = useSyncExternalStore(model.subscribe, model.getSnapshot, model.getSnapshot);
  if (screen.kind === "ready") return <LaneHost client={client} bridge={bridge} stale={screen.stale} />;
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
