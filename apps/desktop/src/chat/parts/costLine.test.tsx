// What a chat and each of its turns used, drawn where the canvas puts it (item 247): the header's cost line, and the end of each
// turn's activity line (which is also a lane's trace). Drawn with react-dom/server as the other component tests are.
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import Activity from "../activity/Activity.slot";
import { initialState, reduce, type Action, type ActivityItem, type AppState } from "../../state/store";
import type { BridgeEvent, TurnUsage } from "../../lib/protocol";
import { CostLine } from "./Header";
import { spentWords, usageWords } from "./costWords";

const T0 = 1_800_000_000_000;
/** Extracts visible text from `renderToString` markup without single-pass regex tag stripping. */
function text(html: string): string {
  let out = "";
  let depth = 0;
  for (const ch of html) {
    if (ch === "<") depth += 1;
    else if (ch === ">" && depth > 0) depth -= 1;
    else if (depth === 0) out += ch;
  }
  return out.replaceAll("&#x27;", "'");
}

describe("the words for what was used", () => {
  it("writes money from integer satang first, then tokens, each only when reported", () => {
    expect(spentWords({ turns: 2, costSatang: 5 })).toBe("฿0.05");
    expect(spentWords({ turns: 1, tokens: 43405 })).toBe("43,405 tokens");
    expect(spentWords({ turns: 3, costSatang: 12900, tokens: 1200 })).toBe("฿129 · 1,200 tokens");
    expect(spentWords({ turns: 1 })).toBe("");
    expect(spentWords(undefined)).toBe("");
    expect(usageWords({ input_tokens: 43392, output_tokens: 13 })).toBe("43,405 tokens");
    expect(usageWords({ cost_satang: 3 })).toBe("฿0.03");
    expect(usageWords(undefined)).toBe("");
  });
});

describe("the header's cost line", () => {
  it("says what the chat's answers used since it was opened, with how many in its title", () => {
    const html = renderToString(<CostLine spent={{ turns: 2, costSatang: 5 }} />);
    expect(html).toContain('data-testid="head-cost"');
    expect(text(html)).toBe("Since opened: ฿0.05");
    expect(html).toContain("over 2 answers");
  });

  it("draws nothing while no turn reported anything: nothing reported is not ฿0", () => {
    expect(renderToString(<CostLine spent={undefined} />)).toBe("");
    expect(renderToString(<CostLine spent={{ turns: 1 }} />)).toBe("");
  });
});

describe("a turn's activity line", () => {
  const ended = (usage?: TurnUsage, outcome: "done" | "error" = "done"): ActivityItem => {
    let s: AppState = initialState();
    const bot = "agent:s1";
    const evs: BridgeEvent[] = [
      { event: "turn.start", bot },
      { event: "tool.start", bot, tool_id: "t1", name: "terminal", detail: "ls" },
      { event: "tool.end", bot, tool_id: "t1", name: "terminal", ok: true, ms: 400 },
      { event: "turn.end", bot, outcome, ...(outcome === "error" ? { error: "overloaded" } : {}), ...(usage ? { usage } : {}) },
    ];
    evs.forEach((ev, i) => (s = reduce(s, { type: "event", ev, now: T0 + i * 1000 } as Action)));
    return s.chats[bot].items.find((i): i is ActivityItem => i.kind === "activity")!;
  };
  const line = (item: ActivityItem) => {
    const html = renderToString(<Activity bot="agent:s1" item={item} live={false} />);
    return text(html.match(/data-testid="activity-text">(.*?)<\/span>/)![1]);
  };

  it("ends with what the turn used, as its runtime reported", () => {
    expect(line(ended({ input_tokens: 43392, output_tokens: 13 }))).toBe("Worked for 3s · 1 step · 43,405 tokens");
    expect(line(ended({ cost_satang: 3, input_tokens: 900, output_tokens: 100 }))).toBe("Worked for 3s · 1 step · ฿0.03 · 1,000 tokens");
    expect(line(ended({ cost_satang: 2 }, "error"))).toContain("overloaded · ฿0.02");
  });

  it("is as it was for a turn that reported nothing", () => {
    expect(line(ended())).toBe("Worked for 3s · 1 step");
  });
});
