// Main column for a SESSIONS entry: a header (agent mark, the session's name, the agent and folder, status, the
// Terminal toggle and the model button) above either the chat (the bot chat's own Timeline and Composer, fed by
// the agent's structured mode) or the agent's terminal. A New session (draft) is a chat that has not started, on the
// agent picked in the SESSIONS + menu: its composer shows that agent read-only and, under it, the folder chip; the
// first message starts the agent there (Start, for an agent that opens in its terminal). After that the folder is
// read-only too. A chat agent's composer takes files as the bot chat's does (paste, the + menu, a drop on the chat),
// in a draft too; a file dropped or pasted on a terminal is saved and its path typed at the prompt. A TERMINALS session
// can split with up to three others on any side (SplitView: ⌘D / ⌘⇧D in its terminal, or a TERMINALS row dragged onto it).
import { pickLaneFile, useFiles } from "../code/fileStore";
import { useLimitOffer, WaitingRow } from "../chat/box/LaterRows";
import { sourceName } from "../code/laneBranch";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { getStore, asksIn, useStore, type Chat, type OutFile } from "../state/store";
import { useResolvedTheme } from "../app/theme";
import { Timeline } from "../chat/parts/Timeline";
import { Composer } from "../chat/parts/Composer";
import { CheckIcon } from "../chat/model/CheckIcon";
import "../chat/model/model.css";
import "../code/codeU8.css";
import "./sessionBox.css";
import { ArrowUp, ChatIcon, ChevronDown, Popover, TerminalIcon, capsuleOf } from "../ui";
import { composing } from "../lib/ime";
import { createPostImeShortcutGuard, recoverPostImeShortcut } from "../chat/box/keys";
import { useCarried } from "../chat/box/carry";
import { useReplyDestination } from "../chat/box/replyDestination";
import { AtFilePicker } from "./AtFilePicker";
import { defaultActiveFileIndex, fileMentionAt, matchSanitizedWorkspaceFiles, putFileMention, sanitizeWorkspaceFiles } from "./atFiles";
import { stepPanelEscape } from "./sessionEscape";
import { modeHint, modeLabel, modesOf, queueOff, skipsEveryAsk, steersOf, usageText } from "./controls";
import { SkipCard } from "../chat/box/SkipCard";
import { ModelMenu } from "../chat/box/ModelMenu";
import { ApprovalMenu, DialRows } from "../chat/box/ApprovalMenu";
import { KIT_LEVELS } from "@manut/member-grants";
import { setLevel, updateKitProjects, useKitProject } from "../code/project";
import { projectName, workflowLevel } from "../code/kitAsks";
import type { SessionQueue } from "../chat/parts/Timeline";
import { ownSetting } from "./ownSetting";
import type { Bot } from "../lib/protocol";
import { AgentMark } from "./AgentMark";
import { OnePressSignIn } from "./OnePressSignIn";
import { getHost } from "./host";
import { fgName, TermRowMark } from "./TermRowMark";
import { terminalMark, TerminalStateMark } from "./terminalState";
import { SessionFace } from "./SessionFace";
import { boxStops, KeptHistory } from "./KeptHistory";
import { activeAccountForAgent, classifyRecoveryState } from "./recoveryState";
import { RecoveryBanner } from "./RecoveryBanner";
import { handWords } from "../chat/parts/boxWords";
import { getDraft, onDraftChange, setDraft } from "../app/drafts";
import { agentDef, agentLabel, asksFirst, continues, GONE, isCustom, isGone, STOPS_BACKGROUND, draftOpen, folderChoices, folderName, hermesOnly, missingNote, opensAs, parentPath, sessionMode, termFallbackName, termMarkAgent, terminalNote, tildePath, type AgentId, type OpenAs, type SessionRec, isShell } from "./agents";
import { pickTitle } from "./titles";
import { t as tr, tx, type Key } from "../i18n";
import { windowWatched } from "../lib/notify";
import { getSessions, useSessions, type ModelOption } from "./sessions";
import { FindBar } from "./term/find-bar";
import { FIND_EVENT, type FindRequest } from "./term/engine-find";
import { sessionAccountSuffix } from "./SessionsSection";
import { PanelToggle } from "../chat/parts/PanelButton";
import { RewindButton } from "./RewindPanel";
import { clearSuggestion, useSuggestion } from "../chat/suggestion";
import { workingSubagents } from "./SessionPlans";
import { waitingSubs } from "../chat/activity/Subagents";
import { subagentEnded } from "../state/store";
import { useAccounts } from "../settings/accounts/useAccounts";
import { t } from "../i18n";
import { wireFileDrop, isWindows } from "../terminal/terms";
import { isMac } from "../app/shortcuts";
import { enterName } from "../app/keyHints";
import { SplitView } from "./SplitView";
import { useSplitKeys } from "./splitActions";
import { groupOf, useSplit } from "./splitState";
import { isCopyLinkKey, LINK_COPIED_EVENT } from "./termLink";
import { TermShareCards } from "./TermShareCard";
import { TerminalRunning } from "../running/SessionRunning";
import { LanePane, ownFolderOf } from "../code/LanePane";
import { TerminalLaneSplit, TerminalPreviewToggle, terminalLanePreview, terminalOwnerPreviewKey } from "../code/TerminalPreviewPane";
import { SecretNeed } from "../code/SecretNeed";
import { LaneOpens } from "../code/LaneOpens";
import { PaneEdge, PaneToggle } from "../code/PaneEdge";
import { paneWidthIn, useWorkspaceSizes, type SizeScope } from "../code/workspaceSizes";
import { paneState, togglePane, usePane } from "../code/paneState";
import { setTermPreviewOpen } from "../code/termPreviewPane";
import { LaneHeadTags } from "../code/LaneStep";
import { LaneSplitTop } from "../code/LaneSplitTop";
import { useCodeView, type CodeView } from "../code/codeView";
import { LaneViewSwitch } from "../code/CodeViewSwitch";
import { LaneSplitView, OwnerPreview, boxChips, ownerLane } from "../code/ownerLane";
import { OwnerHeaderPreview, OwnerPreviewPane, OwnerPreviewToggle } from "../code/OwnerPreviewPane";
import { isOwnerPreviewOpen, setOwnerPreviewOpen, useOwnerPreviewState } from "../code/ownerPreviewState";
import { previewDisplayRun, usePreviewRecord } from "../code/previewStore";
import { showsCode } from "../code/viewChoice";
import { isLaneChat, laneOf, useLanesVersion } from "../code/laneStore";
import { laneFactsOf, laneStatus } from "../code/lane";
import { headDot, headWords, laneMarkOf } from "../code/laneMark";
import { LaneDot } from "../code/LaneDot";
import { HelpersSwitch } from "../jobs/HelpersSwitch";
import { MayReach } from "../jobs/MayReach";
import { chatPullOf, useChatPullsVersion, type ChatPull } from "../code/chatPull";
import { usePullsVersion } from "../tasks/pulls";
import { showBoardPull } from "../tasks/state";
import { Icon } from "../ui/icons";
import { chatScope } from "../chat/box/scope";
import { ForkLaneAction } from "./ForkLaneAction";
import { AgentContinue, ContinueLines, useLaneWait } from "./ContinueMenu";
import { usePlace } from "../palette/places";
import { useLaneAway } from "../windows/displayState";
import { sessionAway, useSessionAway } from "../windows/termPlacement";
import { LaneDisplayNote, MovedLane, MovedTerminal, OpenLaneAction } from "../windows/MovedLane";

const STATUS: Record<string, Key> = { starting: "ss.starting", running: "ss.running", exited: "ss.ended", failed: "ss.couldNotStart" };

/** Agents whose count of what is left in the background holds their background subagents (Claude Code's
 *  `background_tasks_changed` lists them beside its background commands). OmO counts commands only. */
const COUNTS_BACKGROUND_SUBAGENTS: readonly AgentId[] = ["claude"];

/** A session's terminal. While it is in its own window (item 266) its pane is the placeholder where it was, and no terminal is drawn whose keys
 *  are refused; the terminal itself is kept, and comes back here when the window gives it back. */
export function TerminalPane(props: { rec: SessionRec; splits?: boolean }) {
  const away = useSessionAway(props.rec.id);
  return away ? <MovedTerminal sessionId={props.rec.id} /> : <TerminalPaneBody {...props} />;
}

