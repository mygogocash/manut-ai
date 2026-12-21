// @vitest-environment jsdom
// What a card does with focus and with the words typed in it (CodeRabbit on #969): an answer moves focus to the card's title before it
// disables or takes away the buttons, and the words typed for an ask are kept when the card is drawn from the other source (main's
// version counter and the core's generation differ for one ask) and dropped when the same source replaces the ask. The markup is
// laneCodeView.test.tsx's and SecondaryView.test.tsx's.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { MASK } from "../lib/secrets";
import type { ClarifyItem } from "../state/types";
import { questionRow, type AskStamper } from "./askRows";
import type { CoreFeed, FeedState } from "./coreFeed";
import { LaneView } from "./LaneView";
import { INTENT_ENVELOPE_BYTES, MAX_DRAFT_CHARS, type LaneActions, type LaneState } from "./laneActions";
import { byteLength, decodeIntent, LIMITS, PROTOCOL_VERSION, type ClarificationPayload, type ViewItem } from "./protocol";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const idle: LaneState = { text: "", sending: false, stopping: false, returning: false, note: null, answering: [], askNotes: {}, locked: false };
const actionsOf = (answer: LaneActions["answer"]): LaneActions => ({
  getState: () => idle,
  subscribe: () => () => {},
  type() {},
  append: () => false,
  putBack: async () => false,
  send: async () => ({ kind: "unavailable" }),
  stop: async () => ({ kind: "unavailable" }),
  answer,
  giveBack: async () => ({ kind: "unavailable" }),
  dispose() {},
});
const approval = (version: number): ViewItem => ({
  kind: "ask", askKind: "approval", itemId: "approval-r1", requestId: "r1", renderReceipt: `r-${version}`, presentationVersion: version,
  title: "Run the tests", exactAction: "pnpm test", options: [{ id: "deny", label: "Deny" }, { id: "once", label: "Allow once" }], state: "open",
});
const question = (version: number): ViewItem => ({
  kind: "ask", askKind: "clarification", itemId: "ask-r2", requestId: "r2", renderReceipt: `r-${version}`, presentationVersion: version,
  title: "Which folder?", exactAction: "", options: [{ id: "a", label: "src" }, { id: "other", label: "Something else" }], state: "open",
});

