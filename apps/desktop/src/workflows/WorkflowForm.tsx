// The form that writes a workflow file (item 271), opened from Settings › Workflows. What it checks and writes is form.ts; this
// file only draws the fields. It is drawn from a given draft (`WorkflowFormView`) so a test can draw each state, and
// `WorkflowForm` holds the draft and does the saving.
//
// Saving writes one new file and nothing else: the card of the new workflow then asks the person to read its steps and allow it
// (item 91), as it would for a file written by hand.
import { useEffect, useRef, useState } from "react";
import { t, type Key } from "../i18n";
import type { AgentInfo } from "../sessions/agents";
import { checkDraft, emptyDraft, saveChecked, settleSave, touched, withDay, withNewStep, withoutStep, withStep, type Checked, type Draft, type ScheduleKind } from "./form";
import { STEPS_MAX, type WorkflowFile } from "./file";
import { getWorkflowsHost, type WriteWhy } from "./host";
import { getWorkflows } from "./runner";
import { dayName, fileWhyWords } from "./words";

const KINDS: ScheduleKind[] = ["none", "daily", "weekly", "monthly"];

export interface WorkflowFormViewProps {
  draft: Draft;
  checked: Checked;
  agents: AgentInfo[] | null;
  /** why the last save did not write the file */
  failed: WriteWhy | null;
  busy: boolean;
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
      <div className="wf-name">{t("wfform.title")}</div>
      <p className="st-note">{t("wfform.hint")}</p>
      <label className="wf-f">
        <span>{t("wfform.name")}</span>
        <input type="text" className="dev-in" value={d.name} onChange={(e) => set({ name: e.target.value })} autoComplete="off" data-testid="wfform-name" />
      </label>
      <label className="wf-f">
        <span>{t("wfform.project")}</span>
        <input type="text" className="dev-in mono" value={d.project} placeholder={t("wfform.project.ph")} onChange={(e) => set({ project: e.target.value })} autoComplete="off" spellCheck={false} data-testid="wfform-project" />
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
          </select>
        ) : (
          // the agent list has not come, or nothing is installed: the id may still be typed, and the reader checks it
          <input type="text" className="dev-in mono" value={d.agent} onChange={(e) => set({ agent: e.target.value })} autoComplete="off" spellCheck={false} data-testid="wfform-agent" />
        )}
      </label>
      <fieldset className="wf-f wf-steps">
        <legend>{t("wfform.steps")}</legend>
        {d.steps.map((s, i) => (
          <div className="wf-step" key={i}>
            <textarea className="dev-in" rows={2} value={s} aria-label={t("wfform.step", { n: i + 1 })} onChange={(e) => p.onDraft(withStep(d, i, e.target.value))} data-testid={`wfform-step-${i}`} />
            <button type="button" className="st-btn" onClick={() => p.onDraft(withoutStep(d, i))} disabled={d.steps.length === 1 && !s} aria-label={t("wfform.step.remove", { n: i + 1 })} data-testid={`wfform-step-remove-${i}`}>
              ×
            </button>
          </div>
        ))}
        <button type="button" className="st-btn" onClick={() => p.onDraft(withNewStep(d))} disabled={d.steps.length >= STEPS_MAX} data-testid="wfform-step-add">
          {t("wfform.step.add")}
        </button>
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
          {t("wfform.file", { file: p.checked.file })}
        </p>
      )}
      <div className="wf-form-go">
        <button type="submit" className="st-btn" disabled={!p.checked.ok || p.busy} data-testid="wfform-save">
          {t("wfform.save")}
        </button>
        <button type="button" className="st-btn" onClick={p.onCancel} data-testid="wfform-cancel">
          {t("wfform.cancel")}
        </button>
      </div>
    </form>
  );
}

/** The form with its own draft. `files` is the folder as the page lists it now; `onSaved` is told the new file's name once it is
 *  written, so the page reads the folder again and says so. */
export function WorkflowForm(p: { agents: AgentInfo[] | null; files: WorkflowFile[]; onSaved: (file: string) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState<Draft>(emptyDraft);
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
  const checked = checkDraft(draft, p.files);
  return (
    <WorkflowFormView
      draft={draft}
      checked={checked}
      agents={p.agents}
      failed={failed}
      busy={busy}
      onDraft={(d) => {
        setFailed(null);
        setDraft(d);
      }}
      onCancel={p.onCancel}
      onSave={() => {
        if (!checked.ok) return;
        setBusy(true);
        void saveChecked(checked, getWorkflowsHost()).then((r) => {
          setBusy(false);
          if (r.ok) settleSave(open.current, r.file, p.onSaved, () => void getWorkflows().refresh());
          else setFailed(r.why);
        });
      }}
    />
  );
}