function TerminalPaneBody({ rec, splits }: { rec: SessionRec; splits?: boolean }) {
  const s = useStore();
  const box = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const mode = useResolvedTheme(s.ui.theme);
  // Cmd/Ctrl+F in this terminal: the engine says so with an event, the bar opens for that terminal only
  const [find, setFind] = useState<FindRequest | null>(null);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const on = (e: Event) => setFind((e as CustomEvent<FindRequest>).detail);
    el.addEventListener(FIND_EVENT, on);
    return () => el.removeEventListener(FIND_EVENT, on);
  }, []);
  // A file dropped on the terminal, or a picture pasted there, is saved and its path typed at the prompt (as a
  // system terminal types a dropped file's path). Plain text pastes stay xterm's own. The bottom panel's panes use the
  // same wiring (terminal/terms.ts).
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    return wireFileDrop(el, (files) => void getSessions().dropOnTerminal(rec.id, files, isWindows()));
  }, [rec.id]);
  // the split keys in a TERMINALS terminal (⌘D, ⌘⇧D, ⌘W, ⌘⌥arrows...; SplitView), taken before xterm
  useSplitKeys(wrap, rec.id, !!splits);
  // ⌘⇧C (Alt+Shift+C off macOS) in a TERMINALS terminal: its link to the clipboard. Taken before xterm.
  useEffect(() => {
    const el = wrap.current;
    if (!el || !splits) return;
    const on = (e: KeyboardEvent) => {
      if (composing(e) || !isCopyLinkKey(e, isMac())) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) void getSessions().copyLink(rec.id);
    };
    el.addEventListener("keydown", on, true);
    return () => el.removeEventListener("keydown", on, true);
  }, [rec.id, splits]);
  // a copied link says so on the terminal for a moment (the row menu's Copy link too, while this one shows)
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const on = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== rec.id) return;
      setCopied(true);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setCopied(false), 1600);
    };
    window.addEventListener(LINK_COPIED_EVENT, on);
    return () => {
      window.removeEventListener(LINK_COPIED_EVENT, on);
      if (timer) clearTimeout(timer);
    };
  }, [rec.id]);
  useEffect(() => {
    if (!box.current) return;
    return getSessions().attach(rec.id, box.current, mode);
    // re-attach only when the session changes; theme changes go through setLook below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rec.id]);
  useEffect(() => {
    getSessions().setLook(mode);
  }, [mode]);
  return (
    <>
      <div className="term-wrap" ref={wrap} data-testid="terminal" data-session={rec.id}>
        <div className="term-box" ref={box} />
        {find && <FindBar req={find} onClose={() => setFind(null)} />}
        {copied && (
          <div className="tlink-copied" role="status" data-testid="term-link-copied">
            {t("tlink.copied")}
          </div>
        )}
        <TermShareCards sessionId={rec.id} title={pickTitle(rec, termFallbackName(rec, getSessions().getState().agents)).title} />
      </div>
      <TerminalRunning sessionId={rec.id} />
    </>
  );
}

/** Wraps a coding chat's Composer with workspace-confined `@` file mentions (for lane chats)
 *  and first-press post-IME shortcut recovery. */
function SessionComposerWrap({
  chatKey,
  workspaceDir,
  enabled,
  children,
}: {
  chatKey: string;
  workspaceDir: string | null;
  enabled: boolean;
  children: ReactNode;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const optionId = (index: number) => `${listId}-opt-${index}`;
  const imeGuard = useMemo(() => createPostImeShortcutGuard(), []);
  const [frag, setFrag] = useState<{ start: number; caret: number; query: string; quoted: boolean } | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [movedIndex, setMovedIndex] = useState<number | null>(null);

  // Drop mention and IME composition state whenever the chat or opened folder changes.
  useEffect(() => {
    setFrag(null);
    setDismissed(null);
    setMovedIndex(null);
    imeGuard.reset();
  }, [chatKey, workspaceDir, imeGuard]);

  // Dismiss stale mention state whenever the draft is cleared or rewritten programmatically (e.g. Send or Cmd+S stash).
  useEffect(() => {
    return onDraftChange(() => {
      const draft = getDraft(chatKey);
      if (!draft || !draft.includes("@")) {
        setFrag(null);
        setDismissed(null);
        setMovedIndex(null);
      }
    });
  }, [chatKey]);

  const fragKey = frag ? `${frag.start}:${frag.quoted ? "q" : "p"}:${frag.query}` : null;
  const wantFiles = enabled && Boolean(workspaceDir) && frag !== null && fragKey !== dismissed;
  const files = useFiles(workspaceDir, workspaceDir ?? "", wantFiles);

  // Sanitize workspace paths once per folder listing rather than on every keystroke.
  const safeFiles = useMemo(
    () => (workspaceDir && files.files?.paths ? sanitizeWorkspaceFiles(workspaceDir, files.files.paths) : []),
    [workspaceDir, files.files?.paths],
  );
  const items = useMemo(
    () => (wantFiles && frag ? matchSanitizedWorkspaceFiles(safeFiles, frag.query, files.recent) : []),
    [wantFiles, safeFiles, files.recent, frag],
  );
  const open = wantFiles && (items.length > 0 || files.reading || files.failed || (frag?.query === "" && Boolean(files.files)));

  useEffect(() => {
    setMovedIndex(null);
  }, [fragKey]);

  const activeIndex = useMemo(() => {
    if (!items.length) return -1;
    if (movedIndex !== null) return Math.max(0, Math.min(movedIndex, items.length - 1));
    return defaultActiveFileIndex(items, frag?.query ?? "");
  }, [items, movedIndex, frag?.query]);

  useEffect(() => {
    const el = wrapRef.current?.querySelector<HTMLTextAreaElement>('[data-testid="composer"]');
    if (!el || !open || items.length === 0) return;
    const prevRole = el.getAttribute("role");
    const prevExpanded = el.getAttribute("aria-expanded");
    const prevControls = el.getAttribute("aria-controls");
    const prevActive = el.getAttribute("aria-activedescendant");
    if (prevRole === null) el.setAttribute("role", "combobox");
    el.setAttribute("aria-expanded", "true");
    el.setAttribute("aria-controls", listId);
    if (activeIndex >= 0 && activeIndex < items.length) {
      el.setAttribute("aria-activedescendant", `${listId}-opt-${activeIndex}`);
    } else {
      el.removeAttribute("aria-activedescendant");
    }
    return () => {
      if (prevRole === null) el.removeAttribute("role");
      else el.setAttribute("role", prevRole);
      if (prevExpanded === null) el.removeAttribute("aria-expanded");
      else el.setAttribute("aria-expanded", prevExpanded);
      if (prevControls === null) el.removeAttribute("aria-controls");
      else el.setAttribute("aria-controls", prevControls);
      if (prevActive === null) el.removeAttribute("aria-activedescendant");
      else el.setAttribute("aria-activedescendant", prevActive);
    };
  }, [open, items.length, activeIndex, listId]);

  const syncFromTextarea = (el: HTMLTextAreaElement | null) => {
    if (!enabled || !workspaceDir || !el || el.disabled) {
      setFrag(null);
      return;
    }
    if (wrapRef.current?.querySelector('[data-testid="command-picker"], [data-testid="mention-picker"], [data-testid="skill-picker"], [data-testid="thread-picker"]')) {
      setFrag(null);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    if (start === null || end === null || start !== end) {
      setFrag(null);
      return;
    }
    const found = fileMentionAt(el.value, start);
    setFrag(found ? { start: found.start, caret: start, query: found.query, quoted: found.quoted } : null);
  };

  const pickFile = (path: string) => {
    const el = wrapRef.current?.querySelector<HTMLTextAreaElement>('[data-testid="composer"]');
    if (!el || !frag) return;
    const next = putFileMention(el.value, frag.start, frag.caret, path, workspaceDir, frag.quoted);
    if (!next) return;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    setter?.call(el, next.text);
    el.setSelectionRange(next.caret, next.caret);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    setFrag(null);
    setDismissed(null);
    setMovedIndex(null);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(next.caret, next.caret);
    });
  };

  return (
    <div
      ref={wrapRef}
      className="ss-composer-wrap"
      onCompositionStartCapture={() => imeGuard.onCompositionStart()}
      onCompositionEndCapture={(e) => {
        imeGuard.onCompositionEnd();
        if (e.target instanceof HTMLTextAreaElement && e.target.dataset.testid === "composer") syncFromTextarea(e.target);
      }}
      onInput={(e) => {
        if (e.target instanceof HTMLTextAreaElement && e.target.dataset.testid === "composer") syncFromTextarea(e.target);
      }}
      onSelect={(e) => {
        if (e.target instanceof HTMLTextAreaElement && e.target.dataset.testid === "composer") syncFromTextarea(e.target);
      }}
      onKeyUp={(e) => {
        if (e.target instanceof HTMLTextAreaElement && e.target.dataset.testid === "composer") syncFromTextarea(e.target);
      }}
      onBlur={(e) => {
        if (e.target instanceof HTMLTextAreaElement && e.target.dataset.testid === "composer") {
          imeGuard.reset();
          const intoPicker = e.relatedTarget instanceof Element && Boolean(e.relatedTarget.closest('[data-testid="at-file-picker"]'));
          if (!intoPicker) setFrag(null);
        }
      }}
      onKeyDownCapture={(e) => {
        if (!(e.target instanceof HTMLTextAreaElement) || e.target.dataset.testid !== "composer") return;
        const mac = isMac();
        const editAction = imeGuard.classify(e, mac);
        if (
          editAction &&
          imeGuard.isWithinRecoveryWindow() &&
          (e.keyCode === 229 || e.key === "Process" || e.nativeEvent.isComposing)
        ) {
          if (recoverPostImeShortcut(e.target, editAction)) {
            e.preventDefault();
            return;
          }
        }
        if (open && !composing(e)) {
          if (wrapRef.current?.querySelector('[data-testid="command-picker"], [data-testid="mention-picker"], [data-testid="skill-picker"], [data-testid="thread-picker"]')) {
            setFrag(null);
            return;
          }
          if (
            items.length > 0 &&
            (e.key === "ArrowDown" || e.key === "ArrowUp") &&
            !e.shiftKey &&
            !e.altKey &&
            !e.ctrlKey &&
            !e.metaKey
          ) {
            e.preventDefault();
            e.stopPropagation();
            setMovedIndex((cur) => {
              const base = cur !== null ? Math.min(cur, items.length - 1) : activeIndex;
              if (e.key === "ArrowDown") return base < 0 ? 0 : (base + 1) % items.length;
              return base < 0 ? items.length - 1 : (base - 1 + items.length) % items.length;
            });
            return;
          }
          if (items.length > 0 && e.key === "Enter" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && activeIndex >= 0) {
            const chosen = items[activeIndex];
            if (chosen) {
              e.preventDefault();
              e.stopPropagation();
              pickFile(chosen);
              return;
            }
          }
          if (items.length > 0 && e.key === "Tab" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
            const chosen = items[activeIndex >= 0 ? activeIndex : 0];
            if (chosen) {
              e.preventDefault();
              e.stopPropagation();
              pickFile(chosen);
              return;
            }
          }
          if (e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey) {
            e.preventDefault();
            e.stopPropagation();
            setDismissed(fragKey);
            return;
          }
        }
      }}
    >
      {open && (
        <AtFilePicker
          listId={listId}
          optionId={optionId}
          items={items}
          active={activeIndex}
          reading={files.reading}
          failed={files.failed}
          onPick={pickFile}
          onHover={setMovedIndex}
        />
      )}
      {children}
    </div>
  );
}

/** A session's chat. While its lane is in its own window (item 163g) the chat and its box are there, and this is the placeholder where
 *  they were: the lane has one transcript and one box, never two. */
function ChatPane(props: { rec: SessionRec; chatKey: string }) {
  const away = useLaneAway(props.rec.id);
  return away ? <MovedLane /> : <ChatPaneBody {...props} />;
}

function ChatPaneBody({ rec, chatKey }: { rec: SessionRec; chatKey: string }) {
  // what the box draws beside its text: a lane in the owner's view has Kit's dial and none of the agent's own choices (item 251c)
  const chips = boxChips(useCodeView(), isLaneChat(chatKey));
  const s = useStore();
  const ss = useSessions();
  const accounts = useAccounts();
  const chat = s.chats[chatKey];
  // files go to a chat agent; an oh-my-hermes session's chat is Hermes', which takes files in a bot's main chat only
  const takesFiles = (ss.agents?.find((a) => a.id === rec.agent)?.mode ?? agentDef(rec.agent).mode) === "chat";
  const label = agentLabel(rec.agent, ss.agents);
  const ended = isEnded(rec);
  const activeAccount = activeAccountForAgent(accounts.groups, rec.agent);
  const recovery = classifyRecoveryState({
    rec,
    hasTurn: Boolean(chat?.turn),
    queuedIds: chat?.queue,
    historyTruncated: Boolean(chat?.older),
    activeAccount,
    hasTranscript: (chat?.items.length ?? 0) > 0,
    hostReason: ss.notes[rec.id],
  });
  const openRecoveryDraft = (draftText: string) => {
    const draftId = getSessions().draftChat(rec.agent, rec.cwd || undefined, true);
    const draftKey = `agent:${draftId}`;
    if (!handWords(draftKey, [draftText])) setDraft(draftKey, draftText);
  };
  // The bot chat's parts take a Bot: this session's chat stands in for one. An agent that ended before it named a
  // model (an old version that never answered in chat mode) gets no "pick a model" hint: its end says why.
  const bot: Bot = {
    name: chatKey,
    display_name: label,
    is_default: false,
    // DeepSeek Harness keeps its model in its own app and its headless stream names none: nothing to pick here
    model: rec.model || (rec.agent === "dsh" ? "dsh" : ended ? label : ""),
    provider: "",
    description: "",
    status: rec.status === "running" ? "online" : rec.status === "starting" ? "starting" : "offline",
    running: !!chat?.turn,
  };
  const offlineText = rec.historyMissing ? t(rec.reconnecting ? "resume.reconnecting" : "resume.historyMissing") : rec.paused
    ? tr("ss.isPaused", { agent: label })
    : rec.status === "failed"
      ? tr("ss.agentCouldNotStart", { agent: label })
      : rec.status === "starting"
        ? tr("ss.startingAgent", { agent: label })
        : tr("ss.hasEnded", { agent: label });
  // one element per chat: the bubbles are memoized on it
  const face = useMemo(() => <SessionFace chatKey={chatKey} size={28} />, [chatKey]);
  // steer queue sessions: the ↵ ↓ × buttons of an agent chat's waiting message (a Hermes folder chat has none)
  const queue = useMemo<SessionQueue | undefined>(
    () =>
      takesFiles
        ? {
            off: (it) => queueOff(rec.agent, label, !!it.held, it.wait === "queued" && !it.steered),
            // "send" is the bot chat's unknown-steer choice: an agent chat never offers it
            pick: (lid, c) => void (c !== "send" && getSessions().queuePick(rec.id, lid, c)),
          }
        : undefined,
    [takesFiles, rec.agent, rec.id, label],
  );
  const commands = ss.live[rec.id]?.commands?.length ? ss.live[rec.id].commands : undefined;
  // the agent's predicted next message, when the person turned suggestions on and this agent can give one (lib/suggest.ts)
  const suggestion = useSuggestion(chatKey);
  const paneRef = useRef<HTMLDivElement>(null);
  const draftEmpty = useSyncExternalStore(
    onDraftChange,
    () => !getDraft(chatKey).trim(),
    () => !getDraft(chatKey).trim(),
  );
  const limitOffer = useLimitOffer(chatKey, rec);
  // one working agent in a lane: while the chat this one is linked with by Continue with works there, the box holds (item 97)
  const laneWait = useLaneWait(rec);
  const laneDir = rec.lane?.dir || null;
  const workspaceDir = laneDir || rec.cwd || null;
  const carried = useCarried(chatKey);
  const replyDest = useReplyDestination(chatKey);
  const asking = asksIn(s, chatKey).length > 0;
  const showFollowUp = Boolean(
    suggestion && draftEmpty && carried.length === 0 && !replyDest && rec.status === "running" && !rec.historyMissing && !chat?.turn && !laneWait && !asking,
  );
  return (
    <div ref={paneRef} className="pane ss-chat" data-pane={chatKey} data-testid="session-chat">
      {/* why the lane is here when its window could not be opened, did not come up or was closed (item 163g) */}
      <LaneDisplayNote laneId={rec.id} />
      <Timeline
        bot={bot}
        face={face}
        connectionNotice={false}
        queue={queue}
        onEditLast={ss.live[rec.id]?.rewind && rec.status === "running" && !chat?.turn ? () => void getSessions().rewind(rec.id) : undefined}
      />
      <RecoveryBanner
        rec={rec}
        summary={recovery}
        items={chat?.items}
        queuedIds={chat?.queue}
        onResumeProcess={
          recovery.canResumeProcess
            ? () => void (rec.paused ? getSessions().resume(rec.id) : getSessions().restart(rec.id))
            : undefined
        }
        onStartNewDraft={recovery.canOfferDraft && takesFiles ? openRecoveryDraft : undefined}
      />
      {rec.paused ? <Paused rec={rec} /> : ended && <Ended rec={rec} />}
      {rec.historyMissing && <KeptHistory reconnecting={rec.reconnecting} stop={() => void getSessions().stopHistory(rec.id)} resume={() => void getSessions().resumeHistory(rec.id)} />}
      <OwnApprovals agent={rec.agent} />
      {/* the chat this one continued in or from (item 97), each with Open */}
      <ContinueLines rec={rec} />
      {/* a message kept to send when this chat's account resets (item 95) */}
      <WaitingRow chatKey={chatKey} />
      {/* a secret Kit's change reads that the project keeps no value for: asked here, kept in the keychain (item 293b) */}
      {takesFiles && <SecretNeed key={`${chatKey}\n${workspaceDir ?? ""}`} chat={chatKey} folder={workspaceDir} />}
      {/* Post-turn coding starter prompt stays outside the textarea as a clickable chip that fills the draft without auto-sending. */}
      {showFollowUp && suggestion && (
        <div
          className="ss-next-prompt"
          role="group"
          aria-label={t("sessions.nextPromptLabel")}
          data-testid="session-follow-up-chip"
          onKeyDown={(e) => {
            if (e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey && !composing(e)) {
              e.preventDefault();
              e.stopPropagation();
              paneRef.current?.querySelector<HTMLTextAreaElement>('[data-testid="composer"]')?.focus();
            }
          }}
        >
          <button
            type="button"
            className="ss-next-prompt-chip"
            title={t("sessions.nextPromptTip")}
            data-testid="session-follow-up-use"
            onClick={() => {
              clearSuggestion(chatKey);
              getStore().dispatch({ type: "ui.draft", bot: chatKey, text: suggestion });
            }}
          >
            <Icon name="sparkle" />
            <span className="ss-next-prompt-text">{suggestion}</span>
          </button>
          <button
            type="button"
            className="rc-x ss-next-prompt-dismiss"
            aria-label={t("sessions.nextPromptDismiss")}
            title={t("sessions.nextPromptDismiss")}
            data-testid="session-follow-up-dismiss"
            onClick={() => {
              clearSuggestion(chatKey);
              paneRef.current?.querySelector<HTMLTextAreaElement>('[data-testid="composer"]')?.focus();
            }}
          >
            <Icon name="x" />
          </button>
        </div>
      )}
      <SessionComposerWrap chatKey={chatKey} workspaceDir={laneDir} enabled={Boolean(takesFiles && laneDir && rec.status === "running" && !rec.historyMissing)}>
      <Composer
        key={chatKey}
        bot={bot}
        running={recovery.allowStop && boxStops(!!chat?.turn, rec.reconnecting)}
        asking={asking}
        offline={rec.status !== "running" || !!rec.historyMissing}
        offlineText={offlineText}
        onSend={(t, how) => {
          clearSuggestion(chatKey);
          void getSessions().send(rec.id, t, how);
        }}
        onSendFiles={takesFiles ? (t, files, how) => (clearSuggestion(chatKey), getSessions().sendFiles(rec.id, t, files, how)) : undefined}
        // only the agents with a mid-turn input of their own take a message into a running answer (controls.ts STEERS)
        steers={steersOf(rec.agent)}
        // a coding chat holds a message typed mid-answer until the person picks otherwise (chat/box/keys.ts FOLLOW_UP_USUAL)
        boxKind="code"
        // its account at its limit: Send at the reset keeps what is typed (chat/box/later.ts)
        limit={limitOffer}
        onStop={() => void getSessions().interrupt(rec.id)}
        commands={commands}
        // Add context: a folder is named by its path (the dial reads one outside the project as blocked, with Allow this
        // folder on the Code page), the `/` menu is the agent's own; `@` mentions files strictly inside this chat's folder
        onFolder={takesFiles ? () => getSessions().pickFolder(workspaceDir ?? "") : undefined}
        actions={!!commands}
        rows
        // the microphone and voice mode (item 81): voice mode talks with this session's agent, its asks on their cards
        voice
        waitNote={laneWait}
        tools={
          <>
            {/* an agent chat's agent chip opens Continue with… (item 97); a Hermes folder chat's stays as it was */}
            {chips.agent && (takesFiles && rec.status !== "draft" ? <AgentContinue rec={rec} /> : <AgentFixed agent={rec.agent} />)}
            {/* the chat box's model with its effort, and how much the agent may do before asking (item 80) */}
            {chips.model && <SessionModel rec={rec} options={ss.models[rec.id]} note={ss.notes[rec.id]} />}
            {(modesOf(rec.agent).length > 0 || takesFiles) && <SessionApproval rec={rec} modes={chips.modes} />}
            {/* Helpers, beside the approval level: only in a lane's chat with a folder of its own (item 102e) */}
            <HelpersSwitch rec={rec} />
          </>
        }
        foot={
          <>
            <Context rec={rec} />
            {/* the chats this chat's agent may ask to reach, each only after a card (item 102k) */}
            <MayReach rec={rec} chatKey={chatKey} />
          </>
        }
        // a note or another chat's context made under another account of this agent is not sent here (item 97)
        scope={chatScope(chatKey, null, rec, null)}
      />
      </SessionComposerWrap>
    </div>
  );
}

/** A lane: a coding session's chat with, in the developer's view, the pane beside it that says what to look at (code/LanePane.tsx), as
 *  the design canvas's Code board draws it. The Simple view draws the chat alone until the owner opens the preview (code/OwnerPreviewPane.tsx,
 *  item 372). The pane goes under the chat when the column is too narrow for both (code/lanepane.css). Only the chat is `session-chat`;
 *  the pane is its own. A lane with a folder of its own has its next step (code/LaneStep.tsx, item 167e): the button in the header's
 *  `slot`, and the step's panel over the chat and the pane. The step is drawn in both views, so that a switch of view never takes back
 *  an ask that waits. */
function LaneSplit({
  rec,
  chatKey,
  chat,
  slot,
  view,
  onRestorePreviewFocus,
  onAwayPreviewFocus,
}: {
  rec: SessionRec;
  chatKey: string;
  chat: Chat | undefined;
  slot: Element | null;
  view: CodeView;
  onRestorePreviewFocus?: () => void;
  onAwayPreviewFocus?: () => void;
}) {
  const pane = usePane();
  useOwnerPreviewState();
  const previewRec = usePreviewRecord(chatKey);
  // the pane's width is this workspace and project's own (item 351, code/workspaceSizes.ts), else the Mac-wide one
  const scope: SizeScope = { workspace: useStore().shops.current ?? "", project: rec.cwd ?? "" };
  useWorkspaceSizes();
  const kept = paneWidthIn(scope);
  const [drag, setDrag] = useState<number | null>(null);
  // While the lane is in its own window (item 163g, 163h) the window holds its pane as well as its chat: the lane has one interactive
  // display, so main's pane is not drawn and cannot edit a file or show a preview beside the window's. The edit buffers it showed stay in
  // main (code/editBuffers.ts), and the pane is drawn again, with what was unsaved, when the lane is back.
  const away = useLaneAway(rec.id);
  // the branch the lane's folder is on now, which the main-moved box reads with the lane's own (as its row does)
  const live = useSessions().live[rec.id];
  const title = pickTitle(rec, folderName(rec.cwd)).title;
  const laneDir = rec.lane?.dir || null;
  const ownerPreviewOpen = !showsCode(view) && !!laneDir && !away && isOwnerPreviewOpen(chatKey, previewDisplayRun(previewRec).phase !== "idle");
  // When the lane moves to another window while focus is inside the owner preview pane, move focus to an enabled header control.
  const focusInOwnerPreview = useRef(false);
  useLayoutEffect(() => {
    if (!away) return;
    const lost = !document.activeElement || document.activeElement === document.body;
    if (focusInOwnerPreview.current && lost) onAwayPreviewFocus?.();
    focusInOwnerPreview.current = false;
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only the turn to `away` moves focus, not a new callback
  }, [away]);
  const closeOwnerPreview = () => {
    // Restore focus to the header toggle before unmounting the owner preview pane so keyboard focus is never dropped.
    onRestorePreviewFocus?.();
    setOwnerPreviewOpen(chatKey, false);
  };
  return (
    <div
      className="ss-lane-wrap"
      onFocus={(e) => {
        focusInOwnerPreview.current = !!(e.target as Element).closest('[data-testid="owner-preview-pane"]');
      }}
      onBlur={(e) => {
        if (e.relatedTarget instanceof Node && !(e.relatedTarget instanceof Element && e.relatedTarget.closest('[data-testid="owner-preview-pane"]'))) {
          focusInOwnerPreview.current = false;
        }
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented || chat?.turn) return;
        const target = e.target instanceof Element ? e.target : null;
        if (!target) return;
        const lanePane = target.closest<HTMLElement>('[data-testid="lane-pane"]');
        if (lanePane) {
          stepPanelEscape(e, lanePane, () => {
            const fallback =
              document.querySelector<HTMLElement>('[data-testid="lane-pane-toggle"]:not(:disabled)') ??
              document.querySelector<HTMLElement>('[data-testid="session-chat"] [data-testid="composer"]');
            fallback?.focus();
            if (!paneState().hidden) togglePane();
          });
        }
      }}
    >
      <LaneSplitView
        view={view}
        paneOff={pane.hidden || away}
        // the lane's next step, for a lane with a folder of its own, and the full main-moved box, once, in the open lane (item 353), for any
        // lane with a branch of its own, a restored one with no folder included (code/LaneSplitTop.tsx)
        top={<LaneSplitTop rec={rec} chatKey={chatKey} title={title} slot={slot} view={view} branchNow={live?.branch} />}
        chat={<ChatPane rec={rec} chatKey={chatKey} />}
        edge={<PaneEdge width={drag ?? kept} onDrag={setDrag} scope={scope} />}
        // A lane keeps its selected chip; a preview runs only in the lane's own folder. A session with no lane of its own works in the
        // developer's folder: its Diff is read there with git, by when it began (item 249).
        pane={<LanePane key={chatKey} chatKey={chatKey} chat={chat} laneDir={laneDir} worktree={rec.lane?.worktree || null} own={ownFolderOf(rec)} width={drag ?? kept} />}
        ownerPreview={ownerPreviewOpen ? <OwnerPreviewPane key={chatKey} chatKey={chatKey} laneDir={laneDir} title={title} onClose={closeOwnerPreview} /> : false}
      />
    </div>
  );
}

