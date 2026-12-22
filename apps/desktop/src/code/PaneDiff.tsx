// The Diff in the pane beside a lane, as a review (item 146). It lists the files the lane changed, drawn by the app's own
// `DiffView` (chat/activity/Work.tsx), in three scopes: All changes (everything since the lane started, the list it has always
// been), Not committed (the folder against HEAD) and Commits (one section for each of the lane's own commits, newest first). The
// files are read as the list or one at a time, with Prev and Next and the file's place ("2 of 7"), and drawn unified or side by side;
// both choices are kept on this computer (diffPrefs.ts). Text selected in the lines can be noted for the chat beside it
// (chat/box/SelectionNote.tsx, which reads the lines back from the attributes `DiffView` draws): the note carries the file and the
// line range, and nothing is sent. Where the Diff was read from git and an editor is installed, the number of each line opens the file in the
// person's editor at that line (item 249, `openFileInEditor`), by the same shell path as Open in an editor: the page names the editor
// from the shell's fixed list and the file inside its folder, never a command. A commit's section is the one place it does not, since its
// numbers are the file's as it was when the commit was made.
//
// `PaneDiffView` takes everything it shows as props, as `LanePaneView` does, so a test can draw it. The one thing it keeps is whether
// a commit's section is open. What a press on a line's number does is not kept here either: `useOpenLine` makes it, for `LanePane`
// to hand down, so the view stays a plain function of its props.
import { Button } from "@manut/ui-kit";
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DiffView, type DiffFileControls, type DiffLayout, type DiffOpen } from "../chat/activity/Work";
import { t, type Key } from "../i18n";
import { maskSecrets } from "../lib/secrets";
import type { DiffFile } from "../lib/protocol";
import { getStore } from "../state/store";
import type { ChatItem } from "../state/types";
import { ChevronRight } from "../ui";
import { Modes } from "../ui/Modes";
import type { DiffPrefs } from "./diffPrefs";
import { openFileInEditor, type EditorHost } from "./editor";
import type { LaneReview } from "./laneFolder";
import { diffKey, foldAll, generatedFile, OPEN_FILES, viewedCount, type DiffFolds } from "./viewedDiff";
import { DiffFiles } from "./DiffFiles";
import { entriesOf, placeOf, sectionsOf, stepPlace, SCOPES, type Current, type Entry, type Scope, type Section, type WholeList } from "./paneReview";
import {
  attributeReplyChanges,
  clearReplyAttribution,
  extractReplyTurns,
  useSelectedReplyAttribution,
  type ReplyAttribution,
  type ReplyAttributionError,
  type ReplyTurnRecord,
} from "./replyAttribution";
import { ReplyChangesView } from "./ReplyChangesView";

export interface PaneScopes {
  scope: Scope;
  onScope: (scope: Scope) => void;
  /** What the shell read for Not committed and Commits, once it has; none until then. */
  review: LaneReview | null;
  /** The newest try to read it failed. */
  failed: boolean;
  busy?: boolean;
  retry?: () => void;
}

/** Where a line of the Diff opens its file: the host that asks the shell, the folder every path in the Diff is relative to (a lane's
 *  worktree, or the developer's repository), and the name of the editor the person chose, for the buttons' words. */
export interface PaneEditor {
  host: EditorHost;
  folder: string;
  name: string;
}

export interface PaneDiffProps {
  /** What a press on a line's number does (`useOpenLine`): set only while an editor is installed and the Diff was read from git, whose
   *  paths are relative to one folder; else the numbers are plain. */
  open?: DiffOpen;
  /** Why the last press did not open the file, in the app's own words; empty when it did or none was made. */
  openFailed?: string;
  /** Draws the commit-message proposal for the files not committed yet (item 262); none unless the person turned titles on. */
  commitWords?: (files: DiffFile[]) => ReactNode;
  whole: WholeList;
  /** The scopes, where the shell can read the lane's folder; none where only the chat's events say what changed (the Diff is then the
   *  whole list alone). */
  scopes: PaneScopes | null;
  prefs: DiffPrefs;
  onPrefs: (patch: Partial<DiffPrefs>) => void;
  current: Current;
  onCurrent: (current: Current) => void;
  viewed?: ReadonlySet<string>;
  onViewed?: (file: DiffFile, viewed: boolean) => void;
  folds?: DiffFolds;
  onFolds?: (folds: DiffFolds) => void;
  read?: { failed: boolean; busy: boolean; retry: () => void };
  /** Optional reply-scoped attribution view (UX E09, #1123): kept separate from the three Git scopes. */
  replyAttribution?: ReplyAttribution | null;
  replyError?: Pick<ReplyAttributionError, "message" | "retry"> | null;
  replyTurns?: readonly ReplyTurnRecord[];
  onSelectReply?: (replyId: string) => void;
  onClearReply?: () => void;
}

