// App-wide keyboard shortcuts. ⌘ on macOS, Ctrl elsewhere. These are the defaults: every one can be set in Settings ›
// Shortcuts, kept on this Mac (keys.ts, item 99); only an approval card's own keys and the terminal's own are fixed (keyList.ts):
//   ⌘1…⌘9  open team member 1 to 9 (the Team page's order)   ⌘K  the command palette (src/palette): where to go, what to
//          do and the chats History finds; ⌘K again closes it (in a terminal on macOS it clears the terminal instead:
//          engine-input.ts, and Ctrl+K in a terminal is the program's)
//   ⌘F     find in the chat in view (src/chat/find): a bar over its messages and steps; in a terminal, in a pane or field that
//          has a find of its own, or over an open menu or dialog it is theirs, and with no chat on screen it does nothing. In
//          Settings it goes to the search field at the head of Settings' list instead (src/settings/search, item 167i)
//   ⌘.     show or hide Details                    ⌘,  Settings
//   ⌘/     the key sheet (src/keysheet, item 167d): every key below and the fixed ones, by group, with a search, read only; each
//          settable one opens its row in Settings › Shortcuts. While it is open it has the keyboard, as the palette does
//   ⌘J     jump to the next approval or question waiting on you (any bot or SESSIONS chat)
//   ⌘L     show or hide the lane pane; ⌘⌥D/P/T show its Diff, Preview or Tests, outside typing and code panes
//   ⌘⇧S   show or hide the side menu
//   ⌘⇧G   maximise the side panel in place, or restore it (Esc restores; a closed panel opens on Plans)
//   ⌘N ⌘⇧O a new chat with Manut: Home opens with the cursor in its box (item 301, as in ChatGPT)
//   ⌘⇧N    the Code page's TERMINALS + menu (a CLI as a chat with Kit, or the Shell or a CLI in a terminal, which has
//          the focus), on the Code page only; elsewhere the key is left alone
//   ⌘⇧]    the next terminal session (the Code page's order, wrapping)  ⌘⇧[  the previous one
//   ⌘⌥↑ ⌘⌥↓ the previous and the next lane in the side menu's order, wrapping (item 167a; Ctrl+Shift+Alt with the arrow off
//          macOS, as Paradev's previous and next workspace); it only opens the lane, and answers none of its asks
//   ⌘[ ⌘] back and forward through the pages and lanes opened in this run (item 167k), without answering or sending anything;
//          text fields, terminals and the code pane keep their keys
//   ⌘W     (the menu's Close Window) closes the focused split pane while a split has the keyboard, else the window
//   Esc    stop the running answer (only when no popover, field or dialog wants Esc first); with a side panel maximised it takes
//          the panel back to its own width first, and it does that whatever key Stop has been given (item 99c)
//   Ctrl+` the bottom terminal panel, show or hide, on every OS (Ctrl on macOS too, as in VS Code; a maximised side
//          panel goes back to its own width first, so the terminal shows); taken before a
//          terminal sees it, so it works with the keyboard inside a terminal (it is manut's, not the program's)
// An approval card's own 1/2/3 keys live on the card (src/chat/cards), never here.
// None of these fire while an input method is composing (a Korean, Japanese or Chinese word not yet committed).
import { getScripts, runScript } from "../terminal/scripts";
import { terminalScriptIndex } from "./keys";
import { getPlaces } from "../palette/places";
import { folderGroups, getFolderPrefs, orderFolders } from "../sessions/folders";
import { useEffect } from "react";
import { t as tr } from "../i18n";
import { announce } from "../sidebar/pinnedDrag";
import { askFrom, asksIn, getStore, selectAsks, selectSidebarBots, type Ask, type AppState, type FocusAsk } from "../state/store";
import { getSessions } from "../sessions/sessions";
import { openNewSessionMenu } from "../sessions/newMenu";
import { requestNewChat } from "./newChat";
import { SESSIONS_ENTRY } from "../sessions/entry";
import { isTerminalRec } from "../sessions/agents";
import { composing } from "../lib/ime";
import { toggleTerminalPanel } from "../terminal/togglePanel";
import { isFirstRunOpen } from "../onboarding/flow";
import { listenMenuClose } from "./menuClose";
import { paletteOpen, togglePalette, openQuickOpen } from "../palette/state";
import { keySheetOpen, toggleKeySheet } from "../keysheet/state";
import { currentKeys, familyDigit, givesWay, isBareEsc, keysRecording, matches, type KeyAction, type Keys } from "./keys";
import { toggleSide } from "../sidebar/sideState";
import { keepsFind, openChatFind } from "../chat/find/host";
import { focusSettingsSearch, keepsFindInSettings } from "../settings/search/state";
import { settleField } from "../settings/window/settle";
import { openLane } from "../code/Lanes";
import { menuLaneIds } from "../sidebar/laneGroups";
import { menuLanesNow } from "../sidebar/MenuLanes";
import { isLaneChat } from "../code/laneStore";
import { secondWindowOn } from "../windows/secondWindowSetting";
import { openFromKey } from "../windows/openInWindow";
import { setPaneView, togglePane } from "../code/paneState";
import { codeView } from "../code/codeView";
import { showsCode } from "../code/viewChoice";
import { cancelLaneSwitcher, laneSwitcherNow, onLaneSwitcherKey, onLaneSwitcherRelease, openLaneSwitcher } from "../code/switcherState";