const HomeIcon = () => <Icon name="home" />;

const FolderIcon = () => <Icon name="folder" />;

/** A person's own agent (Settings › Agents): one quiet line, once per session view, that its approval cards are the
 *  ones the agent itself asks for. manut cannot add asks to an agent it does not know. */
function OwnApprovals({ agent }: { agent: AgentId }) {
  useSessions(); // a row the look-up sends later shows the line then
  if (!isCustom(agent)) return null;
  return (
    <div className="ss-own" role="note" data-testid="session-own-approvals">
      {tr("ss.ownApprovals")}
    </div>
  );
}

/** The session's agent in the composer row, read-only (a draft's agent is changed from the SESSIONS + menu). */
function AgentFixed({ agent }: { agent: AgentId }) {
  const label = agentLabel(agent, useSessions().agents);
  return (
    <span className="ss-pick ro" title={label} data-testid="session-agent-fixed">
      <AgentMark agent={agent} size={14} />
      <span className="ss-pick-n">{label}</span>
    </span>
  );
}

/** How a New session opens, a quiet two-word choice beside the agent: Chat (manut's own chat) or Terminal (the agent's
 *  own program in a terminal). The picked word is gray, the other plain; one the agent does not have is dimmed and its
 *  tooltip says why. The pick is remembered per agent. */
