// A lane's files drawn as a tree (item 255): folders that open and shut, and git's mark beside each changed file. What is open, which
// mark a folder wears and what a key does are decided in fileTree.ts and fileStore.ts; this draws them and carries the keys to them,
// as the WAI-ARIA tree pattern has it (one row in the tab order, the arrows to move, Right and Left to open and shut).
import { Button } from "@manut/ui-kit";
import { useMemo, useRef, useState } from "react";
import { t, type Key } from "../i18n";
import { ChevronDown, ChevronRight } from "../ui";
import type { FileMark, LaneFiles } from "./fileRead";
import { clickOnTree, MARK_LETTER, nextLimit, pressOnTree, shownRows, treeOf, treeRows, type TreeActions, type TreeRow } from "./fileTree";
import "./filetree.css";

/** What a screen reader says for a mark: the letter beside a file is for the eye and is hidden from it. */
const MARK_WORD: Readonly<Record<FileMark, Key>> = {
  added: "files.mark.added", modified: "files.mark.modified", untracked: "files.mark.untracked", conflict: "files.mark.conflict",
};

export interface FolderTreeProps {
  files: LaneFiles;
  /** The folders that are open: the store keeps them, so a pane switch does not shut them. */
  open: ReadonlySet<string>;
  selected: string | null;
  /** The most rows drawn, so a very long list is not all in the page; the row of `selected` and the row that has focus are always drawn. */
  limit: number;
  onToggle(folder: string, open: boolean): void;
  onPick(path: string): void;
  /** A double click on a file: the tab it opens in stays (item 352). */
  onKeep?(path: string): void;
  /** Show more: the limit now asked for, a page past the rows on the screen, so each press adds rows even when the open file's row lay past the old limit. */
  onMore(limit: number): void;
}

/** The Show more button, a plain function so its test can press it. */
export function MoreRows({ shown, total, onMore }: { shown: number; total: number; onMore(limit: number): void }) {
  if (total <= shown) return null;
  return <Button onClick={() => onMore(nextLimit(shown))} testId="lane-files-more">{t("files.moreRows", { n: total - shown })}</Button>;
}

function Row({ row, selected, stop, at, rows, actions, onFocus, hold, onKeep }: {
  row: TreeRow; selected: boolean; stop: boolean; at: number; rows: readonly TreeRow[]; actions: TreeActions;
  onFocus(path: string): void; hold(path: string, el: HTMLElement | null): void; onKeep?: (path: string) => void;
}) {
  const { node, depth, place, of, expanded } = row;
  const folder = node.kind === "folder";
  // A shut folder wears the strongest mark inside it; an open one shows the marks of its files instead.
  const mark = node.kind === "file" ? node.mark : expanded ? null : node.inside;
  return <div role="treeitem" className="ft-row" data-testid="lane-files-row" data-path={node.path} data-kind={node.kind} data-mark={mark ?? undefined}
    aria-level={depth + 1} aria-posinset={place} aria-setsize={of}
    aria-expanded={folder ? expanded : undefined} aria-selected={folder ? undefined : selected}
    tabIndex={stop ? 0 : -1} title={node.path} style={{ paddingInlineStart: 4 + depth * 14 }}
    ref={(el) => { hold(node.path, el); }}
    onClick={() => clickOnTree(row, actions)} onDoubleClick={() => { if (!folder) onKeep?.(node.path); }} onFocus={() => onFocus(node.path)} onKeyDown={(e) => { pressOnTree(e, rows, at, actions); }}>
    <span className="ft-chev" aria-hidden="true">{folder ? expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} /> : null}</span>
    <span className="ft-name mono">{node.name}</span>
    {mark && !folder && <><span className="ft-mark" data-mark={mark} aria-hidden="true" title={t(MARK_WORD[mark])}>{MARK_LETTER[mark]}</span>{" "}<span className="vh">{t(MARK_WORD[mark])}</span></>}
    {mark && folder && <><span className="ft-dot" data-mark={mark} aria-hidden="true" title={t("files.folderChanged")} />{" "}<span className="vh">{t("files.folderChanged")}</span></>}
  </div>;
}

export function FolderTree(p: FolderTreeProps) {
  // Rebuilt only when the list or the open folders change, not on every key the person types in an editor beside it.
  const rows = useMemo(() => treeRows(treeOf(p.files), p.open), [p.files, p.open]);
  const picked = p.selected === null ? -1 : rows.findIndex((r) => r.node.path === p.selected);
  // Exactly one row is in the tab order (the roving tab stop): the one last focused, else the open file's, else the first.
  const [focused, setFocused] = useState<string | null>(null);
  // The row that has focus is drawn whatever the limit, as the open file's row is: shutting the folder the open file is in leaves that folder
  // with focus, and it may lie past the limit.
  const shown = shownRows(rows, p.limit, p.selected, focused);
  const drawn = rows.slice(0, shown);
  const held = useRef(new Map<string, HTMLElement>());
  const hold = (path: string, el: HTMLElement | null) => { if (el) held.current.set(path, el); else held.current.delete(path); };
  const stop = drawn.some((r) => r.node.path === focused) ? focused : picked >= 0 ? p.selected : drawn[0]?.node.path ?? null;
  const actions: TreeActions = {
    focus: (path) => { setFocused(path); held.current.get(path)?.focus(); },
    toggle: p.onToggle,
    pick: p.onPick,
  };
  return <>
    <div role="tree" className="ft" aria-label={t("lane.pane.files")} data-testid="lane-files-list">
      {drawn.map((row, at) => <Row key={row.node.path} row={row} at={at} rows={drawn} actions={actions} selected={row.node.path === p.selected}
        stop={row.node.path === stop} onFocus={setFocused} hold={hold} onKeep={p.onKeep} />)}
    </div>
    <MoreRows shown={shown} total={rows.length} onMore={p.onMore} />
  </>;
}
