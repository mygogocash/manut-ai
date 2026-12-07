import { describe, expect, it } from "vitest";
import { isPlanLimit, planLimitSaid, planResetsAt } from "./planLimit";
import { failureKindOf } from "../jobs/rules";

// Item 293: a job stops when the person's own plan is at its limit, and nothing moves it to the AI budget (the owner, 6 Dec 2026).
const time = (ms: number) => `T${ms}`;

describe("a turn that failed at the plan's limit", () => {
  // made-up failure words in the shapes the agents use; the reset time is a made-up one
  const LIMITS = [
    "Claude AI usage limit reached|1795420800",
    "You've hit your limit · resets 3pm (Asia/Bangkok)",
    "5-hour limit reached ∙ resets 3pm",
    "Weekly limit reached",
    "You've hit your usage limit. Try again in 2 hours.",
    "error: usage_limit_exceeded",
    "You're out of extra usage",
  ];

  it("is read as a plan at its limit, which a helper also reads as trouble that is not its own", () => {
    for (const words of LIMITS) expect([words, isPlanLimit(words), failureKindOf(words)]).toEqual([words, true, "infra"]);
  });

  it("says the app's own sentence: the job stopped, uses nothing from the AI budget, and is sent again by the person", () => {
    const said = planLimitSaid("You've hit your limit · resets 3pm", time);
    expect(said).toBe("Your plan is at its limit, so this job stopped. It uses nothing from the AI budget. Send it again when your plan resets.");
    // no offer to spend the budget instead, in any of the sentences
    for (const words of LIMITS) expect(planLimitSaid(words, time)).not.toMatch(/use the AI budget for/i);
  });

  it("names when the plan comes back when the agent gave the time", () => {
    expect(planResetsAt("Claude AI usage limit reached|1795420800")).toBe(1_795_420_800_000);
    expect(planLimitSaid("Claude AI usage limit reached|1795420800", time)).toBe(
      "Your plan is at its limit until T1795420800000, so this job stopped. It uses nothing from the AI budget. Send it again then.",
    );
    expect(planResetsAt("You've hit your limit")).toBeUndefined();
  });

  it("leaves every other failure as the agent said it, a short rate limit among them", () => {
    for (const words of ["429 Too Many Requests", "Overloaded", "The tests failed", "Prompt is too long"]) {
      expect([words, isPlanLimit(words), planLimitSaid(words, time)]).toEqual([words, false, words]);
    }
  });
});
