import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { KIT_LEVELS, type KitLevel } from "@manut/member-grants";
import { Banner, Button } from "@manut/ui-kit";
import { t } from "../i18n";
import { getHost } from "../sessions/host";
import { getSessions, useSessions } from "../sessions/sessions";
import { addedFolders, folderGroups, pathKey, useFolderPrefs, useGoneFolders } from "../sessions/folders";
import { listFolder } from "../sessions/SessionsSection";
import { folderName, tildePath } from "../sessions/agents";
import { accountHost } from "../settings/accounts/native";
import { planName } from "../settings/accounts/rules";
import { shownName, statusLine } from "../settings/providers/model";
import { getStore, useStore } from "../state/store";
import { openImport } from "../importPast/offer";
import { canImport } from "../importPast/ImportPast";
import { Row } from "../settings/DevRow";
import { Toggle } from "../pages/kit";
import { Icon } from "../ui/icons";
import { NewProject } from "./NewProject";
import { useKitProject } from "./project";
import { setCodeProject, shownProject, useCodeProject } from "./codeProject";
import {
  advanceCodeVisit,
  chooseCodeAgent,
  chooseCodeLevel,
  chooseCodeProject,
  readVisitProviders,
  useCodePreferences,
  VISIT_STEPS,
  type VisitEntry,
  type VisitProviders,
  type VisitStep,
} from "./codeVisitState";
import { CODE_VIEWS, setCodeView, useCodeView, type CodeView } from "./codeView";
import { folderLabels, isAppScratchFolder, simpleFolderLabel } from "./folderLabels";
import "./kit.css";
import "./firstvisit.css";
import "./codeU8.css";

export type UnavailableLocationKind = "gone" | "missing" | "failed";

interface ChoiceProps {
  step: VisitStep;
  project: string;
  projects: string[];
  agent: string | null;
  providers: VisitProviders | null;
  failed: boolean;
  level: KitLevel;
  view: CodeView;
  canNew: boolean;
  canBring: boolean;
  onProject: (root: string) => void;
  onFolder: () => void;
  onNew: () => void;
  onAgent: (id: string) => void;
  onBring: () => void;
  onLevel: (level: KitLevel) => void;
  onView: (view: CodeView) => void;
  onRetry: () => void;
  entry?: VisitEntry;
  onEntry?: (entry: VisitEntry) => void;
  home?: string | null;
  scratch?: string | null;
  machine?: string;
  simple?: boolean;
  locationUnavailable?: boolean;
  unavailableKind?: UnavailableLocationKind | null;
  pickingFolder?: boolean;
  scopeOpen?: boolean;
  onToggleScope?: () => void;
  children?: ReactNode;
}

const ENTRIES: readonly VisitEntry[] = ["page", "repo"];

function unavailableText(kind: UnavailableLocationKind | null | undefined, machine: string): string {
  if (kind === "failed") return t("codevisit.folderFailed");
  if (kind === "missing") return t("codevisit.locationMissing", { machine });
  return t("codevisit.locationGone", { machine });
}

/** The visit and Settings draw the same controls. Pure and hookless so unit tests can inspect and press controls directly.
 *  Selecting an entry or an agent is only a preference, even when it is signed out. */
