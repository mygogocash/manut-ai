import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { t } from "../i18n";
import { maskSecrets } from "../lib/secrets";
import { ACTION_WORDS, hasWords, PullActionFlow, refusalWord, type PullAction, type PullActionAsk, type PullActionHost } from "./pullReply";

/** Everything the one Yes covers is shown whole, using the shell's ask rather than the editable draft. */
export function PullActionWords({ ask }: { ask: PullActionAsk }) {
  const { repo, number, action } = ask.request;
  return <div data-testid="prs-action-words">
    <h3>{t(ACTION_WORDS[action.kind])}</h3>
    <p>{t("prs.action.request", { repo, n: number })}</p>
    {"thread" in action && <p className="mono">{t("prs.action.thread", { thread: action.thread, comment: action.comment })}</p>}
    {action.kind === "lines" && <>
      <p className="mono">{t("prs.action.location", { path: maskSecrets(action.path), start: action.start, end: action.line, side: action.side })}</p>
      <p className="mono">{t("prs.action.commit", { head: ask.head })}</p>
    </>}
    {hasWords(action) ? <pre className="prs-text">{maskSecrets(action.body)}</pre> : <p>{t("prs.action.noWords")}</p>}
    <p className="l2">{t("prs.action.once")}</p>
  </div>;
}

export function PullReplyEditor({ host, repo, number, initial, files, onClose, onDone }: {
  host: PullActionHost; repo: string; number: number; initial: PullAction; files: string[];
  onClose: () => void; onDone: (action: PullAction) => void;
}) {
  const [flow] = useState(() => new PullActionFlow(host));
  const state = useSyncExternalStore(flow.subscribe, flow.get, flow.get);
  const [action, setAction] = useState(initial);
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (state.stage === "draft" || state.stage === "confirm") section.current?.focus();
  }, [state.stage]);
  useEffect(() => {
    if (!hasWords(initial)) void flow.open({ repo, number, action: initial });
    return () => { void flow.close(); };
  }, [flow, initial, number, repo]);
  useEffect(() => { if (state.done?.outcome === "done" && state.ask) onDone(state.ask.request.action); }, [state.done, state.ask, onDone]);
  const cancel = async () => {
    if (state.stage === "confirm") await flow.answer(false);
    await flow.close();
    onClose();
  };
  const busy = state.stage === "opening" || state.stage === "sending";
  return <section ref={section} tabIndex={-1} aria-busy={busy} className="prs-sec prs-action-editor" data-testid="prs-action-editor" aria-label={t(ACTION_WORDS[initial.kind])}>
    {state.stage === "draft" || state.stage === "opening" ? <form onSubmit={(e) => { e.preventDefault(); void flow.open({ repo, number, action }); }}>
      <h3>{t(ACTION_WORDS[action.kind])}</h3>
      <p>{t("prs.action.request", { repo, n: number })}</p>
      {action.kind === "lines" && <div className="prs-action-fields">
        <label>{t("prs.action.file")}<select value={action.path} disabled={busy} onChange={(e) => setAction({ ...action, path: e.target.value })}>{files.map((p) => <option key={p} value={p}>{p}</option>)}</select></label>
        <label>{t("prs.action.start")}<input type="number" min={1} max={2147483647} required value={action.start} disabled={busy} onChange={(e) => setAction({ ...action, start: e.target.valueAsNumber })} /></label>
        <label>{t("prs.action.end")}<input type="number" min={action.start} max={2147483647} required value={action.line} disabled={busy} onChange={(e) => setAction({ ...action, line: e.target.valueAsNumber })} /></label>
        <label>{t("prs.action.side")}<select value={action.side} disabled={busy} onChange={(e) => setAction({ ...action, side: e.target.value as "LEFT" | "RIGHT" })}><option value="RIGHT">{t("prs.action.newSide")}</option><option value="LEFT">{t("prs.action.oldSide")}</option></select></label>
      </div>}
      {hasWords(action) && <label>{t("prs.action.words")}<textarea data-testid="prs-action-body" required maxLength={16384} value={action.body} disabled={busy} onChange={(e) => setAction({ ...action, body: e.target.value })} /></label>}
      <button type="submit" className="btn" disabled={busy || (hasWords(action) && !action.body.trim())} data-testid="prs-action-ask">{t("prs.action.review")}</button>
    </form> : state.ask && <PullActionWords ask={state.ask} />}
    {busy && <p role="status">{t(state.stage === "opening" ? "prs.action.opening" : "prs.action.sending")}</p>}
    {state.stage === "confirm" && <button type="button" className="btn" data-testid="prs-action-yes" onClick={() => void flow.answer(true)}>{t("prs.action.approve")}</button>}
    {state.error && <p role="alert">{t(refusalWord(state.error))}</p>}
    {state.done?.outcome === "refused" && <p role="alert">{t(refusalWord(state.done.error))}</p>}
    {state.done?.outcome === "done" && <p role="status">{t("prs.action.done")}</p>}
    {state.done?.outcome === "declined" && <p role="status">{t("prs.action.cancelled")}</p>}
    <button type="button" className="btn" data-testid="prs-action-cancel" disabled={state.stage === "sending"} onClick={() => void cancel()}>{t(state.stage === "done" ? "prs.action.dismiss" : "prs.action.cancel")}</button>
  </section>;
}
