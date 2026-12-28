// A team member's own page (item 237l, aligned with U5 Member / MemberStyle / MemberPowers / MemberCost): tinted hero
// header with face, name, role, status, live line and actions (Message, Edit look); four accessible section tabs (Work,
// Style & habits, What they can do, Setup & spend); read-only powers and live job list.
//
// Nothing here grants or changes a power: a power is chosen where the member is added, through its own rules, and the page
// says so. The jobs are the runtime's own list for this member; a read that failed says it could not be read, which is not
// "no jobs". For a member that needs a look the page also reads its newest job, when that failed, for the reason its steps
// give (memberWhy.ts).
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { isHexColor } from "@manut/faces";
import { Button, Tag } from "@manut/ui-kit";
import { t, type Key } from "../i18n";
import type { JobRow } from "../runtime/mission";
import { focusIfLost } from "../lib/focusLost";
import { AskLine } from "../sidebar/Needs";
import { getStore } from "../state/store";
import { ArrowLeft, Avatar, IconButton } from "../ui";
import { faceState, memberLook } from "../ui/face";
import { Icon } from "../ui/icons";
import { stageTag, whenText } from "./job";
import { LOADING, type Load } from "./load";
import { MenuPageFrame } from "./MenuPage";
import { AccessChangedNotice } from "./AccessChangedNotice";
import { type AccessTransition, type HelperAccessSnapshot } from "./helperAccess";
import {
  filterPermittedMemberJobs,
  type MemberAvailableControls,
  type MemberHistorySummary,
  type SpecialistPathOrigin,
  type UnansweredQuestionInfo,
} from "./specialistPath";
import { powerRows, type PowerRow } from "./addMemberRules";
import { readMemberJobs } from "./memberJobs";
import { failedJobOf, readMemberWhy } from "./memberWhy";
import type { MemberStatus } from "./team";
import type { TeamLine } from "./teamLine";
import { TILE_TONE, tileDetail, tileWord } from "./teamTiles";
import "./teamU5.css";

export type MemberTab = "work" | "style" | "powers" | "cost";

const MEMBER_TABS: readonly { id: MemberTab; label: Key }[] = [
  { id: "work", label: "team.member.tab.work" },
  { id: "style", label: "team.member.tab.style" },
  { id: "powers", label: "team.member.tab.powers" },
  { id: "cost", label: "team.member.tab.cost" },
];

export interface MemberSpecialistPanel {
  /** Signed-reply origin linking this panel back to its source thread, exact message, scroll, and draft. */
  readonly origin?: SpecialistPathOrigin | null;
  /** Accurate history label for paused, removed, or reassigned specialist + lead contact + current work + last update. */
  readonly history?: MemberHistorySummary | null;
  /** Unanswered questions for this specialist, each naming who can act. */
  readonly questions?: readonly UnansweredQuestionInfo[];
  /** Permitted controls computed from live role and helper access (reuses #1134 helperAccess). */
  readonly controls?: MemberAvailableControls;
  /** Live helper access snapshot for immediate fail-closed job filtering when permissions refresh while open. */
  readonly access?: HelperAccessSnapshot | null;
  /** Mid-session access change or honest refresh-failure notice (#1134 AccessChangedNotice). */
  readonly accessNotice?: {
    readonly transition: AccessTransition | null;
    readonly refreshFailed: boolean;
    readonly onReturn?: () => void;
    readonly onRetry?: () => void;
  } | null;
  /** Opens the signed reply's linked job directly. */
  readonly onOpenLinkedJob?: (id: string) => void;
  /** Returns to the exact source thread, message, scroll, and draft. */
  readonly onReturnToThread?: () => void;
  /** Contacts the lead (Manut stays the main conversation). */
  readonly onContactLead?: () => void;
  /** Opens a permitted unanswered question. */
  readonly onOpenQuestion?: (askId: string) => void;
}

