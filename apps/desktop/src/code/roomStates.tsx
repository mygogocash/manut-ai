// The Code room's own states (item 328; docs/design/redesign/flows/code.md, "Choose your view", States), with the flow's words, drawn
// by the kit's state patterns (packages/ui-kit, item 321; the board's Loading, Error and Offline, as e2e/kit-gallery.tsx draws them):
//
// - Loading: the kit's skeleton, as two cards in the shape of what is coming, while this Mac has not yet said which coding agents it has
//   and the project has no lane to show. Lanes are this Mac's own and are drawn at once; only the agents are asked for, and the box that
//   starts a lane needs them. The skeleton keeps its own times: nothing for 0.2s, the room's words to a screen reader after a second,
//   and the kit's slow line after ten.
// - Error: what stands in for the room when drawing it threw (ui/ErrorBoundary.tsx), the kit's banner in its bad tone with the board's
//   alert icon and Try again. The lanes run in the shell whatever the page does, so "Kit keeps working" is true; the room cannot be
//   used until it is drawn again, so a screen reader hears it at once.
// - Offline: the kit's banner in its warn tone at the top of the column while the window has no connection, said once as the board's
//   short "Offline.". The lanes stay as they are on this Mac, and Kit's coding agents need the internet to keep going, which is what the
//   line says; nothing is held back by it.
//
// Each control says its words in the person's language: the room's own, and for the slow line and "Offline." the kit's patterns' from
// the desktop's dictionaries, handed over here, so the room needs no word from the kit's English.
//
// No permission is not a state here: Code runs on the person's own Mac, in their folders and on their own coding plan, whatever their
// role in a shop, which is why the People page has no "Use Code" to grant (docs/code-editor.md, "How the app knows today"), so no one at
// this Mac is kept out of it.
import { Banner, Button, Skeleton } from "@manut/ui-kit";
import type { ReactNode } from "react";
import { t } from "../i18n";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { Icon } from "../ui/icons";

/** The two loading cards, each a title, a tag and a line, as parts of the card's width. */
const CARD_LINES: readonly (readonly [number, number, number])[] = [
  [62, 30, 84],
  [48, 34, 70],
];

/** The shapes of the two loading cards, drawn with the kit's skeleton block. */
export function RoomLoadingCards() {
  return (
    <div className="room-skel">
      {CARD_LINES.map((widths, i) => (
        <div className="room-skel-card" key={i}>
          {widths.map((w, j) => (
            <span className="k-skel" style={{ width: `${w}%` }} key={j} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function RoomLoading() {
  return (
    <Skeleton label={t("room.loading")} slow={t("ui.stillLoading")} testId="room-loading">
      <RoomLoadingCards />
    </Skeleton>
  );
}

/** What the room is when drawing it threw: the flow's words, and Try again, which draws it once more. */
export function RoomFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <Banner
      tone="bad"
      icon={<Icon name="circle-alert" />}
      say={t("room.error")}
      urgent
      action={
        <Button onClick={onRetry} testId="room-error-retry">
          {t("room.retry")}
        </Button>
      }
      testId="room-error"
    >
      {t("room.error")}
    </Banner>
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
    <Banner tone="warn" say={t("states.offline.say")} testId="room-offline">
      {t("room.offline")}
    </Banner>
  );
}