/** What a press on the number of a line of the Diff does (item 249): it opens the file at that line in the person's editor, through
 *  `openFileInEditor` and so the shell's own path, and keeps why it did not, in the app's own words, for the pane to say. The object is the
 *  same while the editor is, so the lines already drawn are not drawn again; with no editor there is none, and the numbers are plain. */
export function useOpenLine(editor: PaneEditor | undefined): { open: DiffOpen | undefined; failed: string } {
  const [failed, setFailed] = useState("");
  const host = editor?.host;
  const folder = editor?.folder;
  const name = editor?.name;
  const open = useMemo<DiffOpen | undefined>(
    () =>
      host && folder && name
        ? {
            name,
            go: (file, line) => {
              void openFileInEditor(host, folder, { path: file.path, row: line }).then(
                () => setFailed(""),
                (e: unknown) => setFailed(e instanceof Error && e.message ? e.message : t("editor.fail.other")),
              );
            },
          }
        : undefined,
    [host, folder, name],
  );
  return { open, failed: open ? failed : "" };
}

const SCOPE_WORDS: Record<Scope, Key> = { all: "lane.pane.diff.scope.all", uncommitted: "lane.pane.diff.scope.uncommitted", commits: "lane.pane.diff.scope.commits" };
const NONE_WORDS: Record<Scope, Key> = { all: "lane.pane.diff.none", uncommitted: "lane.pane.diff.noneUncommitted", commits: "lane.pane.diff.noneCommits" };

// Memoised on its files, which stay the same array while nothing was read again: a long diff is not drawn again for each word of an
// answer that streams in beside it.
const Files = memo(function Files({ files, layout, controls }: { files: DiffFile[]; layout: DiffLayout; controls: DiffFileControls }) {
  return <DiffView files={files} scroll={false} testId="lane-diff" layout={layout} numbered controls={controls} />;
});

/** The one file shown by itself, which takes the height its lines need and leaves the scrolling to the pane. */
const One = memo(function One({ file, layout, controls }: { file: DiffFile; layout: DiffLayout; controls: DiffFileControls }) {
  const files = useMemo(() => [file], [file]);
  return <DiffView files={files} scroll={false} testId="lane-diff" layout={layout} numbered tall controls={controls} />;
});

const filesWords = (n: number): string => (n === 1 ? t("lane.pane.diff.filesOne") : t("lane.pane.diff.filesMany", { n }));

/** What heads a section: the commit's short id and subject, or Not committed yet. A subject can hold a key, so it passes the page's masker too. */
function Heading({ s }: { s: Section }) {
  if (!s.commit) return <span className="pd-sub">{t("lane.pane.diff.sec.uncommitted")}</span>;
  return (
    <>
      <span className="mono pd-id">{s.commit.id}</span>{" "}
      <span className="pd-sub">{maskSecrets(s.commit.subject) || t("lane.pane.diff.sec.noSubject")}</span>
    </>
  );
}

interface ReadingFiles {
  controls: (section: Section) => DiffFileControls;
  folds: DiffFolds;
  onFolds: (folds: DiffFolds) => void;
  retry?: () => void;
  busy?: boolean;
}

