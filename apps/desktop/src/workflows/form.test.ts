// The form that writes a workflow (item 271): the file it writes is one the page reads as a workflow, a draft it refuses is
// refused for the reader's own reason, a file name never meets a file already there, and saving writes through the host only.
import { describe, expect, it } from "vitest";
import { blankStep, checkDraft, checkRename, draftOf, draftText, saveEdit, saveRemove, saveRename, emptyDraft, fileNameFor, saveChecked, say, settleSave, touched, withDay, withLevel, withNewStep, withoutStep, withStep, type Draft } from "./form";
import { readFolder, readWorkflow, STEPS_MAX, type Workflow } from "./file";
import { standingOf } from "./allow";
import { MockWorkflowsHost } from "./host";

const good = (over: Partial<Draft> = {}): Draft => ({ ...emptyDraft(), name: "Nightly tests", project: "/Users/nam/code/shop-site", agent: "claude", steps: [say("Run the tests."), say("  "), say("Fix them. ")], ...over });

describe("the file the form writes", () => {
  it("is read by the page's own reader as the workflow that was typed", () => {
    const text = draftText(good({ schedule: "daily", at: "02:00", timeZone: "Asia/Bangkok" }));
    const read = readWorkflow("nightly-tests.json", text);
    expect(read).toMatchObject({ workflow: { name: "Nightly tests", agent: "claude", steps: [{ kind: "say", text: "Run the tests." }, { kind: "say", text: "Fix them." }], schedule: { kind: "daily", at: "02:00" }, timeZone: "Asia/Bangkok" } });
    expect(text.endsWith("\n")).toBe(true);
  });

  it("writes weekly and monthly times in the shape the runner reads, and no zone or time without a schedule", () => {
    expect(readWorkflow("a.json", draftText(good({ schedule: "weekly", weekdays: [5, 1, 1] })))).toMatchObject({ workflow: { schedule: { kind: "weekly", weekdays: [1, 5] } } });
    expect(readWorkflow("a.json", draftText(good({ schedule: "monthly", day: "15" })))).toMatchObject({ workflow: { schedule: { kind: "monthly", day: 15 } } });
    expect(readWorkflow("a.json", draftText(good({ schedule: "monthly", day: "last" })))).toMatchObject({ workflow: { schedule: { kind: "monthly", day: "last" } } });
    const none = JSON.parse(draftText(good({ schedule: "none", timeZone: "Asia/Bangkok" })));
    expect(none.schedule).toBeUndefined();
    expect(none.timeZone).toBeUndefined();
  });
});

describe("checking a draft as the runner does", () => {
  it("accepts a good draft, with its file name", () => {
    const c = checkDraft(good(), []);
    expect(c).toMatchObject({ ok: true, file: "nightly-tests.json" });
  });

  it("refuses each field with the reader's reason", () => {
    const why = (d: Draft) => {
      const c = checkDraft(d, []);
      return c.ok ? "ok" : c.why;
    };
    expect(why(good({ name: "  " }))).toBe("name");
    expect(why(good({ name: "x".repeat(81) }))).toBe("name");
    expect(why(good({ project: "code/shop" }))).toBe("project");
    expect(why(good({ project: "/Users/nam/../root" }))).toBe("project");
    expect(why(good({ agent: "" }))).toBe("agent");
    expect(why(good({ agent: "Claude Code" }))).toBe("agent");
    expect(why(good({ steps: [say(""), say("  ")] }))).toBe("steps");
    expect(why(good({ steps: [say("x".repeat(4001))] }))).toBe("step");
    expect(why(good({ schedule: "daily", at: "25:00" }))).toBe("time");
    expect(why(good({ schedule: "weekly", weekdays: [] }))).toBe("weekdays");
    expect(why(good({ schedule: "monthly", day: "31" }))).toBe("day");
    expect(why(good({ schedule: "monthly", day: "abc" }))).toBe("day");
    expect(why(good({ schedule: "daily", timeZone: "Mars/Base" }))).toBe("zone");
  });

  it("refuses characters that do not show on screen, as a file would be", () => {
    const c = checkDraft(good({ steps: [say("Run the tests.​")] }), []);
    expect(c).toMatchObject({ ok: false, why: "unseen" });
  });

  it("refuses more steps than a workflow holds", () => {
    expect(checkDraft(good({ steps: Array.from({ length: STEPS_MAX + 1 }, () => say("x")) }), [])).toMatchObject({ ok: false, why: "steps" });
  });

  it("refuses the name of a workflow already in the folder, naming its file, whatever the case", () => {
    const existing = readFolder([{ name: "mine.json", text: draftText(good()) }]);
    expect(checkDraft(good({ name: "NIGHTLY tests" }), existing)).toMatchObject({ ok: false, why: "duplicate", detail: "mine.json" });
  });
});

