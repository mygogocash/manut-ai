// The form that writes a workflow file (item 271), opened from Settings › Workflows. What it checks and writes is form.ts; this
// file only draws the fields. It is drawn from a given draft (`WorkflowFormView`) so a test can draw each state, and
// `WorkflowForm` holds the draft and does the saving.
//
// Saving writes one new file and nothing else: the card of the new workflow then asks the person to read its steps and allow it
// (item 91), as it would for a file written by hand. Item 271b: the same form edits a workflow already in the folder. An edit
// keeps the file's name and replaces its text only while the file is still what the card was drawn from; the new text has
// another digest, so the card asks the person to read the steps and allow it again.
import { useEffect, useRef, useState } from "react";
import { t, type Key } from "../i18n";
import type { AgentInfo } from "../sessions/agents";
import { checkDraft, draftOf, emptyDraft, saveChecked, saveEdit, settleSave, STEP_KINDS, touched, withDay, withLevel, withNewStep, withoutStep, withStep, type Checked, type Draft, type ScheduleKind, type StepKind } from "./form";
import { IF_MAX, STEPS_MAX, WAIT_MAX, type Workflow, type WorkflowFile } from "./file";
import { WORKFLOW_LEVELS } from "./level";
import { HOOK_EVENTS } from "./hooks";
import { getHost } from "../sessions/host";
import { getWorkflowsHost, type WriteWhy } from "./host";
import { getWorkflows } from "./runner";
import { dayName, fileWhyWords } from "./words";
import "./workflows.css";
import "./autoU7.css";

const KINDS: ScheduleKind[] = ["none", "daily", "weekly", "monthly"];

export interface WorkflowFormViewProps {
  draft: Draft;
  checked: Checked;
  agents: AgentInfo[] | null;
  /** why the last save did not write the file */
  failed: WriteWhy | null;
  busy: boolean;
  /** item 271b: the form edits a workflow already in the folder, under its own file name */
  editing?: boolean;
  /** item 271b: opens the shell's folder dialog; the form puts the folder picked in the project field */
  onPickFolder?: () => void;
  onDraft: (d: Draft) => void;
  onSave: () => void;
  onCancel: () => void;
}

/** The agents a workflow may name: installed and not turned off. */
const usable = (agents: AgentInfo[] | null): AgentInfo[] => (agents ?? []).filter((a) => !a.off && a.path !== null);

