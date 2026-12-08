// Kit on the Code page, for one project at a time (the canvas's StatesCodeDev board, "What Kit may do" and
// "Secrets"): how much Kit does alone, with the level's own line and "Going live always asks, at every level"; a key
// typed into a session's changes; what was stopped outside the project, with Allow this folder; and what the
// developer kept with "Always allow in this project" and the folders Kit may read, each of which can be taken back.
// The project is a folder the Code page lists (a session's or an added one). `KitPanelView` takes everything it shows
// as props and uses no hooks, so a test can draw it; `KitPanel` reads the stores.
//
// Two views (item 251, `docs/code-editor.md`, "The owner's view of Kit's work"; row 251e). The developer's is everything above and
// the Lanes band's machinery. The owner's, the Code room's Simple view since item 328 (docs/design/redesign/flows/code.md), is the
// project's lanes as cards (OwnerWork.tsx), the box that asks "What should Kit build?" under them, then the dial with "Going live
// always asks, at every level". The view changes what is drawn and never what may be done or who decides: a key found in a change,
// what Kit was stopped from touching and what the person allowed it stay in both, since each is Kit's permission and a record of an
// ask, and the Settings switches that work in the background (Automatically pull, removing the folders of merged lanes) keep working in
// both.
import "./kit.css";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { KIT_LEVELS, type KitLevel } from "@manut/member-grants";
import { t } from "../i18n";
import { addedFolders, folderGroups, pathKey, useFolderPrefs } from "../sessions/folders";
import { getSessions, useSessions } from "../sessions/sessions";
import { askKit, fixAsk } from "./askKit";
import type { SessionRec } from "../sessions/agents";
import { getStore } from "../state/store";
import { useNow } from "../elsewhere/useNow";
import { RunningPanel } from "../running/RunningPanel";
import { ruleText, type Rule } from "./command";
import { BringBack } from "./BringBack";
import { projectName, sessionsWithKeys, useKeysVersion } from "./kitAsks";
import { MoveOut } from "./MoveOut";
import { showPull } from "../tasks/state";
import { useRowMarks } from "../sidebar/rows";
import { MachineRows } from "../machines/MachineRows";
import { laneBase, laneNoteBase, laneOrder, LanesView, openLane, useLaneRows, useLaneSettle, type LaneRow, type LanesProps } from "./Lanes";
import { openNewSessionMenu } from "../sessions/newMenu";
import { usePlace } from "../palette/places";
import { getHost } from "../sessions/host";
import { openFolderInEditor } from "./editor";
import { KeptLanes, useLaneProjects } from "./KeptLanes";
import { LaneFolderRemove } from "./LaneFolderRemove";
import { setLaneView, useLaneView, type LaneView } from "./laneView";
import { LaneSync } from "./LaneSync";
import { MainMoved } from "./MainMoved";
import { AutoPull } from "./AutoPull";
import { LaneReview } from "./Review";
import { PreviewSample } from "./PreviewSample";
import { ProjectIconView, useProjectIcon } from "./ProjectIcon";
import { allowFolder, dropRule, mayAllow, removeFolder, setLevel, updateKitProjects, useKitProject, type KitProject } from "./project";
import { KeyCaps } from "../ui/KeyCaps";
import { useKeyShown, withKey, type KeyShown } from "../app/keyHints";
import { setCodeProject, shownProject, useCodeProject } from "./codeProject";
import { NextStep } from "./NextStep";
import { useCodeView, type CodeView } from "./codeView";
import { OwnerWorkView, useCardNews } from "./OwnerWork";
import { RoomLoading } from "./roomStates";
import { folderLabels } from "./folderLabels";

/** A session of this project whose changes hold a key. */
interface KeyNote {
  session: string;
  files: string[];
  /** The session's own folder (a lane's, or the project's), where Move it out finds each file. */
  folder?: string;
}