export const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** What a keydown means, or null. Pure so it can be tested without a DOM: every action's keys come from `keys` (the person's own
 *  on this Mac, else this system's defaults: keys.ts), team members' ⌘1 to ⌘9 and Esc's stop among them. */
export function shortcutFor(
  e: { key: string; code?: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; isComposing?: boolean; keyCode?: number },
  mac: boolean,
  keys: Keys = currentKeys(mac),
): { kind: "bot"; index: number } | { kind: "session" | "lane" | "navigation"; step: 1 | -1 } | { kind: "quick-open" | "search" | "find" | "details" | "settings" | "key-sheet" | "stop" | "restore" | "next-ask" | "graph" | "new-session" | "new-chat" | "terminal" | "sidebar" | "pane" | "pane-diff" | "pane-preview" | "pane-tests" | "lane-switcher" | "open-window" } | null {
  if (composing(e)) return null;
  const hit = (a: KeyAction) => keys[a].some((c) => matches(c, e));
  // Settings never lets two actions share a chord, so a chord two actions hold is a new default (item 301) that landed on a key the
  // person had already saved for another action. The saved one wins, and the default sits out, so a saved Find on ⌘⇧N or a saved
  // Stop on ⌘⇧O keeps working; both defaults stay in `currentKeys` so Settings still lists them. A chord is saved, not a default,
  // for an action that holds it without it being in `defaultKeys`; only a default gives way, so a New session saved on ⌘N keeps it.
  const hitOwn = (a: KeyAction) => keys[a].some((c) => matches(c, e) && !givesWay(keys, a, c, mac));
  // the bottom terminal panel first: its key is taken before a terminal sees it (onTerminalKey)
  if (hit("terminal")) return { kind: "terminal" };
  const member = familyDigit("member", keys.member, e);
  if (member !== null) return { kind: "bot", index: member };
  if (hit("graph")) return { kind: "graph" };
  if (hit("sidebar")) return { kind: "sidebar" };
  if (hit("session-next")) return { kind: "session", step: 1 };
  if (hit("session-prev")) return { kind: "session", step: -1 };
  if (hit("lane-prev")) return { kind: "lane", step: -1 };
  if (hit("lane-next")) return { kind: "lane", step: 1 };
  // ⇧⌘P is Search's second default (item 354): a key the person saved for another action wins over it, as for New chat
  if (hitOwn("search")) return { kind: "search" };
  if (hit("details")) return { kind: "details" };
  if (hit("settings")) return { kind: "settings" };
  if (hit("next-ask")) return { kind: "next-ask" };
  if (hitOwn("new-session")) return { kind: "new-session" };
  // last of the settable keys: find and the key sheet are newer defaults than any key the person has set, so a ⌘F or ⌘/ they gave
  // another action stays theirs
  if (hit("find")) return { kind: "find" };
  if (hit("key-sheet")) return { kind: "key-sheet" };
  // Added after the existing actions, so a chord the person had already assigned remains theirs.
  for (const kind of ["pane", "pane-diff", "pane-preview", "pane-tests"] as const) if (hit(kind)) return { kind };
  // New defaults follow all older actions, so keys a person already gave another action stay theirs.
  if (hit("nav-back")) return { kind: "navigation", step: -1 };
  if (hit("nav-forward")) return { kind: "navigation", step: 1 };
  if (keys["lane-switcher"].some((c) => matches(c, e) || (!c.shift && matches({ ...c, shift: true }, e)))) return { kind: "lane-switcher" };
  if (hit("quick-open")) return { kind: "quick-open" };
  // the newest action, with no key by default (item 163n), so any key the person already gave another action stays theirs
  if (hit("open-window")) return { kind: "open-window" };
  // New chat (item 301) comes after New session, so a ⌘N the person had already kept for New session stays that action's
  if (hitOwn("new-chat")) return { kind: "new-chat" };
  // last of all: Esc, and any other key the person gave Stop, never takes a key another action has
  if (hit("stop")) return { kind: "stop" };
  // A bare Esc that Stop no longer has still takes a maximised panel back to its own width (item 99c): Esc is the key a person
  // presses to get back out of a bigger view, so moving Stop off it (to stop an answer by accident less often, say) must not
  // quietly take that away too.
  if (isBareEsc(e)) return { kind: "restore" };
  return null;
}

