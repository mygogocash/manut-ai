// The empty Code page's next step (item 167g, docs/paradev-ux.md, "Empty, loading and error states"; Paradev's "What should
// we build next?" read at b0b0cdc6, MIT, CREDITS.md): while the project the Code page shows has nothing in it yet (no lane,
// terminal or chat; KitPanel.tsx `offersNextStep`), and while there is no project, the page asks "What should Kit build?" over
// the lane's own chat box (chat/parts/Composer.tsx): the agent and its approval level in the box's row, the folder and the
// branch a lane starts from under it, and a few suggestions that fill the box and send nothing.
//
// Send is the + menu's own Chat with Kit and nothing else: `draftChat` opens the agent's New session chat in the folder the chip
// names, with the agent's Ask mode on it, and the draft's own first message (`start`) names the lane's branch, makes its folder and
// starts the agent there, exactly as a pick in that menu and a message in that draft do. Only the agents that menu lists are offered
// (`chatAgents`: never pi or OmO, which cannot ask before a tool runs, item 139), and the level is the agent's Ask mode, fixed: the
// box offers no mode that skips an ask. `NextStepView` and `NextChipsView` take everything as props and use no store, so a test
// draws them; `NextStep` reads the stores.
import "./nextstep.css";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { KIT_LEVELS, type KitLevel } from "@manut/member-grants";
import { Banner, Button, Chip } from "@manut/ui-kit";
import { t, type Key } from "../i18n";
import { Composer } from "../chat/parts/Composer";
import { ApprovalMenu, DialRows } from "../chat/box/ApprovalMenu";
import { CheckIcon } from "../chat/model/CheckIcon";
import { ChevronDown, Popover } from "../ui";
import { Icon } from "../ui/icons";
import { getDraft, onDraftChange, setDraft } from "../app/drafts";
import type { Bot } from "../lib/protocol";
import { ASK_MODE, modeLabel, modesOf } from "../sessions/controls";
import { agentLabel, asksFirst, chatAgents, draftAgent, draftFolder, folderChoices, folderName, offeredAgents, parentPath, tildePath, type AgentId, type AgentInfo, type Recent } from "../sessions/agents";
import { getSessions, useSessions } from "../sessions/sessions";
import { pathKey, useGoneFolders } from "../sessions/folders";
import { ChatWay, sessionAccountSuffix, type ChatWayAgent } from "../sessions/SessionsSection";
import { AgentMark } from "../sessions/AgentMark";
import { agentSignedOut } from "../sessions/signedOut";
import { getHost } from "../sessions/host";
import { useAccounts } from "../settings/accounts/useAccounts";
import { worktreeSettings } from "../lib/worktrees";
import { MenuIcon } from "../sidebar/menuIcons";
import { useStore } from "../state/store";
import { setLevel, updateKitProjects, useKitProject } from "./project";
import { projectName } from "./kitAsks";
import { useCodePreferences } from "./codeVisitState";
import { folderLabels, isAppScratchFolder, simpleFolderLabel } from "./folderLabels";

/** The box's own key: its unsent text is kept as any chat's is (app/drafts.ts), so it outlasts a visit to another page. */
export const NEXT_BOX = "agent:next-step";

/** A suggestion: the short words on its row, and the whole message it puts in the box (Paradev's sample prompts, in this app's words). */
export interface NextSuggestion {
  id: string;
  label: Key;
  ask: Key;
}

/** Paradev's first-run three that fit any project here: explain it, a small fix, missing tests. Its "set up this project for
 *  Paradev" has no counterpart: a lane needs no setup of its own. */
export const NEXT_SUGGESTIONS: readonly NextSuggestion[] = [
  { id: "explain", label: "nextstep.s.explain", ask: "nextstep.s.explainAsk" },
  { id: "bug", label: "nextstep.s.bug", ask: "nextstep.s.bugAsk" },
  { id: "tests", label: "nextstep.s.tests", ask: "nextstep.s.testsAsk" },
];

/** The Simple view's three starters (item 328; docs/design/redesign/flows/code.md, "Choose your view", Empty): what a shop asks Kit for
 *  first. Each fills the box and sends nothing, as the developer's suggestions do. */
export const OWNER_STARTERS: readonly NextSuggestion[] = [
  { id: "order", label: "room.s.order", ask: "room.s.orderAsk" },
  { id: "shop", label: "room.s.shop", ask: "room.s.shopAsk" },
  { id: "prices", label: "room.s.prices", ask: "room.s.pricesAsk" },
];

