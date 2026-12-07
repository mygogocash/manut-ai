// Where the Tasks page's lists come from. In the desktop app: the shell's `tasks_*` commands (src-tauri/src/tasks.rs),
// which run the person's own `gh` / `glab` with a fixed, read-only argv. In a plain browser (dev, e2e against the mock
// bridge) a mock answers from `window.__manutTasks` and records every call in `window.__manutTaskCalls`.
// Item 158 adds exact-record public-write asks through its separate shell ledger; list and detail reads remain reads.
//
// The "나" (Me) scope and the GitHub accounts (src-tauri/src/gh_me.rs) come through the same host: the page sends
// only an account id (`<login>@<host>`), a section word and a page number; a non-active account's token never
// reaches the page (the shell reads it for one `gh` call and drops it).
import { checkedStackRequest, exactStackApproval, type StackAsk, type StackDone, type StackRequest, type StackSnapshot } from "./pullStack";
import type { ApprovalRecord } from "@manut/approval-core";
import { exactPullApproval, hasWords, type PullActionAsk, type PullActionRequest, type PullActionDone } from "./pullReply";
import { maskSecrets } from "../lib/secrets";
import type { CliSource, CliStatus, GhAccount, GhAccounts, MeFailKind, MeItem, MePage, MeSection, MergeMethods, OtherBoard, OtherRemote, PullBoard, PullDetail, PullReady, PullRow, TaskChecks, TaskDetail, TaskFilter, TaskItem, TaskKind, TaskPage, TaskRemote } from "./types";
import { completeReady, PAGE } from "./types";
import { readLaneFolder } from "../code/laneFolder";
import { NO_COMMENTS, type PullComments, type PullDiff } from "./pullReview";
import { pullLaneSource } from "./pulls";
import { inTauri } from "../lib/tauri";

/** A "나" list that failed, with why (`rate`: GitHub's rate limit, `auth`: sign in again, `other`). */
export class MeFail extends Error {
  constructor(
    readonly kind: MeFailKind,
    line: string,
  ) {
    super(line);
  }
}

const failOf = (e: unknown): MeFail => {
  if (e instanceof MeFail) return e;
  const o = e && typeof e === "object" ? (e as { kind?: unknown; line?: unknown; message?: unknown }) : null;
  const kind = o?.kind === "rate" || o?.kind === "auth" ? o.kind : "other";
  const line = typeof o?.line === "string" ? o.line : typeof o?.message === "string" ? o.message : String(e);
  return new MeFail(kind, line);
};

export interface TaskHost {
  readonly kind: "tauri" | "mock";
  status(source: CliSource, fresh?: boolean): Promise<CliStatus>;
  /** `account` (GitHub): a chosen account's id; none: gh's own active account. */
  list(source: CliSource, repo: string, kind: TaskKind, filter: TaskFilter, page: number, account?: string): Promise<TaskPage>;
  view(source: CliSource, repo: string, kind: TaskKind, number: number, account?: string): Promise<TaskDetail>;
  /** The GitHub / GitLab repository folder `cwd` is in (its `.git/config`), or null. */
  remote(cwd: string): Promise<TaskRemote | null>;
  /** The GitHub accounts gh is signed in to. */
  ghAccounts(fresh?: boolean): Promise<GhAccounts>;
  /** One page of a "나" section as `account`; fails with a MeFail. `fresh` (⟳, window focus): read again past a
   *  short gap instead of the minute's answer. */
  me(account: string, section: MeSection, page: number, fresh?: boolean): Promise<MePage>;
  /** Pull requests (item 100, src-tauri/src/pulls.rs): `repo`'s open requests with their checks, review and conflict. Only reads;
   *  the shell gives a list read within the minute again without asking the host. */
  board?(source: CliSource, repo: string): Promise<PullBoard>;
  /** One request opened in the app: description, checks, changed files and counts. Only reads. */
  pullView?(source: CliSource, repo: string, number: number): Promise<PullDetail>;
  /** What the host says of one request by number, each field as it said it and null where the answer lacks it (item 251g,
   *  src-tauri/src/pulls.rs `ready`). Never a read of the list. Only reads; `readReady` (pulls.ts) keeps the answer and limits the asks. */
  ready?(source: CliSource, repo: string, number: number): Promise<PullReady>;
  /** Item 151: fixed GitHub read calls, never mutations. */
  pullDiff?(repo: string, number: number): Promise<PullDiff>;
  pullComments?(repo: string, number: number): Promise<PullComments>;
  /** Item 158: asks only. A write requires the exact settled record, consumed by the shell once. */
  pullActionAsk?(request: PullActionRequest): Promise<PullActionAsk>;
  pullActionSettle?(approval: ApprovalRecord): Promise<PullActionDone>;
  pullActionWithdraw?(id: string): Promise<void>;
  pullStackRead?(repo: string): Promise<StackSnapshot>;
  pullStackAsk?(request: StackRequest): Promise<StackAsk>;
  pullStackSettle?(approval: ApprovalRecord): Promise<StackDone>;
  pullStackWithdraw?(id: string): Promise<void>;
  /** The merge methods `repo` allows. Only reads. */
  methods?(source: CliSource, repo: string): Promise<MergeMethods>;
  /** The Azure DevOps, Gitea or Forgejo repository the project at `cwd` is in (item 100b), read by the shell from the folder, when
   *  that host's CLI is installed; null otherwise. Only reads. */
  otherRemote?(cwd: string): Promise<OtherRemote | null>;
  /** That repository's open requests, through the host's own CLI; null when there is none or its CLI is not here. Only reads: the
   *  app merges and writes nothing there. */
  otherBoard?(cwd: string): Promise<OtherBoard | null>;
}

