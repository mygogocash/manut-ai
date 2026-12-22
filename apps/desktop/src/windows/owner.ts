import { settleApprovalOutcome, settleQuestionOutcome } from "../chat/cards/respond";
import { cardButtons, kitCardNow, kitSaysLines } from "../code/KitCardParts";
import { addRule, updateKitProjects } from "../code/project";
import { changedFiles } from "../code/changes";
import { openBuffer, releaseBuffer } from "../code/editBuffers";
import { filesState, loadFiles, onFilesChange, showFile } from "../code/fileStore";
import { laneTests } from "../code/lane";
import { changeMark } from "../code/laneFolder";
import { isLaneChat, laneOf, onLanesChange } from "../code/laneStore";
import { paneView, setPaneChip, setPaneView } from "../code/paneState";
import { onPreviewChange, previewRecord, readPreview } from "../code/previewStore";
import { t } from "../i18n";
import { getDraft, onDraftChange, setDraft } from "../app/drafts";
import { draftGen } from "../app/draftScope";
import { runtimeKind } from "../runtime";
import { chatRoute } from "../state/chatRoutes";
import { askOpen } from "../state/selectors";
import { getStore, type Store } from "../state/store";
import type { ApprovalItem, ChatItem, ClarifyItem } from "../state/types";
import { folderName } from "../sessions/agents";
import { getHost, type SessionHost } from "../sessions/host";
import { getSessions, type SessionsStore } from "../sessions/sessions";
import { pickTitle } from "../sessions/titles";
import { holdAsks } from "./askDisplay";
import { assignment, shellBridge, type Registration, type WindowBridge } from "./bridge";
import { shellDisplay, type DisplayShell } from "./displayShell";
import { bindLaneOwner, type LaneAccess } from "./laneOwner";
import { createPaneOwner, type PanePort } from "./paneOwner";
import { bindTerminalOwner } from "./terminalBinding";
import { followPlacement } from "./panePlacement";
import { followSession } from "./sessionPlacement";
import { createTerminalMover, type TerminalMover } from "./terminalMove";
import { sameTarget, type Target, type TerminalTarget } from "./protocol";
import { paneOwner } from "../terminal/terms";
import type { TermOwner } from "../sessions/termOwner";

const NONE: readonly ChatItem[] = Object.freeze([]);

/** The pane beside one lane, read and written through the paths the main window's pane uses, with the lane named by its id and nothing
 *  else: the folder, the chat, the chip and the preview are each looked up from `laneId` when they are asked for, so a lane that changes
 *  or goes is seen as it is, and the chat in view (`ui.session`) or the selected bot is never what decides which lane is meant. The
 *  folder a file is read from and an edit buffer is kept for is the lane's own, and no method takes a path of anyone else's making. */
