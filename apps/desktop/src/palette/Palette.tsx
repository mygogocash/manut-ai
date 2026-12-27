import { Button } from "@manut/ui-kit";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";
import { useConnection } from "../app/connection";
import { allDrafts, onDraftChange } from "../app/drafts";
import { enterName, keyShown, useKeys } from "../app/keyHints";
import { isMacHere } from "../app/keys";
import { intoChat, takeDraft, useStash, type Stashed } from "../app/stash";
import { useCodeView } from "../code/codeView";
import { useEditorChoice } from "../code/editor";
import { rankFiles } from "../code/fileRead";
import { loadFiles, useFiles } from "../code/fileStore";
import { LaneDot } from "../code/LaneDot";
import { markWords } from "../code/laneMark";
import { laneRowsFrom, openLane, openLaneView, paneInMain, useLaneStores } from "../code/Lanes";
import { useLaneReview } from "../code/laneReview";
import { isLaneChat } from "../code/laneStore";
import { openLaneSwitcher } from "../code/switcherState";
import { t } from "../i18n";
import { openKeySheet } from "../keysheet/state";
import { composing } from "../lib/ime";
import { helpedShop } from "../lib/shops";
import { HOME_BOX, kitOf } from "../pages/home";
import { consentOffered, peopleOffered } from "../pages/shopOffered";
import { getHost } from "../sessions/host";
import { openNewSessionMenu } from "../sessions/newMenu";
import { getSessions } from "../sessions/sessions";
import { currentRow, homeBot } from "../sidebar/menu";
import { useRowMarks } from "../sidebar/rows";
import { toggleSide } from "../sidebar/sideState";
import { chatTarget, getStore, selectSidebarBots, useStore, viewedShopName } from "../state/store";
import { runScript, useScripts } from "../terminal/scripts";
import { useTermPanel } from "../terminal/state";
import { toggleTerminalPanel } from "../terminal/togglePanel";
import { AgentIcon } from "../ui/AgentIcon";
import { Icon } from "../ui/icons";
import { KeyCaps } from "../ui/KeyCaps";
import { useLeaving } from "../ui/leave";
import { returnLaneToMain } from "../windows/display";
import { useDisplayState } from "../windows/displayState";
import { openLaneInItsWindow } from "../windows/openInWindow";
import { useSecondWindowOn } from "../windows/secondWindowSetting";
import { standingOf } from "../workflows/allow";
import { getWorkflows, useWorkflows } from "../workflows/runner";
import { useWorkflowSettings } from "../workflows/settings";
import { chatRows } from "./chats";
import { filesDraftsRows } from "./filesDrafts";
import { keyResult } from "./filter";
import {
  buildGroups,
  flat,
  hasUnsettledSource,
  noneWords,
  resolveSelection,
  resultCount,
  selectableEntries,
  type Group,
  type GroupKey,
} from "./groups";
import { useKeepFocus } from "./keepFocus";
import "./palette.css";
import "../sidebar/shellU1.css";
import { usePlaces } from "./places";
import { memberRoute, moreRoutes, type PaletteCtx, type Row } from "./registry";
import {
  PaletteSourceLoader,
  type PaletteSourceFetchers,
  type PaletteSourcesSnapshot,
  type SourceStatus,
  type StatusSourceKey,
} from "./sources";
import { closePalette, paletteOpen, usePaletteMode, usePaletteOpen } from "./state";
// The command palette (item 77a, UX U02 #1130): the box ⌘K or ⇧⌘P opens. A text field over grouped results (Chats, Files and
// drafts, Members, Actions, Settings) clearly indicating the active workspace, in the look of the app's other popovers.
// `PaletteView` draws a given list so tests can draw any state; `OpenPalette` keeps the typing, async sources, stable selection
// and focus handling. Picking a row re-checks authorization, closes the palette, gives focus back to where it was, and runs only
// the authorized action. Remote sources load and retry independently without blocking usable local entries.

const LIST_ID = "palette-list";
const optionId = (i: number) => `palette-opt-${i}`;

