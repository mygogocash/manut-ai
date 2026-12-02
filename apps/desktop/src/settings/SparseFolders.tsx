// Item 164 reuses the project's Worktrees choices. Each press saves a checked list, so a bad draft never reaches a lane.
import { useState } from "react";
import { t, type Key } from "../i18n";
import { sparseProblem } from "../lib/worktrees";
import { Row } from "./DevRow";

export interface SparseFoldersProps {
  folders: readonly string[];
  text: string;
  onText: (text: string) => void;
  onSave: (folders: string[]) => void;
}

export function SparseFoldersView({ folders, text, onText, onSave }: SparseFoldersProps) {
  const problem = text ? sparseProblem([...folders, text]) : folders.length >= 50 ? "count" : null;
  const add = () => {
    if (!text || problem) return;
    onSave([...folders, text]);
    onText("");
  };
  return (
    <Row title={t("worktrees.sparse.title")} hint={t("worktrees.sparse.hint")}>
      <div className="sparse-folders" data-testid="worktrees-sparse">
        {folders.length ? (
          <ul aria-label={t("worktrees.sparse.title")}>
            {folders.map((folder, i) => (
              <li key={`${i}:${folder}`}>
                <span className="mono">{folder}</span>{" "}
                <button type="button" className="st-btn" aria-label={t("worktrees.sparse.remove", { folder })} onClick={() => onSave(folders.filter((_, n) => n !== i))}>
                  {t("worktrees.sparse.removeButton")}
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="st-note">{t("worktrees.sparse.whole")}</p>}
        <div className="st-pair">
          {/* A text input silently strips pasted line breaks. Keep them so validation can explain the refusal. */}
          <textarea className="dev-in" rows={1} value={text} onChange={(e) => onText(e.target.value)} onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }} aria-label={t("worktrees.sparse.folder")} aria-invalid={!!problem} aria-describedby={problem ? "worktrees-sparse-error" : undefined} autoComplete="off" spellCheck={false} data-testid="worktrees-sparse-folder" />
          <button type="button" className="st-btn" disabled={!text || !!problem} onClick={add} data-testid="worktrees-sparse-add">{t("worktrees.sparse.add")}</button>
        </div>
        {problem && <p className="st-note" role="alert" id="worktrees-sparse-error">{t(`worktrees.sparse.${problem}` as Key)}</p>}
      </div>
    </Row>
  );
}

export function SparseFolders({ folders, onSave }: Pick<SparseFoldersProps, "folders" | "onSave">) {
  const [text, onText] = useState("");
  return <SparseFoldersView folders={folders} text={text} onText={onText} onSave={onSave} />;
}