describe("the new file's name", () => {
  it("is plain letters, digits and hyphens, which the shell's name rule takes", () => {
    expect(fileNameFor("Nightly tests!", [])).toBe("nightly-tests.json");
    expect(fileNameFor("  --A_b/c..d--  ", [])).toBe("a-b-c-d.json");
    expect(fileNameFor("x".repeat(200), [])).toBe(`${"x".repeat(60)}.json`);
    for (const n of ["Nightly tests", "ทดสอบ", "テスト", "../../etc", ".hidden", "a".repeat(300)]) expect(fileNameFor(n, [])).toMatch(/^[a-z0-9][a-z0-9-]*\.json$/);
  });

  it("is `workflow` for a name with no letters or digits of ASCII", () => {
    expect(fileNameFor("ทดสอบ", [])).toBe("workflow.json");
  });

  it("never meets a file already there, whatever its case, a file that is not a workflow included", () => {
    expect(fileNameFor("Nightly", ["nightly.json"])).toBe("nightly-2.json");
    expect(fileNameFor("Nightly", ["Nightly.JSON", "nightly-2.json"])).toBe("nightly-3.json");
    const existing = readFolder([{ name: "nightly-tests.json", why: "link" }]);
    expect(checkDraft(good(), existing)).toMatchObject({ ok: true, file: "nightly-tests-2.json" });
  });
});

describe("editing a draft", () => {
  it("sets, adds and removes steps, always keeping one to type in, up to the cap", () => {
    let d = emptyDraft();
    expect(touched(d)).toBe(false);
    d = withStep(d, 0, { text: "a" });
    expect(touched(d)).toBe(true);
    d = withNewStep(d);
    expect(d.steps).toEqual([say("a"), say("")]);
    expect(withoutStep(d, 0).steps).toEqual([say("")]);
    expect(withoutStep(withoutStep(d, 0), 0).steps).toEqual([say("")]);
    for (let i = 0; i < 40; i++) d = withNewStep(d);
    expect(d.steps).toHaveLength(STEPS_MAX);
  });

  it("turns a weekday on and off without doubling it", () => {
    let d = { ...emptyDraft(), weekdays: [1] };
    d = withDay(withDay(d, 0, true), 0, true);
    expect(d.weekdays).toEqual([0, 1]);
    expect(withDay(d, 1, false).weekdays).toEqual([0]);
  });
});

describe("saving", () => {
  const host = (files: { name: string; text: string }[] = []) => new MockWorkflowsHost({ __manutMockWorkflows: { path: "/w", state: "ok", files, reads: 0 } } as never);

  it("writes the checked text under the checked name, and the folder then lists it as a workflow", async () => {
    const h = host();
    const c = checkDraft(good(), []);
    if (!c.ok) throw new Error("draft");
    expect(await saveChecked(c, h)).toEqual({ ok: true, file: "nightly-tests.json" });
    const listed = readFolder((await h.read()).files);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ file: "nightly-tests.json", workflow: { name: "Nightly tests" } });
  });

  it("never replaces a file that is there: a name taken in the meantime is refused and the old text stays", async () => {
    const h = host([{ name: "nightly-tests.json", text: "mine" }]);
    // checked against a folder that did not have it yet
    const c = checkDraft(good(), []);
    if (!c.ok) throw new Error("draft");
    expect(await saveChecked(c, h)).toEqual({ ok: false, why: "exists" });
    expect((await h.read()).files).toEqual([{ name: "nightly-tests.json", text: "mine" }]);
  });

  it("is refused through a link, and the shell's other codes read as written", async () => {
    const h = new MockWorkflowsHost({ __manutMockWorkflows: { path: "/w", state: "link", files: [], reads: 0 } } as never);
    expect(await h.write("a.json", "{}")).toEqual({ ok: false, why: "link" });
    expect(await h.write("../a.json", "{}")).toEqual({ ok: false, why: "name" });
    expect(await h.write("a.json", "x".repeat(70000))).toEqual({ ok: false, why: "too_big" });
  });
});

