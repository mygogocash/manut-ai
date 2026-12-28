// What the command palette lists, built from data so a later item adds one line.
//
// It adds no power of its own. "Go to" rows only open a page. "Do" rows only press what a person could press somewhere
// else in the app, each calling the function that button calls; every definition names where else it is pressed
// (`elsewhere`, found in the app's own files), and a test fails when that place is gone. Nothing here approves, sends,
// removes or pays: an ask stays an ask on its own card (registry.test.ts holds the registry to that).
import { openQuickOpen } from "./state";
import { LANG_NAMES, LANGS, t, type Key, type Lang } from "../i18n";
import type { MenuPage } from "../state/store";
import { APP_PAGES, LIST_ICON } from "../settings/pageList";
import { MENU_ROWS, moreEntries, rowPage, type MenuRow } from "../sidebar/menu";
import type { Places } from "./places";
import type { IconName } from "../ui/icons";
import type { EditorInfo } from "../code/editor";
import type { LaneMark } from "../code/laneMark";
import type { TerminalScript } from "../terminal/scriptTypes";
import { scriptKey } from "../terminal/scripts";
import type { KeyShown } from "../app/keyHints";
import { isMacHere } from "../app/keys";
import type { KeyAction } from "../app/keys";
import { LOOK_ICON, LOOK_VIEWS, type LookView } from "../code/paneState";
import type { LaneRow } from "../code/Lanes";
import { attentionLaneRows, LANE_ATTENTION_ACTIONS } from "../code/laneAttentionCommands";
import { WORKSPACE_SWITCH_ACTION, type WorkspaceSwitchPlace } from "./workspaceSwitch";

/** What the registry needs of the app: plain data and the functions the app's own buttons call. */
export interface PaletteCtx {
  lang: Lang;
  scripts?: { rows: TerminalScript[]; run(id: string): void };
  /** the members the menu lists, in its order, with the name each shows */
  bots: { name: string; displayName: string }[];
  /** the member Home's box sends to unless changed (Manut) while a new thread with them can be started, else null */
  buddy: { name: string; displayName: string } | null;
  /** Kit, while a new thread with Kit can be started (Kit listed, reachable, not on another computer): Make with Kit in a new chat */
  kit?: { name: string; displayName: string } | null;
  /** The Team page's Add a member, as its Add button opens it: the page opens with the same dialog, and nothing is added until the
   *  person finishes it. Absent for a person who only helps, who has no Add (item 237l). */
  addMember?(): void;
  /** Settings › People is offered for this shop */
  people: boolean;
  /** Settings › Permission is offered for this shop: the person owns it (pages/ConsentPane.tsx, `consentOffered`) */
  consent?: boolean;
  places: Places;
  /** the editor "Open in" uses now (the saved choice, else the first installed), or null while none is installed */
  editor?: EditorInfo | null;
  lanes?: { codeMode: boolean; current: string | null; rows: readonly LaneRow[]; open(id: string): void };
  /** The lane in view, whose pane shows Diff, Preview or Tests (item 249): `show` is the press of the pane's chip, of its key and of the
   *  lane row's menu. null while no lane in view has its pane in this window (none open, its terminal showing, or it is in its own window). */
  lanePane?: { show(view: LookView): void } | null;
  /** The lane in view's "Put up for review", the press of its header button (code/laneReview.ts, item 354): present only while that
   *  button is offered and its step is closed. `start` opens the lane's own flow (the draft, then its one ask); the palette sends nothing. */
  laneReview?: { start(): void } | null;
  /** The bottom terminal panel, shown or hidden as its key does (item 354): `open` says which word the row has. */
  terminals?: { open: boolean; toggle(): void };
  /** The lane that is open in its own window brought back here, while there is one (item 163g); null when none is away. */
  laneAway?: { back(): void } | null;
  /** The lane in view, offered in its own window while the switch in Settings › Under the hood › Developer is on and the lane is here
   *  (item 163n); null otherwise, which it always is with the switch off. */
  laneWindow?: { open(): void } | null;
  openPage(page: MenuPage): void;
  /** History with `query` in its search box and the focus there */
  openHistory(query: string): void;
  openSettings(page: string): void;
  /** the Team page's New thread for a member */
  newThread(bot: string): void;
  setLanguage(lang: Lang): void;
  /** the Code page's + menu, as ⌘N opens it */
  openNewSessionMenu(): void;
  /** the key sheet, as ⌘/ opens it (item 167d) */
  openKeySheet(): void;
  /** The lane switcher without held keys, for arrows, Enter and Esc. */
  openLaneSwitcher(): void;
  /** the side menu, shown or hidden, as its Hide button and ⇧⌘S do (item 167d) */
  toggleSide(): void;
  /** the workflows Settings › Workflows offers Run now for at this moment (Workflows on, the file readable, no run going) */
  workflows: { file: string; name: string }[];
  /** Settings › Workflows' Run now for workflow `file`, on its page */
  runWorkflow(file: string): void;
  /** A member's own page on My team (item 359), or their main chat where the person only helps (item 323): Search finds the members by
   *  name. */
  openMember?(bot: string): void;
  /** More's Activity and Automations (item 323), which were reached from History and Customize: Go to lists them with the pages. */
  openActivity?(): void;
  openAutomations?(): void;
  /** Home's box with these words in it, unsent, for the way forward when nothing matches (chat.md "Search everything": "Ask Manut
   *  instead"); none while no member can take a new chat. The palette still sends nothing: the person sends from the box, and Home's
   *  mode says where the words go (it opens on Chat, which asks the lead in its main chat). */
  askManut?(words: string): void;
  /** The person's workspaces and switch handler for ⌘K "switch" (item 371, #1088). */
  workspaces?: WorkspaceSwitchPlace | null;
}

