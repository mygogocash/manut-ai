// While a turn waits on its card nothing is being worked on (item 167b; docs/motion.md: only work in progress loops, and approvals do not
// bounce): no working ring turns beside the face, no spinner spins on the activity line and its words do not shimmer, and in the ring's
// place the face asks (item 322: its hand up and still) under the still amber dot. Drawn with react-dom/server as the other component
// tests are.
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import Activity from "../activity/Activity.slot";
import { initialState, reduce, type Action, type ActivityItem, type AppState } from "../../state/store";
import type { BridgeEvent } from "../../lib/protocol";
import { LiveFace } from "./Typing";
import { ANSWER_FACE } from "./faceSize";
import { Bubble } from "./Bubble";
import { liveFaceRow, turnWaits } from "./liveFace";

const mark = <span className="agent-mark">K</span>;
const T0 = 1_800_000_000_000;

describe("the face of the live run", () => {
  it("turns the working ring while the turn works, and wears no waiting look", () => {
    const html = renderToString(<LiveFace bot="agent:s1" face={mark} />);
    expect(html).toContain('class="ui-ring"');
    expect(html).toContain('data-testid="face-ring"');
    expect(html).not.toContain('data-s="ask"');
    expect(html).not.toContain("face-waiting");
  });

  it("draws no ring while the turn waits on a card: the still amber dot sits over the face, which stays", () => {
    const html = renderToString(<LiveFace bot="agent:s1" face={mark} waiting />);
    // the box the ring would turn in stays, so nothing moves; the arc that turns is not drawn
    expect(html).not.toMatch(/class="ui-ring"/);
    expect(html).not.toContain("face-ring");
    expect(html).toContain(`<span class="ui-ring-w ui-wait dot" data-s="ask" style="width:${ANSWER_FACE}px;height:${ANSWER_FACE}px" data-testid="face-waiting">`);
    // an agent mark has no hand to raise: the dot alone says it waits
    expect(html).toContain('class="agent-mark"');
    // nothing of the old waiting look is left to breathe
    expect(html).not.toMatch(/class="(fr|b-ask|face)"/);
  });

  it("draws a member's own face asking, its hand up, under the dot", () => {
    const html = renderToString(<LiveFace bot="kami" waiting />);
    expect(html).toContain('data-testid="face-waiting"');
    expect(html).toContain(`<span class="ui-av msg-face" style="width:${ANSWER_FACE}px;height:${ANSWER_FACE}px" data-face="kami" data-s="ask" aria-hidden="true">`);
    expect(html).toMatch(/<svg [^>]*class="mf" data-s="ask"/);
    // the face is the drawn one, its hand up: the ask's raised right hand
    expect(html).toContain('class="mf-hr"');
    // and working, it is the working face in the ring
    expect(renderToString(<LiveFace bot="kami" />)).not.toContain('data-s="ask"');
  });

  it("is the same in a streaming bubble, whose face wore the ring while the answer was written", () => {
    const item = { kind: "assistant" as const, text: "I will install it." };
    const props = { item, streaming: true, bot: "agent:s1", face: true, faceEl: mark, live: true };
    expect(renderToString(<Bubble {...props} />)).toContain('class="ui-ring"');
    const waiting = renderToString(<Bubble {...props} waiting />);
    expect(waiting).not.toMatch(/class="ui-ring"/);
    expect(waiting).toContain('class="ui-ring-w ui-wait dot" data-s="ask"');
    // a bubble that is not the live one never wore a ring, and wears no waiting look either
    expect(renderToString(<Bubble {...props} live={false} waiting />)).not.toContain('data-s="ask"');
  });
});

describe("the activity line of a turn", () => {
  const turn = (waits: boolean): ActivityItem => {
    let s: AppState = initialState();
    const evs: BridgeEvent[] = [
      { event: "turn.start", bot: "agent:s1" },
      { event: "tool.start", bot: "agent:s1", tool_id: "t1", name: "terminal", detail: "ls" },
      ...(waits ? [{ event: "approval.request", bot: "agent:s1", request_id: "r1", title: "Run", command: "pnpm add qrcode", choices: ["once", "deny"] } as BridgeEvent] : []),
    ];
    evs.forEach((ev, i) => (s = reduce(s, { type: "event", ev, now: T0 + i * 100 } as Action)));
    expect(turnWaits(s.chats["agent:s1"])).toBe(waits);
    return s.chats["agent:s1"].items.find((i): i is ActivityItem => i.kind === "activity")!;
  };

  it("shows the status capsule's grid for the step and shimmers while the turn works (item 168): the grid is where the spinner was", () => {
    const html = renderToString(<Activity bot="agent:s1" item={turn(false)} live waiting={false} />);
    expect(html).toContain('data-testid="activity-capsule"');
    expect(html).toContain('data-s="running"');
    expect(html).not.toContain("ui-spin");
    expect(html).toContain("act-tick mo-shimmer");
    expect(html).not.toContain("act-wait");
    expect(html).not.toContain("data-waiting");
  });

  it("keeps the spinner for a step that is none of the capsule's five: asking a subagent", () => {
    let s: AppState = initialState();
    [
      { event: "turn.start", bot: "agent:s1" },
      { event: "tool.start", bot: "agent:s1", tool_id: "t1", name: "delegate_task", detail: "Count lines of b.txt" },
    ].forEach((ev, i) => (s = reduce(s, { type: "event", ev: ev as BridgeEvent, now: T0 + i * 100 } as Action)));
    const item = s.chats["agent:s1"].items.find((i): i is ActivityItem => i.kind === "activity")!;
    const html = renderToString(<Activity bot="agent:s1" item={item} live waiting={false} />);
    expect(html).toContain("ui-spin");
    expect(html).not.toContain("capsule-g");
    expect(html).toContain("act-tick mo-shimmer");
  });

  it("has no spinner and no shimmer while the turn waits on its card: a still amber dot, and the words Needs you", () => {
    const html = renderToString(<Activity bot="agent:s1" item={turn(true)} live waiting />);
    expect(html).not.toContain("ui-spin");
    // and no capsule either: a wait is no work in progress, so the grid does not stand where the amber dot does (item 168)
    expect(html).not.toContain("capsule-g");
    expect(html).not.toContain("mo-shimmer");
    expect(html).toContain('data-testid="activity-wait"');
    expect(html).toContain('data-waiting="true"');
    expect(html).toContain("Needs you");
  });

  it("keeps the one face of the live run on the line beside an open card, which is the face that waits", () => {
    let s: AppState = initialState();
    [
      { event: "turn.start", bot: "kami" },
      { event: "tool.start", bot: "kami", tool_id: "t1", name: "terminal", detail: "ls" },
      { event: "approval.request", bot: "kami", request_id: "r1", title: "Run", command: "rm x", choices: ["once", "deny"] },
    ].forEach((ev, i) => (s = reduce(s, { type: "event", ev: ev as BridgeEvent, now: T0 + i * 100 } as Action)));
    const chat = s.chats.kami;
    expect(liveFaceRow(chat.items as never, chat.turn, false)).toBe("activity");
    expect(turnWaits(chat)).toBe(true);
  });
});