export interface KitPanelProps {
  root: string;
  /** Every project the page lists, for the picker (one: no picker). */
  projects: string[];
  project: KitProject;
  keys: KeyNote[];
  home: string | null;
  /** The project's lanes (Lanes.tsx): none draws no Lanes band. */
  lanes?: LaneRow[];
  /** The time now (ms), for the time each working lane's turn has run. */
  now?: number;
  onOpenLane?: (id: string) => void;
  /** New lane in the Lanes band (KitPanel fills it: the + menu's Chat with Kit for this project). Without it the band has no link. */
  onNewLane?: () => void;
  /** The key of the + menu New lane opens (item 167d), as the person set it: KeyCaps beside the link while the project has no lane. */
  newKey?: KeyShown | null;
  /** The lane whose Bring it back is open, the link on its line that opens it, and what a lane's row shows under its line
   *  (KitPanel fills these: the panel under a Reverted lane reads the stores). */
  /** The pull request on a lane's row was pressed: Tasks opens on it (tasks/state.ts `showPull`). */
  onOpenPull?: LanesProps["onPull"];
  /** Ask Kit to fix a lane's failing checks (item 252). */
  onFixLane?: LanesProps["onFix"];
  laneBack?: Pick<LanesProps, "root" | "backOpen" | "onBack" | "below" | "marks" | "away" | "onAway" | "jobOpen" | "onJob" | "onJobView" | "detailsOpen" | "onDetails">;
  onProject: (root: string) => void;
  onLevel: (level: KitLevel) => void;
  onAllow: (folder: string) => void;
  onDropRule: (rule: Rule) => void;
  onDropFolder: (folder: string) => void;
  onOpenSession: (id: string) => void;
  /** Move it out for one file of a key note (item 293b; KitPanel fills it: MoveOut.tsx). Without it the note has only See the change. */
  moveOut?: (folder: string, file: string) => ReactNode;
  /** What the project's own state adds under the keys: a preview on a sample, the main branch moving (KitPanel fills it). */
  children?: ReactNode;
  /** The lanes' folders kept on this computer, under the lanes (KitPanel fills it: KeptLanes.tsx). */
  kept?: ReactNode;
  laneView?: LaneView;
  onLaneView?: (view: LaneView) => void;
  /** The project's own icon (item 100b, ProjectIcon.tsx), shown before its name when its folder keeps one. */
  icon?: string | null;
  /** The next step under the Lanes band while the project has nothing in it yet (item 167g; KitPanel fills it: NextStep.tsx). In the
   *  owner's view it is the box under the cards, whether or not the project has lanes, or the room's loading cards while it waits. */
  next?: ReactNode;
  /** The view the panel is drawn in (item 251e). The owner's draws the lanes as cards, the box and the dial, and leaves the Lanes band,
   *  the Board, the kept folders and the project's notes (a pull, a preview, the main branch moving) to the developer's. Missing is the
   *  developer's, which is how every draw was before the view existed. */
  view?: CodeView;
  /** What a screen reader is told of the last card that turned into one that wants the person (OwnerWork.tsx `useCardNews`). */
  news?: string;
}

/** A folder as the developer reads it: `~` for the home folder. */
const tilde = (path: string, home: string | null) => (home && (path === home || path.startsWith(`${home}/`)) ? `~${path.slice(home.length)}` : path);

