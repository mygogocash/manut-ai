// A team member's own page (items 237l, U5, and 386a): tinted hero header with face, name, role, status, live line and
// actions (Message, Edit look); four accessible section tabs (Work, Style & habits, What they can do, Setup & spend);
// plain-sentence powers and live job list.
//
// Read powers are shown as plain read-only sentences with zero controls. Write powers (send, post, pay, delete, command)
// offer ONLY Asks first and Never where the runtime keeps per-member overrides (`team.powers` / `team.setPower`), falling
// back to read-only plain sentences otherwise. Helper views hide powers fail-closed. The jobs are the runtime's own list
// for this member; a read that failed says it could not be read, which is not "no jobs". For a member that needs a look
// the page also reads its newest job, when that failed, for the reason its steps give (memberWhy.ts).
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from "react";
import { isHexColor, lookOf } from "@manut/faces";
import {
  canCustomMemberWork,
  capabilitiesForJobKind,
  mergeCharacterPowersToNever,
  parseWriteChoice,
  type WriteChoice,
} from "@manut/member-grants";
import { Button, Tag } from "@manut/ui-kit";
import { t, type Key } from "../i18n";
import { createRuntime, runtimeKind, type RuntimeAdapter } from "../runtime";
import type { CharacterProfile } from "../runtime/characters";
import type { JobRow } from "../runtime/mission";
import { focusIfLost } from "../lib/focusLost";
import { AskLine } from "../sidebar/Needs";
import { getStore } from "../state/store";
import { ArrowLeft, Avatar, DrawnFace, IconButton } from "../ui";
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
import { jobKindLabel } from "./AddFromSentence";
import { readMemberJobs } from "./memberJobs";
import {
  changeMemberPower,
  choosesMemberPowers,
  customMemberPowerRows,
  memberPowerRowsFromBase,
  readMemberPowers,
  type MemberPowersRead,
} from "./memberPowers";
import { failedJobOf, readMemberWhy } from "./memberWhy";
import type { MemberStatus } from "./team";
import type { TeamLine } from "./teamLine";
import { TILE_TONE, tileDetail, tileWord } from "./teamTiles";
import "./teamU5.css";
import "./memberPowers.css";
import "./addFromSentence.css";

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
  /** Live read state of editable member powers (item 386a); defaults to static plain sentences when omitted. */
  powersRead?: MemberPowersRead;
  /** Power id currently being saved, holding controls with aria-disabled without dropping keyboard focus. */
  busyPower?: string | null;
  /** Error message from a refused power change or failed read. */
  powerProblem?: { readonly power: string; readonly text: string } | null;
  /** Announcement spoken once in the powers polite live region. */
  powerStatus?: string;
  /** Callback invoked when the owner switches a write power between Asks first and Never. */
  onChoosePower?: (power: string, answer: WriteChoice, viaKeyboard?: boolean) => void;
  /** Retries reading editable powers after a failure without resending a lost change. */
  onRetryPowers?: () => void;
  powersGroupRef?: RefObject<HTMLDivElement | null>;
  powersRetryRef?: RefObject<HTMLButtonElement | null>;
  /** Custom workspace member profile (item 386b): working custom members show their job & editable ask/never powers;
   *  talk-only legacy characters honestly state they can talk but not work yet. */
  customMember?: CharacterProfile | null;
}

const STATIC_POWERS: MemberPowersRead = { kind: "static" };

