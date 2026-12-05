// The quiet dot after the person's name when an update is ready (item 326, the flow's Updates: "A quiet dot on your name when one is
// ready", and for a screen reader "The dot on your name adds 'update ready' to its name"). It is a way to Settings › Updates and not a
// second Update button: the name opens the account menu, whose first item is Settings, so the dot only says there is something there
// to find.
//
// It reads the store the side menu's Update button and the Updates page read (updateState.ts), so the three agree. It shows for a version
// that is ready and for nothing else: a download going on, a restart and a download that failed are the button's and the page's to say,
// and a dot that stayed through them would say "ready" while the page said "downloading".
//
// The name's button is named by its aria-label (SidePop.tsx), which a screen reader reads in place of what is inside the button, so
// "update ready" is said in that label (`accountName`) and the dot is for the eye alone.
import { t } from "../i18n";
import { useUpdates } from "./updateState";

/** Whether a version is ready to install: the one state the dot is for. */
export const useUpdateReady = (): boolean => useUpdates().state.kind === "ready";

/** The account button's accessible name: the name the menu gives it, and "update ready" after it while a version is ready. */
export const accountName = (label: string, ready: boolean): string => (ready ? `${label}, ${t("upd.dotName")}` : label);

/** The dot itself, drawn after the person's name. */
export function UpdateDot({ ready }: { ready: boolean }) {
  return ready ? <span className="acct-dot" aria-hidden="true" data-testid="update-dot" /> : null;
}
