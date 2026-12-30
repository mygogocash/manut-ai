// What the lines of a chat are told from (item 383c3a): the runtime's jobs, read once for all of them, and how a Stop pressed for one stands.
// The Timeline asks for it and draws each line with its part (GivenLine.tsx), and lends its one polite region for what changes while the
// person is there. The rules of what is said, when the list is read again and what is heard are given.ts's.
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { useConnection } from "../../app/connection";
import { markDeskAutoOpened, shouldAutoOpenDesk } from "../../canvas/deskAutoOpen";
import { deskDoneTitle } from "../../canvas/deskState";
import { getStoppedFence, getStopStatus, isStopInFlight, isStopQueued, readBeforeStop, recordStoppedFence, useStopQueueVersion, type StoppedJobFence } from "../../canvas/stopQueue";
import { onStopSettled } from "../../canvas/stopSender";
import { t } from "../../i18n";
import { BUDDY, memberName } from "../../lib/lead";
import type { Bot } from "../../lib/protocol";
import { useJobList } from "../../pages/jobList";
import { MEMBER_TEMPLATES } from "../../runtime/mission";
import { givenNoteId } from "../../state/helpers";
import { getStore, useStore, type GivenItem, type SystemItem, type TimelineItem } from "../../state/store";
import { GIVEN_REREAD_MS, givenNow, hearGiven, startGiven, stopNow, worthReading, type GivenNow, type StopNow } from "./given";

/** What one line shows. */
export interface GivenView {
  /** how its job stands; null when nothing is known but who was asked */
  readonly now: GivenNow | null;
  /** how a Stop of the person's stands, until it is answered */
  readonly stop: StopNow | null;
  /** last observed job timestamp and revision so a Stop settling away from this chat records a monotonic fence */
  readonly seen?: StoppedJobFence;
  /** what was worked on, kept on the completed one-line chat summary once the job ends (item 384a, rule 9) */
  readonly doneTitle?: string | null;
}

export interface GivenBundle {
  readonly viewOf: (line: GivenItem) => GivenView;
  /** display name of the member currently working on a job in this chat, or null when none is actively working */
  readonly workingWho: string | null;
}

const NOTHING: GivenView = { now: null, stop: null };

/** What a person reads for a member a line names: the name the team gives them, and once they are off it the one they came with. */
export function givenName(bots: readonly Pick<Bot, "name" | "display_name">[], id: string): string {
  const listed = bots.some((b) => b.name === id);
  return !listed && Object.hasOwn(MEMBER_TEMPLATES, id) ? MEMBER_TEMPLATES[id].name : memberName(bots, id);
}

/** What is said of a line that has just come: whom the request went to, and what the chat could not keep of it, when there is such a note. */
function toWords(bots: readonly Pick<Bot, "name" | "display_name">[], items: readonly TimelineItem[], line: GivenItem): string[] {
  const note = items.find((i): i is SystemItem => i.kind === "system" && i.id === givenNoteId(line.id));
  return [t("given.to", { lead: givenName(bots, BUDDY), who: givenName(bots, line.member) }), ...(note ? [note.text] : [])];
}

/** The words under a line of a Stop that has not been answered. */
export function stopWords(stop: StopNow): string {
  if (stop.kind === "failed") return t("canvas.stopFailed", { error: stop.error });
  return t(stop.kind === "kept" ? "canvas.stopQueued" : stop.kind === "retrying" ? "canvas.stopRetrying" : "job.stopping");
}

