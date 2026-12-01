// An manut terminal link opened from outside manut (the OS hands `manut://terminal/<id>` to the desktop app; the shell
// checks its shape and sends the bare id, term_link.rs): open that TERMINALS session, or say the terminal is not on
// this computer. Links that arrived before the page listened are taken once at start. In the browser build (mock
// host) `window.__manutOpenTermLink(url)` stands in for the OS.
import { useEffect, useState } from "react";
import { getStore } from "../state/store";
import { t } from "../i18n";
import { getSessions } from "./sessions";
import { isLinkId, parseTermLink } from "./termLink";
import { inTauri } from "../lib/tauri";
import { bringForward, bringLaneForward, bringMainForward, secondWindowHeld } from "../windows/holder";


type Gone = () => void;
const goneListeners = new Set<Gone>();

/** The app has put back what was open before the restart (after that, nothing moves the view on its own). */
let resumedDone = false;

/** Open the session holding link id `id`; false (and the "not on this computer" note) when none does. A link that
 *  arrives while manut is still putting back the last view (it was opened with the link) is opened again once that is
 *  done, so the restored view does not cover it. */
export function openTermLinkId(id: string): boolean {
  const r = isLinkId(id) ? getSessions().byLink(id) : null;
  if (!r || r.status === "draft") {
    for (const f of [...goneListeners]) f();
    return false;
  }
  const store = getStore();
  store.actions.openSession(r.id);
  if (!resumedDone) void store.resumed.then(() => store.actions.openSession(r.id));
  return true;
}

/** A link the shell sent main's page: the window that holds the terminal comes forward, and nothing else moves. A terminal shown in the
 *  second window comes forward there and main stays where it is (item 163l), and so does a lane the window holds (item 163p: the store's
 *  open of a session would raise that window and the page would then raise main over it, hiding what the link was for). Any other link
 *  opens its session in main, and main comes forward when the shell left that to the page, which it does while the second window is held
 *  (term_link.rs `raises_main`): the shell cannot tell which session a link's id names. A lane whose window cannot come forward is given
 *  back and opened in main like any other. A link to a terminal this computer does not have shows its note in main, so main comes
 *  forward for that as well. */
export async function followTermLink(id: string): Promise<void> {
  const r = isLinkId(id) ? getSessions().byLink(id) : null;
  if (r && r.status !== "draft") {
    if (await bringForward({ kind: "session-terminal", sessionId: r.id })) return;
    if (await bringLaneForward(r.id)) return;
  }
  openTermLinkId(id);
  if (await secondWindowHeld()) await bringMainForward();
}

let started = false;

/** Once per page load: take the links waiting in the shell, then follow new ones. */
export function startTermLinks(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  void getStore().resumed.then(() => (resumedDone = true));
  if (!inTauri()) {
    (window as unknown as { __manutOpenTermLink?: (url: string) => boolean }).__manutOpenTermLink = (url) => {
      const id = parseTermLink(url);
      return id ? openTermLinkId(id) : false;
    };
    return;
  }
  void Promise.all([import("@tauri-apps/api/event"), import("@tauri-apps/api/core")])
    .then(async ([{ listen }, { invoke }]) => {
      await listen<string>("term-link", (e) => void followTermLink(String(e.payload)));
      const waiting = await invoke<string[]>("term_link_take");
      for (const id of waiting) void followTermLink(id);
    })
    .catch(() => undefined);
}

/** "Terminal not on this computer" for a moment after a link to a session manut does not have was opened. */
export function TermLinkGone() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const on = () => {
      setShown(true);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setShown(false), 4000);
    };
    goneListeners.add(on);
    return () => {
      goneListeners.delete(on);
      if (timer) clearTimeout(timer);
    };
  }, []);
  if (!shown) return null;
  return (
    <div className="tlink-gone" role="status" data-testid="term-link-gone">
      {t("tlink.gone")}
    </div>
  );
}
