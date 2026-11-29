import { useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { getStore } from "../state/store";
import { openReviewAsk, answerStackAsk, withdrawStackAsk } from "../code/reviewAsk";
import { fillRestack, invalidateStack, stackReadFailed, stackWords, useStack, type StackAsk, type StackDone, type StackHost } from "./pullStack";
import { StackChip } from "./StackChip";
export function PullStack({ host, repo, number, lane }: { host: StackHost; repo: string; number: number; lane: { id: string; key: string } | null }) {
  const [revision, refresh] = useState(0);
  const { stack, snapshot, error: readError } = useStack(host, repo, number, revision);
  const [ask, setAsk] = useState<StackAsk | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<StackDone | null>(null);
  const [error, setError] = useState("");
  const [method, setMethod] = useState("squash");
  const current = useRef<string | null>(null);
  const live = useRef(true);
  const lock = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; if (current.current) void withdrawStackAsk(host, current.current); }; }, [host]);
  const start = async () => {
    if (lock.current || ask || !stack || !host.pullStackAsk) return;
    lock.current = true; setBusy(true); setError(""); setDone(null);
    try {
      const a = await host.pullStackAsk({ repo, numbers: stack.layers.map((l) => l.number), method: snapshot?.methods.includes(method) ? method : snapshot?.methods[0] ?? "" });
      if (!live.current) { await host.pullStackWithdraw?.(a.id); return; }
      await openReviewAsk(a); current.current = a.id;
      if (!live.current) { await withdrawStackAsk(host, a.id); return; }
      setAsk(a);
    } catch (e) { if (live.current) setError(stackWords(String(e))); }
    finally { lock.current = false; if (live.current) setBusy(false); }
  };
  const answer = async (yes: boolean) => {
    if (lock.current || !ask) return;
    lock.current = true; setBusy(true);
    const result = await answerStackAsk(host, ask.id, yes);
    current.current = null;
    if (live.current) { setAsk(null); setBusy(false); if (result.ok) setDone(result.done); else setError(stackWords(result.refused)); invalidateStack(host, repo); refresh((n) => n + 1); }
    lock.current = false;
  };
  // A request that is no part of a stack, with nothing to report, draws nothing: an empty section would still add its padding.
  const readFailed = stackReadFailed(readError);
  if (!stack && !readFailed && !ask && !done && !error) return null;
  return <section className="prs-sec" data-testid="prs-stack">
    <StackChip stack={stack} />
    {readFailed && <p role="alert" className="prs-stack-note">{t("prs.stack.readFailed")} <button className="lk" type="button" onClick={() => { invalidateStack(host, repo); refresh((n) => n + 1); }}>{t("prs.retry")}</button></p>}
    {stack && !ask && <div className="prs-stack-acts">
      <label className="prs-stack-method">{t("prs.stack.method")} <select aria-label={t("prs.stack.method")} disabled={busy} value={snapshot?.methods.includes(method) ? method : snapshot?.methods[0] ?? ""} onChange={(e) => setMethod(e.target.value)}>{snapshot?.methods.map((m) => <option value={m} key={m}>{t(m === "merge" ? "review.method.merge" : m === "rebase" ? "review.method.rebase" : "review.method.squash")}</option>)}</select></label>
      <div className="prs-stack-btns">
        <button type="button" className="btn" data-testid="prs-restack" disabled={!lane || busy} title={lane ? t("prs.stack.unsent") : t("prs.stack.laneNeeded")} onClick={() => {
          if (!lane) return;
          if (fillRestack(lane.key, repo, stack)) getStore().actions.openSession(lane.id);
          else setError(t("prs.draftFull"));
        }}>{t("prs.stack.restack")}</button>
        <button type="button" className="btn dark" data-testid="prs-stack-ask" disabled={busy || !snapshot?.methods.length || stack.layers.some((l) => l.isDraft)} onClick={() => void start()}>{t("prs.stack.merge")}</button>
      </div>
    </div>}
    {ask && <div className="prs-stack-ask" data-testid="prs-stack-approval" role="group" aria-label={t("prs.stack.merge")}>
      <StackAskWords ask={ask} />
      <div className="prs-stack-btns">
        <button className="btn dark" type="button" disabled={busy} data-testid="prs-stack-yes" onClick={() => void answer(true)}>{t("prs.stack.yes")}</button>
        <button className="btn" type="button" disabled={busy} data-testid="prs-stack-no" onClick={() => void answer(false)}>{t("prs.action.cancel")}</button>
      </div>
    </div>}
    {error && <p role="alert" className="prs-stack-note">{t("prs.stack.failed", { error })}</p>}
    {done && <div role="status" className="prs-stack-note" data-testid="prs-stack-done">
      <p>{t(`prs.stack.result.${done.outcome}`)}</p>
      {done.completed.length > 0 && <p>{t("prs.stack.completed", { numbers: done.completed.map((n) => `#${n}`).join(", ") })}</p>}
      {done.stopped !== null && <p>{t("prs.stack.stopped", { n: done.stopped, error: done.error ? stackWords(done.error) : t("prs.stack.queueWait") })}</p>}
    </div>}
  </section>;
}

/** Show the entire immutable plan as escaped plain text before the deciding press. */
export function StackAskWords({ ask }: { ask: StackAsk }) {
  // Every request above the first lands on the first one's base, once GitHub has moved it there (pull_stacks.rs), so the ask says so.
  const trunk = ask.layers[0]?.base ?? "";
  return <>
      <p>{t("prs.stack.ask", { repo: ask.repo })}</p>
      <ol>{ask.layers.map((l, i) => <li key={l.number}>
        <p>{i === 0 ? t("prs.stack.layer", { n: l.number, head: l.branch, base: l.base, method: l.method }) : t("prs.stack.layerAbove", { n: l.number, head: l.branch, trunk, below: ask.layers[i - 1].number, base: l.base, method: l.method })}</p>
        <pre>{t("prs.stack.head", { head: l.head })}</pre>
        {l.queue && <p>{t("prs.stack.queue")}</p>}
      </li>)}</ol>
      <p>{t("prs.stack.stop", { trunk })}</p>
  </>;
}
