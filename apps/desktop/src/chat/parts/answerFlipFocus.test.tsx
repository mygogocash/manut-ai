// @vitest-environment jsdom
// The flip's keyboard pass (item 324b): a press that leaves the focused arrow disabled gives focus to the other arrow first, so a
// keyboard person is not dropped to the page at either end of "1 / 2".
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Bubble } from "./Bubble";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Flipper({ m }: { m: number }) {
  const [n, setN] = useState(m);
  return <Bubble item={{ kind: "assistant", text: "an answer" }} bot="buddy" flip={{ n, m, onPrev: () => setN((x) => Math.max(1, x - 1)), onNext: () => setN((x) => Math.min(m, x + 1)) }} />;
}

describe("focus on the version flip", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });
  const btn = (id: string) => host.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!;

  it("moves to Next when Previous reaches the first answer, and back to Previous at the newest", () => {
    act(() => root.render(<Flipper m={2} />));
    btn("answer-flip-prev").focus();
    act(() => btn("answer-flip-prev").click());
    expect(btn("answer-flip-prev").disabled).toBe(true);
    expect(document.activeElement).toBe(btn("answer-flip-next"));
    act(() => btn("answer-flip-next").click());
    expect(btn("answer-flip-next").disabled).toBe(true);
    expect(document.activeElement).toBe(btn("answer-flip-prev"));
  });

  it("keeps focus where it is while the pressed arrow stays enabled", () => {
    act(() => root.render(<Flipper m={3} />));
    btn("answer-flip-prev").focus();
    act(() => btn("answer-flip-prev").click());
    expect(document.activeElement).toBe(btn("answer-flip-prev"));
  });
});