function OpenPick({ rec, way }: { rec: SessionRec; way: OpenAs }) {
  const ss = useSessions();
  const has = opensAs(rec.agent, ss.agents);
  const label = agentLabel(rec.agent, ss.agents);
  const tip = (w: OpenAs): string =>
    has[w]
      ? w === "chat"
        ? t("ss.open.chatTip")
        : t("ss.open.terminalTip", { agent: label })
      : w === "terminal"
        ? t(rec.agent === "dsh" ? "ss.open.noTermDsh" : "ss.open.noTermHermes")
        : t("ss.open.noChat", { agent: label });
  return (
    <span className="ss-way" role="radiogroup" aria-label={t("ss.open.label")} data-testid="session-way">
      {(["chat", "terminal"] as const).map((w) => (
        <button
          key={w}
          type="button"
          role="radio"
          className={`ss-way-o${way === w ? " on" : ""}`}
          aria-checked={way === w}
          aria-disabled={!has[w] || undefined}
          // one Tab stop for the pair; the arrow keys move between the two, as in any radio group
          tabIndex={way === w ? 0 : -1}
          title={tip(w)}
          onClick={() => {
            if (has[w]) getSessions().setOpen(rec.id, w);
          }}
          onKeyDown={(e) => {
            if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
            e.preventDefault();
            const other = w === "chat" ? "terminal" : "chat";
            // the focus moves even to a way the agent lacks, so its reason can be read; only one it has is picked
            // (picking Chat then hands the focus to the box, as a click on Chat does)
            e.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-testid=session-way-${other}]`)?.focus();
            if (has[other]) getSessions().setOpen(rec.id, other);
          }}
          data-testid={`session-way-${w}`}
        >
          {t(w === "chat" ? "ss.open.chat" : "ss.open.terminal")}
        </button>
      ))}
    </span>
  );
}

/** The line under a session's composer: the folder (and the account it runs as). A draft's folder is a menu:
 *  the recent folders, Choose folder… (the native dialog) and the home folder. Started, it is read-only. */
function Context({ rec, account }: { rec: SessionRec; account?: string }) {
  const ss = useSessions();
  const [open, setOpen] = useState(false);
  const draft = rec.status === "draft";
  const name = rec.cwd ? folderName(rec.cwd) : t("sessions.findingHome");
  const as = draft ? account : rec.startedAs;
  const pick = (cwd: string) => {
    setOpen(false);
    getSessions().setDraft(rec.id, { cwd });
  };
  const choose = async () => {
    setOpen(false);
    await getSessions().chooseFolder(rec.id);
  };
  const { recent, home } = folderChoices(ss.recent, ss.home);
  const row = (cwd: string, label: string, testid: string, icon?: ReactNode, path = true) => {
    const on = cwd === rec.cwd;
    return (
      <button key={`${testid}:${cwd}`} type="button" className={`ss-item${on ? " on" : ""}`} title={cwd} aria-pressed={on} onClick={() => pick(cwd)} data-testid={testid}>
        <span className="ss-ic">{icon}</span>
        <span className="ss-n">{label}</span>
        {path && <span className="ss-path">{parentPath(tildePath(cwd, ss.home)) || tildePath(cwd, ss.home)}</span>}
        <span className="ss-ck">{on && <CheckIcon />}</span>
      </button>
    );
  };
  return (
    <div className="ss-ctx" data-testid="session-context">
      {draft ? (
        <span className="ss-chip-w">
          <button
            type="button"
            className="ss-chip"
            title={rec.cwd || undefined}
            aria-label={`${t("sessions.folder")}: ${name}`}
            aria-haspopup="dialog"
            aria-expanded={open}
            disabled={!rec.cwd}
            onClick={() => setOpen((v) => !v)}
            data-testid="session-folder"
          >
            <FolderIcon />
            <span className="ss-chip-n">{name}</span>
            <ChevronDown />
          </button>
          <Popover open={open} onClose={() => setOpen(false)} side="top" align="left" width={280} label={t("sessions.folder")} className="ss-dpop">
            <div data-testid="session-folder-menu">
              {recent.length > 0 && <div className="ss-h">{t("sessions.recent")}</div>}
              {recent.map((cwd) => row(cwd, folderName(cwd), "session-recent"))}
              {recent.length > 0 && <div className="ss-sep" />}
              <button type="button" className="ss-item" onClick={() => void choose()} data-testid="session-choose">
                <span className="ss-ic">
                  <FolderIcon />
                </span>
                <span className="ss-n">{t("sessions.choose")}</span>
              </button>
              {home && row(home, t("sessions.home"), "session-home", <HomeIcon />, false)}
            </div>
          </Popover>
        </span>
      ) : (
        <span className="ss-chip ro" title={rec.cwd} data-testid="session-folder">
          <FolderIcon />
          <span className="ss-chip-n">{name}</span>
        </span>
      )}
      {as && (
        <span className="ss-acct" data-testid="session-account">
          {as}
        </span>
      )}
      {!draft && <LiveFoot rec={rec} />}
    </div>
  );
}

const BranchIcon = () => <Icon name="git-branch" />;

/** The pull request the chat opened itself (item 100, code/chatPull.ts), after the agent on the header's second line: pressed, it
 *  opens in Tasks › Pull requests. Nothing when the chat opened none. */
export function ChatPullView({ pull, onOpen }: { pull: ChatPull | null; onOpen: (p: ChatPull) => void }) {
  if (!pull) return null;
  return (
    <>
      {" · "}
      <button type="button" className="lk ss-head-pr" title={t("lane.prTip")} onClick={() => onOpen(pull)} data-testid="session-pull" data-state={pull.state}>
        {t("lane.pr", { n: pull.number, state: t(`tasks.st.${pull.state}` as Key) })}
      </button>
    </>
  );
}

function ChatPullLink({ chatKey }: { chatKey: string | null | undefined }) {
  useChatPullsVersion();
  usePullsVersion();
  return <ChatPullView pull={chatPullOf(chatKey)} onOpen={(p) => showBoardPull(p.source, p.repo, p.number) && getStore().actions.openTasks()} />;
}

/** The rest of the line under a running chat: the folder's git branch (none outside a repository) and how full the
 *  context is, both as the shell and the agent reported them. */
function LiveFoot({ rec }: { rec: SessionRec }) {
  const live = useSessions().live[rec.id];
  const u = usageText(live?.usage);
  return (
    <>
      {live?.branch ? (
        <span className="ss-branch" title={t("ctl.branch")} data-testid="session-branch">
          <BranchIcon />
          <span className="ss-branch-n">{live.branch}</span>
        </span>
      ) : null}
      {/* Rewind to before a turn: the files and the chat go back together (rewind.ts) */}
      <RewindButton rec={rec} />
      {u && (
        <span className="ss-usage" title={t("ctl.contextTip", { agent: agentDef(rec.agent).label })} data-testid="session-usage" data-pct={u.pct}>
          <span className="ss-ring" style={{ ["--p" as string]: `${u.pct}%` }} aria-hidden="true" />
          {u.text}
        </span>
      )}
    </>
  );
}

/** The session's approval level in the chat box (item 80): the agent's own preset, a quiet label in the composer row
 *  whose menu lists the modes manut offers for the agent (a lane's include Bypass or Full access since item 355: picking one
 *  opens a card once per lane, `SkipCard`, and the chip takes the warning tone while it is on), and
 *  under them Kit's dial for the session's project, the same setting as the Code page's (code/KitPanel.tsx). An agent
 *  with no presets shows the dial's level. */
function SessionApproval({ rec, modes: showModes = true }: { rec: SessionRec; modes?: boolean }) {
  const ss = useSessions();
  const live = rec.status === "running";
  const cur = ss.live[rec.id]?.mode ?? rec.mode;
  // the owner's box (item 251c) lists no mode of the agent's own: its button says the dial's level, as an agent with no presets does
  const modes = showModes ? getSessions().modesFor(rec.id) : [];
  // the mode that skips every ask the person picked, waiting on its card (item 355); null while no card is open
  const [asking, setAsking] = useState<string | null>(null);
  // the chip, which takes the focus back on every way out of the card: the menu row that opened it went with the menu
  const chip = useRef<HTMLSpanElement>(null);
  const closeCard = () => {
    setAsking(null);
    requestAnimationFrame(() => chip.current?.querySelector<HTMLButtonElement>("button[data-testid]")?.focus());
  };
  const pick = (m: string) => {
    if (skipsEveryAsk(rec.agent, m) && !getSessions().skipConfirmed(rec.id)) setAsking(m);
    else void getSessions().setMode(rec.id, m);
  };
  // the agent's own setting, when it asks for nothing or reaches the whole disk: said where the mode is
  const own = ownSetting({ ...ss.live[rec.id], mode: cur });
  const project = useKitProject(rec.cwd);
  // a workflow's lane asks before every change, whatever the project's dial says (sessions.ts `kitAsk`): its box says that level
  // and why, and offers no dial, since the project's would not reach it
  const careful = !!rec.workflow;
  // item 273: at its file's level, under the project's dial; a file that names none asks every time
  const carefulLevel = workflowLevel(rec.workflowLevel, project.level);
  // a helper lane runs in its agent's Ask mode, set by the job: its box says so and offers no other (item 102h, rule R3)
  const helper = !!rec.helperOf;
  return (
    <>
    {asking && (
      <SkipCard
        agent={rec.agent}
        mode={asking}
        scope="lane"
        onCancel={closeCard}
        onConfirm={() => {
          closeCard();
          void getSessions().confirmSkip(rec.id, asking);
        }}
      />
    )}
    <ApprovalMenu
      wrapRef={chip}
      modes={helper ? [] : modes}
      agent={rec.agent}
      current={cur}
      own={own ? { words: own, from: t("ctl.own.from", { agent: agentDef(rec.agent).label }) } : null}
      live={!helper && (live || !modes.length)}
      onPick={pick}
      label={helper ? t("helpers.run.modeSet") : t(`kit.level.${careful ? carefulLevel : project.level}`)}
      foot={rec.agent === "codex" ? t("ctl.modeFoot") : undefined}
      testId={modes.length ? "session-mode" : "session-approval"}
      extra={
        careful ? (
          <div className="bx-dial" role="group" aria-label={t("kit.dial")} data-testid="kit-box-careful">
            <div className="ss-h ss-h-plain bx-dial-h">{`${t("kit.dial")} · ${t(`kit.level.${carefulLevel}`)}`}</div>
            <p className="bx-dial-line">{rec.workflowLevel ? t("wfstep.lane.level", { name: rec.workflow ?? "" }) : t("wf.lane.careful", { name: rec.workflow ?? "" })}</p>
          </div>
        ) : (
        <DialRows
          title={`${t("kit.dial")} · ${projectName(rec.cwd)}`}
          levels={KIT_LEVELS}
          level={project.level}
          label={(l) => t(`kit.level.${l}`)}
          line={t(`kit.line.${project.level}`)}
          note={t("kit.live")}
          onLevel={(l) => updateKitProjects((x) => setLevel(x, rec.cwd, l))}
          testId="kit-box-level"
        />
        )
      }
    />
    </>
  );
}

/** A New session: the chat before its agent runs. */
function DraftPane({ rec }: { rec: SessionRec }) {
  const ss = useSessions();
  const accounts = useAccounts();
  const way = rec.laneSource ? "chat" : draftOpen(rec.agent, ss.agents, ss.opens);
  const mode = sessionMode(ss.agents, { agent: rec.agent, open: way });
  const terminal = mode === "terminal";
  // until the look-up answers, the agent counts as there (a flash of "not found" would be wrong more often)
  const installed = ss.agents === null || !!ss.agents.find((a) => a.id === rec.agent)?.path;
  const account = sessionAccountSuffix(accounts.groups, rec.agent);
  const ready = installed && !!rec.cwd;
  const folder = rec.cwd ? folderName(rec.cwd) : "";
  // the session chat's own key: unsent text is kept under it (the resume snapshot saves it) and is still there
  // in the chat once it starts
  const key = `agent:${rec.id}`;
  const label = agentLabel(rec.agent, ss.agents);
  const bot: Bot = { name: key, display_name: label, is_default: false, model: "", provider: "", description: "", status: "online", running: false };
  const start = (text?: string) => void getSessions().start(rec.id, text, account || undefined);
  /** The first message with files: they are saved before the agent starts; a file that cannot be keeps the draft
   *  (and the chips) as they were. */
  const startWithFiles = async (text: string, files: OutFile[]) => {
    await getSessions().start(rec.id, text, account || undefined, files);
  };
  // the composer takes the focus once it can be typed in (the folder or the agent list may arrive after it shows)
  const live = ready && !terminal;
  // a chat made by Continue with waits while the chat it continues works in their lane (item 97)
  const laneWait = useLaneWait(rec);
  useEffect(() => {
    if (live) document.querySelector<HTMLTextAreaElement>(`[data-pane="${key}"] [data-testid=composer]`)?.focus();
  }, [live, key]);
  return (
    <div className="pane ss-chat ss-draft" data-pane={key} data-testid="session-chat" data-draft="true">
      <div className="thread" data-testid="timeline">
        <div className="day" data-testid="draft-note">
          {!rec.cwd
            ? t("sessions.findingHome")
            : !installed
              ? missingNote(rec.agent)
              : t(terminal ? "sessions.firstStart" : "sessions.firstSend", { agent: label, folder })}
        </div>
        {/* a chat draft is a lane once its first message goes: what opens there, each with its key (item 167g) */}
        {rec.laneSource && <p className="day" data-testid="draft-source">{tr("lane.from.draft", { branch: sourceName(rec.laneSource) })}</p>}
        {mode === "chat" && ready && <LaneOpens />}
      </div>
      <OwnApprovals agent={rec.agent} />
      <ContinueLines rec={rec} />
      <SessionComposerWrap chatKey={key} workspaceDir={null} enabled={false}>
      <Composer
        key={key}
        waitNote={laneWait}
        bot={bot}
        running={false}
        offline={!ready || terminal}
        offlineText={!ready ? (!rec.cwd ? t("sessions.findingHome") : missingNote(rec.agent)) : t("sessions.pressStart", { agent: label })}
        onSend={(text) => start(text)}
        onSendFiles={mode === "chat" ? startWithFiles : undefined}
        onFolder={mode === "chat" && rec.cwd ? () => getSessions().pickFolder(rec.cwd) : undefined}
        onStop={() => undefined}
        heldNote={terminal && !!rec.cwd ? t("ss.open.withheld") : undefined}
        tools={
          <>
            <AgentFixed agent={rec.agent} />
            {!rec.laneSource && <OpenPick rec={rec} way={way} />}
          </>
        }
        action={
          terminal ? (
            <button type="button" className="ss-go" disabled={!ready} onClick={() => start()} data-testid="session-go">
              {t("sessions.start")}
              <ArrowUp />
            </button>
          ) : undefined
        }
        foot={<Context rec={rec} account={account} />}
        scope={chatScope(key, null, rec, accounts.groups)}
      />
      </SessionComposerWrap>
    </div>
  );
}

const isEnded = (rec: SessionRec) => rec.status === "exited" || rec.status === "failed";

/** Restart's (and Resume's) tooltip: whether the agent continues this conversation or starts a new one. */
function againTip(rec: SessionRec): string {
  const agent = agentDef(rec.agent).label;
  return continues(rec.agent) && rec.agentSession ? tr("ss.restartContinue", { agent }) : tr("ss.restartFolder", { agent });
}

/** The note a session carries (a refusal of Back to chat), drawn beside the terminal where the chat's composer is not mounted. */
export function TermNote({ text }: { text: string | null | undefined }) {
  // The region stays mounted while empty, so a refusal that arrives later is a change inside a live region and is announced.
  return (
    <div className={text ? "ss-ended" : undefined} role="status" data-testid="session-term-note">
      {text ? <span className="ss-ended-t ss-ended-wrap">{text}</span> : null}
    </div>
  );
}

/** An ended session (chat or terminal): one quiet line, and Restart, which starts its agent again in the same folder
 *  and account (and, when its CLI could not continue its conversation, a new conversation instead). A session of an agent
 *  manut no longer offers (Kilo Code) says only that, with no Restart, and so does one of pi or OmO, which cannot ask before a
 *  tool runs and so are started nowhere (item 170). */
function Ended({ rec }: { rec: SessionRec }) {
  // read before any early return: a hook is called on every render, in the same order
  const live = useSessions().live[rec.id];
  if (isGone(rec.agent))
    return (
      <div className="ss-ended" role="status" data-testid="session-ended">
        <span className="ss-ended-t" data-testid="session-gone">
          {tr("ss.gone", { agent: GONE[rec.agent] })}
        </span>
      </div>
    );
  if (!asksFirst(rec.agent))
    return (
      <div className="ss-ended" role="status" data-testid="session-ended">
        <span className="ss-ended-t" data-testid="session-no-asks">
          {tr("ss.noAskPath", { agent: agentDef(rec.agent).label })}
        </span>
      </div>
    );
  const why = rec.error ? rec.error.trim().split("\n").pop() : "";
  // an agent that is not signed in: its line says what to run (the command as inline code), and the person's own
  // terminal opens in the folder
  const signin = live?.signin;
  return (
    <div className="ss-ended" role="status" data-testid="session-ended">
      <span className="ss-ended-t" title={why || undefined}>
        {signin ? tx("ss.signedOut", { agent: agentDef(rec.agent).label, cmd: <code>{signin}</code> }) : rec.status === "failed" ? tr("ss.couldNotStart") : tr("ss.ended")}
        {!signin && why ? ` · ${why}` : ""}
        {isShell(rec.agent) && <> {tr("ss.shellReturn", { key: enterName(isMac()) })}</>}
      </span>
      {/* Claude Code and Codex: their own sign-in in one press, the browser opening as from a terminal (item 260b) */}
      {/* keyed by session and account so another session never inherits this one's "done" */}
      {signin && <OnePressSignIn key={`${rec.id}:${rec.account ?? ""}`} host={getHost()} agent={rec.agent} account={rec.account} label={agentDef(rec.agent).label} />}
      {signin && rec.cwd && (
        <button type="button" className="ss-restart" onClick={() => void getSessions().openTerminal(rec.id)} data-testid="session-signin-terminal">
          {tr("ss.menu.terminal")}
        </button>
      )}
      <button type="button" className="ss-restart" onClick={() => void getSessions().restart(rec.id)} title={againTip(rec)} data-testid="session-restart">
        {tr("ss.restart")}
      </button>
      {/* its CLI could not continue the conversation: a way out when the conversation itself is gone */}
      {rec.resumeFailed && (
        <button
          type="button"
          className="ss-restart"
          onClick={() => void getSessions().startFresh(rec.id)}
          title={tr("ss.restartFolder", { agent: agentDef(rec.agent).label })}
          data-testid="session-fresh"
        >
          {tr("ss.freshConversation")}
        </button>
      )}
    </div>
  );
}

/** A session that was running when manut restarted and does not continue by itself: one line and Resume, which
 *  starts it again in the same folder (and account). */
function Paused({ rec }: { rec: SessionRec }) {
  // pi and OmO never come back paused (item 170); one that somehow is says why it does not start, with no Resume
  if (!asksFirst(rec.agent)) return <Ended rec={rec} />;
  // why it did not come back by itself (an oh-my-hermes chat the bridge would not attach again), when known
  const why = rec.error ? rec.error.trim().split("\n").pop() : "";
  return (
    <div className="ss-ended" role="status" data-testid="session-paused">
      <span className="ss-ended-t" title={why || undefined}>
        {t("resume.paused")}
        {why ? ` · ${why}` : ""}
      </span>
      <button
        type="button"
        className="ss-restart"
        onClick={() => void getSessions().resume(rec.id)}
        title={againTip(rec)}
        data-testid="session-resume"
      >
        {t("resume.resume")}
      </button>
    </div>
  );
}

/** What a paused terminal showed before manut restarted, read-only (dimmed, under its divider); nothing starts. */
function PausedHistory({ rec }: { rec: SessionRec }) {
  const s = useStore();
  const mode = useResolvedTheme(s.ui.theme);
  const box = useRef<HTMLDivElement>(null);
  const [has, setHas] = useState(true);
  useEffect(() => {
    if (!box.current) return;
    return getSessions().previewHistory(rec.id, box.current, mode, setHas);
  }, [rec.id, mode]);
  // with nothing kept it is the same empty space the paused line always had above it
  return (
    <div className={has ? "term-wrap" : "chat-empty"} data-testid="session-paused-history">
      <div className="term-box" ref={box} hidden={!has} />
    </div>
  );
}

/** A restored terminal session that is not running: no terminal is started until the person asks (Resume, or
 *  Restart once it has ended). A paused one shows what it showed before the restart. */
function TerminalIdle({ rec }: { rec: SessionRec }) {
  const ss = useSessions();
  const accounts = useAccounts();
  const label = agentDef(rec.agent).label;
  const activeAccount = activeAccountForAgent(accounts.groups, rec.agent);
  const recovery = classifyRecoveryState({
    rec,
    activeAccount,
    hasTranscript: Boolean(rec.paused || rec.keptSince),
    hostReason: ss.notes[rec.id],
  });
  const canOpenChatDraft = opensAs(rec.agent, ss.agents).chat;
  const openRecoveryDraft = (draftText: string) => {
    const draftId = getSessions().draftChat(rec.agent, rec.cwd || undefined, true);
    const draftKey = `agent:${draftId}`;
    if (!handWords(draftKey, [draftText])) setDraft(draftKey, draftText);
  };
  return (
    <div className="pane ss-chat ss-idle" data-testid="session-idle">
      {rec.paused ? <PausedHistory rec={rec} /> : <div className="chat-empty">{tr("ss.agentEnded", { agent: label })}</div>}
      <RecoveryBanner
        rec={rec}
        summary={recovery}
        onResumeProcess={
          recovery.canResumeProcess
            ? () => void (rec.paused ? getSessions().resume(rec.id) : getSessions().restart(rec.id))
            : undefined
        }
        onStartNewDraft={recovery.canOfferDraft && canOpenChatDraft ? openRecoveryDraft : undefined}
      />
      {rec.paused ? <Paused rec={rec} /> : <Ended rec={rec} />}
      {/* a bot's request waits here too: Deny, or Resume and send (termShare.ts) */}
      <TermShareCards sessionId={rec.id} title={pickTitle(rec, termFallbackName(rec, getSessions().getState().agents)).title} />
    </div>
  );
}

/** One TERMINALS session in a split pane: its terminal (with the Ended line once it ended), or what a paused or
 *  ended session without a terminal shows (Resume, Restart). */
function SplitPane({ rec }: { rec: SessionRec }) {
  const ended = isEnded(rec);
  if (rec.paused || (ended && !getSessions().hasTerm(rec.id))) return <TerminalIdle rec={rec} />;
  return (
    <>
      <TerminalPane key={`${rec.id}-term-${getSessions().termRun(rec.id)}`} rec={rec} splits />
      {ended && <Ended rec={rec} />}
    </>
  );
}

export { groupModels } from "../chat/box/ModelMenu";

/** The session's model in the chat box (item 80): the shared model menu (chat/box/ModelMenu.tsx) with what the agent
 *  itself offers and its own reasoning levels, on the effort card (item 132). A pick made while a turn runs waits for the
 *  next turn, which says so. */
function SessionModel({ rec, options, note }: { rec: SessionRec; options: ModelOption[] | undefined; note: string | undefined }) {
  const agentLive = useSessions().live[rec.id];
  const efforts = agentLive?.efforts ?? [];
  const effort = agentLive?.effort ?? rec.effort ?? "";
  const live = rec.status === "running";
  const label = agentDef(rec.agent).label;
  const vendor = rec.agent === "codex" ? "openai" : rec.agent;
  const isOn = (o: ModelOption) => (rec.modelNext ? o.label === rec.modelNext || o.id === rec.modelNext : o.label === rec.model || o.id === rec.model);
  return (
    <ModelMenu
      label={rec.model || ""}
      mark={{ model: rec.model || label, provider: vendor }}
      live={live}
      options={options}
      isOn={isOn}
      onPick={(o) => getSessions().setModel(rec.id, o)}
      canPick={live}
      efforts={efforts}
      effort={effort}
      onEffort={(v) => getSessions().setEffort(rec.id, v)}
      // this chat's thread can open the menu from its slow-model line (chat/box/askModel.ts)
      chat={getSessions().chatKey(rec.id) ?? undefined}
      // the effort card's one-click Ultrathink row is Claude Code's keyword, so only its chats offer it (item 132)
      ultrathink={rec.agent === "claude"}
      empty={live ? tr("ss.loadingModels") : tr("ss.agentNotRunning", { agent: label })}
      badge={
        // a pick made while a turn ran: the agent takes it from the next turn, whose start confirms it
        rec.modelNext ? (
          <span className="mp-next" title={tr("ss.modelNextTip", { model: rec.model ?? "" })} data-testid="model-next">
            {tr("ss.modelNext", { model: rec.modelNext })}
          </span>
        ) : undefined
      }
      notes={
        <>
          {/* the session runs on the developer's own sign-in, so the menu says whose plan it is (item 252) */}
          <div className="mp-note" data-testid="model-plan">
            {tr("ss.plan", { agent: label })}
          </div>
          {rec.modelNext && !note && (
            <div className="mp-note" role="status" data-testid="model-next-note">
              {tr("ss.modelNextTip", { model: rec.model ?? "" })}
            </div>
          )}
          {note && (
            <div className="mp-note" role="status" title={note} data-testid="model-note">
              {note}
            </div>
          )}
        </>
      }
      foot={tr("ss.applies")}
    />
  );
}

/** Move focus to an enabled header control when a terminal or lane moves away, or to its moved placeholder. */
export function focusTerminalAwayFallback(toggle: HTMLButtonElement | null): void {
  const headerBtn = toggle?.parentElement?.querySelector<HTMLElement>("button:not(:disabled)");
  if (headerBtn) {
    headerBtn.focus();
    return;
  }
  toggle
    ?.closest("header")
    ?.parentElement?.querySelector<HTMLElement>('[data-testid="session-moved"] button:not(:disabled), [data-testid="session-terminal-moved"] button:not(:disabled)')
    ?.focus();
}

export function SessionView() {
  const s = useStore();
  const ss = useSessions();
  // a lane learns its test runs from events, so its mark in the header follows them (code/laneStore.ts)
  useLanesVersion();
  const sp = useSplit();
  // what this Mac draws of Kit's work (item 251b): a lane's header and body follow it at once, in the same render
  const codeView = useCodeView();
  const rec = ss.list.find((r) => r.id === s.ui.session) ?? null;
  // the header's place for a lane's next step (code/LaneStep.tsx), which the lane's split fills
  const [stepSlot, setStepSlot] = useState<HTMLSpanElement | null>(null);
  // Header toggle ref for restoring focus when closing the preview pane beside a lane running in its own terminal.
  const termPreviewToggleRef = useRef<HTMLButtonElement | null>(null);
  // Header toggle ref for restoring focus when closing the owner's preview pane in the Simple view (item 372).
  const ownerPreviewToggleRef = useRef<HTMLButtonElement | null>(null);
  // Header ref for preserving focus if a view switch unmounts a view-specific control that held keyboard focus (UX G05, #1113).
  const headRef = useRef<HTMLElement | null>(null);
  const prevCodeView = useRef<CodeView>(codeView);
  // looking at a session sees what its row carried for the person (it rang, it finished): at once when it is opened,
  // and when the window comes back to it
  const shown = rec?.id ?? null;
  const unseen = shown ? ss.unseen[shown] : undefined;
  // while the terminal is in the second window main shows a placeholder, which sees nothing; the effect runs again when it comes back
  const termAway = useSessionAway(shown ?? "");
  const laneAway = useLaneAway(shown ?? "");
  useLayoutEffect(() => {
    if (prevCodeView.current === codeView) return;
    prevCodeView.current = codeView;
    if (!shown) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const headEl = headRef.current;
    if (!headEl) return;
    const inlineChecked = headEl.querySelector<HTMLElement>('.lane-view-inline [role="radio"][aria-checked="true"]');
    if (inlineChecked && inlineChecked.offsetParent !== null) {
      inlineChecked.focus();
      return;
    }
    const overflow = headEl.querySelector<HTMLElement>('[data-testid="lane-view-overflow"]');
    if (overflow && overflow.offsetParent !== null) {
      overflow.focus();
      return;
    }
    document.querySelector<HTMLElement>('[data-testid="session-chat"] [data-testid="composer"]')?.focus();
  }, [codeView, shown]);
  useEffect(() => {
    if (!shown) return;
    const see = () => {
      if (windowWatched() && !sessionAway(shown)) getSessions().seen(shown);
    };
    see();
    window.addEventListener("focus", see);
    document.addEventListener("visibilitychange", see);
    return () => {
      window.removeEventListener("focus", see);
      document.removeEventListener("visibilitychange", see);
    };
  }, [shown, unseen, termAway]);
  // The palette's Open this session in <editor>: the session's own folder (a lane's when it has one), through the store's host
  const editable = rec?.cwd ? shown : null;
  const editorAction = useMemo(() => (editable ? { open: () => void getSessions().openInEditor(editable), folder: rec?.cwd } : null), [editable, rec?.cwd]);
  usePlace("editorSession", editorAction);
  // Quick open lists the lane's files to open one in the pane (`pickLaneFile`), and the owner's view has no pane to open it in
  const filesDir = rec?.view !== "terminal" && showsCode(codeView) ? rec?.lane?.dir : null;
  const filesPlace = useMemo(() => filesDir && shown ? { dir: filesDir, chatKey: getSessions().chatKey(shown)!, open: (path: string) => pickLaneFile(getSessions().chatKey(shown)!, filesDir, path) } : null, [filesDir, shown]);
  usePlace("laneFiles", filesPlace);
  if (!rec) {
    return (
      <div className="chat-empty" data-testid="session-gone">
        {tr("ss.closed")}
      </div>
    );
  }
  if (rec.status === "draft") {
    return (
      <>
        <header className="head" data-testid="header">
          <span className="ss-head-mark">
            <AgentMark agent={rec.agent} size={18} />
          </span>
          <span className="head-title" data-testid="session-title">
            {t("sessions.new")}
          </span>
        </header>
        {getSessions().taskLaneWaiting(rec.id) ? <div className="chat-empty" role="status" data-testid="task-lane-waiting">{t("helpers.run.st.waiting")}</div> : <DraftPane key={rec.id} rec={rec} />}
      </>
    );
  }
  const name = pickTitle(rec, folderName(rec.cwd)).title;
  const chatKey = getSessions().chatKey(rec.id);
  // a session opened as a terminal is one whatever its agent usually does: it has no chat, no model and no toggle
  const mode = sessionMode(ss.agents, rec);
  // a terminal names the CLI in its foreground (a Shell where `claude` runs reads Claude Code)
  const label = mode === "terminal" && rec.fgAgent ? fgName(rec.fgAgent) : agentLabel(rec.agent, ss.agents);
  // DeepSeek Harness ships no terminal profile: a DSH chat has no Terminal view (and its model is set in its own app).
  // A Hermes chat without oh-my-hermes has none either: that view starts `omh`, which is not there.
  const noTerminal = rec.agent === "dsh" || (rec.agent === "omh" && hermesOnly(ss.agents));
  const canToggle = mode !== "terminal" && !noTerminal;
  // the header's right side (model, panel) shows for every chat; only the Terminal toggle depends on canToggle
  const showRight = mode !== "terminal" && (canToggle || rec.agent === "omh");
  // a session with no terminal view is its chat (one saved in its terminal while `omh` was still there included)
  const showChat = (rec.view === "chat" || noTerminal) && !!chatKey;
  const c = chatKey ? s.chats[chatKey] : undefined;
  const turn = !!c?.turn;
  // a coding session that runs as a chat is a lane (code/Lanes.tsx lists them): its chat has the pane beside it, and its header the
  // lane's branch, its state and its next step, as the design canvas's Code board draws the lane's top bar
  const lane = showChat && isLaneChat(chatKey);
  // In the owner's view a lane's header is Kit's: its title, its state and the one button (item 251b). What it drops is the code's, and
  // the person asks for it with Settings › Under the hood › Code › Show the code. Only a lane is changed, and only in this view.
  const ownerHead = ownerLane(codeView, lane);
  // A lane running in its own terminal gets a toggleable Preview pane in the developer's view, or the owner's one-line status when live (item 269b).
  const termPreview = terminalLanePreview(rec, chatKey, showChat, codeView);
  const termOwnerKey = terminalOwnerPreviewKey(rec, chatKey, showChat, codeView);
  // an approval or question of this chat is still open (the Needs-you model: answered, expired or its turn over closes it)
  const needs = !!chatKey && asksIn(s, chatKey).length > 0;
  // What the agent says is left in the background. Its count can hold a command, which has no row, so nothing is
  // guessed about which task waits: the header says "waiting" only when the background subagents manut has rows
  // for are as many as the agent counts and each one's approval or question is open. Otherwise "running".
  const bg = showChat ? (rec.background ?? 0) : 0;
  const bgSubs = (c?.items ?? []).flatMap((i) =>
    i.kind === "activity"
      ? (i.turn.fanouts ?? [])
          .flatMap((f) => f.subs)
          // a background subagent: still out though its turn is over, or though the call that started it has
          // returned (Claude Code's Agent call returns at once for one it runs in the background)
          .filter((x) => !subagentEnded(x) && (i.turn.endedAt !== undefined || i.turn.steps.some((st) => st.id === x.id && st.endedAt !== undefined)))
      : [],
  );
  const asked = waitingSubs(c?.items);
  const bgWaits = bg > 0 && COUNTS_BACKGROUND_SUBAGENTS.includes(rec.agent) && bgSubs.length === bg && bgSubs.every((x) => asked.has(x.id));
  const bgText = tr(bgWaits ? (bg === 1 ? "ss.backgroundWaiting1" : "ss.backgroundWaitingN") : bg === 1 ? "ss.background1" : "ss.backgroundN", { n: bg });
  // The open lane's one mark (item 167b, code/laneMark.ts): the state `laneStatus` decides from the same facts the Lanes band and the
  // side menu read. In the header it is the dot the menu draws beside the words Working or Needs you, and for what the lane's work
  // showed once a turn is over it is the tag after the branch (LaneHeadTags), beside the plain word Ready: one mark, never both. Only
  // a lane whose agent runs: a session that ended, or waits for Resume, says how in its own words, as it did. The person has the lane
  // open, so it is never "not looked at" here.
  const laneMark = lane && rec.status === "running" && !rec.paused ? laneMarkOf(laneStatus(laneFactsOf(rec, laneOf(chatKey), turn, needs ? 1 : 0)), false, capsuleOf(c?.turn)) : null;
  const termMark = mode === "terminal" ? terminalMark(rec, ss.unseen[rec.id]) : null;
  // the mode in force, as the box's chip reads it, when it skips every ask and the agent runs (item 355)
  const modeNow = ss.live[rec.id]?.mode ?? rec.mode;
  const skipMode = rec.status === "running" && skipsEveryAsk(rec.agent, modeNow) ? modeNow : undefined;
  const status = rec.paused
    ? t("resume.pausedShort")
    : rec.view === "terminal" && canToggle
      ? tr("ss.terminalView")
      : rec.status === "exited" && rec.exitCode
        ? tr("ss.endedExit", { code: rec.exitCode })
        : laneMark
          ? tr(headWords(laneMark))
          : rec.status === "running" && showChat
            ? needs
              ? tr("ss.needsYou")
              : turn
                ? tr("ss.working")
                : tr("ss.ready")
            : termMark ? tr(termMark.words) : STATUS[rec.status]
              ? tr(STATUS[rec.status])
              : rec.status;
  return (
    <>
      {/* a lane's header gives way in its own order (code/lanestep.css) */}
      <header ref={headRef} className={lane ? "head ss-lane-head" : "head"} data-testid="header" data-code-view={lane ? codeView : undefined}>
        {/* the agent's mark is the agent, which the owner's header leaves out with its name below */}
        {!ownerHead && (
          <span className="ss-head-mark">
            {mode === "terminal" ? <TermRowMark agent={termMarkAgent(rec)} size={18} /> : <AgentMark agent={rec.agent} size={18} />}
          </span>
        )}
        {/* two boxes that are not there on a wide header (display: contents): on a narrow one with background work
            they let the status, the label and its Stop go under the name (sessions.css) */}
        <span className={`ss-head-id${bg ? " bg" : ""}`}>
          <span className="head-title" data-testid="session-title" title={name}>
            {name}
          </span>
          {/* Bypass or Full access in force (item 355): the chip's words, marked beside the lane's name while it is on */}
          {skipMode && (
            <span className="ss-head-skip" data-testid="session-skip-mark" data-mode={skipMode} title={modeHint(skipMode, rec.agent)}>
              {modeLabel(skipMode, rec.agent)}
            </span>
          )}
          {/* the same order as the row's second line: where, then which agent; the owner's header has neither, nor the request's link */}
          {!ownerHead && (
            <span className="ss-head-path" title={rec.cwd}>
              <span data-testid="session-cwd">{tildePath(rec.cwd, ss.home)}</span>
              {" · "}
              <span data-testid="session-agent">{label}</span>
              <ChatPullLink chatKey={chatKey} />
            </span>
          )}
          <span className="ss-head-now">
            <span
              className={`ss-head-st ${rec.view === "terminal" && canToggle ? "mode" : rec.status}${mode === "terminal" ? " term" : ""}${laneMark || termMark ? " lane" : `${showChat && !turn ? " idle" : ""}${showChat && needs ? " needs" : ""}`}`}
              title={status}
              data-testid="session-status"
              data-lane-status={laneMark?.status ?? termMark?.status}
            >
              {laneMark && headDot(laneMark) && <LaneDot mark={laneMark} testId="session-lane-mark" />}
              {termMark && <TerminalStateMark mark={termMark} />}
              {/* with the status capsule's grid beside it (item 168) the word has the light passing over it: a working lane is the one case */}
              {laneMark?.capsule ? <span className="mo-shimmer">{status}</span> : status}
            </span>
            {bg > 0 && (
              <>
                <span className="ss-head-bg" data-testid="session-background" title={bgText}>
                  {bgText}
                </span>
                {/* the same in fewer words, shown in its place when the line is tight */}
                <span className="ss-head-bg short" data-testid="session-background-short" title={bgText}>
                  {tr(bgWaits ? "ss.backgroundWaitingShort" : "ss.backgroundShort", { n: bg })}
                </span>
              </>
            )}
            {/* no turn runs, so the composer offers Send: the background work's own Stop sits beside the words that
                say it is there, and sends the agent's own interrupt (Esc keeps stopping a running turn only) */}
            {bg > 0 && !turn && rec.status === "running" && STOPS_BACKGROUND.includes(rec.agent) && (
              <button
                type="button"
                className="ss-head-stop"
                title={tr(bgWaits ? "ss.stopBackgroundWaiting" : "ss.stopBackground")}
                onClick={() => void getSessions().interrupt(rec.id)}
                data-testid="session-background-stop"
              >
                {tr("ss.stopBackgroundShort")}
              </button>
            )}
          </span>
        </span>
        {/* the branch is the code's and goes in the owner's view; the lane's state, which is Kit's, stays */}
        {lane && <LaneHeadTags rec={rec} agent={label} chatKey={chatKey} live={ss.live[rec.id]} turn={c?.turn ? { status: c.turn.status, startedAt: c.turn.startedAt } : null} needs={needs} showBranch={!ownerHead} />}
        {lane && <span className="ss-step-slot" ref={setStepSlot} />}
        {/* when the owner's preview pane is hidden or unavailable, a live preview's state and Stop still show in the header */}
        {ownerHead && (
          <OwnerHeaderPreview
            chatKey={chatKey!}
            dir={rec.lane?.dir || null}
            away={laneAway}
            onStopFocus={() => {
              const toggle = ownerPreviewToggleRef.current;
              if (toggle && !toggle.disabled) toggle.focus();
              else focusTerminalAwayFallback(toggle);
            }}
          />
        )}
        {!ownerHead && termOwnerKey && <OwnerPreview chatKey={termOwnerKey} />}
        {(showRight || lane || !!termPreview) && (
          <div className="head-right ss-head-right" data-testid="head-right">
            {lane && showChat && <LaneViewSwitch key={chatKey} laneId={rec.id} chatKey={chatKey} laneDir={rec.lane?.dir || null} />}
            {lane && showChat && !ownerHead && <ForkLaneAction id={rec.id} />}
            {/* only while the switch is on and the lane is here (item 163n) */}
            {lane && showChat && !ownerHead && <OpenLaneAction laneId={rec.id} />}
            {lane && showChat && !ownerHead && <PaneToggle />}
            {ownerHead && rec.lane?.dir && (
              <OwnerPreviewToggle
                chatKey={chatKey!}
                away={laneAway}
                buttonRef={(el) => {
                  ownerPreviewToggleRef.current = el;
                }}
              />
            )}
            {termPreview && (
              <TerminalPreviewToggle
                previewKey={termPreview.key}
                away={termAway}
                buttonRef={(el) => {
                  termPreviewToggleRef.current = el;
                }}
              />
            )}
            {canToggle && !rec.forkFrom && !ownerHead && (
              <button
                type="button"
                className={`ss-toggle${rec.view === "terminal" ? " on" : ""}`}
                aria-pressed={rec.view === "terminal"}
                aria-label={rec.view === "terminal" ? tr("ss.backToChat") : tr("ss.openTerminal")}
                title={rec.view === "terminal" ? tr("ss.backToChat") : tr("ss.openTerminal")}
                aria-description={rec.view === "terminal" ? undefined : terminalNote(rec.agent, !!rec.agentSession)}
                onClick={() => void getSessions().setView(rec.id, rec.view === "terminal" ? "chat" : "terminal")}
                data-testid="session-terminal-toggle"
              >
                {rec.view === "terminal" ? <ChatIcon /> : <TerminalIcon />}
              </button>
            )}
            {showChat && <PanelToggle working={workingSubagents(c)} />}
          </div>
        )}
      </header>
      {(() => {
        const body =
          mode === "terminal" && !showChat && groupOf(sp.groups, rec.id) ? (
            // a TERMINALS session in a split: every pane shows, each as its session is (running, paused, ended)
            <SplitView main={rec} pane={(r) => <SplitPane rec={r} />} />
          ) : showChat ? (
            lane ? (
              <LaneSplit
                rec={rec}
                chatKey={chatKey}
                chat={c}
                slot={stepSlot}
                view={codeView}
                onRestorePreviewFocus={() => ownerPreviewToggleRef.current?.focus()}
                onAwayPreviewFocus={() => focusTerminalAwayFallback(ownerPreviewToggleRef.current)}
              />
            ) : (
              <ChatPane rec={rec} chatKey={chatKey} />
            )
          ) : rec.paused || ((rec.status === "exited" || rec.status === "failed") && !getSessions().hasTerm(rec.id)) ? (
            <TerminalIdle rec={rec} />
          ) : rec.view === "chat" && mode !== "terminal" ? (
            // a Hermes folder chat between its first message and the bridge's chat id: not a reason to start a terminal
            <div className="pane ss-chat" data-testid="session-chat">
              <div className="thread" data-testid="timeline">
                <div className="day">{rec.status === "failed" ? (rec.error ? tr("ss.couldNotStartWhy", { agent: label, error: rec.error }) : tr("ss.agentCouldNotStart", { agent: label })) : tr("ss.startingAgent", { agent: label })}</div>
              </div>
            </div>
          ) : (
            <>
              {/* a new key after Restart: a fresh terminal for the program started again. A TERMINALS session can split
                  (once split, the branch above draws every pane) */}
              {/* the refusal of Back to chat (its program could not be closed): the chat's composer, which shows a session's note, is not
                  mounted in this view, so without this the button would seem to do nothing (CodeRabbit on #615) */}
              {rec.view === "terminal" && canToggle && <TermNote text={ss.notes[rec.id]} />}
              {mode === "terminal" ? (
                <TerminalPane key={`${rec.id}-term-${getSessions().termRun(rec.id)}`} rec={rec} splits />
              ) : (
                <TerminalPane key={`${rec.id}-term-${getSessions().termRun(rec.id)}`} rec={rec} />
              )}
              {!canToggle && isEnded(rec) && <Ended rec={rec} />}
            </>
          );
        return termPreview ? (
          <div
            style={{ display: "contents" }}
            onKeyDown={(e) => {
              if (e.key !== "Escape" || e.defaultPrevented) return;
              const target = e.target instanceof Element ? e.target : null;
              const termPane = target?.closest<HTMLElement>('[data-testid="terminal-preview-pane"]') ?? null;
              if (!termPane) return;
              stepPanelEscape(e, termPane, () => {
                termPreviewToggleRef.current?.focus();
                setTermPreviewOpen(termPreview.key, false);
              });
            }}
          >
            <TerminalLaneSplit
              previewKey={termPreview.key}
              laneDir={termPreview.dir}
              away={termAway}
              onRestoreFocus={() => termPreviewToggleRef.current?.focus()}
              // the toggle is disabled while the terminal is in another window, so focus goes to an enabled header control or
              // falls back to a surviving button in the moved-terminal placeholder
              onAwayFocus={() => focusTerminalAwayFallback(termPreviewToggleRef.current)}
            >
              {body}
            </TerminalLaneSplit>
          </div>
        ) : (
          body
        );
      })()}
    </>
  );
}