export interface Row {
  id: string;
  label: string;
  /** a quiet second line or tail (who a chat is with) */
  hint?: string;
  /** when the chat last moved (e.g. "14:02" today or the day label), shown quietly beside `hint` */
  when?: string;
  /** Search terms in addition to the visible title, such as a lane's branch. */
  keywords?: string[];
  /** the row's icon, from the brand's set: every row of the command menu has one before its word (the canvas's Search
   *  board); a row given none takes its group's */
  icon?: IconName;
  /** among the chats: the team's work, which is no chat and so is left out of Recent (item 383c4c) */
  work?: true;
  /** a product the row names (an editor), drawn by its own logo in the icon's place: an id AgentIcon knows, and its name */
  mark?: { id: string; title: string };
  /** the lane the row stands for, as its one mark (code/laneMark.ts, item 167b): the kit's status dot in the icon's place, and the title
   *  in weight 600 while the lane was not looked at. */
  lane?: LaneMark;
  /** the app's key for this row's action, if it has one: drawn at the row's tail as the canvas's Search board does, always as the
   *  person set it on Settings › Shortcuts (item 99, item 167d), and nothing when they gave it none */
  keyAction?: KeyAction;
  /** A fixed key whose position follows the saved script bar. */
  fixedKey?: KeyShown | null;
  /** Optional live authorization check evaluated right before opening, so a stale row cannot open an unauthorized destination. */
  authorize?(): boolean;
  run(): void;
}

/** Each page's icon, the drawing its row has in the side menu (sidebar/menuIcons.tsx). */
const MENU_ICON: Record<MenuRow, IconName> = {
  new: "message-plus",
  needs: "inbox",
  team: "users",
  code: "code",
  artifacts: "grid",
  customize: "sliders",
  history: "clock",
};

// New chat and My team as the sidebar names them since item 323, so Go to and the sidebar say one thing
const MENU_WORDS: Record<MenuRow, Key> = {
  new: "menu.newChat",
  needs: "menu.needs",
  team: "menu.myTeam",
  code: "menu.code",
  artifacts: "menu.artifacts",
  customize: "menu.customize",
  history: "menu.history",
};

/** What finds Library besides its name (item 381b): the name it had until then, which other AI apps use too, and its page's title. */
const libraryWords = (): string[] => ["Artifacts", t("made.title")];

/** What finds Customize besides its name: the real tabs it currently holds (Memory and Connections). */
const customizeWords = (): string[] => [t("customize.tab.memory"), t("customize.tab.connections")];

/** "Go to": every page of the side menu and of its More, then every Settings page, by the names the app already shows. History,
 *  which the sidebar no longer lists (item 323), is one of them. */
