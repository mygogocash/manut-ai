// Close Window (⌘W) on macOS is manut's own menu item (src-tauri app_menu.rs): the shell sends `menu-close` and the
// page decides. A split pane with the keyboard (a TERMINALS split, or a bottom-panel tab of several panes) closes, as
// the ⌘W key in it does. A TERMINALS terminal on its own closes its session when that close can be undone (Settings ›
// Terminal › Undo window after closing; the toast brings it back), as a terminal app closes a tab, or when it has
// ended; anything else asks the shell to close the window, as the system item did (with the undo window Off, a running
// agent is not ended on ⌘W). A press that the page already took as a pane key does not close a second pane when the
// menu hears the same press.
//
// With a second window (item 163l) the shell no longer sends Close Window to every window. It keeps one request for the window that has the
// keyboard and sends that window a hint, and this page acts only when the shell hands it that request (windows/menuRequest.ts), once: a hint
// an event of the page's own made, a hint for the other window, and the repeat of a hint whose request was taken, close nothing.
import { getStore } from "../state/store";
import { shellMenu } from "../windows/menuRequest";
import { closePane, getTermPanel } from "../terminal/state";
import { getSplit, groupOf, splitPaneOf } from "../sessions/splitState";

/** How long after a pane closed on the key the menu's Close counts as the same press. */
const SAME_PRESS_MS = 300;
let lastPaneClose = -Infinity;

/** A pane closed on the ⌘W key now (the menu may hear the same press). */
export function markPaneClosed(): void {
  lastPaneClose = performance.now();
}

const paneJustClosed = (): boolean => performance.now() - lastPaneClose < SAME_PRESS_MS;

// One press, one close: a held ⌘W repeats, and the menu hears every repeat. Without this each repeat would close the
// next session that comes to the front, then the window. While ⌘W stays down after it closed something, the menu's
// Close Window does nothing; letting go of W or ⌘ (or the window losing focus) ends the press.
// A hold that began in the other window and outlives it reaches this page as repeats with no key-down before them: the first repeat counts
// as the press, so it closes at most one thing here (item 163p).
const MENU_FIRST_MS = 60;
let wHeld = false;
let closedThisPress = false;
let lastMenuClose = -Infinity;
const isCloseKey = (e: KeyboardEvent) => e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && (e.code === "KeyW" || e.key.toLowerCase() === "w");

function watchCloseKey(): void {
  addEventListener(
    "keydown",
    (e) => {
      // A repeat of a press this page saw begin is the same press. A repeat with no press held is a hold that began in the other window and
      // outlived it (item 163p, the lead's review of 163l): the key went down there, so this page never saw it go down, and the menu's
      // Close Window reaches main for each repeat from now on. The first repeat arms the guard as a press would, so that hold closes at
      // most one thing here and the rest of its repeats close nothing.
      if (!isCloseKey(e) || (e.repeat && wHeld)) return;
      wHeld = true;
      // the menu may have heard this press a moment before the page did (a few ms; a second press is slower)
      closedThisPress = performance.now() - lastMenuClose < MENU_FIRST_MS;
    },
    true,
  );
  const up = (e: KeyboardEvent) => {
    if (e.key === "Meta" || e.code === "KeyW" || e.key.toLowerCase() === "w") wHeld = false;
  };
  addEventListener("keyup", up, true);
  addEventListener("blur", () => (wHeld = false));
}

type Target = { kind: "split"; session: string } | { kind: "session"; session: string } | { kind: "panel"; pane: number } | { kind: "window" };

/** What Close Window closes, from where the keyboard is: a TERMINALS split pane, a TERMINALS session, a bottom-panel
 *  pane, or the window. */
function closeTarget(active: Element | null): Target {
  const panel = active?.closest?.(".termpanel");
  if (panel) {
    const p = getTermPanel();
    const tab = p.tabs.find((t) => t.key === p.active);
    if (p.open && tab && tab.panes.length > 1) return { kind: "panel", pane: tab.focus };
    return { kind: "window" };
  }
  const ui = getStore().getState().ui;
  // the pane that holds the keyboard, as the ⌘W key in it decides (not the pane last clicked)
  const at = ui.view === "session" ? splitPaneOf(active, ui.session) : null;
  if (at && groupOf(getSplit().groups, at)) return { kind: "split", session: at };
  // the open TERMINALS session's own terminal, with the keyboard
  const own = ui.view === "session" && ui.session ? active?.closest?.(`[data-testid="terminal"][data-session="${ui.session}"]`) : null;
  if (own && ui.session) return { kind: "session", session: ui.session };
  return { kind: "window" };
}

async function closeWindow(): Promise<void> {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("window_close");
    return;
  }
  // the mock host: recorded for the tests
  const w = window as unknown as { __manutWindowCloses?: number };
  w.__manutWindowCloses = (w.__manutWindowCloses ?? 0) + 1;
}

/** The menu's Close Window was chosen (or ⌘W reached the menu); `heard` is when the hint came. */
async function onMenuClose(heard = performance.now()): Promise<void> {
  lastMenuClose = heard;
  if (wHeld && closedThisPress) return;
  if (wHeld) closedThisPress = true;
  if (paneJustClosed()) return;
  const to = closeTarget(document.activeElement);
  if (to.kind === "panel") closePane(to.pane);
  else if (to.kind === "split") {
    const { leaveSplit } = await import("../sessions/SplitView");
    leaveSplit(to.session);
  } else if (to.kind === "session") {
    const { closeLone } = await import("../sessions/SplitView");
    if (!closeLone(to.session)) await closeWindow();
  } else await closeWindow();
}

/** The shell's hint that the menu has a request for this window: it is acted on only if the shell hands the request over. The press
 *  guard reads when the hint came, not when the shell answered, so the answer's own delay changes nothing about which press this is. */
async function onMenuHint(): Promise<void> {
  const heard = performance.now();
  if ((await shellMenu.take()) !== "close") return;
  await onMenuClose(heard);
}

let listening = false;
/** Hear the shell's `menu-close` (once per page). The mock host gets `window.__manutMenuClose()` instead. */
export function listenMenuClose(): void {
  if (listening || typeof window === "undefined") return;
  listening = true;
  watchCloseKey();
  if (!("__TAURI_INTERNALS__" in window)) {
    (window as unknown as { __manutMenuClose?: () => Promise<void> }).__manutMenuClose = onMenuClose;
    return;
  }
  shellMenu.listen(() => void onMenuHint()).catch(() => {
    listening = false;
  });
}