export function ownerPanePort(store: Store, sessions: SessionsStore, laneId: string, host: () => SessionHost = getHost): PanePort {
  const key = (): string | null => {
    const k = sessions.chatKey(laneId);
    return isLaneChat(k) ? k : null;
  };
  const rec = () => sessions.getState().list.find((r) => r.id === laneId);
  const dir = (): string | null => rec()?.lane?.dir || null;
  const chat = () => {
    const k = key();
    return k ? store.getState().chats[k] : undefined;
  };
  // the window opened a file of this lane, so main's pane shows it when the lane is back (`end`)
  let opened = false;
  return {
    folder: () => (key() && rec() ? dir() : undefined),
    chip: () => {
      const k = key();
      return k ? paneView(k) : "diff";
    },
    events: () => {
      const c = chat();
      return { mark: changeMark(c), files: () => changedFiles(c) };
    },
    readFolder: async () => {
      const d = dir();
      return d ? host().laneDiff(d) : null;
    },
    tests: () => laneTests(laneOf(key() ?? "")),
    preview: () => previewRecord(key() ?? ""),
    readPreview: () => {
      const k = key();
      const d = dir();
      if (k && d) void readPreview(k, d);
    },
    files: () => filesState(dir()),
    loadFiles: async () => {
      const d = dir();
      if (d) await loadFiles(d, host());
    },
    showFile: async (path) => {
      const d = dir();
      if (!d) return;
      // The window opened a file: the lane's chip is Files from now on, as it is when a file is picked in the main window's own pane
      // (`pickLaneFile`), so a lane that goes back to main lands on that file with the words in its editor, and an unsaved edit is not
      // left behind another chip (item 163o). Only the chip is set: main's pane is not opened for a window's pick, which would open it in main
      // while the lane is away and the person may have hidden it; it is shown when the lane comes back (`end`, item 163p).
      const k = key();
      if (k) {
        setPaneChip(k, "files");
        opened = true;
      }
      await showFile(d, path, host());
    },
    end: () => {
      // The lane is main's again, and a file the window opened is what its pane lands on: shown now, once
      if (!opened) return;
      opened = false;
      const k = key();
      if (k) setPaneView(k, "files");
    },
    buffer: (file) => {
      const d = dir();
      if (!d) throw new Error("lane_unavailable");
      return openBuffer(d, file, host());
    },
    canSave: () => !!host().laneFileSave,
    // by the folder the buffer was opened for, which is the buffer's own, so a lane that has since lost its folder still lets it go
    release: (path, flow) => releaseBuffer(flow.dir, path, flow),
    subscribe: (wake) => {
      const off = [store.subscribe(wake), sessions.subscribe(wake), onLanesChange(wake), onPreviewChange(wake), onFilesChange(wake)];
      return () => off.forEach((fn) => fn());
    },
  };
}

/** The paths the main window already uses to read, write and stop a lane, reached by the lane's id alone. Reading the lane's chat
 *  is by the session's own key, so the chat in view (`ui.session`) and the selected bot never decide which lane is meant. A lane
 *  is a coding session that runs as a chat (`isLaneChat`): a session in a terminal or a Hermes folder chat is not one. */
