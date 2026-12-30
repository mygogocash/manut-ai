// @vitest-environment jsdom
// Question-card state preservation: single-select choices and "Other" notes coexist without overwriting each other,
// and unfinished selections/drafts survive switching chats in RAM-only memory until submitted, closed, or cleared.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearHalfDone } from "../../app/signOutClear";
import { setLang, t } from "../../i18n";
import type { ClarifyAnswers } from "../../lib/protocol";
import { getStore, type ClarifyItem } from "../../state/store";
import Cards from "./Cards.slot";
import { clearAllQuestionDrafts, readQuestionDraft } from "./choices";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AT = Date.UTC(2026, 11, 29, 9, 0);
const S = AT / 1000;
const BOT = "buddy";

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function interviewItem(over: Partial<ClarifyItem> = {}): ClarifyItem {
  return {
    kind: "clarify",
    id: "clarify-iv-state",
    ts: S,
    request_id: "iv-state",
    ask_gen: 1,
    question: "Who is it for?",
    questions: [
      { qid: "q1", question: "Who is it for?", choices: ["Users", "Developers"] },
      { qid: "q2", question: "Sections?", choices: ["Highlights", "Fixes"], multi_select: true },
      { qid: "q3", question: "Anything to skip?" },
    ],
    ...over,
  };
}

function singleClarifyItem(over: Partial<ClarifyItem> = {}): ClarifyItem {
  return {
    kind: "clarify",
    id: "clarify-single-1",
    ts: S,
    request_id: "single-1",
    ask_gen: 1,
    question: "Which environment?",
    choices: ["staging", "production"],
    ...over,
  };
}

function freeTextClarifyItem(over: Partial<ClarifyItem> = {}): ClarifyItem {
  return {
    kind: "clarify",
    id: "clarify-free-1",
    ts: S,
    request_id: "free-1",
    ask_gen: 1,
    question: "What branch name?",
    ...over,
  };
}

