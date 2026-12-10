import { useScripts, runScript } from "../terminal/scripts";
import { useFiles } from "../code/fileStore";
import { rankFiles } from "../code/fileRead";
// The command palette (item 77a): the box ⌘K opens. A text field over a short list of where to go, what to do and what was
// said before, in the look of the app's other popovers. `PaletteView` draws a given list so tests can draw any state;
// `Palette` keeps the typing and the cursor and acts. Picking a row closes the palette, gives the focus back to where it
// was, and then does the one thing the row says: open a page, or press what a button elsewhere presses. A row whose action has
// a key shows it at its tail, the person's own (item 167d), and the foot says what Return and Esc do and which key opens this box.
import { useKeepFocus } from "./keepFocus";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import "./palette.css";
import { t, type Key } from "../i18n";
import { composing } from "../lib/ime";
import { getStore, selectSidebarBots, useStore } from "../state/store";
import { homeBot } from "../sidebar/menu";
import { peopleOffered, consentOffered } from "../pages/shopOffered";
import { useJobList } from "../pages/RecentWork";
import { useRowMarks } from "../sidebar/rows";
import { openNewSessionMenu } from "../sessions/newMenu";
import { closePalette, paletteOpen, usePaletteOpen, usePaletteMode } from "./state";
import { useLeaving } from "../ui/leave";
import { getWorkflows, useWorkflows } from "../workflows/runner";
import { standingOf } from "../workflows/allow";
import { useWorkflowSettings } from "../workflows/settings";
import { usePlaces } from "./places";
import { useEditorChoice } from "../code/editor";
import { markWords } from "../code/laneMark";
import { getHost } from "../sessions/host";
import { keyResult } from "./filter";
import { chatRows } from "./chats";
import { buildGroups, flat, noneWords, resultCount, type Group } from "./groups";
import { HOME_BOX, kitOf } from "../pages/home";
import { memberRoute, moreRoutes, type PaletteCtx, type Row } from "./registry";
import { helpedShop } from "../lib/shops";
import { Icon } from "../ui/icons";
import { AgentIcon } from "../ui/AgentIcon";
import { LaneDot } from "../code/LaneDot";
import { KeyCaps } from "../ui/KeyCaps";
import { enterName, keyShown, useKeys } from "../app/keyHints";
import { isMacHere } from "../app/keys";
import { toggleSide } from "../sidebar/sideState";
import { openKeySheet } from "../keysheet/state";
import { laneRowsFrom, openLane, openLaneView, paneInMain, useLaneStores } from "../code/Lanes";
import { useCodeView } from "../code/codeView";
import { openLaneSwitcher } from "../code/switcherState";
import { currentRow } from "../sidebar/menu";
import { returnLaneToMain } from "../windows/display";
import { openLaneInItsWindow } from "../windows/openInWindow";
import { useSecondWindowOn } from "../windows/secondWindowSetting";
import { isLaneChat } from "../code/laneStore";
import { getSessions } from "../sessions/sessions";
import { useDisplayState } from "../windows/displayState";
import { useLaneReview } from "../code/laneReview";
import { useTermPanel } from "../terminal/state";
import { toggleTerminalPanel } from "../terminal/togglePanel";

const LIST_ID = "palette-list";
const optionId = (i: number) => `palette-opt-${i}`;

export interface PaletteViewProps {
  query: string;
  mode?: "commands" | "files";
  status?: string;
  onQuery: (q: string) => void;
  groups: Group[];
  cursor: number;
  onPick: (row: Row) => void;
  onHover: (i: number) => void;
  onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => void;
  onBackdrop: () => void;
  inputRef?: RefObject<HTMLInputElement | null>;
  /** The dialog, so the overlay can keep the focus inside it while it is open (keepFocus.ts). */
  dialogRef?: RefObject<HTMLDivElement | null>;
  /** Closed and fading out (ui/leave.ts): drawn inert, so nothing in it takes a key or a press. */
  leaving?: boolean;
}

/** Whether a mouse move is the person's: the browser also sends a move, at the same place, when the list changes under a
 *  pointer that is resting, and that must not move the cursor while they type (Enter would then open another row). */
export function pointerMoved(last: { x: number; y: number } | null, x: number, y: number): boolean {
  return last !== null && (last.x !== x || last.y !== y);
}

