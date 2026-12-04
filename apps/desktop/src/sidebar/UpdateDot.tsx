// The quiet dot after the person's name when an update is ready (item 326, the flow's Updates: "A quiet dot on your name when one is
// ready", and for a screen reader "The dot on your name adds 'update ready' to its name"). It is a way to Settings › Updates and not a
// second Update button: the name already opens Settings, so the dot only says there is something there to find.
//
// It reads the store the side menu's Update button and the Updates page read (updateState.ts), so the three agree. It shows for a version
// that is ready and for nothing else: a download going on, a restart and a download that failed are the button's and the page's to say,
// and a dot that stayed through them would say "ready" while the page said "downloading".
//
// It is its own component, with the hook inside it, so the side menu that draws it stays a plain function of its props.
import { t } from "../i18n";
import { useUpdates } from "./updateState";

export function UpdateDot() {
  const { state } = useUpdates();
  if (state.kind !== "ready") return null;
  return (
    <>
      <span className="acct-dot" aria-hidden="true" data-testid="update-dot" />
      {/* read after the name and "Settings" (the button's own `vh`), so the name is "Fon, Settings, update ready" */}
      <span className="vh">, {t("upd.dotName")}</span>
    </>
  );
}