export class TauriTaskHost implements TaskHost {
  readonly kind = "tauri" as const;
  private core = () => import("@tauri-apps/api/core");
  async status(source: CliSource, fresh = false) {
    const { invoke } = await this.core();
    return invoke<CliStatus>("tasks_status", { source, fresh });
  }
  async list(source: CliSource, repo: string, kind: TaskKind, filter: TaskFilter, page: number, account?: string) {
    const { invoke } = await this.core();
    return invoke<TaskPage>("tasks_list", { source, repo, kind, filter, page, account: account ?? null });
  }
  async view(source: CliSource, repo: string, kind: TaskKind, number: number, account?: string) {
    const { invoke } = await this.core();
    return invoke<TaskDetail>("tasks_view", { source, repo, kind, number, account: account ?? null });
  }
  async remote(cwd: string) {
    const { invoke } = await this.core();
    return invoke<TaskRemote | null>("tasks_remote", { cwd });
  }
  async ghAccounts(fresh = false) {
    const { invoke } = await this.core();
    return invoke<GhAccounts>("gh_accounts", { fresh });
  }
  async me(account: string, section: MeSection, page: number, fresh = false) {
    const { invoke } = await this.core();
    return invoke<MePage>("tasks_me", { account, section, page, fresh }).catch((e) => Promise.reject(failOf(e)));
  }
  async board(source: CliSource, repo: string) {
    const { invoke } = await this.core();
    return invoke<PullBoard>("pulls_board", { source, repo });
  }
  async pullView(source: CliSource, repo: string, number: number) {
    const { invoke } = await this.core();
    return invoke<PullDetail>("pulls_view", { source, repo, number });
  }
  async ready(source: CliSource, repo: string, number: number) {
    const { invoke } = await this.core();
    return invoke<PullReady>("pulls_ready", { source, repo, number });
  }
  async pullDiff(repo: string, number: number): Promise<PullDiff> {
    checkReview(repo, number);
    const { invoke } = await this.core();
    const raw = await invoke<{ too_large: boolean }>("pulls_diff", { request: { repo, number } });
    const folder = readLaneFolder(raw);
    if (!folder) throw new Error("review_unread");
    return { ...folder, tooLarge: raw.too_large };
  }
  async pullComments(repo: string, number: number): Promise<PullComments> {
    checkReview(repo, number);
    const { invoke } = await this.core();
    return invoke<PullComments>("pulls_comments", { request: { repo, number } });
  }
  async pullActionAsk(request: PullActionRequest): Promise<PullActionAsk> {
    const { invoke } = await this.core();
    return invoke("pull_action_ask", { request });
  }
  async pullActionSettle(approval: ApprovalRecord): Promise<PullActionDone> {
    const { invoke } = await this.core();
    return invoke("pull_action_settle", { approval });
  }
  async pullActionWithdraw(id: string): Promise<void> {
    const { invoke } = await this.core();
    await invoke("pull_action_withdraw", { id });
  }
  async pullStackRead(repo: string): Promise<StackSnapshot> {
    const { invoke } = await this.core(); return invoke("pull_stack_read", { repo });
  }
  async pullStackAsk(request: StackRequest): Promise<StackAsk> {
    const { invoke } = await this.core(); return invoke("pull_stack_ask", { request });
  }
  async pullStackSettle(approval: ApprovalRecord): Promise<StackDone> {
    const { invoke } = await this.core(); return invoke("pull_stack_settle", { approval });
  }
  async pullStackWithdraw(id: string): Promise<void> {
    const { invoke } = await this.core(); await invoke("pull_stack_withdraw", { id });
  }
  async methods(source: CliSource, repo: string) {
    const { invoke } = await this.core();
    return invoke<MergeMethods>("pulls_methods", { source, repo });
  }
  async otherRemote(cwd: string) {
    const { invoke } = await this.core();
    return invoke<OtherRemote | null>("pulls_other_remote", { cwd });
  }
  async otherBoard(cwd: string) {
    const { invoke } = await this.core();
    return invoke<OtherBoard | null>("pulls_other_board", { cwd });
  }
}

