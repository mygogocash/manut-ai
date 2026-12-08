// Read-only view of a lane file (text, markdown, image, or binary notice), extracted as a leaf module so both
// LaneFiles.tsx and FileEditor.tsx can render it without a circular import.
import { t } from "../i18n";
import { Markdown } from "../chat/parts/Markdown";
import type { FilesState } from "./fileStore";
import { readFile } from "./fileRead";

/** A file's view as the shell sent it: the shell masked it before it left (item 205), so it is drawn as it is. */
export function ReadOnlyFile({ file }: { file: NonNullable<FilesState["file"]> }) {
  const safe = readFile(file);
  return (
    <section className="lf-content" aria-label={t("files.readOnly")} data-testid="lane-file-view" data-code-editor>
      <div className="mut">{t("files.readOnly")}</div>
      <div className="mono lf-path">{safe.path}</div>
      {safe.cut && (
        <p role="status" data-testid="lane-file-cut">
          {t("files.fileCut")}
        </p>
      )}
      {safe.kind === "binary" ? (
        <p data-testid="lane-file-binary">{t("files.binary")}</p>
      ) : safe.kind === "image" ? (
        <img className="lf-image" src={safe.content} alt={safe.path} data-testid="lane-file-image" />
      ) : safe.kind === "markdown" ? (
        <div className="md" data-testid="lane-file-markdown">
          <Markdown text={safe.content} />
        </div>
      ) : (
        <pre className="mono lf-text" data-testid="lane-file-text">
          {safe.content}
        </pre>
      )}
    </section>
  );
}
