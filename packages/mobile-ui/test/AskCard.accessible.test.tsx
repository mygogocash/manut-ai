import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AskCard } from "../src/cloud/AskCard";
import type { Ask } from "../src/cloud/needs";
import { en as s } from "../src/strings/app";

function makeAsk(over: { revision?: number; text?: string; role?: "owner" | "helper"; kind?: "reply" | "money" } = {}): Ask {
  return {
    shop: { id: "pilot:shop-a", name: "Northlight Studio", ownerName: "Fon", role: over.role ?? "owner", you: "u-1", ready: true },
    approval: {
      taskId: "task-1",
      passedOn: null,
      record: {
        status: "pending",
        request: {
          id: "req-1",
          kind: over.kind ?? "reply",
          revision: over.revision ?? 1,
          createdAt: Date.now() - 60_000,
          expiresAt: Date.now() + 3_600_000,
          options: [
            { id: "approve", label: "Approve", effect: "approve" },
            { id: "decline", label: "Decline", effect: "decline" },
          ],
          detail: {
            actionId: "req-1",
            operationType: "line.message.push",
            targetResourceId: "bot-1",
            recipient: "Ploy",
            text: over.text ?? "Pickup at 17.00",
          },
        },
      },
      standing: { state: "open", reason: "waiting" },
    },
  };
}

describe("AskCard accessible confirmation (#1152)", () => {
  it("shows recipient check cue, disarms when revision changes, and confirms once via two-step control", () => {
    const onAnswer = vi.fn();
    const { rerender } = render(
      <AskCard s={s} ask={makeAsk({ revision: 1, text: "Pickup at 17.00" })} outcome={null} busy={null} live onAnswer={onAnswer} />,
    );

    expect(screen.getByTestId("ask-check-recipient").textContent).toContain("Check recipient before sending");
    fireEvent.click(screen.getByTestId("ask-two-step-summary"));

    // Arm Step 1 at revision 1, then bump to revision 2 (edited text) -> synchronously disarms.
    fireEvent.click(screen.getByTestId("ask-confirm-step1"));
    expect(screen.getByTestId("ask-confirm-step2")).toBeTruthy();

    rerender(
      <AskCard s={s} ask={makeAsk({ revision: 2, text: "Pickup at 17.30 น." })} outcome={null} busy={null} live onAnswer={onAnswer} />,
    );
    expect(screen.queryByTestId("ask-confirm-step2")).toBeNull();
    expect(onAnswer).not.toHaveBeenCalled();

    // Confirm on revision 2 via two-step button calls onAnswer("approve") once.
    fireEvent.click(screen.getByTestId("ask-confirm-step1"));
    fireEvent.click(screen.getByTestId("ask-confirm-step2"));
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith("approve");
  });

  it("never renders accessible confirm controls when a helper is not permitted or when offline", () => {
    const onAnswer = vi.fn();
    const { rerender } = render(
      <AskCard s={s} ask={makeAsk({ role: "helper", kind: "money" })} outcome={null} busy={null} live onAnswer={onAnswer} />,
    );
    expect(screen.queryByTestId("ask-two-step-summary")).toBeNull();

    rerender(
      <AskCard s={s} ask={makeAsk({ role: "owner", kind: "reply" })} outcome={null} busy={null} live={false} onAnswer={onAnswer} />,
    );
    expect(screen.queryByTestId("ask-two-step-summary")).toBeNull();
  });

  it("offers read-only Check status on unclear/unknown outcomes and separates accepted vs delivered vs read on confirmed replies (#1153)", () => {
    const onAnswer = vi.fn();
    const onCheckStatus = vi.fn();
    const ask = makeAsk({ revision: 2, text: "รับของได้เวลา 17.30 น." });
    const { rerender } = render(
      <AskCard
        s={s}
        ask={ask}
        outcome={{ outcome: { kind: "unclear" }, tone: "warn", text: s.unclear }}
        busy={null}
        live
        holdUnclear
        onAnswer={onAnswer}
        onCheckStatus={onCheckStatus}
      />,
    );

    const checkBtn = screen.getByTestId("ask-check-status");
    expect(checkBtn.textContent).toBe("Check status");
    fireEvent.click(checkBtn);
    expect(onCheckStatus).toHaveBeenCalledTimes(1);
    expect(onAnswer).not.toHaveBeenCalled();

    // After late reconciliation converges to confirmed, stages separate accepted, delivered, and read (not reported).
    rerender(
      <AskCard
        s={s}
        ask={ask}
        outcome={{ outcome: { kind: "decided", approved: true, action: "confirmed" }, tone: "ok", text: s.sent }}
        busy={null}
        live
        onAnswer={onAnswer}
        onCheckStatus={onCheckStatus}
      />,
    );
    expect(screen.queryByTestId("ask-check-status")).toBeNull();
    expect(screen.getByTestId("ask-delivery-stages").textContent).toBe("Accepted · Delivered · Read: not reported");
  });
});
