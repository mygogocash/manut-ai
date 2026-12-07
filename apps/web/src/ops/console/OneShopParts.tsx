import type { ReactNode, Ref } from "react";
import type { ModelUsage, Shop, Team, WorkerMember } from "../../api";
import { formatStamp } from "../../format";
import { memberName, runText, shopsWords } from "../words";
import { Pending, SpendCell, StateCell, Unreadable } from "./cells";
import { ageText, type failedRunsOf, type Health, type waitingOf } from "./health";
import { ArrowLeftIcon } from "./icons";
import { OPEN_ORDER, type ShopPage } from "./pages";
import { PauseAsk } from "./PauseAsk";
import type { HeldReply } from "./redact";
import { spendOf, type Reading } from "./rows";
import { consoleStrings } from "./strings";
import { WaitingReplies } from "./WaitingReplies";

// The parts of one shop's page, moved out of `OneShop` as they were. Each is a plain function that takes what the page held and
// draws what it drew; the page keeps every piece of state, every ref and every effect, in their order.

const W = consoleStrings;

const MEMBERS: readonly WorkerMember[] = ["nam", "pim", "ton"];

/// A member's state as the team has it: off when its shop turned it off, paused with the whole team, on otherwise.
function memberState(team: Team, member: WorkerMember): { label: string; className: string } {
  if (!team.members.includes(member)) return { label: W.oneShop.teamOff, className: "tag" };
  return team.paused ? { label: W.shops.state.paused, className: "tag warn" } : { label: W.oneShop.teamOn, className: "tag ok" };
}

/// The page's top: back, the shop's name (which takes focus when the page opens), its state and Refresh.
export function OneShopHeader({ name, health, online, headingRef, onBack, onRefresh }: {
  name: string;
  health: Health;
  online: boolean;
  headingRef: Ref<HTMLHeadingElement>;
  onBack: () => void;
  onRefresh: () => void;
}) {
  return (
    <div className="top">
      <button type="button" className="btn ghost" onClick={onBack}>
        <ArrowLeftIcon />
        {W.oneShop.back}
      </button>
      <h1 ref={headingRef} tabIndex={-1}>
        {name}
      </h1>
      <StateCell state={health} />
      <div className="acts">
        <button type="button" className="btn ghost" disabled={!online} onClick={onRefresh}>
          {W.shops.refresh}
        </button>
      </div>
    </div>
  );
}

