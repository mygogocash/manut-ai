// A commit message written by the person's chosen model (item 262, the rest of item 96), in the Diff's "Not committed" scope.
//
// Suggest reads the files not committed yet that the Diff already shows, masks them, and asks the one title run (src-tauri/src/
// title_run.rs, purpose "commit": no tools, no project, bounded) for a subject and a body. What comes back is only a proposal in a
// box the person can change; Copy puts it on their clipboard. Nothing here commits, stages or runs git: a commit is made by the
// person or by the agent through the ordinary ask path, so this adds no second way to change a repository.
import { useState } from "react";
import type { DiffFile } from "../lib/protocol";
import { t, type Key } from "../i18n";
import { commitMaterial, commitText, whyKey } from "../sessions/titleWords";
import type { SessionHost } from "../sessions/host";
import { titleModel } from "../lib/titleModel";

export type CommitHost = Pick<SessionHost, "titleRun">;

/** One Suggest: the proposal as text, or the words of why there is none. Never throws. */
export async function suggestCommit(host: CommitHost, worktree: string, files: readonly DiffFile[]): Promise<{ text: string } | { why: string }> {
  if (!host.titleRun) return { why: t("titles.why.unsupported") };
  const settings = titleModel();
  try {
    const got = await host.titleRun({ agent: "claude", model: settings.model, effort: settings.effort, purpose: "commit", key: `${worktree}#commit`, material: commitMaterial(files) });
    if (!got.title) throw new Error("empty");
    return { text: commitText(got) };
  } catch (e) {
    return { why: t(`titles.why.${whyKey(e)}` as Key) };
  }
}

export interface CommitWordsViewProps {
  text: string;
  /** A proposal has come back at least once. The box stays after the person clears it, so they can type their own. */
  proposed: boolean;
  writing: boolean;
  why: string | null;
  copied: boolean;
  /** The clipboard refused or is missing; the proposal stays so the person can select and copy it by hand. */
  copyFailed?: boolean;
  onSuggest: () => void;
  onText: (v: string) => void;
  onCopy: () => void;
}

export function CommitWordsView({ text, proposed, writing, why, copied, copyFailed = false, onSuggest, onText, onCopy }: CommitWordsViewProps) {
  return (
    <div className="pd-commit" data-testid="commit-words">
      <p className="mut">{t("titles.commit.hint")}</p>
      <button type="button" className="btn" disabled={writing} onClick={onSuggest} data-testid="commit-words-suggest">
        {writing ? t("titles.suggesting") : t("titles.suggest")}
      </button>
      {why && <p role="alert" className="mut" data-testid="commit-words-why">{why}</p>}
      {proposed && (
        <>
          {/* Locked while a proposal is being written, so a late answer can never overwrite what the person typed meanwhile. */}
          <textarea className="dev-in" rows={5} value={text} disabled={writing} aria-label={t("titles.commit.label")} onChange={(e) => onText(e.currentTarget.value)} data-testid="commit-words-text" />
          <button type="button" className="btn" onClick={onCopy} data-testid="commit-words-copy">{copied ? t("titles.commit.copied") : t("titles.commit.copy")}</button>
          {copyFailed && <p role="alert" className="mut" data-testid="commit-words-copy-failed">{t("titles.commit.copyFailed")}</p>}
        </>
      )}
    </div>
  );
}

/** The Suggest of one lane's folder: `files` are the ones the "Not committed" section shows. */
export function CommitWords({ host, worktree, files }: { host: CommitHost; worktree: string; files: readonly DiffFile[] }) {
  const [text, setText] = useState("");
  const [proposed, setProposed] = useState(false);
  const [writing, setWriting] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  return (
    <CommitWordsView
      text={text}
      proposed={proposed}
      writing={writing}
      why={why}
      copied={copied}
      copyFailed={copyFailed}
      onText={(v) => {
        setText(v);
        setCopied(false);
        setCopyFailed(false);
      }}
      onSuggest={() => {
        if (writing || files.length === 0) return;
        setWriting(true);
        setWhy(null);
        setCopied(false);
        void suggestCommit(host, worktree, files).then((r) => {
          if ("text" in r) {
            setText(r.text);
            setProposed(true);
          }
          else setWhy(r.why);
          setWriting(false);
        });
      }}
      onCopy={() => {
        setCopyFailed(false);
        if (!navigator.clipboard) return setCopyFailed(true);
        void navigator.clipboard.writeText(text).then(() => setCopied(true), () => setCopyFailed(true));
      }}
    />
  );
}
