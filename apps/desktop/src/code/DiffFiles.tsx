// The Diff's file column (item 367, `flows/code.md` "Read the diff"): the files the Diff's scope lists, one row each, with the letter git
// writes beside a changed file (M, A or D), beside the lines. Choosing a file shows its changes (PaneDiff.tsx decides how). It is a
// tree as the spec says ("the file tree is a tree"), drawn as the Files tab's tree is (FolderTree.tsx): one row in the tab order, the
// arrow keys to move between files, Home and End to go to the ends, Enter or Space to choose. What each key does is decided in
// diffFilesModel.ts; this draws the rows and carries the keys to it.
//
// A file's state is never told by colour alone: its letter is beside it for the eye, and its word ("Modified", "Added", "Deleted") is
// read out. A commit's files are a group named by the commit, and the work not committed yet or the whole list is a group with no heading,
// which the scope switch already names.
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { t } from "../i18n";
import { FILE_MARK, groupsOf, pressOnFiles, scrollToShow, splitPath, type FileActions, type FileRow } from "./diffFilesModel";
import type { Entry, Section } from "./paneReview";
import "./diffFiles.css";

export interface DiffFilesProps {
  entries: readonly Entry[];
  /** The place (from 0) of the file shown by itself; -1 while the files are read as the list, when no one file is the one shown. */
  selected: number;
  /** A file was chosen: its entry and its place among `entries`. */
  onPick: (entry: Entry, at: number) => void;
  /** What heads a commit's group. The pane draws it, so a commit's subject passes the page's masker as it does everywhere it is drawn. */
  heading: (section: Section) => ReactNode;
}

function Row({ row, selected, stop, onFocus, onPick, press, hold }: {
  row: FileRow;
  selected: boolean;
  stop: boolean;
  onFocus: (key: string) => void;
  onPick: (entry: Entry, at: number) => void;
  press: (e: KeyboardEvent, at: number) => void;
  hold: (key: string, el: HTMLElement | null) => void;
}) {
  const { entry, at, place, of } = row;
  const { file } = entry;
  const { name, dir } = splitPath(file.path);
  const mark = FILE_MARK[file.kind] ?? FILE_MARK.update;
  const renamed = file.from ? t("diff.renamed", { from: file.from }) : null;
  return (
    <div
      role="treeitem"
      className="pd-fi"
      data-testid="lane-diff-files-row"
      data-path={file.path}
      data-mark={mark.letter}
      data-section={entry.section.id}
      aria-level={1}
      aria-posinset={place}
      aria-setsize={of}
      aria-selected={selected}
      tabIndex={stop ? 0 : -1}
      title={renamed ?? file.path}
      ref={(el) => hold(entry.key, el)}
      onClick={() => onPick(entry, at)}
      onFocus={() => onFocus(entry.key)}
      onKeyDown={(e) => press(e, at)}
    >
      <span className="pd-fi-name mono">{name}</span>
      {dir && (
        <>
          {" "}
          <span className="pd-fi-dir mono">{dir}</span>
        </>
      )}
      <span className="pd-fi-mark" data-kind={file.kind} aria-hidden="true" title={t(mark.word)}>
        {mark.letter}
      </span>{" "}
      <span className="dv-say" data-find-skip>
        {t(mark.word)}
      </span>
      {renamed && (
        <>
          {" "}
          <span className="dv-say" data-find-skip>
            {renamed}
          </span>
        </>
      )}
    </div>
  );
}

export function DiffFiles({ entries, selected, onPick, heading }: DiffFilesProps) {
  const groups = groupsOf(entries);
  const id = useId();
  // Exactly one row is in the tab order (the roving tab stop): the one that last had focus, else the file shown by itself, else the first.
  const [focused, setFocused] = useState<string | null>(null);
  const held = useRef(new Map<string, HTMLElement>());
  const box = useRef<HTMLDivElement>(null);
  const shown = entries[selected]?.key;
  const stop = entries.some((e) => e.key === focused) ? focused : (shown ?? entries[0]?.key ?? null);
  // Prev and Next move the file shown without a press on the column, so the column follows it in its own scroll: only its own, never the
  // pane's, which is where the person is reading.
  useEffect(() => {
    const list = box.current;
    const row = shown === undefined ? undefined : held.current.get(shown);
    if (list && row) list.scrollTop = scrollToShow(list.scrollTop, list.clientHeight, row.offsetTop, row.offsetHeight);
  }, [shown]);
  if (entries.length === 0) return null;
  const hold = (key: string, el: HTMLElement | null) => {
    if (el) held.current.set(key, el);
    else held.current.delete(key);
  };
  const actions: FileActions = {
    focus: (key) => {
      setFocused(key);
      held.current.get(key)?.focus();
    },
    pick: (key) => {
      const at = entries.findIndex((e) => e.key === key);
      if (at >= 0) onPick(entries[at], at);
    },
  };
  const press = (e: KeyboardEvent, at: number) => {
    pressOnFiles(e, entries, at, actions);
  };
  const rowOf = (row: FileRow) => (
    <Row key={row.entry.key} row={row} selected={row.at === selected} stop={row.entry.key === stop} onFocus={setFocused} onPick={onPick} press={press} hold={hold} />
  );
  return (
    <div role="tree" className="pd-files" ref={box} aria-label={t("diff.changedFiles")} data-testid="lane-diff-files">
      {groups.map((g, gi) =>
        g.section.commit ? (
          <div key={g.section.id} role="group" className="pd-fg" aria-labelledby={`${id}-g-${gi}`} data-testid="lane-diff-files-group" data-section={g.section.id}>
            <div id={`${id}-g-${gi}`} className="pd-fh" aria-hidden="true">
              {heading(g.section)}
            </div>
            {g.rows.map(rowOf)}
          </div>
        ) : (
          g.rows.map(rowOf)
        ),
      )}
    </div>
  );
}
