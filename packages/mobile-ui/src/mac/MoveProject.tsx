// Browser/web Move Project panel for the Your Mac tab (item 108i, docs/multi-machine.md, part 10 and rule R12):
// lets a paired browser or phone client with Work permission on two paired machines inspect a project's full MovePlan
// (branches, uncommitted changes, new untracked files, credential-free remote, secret-held files, left-out files, and road
// size limit), explicitly confirm the copy, and stream chunks through `@manut/machine-client`'s `runMove` with both
// machines' passkeys bound to `moveDigest(plan)`. Nothing is ever deleted on either machine.
import { useEffect, useId, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import {
  type MachineProject,
  type Machines,
  type MacRemote,
  type MoveList,
  type MoveRoad,
  moveRoadOf,
  moveTotal,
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
  moveTargetChoices,
  moveWhyKey,
  readRemoteProject,
  type MoveStage,
  type MoveTargetChoice,
} from "./moveRun";

export type MovePhase =
  | { readonly at: "idle" }
  | { readonly at: "reading" }
  | { readonly at: "ready"; readonly project: string; readonly list: MoveList; readonly digest: string }
  | {
      readonly at: "moving";
      readonly stage: MoveStage;
      readonly done: number;
      readonly total: number;
      readonly targetId: string;
      readonly targetName: string;
    }
  | { readonly at: "done"; readonly name: string; readonly source: string; readonly target: string }
  | { readonly at: "stopped"; readonly target: string; readonly why: string }
  | { readonly at: "unreadable"; readonly why: string };

const H2: CSSProperties = { margin: 0, fontSize: 17, fontWeight: 600 };
// WebKit ignores `min-height` on native menulist selects; an explicit floor height keeps phone tap targets at least 44px.
const PICK: CSSProperties = { ...TAP, height: "max(44px, 2.75em)", maxWidth: "100%" };
const PRIMARY: CSSProperties = { ...TAP, minHeight: 48 };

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
  const plan = ready?.list.plan ?? null;
  const selectedTarget = p.targets.find((t) => t.id === p.target) ?? null;
  const limit = moveByteLimit(p.sourceRoad, selectedTarget?.road);
  const declaredBytes = ready !== null ? Math.max(ready.list.estimate, moveTotal(ready.list.plan, 0)) : 0;
  const overLimit = ready !== null && declaredBytes > limit;
  const folderOk = isSafeTargetFolder(p.folder);
  const canReview =
    ready !== null
    && p.sourceCanMove
    && selectedTarget !== null
    && folderOk
    && !overLimit;
  const busy = p.phase.at === "moving";

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!canReview) return;
    if (p.confirming) p.onConfirmMove();
    else p.onReview();
  };

  const maskedPlanName = plan ? maskSecrets(plan.name) : "";
  const newFilesBytes = plan ? plan.files.reduce((sum, f) => sum + f.bytes, 0) : 0;
  const pct = p.phase.at === "moving" && p.phase.total > 0 ? Math.min(100, Math.round((p.phase.done / p.phase.total) * 100)) : 0;

  return (
    <form className="machine-move-form" onSubmit={onSubmit} data-testid="move-project">
      {p.projects.length > 0 && (
        <Field label={w.project}>
          {(id) => (
            <select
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

      {p.phase.at === "reading" && (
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
            <div className="banner warn" role="alert" data-testid="move-source-unavailable">
              <span className="grow">
                {w.why(p.sourceOnline === false ? w.whyMap.noAnswer : w.whyMap.level)}
              </span>
            </div>
          )}

          <fieldset className="machine-move-group" disabled={busy || p.confirming}>
            <legend className="machine-move-legend">{w.branches}</legend>
            {ready.list.available.map((b) => {
              const picked = plan.branches.some((x) => x.name === b.name);
              const maskedBranch = maskSecrets(b.name);
              return (
                <label key={b.name} className="machine-move-branch">
                  <input
                    type="checkbox"
                    checked={picked}
                    disabled={b.current || busy || p.confirming}
                    onChange={(e) => p.onPick(b.name, e.target.checked)}
                    data-testid={`move-branch-${b.name}`}
                  />
                  <span>{b.current ? w.branchCurrent(maskedBranch) : b.base ? w.branchBase(maskedBranch) : maskedBranch}</span>
                </label>
              );
            })}
          </fieldset>

          <ul className="machine-move-list" data-testid="move-list">
            <li>{w.patch(plan.patch.files.length, formatMoveBytes(plan.patch.bytes))}</li>
            <li>{w.files(plan.files.length, formatMoveBytes(newFilesBytes))}</li>
            <li data-testid="move-remote">{plan.remote ? w.remote(maskSecrets(plan.remote)) : w.noRemote}</li>
            <li>{w.size(formatMoveBytes(ready.list.estimate))}</li>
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
            <div className="banner err" role="alert" data-testid="move-over-limit">
              <span className="grow">{w.overLimit(formatOverLimitBytes(declaredBytes, limit), formatMoveBytes(limit))}</span>
            </div>
          )}

          <fieldset className="machine-move-group" disabled={busy || p.confirming}>
            {p.targets.length === 0 ? (
              <div className="field">
                <span className="lab">{w.target}</span>
                <p className="hint machine-move-note" data-testid="move-no-target">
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
                  onChange={(e) => p.onFolder(e.target.value)}
                  data-testid="move-folder"
                />
              )}
            </Field>
            <p className="hint machine-move-note">{w.folderHelp(maskedPlanName)}</p>
          </fieldset>

          {!p.confirming && <p className="hint machine-move-note">{w.touch}</p>}

          {p.confirming && selectedTarget && (
            <section className="box machine-move-confirm" aria-label={w.confirmTitle} data-testid="move-confirm-box">
              <h3 className="machine-move-confirm-title">{w.confirmTitle}</h3>
              <p className="machine-move-note">
                {w.confirmBody(
                  maskedPlanName,
                  sourceLabel,
                  moveMachineLabel(selectedTarget.name, p.unnamed),
                  maskSecrets(p.folder.trim()),
                  plan.branches.length,
                  formatMoveBytes(ready.list.estimate),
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
          <p className="hint machine-move-note" role="status" data-testid="move-progress">
            {w.moving(formatMoveBytes(p.phase.done), formatMoveBytes(p.phase.total))}
          </p>
          <div
            className="machine-move-bar"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={p.phase.total}
            aria-valuenow={p.phase.done}
            aria-label={w.moving(formatMoveBytes(p.phase.done), formatMoveBytes(p.phase.total))}
            data-testid="move-progress-bar"
          >
            <span className="machine-move-bar-fill" style={{ width: `${pct}%` }} />
          </div>
          {p.passkeyPrompts && p.passkeyPrompts.length > 0 && (
            <div className="chips">
              {p.passkeyPrompts.map((prompt) => (
                <button
                  key={prompt.key}
                  type="button"
                  className="btn dark machine-move-primary"
                  style={PRIMARY}
                  onClick={prompt.confirm}
                  data-testid={`move-passkey-${prompt.key}`}
                >
                  {w.confirmPasskey(moveMachineLabel(prompt.machine, p.unnamed))}
                </button>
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
          <p className="hint machine-move-note">{w.stopped(moveMachineLabel(p.phase.target, p.unnamed))}</p>
        </div>
      )}

      <div className="chips">
        {p.phase.at === "ready" && !p.confirming && (
          <button
            type="submit"
            className="btn dark machine-move-primary"
            style={PRIMARY}
            disabled={!canReview}
            data-testid="move-start"
          >
            {w.review}
          </button>
        )}
        {p.phase.at === "moving" ? (
          <button type="button" className="btn" style={TAP} onClick={p.onCancel} data-testid="move-cancel">
            {w.cancel}
          </button>
        ) : (
          <button type="button" className="btn" style={TAP} onClick={p.onClose} data-testid="move-close">
            {w.close}
          </button>
        )}
        {(p.phase.at === "stopped" || p.phase.at === "unreadable") && (
          <button type="button" className="btn" style={TAP} onClick={p.onAgain} data-testid="move-again">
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
  const activeCallback = useRef(onActiveChange);
  activeCallback.current = onActiveChange;

  useEffect(() => {
    mounted.current = true;
    const switched = boundSource.current.remote !== remote || boundSource.current.machineId !== machineId;
    if (switched) {
      boundSource.current = { remote, machineId };
      lastProject.current = "";
      setOpen(false);
      setProject("");
      setPicks(null);
      setTarget("");
      setFolder("");
      setConfirming(false);
      setPhase({ at: "idle" });
    }
    return () => {
      mounted.current = false;
      latestRead.current += 1;
      // Aborting the controller triggers `moveBetweenMachines`'s abort listener, clearing only the active move's own `open`
      // operation (whether awaiting challenge, passkey prompt, or confirm retry) without touching unrelated operations.
      running.current?.abort();
      running.current = null;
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
  const currentOverLimit =
    phase.at === "ready"
    && (phase.list.estimate > currentLimit || moveTotal(phase.list.plan, 0) > currentLimit);

  // Drop confirmation if target vanishes, source loses capability, or road degrades below the plan size.
  useEffect(() => {
    if (confirming && (!selectedTarget || !sourceCanMove || currentOverLimit)) setConfirming(false);
  }, [confirming, selectedTarget, sourceCanMove, currentOverLimit]);

  // Read the selected project's MovePlan whenever the panel opens, project changes, branch picks change, or Look again runs.
  // This is strictly read-only (`move_list`), never starts a move, and never clobbers an in-flight transfer.
  useEffect(() => {
    if (!open || running.current !== null) return;
    if (!chosenProject) {
      latestRead.current += 1;
      lastProject.current = "";
      setConfirming(false);
      setPhase({ at: "unreadable", why: "no_project" });
      return;
    }
    if (lastProject.current !== "" && lastProject.current !== chosenProject) {
      lastProject.current = chosenProject;
      setConfirming(false);
      setFolder("");
      if (picks !== null) {
        // Drop stale branch selections belonging to the previous project before querying the newly active one.
        setPicks(null);
        return;
      }
    } else {
      lastProject.current = chosenProject;
    }
    const mine = ++latestRead.current;
    setConfirming(false);
    setPhase({ at: "reading" });
    void readRemoteProject(remote, chosenProject, picks ?? undefined).then((got) => {
      if (!mounted.current || mine !== latestRead.current || running.current !== null) return;
      if (got.ok) {
        setPhase({ at: "ready", project: got.project, list: got.list, digest: got.digest });
      } else {
        setPhase({ at: "unreadable", why: got.why });
      }
    });
  }, [open, remote, chosenProject, picks, attempt]);

  const words = m.move !== moveWords.en ? m.move : moveWordsFor(locale);
  const sourceName = moveMachineLabel(name, m.machine);

  // Stay completely hidden when closed unless source can move out and at least one other target can receive.
  if (!open && (!sourceCanMove || targets.length === 0)) return null;
  // If the source machine itself stopped being paired, close out.
  if (view.phase !== "paired") return null;

  const cancelMove = () => {
    running.current?.abort();
  };

  const closePanel = () => {
    latestRead.current += 1;
    cancelMove();
    running.current = null;
    lastProject.current = "";
    activeCallback.current?.(false);
    setConfirming(false);
    setPicks(null);
    setFolder("");
    setTarget("");
    setPhase({ at: "idle" });
    setOpen(false);
  };

  const startConfirmedMove = async () => {
    if (running.current !== null || phase.at !== "ready" || !confirming || !selectedTarget || !folder.trim()) return;
    const { list, digest, project: listedProject } = phase;
    const targetName = moveMachineLabel(selectedTarget.name, m.machine);
    const controller = new AbortController();
    running.current = controller;
    activeCallback.current?.(true);
    setConfirming(false);
    setPhase({ at: "moving", stage: "opening_target", done: 0, total: list.estimate, targetId: selectedTarget.id, targetName });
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
          setPhase((prev) => (prev.at === "moving" ? { ...prev, stage } : prev));
        }
      },
      progress: (done, total) => {
        if (mounted.current && running.current === controller) {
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
      setPhase({ at: "stopped", target: targetName, why: result.why });
    }
  };

  // Only surface a passkey retry button for the exact end whose `moveOpen` is currently in flight, never for an unrelated
  // operation started elsewhere on the page during chunk streaming.
  const passkeyPrompts: { key: string; machine: string; confirm: () => void }[] = [];
  if (phase.at === "moving") {
    if (phase.stage === "opening_target") {
      const targetRemote = machines.entries.find((e) => e.id === phase.targetId)?.remote;
      const targetConfirm = targetRemote?.view.phase === "paired" ? targetRemote.view.operation.confirm : null;
      if (targetConfirm) passkeyPrompts.push({ key: "target", machine: phase.targetName, confirm: targetConfirm });
    } else if (phase.stage === "opening_source") {
      const sourceConfirm = remote.view.phase === "paired" ? remote.view.operation.confirm : null;
      if (sourceConfirm) passkeyPrompts.push({ key: "source", machine: sourceName, confirm: sourceConfirm });
    }
  }

  return (
    <section className="box machine-move" style={OWNER_CARD} aria-label={words.title} data-testid="machine-move">
      <h2 style={H2}>{words.title}</h2>
      <p className="hint machine-move-note">{words.intro(sourceName)}</p>
      {!open ? (
        <div>
          <button
            type="button"
            className="btn"
            style={TAP}
            aria-expanded={false}
            onClick={() => setOpen(true)}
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
          phase={phase}
          targets={targets}
          target={target}
          folder={folder}
          confirming={confirming}
          passkeyPrompts={passkeyPrompts}
          onProject={(id) => {
            setProject(id);
            setPicks(null);
            setFolder("");
            setConfirming(false);
          }}
          onPick={(branch, on) => {
            if (phase.at !== "ready") return;
            const current = phase.list.plan.current;
            if (branch === current) return;
            const now = phase.list.plan.branches.map((b) => b.name);
            const next = on ? [...new Set([...now, branch])] : now.filter((n) => n !== branch || n === current);
            setConfirming(false);
            setPicks(next);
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
            setConfirming(false);
            setAttempt((n) => n + 1);
          }}
        />
      )}
    </section>
  );
}
