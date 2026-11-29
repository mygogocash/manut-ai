import { useState } from "react";
import { t } from "../../i18n";
import { DEFAULT_ISSUE_TEMPLATE, TEMPLATE_MAX, issueTemplate, saveIssueTemplate } from "../../tasks/message";
import { maskSecrets } from "../../lib/secrets";

/** Kept with each agent's settings, including custom chat agents, without changing any agent configuration file. */
export function IssueTemplate({ agent }: { agent: string }) {
  const [value, setValue] = useState(() => issueTemplate(agent));
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  return (
    <form className="prov-detail" onSubmit={(e) => {
      e.preventDefault();
      try {
        saveIssueTemplate(agent, value);
        setValue(issueTemplate(agent));
        setSaved(true);
        setError("");
      } catch {
        setError(t("prov.issueTemplate.failed"));
      }
    }} data-testid="provider-issue-template-form">
      <div className="st-row prov-field">
        <label className="st-k" htmlFor={`issue-template-${agent}`}>
          <b>{t("prov.issueTemplate.title")}</b>
          <span>{t("prov.issueTemplate.hint")}</span>
        </label>
        <textarea id={`issue-template-${agent}`} className="ag-in mono" rows={7} maxLength={TEMPLATE_MAX} value={value} onChange={(e) => { setValue(maskSecrets(e.target.value)); setSaved(false); }} data-testid="provider-issue-template" />
      </div>
      <div className="st-row ag-formfoot">
        <span role="status">{error || (saved ? t("prov.saved") : "")}</span>
        <span className="ag-acts">
          <button type="button" className="st-btn" onClick={() => { setValue(DEFAULT_ISSUE_TEMPLATE); setSaved(false); }} data-testid="provider-issue-template-reset">{t("prov.issueTemplate.reset")}</button>
          <button type="submit" className="st-btn ag-primary" data-testid="provider-issue-template-save">{t("prov.save")}</button>
        </span>
      </div>
    </form>
  );
}
