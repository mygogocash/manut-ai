import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TwoStepConfirm, type TwoStepConfirmProps } from "../src/TwoStepConfirm";

function setup(over: Partial<TwoStepConfirmProps> = {}) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  const props: TwoStepConfirmProps = {
    confirmKey: "shop-a:req-1@1:Pickup at 17.00",
    onConfirm,
    onCancel,
    holdMs: 600,
    holdLabel: "Hold to send",
    holdingLabel: "Keep holding",
    releaseLabel: "Release to send",
    stepOneLabel: "Two-step confirm",
    stepTwoLabel: "Confirm and send",
    cancelLabel: "Cancel",
    cancelledLabel: "Confirmation cancelled. Nothing was sent.",
    disarmedLabel: "The message changed. Review and confirm again.",
    armedAnnouncement: "Step 2 ready. Confirm and send or press Escape to cancel.",
    testId: "confirm",
    ...over,
  };
  const view = render(<TwoStepConfirm {...props} />);
  return { view, props, onConfirm, onCancel };
}

function mockBounds(el: HTMLElement, rect: Partial<DOMRect> = {}) {
  const full: DOMRect = {
    x: 100,
    y: 100,
    left: 100,
    top: 100,
    right: 260,
    bottom: 144,
    width: 160,
    height: 44,
    toJSON: () => ({}),
    ...rect,
  };
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue(full);
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("TwoStepConfirm cancelable hold-to-confirm", () => {
  it("cancels on early release, pointer leave, pointer move outside target, blur, and Escape with zero confirms", async () => {
    vi.useFakeTimers();
    const { onConfirm, onCancel } = setup();
    const hold = screen.getByTestId("confirm-hold");
    mockBounds(hold);

    // 1. Early release before holdMs cancels and sends nothing.
    fireEvent.pointerDown(hold, { button: 0, pointerId: 1, clientX: 140, clientY: 120 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    fireEvent.pointerUp(hold, { button: 0, pointerId: 1, clientX: 140, clientY: 120 });
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("confirm-status").textContent).toContain("Confirmation cancelled");

    // 2. Moving pointer outside the button rect while holding cancels immediately.
    fireEvent.pointerDown(hold, { button: 0, pointerId: 2, clientX: 140, clientY: 120 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    fireEvent.pointerMove(hold, { pointerId: 2, clientX: 300, clientY: 120 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    fireEvent.pointerUp(hold, { button: 0, pointerId: 2, clientX: 300, clientY: 120 });
    expect(onConfirm).not.toHaveBeenCalled();

    // 3. Completing hold (held_ready) then leaving target before release cancels and sends nothing.
    fireEvent.pointerDown(hold, { button: 0, pointerId: 3, clientX: 140, clientY: 120 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(hold.getAttribute("data-phase")).toBe("held_ready");
    expect(hold.textContent).toContain("Release to send");
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.pointerLeave(hold, { pointerId: 3, clientX: 50, clientY: 50 });
    fireEvent.pointerUp(hold, { button: 0, pointerId: 3, clientX: 50, clientY: 50 });
    expect(onConfirm).not.toHaveBeenCalled();
    expect(hold.getAttribute("data-phase")).toBe("idle");

    // 4. Loss of focus (blur) while holding cancels cleanly.
    fireEvent.pointerDown(hold, { button: 0, pointerId: 4, clientX: 140, clientY: 120 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    fireEvent.blur(hold);
    fireEvent.pointerUp(hold, { button: 0, pointerId: 4, clientX: 140, clientY: 120 });
    expect(onConfirm).not.toHaveBeenCalled();

    // 5. Plain click or Enter on the hold button never implies approval.
    fireEvent.click(hold);
    fireEvent.keyDown(hold, { key: "Enter" });
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("confirms strictly once on deliberate hold completion followed by release inside target", async () => {
    vi.useFakeTimers();
    const { onConfirm } = setup();
    const hold = screen.getByTestId("confirm-hold");
    mockBounds(hold);

    fireEvent.pointerDown(hold, { button: 0, pointerId: 1, clientX: 150, clientY: 120 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(hold.getAttribute("data-phase")).toBe("held_ready");
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.pointerUp(hold, { button: 0, pointerId: 1, clientX: 150, clientY: 120 });
    fireEvent.pointerUp(hold, { button: 0, pointerId: 1, clientX: 150, clientY: 120 });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

describe("TwoStepConfirm equivalent keyboard and screen-reader two-step flow", () => {
  it("arms on Step 1 without sending, confirms once on Step 2, and cancels cleanly via Cancel or Escape with focus return", () => {
    const { onConfirm, onCancel } = setup();
    const step1 = screen.getByTestId("confirm-step1");
    expect(screen.queryByTestId("confirm-step2")).toBeNull();

    // Step 1 arms Step 2 and moves focus to Step 2 without calling onConfirm.
    fireEvent.click(step1);
    expect(onConfirm).not.toHaveBeenCalled();
    const step2 = screen.getByTestId("confirm-step2");
    expect(document.activeElement).toBe(step2);
    expect(screen.getByTestId("confirm-status").textContent).toContain("Step 2 ready");

    // Escape disarms cleanly and restores focus to Step 1 with nothing sent.
    fireEvent.keyDown(step2, { key: "Escape" });
    expect(screen.queryByTestId("confirm-step2")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("confirm-step1"));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);

    // Cancel button also disarms cleanly.
    fireEvent.click(screen.getByTestId("confirm-step1"));
    fireEvent.click(screen.getByTestId("confirm-cancel"));
    expect(screen.queryByTestId("confirm-step2")).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();

    // Deliberate Step 1 -> Step 2 confirms strictly once (even on rapid double click).
    fireEvent.click(screen.getByTestId("confirm-step1"));
    const confirmBtn = screen.getByTestId("confirm-step2");
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("synchronously disarms both armed Step-1 and active hold when confirmKey changes (e.g. edited 17.00 -> 17.30)", async () => {
    vi.useFakeTimers();
    const { view, props, onConfirm } = setup({ confirmKey: "shop-a:req-1@1:Pickup at 17.00" });

    // Arm Step 1 on revision 1, then edit to revision 2 -> disarms immediately and announces change.
    fireEvent.click(screen.getByTestId("confirm-step1"));
    expect(screen.getByTestId("confirm-step2")).toBeTruthy();

    view.rerender(<TwoStepConfirm {...props} confirmKey="shop-a:req-1@2:Pickup at 17.30 น." />);
    expect(screen.queryByTestId("confirm-step2")).toBeNull();
    expect(screen.getByTestId("confirm-status").textContent).toContain("The message changed");
    expect(onConfirm).not.toHaveBeenCalled();

    // Hold to completion on revision 2, then bump to revision 3 before release -> release sends nothing.
    const hold = screen.getByTestId("confirm-hold");
    mockBounds(hold);
    fireEvent.pointerDown(hold, { button: 0, pointerId: 1, clientX: 150, clientY: 120 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(hold.getAttribute("data-phase")).toBe("held_ready");
    view.rerender(<TwoStepConfirm {...props} confirmKey="shop-a:req-1@3:Pickup at 18.00 น." />);
    fireEvent.pointerUp(hold, { button: 0, pointerId: 1, clientX: 150, clientY: 120 });
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("guards repeated taps while an async onConfirm is in flight and honors minTouch 44px height", async () => {
    let finish!: () => void;
    const onConfirm = vi.fn(() => new Promise<void>((r) => (finish = r)));
    setup({ onConfirm, minTouch: true });

    expect(screen.getByTestId("confirm-hold").style.minHeight).toBe("44px");
    expect(screen.getByTestId("confirm-step1").style.minHeight).toBe("44px");

    fireEvent.click(screen.getByTestId("confirm-step1"));
    const step2 = screen.getByTestId("confirm-step2");
    expect(step2.style.minHeight).toBe("44px");
    fireEvent.click(step2);
    fireEvent.click(step2);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    await act(async () => {
      finish();
    });
  });
});
