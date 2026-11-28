// The Tasks page: open issues and pull / merge requests of one repository, from GitHub or GitLab through the person's
// own CLI (the desktop shell's tasks_* commands), read-only; Linear through the bot (connect screen). A row opens a
// read-only drawer; "Start in thread" hands the item to a bot, "Open terminal here" opens a TERMINALS shell in the
// repository's folder. manut writes nothing to GitHub, GitLab or Linear (BOUNDARY rule 33). The scope toggle at the top
// switches to "나" (Me, MeView.tsx): my pull requests, reviews, issues and mentions across repositories and the GitHub
// accounts chosen in Settings › Accounts; and to Pull requests (PullsView.tsx, item 100): every project's open requests by how
// ready each is to merge, with Merge through the lane's own ask.
//
// After Orca's task page (stablyai/orca, MIT License, Copyright (c) 2026 Lovecast Inc.: task-page/TaskPage.tsx,
// SourceBar.tsx, ProviderFilters.tsx, ListChrome.tsx, PaginationBar.tsx); the layout is ported, the code is manut's.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../state/store";
import { t, type Key } from "../i18n";
import { CloseIcon, IconButton, Popover, PrIcon, SearchIcon, Spinner } from "../ui";
import { Icon, type IconName } from "../ui/icons";

/** Each scope's icon of the set (item 122: every switch led by an icon). */
const SCOPE_ICON: Record<"repo" | "me" | "pulls", IconName> = { repo: "folder", me: "user", pulls: "git-pull-request" };
import { BotChip } from "../pages/kit";
import { Markdown } from "../chat/parts/Markdown";
import { CopyButton } from "../chat/parts/Copy";
import { openExternal } from "../lib/openExternal";
import { addTerminalTab, getTermPanel, setTerminalCwd } from "../terminal/state";
import { taskHost } from "./host";
import { clearOpen, getTasks, setFilter, setKind, setPage, setRepo, setRepoAccount, setScope, setSource, useTasks } from "./state";
import { notePulls } from "./pulls";
import { accountsOnHost, pickRepoAccount } from "./me";
import { MeView, AccountDot } from "./MeView";
import { PullsView } from "./PullsView";
import { getHost } from "../sessions/host";
import { getSessions } from "../sessions/sessions";
import { SourceMark, IssueMark } from "./marks";
import { threadTitle } from "./message";
import { selectAllIssues, startTaskLane, startTaskLanes, toggleIssue } from "./lanes";
import { TaskAgentPicker, useTaskAgent } from "./TaskLanes";
import { SOURCE_NAME } from "./TasksBar";
import { FILTERS, KINDS, SOURCES, accountId, repoOk, type ChosenAccount, type CliSource, type CliStatus, type TaskDetail, type TaskItem, type TaskPage as TPage } from "./types";
import "./tasks.css";

const FILTER_KEY: Record<string, Key> = { open: "tasks.f.open", assigned: "tasks.f.assigned", created: "tasks.f.created", mentioned: "tasks.f.mentioned" };

/** "now", "5m", "3h", "2d", "4mo", "1y": how long ago. */
export function ago(ts: number, nowMs = Date.now()): string {
  if (!ts) return "";
  const s = Math.max(0, Math.floor(nowMs / 1000 - ts));
  if (s < 60) return t("time.nowShort");
  if (s < 3600) return t("unit.m", { n: Math.floor(s / 60) });
  if (s < 86_400) return t("unit.h", { n: Math.floor(s / 3600) });
  if (s < 30 * 86_400) return t("unit.d", { n: Math.floor(s / 86_400) });
  if (s < 365 * 86_400) return t("tasks.mo", { n: Math.floor(s / (30 * 86_400)) });
  return t("tasks.y", { n: Math.floor(s / (365 * 86_400)) });
}

const initials = (who: string) => (who.replace(/[^A-Za-z0-9]/g, "").slice(0, 2) || "?").toUpperCase();

/** A label in its own colour as a thin outline and dot (never a filled badge). */
function LabelChip({ name, color }: { name: string; color: string }) {
  const c = /^[0-9a-fA-F]{6}$/.test(color) ? `#${color}` : "var(--quiet)";
  return (
    <span className="tk-label" title={name}>
      <i style={{ background: c }} />
      {name}
    </span>
  );
}