export function KitPanelView(p: KitPanelProps) {
  const { root, project, home } = p;
  const name = projectName(root);
  const projectLabels = folderLabels(p.projects);
  const owner = p.view === "owner";
  return (
    <section className="kitp" aria-labelledby="kit-dial-title" data-testid="kit-panel" data-view={owner ? "owner" : "developer"}>
      {owner ? (
        <>
          {/* what is being built comes first, as the room opens on it (item 328), and the box that starts something new under it */}
          <OwnerWorkView rows={p.lanes ?? []} marks={p.laneBack?.marks} now={p.now ?? 0} onOpen={p.onOpenLane ?? (() => undefined)} news={p.news ?? ""} />
          {p.next}
        </>
      ) : (
        <>
          {/* the project's lanes come first, as the canvas's Code board draws them: the work, then how much Kit does alone */}
          <LanesView rows={p.lanes ?? []} now={p.now ?? 0} onOpen={p.onOpenLane ?? (() => undefined)} onPull={p.onOpenPull} onFix={p.onFixLane} onNew={p.onNewLane} newKey={p.newKey} {...p.laneBack} view={p.laneView} onView={p.onLaneView} removed={p.laneView === "board" ? p.kept : undefined} machines={<MachineRows variant="band" />} />
          {/* with no lane yet the page offers the next step where the lanes will be (item 167g), never in place of a lane */}
          {(p.lanes ?? []).length === 0 && p.next}
          {p.laneView !== "board" && p.kept}
        </>
      )}
      <div className="band">
        <span id="kit-dial-title">{t("kit.dial")}</span>
        <span className="kit-proj">
          <ProjectIconView icon={p.icon ?? null} />
          {p.projects.length > 1 ? (
            <select aria-label={t("kit.project")} value={root} onChange={(e) => p.onProject(e.currentTarget.value)} data-testid="kit-project">
              {/* two projects of one name are told apart by the folder each is in: the picker shows no path in either view */}
              {p.projects.map((r) => (
                <option key={r} value={r}>
                  {projectLabels.get(r) ?? projectName(r)}
                </option>
              ))}
            </select>
          ) : owner ? (
            // the project by its name alone: the Simple view never shows a path, not even on hover (item 328)
            <span data-testid="kit-project-name">{name}</span>
          ) : (
            <span className="mono" title={root} data-testid="kit-project-name">
              {name}
            </span>
          )}
        </span>
      </div>
      <div className="dial" role="group" aria-label={t("kit.dial")} data-testid="kit-dial">
        {KIT_LEVELS.map((l) => (
          <button key={l} type="button" aria-pressed={project.level === l} onClick={() => p.onLevel(l)} data-testid={`kit-level-${l}`}>
            {t(`kit.level.${l}`)}
          </button>
        ))}
      </div>
      <p className="lv" aria-live="polite" data-testid="kit-line">
        {t(`kit.line.${project.level}`)}
      </p>
      <p className="mut">{t("kit.live")}</p>

      {p.keys.map((k) => (
        <div key={k.session} className="banner warn" role="status" data-testid="kit-key">
          <span className="grow">{k.files.length === 1 ? t("kit.keyFound", { file: k.files[0] }) : t("kit.keyFoundMany", { n: k.files.length })}</span>
          <button type="button" className="lk" onClick={() => p.onOpenSession(k.session)}>
            {t("kit.seeChange")}
          </button>
          {/* each file's key can be moved into this Mac's keychain by the shell, so Kit never reads it (item 293b) */}
          {p.moveOut && k.folder && k.files.map((f) => <div key={f}>{p.moveOut!(k.folder!, f)}</div>)}
        </div>
      ))}

      {/* the project's own notes (a pull, a preview on a sample, the main branch moving) are the developer's */}
      {!owner && p.children}

      {project.blocked.length > 0 && (
        <>
          <div className="band">
            <span>{t("kit.blockedTitle")}</span>
          </div>
          {project.blocked.map((b) => (
            <div key={b.path} data-testid="kit-blocked">
              <div className="rowl">
                <span className="tag">{t("kit.blocked")}</span>
                <span className="grow">{t(b.lane ? `kit.blocked.lane.${b.what}` : `kit.blocked.${b.what}`, { project: name })}</span>
              </div>
              <div className="rowl">
                <span className="mono grow">{b.path}</span>
                {mayAllow(b.folder, root) && (
                  <button type="button" className="lk" onClick={() => p.onAllow(b.folder)} title={tilde(b.folder, home)} data-testid="kit-allow-folder">
                    {t("kit.allowFolder")}
                  </button>
                )}
              </div>
            </div>
          ))}
        </>
      )}

      {project.rules.length > 0 && (
        <>
          <div className="band">
            <span>{t("kit.rulesTitle")}</span>
          </div>
          {project.rules.map((r) => (
            <div key={ruleText(r)} className="rowl" data-testid="kit-rule">
              <span className="mono grow">{ruleText(r)}</span>
              <button type="button" className="lk" onClick={() => p.onDropRule(r)}>
                {t("kit.takeBack")}
              </button>
            </div>
          ))}
        </>
      )}

      {project.folders.length > 0 && (
        <>
          <div className="band">
            <span>{t("kit.foldersTitle")}</span>
          </div>
          {project.folders.map((f) => (
            <div key={f} className="rowl" data-testid="kit-folder">
              <span className="mono grow" title={f}>
                {tilde(f, home)}
              </span>
              <button type="button" className="lk" onClick={() => p.onDropFolder(f)}>
                {t("kit.takeBack")}
              </button>
            </div>
          ))}
        </>
      )}
    </section>
  );
}

/** Whether every session of project `root` works in a lane's folder of its own (and there is one): Kit then works nowhere in the
 *  developer's folder, so the note under the dial, which reads that folder, stands down. */
export function onlyInOwnFolders(list: readonly Pick<SessionRec, "cwd" | "status" | "lane">[], root: string): boolean {
  const here = list.filter((r) => r.status !== "draft" && pathKey(r.cwd) === pathKey(root));
  return here.length > 0 && here.every((r) => !!r.lane?.dir);
}