// ---- Mock -----------------------------------------------------------------------------------

/** What the mock answers, set by a test before the page loads (`window.__manutTasks`). */
export interface MockTasks {
  status?: Partial<Record<CliSource, CliStatus>>;
  /** `<source>:<repo>:<kind>` -> every open row (the mock filters and pages them) */
  items?: Record<string, (TaskItem & { assignee?: boolean; mine?: boolean; mentions?: boolean })[]>;
  /** `<source>:<repo>:<kind>:<number>` -> the drawer's detail (else one made from the row) */
  details?: Record<string, Partial<TaskDetail>>;
  /** folder -> remote */
  remotes?: Record<string, TaskRemote>;
  /** `<source>:<repo>` -> an error line the list fails with */
  errors?: Record<string, string>;
  /** the GitHub accounts and the "나" lists */
  gh?: {
    installed?: boolean;
    accounts?: GhAccount[];
    /** `<login>@<host>:<section>` -> every row of that section */
    me?: Record<string, MeItem[]>;
    /** `<login>@<host>` -> why every list of that account fails */
    fail?: Record<string, { kind: MeFailKind; line: string }>;
  };
  /** Pull requests: `<source>:<repo>` -> every open request the list reads */
  boards?: Record<string, PullRow[]>;
  stacks?: Record<string, StackSnapshot>;
  /** `<source>:<repo>:<number>` -> the request's detail beside its row (else none) */
  pullDetails?: Record<string, Partial<Omit<PullDetail, "pull">>>;
  /** `<source>:<repo>:<number>` -> what the host says of that request (item 251g), a field not named unknown. Read by number and
   *  never from `boards`, as the shell reads it: a request in no list is read all the same, and one not named here fails the read
   *  (`no #<number>`), as a request the host does not have does. `errors` fails every read of its repository. */
  ready?: Record<string, Partial<PullReady>>;
  /** `<source>:<repo>` -> the merge methods it allows (else all three, not read) */
  methods?: Record<string, MergeMethods>;
  pullDiffs?: Record<string, { files: unknown[]; more_files?: number; too_large?: boolean }>;
  pullComments?: Record<string, PullComments>;
  reviewErrors?: Record<string, string>;
  /** Other hosts (item 100b): folder -> its repository there and every open request, as the shell answers when the host's CLI is
   *  installed (a folder not named: none, or its CLI is not here) */
  others?: Record<string, OtherRemote & { items: PullRow[]; error?: string }>;
}

