// New project on the Code page (item 100b, part 2). The person names or picks a folder; the shell makes it in their home folder
// (refusing one that is there with anything in it, and anything outside home), starts git in it with the app's own git (no hook, no
// template; src-tauri/src/new_project.rs), and the page lists it as a project at once. That writes only on this computer.
//
// Make it on GitHub too is offered beside the result, and it is a write: it goes through the one ask (review.rs `ask_repo`, settled
// once through approval-core by code/reviewAsk.ts and then by the shell). The shell writes the plan down first and the ask shows it
// whole, `gh repo create <name> --private --source <folder> --remote origin`, private unless the person chose public, which is said
// in plain words. A Yes runs that line once. Nothing is pushed: no step here pushes, and a push is its own ask elsewhere.
//
// `NewProjectView` draws a given step so a test can draw each one; `NewProject` keeps the step and talks to the host it is given.
import { Button } from "@manut/ui-kit";
import { useCallback, useEffect, useRef, useState } from "react";
import { cloneTarget, filterGithubRepos, readGithubRepo, type CloneProgress, type GithubRepoList } from "./cloneFrom";
import { t, type Key } from "../i18n";
import type { SessionHost } from "../sessions/host";
import { maskSecrets } from "../lib/secrets";
import { openExternal } from "../lib/openExternal";
import { whyWords } from "./Review";
import { answerReviewAsk, openReviewAsk, withdrawReviewAsk } from "./reviewAsk";
import type { NewProjectMade, RepoAsk, ReviewDone } from "./source";
import "./review.css";

export type NewProjectHost = Pick<
  SessionHost,
  "projectNew" | "projectClone" | "projectGithubRepos" | "repoAsk" | "reviewSettle" | "reviewWithdraw" | "pickFolder" | "home"
>;

/** State of reading the signed-in person's GitHub repositories for the clone picker (item 258b). */
export type RepoPickerState =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "loaded"; readonly list: GithubRepoList };

export type NewStep =
  | { at: "closed" }
  | { at: "form"; path: string; busy: boolean; why: string | null }
  | { at: "made"; made: NewProjectMade }
  // An existing project from GitHub (item 258 & 258b): the address, the folder (`own` once the person has typed or chosen it,
  // so the address stops naming it), the clone running, and git's latest streamed percentage stage.
  | { at: "clone"; url: string; path: string; own: boolean; parent?: string; busy: boolean; progress?: CloneProgress | null; why: string | null }
  | { at: "cloned"; made: NewProjectMade }
  | { at: "repo"; made: NewProjectMade; name: string; isPublic: boolean; busy: boolean; why: string | null }
  | { at: "ask"; made: NewProjectMade; ask: RepoAsk; busy: boolean; why: string | null }
  | { at: "done"; made: NewProjectMade; done: ReviewDone };

/** Whether the panel is in the middle of something it cannot be taken away from without losing it (CodeRabbit on #476): GitHub's ask is
 *  opening, since the request's id is known only once the shell has answered and a panel that goes before then has nothing to take back,
 *  so the ask is left open with nobody to answer it; or an answer to the ask is settling, since a Yes runs `gh repo create` once and its
 *  result is shown in this panel and nowhere else. An ask waiting for the person is not held: its id is kept, and a panel that goes
 *  withdraws it on both sides (`drop`). Nor is the folder being made on this Mac: that writes only here, and the page lists the project
 *  whichever view is up. The Code page holds its switch of views while this is so, since the Simple view draws no New project. */
export const cannotStop = (s: NewStep): boolean => (s.at === "repo" || s.at === "ask") && s.busy;

/** The codes New project has words of its own for; the rest are the asks' (Review.tsx `whyWords`), or the line itself, masked. */
const OWN = ["bad_path", "outside_home", "not_empty", "not_a_folder", "link", "no_home", "unreadable", "bad_repo_name", "has_origin", "not_a_repository", "not_github", "git_missing"] as const;

