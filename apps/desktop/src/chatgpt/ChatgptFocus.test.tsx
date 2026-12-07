// @vitest-environment jsdom
// The chats' dialog takes the focus before it makes the page behind it inert (item 311b, CodeRabbit on #714): an opener that is made
// inert while it still holds the focus drops the focus to the page's body, and a screen reader loses its place.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { RemoveView } from "./Chatgpt";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = "";
});

describe("the remove dialog's focus", () => {
  it("is inside the dialog at the moment the opener is made inert, and goes back to the opener on close", async () => {
    setLang("en");
    const page = document.createElement("div");
    const opener = document.createElement("button");
    page.append(opener);
    document.body.append(page);
    opener.focus();
    expect(document.activeElement).toBe(opener);
    // what the focus was on when the page behind was made inert
    const seen: (Element | null)[] = [];
    let inert = false;
    Object.defineProperty(page, "inert", {
      configurable: true,
      get: () => inert,
      set: (v: boolean) => {
        if (v) seen.push(document.activeElement);
        inert = v;
      },
    });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<RemoveView name="Trip" busy={false} failed={false} onCancel={vi.fn()} onConfirm={vi.fn()} />);
    });
    const dialog = host.querySelector('[role="dialog"]');
    expect(seen).toHaveLength(1);
    expect(seen[0] && dialog?.contains(seen[0])).toBe(true);
    // the Cancel button then takes the focus, as before
    expect(document.activeElement?.getAttribute("data-testid")).toBe("gpt-remove-cancel");
    await act(async () => root.unmount());
    expect(inert).toBe(false);
    expect(document.activeElement).toBe(opener);
  });
});
