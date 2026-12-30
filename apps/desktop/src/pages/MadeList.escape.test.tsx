// @vitest-environment jsdom
// Layered Escape in MadeList: dismisses inner menu/form/ask first -> focuses made-canvas panel root
// (keeping panel open) -> closes panel and restores focus to the item row. Never intercepts IME Escape.
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import type { MadeItem } from "../runtime/made";
import { MadeView, type ChangeProps } from "./MadeList";
import type { ChangeState } from "./madeChanges";
import type { MadeState } from "./made";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.UTC(2026, 11, 9, 5);
const SHEET: MadeItem = {
  id: "s1",
  kind: "sheet",
  title: "Price list",
  who: "ton",
  at: NOW / 1000 - 120,
  status: "done",
  changeable: true,
  body: { format: "rows", rows: [["Item", "Price"], ["Tea", "40"]] },
  chat: null,
};
const READY: MadeState = { kind: "ready", shop: "ws-a", items: [SHEET], next: null, missing: [], older: false, more: "idle", capped: false };
const noop = () => {};

function Harness({ initialChange = { kind: "idle" } }: { initialChange?: ChangeState }) {
  const [open, setOpen] = useState<string | null>("s1");
  const [changeState, setChangeState] = useState<ChangeState>(initialChange);
  const changes: ChangeProps = {
    state: changeState,
    note: null,
    onRename: (item) => setChangeState({ kind: "renaming", shop: "ws-a", id: item.id, was: item.title, draft: item.title, busy: false, error: null }),
    onType: (draft) => setChangeState((s) => (s.kind === "renaming" ? { ...s, draft } : s)),
    onSave: noop,
    onCancel: () => setChangeState({ kind: "idle" }),
    onDownload: noop,
    onDelete: (item) => setChangeState({ kind: "deleting", shop: "ws-a", id: item.id, name: item.title, live: false, busy: false, error: null }),
    onConfirm: noop,
  };
  return (
    <MadeView
      state={READY}
      chip="all"
      who={null}
      team={["ton"]}
      open={open}
      nowMs={NOW}
      copied={false}
      note={null}
      canShare
      nameOf={(b) => b}
      onChip={noop}
      onWho={noop}
      onShowAll={noop}
      onOpen={setOpen}
      onRetry={noop}
      onMore={noop}
      onChat={noop}
      onCopy={noop}
      onShare={noop}
      onAsk={noop}
      changes={changes}
    />
  );
}

describe("MadeList layered Escape contract", () => {
  let host: HTMLDivElement;
  let root: Root;

  const byId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const pressEscape = (target: Element, init: KeyboardEventInit = {}) =>
    act(async () => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init }));
    });

  beforeEach(() => {
    setLang("en");
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("steps one layer at a time: open menu -> menu button -> panel root -> close panel to row", async () => {
    await act(async () => root.render(<Harness />));
    const menuBtn = byId("made-menu-btn")!;
    await act(async () => menuBtn.click());
    expect(byId("made-menu")).not.toBeNull();
    expect(document.activeElement).toBe(byId("made-menu-rename"));

    // Escape #1: closes the menu, focuses menu button, canvas stays open.
    await pressEscape(document.activeElement!);
    expect(byId("made-menu")).toBeNull();
    expect(byId("made-canvas")).not.toBeNull();
    expect(document.activeElement).toBe(menuBtn);

    // Modified Escape (Ctrl+Escape / Cmd+Escape) leaves focus and panel untouched
    await pressEscape(document.activeElement!, { ctrlKey: true });
    expect(byId("made-canvas")).not.toBeNull();
    expect(document.activeElement).toBe(menuBtn);

    // Escape #2: moves focus from inner control to panel root (made-canvas), panel stays open.
    await pressEscape(document.activeElement!);
    expect(byId("made-canvas")).not.toBeNull();
    expect(document.activeElement).toBe(byId("made-canvas"));

    // Escape #3: closes the canvas and restores focus to the item's row.
    await pressEscape(document.activeElement!);
    expect(byId("made-canvas")).toBeNull();
    expect(document.activeElement).toBe(byId("made-item"));
  });

  it("ignores Escape while an IME composition is active in the rename input", async () => {
    await act(async () =>
      root.render(
        <Harness
          initialChange={{ kind: "renaming", shop: "ws-a", id: "s1", was: "Price list", draft: "価格", busy: false, error: null }}
        />,
      ),
    );
    const input = byId("made-rename-name")!;
    input.focus();

    await pressEscape(input, { isComposing: true });
    expect(byId("made-rename")).not.toBeNull();
    expect(byId("made-canvas")).not.toBeNull();

    await pressEscape(input, { keyCode: 229 });
    expect(byId("made-rename")).not.toBeNull();
    expect(byId("made-canvas")).not.toBeNull();

    // Non-composing Escape cancels rename, keeping canvas open.
    await pressEscape(input);
    expect(byId("made-rename")).toBeNull();
    expect(byId("made-canvas")).not.toBeNull();
  });

  it("never closes made-canvas and loses typed text when an inner form field holds unsaved input", async () => {
    await act(async () => root.render(<Harness />));
    const canvas = byId("made-canvas")!;
    const form = document.createElement("form");
    const textarea = document.createElement("textarea");
    textarea.value = "Please make the headline shorter";
    form.appendChild(textarea);
    canvas.appendChild(form);

    // Escape #1 from textarea steps focus to panel root without closing or losing text
    textarea.focus();
    await pressEscape(textarea);
    expect(byId("made-canvas")).not.toBeNull();
    expect(document.activeElement).toBe(canvas);
    expect(textarea.value).toBe("Please make the headline shorter");

    // Escape #2 from panel root still refuses to close while the form holds typed text
    await pressEscape(canvas);
    expect(byId("made-canvas")).not.toBeNull();
    expect(textarea.value).toBe("Please make the headline shorter");

    // Once the form text is cleared, Escape closes cleanly
    textarea.value = "";
    await pressEscape(canvas);
    expect(byId("made-canvas")).toBeNull();
    expect(document.activeElement).toBe(byId("made-item"));
  });
});
