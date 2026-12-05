// The GitHub review reads independently of the request's description. A failed read keeps what was shown
// and offers a retry. Repair buttons only write a draft; they never have a send or mutation capability.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { SelectionNote, type NoteTarget } from "../chat/box/SelectionNote";
import { carry } from "../chat/box/carry";
import { dropHeld, heldNotes, holdNote, pullKey, watchHeld } from "./pullNotes";
import { pullLaneSource } from "./pulls";
import { PaneDiffView } from "../code/PaneDiff";
import { setDiffPrefs, useDiffPrefs } from "../code/diffPrefs";
import { OPEN_FILES, setViewed, type DiffFolds } from "../code/viewedDiff";
import type { Current } from "../code/paneReview";
import { t } from "../i18n";
import { maskSecrets } from "../lib/secrets";
import { getSessions } from "../sessions/sessions";
import { getStore } from "../state/store";
import { Spinner } from "../ui";
import { getDraft } from "../app/drafts";
import type { BoardRow } from "./board";
import type { TaskHost } from "./host";
import type { PullDetail } from "./types";
import { commentPlaces, commentStep, fillRepairDraft, NO_COMMENTS, orderedThreads, repairPrompt, reviewBoxKey, reviewLane, type PullComments, type RepairKind, type ReviewComment } from "./pullReview";
import { PullReplyEditor } from "./PullReplyEditor";
import type { PullAction } from "./pullReply";
import "../code/lanepane.css";

