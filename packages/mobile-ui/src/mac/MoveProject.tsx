// Browser/web Move Project panel for the Your Mac tab (item 108i, docs/multi-machine.md, part 10 and rule R12):
// lets a paired browser or phone client with Work permission on two paired machines inspect a project's full MovePlan
// (branches, uncommitted changes, new untracked files, credential-free remote, secret-held files, left-out files, and road
// size limit), explicitly confirm the copy, and stream chunks through `@manut/machine-client`'s `runMove` with both
// machines' passkeys bound to `moveDigest(plan)`. Nothing is ever deleted on either machine.
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  type MachineProject,
  type Machines,
  type MacRemote,
  type MoveList,
  type MoveRoad,
  moveRoadOf,
} from "@manut/machine-client";
import { maskSecrets } from "@manut/mask-secrets";
import { OWNER_CARD, OWNER_TAP as TAP } from "@manut/ui-kit";
import { moveWords, moveWordsFor, type MacStrings, type MoveWords } from "../strings/mac";
import {
  canMoveFrom,
  formatMoveBytes,
  formatOverLimitBytes,
  isSafeTargetFolder,
  moveBetweenMachines,
  moveByteLimit,
  moveDeclaredBytes,
  moveTargetChoices,
  moveWhyKey,
  readRemoteProject,
  type MoveStage,
  type MoveTargetChoice,
} from "./moveRun";

export type MovePhase =
  | { readonly at: "idle" }
  | { readonly at: "reading" }
  | {
      readonly at: "ready";
      readonly project: string;
      readonly list: MoveList;
      readonly digest: string;
      /** True while branch picks are being re-read so the branches fieldset stays mounted without keeping the old plan reviewable. */
      readonly refreshing?: boolean;
      readonly pendingPicks?: readonly string[];
    }
  | {
      readonly at: "moving";
      readonly stage: MoveStage;
      readonly done: number;
      readonly total: number;
      readonly targetId: string;
      readonly targetName: string;
    }
  | { readonly at: "done"; readonly name: string; readonly source: string; readonly target: string }
  | { readonly at: "stopped"; readonly target: string; readonly why: string; readonly uncertain?: boolean }
  | { readonly at: "unreadable"; readonly why: string };

const H2: CSSProperties = { margin: 0, fontSize: "var(--fs-17)", fontWeight: 600, lineHeight: 1.5 };
// WebKit ignores `min-height` on native menulist selects; an explicit floor height keeps phone tap targets at least 44px.
const PICK: CSSProperties = { ...TAP, height: "max(44px, 2.75em)", maxWidth: "100%" };
const PRIMARY: CSSProperties = { ...TAP, minHeight: 48 };

function isDisabledControl(el: HTMLElement): boolean {
  return (
    (el instanceof HTMLButtonElement
      || el instanceof HTMLSelectElement
      || el instanceof HTMLInputElement
      || el instanceof HTMLTextAreaElement)
    && el.disabled
  );
}

function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children(id)}
    </div>
  );
}

/** Displays a paired machine's name safely, falling back to a generic label when unnamed. */
export function moveMachineLabel(name: string, fallback: string): string {
  const clean = maskSecrets(name.trim());
  return clean || fallback;
}

export interface MoveProjectViewProps {
  readonly words: MoveWords;
  readonly unnamed: string;
  readonly sourceName: string;
  readonly sourceRoad: MoveRoad;
  readonly sourceOnline?: boolean;
  readonly sourceCanMove: boolean;
  readonly projects: readonly MachineProject[];
  readonly project: string;
  readonly phase: MovePhase;
  readonly targets: readonly MoveTargetChoice[];
  readonly target: string;
  readonly folder: string;
  readonly confirming: boolean;
  readonly passkeyPrompts?: readonly { readonly key: string; readonly machine: string; readonly confirm: () => void }[];
  onProject(id: string): void;
  onPick(branch: string, on: boolean): void;
  onTarget(id: string): void;
  onFolder(text: string): void;
  onReview(): void;
  onBackFromConfirm(): void;
  onConfirmMove(): void;
  onCancel(): void;
  onClose(): void;
  onAgain(): void;
}