/** Named cap on distinct query words highlighted in one row so pathological queries stay bounded. */
const MAX_HIGHLIGHT_TOKENS = 8;

/** Splits `label` into plain text and `<mark className="pal-mark">` runs matching `query` case-insensitively.
 *  Returns plain `label` untouched when `query` is blank or nothing matches, keeping markup minimal and safe. */
export function highlightLabel(label: string, query: string): ReactNode {
  const q = query.trim();
  if (!q || !label) return label;
  const tokens = [...new Set(q.toLocaleLowerCase().split(/\s+/).filter(Boolean))]
    .slice(0, MAX_HIGHLIGHT_TOKENS)
    .sort((a, b) => b.length - a.length);
  if (tokens.length === 0) return label;

  const lower = label.toLocaleLowerCase();
  // Guard against locale case folding changing string length, which would skew slice offsets.
  if (lower.length !== label.length) return label;

  const parts: ReactNode[] = [];
  let i = 0;
  let plainStart = 0;
  let matched = false;
  while (i < label.length) {
    const hit = tokens.find((tok) => lower.startsWith(tok, i));
    if (hit) {
      matched = true;
      if (i > plainStart) parts.push(label.slice(plainStart, i));
      parts.push(
        <mark key={i} className="pal-mark">
          {label.slice(i, i + hit.length)}
        </mark>,
      );
      i += hit.length;
      plainStart = i;
    } else {
      i += 1;
    }
  }
  if (!matched) return label;
  if (plainStart < label.length) parts.push(label.slice(plainStart));
  return parts;
}