export function ownerLaneAccess(store: Store = getStore(), sessions: SessionsStore = getSessions(), hooks: OwnerHooks = {}): LaneAccess {
  const keyOf = (laneId: string): string | null => {
    const key = sessions.chatKey(laneId);
    return isLaneChat(key) ? key : null;
  };
  return {
    // With the deliberate sign-outs so far (item 377, app/draftScope.ts `draftGen`): one clears what was half done, the window's own unsent
    // words among it, so from that moment its draft, its send and its asks are refused as out of scope, and the watch gives the lane back
    // (display.ts), closing the window and its copy of the words. Waiting for the shop to read null after the sign-out would let a draft
    // the window passes on in between land in main's cleared drafts.
    scope: () => JSON.stringify([runtimeKind(), store.getState().shops.current, draftGen()]),
    scopeKnown: () => store.getState().shops.loaded,
    read: ({ laneId }) => {
      const key = keyOf(laneId);
      const rec = sessions.getState().list.find((r) => r.id === laneId);
      if (!key || !rec) return null;
      const state = store.getState();
      // the core's number of the turn running now (item 221f), which the window's Stop names back
      const turn = state.chats[key]?.turn?.core;
      return { title: pickTitle(rec, folderName(rec.cwd)).title, draft: getDraft(key), shop: state.shops.current, items: state.chats[key]?.items ?? NONE, ...(turn !== undefined ? { turn } : {}) };
    },
    subscribe: (wake) => {
      const off = [store.subscribe(wake), sessions.subscribe(wake), onDraftChange(wake)];
      return () => off.forEach((fn) => fn());
    },
    draft: ({ laneId }, text) => {
      const key = keyOf(laneId);
      if (!key) throw new Error("lane_unavailable");
      setDraft(key, text);
    },
    // the one send the composer reaches: held while a turn runs, as it is there
    send: async ({ laneId }, text) => {
      const sent = await sessions.send(laneId, text);
      // Sending uses the draft up, as the main window's box clears itself on Send: while the lane is in a window main's box is not
      // drawn to do it. A draft that is not the text just sent is the person's newer words and stays. Were the window to go before
      // it cleared its own copy, the draft would otherwise come back to main as a message that had already gone.
      const key = keyOf(laneId);
      if (sent && key && getDraft(key) === text) setDraft(key, "");
      return sent;
    },
    // A Stop that names a turn (item 221f) stops that turn and no other, checked by the core right before it interrupts: a route that
    // cannot name one stops nothing, so a Stop the window bound to its turn never falls back to the unbound interrupt.
    interrupt: async ({ laneId }, turn) => {
      const key = keyOf(laneId);
      const route = key ? chatRoute(key) : undefined;
      if (!route) return false;
      if (turn !== undefined) return route.stopTurn ? (await route.stopTurn(turn)) === "stopped" : false;
      // A Stop that names no turn was pressed while the window was shown none running: a numbered turn running now began after it, and is
      // not the one the person meant to stop. Only a turn the core never numbered (a runtime that numbers none) is stopped unnamed.
      if (route.stopTurn && key && store.getState().chats[key]?.turn?.core !== undefined) return false;
      await route.interrupt();
      return true;
    },
    // The ask as this lane's chat holds it now, which is what an answer from the window is judged against, never its own copy.
    ask: ({ laneId }, itemId) => {
      const key = keyOf(laneId);
      if (!key) return null;
      const state = store.getState();
      const items = state.chats[key]?.items ?? NONE;
      const item = items.find((i): i is ApprovalItem => i.kind === "approval" && i.id === itemId);
      return item ? { item, shop: state.shops.current, open: askOpen(items as ChatItem[], item) } : null;
    },
    // The one settlement entry the card, Home, a notification and the phone use: this adds a surface to it, and nothing else.
    // Always allow in this project (item 265) is the card's own: the ask is settled as Allow once, and the rule is kept, as the card keeps it,
    // only once the runtime took that and only while Kit's card still offers that very rule.
    settle: async ({ laneId }, item, choice, how, keep) => {
      const key = keyOf(laneId);
      if (!key) return { kind: "refused", why: "not_taken", words: t("card.notTaken") };
      const kit = keep ? kitCardNow(key, item, sessions) : null;
      if (keep && (!kit?.always || JSON.stringify(kit.always) !== keep.rule)) return { kind: "refused", why: "stale_view", words: t("rt.ask.changed") };
      const settled = await settleApprovalOutcome(store, key, item, choice, undefined, { from: "window", ...how });
      if (settled.kind === "accepted" && kit?.always) {
        // Kit is read again now the runtime has answered: the person may have moved the dial or taken the rule off while it was awaited,
        // and a rule Kit no longer offers is not one to keep (the accepted answer stands either way).
        const rule = kit.always;
        const still = kitCardNow(key, item, sessions)?.always;
        if (still && JSON.stringify(still) === JSON.stringify(rule)) updateKitProjects((p) => addRule(p, kit.root, rule));
      }
      return settled;
    },
    // what the lane's card reads of the ask: Kit's buttons and words for a coding session's ask it reads, the plain card's otherwise
    card: ({ laneId }, item) => {
      const key = keyOf(laneId);
      const kit = key ? kitCardNow(key, item, sessions) : null;
      return { buttons: cardButtons(kit, item.choices), says: kit ? kitSaysLines(kit) : [], rule: kit?.always ? JSON.stringify(kit.always) : null };
    },
    question: ({ laneId }, itemId) => {
      const key = keyOf(laneId);
      if (!key) return null;
      const state = store.getState();
      const items = state.chats[key]?.items ?? NONE;
      const item = items.find((i): i is ClarifyItem => i.kind === "clarify" && i.id === itemId);
      return item ? { item, shop: state.shops.current, open: item.answer === undefined && !item.expired && askOpen(items as ChatItem[], item) } : null;
    },
    // the question's one settlement, which the card and the phone use too
    answer: async ({ laneId }, item, answer, how) => {
      const key = keyOf(laneId);
      if (!key) return { kind: "refused", why: "not_taken", words: t("card.notTaken") };
      return settleQuestionOutcome(store, key, item, answer, { from: "window", ...how });
    },
    hold: ({ laneId }) => {
      const key = keyOf(laneId);
      return key ? holdAsks(key) : () => {};
    },
    ...(hooks.requestReturn ? { requestReturn: () => hooks.requestReturn!() } : {}),
    // the pane beside the lane (item 163h): this lane's, read and written by its id through main's own paths
    pane: ({ laneId }) => (keyOf(laneId) ? createPaneOwner(ownerPanePort(store, sessions, laneId)) : null),
  };
}