describe("a save that finishes after the form was closed", () => {
  it("closes the form it came from, and only reads the folder again for one that was cancelled", () => {
    const calls: string[] = [];
    const onSaved = (f: string) => calls.push(`saved ${f}`);
    const refresh = () => calls.push("refresh");
    settleSave(true, "a.json", onSaved, refresh);
    expect(calls).toEqual(["saved a.json"]);
    calls.length = 0;
    // the person cancelled and opened a newer form: it must not be told, or it would close and lose its draft
    settleSave(false, "a.json", onSaved, refresh);
    expect(calls).toEqual(["refresh"]);
  });
});

describe("the webhook field (item 271b)", () => {
  it("writes the event the reader takes, and nothing when there is none", () => {
    const text = draftText(good({ webhook: "github.pull_request.opened" }));
    expect(JSON.parse(text).webhook).toBe("github.pull_request.opened");
    expect(readWorkflow("a.json", text)).toMatchObject({ workflow: { webhook: "github.pull_request.opened" } });
    expect(JSON.parse(draftText(good())).webhook).toBeUndefined();
    // a value that is not an event is not written, so the file stays one the reader takes
    expect(JSON.parse(draftText(good({ webhook: "x" as never }))).webhook).toBeUndefined();
  });
});

describe("editing a workflow in the form (item 271b)", () => {
  const original = (over: object = {}) => JSON.stringify({ name: "Nightly tests", project: "/Users/nam/code/shop-site", agent: "claude", steps: ["Run the tests."], schedule: { kind: "weekly", at: "02:00", weekdays: [1, 3] }, timeZone: "Asia/Bangkok", webhook: "stripe.payment_intent.succeeded", ...over });
  const workflowOf = (text: string): Workflow => {
    const f = readWorkflow("nightly.json", text);
    if (!("workflow" in f)) throw new Error("not a workflow");
    return f.workflow;
  };

  it("opens on what the file says, and writes the same fields back", () => {
    const wf = workflowOf(original());
    const d = draftOf(wf);
    expect(d).toMatchObject({ name: "Nightly tests", schedule: "weekly", at: "02:00", weekdays: [1, 3], timeZone: "Asia/Bangkok", webhook: "stripe.payment_intent.succeeded", steps: [say("Run the tests.")] });
    expect(readWorkflow("nightly.json", draftText(d))).toMatchObject({ workflow: { name: wf.name, project: wf.project, agent: wf.agent, steps: wf.steps, schedule: wf.schedule, timeZone: wf.timeZone, webhook: wf.webhook } });
    expect(draftOf(workflowOf(JSON.stringify({ name: "A", project: "/a/b", agent: "claude", steps: ["x"] })))).toMatchObject({ schedule: "none" });
    expect(draftOf(workflowOf(original({ schedule: { kind: "monthly", at: "08:30", day: "last" } })))).toMatchObject({ schedule: "monthly", day: "last" });
  });


  it("keeps the lane's level through an edit, and writes the one chosen (items 273 and 271c)", () => {
    const wf = workflowOf(original({ level: "edits_alone" }));
    expect(draftOf(wf).level).toBe("edits_alone");
    expect(JSON.parse(draftText(draftOf(wf))).level).toBe("edits_alone");
    // no level is written when the file had none, and a level a workflow may not name is never written
    expect(JSON.parse(draftText(draftOf(workflowOf(original())))).level).toBeUndefined();
    expect(JSON.parse(draftText({ ...draftOf(wf), level: "full" as never })).level).toBeUndefined();
    // chosen in the form: each of the three lower levels is written and read back, and none removes it
    for (const level of ["asks_every_time", "edits_alone", "edits_and_safe_commands"] as const) {
      expect(readWorkflow("a.json", draftText(withLevel(good(), level)))).toMatchObject({ workflow: { level } });
    }
    expect(JSON.parse(draftText(withLevel(draftOf(wf), ""))).level).toBeUndefined();
    // the top level, which pushes and deletes alone, is not one the form can write
    expect(JSON.parse(draftText(withLevel(good(), "everything_in_project" as never))).level).toBeUndefined();
  });

  it("keeps its file name when the name is changed, and is not a second workflow of its own name", () => {
    const existing = readFolder([{ name: "nightly.json", text: original() }, { name: "other.json", text: original({ name: "Other" }) }]);
    const own = checkDraft(good({ name: "Nightly tests" }), existing, "nightly.json");
    expect(own).toMatchObject({ ok: true, file: "nightly.json" });
    expect(checkDraft(good({ name: "Renamed" }), existing, "nightly.json")).toMatchObject({ ok: true, file: "nightly.json" });
    // but another file's name is still taken
    expect(checkDraft(good({ name: "other" }), existing, "nightly.json")).toMatchObject({ ok: false, why: "duplicate", detail: "other.json" });
  });

  it("replaces the file, which the folder then lists with a new digest the person has not allowed", async () => {
    const text = original();
    const h = new MockWorkflowsHost({ __manutMockWorkflows: { path: "/w", state: "ok", files: [{ name: "nightly.json", text }], reads: 0 } } as never);
    const before = workflowOf(text);
    const allowed = { "nightly.json": { digest: before.digest, project: before.project, at: 1 } };
    expect(standingOf(before, allowed)).toBe("allowed");
    const c = checkDraft({ ...draftOf(before), steps: [say("Run the tests."), say("Then deploy.")] }, readFolder((await h.read()).files), "nightly.json");
    if (!c.ok) throw new Error("draft");
    expect(await saveEdit(c, before, h)).toEqual({ ok: true, file: "nightly.json" });
    const after = readFolder((await h.read()).files)[0] as { workflow: Workflow };
    expect(after.workflow.steps).toEqual([{ kind: "say", text: "Run the tests." }, { kind: "say", text: "Then deploy." }]);
    expect(after.workflow.digest).not.toBe(before.digest);
    // item 91: an edit is a new text and must be allowed again
    expect(standingOf(after.workflow, allowed)).toBe("changed");
  });

  it("is refused when the file changed elsewhere since the card was drawn, and that text stays", async () => {
    const h = new MockWorkflowsHost({ __manutMockWorkflows: { path: "/w", state: "ok", files: [{ name: "nightly.json", text: original({ name: "Edited elsewhere" }) }], reads: 0 } } as never);
    const before = workflowOf(original());
    const c = checkDraft(draftOf(before), [], "nightly.json");
    if (!c.ok) throw new Error("draft");
    expect(await saveEdit(c, before, h)).toEqual({ ok: false, why: "changed" });
    expect(JSON.parse((await h.read()).files[0]!.text!).name).toBe("Edited elsewhere");
  });

  it("never makes a file that is gone, and never writes under another name than the card's", async () => {
    const h = new MockWorkflowsHost({ __manutMockWorkflows: { path: "/w", state: "ok", files: [], reads: 0 } } as never);
    const before = workflowOf(original());
    const c = checkDraft(draftOf(before), [], "nightly.json");
    if (!c.ok) throw new Error("draft");
    expect(await saveEdit(c, before, h)).toEqual({ ok: false, why: "missing" });
    expect((await h.read()).files).toEqual([]);
    expect(await saveEdit(c, { ...before, file: "other.json" }, h)).toEqual({ ok: false, why: "name" });
    const link = new MockWorkflowsHost({ __manutMockWorkflows: { path: "/w", state: "link", files: [], reads: 0 } } as never);
    expect(await link.replace("a.json", "{}", "0")).toEqual({ ok: false, why: "link" });
    expect(await link.replace("../a.json", "{}", "0")).toEqual({ ok: false, why: "name" });
  });
});