export interface PaletteViewProps {
  query: string;
  mode?: "commands" | "files";
  /** Active workspace name shown in the palette header so the person always knows which workspace is being searched. */
  workspace?: string;
  status?: string;
  onQuery: (q: string) => void;
  groups: Group[];
  cursor: number;
  onPick: (row: Row) => void;
  onHover: (i: number) => void;
  onRetry?: (groupKey: GroupKey, retry: () => void) => void;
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

/** Formats one degraded source's user-facing message, naming its group in plain words. */
function sourceNoticeText(group: Group): string {
  const src = group.source;
  if (!src) return "";
  if (src.message) return src.message;
  const label = group.heading ? t(group.heading) : t("pal.chats");
  return t(src.phase === "offline" ? "pal.sourceOffline" : "pal.sourceFailed", { group: label });
}

/** One polite announcement string for the palette's status live region: combines typed result count with any degraded source
 *  notices so failures are announced even when other groups still have matches. */
function liveAnnouncement(query: string, results: number, groups: readonly Group[]): string {
  const parts: string[] = [];
  if (query.trim() && results > 0) {
    parts.push(t(results === 1 ? "pal.count1" : "pal.count", { n: results }));
  }
  const seen = new Set<string>();
  for (const g of groups) {
    if (g.source?.phase === "failed" || g.source?.phase === "offline") {
      const msg = sourceNoticeText(g);
      if (msg && !seen.has(msg)) {
        seen.add(msg);
        parts.push(msg);
      }
    }
  }
  return parts.join(" ");
}

export function PaletteView(p: PaletteViewProps) {
  let at = -1;
  // the person's keys, drawn again when they change one while the palette is open
  const keys = useKeys();
  const mac = isMacHere();
  const searchKey = keyShown(keys, p.mode === "files" ? "quick-open" : "search", mac);
  const total = flat(p.groups).length;
  const results = resultCount(p.groups);
  const liveText = liveAnnouncement(p.query, results, p.groups);
  const listGroups = p.groups.filter((g) => g.rows.length > 0 || g.source?.phase === "loading");
  const degradedSources = p.groups.filter((g) => g.source?.phase === "failed" || g.source?.phase === "offline");
  // where the pointer was at its last move over the list (none yet: the first move only notes it)
  const pointer = useRef<{ x: number; y: number } | null>(null);
  return (
    <div
      className="pal-back"
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        // Prevent default browser focus drop to document.body after closePalette() restores focus (1108 UI-02).
        e.preventDefault();
        p.onBackdrop();
      }}
      data-testid="palette-backdrop"
      {...(p.leaving ? { "data-leaving": "", inert: true, "aria-hidden": true } : {})}
    >
      <div
        ref={p.dialogRef}
        className="pal"
        role="dialog"
        aria-modal="true"
        aria-label={t(p.mode === "files" ? "files.quickOpen" : "pal.title")}
        onKeyDown={p.onKeyDown}
        data-testid="palette"
      >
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
        {p.workspace && (
          <div className="pal-ws" data-testid="palette-workspace">
            <Icon name="home" />
            <span className="pal-ws-name">{t("pal.workspace", { name: p.workspace })}</span>
          </div>
        )}
        {/* Single polite live region: announces result counts as the user types, or a source failure/offline state. */}
        <span className="vh" role="status" aria-live="polite" data-testid="palette-count">
          {liveText}
        </span>
        {p.status && (
          <p className="pal-none" role="status" data-testid="palette-status">
            {p.status}
          </p>
        )}
        <ul
          className="pal-list"
          id={LIST_ID}
          role="listbox"
          aria-label={t(p.mode === "files" ? "files.quickOpen" : "pal.title")}
          data-testid="palette-list"
        >
          {listGroups.map((g) => {
            const headingId = g.heading ? `palette-group-h-${g.key}` : undefined;
            const headingText = g.heading ? t(g.heading) : "";
            const src = g.source;
            return (
              <li key={g.key} role="presentation" className="pal-g" data-testid={`palette-group-${g.key}`}>
                {g.heading && (
                  <div className="pal-h" id={headingId}>
                    <span className="pal-h-label">{headingText}</span>
                    {src?.phase === "loading" && (
                      <span className="pal-h-note" data-testid={`palette-source-loading-${g.key}`}>
                        {t("pal.sourceLoading")}
                      </span>
                    )}
                  </div>
                )}
                {g.rows.length > 0 && (
                  <ul role={g.heading ? "group" : "presentation"} aria-labelledby={headingId}>
                    {g.rows.map((r) => {
                      at += 1;
                      const i = at;
                      const shown = r.keyAction ? keyShown(keys, r.keyAction, mac) : r.fixedKey;
                      return (
                        <li
                          key={`${g.key}:${r.id}`}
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
                          data-group={g.key}
                          data-row={r.id}
                          {...(shown ? { "aria-keyshortcuts": shown.aria } : {})}
                        >
                          {r.lane ? (
                            <LaneDot mark={r.lane} testId="palette-lane-mark" />
                          ) : r.mark ? (
                            <AgentIcon id={r.mark.id} title={r.mark.title} size={16} />
                          ) : (
                            <Icon name={r.icon ?? g.icon} />
                          )}
                          <span className="pal-n">{highlightLabel(r.label, p.query)}</span>
                          {r.lane && <span className="vh">{`, ${markWords(r.lane)}`}</span>}
                          {(r.hint || r.when) && (
                            <span className="pal-sub">
                              {r.hint}
                              {r.hint && r.when ? " · " : ""}
                              {r.when}
                            </span>
                          )}
                          {shown && <KeyCaps shown={shown} />}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {src?.phase === "loading" && g.rows.length === 0 && (
                  <div className="pal-skel" aria-hidden="true" data-testid={`palette-skeleton-${g.key}`}>
                    <span className="pal-skel-bar" style={{ width: "68%" }} />
                    <span className="pal-skel-bar" style={{ width: "44%" }} />
                  </div>
                )}
              </li>
            );
          })}
          {total === 0 && listGroups.length === 0 && degradedSources.length === 0 && (
            <li role="presentation" className="pal-none" data-testid="palette-none">
              {t("pal.none")}
            </li>
          )}
        </ul>
        {/* Source failure and offline notices live outside role="listbox" so interactive Try again buttons keep valid ARIA roles. */}
        {degradedSources.length > 0 && (
          <div className="pal-recovery" data-testid="palette-recovery">
            {degradedSources.map((g) => {
              const src = g.source!;
              const headingText = g.heading ? t(g.heading) : "";
              return (
                <div
                  key={g.key}
                  className={`pal-src pal-src-${src.phase}`}
                  data-testid={`palette-source-${src.phase}-${g.key}`}
                  data-source={g.key}
                >
                  <Icon name="circle-alert" />
                  <span className="pal-src-msg">{sourceNoticeText(g)}</span>
                  {src.retry && (
                    <Button
                      kind="quiet"
                      className="pal-retry"
                      aria-label={headingText ? t("pal.retrySource", { source: headingText }) : t("pal.retry")}
                      testId={`palette-retry-${g.key}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => (p.onRetry ? p.onRetry(g.key, src.retry!) : src.retry!())}
                    >
                      {t("pal.retry")}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )}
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

/** Default production fetchers backed by the active runtime store. */
function defaultFetchers(): PaletteSourceFetchers {
  return {
    chats: async () => {
      const r = await getStore().actions.missionJobs();
      return { jobs: r.jobs };
    },
    filesDrafts: async () => {
      // A helper's session must never query the owner-only /v1/made route.
      const now = getStore().getState();
      if (helpedShop(now.shops)) return { items: [], shop: now.shops.current };
      const r = await getStore().actions.madeList(null);
      return { items: r.items, shop: r.shop };
    },
  };
}

/** Restores a stashed draft into its target box (or Home if the original chat is gone) without sending anything. */
function restoreStashedDraft(entry: Stashed): void {
  const store = getStore();
  const state = store.getState();
  const taken = takeDraft(entry.id);
  if (!taken) return;
  const from = taken.from;
  if (from === HOME_BOX) {
    intoChat(store, HOME_BOX, taken);
    store.actions.openPage("home");
    return;
  }
  if (from.startsWith("agent:")) {
    const id = from.slice(6);
    if (getSessions().getState().list.some((r) => r.id === id)) {
      intoChat(store, from, taken);
      store.actions.openSession(id);
      return;
    }
  } else {
    const { bot, session } = chatTarget(from);
    const listed = selectSidebarBots(state);
    if (listed.some((b) => b.name === bot)) {
      if (!session) {
        intoChat(store, from, taken);
        void store.actions.selectBot(bot);
        return;
      }
      if ((state.threads[bot] ?? []).some((r) => r.thread === session)) {
        intoChat(store, from, taken);
        void store.actions.openThread(bot, session);
        return;
      }
    }
  }
  // Original destination is no longer present or authorized in this workspace: place safely in Home's box, unsent.
  intoChat(store, HOME_BOX, taken);
  store.actions.openPage("home");
}

export function OpenPalette({
  leaving,
  mode,
  fetchers,
}: {
  leaving: boolean;
  mode: "commands" | "files";
  fetchers?: PaletteSourceFetchers;
}) {
  const s = useStore();
  const conn = useConnection();
  const laneStores = useLaneStores();
  const places = usePlaces();
  const display = useDisplayState();
  const away = display.away;
  const windowOn = useSecondWindowOn();
  const codeView = useCodeView();
  const review = useLaneReview();
  const term = useTermPanel();
  const files = useFiles(places.laneFiles?.dir ?? null, "", Boolean(places.laneFiles));
  const editor = useEditorChoice(getHost(), places.editorSession?.folder ?? places.editorProject?.folder);
  const { list: stashed } = useStash();
  const [chatDrafts, setChatDrafts] = useState<Record<string, string>>(() => allDrafts());
  // what the person put away (item 76): an archived chat is left out of Recent and of what is found (chats.ts)
  const marks = useRowMarks();
  const wf = useWorkflows();
  const wfOn = useWorkflowSettings().on;
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<{ key: string | null; index: number }>({ key: null, index: 0 });
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  // a control that takes the focus late (the chat box) must not leave Escape with nobody to hear it
  const dialog = useRef<HTMLDivElement>(null);
  useKeepFocus(dialog, input, paletteOpen);

  const currentShop = s.shops.current;
  const switchingShop = s.shops.switching !== null;
  const allowRemoteFilesDrafts = !helpedShop(s.shops);

  // Re-read workspace-scoped unsent drafts whenever drafts change or the active workspace changes.
  useEffect(() => {
    setChatDrafts(allDrafts());
    return onDraftChange(() => setChatDrafts(allDrafts()));
  }, [currentShop]);

  // Reset selection when switching workspaces so a row key from the previous workspace does not linger.
  const prevWorkspace = useRef(currentShop);
  useEffect(() => {
    if (prevWorkspace.current !== currentShop) {
      prevWorkspace.current = currentShop;
      setSelection({ key: null, index: 0 });
    }
  }, [currentShop]);

  // Independent remote source loader for jobs (Chats) and team-made items (Files and drafts).
  const fetchersRef = useRef<PaletteSourceFetchers>(fetchers ?? defaultFetchers());
  fetchersRef.current = fetchers ?? fetchersRef.current;
  const loaderRef = useRef<PaletteSourceLoader | null>(null);
  const [sourceSnap, setSourceSnap] = useState<PaletteSourcesSnapshot>(() => {
    loaderRef.current ??= new PaletteSourceLoader(fetchersRef.current, (next) => setSourceSnap(next));
    return loaderRef.current.state;
  });

  useEffect(() => {
    const loader = loaderRef.current;
    if (!loader || mode !== "commands") return;
    loader.sync({
      workspace: currentShop,
      query,
      offline: conn.offline,
      switching: switchingShop,
      allowRemoteFilesDrafts,
    });
  }, [mode, currentShop, switchingShop, query, conn.offline, allowRemoteFilesDrafts]);

  useEffect(() => () => {
    loaderRef.current?.dispose();
  }, []);

  const workspaceLabel = useMemo(() => {
    if (mode === "files") return undefined;
    const named = viewedShopName(s).trim();
    return named || t("pal.workspaceLocal");
  }, [mode, s]);

  const scripts = useScripts();
  const { groups, searched } = useMemo((): { groups: Group[]; searched: number } => {
    if (mode === "files") {
      const place = places.laneFiles;
      const paths = rankFiles(files.files?.paths ?? [], query, files.recent).slice(0, 100);
      return {
        groups: [
          {
            key: "files" as const,
            heading: "lane.pane.files" as const,
            icon: "code" as const,
            rows: paths.map((path) => ({ id: `file:${path}`, label: path, run: () => place?.open(path) })),
          },
        ],
        searched: 0,
      };
    }

    const capturedShop = s.shops.current;
    const isSameWorkspace = () => {
      const now = getStore().getState();
      return now.shops.switching === null && now.shops.current === capturedShop;
    };
    const isOwnerNow = () => {
      const now = getStore().getState();
      return isSameWorkspace() && !helpedShop(now.shops);
    };

    const listed = selectSidebarBots(s);
    const lead = homeBot(s.bots, listed.map((b) => b.name));
    const leadBot = s.bots.find((b) => b.name === lead);
    const laneRows = laneRowsFrom(laneStores, () => true);
    const inView = s.ui.view === "session" ? s.ui.session : null;
    const helperNow = !!helpedShop(s.shops);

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
      addMember: helperNow ? undefined : () => {
        if (!isOwnerNow()) return;
        s.openAddMember(null);
      },
      people: peopleOffered(),
      consent: consentOffered(s.shops.list.find((r) => r.id === s.shops.current) ?? null),
      places,
      editor,
      lanes: { codeMode: currentRow(s.ui, s.selectedBot) === "code", current: inView, rows: laneRows, open: openLane },
      // the lane in view, its pane on Diff, Preview or Tests (item 249): the chip's press, while the pane is beside its chat in this window
      // and the view is the developer's, since the owner's view draws no pane (item 251b)
      lanePane:
        inView &&
        laneRows.some((r) => r.id === inView) &&
        paneInMain(laneStores.ss.list.find((r) => r.id === inView), away && display.laneId === inView, codeView)
          ? { show: (view) => openLaneView(inView, view) }
          : null,
      // the lane header's Put up for review, while its button is offered for the lane in view (item 354)
      laneReview:
        inView && review && review.lane === laneStores.ss.list.find((r) => r.id === inView)?.lane?.worktree
          ? { start: review.press }
          : null,
      terminals: { open: term.open, toggle: toggleTerminalPanel },
      // the lane that is open in its own window, while there is one: the same Return as its More menu's (item 163g)
      laneAway: away ? { back: () => void returnLaneToMain() } : null,
      // the lane in view, opened in its own window, only while the switch is on and no lane is away (item 163n)
      laneWindow:
        windowOn && !away && s.ui.view === "session" && s.ui.session && isLaneChat(getSessions().chatKey(s.ui.session))
          ? { open: () => void openLaneInItsWindow(s.ui.session!) }
          : null,
      openPage: (page) => s.openPage(page),
      openHistory: (q) => s.openPage("history", { find: true, query: q }),
      openSettings: (page) => {
        // Re-check Settings page authorization right before opening (CodeRabbit rule 4).
        if (page === "people" && !peopleOffered()) return;
        if (page === "consent") {
          const now = getStore().getState();
          const current = now.shops.list.find((r) => r.id === now.shops.current) ?? null;
          if (!consentOffered(current)) return;
        }
        s.openSettings(page);
      },
      newThread: (bot) => {
        if (!isSameWorkspace()) return;
        void s.newThread(bot);
      },
      setLanguage: (lang) => void s.setLanguage(lang),
      // the + menu lives on the Code page: away from it that page opens first, as ⌘N does
      openNewSessionMenu: () => {
        if (getStore().getState().ui.view !== "code") s.openPage("code");
        openNewSessionMenu();
      },
      // the key sheet opens over the page and asks nothing; the side menu's switch is its Hide button's and ⇧⌘S's
      openKeySheet: () => openKeySheet(),
      openLaneSwitcher: () => {
        openLaneSwitcher();
      },
      toggleSide: () => toggleSide(),
      // what Settings › Workflows offers Run now for: none while Workflows is off, a file that is no workflow, one the person has
      // not allowed as it is now (item 91), or a run going
      workflows: wfOn
        ? wf.files.flatMap((f) =>
            "workflow" in f && !wf.live[f.file] && standingOf(f.workflow, wf.allowed) === "allowed"
              ? [{ file: f.file, name: f.workflow.name }]
              : [],
          )
        : [],
      // the Run now on its page: the page opens, so the run is seen starting where its button is
      runWorkflow: (file) => {
        s.openSettings("workflows");
        void getWorkflows().runNow(file);
      },
      // Re-check workspace and role at selection time so a member match opens only an authorized destination.
      openMember: (bot) => {
        const now = getStore().getState();
        if (!isSameWorkspace()) return;
        if (!selectSidebarBots(now).some((b) => b.name === bot)) return;
        memberRoute(!!helpedShop(now.shops), {
          page: (name) => s.openMemberPage(name),
          chat: (name) => void s.selectBot(name),
        })(bot);
      },
      // More's Activity and Automations, as its menu opens them and to the same people: none to a helper.
      ...moreRoutes(helperNow, {
        activity: () => {
          if (!isOwnerNow()) return;
          s.openActivity();
        },
        automations: () => {
          if (!isOwnerNow()) return;
          s.openAutomations();
        },
      }),
      // nothing matched: Home's box takes the words, unsent, as a chip of Home's puts its words there.
      askManut:
        leadBot && leadBot.status !== "offline" && !leadBot.host
          ? (words) => {
              if (!isSameWorkspace()) return;
              s.openPage("home");
              getStore().dispatch({ type: "ui.draft", bot: HOME_BOX, text: words });
            }
          : undefined,
    };

    // Guard remote jobs/made items so only data read for the currently active workspace enters the list.
    const workspaceJobs = sourceSnap.workspace === capturedShop ? sourceSnap.jobs : [];
    const workspaceMade = sourceSnap.workspace === capturedShop ? sourceSnap.made : [];

    // Guard every chat row with a live workspace check so switching workspaces cannot open a stale match.
    const chats = chatRows(s, workspaceJobs, marks, Date.now()).map((row) => ({
      ...row,
      authorize: isSameWorkspace,
      run: () => {
        if (!isSameWorkspace()) return;
        row.run();
      },
    }));

    const laneFilePlace = places.laneFiles;
    const filesDrafts = filesDraftsRows({
      workspace: capturedShop,
      laneFiles: laneFilePlace ? { paths: files.files?.paths ?? [], open: laneFilePlace.open } : null,
      stashed,
      chatDrafts,
      made: workspaceMade,
      bots: listed.map((b) => ({ name: b.name, displayName: b.display_name })),
      threads: s.threads,
      sessions: laneStores.ss.list,
      actions: {
        isCurrentWorkspace: isSameWorkspace,
        isAuthorizedForMade: isOwnerNow,
        openHome: () => s.openPage("home"),
        openBot: (bot) => void s.selectBot(bot),
        openThread: (bot, thread) => void s.openThread(bot, thread),
        openSession: (id) => s.openSession(id),
        openDraft: (jobId) => s.openDraft(jobId),
        openJob: (jobId) => s.openJob(jobId),
        openArtifacts: () => s.openPage("artifacts"),
        takeStash: restoreStashedDraft,
      },
    });

    // Combine remote source states with local store/file loading/failure signals.
    const chatsStatus: SourceStatus =
      sourceSnap.chats.phase === "failed" || sourceSnap.chats.phase === "offline"
        ? sourceSnap.chats
        : sourceSnap.chats.phase === "loading" || s.threadsLoading
          ? { phase: "loading" }
          : sourceSnap.chats;

    const filesDraftsStatus: SourceStatus = (() => {
      if (sourceSnap.filesDrafts.phase === "failed" || sourceSnap.filesDrafts.phase === "offline") {
        const retryRemote = sourceSnap.filesDrafts.retry;
        return {
          ...sourceSnap.filesDrafts,
          ...(retryRemote
            ? {
                retry: () => {
                  retryRemote();
                  if (laneFilePlace && files.failed) void loadFiles(laneFilePlace.dir);
                },
              }
            : {}),
        };
      }
      if (laneFilePlace && files.failed) {
        return {
          phase: "failed",
          message: t("pal.sourceFailed", { group: t("pal.filesDrafts") }),
          retry: () => void loadFiles(laneFilePlace.dir),
        };
      }
      if (sourceSnap.filesDrafts.phase === "loading" || (Boolean(laneFilePlace) && files.reading)) {
        return { phase: "loading" };
      }
      return sourceSnap.filesDrafts;
    })();

    const membersStatus: SourceStatus =
      s.botsRead === "failed"
        ? {
            phase: conn.offline ? "offline" : "failed",
            message: t(conn.offline ? "pal.sourceOffline" : "pal.sourceFailed", { group: t("pal.members") }),
            retry: () => void getStore().actions.reloadBots(),
          }
        : s.botsRead === "pending"
          ? { phase: "loading" }
          : { phase: "ready" };

    const sources: Partial<Record<StatusSourceKey, SourceStatus>> = {
      chats: chatsStatus,
      "files-drafts": filesDraftsStatus,
      members: membersStatus,
    };

    return { groups: buildGroups(ctx, query, chats, { filesDrafts, sources }), searched: chats.length };
  }, [
    s,
    conn.offline,
    places,
    editor,
    sourceSnap,
    stashed,
    chatDrafts,
    marks,
    query,
    wf,
    wfOn,
    laneStores,
    mode,
    files,
    scripts,
    away,
    display.laneId,
    windowOn,
    codeView,
    review,
    term.open,
  ]);

  const entries = useMemo(() => selectableEntries(groups), [groups]);
  const resolved = resolveSelection(entries, selection.key, selection.index);
  const at = resolved.index;

  // Pin the rendered highlighted row immediately (even before any arrow or hover press) so remote rows arriving above
  // index 0 never hijack Enter onto a different item.
  useEffect(() => {
    if (resolved.key !== null && selection.key !== resolved.key) {
      setSelection({ key: resolved.key, index: resolved.index });
    }
  }, [resolved.key, resolved.index, selection.key]);

  const pick = (row: Row | undefined) => {
    if (!row) return;
    if (row.authorize && !row.authorize()) return;
    // the focus goes back first, so what the row opens may take it
    closePalette();
    row.run();
  };

  const handleRetry = (_groupKey: GroupKey, retry: () => void) => {
    // Move focus back to the search input BEFORE triggering the retry that replaces the focused Retry button.
    input.current?.focus();
    retry();
  };

  // the row under the cursor stays in view while the arrows move
  useEffect(() => {
    document.getElementById(optionId(at))?.scrollIntoView?.({ block: "nearest" });
  }, [at]);

  const moveCursor = (nextIndex: number) => {
    const target = entries[nextIndex];
    setSelection({ key: target?.key ?? null, index: nextIndex });
  };

  return (
    <PaletteView
      mode={mode}
      workspace={workspaceLabel}
      status={
        mode === "files"
          ? !places.laneFiles
            ? t("files.noLane")
            : files.failed
              ? t("files.unavailable")
              : files.reading
                ? t("files.loading")
                : files.files?.cut
                  ? t("files.listCut")
                  : undefined
          : // Only say nothing matched when no source is loading, failed, or offline (CodeRabbit rules 2 & 7).
            query.trim() && resultCount(groups) === 0 && !hasUnsettledSource(groups)
            ? noneWords(query.trim(), searched)
            : undefined
      }
      query={query}
      onQuery={(q) => {
        setQuery(q);
        setSelection({ key: null, index: 0 });
      }}
      groups={groups}
      cursor={at}
      onPick={pick}
      onHover={moveCursor}
      onRetry={handleRetry}
      onBackdrop={() => closePalette()}
      inputRef={input}
      dialogRef={dialog}
      leaving={leaving}
      onKeyDown={(e) => {
        if (e.key === "Tab") {
          // Trap Tab/Shift+Tab inside the modal across the search field and any visible inline Retry buttons.
          e.preventDefault();
          const box = dialog.current;
          const focusables = box
            ? [...box.querySelectorAll<HTMLElement>('input:not([disabled]), button:not([disabled])')].filter(
                (el) => !el.closest("[inert], [hidden]"),
              )
            : [];
          if (focusables.length <= 1) {
            input.current?.focus();
            return;
          }
          const idx = focusables.indexOf(document.activeElement as HTMLElement);
          const nextIdx = e.shiftKey
            ? idx <= 0
              ? focusables.length - 1
              : idx - 1
            : idx < 0 || idx >= focusables.length - 1
              ? 0
              : idx + 1;
          focusables[nextIdx]?.focus();
          return;
        }
        // an input method's own keys (its candidate list, its Enter) are not the palette's
        if (composing(e)) return;
        const onInput = e.target === input.current;
        if (!onInput) {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            closePalette();
            return;
          }
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            input.current?.focus();
            const r = keyResult(e.key, { cursor: at, count: entries.length, composing: false });
            e.preventDefault();
            e.stopPropagation();
            moveCursor(r.cursor);
          }
          // Let Enter and Space activate the focused Retry button natively rather than picking a listbox option.
          return;
        }
        const r = keyResult(e.key, { cursor: at, count: entries.length, composing: false });
        if (r.do === "none" && e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        e.stopPropagation();
        if (r.do === "close") closePalette();
        else if (r.do === "pick") pick(entries[at]?.row);
        else moveCursor(r.cursor);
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
