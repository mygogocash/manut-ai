// Tasks › Pull requests (item 100): the open requests of every project the person has, one list, sorted by how ready each is
// to merge. The shell reads each repository's list (src-tauri/src/pulls.rs) through the person's own `gh` or `glab`; this file
// knows which repositories (each project folder's remote, once), the order, and when to read again.
//
// The order, readiest first: approved (or asking for no review) with its checks green and no conflict; then checks still
// running; then a review still needed; then changes asked; then checks failing; then a conflict with its base; then drafts. In
// each, the most recently changed first. A request that is several of these is put by the first that holds of: draft, conflict,
// changes asked, checks failing, checks running, review needed.
//
// When it reads: once when the list is shown, then at most once a minute while it is shown and the window is in front, and never
// while it is hidden; coming back reads at once only when the last read is a minute old. The shell answers a list it read within
// the minute without asking the host, and (item 100's part 3) asks GitHub whether a list changed before reading it again.
//
// Whatever is read is also noted for the lanes' rows (pulls.ts `notePulls`), so a lane's pull request shows from the same read.
//
// A project on Azure DevOps, or on a Gitea or Forgejo server (item 100b), is listed too, read only, when its host's CLI is here: the
// shell reads the folder's remote and the list (src-tauri/src/pulls_other.rs); a host whose CLI is not here gives nothing.
import { t, type Key } from "../i18n";
import { maskSecrets } from "../lib/secrets";
import type { TaskHost } from "./host";
import { notePulls, remoteOf } from "./pulls";
import type { CliSource, NamedCheck, OtherHost, OtherRemote, PullRow, TaskChecks } from "./types";

export type Readiness = "ready" | "checks" | "review" | "changes" | "failing" | "conflict" | "draft";
/** The order the list shows them in. */
export const READINESS: readonly Readiness[] = ["ready", "checks", "review", "changes", "failing", "conflict", "draft"];

/** How ready request `p` is to merge (see the top of this file). */
export function readiness(p: Pick<PullRow, "state" | "conflict" | "review" | "checks">): Readiness {
  if (p.state === "draft") return "draft";
  if (p.conflict) return "conflict";
  if (p.review === "changes") return "changes";
  if (p.checks && p.checks.failed > 0) return "failing";
  if (p.checks && p.checks.pending > 0) return "checks";
  if (p.review === "required") return "review";
  return "ready";
}

const MAX_CHECK_NAME = 80;

/** Removes control characters, masks token-like text, collapses whitespace, and caps length on a code-point boundary
 *  so untrusted host check names stay safe and bounded on one row. */
function cleanCheckName(raw: string): string {
  let noCtrl = "";
  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    noCtrl += code < 0x20 || code === 0x7f ? " " : ch;
  }
  const clean = maskSecrets(noCtrl).replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const chars = [...clean];
  return chars.length > MAX_CHECK_NAME ? `${chars.slice(0, MAX_CHECK_NAME).join("")}…` : clean;
}

