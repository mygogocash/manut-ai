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

  // The window draws a question with controls only when the protocol can carry its ids and its words fit one row whole
  // (`windowQuestionParts`); one it shows as words must stay answerable here, or nobody could answer it (item 265b).
  it("keeps controls in main for a question the window can only show as words: an id the protocol cannot carry, or words over one row (item 265b)", () => {
    setLang("en");
    holdAsks("agent:lane-1");
    const held = (item: ClarifyItem) => renderToString(<Cards bot="agent:lane-1" item={item} />).includes("card-elsewhere");
    const bytes = (s: string) => new TextEncoder().encode(s).length;
    // a request id of 200 bytes is over `idBytes`
    const longRequest: ClarifyItem = { ...multiQuestion, id: "clarify-long", request_id: "r".repeat(200) };
    expect(bytes(longRequest.request_id)).toBe(200);
    const html = renderToString(<Cards bot="agent:lane-1" item={longRequest} />);
    expect(html).not.toContain("card-elsewhere");
    expect(html).toContain('role="checkbox"');
    // the limit itself is carried, and one byte over it is not, for the request id and the item's own id alike
    expect(held({ ...multiQuestion, request_id: "r".repeat(LIMITS.idBytes) })).toBe(true);
    expect(held({ ...multiQuestion, request_id: "r".repeat(LIMITS.idBytes + 1) })).toBe(false);
    expect(held({ ...multiQuestion, id: "c".repeat(LIMITS.idBytes) })).toBe(true);
    expect(held({ ...multiQuestion, id: "c".repeat(LIMITS.idBytes + 1) })).toBe(false);
    // An empty request id, or an id with a lone surrogate of either kind, is one the protocol refuses (`carriesId`), so main keeps those
    // too; a surrogate pair is one character, and an emoji in either id is carried and held.
    expect(held({ ...multiQuestion, request_id: "" })).toBe(false);
    expect(held({ ...multiQuestion, request_id: "r\uD83D" })).toBe(false);
    expect(held({ ...multiQuestion, request_id: "r\uDE00" })).toBe(false);
    expect(held({ ...multiQuestion, id: "clarify-\uD83D" })).toBe(false);
    expect(held({ ...multiQuestion, id: "clarify-\uD83D\uDE00", request_id: "\uD83D\uDE00" })).toBe(true);
    // words that fill one row exactly are drawn there, and one byte more is refused there, so main keeps that question
    const choices = "\nLint\nTests";
    const worded = (total: number): ClarifyItem => ({ ...multiQuestion, question: "x".repeat(total - choices.length) });
    expect(held(worded(LIMITS.textBytes))).toBe(true);
    expect(held(worded(LIMITS.textBytes + 1))).toBe(false);
  });
});
