// @vitest-environment jsdom
// Focus back to a lane row's "more" button when a form its menu opened closes (rowFocusBack.ts, CodeRabbit on #829): drawn as the
// List's row is, with the form's own Cancel focused and then taken away.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useRowFocusBack } from "./rowFocusBack";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A row as LaneRowLine.tsx draws it, with its "more" button, and a form under it while `open`. */
function Row({ id, open }: { id: string; open: boolean }) {
  useRowFocusBack(open, id);
  return createElement(
    "div",
    { className: "lane lane-rowed", "data-testid": `lane-${id}` },
    createElement("span", { className: "lane-more-wrap" }, createElement("button", { type: "button", "data-testid": "more" }, "More")),
    open && createElement("div", null, createElement("input", { "data-testid": "title" }), createElement("button", { type: "button", "data-testid": "cancel" }, "Cancel")),
  );
}

/** A row with two forms, the review's and Remove's, each with its own call, as LaneRowLine.tsx has them. */
function TwoFormRow({ review, remove }: { review: boolean; remove: boolean }) {
  useRowFocusBack(review, "a");
  useRowFocusBack(remove, "a");
  return createElement(
    "div",
    { className: "lane lane-rowed", "data-testid": "lane-a" },
    createElement("span", { className: "lane-more-wrap" }, createElement("button", { type: "button", "data-testid": "more" }, "More")),
    review && createElement("button", { type: "button", "data-testid": "review-cancel" }, "Cancel review"),
    remove && createElement("button", { type: "button", "data-testid": "remove-cancel" }, "Cancel remove"),
  );
}

describe("a form under a lane's row", () => {
  let el: HTMLDivElement;
  let root: Root;
  let outside: HTMLButtonElement;
  const draw = (rows: Array<{ id: string; open: boolean }>) =>
    act(() => {
      root.render(createElement("div", null, ...rows.map((r) => createElement(Row, { key: r.id, ...r }))));
    });
  const more = (id: string) => el.querySelector<HTMLElement>(`[data-testid="lane-${id}"] [data-testid="more"]`);

  beforeEach(() => {
    el = document.createElement("div");
    outside = document.createElement("button");
    document.body.append(el, outside);
    root = createRoot(el);
  });
  afterEach(() => {
    act(() => root.unmount());
    el.remove();
    outside.remove();
  });

  it("gives focus back to the row's more button when its Cancel is pressed from the keyboard", () => {
    draw([{ id: "a", open: false }, { id: "b", open: false }]);
    draw([{ id: "a", open: false }, { id: "b", open: true }]);
    el.querySelector<HTMLElement>('[data-testid="cancel"]')!.focus();
    draw([{ id: "a", open: false }, { id: "b", open: false }]);
    expect(document.activeElement).toBe(more("b"));
  });

  it("gives focus back when one of two open forms closes, the other staying open (CodeRabbit on #888)", () => {
    const two = (review: boolean, remove: boolean) => act(() => root.render(createElement(TwoFormRow, { review, remove })));
    two(false, false);
    two(true, true);
    el.querySelector<HTMLElement>('[data-testid="review-cancel"]')!.focus();
    two(false, true);
    expect(el.querySelector('[data-testid="remove-cancel"]')).not.toBeNull();
    expect(document.activeElement).toBe(more("a"));
  });

  it("leaves focus where the person moved it before the form closed", () => {
    draw([{ id: "b", open: true }]);
    outside.focus();
    draw([{ id: "b", open: false }]);
    expect(document.activeElement).toBe(outside);
  });

  it("moves nothing when a form opens, or on a draw that changes nothing", () => {
    draw([{ id: "b", open: false }]);
    (document.activeElement as HTMLElement | null)?.blur();
    draw([{ id: "b", open: true }]);
    draw([{ id: "b", open: true }]);
    expect(document.activeElement).toBe(document.body);
  });
});