/** Whether the Code page offers the next step for project `root` (item 167g): the project has nothing in it yet, no lane and no
 *  other session (a terminal, a chat; a draft is not one), so the box never pushes work the person has open out of view. */
export function offersNextStep(list: readonly Pick<SessionRec, "cwd" | "status">[], root: string): boolean {
  return !list.some((r) => r.status !== "draft" && pathKey(r.cwd) === pathKey(root));
}

/** The projects the Code page lists: the folders sessions run in, newest first, then the folders the person added, then the
 *  folders lanes were made from whose folders are kept (`lanes`), so a kept folder is never out of sight. */
export function codeProjects(cwds: readonly string[], added: readonly string[], lanes: readonly string[] = []): string[] {
  const groups = folderGroups(cwds.map((cwd) => ({ cwd }))).map((g) => g.cwd);
  return [...new Set([...groups, ...added.map(pathKey), ...lanes.map(pathKey)])].filter(Boolean);
}

/** What a lane's row shows under its line: Bring it back's panel, while the person has it open and the lane can still bring its
 *  files back, then how far its branch is from its remote (item 146), then the note that the branch it was made from changed the
 *  files it changed (read in the lane's own folder for its own base, while that folder is on its branch), then Put up for review for
 *  a lane with a folder and a branch of its own. */
function LaneBelow({ root, row, board, backOpen, onCloseBack }: { root: string; row: LaneRow; board: boolean; backOpen: boolean; onCloseBack: () => void }) {
  // a lane that can no longer bring its files back (a turn began, or they were brought back) shuts its panel for good
  useEffect(() => {
    if (backOpen && !row.canBringBack) onCloseBack();
  }, [backOpen, row.canBringBack, onCloseBack]);
  // a helper lane's work goes back to its lead by landing (item 102i), never by merging its lead's branch into it or by a pull request
  // of its own (docs/several-agents.md, "What it does not do"): it offers neither main-moved's merge nor Put up for review
  const own = row.helper ? null : laneBase(row);
  // the note also reads a lane whose folder Kit switched to another branch, from the lane's own commits
  const note = row.helper ? null : laneNoteBase(row);
  return (
    <>
      {backOpen && row.canBringBack ? <BringBack id={row.id} onClose={onCloseBack} /> : null}
      {own && row.worktree && <LaneSync worktree={row.worktree} mark={`${row.status}:${row.lastAt ?? 0}`} />}
      {/* the list's row holds these three itself, in its menu (item 353, LaneRowLine.tsx); the Board's card still draws them */}
      {board && note && <MainMoved root={root} {...(row.dir ? { dir: row.dir } : {})} base={note.base} branch={note.branch} lane={row.id} />}
      {board && own && row.worktree && <LaneReview root={root} worktree={row.worktree} branch={own.branch} title={row.title} />}
      {board && own && row.worktree && <LaneFolderRemove worktree={row.worktree} status={row.status} />}
    </>
  );
}

/** The Lanes band with no project yet: New lane, which opens the + menu on its Chat with Kit, over the next step (`children`, the
 *  box of item 167g, NextStep.tsx), which says what a lane is and starts one by that same menu's path. */
export function LanesEmpty({ onNew, children }: { onNew: () => void; children?: ReactNode }) {
  // the + menu's key, beside the link that opens the same menu (item 167d), as the person set it
  const key = useKeyShown("new-session");
  return (
    <section className="lanes-empty" aria-labelledby="lanes-empty-h" data-testid="lanes-empty">
      <div className="band" data-testid="lanes-band">
        <span id="lanes-empty-h">{t("lane.title")}</span>
        <span className="lk-w">
          {key && <KeyCaps shown={key} />}
          <button type="button" className="lk" onClick={onNew} title={withKey(t("lane.newTip"), key)} data-testid="lane-new">
            {t("lane.new")}
          </button>
        </span>
      </div>
      <MachineRows variant="band" />
      {children}
    </section>
  );
}

/** The owner's page with no project yet (item 251e): the box that asks what Kit should build under the flow's empty room (item 328), or
 *  the room's loading cards while the box waits, and nothing around it. The developer's has
 *  the Lanes band with its New lane over the same box (`LanesEmpty`); an owner has no band, since the box starts a lane by that same
 *  menu's path. */