/** Distinct, sanitized check names matching `state`, keeping arrival order while collapsing case-insensitive duplicates. */
function distinctNames(items: readonly NamedCheck[] | undefined, state: NamedCheck["state"]): string[] {
  if (!items || items.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (item.state !== state) continue;
    const name = cleanCheckName(item.name);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

const CHECK_KEYS = {
  failed: {
    namedOne: "prs.checks.namedOne.failed",
    namedTwo: "prs.checks.namedTwo.failed",
    namedOneMore: "prs.checks.namedOneMore.failed",
    namedTwoMore: "prs.checks.namedTwoMore.failed",
    countOne: "prs.checks.countOne.failed",
    countMany: "prs.checks.countMany.failed",
  },
  running: {
    namedOne: "prs.checks.namedOne.running",
    namedTwo: "prs.checks.namedTwo.running",
    namedOneMore: "prs.checks.namedOneMore.running",
    namedTwoMore: "prs.checks.namedTwoMore.running",
    countOne: "prs.checks.countOne.running",
    countMany: "prs.checks.countMany.running",
  },
  passed: {
    namedOne: "prs.checks.namedOne.passed",
    namedTwo: "prs.checks.namedTwo.passed",
    countOne: "prs.checks.countOne.passed",
    countMany: "prs.checks.countMany.passed",
  },
} as const;

function activeClause(kind: "failed" | "running", count: number, names: readonly string[], allowMore: boolean): string {
  if (count <= 0) return "";
  const keys = CHECK_KEYS[kind];
  if (names.length === 0) return count === 1 ? t(keys.countOne) : t(keys.countMany, { n: count });
  if (count === 1) return t(keys.namedOne, { name: names[0] });
  if (count === 2 && names.length >= 2) return t(keys.namedTwo, { a: names[0], b: names[1] });
  if (!allowMore) return t(keys.countMany, { n: count });
  // Keep at least one remaining check behind "and N more" when duplicate or unnamed checks make distinct names shorter than count.
  const shown = names.slice(0, Math.min(2, count - 1));
  const rest = count - shown.length;
  return shown.length === 1
    ? t(keys.namedOneMore, { name: shown[0], n: rest })
    : t(keys.namedTwoMore, { a: shown[0], b: shown[1], n: rest });
}

function passedClause(count: number, names: readonly string[]): string {
  if (count <= 0) return "";
  if (count === 1 && names.length >= 1) return t(CHECK_KEYS.passed.namedOne, { name: names[0] });
  if (count === 2 && names.length >= 2) return t(CHECK_KEYS.passed.namedTwo, { a: names[0], b: names[1] });
  return count === 1 ? t(CHECK_KEYS.passed.countOne) : t(CHECK_KEYS.passed.countMany, { n: count });
}

/** The checks of a request in words, and the meaning its colour carries: a row of the list, and the lane's top bar beside its Merge
 *  (item 167e), say them alike. Names the failing check when the list read carried check names (item 237r), falling back to a count
 *  when the host did not. */
export function checksWord(p: { checks?: TaskChecks | null }): { text: string; tone: "ok" | "fail" | "run" | "none" } {
  const c = p.checks;
  if (!c || c.total === 0) return { text: t("prs.checks.none"), tone: "none" };
  if (c.failed > 0) {
    const failed = distinctNames(c.items, "failed");
    if (failed.length > 0) {
      const text =
        c.failed === 1
          ? t("prs.checks.namedFailedShort", { name: failed[0] })
          : t("prs.checks.namedFailedMoreShort", { name: failed[0], n: c.failed - 1 });
      return { text, tone: "fail" };
    }
    return { text: t("prs.checks.failing", { n: c.failed }), tone: "fail" };
  }
  if (c.pending > 0) return { text: t("prs.checks.running", { n: c.pending }), tone: "run" };
  return { text: t("prs.checks.passed"), tone: "ok" };
}

/** The named checks summary drawn on a lane's row beside its pull request link (item 237r, e.g.
 *  "lint failed. Tests passed."). Falls back to the count-only wording on hosts without check names,
 *  and returns null when checks are unknown or empty so the row stays uncluttered. */
export function checksLine(checks: TaskChecks | null | undefined): { text: string; tone: "ok" | "fail" | "run" } | null {
  if (!checks || checks.total === 0) return null;
  const failed = distinctNames(checks.items, "failed");
  const pending = distinctNames(checks.items, "pending");
  const passed = distinctNames(checks.items, "passed");
  const hasNames = failed.length > 0 || pending.length > 0 || passed.length > 0;
  if (!hasNames) {
    const word = checksWord({ checks });
    return word.tone === "none" ? null : { text: word.text, tone: word.tone };
  }
  if (checks.failed > 0) {
    const parts = [
      activeClause("failed", checks.failed, failed, true),
      activeClause("running", checks.pending, pending, false),
      passedClause(checks.passed, passed),
    ].filter(Boolean);
    return { text: parts.join(" "), tone: "fail" };
  }
  if (checks.pending > 0) {
    const parts = [
      activeClause("running", checks.pending, pending, true),
      passedClause(checks.passed, passed),
    ].filter(Boolean);
    return { text: parts.join(" "), tone: "run" };
  }
  if (checks.passed === 1 && passed.length >= 1) return { text: t(CHECK_KEYS.passed.namedOne, { name: passed[0] }), tone: "ok" };
  if (checks.passed === 2 && passed.length >= 2) return { text: t(CHECK_KEYS.passed.namedTwo, { a: passed[0], b: passed[1] }), tone: "ok" };
  return { text: t("prs.checks.passed"), tone: "ok" };
}

/** The review of a request in words ("" when none is asked, or the list did not say). */
export const reviewWord = (p: { review?: PullRow["review"] }): string => (p.review ? t(`prs.review.${p.review}` as Key) : "");

/** A request on the list, with the repository it is in and the project folder it was listed for. */
export interface BoardRow {
  source: CliSource;
  repo: string;
  /** The first project folder of the repository, where the shell is asked to act for the request. */
  folder: string;
  /** Every project folder that is a checkout of the repository now, in path order (two clones of one repository are two projects, each
   *  with source-control choices of its own, lib/sourceControl.ts), which `folder` was one of when the row was made. Empty when none is
   *  any more: the folder map moved while the read ran, or after the row was kept (`retainedPull`), and then no project's own choices
   *  apply to the request, only every project's (code/PullMerge.tsx). A row with no list at all was made before the folders were found. */
  folders?: readonly string[];
  pull: PullRow;
}

/** A request on another host's list (item 100b): read only, with the host as the row names it and the project folder it is of. */
export interface OtherRow extends OtherRemote {
  folder: string;
  pull: PullRow;
}

/** `rows` readiest first, then the most recently changed, then by repository and number so the order never jumps. */
export function sortRows<T extends Pick<BoardRow, "repo" | "pull">>(rows: readonly T[]): T[] {
  const rank = (r: Pick<BoardRow, "pull">) => READINESS.indexOf(readiness(r.pull));
  return [...rows].sort((a, b) => rank(a) - rank(b) || (b.pull.updated || b.pull.created) - (a.pull.updated || a.pull.created) || a.repo.localeCompare(b.repo) || a.pull.number - b.pull.number);
}

/** A list is read again no sooner than this. */
export const REFRESH_MS = 60_000;

/** Whether to read again now: shown, and never read or last read a minute ago. */
export const due = (last: number | null, now: number, visible: boolean): boolean => visible && (last === null || now - last >= REFRESH_MS);

export interface BoardState {
  rows: BoardRow[];
  /** Other hosts' requests (item 100b), read only, in the same order. */
  others: OtherRow[];
  /** The repositories whose list failed, with the shell's line. */
  errors: { source: CliSource | OtherHost; repo: string; error: string }[];
  /** The projects' repositories, once read (null: not yet). */
  repos: { source: CliSource; repo: string; folder: string }[] | null;
  /** The projects' repositories on other hosts whose CLI is here (none until read). */
  otherRepos: (OtherRemote & { folder: string })[];
  /** Each project folder's repository, `<source>:<repo>` (lower case), for telling a lane's request by its folder. */
  folders: Record<string, string>;
  loading: boolean;
  /** When the lists were last read (ms), or null. */
  at: number | null;
}

const EMPTY: BoardState = { rows: [], others: [], errors: [], repos: null, otherRepos: [], folders: {}, loading: false, at: null };

/** A repository as `BoardState.folders` names it. */
export const repoKey = (source: CliSource, repo: string): string => `${source}:${repo.toLowerCase()}`;

/** Every project folder of `folders` (`BoardState.folders`) that is a checkout of `repo` of `source`, in path order, so the same
 *  folders come first whichever the app listed first this run. */
export const foldersOfRepo = (folders: Readonly<Record<string, string>>, source: CliSource, repo: string): string[] => {
  const key = repoKey(source, repo);
  return Object.keys(folders)
    .filter((f) => folders[f] === key)
    .sort();
};

/** The list of every project's open requests, and when to read it again. It uses the host it is given and keeps nothing on disk. */
export class BoardWatch {
  private state: BoardState = EMPTY;
  private listeners = new Set<() => void>();
  private projects: string[] = [];
  private reading: Promise<void> | null = null;
  private gen = 0;

  constructor(
    private host: TaskHost,
    private visible: () => boolean,
    private now: () => number = Date.now,
  ) {}

  get = (): BoardState => this.state;

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };

  private set(patch: Partial<BoardState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  /** The projects shown changed: their repositories are found again and the list read. */
  async setProjects(projects: readonly string[]): Promise<void> {
    const next = [...new Set(projects.filter(Boolean))];
    if (next.join("\n") === this.projects.join("\n") && this.state.repos !== null) return;
    this.projects = next;
    const gen = ++this.gen;
    // a folder whose remote is not on GitHub or GitLab is asked of the other hosts' reader, which answers only when that host's CLI
    // is here
    const otherOf = this.host.otherRemote?.bind(this.host);
    const found = await Promise.all(
      next.map(async (folder) => {
        const remote = await remoteOf(this.host, folder);
        const other = remote || !otherOf ? null : await otherOf(folder).catch(() => null);
        return { folder, remote, other };
      }),
    );
    if (gen !== this.gen) return;
    const seen = new Set<string>();
    const repos: BoardState["repos"] = [];
    const otherRepos: BoardState["otherRepos"] = [];
    const folders: Record<string, string> = {};
    for (const { folder, remote, other } of found) {
      if (other) {
        const key = `${other.host}:${other.name}:${other.repo}`.toLowerCase();
        if (!seen.has(key)) otherRepos.push({ ...other, folder });
        seen.add(key);
      }
      if (!remote) continue;
      const key = repoKey(remote.source, remote.repo);
      folders[folder] = key;
      if (seen.has(key)) continue;
      seen.add(key);
      repos.push({ source: remote.source, repo: remote.repo, folder });
    }
    this.set({ repos, otherRepos, folders });
    await this.read();
  }

  /** Reads now when it is due (the minute's timer, the window coming back). */
  tick(): Promise<void> {
    return due(this.state.at, this.now(), this.visible()) ? this.read() : Promise.resolve();
  }

  /** Reads every repository's list now (one read at a time: a second ask while one runs waits for it). */
  read(): Promise<void> {
    if (this.reading) return this.reading;
    const repos = this.state.repos ?? [];
    const board = this.host.board?.bind(this.host);
    if (!board) return Promise.resolve();
    const otherBoard = this.host.otherBoard?.bind(this.host);
    this.set({ loading: true });
    this.reading = (async () => {
      const at = this.now();
      const rows: BoardRow[] = [];
      const others: OtherRow[] = [];
      const errors: BoardState["errors"] = [];
      await Promise.all([
        ...repos.map(async (r) => {
          try {
            const b = await board(r.source, r.repo);
            // the clones of the repository are named when the rows publish (below), not now
            for (const pull of b.items) rows.push({ ...r, pull });
            notePulls(r.source, r.repo, b.items, at, !b.more);
          } catch (e) {
            errors.push({ source: r.source, repo: r.repo, error: e instanceof Error ? e.message : String(e) });
          }
        }),
        ...(otherBoard ? this.state.otherRepos : []).map(async (r) => {
          try {
            const b = await otherBoard!(r.folder);
            // the shell reads the folder again: a list of another repository than the one found is not shown
            if (b && b.host === r.host && b.repo === r.repo) for (const pull of b.items) others.push({ host: r.host, name: r.name, repo: r.repo, folder: r.folder, pull });
          } catch (e) {
            errors.push({ source: r.host, repo: r.repo, error: e instanceof Error ? e.message : String(e) });
          }
        }),
      ]);
      // A row is the repository's, which every clone of it holds: each keeps its own source-control choices (code/PullMerge.tsx). The
      // clones are those the folder map names when the rows publish, and not when the repository answered: `setProjects` stores a new
      // map and then joins the read that is running, so a clone added meanwhile (CodeRabbit's finding on PR 151) would otherwise be left
      // out of rows that stand until the next read, and its choices not applied to them. The list is on every row, empty when the map
      // has no clone of the repository by now, and never left out: a row with none would be read as made before the folders were found
      // and follow the choices of the folder it was listed for, which may be the one that left the map (item 99d, CodeRabbit's finding
      // on PR 151).
      const folders = this.state.folders;
      const rowsWithClones = rows.map((r) => ({ ...r, folders: foldersOfRepo(folders, r.source, r.repo) }));
      this.set({ rows: sortRows(rowsWithClones), others: sortRows(others), errors, loading: false, at });
    })().finally(() => {
      this.reading = null;
    });
    return this.reading;
  }
}

/** The row of request `number` of `repo`, if the list has it. */
export const rowOf = (rows: readonly BoardRow[], source: CliSource, repo: string, number: number): BoardRow | undefined =>
  rows.find((r) => r.source === source && r.repo.toLowerCase() === repo.toLowerCase() && r.pull.number === number);
