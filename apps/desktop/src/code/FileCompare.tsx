// What the editor's draft changes (item 255): the draft against the version last saved, or against the file on disk. It is drawn by the
// DiffView the Diff beside a lane uses, so a person who has read one reads the other; the lines come from textDiff.ts, and DiffView
// masks each one as it draws it, as it does every diff.
import { useMemo } from "react";
import { DiffView } from "../chat/activity/Work";
import { t } from "../i18n";
import type { DiffFile } from "../lib/protocol";
import { diffText } from "./textDiff";
import "./fileedit.css";

/** `before` is the other version (the saved one, or the disk's) and `after` the draft, so a line the draft adds is a "+" line. */
export function FileCompare({ path, title, before, after }: { path: string; title: string; before: string; after: string }) {
  const diff = useMemo(() => diffText(before, after), [before, after]);
  const file: DiffFile = { path, kind: "update", lines: diff.lines, added: diff.added, removed: diff.removed, ...(diff.more ? { more: diff.more } : {}) };
  return <section className="lf-compare" aria-label={title} data-testid="lane-file-compare">
    <div className="mut">{title}</div>
    {!diff.lines.length && diff.ends === "same" ? <p role="status" data-testid="lane-file-compare-same">{t("files.compareSame")}</p> : <>
      {diff.lines.length > 0 && <DiffView files={[file]} scroll={false} testId="lane-file-compare-diff" numbered />}
      {diff.ends !== "same" && <p role="status" data-testid="lane-file-compare-ends">{t(diff.ends === "added" ? "files.compareEndAdded" : "files.compareEndRemoved")}</p>}
    </>}
  </section>;
}
