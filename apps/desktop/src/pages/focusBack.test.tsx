// @vitest-environment jsdom
// Where the keyboard goes when a question closes without settling: back to its opener, or to another control when the opener
// is a native disabled button (the connection is lost), which would ignore focus().
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { useFocusBack } from "./focusBack";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

function Probe({ open, offline }: { open: boolean; offline: boolean }) {
  useFocusBack(open, () => document.querySelector<HTMLElement>('[data-testid="opener"]'));
  return h("main", null, h("button", { "data-testid": "other" }, "other"), h("button", { "data-testid": "opener", disabled: offline }, "open"));
}

function run(open: boolean, offline: boolean): void {
  if (!root) {
    root = createRoot(document.body.appendChild(document.createElement("div")));
  }
  act(() => root?.render(h(Probe, { open, offline })));
}

describe("useFocusBack", () => {
  it("returns focus to the opener when it is enabled", () => {
    run(true, false);
    run(false, false);
    expect(document.activeElement?.getAttribute("data-testid")).toBe("opener");
  });

  it("returns focus to another control when the opener is natively disabled", () => {
    run(true, true);
    run(false, true);
    expect(document.activeElement?.getAttribute("data-testid")).toBe("other");
  });
});
