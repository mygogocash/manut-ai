// The owner's one button, drawn (item 251d; `docs/code-editor.md`, "The owner's view of Kit's work", "The one button"). `ownerStep.ts`
// decides; this file reads what it decides from and draws it. The button is `nextStep`'s and a press goes through `pressStep` and item
// 75's flow exactly as the developer's does: only the words differ ("Send for review", "Use this change"), the request's state is said
// in plain words without its number or stack chip, and Merge waits for a read of the request that says it is ready.
//
// When the request is read (each through `readReady`, so at most once for it in `PULLS_MAX_AGE` and a failed read not tried again
// within it): when the lane shows a request it has no read of, when the lane's window is back, and when the owner presses "Check
// again". Never because time has passed: time only takes the button back, through one local timer set for the moment the read the
// button came from turns `PULLS_MAX_AGE` old, which draws the line again from that read and asks the host for nothing.
import { Button } from "@manut/ui-kit";
import { useCallback, useEffect, useRef, useState } from "react";
import { t, type Key } from "../i18n";
import { taskHost, type TaskHost } from "../tasks/host";
import { readReady, readyFailed, readyFor, shouldReadReady, usePullsVersion, type LanePull, type ReadyRead } from "../tasks/pulls";
import { accountId, type CliSource, type GhAccounts } from "../tasks/types";
import type { NextStep, StepButton } from "./LaneStep";
import type { OwnerStep, OwnerWait } from "./ownerStep";
import type { ReviewAsk } from "./source";

/** The account gh acts as for a GitHub request (`<login>@<host>`), the key `readReady` keeps a read under; none for GitLab, or when gh
 *  says of no active account. The active account on github.com, else the first active one. */
export function activeAccount(source: CliSource, accounts: GhAccounts | null): string | undefined {
  if (source !== "github" || !accounts) return undefined;
  const active = accounts.accounts.filter((a) => a.active);
  const a = active.find((x) => x.host === "github.com") ?? active[0];
  return a ? accountId(a) : undefined;
}

export interface OwnerRead {
  read: ReadyRead | null;
  failed: boolean;
  /** Whether the account to read as is known yet: no read is asked for before it is, so none is kept under a wrong key. */
  ready: boolean;
  /** The active account (`<login>@<host>`) that owns this read, or null when none is known or not GitHub. */
  account: string | null;
  /** "Check again": a read if the limit allows one; otherwise nothing is asked and `told` says when the app last looked. */
  check: () => void;
  /** When the person last pressed "Check again" inside the limit (ms), so the line says when the app last looked; null otherwise. */
  told: number | null;
}

/** The owner's reads of `pull` (none in the developer's view, or with no open request): its kept read, the reads it asks for, and its
 *  "Check again". `host` is the page's task host; a test passes its own. */