export type MockTaskCall =
  | { op: "status"; source: CliSource }
  | { op: "list"; source: CliSource; repo: string; kind: TaskKind; filter: TaskFilter; page: number; account?: string }
  | { op: "view"; source: CliSource; repo: string; kind: TaskKind; number: number; account?: string }
  | { op: "remote"; cwd: string }
  | { op: "ghAccounts"; fresh: boolean }
  | { op: "me"; account: string; section: MeSection; page: number; fresh: boolean }
  | { op: "board"; source: CliSource; repo: string }
  | { op: "pullView"; source: CliSource; repo: string; number: number }
  | { op: "ready"; source: CliSource; repo: string; number: number }
  | { op: "pullDiff" | "pullComments"; repo: string; number: number }
  | { op: "pullStackRead"; repo: string }
  | { op: "pullStackAsk"; request: StackRequest }
  | { op: "pullStackSettle"; approval: ApprovalRecord }
  | { op: "pullStackWrite"; ask: StackAsk }
  | { op: "pullStackWithdraw"; id: string }
  | { op: "pullActionAsk"; request: PullActionRequest }
  | { op: "pullActionSettle"; approval: ApprovalRecord }
  | { op: "pullActionWrite"; ask: PullActionAsk }
  | { op: "pullActionWithdraw"; id: string }
  | { op: "methods"; source: CliSource; repo: string }
  | { op: "otherRemote"; cwd: string }
  | { op: "otherBoard"; cwd: string };

type G = { __manutTasks?: MockTasks; __manutTaskCalls?: MockTaskCall[] };

