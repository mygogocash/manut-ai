// The form that writes a workflow (item 271), drawn with react-dom/server: a fresh form says nothing, a draft the reader refuses
// says its reason, Save is only pressable on a draft the reader takes, and the page offers the form without allowing anything.
import { afterEach, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { DICT, LANGS, setLang, t, type Key } from "../i18n";
import { checkDraft, emptyDraft, type Draft } from "./form";
import { WorkflowFormView, type WorkflowFormViewProps } from "./WorkflowForm";

const noop = () => {};
const words = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const agents = [{ id: "claude", label: "Claude Code", mode: "chat", path: "/bin/claude" }, { id: "codex", label: "Codex", mode: "chat", path: null }, { id: "pi", label: "Pi", path: "/bin/pi", off: true }] as never;
const good: Draft = { ...emptyDraft(), name: "Nightly tests", project: "/Users/nam/code/shop-site", agent: "claude", steps: ["Run the tests."] };

function draw(draft: Draft, over: Partial<WorkflowFormViewProps> = {}) {
  return renderToString(<WorkflowFormView draft={draft} checked={checkDraft(draft, [])} agents={agents} failed={null} busy={false} onDraft={noop} onSave={noop} onCancel={noop} {...over} />);
}

afterEach(() => setLang("en"));

describe("the workflow form", () => {
  it("opens empty without a list of complaints, and Save cannot be pressed", () => {
    const html = draw(emptyDraft());
    expect(html).not.toContain("wfform-reason");
    expect(html).toMatch(/disabled=""[^>]*data-testid="wfform-save"/);
    expect(words(html)).toContain("It does not run until you read its steps and allow it");
  });

  it("offers only installed agents that are on", () => {
    const html = draw(good);
    expect(html).toContain("Claude Code");
    expect(html).not.toContain(">Codex<");
    expect(html).not.toContain(">Pi<");
  });

  it("falls back to typing the agent's id when no agent list came", () => {
    expect(draw(good, { agents: null })).toMatch(/<input[^>]*data-testid="wfform-agent"[^>]*value="claude"/);
  });

  it("says the reader's reason for a draft it refuses, and the file name for one it takes", () => {
    const bad = draw({ ...good, project: "shop" });
    expect(words(bad)).toContain("Its project: a full folder path");
    expect(bad).toMatch(/disabled=""[^>]*data-testid="wfform-save"/);
    const ok = draw(good);
    expect(words(ok)).toContain("Saved as nightly-tests.json");
    expect(ok).not.toMatch(/disabled=""[^>]*data-testid="wfform-save"/);
    expect(ok).not.toContain("wfform-reason");
  });

  it("shows the time fields only for a schedule, and the days only for a weekly one", () => {
    expect(draw(good)).not.toContain("wfform-at");
    const daily = draw({ ...good, schedule: "daily" });
    expect(daily).toContain("wfform-at");
    expect(daily).not.toContain("wfform-day-1");
    expect(draw({ ...good, schedule: "weekly" })).toContain("wfform-day-1");
    expect(draw({ ...good, schedule: "monthly" })).toContain("wfform-month-day");
  });

  it("says why a save failed, and holds Save while one is under way", () => {
    expect(words(draw(good, { failed: "exists" }))).toContain("A file with that name is already in the folder");
    expect(draw(good, { busy: true })).toMatch(/disabled=""[^>]*data-testid="wfform-save"/);
  });

  it("has every word in every language", () => {
    const keys = ["wfform.new", "wfform.title", "wfform.hint", "wfform.name", "wfform.save", "wfform.err.exists", "wfform.err.link", "wfform.when.weekly"] as Key[];
    for (const l of LANGS) {
      setLang(l);
      for (const k of keys) expect(t(k, { n: 1, file: "a.json" }), `${l} ${k}`).not.toBe(k);
    }
  });

  it("translates the workflow words for ja, ko and zh instead of repeating the English", () => {
    // CodeRabbit found these three areas copied from English; a value that equals English is only allowed when it has no words
    // to translate (an example path or a time zone name)
    const same = new Set(["wfform.project.ph", "wfform.zone.ph"]);
    for (const k of Object.keys(DICT.en) as Key[]) {
      if (!/^(wfform|wfstep)\.|^wf\.(why\.asked|file\.(stepform|first|jump|level))$/.test(k) || same.has(k)) continue;
      for (const l of ["ja", "ko", "zh"] as const) expect(DICT[l][k], `${l} ${k}`).not.toBe(DICT.en[k]);
    }
  });
});
