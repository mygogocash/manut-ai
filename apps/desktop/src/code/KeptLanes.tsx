// Kit's folders kept on this computer, under the lanes on the Code page. Each lane works in a folder of its own (a git worktree
// under `~/.manut/lanes`, src-tauri/src/lane.rs). When its session closes the folder goes with it if nothing in it would be lost;
// a folder with changed or new files is kept instead, and listed here for its project with Show folder and Remove.
//
// Remove asks first, in a panel under the row: how many changed files go with the folder, and, when the person also ticks the
// branch, how many of its commits are on no other branch. The press is the person's yes to exactly those numbers: the shell
// does nothing if what is there differs from what was shown, and the panel then shows the new numbers. The branch stays unless
// it is ticked. `KeptLanesView` takes everything it shows as props and uses no hooks, so a test can draw it; `KeptLanes` reads
// the shell and the sessions.
import "./kit.css";
import { Button } from "@manut/ui-kit";
import { useCallback, useEffect, useRef, useState } from "react";
import { t, type Key } from "../i18n";
import { getHost } from "../sessions/host";
import { useSessions } from "../sessions/sessions";
import { keptLanesChanged, useKeptLanesVersion } from "./laneStore";
import { cleanupDue, lastCleanup, markCleanup, worktreeSettings } from "../lib/worktrees";
import type { KeptLane, LaneRemoveAsk, LaneRemoved } from "./laneBranch";
import { openNewSessionMenu } from "../sessions/newMenu";

/** How often the kept folders are read again while the page stays open: what is in a folder changes only by hand. */
const KEPT_POLL_MS = 60_000;

/** How many unread folders are asked for at once (see `extra` in `KeptLanes`). */
const STATUS_BATCH = 5;

/** The Remove panel of one kept folder: the numbers the person sees (read again when the shell said they changed), whether
 *  the branch goes too, a press on its way, and what went wrong. */
export interface KeptOpen {
  worktree: string;
  changed: number;
  ahead: number | null;
  branch: boolean;
  busy: boolean;
  /** `changed`: what is there differs from what was shown, so nothing was done and the numbers are new. */
  why: "changed" | "failed" | null;
  error?: string;
}

export interface KeptLanesProps {
  board?: boolean;
  rows: KeptLane[];
  home: string | null;
  open: KeptOpen | null;
  /** A line under the band after a removal that left the branch: git's words. */
  notice: string | null;
  /** Why a clean-up left a folder, by branch (a code from the shell), and why it could not tell at all, with the setting of the
   *  project's own git config that stopped it (`config`). */
  why?: Record<string, string>;
  cannot?: string | null;
  setting?: string | null;
  onShow: (lane: KeptLane) => void;
  onMake: (lane: KeptLane) => void;
  onRemove: (lane: KeptLane) => void;
  onBranch: (on: boolean) => void;
  onConfirm: () => void;
  onCancel: () => void;
  /** Several in one go (item 256): the folders ticked, and the batch panel once Remove is pressed on them. Absent: no ticks. */
  picked?: ReadonlySet<string>;
  onPick?: (lane: KeptLane, on: boolean) => void;
  batch?: KeptBatch | null;
  onBatch?: () => void;
  onBatchConfirm?: () => void;
  onBatchCancel?: () => void;
}

/** The panel for several folders at once: the files that go with them, a press on its way, and what was left when it ended. */
export interface KeptBatch {
  /** The folders asked about, in the order the page lists them, each with the changed files the person saw counted. */
  asks: { worktree: string; branch: string; changed: number }[];
  busy: boolean;
  /** After the press: how many went and how many stayed (changed since, or git refused). */
  done: { removed: number; left: number } | null;
}

/** A folder as the developer reads it: `~` for the home folder. */
const tilde = (path: string, home: string | null) => (home && (path === home || path.startsWith(`${home}/`)) ? `~${path.slice(home.length)}` : path);

/** What a kept folder holds, in a line. */
function heldLine(k: KeptLane): string {
  if (!k.exists) return t("lane.kept.gone");
  if (k.changed === null) return t("lane.kept.unread");
  if (k.changed === 0) return t("lane.kept.clean");
  return k.changed === 1 ? t("lane.kept.changedOne") : t("lane.kept.changedMany", { n: k.changed });
}