export class MockTaskHost implements TaskHost {
  readonly kind = "mock" as const;
  constructor(private g: G = globalThis as G) {}
  private stackAsks = new Map<string, { ask: StackAsk; decided: boolean }>();
  private actionAsks = new Map<string, { ask: PullActionAsk; decided: boolean }>();
  private log(c: MockTaskCall) {
    (this.g.__manutTaskCalls ??= []).push(c);
  }
  private get data(): MockTasks {
    return this.g.__manutTasks ?? {};
  }
  async status(source: CliSource) {
    this.log({ op: "status", source });
    return this.data.status?.[source] ?? { installed: true, signed_in: true };
  }
  async list(source: CliSource, repo: string, kind: TaskKind, filter: TaskFilter, page: number, account?: string) {
    this.log({ op: "list", source, repo, kind, filter, page, ...(account ? { account } : {}) });
    await new Promise((r) => setTimeout(r, 30));
    const err = this.data.errors?.[`${source}:${repo}`];
    if (err) throw new Error(err);
    const all = (this.data.items?.[`${source}:${repo}:${kind}`] ?? []).filter((i) =>
      filter === "assigned" ? i.assignee : filter === "created" ? i.mine : filter === "mentioned" ? i.mentions : true,
    );
    const items = all.slice(page * PAGE, (page + 1) * PAGE).map(({ assignee: _a, mine: _m, mentions: _n, ...i }) => i);
    return { items, more: all.length > (page + 1) * PAGE };
  }
  async view(source: CliSource, repo: string, kind: TaskKind, number: number, account?: string) {
    this.log({ op: "view", source, repo, kind, number, ...(account ? { account } : {}) });
    await new Promise((r) => setTimeout(r, 30));
    let row = (this.data.items?.[`${source}:${repo}:${kind}`] ?? []).find((i) => i.number === number);
    // a "나" row: the drawer reads it as its account
    if (!row && account)
      for (const [k, rows] of Object.entries(this.data.gh?.me ?? {})) {
        const m = k.startsWith(`${account}:`) ? rows.find((i) => i.repo === repo && i.number === number) : undefined;
        if (m) row = { number: m.number, title: m.title, state: m.state, url: m.url, labels: m.labels, author: m.author, created: m.created, updated: m.updated, checks: null };
      }
    if (!row) throw new Error(`no #${number}`);
    const { assignee: _a, mine: _m, mentions: _n, ...item } = row;
    const d = this.data.details?.[`${source}:${repo}:${kind}:${number}`] ?? {};
    return { item, body: d.body ?? "", comments: d.comments ?? [], checks: d.checks ?? [] };
  }
  async remote(cwd: string) {
    this.log({ op: "remote", cwd });
    return this.data.remotes?.[cwd] ?? null;
  }
  async ghAccounts(fresh = false) {
    this.log({ op: "ghAccounts", fresh });
    const gh = this.data.gh ?? {};
    return { installed: gh.installed ?? true, accounts: gh.accounts ?? [] };
  }
  async me(account: string, section: MeSection, page: number, fresh = false) {
    this.log({ op: "me", account, section, page, fresh });
    await new Promise((r) => setTimeout(r, 30));
    const fail = this.data.gh?.fail?.[account];
    if (fail) throw new MeFail(fail.kind, fail.line);
    const all = this.data.gh?.me?.[`${account}:${section}`] ?? [];
    const base = section === "mentions" ? 30 : 50;
    return { items: all.slice(page * base, (page + 1) * base), more: all.length > (page + 1) * base };
  }
  async board(source: CliSource, repo: string): Promise<PullBoard> {
    this.log({ op: "board", source, repo });
    await new Promise((r) => setTimeout(r, 30));
    const err = this.data.errors?.[`${source}:${repo}`];
    if (err) throw new Error(err);
    return { items: this.data.boards?.[`${source}:${repo}`] ?? [], more: false, at: Math.floor(Date.now() / 1000) };
  }
  async pullView(source: CliSource, repo: string, number: number): Promise<PullDetail> {
    this.log({ op: "pullView", source, repo, number });
    await new Promise((r) => setTimeout(r, 30));
    const pull = (this.data.boards?.[`${source}:${repo}`] ?? []).find((p) => p.number === number);
    if (!pull) throw new Error(`no #${number}`);
    const d = this.data.pullDetails?.[`${source}:${repo}:${number}`] ?? {};
    return { pull, body: d.body ?? "", checks: d.checks ?? [], files: d.files ?? [], additions: d.additions ?? null, deletions: d.deletions ?? null, changed: d.changed ?? null };
  }
  async ready(source: CliSource, repo: string, number: number): Promise<PullReady> {
    this.log({ op: "ready", source, repo, number });
    await new Promise((r) => setTimeout(r, 30));
    const err = this.data.errors?.[`${source}:${repo}`];
    if (err) throw new Error(err);
    const said = this.data.ready?.[`${source}:${repo}:${number}`];
    if (!said) throw new Error(`no #${number}`);
    return completeReady(said);
  }
  async pullDiff(repo: string, number: number): Promise<PullDiff> {
    checkReview(repo, number);
    this.log({ op: "pullDiff", repo, number });
    const error = this.data.reviewErrors?.[`diff:${repo}:${number}`];
    if (error) throw new Error(error);
    const raw = this.data.pullDiffs?.[`github:${repo}:${number}`] ?? { files: [] };
    const files = raw.files.map((value) => {
      if (!value || typeof value !== "object") return value;
      const file = value as Record<string, unknown>;
      return { ...file, diff: maskSecrets(typeof file.diff === "string" ? file.diff : "") };
    });
    return { ...readLaneFolder({ ...raw, files })!, tooLarge: raw.too_large ?? false };
  }
  async pullComments(repo: string, number: number): Promise<PullComments> {
    checkReview(repo, number);
    this.log({ op: "pullComments", repo, number });
    const error = this.data.reviewErrors?.[`comments:${repo}:${number}`];
    if (error) throw new Error(error);
    return this.data.pullComments?.[`github:${repo}:${number}`] ?? NO_COMMENTS;
  }
  async pullActionAsk(request: PullActionRequest): Promise<PullActionAsk> {
    checkReview(request.repo, request.number);
    const copy = structuredClone(request);
    if (hasWords(copy.action)) copy.action.body = maskSecrets(copy.action.body);
    this.log({ op: "pullActionAsk", request: copy });
    const ask = { id: crypto.randomUUID(), request: copy, head: copy.action.kind === "lines" ? "a".repeat(40) : "" };
    this.actionAsks.set(ask.id, { ask: structuredClone(ask), decided: false });
    return ask;
  }
  async pullActionSettle(approval: ApprovalRecord): Promise<PullActionDone> {
    const entry = this.actionAsks.get(approval.request.id);
    if (!entry) throw new Error("not_found");
    if (entry.decided) throw new Error("already_decided");
    if (!exactPullApproval(approval, entry.ask)) throw new Error("approval_mismatch");
    entry.decided = true;
    this.log({ op: "pullActionSettle", approval });
    if (approval.status !== "decided" || approval.decision.optionId === "no") return { outcome: "declined", error: "" };
    this.log({ op: "pullActionWrite", ask: entry.ask });
    const key = `github:${entry.ask.request.repo}:${entry.ask.request.number}`;
    const action = entry.ask.request.action;
    const comments = this.data.pullComments?.[key];
    const thread = "thread" in action ? comments?.threads.find((t) => t.id === action.thread) : null;
    if (thread && action.kind === "resolve") thread.resolved = true;
    if (thread && action.kind === "unresolve") thread.resolved = false;
    if (thread && action.kind === "reply") thread.comments.push({ id: "PRRC_reply", body: action.body, author: "you", created: 1, url: "", kind: "comment", state: "" });
    return { outcome: "done", error: "" };
  }
  async pullActionWithdraw(id: string): Promise<void> {
    const entry = this.actionAsks.get(id);
    if (entry) entry.decided = true;
    this.log({ op: "pullActionWithdraw", id });
  }
  async pullStackRead(repo: string): Promise<StackSnapshot> {
    this.log({ op: "pullStackRead", repo });
    return structuredClone(this.data.stacks?.[repo] ?? { nodes: [], defaultBranch: "main", methods: [] });
  }
  async pullStackAsk(request: StackRequest): Promise<StackAsk> {
    if (!checkedStackRequest(request)) throw new Error("bad_stack");
    this.log({ op: "pullStackAsk", request });
    const snapshot = await this.pullStackRead(request.repo);
    if (!snapshot.methods.includes(request.method)) throw new Error("bad_method");
    const layers = request.numbers.map((number) => {
      const n = snapshot.nodes.find((n) => n.number === number);
      if (!n || n.isCrossRepository || n.state !== "OPEN") throw new Error("changed");
      return { number, node: `PR_${number}`, head: n.headRefOid, branch: n.headRefName, base: n.baseRefName, method: request.method, queue: n.isMergeQueueEnabled === true };
    });
    const ask: StackAsk = { id: `stack-${this.stackAsks.size + 1}-${Date.now()}`, repo: request.repo, layers };
    this.stackAsks.set(ask.id, { ask: structuredClone(ask), decided: false }); return ask;
  }
  async pullStackSettle(approval: ApprovalRecord): Promise<StackDone> {
    const entry = this.stackAsks.get(approval.request.id);
    if (!entry || entry.decided) throw new Error("already_decided");
    if (!exactStackApproval(approval, entry.ask)) throw new Error("approval_mismatch");
    entry.decided = true; this.log({ op: "pullStackSettle", approval });
    if (approval.status !== "decided" || approval.decision.optionId === "no") return { outcome: "declined", completed: [], stopped: null, error: "" };
    const snapshot = await this.pullStackRead(entry.ask.repo);
    const changed = entry.ask.layers.find((l) => { const n = snapshot.nodes.find((n) => n.number === l.number); return !n || n.headRefOid !== l.head || n.baseRefName !== l.base; });
    if (changed) return { outcome: "refused", completed: [], stopped: changed.number, error: "changed" };
    this.log({ op: "pullStackWrite", ask: entry.ask });
    const queue = entry.ask.layers.findIndex((l) => l.queue);
    return { outcome: queue < 0 ? "done" : "queued", completed: entry.ask.layers.slice(0, queue < 0 ? undefined : queue + 1).map((l) => l.number), stopped: queue < 0 ? null : entry.ask.layers[queue].number, error: "" };
  }
  async pullStackWithdraw(id: string): Promise<void> {
    const entry = this.stackAsks.get(id); if (entry) entry.decided = true;
    this.log({ op: "pullStackWithdraw", id });
  }
  async methods(source: CliSource, repo: string): Promise<MergeMethods> {
    this.log({ op: "methods", source, repo });
    return this.data.methods?.[`${source}:${repo}`] ?? { merge: true, squash: true, rebase: true, read: false };
  }
  async otherRemote(cwd: string): Promise<OtherRemote | null> {
    this.log({ op: "otherRemote", cwd });
    const o = this.data.others?.[cwd];
    return o ? { host: o.host, name: o.name, repo: o.repo } : null;
  }
  async otherBoard(cwd: string): Promise<OtherBoard | null> {
    this.log({ op: "otherBoard", cwd });
    await new Promise((r) => setTimeout(r, 30));
    const o = this.data.others?.[cwd];
    if (!o) return null;
    if (o.error) throw new Error(o.error);
    return { host: o.host, name: o.name, repo: o.repo, items: o.items, more: false, at: Math.floor(Date.now() / 1000) };
  }
}

