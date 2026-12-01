import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { propertyOptions } from "../../../../test/property-options";
import { parseAllowances, standingOf } from "../workflows/allow";
import { readWorkflow } from "../workflows/file";

const words = fc.array(fc.constantFrom(...Array.from("aAbB 0123ทดสอบ例子")), { maxLength: 40 }).map((xs) => xs.join(""));
const workflow = fc.record({
  name: words.map((s) => `Task ${s}`),
  project: fc.integer({ min: 1, max: 100_000 }).map((n) => `/code/project-${n}`),
  steps: fc.array(words.map((s) => `Do ${s}`), { minLength: 1, maxLength: 5 }),
}).map((v) => ({ version: 1, agent: "claude", ...v }));

// Item 91 binds what a person read to exact bytes, even when an edit preserves the parsed steps.
describe("workflow allowance properties from item 91", () => {
  it("accepts the exact bytes and invalidates every generated whitespace edit or renamed file", () => {
    fc.assert(fc.property(workflow, fc.integer({ min: 1, max: 6 }), (data, blanks) => {
      const text = JSON.stringify(data);
      const first = readWorkflow("daily.json", text);
      const changed = readWorkflow("daily.json", `${text}${"\n".repeat(blanks)}`);
      expect(first).toHaveProperty("workflow");
      expect(changed).toHaveProperty("workflow");
      if (!("workflow" in first) || !("workflow" in changed)) throw new Error("Generated workflow must be valid.");
      const allowed = parseAllowances(JSON.stringify({ "daily.json": {
        digest: first.workflow.digest, project: data.project, at: 1,
      } }));
      expect(standingOf(first.workflow, allowed)).toBe("allowed");
      expect(changed.workflow.steps).toEqual(first.workflow.steps);
      expect(standingOf(changed.workflow, allowed)).toBe("changed");
      expect(standingOf({ ...first.workflow, file: "renamed.json" }, allowed)).toBe("not_allowed");
    }), propertyOptions);
  });

  it("allows nothing when a persisted allowance loses any required contract field", () => {
    fc.assert(fc.property(workflow, fc.constantFrom("digest", "project", "at"), (data, missing) => {
      const parsed = readWorkflow("daily.json", JSON.stringify(data));
      if (!("workflow" in parsed)) throw new Error("Generated workflow must be valid.");
      const allowance: Record<string, unknown> = { digest: parsed.workflow.digest, project: data.project, at: 1 };
      delete allowance[missing];
      const allowed = parseAllowances(JSON.stringify({ "daily.json": allowance }));
      expect(standingOf(parsed.workflow, allowed)).toBe("not_allowed");
    }), propertyOptions);
  });

  it("refuses invisible characters in a generated step rather than approving unseen text", () => {
    fc.assert(fc.property(workflow, fc.constantFrom("\u0000", "\u202e", "\u200b", "\ufeff", "\ud800"), (data, hidden) => {
      const changed = { ...data, steps: [...data.steps, `Check${hidden}this`] };
      expect(readWorkflow("daily.json", JSON.stringify(changed))).toMatchObject({ why: "unseen" });
    }), propertyOptions);
  });
});