export function OwnerEmpty({ children }: { children?: ReactNode }) {
  return (
    <div className="owner-empty" data-testid="owner-empty" data-view="owner">
      {children}
    </div>
  );
}

export function KitPanel({ onJobView }: { onJobView?: (job: string) => void } = {}) {
  // the view is read before anything else here can return, so a switch of it redraws this at once and never reorders the hooks
  const view = useCodeView();
  const owner = view === "owner";
  const laneView = useLaneView();
  const newKey = useKeyShown("new-session");
  const ss = useSessions();
  const prefs = useFolderPrefs();
  useKeysVersion();
  const lanesMadeIn = useLaneProjects();
  const projects = codeProjects(
    ss.list.map((r) => r.cwd).filter(Boolean),
    addedFolders(prefs),
    lanesMadeIn,
  );
  // the project picked here, kept where the side menu reads it too: its lanes are listed there first (item 167a)
  const picked = useCodeProject();
  const root = shownProject(projects, picked);
  const project = useKitProject(root);
  const icon = useProjectIcon(getHost(), root);
  const [awayOpen, setAwayOpen] = useState(false);
  const lanes = useLaneRows(root, laneView === "board" || awayOpen);
  // a lane whose pull request merged, or that has been quiet, settles by itself (item 94)
  useLaneSettle(lanes);
  // The command palette offers New lane while a project is open here, and presses this very link's function.
  const laneAction = useMemo(() => (root ? { newLane: () => openNewSessionMenu({ chat: true, folder: root }) } : null), [root]);
  usePlace("lane", laneAction);
  // The palette's Open the project in <editor>: the developer's own folder of the open project, never a lane's. A failure is said
  // on this page, in the app's own words, since the palette has closed.
  const [editorWhy, setEditorWhy] = useState("");
  const editorAction = useMemo(
    () =>
      root
        ? {
            open: () => {
              setEditorWhy("");
              void openFolderInEditor(getHost(), root).catch((e: unknown) => setEditorWhy(e instanceof Error ? e.message : ""));
            },
            folder: root,
          }
        : null,
    [root],
  );
  usePlace("editorProject", editorAction);
  useEffect(() => {
    if (!editorWhy) return;
    const id = window.setTimeout(() => setEditorWhy(""), 8000);
    return () => window.clearTimeout(id);
  }, [editorWhy]);
  // the lane whose Bring it back panel is open: one at a time
  const [backFor, setBackFor] = useState<string | null>(null);
  const closeBack = useCallback(() => setBackFor(null), []);
  // what the person did to each lane (pinned, snoozed, done for now, archived), and whether the snoozed and archived ones are open
  const rowMarks = useRowMarks();
  // the jobs (Ask several agents, item 102a) whose lanes are listed under their row
  const [jobsOpen, setJobsOpen] = useState<string[]>([]);
  // the lanes whose details are shown under their row (item 353): this page's choice, kept apart from the lanes themselves
  const [detailsFor, setDetailsFor] = useState<string[]>([]);
  // the time a turn has run moves while one does
  const now = useNow(lanes.some((l) => l.status === "working"), 1_000);
  // what a screen reader is told when a card turns into one that wants the person, followed in both views so a switch says nothing stale
  const news = useCardNews(lanes, rowMarks, now);
  // The Simple view's empty room is the box under "Nothing is being built", whose starters need to know which coding agents this Mac
  // has; lanes are this Mac's own and are drawn at once. While that is being asked and there is no card to show, the room is two
  // loading cards (item 328), and since the box is not drawn to ask for the agents itself, the room asks.
  const nothing = laneOrder(lanes, rowMarks, now).length === 0;
  const loading = owner && nothing && ss.agents === null;
  useEffect(() => {
    if (loading) void getSessions().loadAgents();
  }, [loading]);
  // No project yet: the canvas's Lanes band with its New lane, over the next step that says what a lane is and starts one (item
  // 167g), so the page opens on Kit's work and never on an empty list of terminals (item 85i, finding 5).
  if (!root)
    return owner ? (
      <OwnerEmpty>{loading ? <RoomLoading /> : <NextStep root="" simple nothing />}</OwnerEmpty>
    ) : (
      <LanesEmpty onNew={() => openNewSessionMenu({ chat: true })}>
        <NextStep root="" />
      </LanesEmpty>
    );
  const keys: KeyNote[] = sessionsWithKeys()
    .map((k) => {
      const session = k.chat.slice("agent:".length);
      const rec = ss.list.find((r) => r.id === session);
      return { session, files: k.files, folder: rec?.lane?.dir || rec?.cwd || undefined, cwd: rec?.cwd ?? "" };
    })
    .filter((k) => pathKey(k.cwd) === root)
    .map(({ cwd: _cwd, ...k }) => k);
  // the owner's box stands under the cards whether the project has lanes or not (items 251e and 328); the developer's only while the
  // project is empty
  let next: ReactNode;
  // with cards over it the box does not take the focus as it is drawn: the room opens on the cards, not scrolled down to the box
  if (owner) next = loading ? <RoomLoading /> : <NextStep root={root} simple nothing={nothing} focus={nothing} />;
  else if (offersNextStep(ss.list, root)) next = <NextStep root={root} />;
  return (
    <>
      {editorWhy && (
        <p className="kit-editor-why" role="alert" data-testid="kit-editor-why">
          {editorWhy}
        </p>
      )}
      <KitPanelView
        root={root}
        projects={projects}
        project={project}
        keys={keys}
        moveOut={(folder, file) => <MoveOut folder={folder} file={file} />}
        home={ss.home}
        lanes={lanes}
        now={now}
        onOpenLane={openLane}
        onNewLane={() => openNewSessionMenu({ chat: true, folder: root })}
        newKey={newKey}
        onFixLane={(row) => {
          // to Kit as a message, to this row's lane: whatever Kit then does arrives as an ask card of its own (code/askKit.ts)
          if (row.pull) void askKit(getSessions(), root, fixAsk(row.pull.number), row.id).then((a) => getStore().actions.openSession(a.session));
        }}
        onOpenPull={(pull) => {
          // the same place Tasks opens a request: its list for that repository, with the request selected
          if (showPull(pull.source, pull.repo, pull.number, root)) getStore().actions.openTasks();
        }}
        laneBack={{
          // the live page gives the lanes the project's folder, so a row reads its main-moved mark and holds its review (item 353)
          root,
          backOpen: backFor,
          onBack: (id) => setBackFor((now) => (now === id ? null : id)),
          below: (row, board) => <LaneBelow root={root} row={row} board={board} backOpen={backFor === row.id} onCloseBack={closeBack} />,
          marks: rowMarks,
          away: awayOpen,
          onAway: () => setAwayOpen((v) => !v),
          jobOpen: jobsOpen,
          onJob: (job) => setJobsOpen((cur) => (cur.includes(job) ? cur.filter((j) => j !== job) : [...cur, job])),
          onJobView,
          detailsOpen: detailsFor,
          onDetails: (id) => setDetailsFor((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id])),
        }}
        onProject={setCodeProject}
        onLevel={(level) => updateKitProjects((x) => setLevel(x, root, level))}
        onAllow={(folder) => updateKitProjects((x) => allowFolder(x, root, folder))}
        onDropRule={(rule) => updateKitProjects((x) => dropRule(x, root, rule))}
        onDropFolder={(folder) => updateKitProjects((x) => removeFolder(x, root, folder))}
        onOpenSession={(id) => getStore().actions.openSession(id)}
        laneView={laneView}
        onLaneView={setLaneView}
        kept={<KeptLanes root={root} board={laneView === "board"} />}
        icon={icon}
        next={next}
        view={view}
        news={news}
      >
        {/* Settings › Source control › Automatically pull: what the last pull of this project's default branch did, or why not */}
        <AutoPull root={root} />
        <PreviewSample root={root} />
        {/* a lane's row carries its own note, read in its own folder. The developer's folder keeps one here while Kit works in it:
            a session with no folder of its own (a terminal, a lane that could not have one), or no session yet; with every
            session in a folder of its own, Kit does not work in the developer's folder and this note has nothing of Kit's to say */}
        <MainMoved root={root} off={onlyInOwnFolders(ss.list, root)} />
      </KitPanelView>
      {owner ? (
        <>
          {/* what the developer's page does for the person without being asked keeps working, drawing nothing: Settings › Source control
              › Automatically pull, and Settings › Worktrees' removal of the folders of lanes whose pull request merged. The panel above
              does not mount the developer's copies of them in this view, so a switch the person turned on never goes quiet with the view. */}
          <AutoPull root={root} quiet />
          <KeptLanes root={root} quiet />
        </>
      ) : (
        /* what keeps running (src/running/) for the project the panel shows, right under it */
        <RunningPanel project={root} />
      )}
    </>
  );
}