/** What goes with the branch, in a line. */
function aheadLine(ahead: number | null, base: string): string {
  if (ahead === null) return t("lane.kept.aheadUnknown", { base });
  if (ahead === 0) return t("lane.kept.aheadNone", { base });
  return ahead === 1 ? t("lane.kept.aheadOne", { base }) : t("lane.kept.aheadMany", { n: ahead, base });
}

/** The first few of a folder's ignored files, as the line names them. */
const fewFiles = (files: readonly string[]) => (files.length > 5 ? [...files.slice(0, 5), "…"] : files).join(", ");

/** What a kept folder says of the clean-up: the reason it left it, that its branch has commits on no remote, that it holds
 *  files git ignores that may be the developer's (a `.env.local`, a local database), which a clean-up never takes unasked, or
 *  that it has submodules, whose changes are not in its count (item 90). */
function cleanLine(k: KeptLane, why: string | undefined): string | null {
  const ignored = k.exists && k.ignored?.length ? t("lane.kept.ignored", { files: fewFiles(k.ignored) }) : null;
  if (why === "ignored" && ignored) return ignored;
  if (why && why !== "open" && why !== "submodules") return t(`lane.kept.why.${why}` as Key);
  if (why === "submodules" || (k.exists && k.submodules)) return t("lane.kept.submodules");
  if (k.exists && k.changed === 0 && k.unpushed) return k.unpushed === 1 ? t("lane.kept.unpushedOne") : t("lane.kept.unpushedMany", { n: k.unpushed });
  if (k.changed === 0 && ignored) return ignored;
  if (why === "open") return t("lane.kept.why.open");
  return null;
}

/** One folder's Remove panel: the numbers the person sees and the press that is the yes to exactly them. Used under a kept folder's
 *  row and under a listed lane's own row (LaneFolderRemove.tsx), so both ask in the same words and send the same ask. */
export function RemovePanel({ k, open, home, onBranch, onConfirm, onCancel }: { k: KeptLane; open: KeptOpen; home: string | null; onBranch: (on: boolean) => void; onConfirm: () => void; onCancel: () => void }) {
  return (
    <div className="banner warn kept-confirm" role="group" aria-label={t("lane.kept.confirm", { branch: k.branch })} data-testid="kept-confirm">
      <p>{t("lane.kept.confirm", { branch: k.branch })}</p>
      <p className="mono mut">{tilde(k.worktree, home)}</p>
      {open.changed > 0 && (
        <p data-testid="kept-lose">{open.changed === 1 ? t("lane.kept.loseOne") : t("lane.kept.loseMany", { n: open.changed })}</p>
      )}
      {!!k.ignored?.length && <p data-testid="kept-lose-ignored">{t("lane.kept.loseIgnored", { files: fewFiles(k.ignored) })}</p>}
      <label className="kept-tick">
        <input type="checkbox" checked={open.branch} onChange={(e) => onBranch(e.currentTarget.checked)} data-testid="kept-branch" />{" "}
        {t("lane.kept.branchToo", { branch: k.branch })}
      </label>
      <p className={open.branch && open.ahead !== 0 ? "" : "mut"} data-testid="kept-ahead">
        {open.branch ? aheadLine(open.ahead, k.base) : t("lane.kept.branchStays")}
      </p>
      {open.why === "changed" && (
        <p role="alert" data-testid="kept-changed">
          {t("lane.kept.changedSince")}
        </p>
      )}
      {open.why === "failed" && (
        <p role="alert" data-testid="kept-failed">
          {t("lane.kept.failed", { error: open.error ?? "" })}
        </p>
      )}
      <div className="chips">
        {/* the press under way is the kit's busy state, not `disabled`: the button the person pressed keeps its place in the tab
            order and takes no second press itself, so one removal is asked once and a keyboard user is not sent back to the top */}
        <Button kind="danger" busy={open.busy} onClick={onConfirm} testId="kept-confirm-remove">
          {t("lane.kept.doRemove")}
        </Button>
        <Button onClick={onCancel}>{t("lane.kept.cancel")}</Button>
      </div>
    </div>
  );
}