export interface MemberPageProps {
  /** the member, as its tile names it */
  member: { name: string; displayName: string; role: string; status: MemberStatus };
  /** What the member is doing, what waits for them or why they are not at work: the line its tile says (teamLine.ts), so that the two never
   *  differ. None for a member the runtime cannot reach, or whose status is not known yet. */
  line?: TeamLine | null;
  /** The reason the failed job of a member that needs a look gives (memberWhy.ts): drawn once read, and never for another status. */
  why?: Load<string | null> | null;
  powers: readonly PowerRow[];
  jobs: Load<JobRow[]>;
  /** The jobs read were only the runtime's newest across every member, so older ones of this member may be missing (memberJobs.ts). */
  more?: boolean;
  nowMs: number;
  onBack: () => void;
  onMessage: () => void;
  onOpenJob: (id: string) => void;
  onRetry: () => void;
  /** Optional connected specialist path, history state, unanswered-question attribution, and helper access controls (UX C03, #1157). */
  specialist?: MemberSpecialistPanel | null;
  /** Optional action opening Character Studio when viewing an editable custom character. */
  onEditCharacter?: () => void;
  /** Optional action opening the Look Editor directly from the member's profile header (U5 Member -> MemberLook). */
  onEditLook?: () => void;
  /** Optional validated hex tint from the member's active look (falls back safely to memberLook). */
  tint?: string | null;
  /** Initial active tab (defaults to "work", which also keeps the standing powers summary immediately readable). */
  initialTab?: MemberTab;
}

const standingWord = (p: PowerRow) => t(p.standing === "allowed" ? "addm.allowed" : "addm.ask");