/** A turn that waits on the person is left alone by a bare Esc (item 357): an Esc meant to close a menu must not end the work and mark
 *  its ask "Not answered". Instead the focus goes to the newest open ask of chat `key`, and the page says so. The asks are read from `s`,
 *  the state at this key press, so an ask answered a moment before lets Esc stop the turn as before. Stop's button never asks this. */
function keepWaitingAsk(s: AppState, key: string): boolean {
  const waiting = asksIn(s, key);
  const newest = waiting[waiting.length - 1];
  if (!newest) return false;
  void getStore().actions.jumpToAsk(key, newest.item.id, { button: true });
  announce(tr("ask.escWaiting", { name: askFrom(s, key) }));
  return true;
}

/** The session ⌘⇧] / ⌘⇧[ goes to from `current` (none open: the first, or the last going back), wrapping. */
export function stepSession(ids: string[], current: string | null, step: 1 | -1): string | null {
  if (!ids.length) return null;
  const at = current ? ids.indexOf(current) : -1;
  if (at < 0) return step === 1 ? ids[0] : ids[ids.length - 1];
  return ids[(at + step + ids.length) % ids.length];
}

/** The ask ⌘J goes to: the one after the last jumped-to (in age order), wrapping; the oldest first. */
export function nextAsk(asks: Ask[], last: FocusAsk | null): Ask | null {
  if (!asks.length) return null;
  const at = last ? asks.findIndex((a) => a.bot === last.bot && a.item.id === last.id) : -1;
  return asks[(at + 1) % asks.length];
}

const inTerminal = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.(".xterm");

/** Pane shortcuts leave typing, terminal programs, code editors and modal surfaces their own keys. */
export const keepsPaneKeys = (target: EventTarget | null): boolean => !!(target as Element | null)?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], .term-wrap, [data-own-find], [data-code-editor], .cm-editor, .monaco-editor, [role="dialog"], [role="menu"], [role="listbox"]');

