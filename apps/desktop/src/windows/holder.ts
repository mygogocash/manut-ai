// Which window holds a lane or a terminal, for the places that move the person to it (item 163l, docs/second-window.md "Focus, keys, menus
// and closing"): Needs you, Home's Look first, the ask key, a notification's click, a row in a list, the palette, a terminal link. A lane
// or a terminal has one interactive display, so asking to be taken to one that is shown in the second window brings that window forward
// and does not move main, and a lane main shows is taken to as it always was.
//
// It is a leaf on purpose, as askDisplay.ts and displayState.ts are: the store, the notification code and the terminal links all ask here,
// and none of them may pull the window machinery in with it. The display (display.ts) installs the one forwarder that speaks to the shell.
// What comes forward is for what a person asked: nothing here is reached by a background event (an ask arriving, output, a turn ending),
// which show a notification and move nothing.
import { askDisplay } from "./askDisplay";
import { displayState } from "./displayState";
import type { Target } from "./protocol";
import { returnSessionTerminal, sessionAway, sessionWatchedAway } from "./termPlacement";

/** What the display lends the places that move the person: the shell's two focus commands, and the way a lane is given back. */
export interface Forwarder {
  /** The second window comes forward when it holds exactly `target`; false when it does not, or is gone. */
  forward(target: Target): Promise<boolean>;
  /** Main comes forward from wherever it is. */
  main(): Promise<void>;
  /** Whether the shell holds the second window now, as a ready window. */
  held(): Promise<boolean>;
  /** The lane in the second window is main's again: the window could not be brought forward, so its lane is not there to be taken to. */
  giveBack(): Promise<void>;
  /** Main's shop is about to change by the person's own switch (item 163m): the lane in the second window comes back first, and true
   *  says nothing the window asked for is still running. Optional, so a forwarder that moves nothing (a test's) is one with no window. */
  scopeChanging?(): Promise<boolean>;
}

let forwarder: Forwarder | null = null;

/** Installs the forwarder (display.ts), and takes it away with null. */
export function setForwarder(next: Forwarder | null): void {
  forwarder = next;
}

/** The second window comes forward if it holds `target`: true when it did. A page that has no forwarder, a window the shell does not hold
 *  and a shell that does not answer are all false, so the caller goes on as it did with one window. Never throws. */
export async function bringForward(target: Target): Promise<boolean> {
  try {
    return (await forwarder?.forward(target)) === true;
  } catch {
    return false;
  }
}

/** Main comes forward, when there is a forwarder to say so (display.ts). The shell's own raise of main for a link is skipped while the
 *  second window is held (term_link.rs), so a page that found the terminal is in main brings main forward here. Never throws. */
export async function bringMainForward(): Promise<void> {
  try {
    await forwarder?.main();
  } catch {
    /* no window to bring: the person opens the app from the Dock or the tray */
  }
}

/** Whether the second window is held now, which is when the shell leaves a link's raising of main to the page (term_link.rs `raises_main`).
 *  False when there is no forwarder, and when the shell does not answer. Never throws. */
export async function secondWindowHeld(): Promise<boolean> {
  try {
    return (await forwarder?.held()) === true;
  } catch {
    return false;
  }
}

/** Before the person's own switch of shop (item 163m, docs/second-window.md "Runtime changes, sign-out or shop switch"): the lane in the
 *  second window comes back to main first, under the shop it was moved under, with the words its window passed on. True when the switch
 *  may go on: nothing the window asked for is still running, or there is no window. False when an operation it asked for was still
 *  running when the wait for it ended, so the switch should wait. A page with no forwarder, and a display that fails to answer, are true:
 *  the scope is read again before every effect and every publish (laneOwner.ts), so nothing is carried to another shop either way, and a
 *  switch is never refused for good because the display could not say. Never throws. */
export async function returnBeforeScopeChange(): Promise<boolean> {
  try {
    return (await forwarder?.scopeChanging?.()) !== false;
  } catch {
    return true;
  }
}

/** Whether lane `laneId` is the one in the second window (its pane in main has given way). */
export function laneAway(laneId: string): boolean {
  const shown = displayState.get();
  return shown.away && shown.laneId === laneId;
}

/** Takes the person to lane `laneId`, when it is in the second window: that window comes forward and true is returned, and main is not
 *  moved. A lane that is not in the window is false, and the caller shows it in main. A lane that is away but whose window cannot be
 *  brought forward (it is gone, or never came up) is given back to main first and then false, so the card or the box the person asked
 *  for is where main shows it, and not behind a placeholder for a window that is not there. */
export async function bringLaneForward(laneId: string): Promise<boolean> {
  if (!laneAway(laneId)) return false;
  if (await bringForward({ kind: "lane", laneId })) return true;
  try {
    await forwarder?.giveBack();
  } catch {
    /* the display's own watch takes the lane back when it sees the window is gone */
  }
  return false;
}

/** The same for a chat, by its key: the lane whose asks the second window holds, which is the one lane in it. */
export function bringChatForward(chat: string): Promise<boolean> {
  const { laneId } = displayState.get();
  if (askDisplay(chat) !== "elsewhere" || !laneId) return Promise.resolve(false);
  return bringLaneForward(laneId);
}

/** Whether the person is looking at chat `chat`'s lane in the second window now: it holds the lane, and it has the keyboard. This is
 *  what a chat in view in main is for notifications and sounds (store.ts `watchingChat`): nothing is said about what is in front of
 *  the person. */
export function secondaryWatching(chat: string): boolean {
  return askDisplay(chat) === "elsewhere" && displayState.get().focused;
}

/** Takes the person to TERMINALS session `id`'s terminal, when it is in the second window (item 266): that window comes forward and true is
 *  returned, and main is not moved. A terminal that is not there is false, and the caller shows the session in main. One that is there but
 *  whose window cannot be brought forward (it is gone) is given back to main first and then false, so the session is where main shows it and
 *  not behind a placeholder for a window that is not there, as `bringLaneForward` does for a lane. */
export async function bringTerminalForward(id: string): Promise<boolean> {
  if (!sessionAway(id)) return false;
  if (await bringForward({ kind: "session-terminal", sessionId: id })) return true;
  // the failure can arrive late, after the second window took another session's terminal: only the requested one is given back
  if (sessionAway(id)) returnSessionTerminal();
  return false;
}

/** Whether session `id` is in the second window, as a lane or as a terminal: what a row or a notification's click asks before it opens the
 *  session in main. */
export const sessionAwayAnywhere = (id: string): boolean => laneAway(id) || sessionAway(id);

/** Takes the person to session `id` in the second window, whichever it holds it as. False when it holds it as neither. */
export const bringSessionForward = (id: string): Promise<boolean> => (laneAway(id) ? bringLaneForward(id) : bringTerminalForward(id));

/** Whether the person is looking at session `id`'s terminal in the second window now: it holds the terminal and has the keyboard. What a
 *  session in view in main is for notifications and unseen marks (sessions.ts `watching`, store.ts `notifySessionNote`). */
export const secondaryWatchingTerminal = (id: string): boolean => sessionWatchedAway(id);
