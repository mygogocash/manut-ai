// Unit tests for Automations.tsx statusText, Detail honest routine states (item 365), and U7 restyle guards.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang } from "../i18n";
import type { Automation, Bot } from "../lib/protocol";
import { AutomationsPage, Detail, statusText } from "./Automations";

const BOTS: Bot[] = [
  { name: "ton", display_name: "Ton", description: "Finance", is_default: false, model: "auto", provider: "manut", status: "online", running: false },
];

const noop = () => undefined;

const base = (over: Partial<Automation> = {}): Automation => ({
  id: "rt-1",
  name: "Morning brief",
  schedule: "0 8 * * *",
  next_run_at: 1_763_812_800,
  last_run_at: 1_763_780_400,
  last_status: "done",
  enabled: true,
  bot: "ton",
  paused: false,
  prompt: "Send morning brief",
  script: null,
  deliver: "bot-chat",
  origin: null,
  created_at: null,
  last_error: null,
  repeat: { times: null, completed: 3 },
  ...over,
});

const drawDetail = (a: Automation) =>
  renderToString(
    <Detail a={a} bots={BOTS} busy={false} onClose={noop} onRun={noop} onEdit={noop} onAct={noop} onAsk={noop} onKeep={noop} />,
  );

const statusLineText = (html: string) => {
  const m = html.match(/class="au-st-t">([^<]+)<\/span>/);
  return m ? m[1] : "";
};

describe("Automations honest routine states (item 365)", () => {
  it("reports Waiting for you in statusText without duplicating it into Detail's last-run line", () => {
    setLang("en");
    const a = base({ waiting_for_you: true });
    expect(statusText(a)).toBe("Waiting for you");
    const html = drawDetail(a);
    expect(html).toContain('data-testid="auto-waiting">Waiting for you</div>');
    const line = statusLineText(html);
    expect(line).not.toContain("Waiting for you");
    expect(line).toContain("3 runs");
  });

  it("reports member_removed in statusText without duplicating it into Detail's last-run line, preserving partial progress", () => {
    setLang("en");
    const a = base({ paused: true, enabled: false, paused_reason: "member_removed", last_progress: { sent: 2, total: 3 } });
    expect(statusText(a)).toBe("Off: its team member was removed");
    const html = drawDetail(a);
    expect(html).toContain('data-testid="auto-off-reason">Off: Ton was removed from the team</div>');
    const line = statusLineText(html);
    expect(line).not.toContain("removed");
    expect(line).toContain("2 of 3 sent");
    expect(line).toContain("3 runs");
  });

  it("reports Paused with everyone in statusText without duplicating it into Detail's last-run line", () => {
    setLang("en");
    const a = base({ paused: false, paused_with_everyone: true, next_run_at: null });
    expect(statusText(a)).toBe("Paused with everyone");
    const html = drawDetail(a);
    expect(html).toContain('data-testid="auto-paused-everyone">Paused with everyone</div>');
    const line = statusLineText(html);
    expect(line).not.toContain("Paused with everyone");
    expect(line).toContain("3 runs");
  });
});

afterEach(() => {
  setLang("en");
});

describe("U7 Automations restyle and CSS token guards", () => {
  it("renders the U7 page scope, header Workflows link in English and Thai, and omits cloud-vs-local choice when cloud work is off", () => {
    setLang("en");
    const enHtml = renderToString(<AutomationsPage />);
    expect(enHtml).toContain('class="pg au-u7"');
    expect(enHtml).toContain('data-testid="auto-open-workflows"');
    expect(enHtml).toContain("Workflows");
    expect(enHtml).not.toMatch(/On the cloud|This computer only/i);

    setLang("th");
    const thHtml = renderToString(<AutomationsPage />);
    expect(thHtml).toContain('data-testid="auto-open-workflows"');
    expect(thHtml).toContain("ขั้นตอนงาน");
    expect(thHtml).not.toContain("บนคลาวด์");
  });

  it("keeps a single heading and grouped surface cards in Detail with recent runs styled cleanly", () => {
    setLang("en");
    const html = drawDetail(
      base({
        recent_runs: [{ at: 1_763_780_400, status: "done", reason: null, job: "j1" }],
      }),
    );
    expect(html.match(/<h[1-6]\b/g)).toHaveLength(1);
    expect(html).toContain('class="au-d-card"');
    expect(html).toContain('class="au-runs-list" data-testid="auto-runs-list"');
  });

  it("uses only semantic radius, type-scale, motion and colour tokens in autoU7.css and routinesU7.css", () => {
    const sheets = [
      join(__dirname, "..", "workflows", "autoU7.css"),
      join(__dirname, "..", "routines", "routinesU7.css"),
    ];
    for (const file of sheets) {
      const css = readFileSync(file, "utf8");
      const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
      // Every non-zero corner uses a semantic --rad-* token or 50%, with no literal px radius or >3px var() fallback.
      expect(stripped, file).not.toMatch(/border-radius:\s*[1-9]\d*px/);
      expect(stripped, file).not.toMatch(/border-radius:[^;]*var\([^)]*,\s*(?!999px\b|[0-3]px\b)\d+(?:\.\d+)?px/);
      // No raw linear() timing curves or approval-only yes tokens.
      expect(stripped, file).not.toMatch(/\blinear\(/);
      expect(stripped, file).not.toMatch(/--aui-(?:on-)?yes\b/);
      // No literal font sizes in px and no --fs-12 rules that drop below 13px under non-Manut fonts.
      expect(stripped, file).not.toMatch(/font-size:\s*\d+(?:\.\d+)?px/);
      expect(stripped, file).not.toMatch(/var\(--fs-12\b\)/);
    }

    // U7 override stylesheet must import after base pages.css (via ./kit) and workflows.css so cascade wins.
    const autoSrc = readFileSync(join(__dirname, "Automations.tsx"), "utf8");
    expect(autoSrc.indexOf('from "./kit"')).toBeLessThan(autoSrc.indexOf('import "../workflows/autoU7.css"'));
    const wfPageSrc = readFileSync(join(__dirname, "..", "workflows", "WorkflowsPage.tsx"), "utf8");
    expect(wfPageSrc.indexOf('import "./workflows.css"')).toBeLessThan(wfPageSrc.indexOf('from "./WorkflowForm"'));
    expect(wfPageSrc.indexOf('from "./WorkflowForm"')).toBeLessThan(wfPageSrc.indexOf('import "./autoU7.css"'));
    const wfFormSrc = readFileSync(join(__dirname, "..", "workflows", "WorkflowForm.tsx"), "utf8");
    expect(wfFormSrc.indexOf('import "./workflows.css"')).toBeLessThan(wfFormSrc.indexOf('import "./autoU7.css"'));
  });
});
