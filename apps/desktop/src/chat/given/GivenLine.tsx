// The line in a chat with Manut where a request was given to a member of the team (item 383c3a; docs/design/team-first, step 4): who was asked,
// and under it how the work stands, with one way on and Stop while it goes. What it says is given.ts's and where that is read useGiven.tsx's;
// this draws it, and sees that a button that leaves with the keyboard on it leaves the keyboard somewhere.
//
// Nothing here sends, posts, pays or deletes. Watch, Look and the rest open a place. Stop goes the way of every Stop (canvas/stopSender.ts),
// and ends work without undoing what already went out.
import { Button } from "@manut/ui-kit";
import { useId, useLayoutEffect, useRef, type FocusEvent } from "react";
import { getDraft } from "../../app/drafts";
import { useClock } from "../../app/clock";
import { elapsed } from "../../app/time";
import { unqueueStop } from "../../canvas/stopQueue";
import { askStop } from "../../canvas/stopSender";
import { t, tx, type Key } from "../../i18n";
import { focusIfLost } from "../../lib/focusLost";
import { BUDDY } from "../../lib/lead";
import { canStopJobs } from "../../lib/shops";
import { FaceName } from "../../pages/FaceName";
import { tookText } from "../../pages/job";
import { useReturnFocus } from "../../pages/specialistPath";
import { openMember } from "../../pages/teamNow";
import { runtimeKind } from "../../runtime";
import { useStore, type Actions, type GivenItem } from "../../state/store";
import { Avatar } from "../../ui";
import { ANSWER_FACE } from "../parts/faceSize";
import type { GivenWay } from "./given";
import { givenName, stopWords, type GivenView } from "./useGiven";
import "./given.css";

/** The faces in the sentence that says who was asked. */
const FACE = 22;

/** What the one button says and opens, by where it leads. The steps of work that is over are there to look up, so their button is the quiet one. */
const WAYS: Record<GivenWay, { says: Key; quiet?: true; open: (to: Pick<Actions, "openJob" | "openDraft" | "openPage">, job: string) => void }> = {
  watch: { says: "home.watch", open: (to, job) => to.openJob(job) },
  look: { says: "home.look", open: (to) => to.openPage("needs") },
  draft: { says: "canvas.seeDraft", open: (to, job) => to.openDraft(job) },
  steps: { says: "canvas.seeSteps", quiet: true, open: (to, job) => to.openJob(job) },
  why: { says: "given.why", open: (to, job) => to.openJob(job) },
};

/** How long it has gone on, which moves on by itself, so nothing around it is drawn again for it. */
function Since({ since }: { since: number }) {
  return (
    <span className="gv-time" data-testid="given-time">
      {elapsed(useClock(true) - since)}
    </span>
  );
}

/** Where the keyboard goes when a control that has it leaves the line, which happens without the person: a job that ends, a Stop that was
 *  answered. Only a control that had it: a person who is nowhere in particular is not brought here. React says nothing of a blur that its own
 *  drawing caused, so what was held still names the control then. */
function useHeld(next: () => HTMLElement | null) {
  const held = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!held.current || held.current.isConnected) return;
    held.current = null;
    focusIfLost(next());
  });
  return {
    onFocus: (e: FocusEvent<HTMLElement>) => {
      held.current = e.target;
    },
    onBlur: () => {
      held.current = null;
    },
  };
}