function ChecksPill({ item }: { item: TaskItem }) {
  const c = item.checks;
  if (!c) return null;
  const tone = c.total === 0 ? "none" : c.failed ? "fail" : c.pending ? "pending" : "ok";
  const text =
    c.total === 0 ? t("tasks.checks.none") : c.failed ? t("tasks.checks.failing", { n: c.failed }) : c.pending ? t("tasks.checks.pending", { n: c.pending }) : t("tasks.checks.passing", { n: c.passed, total: c.total });
  return (
    <span className="tk-checks" data-tone={tone} data-testid="tasks-checks">
      {text}
    </span>
  );
}

export function StateMark({ item, kind }: { item: TaskItem; kind: "issues" | "prs" }) {
  return kind === "prs" ? <PrIcon state={item.state === "closed" || item.state === "merged" || item.state === "draft" ? item.state : "open"} size={13} /> : <IssueMark state={item.state} />;
}

/** The folder the open thread (else the terminal panel's front tab) works in: where the default repository comes from. */
function useContextFolder(): string | null {
  const s = useStore();
  const bot = s.selectedBot;
  const thread = s.ui.thread;
  const threadCwd = bot && thread ? ((s.threads[bot] ?? []).find((r) => r.thread === thread)?.cwd ?? null) : null;
  if (threadCwd) return threadCwd;
  const tp = getTermPanel();
  return tp.tabs.find((x) => x.key === tp.active)?.cwd ?? tp.cwd ?? null;
}

function RepoPicker({ source, repo, recent, onPick }: { source: CliSource; repo: string; recent: string[]; onPick: (r: string) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const ok = repoOk(source, text.trim());
  const pick = (r: string) => {
    onPick(r);
    setOpen(false);
    setText("");
  };
  return (
    <span className="pg-chipwrap">
      <button type="button" className="tk-repo" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)} data-testid="tasks-repo">
        <SourceMark source={source} size={12} />
        {/* a repository's name is set as code; the words asking for one are not */}
        <span className={repo ? "tk-repo-name" : undefined}>{repo || t("tasks.pickRepo")}</span>
      </button>
      <Popover open={open} onClose={() => setOpen(false)} align="left" width={280} label={t("tasks.pickRepo")}>
        <form
          className="tk-repo-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (ok) pick(text.trim());
          }}
        >
          <input
            autoFocus
            className="tk-repo-in"
            value={text}
            placeholder={source === "github" ? t("tasks.repoPhGh") : t("tasks.repoPhGl")}
            aria-label={t("tasks.pickRepo")}
            onChange={(e) => setText(e.target.value)}
            data-testid="tasks-repo-input"
          />
          <button type="submit" className="tk-btn" disabled={!ok} data-testid="tasks-repo-go">
            {t("tasks.show")}
          </button>
        </form>
        {recent.length > 0 && (
          <div className="tk-repo-list" role="listbox">
            {recent.map((r) => (
              <button key={r} type="button" role="option" aria-selected={r === repo} className={r === repo ? "on" : undefined} onClick={() => pick(r)}>
                {r}
              </button>
            ))}
          </div>
        )}
      </Popover>
    </span>
  );
}

/** "이 저장소" on GitHub with accounts chosen: which one the list is read as (the automatic pick, or the person's). */
function RepoAccountChip({ accounts, using, picked }: { accounts: ChosenAccount[]; using: string | null; picked: string | null }) {
  const [open, setOpen] = useState(false);
  const cur = accounts.find((a) => accountId(a) === using);
  const pick = (id: string | null) => {
    setRepoAccount(id);
    setOpen(false);
  };
  return (
    <span className="pg-chipwrap">
      <button type="button" className="tk-repo tk-acct" aria-haspopup="listbox" aria-expanded={open} title={t("tasks.me.readAs")} onClick={() => setOpen((o) => !o)} data-testid="tasks-repo-account">
        {cur ? <AccountDot color={cur.color} /> : null}
        <span>{cur ? cur.login : t("tasks.me.ghActive")}</span>
      </button>
      <Popover open={open} onClose={() => setOpen(false)} align="left" width={240} label={t("tasks.me.readAs")}>
        <div className="tk-repo-list" role="listbox">
          <button type="button" role="option" aria-selected={!picked} className={!picked ? "on" : undefined} onClick={() => pick(null)} data-testid="tasks-repo-account-auto">
            {t("tasks.me.ghActive")}
          </button>
          {accounts.map((a) => (
            <button key={accountId(a)} type="button" role="option" aria-selected={picked === accountId(a)} className={picked === accountId(a) ? "on" : undefined} onClick={() => pick(accountId(a))} data-testid={`tasks-repo-account-${a.login}`}>
              <AccountDot color={a.color} /> {a.login} · {a.host}
            </button>
          ))}
        </div>
      </Popover>
    </span>
  );
}

