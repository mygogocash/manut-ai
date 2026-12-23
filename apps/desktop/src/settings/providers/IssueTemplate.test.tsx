import { renderToString } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";
import { LANGS, setLang, t } from "../../i18n";
import { IssueTemplate } from "./IssueTemplate";

afterEach(() => { setLang("en"); vi.unstubAllGlobals(); });

test("each agent's template editor shows the named slots, original default and save/reset actions in every dictionary", () => {
  vi.stubGlobal("localStorage", { getItem: () => null });
  for (const lang of LANGS) {
    setLang(lang);
    const html = renderToString(<IssueTemplate agent="codex" />);
    expect(html).toContain(t("prov.issueTemplate.title"));
    expect(html).toContain("{title}, {number}, {link}, {body}");
    expect(html).toContain("Work on this issue.");
    expect(html).toContain('id="issue-template-codex"');
    expect(html).toContain('data-testid="provider-issue-template-save"');
    expect(html).toContain('data-testid="provider-issue-template-reset"');
  }
});