describe("a card in the lane's window", () => {
  let host: HTMLDivElement;
  let root: Root;
  const draw = (item: ViewItem | ViewItem[], opts: { core?: { asks: string[] } | null; answer?: LaneActions["answer"] } = {}) => {
    const items = Array.isArray(item) ? item : [item];
    const core = opts.core
      ? { state: { status: "live", rows: items, cut: false, older: "none", asks: new Set(opts.core.asks), answers: { answering: [], notes: {} }, olderRead: "idle", canOlder: false } as FeedState, answer: (async () => "unavailable") as CoreFeed["answer"], showOlder: async () => {} }
      : null;
    act(() => {
      root.render(
        createElement(LaneView, { view: { kind: "lane", title: "Fix the cart", draft: "", offset: 0, hasMore: false, items }, state: idle, waiting: false, actions: actionsOf(opts.answer ?? (async () => ({ kind: "unavailable" }))), codeView: "owner", core }),
      );
    });
  };
  const byTest = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const type = (input: HTMLInputElement, words: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, words);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

  beforeEach(() => {
    setLang("en");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("moves focus to its title when a keyboard press answers it, before the buttons are disabled", () => {
    const answer = vi.fn(async () => ({ kind: "unavailable" }) as never);
    draw(approval(1), { answer });
    const once = byTest("second-ask-once") as HTMLButtonElement;
    once.focus();
    expect(document.activeElement).toBe(once);
    act(() => once.click());
    expect(answer).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(document.querySelector(".lane-ask-title"));
  });

  it("keeps the words typed for a question when the card is drawn from the core instead of main, and drops them for a replaced ask", () => {
    draw(question(1));
    type(byTest("second-ask-words") as HTMLInputElement, "the docs folder");
    // the same ask, now from the core under its own generation counter
    draw(question(4), { core: { asks: ["ask-r2"] } });
    expect((byTest("second-ask-words") as HTMLInputElement).value).toBe("the docs folder");
    // the core replaced it: a new generation of the same source is a new ask
    draw(question(5), { core: { asks: ["ask-r2"] } });
    expect((byTest("second-ask-words") as HTMLInputElement).value).toBe("");
  });

  it("does not bring the words of a replaced ask back when the replacement later moves to the core (CodeRabbit on #1016)", () => {
    draw(question(1));
    type(byTest("second-ask-words") as HTMLInputElement, "the docs folder");
    // main publishes a new version of the same ask: the old words are gone
    draw(question(2));
    expect((byTest("second-ask-words") as HTMLInputElement).value).toBe("");
    // main goes stale and the replacement is drawn from the core: the field must still be empty
    draw(question(7), { core: { asks: ["ask-r2"] } });
    expect((byTest("second-ask-words") as HTMLInputElement).value).toBe("");
  });

  it("supports multi-pick checkboxes + optional Other, moves focus to title on submit, and resets picks on ask replacement (item 265b)", () => {
    const multi = (version: number): ViewItem => ({
      kind: "ask",
      askKind: "clarification",
      itemId: "ask-m1",
      requestId: "m1",
      renderReceipt: `r-${version}`,
      presentationVersion: version,
      title: "Which checks?",
      exactAction: "",
      multi: true,
      options: [
        { id: "c0", label: "Lint" },
        { id: "c1", label: "Tests" },
        { id: "other", label: "Something else (added to your picks)" },
      ],
      state: "open",
    });
    const answer = vi.fn(async () => ({ kind: "done" }) as never);
    draw(multi(1), { answer });
    const c0 = byTest("second-ask-c0") as HTMLInputElement;
    const words = byTest("second-ask-words") as HTMLInputElement;
    const submit = byTest("second-ask-answer") as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    act(() => c0.click());
    expect(c0.checked).toBe(true);
    expect(submit.disabled).toBe(false);
    type(words, "  Typecheck  ");
    submit.focus();
    act(() => submit.click());
    // The press carries the stamp of the row it was drawn from, so a revised ask cannot take it (item 265b).
    expect(answer).toHaveBeenCalledWith("ask-m1", { renderReceipt: "r-1", presentationVersion: 1 }, { choiceIds: ["c0", "other"], text: "Typecheck" }, undefined);
    expect(document.activeElement).toBe(document.querySelector(".lane-ask-title"));
    // Replacement version clears previous picks and text.
    draw(multi(2), { answer });
    expect((byTest("second-ask-c0") as HTMLInputElement).checked).toBe(false);
    expect((byTest("second-ask-words") as HTMLInputElement).value).toBe("");
  });

  it("supports keyboard radiogroup navigation, checkboxes, skipped questions, and focus handoff in multi-question interviews (item 265b)", () => {
    const iv: ViewItem = {
      kind: "ask",
      askKind: "clarification",
      itemId: "ask-iv1",
      requestId: "iv1",
      renderReceipt: "r-1",
      presentationVersion: 1,
      title: "3 questions",
      exactAction: "",
      options: [{ id: "submit", label: "Submit" }],
      questions: [
        { id: "q0", question: "Target?", multi: false, options: [{ id: "c0", label: "Staging" }, { id: "c1", label: "Prod" }, { id: "other", label: "Something else" }] },
        { id: "q1", question: "Checks?", multi: true, options: [{ id: "c0", label: "Lint" }, { id: "c1", label: "Tests" }, { id: "other", label: "Something else" }] },
        { id: "q2", question: "Notes?", multi: false, options: [{ id: "other", label: "Your answer (optional)" }] },
      ],
      state: "open",
    };
    const answer = vi.fn(async () => ({ kind: "done" }) as never);
    draw(iv, { answer });
    const q0c0 = byTest("second-iv-q0-c0") as HTMLButtonElement;
    const q0c1 = byTest("second-iv-q0-c1") as HTMLButtonElement;
    q0c0.focus();
    act(() => q0c0.click());
    expect(q0c0.getAttribute("aria-checked")).toBe("true");
    // ArrowDown moves selection and focus to c1.
    act(() => {
      q0c0.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(q0c1.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(q0c1);
    // Check q1 c0 and type q1 other; leave q2 skipped.
    act(() => (byTest("second-iv-q1-c0") as HTMLInputElement).click());
    type(byTest("second-iv-q1-words") as HTMLInputElement, "E2E");
    expect(byTest("second-ask-count")?.textContent).toContain("2 of 3 answered");
    expect(byTest("second-ask-count")?.textContent).toContain("1 will be skipped");
    const submit = byTest("second-ask-submit") as HTMLButtonElement;
    submit.focus();
    act(() => submit.click());
    expect(answer).toHaveBeenCalledWith(
      "ask-iv1",
      { renderReceipt: "r-1", presentationVersion: 1 },
      {
        answers: [
          { questionId: "q0", choiceIds: ["c1"], text: "" },
          { questionId: "q1", choiceIds: ["c0", "other"], text: "E2E" },
          { questionId: "q2", choiceIds: [], text: "" },
        ],
      },
      undefined,
    );
    expect(document.activeElement).toBe(document.querySelector(".lane-ask-title"));
  });

  // Item 265b: an interview's questions as the radio group pattern has them, named by their own words, and answered only while the answers
  // fit one answer whole.
  const interviewRow = (itemId: string, questions: NonNullable<Extract<ViewItem, { kind: "ask" }>["questions"]>): ViewItem => ({
    kind: "ask",
    askKind: "clarification",
    itemId,
    requestId: `${itemId}-r`,
    renderReceipt: "r-1",
    presentationVersion: 1,
    title: `${questions.length} questions`,
    exactAction: "",
    options: [{ id: "submit", label: "Submit" }],
    questions,
    state: "open",
  });
  const pickOne = { id: "q0", question: "Where should it go?", multi: false, options: [{ id: "c0", label: "Staging" }, { id: "c1", label: "Prod" }, { id: "c2", label: "Dev" }, { id: "other", label: "Something else" }] };
  const pickAny = { id: "q1", question: "Which checks?", multi: true, options: [{ id: "c0", label: "Lint" }, { id: "c1", label: "Tests" }, { id: "other", label: "Something else" }] };

  it("keeps one tab stop in a question's radios, never unchooses one by a press, and clears it with Clear, focus first (item 265b)", () => {
    draw(interviewRow("ask-iv2", [pickOne, pickAny]));
    const radios = () => [...document.querySelectorAll<HTMLButtonElement>('[data-testid="second-iv-q-q0"] [role="radio"]')];
    const stops = () => radios().map((r) => r.tabIndex);
    const checked = () => radios().map((r) => r.getAttribute("aria-checked"));
    const key = (on: HTMLElement, name: string) => act(() => void on.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true })));
    // nothing chosen: the first radio is the one tab stop, and nothing offers to clear
    expect(stops()).toEqual([0, -1, -1]);
    expect(byTest("second-iv-q0-clear")).toBeNull();
    // ArrowDown on the focused first radio, with nothing chosen, chooses the second, never the first again
    radios()[0]!.focus();
    key(radios()[0]!, "ArrowDown");
    expect(checked()).toEqual(["false", "true", "false"]);
    expect(document.activeElement).toBe(radios()[1]);
    expect(stops()).toEqual([-1, 0, -1]);
    // a press on the chosen radio (a click, or Space, which a button turns into one) keeps it chosen
    act(() => radios()[1]!.click());
    expect(checked()).toEqual(["false", "true", "false"]);
    expect(stops()).toEqual([-1, 0, -1]);
    // Clear unchooses it, after it moved focus to the group's first radio, which is the tab stop again
    const clear = byTest("second-iv-q0-clear") as HTMLButtonElement;
    expect(clear.textContent).toBe("Clear choice");
    clear.focus();
    act(() => clear.click());
    expect(checked()).toEqual(["false", "false", "false"]);
    expect(document.activeElement).toBe(radios()[0]);
    expect(stops()).toEqual([0, -1, -1]);
    expect(byTest("second-iv-q0-clear")).toBeNull();
    expect(byTest("second-ask-count")?.textContent).toContain("0 of 2 answered");
    // ArrowUp on the first wraps to the last, and the tab stop goes with it
    key(radios()[0]!, "ArrowUp");
    expect(checked()).toEqual(["false", "false", "true"]);
    expect(document.activeElement).toBe(radios()[2]);
    expect(stops()).toEqual([-1, -1, 0]);
  });

  it("names each question's group by its legend, so the name is the words shown, with ids of their own in every card (item 265b)", () => {
    draw([interviewRow("ask-iv3", [pickOne, pickAny]), interviewRow("ask-iv4", [pickOne, pickAny])]);
    const groups = [...document.querySelectorAll<HTMLElement>('[role="radiogroup"], .lane-iv-q [role="group"]')];
    expect(groups).toHaveLength(4);
    const ids = groups.map((g) => g.getAttribute("aria-labelledby") ?? "");
    expect(new Set(ids).size).toBe(4);
    for (const group of groups) {
      expect(group.hasAttribute("aria-label")).toBe(false);
      const legend = document.getElementById(group.getAttribute("aria-labelledby")!)!;
      expect(legend.tagName).toBe("LEGEND");
      // the legend of its own question, not a neighbour's
      expect(legend.closest("fieldset")).toBe(group.closest("fieldset"));
    }
    expect(document.getElementById(groups[0]!.getAttribute("aria-labelledby")!)!.textContent).toContain("Where should it go?");
    expect(document.getElementById(groups[1]!.getAttribute("aria-labelledby")!)!.textContent).toContain("Which checks?");
  });

  it("keeps an interview's Submit off and says why once its answers together are over what one answer carries, and on at that limit (item 265b)", () => {
    const words = (id: string) => ({ id, question: `Notes ${id}?`, multi: false, options: [{ id: "other", label: "Your answer (optional)" }] });
    const row = interviewRow("ask-iv5", [words("q0"), words("q1"), words("q2")]);
    const answer = vi.fn(async () => ({ kind: "done" }) as never);
    draw(row, { answer });
    const room = LIMITS.intentBytes - INTENT_ENVELOPE_BYTES;
    // two fields at the box's own limit, of characters three bytes each, and the third makes up the rest
    const wide = "猫".repeat(MAX_DRAFT_CHARS);
    const ref = { kind: "clarification-response", itemId: "ask-iv5", requestId: "ask-iv5-r", renderReceipt: "r-1", presentationVersion: 1 };
    const sent = (rest: string) => ({ answers: [{ questionId: "q0", choiceIds: ["other"], text: wide }, { questionId: "q1", choiceIds: ["other"], text: wide }, { questionId: "q2", choiceIds: ["other"], text: rest }] });
    const bytes = (rest: string) => byteLength(JSON.stringify({ ...ref, ...sent(rest) }));
    const fill = room - bytes("");
    expect(fill).toBeGreaterThan(0);
    expect(fill).toBeLessThanOrEqual(MAX_DRAFT_CHARS);
    type(byTest("second-iv-q0-words") as HTMLInputElement, wide);
    type(byTest("second-iv-q1-words") as HTMLInputElement, wide);
    const last = byTest("second-iv-q2-words") as HTMLInputElement;
    const submit = byTest("second-ask-submit") as HTMLButtonElement;
    const why = byTest("second-ask-too-long")!;
    // at the limit: Submit is on and nothing is said
    type(last, "a".repeat(fill));
    expect(bytes("a".repeat(fill))).toBe(room);
    expect(submit.disabled).toBe(false);
    expect(why.textContent).toBe("");
    expect(why.getAttribute("role")).toBe("status");
    // one byte over: Submit is off, the card says why, and Return in a field sends nothing either
    type(last, "a".repeat(fill + 1));
    expect(submit.disabled).toBe(true);
    expect(why.textContent).toBe("These answers are too long to send together. Shorten some of them, then submit.");
    act(() => last.form!.requestSubmit());
    expect(answer).not.toHaveBeenCalled();
    // back at the limit, the answer goes, and the intent it makes fits even the largest envelope an intent can have
    type(last, "a".repeat(fill));
    expect(why.textContent).toBe("");
    act(() => submit.click());
    expect(answer).toHaveBeenCalledTimes(1);
    const calls = answer.mock.calls as unknown as [string, unknown, ClarificationPayload, unknown][];
    expect(calls[0]![2]).toEqual(sent("a".repeat(fill)));
    const most = Number.MAX_SAFE_INTEGER;
    const worst = {
      kind: "intent",
      operationId: most,
      startDeadline: most,
      seen: { version: PROTOCOL_VERSION, ownerEpoch: most, scopeGeneration: most, displayGeneration: most, sequence: most, target: { kind: "lane", laneId: "\u0001".repeat(LIMITS.idBytes) } },
      action: { ...ref, ...calls[0]![2] },
    };
    expect(byteLength(JSON.stringify({ ...worst, action: 0 })) - 1).toBeLessThanOrEqual(INTENT_ENVELOPE_BYTES);
    expect(decodeIntent(worst).ok).toBe(true);
  });

  // The cross-model review of #1212: a question with no choices left draws no group of them. The journal masks a choice an agent wrote a
  // key into, and the window offers no choice the journal masked (`questionRow`), so every choice can go; a question that asks only for
  // words has none to begin with. An empty group would be named and read out with nothing in it, under a hint to pick.
  it("draws no group of choices, and no hint to pick, for a question with none left, and keeps the field for its own words (item 265b)", () => {
    // the rows as the core's path makes them, from questions whose choices the journal masked
    const stamp: AskStamper = { live: () => ({ renderReceipt: "r-1", presentationVersion: 1 }), settled: () => ({ renderReceipt: "settled", presentationVersion: 1 }), pending: () => false, questions: true, journalMasked: true };
    const asked = (requestId: string, over: Partial<ClarifyItem>): ViewItem => {
      const item: ClarifyItem = { kind: "clarify", id: `clarify-${requestId}`, ts: 1, request_id: requestId, question: "Which key?", ...over };
      return questionRow(item, null, [item], stamp)!;
    };
    const multi = asked("m1", { multi: true, choices: [MASK, `KEY=${MASK}`] });
    const single = asked("s1", { choices: [MASK] });
    const wordsOnly = asked("o1", {});
    const iv = asked("iv1", {
      question: "",
      questions: [
        { qid: "keys", question: "Which keys?", choices: [MASK], multi_select: true },
        { qid: "where", question: "Where?", choices: ["Here", MASK] },
      ],
    });
    expect(multi).toMatchObject({ multi: true, options: [{ id: "other" }] });
    draw([multi, single, wordsOnly, iv]);
    const cards = [...document.querySelectorAll<HTMLElement>('[data-testid="second-ask"]')];
    expect(cards).toHaveLength(4);
    for (const card of cards.slice(0, 3)) {
      expect(card.querySelector('[role="group"]')).toBeNull();
      expect(card.querySelector('[data-testid="second-ask-words"]')).not.toBeNull();
    }
    expect(cards[0]!.querySelector(".lane-ask-hint")).toBeNull();
    // the interview's first question has none left, so no group and no hint; its second keeps the choice the journal left whole
    expect(document.querySelector('[data-testid="second-iv-q-q0"] [role="group"]')).toBeNull();
    expect(document.querySelector('[data-testid="second-iv-q-q0"] .lane-iv-hint')).toBeNull();
    expect(document.querySelector('[data-testid="second-iv-q-q0"] [data-testid="second-iv-q0-words"]')).not.toBeNull();
    expect(document.querySelectorAll('[data-testid="second-iv-q-q1"] [role="radio"]')).toHaveLength(1);
  });
});
