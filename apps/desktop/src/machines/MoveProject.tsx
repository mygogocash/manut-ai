// Move to another machine (item 108i, docs/multi-machine.md, part 10): from a project's menu on the Code page, the sheet lists what
// would go before anything moves, and then copies the project to a folder that does not exist yet on a machine the person chose.
//
// What the person reads is the plan the shell made and nothing the sheet adds: the branches picked (the current one always, its base
// by default), the changes not committed yet, the new files git does not ignore, the remote's address without any user or password,
// what was held back because the shared masker found a key in it (named, so the person can take the key out or leave the file out),
// and what was left out. Move sends exactly that list: both ends are bound to a digest of it, so a list that changed since is
// refused and the sheet says look again. This Mac's own yes is the press of Move; the machine asks for a passkey of its own.
// Nothing is deleted on either side, and the sheet says so; the old copy goes only through its own machine's Remove.
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { type MacRemote, type Machines, type MoveList } from "@manut/machine-client";
import "./machines.css";
import { fileSize } from "../chat/parts/mediaLines";
import { t } from "../i18n";
import { maskSecrets } from "../lib/secrets";
import { localMoves } from "../remote/localMoves";
import { THIS_MAC } from "./moveEnds";
import type { MachineMoves } from "../remote/moves";
import { closeMoveProject, useMoveProject } from "./chat";
import { useMachines } from "./client";
import { useRemoteView } from "./MachineChat";
import { type MoveTargetChoice, moveProject, moveTargets, readProject, whyKey } from "./moveRun";

export type MovePhase =
  | { at: "reading" }
  | { at: "ready"; list: MoveList }
  | { at: "moving"; done: number; total: number }
  | { at: "done"; name: string; machine: string }
  | { at: "stopped"; machine: string; why: string }
  | { at: "unreadable"; why: string };

/** A label and its control tied by an id, so a screen reader and a test both find the field by its label. */
function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="mcn-field">
      <label htmlFor={id}>{label}</label>
      {children(id)}
    </div>
  );
}

/** A paired machine's name for a sentence, or the word for an unnamed one. */
export const machineWord = (name: string): string => name.trim() || t("machines.unnamed");

export interface MoveViewProps {
  readonly phase: MovePhase;
  readonly picks: readonly string[] | null;
  readonly targets: readonly MoveTargetChoice[];
  readonly target: string;
  readonly folder: string;
  readonly confirm?: ReactNode;
  onPick(branch: string, on: boolean): void;
  onTarget(id: string): void;
  onFolder(text: string): void;
  onMove(): void;
  onCancel(): void;
  onClose(): void;
  onAgain(): void;
}

