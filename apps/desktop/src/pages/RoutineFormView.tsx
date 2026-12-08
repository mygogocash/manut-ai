// The New routine form shared by Customize, Automations and the job canvas. Split out of CustomizePage.tsx so callers
// like Automations can render the form without pulling CustomizePage and ConnectionsPane into their chunk (Perf Plan #9).
// Imports customize.css directly so Automations -> New routine is styled even when Customize has not loaded yet.
import "./customize.css";
import { weekdayName } from "../app/time";
import { t } from "../i18n";
import { formKeys } from "./formKeys";
import { FORM_ACTIONS, FORM_WHENS, formAsksFirst, problemText, type RoutineForm, type RoutinesAction, type RoutinesUi } from "./routines";

/** Monday first, as a shop's week runs; a weekday is 0 for Sunday, as the package counts. */
const WEEK = [1, 2, 3, 4, 5, 6, 0] as const;
/** A day of the week by its short name in the page's language. 2023-01-01 was a Sunday. */
const dayName = (d: number) => weekdayName(new Date(2023, 0, 1 + d));
const MONTH_DAYS = Array.from({ length: 28 }, (_, i) => i + 1);

export interface RoutineFormHost {
  ui: RoutinesUi;
  dispatch: (a: RoutinesAction) => void;
  /** the form's Add routine */
  onAdd: () => void;
}

/** The New routine form. The job page and Automations draw it too, so a routine made there uses the very form and rules
 *  Customize uses. */
export function RoutineFormView({ p, f }: { p: RoutineFormHost; f: RoutineForm }) {
  const set = (patch: Partial<RoutineForm>) => p.dispatch({ type: "set", patch });
  const busy = p.ui.saving;
  const timeOfDay = f.when === "daily" || f.when === "weekly" || f.when === "monthly";
  return (
    <form
      className="box rform"
      aria-label={t("routines.form.title")}
      data-testid="routine-form"
      onKeyDown={formKeys(() => p.dispatch({ type: "close" }))}
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) p.onAdd();
      }}
    >
      <div className="field">
        <label htmlFor="routine-name">{t("routines.form.does")}</label>
        <input id="routine-name" className="input" type="text" value={f.name} placeholder={t("routines.form.doesHint")} autoFocus disabled={busy} onChange={(e) => set({ name: e.target.value })} />
      </div>
      <div className="field">
        <label htmlFor="routine-kind">{t("routines.form.kind")}</label>
        <select id="routine-kind" className="input" value={f.action} disabled={busy} onChange={(e) => set({ action: e.target.value as RoutineForm["action"] })} data-testid="routine-kind">
          {FORM_ACTIONS.map((a) => (
            <option key={a} value={a}>
              {t(`routines.kind.${a}`)}
            </option>
          ))}
        </select>
        {formAsksFirst(f) && (
          <p className="help" data-testid="routine-asks">
            <span className="tag">{t("routines.asksFirst")}</span> {t("routines.form.asks")}
          </p>
        )}
      </div>
      <div className="field">
        <label htmlFor="routine-when">{t("routines.form.when")}</label>
        <select id="routine-when" className="input" value={f.when} disabled={busy} onChange={(e) => set({ when: e.target.value as RoutineForm["when"] })} data-testid="routine-when">
          {FORM_WHENS.map((w) => (
            <option key={w} value={w}>
              {t(`routines.when.${w}`)}
            </option>
          ))}
        </select>
      </div>
      {f.when === "weekly" && (
        <fieldset className="field days" data-testid="routine-days">
          <legend>{t("routines.form.days")}</legend>
          <div className="chips">
            {WEEK.map((d) => (
              <label key={d} className={f.weekdays.includes(d) ? "daychip on" : "daychip"}>
                <input type="checkbox" value={d} checked={f.weekdays.includes(d)} disabled={busy} onChange={() => p.dispatch({ type: "weekday", day: d })} />
                {dayName(d)}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {f.when === "monthly" && (
        <div className="field">
          <label htmlFor="routine-day">{t("routines.form.day")}</label>
          <select id="routine-day" className="input" value={f.day} disabled={busy} onChange={(e) => set({ day: e.target.value })} data-testid="routine-day">
            {MONTH_DAYS.map((n) => (
              <option key={n} value={String(n)}>
                {n}
              </option>
            ))}
            <option value="last">{t("routines.form.dayLast")}</option>
          </select>
        </div>
      )}
      {f.when === "window" && (
        <div className="pair">
          <div className="field">
            <label htmlFor="routine-from">{t("routines.form.from")}</label>
            <input id="routine-from" className="input" type="time" value={f.from} disabled={busy} onChange={(e) => set({ from: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="routine-to">{t("routines.form.to")}</label>
            <input id="routine-to" className="input" type="time" value={f.to} disabled={busy} onChange={(e) => set({ to: e.target.value })} />
          </div>
        </div>
      )}
      {f.when === "stock" && (
        <div className="field">
          <label htmlFor="routine-threshold">{t("routines.form.threshold")}</label>
          <input id="routine-threshold" className="input" type="number" min="1" step="1" value={f.threshold} disabled={busy} onChange={(e) => set({ threshold: e.target.value })} />
          <p className="help" data-testid="routine-stock-note">
            {t("routines.form.stockNote")}
          </p>
        </div>
      )}
      {timeOfDay && (
        <div className="field">
          <label htmlFor="routine-at">{t("routines.form.at")}</label>
          <input id="routine-at" className="input" type="time" value={f.at} disabled={busy} onChange={(e) => set({ at: e.target.value })} />
        </div>
      )}
      {p.ui.problem && (
        <p className="msg err" role="alert" data-testid="routine-problem">
          {problemText(p.ui.problem)}
        </p>
      )}
      <div className="chips">
        <button type="submit" className="btn dark" disabled={busy} data-testid="routine-add">
          {t("routines.form.add")}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => p.dispatch({ type: "close" })} data-testid="routine-cancel">
          {t("routines.form.cancel")}
        </button>
      </div>
    </form>
  );
}