export function openShellAt(folder: string | null) {
  setTerminalCwd(folder);
  addTerminalTab();
}

export function TasksPage() {
  const s = useStore();
  const tk = useTasks();
  const host = taskHost();
  const ctx = useContextFolder();
  const cli: CliSource | null = tk.source === "linear" ? null : tk.source;
  const repo = cli ? tk.repo[cli] : "";
  // GitHub, read as a chosen account: the person's pick, else the one whose login owns the repository, else gh's own
  const account = cli === "github" && repo ? pickRepoAccount(tk.accounts, tk.repoAccount, repo.split("/")[0]) : null;
  const [status, setStatus] = useState<Partial<Record<CliSource, CliStatus>>>({});
  const [page, setPageData] = useState<TPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<TaskItem | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState("");
  const [, setCapacity] = useState(0);
  const agentPick = useTaskAgent();
  const mounted = useRef(true);
  const generation = useRef(0);
  useEffect(() => {
    mounted.current = true;
    const sessions = getSessions();
    const update = () => setCapacity((n) => n + 1);
    void sessions.readHelpersAtOnce().then(() => { if (mounted.current) update(); });
    const off = sessions.onHelperRuns(update);
    return () => { mounted.current = false; off(); };
  }, []);
  useEffect(() => {
    setSelected([]);
    setStartError("");
    setStarting(false);
    generation.current += 1;
  }, [cli, repo, tk.kind, tk.scope, tk.filter, tk.page, account]);

  // the CLI's status, once per source shown
  useEffect(() => {
    if (!cli || status[cli]) return;
    void host.status(cli).then((st) => setStatus((m) => ({ ...m, [cli]: st })), () => setStatus((m) => ({ ...m, [cli]: { installed: false, signed_in: false } })));
  }, [cli, status, host]);

  // the default repository: the open thread's (or terminal's) folder's remote, when it is on this source
  const asked = useRef<string | null>(null);
  useEffect(() => {
    if (!ctx || asked.current === ctx) return;
    asked.current = ctx;
    void host.remote(ctx).then((r) => {
      if (!r) return;
      setRepo(r.source, r.repo, ctx);
      if (tk.source !== "linear" && tk.source !== r.source && !tk.repo[tk.source]) setSource(r.source);
    }, () => undefined);
  }, [ctx, host, tk.source, tk.repo]);

  const st = cli ? status[cli] : undefined;
  const ready = !!cli && !!repo && !!st?.installed && !!st?.signed_in;
  const load = useCallback(async () => {
    if (!cli || !repo) return;
    setLoading(true);
    setErr(null);
    try {
      const got = await host.list(cli, repo, tk.kind, tk.filter, tk.page, account ?? undefined);
      setPageData(got);
      // What this page has read of a repository's pull requests is what the Code page's lane rows match their branch to (pulls.ts). It is
      // noted here, where the request's own repository is in hand. A lane's row that sent the person here has its request selected.
      if (tk.kind === "prs") notePulls(cli, repo, got.items, Date.now(), tk.filter === "open" && tk.page === 0 && !got.more);
      const want = getTasks().open;
      if (want !== null) {
        const hit = got.items.find((i) => i.number === want);
        if (hit) setSel(hit);
        clearOpen();
      }
    } catch (e) {
      setPageData(null);
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [cli, repo, tk.kind, tk.filter, tk.page, host, account]);
  useEffect(() => {
    if (ready) void load();
    else setPageData(null);
  }, [ready, load]);
  useEffect(() => setSel(null), [cli, repo, tk.kind]);
  // a request a lane's row asked for is dropped when the page is left, so a later visit does not select it by surprise
  useEffect(() => clearOpen, []);
  const needle = q.trim().toLowerCase();
  const rows = useMemo(
    () => (page?.items ?? []).filter((i) => !needle || i.title.toLowerCase().includes(needle) || `#${i.number}`.includes(needle) || i.labels.some((l) => l.name.toLowerCase().includes(needle))),
    [page, needle],
  );
  const folder = cli && repo ? (tk.folders[`${cli}:${repo}`] ?? null) : null;
  const filters = cli === "gitlab" ? FILTERS.filter((f) => f !== "mentioned") : FILTERS;
  const counts = getSessions().taskLaneCounts(selected.length);
  const startSelected = async () => {
    if (!cli || !folder || !agentPick.agent || starting) return;
    setStarting(true);
    setStartError("");
    const agent = agentPick.agent;
    const version = generation.current;
    try {
      await startTaskLanes(getSessions(), agent, folder, selected, (number) => host.view(cli, repo, "issues", number, account ?? undefined), () => mounted.current && version === generation.current);
      if (mounted.current && version === generation.current) setSelected([]);
    } catch (e) {
      if (mounted.current && version === generation.current) setStartError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mounted.current && version === generation.current) setStarting(false);
    }
  };

  return (
    <div className="pg tk" data-testid="tasks-page">
      <header className="head pg-head tk-head" data-testid="header">
        <span className="head-title">{t("tasks.title")}</span>
        <div className="tk-seg tk-scope" role="group" aria-label={t("tasks.scope")}>
          {(["repo", "me", "pulls"] as const).map((sc) => (
            <button key={sc} type="button" className={tk.scope === sc ? "on" : undefined} aria-pressed={tk.scope === sc} onClick={() => setScope(sc)} data-testid={`tasks-scope-${sc}`}>
              <Icon name={SCOPE_ICON[sc]} className="tk-seg-ic" />
              {sc === "repo" ? t("tasks.scope.repo") : sc === "me" ? t("tasks.scope.me") : t("tasks.scope.pulls")}
            </button>
          ))}
        </div>
        {tk.scope === "repo" && <nav className="tk-src" aria-label={t("tasks.sources")}>
          {SOURCES.map((src) => (
            <button key={src} type="button" className={`tk-src-b${tk.source === src ? " on" : ""}`} aria-pressed={tk.source === src} onClick={() => setSource(src)} data-testid={`tasks-src-${src}`}>
              <SourceMark source={src} size={12} />
              {SOURCE_NAME[src]}
            </button>
          ))}
        </nav>}
        <div className="head-right">
          <IconButton label={t("tasks.close")} onClick={() => s.closeSettings()}>
            <CloseIcon />
          </IconButton>
        </div>
      </header>
      {tk.scope === "me" ? (
        <MeView />
      ) : tk.scope === "pulls" ? (
        <PullsView host={host} merge={getHost()} />
      ) : cli ? (
        <div className={`tk-body${sel ? " has-detail" : ""}`}>
          <div className="tk-main">
            <div className="tk-chrome">
              <RepoPicker source={cli} repo={repo} recent={tk.recent[cli]} onPick={(r) => setRepo(cli, r)} />
              {cli === "github" && accountsOnHost(tk.accounts).length > 0 && <RepoAccountChip accounts={accountsOnHost(tk.accounts)} using={account} picked={tk.repoAccount} />}
              <div className="tk-seg" role="group" aria-label={t("tasks.kind")}>
                {KINDS.map((k) => (
                  <button key={k} type="button" className={tk.kind === k ? "on" : undefined} aria-pressed={tk.kind === k} onClick={() => setKind(k)} data-testid={`tasks-kind-${k}`}>
                    {k === "issues" ? t("tasks.issues") : cli === "gitlab" ? t("tasks.mrs") : t("tasks.prs")}
                  </button>
                ))}
              </div>
              <div className="tk-seg" role="group" aria-label={t("tasks.filter")}>
                {filters.map((f) => (
                  <button key={f} type="button" className={tk.filter === f ? "on" : undefined} aria-pressed={tk.filter === f} onClick={() => setFilter(f)} data-testid={`tasks-f-${f}`}>
                    {t(FILTER_KEY[f])}
                  </button>
                ))}
              </div>
              <label className="tk-search">
                <SearchIcon />
                <input type="search" value={q} placeholder={t("tasks.search")} aria-label={t("tasks.search")} onChange={(e) => setQ(e.target.value)} data-testid="tasks-search" />
              </label>
            </div>
            {tk.kind === "issues" && ready && (rows.length > 0 || selected.length > 0) && (
              <div className="tk-selection" data-testid="tasks-selection">
                <label><input type="checkbox" checked={rows.length > 0 && rows.every((r) => selected.includes(r.number))} disabled={!rows.length || starting || loading} onChange={() => setSelected((v) => selectAllIssues(v, rows))} data-testid="tasks-select-all" />{t("tasks.lanes.all")}</label>
                {selected.length > 0 && <>
                  <TaskAgentPicker value={agentPick} testId="tasks-lanes-agent" />
                  <button type="button" className="tk-btn primary" disabled={!agentPick.agent || !folder || starting || loading} title={!folder ? t("tasks.notCloned") : undefined} onClick={() => void startSelected()} data-testid="tasks-start-lanes">{t("tasks.lanes.start", { n: selected.length })}</button>
                  <span role="status" data-testid="tasks-lanes-counts">{t("tasks.lanes.counts", { now: counts.now, waiting: counts.waiting })} {t("helpers.atOnce", { n: getSessions().helpersAtOnce() ?? 2 })}</span>
                </>}
                {startError && <span className="tk-err" role="alert">{t("page.failed", { error: startError })}</span>}
              </div>
            )}
            <div className="tk-list" data-testid="tasks-list">
              {!st ? (
                <div className="tk-empty">
                  <Spinner />
                </div>
              ) : !st.installed ? (
                <div className="tk-empty" data-testid="tasks-missing">
                  <p>{cli === "github" ? t("tasks.ghMissing") : t("tasks.glabMissing")}</p>
                </div>
              ) : !st.signed_in ? (
                <div className="tk-empty" data-testid="tasks-signin">
                  <p>{t("tasks.signIn", { cmd: cli === "github" ? "gh auth login" : "glab auth login" })}</p>
                  <div className="tk-acts">
                    <button type="button" className="tk-btn" onClick={() => openShellAt(null)} data-testid="tasks-signin-terminal">
                      {t("tasks.openTerminal")}
                    </button>
                    <button type="button" className="tk-btn ghost" onClick={() => setStatus((m) => ({ ...m, [cli]: undefined }))} data-testid="tasks-signin-again">
                      {t("tasks.checkAgain")}
                    </button>
                  </div>
                </div>
              ) : !repo ? (
                <div className="tk-empty" data-testid="tasks-norepo">
                  <p>{t("tasks.noRepo")}</p>
                </div>
              ) : err ? (
                <div className="tk-empty tk-err" data-testid="tasks-error">
                  <p>{t("page.failed", { error: err })}</p>
                  <button type="button" className="tk-btn ghost" onClick={() => void load()}>
                    {t("tasks.retry")}
                  </button>
                </div>
              ) : !page ? (
                <div className="tk-empty">
                  <Spinner />
                </div>
              ) : rows.length === 0 ? (
                <div className="tk-empty" data-testid="tasks-none">
                  <p>{needle ? t("tasks.noMatch") : t("tasks.none")}</p>
                </div>
              ) : (
                rows.map((i) => (
                  <div className="tk-select-row" key={i.number}>
                  {tk.kind === "issues" && <input type="checkbox" aria-label={t("tasks.lanes.select", { n: i.number })} checked={selected.includes(i.number)} disabled={starting || loading} onChange={() => setSelected((v) => toggleIssue(v, i.number))} data-testid={`tasks-select-${i.number}`} />}
                  <button type="button" className={`tk-row${sel?.number === i.number ? " on" : ""}`} onClick={() => setSel(i)} data-testid={`tasks-row-${i.number}`}>
                    <span className="tk-row-st">
                      <StateMark item={i} kind={tk.kind} />
                    </span>
                    <span className="tk-row-n">#{i.number}</span>
                    <span className="tk-row-t">
                      <span className="tk-row-title">{i.title}</span>
                      {i.labels.slice(0, 4).map((l) => (
                        <LabelChip key={l.name} {...l} />
                      ))}
                    </span>
                    {tk.kind === "prs" && <ChecksPill item={i} />}
                    <span className="tk-who" title={i.author}>
                      {initials(i.author)}
                    </span>
                    <span className="tk-age" title={new Date(i.updated * 1000).toLocaleString()}>
                      {ago(i.updated || i.created)}
                    </span>
                  </button>
                  </div>
                ))
              )}
              {loading && page && <div className="tk-loading" aria-hidden="true" />}
            </div>
            {ready && page && (page.more || tk.page > 0) && (
              <nav className="tk-pages" aria-label={t("tasks.pages")} data-testid="tasks-pages">
                <button type="button" className="tk-btn ghost" disabled={tk.page === 0 || loading} onClick={() => setPage(tk.page - 1)} data-testid="tasks-prev">
                  {t("tasks.prev")}
                </button>
                <span className="tk-pages-n">{t("tasks.page", { n: tk.page + 1 })}</span>
                <button type="button" className="tk-btn ghost" disabled={!page.more || loading} onClick={() => setPage(tk.page + 1)} data-testid="tasks-next">
                  {t("tasks.next")}
                </button>
              </nav>
            )}
          </div>
          {sel && <Drawer source={cli} repo={repo} kind={tk.kind} item={sel} account={account ?? undefined} folder={folder ?? (ctx && tk.folders[`${cli}:${repo}`] ? ctx : null)} onClose={() => setSel(null)} />}
        </div>
      ) : (
        <LinearPane />
      )}
    </div>
  );
}

/** The read-only drawer of one item (also the "나" scope's, read as that row's `account`). */
export function Drawer({ source, repo, kind, item, folder, account, onClose }: { source: CliSource; repo: string; kind: "issues" | "prs"; item: TaskItem; folder: string | null; account?: string; onClose: () => void }) {
  const host = taskHost();
  const [d, setD] = useState<TaskDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const agentPick = useTaskAgent();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    setD(null);
    setErr(null);
    host.view(source, repo, kind, item.number, account).then(
      (v) => live && setD(v),
      (e) => live && setErr(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [source, repo, kind, item.number, host, account]);
  const start = async () => {
    if (!agentPick.agent || !folder || !d || busy) return;
    setBusy(true);
    try {
      startTaskLane(getSessions(), agentPick.agent, folder, d);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <aside className="tk-drawer" aria-label={threadTitle(item)} data-testid="tasks-drawer">
      <div className="tk-dr-head">
        <StateMark item={item} kind={kind} />
        <span className="tk-dr-n">#{item.number}</span>
        <span className="tk-dr-state">{t(`tasks.st.${item.state}` as Key)}</span>
        <span className="tk-dr-sp" />
        <IconButton label={t("tasks.closeDetail")} onClick={onClose}>
          <CloseIcon />
        </IconButton>
      </div>
      <h2 className="tk-dr-title" data-testid="tasks-drawer-title">
        {item.title}
      </h2>
      <div className="tk-dr-meta">
        <span className="tk-who">{initials(item.author)}</span>
        <span>{item.author}</span>
        <span className="tk-age">{t("tasks.opened", { age: ago(item.created) })}</span>
        {item.labels.map((l) => (
          <LabelChip key={l.name} {...l} />
        ))}
      </div>
      <div className="tk-dr-acts">
        <span className="tk-dr-start">
          <TaskAgentPicker value={agentPick} testId="tasks-agent" />
          <button type="button" className="tk-btn primary" disabled={!agentPick.agent || !folder || !d || busy} title={!folder ? t("tasks.notCloned") : undefined} onClick={() => void start()} data-testid="tasks-start">
            {t("tasks.startThread")}
          </button>
        </span>
        <span className="tk-dr-more">
        <button type="button" className="tk-btn ghost" disabled={!folder} title={folder ? folder : t("tasks.notCloned")} onClick={() => folder && openShellAt(folder)} data-testid="tasks-terminal">
          {t("tasks.terminalHere")}
        </button>
        <button type="button" className="tk-btn ghost" disabled={!item.url} onClick={() => void openExternal(item.url)} data-testid="tasks-browser">
          {t("tasks.openBrowser")}
        </button>
        </span>
      </div>
      <div className="tk-dr-body">
        {err ? (
          <p className="tk-err">{t("page.failed", { error: err })}</p>
        ) : !d ? (
          <Spinner />
        ) : (
          <>
            {d.checks.length > 0 && (
              <section className="tk-dr-sec" data-testid="tasks-drawer-checks">
                <div className="tk-dr-sh">{t("tasks.checks")}</div>
                {d.checks.map((c, n) => (
                  <div key={`${c.name}-${n}`} className="tk-check" data-state={c.state}>
                    <i />
                    <span>{c.name}</span>
                    <span className="tk-check-st">{t(`tasks.ck.${c.state}` as Key)}</span>
                  </div>
                ))}
              </section>
            )}
            <section className="tk-dr-sec tk-md" data-testid="tasks-drawer-body">
              {d.body.trim() ? <Markdown text={d.body} /> : <p className="tk-quiet">{t("tasks.noBody")}</p>}
            </section>
            {d.comments.length > 0 && (
              <section className="tk-dr-sec" data-testid="tasks-drawer-comments">
                <div className="tk-dr-sh">{t("tasks.comments", { n: d.comments.length })}</div>
                {d.comments.map((c, n) => (
                  <div key={n} className="tk-cmt">
                    <div className="tk-cmt-h">
                      <span className="tk-who">{initials(c.author)}</span>
                      <span>{c.author}</span>
                      <span className="tk-age">{ago(c.created)}</span>
                    </div>
                    <div className="tk-md">
                      <Markdown text={c.body} />
                    </div>
                  </div>
                ))}
              </section>
            )}
          </>
        )}
      </div>
    </aside>
  );
}

/** Linear: manut holds no Linear key. It asks whether the bot has a Linear MCP server in its Hermes config; Hermes'
 *  gateway has no call that runs an MCP tool for an app, so manut lists nothing itself and says how to connect. */
function LinearPane() {
  const s = useStore();
  const local = s.bots.filter((b) => !b.host);
  const [pick, setPick] = useState<string | null>(null);
  const bot = local.find((b) => b.name === pick) ?? local.find((b) => b.name === s.selectedBot) ?? local[0];
  const [res, setRes] = useState<{ configured: boolean; server: string } | null>(null);
  useEffect(() => {
    if (!bot) return;
    let live = true;
    setRes(null);
    s.tasksLinear(bot.name).then(
      (r) => live && setRes(r),
      () => live && setRes({ configured: false, server: "" }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bot?.name]);
  const cmd = bot ? `hermes -p ${bot.name} mcp install linear` : "";
  return (
    <div className="tk-linear" data-testid="tasks-linear">
      <div className="tk-chrome">
        <BotChip bots={local} bot={bot} onPick={setPick} testId="tasks-linear-bot" />
      </div>
      {!bot ? null : !res ? (
        <Spinner />
      ) : res.configured ? (
        <div className="tk-empty" data-testid="tasks-linear-on">
          <p>{t("tasks.linearOn", { bot: bot.display_name, server: res.server })}</p>
        </div>
      ) : (
        <div className="tk-empty" data-testid="tasks-linear-connect">
          <p className="tk-big">{t("tasks.linearConnect", { bot: bot.display_name })}</p>
          <p>{t("tasks.linearHow")}</p>
          <code className="tk-cmd" data-testid="tasks-linear-cmd">
            {cmd}
            <CopyButton text={() => cmd} />
          </code>
          <div className="tk-acts">
            <button type="button" className="tk-btn" onClick={() => openShellAt(null)} data-testid="tasks-linear-terminal">
              {t("tasks.openTerminal")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