function useRead<T>(read: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const [tooLarge, setTooLarge] = useState(false);
  const [busy, setBusy] = useState(true);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setBusy(true);
    setFailed(false);
    setTooLarge(false);
    void read().then((d) => { if (live) setData(d); }, (e) => { if (live) { setFailed(true); setTooLarge((e instanceof Error ? e.message : String(e)) === "review_too_large"); } }).finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [read, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { data, failed, busy, tooLarge, retry };
}

function reviewState(state: string): string {
  switch (state) {
    case "APPROVED": return t("prs.review.approved");
    case "CHANGES_REQUESTED": return t("prs.review.changes");
    case "COMMENTED": return t("prs.review.commented");
    case "DISMISSED": return t("prs.review.dismissed");
    case "PENDING": return t("prs.review.pending");
    default: return "";
  }
}

export function ReviewCommentsView({ data, current, opened, onOpen, onMove, onAction }: {
  data: PullComments;
  current: number;
  opened: ReadonlySet<string>;
  onOpen: (id: string, open: boolean) => void;
  onMove: (by: -1 | 1) => void;
  onAction?: (action: PullAction) => void;
}) {
  const places = commentPlaces(data);
  const selected = places[current]?.key;
  const draw = (c: ReviewComment, key: string) => (
    <article key={key} tabIndex={-1} data-comment-key={key} data-current={key === selected ? "true" : undefined} data-testid="prs-comment" className="prs-comment">
      <p className="l2">{maskSecrets(c.author)}{c.kind === "review" && reviewState(c.state) ? ` · ${reviewState(c.state)}` : ""}</p>
      <pre className="prs-text">{maskSecrets(c.body)}</pre>
    </article>
  );
  return <section className="prs-sec" data-testid="prs-comments">
    <div className="band">{t("prs.comments")}</div>
    <p className="l2">{t(onAction ? "prs.action.readThenAsk" : "prs.readOnly")}</p>
    {places.length > 0 && <div className="prs-comment-nav" role="group" aria-label={t("prs.comments")}>
      <button type="button" className="btn" data-testid="prs-comment-prev" disabled={current <= 0} onClick={() => onMove(-1)}>{t("prs.previousComment")}</button>
      <span role="status">{t("prs.commentPlace", { n: current + 1, total: places.length })}</span>
      <button type="button" className="btn" data-testid="prs-comment-next" disabled={current >= places.length - 1} onClick={() => onMove(1)}>{t("prs.nextComment")}</button>
    </div>}
    {orderedThreads(data.threads).map((thread) => {
      const open = thread.resolved ? opened.has(thread.id) : !opened.has(thread.id);
      return <div key={thread.id} data-testid="prs-thread" data-thread={thread.id} data-resolved={String(thread.resolved)} className="prs-thread">
        <button type="button" className="prs-thread-head" aria-expanded={open} onClick={() => onOpen(thread.id, !open)}>
          <span className="mono">{maskSecrets(thread.path)}{thread.line ? `:L${thread.line}` : ""}</span>
          <span className="l2">{t(thread.resolved ? "prs.threadResolved" : "prs.threadOpen", { n: thread.comments.length })}</span>
        </button>
        {open && thread.comments.map((c) => draw(c, `${thread.id}:${c.id}`))}
        {open && thread.more && <p className="l2">{t("prs.commentsMore")}</p>}
        {open && onAction && thread.comments[0] && <div className="prs-repair">
          <button type="button" className="btn" data-testid="prs-thread-reply" onClick={() => onAction({ kind: "reply", thread: thread.id, comment: thread.comments[0].id, body: "" })}>{t("prs.action.reply")}</button>
          <button type="button" className="btn" data-testid="prs-thread-resolve" onClick={() => onAction({ kind: thread.resolved ? "unresolve" : "resolve", thread: thread.id, comment: thread.comments[0].id })}>{t(thread.resolved ? "prs.action.unresolve" : "prs.action.resolve")}</button>
        </div>}
      </div>;
    })}
    {data.comments.map((c) => draw(c, `conversation:${c.id}`))}
    {places.length === 0 && <p className="l2">{t("prs.noComments")}</p>}
    {data.more && <p className="l2" role="status">{t("prs.commentsMore")}</p>}
  </section>;
}

export function PullReview({ host, row, detail, lane, onStartLane }: { host: TaskHost; row: BoardRow; detail: PullDetail; lane: { id: string; key: string } | null; onStartLane?: () => void }) {
  const diffBox = useRef<HTMLElement>(null);
  const waiting = useSyncExternalStore(watchHeld, () => heldNotes(pullKey(row)));
  // Lines selected in the request's diff become a note for its lane (item 254). With a lane the chip goes into its box; with none the
  // note is held and Start lane's menu opens, and the chip follows the lane the person makes (pullNotes.ts). Nothing is sent.
  const noteTarget: NoteTarget | undefined = (lane || (onStartLane && pullLaneSource(row.source, row.repo, row.pull.number))) ? {
    within: diffBox,
    hint: t(lane ? "prs.note.toLane" : "prs.note.makeLane"),
    into: (chip) => {
      if (lane) {
        const s = getSessions();
        // Recheck before writing, as repair does: a lane closed while the note was typed must not send it into another box.
        const target = reviewLane(s.getState().list, row, (id) => s.chatKey(id));
        if (!target || target.id !== lane.id || reviewBoxKey(target, (id) => s.chatKey(id)) !== lane.key) return null;
        const refused = carry(lane.key, chip);
        if (!refused) getStore().actions.openSession(lane.id);
        return refused;
      }
      const refused = holdNote(row, chip);
      if (!refused) onStartLane?.();
      return refused;
    },
  } : undefined;
  const diffRead = useCallback(() => host.pullDiff ? host.pullDiff(row.repo, row.pull.number) : Promise.reject(new Error("no_shell")), [host, row.repo, row.pull.number]);
  const commentsRead = useCallback(() => host.pullComments ? host.pullComments(row.repo, row.pull.number) : Promise.reject(new Error("no_shell")), [host, row.repo, row.pull.number]);
  const diff = useRead(diffRead);
  const comments = useRead(commentsRead);
  const prefs = useDiffPrefs();
  const [currentFile, setCurrentFile] = useState<Current>({ key: null, was: 0 });
  const [viewed, setViewedFiles] = useState<ReadonlySet<string>>(new Set());
  const [folds, setFolds] = useState<DiffFolds>(OPEN_FILES);
  const [current, setCurrent] = useState(0);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [draftFull, setDraftFull] = useState(false);
  const [action, setAction] = useState<PullAction | null>(null);
  const [requestClosed, setRequestClosed] = useState(detail.pull.state === "closed");
  const { retry: retryComments } = comments;
  const actionDone = useCallback((a: PullAction) => {
    if (a.kind === "close") setRequestClosed(true);
    if (a.kind === "reopen") setRequestClosed(false);
    retryComments();
  }, [retryComments]);
  const root = useRef<HTMLDivElement>(null);
  const places = commentPlaces(comments.data ?? NO_COMMENTS);
  const place = Math.min(current, Math.max(places.length - 1, 0));
  const open = (id: string, shouldOpen: boolean) => {
    const thread = comments.data?.threads.find((t) => t.id === id);
    if (!thread) return;
    setOpened((was) => {
      const next = new Set(was);
      if (shouldOpen === thread.resolved) next.add(id); else next.delete(id);
      return next;
    });
  };
  const move = (by: -1 | 1) => {
    const next = commentStep(place, places.length, by);
    const target = places[next];
    if (target?.thread) open(target.thread, true);
    setCurrent(next);
    // Wait until the selected resolved thread has unfolded, then focus its comment for keyboard readers.
    requestAnimationFrame(() => {
      const node = [...(root.current?.querySelectorAll<HTMLElement>("[data-comment-key]") ?? [])].find((node) => node.dataset.commentKey === target?.key);
      node?.focus({ preventScroll: true });
      node?.scrollIntoView({ block: "nearest" });
    });
  };
  const repair = (kind: RepairKind) => {
    if (!lane) return;
    const s = getSessions();
    // Recheck the session before writing. Closing a lane while a read is in flight must not target another box.
    const target = reviewLane(s.getState().list, row, (id) => s.chatKey(id));
    if (!target || target.id !== lane.id || reviewBoxKey(target, (id) => s.chatKey(id)) !== lane.key) return;
    const text = repairPrompt(detail, comments.data ?? NO_COMMENTS, kind);
    if (!fillRepairDraft(lane.key, text)) { setDraftFull(true); return; }
    getStore().actions.openSession(lane.id);
    getStore().dispatch({ type: "ui.draft", bot: lane.key, text: getDraft(lane.key) });
  };
  return <div ref={root} data-testid="prs-pull-review">
    {host.pullActionAsk && <div className="prs-repair">
      <button type="button" className="btn" disabled={!!action} data-testid="prs-request-state" onClick={() => setAction({ kind: requestClosed ? "reopen" : "close" })}>{t(requestClosed ? "prs.action.reopen" : "prs.action.close")}</button>
      {!requestClosed && <button type="button" className="btn" disabled={!!action} data-testid="prs-request-reopen" onClick={() => setAction({ kind: "reopen" })}>{t("prs.action.reopen")}</button>}
    </div>}
    {action && <PullReplyEditor host={host} repo={row.repo} number={row.pull.number} initial={action} files={diff.data?.files.map((f) => f.path) ?? []} onClose={() => setAction(null)} onDone={actionDone} />}
    {lane && <div className="prs-repair">
      <button type="button" className="btn" data-testid="prs-fix-checks" disabled={!detail.checks.some((c) => c.state === "failed")} onClick={() => repair("checks")}>{t("prs.fixChecks")}</button>
      <button type="button" className="btn" data-testid="prs-address-comments" disabled={!comments.data || comments.failed || comments.busy || !repairPrompt(detail, comments.data, "comments")} onClick={() => repair("comments")}>{t("prs.addressComments")}</button>
      <p className="l2">{t("prs.unsent")}</p>
      {draftFull && <p role="alert">{t("prs.draftFull")}</p>}
    </div>}
    <section ref={diffBox} className="prs-sec prs-pull-diff" data-testid="prs-diff" {...(noteTarget ? { "data-note-source": "" } : {})}>
      <div className="band">{t("prs.diff")}</div>
      {noteTarget && <SelectionNote chatKey={lane?.key ?? pullKey(row)} scope={{}} box={diffBox} target={noteTarget} />}
      {waiting.length > 0 && <p className="l2" role="status" data-testid="prs-held-notes">
        {t("prs.note.waiting", { n: waiting.length })} <button type="button" className="btn" data-testid="prs-held-drop" onClick={() => dropHeld(pullKey(row))}>{t("prs.note.drop")}</button>
      </p>}
      {diff.busy && !diff.data ? <Spinner /> : <>
        {diff.data?.tooLarge && <p role="status">{t("prs.diffTooLarge")}</p>}
        {!diff.data?.tooLarge && <PaneDiffView whole={diff.data ?? { files: [], moreFiles: 0 }} scopes={null} prefs={prefs} onPrefs={setDiffPrefs} current={currentFile} onCurrent={setCurrentFile} viewed={viewed} onViewed={(file, yes) => setViewedFiles((was) => setViewed(was, file, yes))} folds={folds} onFolds={setFolds} read={{ failed: diff.failed, busy: diff.busy, retry: diff.retry }} />}
      </>}
      {host.pullActionAsk && !requestClosed && !!diff.data?.files.length && <button type="button" className="btn" data-testid="prs-lines-comment" disabled={!!action} onClick={() => setAction({ kind: "lines", path: diff.data!.files[0].path, start: 1, line: 1, side: "RIGHT", body: "" })}>{t("prs.action.lines")}</button>}
    </section>
    {comments.failed && <p role="alert">{t(comments.tooLarge ? "prs.commentsTooLarge" : "prs.commentsFailed")} <button type="button" className="btn" data-testid="prs-comments-retry" disabled={comments.busy} onClick={comments.retry}>{t("prs.retry")}</button></p>}
    {comments.busy && !comments.data && <Spinner />}
    {comments.data && <ReviewCommentsView data={comments.data} current={place} opened={opened} onOpen={open} onMove={move} onAction={host.pullActionAsk && !action && !requestClosed ? setAction : undefined} />}
  </div>;
}
