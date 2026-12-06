// A commit message written by the person's chosen model (item 262, the rest of item 96), in the Diff's "Not committed" scope.
//
// Suggest reads the files not committed yet that the Diff already shows, masks them, and asks the one title run (src-tauri/src/
// title_run.rs, purpose "commit": no tools, no project, bounded) for a subject and a body. What comes back is only a proposal in a
// box the person can change; Copy puts it on their clipboard. Nothing here commits, stages or runs git: a commit is made by the
// person or by the agent through the ordinary ask path, so this adds no second way to change a repository.
import { Button } from "@manut/ui-kit";
import { useEffect, useRef, useState } from "react";
import type { DiffFile } from "../lib/protocol";
import { t, type Key } from "../i18n";
import { commitMaterial, commitText, whyKey } from "../sessions/titleWords";
import type { SessionHost } from "../sessions/host";
import { titleModel } from "../lib/titleModel";

export type CommitHost = Pick<SessionHost, "titleRun" | "titleCancel">;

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
      <Button disabled={writing} onClick={onSuggest} testId="commit-words-suggest">
        {writing ? t("titles.suggesting") : t("titles.suggest")}
      </Button>
      {why && <p role="alert" className="mut" data-testid="commit-words-why">{why}</p>}
      {proposed && (
        <>
          {/* Locked while a proposal is being written, so a late answer can never overwrite what the person typed meanwhile. */}
          <textarea className="dev-in" rows={5} value={text} disabled={writing} aria-label={t("titles.commit.label")} onChange={(e) => onText(e.currentTarget.value)} data-testid="commit-words-text" />
          <Button onClick={onCopy} testId="commit-words-copy">{copied ? t("titles.commit.copied") : t("titles.commit.copy")}</Button>
          {copyFailed && <p role="alert" className="mut" data-testid="commit-words-copy-failed">{t("titles.commit.copyFailed")}</p>}
        </>
      )}
    </div>
  );
}

/**
 * The proposal a person has, kept by folder outside the component, which is not drawn while the Diff shows Commits or Tests or the
 * session is closed (CodeRabbit on #414: an edited message was lost without a word on the way back). A folder's draft is never given
 * to another folder. Only the text and whether one has come are kept: a run in flight is cancelled with its owner, not carried over.
 */
const drafts = new Map<string, { text: string; proposed: boolean }>();

/** Forget every kept proposal (a test starts from none). */
export function forgetCommitDrafts(): void {
  drafts.clear();
}

/** The Suggest of one lane's folder: `files` are the ones the "Not committed" section shows. */
export function CommitWords({ host, worktree, files }: { host: CommitHost; worktree: string; files: readonly DiffFile[] }) {
  const kept = drafts.get(worktree);
  const [text, setText] = useState(kept?.text ?? "");
  const [proposed, setProposed] = useState(kept?.proposed ?? false);
  const [writing, setWriting] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  // What the box holds now, so a Copy that finishes after an edit knows its words are no longer the box's.
  const current = useRef(text);
  const alive = useRef(true);
  const running = useRef(false);
  const hostRef = useRef(host);
  hostRef.current = host;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      // The run holds the one title runner until it ends or times out at 45 seconds, and nobody is left to read its answer: a
      // closed session or another view of the Diff must not make the next Suggest answer "busy" (CodeRabbit and Qodo on #414).
      if (running.current) void hostRef.current.titleCancel?.(`${worktree}#commit`).catch(() => undefined);
    };
  }, [worktree]);
  const put = (v: string, isProposed: boolean) => {
    current.current = v;
    drafts.set(worktree, { text: v, proposed: isProposed });
    setText(v);
    setProposed(isProposed);
  };
  return (
    <CommitWordsView
      text={text}
      proposed={proposed}
      writing={writing}
      why={why}
      copied={copied}
      copyFailed={copyFailed}
      onText={(v) => {
        put(v, true);
        setCopied(false);
        setCopyFailed(false);
      }}
      onSuggest={() => {
        if (writing || files.length === 0) return;
        setWriting(true);
        running.current = true;
        setWhy(null);
        setCopied(false);
        setCopyFailed(false);
        void suggestCommit(host, worktree, files).then((r) => {
          running.current = false;
          if (!alive.current) return;
          if ("text" in r) put(r.text, true);
          else setWhy(r.why);
          setWriting(false);
        });
      }}
      onCopy={() => {
        const sent = text;
        setCopied(false);
        setCopyFailed(false);
        if (!navigator.clipboard) return setCopyFailed(true);
        // The feedback is for the words that were sent: an edit made while the clipboard answers has already cleared it.
        const still = () => alive.current && current.current === sent;
        void navigator.clipboard.writeText(sent).then(() => still() && setCopied(true), () => still() && setCopyFailed(true));
      }}
    />
  );
}