export function goRows(c: PaletteCtx): Row[] {
  const pages: Row[] = MENU_ROWS.map((row) => ({
    id: `go:${row}`,
    label: t(MENU_WORDS[row]),
    ...(row === "artifacts" ? { keywords: libraryWords() } : row === "customize" ? { keywords: customizeWords() } : {}),
    icon: MENU_ICON[row],
    run: () => c.openPage(rowPage(row)),
  }));
  // More's two pages that are not menu pages, named as More names them and found by their pages' own titles too
  const more: Row[] = [
    ...(c.openActivity ? [{ id: "go:activity", label: t("menu.activity"), keywords: [t("act.title")], icon: "list" as const, run: () => c.openActivity!() }] : []),
    ...(c.openAutomations ? [{ id: "go:automations", label: t("menu.automations"), keywords: [t("auto.title")], icon: "clock" as const, run: () => c.openAutomations!() }] : []),
  ];
  const settings = t("set.title");
  // each Settings page by the icon its entry in Settings' list leads with (item 122); a member's page by Settings' own
  const own = (id: string, name: string, icon: IconName = "gear", keyAction?: KeyAction): Row => ({ id: `go:settings:${id}`, label: `${settings} › ${name}`, icon, ...(keyAction ? { keyAction } : {}), run: () => c.openSettings(id) });
  return [
    ...pages,
    ...more,
    // ⌘, opens Settings, on General until the person has been to another page, so the key is this row's
    own("general", t("set.general"), "gear", "settings"),
    own("bots", t("set.allBots"), LIST_ICON.bots),
    ...c.bots.map((b) => own(`bot:${b.name}`, b.displayName)),
    ...(c.people ? [own("people", t("set.people"), LIST_ICON.people)] : []),
    ...(c.consent ? [own("consent", t("consent.nav"), LIST_ICON.consent)] : []),
    // General is listed first above, so the App list skips it
    ...APP_PAGES.filter((p) => p.id !== "general").map((p) => own(p.id, t(p.label), p.icon)),
  ];
}

/** An action the app already offers somewhere else, and what it needs to be offered here. */
export interface ActionDef {
  id: string;
  /** where the app already presses the same thing, for a test to find: a `data-testid` it draws, or (with a call in it) the
   *  call a button makes. A test fails when it is gone from the app's own files. */
  elsewhere: string;
  /** the rows it offers now; none while the place it needs is not open */
  offer(c: PaletteCtx): Row[];
}