describe("ask, wait and if steps in the form (item 271c)", () => {
  const rich = (): Draft => ({
    ...good(),
    steps: [say("Run the tests."), { ...blankStep("ask"), text: "Look at the list. Go on?" }, { ...blankStep("wait"), minutes: "30" }, { ...blankStep("if"), has: "ALL PASS", yes: "5", no: "end" }, say("Write a summary.")],
  });

  it("writes each kind the way file.ts reads it, and the page's reader gives back the steps that were typed", () => {
    const text = draftText(rich());
    expect(JSON.parse(text).steps).toEqual(["Run the tests.", { ask: "Look at the list. Go on?" }, { wait: 30 }, { if: "ALL PASS", yes: 5, no: "end" }, "Write a summary."]);
    expect(readWorkflow("a.json", text)).toMatchObject({
      workflow: { steps: [{ kind: "say" }, { kind: "ask", text: "Look at the list. Go on?" }, { kind: "wait", minutes: 30 }, { kind: "if", has: "ALL PASS", yes: 5, no: "end" }, { kind: "say" }] },
    });
    expect(checkDraft(rich(), [])).toMatchObject({ ok: true });
  });

  it("opens a workflow with every kind of step on those steps and writes the very same steps back, so an edit never flattens one", () => {
    const wf = (() => {
      const f = readWorkflow("a.json", draftText(rich()));
      if (!("workflow" in f)) throw new Error("not a workflow");
      return f.workflow;
    })();
    const d = draftOf(wf);
    expect(d.steps.map((s) => s.kind)).toEqual(["say", "ask", "wait", "if", "say"]);
    expect(d.steps[3]).toMatchObject({ has: "ALL PASS", yes: "5", no: "end" });
    expect(draftText(d)).toBe(draftText(rich()));
  });

  it("refuses what the reader refuses: a wait that is not whole minutes in range, an if with no words, a jump back or past the end, a first step that is not a message", () => {
    const why = (steps: Draft["steps"]) => {
      const c = checkDraft(good({ steps }), []);
      return c.ok ? "ok" : c.why;
    };
    const wait = (minutes: string) => ({ ...blankStep("wait"), minutes });
    expect(why([say("a"), wait("")])).toBe("stepform");
    expect(why([say("a"), wait("0")])).toBe("stepform");
    expect(why([say("a"), wait("1441")])).toBe("stepform");
    expect(why([say("a"), wait("1.5")])).toBe("stepform");
    expect(why([say("a"), wait("1440")])).toBe("ok");
    expect(why([say("a"), { ...blankStep("if"), has: "  ", yes: "end", no: "end" }])).toBe("stepform");
    // an if at step 2 may go to step 3 or later, or end; to itself, back or past the last step it may not
    const jump = (yes: string) => why([say("a"), { ...blankStep("if"), has: "x", yes }, say("c")]);
    expect(jump("3")).toBe("ok");
    expect(jump("2")).toBe("jump");
    expect(jump("1")).toBe("jump");
    expect(jump("4")).toBe("jump");
    expect(jump("999")).toBe("jump");
    expect(jump("later")).toBe("jump");
    expect(why([{ ...blankStep("ask"), text: "Ready?" }, say("a")])).toBe("first");
    // the form never lets the first step become another kind, so the one way to that refusal is closed
    expect(withStep(emptyDraft(), 0, { kind: "wait" }).steps[0]!.kind).toBe("say");
    expect(withStep({ ...emptyDraft(), steps: [say("a"), say("b")] }, 1, { kind: "ask" }).steps[1]!.kind).toBe("ask");
  });

  it("an if step added to the form ends the run on both answers, which the file takes", () => {
    const d = withNewStep(withNewStep(good({ steps: [say("a")] })), "if");
    expect(d.steps[2]).toMatchObject({ kind: "if", yes: "end", no: "end" });
    // with words to look for it is a step the file takes (the blank message before it is left out); without them the reader refuses it
    expect(checkDraft({ ...d, steps: d.steps.map((s) => (s.kind === "if" ? { ...s, has: "x" } : s)) }, [])).toMatchObject({ ok: true });
    expect(checkDraft(d, [])).toMatchObject({ ok: false, why: "stepform" });
  });

  it("writes a jump as the number of the step that is written, past a blank step before its target", () => {
    // form steps: 1 a, 2 if -> 4, 3 blank (not written), 4 c: the file has a, if, c and the jump must say 3
    const d = good({ steps: [say("a"), { ...blankStep("if"), has: "x", yes: "4", no: "end" }, say(""), say("c")] });
    expect(JSON.parse(draftText(d)).steps).toEqual(["a", { if: "x", yes: 3, no: "end" }, "c"]);
    expect(checkDraft(d, [])).toMatchObject({ ok: true });
    // a jump to the blank step itself lands on the next one written
    expect(JSON.parse(draftText({ ...d, steps: d.steps.map((s) => (s.kind === "if" ? { ...s, yes: "3" } : s)) })).steps[1]).toEqual({ if: "x", yes: 3, no: "end" });
  });

  it("removing a step moves the jumps after it down by one, so an if still goes to the step it went to", () => {
    const d = good({ steps: [say("a"), say("b"), { ...blankStep("if"), has: "x", yes: "5", no: "4" }, say("d"), say("e")] });
    const next = withoutStep(d, 1);
    expect(next.steps.map((s) => s.kind)).toEqual(["say", "if", "say", "say"]);
    // e was step 5 and is step 4 now; d was step 4 and is step 3
    expect(next.steps[1]).toMatchObject({ yes: "4", no: "3" });
    expect(JSON.parse(draftText(next)).steps[1]).toEqual({ if: "x", yes: 4, no: 3 });
    // a jump before the removed step, or to the end, is left as it was
    const kept = withoutStep(good({ steps: [say("a"), { ...blankStep("if"), has: "x", yes: "end", no: "3" }, say("c"), say("d")] }), 3);
    expect(kept.steps[1]).toMatchObject({ yes: "end", no: "3" });
  });

  it("keeps what was typed in a step's other fields when its kind changes and changes back", () => {
    let d = good({ steps: [say("a"), say("b")] });
    d = withStep(d, 1, { kind: "wait", minutes: "5" });
    d = withStep(d, 1, { kind: "say" });
    expect(d.steps[1]).toMatchObject({ kind: "say", text: "b", minutes: "5" });
    expect(JSON.parse(draftText(d)).steps).toEqual(["a", "b"]);
  });

  it("stays within the file's cap of steps whatever kind is added", () => {
    let d = emptyDraft();
    for (let i = 0; i < 40; i++) d = withNewStep(d, (["say", "ask", "wait", "if"] as const)[i % 4]);
    expect(d.steps).toHaveLength(STEPS_MAX);
  });
});