export function CodeChoiceView(p: ChoiceProps) {
  const showScope = Boolean(p.scopeOpen);
  const entry: VisitEntry = p.entry ?? "page";
  const machine = p.machine || t("codevisit.machineThis");
  const labels = p.simple ? folderLabels(p.projects) : null;
  const projectLabel = (root: string) => (p.simple ? simpleFolderLabel(root, labels, p.scratch) : folderName(root));
  const destProjectName = p.project
    ? projectLabel(p.project)
    : entry === "page"
      ? t("codevisit.destWorkspace")
      : t("codevisit.destRepoNone");
  const showWorkspaceDetail = entry === "page" && (!p.project || isAppScratchFolder(p.project, p.scratch)) && !p.locationUnavailable;
  const showDevPath = !p.simple && !!p.project && !isAppScratchFolder(p.project, p.scratch);
  const unavailableWhy = unavailableText(p.unavailableKind, machine);

  // Roving radiogroup keyboard navigation so Make a page and Open a repository share one Tab stop.
  const onEntryKey = (e: KeyboardEvent<HTMLButtonElement>, current: VisitEntry) => {
    let next: VisitEntry | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = current === "page" ? "repo" : "page";
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = current === "repo" ? "page" : "repo";
    else if (e.key === "Home") next = "page";
    else if (e.key === "End") next = "repo";
    if (!next) return;
    e.preventDefault();
    p.onEntry?.(next);
    document.querySelector<HTMLButtonElement>(`[data-testid="code-visit-entry-${next}"]`)?.focus();
  };

  return (
    <section className="code-choice kitp" aria-labelledby={`code-choice-${p.step}`} data-testid={`code-choice-${p.step}`}>
      <h2 id={`code-choice-${p.step}`} tabIndex={-1}>{t(p.step === "dial" ? "kit.dial" : `codevisit.${p.step}`)}</h2>
      <p className="mut">{t(`codevisit.${p.step}Hint`)}</p>
      {p.step === "start" && (
        <>
          <div className="code-entry-grid" role="radiogroup" aria-label={t("codevisit.start")} data-testid="code-visit-entry">
            {ENTRIES.map((opt) => {
              const selected = entry === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  tabIndex={selected ? 0 : -1}
                  className="code-entry-card"
                  onClick={() => p.onEntry?.(opt)}
                  onKeyDown={(e) => onEntryKey(e, opt)}
                  data-testid={`code-visit-entry-${opt}`}
                >
                  <Icon name={opt === "page" ? "globe" : "folder"} size={20} className="code-entry-ic" />
                  <b className="code-entry-title">{t(opt === "page" ? "codevisit.entryPage" : "codevisit.entryRepo")}</b>
                  <span className="code-entry-hint">{t(opt === "page" ? "codevisit.entryPageHint" : "codevisit.entryRepoHint")}</span>
                </button>
              );
            })}
          </div>
          <div className="code-dest" data-testid="code-visit-destination">
            <h3 className="code-dest-h">{t("codevisit.destHeading")}</h3>
            <dl className="code-dest-dl">
              <div>
                <dt>{t("codevisit.destCreateLabel")}</dt>
                <dd data-testid="code-visit-will-create">
                  {entry === "page"
                    ? t("codevisit.destCreatePage", { project: destProjectName })
                    : p.project
                      ? t("codevisit.destCreateRepo", { project: destProjectName })
                      : t("codevisit.destCreateRepoNone")}
                </dd>
              </div>
              <div>
                <dt>{t("codevisit.destProjectLabel")}</dt>
                <dd data-testid="code-visit-dest-project">
                  <span>{destProjectName}</span>
                  {showDevPath && <span className="mono code-dest-path">{tildePath(p.project, p.home ?? null)}</span>}
                  {showWorkspaceDetail && <span className="mut code-dest-sub">{t("codevisit.destWorkspaceDetail", { machine })}</span>}
                </dd>
              </div>
              <div>
                <dt>{t("codevisit.destMachineLabel")}</dt>
                <dd data-testid="code-visit-machine">{machine}</dd>
              </div>
            </dl>
            {p.locationUnavailable && (
              <Banner
                tone="warn"
                testId="code-visit-location-unavailable"
                say={unavailableWhy}
                action={
                  <Button busy={p.pickingFolder} onClick={p.onFolder} testId="code-visit-change-location">
                    {t("codevisit.changeLocation")}
                  </Button>
                }
              >
                {unavailableWhy}
              </Banner>
            )}
            {entry === "repo" && p.projects.length > 0 && (
              <select
                aria-label={t("kit.project")}
                value={p.project}
                onChange={(e) => p.onProject(e.currentTarget.value)}
                data-testid="code-visit-start-project"
              >
                {p.projects.map((root) => (
                  <option key={root} value={root}>
                    {projectLabel(root)}
                  </option>
                ))}
              </select>
            )}
            <div className="code-choice-actions">
              {!p.locationUnavailable && (
                <Button busy={p.pickingFolder} onClick={p.onFolder} testId="code-visit-folder">
                  {p.project ? t("codevisit.changeLocation") : t("codevisit.addFolder")}
                </Button>
              )}
              {p.canNew && entry === "repo" && (
                <Button onClick={p.onNew} testId="code-visit-new">
                  {t("proj.new")}
                </Button>
              )}
            </div>
            {p.children}
          </div>
          <div className="code-perm" data-testid="code-visit-permissions">
            <p className="code-perm-summary">{t("codevisit.permissionsSummary")}</p>
            <button
              type="button"
              className="lk code-scope-toggle"
              aria-expanded={showScope}
              aria-controls="code-visit-scope-details"
              onClick={() => p.onToggleScope?.()}
              data-testid="code-visit-scope-toggle"
            >
              {t("codevisit.scopeToggle")}
            </button>
            {showScope && (
              <div id="code-visit-scope-details" className="code-scope-details" data-testid="code-visit-scope-details">
                <p>{t("codevisit.scopeBody", { machine })}</p>
                <p>{t("codevisit.askBody")}</p>
              </div>
            )}
          </div>
        </>
      )}
      {p.step === "project" && (
        <>
          {p.projects.length > 0 && (
            <select aria-label={t("kit.project")} value={p.project} onChange={(e) => p.onProject(e.currentTarget.value)} data-testid="code-visit-project">
              {p.projects.map((root) => (
                <option key={root} value={root}>
                  {projectLabel(root)}
                </option>
              ))}
            </select>
          )}
          {p.locationUnavailable && (
            <Banner
              tone="warn"
              testId="code-visit-location-unavailable"
              say={unavailableWhy}
              action={
                <Button busy={p.pickingFolder} onClick={p.onFolder} testId="code-visit-change-location">
                  {t("codevisit.changeLocation")}
                </Button>
              }
            >
              {unavailableWhy}
            </Banner>
          )}
          <div className="code-choice-actions">
            <Button busy={p.pickingFolder} onClick={p.onFolder} testId="code-visit-folder">
              {t("codevisit.addFolder")}
            </Button>
            {p.canNew && (
              <Button onClick={p.onNew} testId="code-visit-new">
                {t("proj.new")}
              </Button>
            )}
          </div>
          {p.children}
        </>
      )}
      {p.step === "agent" && (
        <>
          {!p.providers && !p.failed && <p role="status">{t("ss.lookingAgents")}</p>}
          {p.failed && (
            <p role="status">
              {t("codevisit.loadFailed")}{" "}
              <button type="button" className="lk" onClick={p.onRetry}>
                {t("codevisit.retry")}
              </button>
            </p>
          )}
          {p.providers?.views.length === 0 && <p>{t("codevisit.noAgents")}</p>}
          <div className="code-choice-agents" role="group" aria-label={t("codevisit.agent")}>
            {p.providers?.views.map((v) => (
              <button key={v.id} type="button" aria-pressed={p.agent === v.id} onClick={() => p.onAgent(v.id)} data-testid={`code-visit-agent-${v.id}`}>
                <b className="prov-n">{shownName(v)}</b>
                <span>{statusLine(v, p.providers?.signins[v.id], planName).text}</span>
              </button>
            ))}
          </div>
          {p.canBring && (
            <Button onClick={p.onBring} testId="code-visit-bring">
              {t("codevisit.bring")}
            </Button>
          )}
        </>
      )}
      {p.step === "dial" && (
        <>
          {p.project && <p className="mono">{projectLabel(p.project)}</p>}
          <div className="dial" role="group" aria-label={t("kit.dial")}>
            {KIT_LEVELS.map((level) => (
              <button key={level} type="button" aria-pressed={p.level === level} disabled={!p.project} onClick={() => p.onLevel(level)} data-testid={`code-visit-level-${level}`}>
                {t(`kit.level.${level}`)}
              </button>
            ))}
          </div>
          <p className="lv" aria-live="polite">
            {t(`kit.line.${p.level}`)}
          </p>
          <p className="mut">{t("kit.live")}</p>
          {!p.project && <p className="mut">{t("codevisit.needsProject")}</p>}
        </>
      )}
      {p.step === "view" && (
        <div className="dial" role="group" aria-label={t("codevisit.view")}>
          {CODE_VIEWS.map((view) => (
            <button key={view} type="button" aria-pressed={p.view === view} onClick={() => p.onView(view)} data-testid={`code-visit-view-${view}`}>
              {t(view === "owner" ? "codevisit.viewOwner" : "codevisit.viewDeveloper")}
            </button>
          ))}
        </div>
      )}
      <p className="mut">{t("codevisit.later")}</p>
    </section>
  );
}