/** The view of each line of the chat `chat`, whose rows are `items`. `say` puts words in the chat's polite region. */
export function useGiven(chat: string, items: readonly TimelineItem[], say: (words: ReactNode) => void): GivenBundle {
  const s = useStore();
  const conn = useConnection();
  useStopQueueVersion();
  const shop = s.shops.current;
  const lines = useMemo(() => items.filter((i): i is GivenItem => i.kind === "given"), [items]);
  const { jobs, read, trying, reload } = useJobList(lines.length > 0);
  const rows = useMemo(() => new Map(jobs.map((j) => [j.id, j])), [jobs]);
  const nowMs = Date.now();
  const away = conn.offline || conn.trouble;
  const failed = read === "failed";

  const views = new Map<string, GivenView>();
  let workingWho: string | null = null;
  let autoOpenCandidate: string | null = null;
  for (const line of lines) {
    const job = line.job.id;
    const row = rows.get(job);
    const status = getStopStatus(shop, job);
    const fence = getStoppedFence(shop, job);
    // A Stop that was answered is believed over a list that still has the job from before it, and over nothing newer.
    const answered = status?.kind === "note" && row && fence && readBeforeStop(fence, row) ? status.note : null;
    const nowView = givenNow({ line, row, unseen: away || failed, answered, nowMs });
    const doneTitle = deskDoneTitle(row);
    views.set(line.id, {
      now: nowView,
      stop: stopNow({ kept: isStopQueued(shop, job), going: isStopInFlight(shop, job), status }),
      ...(row ? { seen: { at: row.at, rev: row.rev ?? null } } : {}),
      ...(doneTitle ? { doneTitle } : {}),
    });
    if (nowView?.mark === "goes") {
      workingWho = givenName(s.bots, nowView.who);
      // Rule 1 (item 384a): pick the first unopened fresh working job so a later dismissed fresh job never shadows it.
      if (line.fresh === true && s.ui.view === "chat" && s.shops.switching === null && autoOpenCandidate === null && shouldAutoOpenDesk(shop, job)) {
        autoOpenCandidate = job;
      }
    }
  }

  // Auto-open the desk once when work begins in the active chat; skip while switching workspaces, and only set the
  // focus-preservation marker when actually opening the job so no dangling marker can suppress a later manual open.
  const switchingShop = s.shops.switching !== null;
  useEffect(() => {
    if (!autoOpenCandidate || switchingShop) return;
    if (!shouldAutoOpenDesk(shop, autoOpenCandidate)) return;
    const needsOpen = s.ui.canvas?.job !== autoOpenCandidate;
    markDeskAutoOpened(shop, autoOpenCandidate, needsOpen);
    if (needsOpen) {
      getStore().actions.openJob(autoOpenCandidate);
    }
  }, [autoOpenCandidate, shop, switchingShop, s.ui.canvas?.job]);

  // The next read waits for the answer to the last one (`trying`), so one that takes long is never overtaken, and starts nothing while the
  // app is out of reach: the runtime finds its own way back.
  const again = !away && read !== "loading" && lines.some((l) => worthReading(l, rows.get(l.job.id), failed, nowMs));
  useEffect(() => {
    if (!again || trying) return;
    const timer = setTimeout(reload, GIVEN_REREAD_MS);
    return () => clearTimeout(timer);
  }, [again, trying, reload]);

  // The Stop's answer says nothing of which version of the job it ended, so the one the list had then is kept with it, where the canvas keeps
  // its own (stopQueue.ts): neither shows the job at work again from a read that is no newer.
  const seen = useRef(rows);
  seen.current = rows;
  useEffect(
    () =>
      onStopSettled((of, job) => {
        const row = of === shop ? seen.current.get(job) : undefined;
        if (row) recordStoppedFence(of, job, row.at, row.rev ?? null);
      }),
    [shop],
  );

  // Heard after every drawing: what changes a line may come from the jobs, the connection, a Stop or the canvas.
  const heard = useRef(startGiven(chat));
  const times = useRef(0);
  useEffect(() => {
    const now = lines.map((l) => {
      const { now: state, stop } = views.get(l.id) ?? NOTHING;
      return { id: l.id, fresh: l.fresh === true, mark: state?.mark ?? null, stop: stop?.kind ?? null, quiet: s.ui.canvas?.job === l.job.id };
    });
    const next = hearGiven(heard.current, chat, now);
    heard.current = next.heard;
    const words = next.say.flatMap(({ id, of }) => {
      const { now: state, stop } = views.get(id) ?? NOTHING;
      if (of === "to") return lines.filter((l) => l.id === id).flatMap((l) => toWords(s.bots, items, l));
      if (of === "stop") return stop ? [stopWords(stop)] : [];
      return state ? [t(state.say, { who: givenName(s.bots, state.who) })] : [];
    });
    if (!words.length) return;
    // Paragraphs of their own, new ones each time: two things said at once are heard apart, and the same words said again are heard again.
    const n = ++times.current;
    say(words.map((w, i) => <p key={`${n}-${i}`}>{w}</p>));
  });

  return { viewOf: (line) => views.get(line.id) ?? NOTHING, workingWho };
}
