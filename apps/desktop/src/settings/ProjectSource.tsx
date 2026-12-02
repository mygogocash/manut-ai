// Settings › Source control › For one project (item 99, "more of Settings saved for one project"): pick a project, then for each of
// Automatically pull, Default merge method and Remove agent credits either follow all projects' choice (said with its value) or
// set the project's own. They are the habits of one repository, as the worktree choices are (ProjectWorktrees.tsx), so they are set
// the same way and kept the same way, on this Mac only (lib/sourceControl.ts `setProjectSource`).
//
// A project's choice changes only what a merge's ask STARTS with and whether the pull runs for it: no choice merges anything, and
// every merge is still asked (code/Review.tsx). The words under each row are the page's own, above; this block only says where a
// project differs.
//
// `ProjectSourceView` draws from props alone, so a test draws each state; `ProjectSource` reads the projects and acts.
import { useState } from "react";
import { t, type Key } from "../i18n";
import { Modes } from "../ui/Modes";
import { MERGE_METHODS, type MergeMethod } from "../code/source";
import { projectsWithOwnSource, setProjectSource, useProjectSource, useSourceSettings, type ProjectSource as Own, type SourceSettings } from "../lib/sourceControl";
import { kitProjects } from "../code/project";
import { useSessions } from "../sessions/sessions";
import { Row } from "./DevRow";
import { projectChoices } from "./ProjectWorktrees";

type Flag = "autoPull" | "dropCredits";

export interface ProjectSourceViewProps {
  readonly projects: readonly string[];
  readonly project: string | null;
  readonly own: Own;
  /** every project's choices, which the project follows where it set none */
  readonly all: SourceSettings;
  onProject: (p: string) => void;
  onFlag: (field: Flag, value: boolean | null) => void;
  /** `null` puts the method back to every project's choice */
  onMethod: (method: MergeMethod | "last" | null) => void;
  /** the last choice was not kept by this Mac (lib/sourceControl.ts `setProjectSource`), which the page says */
  readonly notKept?: boolean;
}

const onOff = (v: boolean) => t(v ? "src.project.on" : "src.project.off");
const methodWords = (m: MergeMethod | "last"): string => (m === "last" ? t("src.merge.last") : t(`review.method.${m}` as Key));

/** The select's value for a project's method: "" while it follows every project's. */
const methodValue = (own: Own): string => own.mergeMethod ?? "";

export function ProjectSourceView(p: ProjectSourceViewProps) {
  return (
    <>
      <div className="st-gh">{t("src.project.title")}</div>
      <div className="st-note">{t("src.project.hint")}</div>
      <div className="st-grp" data-testid="src-project">
        <Row title={t("src.project.pick")}>
          {p.projects.length ? (
            <select className="dev-in" value={p.project ?? ""} aria-label={t("src.project.pick")} onChange={(e) => p.onProject(e.currentTarget.value)} data-testid="src-project-pick">
              {p.projects.map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
          ) : (
            <span className="st-val" data-testid="src-project-none">
              {t("src.project.none")}
            </span>
          )}
        </Row>
        {p.project && <FlagRow field="autoPull" title="src.pull.title" p={p} />}
        {p.project && (
          <Row title={t("src.merge.title")}>
            <select
              className="dev-in"
              value={methodValue(p.own)}
              aria-label={t("src.merge.title")}
              onChange={(e) => p.onMethod(e.currentTarget.value === "" ? null : (e.currentTarget.value as MergeMethod | "last"))}
              data-testid="src-project-merge"
            >
              <option value="">{t("src.project.asAll", { value: methodWords(p.all.mergeMethod) })}</option>
              <option value="last">{t("src.merge.last")}</option>
              {MERGE_METHODS.map((m) => (
                <option key={m} value={m}>
                  {methodWords(m)}
                </option>
              ))}
            </select>
          </Row>
        )}
        {p.project && <FlagRow field="dropCredits" title="src.credits.title" p={p} />}
      </div>
      {p.notKept && (
        <div className="st-note" role="alert" data-testid="src-project-full">
          {t("src.project.full")}
        </div>
      )}
    </>
  );
}

/** One on or off choice of a project: all projects' (with its value), on, or off. */
function FlagRow({ field, title, p }: { field: Flag; title: Key; p: ProjectSourceViewProps }) {
  const own = p.own[field];
  return (
    <Row title={t(title)}>
      <Modes
        label={t(title)}
        value={own === undefined ? "all" : own ? "on" : "off"}
        options={[
          { value: "all", label: t("src.project.asAll", { value: onOff(p.all[field]) }) },
          { value: "on", label: t("src.project.on") },
          { value: "off", label: t("src.project.off") },
        ]}
        onChange={(v) => p.onFlag(field, v === "all" ? null : v === "on")}
        testId={`src-project-${field}`}
      />
    </Row>
  );
}

export function ProjectSource() {
  const all = useSourceSettings();
  const list = useSessions().list;
  const projects = projectChoices(list.map((r) => r.cwd), Object.keys(kitProjects()), projectsWithOwnSource());
  const [picked, setPicked] = useState<string | null>(null);
  const project = picked && projects.includes(picked) ? picked : (projects[0] ?? null);
  const own = useProjectSource(project ?? "");
  // a choice this Mac could not keep is said until the next one that it kept, or another project is picked
  const [notKept, setNotKept] = useState(false);
  const set = (patch: Parameters<typeof setProjectSource>[1]) => project && setNotKept(!setProjectSource(project, patch));
  return (
    <ProjectSourceView
      projects={projects}
      project={project}
      own={project ? own : {}}
      all={all}
      notKept={notKept}
      onProject={(p) => {
        setNotKept(false);
        setPicked(p);
      }}
      onFlag={(field, value) => set({ [field]: value })}
      onMethod={(mergeMethod) => set({ mergeMethod })}
    />
  );
}
