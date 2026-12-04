import { useEffect, useState, type ReactNode } from "react";
import { KIT_LEVELS, type KitLevel } from "@manut/member-grants";
import { t } from "../i18n";
import { getHost } from "../sessions/host";
import { getSessions, useSessions } from "../sessions/sessions";
import { addedFolders, folderGroups, useFolderPrefs } from "../sessions/folders";
import { listFolder } from "../sessions/SessionsSection";
import { folderName } from "../sessions/agents";
import { accountHost } from "../settings/accounts/native";
import { planName } from "../settings/accounts/rules";
import { shownName, statusLine } from "../settings/providers/model";
import { getStore } from "../state/store";
import { openImport } from "../importPast/offer";
import { canImport } from "../importPast/ImportPast";
import { Row } from "../settings/DevRow";
import { Toggle } from "../pages/kit";
import { NewProject } from "./NewProject";
import { useKitProject } from "./project";
import { setCodeProject, shownProject, useCodeProject } from "./codeProject";
import { advanceCodeVisit, chooseCodeAgent, chooseCodeLevel, chooseCodeProject, readVisitProviders, useCodePreferences, VISIT_STEPS, type VisitProviders, type VisitStep } from "./codeVisitState";
import { CODE_VIEWS, setCodeView, useCodeView, type CodeView } from "./codeView";
import "./kit.css";
import "./firstvisit.css";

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
  children?: ReactNode;
}

