// Settings › Developer › Editor (item 107): which editor "Open in" uses. Automatic opens the first one found on this computer, in the
// order of the shell's fixed list; or the person names one of those found. There is no field for a typed command: that would be a way
// to run anything, which needs the design of an ask (docs/decisions.md). `EditorSettingView` draws a given state, so the tests draw
// every one; `EditorSetting` reads the host it is given and saves the choice (code/editor.ts).
import { useEffect, useState } from "react";
import { t } from "../i18n";
import { editorsOf, EDITOR_IDS, projectEditor, projectsWithOwnEditor, setEditorPref, setProjectEditor, useEditorPref, useEditors, type EditorHost, type EditorInfo } from "../code/editor";
import { kitProjects } from "../code/project";
import { useSessions } from "../sessions/sessions";
import { Row } from "./DevRow";
import { projectChoices } from "./ProjectWorktrees";

const LABEL: Record<string, string> = { vscode: "Visual Studio Code", cursor: "Cursor", windsurf: "Windsurf", zed: "Zed", xcode: "Xcode" };

export interface EditorSettingViewProps {
  /** the editors found here; null until the host has answered */
  installed: EditorInfo[] | null;
  /** "auto" or the id saved */
  pref: string;
  onPick: (id: string) => void;
}

export function EditorSettingView({ installed, pref, onPick }: EditorSettingViewProps) {
  if (installed === null) return null;
  if (installed.length === 0) return <Row title={t("editor.title")} hint={t("editor.none")} />;
  // a saved editor that is not found here: the first found is used, and the row says so
  const gone = pref !== "auto" && !installed.some((e) => e.id === pref) && (EDITOR_IDS as readonly string[]).includes(pref);
  return (
    <Row title={t("editor.title")} hint={gone ? t("editor.gone", { name: LABEL[pref] ?? pref }) : t("editor.hint")}>
      <select className="dev-in" value={gone ? "auto" : pref} aria-label={t("editor.title")} onChange={(e) => onPick(e.currentTarget.value)} data-testid="dev-editor">
        <option value="auto">{t("editor.auto")}</option>
        {installed.map((e) => (
          <option key={e.id} value={e.id}>
            {e.label}
          </option>
        ))}
      </select>
    </Row>
  );
}

export interface ProjectEditorViewProps {
  readonly installed: readonly EditorInfo[];
  readonly projects: readonly string[];
  readonly project: string | null;
  /** the project's own editor, or null while it follows all projects' */
  readonly own: string | null;
  /** the choice for all projects, which the project follows where it set none */
  readonly all: string;
  onProject: (p: string) => void;
  /** `null` puts the project back to all projects' choice */
  onPick: (id: string | null) => void;
  /** the last choice was not kept by this Mac, which the page says */
  readonly notKept?: boolean;
}

/** Settings › Developer › Editor for one project (item 280): pick a project, then follow all projects' editor or name one found here. */
export function ProjectEditorView(p: ProjectEditorViewProps) {
  const allName = p.all === "auto" ? t("editor.auto") : (p.installed.find((e) => e.id === p.all)?.label ?? LABEL[p.all] ?? p.all);
  // a saved editor that is not found here is shown as following all projects, as the row above does; opening still falls back to the first found
  const ownHere = p.own !== null && p.installed.some((e) => e.id === p.own);
  return (
    <>
      <Row title={t("editor.project.title")} hint={t("editor.project.hint")} />
      <div data-testid="dev-editor-project">
        <Row title={t("editor.project.pick")}>
          {p.projects.length ? (
            <select className="dev-in" value={p.project ?? ""} aria-label={t("editor.project.pick")} onChange={(e) => p.onProject(e.currentTarget.value)} data-testid="dev-editor-project-pick">
              {p.projects.map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
          ) : (
            <span className="st-val" data-testid="dev-editor-project-none">
              {t("editor.project.none")}
            </span>
          )}
        </Row>
        {p.project && (
          <Row title={t("editor.title")}>
            <select className="dev-in" value={ownHere ? (p.own ?? "") : ""} aria-label={t("editor.title")} onChange={(e) => p.onPick(e.currentTarget.value === "" ? null : e.currentTarget.value)} data-testid="dev-editor-project-editor">
              <option value="">{t("editor.project.asAll", { value: allName })}</option>
              {p.installed.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.label}
                </option>
              ))}
            </select>
          </Row>
        )}
      </div>
      {p.notKept && (
        <div className="st-note" role="alert" data-testid="dev-editor-project-full">
          {t("editor.project.full")}
        </div>
      )}
    </>
  );
}

function ProjectEditor({ installed }: { installed: readonly EditorInfo[] }) {
  const all = useEditorPref();
  const list = useSessions().list;
  const projects = projectChoices(list.map((r) => r.cwd), Object.keys(kitProjects()), projectsWithOwnEditor());
  const [picked, setPicked] = useState<string | null>(null);
  const project = picked && projects.includes(picked) ? picked : (projects[0] ?? null);
  // useEditorPref draws this again on any change to an editor choice, a project's own included, so reading it here stays current
  const own = project ? projectEditor(project) : null;
  const [notKept, setNotKept] = useState(false);
  return (
    <ProjectEditorView
      installed={installed}
      projects={projects}
      project={project}
      own={own}
      all={all}
      notKept={notKept}
      onProject={(x) => {
        setNotKept(false);
        setPicked(x);
      }}
      onPick={(id) => project && setNotKept(!setProjectEditor(project, id))}
    />
  );
}

export function EditorSetting({ host }: { host: EditorHost }) {
  const installed = useEditors(host);
  const pref = useEditorPref();
  // an editor installed since the app started shows up when this page opens
  useEffect(() => void editorsOf(host, true), [host]);
  return (
    <>
      <EditorSettingView installed={installed} pref={pref} onPick={setEditorPref} />
      {installed && installed.length > 0 && <ProjectEditor installed={installed} />}
    </>
  );
}
