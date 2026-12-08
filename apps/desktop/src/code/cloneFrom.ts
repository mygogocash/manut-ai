// Open an existing project from GitHub (item 258 & 258b): what the page checks of the typed address before the shell does,
// plus pure readers for the `gh repo list` response, repository filtering, and `git clone --progress` stderr parsing.
// The shell reads every address again with the same rules (src-tauri/src/repo_clone.rs `parse`) and passes on only an address
// it made itself; this copy decides nothing about safety.

/** The git clone --progress stages streamed from the shell (mirrors src-tauri/src/repo_clone.rs `CloneStage`). */
export type CloneStage = "enumerating" | "counting" | "compressing" | "receiving" | "resolving" | "updating";

/** One percentage update streamed from `git clone --progress` (`0..=100`). */
export interface CloneProgress {
  readonly stage: CloneStage;
  readonly percent: number;
}

/** One validated GitHub repository listed through `gh repo list` (mirrors src-tauri/src/repo_clone.rs `GithubRepo`). */
export interface GithubRepo {
  readonly fullName: string;
  readonly owner: string;
  readonly name: string;
  readonly description: string;
  readonly private: boolean;
  readonly updatedAt: string;
}

/** Outcome of asking the shell to read the person's GitHub repositories through `gh`. */
export type RepoListState = "ready" | "not_installed" | "not_signed_in" | "failed";

/** The shell's answer to `project_github_repos`. */
export interface GithubRepoList {
  readonly state: RepoListState;
  readonly repos: readonly GithubRepo[];
  readonly error: string;
}

/** Upper bound matching `repo_clone::REPO_LIST_LIMIT` so the UI never processes an unbounded payload. */
export const GITHUB_REPO_LIST_MAX = 100;

const CLONE_STAGES = new Set<string>(["enumerating", "counting", "compressing", "receiving", "resolving", "updating"]);
const REPO_LIST_STATES = new Set<string>(["ready", "not_installed", "not_signed_in", "failed"]);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** `{ owner, repo }` of `https://github.com/owner/repo` (`.git` or a slash after it allowed) or `owner/repo`, or null for anything else. */
export function readGithubRepo(text: string): { owner: string; repo: string } | null {
  const t = text.trim();
  const rest = t.replace(/^https:\/\/(www\.)?github\.com\//, "").replace(/\/+$/, "").replace(/\.git$/, "");
  const parts = rest.split("/");
  if (parts.length !== 2) return null;
  const [owner, repo] = parts;
  const ownerOk = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(owner);
  const repoOk = /^[A-Za-z0-9._-]{1,100}$/.test(repo) && repo !== "." && repo !== "..";
  return ownerOk && repoOk ? { owner, repo } : null;
}

/** The folder a clone of `text` starts with: the repository's name under `base` (the home folder as `~` when none is chosen), or "". */
export function cloneFolder(text: string, base = "~"): string {
  const r = readGithubRepo(text);
  return r ? `${base.replace(/\/+$/, "")}/${r.repo}` : "";
}

/** The folder a clone's field shows. A folder typed by hand (`own` with no `parent`) is kept as typed. A parent the person chose is kept
 *  apart from the address, so the repository's name is put under it whenever it becomes known and the parent itself is never the target
 *  (CodeRabbit on #526). With neither, the name follows the address under the home folder. */
export function cloneTarget(url: string, own: boolean, parent: string | null, path: string, homeField: string): string {
  if (parent) return cloneFolder(url, parent) || parent;
  if (own) return path;
  return cloneFolder(url, "~") || homeField;
}

/** Parses one CR/LF-delimited line of `git clone --progress` stderr into a stage and percentage (`0..=100`).
 *  Mirrors `repo_clone::parse_progress_line` in Rust so pure unit tests verify the exact same rules on both sides. */
export function parseGitCloneProgress(line: string): CloneProgress | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const body = trimmed.startsWith("remote:") ? trimmed.slice("remote:".length).trimStart() : trimmed;
  const colon = body.indexOf(":");
  if (colon <= 0) return null;
  const label = body.slice(0, colon).trim();
  let stage: CloneStage | null = null;
  if (label === "Enumerating objects") stage = "enumerating";
  else if (label === "Counting objects") stage = "counting";
  else if (label === "Compressing objects") stage = "compressing";
  else if (label === "Receiving objects") stage = "receiving";
  else if (label === "Resolving deltas") stage = "resolving";
  else if (label === "Updating files") stage = "updating";
  if (!stage) return null;
  const rest = body.slice(colon + 1).trimStart();
  const match = /^([0-9]{1,3})%/.exec(rest);
  if (!match) return null;
  const percent = Number(match[1]);
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) return null;
  return { stage, percent };
}

/** Validates one `CloneProgress` payload arriving over the Tauri IPC channel. */
export function readCloneProgress(v: unknown): CloneProgress | null {
  if (!isObj(v) || typeof v.stage !== "string" || !CLONE_STAGES.has(v.stage)) return null;
  if (typeof v.percent !== "number" || !Number.isInteger(v.percent) || v.percent < 0 || v.percent > 100) return null;
  return { stage: v.stage as CloneStage, percent: v.percent };
}

/** Validates the shell's `project_github_repos` response, re-checking every `full_name` through `readGithubRepo`. */
export function readGithubRepoList(v: unknown): GithubRepoList | null {
  if (!isObj(v) || typeof v.state !== "string" || !REPO_LIST_STATES.has(v.state)) return null;
  const rawRepos = Array.isArray(v.repos) ? v.repos : [];
  const seen = new Set<string>();
  const repos: GithubRepo[] = [];
  for (const item of rawRepos) {
    if (repos.length >= GITHUB_REPO_LIST_MAX) break;
    if (!isObj(item)) continue;
    const rawFull = typeof item.full_name === "string" ? item.full_name : typeof item.fullName === "string" ? item.fullName : "";
    const parsed = readGithubRepo(rawFull);
    if (!parsed) continue;
    const fullName = `${parsed.owner}/${parsed.repo}`;
    const key = fullName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    repos.push({
      fullName,
      owner: parsed.owner,
      name: parsed.repo,
      description: typeof item.description === "string" ? item.description : "",
      private: item.private === true,
      updatedAt: typeof item.updated_at === "string" ? item.updated_at : typeof item.updatedAt === "string" ? item.updatedAt : "",
    });
  }
  return {
    state: v.state as RepoListState,
    repos,
    error: typeof v.error === "string" ? v.error : "",
  };
}

/** Filters listed repositories by all whitespace-separated case-insensitive words across `fullName` and `description`. */
export function filterGithubRepos(repos: readonly GithubRepo[], query: string): readonly GithubRepo[] {
  const words = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 0);
  if (words.length === 0) return repos;
  return repos.filter((r) => {
    const hay = `${r.fullName} ${r.description}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