/** The visit and Settings draw the same controls. Selecting an agent is only a preference, even when it is signed out. */
export function CodeChoiceView(p: ChoiceProps) {
  return (
    <section className="code-choice kitp" aria-labelledby={`code-choice-${p.step}`} data-testid={`code-choice-${p.step}`}>
      <h2 id={`code-choice-${p.step}`} tabIndex={-1}>{t(p.step === "dial" ? "kit.dial" : `codevisit.${p.step}`)}</h2>
      <p className="mut">{t(`codevisit.${p.step}Hint`)}</p>
      {p.step === "project" && <>
        {p.projects.length > 0 && <select aria-label={t("kit.project")} value={p.project} onChange={(e) => p.onProject(e.currentTarget.value)} data-testid="code-visit-project">
          {p.projects.map((root) => <option key={root} value={root}>{folderName(root)}</option>)}
        </select>}
        <div className="code-choice-actions">
          <button type="button" className="btn" onClick={p.onFolder} data-testid="code-visit-folder">{t("codevisit.addFolder")}</button>
          {p.canNew && <button type="button" className="btn" onClick={p.onNew} data-testid="code-visit-new">{t("proj.new")}</button>}
        </div>
        {p.children}
      </>}
      {p.step === "agent" && <>
        {!p.providers && !p.failed && <p role="status">{t("ss.lookingAgents")}</p>}
        {p.failed && <p role="status">{t("codevisit.loadFailed")} <button type="button" className="lk" onClick={p.onRetry}>{t("codevisit.retry")}</button></p>}
        {p.providers?.views.length === 0 && <p>{t("codevisit.noAgents")}</p>}
        <div className="code-choice-agents" role="group" aria-label={t("codevisit.agent")}>
          {p.providers?.views.map((v) => <button key={v.id} type="button" aria-pressed={p.agent === v.id} onClick={() => p.onAgent(v.id)} data-testid={`code-visit-agent-${v.id}`}>
            <b className="prov-n">{shownName(v)}</b><span>{statusLine(v, p.providers?.signins[v.id], planName).text}</span>
          </button>)}
        </div>
        {p.canBring && <button type="button" className="btn" onClick={p.onBring} data-testid="code-visit-bring">{t("codevisit.bring")}</button>}
      </>}
      {p.step === "dial" && <>
        {p.project && <p className="mono">{folderName(p.project)}</p>}
        <div className="dial" role="group" aria-label={t("kit.dial")}>
          {KIT_LEVELS.map((level) => <button key={level} type="button" aria-pressed={p.level === level} disabled={!p.project} onClick={() => p.onLevel(level)} data-testid={`code-visit-level-${level}`}>{t(`kit.level.${level}`)}</button>)}
        </div>
        <p className="lv" aria-live="polite">{t(`kit.line.${p.level}`)}</p>
        <p className="mut">{t("kit.live")}</p>
        {!p.project && <p className="mut">{t("codevisit.needsProject")}</p>}
      </>}
      {p.step === "view" && (
        <div className="dial" role="group" aria-label={t("codevisit.view")}>
          {CODE_VIEWS.map((view) => <button key={view} type="button" aria-pressed={p.view === view} onClick={() => p.onView(view)} data-testid={`code-visit-view-${view}`}>
            {t(view === "owner" ? "codevisit.viewOwner" : "codevisit.viewDeveloper")}
          </button>)}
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

/** The cards Settings draws as they are. The fourth step of the visit is the same choice as the row "Show the code" there (item 251a:
 *  a switch is what Settings gives a choice between two), so Settings draws it as that row and never as a card beside it. */
const SETTINGS_CARDS: readonly VisitStep[] = VISIT_STEPS.filter((step) => step !== "view");

/** Settings uses the first three cards and the row "Show the code", without the visit's Next and Skip. It cannot reopen or reset the
 *  once-only visit. The view is read first, at the first draw of either, so that a person who is new to Code is decided as an owner
 *  before the project, the agent or the level they choose here could show them to be a developer (`codeView.ts`). */
export function CodePreferences({ visit = false }: { visit?: boolean }) {
  const view = useCodeView();
  const prefs = useCodePreferences();
  const ss = useSessions();
  const folderPrefs = useFolderPrefs();
  const projects = [...new Set([...folderGroups(ss.list).map((g) => g.cwd), ...addedFolders(folderPrefs)])];
  const picked = useCodeProject();
  const root = shownProject(projects, picked);
  const kit = useKitProject(root);
  const host = getHost();
  const [providers, setProviders] = useState<VisitProviders | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [making, setMaking] = useState(false);
  const [folderFailed, setFolderFailed] = useState(false);
  // The heading receives focus after Next or Skip, so a keyboard or screen-reader user hears the new question in place.
  useEffect(() => {
    if (visit && prefs.stage !== "done") document.getElementById(`code-choice-${prefs.stage}`)?.focus();
  }, [visit, prefs.stage]);
  const showAgent = !visit || prefs.stage === "agent";
  useEffect(() => {
    if (!showAgent) return;
    let live = true;
    void readVisitProviders(host, accountHost(), async () => (await getStore().actions.accounts()).groups).then(
      (next) => { if (live) setProviders(next); },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; };
  }, [host, retry, showAgent]);

  const retryProviders = () => {
    setFailed(false);
    setProviders(null);
    setRetry((n) => n + 1);
  };

  const project = (folder: string) => {
    chooseCodeProject(folder);
    setCodeProject(folder);
  };
  const made = (folder: string) => { listFolder(folder); project(folder); };
  const chooseFolder = async () => {
    setFolderFailed(false);
    try {
      const folder = await getSessions().pickFolder(root || ss.home || "");
      if (folder) made(folder);
    } catch { setFolderFailed(true); }
  };
  if (visit && prefs.stage === "done") return null;
  const steps = visit ? [prefs.stage as VisitStep] : SETTINGS_CARDS;
  // In Settings the page is a `.st-page` like every page that has a row: that is what lets the search hide the cards while it shows
  // only the row it found (`settings/search/tidy.ts` sweeps `.st-page`). The visit sits in the Code page's own column and stays as it was.
  return (
    <div className={visit ? "code-preferences" : "code-preferences st-page"} data-testid={visit ? "code-first-visit" : "code-preferences"} data-step={visit ? prefs.stage : undefined}>
      {steps.map((step) => <CodeChoiceView key={step} step={step} project={root} projects={projects} agent={prefs.agent} providers={providers} failed={failed} level={kit.level} view={view}
        canNew={!!host.projectNew} canBring={canImport(host)} onProject={project} onFolder={() => void chooseFolder()} onNew={() => setMaking((v) => !v)}
        onAgent={(id) => chooseCodeAgent(id, providers?.views ?? [])} onBring={() => openImport()} onLevel={(level) => chooseCodeLevel(root, level)} onView={setCodeView} onRetry={retryProviders}>
        {folderFailed && <p role="status">{t("codevisit.folderFailed")}</p>}
        <NewProject host={host} home={ss.home} open={making} onClose={() => setMaking(false)} onMade={made} />
      </CodeChoiceView>)}
      {!visit && <ShowCodeRow view={view} onView={setCodeView} />}
      {visit && <div className="code-choice-actions code-visit-foot">
        <button type="button" className="btn ghost" onClick={() => advanceCodeVisit(true)} data-testid="code-visit-skip-all">{t("codevisit.skipAll")}</button>
        <button type="button" className="btn ghost" onClick={() => advanceCodeVisit()} data-testid="code-visit-skip">{t("codevisit.skip")}</button>
        <button type="button" className="btn dark" onClick={() => advanceCodeVisit()} data-testid="code-visit-next">{t(prefs.stage === "view" ? "codevisit.done" : "codevisit.next")}</button>
      </div>}
    </div>
  );
}