export function WorkflowFormView(p: WorkflowFormViewProps) {
  const d = p.draft;
  const agents = usable(p.agents);
  const set = (patch: Partial<Draft>) => p.onDraft({ ...d, ...patch });
  // a fresh form says nothing; once the person typed, the reader's first reason shows until the file would be a workflow
  const reason = !p.checked.ok && touched(d) ? fileWhyWords(p.checked.why, p.checked.detail) : null;
  return (
    <form
      className="st-grp wf-form"
      data-testid="workflow-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (p.checked.ok && !p.busy) p.onSave();
      }}
    >
      <div className="wf-name">{t(p.editing ? "wfform.title.edit" : "wfform.title")}</div>
      <p className="st-note">{t(p.editing ? "wfform.hint.edit" : "wfform.hint")}</p>
      {/* the draft cannot change while a save or the folder dialog is pending, so what is saved is what the person sees */}
      <fieldset className="wf-lock" disabled={p.busy} data-testid="wfform-fields">
      <label className="wf-f">
        <span>{t("wfform.name")}</span>
        <input type="text" className="dev-in" value={d.name} onChange={(e) => set({ name: e.target.value })} autoComplete="off" data-testid="wfform-name" />
      </label>
      <label className="wf-f">
        <span>{t("wfform.project")}</span>
        <span className="wf-pick">
          <input type="text" className="dev-in mono" value={d.project} placeholder={t("wfform.project.ph")} onChange={(e) => set({ project: e.target.value })} autoComplete="off" spellCheck={false} data-testid="wfform-project" />
          {p.onPickFolder && (
            <button type="button" className="st-btn" onClick={p.onPickFolder} disabled={p.busy} data-testid="wfform-project-pick">
              {t("wfform.project.pick")}
            </button>
          )}
        </span>
      </label>
      <label className="wf-f">
        <span>{t("wfform.agent")}</span>
        {agents.length > 0 ? (
          <select className="dev-in" value={d.agent} onChange={(e) => set({ agent: e.target.value })} data-testid="wfform-agent">
            <option value="">{t("wfform.agent.pick")}</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
            {/* a workflow may name an agent that is no longer offered; the select shows it, so Save keeps what the person sees */}
            {d.agent !== "" && !agents.some((a) => a.id === d.agent) && <option value={d.agent}>{t("wfform.agent.gone", { id: d.agent })}</option>}
          </select>
        ) : (
          // the agent list has not come, or nothing is installed: the id may still be typed, and the reader checks it
          <input type="text" className="dev-in mono" value={d.agent} onChange={(e) => set({ agent: e.target.value })} autoComplete="off" spellCheck={false} data-testid="wfform-agent" />
        )}
      </label>
      <fieldset className="wf-f wf-steps">
        <legend>{t("wfform.steps")}</legend>
        {d.steps.map((s, i) => (
          <div className="wf-step wf-step-kind" key={i} data-kind={s.kind}>
            {/* the first step is the lane's first message, so it has no other kind to choose */}
            <select className="dev-in" value={s.kind} disabled={i === 0} aria-label={t("wfform.step.kind", { n: i + 1 })} onChange={(e) => p.onDraft(withStep(d, i, { kind: e.target.value as StepKind }))} data-testid={`wfform-step-kind-${i}`}>
              {STEP_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`wfform.kind.${k}` as Key)}
                </option>
              ))}
            </select>
            {(s.kind === "say" || s.kind === "ask") && (
              <textarea className="dev-in" rows={2} value={s.text} aria-label={t(s.kind === "ask" ? "wfform.step.ask" : "wfform.step", { n: i + 1 })} onChange={(e) => p.onDraft(withStep(d, i, { text: e.target.value }))} data-testid={`wfform-step-${i}`} />
            )}
            {s.kind === "wait" && (
              <label className="wf-step-f">
                <span>{t("wfform.wait.minutes", { max: WAIT_MAX })}</span>
                <input type="text" inputMode="numeric" className="dev-in wf-kept" value={s.minutes} aria-label={t("wfform.wait.aria", { n: i + 1 })} onChange={(e) => p.onDraft(withStep(d, i, { minutes: e.target.value }))} autoComplete="off" data-testid={`wfform-step-${i}-minutes`} />
              </label>
            )}
            {s.kind === "if" && (
              <div className="wf-step-if">
                <label className="wf-step-f">
                  <span>{t("wfform.if.has")}</span>
                  <input type="text" className="dev-in" value={s.has} maxLength={IF_MAX} aria-label={t("wfform.if.has.aria", { n: i + 1 })} onChange={(e) => p.onDraft(withStep(d, i, { has: e.target.value }))} autoComplete="off" data-testid={`wfform-step-${i}-has`} />
                </label>
                {(["yes", "no"] as const).map((way) => (
                  <label className="wf-step-f" key={way}>
                    <span>{t(`wfform.if.${way}` as Key)}</span>
                    <select className="dev-in" value={s[way]} onChange={(e) => p.onDraft(withStep(d, i, { [way]: e.target.value }))} data-testid={`wfform-step-${i}-${way}`}>
                      <option value="end">{t("wfstep.to.end")}</option>
                      {/* a jump only goes forward: to a step after this one */}
                      {d.steps.map((_, j) => (j > i ? <option key={j} value={String(j + 1)}>{t("wfstep.to.step", { n: j + 1 })}</option> : null))}
                      {/* a jump that is no longer to a later step stays visible, so the reader's reason below has something to point at */}
                      {s[way] !== "end" && !(Number(s[way]) > i + 1 && Number(s[way]) <= d.steps.length) && <option value={s[way]}>{s[way]}</option>}
                    </select>
                  </label>
                ))}
              </div>
            )}
            <button type="button" className="st-btn" onClick={() => p.onDraft(withoutStep(d, i))} disabled={d.steps.length === 1 && !s.text} aria-label={t("wfform.step.remove", { n: i + 1 })} data-testid={`wfform-step-remove-${i}`}>
              ×
            </button>
          </div>
        ))}
        <div className="wf-step-add">
          <button type="button" className="st-btn" onClick={() => p.onDraft(withNewStep(d))} disabled={d.steps.length >= STEPS_MAX} data-testid="wfform-step-add">
            {t("wfform.step.add")}
          </button>
          {(["ask", "wait", "if"] as const).map((k) => (
            <button key={k} type="button" className="st-btn" onClick={() => p.onDraft(withNewStep(d, k))} disabled={d.steps.length >= STEPS_MAX} data-testid={`wfform-step-add-${k}`}>
              {t(`wfform.step.add.${k}` as Key)}
            </button>
          ))}
        </div>
      </fieldset>
      <label className="wf-f">
        <span>{t("wfform.when")}</span>
        <select className="dev-in" value={d.schedule} onChange={(e) => set({ schedule: e.target.value as ScheduleKind })} data-testid="wfform-when">
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`wfform.when.${k}` as Key)}
            </option>
          ))}
        </select>
      </label>
      {d.schedule !== "none" && (
        <>
          <label className="wf-f">
            <span>{t("wfform.at")}</span>
            <input type="text" inputMode="numeric" className="dev-in wf-kept" value={d.at} placeholder="02:00" onChange={(e) => set({ at: e.target.value })} autoComplete="off" data-testid="wfform-at" />
          </label>
          {d.schedule === "weekly" && (
            <fieldset className="wf-f wf-days">
              <legend>{t("wfform.days")}</legend>
              {[1, 2, 3, 4, 5, 6, 0].map((day) => (
                <label key={day} className="wf-day">
                  <input type="checkbox" checked={d.weekdays.includes(day)} onChange={(e) => p.onDraft(withDay(d, day, e.target.checked))} data-testid={`wfform-day-${day}`} />
                  {dayName(day)}
                </label>
              ))}
            </fieldset>
          )}
          {d.schedule === "monthly" && (
            <label className="wf-f">
              <span>{t("wfform.day")}</span>
              <input type="text" className="dev-in wf-kept" value={d.day} onChange={(e) => set({ day: e.target.value })} autoComplete="off" data-testid="wfform-month-day" />
            </label>
          )}
          <label className="wf-f">
            <span>{t("wfform.zone")}</span>
            <input type="text" className="dev-in mono" value={d.timeZone} placeholder={t("wfform.zone.ph")} onChange={(e) => set({ timeZone: e.target.value })} autoComplete="off" spellCheck={false} data-testid="wfform-zone" />
          </label>
        </>
      )}
      <label className="wf-f">
        <span>{t("wfform.webhook")}</span>
        <select className="dev-in" value={d.webhook} onChange={(e) => set({ webhook: e.target.value as Draft["webhook"] })} data-testid="wfform-webhook">
          <option value="">{t("wfform.webhook.none")}</option>
          {HOOK_EVENTS.map((ev) => (
            <option key={ev} value={ev}>
              {t(`wfform.webhook.${ev}` as Key)}
            </option>
          ))}
        </select>
        {d.webhook && <small className="st-note">{t("wfform.webhook.note")}</small>}
      </label>
      <label className="wf-f">
        <span>{t("wfstep.level")}</span>
        <select className="dev-in" value={d.level} onChange={(e) => p.onDraft(withLevel(d, e.target.value as Draft["level"]))} data-testid="wfform-level">
          <option value="">{t("wfform.level.none")}</option>
          {WORKFLOW_LEVELS.map((lv) => (
            <option key={lv} value={lv}>
              {t(`kit.level.${lv}` as Key)}
            </option>
          ))}
        </select>
        {d.level && <small className="st-note">{t("wfstep.level.note")}</small>}
      </label>
      </fieldset>
      {reason && (
        <p className="st-note wf-bad-note" role="alert" data-testid="wfform-reason">
          {reason}
        </p>
      )}
      {p.failed && (
        <p className="st-note wf-bad-note" role="alert" data-testid="wfform-failed">
          {t(`wfform.err.${p.failed}` as Key)}
        </p>
      )}
      {p.checked.ok && (
        <p className="st-note mono" data-testid="wfform-file">
          {t(p.editing ? "wfform.file.edit" : "wfform.file", { file: p.checked.file })}
        </p>
      )}
      <div className="wf-form-go">
        <button type="submit" className="st-btn wf-primary" disabled={!p.checked.ok || p.busy} data-testid="wfform-save">
          {t(p.editing ? "wfform.save.edit" : "wfform.save")}
        </button>
        <button type="button" className="st-btn" onClick={p.onCancel} data-testid="wfform-cancel">
          {t("wfform.cancel")}
        </button>
      </div>
    </form>
  );
}