export function useOwnerRead(pull: LanePull | null, host: TaskHost = taskHost()): OwnerRead {
  usePullsVersion();
  const source = pull?.source ?? null;
  const repo = pull?.repo ?? "";
  const number = pull?.number ?? 0;
  const [account, setAccount] = useState<{ for: string; id: string | undefined } | null>(null);
  const [told, setTold] = useState<number | null>(null);
  const want = source ? `${source}:${repo}#${number}` : "";
  const known = account?.for === want ? account : null;
  const accountGen = useRef({ n: 0 });

  // Ask which account gh acts as, guarded by a generation ref so a late answer after unmount, request switch or a newer check is dropped.
  const askAccount = useCallback(
    (fresh: boolean, onKnown?: (id: string | undefined) => void) => {
      if (!source) return;
      const box = accountGen.current;
      const my = ++box.n;
      const apply = (id: string | undefined) => {
        if (box.n !== my) return;
        setAccount((prev) => (prev?.for === want && prev.id === id ? prev : { for: want, id }));
        onKnown?.(id);
      };
      if (source !== "github") {
        apply(undefined);
        return;
      }
      void host.ghAccounts(fresh).then(
        (a) => apply(activeAccount(source, a)),
        () => apply(undefined),
      );
    },
    [host, source, want],
  );

  // the account gh acts as, asked once when the request changes (and invalidated on unmount or switch)
  useEffect(() => {
    const box = accountGen.current;
    askAccount(false);
    return () => {
      box.n++;
    };
  }, [askAccount]);

  const read = useCallback(
    (now: number, id: string | undefined = known?.id) => {
      if (source) void readReady(host, source, repo, number, now, id);
    },
    [host, source, repo, number, known?.id],
  );

  // a request the lane shows with no read of it (or an old one) is read once the account is known
  useEffect(() => {
    if (known) read(Date.now(), known.id);
  }, [known, read]);

  // the lane's window is back: ask for the active account again (fresh) and read again under the same limit
  useEffect(() => {
    if (!source) return;
    const back = () => {
      if (document.visibilityState === "hidden") return;
      askAccount(true, (id) => read(Date.now(), id));
    };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [source, askAccount, read]);

  const check = useCallback(() => {
    if (!source || !known) return;
    const now = Date.now();
    void checkAgain(host, source, repo, number, now, known.id).then((did) => setTold(did === "told" ? now : null));
  }, [host, source, repo, number, known]);

  if (!source || !known) return { read: null, failed: false, ready: false, account: null, check, told: null };
  return { read: readyFor(source, repo, number, known.id), failed: readyFailed(source, repo, number, known.id), ready: true, account: known.id ?? null, check, told };
}

/** "Check again": one read of the request if the limit allows it (`shouldReadReady`, the same limit as every read of it), and otherwise
 *  nothing asked of the host, so the line says when the app last looked. */
export async function checkAgain(host: TaskHost, source: CliSource, repo: string, number: number, now: number, account?: string): Promise<"read" | "told"> {
  if (!shouldReadReady(source, repo, number, now, account)) return "told";
  await readReady(host, source, repo, number, now, account);
  return "read";
}

/** Sets the one local timer for the moment the button goes on its own (`OwnerStep.until`), which calls `draw` and nothing else, and
 *  returns what clears it. None for no moment. */
export function armOwnerTimer(until: number | null, now: number, draw: () => void): () => void {
  if (until === null) return () => {};
  const id = setTimeout(draw, Math.max(0, until - now));
  return () => clearTimeout(id);
}

/** The lane's timer (`armOwnerTimer`): it draws again, and asks the host for nothing. A new moment (a newer read) sets it again, and
 *  leaving the lane clears it. Returns the time to draw with. */
export function useOwnerClock(until: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  // `now` is a dependency so a timer that fires a little early (the timer clock and the wall clock can disagree) is set again for the
  // time that is left, and a late one finds `until` gone and sets nothing
  useEffect(() => armOwnerTimer(until, Date.now(), () => setNow(Date.now())), [until, now]);
  // `now` is only the trigger for a redraw. The time the rule is read against is the wall clock of this very draw, the same clock
  // `LaneTop`'s first judgment used, so the two judgments agree even if the wall clock moved back and the timer is never left unset.
  return Date.now();
}

/** The time a read was made, as the line says it ("Last checked 14:05"). */
const clockOf = (ms: number): string => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** What the owner's line says of a request that is open, from its step. */
export function ownerLine(step: OwnerStep): string {
  if (!step.wait) return t("lane.owner.ready");
  if (step.wait === "checksFailed") return t(step.failed === 1 ? "lane.owner.wait.checksFailedOne" : "lane.owner.wait.checksFailedMany", { n: step.failed });
  return t(`lane.owner.wait.${step.wait}` as Key);
}

/** The waits "Check again" is offered beside: every one a later read can end. `reading` is already one. `draft` and `closed` can end
 *  too (the list may say open while the request's own read says draft), and elapsed time does not refresh them. */
const CHECKABLE: readonly OwnerWait[] = ["closed", "draft", "failed", "stale", "changed", "conflict", "checksFailed", "changes", "checks", "newHead", "review", "behind", "blocked", "unknown"];

export interface OwnerStepViewProps {
  next: NextStep;
  step: OwnerStep;
  open?: boolean;
  onPress: (button: StepButton) => void;
  onCheck: () => void;
  /** When the person pressed "Check again" inside the limit, so the line says when the app last looked. */
  told: number | null;
}

/** The owner's part of the header: the request's state in plain words, then the one button (`nextStep`'s, or none while the merge
 *  waits), with "Check again" beside a wait. No number, no stack chip and no link to Tasks: those are the developer's. */
export function OwnerStepView({ next, step, open = false, onPress, onCheck, told }: OwnerStepViewProps) {
  const { pull, merged } = next;
  const button = step.button;
  if (!button && !pull && !merged) return null;
  const said = (step.wait === "stale" || step.wait === "failed" || told !== null) && step.readAt !== null;
  return (
    <>
      {(pull || merged) && (
        <span className="ss-step-state" data-testid="lane-step-state" data-owner="">
          {merged && !pull ? (
            <span data-testid="lane-step-merged">{t("lane.step.merged")}</span>
          ) : pull?.state === "draft" ? (
            <span className="ss-step-w" data-tone="none" data-testid="lane-step-draft">
              {t("tasks.st.draft")}
            </span>
          ) : (
            <>
              <span className="ss-step-w" data-tone={step.wait ? (step.wait === "checksFailed" || step.wait === "conflict" || step.wait === "failed" ? "fail" : "none") : "ok"} data-testid="lane-owner-line" data-wait={step.wait ?? "ready"}>
                {ownerLine(step)}
              </span>
              {said && (
                <span className="mut" data-testid="lane-owner-checked">
                  {" "}
                  {t("lane.owner.checked", { time: clockOf(step.readAt!) })}
                </span>
              )}
              {step.wait && CHECKABLE.includes(step.wait) && (
                <>
                  {" "}
                  <button type="button" className="lk" onClick={onCheck} data-testid="lane-owner-check">
                    {t("lane.owner.checkAgain")}
                  </button>
                </>
              )}
            </>
          )}
        </span>
      )}
      {button && (
        <Button kind="primary" className="ss-step-btn" aria-expanded={open} onClick={() => onPress(button)} testId="lane-step-button" data-step={button}>
          {t(button === "merge" ? "lane.owner.merge" : "lane.owner.review")}
        </Button>
      )}
    </>
  );
}

/** The one line over the ask's card in the owner's view: who will see it. Everyone who can see the repository, and for a merge that the
 *  change joins the base branch and may be deployed from there. Never customers or a site: the app cannot know what is built from that
 *  branch or when it ships. The card under it is the same card in both views. */
export function OwnerWho({ ask }: { ask: Pick<ReviewAsk, "kind" | "base"> }) {
  return (
    <p className="mut" data-testid="lane-owner-who" data-kind={ask.kind}>
      {ask.kind === "merge" ? t("lane.owner.whoMerge", { base: ask.base }) : t("lane.owner.whoOpen")}
    </p>
  );
}
