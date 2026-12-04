// The form that writes a workflow (item 271): the file it writes is one the page reads as a workflow, a draft it refuses is
// refused for the reader's own reason, a file name never meets a file already there, and saving writes through the host only.
import { describe, expect, it } from "vitest";
import { checkDraft, draftText, emptyDraft, fileNameFor, saveChecked, settleSave, touched, withDay, withNewStep, withoutStep, withStep, type Draft } from "./form";
import { readFolder, readWorkflow, STEPS_MAX } from "./file";
import { MockWorkflowsHost } from "./host";

const good = (over: Partial<Draft> = {}): Draft => ({ ...emptyDraft(), name: "Nightly tests", project: "/Users/nam/code/shop-site", agent: "claude", steps: ["Run the tests.", "  ", "Fix them. "], ...over });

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
    expect(why(good({ steps: ["", "  "] }))).toBe("steps");
    expect(why(good({ steps: ["x".repeat(4001)] }))).toBe("step");
    expect(why(good({ schedule: "daily", at: "25:00" }))).toBe("time");
    expect(why(good({ schedule: "weekly", weekdays: [] }))).toBe("weekdays");
    expect(why(good({ schedule: "monthly", day: "31" }))).toBe("day");
    expect(why(good({ schedule: "monthly", day: "abc" }))).toBe("day");
    expect(why(good({ schedule: "daily", timeZone: "Mars/Base" }))).toBe("zone");
  });

  it("refuses characters that do not show on screen, as a file would be", () => {
    const c = checkDraft(good({ steps: ["Run the tests.​"] }), []);
    expect(c).toMatchObject({ ok: false, why: "unseen" });
  });

  it("refuses more steps than a workflow holds", () => {
    expect(checkDraft(good({ steps: Array.from({ length: STEPS_MAX + 1 }, () => "x") }), [])).toMatchObject({ ok: false, why: "steps" });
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
    d = withStep(d, 0, "a");
    expect(touched(d)).toBe(true);
    d = withNewStep(d);
    expect(d.steps).toEqual(["a", ""]);
    expect(withoutStep(d, 0).steps).toEqual([""]);
    expect(withoutStep(withoutStep(d, 0), 0).steps).toEqual([""]);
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
