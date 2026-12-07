// The form that writes a workflow (item 271), drawn with react-dom/server: a fresh form says nothing, a draft the reader refuses
// says its reason, Save is only pressable on a draft the reader takes, and the page offers the form without allowing anything.
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { DICT, LANGS, setLang, t, type Key } from "../i18n";
import { blankStep, checkDraft, emptyDraft, say, type Draft } from "./form";
import { pickProject, WorkflowFormView, type WorkflowFormViewProps } from "./WorkflowForm";
import { withoutTags } from "../withoutTags";

const picks: string[] = [];
vi.mock("../sessions/host", () => ({
  getHost: () => ({
    home: async () => "/Users/nam",
    pickFolder: async (at: string) => {
      picks.push(at);
      return at === "/cancel" ? null : "/Users/nam/code/picked";
    },
  }),
}));

const noop = () => {};
const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const agents = [{ id: "claude", label: "Claude Code", mode: "chat", path: "/bin/claude" }, { id: "codex", label: "Codex", mode: "chat", path: null }, { id: "pi", label: "Pi", path: "/bin/pi", off: true }] as never;
const good: Draft = { ...emptyDraft(), name: "Nightly tests", project: "/Users/nam/code/shop-site", agent: "claude", steps: [say("Run the tests.")] };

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

  it("keeps a saved agent that is no longer offered as a marked option, so the select shows what Save keeps", () => {
    const html = draw({ ...good, agent: "codex" });
    expect(html).toMatch(/<option[^>]*value="codex"[^>]*>codex \(not available\)<\/option>/);
    expect(draw(good)).not.toContain("not available");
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
    // every field is locked while busy, but Cancel stays outside the lock
    expect(draw(good, { busy: true })).toMatch(/<fieldset class="wf-lock" disabled=""/);
    expect(draw(good)).not.toMatch(/<fieldset class="wf-lock" disabled=""/);
    expect(draw(good, { busy: true }).split("</fieldset>").pop()).toContain("wfform-cancel");
    expect(draw(good, { busy: true })).toMatch(/disabled=""[^>]*data-testid="wfform-save"/);
  });

  it("offers the webhook events the runner takes, and says the address is made on the card", () => {
    const html = draw(good);
    expect(html).toContain('data-testid="wfform-webhook"');
    expect(words(html)).toContain("No webhook");
    expect(words(html)).toContain("A pull request opens on GitHub");
    expect(words(html)).toContain("A payment succeeds on Stripe");
    expect(html).not.toContain("The address is made on its card");
    const chosen = draw({ ...good, webhook: "github.pull_request.opened" });
    expect(chosen).toMatch(/<option value="github.pull_request.opened" selected/);
    expect(words(chosen)).toContain("The address is made on its card once you have allowed it");
  });

  it("has a folder button for the project only when it is given one", () => {
    expect(draw(good)).not.toContain("wfform-project-pick");
    const html = draw(good, { onPickFolder: noop });
    expect(html).toContain("wfform-project-pick");
    expect(words(html)).toContain("Choose folder");
    expect(draw(good, { onPickFolder: noop, busy: true })).toMatch(/disabled=""[^>]*data-testid="wfform-project-pick"/);
  });

  it("starts the folder dialog at the project typed, else the home folder, and a cancel answers null", async () => {
    picks.length = 0;
    expect(await pickProject("/Users/nam/code/shop ")).toBe("/Users/nam/code/picked");
    expect(await pickProject("")).toBe("/Users/nam/code/picked");
    expect(await pickProject("/cancel")).toBeNull();
    expect(picks).toEqual(["/Users/nam/code/shop", "/Users/nam", "/cancel"]);
  });

  it("says in its own words that it edits, replaces the file and needs the person's Allow again", () => {
    const html = draw(good, { editing: true });
    expect(words(html)).toContain("Edit this workflow");
    expect(words(html)).toContain("allow it to run again");
    expect(words(html)).toContain("Save changes");
    expect(words(html)).toContain("Replaces nightly-tests.json");
    expect(words(draw(good))).not.toContain("Replaces");
  });

  it("says why an edit could not be saved", () => {
    expect(words(draw(good, { editing: true, failed: "changed" }))).toContain("changed somewhere else");
    expect(words(draw(good, { editing: true, failed: "missing" }))).toContain("no longer in the folder");
  });

  it("draws each kind of step with the fields of its kind, and the first step as a message that cannot change kind (item 271c)", () => {
    const d: Draft = {
      ...good,
      steps: [say("Run the tests."), { ...blankStep("ask"), text: "Go on?" }, { ...blankStep("wait"), minutes: "30" }, { ...blankStep("if"), has: "ALL PASS", yes: "5", no: "end" }, say("Summary.")],
    };
    const html = draw(d);
    expect(html).toMatch(/<select[^>]*disabled=""[^>]*data-testid="wfform-step-kind-0"/);
    expect(html).not.toMatch(/disabled=""[^>]*data-testid="wfform-step-kind-1"/);
    expect([...html.matchAll(/data-kind="(\w+)"/g)].map((m) => m[1])).toEqual(["say", "ask", "wait", "if", "say"]);
    // a message and a question are text boxes, a wait is minutes, an if is words and two jumps
    expect(html).toContain('data-testid="wfform-step-0"');
    expect(html).toContain('data-testid="wfform-step-1"');
    expect(html).not.toContain('data-testid="wfform-step-2"');
    expect(html).toMatch(/data-testid="wfform-step-2-minutes"/);
    expect(html).toMatch(/value="30"/);
    expect(html).toMatch(/data-testid="wfform-step-3-has"/);
    expect(words(html)).toContain("Minutes to wait, 1 to 1440");
    // the jump offers the end and only steps after the if step: 5, not 1 to 4
    const yes = html.split('data-testid="wfform-step-3-yes"')[1]!.split("</select>")[0]!;
    expect([...yes.matchAll(/<option[^>]*value="([^"]*)"/g)].map((m) => m[1])).toEqual(["end", "5"]);
    expect(yes).toMatch(/<option value="5" selected/);
    // a jump that is no longer to a later step stays visible for the reader's reason to point at
    const back = draw({ ...d, steps: d.steps.map((s) => (s.kind === "if" ? { ...s, yes: "2" } : s)) }).split('data-testid="wfform-step-3-yes"')[1]!.split("</select>")[0]!;
    expect([...back.matchAll(/<option[^>]*value="([^"]*)"/g)].map((m) => m[1])).toEqual(["end", "5", "2"]);
    expect(words(draw({ ...d, steps: d.steps.map((s) => (s.kind === "if" ? { ...s, yes: "2" } : s)) }))).toContain("Step 4 goes to a step that is not after it");
    for (const k of ["ask", "wait", "if"]) expect(draw(good)).toContain(`data-testid="wfform-step-add-${k}"`);
  });

  it("offers the three lower levels and none, never the top one, and says the project's dial still bounds it (item 271c)", () => {
    const html = draw(good);
    expect(html).toContain('data-testid="wfform-level"');
    expect(words(html)).toContain("Not named: it asks every time");
    expect(words(html)).toContain("Asks every time");
    expect(words(html)).toContain("Edits alone");
    expect(words(html)).toContain("Edits and safe commands");
    expect(html).not.toContain("everything_in_project");
    expect(html).not.toContain("never more than this project");
    const chosen = draw({ ...good, level: "edits_alone" });
    expect(chosen).toMatch(/<option value="edits_alone" selected/);
    expect(words(chosen)).toContain("never more than this project's own dial");
  });

  it("has every word in every language", () => {
    const keys = ["wfform.edit", "wfform.title.edit", "wfform.hint.edit", "wfform.save.edit", "wfform.file.edit", "wfform.saved.edit", "wfform.project.pick", "wfform.webhook", "wfform.webhook.none", "wfform.webhook.github.pull_request.opened", "wfform.webhook.stripe.payment_intent.succeeded", "wfform.webhook.note", "wfform.err.missing", "wfform.err.changed", "wfform.edit.aria"] as Key[];
    for (const l of LANGS) {
      setLang(l);
      for (const k of keys) expect(t(k, { n: 1, file: "a.json", name: "A" }), `${l} ${k}`).not.toBe(k);
    }
    setLang("en");
    const keys2 = ["wfform.new", "wfform.title", "wfform.hint", "wfform.name", "wfform.save", "wfform.err.exists", "wfform.err.link", "wfform.when.weekly"] as Key[];
    for (const l of LANGS) {
      setLang(l);
      for (const k of keys2) expect(t(k, { n: 1, file: "a.json" }), `${l} ${k}`).not.toBe(k);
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