/** Terminal session ids in TERMINALS order: one group per folder however its path is spelled (`folderGroups`, as the
 *  Code page groups them), the groups in the saved order. */
export function terminalOrder(rows: readonly { id: string; cwd: string }[], order: readonly string[]): string[] {
  return orderFolders(folderGroups(rows), order).flatMap((g) => g.rows.map((r) => r.id));
}

/** The keys that take the keyboard themselves or change nothing a field of the Settings window holds, so they do not let go of it first. */
const KEEPS_THE_KEYBOARD: ReadonlySet<string> = new Set(["navigation", "search", "sidebar", "key-sheet"]);

/** Open the previous (-1) or next (1) lane in the side menu's order (item 167a: MenuLanes.tsx, the project the Code page shows
 *  first), wrapping at the ends; with no lane open, the first or the last. It only opens the lane, as its row does: no ask is
 *  answered, nothing is sent, and a lane that asks opens with its card in view. */
export function stepLane(step: 1 | -1): void {
  const store = getStore();
  const s = store.getState();
  const to = stepSession(menuLaneIds(menuLanesNow()), s.ui.view === "session" ? s.ui.session : null, step);
  if (to) openLane(to);
}

/** Open the next (1) or previous (-1) terminal session in TERMINALS order: the folder groups as the Code page shows them. */
function stepTerminal(step: 1 | -1) {
  const store = getStore();
  const s = store.getState();
  const ss = getSessions().getState();
  const ids = terminalOrder(ss.list.filter((r) => isTerminalRec(ss.agents, r)), getFolderPrefs().order);
  const to = stepSession(ids, s.ui.view === "session" ? s.ui.session : null, step);
  if (to) store.actions.openSession(to);
}

// Ctrl+` is taken on the way down, before a focused terminal (xterm stops the keys it handles) can claim it. The
// panel lives under the chat column, which a maximised side panel hides: showing it restores the side panel first
export function onTerminalKey(e: KeyboardEvent): void {
  if (laneSwitcherNow()) return;
  // While the first-run setup fills the window, every key is the setup's: a shortcut would open a page, a chat or
  // the terminal behind it, where the person cannot see what changed. While Settings waits for an action's new keys, they
  // are the keys being set, not a shortcut.
  if (isFirstRunOpen(getStore().getState().ui) || keysRecording()) return;
  const scriptIndex = composing(e) ? null : terminalScriptIndex(e, currentKeys(isMac()));
  if (scriptIndex !== null && !paletteOpen() && !keySheetOpen() && !(e.target as Element | null)?.closest?.('[role="dialog"], [role="menu"], [role="listbox"]')) {
    const script = getScripts()[scriptIndex];
    if (script) {
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat) {
        const store = getStore();
        if (store.getState().ui.panelMax) store.actions.setPanelMax(false);
        void runScript(script.id);
      }
      return;
    }
  }
  const hit = shortcutFor(e, isMac());
  // Ctrl+Shift+] / [ on Windows and Linux: manut's own chord, which no shell needs; inside a terminal xterm would
  // take it (as Ctrl+] / Ctrl+[), so it is taken here first. Every other Ctrl+key in a terminal stays the program's
  if (hit?.kind === "session" && !isMac() && SESSIONS_ENTRY && inTerminal(e.target)) {
    e.preventDefault();
    e.stopPropagation();
    stepTerminal(hit.step);
    return;
  }
  if (hit?.kind !== "terminal") return;
  e.preventDefault();
  e.stopPropagation();
  if (e.repeat) return;
  toggleTerminalPanel();
}

