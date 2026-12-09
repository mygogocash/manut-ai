// @vitest-environment jsdom
// The palette keeps the focus while it is open (keepFocus.ts): a control outside it that takes the focus late hands it back,
// so Escape still reaches the palette's own keys; and once it is closed, even before the overlay has redrawn as leaving,
// the focus it gives back to its opener is not taken back.
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useKeepFocus } from "./keepFocus";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The modal's open state, read by the hook when the focus moves, as the palette's `paletteOpen` is. */
let open = true;
const isOpen = () => open;

function Probe() {
  const dialog = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  useKeepFocus(dialog, field, isOpen);
  return (
    <>
      <div ref={dialog} data-testid="dialog">
        <input ref={field} data-testid="field" />
        <button data-testid="inside" />
      </div>
      <textarea data-testid="outside" />
    </>
  );
}

describe("a modal palette keeps the focus", () => {
  let host: HTMLDivElement;
  let root: Root;
  const get = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
  beforeEach(async () => {
    open = true;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<Probe />));
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("takes the focus back to the field when a control outside takes it, and leaves a move inside alone", async () => {
    await act(async () => get("outside").focus());
    expect(document.activeElement).toBe(get("field"));
    await act(async () => get("inside").focus());
    expect(document.activeElement).toBe(get("inside"));
  });

  it("takes nothing back once it is closed, so the focus it returns to its opener stays there", async () => {
    open = false;
    await act(async () => get("outside").focus());
    expect(document.activeElement).toBe(get("outside"));
  });
});