/** A section's files, or why it has none. Generated files stay under one counted row until opened. */
function SectionFiles({ s, layout, reading, tall = false }: { s: Section; layout: DiffLayout; reading: ReadingFiles; tall?: boolean }) {
  if (s.commit?.unread) {
    return (
      <div className="pd-read-failed" role="status" data-testid="lane-diff-unread">
        <span className="mut">{t("lane.pane.diff.commitUnread")}</span>
        {reading.retry && <Button disabled={reading.busy} onClick={reading.retry} testId="lane-diff-retry">{t("lane.pane.diff.tryAgain")}</Button>}
      </div>
    );
  }
  if (s.files.length === 0 && s.commit) {
    return (
      <p className="mut lp-none" data-testid="lane-diff-commit-empty">
        {t("lane.pane.diff.commitEmpty")}
      </p>
    );
  }
  const regular = s.files.filter((file) => !generatedFile(file));
  const generated = s.files.filter(generatedFile);
  const open = reading.folds.expandedGroups.has(s.id);
  return (
    <>
      {tall && regular[0] ? <One file={regular[0]} layout={layout} controls={reading.controls(s)} /> : <Files files={regular} layout={layout} controls={reading.controls(s)} />}
      {generated.length > 0 && (
        <div className="pd-generated" data-testid="lane-diff-generated">
          <button type="button" className="pd-sec-h" aria-expanded={open} data-testid="lane-diff-generated-head" onClick={() => {
            const expandedGroups = new Set(reading.folds.expandedGroups);
            if (open) expandedGroups.delete(s.id);
            else expandedGroups.add(s.id);
            reading.onFolds({ ...reading.folds, expandedGroups });
          }}>
            <span className="pd-chev" aria-hidden="true"><ChevronRight /></span>
            {t(generated.length === 1 ? "lane.pane.diff.generatedOne" : "lane.pane.diff.generatedMany", { n: generated.length })}
          </button>
          {open && (tall ? <One file={generated[0]} layout={layout} controls={reading.controls(s)} /> : <Files files={generated} layout={layout} controls={reading.controls(s)} />)}
        </div>
      )}
      {s.moreFiles > 0 && (
        <p className="mut lp-none" data-testid="lane-diff-more-files">
          {t("lane.pane.diff.moreFiles", { n: s.moreFiles })}
        </p>
      )}
    </>
  );
}

/** One of the lane's commits: its heading, which opens and shuts its files. The newest opens first and the rest stay shut, so a
 *  lane of many commits is a short list a person opens from. */
function CommitSection({ s, layout, first, reading }: { s: Section; layout: DiffLayout; first: boolean; reading: ReadingFiles }) {
  const [open, setOpen] = useState(first);
  return (
    <section className="pd-sec" data-testid="lane-diff-commit" data-commit={s.id}>
      <button type="button" className="pd-sec-h" aria-expanded={open} onClick={() => setOpen((o) => !o)} data-testid="lane-diff-commit-head">
        <span className="pd-chev" aria-hidden="true">
          <ChevronRight />
        </span>
        <Heading s={s} />{" "}
        <span className="mut pd-n">{s.commit?.unread ? "" : filesWords(s.files.length + s.moreFiles)}</span>
      </button>
      {open && <SectionFiles s={s} layout={layout} reading={reading} />}
    </section>
  );
}

const NO_MARKS: ReadonlySet<string> = new Set();
const EMPTY_ITEMS: readonly ChatItem[] = [];
const nothing = () => undefined;

/** Read the active coding session's timeline items in the browser without instantiating the store during SSR or Node tests. */
function readActiveSessionItems(enabled: boolean): readonly ChatItem[] {
  if (!enabled || typeof window === "undefined") return EMPTY_ITEMS;
  const state = getStore().getState();
  if (state.ui.view !== "session" || !state.ui.session) return EMPTY_ITEMS;
  return state.chats[`agent:${state.ui.session}`]?.items ?? EMPTY_ITEMS;
}

function useActiveSessionItems(enabled: boolean): readonly ChatItem[] {
  const [items, setItems] = useState<readonly ChatItem[]>(() => readActiveSessionItems(enabled));
  useEffect(() => {
    if (!enabled || typeof window === "undefined") {
      setItems(EMPTY_ITEMS);
      return;
    }
    const sync = () => setItems(readActiveSessionItems(true));
    sync();
    return getStore().subscribe(sync);
  }, [enabled]);
  return enabled ? items : EMPTY_ITEMS;
}