export function MemberPageView({
  member,
  line = null,
  why = null,
  powers,
  jobs,
  more = false,
  nowMs,
  onBack,
  onMessage,
  onOpenJob,
  onRetry,
  specialist = null,
  onEditCharacter,
  onEditLook,
  tint = null,
  initialTab = "work",
}: MemberPageProps) {
  const name = member.displayName;
  const tabPrefix = useId();
  const [tab, setTab] = useState<MemberTab>(initialTab);
  // Reset to Work whenever a different member is shown in the same mounted view.
  const prevMember = useRef(member.name);
  useEffect(() => {
    if (prevMember.current !== member.name) {
      prevMember.current = member.name;
      setTab(initialTab);
    }
  }, [member.name, initialTab]);

  // The tile's own words for the line, so the page says what the tile says. A reason read from a job's steps is added for a member that needs
  // a look, once it is read, and when it is not the words the line already says: a read still on its way, one that was refused and a job
  // with no failed step add nothing, and take nothing back from what is already said.
  const detail = tileDetail(line, nowMs);
  const reason = member.status === "stuck" && why?.kind === "ready" && why.value && why.value !== detail?.words ? why.value : null;
  const controls = specialist?.controls;
  const history = specialist?.history ?? null;
  const origin = specialist?.origin ?? null;
  const questions = specialist?.questions ?? [];
  const showPowers = controls ? controls.showPowers : true;
  const canOpenJobs = controls ? controls.canOpenJobs : true;
  const canMessageMember = controls ? controls.canMessageMember : true;
  const canMessageLead = controls ? controls.canMessageLead : false;
  const backLabel = origin ? t("member.backToThread", { thread: origin.sourceLabel }) : t("member.back");
  const statusTag = history?.tag
    ? { tone: history.kind === "removed" ? ("bad" as const) : ("wait" as const), word: history.tag }
    : { tone: TILE_TONE[member.status], word: tileWord(member.status) };

  // Resolve a strictly allow-listed hex tint for the member hero card.
  const fallbackGround = memberLook(member.name).ground;
  const safeTint = tint && isHexColor(tint) ? tint : isHexColor(fallbackGround) ? fallbackGround : null;
  const heroStyle = safeTint ? ({ "--u5-tint": safeTint } as CSSProperties) : undefined;

  const visibleTabs = showPowers ? MEMBER_TABS : MEMBER_TABS.filter((entry) => entry.id !== "powers");
  const activeTab: MemberTab = visibleTabs.some((entry) => entry.id === tab) ? tab : "work";

  const onTabKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const idx = visibleTabs.findIndex((entry) => entry.id === activeTab);
    if (idx < 0) return;
    let nextIdx: number | null = null;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % visibleTabs.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + visibleTabs.length) % visibleTabs.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = visibleTabs.length - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const next = visibleTabs[nextIdx];
    if (!next) return;
    setTab(next.id);
    document.getElementById(`${tabPrefix}-tab-${next.id}`)?.focus();
  };

  const back = (
    <IconButton label={backLabel} className="head-back" onClick={onBack} data-testid="member-back">
      <ArrowLeft />
    </IconButton>
  );

  const powersBlock = showPowers && (
    <section className="u5-card" aria-labelledby={`${tabPrefix}-powers-h`}>
      <h2 id={`${tabPrefix}-powers-h`} className="mem-h">
        {t("member.powers", { name })}
      </h2>
      {powers.length === 0 ? (
        <p className="mem-note" data-testid="member-powers-none">
          {t("member.powersNone", { name })}
        </p>
      ) : (
        <>
          <ul className="mem-list" data-testid="member-powers">
            {powers.map((p) => (
              <li key={p.id} data-testid={`member-power-${p.id}`}>
                <span className="grow">{p.label}</span>
                {activeTab === "powers" ? (
                  <span className="u5-power-seg" aria-label={standingWord(p)}>
                    {p.choices.some((c) => c.answer === "allowed" && c.may) && (
                      <span className={`u5-power-opt${p.standing === "allowed" ? " u5-on" : ""}`}>
                        {t("team.member.powers.direct")}
                      </span>
                    )}
                    <span className={`u5-power-opt${p.standing === "ask" ? " u5-on" : ""}`}>
                      {t("team.member.powers.asks")}
                    </span>
                    <span className="u5-power-opt">{t("team.member.powers.never")}</span>
                  </span>
                ) : (
                  <Tag tone={p.standing === "allowed" ? "ok" : "wait"}>{standingWord(p)}</Tag>
                )}
              </li>
            ))}
          </ul>
          <p className="mem-note">{t("member.powersNote", { name })}</p>
        </>
      )}
    </section>
  );

  const jobsCount = jobs.kind === "ready" ? jobs.value.length : null;

  return (
    <MenuPageFrame page="team" title={name} lead={back}>
      <div className="teamp tp">
        {/* The page's classes are `mem`, with U5 additions in teamU5.css. */}
        <div className="pane mem" data-testid="member-page" data-member={member.name}>
          {specialist?.accessNotice && (specialist.accessNotice.transition || specialist.accessNotice.refreshFailed) && (
            <AccessChangedNotice
              transition={specialist.accessNotice.transition}
              refreshFailed={specialist.accessNotice.refreshFailed}
              returnLabel={origin ? t("member.backToThread", { thread: origin.sourceLabel }) : undefined}
              onReturn={specialist.accessNotice.onReturn}
              onRetry={specialist.accessNotice.onRetry}
            />
          )}

          <div className="mem-head u5-mem-hero" style={heroStyle} data-testid="member-hero">
            <Avatar bot={member.name} size={72} state={faceState(member.status) ?? undefined} />
            <div className="mem-id">
              <p className="u5-mem-name">{name}</p>
              {member.role && (
                <span className="mem-role" data-testid="member-role">
                  {member.role}
                </span>
              )}
              <span data-testid="member-status">
                <Tag tone={statusTag.tone}>{statusTag.word}</Tag>
              </span>
              {/* One polite region, there before anything is in it, so a change of what the member is doing is said once and the page's
                  opening says nothing. How long the turn has run moves with the clock, so it is beside the region and not in it. */}
              <div className="mem-line" data-kind={detail?.kind ?? "none"} data-testid="member-line">
                <div role="status" aria-live="polite" className="mem-said">
                  {detail?.words && (
                    <span className="words" data-testid="member-line-words">
                      {detail.kind === "asks" ? <AskLine text={detail.words} /> : detail.words}
                    </span>
                  )}
                  {reason && (
                    <span className="why" data-testid="member-why">
                      {t("member.why", { reason })}
                    </span>
                  )}
                </div>
                {detail?.meta && (
                  <span className="when" data-testid="member-line-meta">
                    {detail.meta}
                  </span>
                )}
              </div>
            </div>
            <div className="u5-mem-acts">
              {canMessageMember ? (
                <Button kind="primary" onClick={onMessage} testId="member-message">
                  {t("member.message", { name })}
                </Button>
              ) : canMessageLead && specialist?.onContactLead ? (
                <Button kind="primary" onClick={specialist.onContactLead} testId="member-contact-lead">
                  {t("member.contactLead", { lead: history?.leadName || "Manut" })}
                </Button>
              ) : null}
              {onEditLook && showPowers && (
                <Button kind="secondary" onClick={onEditLook} testId="member-edit-look">
                  {t("team.member.look")}
                </Button>
              )}
              {onEditCharacter && showPowers && (
                <Button kind="secondary" onClick={onEditCharacter} testId="member-edit-char">
                  {t("char.inspectorEdit")}
                </Button>
              )}
            </div>
          </div>

          <div
            className="u5-tabs"
            role="tablist"
            aria-label={t("team.member.tabs")}
            onKeyDown={onTabKeyDown}
            data-testid="member-tabs"
          >
            {visibleTabs.map((entry) => {
              const selected = activeTab === entry.id;
              return (
                <button
                  key={entry.id}
                  id={`${tabPrefix}-tab-${entry.id}`}
                  type="button"
                  role="tab"
                  className="u5-tab"
                  aria-selected={selected}
                  aria-controls={`${tabPrefix}-panel-${entry.id}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setTab(entry.id)}
                  data-testid={`member-tab-${entry.id}`}
                >
                  {t(entry.label)}
                </button>
              );
            })}
          </div>

          {activeTab === "work" && (
            <>
              {specialist && (history?.label || history?.currentWork || history?.lastUpdateAt !== null || origin || history?.leadName) && (
                <section className="u5-card" data-testid="member-specialist-context">
                  {history?.label && (
                    <p className="mem-note" role="status" data-testid="member-history-label" data-history={history.kind}>
                      {history.label}
                    </p>
                  )}
                  <ul className="mem-list" data-testid="member-connected-meta">
                    {history?.currentWork && (
                      <li data-testid="member-current-work">
                        <span className="grow">{t("member.currentWork")}</span>
                        <span>{history.currentWork}</span>
                      </li>
                    )}
                    {history?.lastUpdateAt != null && (
                      <li data-testid="member-last-update">
                        <span className="grow">{t("member.lastUpdate")}</span>
                        <span className="when">{whenText(history.lastUpdateAt, nowMs)}</span>
                      </li>
                    )}
                    {history?.leadName && (
                      <li data-testid="member-lead-contact">
                        <span className="grow">{t("member.leadContact", { lead: history.leadName })}</span>
                        {canMessageLead && specialist.onContactLead && (
                          <Button kind="quiet" onClick={specialist.onContactLead} testId="member-lead-open">
                            {t("member.contactLead", { lead: history.leadName })}
                          </Button>
                        )}
                      </li>
                    )}
                    {origin && (
                      <li data-testid="member-connected-path">
                        <span className="grow">
                          {t("member.sourceThread")}: {origin.sourceLabel}
                        </span>
                        {origin.jobId && canOpenJobs && specialist.onOpenLinkedJob && (
                          <Button kind="quiet" onClick={() => specialist.onOpenLinkedJob!(origin.jobId!)} testId="member-linked-job">
                            {t("member.openLinkedJob")}
                          </Button>
                        )}
                        {specialist.onReturnToThread && (
                          <Button kind="quiet" onClick={specialist.onReturnToThread} testId="member-source-thread">
                            {t("member.backToThread", { thread: origin.sourceLabel })}
                          </Button>
                        )}
                      </li>
                    )}
                  </ul>
                </section>
              )}

              {controls?.restrictionNote && (
                <p className="mem-note" role="status" data-testid="member-restricted-note">
                  {controls.restrictionNote}
                </p>
              )}

              {questions.length > 0 && (
                <section className="u5-card" aria-labelledby={`${tabPrefix}-questions-h`}>
                  <h2 id={`${tabPrefix}-questions-h`} className="mem-h">
                    {t("member.questions")}
                  </h2>
                  <ul className="mem-list" data-testid="member-questions">
                    {questions.map((q) => (
                      <li key={q.askId} data-testid={`member-question-${q.askId}`} data-actor={q.actorKind}>
                        <span className="grow">
                          <span>{q.summary}</span>{" "}
                          <span className="mem-note" data-testid="member-question-actor">
                            {q.actorLabel}
                          </span>
                        </span>
                        {q.canOpen && specialist?.onOpenQuestion && (
                          <Button kind="quiet" onClick={() => specialist.onOpenQuestion!(q.askId)} testId={`member-question-open-${q.askId}`}>
                            {t("member.question.open")}
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {powersBlock}

              <section
                id={`${tabPrefix}-panel-work`}
                role="tabpanel"
                aria-labelledby={`${tabPrefix}-tab-work`}
                className="u5-card"
                data-testid="member-panel-work"
              >
                {/* tabIndex -1: Try again hands the focus to this heading before it is removed (CodeRabbit on #849) */}
                <h2 className="mem-h" tabIndex={-1} data-testid="member-jobs-h">
                  {t("member.jobs")}
                </h2>
                {/* One polite region for the read's whole life, loading, failed or empty, so a change is said once and never as an interruption;
                    Try again is outside it, a control and not a status (CodeRabbit on #849) */}
                <div className="mem-note" role="status" aria-live="polite" data-testid="member-jobs-status">
                  {jobs.kind === "loading" && <span data-testid="member-jobs-loading">{t("member.jobsLoading")}</span>}
                  {jobs.kind === "unavailable" && <span data-testid="member-jobs-failed">{t("member.jobsFailed", { name })}</span>}
                  {jobs.kind === "ready" && jobs.value.length === 0 && !more && <span data-testid="member-jobs-none">{t("member.jobsNone", { name })}</span>}
                  {jobs.kind === "ready" && more && <span data-testid="member-jobs-older">{t("member.jobsOlder", { name })}</span>}
                </div>
                {jobs.kind === "unavailable" && (
                  <Button kind="quiet" className="mem-retry" onClick={onRetry} testId="member-jobs-retry">
                    {t("member.retry")}
                  </Button>
                )}
                {jobs.kind === "ready" && jobs.value.length > 0 && (
                  <ul className="rows" data-testid="member-jobs">
                    {jobs.value.map((j) => {
                      const tag = stageTag(j.stage);
                      return (
                        <li key={j.id}>
                          {canOpenJobs ? (
                            <button type="button" className="rowl" onClick={() => onOpenJob(j.id)} data-testid="member-job">
                              <span className="grow">
                                <span className="l1">{j.title}</span>
                              </span>
                              <span className={tag.cls}>{t(tag.word)}</span>
                              <span className="when">{whenText(j.at, nowMs)}</span>
                            </button>
                          ) : (
                            <div className="rowl" data-testid="member-job-readonly">
                              <span className="grow">
                                <span className="l1">{j.title}</span>
                              </span>
                              <span className={tag.cls}>{t(tag.word)}</span>
                              <span className="when">{whenText(j.at, nowMs)}</span>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </>
          )}

          {activeTab === "style" && (
            <div
              id={`${tabPrefix}-panel-style`}
              role="tabpanel"
              aria-labelledby={`${tabPrefix}-tab-style`}
              className="u5-panel"
              data-testid="member-panel-style"
            >
              <section className="u5-card">
                <div className="u5-card-head">
                  <h2 className="u5-card-title">{t("team.member.style.role")}</h2>
                  {onEditCharacter && showPowers && (
                    <Button kind="secondary" onClick={onEditCharacter} testId="member-style-edit-char">
                      {t("char.inspectorEdit")}
                    </Button>
                  )}
                </div>
                <p className="u5-card-sub">{member.role || t("team.member.style.none", { name })}</p>
                <p className="u5-card-note">{t("team.member.style.note")}</p>
              </section>
            </div>
          )}

          {activeTab === "powers" && showPowers && (
            <div
              id={`${tabPrefix}-panel-powers`}
              role="tabpanel"
              aria-labelledby={`${tabPrefix}-tab-powers`}
              className="u5-panel"
              data-testid="member-panel-powers"
            >
              {powersBlock}
              <div className="u5-info-band" data-testid="member-powers-safety">
                <Icon name="shield-check" />
                <span>{t("team.member.powers.safety")}</span>
              </div>
            </div>
          )}

          {activeTab === "cost" && (
            <div
              id={`${tabPrefix}-panel-cost`}
              role="tabpanel"
              aria-labelledby={`${tabPrefix}-tab-cost`}
              className="u5-panel"
              data-testid="member-panel-cost"
            >
              <div className="u5-stat-grid">
                <section className="u5-card">
                  <div className="u5-stat">
                    <span className="u5-stat-label">{t("team.member.cost.jobsTitle")}</span>
                    <span className="u5-stat-val" data-testid="member-cost-jobs-count">
                      {jobsCount !== null ? String(jobsCount) : "-"}
                    </span>
                  </div>
                </section>
                <section className="u5-card">
                  <div className="u5-stat">
                    <span className="u5-stat-label">{t("team.member.cost.spendTitle")}</span>
                    <p className="u5-card-note" data-testid="member-cost-note">
                      {t("team.member.cost.spendNote")}
                    </p>
                  </div>
                </section>
              </div>
            </div>
          )}
        </div>
      </div>
    </MenuPageFrame>
  );
}

/** The page for one member of the workspace shown. Its jobs are read for this workspace and member alone: a switch of workspace or a
 *  later read leaves an answer that lands late unused (`readMemberJobs`), and leaving the page drops the one on its way. The jobs are
 *  read again when the member's status changes, so what the page says of its last jobs, and why a member needs a look, is never from
 *  before it did. `line` is the member's tile's line and `nowMs` the clock it is told against (the page's own when not given). */
export function MemberPage({
  shop,
  switching,
  row,
  line = null,
  nowMs,
  onBack,
  onMessage,
  specialist = null,
  onEditCharacter,
  onEditLook,
  tint = null,
}: {
  shop: string | null;
  switching: boolean;
  row: MemberPageProps["member"];
  line?: TeamLine | null;
  nowMs?: number;
  onBack: () => void;
  onMessage: () => void;
  specialist?: MemberSpecialistPanel | null;
  onEditCharacter?: () => void;
  onEditLook?: () => void;
  tint?: string | null;
}) {
  const key = `${shop ?? ""}\u0000${row.name}`;
  // `status` is the member's when the read began: a list read before the member stopped is not asked why it stopped
  const [done, setDone] = useState<{ key: string; status: MemberStatus; jobs: Load<JobRow[]>; more: boolean } | null>(null);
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
      if (r) setDone({ key, status: row.status, jobs: r, more: "more" in r && r.more === true });
    });
    return () => {
      // unmount, another member or a change of status: the read on its way is no longer wanted
      turn.current += 1;
    };
  }, [key, reads, shop, row.name, row.status, switching]);
  // Why a member needs a look (item 359): the steps of its newest job, when that one failed, read only while the member needs a look and
  // from a list of jobs read while it did. A read that is refused, or a job with no failed step, leaves the page saying what its tile says.
  const failedId = !switching && row.status === "stuck" && done?.key === key && done.status === "stuck" && done.jobs.kind === "ready" ? (failedJobOf(done.jobs.value)?.id ?? null) : null;
  const [whyDone, setWhyDone] = useState<{ key: string; job: string; why: Load<string | null> } | null>(null);
  const whyTurn = useRef(0);
  useEffect(() => {
    const mine = ++whyTurn.current;
    if (!failedId) return;
    void readMemberWhy({
      shop,
      ask: () => getStore().actions.missionJob(failedId),
      shown: () => getStore().getState().shops.current,
      latest: () => whyTurn.current === mine,
      switching: () => getStore().getState().shops.switching !== null,
    }).then((r) => {
      if (r) setWhyDone({ key, job: failedId, why: r });
    });
    return () => {
      // unmount, another member or a job that is no longer the one: the read on its way is no longer wanted
      whyTurn.current += 1;
    };
  }, [key, failedId, shop]);
  // Entering the page removed the tile that was focused: Back takes the focus, unless the person already moved on (CodeRabbit on #849)
  useEffect(() => {
    focusIfLost(document.querySelector<HTMLElement>('[data-testid="member-back"]'));
  }, []);
  // what was read for another workspace or member is never shown for this one; helper access restrictions filter jobs live on render
  const rawJobs = !switching && done?.key === key ? done.jobs : LOADING;
  const jobs: Load<JobRow[]> =
    rawJobs.kind === "ready" && specialist?.access
      ? { kind: "ready", value: filterPermittedMemberJobs(rawJobs.value, row.name, specialist.access) }
      : rawJobs;
  const why = failedId && whyDone?.key === key && whyDone.job === failedId ? whyDone.why : null;
  return (
    <MemberPageView
      member={row}
      line={line}
      why={why}
      powers={powerRows(row.name)}
      jobs={jobs}
      more={!switching && done?.key === key && done.more}
      nowMs={nowMs ?? Date.now()}
      onBack={onBack}
      onMessage={onMessage}
      onOpenJob={(id) => getStore().actions.openJob(id)}
      onRetry={() => {
        // the button is about to be removed with the failure: the focus goes to the heading first
        document.querySelector<HTMLElement>('[data-testid="member-jobs-h"]')?.focus();
        setDone(null);
        setReads((n) => n + 1);
      }}
      specialist={specialist}
      onEditCharacter={onEditCharacter}
      onEditLook={onEditLook}
      tint={tint}
    />
  );
}