/** What the box says over itself in the Simple view: the flow's empty room (its drawing, a centred heading and a line) while there is
 *  nothing to show, else the box's own question with a line in an owner's words, as a compact heading under the cards (`compact`, item
 *  358): the room's drawing is the empty room's alone. The developer's view keeps the box's own head. */
export function simpleHead(nothing: boolean): { title: Key; text: Key; compact?: boolean } {
  return nothing ? { title: "room.empty.title", text: "room.empty.text" } : { title: "nextstep.title", text: "room.next.text", compact: true };
}

/** The agents the box offers: the + menu's Chat with Kit rows, so never one that cannot ask before a tool runs (item 139), one turned
 *  off on Settings › Providers, or one that is not installed. */
export const nextAgents = (agents: AgentInfo[] | null, recent: Recent[]): AgentInfo[] => (agents ? chatAgents(offeredAgents(agents), recent) : []);

/** The agent the box starts on: the one the person picked while the box offers it, else the one a New session would take, else
 *  the box's first. Null while it offers none. */
export function nextAgent(offered: readonly AgentInfo[], picked: AgentId | null, recent: Recent[], agents: AgentInfo[] | null): AgentId | null {
  if (picked && offered.some((a) => a.id === picked)) return picked;
  const usual = draftAgent(recent, agents);
  return offered.find((a) => a.id === usual)?.id ?? offered[0]?.id ?? null;
}

/** The approval level a lane of `agent` starts at, worded as the chat box words it (sessions/SessionView.tsx `SessionApproval`):
 *  the agent's Ask mode where it has modes here, else Kit's level for the project, since such an agent's asks are Kit's to read. */
export function nextLevel(agent: AgentId, level: KitLevel): { mode: string | null; word: string } {
  const ask = ASK_MODE[agent];
  return ask && modesOf(agent).includes(ask) ? { mode: ask, word: modeLabel(ask) } : { mode: null, word: t(`kit.level.${level}`) };
}

/** What Send needs of the sessions store: the + menu's own Chat with Kit and the draft's own first message, nothing else. */
export type NextSessions = Pick<ReturnType<typeof getSessions>, "draftChat" | "start">;

/**
 * Send: the lane starts by the + menu's own Chat with Kit, never a second way. `draftChat` opens the agent's New session chat in
 * `folder` (an open draft is reused, as a pick in the menu reuses it) with the agent's Ask mode on it, and `start` sends `text` as
 * that draft's first message, which names the lane's branch, makes its folder and starts the agent there in that mode. An agent that
 * cannot ask before a tool runs is refused before anything is made (item 139); the box never offers one, so this only holds. The
 * session's id, or null when nothing was started.
 */
export function startNextLane(s: NextSessions, p: { agent: AgentId; folder: string; text: string; account?: string }): string | null {
  if (!asksFirst(p.agent) || !p.text.trim()) return null;
  const id = s.draftChat(p.agent, p.folder || undefined);
  void s.start(id, p.text, p.account || undefined);
  return id;
}

/** A suggestion's press: its message goes into the box, unsent, and the box is made again so it shows it. Nothing starts. */
export function fillNext(text: string, remount: () => void): void {
  setDraft(NEXT_BOX, text);
  remount();
}

// ---- views ----------------------------------------------------------------------------------------------------------

/** The box's heading, the box itself (`box`), and the suggestions while the box is empty. No store: a test draws it as it is. The
 *  Simple view passes its own head (`simpleHead`) and starters (`OWNER_STARTERS`); without them it is the developer's box. */