/** What the display's state machine (display.ts) lends the binding: the one thing a window may ask of it that is not about the lane's
 *  own words, which is to be given back. */
export interface OwnerHooks {
  requestReturn?: () => void;
}

let active = false;
/** The shell's own registration of a secondary is passed here by the display's open (display.ts, item 163g), which gets it from
 *  `windows_open_secondary` (163f, the command that makes the fixed window): nothing else calls it. One binding at a time, since the
 *  shell has one secondary. `deps` stand in for the shell and the lane's access in a test. */
export async function bindOwnerLane(role: Registration, hooks: OwnerHooks = {}, deps: { bridge?: WindowBridge; access?: LaneAccess } = {}) {
  if (active || role.role !== "secondary" || role.lifecycle !== "ready") throw new Error("lane_assignment_unavailable");
  active = true;
  try {
    const binding = await bindLaneOwner(assignment(role), deps.bridge ?? shellBridge, deps.access ?? ownerLaneAccess(undefined, undefined, hooks));
    return {
      ...binding,
      stop() {
        binding.stop();
        active = false;
      },
    };
  } catch (error) {
    active = false;
    throw error;
  }
}

/** Gives back the second window when the shell holds it for `target`, and nothing otherwise: the one second window may be showing a
 *  lane (item 163g's display), which only its own return gives back (merged in train 18). */
export async function giveBackWindowOf(shell: Pick<DisplayShell, "read" | "close">, target: Target): Promise<void> {
  const held = await shell.read().catch(() => null);
  if (held && sameTarget(held.target, target)) await shell.close();
}

let mover: TerminalMover | null = null;
/** The owner of the terminal a target names, by what kind of terminal it is: a TERMINALS session's from the sessions store, by its id, or a
 *  bottom-panel pane's from the panel, by its tab's key and its own id (item 163k). A target is never read as the other kind: a session
 *  `"1"` and the panel's pane 1 are different terminals, and neither lookup is ever asked for the other's. */
export function terminalOwnerOf(target: TerminalTarget, sessions: Pick<SessionsStore, "terminalOwner">, pane: (tabId: number, paneId: number) => TermOwner | null = paneOwner): TermOwner | null {
  return target.kind === "session-terminal" ? sessions.terminalOwner(target.sessionId) : pane(target.tabId, target.paneId);
}

/** The one place a terminal, a session's or a bottom-panel pane's, is moved to the second window and back (item 163j; the panel's since
 *  163k): the owner of the terminal, the shell's command that makes the window, and the binding that carries the display. A pane in the
 *  second window leaves a placeholder in its slot of the panel, which brings it back (panePlacement.ts), and a session's terminal one in
 *  main's pane for it (sessionPlacement.ts, item 266). The entry that asks, and tells
 *  the person why a terminal cannot move, is 163n's: no page calls this yet. */
// @public Item 163j deliberately exposes this entry for the item that enables the second window for a person.
export function ownerTerminalMover(sessions: SessionsStore = getSessions(), pane: (tabId: number, paneId: number) => TermOwner | null = paneOwner): TerminalMover {
  if (mover) return mover;
  mover = createTerminalMover({
    owner: (target) => terminalOwnerOf(target, sessions, pane),
    // the window is made through main's own display shell (item 163g's `displayShell.ts`), the one module holding main's commands about
    // the second window, so they stay out of a secondary page's module graph (merged in train 18)
    open: (target) => shellDisplay.open(target),
    close: (target) => giveBackWindowOf(shellDisplay, target),
    focus: (target) => shellDisplay.focus(target),
    focusMain: () => shellDisplay.focusMain(),
    bind: (role, owner, options) => bindTerminalOwner(assignment(role), shellBridge, owner, options),
  });
  followPlacement(mover);
  // a session's terminal leaves a placeholder in main and is counted as looked at while the person is in its window (item 266)
  followSession(mover, { read: () => shellDisplay.read(), listen: (wake) => shellBridge.listen(wake) }, (id) => sessions.seen(id));
  return mover;
}