export const ACTIONS: ActionDef[] = [
  {
    id: "terminal-script",
    elsewhere: "script-run",
    offer: (c) => (c.scripts?.rows ?? []).map((s, index) => ({ id: `do:terminal-script:${s.id}`, label: t("scripts.run", { name: s.name }), icon: "terminal", fixedKey: scriptKey(index, isMacHere()), run: () => c.scripts?.run(s.id) })),
  },
  {
    id: "quick-open",
    elsewhere: "lane-files-quick",
    offer: (c) => c.places.laneFiles ? [{ id: "do:quick-open", label: t("files.quickOpen"), keyAction: "quick-open", icon: "code", run: () => openQuickOpen() }] : [],
  },
  {
    // the Team page's member menu, "New chat with ..."; the chat box offers it too
    id: "new-chat",
    elsewhere: "s.newThread(b.name)",
    offer: (c) => (c.buddy ? [{ id: "do:new-chat", label: t("thread.newWith", { name: c.buddy.displayName }), icon: "message-plus", run: () => c.newThread(c.buddy!.name) }] : []),
  },
  {
    // Kit's thread, as Home's box starts one once Kit is picked there; the chat box and the Team page's menu start the same thread
    id: "new-chat-kit",
    elsewhere: "s.newThread(b.name)",
    offer: (c) => (c.kit ? [{ id: "do:new-chat-kit", label: t("nc.make", { kit: c.kit.displayName }), icon: "message-plus", run: () => c.newThread(c.kit!.name) }] : []),
  },
  {
    // the Team page's Add button: the same dialog, never an add of its own
    id: "add-member",
    elsewhere: "team-add-open",
    offer: (c) => (c.addMember ? [{ id: "do:add-member", label: t("addm.title"), icon: "plus", run: () => c.addMember!() }] : []),
  },
  {
    id: "new-session",
    elsewhere: "session-new",
    offer: (c) => [{ id: "do:new-session", label: t("sessions.new"), icon: "terminal", keyAction: "new-session", run: () => c.openNewSessionMenu() }],
  },
  {
    id: "new-lane",
    elsewhere: "lane-new",
    offer: (c) => (c.places.lane ? [{ id: "do:new-lane", label: t("lane.new"), icon: "plus", run: () => c.places.lane!.newLane() }] : []),
  },
  {
    // the Code page's open project, opened in the person's editor: the same call as a lane's menu (code/editor.ts)
    id: "open-editor-project",
    elsewhere: "projectEditorPlace(root, getHost()",
    offer: (c) => (c.editor && c.places.editorProject ? [{ id: "do:open-editor:project", label: t("editor.openProject", { name: c.editor.label }), icon: "code", mark: { id: c.editor.id, title: c.editor.label }, run: () => c.places.editorProject!.open() }] : []),
  },
  {
    // the open session or lane: a session row's menu and a lane's menu offer the same
    id: "open-editor-session",
    elsewhere: "lane-open-editor",
    offer: (c) => (c.editor && c.places.editorSession ? [{ id: "do:open-editor:session", label: t("editor.openSession", { name: c.editor.label }), icon: "code", mark: { id: c.editor.id, title: c.editor.label }, run: () => c.places.editorSession!.open() }] : []),
  },
  {
    // the pane beside the lane in view, on Diff, Preview or Tests (item 249): the lane row's menu opens the same (code/Lanes.tsx), and the
    // pane's keys do what these rows do, so each shows the key the person set for its chip
    id: "lane-pane",
    elsewhere: "openLaneView(row.id, view)",
    offer: (c) => (c.lanePane ? LOOK_VIEWS.map((view) => ({ id: `do:lane-pane:${view}`, label: t(`lane.show.${view}` satisfies Key), icon: LOOK_ICON[view], keyAction: `pane-${view}` as const, run: () => c.lanePane!.show(view) })) : []),
  },
  {
    // the lane header's Put up for review (code/LaneStep.tsx): the same flow, so its draft and its one ask are the lane's own; the lane's
    // button has no key, so this row shows none (item 354)
    id: "lane-review",
    elsewhere: "lane-step-button",
    offer: (c) => (c.laneReview ? [{ id: "do:lane-review", label: t("review.start"), icon: "git-pull-request", run: () => c.laneReview!.start() }] : []),
  },
  {
    // the bottom terminal panel: ⌃` does the same, and the row shows the key as the person has set it (item 354)
    id: "terminals",
    elsewhere: "toggleTerminalPanel()",
    offer: (c) => (c.terminals ? [{ id: "do:terminals", label: t(c.terminals.open ? "pal.terminalsHide" : "pal.terminalsShow"), icon: "terminal", keyAction: "terminal", run: () => c.terminals!.toggle() }] : []),
  },
  {
    // the side menu's Hide button and the top left button that shows it again: the same switch as ⇧⌘S
    id: "side-menu",
    elsewhere: "menu-hide",
    offer: (c) => [{ id: "do:side-menu", label: t("key.sidebar"), icon: "panel-left", keyAction: "sidebar", run: () => c.toggleSide() }],
  },
  {
    // the key sheet opens over the page and changes nothing; Settings › Shortcuts has the same button
    id: "key-sheet",
    elsewhere: "keys-sheet-open",
    offer: (c) => [{ id: "do:key-sheet", label: t("key.sheet"), icon: "keyboard", keyAction: "key-sheet", run: () => c.openKeySheet() }],
  },
  {
    // the lane open in its own window, brought back: the same call as its More menu's Return and its placeholder's (windows/display.ts)
    id: "lane-return",
    elsewhere: "lane-return",
    offer: (c) => (c.laneAway ? [{ id: "do:lane-return", label: t("second.returnHere"), icon: "arrow-left", run: () => c.laneAway!.back() }] : []),
  },
  {
    // the lane in view, opened in its own window: the same call as its More menu's and its header's (windows/openInWindow.ts)
    id: "lane-window",
    elsewhere: "openLaneInItsWindow(laneId)",
    offer: (c) => (c.laneWindow ? [{ id: "do:lane-window", label: t("second.openHere"), icon: "box-arrow-out", keyAction: "open-window", run: () => c.laneWindow!.open() }] : []),
  },
  {
    id: "lane-switcher",
    elsewhere: "openLaneSwitcher(c,",
    offer: (c) => (c.lanes?.rows.length ? [{ id: "do:lane-switcher", label: t("pal.switcher"), icon: "code", keyAction: "lane-switcher", run: () => c.openLaneSwitcher() }] : []),
  },
  WORKSPACE_SWITCH_ACTION,
  ...LANE_ATTENTION_ACTIONS,
  {
    id: "microphone",
    elsewhere: "voice-mic",
    offer: (c) => {
      const b = c.places.box;
      if (!b) return [];
      return [{ id: "do:microphone", label: b.micLive() ? t("voice.micStop") : t("voice.mic", { lang: b.spoken() }), icon: "mic", run: () => b.toggleMic() }];
    },
  },
  {
    id: "voice-mode",
    elsewhere: "voice-mode",
    offer: (c) => {
      const b = c.places.box;
      if (!b) return [];
      return [{ id: "do:voice-mode", label: b.modeLive() ? t("voice.modeStop") : t("voice.mode", { lang: b.spoken() }), icon: "audio-lines", run: () => b.toggleMode() }];
    },
  },
  {
    // opens the Team page's own question ("Pause everyone?"); the pause itself is still that card's button
    id: "pause-question",
    elsewhere: "pause-open",
    offer: (c) => (c.places.pause ? [{ id: "do:pause-question", label: t("pause.button"), icon: "pause", run: () => c.places.pause!.ask() }] : []),
  },
  {
    // Settings › Workflows' Run now, a row for each workflow it is offered for now: the run is a lane whose every ask is still its
    // card's, and the dial reads it at its most careful level
    id: "workflow",
    elsewhere: "workflow-run-now",
    offer: (c) => c.workflows.map((w) => ({ id: `do:workflow:${w.file}`, label: t("wf.palette", { name: w.name }), icon: "nodes", run: () => c.runWorkflow(w.file) })),
  },
  {
    // Settings › Report a problem: opens the page, which gathers and shows the report; nothing is sent from the palette
    id: "report-problem",
    elsewhere: "report-page",
    offer: (c) => [{ id: "do:report-problem", label: t("set.report"), icon: "flag", run: () => c.openSettings("report") }],
  },
  {
    id: "language",
    elsewhere: "language",
    offer: (c) => LANGS.filter((l) => l !== c.lang).map((l) => ({ id: `do:language:${l}`, label: `${t("lang.title")}: ${LANG_NAMES[l]}`, icon: "globe", run: () => c.setLanguage(l) })),
  },
  {
    id: "runtime",
    elsewhere: "dev-runtime",
    offer: (c) => {
      const r = c.places.runtime;
      if (!r) return [];
      const other = r.mode === "practice" ? "connected" : "practice";
      return [{ id: `do:runtime:${other}`, label: `${t("dev.runtime")}: ${t(other === "practice" ? "dev.practice" : "dev.connected")}`, icon: "plug", run: () => r.set(other) }];
    },
  },
];