/** Every other shortcut, as its key goes up through the page (exported so a test can press one). */
export function onShortcutKey(e: KeyboardEvent): void {
  if (laneSwitcherNow()) return;
  if (isFirstRunOpen(getStore().getState().ui) || keysRecording()) return;
  const hit = shortcutFor(e, isMac());
  if (!hit || hit.kind === "terminal") return;
  if (hit.kind === "lane-switcher" && (e.defaultPrevented || e.repeat || keepsPaneKeys(e.target) || inTerminal(e.target) || (e.target as Element | null)?.closest?.(".tfind"))) return;
  if (hit.kind === "navigation") {
    // A field may indent with these keys, and a terminal steps panes. The code pane owns its keys too, as it owns find.
    // Respect a key already handled below this window listener, even outside one of these places.
    if (e.defaultPrevented || (e.target as Element | null)?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role=textbox], .xterm, .tfind, [data-own-find], [role=dialog], [role=menu], [role=listbox]')) return;
  }
  if (!SESSIONS_ENTRY && (hit.kind === "new-session" || hit.kind === "session" || hit.kind === "lane" || hit.kind === "lane-switcher")) return;
  // Search's ⇧⌘P / Ctrl+Shift+P (item 354) is no program's key, so it opens the palette from a terminal too, as in an editor; ⌘K and
  // Ctrl+K, which a terminal uses, stay the terminal's.
  const commandKey = hit.kind === "search" && e.shiftKey;
  // In a terminal session, Ctrl+<key> belongs to the program (Ctrl+K kills a line); ⌘ on macOS stays ours.
  if (!isMac() && inTerminal(e.target) && !commandKey) return;
  // ⌘K in a macOS terminal clears it (engine-input.ts); the terminal keeps the key
  if (hit.kind === "search" && inTerminal(e.target) && !commandKey) return;
  // While the palette is open its field has the keys: only ⌘K (which closes it) is still a shortcut.
  if (paletteOpen() && hit.kind !== "search" && hit.kind !== "quick-open") return;
  // The key sheet is as modal: its own key closes it, and nothing behind it takes a key meanwhile (Esc is its own, in its field).
  if (keySheetOpen() && hit.kind !== "key-sheet") return;
  if (hit.kind === "pane" || hit.kind === "pane-diff" || hit.kind === "pane-preview" || hit.kind === "pane-tests") {
    if (e.defaultPrevented || e.repeat || keepsPaneKeys(e.target)) return;
    // The owner's view draws no pane (item 251b), so these keys have nothing to show or hide there. They are left to the page, as in a
    // terminal, and change nothing the person set: a fold or a chip pressed unseen would be waiting for them in the developer's view.
    if (!showsCode(codeView())) return;
    const s = getStore().getState();
    const ss = getSessions();
    const rec = s.ui.view === "session" ? ss.getState().list.find((r) => r.id === s.ui.session) : undefined;
    if (!rec || rec.view === "terminal") return;
    const key = ss.chatKey(rec.id);
    if (!isLaneChat(key)) return;
    e.preventDefault();
    if (hit.kind === "pane") togglePane();
    else setPaneView(key, hit.kind === "pane-diff" ? "diff" : hit.kind === "pane-preview" ? "preview" : "tests");
    return;
  }
  if (hit.kind === "open-window") {
    // Open in its own window (item 163n): the person's own key, which acts only while the second window's switch is on, for the terminal
    // that has the keyboard, else the lane in view. The window's code is loaded only now.
    if (e.defaultPrevented || e.repeat || !secondWindowOn()) return;
    const s = getStore().getState();
    const ss = getSessions();
    const lane = s.ui.view === "session" && s.ui.session && isLaneChat(ss.chatKey(s.ui.session)) ? s.ui.session : null;
    // read with `closest` alone (openInWindow.ts `terminalTargetAt`), so a target that is no element names no terminal
    const focused = (e.target as Element | null) ?? null;
    e.preventDefault();
    void openFromKey(focused, lane);
    return;
  }
  if (hit.kind === "quick-open") {
    if (e.defaultPrevented || e.repeat) return;
    // Quick open lists the open lane's files. Where no lane offers them (none is open, or it is the owner's view, which draws no files:
    // item 251b) there is nothing to list, and this key did nothing at all, which reads as a broken key. So there it opens the palette as
    // ⌘K does (item 358). Only Quick open's own key gets here: a key the person saved for another action is that action's,
    // since `shortcutFor` returns it first, and a person who moved Quick open to another key has that key do this, not ⌘P.
    e.preventDefault();
    if (getPlaces().laneFiles) openQuickOpen();
    else togglePalette();
    return;
  }
  if (hit.kind === "find") {
    // ⌘F is first the place that already took it (a terminal's find says so with preventDefault, as does a field with its own),
    // then any place that keeps it (a terminal, its bar, a pane marked data-own-find, an open menu or dialog); the chat's bar
    // opens only where none of them did, and only with a chat on screen. With none, the key is left as it was. While Settings
    // is open, no chat is on screen and the key is the search field's, which takes the keyboard (item 167i). The window is a
    // dialog, which the chat's rule keeps ⌘F from, so there only a place nearer than the window keeps it (item 326).
    if (e.defaultPrevented) return;
    if (getStore().getState().ui.view === "settings") {
      if (keepsFindInSettings(e.target)) return;
      if (focusSettingsSearch()) e.preventDefault();
      return;
    }
    if (keepsFind(e.target)) return;
    if (openChatFind(e.target)) e.preventDefault();
    return;
  }
  if (hit.kind === "lane-switcher") {
    const c = currentKeys(isMac())["lane-switcher"].find((c) => matches(c, e) || (!c.shift && matches({ ...c, shift: true }, e)));
    if (c && openLaneSwitcher(c, e.shiftKey && !c.shift)) e.preventDefault();
    return;
  }
  if (hit.kind === "new-chat") {
    // A new chat starts on Home (item 301): the page opens, and its box takes the cursor, as it does when the page is already open.
    if (e.defaultPrevented || e.repeat) return;
    e.preventDefault();
    if (getStore().getState().ui.view !== "home") getStore().actions.openPage("home");
    requestNewChat();
    return;
  }
  if (hit.kind === "new-session") {
    // A new session is the Code page's (item 301): its + menu is on that page, so elsewhere the key is left alone, and ⌘N is the new chat.
    if (e.defaultPrevented || e.repeat || getStore().getState().ui.view !== "code") return;
    e.preventDefault();
    openNewSessionMenu();
    return;
  }
  const store = getStore();
  const s = store.getState();
  const a = store.actions;
  if (hit.kind === "stop" || hit.kind === "restore") {
    // Esc belongs to whatever is open first (popover, search field, inline rename, a card's input), and so does any other key
    // the person gave Stop.
    if (e.defaultPrevented) return;
    const t = e.target as HTMLElement | null;
    if (t && t.closest("input, [role=dialog], [role=menu], [role=listbox]")) return;
    // Esc in the bottom terminal panel is the shell's: it neither stops an answer nor closes the panel
    if (t && t.closest(".termpanel")) return;
    // A maximised panel goes back to its own width first (the chat behind it is inert anyway). That is a bare Esc's, whatever key
    // Stop has (item 99c): a key the person gave Stop only stops, as its name says, and an Esc that Stop does not have does only this.
    if (isBareEsc(e) && s.ui.panelMax && s.ui.panelOpen) {
      e.preventDefault();
      a.setPanelMax(false);
      return;
    }
    if (hit.kind === "restore") return;
    const bot = s.selectedBot;
    if (s.ui.view === "chat" && bot && s.chats[bot]?.turn) {
      e.preventDefault();
      if (isBareEsc(e) && keepWaitingAsk(s, bot)) return;
      void a.interrupt();
    } else if (s.ui.view === "session" && s.ui.session) {
      // a SESSIONS chat: Esc is the agent's own interrupt (Claude Code `interrupt`, Codex `turn/interrupt`,
      // pi `abort`, Hermes `session.interrupt`)
      const key = getSessions().chatKey(s.ui.session);
      if (key && s.chats[key]?.turn) {
        e.preventDefault();
        if (isBareEsc(e) && keepWaitingAsk(s, key)) return;
        void getSessions().interrupt(s.ui.session);
      }
    }
    return;
  }
  e.preventDefault();
  // A key that acts while a field of the Settings window holds the keyboard may take the person out of the window (⌘, and Details close it;
  // a member's chat, a new session, the next lane, session or ask go to another place and close it with the move), and the window takes
  // the field away with whatever was typed in it and not yet saved: Settings' fields save when they are left, and no blur comes for a field
  // that is removed (settings/window/settle.ts). So the field is let go of first, as the window's own ways out (its ✕, a press outside it,
  // Esc) do (CodeRabbit on #478). A key that did not take the person out (a next ask that is not there, a lane with none to step to)
  // leaves the window open, and the keyboard goes back to the field, so it is not left on nothing, outside the window, where the window's
  // Tab and Esc are not heard. The keys that stay have no need of it: the palette and the key sheet take the keyboard themselves, and the
  // side menu's key and the history keys (which a field keeps for itself) change nothing the field holds.
  const held = KEEPS_THE_KEYBOARD.has(hit.kind) ? null : settleField();
  if (hit.kind === "navigation") {
    a.navigateHistory(hit.step);
  } else if (hit.kind === "graph") {
    // maximise the side panel in place, or restore it; a closed panel opens on Plans
    if (s.ui.panelMax && s.ui.panelOpen) a.setPanelMax(false);
    else if (s.selectedBot) {
      if (s.ui.view !== "chat") a.closeSettings();
      a.setPanelMax(true, s.ui.panelOpen ? undefined : "runs");
    }
  } else if (hit.kind === "bot") {
    const b = selectSidebarBots(s)[hit.index];
    if (b) void a.selectBot(b.name);
  } else if (hit.kind === "session") {
    stepTerminal(hit.step);
  } else if (hit.kind === "lane") {
    stepLane(hit.step);
  } else if (hit.kind === "next-ask") {
    const n = nextAsk(selectAsks(s), s.ui.focusAsk);
    if (n) void a.jumpToAsk(n.bot, n.item.id);
  } else if (hit.kind === "search") {
    // The menu's Search button does the same: the palette opens over whatever is open, and Esc gives the focus back.
    togglePalette();
  } else if (hit.kind === "details") {
    // a SESSIONS chat has its own panel (its Plans); anywhere else the bot's chat comes back first
    if (s.ui.view !== "chat" && s.ui.view !== "session") a.closeSettings();
    a.togglePanel();
  } else if (hit.kind === "sidebar") {
    toggleSide();
  } else if (hit.kind === "key-sheet") {
    toggleKeySheet();
  } else if (hit.kind === "settings") {
    if (s.ui.view === "settings") a.closeSettings(true);
    else a.openSettings();
  }
  if (held && getStore().getState().ui.view === "settings") held.focus();
}

export function useShortcuts(): void {
  useEffect(() => {
    // Close Window (⌘W) from the menu bar: a split pane with the keyboard closes before the window does
    listenMenuClose();
    window.addEventListener("keydown", onLaneSwitcherKey, true);
    window.addEventListener("keyup", onLaneSwitcherRelease, true);
    window.addEventListener("blur", cancelLaneSwitcher);
    window.addEventListener("keydown", onTerminalKey, true);
    window.addEventListener("keydown", onShortcutKey);
    return () => {
      cancelLaneSwitcher();
      window.removeEventListener("keydown", onLaneSwitcherKey, true);
      window.removeEventListener("keyup", onLaneSwitcherRelease, true);
      window.removeEventListener("blur", cancelLaneSwitcher);
      window.removeEventListener("keydown", onTerminalKey, true);
      window.removeEventListener("keydown", onShortcutKey);
    };
  }, []);
}