export function projectWhy(code: string): string {
  const [head, ...rest] = code.split(":");
  const line = maskSecrets(rest.join(":"));
  if (head === "init_failed") return t("proj.why.init_failed", { error: line });
  if (head === "make_failed") return t("proj.why.make_failed", { error: line });
  if (head === "clone_failed") return t("proj.why.clone_failed", { error: line });
  return (OWN as readonly string[]).includes(code) ? t(`proj.why.${code}` as Key) : whyWords(code);
}

/** `path` with a leading `~` read as the home folder. */
export function expandHome(path: string, home: string | null): string {
  const p = path.trim();
  if (!home) return p;
  if (p === "~") return home;
  return p.startsWith("~/") ? `${home.replace(/\/+$/, "")}${p.slice(1)}` : p;
}

/** `path` as the field shows it: the home folder as `~`. */
export function tildeOf(path: string, home: string | null): string {
  if (!home) return path;
  const h = home.replace(/\/+$/, "");
  return path === h ? "~" : path.startsWith(`${h}/`) ? `~${path.slice(h.length)}` : path;
}

/** The name the GitHub step starts with: the folder's name, when it is one GitHub takes, else nothing. */
export const nameFor = (made: NewProjectMade): string => (/^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/.test(made.name) ? made.name : "");

/** The ask to make `made`'s repository on GitHub: the shell's (it writes the plan down and makes no repository), opened at once as
 *  an approval-core request, so the Yes that follows is settled once there and then by the shell. */
export async function askRepo(host: Pick<NewProjectHost, "repoAsk">, folder: string, name: string, isPublic: boolean): Promise<RepoAsk> {
  if (!host.repoAsk) throw new Error("no_shell");
  const got = await host.repoAsk(folder, name.trim(), isPublic);
  await openReviewAsk(got);
  return got;
}

export interface NewProjectViewProps {
  step: NewStep;
  /** The host can clone (a build with no shell cannot, and the link to it is not drawn). */
  canClone?: boolean;
  /** State of the signed-in GitHub repository list shown in the clone step (item 258b). */
  repoPicker?: RepoPickerState;
  /** Current search filter for the GitHub repository picker. */
  repoFilter?: string;
  home: string | null;
  onPath: (path: string) => void;
  onChoose: () => void;
  onMake: () => void;
  onFromGithub: () => void;
  onFromFolder: () => void;
  onUrl: (url: string) => void;
  onRepoFilter?: (query: string) => void;
  onPickRepo?: (fullName: string) => void;
  onRetryRepos?: () => void;
  onClone: () => void;
  onGithub: () => void;
  onName: (name: string) => void;
  onPublic: (isPublic: boolean) => void;
  onAsk: () => void;
  onYes: () => void;
  onNo: () => void;
  onChange: () => void;
  onClose: () => void;
  onOpenUrl: (url: string) => void;
}

/** What a clone shows while it runs: git's streamed `--progress` stage and percentage bar once available, and an honest
 *  waiting line with elapsed seconds while git is still negotiating the connection. */
