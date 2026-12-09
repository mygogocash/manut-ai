// @vitest-environment jsdom
// The palette keeps the focus while it is open (keepFocus.ts): a control outside it that takes the focus late hands it back,
// so Escape still reaches the palette's own keys; and once it is leaving or closed, nothing is taken back.
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useKeepFocus } from "./keepFocus";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Probe({ active }: { active: boolean }) {
  const dialog = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  useKeepFocus(dialog, field, active);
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
  const draw = (active: boolean) => act(async () => root.render(<Probe active={active} />));
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("takes the focus back to the field when a control outside takes it, and leaves a move inside alone", async () => {
    await draw(true);
    await act(async () => get("outside").focus());
    expect(document.activeElement).toBe(get("field"));
    await act(async () => get("inside").focus());
    expect(document.activeElement).toBe(get("inside"));
  });

  it("takes nothing back while it is not active (leaving or closed)", async () => {
    await draw(false);
    await act(async () => get("outside").focus());
    expect(document.activeElement).toBe(get("outside"));
  });

  it("stops taking the focus back once it goes inactive", async () => {
    await draw(true);
    await draw(false);
    await act(async () => get("outside").focus());
    expect(document.activeElement).toBe(get("outside"));
  });
});
