// @vitest-environment jsdom
// Main's card for a question whose lane the lane's own window holds (item 265b): its controls go while the window has them, and the focus
// one of them held goes to the card, so a keyboard user stays on the question rather than at the top of the page (ui rule: focus goes
// somewhere on every close). Focus the person put somewhere else stays there.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../../i18n";
import type { ClarifyItem } from "../../state/store";
import { holdAsks, resetAskDisplay } from "../../windows/askDisplay";
import Cards from "./Cards.slot";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BOT = "agent:lane-1";
const words: ClarifyItem = { kind: "clarify", id: "clarify-w1", ts: 1_795_396_200, request_id: "w1", question: "What should the file say?" };
const interview: ClarifyItem = {
  kind: "clarify",
  id: "clarify-iv1",
  ts: 1_795_396_201,
  request_id: "iv1",
  question: "",
  questions: [
    { qid: "a", question: "Target?", choices: ["Staging", "Prod"] },
    { qid: "b", question: "Notes?" },
  ],
};

let host: HTMLDivElement;
let other: HTMLInputElement;
let root: Root;
const draw = (item: ClarifyItem) => act(() => root.render(<Cards bot={BOT} item={item} />));
const byTest = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);

beforeEach(() => {
  setLang("en");
  host = document.createElement("div");
  other = document.createElement("input");
  document.body.append(host, other);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  other.remove();
  resetAskDisplay();
});

describe("main's card when the lane's window takes its question", () => {
  it.each([
    ["a question's answer field", words, "input.card-in", "card-clarify"],
    ["an interview's Submit", interview, 'button[type="submit"]', "card-interview"],
  ] as const)("gives the card the focus %s held when the window takes the controls", (_name, item, control, card) => {
    draw(item);
    const held = host.querySelector<HTMLElement>(control)!;
    held.focus();
    expect(document.activeElement).toBe(held);
    act(() => void holdAsks(BOT));
    // the control went with the window's hold, and the card has the focus it held
    expect(held.isConnected).toBe(false);
    expect(byTest("card-elsewhere")).not.toBeNull();
    expect(document.activeElement).toBe(byTest(card));
  });

  it("leaves the focus where the person put it when the window takes the controls", () => {
    draw(words);
    other.focus();
    act(() => void holdAsks(BOT));
    expect(byTest("card-elsewhere")).not.toBeNull();
    expect(document.activeElement).toBe(other);
  });

  // The cross-model review of #1212: only the window taking the controls moves the focus. A card drawn while the window already holds
  // them took no control from anyone, so a page that opens with the lane in its window keeps the focus where the page put it.
  it.each([
    ["a question", words, "input.card-in", "card-clarify"],
    ["an interview", interview, 'button[type="submit"]', "card-interview"],
  ] as const)("takes no focus for %s drawn while the window holds its controls, and takes it when they are taken again", (_name, item, control, card) => {
    const release = holdAsks(BOT);
    expect(document.activeElement).toBe(document.body);
    draw(item);
    expect(byTest("card-elsewhere")).not.toBeNull();
    expect(document.activeElement).toBe(document.body);
    // the lane comes back, the person goes to a control, and the window takes the controls again: that is a taking, as for any card
    act(() => release());
    const back = host.querySelector<HTMLElement>(control)!;
    back.focus();
    act(() => void holdAsks(BOT));
    expect(back.isConnected).toBe(false);
    expect(document.activeElement).toBe(byTest(card));
  });
});