describe("question-card single-select preservation and RAM-only draft persistence", () => {
  let host: HTMLDivElement;
  let root: Root;
  const store = () => getStore();

  function seedOpenClarify(bot: string, item: ClarifyItem): void {
    store().dispatch({
      type: "event",
      now: AT,
      ev: {
        event: "clarify.request",
        bot,
        request_id: item.request_id,
        question: item.question,
        ...(item.choices ? { choices: item.choices } : {}),
        ...(item.multi ? { multi: item.multi } : {}),
        ...(item.questions ? { questions: item.questions } : {}),
        ...(item.ask_gen !== undefined ? { ask_gen: item.ask_gen } : {}),
      } as never,
    });
  }

  beforeEach(() => {
    setLang("en");
    localStorage.clear();
    sessionStorage.clear();
    store().dispatch({ type: "chat.forget", bot: BOT });
    store().dispatch({ type: "chat.forget", bot: "other-bot" });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    act(() => root.unmount());
    host.remove();
    clearAllQuestionDrafts();
    store().dispatch({ type: "chat.forget", bot: BOT });
    store().dispatch({ type: "chat.forget", bot: "other-bot" });
    localStorage.clear();
    sessionStorage.clear();
  });

  it("preserves both the selected choice and Other note on single-select Interview questions in either order and submits both", async () => {
    const item = interviewItem();
    seedOpenClarify(BOT, item);
    const sent: Array<string | ClarifyAnswers> = [];
    vi.spyOn(store().actions, "respondClarify").mockImplementation(async (id, answer, bot, askGen) => {
      sent.push(answer);
      store().dispatch({
        type: "clarify.resolved",
        bot: bot!,
        request_id: id,
        ...(askGen !== undefined ? { ask_gen: askGen } : {}),
        answer: typeof answer === "string" ? answer : "1 of 3",
        ...(typeof answer === "object" ? { answers: answer } : {}),
      });
    });

    act(() => root.render(<Cards bot={BOT} item={item} />));

    const q1 = host.querySelector<HTMLElement>('[role="radiogroup"]')!;
    const usersBtn = [...q1.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent?.includes("Users"))!;
    const devsBtn = [...q1.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent?.includes("Developers"))!;
    const otherBtn = q1.querySelector<HTMLButtonElement>(".iv-more")!;

    // 1. Pick "Users", then open "Other…" and type a note -> "Users" stays checked and paired ARIA/visual state is explicit.
    act(() => usersBtn.click());
    expect(usersBtn.getAttribute("aria-checked")).toBe("true");
    act(() => otherBtn.click());
    const otherInput = q1.querySelector<HTMLInputElement>("input.iv-other")!;
    act(() => setInputValue(otherInput, "include migration steps"));
    expect(usersBtn.getAttribute("aria-checked")).toBe("true");
    expect(otherInput.value).toBe("include migration steps");
    // No ambiguous dual `.on` inside `role="radiogroup"`: `.iv-more` stays `.open` without `.on` and links to input via `aria-controls`.
    expect(otherBtn.classList.contains("open")).toBe(true);
    expect(otherBtn.classList.contains("on")).toBe(false);
    expect(otherBtn.getAttribute("aria-controls")).toBe(otherInput.id);
    expect(otherInput.placeholder).toBe(t("card.otherMulti"));
    expect(otherInput.getAttribute("aria-description")).toBe(t("card.otherMulti"));
    expect(otherInput.getAttribute("data-paired-note")).toBe("true");

    // 2. Now click "Developers" -> "Other…" text is preserved while selection switches to "Developers".
    act(() => devsBtn.click());
    expect(devsBtn.getAttribute("aria-checked")).toBe("true");
    expect(usersBtn.getAttribute("aria-checked")).toBe("false");
    expect(q1.querySelector<HTMLInputElement>("input.iv-other")!.value).toBe("include migration steps");
    expect(otherBtn.classList.contains("on")).toBe(false);

    // 2b. Unchecking "Developers" makes "Other…" the sole selected answer again (`.on` + `card.otherOne` placeholder).
    act(() => devsBtn.click());
    expect(devsBtn.getAttribute("aria-checked")).toBe("false");
    expect(otherBtn.classList.contains("on")).toBe(true);
    expect(q1.querySelector<HTMLInputElement>("input.iv-other")!.placeholder).toBe(t("card.otherOne"));
    act(() => devsBtn.click());

    // 3. Submit sends BOTH "Developers" and "include migration steps" (never silently dropping either).
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    });
    expect(sent).toHaveLength(1);
    const submitted = sent[0] as ClarifyAnswers;
    expect(submitted.q1).toContain("Developers");
    expect(submitted.q1).toContain("include migration steps");
    expect(submitted.q2).toBeNull();
    expect(submitted.q3).toBeNull();
  });

  it("persists unfinished Interview and standalone Clarify drafts across chat switches in RAM only (zero web storage writes)", () => {
    const lsSet = vi.spyOn(Storage.prototype, "setItem");
    const iv = interviewItem({ request_id: "iv-switch", id: "clarify-iv-switch", ask_gen: 2 });
    const free = freeTextClarifyItem({ request_id: "free-switch", id: "clarify-free-switch", ask_gen: 3 });
    const single = singleClarifyItem({ request_id: "single-switch", id: "clarify-single-switch", ask_gen: 4 });
    seedOpenClarify(BOT, iv);
    seedOpenClarify(BOT, free);
    seedOpenClarify(BOT, single);

    act(() =>
      root.render(
        <>
          <Cards bot={BOT} item={iv} />
          <Cards bot={BOT} item={free} />
          <Cards bot={BOT} item={single} />
        </>,
      ),
    );

    // Fill Interview Q1 (radio + other), Q2 (checkbox + other), Q3 (free text).
    const q1 = host.querySelector<HTMLElement>('[role="radiogroup"]')!;
    act(() => q1.querySelector<HTMLButtonElement>('[role="radio"]')!.click());
    act(() => q1.querySelector<HTMLButtonElement>(".iv-more")!.click());
    act(() => setInputValue(q1.querySelector<HTMLInputElement>("input.iv-other")!, "q1 extra"));
    const q3 = host.querySelector<HTMLInputElement>('input[aria-label="Answer 3"]')!;
    act(() => setInputValue(q3, "skip benchmarks"));

    // Fill standalone free-text Clarify.
    const freeInput = host.querySelector<HTMLInputElement>('[data-testid="card-clarify"] input[aria-label="Your answer"]')!;
    act(() => setInputValue(freeInput, "release/next"));

    // Open Other… and type draft on standalone single-select Clarify.
    const singleCard = [...host.querySelectorAll<HTMLElement>('[data-testid="card-clarify"]')].find((c) => c.textContent?.includes("Which environment?"))!;
    act(() => singleCard.querySelector<HTMLButtonElement>(".iv-more")!.click());
    act(() => setInputValue(singleCard.querySelector<HTMLInputElement>("input.iv-other")!, "canary-eu"));

    // Switch away to another chat (unmount cards).
    act(() => root.render(<div data-testid="other-chat" />));

    // Switch back (remount cards): every unfinished pick and text note is restored.
    act(() =>
      root.render(
        <>
          <Cards bot={BOT} item={iv} />
          <Cards bot={BOT} item={free} />
          <Cards bot={BOT} item={single} />
        </>,
      ),
    );

    const q1Back = host.querySelector<HTMLElement>('[role="radiogroup"]')!;
    expect(q1Back.querySelector<HTMLButtonElement>('[role="radio"]')!.getAttribute("aria-checked")).toBe("true");
    const restoredOtherInput = q1Back.querySelector<HTMLInputElement>("input.iv-other")!;
    expect(restoredOtherInput.value).toBe("q1 extra");
    // Clicking the "Other…" button on a restored draft focuses the already-open input.
    act(() => q1Back.querySelector<HTMLButtonElement>(".iv-more")!.click());
    expect(document.activeElement).toBe(restoredOtherInput);
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Answer 3"]')!.value).toBe("skip benchmarks");
    expect(host.querySelector<HTMLInputElement>('[data-testid="card-clarify"] input[aria-label="Your answer"]')!.value).toBe("release/next");
    const singleBack = [...host.querySelectorAll<HTMLElement>('[data-testid="card-clarify"]')].find((c) => c.textContent?.includes("Which environment?"))!;
    expect(singleBack.querySelector<HTMLInputElement>("input.iv-other")!.value).toBe("canary-eu");

    // Different ask_gen starts fresh (does not leak old generation state).
    const nextGen = interviewItem({ request_id: "iv-switch", id: "clarify-iv-switch", ask_gen: 99 });
    act(() => root.render(<Cards bot={BOT} item={nextGen} />));
    expect(host.querySelector<HTMLButtonElement>('[role="radio"]')!.getAttribute("aria-checked")).toBe("false");
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Answer 3"]')!.value).toBe("");

    // RAM-only guarantee: never wrote to localStorage or sessionStorage.
    expect(lsSet).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it("clears RAM draft on successful submit, chat deletion/reset, ask expiry, and sign-out, while keeping it on failed submit", async () => {
    const iv = interviewItem({ request_id: "iv-clear", id: "clarify-iv-clear", ask_gen: 1 });
    seedOpenClarify(BOT, iv);

    // 1. Failed submit preserves draft across switch.
    const spy = vi.spyOn(store().actions, "respondClarify").mockImplementation(async () => {
      store().dispatch({ type: "conn", status: "closed" });
    });
    act(() => root.render(<Cards bot={BOT} item={iv} />));
    act(() => setInputValue(host.querySelector<HTMLInputElement>('input[aria-label="Answer 3"]')!, "keep on failure"));
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    });
    act(() => root.render(<div />));
    act(() => root.render(<Cards bot={BOT} item={iv} />));
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Answer 3"]')!.value).toBe("keep on failure");

    // 2. Successful submit clears RAM draft for the exact same key (verified both directly and on remount).
    act(() => store().dispatch({ type: "conn", status: "open" }));
    spy.mockImplementation(async (id, answer, bot, askGen) => {
      store().dispatch({
        type: "clarify.resolved",
        bot: bot!,
        request_id: id,
        ...(askGen !== undefined ? { ask_gen: askGen } : {}),
        answer: typeof answer === "string" ? answer : "1 of 3",
      });
    });
    expect(readQuestionDraft(BOT, "iv-clear", 1)).not.toBeNull();
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    });
    expect(host.querySelector(".card-err")).toBeNull();
    expect(readQuestionDraft(BOT, "iv-clear", 1)).toBeNull();
    act(() => root.render(<div />));
    // Re-open the SAME `iv-clear` key and confirm the remounted card starts empty.
    act(() => store().dispatch({ type: "chat.forget", bot: BOT }));
    seedOpenClarify(BOT, iv);
    act(() => root.render(<Cards bot={BOT} item={iv} />));
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Answer 3"]')!.value).toBe("");

    // 3. Chat deletion (`chat.forget`) while unmounted clears the draft.
    act(() => setInputValue(host.querySelector<HTMLInputElement>('input[aria-label="Answer 3"]')!, "cleared on forget"));
    expect(readQuestionDraft(BOT, "iv-clear", 1)).not.toBeNull();
    act(() => root.render(<div />));
    act(() => store().dispatch({ type: "chat.forget", bot: BOT }));
    expect(readQuestionDraft(BOT, "iv-clear", 1)).toBeNull();
    seedOpenClarify(BOT, iv);
    act(() => root.render(<Cards bot={BOT} item={iv} />));
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Answer 3"]')!.value).toBe("");

    // 4. Ask expiry while unmounted clears the draft.
    act(() => setInputValue(host.querySelector<HTMLInputElement>('input[aria-label="Answer 3"]')!, "cleared on expire"));
    expect(readQuestionDraft(BOT, "iv-clear", 1)).not.toBeNull();
    act(() => root.render(<div />));
    act(() => store().dispatch({ type: "event", now: AT + 5000, ev: { event: "prompt.expired", bot: BOT, request_id: iv.request_id, reason: "timeout" } }));
    expect(readQuestionDraft(BOT, "iv-clear", 1)).toBeNull();
    // Re-open fresh state with same key to prove the expired draft is gone.
    act(() => store().dispatch({ type: "chat.forget", bot: BOT }));
    seedOpenClarify(BOT, iv);
    act(() => root.render(<Cards bot={BOT} item={iv} />));
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Answer 3"]')!.value).toBe("");

    // 5. Deliberate sign-out (`clearHalfDone`) clears both live UI state and the RAM map (verified on remount too).
    act(() => setInputValue(host.querySelector<HTMLInputElement>('input[aria-label="Answer 3"]')!, "cleared on signout"));
    expect(readQuestionDraft(BOT, "iv-clear", 1)).not.toBeNull();
    act(() => clearHalfDone(store()));
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Answer 3"]')!.value).toBe("");
    expect(readQuestionDraft(BOT, "iv-clear", 1)).toBeNull();
    act(() => root.render(<div />));
    act(() => root.render(<Cards bot={BOT} item={iv} />));
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Answer 3"]')!.value).toBe("");
  });

  it("prevents rapid double-submit races on Interview and Clarify, ignores whitespace-only drafts, and keeps card keys collision-free", async () => {
    // 1. Collision-free React element key across bots with colons.
    const k1 = (Cards({ bot: "a:b", item: freeTextClarifyItem({ request_id: "c", ask_gen: 1 }) }) as { key: string }).key;
    const k2 = (Cards({ bot: "a", item: freeTextClarifyItem({ request_id: "b:c", ask_gen: 1 }) }) as { key: string }).key;
    expect(k1).not.toBe(k2);

    // 2. Whitespace-only input is never stored as an active RAM draft.
    const iv = interviewItem({ request_id: "iv-race", id: "clarify-iv-race", ask_gen: 1 });
    seedOpenClarify(BOT, iv);
    act(() => root.render(<Cards bot={BOT} item={iv} />));
    act(() => setInputValue(host.querySelector<HTMLInputElement>('input[aria-label="Answer 3"]')!, "   "));
    expect(readQuestionDraft(BOT, "iv-race", 1)).toBeNull();

    // 3. Rapid double-submit on Interview fires respondClarify strictly once.
    act(() => setInputValue(host.querySelector<HTMLInputElement>('input[aria-label="Answer 3"]')!, "once only"));
    let finishIv!: () => void;
    const ivSpy = vi.spyOn(store().actions, "respondClarify").mockImplementation(
      (id, answer, bot, askGen) =>
        new Promise<void>((resolve) => {
          finishIv = () => {
            store().dispatch({
              type: "clarify.resolved",
              bot: bot!,
              request_id: id,
              ...(askGen !== undefined ? { ask_gen: askGen } : {}),
              answer: typeof answer === "string" ? answer : "1 of 3",
            });
            resolve();
          };
        }),
    );
    const form = host.querySelector<HTMLFormElement>('[data-testid="card-interview"]')!;
    act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(ivSpy).toHaveBeenCalledTimes(1);
    await act(async () => {
      finishIv();
    });
    expect(ivSpy).toHaveBeenCalledTimes(1);
    expect(host.querySelector(".card-err")).toBeNull();
    expect(readQuestionDraft(BOT, "iv-race", 1)).toBeNull();

    // 4. Rapid double-submit on standalone free-text Clarify also fires respondClarify strictly once.
    ivSpy.mockClear();
    const free = freeTextClarifyItem({ request_id: "free-race", id: "clarify-free-race", ask_gen: 1 });
    seedOpenClarify(BOT, free);
    act(() => root.render(<Cards bot={BOT} item={free} />));
    act(() => setInputValue(host.querySelector<HTMLInputElement>('input[aria-label="Your answer"]')!, "release/1"));
    let finishFree!: () => void;
    ivSpy.mockImplementation(
      (id, answer, bot, askGen) =>
        new Promise<void>((resolve) => {
          finishFree = () => {
            store().dispatch({
              type: "clarify.resolved",
              bot: bot!,
              request_id: id,
              ...(askGen !== undefined ? { ask_gen: askGen } : {}),
              answer: String(answer),
            });
            resolve();
          };
        }),
    );
    const askForm = host.querySelector<HTMLFormElement>("form.card-ask")!;
    act(() => {
      askForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      askForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(ivSpy).toHaveBeenCalledTimes(1);
    await act(async () => {
      finishFree();
    });
    expect(ivSpy).toHaveBeenCalledTimes(1);
    expect(host.querySelector(".card-err")).toBeNull();
    expect(readQuestionDraft(BOT, "free-race", 1)).toBeNull();
  });

  it("keeps standalone single-select Clarify one-click submission backwards-compatible", async () => {
    const item = singleClarifyItem({ request_id: "single-compat", id: "clarify-single-compat" });
    seedOpenClarify(BOT, item);
    const sent: Array<string | ClarifyAnswers> = [];
    vi.spyOn(store().actions, "respondClarify").mockImplementation(async (id, answer, bot, askGen) => {
      sent.push(answer);
      store().dispatch({
        type: "clarify.resolved",
        bot: bot!,
        request_id: id,
        ...(askGen !== undefined ? { ask_gen: askGen } : {}),
        answer: String(answer),
      });
    });

    act(() => root.render(<Cards bot={BOT} item={item} />));
    const stagingBtn = [...host.querySelectorAll<HTMLButtonElement>(".iv-chip")].find((b) => b.textContent?.includes("staging"))!;
    await act(async () => {
      stagingBtn.click();
    });
    expect(sent).toEqual(["staging"]);
  });
});