export function NextStepView({
  box,
  empty,
  onFill,
  head = { title: "nextstep.title", text: "nextstep.text" },
  suggestions = NEXT_SUGGESTIONS,
  suggestLabel = "nextstep.suggest",
}: {
  box: ReactNode;
  empty: boolean;
  onFill: (text: string) => void;
  head?: { title: Key; text: Key; compact?: boolean };
  suggestions?: readonly NextSuggestion[];
  suggestLabel?: Key;
}) {
  return (
    <section className="next" aria-labelledby="next-h" data-testid="next-step">
      {head.compact ? (
        // with cards above it, the box is asked of in a heading and a line, left-aligned like the cards: no tile and no centring
        <div className="next-head next-head-compact" data-testid="next-head-compact">
          <h2 id="next-h">{t(head.title)}</h2>
          <p>{t(head.text)}</p>
        </div>
      ) : (
        <div className="empty next-head">
          <span className="ico" aria-hidden="true">
            <MenuIcon row="code" />
          </span>
          <h2 id="next-h">{t(head.title)}</h2>
          <p>{t(head.text)}</p>
        </div>
      )}
      {box}
      {/* as Paradev's, they go once the box holds words, and come back when it is empty again; a box offered none draws no list.
          Each is the kit's chip (a suggestion in a pill, item 321), which leaves `on` out so it is a plain button that acts. */}
      {empty && suggestions.length > 0 && (
        <ul className="next-sugg" aria-label={t(suggestLabel)} data-testid="next-suggestions">
          {suggestions.map((s) => (
            <li key={s.id}>
              <Chip title={t(s.ask)} onClick={() => onFill(t(s.ask))} testId={`next-s-${s.id}`}>
                <Icon name="sparkle" />
                <span>{t(s.label)}</span>
              </Chip>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** What the chips show: the folder, the branch a lane starts from there (null while it is read, "" for a folder that is not a
 *  repository), whether Start from the remote is on, the agent with its words and its level, plus Simple-view location metadata. */
export interface NextChips {
  folder: string;
  home: string | null;
  branch: string | null;
  remote: boolean;
  agent: AgentId;
  agentWord: string;
  level: { mode: string | null; word: string };
  kitLevel: KitLevel;
  scratch?: string | null;
  machine?: string;
  unavailable?: boolean;
  unavailableKind?: "gone" | "missing" | "failed" | null;
}

/** The chips in the box's row: the agent, which opens the + menu's Chat with Kit rows to pick another (nothing starts), and its
 *  approval level, the chat box's own control with the agent's Ask mode alone on offer and Kit's dial for the folder under it. The
 *  box sits high on the page, so its menus open below it, where a chat's open above its box. */
export function NextToolsView({ c, agents, onAgent, onKitLevel }: { c: NextChips; agents: ChatWayAgent[]; onAgent: (id: AgentId) => void; onKitLevel: (l: KitLevel) => void }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <span className="ss-pick-w">
        <button
          type="button"
          className="ss-pick next-agent"
          title={t("nextstep.agentTip", { agent: c.agentWord })}
          aria-label={`${t("nextstep.agent")}: ${c.agentWord}`}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          data-testid="next-agent"
          data-chosen={c.agent}
        >
          <AgentMark agent={c.agent} size={14} />
          <span className="ss-pick-n">{c.agentWord}</span>
          <ChevronDown />
        </button>
        <Popover open={open} onClose={close} side="bottom" align="right" width={280} label={t("nextstep.agent")} className="ss-dpop">
          <div role="menu" aria-label={t("nextstep.agent")} data-testid="next-agent-menu">
            <ChatWay
              agents={agents}
              onPick={(id) => {
                setOpen(false);
                onAgent(id);
              }}
            />
          </div>
        </Popover>
      </span>
      <ApprovalMenu
        modes={c.level.mode ? [c.level.mode] : []}
        current={c.level.mode ?? undefined}
        live
        onPick={() => undefined}
        label={c.level.word}
        foot={t(c.level.mode ? "nextstep.modeFoot" : "nextstep.levelFoot", { agent: c.agentWord })}
        testId="next-approval"
        side="bottom"
        extra={
          <DialRows
            title={`${t("kit.dial")} · ${projectName(c.folder)}`}
            levels={KIT_LEVELS}
            level={c.kitLevel}
            label={(l) => t(`kit.level.${l}`)}
            line={t(`kit.line.${c.kitLevel}`)}
            note={t("kit.live")}
            onLevel={onKitLevel}
            testId="next-level"
          />
        }
      />
    </>
  );
}

/** Pure unavailable-location banner for the Code box: explains why the current folder cannot be used and offers one action to pick another. */
export function NextLocationUnavailable({
  kind,
  machine,
  onChoose,
}: {
  kind?: "gone" | "missing" | "failed" | null;
  machine: string;
  onChoose: () => void;
}) {
  const why =
    kind === "failed"
      ? t("sessions.locationPickFailed")
      : kind === "missing"
        ? t("sessions.locationMissing", { machine })
        : t("sessions.locationUnavailable", { machine });
  return (
    <Banner
      tone="warn"
      testId="next-location-unavailable"
      say={why}
      action={
        <Button onClick={onChoose} testId="next-change-location">
          {t("sessions.changeLocation")}
        </Button>
      }
    >
      {why}
    </Banner>
  );
}

/** The line under the box: the folder a lane is made from (a menu of the recent folders, Choose folder… and home, as the + menu's
 *  chip), then the branch it starts from, read only. In the Simple view (`simple`) the folder is its name alone, in the chip and in its
 *  menu, with two folders of one name told apart by the folder each is in (folderLabels.ts), and the branch is not drawn: that view
 *  never shows a file path or a branch (docs/design/redesign/flows/code.md, Edge cases). */
export function NextFootView({ c, recent, onFolder, onChoose, simple = false }: { c: NextChips; recent: Recent[]; onFolder: (cwd: string) => void; onChoose: () => void; simple?: boolean }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const choices = folderChoices(recent, c.home);
  // with no path to tell them apart, the Simple view names two folders of one name by the folder each is in
  const labels = simple ? folderLabels([...(c.folder ? [c.folder] : []), ...choices.recent]) : null;
  const label = (cwd: string) => (simple ? simpleFolderLabel(cwd, labels, c.scratch) : folderName(cwd));
  const name = c.folder ? label(c.folder) : t("sessions.findingHome");
  const machine = c.machine || t("sessions.machineThis");
  const isScratch = !!c.folder && isAppScratchFolder(c.folder, c.scratch);
  const row = (cwd: string, label: string, testid: string, path = true) => {
    const on = cwd === c.folder;
    return (
      <button
        key={`${testid}:${cwd}`}
        type="button"
        className={`ss-item${on ? " on" : ""}`}
        title={simple ? undefined : cwd}
        aria-pressed={on}
        onClick={() => {
          setOpen(false);
          onFolder(cwd);
        }}
        data-testid={testid}
      >
        <span className="ss-ic" aria-hidden="true">
          <Icon name={path ? "folder" : "home"} />
        </span>
        <span className="ss-n">{label}</span>
        {path && !simple && <span className="ss-path">{parentPath(tildePath(cwd, c.home)) || tildePath(cwd, c.home)}</span>}
        <span className="ss-ck">{on && <CheckIcon />}</span>
      </button>
    );
  };
  const branchTip = c.branch ? `${t("nextstep.branchTip", { branch: c.branch })}${c.remote ? ` ${t("nextstep.branchRemote", { branch: c.branch })}` : ""}` : t("nextstep.noBranchTip");
  return (
    <div className="next-foot-wrap">
      <div className="ss-ctx next-ctx" data-testid="next-context">
        <span className="ss-chip-w">
          <button
            type="button"
            className="ss-chip"
            title={simple ? undefined : c.folder || undefined}
            aria-label={`${t("sessions.folder")}: ${name}`}
            aria-haspopup="dialog"
            aria-expanded={open}
            // not disabled with no folder: when the workspace folder is unavailable, the menu is how the person picks one
            onClick={() => setOpen((v) => !v)}
            data-testid="next-folder"
          >
            <Icon name="folder" />
            <span className="ss-chip-n">{name}</span>
            <ChevronDown />
          </button>
          <Popover open={open} onClose={close} side="bottom" align="left" width={280} label={t("sessions.folder")} className="ss-dpop">
            <div data-testid="next-folder-menu">
              {choices.recent.length > 0 && <div className="ss-h">{t("sessions.recent")}</div>}
              {choices.recent.map((cwd) => row(cwd, label(cwd), "next-recent"))}
              {choices.recent.length > 0 && <div className="ss-sep" />}
              <button
                type="button"
                className="ss-item"
                onClick={() => {
                  setOpen(false);
                  onChoose();
                }}
                data-testid="next-choose"
              >
                <span className="ss-ic" aria-hidden="true">
                  <Icon name="search" />
                </span>
                <span className="ss-n">{t("sessions.choose")}</span>
              </button>
              {choices.home && row(choices.home, t("sessions.home"), "next-home", false)}
            </div>
          </Popover>
        </span>
        {(simple || c.machine) && (
          <span className="ss-chip ro next-machine" data-testid="next-machine">
            <Icon name="monitor" />
            <span className="ss-chip-n">{machine}</span>
          </span>
        )}
        {!simple && c.folder && c.branch !== null && (
          <span className="ss-chip ro next-branch" title={branchTip} data-testid="next-branch" data-branch={c.branch}>
            <Icon name="git-branch" />
            <span className="ss-chip-n">{c.branch ? t("nextstep.branch", { branch: c.branch }) : t("nextstep.noBranch")}</span>
          </span>
        )}
      </div>
      {c.unavailable && <NextLocationUnavailable kind={c.unavailableKind} machine={machine} onChoose={onChoose} />}
      {simple && !c.unavailable && c.folder && (
        <p className="next-loc-details" data-testid="next-location-details">
          {isScratch ? t("sessions.simpleScratchExplain", { machine }) : t("sessions.simpleFolderExplain", { folder: name, machine })}
        </p>
      )}
    </div>
  );
}

// ---- reading the stores ----------------------------------------------------------------------------------------------

/** The branch `folder` is on, as the shell reads it (`branch`, what a lane is made from): null while it is read or when the shell
 *  could not say, "" for a folder that is not a repository. Read again when the window comes back, since the person may have
 *  switched branches in a terminal meanwhile. */
function useBranch(folder: string): string | null {
  const [read, setRead] = useState<{ folder: string; branch: string | null } | null>(null);
  useEffect(() => {
    if (!folder) return;
    let live = true;
    const get = () =>
      void getHost()
        .branch(folder)
        .then(
          (branch) => live && setRead({ folder, branch: typeof branch === "string" ? branch : null }),
          () => live && setRead({ folder, branch: null }),
        );
    get();
    window.addEventListener("focus", get);
    return () => {
      live = false;
      window.removeEventListener("focus", get);
    };
  }, [folder]);
  return read && read.folder === folder ? read.branch : null;
}

const emptyNow = () => !getDraft(NEXT_BOX).trim();

/** The chips the person set in the box: the folder chosen, for the project the page showed (`root`), and the agent picked. */
export interface KeptChips {
  root: string;
  folder: string | null;
  agent: AgentId | null;
}

/** The chips of the box last drawn. The box is drawn anew under each view of the Code room, and when the page opens again, and its
 *  unsent words are kept (app/drafts.ts): words kept without the folder and agent they were written for would start a lane where the
 *  person did not choose (CodeRabbit on #476). */
const keptChips: KeptChips = { root: "", folder: null, agent: null };

/** The chips a box drawn now starts with: with unsent words, the ones kept with them, the folder only while the page shows the project
 *  it was chosen for; with none, the page's project and the preferred agent, as a new box always has. */
export function chipsAtStart(kept: KeptChips, root: string, words: boolean): { folder: string | null; agent: AgentId | null } {
  if (!words) return { folder: null, agent: null };
  return { folder: kept.root === root ? kept.folder : null, agent: kept.agent };
}

/** The box on the Code page. `root` is the project the page shows ("" with none yet): the folder chip starts on it, else where a New
 *  session would (the last folder used, else home). `simple` draws it for the Simple view (item 328): no path and no branch, and while
 *  `nothing` is being built the flow's empty room over it with the owner's three starters, else the box's own question alone. What Send
 *  does is the same in both views. `focus`: whether the box takes the focus as it is drawn, as it always has; the Simple view's box under
 *  cards does not, since the room opens on the cards and a focused box would scroll them out of sight. */
export function NextStep({ root, simple = false, nothing = false, focus = true }: { root: string; simple?: boolean; nothing?: boolean; focus?: boolean }) {
  const ss = useSessions();
  const accounts = useAccounts();
  const goneFolders = useGoneFolders();
  const workspace = useStore().shops.current ?? "";
  useEffect(() => {
    if (ss.agents === null) void getSessions().loadAgents();
  }, [ss.agents]);
  // the folder the person chose in the chip, until the page shows another project, and the agent picked: both come back with unsent words
  const [start] = useState(() => chipsAtStart(keptChips, root, !emptyNow()));
  const [chosen, setChosen] = useState<string | null>(start.folder);
  const [pickFailed, setPickFailed] = useState(false);
  // Generation counter for async folder picks so unmount or workspace switch drops any late answer.
  const pickGen = useRef(0);
  useEffect(() => {
    pickGen.current += 1;
    setPickFailed(false);
    return () => {
      pickGen.current += 1;
    };
  }, [workspace]);
  const shownRoot = useRef(root);
  useEffect(() => {
    if (shownRoot.current === root) return;
    shownRoot.current = root;
    setChosen(null);
    setPickFailed(false);
  }, [root]);
  const folder = chosen ?? (root || draftFolder(ss.recent, ss.scratch));
  const [picked, setPicked] = useState<AgentId | null>(start.agent);
  useEffect(() => {
    keptChips.root = root;
    keptChips.folder = chosen;
    keptChips.agent = picked;
  }, [root, chosen, picked]);
  const offered = nextAgents(ss.agents, ss.recent);
  const preferred = useCodePreferences();
  const agent = nextAgent(offered, picked ?? preferred.agent, ss.recent, ss.agents);
  const project = useKitProject(folder);
  const branch = useBranch(folder);
  // the box is made again when a suggestion fills it, since it reads its draft as it mounts
  const [seed, setSeed] = useState(0);
  const empty = useSyncExternalStore(onDraftChange, emptyNow, emptyNow);
  useEffect(() => {
    if (seed) document.querySelector<HTMLTextAreaElement>('[data-testid="next-step"] [data-testid="composer"]')?.focus();
  }, [seed]);
  const word = agent ? agentLabel(agent, ss.agents) : "";
  const account = agent ? sessionAccountSuffix(accounts.groups, agent) : "";
  const bot: Bot = { name: NEXT_BOX, display_name: word || t("nextstep.kit"), is_default: false, model: "", provider: "", description: "", status: "online", running: false };
  const loading = ss.agents === null;
  const machine = t("sessions.machineThis");
  const folderGone = !!folder && goneFolders.includes(pathKey(folder));
  const locationMissing = !loading && !folder;
  const unavailable = pickFailed || folderGone || locationMissing;
  const unavailableKind = pickFailed ? "failed" : folderGone ? "gone" : locationMissing ? "missing" : null;
  const ready = !loading && !!agent && !!folder && !folderGone;
  const chips: NextChips | null = agent
    ? {
        folder,
        home: ss.home,
        branch,
        remote: !!folder && worktreeSettings(folder).remote,
        agent,
        agentWord: word,
        level: nextLevel(agent, project.level),
        kitLevel: project.level,
        scratch: ss.scratch,
        machine,
        unavailable,
        unavailableKind,
      }
    : null;
  const chooseFolder = async () => {
    const mine = ++pickGen.current;
    setPickFailed(false);
    try {
      const got = await getSessions().pickFolder(folder || ss.home || "");
      if (pickGen.current !== mine) return;
      if (got) setChosen(got);
    } catch {
      if (pickGen.current === mine) setPickFailed(true);
    }
  };
  const offlineText = loading
    ? t("sessions.findingHome")
    : folderGone
      ? t("sessions.locationUnavailable", { machine })
      : !folder
        ? t("sessions.locationMissing", { machine })
        : t("ss.way.chatNone");
  const box = (
    <Composer
      key={`${NEXT_BOX}:${seed}`}
      bot={bot}
      autoFocus={focus}
      running={false}
      offline={!ready}
      offlineText={offlineText}
      onSend={(text) => {
        // the lane's chat opens in front at once, so the box goes before it could save its emptied text: the draft is cleared here
        if (ready && agent && startNextLane(getSessions(), { agent, folder, text, account })) setDraft(NEXT_BOX, "");
      }}
      onStop={() => undefined}
      steers={false}
      rows
      tools={
        chips ? (
          <NextToolsView
            c={chips}
            agents={offered.map((a) => ({ id: a.id, label: agentLabel(a.id, ss.agents), account: sessionAccountSuffix(accounts.groups, a.id), signedOut: agentSignedOut(accounts, a.id) }))}
            onAgent={setPicked}
            onKitLevel={(l) => updateKitProjects((x) => setLevel(x, folder, l))}
          />
        ) : undefined
      }
      foot={
        chips ? (
          <NextFootView
            c={chips}
            recent={ss.recent}
            onFolder={(cwd) => {
              setPickFailed(false);
              setChosen(cwd);
            }}
            onChoose={() => void chooseFolder()}
            simple={simple}
          />
        ) : undefined
      }
    />
  );
  const fill = (text: string) => fillNext(text, () => setSeed((n) => n + 1));
  return simple ? (
    <NextStepView box={box} empty={empty && ready} onFill={fill} head={simpleHead(nothing)} suggestions={nothing ? OWNER_STARTERS : []} suggestLabel="room.starters" />
  ) : (
    <NextStepView box={box} empty={empty && ready} onFill={fill} />
  );
}