/** The row of Settings › Under the hood › Code: off for the owner's view, on for the developer's. A plain function, so that a test can
 *  press its switch, and the one place the search index's line for it (`settings/search/entries.ts`) is drawn. */
export function ShowCodeRow({ view, onView }: { view: CodeView; onView: (view: CodeView) => void }) {
  return (
    <div className="st-grp" data-testid="code-view-group">
      <Row title={t("codevisit.showCode")} hint={t("codevisit.showCodeHint")} testId="code-view-row">
        <Toggle on={view === "developer"} label={t("codevisit.showCode")} onChange={(on) => onView(on ? "developer" : "owner")} testId="code-view-toggle" />
      </Row>
    </div>
  );
}

/** The cards Settings draws as they are. The start choice card belongs only to the first visit, and the view choice is drawn in
 *  Settings as the "Show the code" switch row (item 251a), never as a card beside it. */
const SETTINGS_CARDS: readonly VisitStep[] = VISIT_STEPS.filter((step) => step !== "start" && step !== "view");

/** Settings uses the three preference cards and the row "Show the code", without the visit's Next and Skip. It cannot reopen or reset
 *  the once-only visit. The view is read first, at the first draw of either, so that a person who is new to Code is decided as an owner
 *  before the project, the agent or the level they choose here could show them to be a developer (`codeView.ts`). */
