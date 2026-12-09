import { useSyncExternalStore } from "react";
import { t, type Key } from "../i18n";
import type { WindowBridge } from "./bridge";
import type { CoreFeed } from "./coreFeed";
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
export function SecondaryView({ model, client, bridge, feed = null }: { model: SecondaryModel; client: LaneClient; bridge: Pick<WindowBridge, "receipt">; feed?: CoreFeed | null }) {
  const screen = useSyncExternalStore(model.subscribe, model.getSnapshot, model.getSnapshot);
  if (screen.kind === "ready") return <LaneHost client={client} bridge={bridge} stale={screen.stale} feed={feed} />;
  return <Message kind={screen.kind} />;
}

/** The screens a window draws before its view can be: item 163f's messages, and once main has answered the ready screen's landmark with
 *  the view's title. A terminal's window draws this until its display has taken in the first screen (item 163j, terminalPage.tsx), so it
 *  holds no lane client and reads no receipt (merged onto 163g's lane view in train 18). */
export function WaitScreen({ model }: { model: SecondaryModel }) {
  const screen = useSyncExternalStore(model.subscribe, model.getSnapshot, model.getSnapshot);
  if (screen.kind === "ready") {
    return (
      <main className="second" data-testid="second-window" data-screen="ready">
        {screen.title ? <h1 className="second-title">{screen.title}</h1> : null}
      </main>
    );
  }
  return <Message kind={screen.kind} />;
}

function Message({ kind }: { kind: keyof typeof WORDS }) {
  const [title, note] = WORDS[kind];
  return (
    <main className="second" data-testid="second-window" data-screen={kind} aria-busy={kind === "loading"}>
      <h1 className="second-title">{t(title)}</h1>
      <p className="second-note" role={kind === "failed" ? "alert" : "status"}>
        {t(note)}
      </p>
    </main>
  );
}