/** Several folders at once: one panel with the total of changed files that go with them, and the branches staying. The press is
 *  the yes to exactly each folder's own number, so the shell leaves any folder whose files changed since (see `askOf`). */
function BatchPanel({ batch, onConfirm, onCancel }: { batch: KeptBatch; onConfirm?: () => void; onCancel?: () => void }) {
  const total = batch.asks.reduce((n, a) => n + a.changed, 0);
  if (batch.done) {
    return (
      <div className="banner warn kept-confirm" role="status" data-testid="kept-batch-done">
        <p>{t("lane.kept.batchDone", { n: batch.done.removed })}</p>
        {batch.done.left > 0 && <p data-testid="kept-batch-left">{t("lane.kept.batchLeft", { n: batch.done.left })}</p>}
        <div className="chips">
          <Button onClick={onCancel} testId="kept-batch-close">
            {t("lane.kept.batchClose")}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="banner warn kept-confirm" role="group" aria-label={t("lane.kept.batchConfirm", { n: batch.asks.length })} data-testid="kept-batch">
      <p>{t("lane.kept.batchConfirm", { n: batch.asks.length })}</p>
      <p className="mono mut">{batch.asks.map((a) => a.branch).join(", ")}</p>
      {total > 0 && <p data-testid="kept-batch-lose">{total === 1 ? t("lane.kept.loseOne") : t("lane.kept.loseMany", { n: total })}</p>}
      <p className="mut">{t("lane.kept.batchBranches")}</p>
      <div className="chips">
        <Button kind="danger" busy={batch.busy} onClick={onConfirm} testId="kept-batch-remove">
          {t("lane.kept.doRemove")}
        </Button>
        <Button onClick={onCancel} testId="kept-batch-cancel">
          {t("lane.kept.cancel")}
        </Button>
      </div>
    </div>
  );
}

export function KeptLanesView(p: KeptLanesProps) {
  if (p.rows.length === 0 && !p.notice && !p.cannot && !p.board && !p.batch) return null;
  return (
    <>
      {!p.board && <div className="band">
        <span>{t("lane.kept.title")}</span>
      </div>}
      {p.notice && (
        <p className="mut lline" role="status" data-testid="kept-notice">
          {p.notice}
        </p>
      )}
      {p.cannot && (
        <p className="mut lline" role="status" data-testid="kept-cannot">
          {t(`lane.kept.cannot.${p.cannot}` as Key, { setting: p.setting || "?" })}
        </p>
      )}
      {p.board && p.rows.length === 0 && <p className="mut lane-board-empty">{t("lane.board.empty")}</p>}
      {p.onPick && p.picked && p.picked.size > 0 && !p.batch && (
        <p className="lline" data-testid="kept-picked">
          <button type="button" className="lk" onClick={p.onBatch} data-testid="kept-remove-picked">
            {t("lane.kept.removePicked", { n: p.picked.size })}
          </button>
        </p>
      )}
      {p.batch && <BatchPanel batch={p.batch} onConfirm={p.onBatchConfirm} onCancel={p.onBatchCancel} />}
      {p.rows.map((k) => {
        const clean = cleanLine(k, p.why?.[k.branch]);
        const open = p.open?.worktree === k.worktree ? p.open : null;
        return (
          <div key={k.worktree} className="lane kept" data-testid="kept-lane">
            <div className="rowl">
              {p.onPick && p.rows.length > 1 && (
                <input type="checkbox" checked={!!p.picked?.has(k.worktree)} aria-label={t("lane.kept.pick", { branch: k.branch })} onChange={(e) => p.onPick?.(k, e.currentTarget.checked)} data-testid="kept-pick" />
              )}
              <span className="tag mono" title={tilde(k.worktree, p.home)}>
                {k.branch}
              </span>
              <span className="grow mut" data-testid="kept-line">
                {heldLine(k)}
              </span>
              {k.exists && (
                <button type="button" className="lk" onClick={() => p.onShow(k)} data-testid="kept-show">
                  {t("lane.kept.show")}
                </button>
              )}
              <button type="button" className="lk" title={t("lane.from.againTip")} onClick={() => p.onMake(k)} data-testid="kept-make">{t("lane.from.again")}</button>
              <button type="button" className="lk" aria-expanded={!!open} onClick={() => (open ? p.onCancel() : p.onRemove(k))} data-testid="kept-remove">
                {t("lane.kept.remove")}
              </button>
            </div>
            {clean && (
              <p className="mut lline" data-testid="kept-clean">
                {clean}
              </p>
            )}
            {open && <RemovePanel k={k} open={open} home={p.home} onBranch={p.onBranch} onConfirm={p.onConfirm} onCancel={p.onCancel} />}
          </div>
        );
      })}
    </>
  );
}

/** The developer's folders the app's lanes were made from (the shell's records): the Code page lists these projects too, so a
 *  folder kept after its project's last session closed is never out of sight. Read when the page opens, when a folder was kept
 *  or removed, and when the window is looked at again. */
export function useLaneProjects(): string[] {
  return useLaneProjectsRead().projects;
}

/** The last answer this window had to `laneProjects`, whichever reader asked: a reader that mounts later (the terminal panel's scope,
 *  workspaceScope.ts) starts from what Kit's panel already read, not from an empty list, so the two never name different projects
 *  while its own read is out (CodeRabbit on #830). The list is this Mac's, not a workspace's: the shell answers for every lane here.
 *  Null until the first answer. */
let laneProjectsSeen: string[] | null = null;

/** For tests: as a window that has read nothing yet. */
export function forgetLaneProjects(): void {
  laneProjectsSeen = null;
}

/** The lane projects with whether they are known: `read` is false until this window has had an answer (or the shell keeps no lanes),
 *  so a caller that would write under the project it shows can wait for it. */
export function useLaneProjectsRead(): { projects: string[]; read: boolean } {
  const version = useKeptLanesVersion();
  const host = getHost();
  const [got, setGot] = useState<string[] | null>(() => laneProjectsSeen);
  useEffect(() => {
    if (!host.laneProjects) return;
    let live = true;
    const read = () =>
      void host.laneProjects!().then(
        (p) => {
          // A read that finished after its effect was cleaned up must not seed the shared cache with a list a newer read has replaced
          // (CodeRabbit on #888).
          if (!live) return;
          laneProjectsSeen = p;
          setGot((was) => (was !== null && was.join("\n") === p.join("\n") ? was : p));
        },
        () => undefined,
      );
    read();
    window.addEventListener("focus", read);
    return () => {
      live = false;
      window.removeEventListener("focus", read);
    };
  }, [version, host]);
  // another reader's newer answer, taken on the next draw
  const now = got ?? laneProjectsSeen;
  return { projects: now ?? [], read: now !== null || !host.laneProjects };
}

/** The ask the press sends: the numbers the person saw. */
export const askOf = (open: KeptOpen): LaneRemoveAsk => ({ changed: open.changed, branch: open.branch, ahead: open.ahead });

/** The panel after the shell answered the press: null when the folder went, else the panel again with the numbers there are now
 *  (what is there is not what the person saw, so nothing was removed). Shared by the kept list and a lane's own row. */
export function afterRemove(open: KeptOpen, got: LaneRemoved): KeptOpen | null {
  if (got.removed) return null;
  return { ...open, busy: false, why: "changed", changed: got.changed ?? open.changed, ahead: open.branch ? got.ahead : open.ahead };
}

/** The panel after the shell refused or could not be reached, with its words. */
export const failedRemove = (open: KeptOpen, e: unknown): KeptOpen => ({ ...open, busy: false, why: "failed", error: e instanceof Error ? e.message : String(e) });

/** Removes several folders one after another, each only with the changed-file count the person saw for it and never its branch.
 *  The shell does nothing for a folder whose files changed since, and a refusal of any kind leaves that folder: both count as
 *  left, and the rest go on. */
export async function removeAll(remove: (worktree: string, ask: LaneRemoveAsk) => Promise<LaneRemoved>, asks: KeptBatch["asks"]): Promise<{ removed: number; left: number }> {
  let removed = 0;
  for (const a of asks) {
    try {
      if ((await remove(a.worktree, { changed: a.changed, branch: false, ahead: null })).removed) removed++;
    } catch {
      /* left: git's refusal, a teardown that needs its answer, or a folder that is no longer one of ours */
    }
  }
  return { removed, left: asks.length - removed };
}

/** Kit's folders kept for project `root`: the lanes' folders the shell made for its repository that no listed session holds. `quiet`
 *  (the owner's view, item 251e) draws nothing and reads no list, and keeps the one thing this does for the person without being
 *  asked: Settings › Worktrees' removal of the folders of lanes whose pull request merged, so a switch the person turned on keeps
 *  working when the view changes (a view changes what is drawn, never what is done). */
export function KeptLanes({ root, board = false, quiet = false }: { root: string; board?: boolean; quiet?: boolean }) {
  const ss = useSessions();
  const version = useKeptLanesVersion();
  const [rows, setRows] = useState<KeptLane[]>([]);
  const [open, setOpen] = useState<KeptOpen | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [why, setWhy] = useState<Record<string, string>>({});
  const [cannot, setCannot] = useState<string | null>(null);
  const [setting, setSetting] = useState<string | null>(null);

  // another project: nothing of the last one's stays on the page
  useEffect(() => {
    setRows([]);
    setOpen(null);
    setNotice(null);
    setWhy({});
    setCannot(null);
    setSetting(null);
  }, [root]);
  // Settings › Worktrees: remove the folders of lanes whose pull request merged. Asked when the project opens and when the
  // window is looked at again, never on a timer, and at most once an hour for a project; the shell removes nothing with work
  // of its own in it and names every folder it left. `held` are the folders a session still works in.
  const heldNow = ss.list.map((r) => r.lane?.worktree).filter((w): w is string => !!w);
  const heldRef = useRef(heldNow);
  heldRef.current = heldNow;
  useEffect(() => {
    const host = getHost();
    if (!host.laneCleanMerged || !root) return;
    let live = true;
    const run = () => {
      // the project's own choice where it set one (item 99)
      if (!worktreeSettings(root).cleanMerged || !cleanupDue(Date.now(), lastCleanup(root))) return;
      markCleanup(root, Date.now());
      void host.laneCleanMerged!(root, heldRef.current).then(
        (got) => {
          if (!live) return;
          setCannot(got.cannot);
          setSetting(got.setting ?? null);
          setWhy(Object.fromEntries(got.kept.map((k) => [k.branch, k.why])));
          if (got.removed.length > 0) {
            setNotice(got.removed.length === 1 ? t("lane.kept.cleanedOne") : t("lane.kept.cleanedMany", { n: got.removed.length }));
            keptLanesChanged();
          }
        },
        () => undefined,
      );
    };
    run();
    window.addEventListener("focus", run);
    return () => {
      live = false;
      window.removeEventListener("focus", run);
    };
  }, [root]);
  // read when the project opens, when a folder was kept or removed, when the window is looked at again, and once a minute; a
  // read keeps what was said after a removal (the branch that stayed) until the project changes
  useEffect(() => {
    const host = getHost();
    // nothing is read for a list that is not drawn
    if (!host.laneList || !root || quiet) return;
    let live = true;
    const read = () =>
      void host.laneList!(root).then(
        (got) => live && setRows(got),
        () => undefined,
      );
    read();
    const timer = setInterval(read, KEPT_POLL_MS);
    window.addEventListener("focus", read);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("focus", read);
    };
  }, [root, version, quiet]);

  // a folder a listed session holds is that lane's own, not kept
  const held = new Set(ss.list.map((r) => r.lane?.worktree).filter((w): w is string => !!w));
  // The list reads the counts of a repository's newest 20 folders only (lane.rs STATUS_MAX); the rest are read here, a few at a
  // time and each once until the project or the kept folders change, so a long list is never read in one burst. What was read
  // stands in for the list's null counts.
  const [extra, setExtra] = useState<Record<string, KeptLane>>({});
  const asked = useRef(new Set<string>());
  useEffect(() => {
    asked.current.clear();
    setExtra({});
  }, [root, version]);
  const kept = rows.filter((k) => !held.has(k.worktree)).map((k) => (k.changed === null && extra[k.worktree] ? extra[k.worktree]! : k));
  const unreadKey = kept.filter((k) => k.exists && k.changed === null && !asked.current.has(k.worktree)).slice(0, STATUS_BATCH).map((k) => k.worktree).join("\n");
  useEffect(() => {
    const host = getHost();
    if (!host.laneStatus || !unreadKey) return;
    let live = true;
    for (const worktree of unreadKey.split("\n")) {
      asked.current.add(worktree);
      void host.laneStatus(worktree).then(
        (got) => live && setExtra((was) => ({ ...was, [worktree]: got })),
        () => live && setExtra((was) => ({ ...was })),
      );
    }
    return () => {
      live = false;
    };
  }, [unreadKey]);

  // several in one go: the folders ticked, and the panel once Remove is pressed on them
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [batch, setBatch] = useState<KeptBatch | null>(null);
  // a folder that went, or a project that changed, is no longer ticked
  useEffect(() => {
    const here = new Set(rows.map((k) => k.worktree));
    setPicked((was) => (was.size === 0 || [...was].every((w) => here.has(w)) ? was : new Set([...was].filter((w) => here.has(w)))));
  }, [rows]);
  useEffect(() => {
    setPicked(new Set());
    setBatch(null);
  }, [root]);
  const confirmBatch = useCallback(async () => {
    const host = getHost();
    if (!batch || batch.busy || batch.done || !host.laneRemove) return;
    setBatch({ ...batch, busy: true });
    const { removed, left } = await removeAll(host.laneRemove, batch.asks);
    setBatch({ ...batch, busy: false, done: { removed, left } });
    setPicked(new Set());
    keptLanesChanged();
  }, [batch]);

  const confirm = useCallback(async () => {
    const host = getHost();
    if (!open || open.busy || !host.laneRemove) return;
    setOpen({ ...open, busy: true, why: null });
    try {
      const got = await host.laneRemove(open.worktree, askOf(open));
      const again = afterRemove(open, got);
      if (again) {
        // what is there is not what the person saw: nothing was done, and the panel shows the numbers there are now
        setOpen(again);
        return;
      }
      setOpen(null);
      setNotice(open.branch && !got.deleted ? t("lane.kept.branchFailed", { error: got.error ?? "" }) : null);
      keptLanesChanged();
    } catch (e) {
      setOpen(failedRemove(open, e));
    }
  }, [open]);

  if (quiet) return null;
  return (
    <KeptLanesView
      board={board}
      rows={kept}
      home={ss.home}
      open={open}
      notice={notice}
      why={why}
      cannot={cannot}
      setting={setting}
      onShow={(k) => void getHost().reveal(k.worktree).catch(() => undefined)}
      onMake={(k) => openNewSessionMenu({ chat: true, folder: root, source: { kind: "branch", branch: k.branch } })}
      onRemove={(k) => setOpen({ worktree: k.worktree, changed: k.exists ? (k.changed ?? 0) : 0, ahead: k.ahead, branch: false, busy: false, why: null })}
      onBranch={(on) => open && setOpen({ ...open, branch: on, why: null })}
      onConfirm={() => void confirm()}
      onCancel={() => setOpen(null)}
      picked={picked}
      onPick={(k, on) => setPicked((was) => { const next = new Set(was); if (on) next.add(k.worktree); else next.delete(k.worktree); return next; })}
      batch={batch}
      onBatch={() => setBatch({ asks: kept.filter((k) => picked.has(k.worktree)).map((k) => ({ worktree: k.worktree, branch: k.branch, changed: k.exists ? (k.changed ?? 0) : 0 })), busy: false, done: null })}
      onBatchConfirm={() => void confirmBatch()}
      onBatchCancel={() => setBatch(null)}
    />
  );
}
