// A team member's own page (the redesign's team flow, "Open a member"; item 237l): its face, name, role and status, what it may do
// (its powers, read only, from the rules the Add dialog also reads) and its last jobs. A tile on My team opens it; Message opens the
// member's chat, and Back returns to the grid with the focus on that tile (TeamPage.tsx).
//
// Nothing here grants or changes a power: a power is chosen where the member is added, through its own rules, and the page says so.
// The jobs are the runtime's own list for this member; a read that failed says it could not be read, which is not "no jobs".
import { useEffect, useRef, useState } from "react";
import { Button, Tag } from "@manut/ui-kit";
import { t } from "../i18n";
import type { JobRow } from "../runtime/mission";
import { focusIfLost } from "../lib/focusLost";
import { getStore } from "../state/store";
import { ArrowLeft, Avatar, IconButton } from "../ui";
import { stageTag, whenText } from "./job";
import { LOADING, type Load } from "./load";
import { MenuPageFrame } from "./MenuPage";
import { powerRows, type PowerRow } from "./addMemberRules";
import { readMemberJobs } from "./memberJobs";
import type { MemberStatus } from "./team";
import { faceState } from "../ui/face";
import { TILE_TONE, tileWord } from "./teamTiles";

export interface MemberPageProps {
  /** the member, as its tile names it */
  member: { name: string; displayName: string; role: string; status: MemberStatus };
  powers: readonly PowerRow[];
  jobs: Load<JobRow[]>;
  /** The jobs read were only the runtime's newest across every member, so older ones of this member may be missing (memberJobs.ts). */
  more?: boolean;
  nowMs: number;
  onBack: () => void;
  onMessage: () => void;
  onOpenJob: (id: string) => void;
  onRetry: () => void;
}

const standingWord = (p: PowerRow) => t(p.standing === "allowed" ? "addm.allowed" : "addm.ask");