describe("renaming and deleting a workflow's file (item 271c)", () => {
  const text = JSON.stringify({ name: "Nightly tests", project: "/Users/nam/code/shop-site", agent: "claude", steps: ["Run the tests."] });
  const world = (files: { name: string; text: string }[] = [{ name: "nightly.json", text }], allowed: Record<string, unknown> = {}) =>
    new MockWorkflowsHost({ __manutMockWorkflows: { path: "/w", state: "ok", files, reads: 0, allowed } } as never);
  const cardOf = async (h: MockWorkflowsHost, file = "nightly.json"): Promise<Workflow> => {
    const f = readFolder((await h.read()).files).find((x) => x.file === file);
    if (!f || !("workflow" in f)) throw new Error("no card");
    return f.workflow;
  };

  it("checks a typed name as the shell does: .json added, a plain name, not its own, not one that is taken in any case", () => {
    const existing = readFolder([{ name: "nightly.json", text }, { name: "Other.json", why: "link" }]);
    expect(checkRename("weekly", "nightly.json", existing)).toEqual({ ok: true, file: "weekly.json" });
    expect(checkRename("  weekly.json ", "nightly.json", existing)).toEqual({ ok: true, file: "weekly.json" });
    expect(checkRename("nightly", "nightly.json", existing)).toEqual({ ok: false, why: "same" });
    expect(checkRename("OTHER", "nightly.json", existing)).toEqual({ ok: false, why: "exists" });
    for (const bad of ["", "  ", "../x", "a/b", "a b", ".hidden", "x".repeat(96), "ทดสอบ"]) expect(checkRename(bad, "nightly.json", existing), bad).toEqual({ ok: false, why: "name" });
    // 95 characters and .json is the longest the shell takes, 100 bytes
    expect(checkRename("x".repeat(95), "nightly.json", existing)).toMatchObject({ ok: true });
  });

  it("deletes the file, and its allowance with it, only while it is the text the card showed", async () => {
    const h = world(undefined, { "nightly.json": { digest: "a".repeat(64), project: "/p", at: 1 } });
    const card = await cardOf(h);
    expect(Object.keys(await h.allowed())).toEqual(["nightly.json"]);
    // changed elsewhere since the card was drawn: refused with the text and the allowance kept
    expect(await saveRemove({ file: "nightly.json", digest: "0".repeat(64) }, h)).toEqual({ ok: false, why: "changed" });
    expect((await h.read()).files).toHaveLength(1);
    expect(Object.keys(await h.allowed())).toEqual(["nightly.json"]);
    expect(await saveRemove(card, h)).toEqual({ ok: true });
    expect((await h.read()).files).toEqual([]);
    expect(await h.allowed()).toEqual({});
    // a second press finds nothing to delete
    expect(await saveRemove(card, h)).toEqual({ ok: false, why: "missing" });
  });

  it("renames the file with the same text under the new name and no allowance under either name", async () => {
    const h = world(undefined, { "nightly.json": { digest: "a".repeat(64), project: "/p", at: 1 } });
    const card = await cardOf(h);
    expect(Object.keys(await h.allowed())).toEqual(["nightly.json"]);
    const to = checkRename("weekly", "nightly.json", []);
    if (!to.ok) throw new Error("name");
    expect(await saveRename(to, card, h)).toEqual({ ok: true, file: "weekly.json" });
    const files = (await h.read()).files;
    expect(files).toEqual([{ name: "weekly.json", text }]);
    // the text is the same, so the digest is; the allowance was by name, so the card asks again (item 91)
    expect((await cardOf(h, "weekly.json")).digest).toBe(card.digest);
    expect(standingOf(await cardOf(h, "weekly.json"), await h.allowed())).not.toBe("allowed");
    expect(await h.allowed()).toEqual({});
  });

  it("never renames onto a file that is there, and says so with both files kept", async () => {
    const h = world([{ name: "nightly.json", text }, { name: "weekly.json", text: "mine" }]);
    const card = await cardOf(h);
    expect(await saveRename({ ok: true, file: "weekly.json" }, card, h)).toEqual({ ok: false, why: "exists" });
    expect((await h.read()).files).toEqual([{ name: "nightly.json", text }, { name: "weekly.json", text: "mine" }]);
  });

  it("refuses through a link, for a bad name and for a file that changed, as the shell does", async () => {
    const link = new MockWorkflowsHost({ __manutMockWorkflows: { path: "/w", state: "link", files: [], reads: 0 } } as never);
    expect(await link.remove("a.json", "0")).toEqual({ ok: false, why: "link" });
    expect(await link.rename("a.json", "b.json", "0")).toEqual({ ok: false, why: "link" });
    const h = world();
    expect(await h.remove("../a.json", "0")).toEqual({ ok: false, why: "name" });
    expect(await h.rename("nightly.json", "../b.json", "0")).toEqual({ ok: false, why: "name" });
    expect(await h.rename("nightly.json", "nightly.json", "0")).toEqual({ ok: false, why: "name" });
    expect(await h.rename("nightly.json", "b.json", "0".repeat(64))).toEqual({ ok: false, why: "changed" });
    expect((await h.read()).files).toEqual([{ name: "nightly.json", text }]);
  });
});
