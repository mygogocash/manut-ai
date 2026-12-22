// Unit tests for Automations.tsx statusText and Detail honest routine states (item 365).
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang } from "../i18n";
import type { Automation, Bot } from "../lib/protocol";
import { Detail, statusText } from "./Automations";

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
