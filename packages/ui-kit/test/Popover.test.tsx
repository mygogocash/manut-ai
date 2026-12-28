// The popover arrives and leaves by the Motion board (controls.css, leave.ts): open, it is drawn as before, never as
// leaving; closed from the start, it is not drawn at all. Moved with the popover from apps/desktop/src/ui (item 321),
// with what the kit added: its role, and the leaving fade and the reduced-motion case that skips it, which the desktop
// could only check in a browser (e2e/motion-shots.spec.ts still does).
import { act, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Popover } from "../src/Popover";
import { LEAVE_MS } from "../src/leave";

const close = () => {};

describe("Popover", () => {
  it("draws an open popover as it always did, and nothing in it marked as leaving", () => {
    const html = renderToStaticMarkup(
      <Popover open onClose={close} side="top" align="left" label="Menu">
        <button type="button">Pick</button>
      </Popover>,
    );
    expect(html).toContain('class="ui-pop ui-pop-top ui-pop-left"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain("<button");
    expect(html).not.toMatch(/data-leaving|inert|aria-hidden/);
  });

  it("draws nothing while it has never been open", () => {
    expect(renderToStaticMarkup(<Popover open={false} onClose={close}>x</Popover>)).toBe("");
  });

  it("is a menu when the kit's Menu asks it to be one", () => {
    expect(renderToStaticMarkup(<Popover open onClose={close} role="menu" label="Chat">x</Popover>)).toContain('role="menu" aria-label="Chat"');
  });

  it("says why it closes: Escape, or a press outside its anchor", () => {
    const onClose = vi.fn();
    render(
      <div>
        <span data-testid="outside">outside</span>
        <div style={{ position: "relative" }}>
          <Popover open onClose={onClose} label="Menu">
            <button type="button">Pick</button>
          </Popover>
        </div>
      </div>,
    );
    fireEvent.mouseDown(screen.getByRole("button", { name: "Pick" }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(screen.getByTestId("outside"));
    expect(onClose).toHaveBeenLastCalledWith("outside");
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    document.dispatchEvent(esc);
    expect(onClose).toHaveBeenLastCalledWith("escape");
    // closing consumes Escape so outer window shortcuts (such as Stop) do not also act on it
    expect(esc.defaultPrevented).toBe(true);
  });

  it("leaves an Escape alone once something inside already handled it", () => {
    const onClose = vi.fn();
    render(
      <Popover open onClose={onClose} label="Menu">
        <button type="button">Pick</button>
      </Popover>,
    );
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    esc.preventDefault();
    document.dispatchEvent(esc);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes only the newest open popover on Escape when two popovers are open", () => {
    const first = vi.fn();
    const second = vi.fn();
    const view = render(
      <div>
        <Popover open onClose={() => first()} label="First">
          <button type="button">One</button>
        </Popover>
        <Popover open={false} onClose={() => second()} label="Second">
          <button type="button">Two</button>
        </Popover>
      </div>,
    );
    // Open the second popover after the first, with fresh inline onClose callbacks on re-render.
    view.rerender(
      <div>
        <Popover open onClose={() => first()} label="First">
          <button type="button">One</button>
        </Popover>
        <Popover open onClose={() => second()} label="Second">
          <button type="button">Two</button>
        </Popover>
      </div>,
    );
    const esc1 = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    document.dispatchEvent(esc1);
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    expect(esc1.defaultPrevented).toBe(true);

    // Once the second popover closes, the next Escape closes the first.
    view.rerender(
      <div>
        <Popover open onClose={() => first()} label="First">
          <button type="button">One</button>
        </Popover>
        <Popover open={false} onClose={() => second()} label="Second">
          <button type="button">Two</button>
        </Popover>
      </div>,
    );
    const esc2 = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    document.dispatchEvent(esc2);
    expect(first).toHaveBeenCalledTimes(1);
    expect(esc2.defaultPrevented).toBe(true);
  });

  it("stays drawn, inert and hidden, for the Leave move once closed, then goes", () => {
    vi.useFakeTimers();
    const { container, rerender } = render(<Popover open onClose={close} label="Menu">Pick</Popover>);
    rerender(<Popover open={false} onClose={close} label="Menu">Pick</Popover>);
    const pop = container.querySelector(".ui-pop")!;
    expect(pop.hasAttribute("data-leaving")).toBe(true);
    expect(pop.hasAttribute("inert")).toBe(true);
    expect(pop.getAttribute("aria-hidden")).toBe("true");
    act(() => {
      vi.advanceTimersByTime(LEAVE_MS);
    });
    expect(container.querySelector(".ui-pop")).toBeNull();
  });

  it("goes at once with reduced motion on", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(prefers-reduced-motion: reduce)" }));
    const { container, rerender } = render(<Popover open onClose={close} label="Menu">Pick</Popover>);
    rerender(<Popover open={false} onClose={close} label="Menu">Pick</Popover>);
    expect(container.querySelector(".ui-pop")).toBeNull();
  });
});