/** The sheet as a pure view of its state. The list is drawn whole, and Move is enabled only for this list, a machine and a folder. */
export function MoveProjectView(p: MoveViewProps) {
  const ready = p.phase.at === "ready" ? p.phase.list : null;
  const plan = ready?.plan;
  const name = plan?.name || "";
  const total = plan ? ready!.estimate : 0;
  const can = !!ready && !!p.target && p.folder.trim() !== "";
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (can) p.onMove();
  };
  const row = (text: string, key: string) => (
    <li key={key} data-testid="move-row">
      {text}
    </li>
  );
  return (
    <form className="mcn" role="dialog" aria-modal="true" aria-label={t("move.title", { name })} onSubmit={submit} data-testid="move-project">
      <h2>{t("move.title", { name })}</h2>
      <p className="help">{t("move.intro")}</p>
      {p.phase.at === "reading" && (
        <p role="status" data-testid="move-reading">
          {t("move.reading")}
        </p>
      )}
      {p.phase.at === "unreadable" && (
        <p className="mcs-note warn" role="alert" data-testid="move-unreadable">
          {t("move.why", { reason: t(whyKey(p.phase.why)) })}
        </p>
      )}
      {ready && plan && (
        <>
          <fieldset>
            <legend>{t("move.branches")}</legend>
            {ready.available.map((b) => {
              const picked = plan.branches.some((x) => x.name === b.name);
              return (
                <label key={b.name} className="mv-branch">
                  <input
                    type="checkbox"
                    checked={picked}
                    disabled={b.current}
                    onChange={(e) => p.onPick(b.name, e.target.checked)}
                    data-testid={`move-branch-${b.name}`}
                  />{" "}
                  {b.current ? t("move.branch.current", { name: b.name }) : b.base ? t("move.branch.base", { name: b.name }) : b.name}
                </label>
              );
            })}
          </fieldset>
          <ul className="mv-list" data-testid="move-list">
            <li>{t("move.patch", { n: String(plan.patch.files.length), size: fileSize(plan.patch.bytes) })}</li>
            <li>{t("move.files", { n: String(plan.files.length), size: fileSize(plan.files.reduce((n, f) => n + f.bytes, 0)) })}</li>
            <li data-testid="move-remote">{plan.remote ? t("move.remote", { address: maskSecrets(plan.remote) }) : t("move.noRemote")}</li>
            <li>{t("move.size", { size: fileSize(total) })}</li>
          </ul>
          {plan.held.length > 0 && (
            <div className="mcs-note warn" role="alert" data-testid="move-held">
              <p>{t("move.held")}</p>
              <ul>
                {plan.held.map((h, i) =>
                  row(t("move.held.row", { path: maskSecrets(h.path), where: t(h.in === "patch" ? "move.held.patch" : "move.held.file"), why: t(h.why === "key" ? "move.held.key" : "move.held.unread") }), `held-${i}`),
                )}
              </ul>
            </div>
          )}
          {plan.leftOut.length > 0 && (
            <div className="help" data-testid="move-left">
              <p>{t("move.left")}</p>
              <ul>{plan.leftOut.map((l, i) => row(t("move.left.row", { path: maskSecrets(l.path), why: t(`move.left.${l.why}` as const) }), `left-${i}`))}</ul>
            </div>
          )}
          <p className="help">{t("move.never")}</p>
          {plan.submodules && <p className="help">{t("move.submodules")}</p>}
          <fieldset>
            <Field label={t("move.target")}>
              {(id) =>
                p.targets.length === 0 ? (
                  <p id={id} className="help" data-testid="move-no-target">
                    {t("move.targetNone")}
                  </p>
                ) : (
                  <select id={id} className="input" value={p.target} onChange={(e) => p.onTarget(e.target.value)} data-testid="move-target">
                    <option value="">{t("move.targetChoose")}</option>
                    {p.targets.map((m) => (
                      <option key={m.id} value={m.id}>
                        {machineWord(m.name)}
                      </option>
                    ))}
                  </select>
                )
              }
            </Field>
            <Field label={t("move.folder")}>
              {(id) => <input id={id} className="input" value={p.folder} maxLength={1024} onChange={(e) => p.onFolder(e.target.value)} data-testid="move-folder" />}
            </Field>
            <p className="help">{t("move.folderHelp", { name })}</p>
          </fieldset>
          <p className="help">{t("move.touch")}</p>
        </>
      )}
      {p.phase.at === "moving" && (
        <p role="status" data-testid="move-progress">
          {t("move.moving", { done: fileSize(p.phase.done), total: fileSize(p.phase.total) })}
        </p>
      )}
      {p.phase.at === "done" && (
        <p className="mcs-note ok" role="status" data-testid="move-done">
          {t("move.done", { name: p.phase.name, machine: p.phase.machine })}
        </p>
      )}
      {p.phase.at === "stopped" && (
        <>
          <p className="mcs-note warn" role="alert" data-testid="move-stopped">
            {t("move.why", { reason: t(whyKey(p.phase.why)) })}
          </p>
          <p className="help">{t("move.stopped", { machine: p.phase.machine })}</p>
        </>
      )}
      {p.confirm}
      <div className="mcs-acts">
        {p.phase.at === "moving" ? (
          <button type="button" className="btn ghost" onClick={p.onCancel} data-testid="move-cancel">
            {t("move.cancel")}
          </button>
        ) : (
          <button type="button" className="btn ghost" onClick={p.onClose} data-testid="move-close">
            {t("move.close")}
          </button>
        )}
        {(p.phase.at === "stopped" || p.phase.at === "unreadable") && (
          <button type="button" className="btn" onClick={p.onAgain} data-testid="move-again">
            {t("move.again")}
          </button>
        )}
        {p.phase.at === "ready" && (
          <button type="submit" className="btn dark" disabled={!can} data-testid="move-start">
            {t("move.start")}
          </button>
        )}
      </div>
    </form>
  );
}