function CloneWait({ name, progress }: { name: string; progress?: CloneProgress | null }) {
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const at = Date.now();
    const id = setInterval(() => setSecs(Math.floor((Date.now() - at) / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  if (progress) {
    const stage = t(`proj.stage.${progress.stage}` as Key);
    const summary = t("proj.cloningStage", { name, stage, percent: progress.percent });
    // Expose percentage progress through the progressbar role (`aria-valuetext`) instead of `role="status"` so every 1%
    // tick does not flood screen readers with live-region announcements.
    return (
      <div className="np-progress" data-testid="np-clone-wait">
        <p className="mut">{summary}</p>
        <div
          className="np-bar"
          role="progressbar"
          aria-label={t("proj.cloneProgress")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress.percent}
          aria-valuetext={summary}
          data-testid="np-clone-bar"
          data-stage={progress.stage}
        >
          <div className="np-bar-fill" style={{ width: `${progress.percent}%` }} />
        </div>
      </div>
    );
  }
  return (
    <p className="mut" role="status" data-testid="np-clone-wait">
      {t("proj.cloning", { name, secs })}
    </p>
  );
}

/** Signed-in GitHub repository list for the clone step (item 258b): lets the person filter and pick one of their own
 *  repositories in a click, or explains cleanly when `gh` is missing or signed out while manual entry stays available below. */
function RepoPicker({
  picker,
  filter,
  selected,
  busy,
  onFilter,
  onPick,
  onRetry,
  focusFallback,
}: {
  picker: RepoPickerState;
  filter: string;
  selected: string | null;
  busy: boolean;
  onFilter?: (query: string) => void;
  onPick?: (fullName: string) => void;
  onRetry?: () => void;
  focusFallback?: () => void;
}) {
  if (picker.kind === "idle") return null;
  const list = picker.kind === "loaded" ? picker.list : null;
  const showList = list !== null && list.state === "ready" && list.repos.length > 0;
  const failed = list !== null && list.state === "failed";
  const shown = showList ? filterGithubRepos(list.repos, filter) : [];

  // Keep one persistent polite live region mounted across all repository-list states so screen readers announce
  // loading, outcomes, errors, and empty filter matches once per change while clone percentage ticks stay outside it.
  let statusText: string | null = null;
  let statusTestId: string | undefined;
  if (picker.kind === "loading") {
    statusText = t("proj.reposLoading");
    statusTestId = "np-repos-loading";
  } else if (list?.state === "not_installed") {
    statusText = t("proj.reposNotInstalled");
    statusTestId = "np-repos-note";
  } else if (list?.state === "not_signed_in") {
    statusText = t("proj.reposNotSignedIn");
    statusTestId = "np-repos-note";
  } else if (failed) {
    statusText = t("proj.reposFailed", { error: maskSecrets(list.error) });
  } else if (list && list.repos.length === 0) {
    statusText = t("proj.reposEmpty");
    statusTestId = "np-repos-empty";
  } else if (showList && shown.length === 0) {
    statusText = t("proj.reposNoMatch");
    statusTestId = "np-repos-nomatch";
  }

  return (
    <div
      className={showList ? "np-repos" : failed ? "np-repos-fail" : undefined}
      data-testid={showList ? "np-repos" : failed ? "np-repos-note" : undefined}
    >
      {showList && (
        <label>
          <span>{t("proj.reposHeading")}</span>
          <input
            type="text"
            value={filter}
            disabled={busy}
            onChange={(e) => onFilter?.(e.currentTarget.value)}
            placeholder={t("proj.reposFilterPlaceholder")}
            aria-label={t("proj.reposFilter")}
            spellCheck={false}
            autoComplete="off"
            data-testid="np-repos-filter"
          />
        </label>
      )}
      <p
        className={statusText ? "mut" : "np-repos-sr"}
        role="status"
        aria-live="polite"
        data-testid={failed ? undefined : statusTestId}
      >
        {statusText ?? ""}
      </p>
      {failed && onRetry && (
        <button
          type="button"
          className="lk"
          disabled={busy}
          onClick={() => {
            // Move focus before retrying unmounts this button so keyboard focus stays inside the clone panel.
            focusFallback?.();
            onRetry();
          }}
          data-testid="np-repos-retry"
        >
          {t("proj.reposRetry")}
        </button>
      )}
      {showList && shown.length > 0 && (
        <ul className="np-repo-list" data-testid="np-repos-list">
          {shown.map((repo) => {
            const picked = selected !== null && selected.toLowerCase() === repo.fullName.toLowerCase();
            return (
              <li key={repo.fullName}>
                <button
                  type="button"
                  className="np-repo-item"
                  data-testid="np-repo-item"
                  data-repo={repo.fullName}
                  data-selected={picked || undefined}
                  aria-pressed={picked}
                  disabled={busy}
                  onClick={() => onPick?.(repo.fullName)}
                >
                  <span className="np-repo-head">
                    <span className="np-repo-name mono">{repo.fullName}</span>
                    <span className="np-repo-vis">{t(repo.private ? "proj.reposPrivate" : "proj.reposPublic")}</span>
                  </span>
                  {repo.description && <span className="np-repo-desc">{repo.description}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Why({ why }: { why: string | null }) {
  return why ? (
    <p className="rv-why" role="alert" data-testid="np-why">
      {projectWhy(why)}
    </p>
  ) : null;
}

/** What was made, and Make it on GitHub too beside it. */
function MadeLine({ made }: { made: NewProjectMade }) {
  return (
    <p data-testid="np-made">
      {t(made.existed ? "proj.madeExisted" : "proj.made", { name: made.name })}
    </p>
  );
}

function doneLine(d: ReviewDone): string {
  if (d.outcome === "created") return t("proj.created", { repo: d.url.replace(/^https:\/\/github\.com\//, "") });
  if (d.step === "settle") return d.error;
  if (d.step === "check") return t("proj.check");
  return t("proj.failed", { error: maskSecrets(d.error) });
}

export function NewProjectView(p: NewProjectViewProps) {
  const cloneUrlRef = useRef<HTMLInputElement>(null);
  const s = p.step;
  if (s.at === "closed") return null;
  if (s.at === "form") {
    return (
      <div className="review np" data-testid="np-panel">
        <div className="rv-panel" role="group" aria-label={t("proj.new")} data-testid="np-form">
          <label>
            <span>{t("proj.folder")}</span>
            <span className="np-pick">
              <input type="text" value={s.path} onChange={(e) => p.onPath(e.currentTarget.value)} spellCheck={false} autoComplete="off" data-testid="np-path" />
              <Button disabled={s.busy} onClick={p.onChoose} testId="np-choose">
                {t("proj.choose")}
              </Button>
            </span>
          </label>
          <p className="mut">{t("proj.folderHint")}</p>
          <Why why={s.why} />
          <div className="rv-actions">
            <Button kind="primary" disabled={expandHome(s.path, p.home).replace(/\/+$/, "") === (p.home ?? "").replace(/\/+$/, "")} busy={s.busy} onClick={p.onMake} testId="np-make">
              {t("proj.make")}
            </Button>
            <Button onClick={p.onClose} testId="np-cancel">
              {t("review.cancel")}
            </Button>
            {/* a repository that is on GitHub already is cloned instead of made (item 258) */}
            {p.canClone && (
              <button type="button" className="lk" disabled={s.busy} onClick={p.onFromGithub} data-testid="np-from-github">
                {t("proj.fromGithub")}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
  if (s.at === "clone") {
    const known = readGithubRepo(s.url);
    const selectedRepo = known ? `${known.owner}/${known.repo}` : null;
    return (
      <div className="review np" data-testid="np-panel">
        <div className="rv-panel" role="group" aria-label={t("proj.fromGithub")} data-testid="np-clone">
          {p.repoPicker && (
            <RepoPicker
              picker={p.repoPicker}
              filter={p.repoFilter ?? ""}
              selected={selectedRepo}
              busy={s.busy}
              {...(p.onRepoFilter ? { onFilter: p.onRepoFilter } : {})}
              {...(p.onPickRepo ? { onPick: p.onPickRepo } : {})}
              {...(p.onRetryRepos ? { onRetry: p.onRetryRepos } : {})}
              focusFallback={() => cloneUrlRef.current?.focus()}
            />
          )}
          <label>
            <span>{t("proj.cloneUrl")}</span>
            <input ref={cloneUrlRef} type="text" value={s.url} disabled={s.busy} onChange={(e) => p.onUrl(e.currentTarget.value)} spellCheck={false} autoComplete="off" data-testid="np-clone-url" />
          </label>
          <p className="mut">{t("proj.cloneUrlHint")}</p>
          <label>
            <span>{t("proj.folder")}</span>
            <span className="np-pick">
              <input type="text" value={s.path} disabled={s.busy} onChange={(e) => p.onPath(e.currentTarget.value)} spellCheck={false} autoComplete="off" data-testid="np-path" />
              <Button disabled={s.busy} onClick={p.onChoose} testId="np-choose">
                {t("proj.choose")}
              </Button>
            </span>
          </label>
          <p className="mut">{t("proj.cloneFolderHint")}</p>
          {s.busy && <CloneWait name={known?.repo ?? ""} progress={s.progress} />}
          <Why why={s.why} />
          <div className="rv-actions">
            <Button kind="primary" disabled={!known || s.path.trim() === ""} busy={s.busy} onClick={p.onClone} testId="np-clone-go">
              {t("proj.clone")}
            </Button>
            <Button disabled={s.busy} onClick={p.onClose} testId="np-cancel">
              {t("review.cancel")}
            </Button>
            <button type="button" className="lk" disabled={s.busy} onClick={p.onFromFolder} data-testid="np-from-folder">
              {t("proj.fromFolder")}
            </button>
          </div>
        </div>
      </div>
    );
  }
  if (s.at === "cloned") {
    return (
      <div className="review np" data-testid="np-panel">
        <p data-testid="np-cloned">{t("proj.cloned", { name: s.made.name })}</p>
        <div className="rv-actions">
          <button type="button" className="lk" onClick={p.onClose} data-testid="np-done">
            {t("proj.done")}
          </button>
        </div>
      </div>
    );
  }
  if (s.at === "made") {
    return (
      <div className="review np" data-testid="np-panel">
        <MadeLine made={s.made} />
        <div className="rv-actions">
          <Button onClick={p.onGithub} title={t("proj.githubTip")} testId="np-github">
            {t("proj.github")}
          </Button>
          <button type="button" className="lk" onClick={p.onClose} data-testid="np-done">
            {t("proj.done")}
          </button>
        </div>
      </div>
    );
  }
  if (s.at === "repo") {
    return (
      <div className="review np" data-testid="np-panel">
        <MadeLine made={s.made} />
        <div className="rv-panel" role="group" aria-label={t("proj.github")} data-testid="np-repo">
          <label>
            <span>{t("proj.name")}</span>
            <input type="text" value={s.name} onChange={(e) => p.onName(e.currentTarget.value)} maxLength={201} spellCheck={false} autoComplete="off" data-testid="np-name" />
          </label>
          <fieldset className="np-who">
            <legend>{t("proj.who")}</legend>
            <label className="np-opt">
              <input type="radio" name="np-who" checked={!s.isPublic} onChange={() => p.onPublic(false)} data-testid="np-private" />
              <span>{t("proj.private")}</span>
            </label>
            <label className="np-opt">
              <input type="radio" name="np-who" checked={s.isPublic} onChange={() => p.onPublic(true)} data-testid="np-public" />
              <span>{t("proj.public")}</span>
            </label>
          </fieldset>
          <Why why={s.why} />
          <div className="rv-actions">
            <Button kind="primary" disabled={s.name.trim() === ""} busy={s.busy} onClick={p.onAsk} testId="np-ask-button">
              {t("review.ask")}
            </Button>
            {/* A panel closed while the ask is opening has nothing to take back (the request's id is known only once the shell has answered),
                and the page's switch of views is held for the same reason (`cannotStop`), so Cancel waits too, as the No beside the working Yes
                does (CodeRabbit on #476). The page holds the top bar's New project button the same way. */}
            <Button disabled={s.busy} onClick={p.onClose} testId="np-cancel">
              {t("review.cancel")}
            </Button>
          </div>
        </div>
      </div>
    );
  }
  if (s.at === "ask") {
    const a = s.ask;
    return (
      <div className="review np" data-testid="np-panel">
        <div className="rv-panel warn" role="group" aria-label={t("proj.ask.h", { name: a.repo })} data-testid="np-ask" data-visibility={a.visibility}>
          <p className="rv-h">{t("proj.ask.h", { name: a.repo })}</p>
          <dl>
            <dt>{t("proj.ask.folder")}</dt>
            <dd className="mono" data-testid="np-ask-folder">
              {tildeOf(a.folder, p.home)}
            </dd>
            <dt>{t("proj.who")}</dt>
            <dd data-testid="np-ask-who">{t(a.visibility === "public" ? "proj.public" : "proj.private")}</dd>
            <dt>{t("proj.ask.remote")}</dt>
            <dd className="mono">{a.remote}</dd>
          </dl>
          <p>{t("proj.ask.runs")}</p>
          <pre className="rv-text" data-testid="np-plan">
            {a.plan}
          </pre>
          <p className="mut">{t("proj.ask.never")}</p>
          <Why why={s.why} />
          <div className="rv-actions">
            {/* the yes settles the ask once: while it runs the kit's busy state takes no second press */}
            <Button kind="primary" busy={s.busy} onClick={p.onYes} testId="np-yes">
              {t("proj.ask.yes")}
            </Button>
            <Button disabled={s.busy} onClick={p.onNo} testId="np-no">
              {t("review.ask.no")}
            </Button>
            <button type="button" className="lk" disabled={s.busy} onClick={p.onChange} data-testid="np-change">
              {t("review.change")}
            </button>
          </div>
        </div>
      </div>
    );
  }
  const d = s.done;
  return (
    <div className="review np" data-testid="np-panel">
      <MadeLine made={s.made} />
      <p className={d.outcome === "failed" ? "rv-why" : "mut"} role="status" data-testid="np-result" data-outcome={d.outcome}>
        {doneLine(d)}
        {d.outcome === "created" && d.url && (
          <>
            {" "}
            <button type="button" className="lk" onClick={() => p.onOpenUrl(d.url)} data-testid="np-open">
              {t("review.done.openLink")}
            </button>
          </>
        )}
      </p>
      <div className="rv-actions">
        {d.outcome === "failed" && (
          <Button onClick={p.onGithub} testId="np-github">
            {t("proj.github")}
          </Button>
        )}
        <button type="button" className="lk" onClick={p.onClose} data-testid="np-done">
          {t("proj.done")}
        </button>
      </div>
    </div>
  );
}

export interface NewProjectProps {
  host: NewProjectHost;
  home: string | null;
  open: boolean;
  onClose: () => void;
  /** The shell made the project: the page lists it (the Code page passes SessionsSection's `listFolder`). */
  onMade: (folder: string) => void;
  /** Told true when the panel `cannotStop`, so the page can hold what would take it away (its switch of views), and told false again when
   *  that is over or the panel is gone. */
  onHold?: (holding: boolean) => void;
}

/** New project's panel: closed until `open`, then the folder, what was made, and Make it on GitHub too through its ask. */
export function NewProject({ host, home: given, open, onClose, onMade, onHold }: NewProjectProps) {
  const [step, setStep] = useState<NewStep>({ at: "closed" });
  const asked = useRef<string | null>(null);
  // Which clone the panel is waiting on: a clone that ends after the panel was closed or another clone began is not shown (CodeRabbit on #526).
  const cloning = useRef(0);
  // Generation counter for `projectGithubRepos` so a stale list answer never updates a closed or switched panel.
  const reposGen = useRef(0);
  const [repoPicker, setRepoPicker] = useState<RepoPickerState>({ kind: "idle" });
  const [repoFilter, setRepoFilter] = useState("");
  const loadRepos = useCallback(() => {
    if (!host.projectGithubRepos) {
      setRepoPicker({ kind: "idle" });
      return;
    }
    const mine = ++reposGen.current;
    setRepoPicker({ kind: "loading" });
    void host
      .projectGithubRepos()
      .then(
        (list) => {
          if (reposGen.current !== mine) return;
          setRepoPicker({ kind: "loaded", list });
        },
        (e) => {
          if (reposGen.current !== mine) return;
          setRepoPicker({
            kind: "loaded",
            list: { state: "failed", repos: [], error: e instanceof Error ? e.message : String(e) },
          });
        },
      );
  }, [host]);
  // the home folder, as the sessions know it, else asked of the host once (the sessions read it only once an agent list is read)
  const [homeRead, setHomeRead] = useState<string | null>(null);
  const home = given ?? homeRead;
  useEffect(() => {
    if (given || !open) return;
    let live = true;
    void host
      .home()
      .then((h) => live && setHomeRead(h || null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [given, open, host]);

  // an ask left waiting when the panel closes or goes is taken back
  const drop = useCallback(() => {
    const id = asked.current;
    asked.current = null;
    if (id) void withdrawReviewAsk(host, id);
  }, [host]);
  useEffect(() => drop, [drop]);
  useEffect(() => {
    // the field starts at the home folder (`~/`), and does so once the home folder is known if it was not yet
    if (open) setStep((s) => (s.at === "closed" ? { at: "form", path: home ? "~/" : "", busy: false, why: null } : s.at === "form" && s.path === "" && home ? { ...s, path: "~/" } : s));
    else {
      drop();
      cloning.current++;
      reposGen.current++;
      setRepoPicker({ kind: "idle" });
      setRepoFilter("");
      setStep({ at: "closed" });
    }
  }, [open, home, drop]);
  useEffect(
    () => () => {
      cloning.current++;
      reposGen.current++;
    },
    [],
  );
  // The page holds what would take this panel away for as long as it cannot safely go. One effect says so and lets go: its cleanup runs
  // when the hold ends and when the panel is gone, so a panel that is taken away by some other way never leaves the page held.
  const holding = cannotStop(step);
  useEffect(() => {
    if (!holding) return;
    onHold?.(true);
    return () => onHold?.(false);
  }, [holding, onHold]);

  if (!host.projectNew) return null;

  const close = () => {
    drop();
    cloning.current++;
    reposGen.current++;
    setRepoPicker({ kind: "idle" });
    setRepoFilter("");
    setStep({ at: "closed" });
    onClose();
  };
  const choose = async () => {
    if (step.at === "clone") {
      // a folder chosen to hold the clone: the repository's own folder is made in it, as git does
      const picked = await host.pickFolder(expandHome(step.path, home) || home || "/").catch(() => null);
      if (picked) setStep((s) => (s.at === "clone" ? { ...s, parent: tildeOf(picked, home), path: cloneTarget(s.url, true, tildeOf(picked, home), s.path, ""), own: true, why: null } : s));
      return;
    }
    if (step.at !== "form") return;
    const picked = await host.pickFolder(expandHome(step.path, home) || home || "/").catch(() => null);
    if (picked) setStep((s) => (s.at === "form" ? { ...s, path: tildeOf(picked, home), why: null } : s));
  };
  const make = async () => {
    if (step.at !== "form" || step.busy || !host.projectNew) return;
    const path = expandHome(step.path, home).replace(/\/+$/, "");
    setStep({ ...step, busy: true, why: null });
    try {
      const made = await host.projectNew(path);
      onMade(made.folder);
      setStep({ at: "made", made });
    } catch (e) {
      setStep({ ...step, busy: false, why: e instanceof Error ? e.message : String(e) });
    }
  };
  const fromGithub = () => {
    if (step.at !== "form") return;
    setRepoFilter("");
    setStep({ at: "clone", url: "", path: home ? "~/" : "", own: false, busy: false, progress: null, why: null });
    loadRepos();
  };
  const fromFolder = () => {
    if (step.at !== "clone" || step.busy) return;
    reposGen.current++;
    setRepoPicker({ kind: "idle" });
    setRepoFilter("");
    setStep({ at: "form", path: home ? "~/" : "", busy: false, why: null });
  };
  // The folder follows the repository's name until the person types or chooses one.
  const typeUrl = (url: string) =>
    setStep((s) => (s.at === "clone" ? { ...s, url, path: cloneTarget(url, s.own, s.parent ?? null, s.path, home ? "~/" : ""), why: null } : s));
  const clone = async () => {
    if (step.at !== "clone" || step.busy || !host.projectClone) return;
    const url = step.url.trim();
    const path = expandHome(step.path, home).replace(/\/+$/, "");
    const mine = ++cloning.current;
    setStep({ ...step, busy: true, progress: null, why: null });
    try {
      const made = await host.projectClone(url, path, (progress) => {
        if (cloning.current !== mine) return;
        setStep((s) => (s.at === "clone" && s.busy ? { ...s, progress } : s));
      });
      // The folder is listed whichever panel is showing; only the panel's own state belongs to the attempt that is still current.
      onMade(made.folder);
      if (cloning.current === mine) setStep({ at: "cloned", made });
    } catch (e) {
      if (cloning.current === mine) setStep({ ...step, busy: false, progress: null, why: e instanceof Error ? e.message : String(e) });
    }
  };
  const github = () => {
    if (step.at !== "made" && step.at !== "done") return;
    setStep({ at: "repo", made: step.made, name: nameFor(step.made), isPublic: false, busy: false, why: null });
  };
  const ask = async () => {
    if (step.at !== "repo" || step.busy) return;
    setStep({ ...step, busy: true, why: null });
    try {
      const got = await askRepo(host, step.made.folder, step.name, step.isPublic);
      asked.current = got.id;
      setStep({ at: "ask", made: step.made, ask: got, busy: false, why: null });
    } catch (e) {
      setStep({ ...step, busy: false, why: e instanceof Error ? e.message : String(e) });
    }
  };
  const answer = async (yes: boolean) => {
    if (step.at !== "ask" || step.busy) return;
    const { made, ask: a } = step;
    setStep({ ...step, busy: true, why: null });
    const got = await answerReviewAsk(host, a.id, yes);
    asked.current = null;
    if (!got.ok) {
      setStep({ at: "done", made, done: { outcome: "failed", pushed: false, url: "", number: 0, step: "settle", error: projectWhy(got.refused) } });
      return;
    }
    // a No makes nothing and goes back to what was made, with Make it on GitHub too still beside it
    setStep(got.done.outcome === "declined" ? { at: "made", made } : { at: "done", made, done: got.done });
  };
  const change = () => {
    if (step.at !== "ask") return;
    drop();
    setStep({ at: "repo", made: step.made, name: step.ask.repo, isPublic: step.ask.visibility === "public", busy: false, why: null });
  };
  return (
    <NewProjectView
      step={step}
      home={home}
      canClone={!!host.projectClone}
      repoPicker={repoPicker}
      repoFilter={repoFilter}
      onPath={(path) => setStep((s) => (s.at === "form" ? { ...s, path, why: null } : s.at === "clone" ? { ...s, path, own: true, parent: undefined, why: null } : s))}
      onFromGithub={fromGithub}
      onFromFolder={fromFolder}
      onUrl={typeUrl}
      onRepoFilter={setRepoFilter}
      onPickRepo={typeUrl}
      onRetryRepos={loadRepos}
      onClone={() => void clone()}
      onChoose={() => void choose()}
      onMake={() => void make()}
      onGithub={github}
      onName={(name) => setStep((s) => (s.at === "repo" ? { ...s, name, why: null } : s))}
      onPublic={(isPublic) => setStep((s) => (s.at === "repo" ? { ...s, isPublic, why: null } : s))}
      onAsk={() => void ask()}
      onYes={() => void answer(true)}
      onNo={() => void answer(false)}
      onChange={change}
      onClose={close}
      onOpenUrl={(url) => void openExternal(url).catch(() => undefined)}
    />
  );
}