// ---- Masking --------------------------------------------------------------------------------

const maskChecks = (c: TaskChecks | null): TaskChecks | null =>
  c && c.items ? { ...c, items: c.items.map((item) => ({ ...item, name: maskSecrets(item.name) })) } : c;

const maskItem = <T extends TaskItem>(i: T): T => ({
  ...i,
  title: maskSecrets(i.title),
  labels: i.labels.map((l) => ({ ...l, name: maskSecrets(l.name) })),
  checks: maskChecks(i.checks),
});

/** A failed call as an Error whose message has no token-like string in it. */
const masked = (e: unknown) => new Error(maskSecrets(e instanceof Error ? e.message : String(e)));

/** `inner` with every text it answers (titles, labels, descriptions, comments, check names, error lines) passed
 *  through manut's one masker (src/lib/secrets.ts). The shell masks the same strings already; this keeps every
 *  surface the page draws from (the list, the drawer, Start in thread's text, the error line) masked whichever
 *  host answered. */
export class MaskingTaskHost implements TaskHost {
  constructor(private inner: TaskHost) {}
  get kind() {
    return this.inner.kind;
  }
  status(source: CliSource, fresh?: boolean) {
    return this.inner.status(source, fresh).catch((e) => Promise.reject(masked(e)));
  }
  async list(source: CliSource, repo: string, kind: TaskKind, filter: TaskFilter, page: number, account?: string): Promise<TaskPage> {
    const p = await this.inner.list(source, repo, kind, filter, page, account).catch((e) => Promise.reject(masked(e)));
    return { ...p, items: p.items.map(maskItem) };
  }
  async view(source: CliSource, repo: string, kind: TaskKind, number: number, account?: string): Promise<TaskDetail> {
    const d = await this.inner.view(source, repo, kind, number, account).catch((e) => Promise.reject(masked(e)));
    return {
      item: maskItem(d.item),
      body: maskSecrets(d.body),
      comments: d.comments.map((c) => ({ ...c, body: maskSecrets(c.body) })),
      checks: d.checks.map((c) => ({ ...c, name: maskSecrets(c.name) })),
    };
  }
  remote(cwd: string) {
    return this.inner.remote(cwd).catch((e) => Promise.reject(masked(e)));
  }
  ghAccounts(fresh?: boolean) {
    return this.inner.ghAccounts(fresh).catch((e) => Promise.reject(masked(e)));
  }
  async me(account: string, section: MeSection, page: number, fresh?: boolean): Promise<MePage> {
    const p = await this.inner.me(account, section, page, fresh).catch((e) => {
      const f = failOf(e);
      return Promise.reject(new MeFail(f.kind, maskSecrets(f.message)));
    });
    return { ...p, items: p.items.map((i) => ({ ...i, title: maskSecrets(i.title), labels: i.labels.map((l) => ({ ...l, name: maskSecrets(l.name) })) })) };
  }
  async board(source: CliSource, repo: string): Promise<PullBoard> {
    if (!this.inner.board) throw new Error("no_shell");
    const b = await this.inner.board(source, repo).catch((e) => Promise.reject(masked(e)));
    return { ...b, items: b.items.map(maskItem) };
  }
  async pullView(source: CliSource, repo: string, number: number): Promise<PullDetail> {
    if (!this.inner.pullView) throw new Error("no_shell");
    const d = await this.inner.pullView(source, repo, number).catch((e) => Promise.reject(masked(e)));
    return { ...d, pull: maskItem(d.pull), body: maskSecrets(d.body), checks: d.checks.map((c) => ({ ...c, name: maskSecrets(c.name) })), files: d.files.map((f) => ({ ...f, path: maskSecrets(f.path) })) };
  }
  /** Enum words, a commit id, a time, counts, and bounded named checks whose names are masked through the one masker; a failed
   *  call's line is masked as every other call's is. */
  async ready(source: CliSource, repo: string, number: number): Promise<PullReady> {
    if (!this.inner.ready) throw new Error("no_shell");
    const r = await this.inner.ready(source, repo, number).catch((e) => Promise.reject(masked(e)));
    return { ...r, checks: maskChecks(r.checks) };
  }
  async pullDiff(repo: string, number: number): Promise<PullDiff> {
    checkReview(repo, number);
    if (!this.inner.pullDiff) throw new Error("no_shell");
    const d = await this.inner.pullDiff(repo, number).catch((e) => Promise.reject(masked(e)));
    return { ...d, files: d.files.map((f) => ({ ...f, path: maskSecrets(f.path), from: f.from ? maskSecrets(f.from) : undefined, lines: f.lines.map(maskSecrets) })) };
  }
  async pullComments(repo: string, number: number): Promise<PullComments> {
    checkReview(repo, number);
    if (!this.inner.pullComments) throw new Error("no_shell");
    const d = await this.inner.pullComments(repo, number).catch((e) => Promise.reject(masked(e)));
    const mask = (c: PullComments["comments"][number]) => ({ ...c, id: maskSecrets(c.id), state: maskSecrets(c.state), author: maskSecrets(c.author), body: maskSecrets(c.body), url: maskSecrets(c.url) });
    return { ...d, threads: d.threads.map((thread) => ({ ...thread, id: maskSecrets(thread.id), path: maskSecrets(thread.path), comments: thread.comments.map(mask) })), comments: d.comments.map(mask) };
  }
  async pullActionAsk(request: PullActionRequest): Promise<PullActionAsk> {
    if (!this.inner.pullActionAsk) throw new Error("no_shell");
    return this.inner.pullActionAsk(request).catch((e) => Promise.reject(masked(e)));
  }
  async pullActionSettle(approval: ApprovalRecord): Promise<PullActionDone> {
    if (!this.inner.pullActionSettle) throw new Error("no_shell");
    const done = await this.inner.pullActionSettle(approval).catch((e) => Promise.reject(masked(e)));
    return { ...done, error: maskSecrets(done.error) };
  }
  async pullActionWithdraw(id: string): Promise<void> {
    if (!this.inner.pullActionWithdraw) throw new Error("no_shell");
    await this.inner.pullActionWithdraw(id);
  }
  async pullStackRead(repo: string): Promise<StackSnapshot> {
    if (!this.inner.pullStackRead) throw new Error("no_shell");
    const s = await this.inner.pullStackRead(repo).catch((e) => Promise.reject(masked(e)));
    return { ...s, nodes: s.nodes.map((n) => ({ ...n, title: maskSecrets(n.title), url: maskSecrets(n.url) })) };
  }
  async pullStackAsk(request: StackRequest): Promise<StackAsk> {
    if (!this.inner.pullStackAsk) throw new Error("no_shell");
    return this.inner.pullStackAsk(request).catch((e) => Promise.reject(masked(e)));
  }
  async pullStackSettle(approval: ApprovalRecord): Promise<StackDone> {
    if (!this.inner.pullStackSettle) throw new Error("no_shell");
    const d = await this.inner.pullStackSettle(approval).catch((e) => Promise.reject(masked(e)));
    return { ...d, error: maskSecrets(d.error) };
  }
  async pullStackWithdraw(id: string): Promise<void> {
    if (!this.inner.pullStackWithdraw) throw new Error("no_shell");
    await this.inner.pullStackWithdraw(id);
  }
  methods(source: CliSource, repo: string): Promise<MergeMethods> {
    if (!this.inner.methods) return Promise.resolve({ merge: true, squash: true, rebase: true, read: false });
    return this.inner.methods(source, repo).catch((e) => Promise.reject(masked(e)));
  }
  async otherRemote(cwd: string): Promise<OtherRemote | null> {
    if (!this.inner.otherRemote) return null;
    const r = await this.inner.otherRemote(cwd).catch((e) => Promise.reject(masked(e)));
    return r ? { ...r, name: maskSecrets(r.name), repo: maskSecrets(r.repo) } : null;
  }
  async otherBoard(cwd: string): Promise<OtherBoard | null> {
    if (!this.inner.otherBoard) return null;
    const b = await this.inner.otherBoard(cwd).catch((e) => Promise.reject(masked(e)));
    return b ? { ...b, name: maskSecrets(b.name), repo: maskSecrets(b.repo), items: b.items.map(maskItem) } : null;
  }
}


let host: TaskHost | null = null;
export function taskHost(): TaskHost {
  return (host ??= new MaskingTaskHost(inTauri() ? new TauriTaskHost() : new MockTaskHost()));
}

function checkReview(repo: string, number: number): void {
  if (!pullLaneSource("github", repo, number)) throw new Error("bad_request");
}
