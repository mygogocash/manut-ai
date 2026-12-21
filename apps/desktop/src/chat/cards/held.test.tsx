// What an approval card shows for a lane whose asks another window holds (item 163e): the card keeps what it says, and loses its buttons
// and its number keys, so an ask never has two sets. The settlement entry refuses a press from it as well (settleOnce.test.ts).
import { afterEach, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang } from "../../i18n";
import type { ApprovalItem, ClarifyItem } from "../../state/store";
import { holdAsks, resetAskDisplay } from "../../windows/askDisplay";
import { LIMITS } from "../../windows/types";
import Cards from "./Cards.slot";

const ask: ApprovalItem = { kind: "approval", id: "approval-r1", ts: 1_795_396_200, request_id: "r1", title: "Run the tests", command: "pnpm test", choices: ["once", "session", "deny"], passOn: true };
const multiQuestion: ClarifyItem = { kind: "clarify", id: "clarify-m1", ts: 1_795_396_201, request_id: "m1", question: "Which checks?", choices: ["Lint", "Tests"], multi: true };
const interview: ClarifyItem = {
  kind: "clarify",
  id: "clarify-iv1",
  ts: 1_795_396_202,
  request_id: "iv1",
  question: "",
  questions: [
    { qid: "a", question: "Target?", choices: ["Staging", "Prod"] },
    { qid: "b", question: "Checks?", choices: ["Lint", "Tests"], multi_select: true },
  ],
};
const overLimitInterview: ClarifyItem = {
  kind: "clarify",
  id: "clarify-iv-big",
  ts: 1_795_396_203,
  request_id: "iv-big",
  question: "",
  questions: Array.from({ length: LIMITS.questions + 1 }, (_, i) => ({ qid: `q${i}`, question: `Question ${i}?` })),
};

afterEach(() => {
  resetAskDisplay();
  setLang("en");
});

describe("a card whose lane is shown in a window of its own", () => {
  it("shows the ask whole with no button and no key, and says where to answer it", () => {
    setLang("en");
    holdAsks("agent:lane-1");
    const html = renderToString(<Cards bot="agent:lane-1" item={ask} />);
    expect(html).toContain("pnpm test");
    expect(html).toMatch(/data-testid="card-elsewhere"[^>]*>Answer this in the other window</);
    expect(html).not.toContain("data-choice");
    expect(html).not.toContain("aria-keyshortcuts");
    expect(html).not.toContain("card-ask-owner");
    expect(html).not.toContain("card-keys");
  });

  it("is as it was for any other lane, and for this one once the window gives its asks back", () => {
    setLang("en");
    const release = holdAsks("agent:lane-1");
    const other = renderToString(<Cards bot="agent:lane-2" item={ask} />);
    expect(other).toContain('data-choice="deny"');
    expect(other).toContain('data-choice="once"');
    expect(other).toContain('data-choice="session"');
    expect(other).not.toContain("card-elsewhere");
    release();
    const back = renderToString(<Cards bot="agent:lane-1" item={ask} />);
    expect(back).toContain('data-choice="once"');
    expect(back).not.toContain("card-elsewhere");
  });

  it("says it in the app's language", () => {
    holdAsks("agent:lane-1");
    setLang("ko");
    expect(renderToString(<Cards bot="agent:lane-1" item={ask} />)).toContain("다른 창에서 답해 주세요");
    setLang("ja");
    expect(renderToString(<Cards bot="agent:lane-1" item={ask} />)).toContain("もう一方のウィンドウで答えてください");
    setLang("zh");
    expect(renderToString(<Cards bot="agent:lane-1" item={ask} />)).toContain("请在另一个界面中回答");
  });

  it("hides controls for multi-pick and interview questions while held, restores them on release, and keeps over-limit questions answerable in main (item 265b)", () => {
    setLang("en");
    const release = holdAsks("agent:lane-1");
    const multiHeld = renderToString(<Cards bot="agent:lane-1" item={multiQuestion} />);
    expect(multiHeld).toContain("Which checks?");
    expect(multiHeld).toMatch(/data-testid="card-elsewhere"[^>]*>Answer this in the other window</);
    expect(multiHeld).not.toContain('role="checkbox"');

    const ivHeld = renderToString(<Cards bot="agent:lane-1" item={interview} />);
    expect(ivHeld).toContain("Target?");
    expect(ivHeld).toMatch(/data-testid="card-elsewhere"[^>]*>Answer this in the other window</);
    expect(ivHeld).not.toContain('type="submit"');

    // Over-limit interviews stay words-only in the second window, so main's card keeps its Submit control even while held.
    const bigHeld = renderToString(<Cards bot="agent:lane-1" item={overLimitInterview} />);
    expect(bigHeld).not.toContain("card-elsewhere");
    expect(bigHeld).toContain('type="submit"');

    // Releasing the lane brings interactive controls back cleanly in main.
    release();
    const multiBack = renderToString(<Cards bot="agent:lane-1" item={multiQuestion} />);
    expect(multiBack).toContain('role="checkbox"');
    expect(multiBack).not.toContain("card-elsewhere");
    const ivBack = renderToString(<Cards bot="agent:lane-1" item={interview} />);
    expect(ivBack).toContain('type="submit"');
    expect(ivBack).not.toContain("card-elsewhere");
  });
});
