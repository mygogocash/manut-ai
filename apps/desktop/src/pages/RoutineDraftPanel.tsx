// Turn a finished task into a draft routine with a safe offline preview (#1126): prefills only reusable fields (masked
// name, kind, eligible member, explicit workspace time zone), previews the next 3 runs with zero bridge calls, saves as a
// paused draft (`draft: true`, stable `createId`), locks fields once saved or while a save's outcome is unknown so one
// panel never creates duplicate routines, and requires 3 explicit confirmations before turning it on. Never offers night
// replies (#1091) and drops any async outcome if the workspace, job, role or mount changed in flight.
import { useEffect, useRef, useState } from "react";
import { Button, Checkbox, Tag } from "@manut/ui-kit";
import "./customize.css";
import { weekdayName } from "../app/time";
import { t } from "../i18n";
import { onForgetShop } from "../runtime/http";
import type { Job } from "../runtime/mission";
import { MAX_ROUTINES, RECENT_RUNS_LIMIT, type NewRoutine, type RoutineRow } from "../runtime/routines";
import { formKeys } from "./formKeys";
import { partialOutcomeLine, routineDraftFor, type RoutineDraft } from "./jobActions";
import { unavailable } from "./load";
import {
  eligibleMembers,
  FORM_ACTIONS,
  FORM_WHENS,
  formProblem,
  formTrigger,
  memberCanDo,
  previewOf,
  problemText,
  refusalText,
  routineMemberName,
  runsStateFromRow,
  type RunsViewState,
} from "./routines";
import { lastRunLine } from "./routineWords";

const WEEK = [1, 2, 3, 4, 5, 6, 0] as const;
const dayName = (d: number) => weekdayName(new Date(2023, 0, 1 + d));
const MONTH_DAYS = Array.from({ length: 28 }, (_, i) => i + 1);

/** Codes meaning a write's transport outcome is unknown (the request may have reached the API before the link dropped).
 *  `offline` is included because `api_link.rs` returns `offline` for post-send dropped connections as well as pre-send
 *  cache-offline rejections, so retaining `{ createId, body }` and reconciling via fresh read is always safe. */
const UNKNOWN_TRANSPORT: ReadonlySet<string> = new Set(["offline", "unavailable", "disconnected", "unknown", "internal"]);

export type SaveReconcileState = "needs_check" | "checking" | "failed" | "ready";

/** Pending save whose outcome is unknown, kept above the panel keyed by workspace + job so closing and reopening the
 *  panel still locks the fields, reconciles via a fresh read before allowing retry, and resends the exact same
 *  `{ createId, body }`. */
export interface PendingDraftSave {
  createId: string;
  body: NewRoutine;
  draft: RoutineDraft;
  /** Pre-save routine IDs when known, so fresh-read reconciliation only matches newly created routines and never
   *  falsely attaches to an unrelated pre-existing routine with the same name. */
  baselineIds: ReadonlySet<string> | null;
  reconcile: SaveReconcileState;
}

const pendingDraftSaves = new Map<string, PendingDraftSave>();
const pendingKey = (shop: string | null, jobId: string) => JSON.stringify([shop, jobId]);

/** Clears all remembered unknown-outcome draft saves (on sign-out and between unit tests). */
export function clearPendingDraftSaves(): void {
  pendingDraftSaves.clear();
}

onForgetShop(clearPendingDraftSaves);

export interface RoutineDraftActions {
  routineCreate: (shop: string | null, params: NewRoutine) => Promise<{ routine: RoutineRow }>;
  routineResume: (shop: string | null, routine: string) => Promise<{ routine: RoutineRow }>;
  routineList: (opts?: { fresh?: boolean }) => Promise<{ shop: string | null; routines: RoutineRow[] }>;
}

export interface RoutineDraftPanelProps {
  job: Pick<Job, "id" | "goal" | "again" | "recipients" | "bot" | "stage">;
  shop: string | null;
  owner: boolean;
  timeZone: string;
  teamMembers: readonly string[];
  teamPaused: boolean;
  pausedMembers?: readonly string[];
  memberNames?: Readonly<Record<string, string>>;
  /** IDs of routines already present before opening/saving, if already loaded in the host state. */
  existingRoutineIds?: readonly string[];
  nowMs?: number;
  actions: RoutineDraftActions;
  newCreateId?: () => string;
  onClose: () => void;
  onOpenAutomations: (key?: string | null) => void;
  onSaved?: (routine: RoutineRow) => void;
  onTurnedOn?: (routine: RoutineRow) => void;
  onFocusWithinChange?: (inside: boolean) => void;
}

interface Checks {
  who: boolean;
  when: boolean;
  asks: boolean;
}

const CHECKS_NONE: Checks = { who: false, when: false, asks: false };

const makeCreateId = (): string => `draft-${crypto.randomUUID()}`;