export function CodePreferences({ visit = false }: { visit?: boolean }) {
  const view = useCodeView();
  const owner = view === "owner";
  const prefs = useCodePreferences();
  const ss = useSessions();
  const folderPrefs = useFolderPrefs();
  const goneFolders = useGoneFolders();
  const workspace = useStore().shops.current ?? "";
  const projects = [...new Set([...folderGroups(ss.list).map((g) => g.cwd), ...addedFolders(folderPrefs)])];
  const picked = useCodeProject();
  const root = shownProject(projects, picked);
  const kit = useKitProject(root);
  const host = getHost();
  const [entry, setEntry] = useState<VisitEntry>(() => (view === "developer" || projects.length > 0 ? "repo" : "page"));
  const [scopeOpen, setScopeOpen] = useState(false);
  const [providers, setProviders] = useState<VisitProviders | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [making, setMaking] = useState(false);
  const [folderFailed, setFolderFailed] = useState(false);
  const [pickingFolder, setPickingFolder] = useState(false);
  // Generation counter for async folder picks so an unmount, step change or workspace switch drops any late answer.
  const folderGen = useRef(0);
  useEffect(() => {
    folderGen.current += 1;
    setPickingFolder(false);
    return () => {
      folderGen.current += 1;
    };
  }, [prefs.stage, workspace]);

  // The heading receives focus after Next or Skip, so a keyboard or screen-reader user hears the new question in place.
  useEffect(() => {
    if (visit && prefs.stage !== "done") document.getElementById(`code-choice-${prefs.stage}`)?.focus();
  }, [visit, prefs.stage]);
  const showAgent = !visit || prefs.stage === "agent";
  useEffect(() => {
    if (!showAgent) return;
    let live = true;
    void readVisitProviders(host, accountHost(), async () => (await getStore().actions.accounts()).groups).then(
      (next) => {
        if (live) setProviders(next);
      },
      () => {
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [host, retry, showAgent]);

  const retryProviders = () => {
    setFailed(false);
    setProviders(null);
    setRetry((n) => n + 1);
  };

  const project = (folder: string) => {
    setFolderFailed(false);
    chooseCodeProject(folder);
    setCodeProject(folder);
  };
  const made = (folder: string) => {
    listFolder(folder);
    project(folder);
  };
  const chooseFolder = async () => {
    if (pickingFolder) return;
    const mine = ++folderGen.current;
    setFolderFailed(false);
    setPickingFolder(true);
    try {
      const folder = await getSessions().pickFolder(root || ss.home || "");
      if (folderGen.current !== mine) return;
      if (folder) made(folder);
    } catch {
      if (folderGen.current === mine) setFolderFailed(true);
    } finally {
      if (folderGen.current === mine) setPickingFolder(false);
    }
  };
  const closeNewProject = () => {
    setMaking(false);
    // Restore focus to the trigger button so closing the inline panel never drops focus to document.body.
    requestAnimationFrame(() => {
      const trigger = document.querySelector<HTMLElement>('[data-testid="code-visit-new"]');
      if (trigger) trigger.focus();
      else document.getElementById(`code-choice-${prefs.stage}`)?.focus();
    });
  };
  if (visit && prefs.stage === "done") return null;

  const target = root || (entry === "page" ? (ss.scratch ?? "") : "");
  const targetGone = !!target && goneFolders.includes(pathKey(target));
  const workspaceMissing = entry === "page" && !root && ss.agents !== null && !ss.scratch && !ss.home;
  const locationUnavailable = folderFailed || targetGone || workspaceMissing;
  const unavailableKind: UnavailableLocationKind | null = folderFailed ? "failed" : targetGone ? "gone" : workspaceMissing ? "missing" : null;
  const machine = t("codevisit.machineThis");
  const steps = visit ? [prefs.stage as VisitStep] : SETTINGS_CARDS;

  const onPrimary = () => {
    if (prefs.stage === "start") {
      if (entry === "page") {
        if (!locationUnavailable) advanceCodeVisit(true);
        return;
      }
      if (root && !locationUnavailable) {
        advanceCodeVisit(true);
        return;
      }
      advanceCodeVisit();
      return;
    }
    advanceCodeVisit();
  };
  const primaryLabel =
    prefs.stage === "start"
      ? entry === "page"
        ? t("codevisit.startPageAction")
        : root && !locationUnavailable
          ? t("codevisit.startRepoAction")
          : t("codevisit.continueSetup")
      : prefs.stage === "view"
        ? t("codevisit.done")
        : t("codevisit.next");
  const primaryWhy = prefs.stage === "start" && entry === "page" && locationUnavailable ? t("codevisit.locationUnavailableWhy") : undefined;

  // In Settings the page is a `.st-page` like every page that has a row: that is what lets the search hide the cards while it shows
  // only the row it found (`settings/search/tidy.ts` sweeps `.st-page`). The visit sits in the Code page's own column and stays as it was.
  return (
    <div className={visit ? "code-preferences" : "code-preferences st-page"} data-testid={visit ? "code-first-visit" : "code-preferences"} data-step={visit ? prefs.stage : undefined}>
      {steps.map((step) => (
        <CodeChoiceView
          key={step}
          step={step}
          project={root}
          projects={projects}
          agent={prefs.agent}
          providers={providers}
          failed={failed}
          level={kit.level}
          view={view}
          canNew={!!host.projectNew}
          canBring={canImport(host)}
          onProject={project}
          onFolder={() => void chooseFolder()}
          onNew={() => setMaking((v) => !v)}
          onAgent={(id) => chooseCodeAgent(id, providers?.views ?? [])}
          onBring={() => openImport()}
          onLevel={(level) => chooseCodeLevel(root, level)}
          onView={setCodeView}
          onRetry={retryProviders}
          entry={entry}
          onEntry={(next) => {
            setFolderFailed(false);
            setEntry(next);
          }}
          home={ss.home}
          scratch={ss.scratch}
          machine={machine}
          simple={owner}
          locationUnavailable={locationUnavailable}
          unavailableKind={unavailableKind}
          pickingFolder={pickingFolder}
          scopeOpen={scopeOpen}
          onToggleScope={() => setScopeOpen((v) => !v)}
        >
          <NewProject host={host} home={ss.home} open={making} onClose={closeNewProject} onMade={made} />
        </CodeChoiceView>
      ))}
      {!visit && <ShowCodeRow view={view} onView={setCodeView} />}
      {visit && (
        <div className="code-choice-actions code-visit-foot">
          {/* the one action a card is for is primary; Skip all and Advanced setup / Skip are the quiet ways past */}
          <Button kind="quiet" onClick={() => advanceCodeVisit(true)} testId="code-visit-skip-all">
            {t("codevisit.skipAll")}
          </Button>
          <Button kind="quiet" onClick={() => advanceCodeVisit()} testId="code-visit-skip">
            {prefs.stage === "start" ? t("codevisit.advancedSetup") : t("codevisit.skip")}
          </Button>
          <Button kind="primary" why={primaryWhy} onClick={onPrimary} testId="code-visit-next">
            {primaryLabel}
          </Button>
        </div>
      )}
    </div>
  );
}