/** The folder dialog's answer for the project field: the shell's own dialog (sessions host), started at the project typed so far
 *  or the home folder. Cancel is null and leaves the field as it was. */
export async function pickProject(current: string): Promise<string | null> {
  const host = getHost();
  return host.pickFolder(current.trim() || (await host.home()));
}

/** The form with its own draft. `files` is the folder as the page lists it now; `onSaved` is told the file's name once it is
 *  written, so the page reads the folder again and says so. `editing`: the workflow the form edits (item 271b), else it writes a
 *  new one. `pick` is the folder dialog, a stand-in in a test. */
export function WorkflowForm(p: { agents: AgentInfo[] | null; files: WorkflowFile[]; editing?: Workflow; pick?: (current: string) => Promise<string | null>; onSaved: (file: string, edited: boolean) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState<Draft>(() => (p.editing ? draftOf(p.editing) : emptyDraft()));
  const [failed, setFailed] = useState<WriteWhy | null>(null);
  const [busy, setBusy] = useState(false);
  // false once this form is closed, so a save that finishes later cannot close a newer form
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const checked = checkDraft(draft, p.files, p.editing?.file);
  const change = (d: Draft) => {
    setFailed(null);
    setDraft(d);
  };
  return (
    <WorkflowFormView
      draft={draft}
      checked={checked}
      agents={p.agents}
      failed={failed}
      busy={busy}
      editing={!!p.editing}
      onPickFolder={() => {
        setBusy(true);
        void (p.pick ?? pickProject)(draft.project)
          .then((folder) => {
            // the latest draft, not the one the click saw: only the project changes
            if (folder) {
              setFailed(null);
              setDraft((cur) => ({ ...cur, project: folder }));
            }
          })
          .catch(() => {})
          .finally(() => setBusy(false));
      }}
      onDraft={change}
      onCancel={p.onCancel}
      onSave={() => {
        if (!checked.ok) return;
        setBusy(true);
        const saving = p.editing ? saveEdit(checked, p.editing, getWorkflowsHost()) : saveChecked(checked, getWorkflowsHost());
        void saving.then((r) => {
          setBusy(false);
          if (r.ok) settleSave(open.current, r.file, (file) => p.onSaved(file, !!p.editing), () => void getWorkflows().refresh());
          else setFailed(r.why);
        });
      }}
    />
  );
}
