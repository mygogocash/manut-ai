// @vitest-environment jsdom
// EffortCard live pointer-drag bounds safety: shrinking `levels` mid-drag never throws or reads undefined.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EffortCard } from "./EffortCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("EffortCard mid-drag level shrink bounds safety", () => {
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

  it("clamps preview index and resets drag state safely when levels shrink mid-drag", () => {
    const onLevel = vi.fn();
    const renderCard = (levels: readonly string[], level: string) =>
      act(() => {
        root.render(
          <EffortCard
            modelName="Opus 5.5"
            levels={levels}
            level={level}
            canPick
            brand={null}
            onLevel={onLevel}
            onReset={vi.fn()}
            onModels={vi.fn()}
            empty=""
          />,
        );
      });

    renderCard(["low", "medium", "high", "xhigh", "max"], "medium");
    const slider = host.querySelector<HTMLDivElement>('[data-testid="effort-slider"]')!;
    const track = host.querySelector<HTMLDivElement>(".ef-track")!;
    vi.spyOn(track, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 298,
      height: 34,
      right: 298,
      bottom: 34,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const PointerCtor = globalThis.PointerEvent ?? MouseEvent;

    // Begin dragging to the 5th stop (index 4: "max")
    act(() => {
      slider.dispatchEvent(new PointerCtor("pointerdown", { bubbles: true, button: 0, clientX: 290 }));
    });
    expect(host.querySelector('[data-testid="effort-level"]')?.textContent).toBe("Max effort");

    // Shrink levels to 2 stops while preview was 4 -> must NOT throw TypeError
    renderCard(["low", "high"], "high");
    expect(host.querySelector('[data-testid="effort-level"]')?.textContent).toBe("High effort");

    // Releasing pointer after shrink must not call onLevel with undefined
    act(() => {
      slider.dispatchEvent(new PointerCtor("pointerup", { bubbles: true, button: 0, clientX: 290 }));
    });
    expect(onLevel).not.toHaveBeenCalled();

    // Shrink all the way to empty levels with blank empty string -> falls back to non-empty reason
    renderCard([], "");
    expect(host.querySelector('[data-testid="effort-none"]')?.textContent).toBe(
      "Nothing to reset because this model has no thinking levels.",
    );
  });
});
