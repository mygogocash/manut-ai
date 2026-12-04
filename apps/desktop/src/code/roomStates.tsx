// The Code room's own states (item 328; docs/design/redesign/flows/code.md, "Choose your view", States), with the flow's words:
//
// - Loading: two cards in the shape of what is coming, while this Mac has not yet said which coding agents it has and the project has no
//   lane to show. Lanes are this Mac's own and are drawn at once; only the agents are asked for, and the box that starts a lane needs
//   them. Under the design system's 300 ms nothing is drawn but the words a screen reader is given (the Skeleton component's rule).
// - Error: what stands in for the room when drawing it threw (ui/ErrorBoundary.tsx): the lanes run in the shell whatever the page does,
//   so "Kit keeps working" is true, and Try again draws the room once more.
// - Offline: a line at the top of the column while the window has no connection. The lanes stay as they are on this Mac, and Kit's coding
//   agents need the internet to keep going, which is what the line says; nothing is held back by it.
//
// No permission is not a state here: Code runs on the person's own Mac, in their folders and on their own coding plan, whatever their
// role in a shop, which is why the People page has no "Use Code" to grant (docs/code-editor.md, "How the app knows today"), so no one at
// this Mac is kept out of it.
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { t } from "../i18n";
import { ErrorBoundary } from "../ui/ErrorBoundary";

/** How long a load runs before its cards are drawn (the Skeleton component: under 300 ms, show nothing). */
export const LOADING_AFTER_MS = 300;

/** The two loading cards, each a title, a tag and two lines. */
const CARD_LINES: readonly (readonly [number, number, number])[] = [
  [62, 30, 84],
  [48, 34, 70],
];

export function RoomLoading({ after = LOADING_AFTER_MS }: { after?: number }) {
  const [shown, setShown] = useState(after <= 0);
  useEffect(() => {
    if (after <= 0) return;
    const id = window.setTimeout(() => setShown(true), after);
    return () => window.clearTimeout(id);
  }, [after]);
  return (
    <div className="room-skel" role="status" aria-busy="true" data-testid="room-loading" data-shown={shown || undefined}>
      <span className="vh">{t("room.loading")}</span>
      {shown &&
        CARD_LINES.map(([a, b, c], i) => (
          <div className="room-skel-card" key={i} aria-hidden="true">
            <div className="skel mo-loading" style={{ "--w": `${a}%` } as CSSProperties} />
            <div className="skel mo-loading" style={{ "--w": `${b}%` } as CSSProperties} />
            <div className="skel mo-loading" style={{ "--w": `${c}%` } as CSSProperties} />
          </div>
        ))}
    </div>
  );
}

/** What the room is when drawing it threw: the flow's words, and Try again, which draws it once more. */
export function RoomFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="banner err" role="alert" data-testid="room-error">
      <span className="grow">{t("room.error")}</span>
      <button type="button" className="btn" onClick={onRetry} data-testid="room-error-retry">
        {t("room.retry")}
      </button>
    </div>
  );
}

/** The room's guard: what is inside it is drawn as it is until drawing it throws, and then the flow's words with Try again stand in its
 *  place. The error is kept, masked, for Report a problem, as every part's is (ui/ErrorBoundary.tsx). */
export function RoomGuard({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary source="page" fallback={(_e, retry) => <RoomFailed onRetry={retry} />}>
      {children}
    </ErrorBoundary>
  );
}

/** The line at the top of the room while the window is offline. */
export function RoomOffline() {
  return (
    <p className="banner room-offline" role="status" data-testid="room-offline">
      {t("room.offline")}
    </p>
  );
}