export function RoutineDraftPanel(p: RoutineDraftPanelProps) {
  const key = pendingKey(p.shop, p.job.id);
  const initialPending = pendingDraftSaves.get(key) ?? null;

  const [draft, setDraft] = useState<RoutineDraft>(() =>
    initialPending ? initialPending.draft : routineDraftFor(p.job, { teamMembers: p.teamMembers, timeZone: p.timeZone }),
  );
  const [unknownSave, setUnknownSave] = useState<PendingDraftSave | null>(() => initialPending);
  const [saveCheck, setSaveCheck] = useState<"idle" | "checking" | "failed" | "ready">(() =>
    !initialPending
      ? "idle"
      : initialPending.reconcile === "ready"
        ? "ready"
        : initialPending.reconcile === "failed"
          ? "failed"
          : "checking",
  );
  const [busy, setBusy] = useState<"save" | "reconcile" | "resume" | "runs" | "status" | null>(null);
  const [saved, setSaved] = useState<RoutineRow | null>(null);
  const [turnedOn, setTurnedOn] = useState(false);
  const [activationUnknown, setActivationUnknown] = useState(false);
  const [checks, setChecks] = useState<Checks>(CHECKS_NONE);
  const [memberError, setMemberError] = useState<string | null>(null);
  const [status, setStatus] = useState<{ text: string; bad: boolean } | null>(() =>
    !initialPending
      ? null
      : initialPending.reconcile === "ready"
        ? { text: t("routines.draft.saveUnknown"), bad: true }
        : initialPending.reconcile === "failed"
          ? { text: t("routines.draft.saveCheckFailed"), bad: true }
          : { text: t("routines.draft.saveChecking"), bad: true },
  );
  const [runsState, setRunsState] = useState<RunsViewState | null>(null);

  const panelRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const memberRef = useRef<HTMLSelectElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const focusCheckWhoRef = useRef(false);
  const focusOpenAutomationsRef = useRef(false);
  const mountedRef = useRef(true);
  const genRef = useRef(0);
  const shopRef = useRef(p.shop);
  const jobIdRef = useRef(p.job.id);
  const ownerRef = useRef(p.owner);
  const initialShopRef = useRef(p.shop);
  const initialJobRef = useRef(p.job.id);
  const onCloseRef = useRef(p.onClose);

  shopRef.current = p.shop;
  jobIdRef.current = p.job.id;
  ownerRef.current = p.owner;
  onCloseRef.current = p.onClose;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      genRef.current += 1;
    };
  }, []);

  const reconcileSaveRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (initialPending && (initialPending.reconcile === "needs_check" || initialPending.reconcile === "checking")) {
      reconcileSaveRef.current?.();
    }
    // Only kick off automatic reconciliation on initial mount when reopening an unchecked pending save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Workspace switch or job change invalidates all in-flight operations and closes the panel (rules 1 & 5).
  useEffect(() => {
    if (p.shop !== initialShopRef.current || p.job.id !== initialJobRef.current) {
      genRef.current += 1;
      onCloseRef.current();
    }
  }, [p.shop, p.job.id]);

  // Move focus onto the first confirmation checkbox (or Open in Automations if a replay returned an active routine)
  // once the next controls mount, or restore focus to the prior control after a failed save re-enables the form.
  useEffect(() => {
    if (busy !== null) return;
    if (focusOpenAutomationsRef.current && saved !== null && turnedOn) {
      focusOpenAutomationsRef.current = false;
      panelRef.current?.querySelector<HTMLElement>('[data-testid="routine-draft-open-automations"]')?.focus({ preventScroll: true });
      return;
    }
    if (focusCheckWhoRef.current && saved !== null && !turnedOn && !activationUnknown) {
      focusCheckWhoRef.current = false;
      panelRef.current?.querySelector<HTMLElement>('[data-testid="routine-draft-check-who"]')?.focus({ preventScroll: true });
      return;
    }
    const target = restoreFocusRef.current;
    if (target) {
      restoreFocusRef.current = null;
      if (panelRef.current?.contains(target) && !(target as HTMLButtonElement | HTMLInputElement | HTMLSelectElement).disabled) {
        target.focus({ preventScroll: true });
      }
    }
  }, [busy, saved, turnedOn, activationUnknown]);

  const captureScope = () => ({
    gen: genRef.current,
    shop: shopRef.current,
    jobId: jobIdRef.current,
    owner: ownerRef.current,
  });

  const stillCurrent = (snap: { gen: number; shop: string | null; jobId: string; owner: boolean }) =>
    mountedRef.current &&
    genRef.current === snap.gen &&
    shopRef.current === snap.shop &&
    jobIdRef.current === snap.jobId &&
    ownerRef.current === snap.owner;

  const nowMs = p.nowMs ?? Date.now();
  const preview = previewOf({
    form: draft,
    member: draft.member,
    timeZone: draft.timeZone,
    nowMs,
    teamPaused: p.teamPaused,
    teamMembers: p.teamMembers,
    pausedMembers: p.pausedMembers,
    memberNames: p.memberNames,
  });

  const partialLine = partialOutcomeLine(p.job);
  const choices = eligibleMembers(p.teamMembers, draft.action);
  const timeOfDay = draft.when === "daily" || draft.when === "weekly" || draft.when === "monthly";
  // Once a draft is saved, or while a save's outcome is unknown, all fields lock so one panel never creates a second routine.
  const fieldsLocked = busy !== null || saved !== null || unknownSave !== null;
  const allChecked = checks.who && checks.when && checks.asks;
  const canTurnOn = saved !== null && !turnedOn && !activationUnknown && allChecked && busy === null;

  const setName = (name: string) => {
    if (fieldsLocked) return;
    setDraft((d) => ({ ...d, name }));
  };

  const setAction = (action: RoutineDraft["action"]) => {
    if (fieldsLocked) return;
    const keepsMember = draft.member !== "" && p.teamMembers.includes(draft.member) && memberCanDo(draft.member, action);
    setDraft((d) => ({ ...d, action, member: keepsMember ? d.member : "" }));
    setMemberError(null);
  };

  const setMember = (member: string) => {
    if (fieldsLocked) return;
    setDraft((d) => ({ ...d, member }));
    setMemberError(null);
  };

  const setTiming = (patch: Partial<RoutineDraft>) => {
    if (fieldsLocked) return;
    setDraft((d) => ({ ...d, ...patch }));
  };

  const toggleWeekday = (day: number) => {
    if (fieldsLocked) return;
    setDraft((d) => {
      const weekdays = d.weekdays.includes(day)
        ? d.weekdays.filter((x) => x !== day)
        : [...d.weekdays, day].sort((a, b) => a - b);
      return { ...d, weekdays };
    });
  };

  const applySavedRoutine = (routine: RoutineRow, saveKey: string, createId: string) => {
    if (pendingDraftSaves.get(saveKey)?.createId === createId) pendingDraftSaves.delete(saveKey);
    const alreadyOn = routine.enabled === true;
    focusCheckWhoRef.current = !alreadyOn;
    focusOpenAutomationsRef.current = alreadyOn;
    restoreFocusRef.current = null;
    setUnknownSave(null);
    setSaveCheck("idle");
    setSaved(routine);
    setTurnedOn(alreadyOn);
    setActivationUnknown(false);
    setChecks(CHECKS_NONE);
    setRunsState(runsStateFromRow(routine));
    setStatus({ text: t(alreadyOn ? "routines.draft.turnedOn" : "routines.draft.saved"), bad: false });
    p.onSaved?.(routine);
    if (alreadyOn) p.onTurnedOn?.(routine);
  };

  const findReconciledRoutine = (pending: PendingDraftSave, routines: readonly RoutineRow[]): RoutineRow | null => {
    if (pending.baselineIds === null) return null;
    const trimmedName = pending.body.name.trim();
    const matches = routines.filter(
      (r) =>
        !pending.baselineIds!.has(r.id) &&
        r.name === trimmedName &&
        r.action === pending.body.action &&
        r.member === pending.body.member &&
        r.timeZone === pending.body.timeZone,
    );
    return matches.length === 1 ? matches[0]! : null;
  };

  const reconcileSave = async (
    snap: { gen: number; shop: string | null; jobId: string; owner: boolean },
    saveKey: string,
    pending: PendingDraftSave,
  ) => {
    const checking: PendingDraftSave = { ...pending, reconcile: "checking" };
    if (pendingDraftSaves.get(saveKey)?.createId === pending.createId) pendingDraftSaves.set(saveKey, checking);
    setUnknownSave(checking);
    setSaveCheck("checking");
    setStatus({ text: t("routines.draft.saveChecking"), bad: true });
    try {
      const listed = await p.actions.routineList({ fresh: true });
      if (listed.shop === snap.shop) {
        const matched = findReconciledRoutine(checking, listed.routines);
        if (matched) {
          if (pendingDraftSaves.get(saveKey)?.createId === pending.createId) pendingDraftSaves.delete(saveKey);
          if (!stillCurrent(snap)) return;
          applySavedRoutine(matched, saveKey, pending.createId);
          return;
        }
        const ready: PendingDraftSave = { ...checking, reconcile: "ready" };
        if (pendingDraftSaves.get(saveKey)?.createId === pending.createId) pendingDraftSaves.set(saveKey, ready);
        if (!stillCurrent(snap)) return;
        setUnknownSave(ready);
        setSaveCheck("ready");
        setStatus({ text: t("routines.draft.saveUnknown"), bad: true });
        restoreFocusRef.current = panelRef.current?.querySelector<HTMLElement>('[data-testid="routine-draft-save"]') ?? null;
        return;
      }
    } catch {
      // Fall through to explicit failed-reconciliation state below.
    }
    const failed: PendingDraftSave = { ...checking, reconcile: "failed" };
    if (pendingDraftSaves.get(saveKey)?.createId === pending.createId) pendingDraftSaves.set(saveKey, failed);
    if (!stillCurrent(snap)) return;
    setUnknownSave(failed);
    setSaveCheck("failed");
    setStatus({ text: t("routines.draft.saveCheckFailed"), bad: true });
    restoreFocusRef.current = panelRef.current?.querySelector<HTMLElement>('[data-testid="routine-draft-check-again"]') ?? null;
  };

  const checkPendingSave = async () => {
    if (!unknownSave || saved !== null || busy !== null) return;
    const snap = captureScope();
    const saveKey = pendingKey(snap.shop, snap.jobId);
    setBusy("reconcile");
    try {
      await reconcileSave(snap, saveKey, unknownSave);
    } finally {
      if (mountedRef.current && genRef.current === snap.gen) setBusy(null);
    }
  };

  reconcileSaveRef.current = () => {
    void checkPendingSave();
  };

  const saveDraft = async () => {
    if (busy !== null || saved !== null) return;
    if (unknownSave !== null && saveCheck !== "ready") return;
    if (!ownerRef.current) {
      setStatus({ text: t("routines.err.ownerOnly"), bad: true });
      return;
    }

    let body: NewRoutine;
    let draftSnapshot: RoutineDraft;
    let createId: string;
    let baselineIds: ReadonlySet<string> | null;
    if (unknownSave !== null) {
      body = unknownSave.body;
      draftSnapshot = unknownSave.draft;
      createId = unknownSave.createId;
      baselineIds = unknownSave.baselineIds;
    } else {
      const problem = formProblem(draft);
      if (problem) {
        setStatus({ text: problemText(problem), bad: true });
        if (problem === "invalid_name") nameRef.current?.focus({ preventScroll: true });
        return;
      }
      if (!draft.member || !p.teamMembers.includes(draft.member) || !memberCanDo(draft.member, draft.action)) {
        const msg = t("routines.draft.memberRequired");
        setMemberError(msg);
        setStatus({ text: msg, bad: true });
        memberRef.current?.focus({ preventScroll: true });
        return;
      }
      createId = (p.newCreateId ?? makeCreateId)();
      draftSnapshot = { ...draft, weekdays: [...draft.weekdays] };
      baselineIds = p.existingRoutineIds !== undefined ? new Set(p.existingRoutineIds) : null;
      body = {
        name: draft.name,
        action: draft.action,
        trigger: formTrigger(draft),
        timeZone: draft.timeZone,
        member: draft.member,
        draft: true,
        createId,
      };
    }

    const snap = captureScope();
    const saveKey = pendingKey(snap.shop, snap.jobId);
    const pending: PendingDraftSave = {
      createId,
      body,
      draft: draftSnapshot,
      baselineIds,
      reconcile: "needs_check",
    };
    // Record the pending save BEFORE sending so unmounting mid-request still retains `{ createId, body }` for a safe
    // reconciled retry if the response is lost.
    pendingDraftSaves.set(saveKey, pending);
    const priorFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Move focus onto the panel container before disabling inputs so Enter submit never drops focus to document.body.
    panelRef.current?.focus({ preventScroll: true });
    setMemberError(null);
    setStatus(null);
    setBusy("save");
    try {
      const res = await p.actions.routineCreate(snap.shop, body);
      // Operation bookkeeping is independent of the UI unmount guard: clear only our matching createId on confirmed answer.
      if (pendingDraftSaves.get(saveKey)?.createId === createId) pendingDraftSaves.delete(saveKey);
      if (!stillCurrent(snap)) return;
      applySavedRoutine(res.routine, saveKey, createId);
    } catch (e) {
      const why = unavailable(e);
      const code = why.kind === "unavailable" ? why.code : "unknown";
      const message = why.kind === "unavailable" ? why.message : "";
      if (!UNKNOWN_TRANSPORT.has(code)) {
        // Confirmed refusal: clear only our matching createId even if the panel unmounted in flight.
        if (pendingDraftSaves.get(saveKey)?.createId === createId) pendingDraftSaves.delete(saveKey);
      }
      if (!stillCurrent(snap)) return;
      if (UNKNOWN_TRANSPORT.has(code)) {
        // Await fresh routineList reconciliation BEFORE unlocking Save retry so a lost save cannot be retried while
        // the check is pending or failed. Switch busy phase from "save" to "reconcile" so Save is truly disabled.
        setBusy("reconcile");
        await reconcileSave(snap, saveKey, pending);
      } else {
        setUnknownSave(null);
        setSaveCheck("idle");
        if (code === "wrong_member" || code === "unknown_member") {
          const msg = problemText(code);
          setMemberError(msg);
          setStatus({ text: msg, bad: true });
          restoreFocusRef.current = memberRef.current;
        } else if (code === "owner_only") {
          setStatus({ text: message || t("routines.err.ownerOnly"), bad: true });
          restoreFocusRef.current = priorFocus;
        } else if (code === "full") {
          setStatus({ text: t("routines.err.full", { max: MAX_ROUTINES }), bad: true });
          restoreFocusRef.current = priorFocus;
        } else {
          setStatus({ text: refusalText(code, message) || t("rt.change.refused"), bad: true });
          restoreFocusRef.current = priorFocus;
        }
      }
    } finally {
      if (mountedRef.current && genRef.current === snap.gen) setBusy(null);
    }
  };

  const reconcileActivation = async (
    snap: { gen: number; shop: string | null; jobId: string; owner: boolean },
    routineId: string,
  ) => {
    try {
      const listed = await p.actions.routineList({ fresh: true });
      if (!stillCurrent(snap)) return;
      if (listed.shop === snap.shop) {
        const fresh = listed.routines.find((r) => r.id === routineId);
        if (fresh?.enabled === true) {
          const autoBtn = panelRef.current?.querySelector<HTMLElement>('[data-testid="routine-draft-open-automations"]');
          (autoBtn ?? panelRef.current)?.focus({ preventScroll: true });
          setActivationUnknown(false);
          setSaved(fresh);
          setTurnedOn(true);
          setRunsState(runsStateFromRow(fresh));
          setStatus({ text: t("routines.draft.turnedOn"), bad: false });
          p.onTurnedOn?.(fresh);
          return;
        }
        if (fresh !== undefined && fresh.enabled === false) {
          setActivationUnknown(false);
          setSaved(fresh);
          setTurnedOn(false);
          setRunsState(runsStateFromRow(fresh));
          setStatus({ text: t("routines.draft.turnOnStillOff"), bad: true });
          return;
        }
      }
    } catch {
      if (!stillCurrent(snap)) return;
    }
    setActivationUnknown(true);
    setTurnedOn(false);
    setStatus({ text: t("routines.draft.turnOnUnknown"), bad: true });
  };

  const turnOn = async () => {
    if (!canTurnOn || !saved) return;
    if (!ownerRef.current) {
      setStatus({ text: t("routines.err.ownerOnly"), bad: true });
      return;
    }
    const snap = captureScope();
    const routineId = saved.id;
    setStatus(null);
    setBusy("resume");
    try {
      const res = await p.actions.routineResume(snap.shop, routineId);
      if (!stillCurrent(snap)) return;
      // Move focus to the stable Open in Automations button before unmounting Turn it on so focus never drops to document.body.
      const autoBtn = panelRef.current?.querySelector<HTMLElement>('[data-testid="routine-draft-open-automations"]');
      (autoBtn ?? panelRef.current)?.focus({ preventScroll: true });
      setActivationUnknown(false);
      setSaved(res.routine);
      setTurnedOn(true);
      setRunsState(runsStateFromRow(res.routine));
      setStatus({ text: t("routines.draft.turnedOn"), bad: false });
      p.onTurnedOn?.(res.routine);
    } catch (e) {
      if (!stillCurrent(snap)) return;
      const why = unavailable(e);
      const code = why.kind === "unavailable" ? why.code : "unknown";
      const message = why.kind === "unavailable" ? why.message : "";
      if (UNKNOWN_TRANSPORT.has(code)) {
        // Immediately drop the inactive guarantee so the panel never claims "Nothing runs until you turn it on." while
        // reconciling an activation whose response was lost.
        setActivationUnknown(true);
        await reconcileActivation(snap, routineId);
      } else {
        const text =
          code === "member_off"
            ? t("routines.err.memberOff")
            : code === "owner_only"
              ? message || t("routines.err.ownerOnly")
              : refusalText(code, message) || t("rt.change.refused");
        setStatus({ text, bad: true });
      }
    } finally {
      if (mountedRef.current && genRef.current === snap.gen) setBusy(null);
    }
  };

  const checkActivationStatus = async () => {
    if (!saved || busy !== null) return;
    const snap = captureScope();
    setBusy("status");
    try {
      await reconcileActivation(snap, saved.id);
    } finally {
      if (mountedRef.current && genRef.current === snap.gen) setBusy(null);
    }
  };

  const checkRuns = async () => {
    if (!saved || busy !== null) return;
    const snap = captureScope();
    setBusy("runs");
    try {
      const listed = await p.actions.routineList({ fresh: true });
      if (!stillCurrent(snap)) return;
      const found = listed.routines.find((r) => r.id === saved.id);
      setRunsState(runsStateFromRow(found));
    } catch {
      if (!stillCurrent(snap)) return;
      setRunsState({ kind: "failed" });
    } finally {
      if (mountedRef.current && genRef.current === snap.gen) setBusy(null);
    }
  };

  const close = () => {
    if (busy !== null) return;
    p.onClose();
  };

  // Reflect the routine's actual effective authority: if a saved draft carries a separately granted night-reply allowance,
  // say so honestly instead of promising it asks on every reply.
  const effectiveAsksFirst = saved?.asksFirst ?? preview.asksFirst;
  const asksSummary = saved?.nightReplies
    ? t("routines.night.isOn", { from: saved.nightReplies.from, to: saved.nightReplies.to })
    : effectiveAsksFirst
      ? t("routines.draft.previewAsksYes")
      : t("routines.draft.previewAsksNo");
  const automationKey = saved ? (saved.member ? `${saved.member}:${saved.id}` : null) : null;

  return (
    <div
      ref={panelRef}
      tabIndex={-1}
      className="jobfix brain rdraft"
      role="region"
      aria-label={t("routines.draft.title")}
      data-testid="job-again-panel"
      onFocusCapture={() => p.onFocusWithinChange?.(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) p.onFocusWithinChange?.(false);
      }}
      onKeyDown={formKeys(busy === null ? close : undefined)}
    >
      <div className="rdraft-head">
        <span className="strong">{t("routines.draft.title")}</span>
        <Tag tone={turnedOn ? "ok" : activationUnknown ? "wait" : undefined} testId="routine-draft-stage-tag">
          {turnedOn ? t("routines.draft.turnedOn") : activationUnknown ? t("routines.draft.tagUnknown") : t("routines.draft.tag")}
        </Tag>
      </div>

      {partialLine && (
        <p className="hint rdraft-partly" data-testid="routine-draft-partly">
          {partialLine}
        </p>
      )}

      <form
        className="box rform"
        aria-label={t("routines.draft.title")}
        data-testid="routine-form"
        onSubmit={(e) => {
          e.preventDefault();
          void saveDraft();
        }}
      >
        <div className="field">
          <label htmlFor="routine-draft-name">{t("routines.form.does")}</label>
          <input
            ref={nameRef}
            id="routine-draft-name"
            className="input"
            type="text"
            value={draft.name}
            placeholder={t("routines.form.doesHint")}
            autoFocus={!fieldsLocked}
            disabled={fieldsLocked}
            onChange={(e) => setName(e.target.value)}
            data-testid="routine-draft-name"
          />
        </div>

        <div className="field">
          <label htmlFor="routine-draft-kind">{t("routines.form.kind")}</label>
          <select
            id="routine-draft-kind"
            className="input"
            value={draft.action}
            disabled={fieldsLocked}
            onChange={(e) => setAction(e.target.value as RoutineDraft["action"])}
            data-testid="routine-kind"
          >
            {FORM_ACTIONS.map((a) => (
              <option key={a} value={a}>
                {t(`routines.kind.${a}`)}
              </option>
            ))}
          </select>
          {preview.asksFirst && (
            <p className="help" data-testid="routine-asks">
              <span className="tag">{t("routines.asksFirst")}</span> {t("routines.form.asks")}
            </p>
          )}
        </div>

        <div className="field">
          <label htmlFor="routine-draft-member">{t("routines.draft.member")}</label>
          <select
            ref={memberRef}
            id="routine-draft-member"
            className="input"
            value={draft.member}
            disabled={fieldsLocked}
            aria-invalid={memberError ? true : undefined}
            aria-describedby={memberError ? "routine-draft-member-error" : undefined}
            onChange={(e) => setMember(e.target.value)}
            data-testid="routine-draft-member"
          >
            <option value="">{t("routines.draft.memberPick")}</option>
            {choices.map((m) => (
              <option key={m} value={m}>
                {routineMemberName(m, p.memberNames) ?? m}
              </option>
            ))}
          </select>
          {memberError && (
            <p id="routine-draft-member-error" className="msg err" data-testid="routine-draft-member-error">
              {memberError}
            </p>
          )}
        </div>

        <div className="field">
          <label htmlFor="routine-draft-when">{t("routines.form.when")}</label>
          <select
            id="routine-draft-when"
            className="input"
            value={draft.when}
            disabled={fieldsLocked}
            onChange={(e) => setTiming({ when: e.target.value as RoutineDraft["when"] })}
            data-testid="routine-when"
          >
            {FORM_WHENS.map((w) => (
              <option key={w} value={w}>
                {t(`routines.when.${w}`)}
              </option>
            ))}
          </select>
        </div>

        {draft.when === "weekly" && (
          <fieldset className="field days" data-testid="routine-days">
            <legend>{t("routines.form.days")}</legend>
            <div className="chips">
              {WEEK.map((d) => (
                <label key={d} className={draft.weekdays.includes(d) ? "daychip on" : "daychip"}>
                  <input
                    type="checkbox"
                    value={d}
                    checked={draft.weekdays.includes(d)}
                    disabled={fieldsLocked}
                    onChange={() => toggleWeekday(d)}
                  />
                  {dayName(d)}
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {draft.when === "monthly" && (
          <div className="field">
            <label htmlFor="routine-draft-day">{t("routines.form.day")}</label>
            <select
              id="routine-draft-day"
              className="input"
              value={draft.day}
              disabled={fieldsLocked}
              onChange={(e) => setTiming({ day: e.target.value })}
              data-testid="routine-day"
            >
              {MONTH_DAYS.map((n) => (
                <option key={n} value={String(n)}>
                  {n}
                </option>
              ))}
              <option value="last">{t("routines.form.dayLast")}</option>
            </select>
          </div>
        )}

        {draft.when === "window" && (
          <div className="pair">
            <div className="field">
              <label htmlFor="routine-draft-from">{t("routines.form.from")}</label>
              <input
                id="routine-draft-from"
                className="input"
                type="time"
                value={draft.from}
                disabled={fieldsLocked}
                onChange={(e) => setTiming({ from: e.target.value })}
                data-testid="routine-from"
              />
            </div>
            <div className="field">
              <label htmlFor="routine-draft-to">{t("routines.form.to")}</label>
              <input
                id="routine-draft-to"
                className="input"
                type="time"
                value={draft.to}
                disabled={fieldsLocked}
                onChange={(e) => setTiming({ to: e.target.value })}
                data-testid="routine-to"
              />
            </div>
          </div>
        )}

        {draft.when === "stock" && (
          <div className="field">
            <label htmlFor="routine-draft-threshold">{t("routines.form.threshold")}</label>
            <input
              id="routine-draft-threshold"
              className="input"
              type="number"
              min="1"
              step="1"
              value={draft.threshold}
              disabled={fieldsLocked}
              onChange={(e) => setTiming({ threshold: e.target.value })}
              data-testid="routine-threshold"
            />
          </div>
        )}

        {timeOfDay && (
          <div className="field">
            <label htmlFor="routine-draft-at">{t("routines.form.at")}</label>
            <input
              id="routine-draft-at"
              className="input"
              type="time"
              value={draft.at}
              disabled={fieldsLocked}
              onChange={(e) => setTiming({ at: e.target.value })}
              data-testid="routine-at"
            />
          </div>
        )}

        <p className="help" data-testid="routine-draft-zone">
          {t("routines.draft.zone")}: {draft.timeZone}
        </p>

        <section className="rdraft-preview" aria-label={t("routines.draft.previewTitle")} data-testid="routine-draft-preview">
          <div className="strong small">{t("routines.draft.previewTitle")}</div>
          <dl className="rdraft-dl small">
            <dt>{t("routines.draft.previewWho")}</dt>
            <dd data-testid="routine-draft-preview-who">{preview.who ?? t("routines.draft.previewUnset")}</dd>
            <dt>{t("routines.draft.previewWhen")}</dt>
            <dd data-testid="routine-draft-preview-when">{preview.when || t("routines.problem.trigger")}</dd>
            <dt>{t("routines.draft.previewNext")}</dt>
            <dd data-testid="routine-draft-next-runs">
              {preview.state.kind === "ready" ? (
                <ol className="rdraft-runs">
                  {preview.state.runs.map((r) => (
                    <li key={r.atMs} data-testid="routine-draft-next-run">
                      {r.text}
                    </li>
                  ))}
                </ol>
              ) : preview.state.kind === "paused_team" ? (
                <span data-testid="routine-draft-state-paused">{t("routines.pausedWithEveryone")}</span>
              ) : preview.state.kind === "stock_wait" ? (
                <span data-testid="routine-draft-state-stock">{t("routines.draft.stockWait")}</span>
              ) : preview.state.kind === "member_paused" ? (
                <span data-testid="routine-draft-state-member-paused">
                  {t("routines.draft.memberPaused", { member: preview.state.who ?? "" })}
                </span>
              ) : preview.state.kind === "invalid" ? (
                <span data-testid="routine-draft-state-invalid">{problemText(preview.state.reason)}</span>
              ) : (
                <span data-testid="routine-draft-state-member-off">{t("routines.draft.memberOff")}</span>
              )}
            </dd>
            <dt>{t("routines.draft.previewAsks")}</dt>
            <dd data-testid="routine-draft-preview-asks">{asksSummary}</dd>
          </dl>
          {!turnedOn && !activationUnknown && (
            <p className="hint" data-testid="routine-draft-promise">
              {preview.note}
            </p>
          )}
        </section>

        <div className="chips">
          {saved === null && (
            <Button
              kind="primary"
              type="submit"
              busy={busy === "save"}
              busyLabel={t("routines.draft.saving")}
              disabled={(busy !== null && busy !== "save") || (unknownSave !== null && saveCheck !== "ready")}
              testId="routine-draft-save"
            >
              {t("routines.draft.save")}
            </Button>
          )}
          {saved === null && unknownSave !== null && saveCheck === "failed" && (
            <Button
              kind="secondary"
              busy={busy === "reconcile"}
              disabled={busy !== null && busy !== "reconcile"}
              onClick={() => void checkPendingSave()}
              testId="routine-draft-check-again"
            >
              {t("routines.draft.checkAgain")}
            </Button>
          )}
          <Button kind="quiet" disabled={busy !== null} onClick={close} testId="routine-cancel">
            {t("routines.form.cancel")}
          </Button>
        </div>
      </form>

      {saved !== null && (
        <section
          className="box rdraft-confirm"
          aria-label={t("routines.draft.confirmTitle")}
          data-testid={turnedOn ? "routine-draft-active" : activationUnknown ? "routine-draft-unknown" : "routine-draft-confirm"}
        >
          {!turnedOn && !activationUnknown && (
            <>
              <p className="strong small">{t("routines.draft.confirmTitle")}</p>
              <div className="rdraft-checks">
                <Checkbox
                  checked={checks.who}
                  onChange={(checked) => setChecks((c) => ({ ...c, who: checked }))}
                  label={t("routines.draft.confirmWho", { who: preview.who ?? t("routines.draft.previewUnset") })}
                  disabled={busy !== null}
                  testId="routine-draft-check-who"
                />
                <Checkbox
                  checked={checks.when}
                  onChange={(checked) => setChecks((c) => ({ ...c, when: checked }))}
                  label={t("routines.draft.confirmWhen", { when: preview.when || draft.timeZone })}
                  disabled={busy !== null}
                  testId="routine-draft-check-when"
                />
                <Checkbox
                  checked={checks.asks}
                  onChange={(checked) => setChecks((c) => ({ ...c, asks: checked }))}
                  label={t("routines.draft.confirmAsks", { asks: asksSummary })}
                  disabled={busy !== null}
                  testId="routine-draft-check-asks"
                />
              </div>
            </>
          )}
          <div className="chips">
            {!turnedOn && !activationUnknown && (
              <Button
                kind="primary"
                busy={busy === "resume"}
                busyLabel={t("routines.draft.turningOn")}
                disabled={!canTurnOn}
                onClick={() => void turnOn()}
                testId="routine-draft-turn-on"
              >
                {t("routines.draft.turnOn")}
              </Button>
            )}
            {activationUnknown && (
              <Button
                kind="primary"
                busy={busy === "status"}
                disabled={busy !== null && busy !== "status"}
                onClick={() => void checkActivationStatus()}
                testId="routine-draft-check-status"
              >
                {t("routines.draft.checkStatus")}
              </Button>
            )}
            <Button
              kind={turnedOn ? "secondary" : "quiet"}
              onClick={() => p.onOpenAutomations(automationKey)}
              testId="routine-draft-open-automations"
            >
              {t("routines.draft.openAutomations")}
            </Button>
            {turnedOn && (
              <Button
                kind="quiet"
                disabled={busy !== null}
                onClick={() => void checkRuns()}
                testId="routine-draft-check-runs"
              >
                {t("routines.draft.checkRuns")}
              </Button>
            )}
          </div>
        </section>
      )}

      {saved !== null && runsState !== null && (
        <div className="rdraft-history small" data-testid="routine-draft-runs">
          {runsState.kind === "failed" ? (
            <p className="msg err" data-testid="routine-draft-runs-failed">
              {t("routines.draft.runsFailed")}
            </p>
          ) : runsState.runs.length === 0 ? (
            <p className="mut" data-testid="routine-draft-runs-empty">
              {t("routines.runs.empty")}
            </p>
          ) : (
            <ol className="runs-list" data-testid="routine-draft-runs-list">
              {runsState.runs.slice(0, RECENT_RUNS_LIMIT).map((run, index) => {
                const line = lastRunLine(run, draft.timeZone);
                return line ? (
                  <li key={`${run.at}:${run.job ?? index}`} className={line.bad ? "last bad" : "mut last"}>
                    {line.text}
                  </li>
                ) : null;
              })}
            </ol>
          )}
        </div>
      )}

      {/* Single polite live region kept mounted so status and error announcements are never duplicated or dropped. */}
      <p
        className={status?.bad ? "msg err" : "hint"}
        role="status"
        aria-live="polite"
        data-testid="routine-draft-status"
      >
        {status?.text ?? ""}
      </p>
    </div>
  );
}
