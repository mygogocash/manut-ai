// @vitest-environment jsdom
// What a card does with focus and with the words typed in it (CodeRabbit on #969): an answer moves focus to the card's title before it
// disables or takes away the buttons, and the words typed for an ask are kept when the card is drawn from the other source (main's
// version counter and the core's generation differ for one ask) and dropped when the same source replaces the ask. The markup is
// laneCodeView.test.tsx's and SecondaryView.test.tsx's.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { CoreFeed, FeedState } from "./coreFeed";
import { LaneView } from "./LaneView";
import type { LaneActions, LaneState } from "./laneActions";
import type { ViewItem } from "./protocol";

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
  const draw = (item: ViewItem, opts: { core?: { asks: string[] } | null; answer?: LaneActions["answer"] } = {}) => {
    const core = opts.core
      ? { state: { status: "live", rows: [item], cut: false, older: "none", asks: new Set(opts.core.asks), answers: { answering: [], notes: {} }, olderRead: "idle", canOlder: false } as FeedState, answer: (async () => "unavailable") as CoreFeed["answer"], showOlder: async () => {} }
      : null;
    act(() => {
      root.render(
        createElement(LaneView, { view: { kind: "lane", title: "Fix the cart", draft: "", offset: 0, hasMore: false, items: [item] }, state: idle, waiting: false, actions: actionsOf(opts.answer ?? (async () => ({ kind: "unavailable" }))), codeView: "owner", core }),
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
    expect(answer).toHaveBeenCalledWith("ask-m1", { choiceIds: ["c0", "other"], text: "Typecheck" }, undefined);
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
});