/** A closed passkey sheet on the machine the move goes to waits for the person's Confirm. */
function Confirm({ machines, host }: { machines: Machines; host: string }) {
  const remote = machines.entries.find((e) => e.id === host)?.remote;
  if (!remote) return null;
  return <ConfirmFor remote={remote} />;
}
function ConfirmFor({ remote }: { remote: MacRemote }) {
  const view = useRemoteView(remote);
  const confirm = view.phase === "paired" ? view.operation.confirm : null;
  return confirm ? (
    <button type="button" className="btn dark" onClick={confirm} data-testid="machine-op-confirm">
      {t("machines.chat.confirm")}
    </button>
  ) : null;
}

export function MoveProjectForm({ machines, folder, close, moves = localMoves() }: { machines: Machines | null; folder: string; close(): void; moves?: MachineMoves | null }) {
  const session = useRef(crypto.randomUUID());
  const [phase, setPhase] = useState<MovePhase>({ at: "reading" });
  const [picks, setPicks] = useState<string[] | null>(null);
  const [target, setTarget] = useState("");
  const [text, setText] = useState("");
  const [project, setProject] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(0);
  const running = useRef<AbortController | null>(null);
  const targets = moveTargets(machines);
  useEffect(() => {
    if (!moves) return;
    const mine = ++latest.current;
    setPhase({ at: "reading" });
    void readProject(moves, session.current, folder, picks ?? undefined).then((got) => {
      // A listing that was asked for before the person changed a pick is not the one on screen.
      if (mine !== latest.current) return;
      if (got.ok) {
        setProject(got.project);
        setPhase({ at: "ready", list: got.list });
      } else setPhase({ at: "unreadable", why: got.why });
    });
  }, [moves, folder, picks, attempt]);
  useEffect(() => {
    const own = session.current;
    return () => {
      // Closing the sheet stops a move that is running, lets go of what this Mac holds for it, and clears a passkey that waits.
      running.current?.abort();
      moves?.endSession(THIS_MAC, own);
      for (const e of machines?.entries ?? []) e.remote.clearOperation();
    };
  }, [moves, machines]);
  const move = async () => {
    if (phase.at !== "ready" || !moves || !machines || !project || !target || !text.trim()) return;
    // What was shown when Move was pressed is what goes: the list in the sheet, never a fresh one.
    const list = phase.list;
    const machine = machineWord(targets.find((m) => m.id === target)?.name ?? "");
    const controller = new AbortController();
    running.current = controller;
    setPhase({ at: "moving", done: 0, total: list.estimate });
    const result = await moveProject({ moves, session: session.current, machines, host: target, project, list, folder: text.trim(), signal: controller.signal, progress: (done, total) => setPhase({ at: "moving", done, total }) });
    running.current = null;
    setPhase(result.ok ? { at: "done", name: result.name, machine } : { at: "stopped", machine, why: result.why });
  };
  const pick = (branch: string, on: boolean) => {
    if (phase.at !== "ready") return;
    const now = phase.list.plan.branches.map((b) => b.name);
    setPicks(on ? [...new Set([...now, branch])] : now.filter((n) => n !== branch));
  };
  return (
    <MoveProjectView
      phase={moves ? phase : { at: "unreadable", why: "not_offered" }}
      picks={picks}
      targets={targets}
      target={target}
      folder={text}
      confirm={phase.at === "moving" && machines ? <Confirm machines={machines} host={target} /> : undefined}
      onPick={pick}
      onTarget={setTarget}
      onFolder={setText}
      onMove={() => void move()}
      onCancel={() => running.current?.abort()}
      onClose={close}
      onAgain={() => setAttempt((n) => n + 1)}
    />
  );
}

/** The dialog over whatever is showing while Move to another machine is open. Escape closes it, and closing stops a move that is running. */
export function MoveProjectSheet() {
  const open = useMoveProject();
  const machines = useMachines();
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) closeMoveProject();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [open]);
  if (!open) return null;
  return (
    <div className="mcn-back" data-testid="move-project-back">
      <MoveProjectForm key={open.folder} machines={machines} folder={open.folder} close={closeMoveProject} />
    </div>
  );
}