export function PaneDiffView({
  whole,
  scopes,
  prefs,
  onPrefs,
  current,
  onCurrent,
  viewed = NO_MARKS,
  onViewed = nothing,
  folds = OPEN_FILES,
  onFolds = nothing,
  read,
  open,
  openFailed,
  commitWords,
  replyAttribution,
  replyError,
  replyTurns,
  onSelectReply,
  onClearReply,
}: PaneDiffProps) {
  const scope: Scope = scopes?.scope ?? "all";
  const review = scopes?.review ?? null;
  const storeReply = useSelectedReplyAttribution();
  // Only read active coding session items in the lane pane (scopes !== null), leaving PR review panes untouched.
  const activeSessionItems = useActiveSessionItems(scopes !== null && replyTurns === undefined);
  const derivedTurns = useMemo(
    () => (replyTurns !== undefined ? replyTurns : extractReplyTurns(activeSessionItems)),
    [replyTurns, activeSessionItems],
  );
  const [pickedReplyId, setPickedReplyId] = useState<string | null>(null);
  const [replyAnnouncement, setReplyAnnouncement] = useState("");
  const lastReplyTriggerRef = useRef<HTMLButtonElement | null>(null);

  const pickedAttribution = useMemo(() => {
    if (!pickedReplyId) return null;
    const idx = derivedTurns.findIndex((turn) => turn.replyId === pickedReplyId);
    if (idx < 0) return null;
    return attributeReplyChanges(derivedTurns[idx], {
      laterTurns: derivedTurns.slice(idx + 1),
      review,
      workingTreeFiles: review ? undefined : whole.files,
      currentHead: review?.commits[0]?.id ?? null,
    });
  }, [pickedReplyId, derivedTurns, review, whole.files]);

  const activeReply =
    replyAttribution !== undefined ? replyAttribution : (storeReply?.attribution ?? pickedAttribution);
  const activeReplyError = replyError !== undefined ? replyError : (storeReply?.error ?? null);

  const handleOpenFullDiff = () => {
    setPickedReplyId(null);
    clearReplyAttribution();
    onClearReply?.();
    scopes?.onScope("all");
    setReplyAnnouncement(t("replyDiff.liveClosed"));
    queueMicrotask(() => lastReplyTriggerRef.current?.focus());
  };

  const handlePickReply = (replyId: string, trigger?: HTMLButtonElement | null) => {
    if (trigger) lastReplyTriggerRef.current = trigger;
    if (onSelectReply) {
      onSelectReply(replyId);
    } else {
      clearReplyAttribution();
      setPickedReplyId(replyId);
    }
    setReplyAnnouncement(t("replyDiff.liveOpened"));
  };

  if (activeReply !== null || activeReplyError !== null) {
    return (
      <div className="pd" data-testid="lane-diff-pane" data-scope={scope} data-layout={prefs.layout} data-one="false" data-reply-view="true">
        <ReplyChangesView
          attribution={activeReply}
          error={activeReplyError}
          layout={prefs.layout}
          replies={derivedTurns.map((turn, idx) => ({
            replyId: turn.replyId,
            label: turn.label || t("replyDiff.replyLabel", { n: idx + 1 }),
          }))}
          onSelectReply={(id) => handlePickReply(id)}
          onOpenFullDiff={handleOpenFullDiff}
          announcement={replyAnnouncement}
        />
      </div>
    );
  }

  const sections = sectionsOf(scope, whole, review);
  const entries = entriesOf(sections);
  const waiting = scope !== "all" && review === null;
  // the scope has no file, or no commit, to list
  const empty = !waiting && (sections.length === 0 || (!sections[0].commit && sections[0].files.length === 0));
  const place = placeOf(entries, current.key, current.was);
  const one = prefs.one && entries.length > 0;
  const shown = one ? entries[place] : null;
  const showFiles = entries.length > 0 && !waiting;
  const move = (by: 1 | -1) => {
    const to = stepPlace(place, entries.length, by);
    onCurrent({ key: entries[to].key, was: to });
  };
  // Picking a file in the left column shows that file by itself on the right, and opens its body if it was folded.
  const pickFile = (entry: Entry, at: number) => {
    onCurrent({ key: entry.key, was: at });
    if (!prefs.one) onPrefs({ one: true });
    if (folds.collapsed.has(entry.key)) {
      const next = new Set(folds.collapsed);
      next.delete(entry.key);
      onFolds({ ...folds, collapsed: next });
    }
  };
  const more = sections.reduce((n, s) => n + s.moreFiles, 0);
  const failed = scope === "all" ? read?.failed : scopes?.failed;
  const busy = scope === "all" ? read?.busy : scopes?.busy;
  const retry = scope === "all" ? read?.retry : scopes?.retry;
  const reading: ReadingFiles = {
    folds,
    onFolds,
    retry,
    busy,
    controls: (s) => ({
      // A commit's lines are numbered as the file was when the commit was made, which the commits after it and the work not committed
      // yet may have moved, so its numbers stay plain: only the lists of the folder as it is now open the file at a line.
      open: s.commit ? undefined : open,
      collapsed: (file) => folds.collapsed.has(`${s.id}\u0000${file.path}`),
      header: (file) => {
        const key = `${s.id}\u0000${file.path}`;
        const collapsed = folds.collapsed.has(key);
        return <span className="pd-file-acts">
          <label className="pd-viewed">
            <input type="checkbox" checked={viewed.has(diffKey(file))} onChange={(event) => onViewed(file, event.currentTarget.checked)} data-testid="lane-diff-viewed" />
            {t("lane.pane.diff.viewed")}
          </label>
          <button type="button" className="pd-fold" aria-expanded={!collapsed} aria-label={t(collapsed ? "lane.pane.diff.expandFile" : "lane.pane.diff.collapseFile", { path: file.path })} data-testid="lane-diff-fold" onClick={() => {
            const next = new Set(folds.collapsed);
            if (collapsed) next.delete(key);
            else next.add(key);
            onFolds({ ...folds, collapsed: next });
          }}><ChevronRight /></button>
        </span>;
      },
    }),
  };
  return (
    <div className="pd" data-testid="lane-diff-pane" data-scope={scope} data-layout={prefs.layout} data-one={one ? "true" : "false"}>
      {(scopes || entries.length > 0) && (
        <div className="pd-bar">
          {scopes && (
            <Modes
              label={t("lane.pane.diff.scope")}
              value={scopes.scope}
              options={SCOPES.map((v) => ({ value: v, label: t(SCOPE_WORDS[v]) }))}
              onChange={(v) => scopes.onScope(v as Scope)}
              testId="lane-diff-scope"
            />
          )}
          {entries.length > 0 && (
            <>
              <Modes
                label={t("lane.pane.diff.layout")}
                value={prefs.layout}
                options={[
                  { value: "unified", label: t("lane.pane.diff.layout.unified") },
                  { value: "split", label: t("lane.pane.diff.layout.split") },
                ]}
                onChange={(v) => onPrefs({ layout: v as DiffLayout })}
                testId="lane-diff-layout"
              />
              <Modes
                label={t("lane.pane.diff.show")}
                value={prefs.one ? "one" : "list"}
                options={[
                  { value: "list", label: t("lane.pane.diff.show.list") },
                  { value: "one", label: t("lane.pane.diff.show.one") },
                ]}
                onChange={(v) => {
                  // opening one at a time starts at the first file, and follows it from there
                  if (v === "one") onCurrent({ key: entries[0]?.key ?? null, was: 0 });
                  onPrefs({ one: v === "one" });
                }}
                testId="lane-diff-show"
              />
              <Button onClick={() => onFolds(foldAll(entries, true))} testId="lane-diff-collapse-all">{t("lane.pane.diff.collapseAll")}</Button>
              <Button onClick={() => onFolds(foldAll(entries, false))} testId="lane-diff-expand-all">{t("lane.pane.diff.expandAll")}</Button>
            </>
          )}
        </div>
      )}
      {derivedTurns.length > 0 && (
        <div className="rc-reply-bar" role="group" aria-label={t("replyDiff.byReply")} data-testid="lane-diff-reply-bar">
          <span className="rc-reply-bar-label">{t("replyDiff.byReply")}</span>
          {derivedTurns.map((turn, idx) => (
            <button
              key={turn.replyId}
              type="button"
              className="rc-reply-choice"
              aria-pressed={false}
              data-testid={`lane-diff-reply-${turn.replyId}`}
              onClick={(e) => handlePickReply(turn.replyId, e.currentTarget)}
            >
              {turn.label ? maskSecrets(turn.label) : t("replyDiff.replyLabel", { n: idx + 1 })}
            </button>
          ))}
        </div>
      )}
      {openFailed && (
        <p className="mut lp-none" role="alert" data-testid="lane-diff-open-failed">
          {openFailed}
        </p>
      )}
      {entries.length > 0 && <p className="mut" role="status" data-testid="lane-diff-viewed-count">{t("lane.pane.diff.viewedCount", { n: viewedCount(entries.map((entry) => entry.file), viewed), total: entries.length })}</p>}
      {failed && <div className="pd-read-failed" role="status" data-testid="lane-diff-failed">
        <span>{t("lane.pane.diff.readFailed")}</span>
        {retry && <Button disabled={busy} onClick={retry} testId="lane-diff-retry">{t("lane.pane.diff.tryAgain")}</Button>}
      </div>}
      {waiting && !failed && <p className="mut lp-none" role="status" data-testid="lane-diff-reading">{t("lane.pane.diff.reading")}</p>}
      {empty && !failed && (
        <p className="mut lp-none" data-testid={scope === "all" ? "lane-diff-none" : `lane-diff-none-${scope}`}>
          {t(NONE_WORDS[scope])}
        </p>
      )}
      {scope === "uncommitted" && !empty && !waiting && commitWords?.(sections[0]?.files ?? [])}
      {!empty && !waiting && (
        <div className="pd-cols" {...(showFiles ? { "data-files": "" } : {})}>
          {showFiles && (
            <DiffFiles
              entries={entries}
              selected={one ? place : -1}
              onPick={pickFile}
              heading={(s) => <Heading s={s} />}
            />
          )}
          <div className="pd-main">
            {shown && (
              <div className="pd-one" data-testid="lane-diff-one">
                <div className="pd-nav" role="group" aria-label={t("lane.pane.diff.files")}>
                  <Button disabled={place <= 0} onClick={() => move(-1)} testId="lane-diff-prev">
                    {t("lane.pane.diff.prev")}
                  </Button>
                  <span className="pd-place" role="status" data-testid="lane-diff-place">
                    {t("lane.pane.diff.place", { n: place + 1, total: entries.length })}
                  </span>
                  <Button disabled={place >= entries.length - 1} onClick={() => move(1)} testId="lane-diff-next">
                    {t("lane.pane.diff.next")}
                  </Button>
                </div>
                {shown.section.id !== "all" && (
                  <p className="pd-in" data-testid="lane-diff-in">
                    <Heading s={shown.section} />
                  </p>
                )}
                <SectionFiles s={{ ...shown.section, files: [shown.file], moreFiles: 0 }} layout={prefs.layout} reading={reading} tall />
                {more > 0 && (
                  <p className="mut lp-none" data-testid="lane-diff-more-files">
                    {t("lane.pane.diff.moreFiles", { n: more })}
                  </p>
                )}
              </div>
            )}
            {!one && (
              <div className="pd-list" data-testid="lane-diff-list">
                {scope === "commits" ? (
                  <>
                    {sections.map((s, i) => (
                      <CommitSection key={s.id} s={s} layout={prefs.layout} first={i === 0} reading={reading} />
                    ))}
                    {review && review.moreCommits > 0 && (
                      <p className="mut lp-none" data-testid="lane-diff-more-commits">
                        {t("lane.pane.diff.moreCommits", { n: review.moreCommits })}
                      </p>
                    )}
                  </>
                ) : (
                  sections.map((s) => (
                    <section key={s.id} className="pd-sec" data-testid={s.id === "all" ? undefined : "lane-diff-section"} data-section={s.id}>
                      {s.id !== "all" && (
                        <h3 className="pd-sec-h pd-sec-static">
                          <Heading s={s} />{" "}
                          <span className="mut pd-n">{filesWords(s.files.length + s.moreFiles)}</span>
                        </h3>
                      )}
                      <SectionFiles s={s} layout={prefs.layout} reading={reading} />
                    </section>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