function Fact({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/// The facts read about the shop: its team, the runs that failed, the approvals waiting and this month's spend. Each is a bar while
/// it is read and "Could not be read" when it could not be, never a zero or an OK that nobody said.
export function OneShopFacts({ shop, online, now, team, routinesPending, hasView, failedRuns, actionsPending, waiting, waitingReplies,
  usageRead, onCardAnswered, onRefused }: {
  shop: Shop;
  online: boolean;
  now: number;
  team: Team | null;
  routinesPending: boolean;
  /// False when the routines have not been read (or were read and failed), so the failed runs are unknown.
  hasView: boolean;
  failedRuns: ReturnType<typeof failedRunsOf>;
  actionsPending: boolean;
  waiting: ReturnType<typeof waitingOf> | null;
  waitingReplies: readonly HeldReply[];
  usageRead: Reading<ModelUsage>;
  onCardAnswered: (on: HeldReply, at: number) => void;
  onRefused: () => void;
}) {
  return (
    <dl className="con-list">
      <div>
        <dt>{W.oneShop.team}</dt>
        <dd>
          {team !== null ? (
            <>
              <span className={team.paused ? "tag warn" : "tag ok"}>{team.paused ? W.shops.state.paused : W.oneShop.teamOn}</span>
              {team.paused && team.since ? W.oneShop.since(formatStamp(team.since, now)) : null}
              <ul className="con-members">
                {MEMBERS.map((member) => {
                  const state = memberState(team, member);
                  return (
                    <li key={member}>
                      {memberName(member)} <span className={state.className}>{state.label}</span>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : routinesPending ? (
            <Pending />
          ) : (
            <Unreadable />
          )}
        </dd>
      </div>

      {failedRuns.length > 0 ? (
        failedRuns.map((failed) => (
          <Fact key={failed.routineId} label={failed.name}>
            {W.oneShop.failedAt(formatStamp(failed.run.at, now))}
            {runText(failed.run) ? ` · ${runText(failed.run)}` : ""}
          </Fact>
        ))
      ) : (
        <Fact label={W.oneShop.failedRuns}>
          {routinesPending ? <Pending /> : !hasView ? <Unreadable /> : W.oneShop.noFailedRuns}
        </Fact>
      )}

      <Fact label={W.oneShop.approvals}>
        {actionsPending ? (
          <Pending />
        ) : waiting === null ? (
          <Unreadable />
        ) : waiting.count === 0 ? (
          W.oneShop.noApprovals
        ) : (
          <>
            {W.oneShop.approvalsValue(waiting.count, ageText(waiting.oldestMs ?? 0))}
            <WaitingReplies
              replies={waitingReplies}
              shop={shop}
              online={online}
              now={now}
              onCardAnswered={onCardAnswered}
              onRefused={onRefused}
            />
          </>
        )}
      </Fact>

      <Fact label={W.oneShop.spend}>
        <SpendCell spend={spendOf(usageRead)} full />
      </Fact>
    </dl>
  );
}

/// The links to the console's other pages on this shop.
export function OneShopLinks({ shop, onOpen }: { shop: Shop; onOpen: (page: ShopPage) => void }) {
  return (
    <div className="con-links" role="group" aria-label={W.oneShop.pages}>
      {OPEN_ORDER.map((page) => (
        <button
          key={page}
          type="button"
          className="lk"
          aria-label={shopsWords.openLabel(shopsWords.open[page], shop.name)}
          onClick={() => onOpen(page)}
        >
          {shopsWords.open[page]}
        </button>
      ))}
    </div>
  );
}

/// What the shop's page offers about pausing its team: the confirmation, the ask, the note that it is paused, or the button.
export function PauseSection({ shop, online, done, asking, busy, checking, pauseError, paused, doneRef, askRef, openerRef, onAsk, onPause,
  onCancel }: {
  shop: Shop;
  online: boolean;
  /// The reason that was typed when a pause went through, or null.
  done: { reason: string } | null;
  asking: boolean;
  busy: boolean;
  checking: boolean;
  pauseError: string | null;
  paused: boolean;
  doneRef: Ref<HTMLDivElement>;
  askRef: Ref<HTMLDivElement>;
  openerRef: Ref<HTMLButtonElement>;
  onAsk: () => void;
  onPause: (reason: string) => void;
  onCancel: () => void;
}) {
  if (done !== null) {
    return (
      <div ref={doneRef} className="banner ok con-done" role="status" tabIndex={-1}>
        <p>{W.pause.done(shop.name)}</p>
        <p>{W.pause.yourReason(done.reason)}</p>
        <p>{W.pause.ownerNotTold}</p>
        <p>{W.pause.resumeWhere}</p>
      </div>
    );
  }
  // Before the paused note, so that the ask is still there for the one frame in which the team is found paused and the page
  // puts it away, and can tell where the keyboard is.
  if (asking) {
    return (
      <PauseAsk
        ref={askRef}
        shop={shop.name}
        busy={busy}
        checking={checking}
        error={pauseError}
        offline={!online}
        onPause={onPause}
        onCancel={onCancel}
      />
    );
  }
  if (paused) {
    return (
      <div className="con-done">
        <p>{W.pause.alreadyPaused}</p>
        <p className="mut">{W.pause.resumeWhere}</p>
      </div>
    );
  }
  return (
    <div className="con-acts">
      <button
        ref={openerRef}
        type="button"
        className="btn danger solid"
        disabled={!online}
        aria-describedby={online ? undefined : "con-offline-why"}
        onClick={onAsk}
      >
        {W.pause.button}
      </button>
      {online ? null : (
        <span id="con-offline-why" className="mut">
          {W.offline.actionsOff}
        </span>
      )}
    </div>
  );
}
