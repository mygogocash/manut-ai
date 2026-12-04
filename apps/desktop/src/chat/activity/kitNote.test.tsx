// Kit's note (item 251c; docs/code-editor.md, "The owner's view of Kit's work"): in a lane's owner's view a turn is one line of what it
// did, which does not open, and every ask is its card, whole, the same as in the developer's view. Drawn with react-dom/server from a
// turn the real reducer built, as waitingLook.test.tsx does, in both views.
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Activity from "./Activity.slot";
import Cards from "../cards/Cards.slot";
import { initialState, reduce, type Action, type ActivityItem, type AppState } from "../../state/store";
import type { BridgeEvent, DiffFile } from "../../lib/protocol";
import { resetCodeView, setCodeView } from "../../code/codeView";
import { turnLineState, turnSummary } from "./turnLine";

const T0 = 1_800_000_000_000;
const LANE = "agent:s1";
const DIFF: DiffFile = { path: "src/checkout.tsx", kind: "update", lines: ["@@ -1,2 +1,3 @@", "-old line", "+new line"], added: 1, removed: 1 };

const events = (bot: string, end: BridgeEvent | null, ask = false): BridgeEvent[] => [
  { event: "turn.start", bot },
  { event: "thinking", bot, text: "Secret reasoning about the checkout" },
  { event: "tool.start", bot, tool_id: "t1", name: "patch", detail: "src/checkout.tsx" },
  { event: "tool.diff", bot, tool_id: "t1", files: [DIFF] },
  { event: "tool.end", bot, tool_id: "t1", name: "patch", ok: true, ms: 900 },
  { event: "tool.start", bot, tool_id: "t2", name: "terminal", detail: "pnpm test" },
  { event: "tool.end", bot, tool_id: "t2", name: "terminal", ok: true, ms: 4000 },
  { event: "plan", bot, items: [{ text: "Draw the QR", status: "completed" }] },
  ...(ask ? [{ event: "approval.request", bot, request_id: "r1", title: "Run", command: "pnpm add qrcode", choices: ["once", "deny"] } as BridgeEvent] : []),
  ...(end ? [end] : []),
];
const build = (bot: string, end: BridgeEvent | null, ask = false): AppState =>
  events(bot, end, ask).reduce((s, ev, i) => reduce(s, { type: "event", ev, now: T0 + i * 1000 } as Action), initialState());
const activity = (s: AppState, bot: string): ActivityItem => s.chats[bot]!.items.find((i): i is ActivityItem => i.kind === "activity")!;
const done: BridgeEvent = { event: "turn.end", bot: LANE, outcome: "done" };

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  resetCodeView();
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetCodeView();
});

const draw = (view: "owner" | "developer", s: AppState, bot = LANE, live = false) => {
  setCodeView(view);
  return renderToString(<Activity bot={bot} item={activity(s, bot)} live={live} />);
};

describe("a finished turn in the owner's view", () => {
  const s = build(LANE, done);

  it("is one line that does not open: no button, no details, no diff, no thinking and no todo list", () => {
    const html = draw("owner", s);
    expect(html).toContain('data-testid="activity"');
    expect(html).toContain('data-state="done"');
    expect(html).not.toContain("<button");
    expect(html).not.toContain("aria-expanded");
    for (const gone of ["activity-details", "activity-step", "diff-view", "thinking", 'data-testid="plan"', "Secret reasoning", "pnpm test", "src/checkout.tsx"]) expect(html, gone).not.toContain(gone);
  });

  it("says what it did in today's words, the same as the developer's line does", () => {
    const owner = draw("owner", s);
    expect(owner).toMatch(/Worked for [^<]* · 2 steps/);
    const developer = draw("developer", s);
    expect(developer).toMatch(/Worked for [^<]* · 2 steps/);
  });

  it("has no hover or click to open: the line is marked as the owner's for its style", () => {
    expect(draw("owner", s)).toContain("data-owner");
    expect(draw("developer", s)).not.toContain("data-owner");
  });
});

describe("the same turn in the developer's view", () => {
  it("is the line it always was: a button that opens to its steps, with the thinking and the todo list under it", () => {
    const html = draw("developer", build(LANE, done));
    expect(html).toContain("<button");
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('data-testid="thinking"');
    expect(html).toContain('data-testid="plan"');
  });
});

describe("a turn that failed", () => {
  const failed: BridgeEvent = { event: "turn.end", bot: LANE, outcome: "error", error: "the agent stopped answering" };
  it("says so in the owner's view with its reason, and the same in the developer's", () => {
    const s = build(LANE, failed);
    for (const view of ["owner", "developer"] as const) {
      const html = draw(view, s);
      expect(html, view).toContain('data-state="error"');
      expect(html, view).toContain("the agent stopped answering");
    }
    expect(draw("owner", s)).not.toContain("<button");
  });

  it("says a stopped turn as stopped", () => {
    const html = draw("owner", build(LANE, { event: "turn.end", bot: LANE, outcome: "interrupted" }));
    expect(html).toContain('data-state="interrupted"');
  });
});

describe("a turn that waits on an ask", () => {
  const s = build(LANE, null, true);
  it("keeps its still amber dot and its words in the owner's view, and still opens nothing", () => {
    const html = (setCodeView("owner"), renderToString(<Activity bot={LANE} item={activity(s, LANE)} live waiting />));
    expect(html).toContain('data-testid="activity-wait"');
    expect(html).toContain("Needs you");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("activity-details");
  });

  it("draws the ask's card whole and the same in both views", () => {
    const card = s.chats[LANE]!.items.find((i) => i.kind === "approval")!;
    setCodeView("owner");
    const owner = renderToString(<Cards bot={LANE} item={card as never} />);
    setCodeView("developer");
    const developer = renderToString(<Cards bot={LANE} item={card as never} />);
    expect(owner).toContain("pnpm add qrcode");
    expect(owner).toBe(developer);
  });

  it("never lets the cards' own file depend on the view, so no view can hide an ask", () => {
    const here = new URL(".", import.meta.url).pathname;
    for (const file of ["../cards/Cards.slot.tsx", "../cards/ThreadNotes.tsx"]) {
      const src = readFileSync(here + file, "utf8");
      expect(src, file).not.toMatch(/codeView|ownerLane|viewChoice/);
    }
  });
});

describe("only a lane has an owner's view", () => {
  it("draws Buddy's chat and any other chat as it always did, whatever the choice", () => {
    const s = build("kami", { event: "turn.end", bot: "kami", outcome: "done" });
    const html = draw("owner", s, "kami");
    expect(html).toContain("<button");
    expect(html).toContain('data-testid="thinking"');
    expect(html).not.toContain("data-owner");
  });
});

describe("the words of a turn's line", () => {
  it("are one function both views read, by state", () => {
    expect(turnLineState({ outcome: undefined }, false)).toBe("done");
    expect(turnLineState({ outcome: "error" }, false)).toBe("error");
    expect(turnLineState({ outcome: "error" }, true)).toBe("live");
    expect(turnSummary("done", "1m", 0)).toBe("Worked for 1m");
    expect(turnSummary("done", "1m", 1)).toBe("Worked for 1m · 1 step");
    expect(turnSummary("done", "1m", 6)).toBe("Worked for 1m · 6 steps");
    expect(turnSummary("error", "1m", 2, "boom")).toContain(" · boom");
    expect(turnSummary("live", "1m", 2)).toBe("");
  });
});