function onPowerRadioKeyDown(
  e: KeyboardEvent<HTMLDivElement>,
  powerId: string,
  current: WriteChoice,
  busy: boolean,
  onChoose: (power: string, answer: WriteChoice, viaKeyboard?: boolean) => void,
) {
  const focusedEl = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-choice]");
  const focusedChoice: WriteChoice = focusedEl?.dataset.choice === "never" ? "never" : focusedEl?.dataset.choice === "ask" ? "ask" : current;
  let next: WriteChoice | null = null;
  if (e.key === "ArrowRight" || e.key === "ArrowDown") {
    next = focusedChoice === "ask" ? "never" : "ask";
  } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
    next = focusedChoice === "never" ? "ask" : "never";
  } else if (e.key === "Home") {
    next = "ask";
  } else if (e.key === "End") {
    next = "never";
  }
  if (!next) return;
  e.preventDefault();
  if (next === current) {
    // Already the active checked choice: restore focus onto it if focus drifted, without resending.
    e.currentTarget.querySelector<HTMLButtonElement>(`[data-choice="${current}"]`)?.focus();
    return;
  }
  if (busy) return;
  // Do NOT move focus onto the unchecked option before the runtime confirms, so a refusal never strands focus on tabIndex=-1.
  onChoose(powerId, next, true);
}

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
  powersRead = STATIC_POWERS,
  busyPower = null,
  powerProblem = null,
  powerStatus = "",
  onChoosePower,
  onRetryPowers,
  powersGroupRef,
  powersRetryRef,
  customMember = null,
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
  const showPowers = (controls ? controls.showPowers : true) && powersRead.kind !== "hidden";
  const isCustomWorking = customMember !== null && canCustomMemberWork(customMember);
  const isTalkOnlyCustom = customMember !== null && !isCustomWorking;
  const canEditPowers = !isTalkOnlyCustom && powersRead.kind === "ready" && Boolean(onChoosePower);
  const neverList = powersRead.kind === "ready" ? powersRead.never : [];
  const powerSentenceRows = isCustomWorking
    ? customMemberPowerRows(
        customMember.id,
        name,
        customMember.jobKind,
        customMember.powers,
        powersRead.kind === "ready" ? neverList : undefined,
      )
    : isTalkOnlyCustom
      ? []
      : memberPowerRowsFromBase(member.name, name, powers, neverList);
  const hasReads = powerSentenceRows.some((p) => p.access === "read");
  const hasWrites = powerSentenceRows.some((p) => p.access === "write");
  const livePowersText =
    powerStatus ||
    powerProblem?.text ||
    (powersRead.kind === "failed" ? t("powers.readFailed", { name }) : "");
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
      <div
        ref={powersGroupRef}
        tabIndex={-1}
        aria-busy={powersRead.kind === "loading" || busyPower !== null}
      >
        {isTalkOnlyCustom ? (
          <div className="afs-talk-notice" data-testid="member-talk-only-notice">
            <span>{t("msent.talkOnlyMemberLine", { name })}</span>
          </div>
        ) : powersRead.kind === "loading" ? (
          <p className="mem-note" data-testid="member-powers-loading">
            {t("powers.reading")}
          </p>
        ) : powersRead.kind === "failed" ? (
          <div className="mpow-failed" data-testid="member-powers-failed">
            <p className="mem-note">{powerProblem?.text ?? t("powers.readFailed", { name })}</p>
            {onRetryPowers && (
              <button
                type="button"
                className="mpow-retry"
                ref={powersRetryRef}
                onClick={onRetryPowers}
                data-testid="member-powers-retry"
              >
                {t("powers.readAgain")}
              </button>
            )}
          </div>
        ) : powerSentenceRows.length === 0 ? (
          <p className="mem-note" data-testid="member-powers-none">
            {t("member.powersNone", { name })}
          </p>
        ) : (
          <>
            <ul className="mem-list mpow-list" data-testid="member-powers">
              {powerSentenceRows.map((p) => {
                const hasError = powerProblem?.power === p.id;
                const sentenceId = `${tabPrefix}-p-${p.id}-s`;
                const errorId = `${tabPrefix}-p-${p.id}-e`;
                return (
                  <li
                    key={p.id}
                    className="mpow-row"
                    data-testid={`member-power-${p.id}`}
                    data-access={p.access}
                    data-answer={p.answer}
                  >
                    <div className="grow mpow-copy">
                      <span id={sentenceId} className="mpow-sentence" data-testid={`member-power-${p.id}-sentence`}>
                        {p.sentence}
                      </span>
                      {hasError && (
                        <span id={errorId} className="mpow-err" data-testid={`member-power-${p.id}-error`}>
                          {powerProblem.text}
                        </span>
                      )}
                    </div>
                    {!p.hasControl ? (
                      <Tag tone="ok">{t("addm.allowed")}</Tag>
                    ) : canEditPowers && onChoosePower ? (
                      <div
                        className="mpow-seg"
                        role="radiogroup"
                        aria-label={t("mpow.groupLabel", { power: p.label, name })}
                        aria-describedby={hasError ? `${sentenceId} ${errorId}` : sentenceId}
                        aria-invalid={hasError || undefined}
                        data-testid={`member-power-${p.id}-control`}
                        onKeyDown={(e) =>
                          onPowerRadioKeyDown(
                            e,
                            p.id,
                            p.answer === "never" ? "never" : "ask",
                            busyPower !== null,
                            onChoosePower,
                          )
                        }
                      >
                        {p.choices.map((choice) => {
                          const checked = p.answer === choice;
                          return (
                            <button
                              key={choice}
                              type="button"
                              role="radio"
                              className={`mpow-opt${checked ? " mpow-on" : ""}`}
                              aria-checked={checked}
                              aria-disabled={busyPower !== null}
                              tabIndex={checked ? 0 : -1}
                              data-choice={choice}
                              data-testid={`member-power-${p.id}-${choice}`}
                              onClick={() => {
                                if (busyPower !== null || checked) return;
                                onChoosePower(p.id, choice, false);
                              }}
                            >
                              {t(choice === "ask" ? "addm.ask" : "powers.never")}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <Tag tone={p.answer === "never" ? "bad" : "wait"}>
                        {t(p.answer === "never" ? "powers.never" : "addm.ask")}
                      </Tag>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="mpow-notes">
              {canEditPowers && hasWrites ? (
                <>
                  <p className="mem-note" data-testid="member-powers-note">
                    {t("mpow.writesNote", { name })}
                  </p>
                  {hasReads && (
                    <p className="mem-note" data-testid="member-powers-reads-note">
                      {t("mpow.readsNote")}
                    </p>
                  )}
                </>
              ) : canEditPowers && hasReads ? (
                <p className="mem-note" data-testid="member-powers-reads-note">
                  {t("mpow.readsNote")}
                </p>
              ) : (
                <p className="mem-note" data-testid="member-powers-note">
                  {t("member.powersNote", { name })}
                </p>
              )}
            </div>
          </>
        )}
      </div>
      <span className="vh" role="status" aria-live="polite" data-testid="member-powers-status">
        {livePowersText}
      </span>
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
            {customMember ? (
              <DrawnFace look={lookOf(customMember.look)} size={72} label={name} />
            ) : (
              <Avatar bot={member.name} size={72} state={faceState(member.status) ?? undefined} />
            )}
            <div className="mem-id">
              <p className="u5-mem-name">{name}</p>
              {member.role && (
                <span className="mem-role" data-testid="member-role">
                  {member.role}
                </span>
              )}
              {isCustomWorking ? (
                <span data-testid="member-custom-job">
                  <Tag tone="ok">{t("msent.canRunJob", { job: jobKindLabel(customMember.jobKind) })}</Tag>
                </span>
              ) : isTalkOnlyCustom ? (
                <span data-testid="member-talk-only-tag">
                  <Tag tone="wait">{t("msent.talkOnlyTag")}</Tag>
                </span>
              ) : (
                <span data-testid="member-status">
                  <Tag tone={statusTag.tone}>{statusTag.word}</Tag>
                </span>
              )}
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

          {/* One polite region, there before anything is in it, so a change of what the member is doing is said once and the page's
              opening says nothing. How long the turn has run moves with the clock, so it is beside the region and not in it. */}
          <div className="mem-line u5-mem-line" data-kind={detail?.kind ?? "none"} data-testid="member-line">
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
            <div
              id={`${tabPrefix}-panel-work`}
              role="tabpanel"
              aria-labelledby={`${tabPrefix}-tab-work`}
              className="u5-panel"
              data-testid="member-panel-work"
            >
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

              <section className="u5-card">
                {/* tabIndex -1: Try again hands the focus to this heading before it is removed (CodeRabbit on #849) */}
                <h2 className="mem-h" tabIndex={-1} data-testid="member-jobs-h">
                  {t("member.jobs")}
                </h2>
                {/* One polite region for the read's whole life, loading, failed or empty, so a change is said once and never as an interruption;
                    Try again is outside it, a control and not a status (CodeRabbit on #849) */}
                {isTalkOnlyCustom ? (
                  <p className="mem-note" data-testid="member-talk-only-jobs">
                    {t("msent.talkOnlyJobsNone", { name })}
                  </p>
                ) : (
                  <>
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
                  </>
                )}
              </section>
            </div>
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
                {customMember?.sentence && (
                  <div data-testid="member-custom-sentence">
                    <h3 className="mem-h">{t("msent.originalSentence")}</h3>
                    <p className="u5-card-sub">{customMember.sentence}</p>
                  </div>
                )}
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
  powersClient,
  customMember = null,
  onUpdateCustomPower,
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
  /** Optional runtime client stand-in for reading and changing powers (item 386a). */
  powersClient?: Pick<RuntimeAdapter, "request">;
  /** Optional custom member profile (item 386b). */
  customMember?: CharacterProfile | null;
  /** Persists a write power toggle for a local/Practice custom working member (strictly `"ask"` | `"never"`). */
  onUpdateCustomPower?: (power: string, answer: WriteChoice) => Promise<{ ok: boolean; never?: readonly string[]; error?: string }>;
}) {
  const key = `${shop ?? ""}\u0000${row.name}`;
  const shopsState = getStore().getState().shops;
  const shopRole = shopsState?.list?.find((r) => r.id === shop)?.role ?? null;
  // Fail closed when the current workspace is a helper workspace, specialist controls hide powers, or the populated
  // shop list shows the current workspace is not owned by the caller.
  const isHelper =
    shopRole === "helper" ||
    specialist?.controls?.showPowers === false ||
    (shop !== null && Array.isArray(shopsState?.list) && shopsState.list.length > 0 && shopRole !== "owner");
  const isCustomWorking = customMember !== null && canCustomMemberWork(customMember);
  const customLocalNever: readonly string[] = isCustomWorking
    ? mergeCharacterPowersToNever(
        capabilitiesForJobKind(customMember.jobKind),
        customMember.powers,
        customMember.neverPowers,
      )
    : [];
  const customLocalNeverKey = customLocalNever.join("\u0000");
  const memberEditable = choosesMemberPowers(row.name) || isCustomWorking;
  // In Connected mode (`runtimeKind() === "http"`) or when a `powersClient` is injected, custom working member
  // powers ALWAYS query and persist through `team.powers` / `team.setPower` (`GET/POST /v1/team/powers`) so server
  // workers never drift from desktop UI. Local-only `onUpdateCustomPower` runs when offline/local or when the runtime
  // returns `static` (`unknown_op` / `not_found`).
  const prefersRuntimePowers = !isCustomWorking || Boolean(powersClient) || runtimeKind() === "http";
  const hasLocalCustomUpdater = Boolean(onUpdateCustomPower);
  const canQueryPowers = !switching && !isHelper && memberEditable && prefersRuntimePowers;

  // All mutable power state is keyed by `key` (`shop` + `member`) so switching members, switching workspaces,
  // or transitioning owner -> helper synchronously drops stale controls on the very first render frame.
  const [powersStored, setPowersStored] = useState<{ key: string; read: MemberPowersRead } | null>(null);
  const [busyPowerStored, setBusyPowerStored] = useState<{ key: string; power: string } | null>(null);
  const [powerProblemStored, setPowerProblemStored] = useState<{ key: string; power: string; text: string } | null>(null);
  const [powerStatusStored, setPowerStatusStored] = useState<{ key: string; text: string } | null>(null);
  const [powersAgain, setPowersAgain] = useState(0);

  const onUpdateCustomPowerRef = useRef(onUpdateCustomPower);
  onUpdateCustomPowerRef.current = onUpdateCustomPower;
  const customMemberRef = useRef(customMember);
  customMemberRef.current = customMember;
  const customLocalNeverRef = useRef(customLocalNever);
  customLocalNeverRef.current = customLocalNever;

  const powersGen = useRef(0);
  const powersTouch = useRef(0);
  const powerChangeSeq = useRef(0);
  const activePowerChange = useRef<number | null>(null);
  const ownPowersClient = useRef<Pick<RuntimeAdapter, "request"> | null>(powersClient ?? null);
  const powersGroupRef = useRef<HTMLDivElement | null>(null);
  const powersRetryRef = useRef<HTMLButtonElement | null>(null);
  const focusPowersRetry = useRef(false);
  const pendingRadioFocus = useRef<{ key: string; power: string; choice: WriteChoice } | null>(null);

  const effectivePowersRead: MemberPowersRead = isHelper
    ? { kind: "hidden" }
    : !memberEditable
      ? STATIC_POWERS
      : switching
        ? { kind: "loading" }
        : isCustomWorking && !prefersRuntimePowers && hasLocalCustomUpdater
          ? { kind: "ready", never: powersStored?.key === key && powersStored.read.kind === "ready" ? powersStored.read.never : customLocalNever }
          : powersStored?.key === key
            ? powersStored.read.kind === "static" && isCustomWorking && hasLocalCustomUpdater
              ? { kind: "ready", never: customLocalNever }
              : powersStored.read
            : { kind: "loading" };
  const effectiveBusyPower =
    !isHelper && !switching && busyPowerStored?.key === key ? busyPowerStored.power : null;
  const effectivePowerProblem =
    !isHelper && !switching && powerProblemStored?.key === key
      ? { power: powerProblemStored.power, text: powerProblemStored.text }
      : null;
  const effectivePowerStatus =
    !isHelper && !switching && powerStatusStored?.key === key ? powerStatusStored.text : "";

  // Client lifecycle stays independent of transient `switching` toggles or unstable parent callbacks.
  useEffect(() => {
    if (powersClient) {
      ownPowersClient.current = powersClient;
      return;
    }
    if (isHelper || !memberEditable || !prefersRuntimePowers) {
      ownPowersClient.current = null;
      return;
    }
    const made = createRuntime();
    ownPowersClient.current = made;
    return () => {
      ownPowersClient.current = null;
      made.close();
    };
  }, [powersClient, isHelper, memberEditable, prefersRuntimePowers]);

  // Reset and (when backed by runtime) read powers ONLY when workspace, member identity, role, switching,
  // retry counter, or client changes — NEVER on parent re-renders or 5-second clock ticks.
  useEffect(() => {
    const mine = ++powersGen.current;
    activePowerChange.current = null;
    focusPowersRetry.current = false;
    pendingRadioFocus.current = null;
    setBusyPowerStored((was) => (was?.key === key ? null : was));
    setPowerProblemStored((was) => (was?.key === key ? null : was));
    setPowerStatusStored((was) => (was?.key === key ? null : was));
    if (isHelper) {
      setPowersStored({ key, read: { kind: "hidden" } });
      return;
    }
    if (!memberEditable) {
      setPowersStored({ key, read: STATIC_POWERS });
      return;
    }
    if (isCustomWorking && !prefersRuntimePowers && hasLocalCustomUpdater) {
      setPowersStored({ key, read: { kind: "ready", never: customLocalNeverRef.current } });
      return;
    }
    if (switching) {
      setPowersStored({ key, read: { kind: "loading" } });
      return;
    }
    const c = ownPowersClient.current;
    if (!c) {
      setPowersStored({ key, read: STATIC_POWERS });
      return;
    }
    setPowersStored({ key, read: { kind: "loading" } });
    void (async () => {
      const opened = c as Partial<RuntimeAdapter>;
      if (opened.status && opened.status !== "open") await opened.connect?.().catch(() => undefined);
      if (mine !== powersGen.current) return;
      const got = await readMemberPowers(c, row.name, shop);
      const currentShops = getStore().getState().shops;
      if (mine !== powersGen.current || currentShops?.current !== shop || currentShops?.switching !== null) return;
      setPowersStored({ key, read: got });
    })();
    return () => {
      powersGen.current += 1;
      activePowerChange.current = null;
      focusPowersRetry.current = false;
      pendingRadioFocus.current = null;
    };
  }, [key, shop, row.name, isHelper, memberEditable, isCustomWorking, prefersRuntimePowers, hasLocalCustomUpdater, switching, powersAgain, powersClient]);

  // Reflect local custom-member neverPowers updates cleanly without touching powersGen, activePowerChange,
  // polite live-region announcements, inline errors, or pending keyboard focus restoration.
  useEffect(() => {
    if (isHelper || switching || !isCustomWorking || prefersRuntimePowers || !hasLocalCustomUpdater) return;
    if (activePowerChange.current !== null) return;
    setPowersStored({ key, read: { kind: "ready", never: customLocalNeverRef.current } });
  }, [key, isHelper, switching, isCustomWorking, prefersRuntimePowers, hasLocalCustomUpdater, customLocalNeverKey]);

  // Refresh quietly when focus returns or shared storage updates, so a change or mid-session demotion (`not_owner`)
  // made in Settings or another window applies immediately here.
  useEffect(() => {
    if (!canQueryPowers) return;
    const refresh = async () => {
      const c = ownPowersClient.current;
      if (!c || activePowerChange.current !== null) return;
      const mine = powersGen.current;
      const sent = ++powersTouch.current;
      const got = await readMemberPowers(c, row.name, shop);
      const currentShops = getStore().getState().shops;
      if (
        mine !== powersGen.current ||
        sent !== powersTouch.current ||
        activePowerChange.current !== null ||
        currentShops?.current !== shop ||
        currentShops?.switching !== null
      ) {
        return;
      }
      if (got.kind === "hidden" || got.kind === "static") {
        setPowersStored({ key, read: got });
      } else if (got.kind === "ready") {
        setPowersStored((was) => (was?.key === key && was.read.kind === "ready" ? { key, read: got } : was));
      }
    };
    const onChange = () => void refresh();
    window.addEventListener("focus", onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener("focus", onChange);
      window.removeEventListener("storage", onChange);
    };
  }, [key, row.name, shop, canQueryPowers]);

  useEffect(() => {
    if (focusPowersRetry.current && powersRetryRef.current) {
      focusPowersRetry.current = false;
      powersRetryRef.current.focus();
    }
    const move = pendingRadioFocus.current;
    if (move && move.key === key && effectivePowersRead.kind === "ready") {
      const target = powersGroupRef.current?.querySelector<HTMLButtonElement>(
        `[data-testid="member-power-${move.power}-${move.choice}"]`,
      );
      pendingRadioFocus.current = null;
      if (target && target.getAttribute("aria-checked") === "true") {
        const group = target.closest('[role="radiogroup"]');
        if (group && group.contains(document.activeElement)) {
          target.focus();
        }
      }
    }
  });

  const focusInsidePowers = () =>
    !!powersGroupRef.current && powersGroupRef.current.contains(document.activeElement);

  const onChoosePower = async (power: string, answer: WriteChoice, viaKeyboard = false) => {
    const choice = parseWriteChoice(answer);
    if (choice === null) return;
    const c = ownPowersClient.current;
    const localUpdater = onUpdateCustomPowerRef.current;
    const activeCustom = customMemberRef.current;
    const useLocalCustom =
      isCustomWorking &&
      (!c || (powersStored?.key === key && powersStored.read.kind === "static")) &&
      Boolean(localUpdater);
    if (isHelper || switching || (!c && !useLocalCustom) || effectivePowersRead.kind !== "ready" || activePowerChange.current !== null) return;
    const currentShops = getStore().getState().shops;
    const liveRole = currentShops?.list?.find((r) => r.id === shop)?.role ?? null;
    if (
      currentShops?.current !== shop ||
      currentShops?.switching !== null ||
      liveRole === "helper" ||
      (shop !== null && Array.isArray(currentShops?.list) && currentShops.list.length > 0 && liveRole !== "owner")
    ) {
      return;
    }
    const mine = powersGen.current;
    const token = ++powerChangeSeq.current;
    powersTouch.current += 1;
    activePowerChange.current = token;
    pendingRadioFocus.current = null;
    setBusyPowerStored({ key, power });
    setPowerProblemStored((was) => (was?.key === key ? null : was));
    setPowerStatusStored((was) => (was?.key === key ? null : was));
    try {
      if (useLocalCustom && localUpdater && activeCustom && canCustomMemberWork(activeCustom)) {
        let saved: { ok: boolean; never?: readonly string[]; error?: string };
        try {
          saved = await localUpdater(power, choice);
        } catch {
          saved = { ok: false, error: t("powers.notChanged") };
        }
        const afterShops = getStore().getState().shops;
        const afterRole = afterShops?.list?.find((r) => r.id === shop)?.role ?? null;
        if (mine !== powersGen.current || afterShops?.current !== shop || afterShops?.switching !== null) return;
        if (afterRole === "helper" || (shop !== null && Array.isArray(afterShops?.list) && afterShops.list.length > 0 && afterRole !== "owner")) {
          setPowersStored({ key, read: { kind: "hidden" } });
          return;
        }
        if (saved.ok && saved.never) {
          pendingRadioFocus.current = viaKeyboard ? { key, power, choice } : null;
          setPowersStored({ key, read: { kind: "ready", never: saved.never } });
          const label = customMemberPowerRows(activeCustom.id, row.displayName, activeCustom.jobKind, activeCustom.powers, saved.never)
            .find((item) => item.id === power)?.label;
          if (label) {
            setPowerStatusStored({
              key,
              text: t(choice === "never" ? "mpow.changedNever" : "mpow.changedAsk", {
                name: row.displayName,
                power: label,
              }),
            });
          }
        } else {
          pendingRadioFocus.current = null;
          setPowerProblemStored({ key, power, text: saved.error ?? t("powers.notChanged") });
        }
        return;
      }
      const out = await changeMemberPower(c!, row.name, shop, power, choice);
      const afterShops = getStore().getState().shops;
      const afterRole = afterShops?.list?.find((r) => r.id === shop)?.role ?? null;
      if (mine !== powersGen.current || afterShops?.current !== shop || afterShops?.switching !== null) return;
      if (afterRole === "helper") {
        setPowersStored({ key, read: { kind: "hidden" } });
        return;
      }
      if (out.kind === "done") {
        pendingRadioFocus.current = viaKeyboard ? { key, power, choice } : null;
        setPowersStored({ key, read: { kind: "ready", never: out.never } });
        // Mirror confirmed server-side custom-member power change to local cache quietly so local & server stay in sync.
        if (activeCustom && canCustomMemberWork(activeCustom) && localUpdater) {
          void localUpdater(power, choice).catch(() => undefined);
        }
        const powerLabel = (activeCustom && canCustomMemberWork(activeCustom)
          ? customMemberPowerRows(activeCustom.id, row.displayName, activeCustom.jobKind, activeCustom.powers, out.never)
          : powerRows(row.name)
        ).find((item) => item.id === power)?.label;
        if (powerLabel) {
          setPowerStatusStored({
            key,
            text: t(choice === "never" ? "mpow.changedNever" : "mpow.changedAsk", {
              name: row.displayName,
              power: powerLabel,
            }),
          });
        }
      } else if (out.kind === "refused") {
        pendingRadioFocus.current = null;
        if (out.code === "not_owner") {
          setPowersStored({ key, read: { kind: "hidden" } });
          setPowerProblemStored(null);
          setPowerStatusStored({ key, text: out.message });
          return;
        }
        if (out.code === "shop_moved") {
          setPowersAgain((n) => n + 1);
          return;
        }
        if (out.never) setPowersStored({ key, read: { kind: "ready", never: out.never } });
        setPowerProblemStored({ key, power, text: out.message });
      } else {
        pendingRadioFocus.current = null;
        focusPowersRetry.current = focusInsidePowers();
        setPowersStored({ key, read: { kind: "failed" } });
        setPowerProblemStored({ key, power, text: t("powers.unsure") });
      }
    } finally {
      if (activePowerChange.current === token) activePowerChange.current = null;
      if (mine === powersGen.current) setBusyPowerStored((was) => (was?.key === key ? null : was));
    }
  };

  const onRetryPowers = () => {
    if (focusInsidePowers()) powersGroupRef.current?.focus();
    setPowersAgain((n) => n + 1);
  };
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
      powersRead={effectivePowersRead}
      busyPower={effectiveBusyPower}
      powerProblem={effectivePowerProblem}
      powerStatus={effectivePowerStatus}
      onChoosePower={(power, answer, viaKeyboard) => void onChoosePower(power, answer, viaKeyboard)}
      onRetryPowers={onRetryPowers}
      powersGroupRef={powersGroupRef}
      powersRetryRef={powersRetryRef}
      customMember={customMember}
    />
  );
}