/** "Do": what the open screen and the app offer, in the registry's order. */
export function doRows(c: PaletteCtx): Row[] {
  return ACTIONS.flatMap((a) => a.offer(c));
}

/** The team's members, each opening their page on My team (item 359; their main chat, where the person only helps at the shop, item 323):
 *  found by name when something is typed. */
export function memberRows(c: PaletteCtx): Row[] {
  if (!c.openMember) return [];
  // found by the name shown and the one the runtime knows them by; "Team member" is said beside them, not searched, or typing
  // "team" would list the whole team
  return c.bots.map((b) => ({ id: `member:${b.name}`, label: b.displayName, hint: t("pal.member"), keywords: [b.name], icon: "user", run: () => c.openMember!(b.name) }));
}

/** Where a member found by name goes (item 359): their page on My team, which the flow's "⌘K, then type a member's name" names. A person who
 *  only helps at the shop has no member's page to open (My team there says it is the owner's), so they get the member's main chat, as every
 *  person got before. */
export function memberRoute(helper: boolean, open: { page: (bot: string) => void; chat: (bot: string) => void }): (bot: string) => void {
  return helper ? open.chat : open.page;
}

/** More's Activity and Automations as Search offers them: to the people More's menu lists them for, by the same rule
 *  (`moreEntries`). A helper's More leaves both out, the owner's pages alone, so Search does not offer them either, rather
 *  than open a page that only says it is the owner's (Automations after asking the runtime for the routines, as opening it
 *  does). */
export function moreRoutes(helper: boolean, open: { activity: () => void; automations: () => void }): Pick<PaletteCtx, "openActivity" | "openAutomations"> {
  const entries = moreEntries(helper);
  return {
    ...(entries.includes("activity") ? { openActivity: open.activity } : {}),
    ...(entries.includes("automations") ? { openAutomations: open.automations } : {}),
  };
}

/** Opening uses the band's own press, including its unanswered card in view. */
export function laneRows(c: PaletteCtx): Row[] {
  return attentionLaneRows(c);
}