/** One line of the chat `chat`, with what is known of its job. */
export function GivenLine({ item, chat, view: { now, stop, seen, doneTitle } }: { item: GivenItem; chat: string; view: GivenView }) {
  const s = useStore();
  const own = useId();
  const line = useRef<HTMLDivElement>(null);
  const who = useRef<HTMLButtonElement>(null);
  const shop = s.shops.current;
  const job = item.job.id;
  const lead = givenName(s.bots, BUDDY);
  const member = givenName(s.bots, item.member);
  const find = (id: string) => line.current?.querySelector<HTMLElement>(`[data-testid="${id}"]`) ?? null;
  const hold = useHeld(() => find("given-stop") ?? find("given-says") ?? who.current);
  useReturnFocus(chat, item.id, who);

  const open = () => {
    const column = who.current?.closest<HTMLElement>(".thread");
    openMember(s, { id: item.member, lead: false }, {
      sourceChat: chat,
      sourceLabel: lead,
      messageId: item.id,
      jobId: job,
      signedMemberId: item.member,
      signedMemberName: member,
      scrollTop: column ? column.scrollTop : null,
      draftText: getDraft(chat),
      returnFocusSelector: null,
    });
  };

  const way = now?.way ? WAYS[now.way] : null;
  // The same person may stop a job here as in its canvas.
  const stops = now !== null && now.stops && canStopJobs(s.shops, runtimeKind() === "http");
  const kept = stop?.kind === "kept";
  const note = stops && stop && stop.kind !== "going" ? stopWords(stop) : null;
  const ended = now !== null && now.mark !== null && now.mark !== "goes" && now.mark !== "proposed" && now.mark !== "paused";

  return (
    <div className="gv" ref={line} data-testid="given-line" data-job={job} data-ended={ended ? "true" : undefined} {...hold}>
      <p className="gv-to" data-testid="given-to">
        {tx("given.to", {
          lead: <FaceName id={BUDDY} name={lead} size={FACE} className="gv-named" />,
          who: (
            <button type="button" className="gv-who" ref={who} onClick={open} data-testid="given-who">
              <FaceName id={item.member} name={member} size={FACE} className="gv-named" />
            </button>
          ),
        })}
      </p>
      {now && (
        // The canvas open on this job shows its steps and has Stop itself, so the buttons go while it is there (given.css). What is said stays.
        <div className="gv-now" data-testid="given-now" data-beside={s.ui.canvas?.job === job || undefined}>
          <Avatar bot={now.who} size={ANSWER_FACE} state={now.face ?? undefined} />
          <div className="gv-col">
            <div className="gv-row">
              <div className="gv-words">
                {now.dot && <span className={`gv-dot ${now.dot}`} aria-hidden="true" />}
                <p className="gv-says" id={`${own}says`} tabIndex={-1} data-testid="given-says">
                  {t(now.say, { who: givenName(s.bots, now.who) })}
                </p>
                {ended && doneTitle && (
                  <span className="gv-done-title" data-testid="given-done-title">
                    {doneTitle}
                  </span>
                )}
                {now.since !== null && <Since since={now.since} />}
                {now.took !== null && (
                  <span className="gv-time" data-testid="given-time">
                    {t("canvas.stepTook", { time: tookText(now.took) })}
                  </span>
                )}
              </div>
              {(way || stops) && (
                <div className="gv-acts">
                  {way && (
                    <Button kind={way.quiet ? "quiet" : "secondary"} id={`${own}way`} aria-labelledby={`${own}way ${own}says`} onClick={() => way.open(s, job)} testId="given-way">
                      {t(way.says)}
                    </Button>
                  )}
                  {stops && (
                    <Button
                      kind="quiet"
                      id={`${own}stop`}
                      aria-labelledby={`${own}stop ${own}says`}
                      busy={stop?.kind === "going" || stop?.kind === "retrying"}
                      busyLabel={t("job.stopping")}
                      why={kept ? stopWords(stop) : undefined}
                      onClick={() => askStop(shop, job, seen)}
                      testId="given-stop"
                    >
                      {t(kept ? "canvas.stopWaiting" : "job.stop")}
                    </Button>
                  )}
                </div>
              )}
            </div>
            {note && (
              <div className="gv-note" data-stop={stop?.kind} data-testid="given-stop-note">
                <span id={`${own}note`}>{note}</span>
                {kept && (
                  <button type="button" className="gv-lk" id={`${own}back`} aria-labelledby={`${own}back ${own}note`} onClick={() => unqueueStop(shop, job)} data-testid="given-unqueue">
                    {t("job.cancel")}
                  </button>
                )}
                {stop?.kind === "failed" && (
                  <Button kind="secondary" onClick={() => s.openPage("team")} testId="given-pause-all">
                    {t("canvas.pauseAll")}
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