export function PaletteView(p: PaletteViewProps) {
  let at = -1;
  // the person's keys, drawn again when they change one while the palette is open
  const keys = useKeys();
  const mac = isMacHere();
  const searchKey = keyShown(keys, p.mode === "files" ? "quick-open" : "search", mac);
  const total = flat(p.groups).length;
  const results = resultCount(p.groups);
  // where the pointer was at its last move over the list (none yet: the first move only notes it)
  const pointer = useRef<{ x: number; y: number } | null>(null);
  return (
    <div
      className="pal-back"
      onMouseDown={(e) => e.target === e.currentTarget && p.onBackdrop()}
      data-testid="palette-backdrop"
      {...(p.leaving ? { "data-leaving": "", inert: true, "aria-hidden": true } : {})}
    >
      <div ref={p.dialogRef} className="pal" role="dialog" aria-modal="true" aria-label={t(p.mode === "files" ? "files.quickOpen" : "pal.title")} onKeyDown={p.onKeyDown} data-testid="palette">
        {/* The canvas's Search board: the magnifier, the field, and Esc to say how it closes. */}
        <div className="pal-s">
        <Icon name="search" />
        <input
          ref={p.inputRef}
          className="pal-in"
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={LIST_ID}
          aria-activedescendant={total ? optionId(p.cursor) : undefined}
          aria-label={t(p.mode === "files" ? "files.quickOpen" : "pal.title")}
          placeholder={t(p.mode === "files" ? "files.openPh" : "pal.ph")}
          value={p.query}
          onChange={(e) => p.onQuery(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          data-testid="palette-input"
        />
        <span className="pal-kbd" aria-hidden="true">
          Esc
        </span>
        </div>
        {/* How many results there are, said to a screen reader as the list changes under what is typed (chat.md: “12 results”);
            when there are none, the status line under the field says so instead. */}
        <span className="vh" role="status" aria-live="polite" data-testid="palette-count">
          {p.query.trim() && results > 0 ? t(results === 1 ? "pal.count1" : "pal.count", { n: results }) : ""}
        </span>
        {p.status && <p className="pal-none" role="status" data-testid="palette-status">{p.status}</p>}
        <ul className="pal-list" id={LIST_ID} role="listbox" aria-label={t(p.mode === "files" ? "files.quickOpen" : "pal.title")} data-testid="palette-list">
          {p.groups.map((g) => (
            <li key={g.key} role="presentation" className="pal-g" data-testid={`palette-group-${g.key}`}>
              {g.heading && <div className="pal-h">{t(g.heading as Key)}</div>}
              <ul role="presentation">
                {g.rows.map((r) => {
                  at += 1;
                  const i = at;
                  const shown = r.keyAction ? keyShown(keys, r.keyAction, mac) : r.fixedKey;
                  return (
                    <li
                      key={r.id}
                      id={optionId(i)}
                      role="option"
                      aria-selected={i === p.cursor}
                      className={`pal-row${i === p.cursor ? " on" : ""}${r.lane?.notLooked ? " unread" : ""}`}
                      // the mouse never takes the focus off the field
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseMove={(e) => {
                        const moved = pointerMoved(pointer.current, e.clientX, e.clientY);
                        pointer.current = { x: e.clientX, y: e.clientY };
                        if (moved && i !== p.cursor) p.onHover(i);
                      }}
                      onClick={() => p.onPick(r)}
                      data-testid="palette-row"
                      data-row={r.id}
                      {...(shown ? { "aria-keyshortcuts": shown.aria } : {})}
                    >
                      {r.lane ? <LaneDot mark={r.lane} testId="palette-lane-mark" /> : r.mark ? <AgentIcon id={r.mark.id} title={r.mark.title} size={16} /> : <Icon name={r.icon ?? g.icon} />}
                      <span className="pal-n">{r.label}</span>
                      {r.lane && <span className="vh">{`, ${markWords(r.lane)}`}</span>}
                      {r.hint && <span className="pal-sub">{r.hint}</span>}
                      {shown && <KeyCaps shown={shown} />}
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
          {total === 0 && (
            <li role="presentation" className="pal-none" data-testid="palette-none">
              {t("pal.none")}
            </li>
          )}
        </ul>
        {/* The Search board's foot: what Return and Esc do, and, at the end, the key that opens this box (the person's own, and
            nothing when they gave it none). */}
        <div className="pal-foot" data-testid="palette-foot">
          <span className="pal-fh">
            <KeyCaps shown={{ caps: [enterName(mac)] }} />
            {t("pal.footOpen")}
          </span>
          <span className="pal-fh">
            <KeyCaps shown={{ caps: ["Esc"] }} />
            {t("pal.footClose")}
          </span>
          {searchKey && (
            <span className="pal-fh pal-fe" data-testid="palette-foot-key">
              <KeyCaps shown={searchKey} />
              {t("pal.footSearch")}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function OpenPalette({ leaving, mode }: { leaving: boolean; mode: "commands" | "files" }) {
  const s = useStore();
  const laneStores = useLaneStores();
  const places = usePlaces();
  const display = useDisplayState();
  const away = display.away;
  const windowOn = useSecondWindowOn();
  const codeView = useCodeView();
  const review = useLaneReview();
  const term = useTermPanel();
  const files = useFiles(places.laneFiles?.dir ?? null, "", mode === "files");
  const editor = useEditorChoice(getHost(), places.editorSession?.folder ?? places.editorProject?.folder);
  const { jobs } = useJobList();
  // what the person put away (item 76): an archived chat is left out of Recent and of what is found (chats.ts)
  const marks = useRowMarks();
  const wf = useWorkflows();
  const wfOn = useWorkflowSettings().on;
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  // a control that takes the focus late (the chat box) must not leave Escape with nobody to hear it
  const dialog = useRef<HTMLDivElement>(null);
  useKeepFocus(dialog, input, paletteOpen);

  const scripts = useScripts();
  const { groups, searched } = useMemo((): { groups: Group[]; searched: number } => {
    if (mode === "files") {
      const place = places.laneFiles;
      const paths = rankFiles(files.files?.paths ?? [], query, files.recent).slice(0, 100);
      return { groups: [{ key: "files" as const, heading: "lane.pane.files" as const, icon: "code" as const, rows: paths.map((path) => ({ id: `file:${path}`, label: path, run: () => place?.open(path) })) }], searched: 0 };
    }
    const listed = selectSidebarBots(s);
    const lead = homeBot(s.bots, listed.map((b) => b.name));
    const leadBot = s.bots.find((b) => b.name === lead);
    const laneRows = laneRowsFrom(laneStores, () => true);
    const inView = s.ui.view === "session" ? s.ui.session : null;
    const ctx: PaletteCtx = {
      lang: s.ui.lang,
      scripts: { rows: scripts, run: (id) => { void runScript(id); } },
      bots: listed.map((b) => ({ name: b.name, displayName: b.display_name })),
      // a new thread needs a member the runtime can reach that does not run on another computer, as the Team page's menu does
      buddy: leadBot && leadBot.status !== "offline" && !leadBot.host ? { name: leadBot.name, displayName: leadBot.display_name } : null,
      // Kit by the name the team and the runtime use for Kit (home.ts `kitOf`), on the same terms as Buddy above
      kit: (() => {
        const kit = kitOf(listed.map((b) => b.name));
        const bot = kit ? s.bots.find((b) => b.name === kit) : undefined;
        return bot && bot.status !== "offline" && !bot.host ? { name: bot.name, displayName: bot.display_name } : null;
      })(),
      // the Team page's own Add dialog opens (the store's openAddMember shows the page); a person who only helps has none
      addMember: helpedShop(s.shops) ? undefined : () => s.openAddMember(null),
      people: peopleOffered(),
      consent: consentOffered(s.shops.list.find((r) => r.id === s.shops.current) ?? null),
      places,
      editor,
      lanes: { codeMode: currentRow(s.ui, s.selectedBot) === "code", current: inView, rows: laneRows, open: openLane },
      // the lane in view, its pane on Diff, Preview or Tests: the chip's press, while the pane is beside its chat in this window (item 249)
      // and the view is the developer's, since the owner's view draws no pane (item 251b)
      lanePane: inView && laneRows.some((r) => r.id === inView) && paneInMain(laneStores.ss.list.find((r) => r.id === inView), away && display.laneId === inView, codeView) ? { show: (view) => openLaneView(inView, view) } : null,
      // the lane header's Put up for review, while its button is offered for the lane in view (item 354)
      laneReview: inView && review && review.lane === laneStores.ss.list.find((r) => r.id === inView)?.lane?.worktree ? { start: review.press } : null,
      terminals: { open: term.open, toggle: toggleTerminalPanel },
      // the lane that is open in its own window, while there is one: the same Return as its More menu's (item 163g)
      laneAway: away ? { back: () => void returnLaneToMain() } : null,
      // the lane in view, opened in its own window, only while the switch is on and no lane is away (item 163n)
      laneWindow: windowOn && !away && s.ui.view === "session" && s.ui.session && isLaneChat(getSessions().chatKey(s.ui.session)) ? { open: () => void openLaneInItsWindow(s.ui.session!) } : null,
      openPage: (page) => s.openPage(page),
      openHistory: (q) => s.openPage("history", { find: true, query: q }),
      openSettings: (page) => s.openSettings(page),
      newThread: (bot) => void s.newThread(bot),
      setLanguage: (lang) => void s.setLanguage(lang),
      // the + menu lives on the Code page: away from it that page opens first, as ⌘N does
      openNewSessionMenu: () => {
        if (getStore().getState().ui.view !== "code") s.openPage("code");
        openNewSessionMenu();
      },
      // the key sheet opens over the page and asks nothing; the side menu's switch is its Hide button's and ⇧⌘S's
      openKeySheet: () => openKeySheet(),
      openLaneSwitcher: () => { openLaneSwitcher(); },
      toggleSide: () => toggleSide(),
      // what Settings › Workflows offers Run now for: none while Workflows is off, a file that is no workflow, one the person has
      // not allowed as it is now (item 91), or a run going
      workflows: wfOn ? wf.files.flatMap((f) => ("workflow" in f && !wf.live[f.file] && standingOf(f.workflow, wf.allowed) === "allowed" ? [{ file: f.file, name: f.workflow.name }] : [])) : [],
      // the Run now on its page: the page opens, so the run is seen starting where its button is
      runWorkflow: (file) => {
        s.openSettings("workflows");
        void getWorkflows().runNow(file);
      },
      // a member found by name opens their page on My team, the flow's "⌘K, then type a member's name" (item 359); Message there opens their
      // main chat. A person who only helps has no members page to open (My team says it is the owner's), so their chat opens, as it did.
      openMember: memberRoute(!!helpedShop(s.shops), { page: (bot) => s.openMemberPage(bot), chat: (bot) => void s.selectBot(bot) }),
      // More's Activity and Automations, as its menu opens them and to the same people: none to a helper
      ...moreRoutes(!!helpedShop(s.shops), { activity: () => s.openActivity(), automations: () => s.openAutomations() }),
      // nothing matched: Home's box takes the words, unsent, as a chip of Home's puts its words there. The person sends them from the
      // box, and where they go is the box's mode's (home.ts `askRoute`): Home opens on Chat, which asks the lead in its main chat, the
      // sidebar's Manut, and Make would start a thread with Kit. Only while the lead can take a new chat, as New chat with them is offered.
      askManut: leadBot && leadBot.status !== "offline" && !leadBot.host ? (words) => {
        s.openPage("home");
        getStore().dispatch({ type: "ui.draft", bot: HOME_BOX, text: words });
      } : undefined,
    };
    // History's candidates, newest first, including previews and without the archived chats (chats.ts): before anything is typed
    // the newest are Recent, and typed, the shared scorer matches and limits them.
    const chats = chatRows(s, jobs, marks, Date.now());
    return { groups: buildGroups(ctx, query, chats), searched: chats.length };
    // the store's state is the whole of what these rows read
  }, [s, places, editor, jobs, marks, query, wf, wfOn, laneStores, mode, files, scripts, away, display.laneId, windowOn, codeView, review, term.open]);
  const rows = flat(groups);
  const at = Math.min(cursor, Math.max(0, rows.length - 1));

  const pick = (row: Row | undefined) => {
    if (!row) return;
    // the focus goes back first, so what the row opens may take it
    closePalette();
    row.run();
  };
  // the row under the cursor stays in view while the arrows move
  useEffect(() => {
    document.getElementById(optionId(at))?.scrollIntoView?.({ block: "nearest" });
  }, [at]);

  return (
    <PaletteView
      mode={mode}
      status={
        mode === "files"
          ? !places.laneFiles ? t("files.noLane") : files.failed ? t("files.unavailable") : files.reading ? t("files.loading") : files.files?.cut ? t("files.listCut") : undefined
          : // one sentence with what was searched, over the way forward (chat.md "Search everything": "Nothing found")
            query.trim() && resultCount(groups) === 0 ? noneWords(query.trim(), searched) : undefined
      }
      query={query}
      onQuery={(q) => {
        setQuery(q);
        setCursor(0);
      }}
      groups={groups}
      cursor={at}
      onPick={pick}
      onHover={setCursor}
      onBackdrop={() => closePalette()}
      inputRef={input}
      dialogRef={dialog}
      leaving={leaving}
      onKeyDown={(e) => {
        if (e.key === "Tab") {
          // the palette is a modal: the focus stays in its field
          e.preventDefault();
          return;
        }
        // an input method's own keys (its candidate list, its Enter) are not the palette's
        if (composing(e)) return;
        const r = keyResult(e.key, { cursor: at, count: rows.length, composing: false });
        if (r.do === "none" && e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        e.stopPropagation();
        if (r.do === "close") closePalette();
        else if (r.do === "pick") pick(rows[at]);
        else setCursor(r.cursor);
      }}
    />
  );
}

/** Mounted once by the app: draws nothing until ⌘K or the menu's Search opens it. Once closed it fades out where it
 *  stands, faster than it came (ui/leave.ts); opened again meanwhile, it starts afresh. */
export function Palette() {
  const { drawn, leaving, opened } = useLeaving(usePaletteOpen());
  const mode = usePaletteMode();
  return drawn ? <OpenPalette key={`${opened}:${mode}`} leaving={leaving} mode={mode} /> : null;
}