export function MemberPageView({ member, powers, jobs, more = false, nowMs, onBack, onMessage, onOpenJob, onRetry }: MemberPageProps) {
  const name = member.displayName;
  const back = (
    <IconButton label={t("member.back")} className="head-back" onClick={onBack} data-testid="member-back">
      <ArrowLeft />
    </IconButton>
  );
  return (
    <MenuPageFrame page="team" title={name} lead={back}>
      <div className="teamp tp">
        <div className="pane mp" data-testid="member-page" data-member={member.name}>
          <div className="mp-head">
            <Avatar bot={member.name} size={56} state={faceState(member.status) ?? undefined} />
            <div className="mp-id">
              <span className="mp-role" data-testid="member-role">
                {member.role}
              </span>
              <span data-testid="member-status">
                <Tag tone={TILE_TONE[member.status]}>{tileWord(member.status)}</Tag>
              </span>
            </div>
            <Button kind="primary" onClick={onMessage} testId="member-message">
              {t("member.message", { name })}
            </Button>
          </div>

          <h2 className="mp-h">{t("member.powers", { name })}</h2>
          {powers.length === 0 ? (
            <p className="mp-note" data-testid="member-powers-none">
              {t("member.powersNone", { name })}
            </p>
          ) : (
            <>
              <ul className="mp-list" data-testid="member-powers">
                {powers.map((p) => (
                  <li key={p.id} data-testid={`member-power-${p.id}`}>
                    <span className="grow">{p.label}</span>
                    <Tag tone={p.standing === "allowed" ? "ok" : "wait"}>{standingWord(p)}</Tag>
                  </li>
                ))}
              </ul>
              <p className="mp-note">{t("member.powersNote", { name })}</p>
            </>
          )}

          {/* tabIndex -1: Try again hands the focus to this heading before it is removed (CodeRabbit on #849) */}
          <h2 className="mp-h" tabIndex={-1} data-testid="member-jobs-h">
            {t("member.jobs")}
          </h2>
          {/* One polite region for the read's whole life, loading, failed or empty, so a change is said once and never as an interruption;
              Try again is outside it, a control and not a status (CodeRabbit on #849) */}
          <div className="mp-note" role="status" aria-live="polite" data-testid="member-jobs-status">
            {jobs.kind === "loading" && <span data-testid="member-jobs-loading">{t("member.jobsLoading")}</span>}
            {jobs.kind === "unavailable" && <span data-testid="member-jobs-failed">{t("member.jobsFailed", { name })}</span>}
            {jobs.kind === "ready" && jobs.value.length === 0 && !more && <span data-testid="member-jobs-none">{t("member.jobsNone", { name })}</span>}
            {jobs.kind === "ready" && more && <span data-testid="member-jobs-older">{t("member.jobsOlder", { name })}</span>}
          </div>
          {jobs.kind === "unavailable" && (
            <Button kind="quiet" onClick={onRetry} testId="member-jobs-retry">
              {t("member.retry")}
            </Button>
          )}
          {jobs.kind === "ready" && jobs.value.length > 0 && (
            <ul className="rows" data-testid="member-jobs">
              {jobs.value.map((j) => {
                const tag = stageTag(j.stage);
                return (
                  <li key={j.id}>
                    <button type="button" className="rowl" onClick={() => onOpenJob(j.id)} data-testid="member-job">
                      <span className="grow">
                        <span className="l1">{j.title}</span>
                      </span>
                      <span className={tag.cls}>{t(tag.word)}</span>
                      <span className="when">{whenText(j.at, nowMs)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </MenuPageFrame>
  );
}

/** The page for one member of the workspace shown. Its jobs are read for this workspace and member alone: a switch of workspace or a
 *  later read leaves an answer that lands late unused (`readMemberJobs`), and leaving the page drops the one on its way. */
export function MemberPage({ shop, switching, row, onBack, onMessage }: { shop: string | null; switching: boolean; row: MemberPageProps["member"]; onBack: () => void; onMessage: () => void }) {
  const key = `${shop ?? ""}\u0000${row.name}`;
  const [done, setDone] = useState<{ key: string; jobs: Load<JobRow[]>; more: boolean } | null>(null);
  const [reads, setReads] = useState(0);
  const turn = useRef(0);
  useEffect(() => {
    const mine = ++turn.current;
    // no read while a switch of workspace is unresolved: it would be filed under the old workspace's key (CodeRabbit on #849); the
    // effect runs again, and reads, once the switch is confirmed
    if (switching) return;
    void readMemberJobs({
      shop,
      member: row.name,
      ask: () => getStore().actions.missionJobs(),
      shown: () => getStore().getState().shops.current,
      latest: () => turn.current === mine,
      switching: () => getStore().getState().shops.switching !== null,
    }).then((r) => {
      if (r) setDone({ key, jobs: r, more: "more" in r && r.more === true });
    });
    return () => {
      // unmount or another member: the read on its way is no longer wanted
      turn.current += 1;
    };
  }, [key, reads, shop, row.name, switching]);
  // Entering the page removed the tile that was focused: Back takes the focus, unless the person already moved on (CodeRabbit on #849)
  useEffect(() => {
    focusIfLost(document.querySelector<HTMLElement>('[data-testid="member-back"]'));
  }, []);
  // what was read for another workspace or member is never shown for this one
  const jobs = !switching && done?.key === key ? done.jobs : LOADING;
  return (
    <MemberPageView
      member={row}
      powers={powerRows(row.name)}
      jobs={jobs}
      more={!switching && done?.key === key && done.more}
      nowMs={Date.now()}
      onBack={onBack}
      onMessage={onMessage}
      onOpenJob={(id) => getStore().actions.openJob(id)}
      onRetry={() => {
        // the button is about to be removed with the failure: the focus goes to the heading first
        document.querySelector<HTMLElement>('[data-testid="member-jobs-h"]')?.focus();
        setDone(null);
        setReads((n) => n + 1);
      }}
    />
  );
}