/** Pure presentational view of the Move Project workflow. Never starts a move until the explicit confirmation step is confirmed. */
export function MoveProjectView(p: MoveProjectViewProps) {
  const w = p.words;
  const sourceLabel = moveMachineLabel(p.sourceName, p.unnamed);
  const ready = p.phase.at === "ready" ? p.phase : null;
  const refreshing = ready?.refreshing === true;
  const plan = ready?.list.plan ?? null;
  const selectedTarget = p.targets.find((t) => t.id === p.target) ?? null;
  const limit = moveByteLimit(p.sourceRoad, selectedTarget?.road);
  const declaredBytes = ready !== null ? moveDeclaredBytes(ready.list) : 0;
  const declaredValid = ready !== null && Number.isFinite(declaredBytes);
  const overLimit = ready !== null && (!declaredValid || declaredBytes > limit);
  const folderOk = isSafeTargetFolder(p.folder);
  const folderInvalid = p.folder.length > 0 && !folderOk;
  const canReview =
    ready !== null
    && !refreshing
    && declaredValid
    && p.sourceCanMove
    && selectedTarget !== null
    && folderOk
    && !overLimit;
  const busy = p.phase.at === "moving";

  const folderHelpId = useId();
  const folderErrorId = useId();
  const overLimitId = useId();
  const sourceUnavailId = useId();
  const noTargetId = useId();
  const confirmTitleId = useId();
  const confirmBodyId = useId();

  const formRef = useRef<HTMLFormElement>(null);
  const projectSelectRef = useRef<HTMLSelectElement>(null);
  const confirmBoxRef = useRef<HTMLElement>(null);
  const reviewBtnRef = useRef<HTMLButtonElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const againBtnRef = useRef<HTMLButtonElement>(null);
  const passkeyBtnRef = useRef<HTMLButtonElement>(null);
  const firstPasskeyKey = p.passkeyPrompts?.[0]?.key ?? "";
  const prev = useRef<{ at: MovePhase["at"]; confirming: boolean; passkeyKey: string }>({
    at: p.phase.at,
    confirming: p.confirming,
    passkeyKey: firstPasskeyKey,
  });

  // Preserve keyboard focus whenever a phase or confirmation transition unmounts or disables the focused control,
  // while never stealing focus from an active control outside this panel.
  useLayoutEffect(() => {
    const before = prev.current;
    prev.current = { at: p.phase.at, confirming: p.confirming, passkeyKey: firstPasskeyKey };
    const enteredConfirm = !before.confirming && p.confirming;
    const leftConfirm = before.confirming && !p.confirming;
    const phaseChanged = before.at !== p.phase.at;
    const passkeyChanged = before.passkeyKey !== firstPasskeyKey;
    if (!enteredConfirm && !leftConfirm && !phaseChanged && !passkeyChanged) return;

    const active = document.activeElement;
    const insidePanel = Boolean(active && (formRef.current?.contains(active) || active === formRef.current?.parentElement));
    if (active && active !== document.body && !insidePanel) return;

    const focusFirst = (...candidates: Array<HTMLElement | null>) => {
      for (const el of candidates) {
        if (!el || isDisabledControl(el)) continue;
        el.focus();
        return;
      }
      formRef.current?.focus();
    };

    if (enteredConfirm) {
      focusFirst(confirmBoxRef.current, closeBtnRef.current);
      return;
    }
    if (p.phase.at === "moving") {
      if (firstPasskeyKey) {
        focusFirst(passkeyBtnRef.current, cancelBtnRef.current);
      } else if (phaseChanged || passkeyChanged) {
        focusFirst(cancelBtnRef.current);
      }
      return;
    }
    if (p.phase.at === "done") {
      focusFirst(closeBtnRef.current);
      return;
    }
    if (p.phase.at === "stopped" || p.phase.at === "unreadable") {
      focusFirst(againBtnRef.current, closeBtnRef.current);
      return;
    }
    if (p.phase.at === "reading") {
      if (before.at === "stopped" || before.at === "unreadable" || leftConfirm || !active || active === document.body) {
        focusFirst(closeBtnRef.current, projectSelectRef.current);
      }
      return;
    }
    if (leftConfirm && p.phase.at === "ready") {
      focusFirst(reviewBtnRef.current, projectSelectRef.current, closeBtnRef.current);
    }
  }, [p.phase.at, p.confirming, firstPasskeyKey]);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!canReview) return;
    if (p.confirming) p.onConfirmMove();
    else p.onReview();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    if (p.confirming) {
      e.preventDefault();
      p.onBackFromConfirm();
    } else if (p.phase.at !== "moving") {
      e.preventDefault();
      p.onClose();
    }
  };

  const maskedPlanName = plan ? maskSecrets(plan.name) : "";
  const activeBranches = ready?.pendingPicks ?? plan?.branches.map((b) => b.name) ?? [];
  const newFilesBytes = plan ? plan.files.reduce((sum, f) => sum + f.bytes, 0) : 0;
  const pct = p.phase.at === "moving" && p.phase.total > 0 ? Math.min(100, Math.round((p.phase.done / p.phase.total) * 100)) : 0;

  // Announce stage changes and 25% streaming milestones in a single polite live region rather than every 2 MiB chunk.
  const progressStatus = (() => {
    if (p.phase.at !== "moving") return null;
    if (p.phase.stage === "opening_target") return w.stageOpeningTarget(moveMachineLabel(p.phase.targetName, p.unnamed));
    if (p.phase.stage === "opening_source") return w.stageOpeningSource(sourceLabel);
    if (p.phase.stage === "finishing") return w.stageStreaming(100);
    const milestone = Math.min(100, Math.floor(pct / 25) * 25);
    return w.stageStreaming(milestone);
  })();

  const disabledReasonIds = [
    !p.sourceCanMove ? sourceUnavailId : null,
    overLimit && !refreshing ? overLimitId : null,
    p.targets.length === 0 ? noTargetId : null,
    folderInvalid ? folderErrorId : null,
  ]
    .filter((id): id is string => id !== null)
    .join(" ");

  return (
    <form
      ref={formRef}
      tabIndex={-1}
      style={{ outline: "none" }}
      className="machine-move-form"
      onSubmit={onSubmit}
      onKeyDown={onKeyDown}
      data-testid="move-project"
    >
      {p.projects.length > 0 && (
        <Field label={w.project}>
          {(id) => (
            <select
              ref={projectSelectRef}
              id={id}
              className="input machine-move-select"
              style={PICK}
              value={p.project}
              disabled={busy || p.confirming}
              onChange={(e) => p.onProject(e.target.value)}
              data-testid="move-project-select"
            >
              {p.project === "" && (
                <option value="" disabled>
                  {w.projectChoose}
                </option>
              )}
              {p.projects.map((proj) => (
                <option key={proj.id} value={proj.id}>
                  {maskSecrets(proj.name)}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}

      {(p.phase.at === "reading" || refreshing) && (
        <p className="hint" role="status" data-testid="move-reading">
          {w.reading}
        </p>
      )}

      {p.phase.at === "unreadable" && (
        <div className="banner warn" role="alert" data-testid="move-unreadable">
          <span className="grow">{w.why(w.whyMap[moveWhyKey(p.phase.why)])}</span>
        </div>
      )}

      {ready && plan && (
        <>
          {!p.sourceCanMove && (
            <div id={sourceUnavailId} className="banner warn" role="alert" data-testid="move-source-unavailable">
              <span className="grow">
                {w.why(p.sourceOnline === false ? w.whyMap.noAnswer : w.whyMap.level)}
              </span>
            </div>
          )}

          <fieldset className="machine-move-group" disabled={busy || p.confirming}>
            <legend className="machine-move-legend">{w.branches}</legend>
            {ready.list.available.map((b, idx) => {
              const picked = activeBranches.includes(b.name);
              const maskedBranch = maskSecrets(b.name);
              return (
                <label key={b.name} className="machine-move-branch">
                  <input
                    type="checkbox"
                    checked={picked}
                    disabled={b.current || busy || p.confirming}
                    onChange={(e) => p.onPick(b.name, e.target.checked)}
                    data-testid={`move-branch-${idx}`}
                  />
                  <span>{b.current ? w.branchCurrent(maskedBranch) : b.base ? w.branchBase(maskedBranch) : maskedBranch}</span>
                </label>
              );
            })}
          </fieldset>

          {!refreshing && (
            <>
              <ul className="machine-move-list" data-testid="move-list">
                <li>{w.patch(plan.patch.files.length, formatMoveBytes(plan.patch.bytes))}</li>
                <li>{w.files(plan.files.length, formatMoveBytes(newFilesBytes))}</li>
                <li data-testid="move-remote">{plan.remote ? w.remote(maskSecrets(plan.remote)) : w.noRemote}</li>
                {declaredValid && <li data-testid="move-size">{w.size(formatMoveBytes(declaredBytes))}</li>}
                <li data-testid="move-limit">{w.relayLimit(formatMoveBytes(limit))}</li>
              </ul>

              {plan.held.length > 0 && (
                <div className="banner warn machine-move-callout" role="alert" data-testid="move-held">
                  <p className="machine-move-callout-head">{w.held}</p>
                  <ul className="machine-move-sublist">
                    {plan.held.map((h, i) => (
                      <li key={`held-${i}`} data-testid="move-row">
                        {w.heldRow(
                          maskSecrets(h.path),
                          h.in === "patch" ? w.heldPatch : w.heldFile,
                          h.why === "key" ? w.heldKey : w.heldUnread,
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {plan.leftOut.length > 0 && (
                <div className="machine-move-callout" data-testid="move-left">
                  <p className="hint machine-move-callout-head">{w.left}</p>
                  <ul className="machine-move-sublist">
                    {plan.leftOut.map((l, i) => (
                      <li key={`left-${i}`} data-testid="move-row">
                        {w.leftRow(maskSecrets(l.path), w.leftWhy[l.why])}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <p className="hint machine-move-note">{w.never}</p>
              {plan.submodules && <p className="hint machine-move-note">{w.submodules}</p>}

              {overLimit && (
                <div id={overLimitId} className="banner err" role="alert" data-testid="move-over-limit">
                  <span className="grow">
                    {declaredValid
                      ? w.overLimit(formatOverLimitBytes(declaredBytes, limit), formatMoveBytes(limit))
                      : w.why(w.whyMap.hash)}
                  </span>
                </div>
              )}
            </>
          )}

          <fieldset className="machine-move-group" disabled={busy || p.confirming}>
            {p.targets.length === 0 ? (
              <div className="field">
                <span className="lab">{w.target}</span>
                <p id={noTargetId} className="hint machine-move-note" data-testid="move-no-target">
                  {w.targetNone}
                </p>
              </div>
            ) : (
              <Field label={w.target}>
                {(id) => (
                  <select
                    id={id}
                    className="input machine-move-select"
                    style={PICK}
                    value={selectedTarget?.id ?? ""}
                    onChange={(e) => p.onTarget(e.target.value)}
                    data-testid="move-target"
                  >
                    <option value="">{w.targetChoose}</option>
                    {p.targets.map((m) => (
                      <option key={m.id} value={m.id}>
                        {moveMachineLabel(m.name, p.unnamed)}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
            <Field label={w.folder}>
              {(id) => (
                <input
                  id={id}
                  className="input machine-move-input"
                  value={p.folder}
                  maxLength={1024}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  aria-invalid={folderInvalid || undefined}
                  aria-describedby={folderInvalid ? `${folderErrorId} ${folderHelpId}` : folderHelpId}
                  onChange={(e) => p.onFolder(e.target.value)}
                  data-testid="move-folder"
                />
              )}
            </Field>
            {folderInvalid && (
              <p id={folderErrorId} className="help err machine-move-note" role="alert" data-testid="move-folder-error">
                {w.folderInvalid}
              </p>
            )}
            <p id={folderHelpId} className="hint machine-move-note">
              {w.folderHelp(maskedPlanName)}
            </p>
          </fieldset>

          {!p.confirming && <p className="hint machine-move-note">{w.touch}</p>}

          {p.confirming && !refreshing && selectedTarget && declaredValid && (
            <section
              ref={confirmBoxRef}
              tabIndex={-1}
              className="box machine-move-confirm"
              style={{ outline: "none" }}
              aria-labelledby={confirmTitleId}
              aria-describedby={confirmBodyId}
              data-testid="move-confirm-box"
            >
              <h3 id={confirmTitleId} className="machine-move-confirm-title">
                {w.confirmTitle}
              </h3>
              <p id={confirmBodyId} className="machine-move-note">
                {w.confirmBody(
                  maskedPlanName,
                  sourceLabel,
                  moveMachineLabel(selectedTarget.name, p.unnamed),
                  maskSecrets(p.folder.trim()),
                  plan.branches.length,
                  formatMoveBytes(declaredBytes),
                )}
              </p>
              <p className="hint mono machine-move-note" data-testid="move-confirm-digest">
                {w.confirmDigest(ready.digest.slice(0, 12))}
              </p>
              <p className="hint machine-move-note">{w.touch}</p>
              <div className="chips">
                <button
                  type="submit"
                  className="btn dark machine-move-primary"
                  style={PRIMARY}
                  disabled={!canReview}
                  aria-describedby={!canReview && disabledReasonIds ? disabledReasonIds : undefined}
                  data-testid="move-confirm"
                >
                  {w.confirmMove}
                </button>
                <button
                  type="button"
                  className="btn"
                  style={TAP}
                  onClick={p.onBackFromConfirm}
                  data-testid="move-back"
                >
                  {w.confirmBack}
                </button>
              </div>
            </section>
          )}
        </>
      )}

      {p.phase.at === "moving" && (
        <div className="machine-move-progress-box">
          {progressStatus && (
            <p className="hint machine-move-note" role="status" data-testid="move-stage-status">
              {progressStatus}
            </p>
          )}
          <p className="hint machine-move-note" data-testid="move-progress">
            {w.moving(formatMoveBytes(p.phase.done), formatMoveBytes(p.phase.total))}
          </p>
          <div
            className="machine-move-bar"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={p.phase.total}
            aria-valuenow={p.phase.done}
            aria-valuetext={w.moving(formatMoveBytes(p.phase.done), formatMoveBytes(p.phase.total))}
            aria-label={w.moving(formatMoveBytes(p.phase.done), formatMoveBytes(p.phase.total))}
            data-testid="move-progress-bar"
          >
            <span className="machine-move-bar-fill" style={{ width: `${pct}%` }} />
          </div>
          {p.passkeyPrompts && p.passkeyPrompts.length > 0 && (
            <div className="machine-move-passkey">
              {p.passkeyPrompts.map((prompt, idx) => (
                <div key={prompt.key} className="machine-move-passkey-row">
                  <div className="banner warn" role="alert" data-testid="move-passkey-notice">
                    <span className="grow">{w.passkeyWaiting(moveMachineLabel(prompt.machine, p.unnamed))}</span>
                  </div>
                  <div className="chips">
                    <button
                      ref={idx === 0 ? passkeyBtnRef : undefined}
                      type="button"
                      className="btn dark machine-move-primary"
                      style={PRIMARY}
                      onClick={prompt.confirm}
                      data-testid={`move-passkey-${prompt.key}`}
                    >
                      {w.confirmPasskey(moveMachineLabel(prompt.machine, p.unnamed))}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {p.phase.at === "done" && (
        <div className="banner ok" role="status" data-testid="move-done">
          <span className="grow">
            {w.done(maskSecrets(p.phase.name), moveMachineLabel(p.phase.target, p.unnamed), moveMachineLabel(p.phase.source, p.unnamed))}
          </span>
        </div>
      )}

      {p.phase.at === "stopped" && (
        <div className="machine-move-stopped">
          <div className="banner warn" role="alert" data-testid="move-stopped">
            <span className="grow">{w.why(w.whyMap[moveWhyKey(p.phase.why)])}</span>
          </div>
          <p className="hint machine-move-note" data-testid="move-stopped-note">
            {p.phase.why === "no_answer" || p.phase.uncertain
              ? w.stoppedUncertain(moveMachineLabel(p.phase.target, p.unnamed))
              : w.stopped(moveMachineLabel(p.phase.target, p.unnamed))}
          </p>
        </div>
      )}

      <div className="chips">
        {p.phase.at === "ready" && !p.confirming && (
          <button
            ref={reviewBtnRef}
            type="submit"
            className="btn dark machine-move-primary"
            style={PRIMARY}
            disabled={!canReview}
            aria-describedby={!canReview && disabledReasonIds ? disabledReasonIds : undefined}
            data-testid="move-start"
          >
            {w.review}
          </button>
        )}
        {p.phase.at === "moving" ? (
          <button ref={cancelBtnRef} type="button" className="btn" style={TAP} onClick={p.onCancel} data-testid="move-cancel">
            {w.cancel}
          </button>
        ) : (
          <button ref={closeBtnRef} type="button" className="btn" style={TAP} onClick={p.onClose} data-testid="move-close">
            {w.close}
          </button>
        )}
        {(p.phase.at === "stopped" || p.phase.at === "unreadable") && (
          <button ref={againBtnRef} type="button" className="btn" style={TAP} onClick={p.onAgain} data-testid="move-again">
            {w.again}
          </button>
        )}
      </div>
    </form>
  );
}

/** Stateful Move Project card mounted on a paired machine's overview in `MacTab`.
 *  Remains hidden until the source machine holds Work (`move_list` + `move_out`), lists at least one project, and at least
 *  one other paired machine is online with `mayMove(r).in`. */
export function MachineMovePanel({
  m,
  locale,
  machines,
  machineId,
  remote,
  name,
  onActiveChange,
}: {
  m: MacStrings;
  locale?: string;
  machines: Machines;
  machineId: string;
  remote: MacRemote;
  name: string;
  onActiveChange?(active: boolean): void;
}) {
  const [, redraw] = useState(0);
  useEffect(() => machines.subscribe(() => redraw((n) => n + 1)), [machines]);

  const [open, setOpen] = useState(false);
  const [project, setProject] = useState("");
  const [picks, setPicks] = useState<string[] | null>(null);
  const [target, setTarget] = useState("");
  const [folder, setFolder] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [phase, setPhase] = useState<MovePhase>({ at: "idle" });
  const [attempt, setAttempt] = useState(0);

  const mounted = useRef(true);
  const latestRead = useRef(0);
  const running = useRef<AbortController | null>(null);
  const lastProject = useRef("");
  const boundSource = useRef<{ remote: MacRemote; machineId: string }>({ remote, machineId });
  const abortedByProps = useRef(false);
  const activeCallback = useRef(onActiveChange);
  activeCallback.current = onActiveChange;

  const cardRef = useRef<HTMLElement>(null);
  const openBtnRef = useRef<HTMLButtonElement>(null);
  const homeRef = useRef<HTMLElement | null>(null);
  const hadFocusRef = useRef(false);

  useLayoutEffect(() => {
    mounted.current = true;
    const switched = boundSource.current.remote !== remote || boundSource.current.machineId !== machineId;
    if (switched) {
      boundSource.current = { remote, machineId };
      lastProject.current = "";
      abortedByProps.current = false;
      setOpen(false);
      setProject("");
      setPicks(null);
      setTarget("");
      setFolder("");
      setConfirming(false);
      setPhase({ at: "idle" });
    } else if (abortedByProps.current) {
      // If `machines` prop identity changed while a transfer was in flight, exit `"moving"` cleanly rather than hanging.
      abortedByProps.current = false;
      setPhase((prev) =>
        prev.at === "moving"
          ? {
              at: "stopped",
              target: prev.targetName,
              why: "cancelled",
              ...(prev.stage === "finishing" ? { uncertain: true } : {}),
            }
          : prev,
      );
    }
    return () => {
      mounted.current = false;
      latestRead.current += 1;
      if (running.current !== null) {
        abortedByProps.current = true;
        // Aborting triggers `moveBetweenMachines`'s abort listener, clearing only this move's own `open` operation.
        running.current.abort();
        running.current = null;
      }
      activeCallback.current?.(false);
    };
  }, [machines, remote, machineId]);

  const view = remote.view;
  const projects = view.phase === "paired" ? view.projects : [];
  const sourceOnline = view.phase === "paired" && view.link === "live";
  const sourceCanMove = canMoveFrom(remote);
  const sourceRoad = moveRoadOf(remote);
  const targets = moveTargetChoices(machines, machineId);
  const chosenProject = projects.some((p) => p.id === project) ? project : (projects[0]?.id ?? "");
  const selectedTarget = targets.find((t) => t.id === target) ?? null;
  const currentLimit = moveByteLimit(sourceRoad, selectedTarget?.road);

  // Guard rendered state synchronously on source switches, project switches, target drops, and road downgrades so a stale
  // plan or confirmation is never interactive even for a single render frame.
  const sourceSwitched = boundSource.current.remote !== remote || boundSource.current.machineId !== machineId;
  const effectiveOpen = sourceSwitched ? false : open;
  const staleProject = phase.at === "ready" && phase.project !== chosenProject;
  const effectivePhase: MovePhase = sourceSwitched ? { at: "idle" } : staleProject ? { at: "reading" } : phase;
  const currentOverLimit = effectivePhase.at === "ready" && moveDeclaredBytes(effectivePhase.list) > currentLimit;
  const effectiveConfirming =
    !sourceSwitched
    && !staleProject
    && confirming
    && effectivePhase.at === "ready"
    && !effectivePhase.refreshing
    && selectedTarget !== null
    && sourceCanMove
    && !currentOverLimit;

  const shown = view.phase === "paired" && (effectiveOpen || (sourceCanMove && targets.length > 0));
  const prevOpen = useRef(effectiveOpen);
  const phaseAtRef = useRef<MovePhase["at"]>(effectivePhase.at);
  phaseAtRef.current = effectivePhase.at;

  // Only suppress `MacTab`'s `OperationNote` while this panel actively owns the source machine's `move_out` open prompt;
  // during `opening_target` and `streaming`, sibling panels keep their own passkey `Confirm` buttons and status notes visible.
  const ownsSourceNote = shown && effectiveOpen && effectivePhase.at === "moving" && effectivePhase.stage === "opening_source";
  useEffect(() => {
    activeCallback.current?.(ownsSourceNote);
  }, [ownsSourceNote]);

  // Recover focus on open/close and when the card hides (e.g., source unpairs or all targets disappear while focused).
  useLayoutEffect(() => {
    if (shown) {
      homeRef.current = cardRef.current?.parentElement ?? null;
      if (!prevOpen.current && effectiveOpen) {
        const first = cardRef.current?.querySelector<HTMLElement>(
          "select:not(:disabled), input:not(:disabled), button:not(:disabled)",
        );
        if (first) first.focus();
        else cardRef.current?.focus();
      } else if (prevOpen.current && !effectiveOpen) {
        const active = document.activeElement;
        if (!active || active === document.body || cardRef.current?.contains(active)) {
          if (openBtnRef.current && !openBtnRef.current.disabled) openBtnRef.current.focus();
          else cardRef.current?.focus();
        }
      }
      prevOpen.current = effectiveOpen;
      return;
    }
    prevOpen.current = effectiveOpen;
    if (!hadFocusRef.current) return;
    hadFocusRef.current = false;
    const parent = homeRef.current;
    const active = document.activeElement;
    if (!parent || (active && active !== document.body && active.isConnected)) return;
    const next = parent.querySelector<HTMLElement>(
      "button:not(:disabled), textarea:not(:disabled), input:not(:disabled), select:not(:disabled), a[href]",
    );
    if (next) next.focus();
    else {
      parent.tabIndex = -1;
      parent.focus();
    }
  }, [shown, effectiveOpen]);

  // Drop confirmation state if target vanishes, source loses capability, or road degrades below the plan size.
  useEffect(() => {
    if (confirming && (!selectedTarget || !sourceCanMove || currentOverLimit)) setConfirming(false);
  }, [confirming, selectedTarget, sourceCanMove, currentOverLimit]);

  // Read the selected project's MovePlan whenever the panel opens, project changes, branch picks change, or Look again runs.
  // This is strictly read-only (`move_list`), never starts a move, never clobbers an in-flight transfer, and never wipes a
  // terminal `done` or `stopped` banner when the source machine disconnects or reconnects in the background.
  useEffect(() => {
    if (!effectiveOpen || running.current !== null || phaseAtRef.current === "done" || phaseAtRef.current === "stopped") return;
    if (!chosenProject) {
      latestRead.current += 1;
      lastProject.current = "";
      setConfirming(false);
      setPhase({ at: "unreadable", why: sourceOnline ? "no_project" : "no_answer" });
      return;
    }
    if (lastProject.current !== "" && lastProject.current !== chosenProject) {
      lastProject.current = chosenProject;
      setConfirming(false);
      setFolder("");
      if (picks !== null) {
        // Invalidate the previous project's reviewed plan synchronously while clearing its stale branch selections.
        latestRead.current += 1;
        setPhase({ at: "reading" });
        setPicks(null);
        return;
      }
    } else {
      lastProject.current = chosenProject;
    }
    const mine = ++latestRead.current;
    setConfirming(false);
    setPhase((prev) =>
      prev.at === "ready" && prev.project === chosenProject
        ? { ...prev, refreshing: true, ...(picks ? { pendingPicks: picks } : {}) }
        : { at: "reading" },
    );
    void readRemoteProject(remote, chosenProject, picks ?? undefined).then((got) => {
      if (!mounted.current || mine !== latestRead.current || running.current !== null) return;
      if (got.ok) {
        setPhase({ at: "ready", project: got.project, list: got.list, digest: got.digest });
      } else {
        setPhase({ at: "unreadable", why: got.why });
      }
    });
  }, [effectiveOpen, remote, chosenProject, picks, attempt, sourceOnline]);

  const words = m.move !== moveWords.en ? m.move : moveWordsFor(locale);
  const sourceName = moveMachineLabel(name, m.machine);

  if (!shown) return null;

  const cancelMove = () => {
    const controller = running.current;
    if (!controller) return;
    running.current = null;
    controller.abort();
    activeCallback.current?.(false);
    cardRef.current?.focus();
    setPhase((prev) =>
      prev.at === "moving"
        ? {
            at: "stopped",
            target: prev.targetName,
            why: "cancelled",
            ...(prev.stage === "finishing" ? { uncertain: true } : {}),
          }
        : prev,
    );
  };

  const closePanel = () => {
    latestRead.current += 1;
    const controller = running.current;
    running.current = null;
    controller?.abort();
    lastProject.current = "";
    activeCallback.current?.(false);
    cardRef.current?.focus();
    setConfirming(false);
    setPicks(null);
    setFolder("");
    setTarget("");
    setPhase({ at: "idle" });
    setOpen(false);
  };

  const startConfirmedMove = async () => {
    if (
      running.current !== null
      || effectivePhase.at !== "ready"
      || effectivePhase.refreshing
      || !effectiveConfirming
      || !selectedTarget
      || !folder.trim()
    ) {
      return;
    }
    const { list, digest, project: listedProject } = effectivePhase;
    const declared = moveDeclaredBytes(list);
    if (!Number.isFinite(declared)) return;
    const targetName = moveMachineLabel(selectedTarget.name, m.machine);
    const controller = new AbortController();
    running.current = controller;
    cardRef.current?.focus();
    setConfirming(false);
    setPhase({ at: "moving", stage: "opening_target", done: 0, total: declared, targetId: selectedTarget.id, targetName });
    const result = await moveBetweenMachines({
      machines,
      sourceHost: machineId,
      targetHost: selectedTarget.id,
      project: listedProject,
      list,
      expectedDigest: digest,
      folder: folder.trim(),
      signal: controller.signal,
      onStage: (stage) => {
        if (mounted.current && running.current === controller) {
          activeCallback.current?.(stage === "opening_source");
          setPhase((prev) => (prev.at === "moving" ? { ...prev, stage } : prev));
        }
      },
      progress: (done, total) => {
        if (mounted.current && running.current === controller) {
          activeCallback.current?.(false);
          setPhase({ at: "moving", stage: "streaming", done, total, targetId: selectedTarget.id, targetName });
        }
      },
    });
    if (running.current !== controller) return;
    running.current = null;
    activeCallback.current?.(false);
    if (!mounted.current) return;
    if (result.ok) {
      setPhase({ at: "done", name: result.name, source: sourceName, target: targetName });
    } else {
      setPhase({
        at: "stopped",
        target: targetName,
        why: result.why,
        ...(result.uncertain ? { uncertain: true } : {}),
      });
    }
  };

  // Only surface a passkey retry button for the exact end whose `moveOpen` is currently in flight, never for an unrelated
  // operation started elsewhere on the page during chunk streaming.
  const passkeyPrompts: { key: string; machine: string; confirm: () => void }[] = [];
  if (effectivePhase.at === "moving") {
    if (effectivePhase.stage === "opening_target") {
      const targetRemote = machines.entries.find((e) => e.id === effectivePhase.targetId)?.remote;
      const targetConfirm = targetRemote?.view.phase === "paired" ? targetRemote.view.operation.confirm : null;
      if (targetConfirm) passkeyPrompts.push({ key: "target", machine: effectivePhase.targetName, confirm: targetConfirm });
    } else if (effectivePhase.stage === "opening_source") {
      const sourceConfirm = remote.view.phase === "paired" ? remote.view.operation.confirm : null;
      if (sourceConfirm) passkeyPrompts.push({ key: "source", machine: sourceName, confirm: sourceConfirm });
    }
  }

  return (
    <section
      ref={cardRef}
      tabIndex={-1}
      className="box machine-move"
      style={{ ...OWNER_CARD, outline: "none" }}
      aria-label={words.title}
      onFocus={() => {
        hadFocusRef.current = true;
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget) && e.relatedTarget) hadFocusRef.current = false;
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented || !effectiveOpen) return;
        if (effectiveConfirming) {
          e.preventDefault();
          setConfirming(false);
        } else if (effectivePhase.at !== "moving") {
          e.preventDefault();
          closePanel();
        }
      }}
      data-testid="machine-move"
    >
      <h2 style={H2}>{words.title}</h2>
      <p className="hint machine-move-note">{words.intro(sourceName)}</p>
      {!effectiveOpen ? (
        <div>
          <button
            ref={openBtnRef}
            type="button"
            className="btn"
            style={TAP}
            aria-expanded={false}
            onClick={() => {
              cardRef.current?.focus();
              setOpen(true);
            }}
            data-testid="machine-move-open"
          >
            {words.open}
          </button>
        </div>
      ) : (
        <MoveProjectView
          words={words}
          unnamed={m.machine}
          sourceName={sourceName}
          sourceRoad={sourceRoad}
          sourceOnline={sourceOnline}
          sourceCanMove={sourceCanMove}
          projects={projects}
          project={chosenProject}
          phase={effectivePhase}
          targets={targets}
          target={target}
          folder={folder}
          confirming={effectiveConfirming}
          passkeyPrompts={passkeyPrompts}
          onProject={(id) => {
            if (id === chosenProject) return;
            latestRead.current += 1;
            setProject(id);
            setPicks(null);
            setFolder("");
            setConfirming(false);
            setPhase({ at: "reading" });
          }}
          onPick={(branch, on) => {
            if (effectivePhase.at !== "ready") return;
            const current = effectivePhase.list.plan.current;
            if (branch === current) return;
            const now = effectivePhase.pendingPicks ?? effectivePhase.list.plan.branches.map((b) => b.name);
            const next = on ? [...new Set([...now, branch])] : now.filter((n) => n !== branch || n === current);
            latestRead.current += 1;
            setConfirming(false);
            setPicks(next);
            setPhase({ ...effectivePhase, refreshing: true, pendingPicks: next });
          }}
          onTarget={(id) => {
            setTarget(id);
            setConfirming(false);
          }}
          onFolder={(text) => {
            setFolder(text);
            setConfirming(false);
          }}
          onReview={() => setConfirming(true)}
          onBackFromConfirm={() => setConfirming(false)}
          onConfirmMove={() => void startConfirmedMove()}
          onCancel={cancelMove}
          onClose={closePanel}
          onAgain={() => {
            cardRef.current?.focus();
            setConfirming(false);
            setPhase({ at: "reading" });
            setAttempt((n) => n + 1);
          }}
        />
      )}
    </section>
  );
}
